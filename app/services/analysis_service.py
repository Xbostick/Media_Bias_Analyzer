from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
from typing import Callable

from app.services.model_service import ModelService
from app.services.text_service import TextService


@dataclass
class AnalysisPayload:
    summary: dict
    charts: dict
    filters: dict
    rows: int


class AnalysisService:
    def __init__(self, model_service: ModelService, text_service: TextService) -> None:
        self.model_service = model_service
        self.text_service = text_service

    def prepare_text_columns(
        self,
        df: pd.DataFrame,
        extract_from_urls: bool,
        progress_cb: Callable[[int, int], None] | None = None,
    ) -> pd.DataFrame:
        prepared = df.copy()
        if "url" in prepared.columns and extract_from_urls:
            urls = prepared["url"].astype(str).tolist()
            total = len(urls)
            full_texts: list[str | None] = []
            for idx, url in enumerate(urls, start=1):
                full_texts.append(self.text_service.extract_text(url))
                if progress_cb is not None:
                    progress_cb(idx, total)
            prepared["full_text"] = full_texts
        elif "full_text" not in prepared.columns:
            prepared["full_text"] = None

        if "title" not in prepared.columns:
            prepared["title"] = ""

        prepared["text"] = prepared["full_text"].fillna(prepared["title"]).fillna("")
        prepared = prepared[prepared["text"].astype(str).str.len() > 50].reset_index(drop=True)
        return prepared

    def run_inference(self, df: pd.DataFrame) -> pd.DataFrame:
        inferred = df.copy()
        # Stable identifier for UI drilldowns; survives filtering/reset_index.
        inferred["row_id"] = inferred.index.astype(int)
        inferred["text"] = inferred.apply(
            lambda x: self.text_service.clean_specified_text(x["media_name"], x["text"]),
            axis=1,
        )
   
        predictions = inferred["text"].astype(str).apply(self.model_service.predict_bias)
        inferred["bias_score"] = predictions.apply(lambda prediction: prediction.bias_score)
        inferred["prediction_mode"] = predictions.apply(lambda prediction: prediction.mode)
        return inferred

    @staticmethod
    def normalize_dates(df: pd.DataFrame) -> pd.DataFrame:
        normalized = df.copy()
        if "indexed_date" in normalized.columns:
            normalized["indexed_date"] = pd.to_datetime(normalized["indexed_date"], errors="coerce", utc=True)
        return normalized

    @staticmethod
    def build_filters(df: pd.DataFrame) -> dict:
        media_values = []
        if "media_name" in df.columns:
            media_values = sorted([str(v) for v in df["media_name"].dropna().unique().tolist()])

        min_date = None
        max_date = None
        if "indexed_date" in df.columns and df["indexed_date"].notna().any():
            min_date = df["indexed_date"].min().date().isoformat()
            max_date = df["indexed_date"].max().date().isoformat()

        return {
            "media_names": media_values,
            "indexed_date": {"min": min_date, "max": max_date},
        }

    @staticmethod
    def apply_filters(
        df: pd.DataFrame,
        media_names: list[str] | None,
        start_date: str | None,
        end_date: str | None,
    ) -> pd.DataFrame:
        filtered = df.copy()
        if media_names:
            if "media_name" not in filtered.columns:
                raise ValueError("The loaded dataset does not contain 'media_name'.")
            filtered = filtered[filtered["media_name"].isin(media_names)]

        if "indexed_date" in filtered.columns:
            # Frontend date inputs send YYYY-MM-DD (date-only). Treat start as inclusive 00:00
            # and end as inclusive for the whole day by filtering < next-day 00:00.
            filtered["indexed_date"] = pd.to_datetime(filtered["indexed_date"], errors="coerce", utc=True)
            if start_date:
                start_ts = pd.to_datetime(start_date, errors="coerce", utc=True)
                if pd.notna(start_ts):
                    filtered = filtered[filtered["indexed_date"] >= start_ts]
                else:
                    raise ValueError("Invalid start_date format.")
            if end_date:
                end_ts = pd.to_datetime(end_date, errors="coerce", utc=True)
                if pd.notna(end_ts):
                    # If end_date is date-only (typical for <input type="date">),
                    # compare as "strictly before next day at 00:00" to include all times on end_date.
                    end_date_str = str(end_date).strip()
                    is_date_only = len(end_date_str) == 10 and end_date_str[4] == "-" and end_date_str[7] == "-"
                    if is_date_only:
                        end_exclusive = end_ts + pd.Timedelta(days=1)
                        filtered = filtered[filtered["indexed_date"] < end_exclusive]
                    else:
                        filtered = filtered[filtered["indexed_date"] <= end_ts]
                else:
                    raise ValueError("Invalid end_date format.")

        return filtered.reset_index(drop=True)

    @staticmethod
    def _histogram(df: pd.DataFrame) -> dict:
        scores = df["bias_score"].dropna().to_numpy()
        edges = np.linspace(-10, 10, 21)
        labels = [f"{edges[i]:.0f}" for i in range(len(edges))]
        if len(scores) == 0:
            return {"labels": labels, "series": []}

        if "media_name" not in df.columns:
            values, _ = np.histogram(scores, bins=edges)
            return {"labels": labels, "series": [{"label": "All", "values": values.tolist()}]}

        series = []
        for media, group in df.dropna(subset=["media_name"]).groupby("media_name"):
            media_scores = group["bias_score"].dropna().to_numpy()
            values, _ = np.histogram(media_scores, bins=edges)
            series.append({"label": str(media), "values": values.tolist()})

        series.sort(key=lambda item: item["label"])
        return {"labels": labels, "series": series}

    @staticmethod
    def _media_average(df: pd.DataFrame) -> dict:
        if "media_name" not in df.columns:
            return {"labels": [], "values": []}
        grouped = (
            df.dropna(subset=["media_name", "bias_score"])
            .groupby("media_name", as_index=False)["bias_score"]
            .mean()
            .sort_values(by="bias_score")
        )
        return {"labels": grouped["media_name"].astype(str).tolist(), "values": grouped["bias_score"].round(3).tolist()}

    @staticmethod
    def _media_boxplots(df: pd.DataFrame) -> dict:
        if "media_name" not in df.columns:
            return {"labels": [], "values": []}
        clean = df.dropna(subset=["media_name", "bias_score"]).copy()
        if clean.empty:
            return {"labels": [], "values": []}

        labels: list[str] = []
        values: list[dict] = []
        for media, group in clean.groupby("media_name"):
            arr = group["bias_score"].astype(float).to_numpy()
            if len(arr) == 0:
                continue
            q1 = float(np.quantile(arr, 0.25))
            median = float(np.quantile(arr, 0.50))
            q3 = float(np.quantile(arr, 0.75))
            iqr = q3 - q1
            low_fence = q1 - 1.5 * iqr
            high_fence = q3 + 1.5 * iqr
            whisker_min = float(np.min(arr[arr >= low_fence])) if np.any(arr >= low_fence) else float(np.min(arr))
            whisker_max = float(np.max(arr[arr <= high_fence])) if np.any(arr <= high_fence) else float(np.max(arr))
            labels.append(str(media))
            values.append(
                {
                    "min": round(whisker_min, 3),
                    "q1": round(q1, 3),
                    "median": round(median, 3),
                    "q3": round(q3, 3),
                    "max": round(whisker_max, 3),
                }
            )

        order = np.argsort([v["median"] for v in values]).tolist()
        labels = [labels[i] for i in order]
        values = [values[i] for i in order]
        return {"labels": labels, "values": values}

    @staticmethod
    def _timeline(df: pd.DataFrame) -> dict:
        if "indexed_date" not in df.columns:
            return {"labels": [], "series": []}
        clean = df.dropna(subset=["indexed_date", "bias_score"]).copy()
        if clean.empty:
            return {"labels": [], "series": []}

        clean["date"] = clean["indexed_date"].dt.date

        if "media_name" not in clean.columns:
            grouped = clean.groupby("date", as_index=False)["bias_score"].mean().sort_values(by="date")
            return {
                "labels": grouped["date"].astype(str).tolist(),
                "series": [{"label": "All", "values": grouped["bias_score"].round(3).tolist()}],
            }

        grouped = (
            clean.dropna(subset=["media_name"])
            .groupby(["date", "media_name"], as_index=False)["bias_score"]
            .mean()
        )
        pivot = grouped.pivot(index="date", columns="media_name", values="bias_score").sort_index()
        labels = [str(d) for d in pivot.index.tolist()]

        series = []
        for media in pivot.columns.tolist():
            # JSON does not support NaN; use None (-> null) so Chart.js gaps the line.
            raw_values = pivot[media].tolist()
            values: list[float | None] = []
            for v in raw_values:
                if pd.isna(v):
                    values.append(None)
                else:
                    values.append(float(round(float(v), 3)))
            series.append({"label": str(media), "values": values})
        series.sort(key=lambda item: item["label"])
        return {"labels": labels, "series": series}

    @staticmethod
    def _summary(df: pd.DataFrame) -> dict:
        if df.empty or df["bias_score"].dropna().empty:
            return {
                "rows": int(len(df)),
                "mean": 0.0,
                "median": 0.0,
                "std": 0.0,
                "min": 0.0,
                "max": 0.0,
            }
        scores = df["bias_score"].dropna()
        return {
            "rows": int(len(df)),
            "mean": float(round(scores.mean(), 4)),
            "median": float(round(scores.median(), 4)),
            "std": float(round(scores.std(ddof=0), 4)),
            "min": float(round(scores.min(), 4)),
            "max": float(round(scores.max(), 4)),
        }

    def build_payload(self, df: pd.DataFrame) -> AnalysisPayload:
        return AnalysisPayload(
            summary=self._summary(df),
            charts={
                "histogram": self._histogram(df),
                "media_boxplots": self._media_boxplots(df),
                "timeline": self._timeline(df),
            },
            filters=self.build_filters(df),
            rows=int(len(df)),
        )
