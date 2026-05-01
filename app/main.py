from __future__ import annotations

import logging
import json
import time
import os
from concurrent.futures import ThreadPoolExecutor, as_completed

import pandas as pd
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
import numpy as np

from app.config import (
    ROOT_DIR,
    URL_EXTRACT_WORKERS_MAX,
    URL_EXTRACT_WORKERS_MIN,
    URL_EXTRACT_WORKERS_PER_CPU,
)
from app.schemas import (
    AnalyzeRequest,
    ArticleTextRequest,
    ArticlesByTimelinePointRequest,
    ArticlesInHistogramBinRequest,
    ArticlesByMediaRequest,
    SelectDatasetRequest,
    VisualizeRequest,
)
from app.services.analysis_service import AnalysisService
from app.services.dataset_service import DatasetService
from app.services.model_service import ModelService
from app.services.text_service import TextService


class AppState:
    raw_df: pd.DataFrame | None = None
    analyzed_df: pd.DataFrame | None = None
    source_name: str | None = None


app = FastAPI(title="Media Bias Analyzer", version="1.0.0")
dataset_service = DatasetService()
model_service = ModelService()
analysis_service = AnalysisService(model_service=model_service, text_service=TextService())
state = AppState()
logger = logging.getLogger("media_bias_app")

templates = Jinja2Templates(directory=str(ROOT_DIR / "app" / "templates"))
app.mount("/static", StaticFiles(directory=str(ROOT_DIR / "app" / "static")), name="static")


def _require_loaded_source() -> pd.DataFrame:
    if state.raw_df is None:
        raise HTTPException(status_code=400, detail="No dataset loaded. Select bundled dataset or upload a file first.")
    return state.raw_df


def _require_analyzed_source() -> pd.DataFrame:
    if state.analyzed_df is None:
        raise HTTPException(status_code=400, detail="No analyzed data available. Run analysis first.")
    return state.analyzed_df


@app.get("/", response_class=HTMLResponse)
async def index(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(
        request=request,
        name="index.html",
        context={
            "request": request,
            "model_status": model_service.load_status,
        },
    )


@app.get("/api/datasets")
async def list_datasets() -> dict:
    return {"datasets": dataset_service.list_datasets()}


@app.post("/api/datasets/select")
async def select_dataset(payload: SelectDatasetRequest) -> dict:
    try:
        path = dataset_service.resolve_dataset_path(payload.name)
        state.raw_df = dataset_service.load_dataset(path)
        state.analyzed_df = None
        state.source_name = payload.name
        return {"source": payload.name, "rows": int(len(state.raw_df))}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/datasets/upload")
async def upload_dataset(file: UploadFile = File(...)) -> dict:
    if not file.filename:
        raise HTTPException(status_code=400, detail="Uploaded file has no name.")
    content = await file.read()
    try:
        saved_path = dataset_service.save_uploaded_file(file.filename, content)
        uploaded_df = dataset_service.load_dataset(saved_path)
        prepared_for_storage = analysis_service.prepare_text_columns(uploaded_df, extract_from_urls=False)
        bundled_path = dataset_service.save_dataframe_parquet(prepared_for_storage, saved_path.name)
        state.raw_df = prepared_for_storage
        state.analyzed_df = None
        state.source_name = bundled_path.name
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not upload dataset: {exc}") from exc
    return {
        "source": bundled_path.name,
        "uploaded_source": saved_path.name,
        "bundled_copy": bundled_path.name,
        "rows": int(len(state.raw_df)),
    }


@app.post("/api/analyze")
async def analyze(payload: AnalyzeRequest) -> dict:
    try:
        raw_df = _require_loaded_source()
        prepared = analysis_service.prepare_text_columns(raw_df, extract_from_urls=payload.extract_from_urls)
        prepared = analysis_service.normalize_dates(prepared)
        parquet_path = dataset_service.save_dataframe_parquet(prepared, state.source_name or "dataset")
        state.raw_df = prepared
        state.source_name = parquet_path.name
        analyzed = analysis_service.run_inference(prepared)
        state.analyzed_df = analyzed
        response_payload = analysis_service.build_payload(analyzed)
        return {
            "source": state.source_name,
            "model_status": model_service.load_status,
            "rows": response_payload.rows,
            "summary": response_payload.summary,
            "charts": response_payload.charts,
            "filters": response_payload.filters,
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Analyze failed")
        raise HTTPException(status_code=400, detail=f"Analysis failed: {exc}") from exc


@app.post("/api/analyze_stream")
async def analyze_stream(payload: AnalyzeRequest) -> StreamingResponse:
    raw_df = _require_loaded_source()

    def event(data: dict) -> str:
        return f"data: {json.dumps(data, ensure_ascii=False)}\n\n"

    def generator():
        start = time.time()
        last_progress_emit = 0.0

        yield event({"type": "start", "extract_from_urls": payload.extract_from_urls})

        prepared = raw_df.copy()
        if payload.extract_from_urls and "url" in prepared.columns:
            urls = prepared["url"].astype(str).tolist()
            total = len(urls)

            # Bound concurrency to avoid overwhelming the network / target sites.
            default_workers = max(
                int(URL_EXTRACT_WORKERS_MIN),
                int((os.cpu_count() or 4) * int(URL_EXTRACT_WORKERS_PER_CPU)),
            )
            max_workers = int(os.getenv("URL_EXTRACT_WORKERS", str(default_workers)))
            max_workers = max(1, min(max_workers, int(URL_EXTRACT_WORKERS_MAX), total))

            full_texts: list[str | None] = [None] * total
            extracted = 0

            with ThreadPoolExecutor(max_workers=max_workers) as executor:
                future_to_index = {
                    executor.submit(analysis_service.text_service.extract_text, url): idx
                    for idx, url in enumerate(urls)
                }

                for fut in as_completed(future_to_index):
                    idx = future_to_index[fut]
                    try:
                        full_texts[idx] = fut.result()
                    except Exception:
                        full_texts[idx] = None

                    extracted += 1
                    now = time.time()
                    if now - last_progress_emit >= 0.2 or extracted == total:
                        last_progress_emit = now
                        elapsed = now - start
                        rate = extracted / elapsed if elapsed > 0 else 0.0
                        remaining = (total - extracted) / rate if rate > 0 else None
                        yield event(
                            {
                                "type": "progress",
                                "phase": "url_extract",
                                "current": extracted,
                                "total": total,
                                "elapsed_s": round(elapsed, 3),
                                "eta_s": round(remaining, 3) if remaining is not None else None,
                                "workers": max_workers,
                            }
                        )

            prepared["full_text"] = full_texts
        elif "full_text" not in prepared.columns:
            prepared["full_text"] = None

        if "title" not in prepared.columns:
            prepared["title"] = ""

        prepared["text"] = prepared["full_text"].fillna(prepared["title"]).fillna("")
        prepared = prepared[prepared["text"].astype(str).str.len() > 50].reset_index(drop=True)

        prepared = analysis_service.normalize_dates(prepared)
        parquet_path = dataset_service.save_dataframe_parquet(prepared, state.source_name or "dataset")
        state.raw_df = prepared
        state.source_name = parquet_path.name

        analyzed = analysis_service.run_inference(prepared)
        state.analyzed_df = analyzed
        response_payload = analysis_service.build_payload(analyzed)
        final = {
            "type": "done",
            "data": {
                "source": state.source_name,
                "model_status": model_service.load_status,
                "rows": response_payload.rows,
                "summary": response_payload.summary,
                "charts": response_payload.charts,
                "filters": response_payload.filters,
            },
        }
        yield event(final)

    headers = {
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
    }
    return StreamingResponse(generator(), media_type="text/event-stream", headers=headers)


@app.get("/api/filters")
async def filters() -> dict:
    analyzed_df = _require_analyzed_source()
    return analysis_service.build_filters(analyzed_df)


@app.post("/api/visualize")
async def visualize(payload: VisualizeRequest) -> dict:
    try:
        analyzed_df = _require_analyzed_source()
        filtered_df = analysis_service.apply_filters(
            analyzed_df,
            media_names=payload.media_names,
            start_date=payload.start_date,
            end_date=payload.end_date,
        )
        response_payload = analysis_service.build_payload(filtered_df)
        return {
            "rows": response_payload.rows,
            "summary": response_payload.summary,
            "charts": response_payload.charts,
            "filters": response_payload.filters,
            "palette": payload.palette,
            "custom_color": payload.custom_color,
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Visualize failed")
        raise HTTPException(status_code=400, detail=f"Visualization failed: {exc}") from exc


@app.post("/api/articles/bin")
async def articles_in_histogram_bin(payload: ArticlesInHistogramBinRequest) -> dict:
    analyzed_df = _require_analyzed_source()
    filtered_df = analysis_service.apply_filters(
        analyzed_df,
        media_names=payload.media_names,
        start_date=payload.start_date,
        end_date=payload.end_date,
    )

    if payload.media_label and payload.media_label != "All":
        if "media_name" not in filtered_df.columns:
            raise HTTPException(status_code=400, detail="Dataset does not contain 'media_name'.")
        filtered_df = filtered_df[filtered_df["media_name"].astype(str) == payload.media_label].reset_index(drop=True)

    edges = np.linspace(-10, 10, 21)
    if payload.bin_index < 0 or payload.bin_index >= len(edges) - 1:
        raise HTTPException(status_code=400, detail="Invalid bin_index.")
    low = float(edges[payload.bin_index])
    high = float(edges[payload.bin_index + 1])

    if "bias_score" not in filtered_df.columns:
        raise HTTPException(status_code=400, detail="No bias_score available. Run analysis first.")

    if payload.bin_index == len(edges) - 2:
        in_bin = filtered_df[(filtered_df["bias_score"] >= low) & (filtered_df["bias_score"] <= high)].copy()
    else:
        in_bin = filtered_df[(filtered_df["bias_score"] >= low) & (filtered_df["bias_score"] < high)].copy()

    # Prefer highest absolute scores within the bin for inspection.
    in_bin["_abs"] = in_bin["bias_score"].abs()
    in_bin = in_bin.sort_values(by=["_abs"], ascending=False).drop(columns=["_abs"])

    if payload.limit is not None:
        in_bin = in_bin.head(int(payload.limit))

    def safe_iso_date(value) -> str | None:
        try:
            if pd.isna(value):
                return None
            if hasattr(value, "date"):
                return value.date().isoformat()
            return str(value)
        except Exception:
            return None

    items = []
    for _, row in in_bin.iterrows():
        items.append(
            {
                "row_id": int(row["row_id"]) if "row_id" in row and pd.notna(row["row_id"]) else None,
                "title": str(row.get("title", "")) if row.get("title") is not None else "",
                "url": str(row.get("url", "")) if row.get("url") is not None else "",
                "media_name": str(row.get("media_name", "")) if row.get("media_name") is not None else "",
                "indexed_date": safe_iso_date(row.get("indexed_date")),
                "bias_score": float(row["bias_score"]) if pd.notna(row.get("bias_score")) else None,
            }
        )

    return {
        "bin": {"index": payload.bin_index, "low": low, "high": high},
        "count": int(len(items)),
        "items": items,
    }


@app.post("/api/articles/text")
async def article_text(payload: ArticleTextRequest) -> dict:
    analyzed_df = _require_analyzed_source()
    if "row_id" not in analyzed_df.columns:
        raise HTTPException(status_code=400, detail="No row_id available. Re-run analysis.")

    match = analyzed_df[analyzed_df["row_id"] == payload.row_id]
    if match.empty:
        raise HTTPException(status_code=404, detail="Article not found for given row_id.")
    row = match.iloc[0]

    text = None
    for col in ["text", "full_text", "title"]:
        if col in match.columns:
            value = row.get(col)
            if value is not None and str(value).strip():
                text = str(value)
                break

    return {
        "row_id": int(payload.row_id),
        "title": str(row.get("title", "")) if row.get("title") is not None else "",
        "url": str(row.get("url", "")) if row.get("url") is not None else "",
        "media_name": str(row.get("media_name", "")) if row.get("media_name") is not None else "",
        "bias_score": float(row.get("bias_score")) if pd.notna(row.get("bias_score")) else None,
        "text": text or "",
    }


@app.post("/api/articles/media")
async def articles_by_media(payload: ArticlesByMediaRequest) -> dict:
    analyzed_df = _require_analyzed_source()
    filtered_df = analysis_service.apply_filters(
        analyzed_df,
        media_names=payload.media_names,
        start_date=payload.start_date,
        end_date=payload.end_date,
    )
    if "media_name" not in filtered_df.columns:
        raise HTTPException(status_code=400, detail="Dataset does not contain 'media_name'.")
    if "bias_score" not in filtered_df.columns:
        raise HTTPException(status_code=400, detail="No bias_score available. Run analysis first.")

    media_df = filtered_df[filtered_df["media_name"].astype(str) == payload.media_name].copy()
    media_df = media_df.dropna(subset=["bias_score"]).sort_values(by="bias_score", ascending=False)
    if payload.limit is not None:
        media_df = media_df.head(int(payload.limit))

    def safe_iso_date(value) -> str | None:
        try:
            if pd.isna(value):
                return None
            if hasattr(value, "date"):
                return value.date().isoformat()
            return str(value)
        except Exception:
            return None

    items = []
    for _, row in media_df.iterrows():
        items.append(
            {
                "row_id": int(row["row_id"]) if "row_id" in row and pd.notna(row["row_id"]) else None,
                "title": str(row.get("title", "")) if row.get("title") is not None else "",
                "url": str(row.get("url", "")) if row.get("url") is not None else "",
                "media_name": str(row.get("media_name", "")) if row.get("media_name") is not None else "",
                "indexed_date": safe_iso_date(row.get("indexed_date")),
                "bias_score": float(row["bias_score"]) if pd.notna(row.get("bias_score")) else None,
            }
        )

    return {"media_name": payload.media_name, "count": int(len(items)), "items": items}


@app.post("/api/articles/timeline_point")
async def articles_by_timeline_point(payload: ArticlesByTimelinePointRequest) -> dict:
    analyzed_df = _require_analyzed_source()
    filtered_df = analysis_service.apply_filters(
        analyzed_df,
        media_names=payload.media_names,
        start_date=payload.start_date,
        end_date=payload.end_date,
    )
    if "indexed_date" not in filtered_df.columns:
        raise HTTPException(status_code=400, detail="Dataset does not contain 'indexed_date'.")
    if "bias_score" not in filtered_df.columns:
        raise HTTPException(status_code=400, detail="No bias_score available. Run analysis first.")

    # Match chart label (date) against indexed_date (UTC) by day.
    day = pd.to_datetime(payload.date, errors="coerce", utc=True)
    if pd.isna(day):
        raise HTTPException(status_code=400, detail="Invalid date format.")

    df = filtered_df.copy()
    df = df.dropna(subset=["indexed_date", "bias_score"])
    df["__day"] = pd.to_datetime(df["indexed_date"], errors="coerce", utc=True).dt.date
    df = df[df["__day"] == day.date()].drop(columns=["__day"])

    if payload.media_name and payload.media_name != "Overall":
        if "media_name" not in df.columns:
            raise HTTPException(status_code=400, detail="Dataset does not contain 'media_name'.")
        df = df[df["media_name"].astype(str) == payload.media_name]

    df = df.sort_values(by="bias_score", ascending=False)
    if payload.limit is not None:
        df = df.head(int(payload.limit))

    def safe_iso_date(value) -> str | None:
        try:
            if pd.isna(value):
                return None
            if hasattr(value, "date"):
                return value.date().isoformat()
            return str(value)
        except Exception:
            return None

    items = []
    for _, row in df.iterrows():
        items.append(
            {
                "row_id": int(row["row_id"]) if "row_id" in row and pd.notna(row["row_id"]) else None,
                "title": str(row.get("title", "")) if row.get("title") is not None else "",
                "url": str(row.get("url", "")) if row.get("url") is not None else "",
                "media_name": str(row.get("media_name", "")) if row.get("media_name") is not None else "",
                "indexed_date": safe_iso_date(row.get("indexed_date")),
                "bias_score": float(row["bias_score"]) if pd.notna(row.get("bias_score")) else None,
            }
        )

    return {
        "date": payload.date,
        "media_name": payload.media_name or "Overall",
        "count": int(len(items)),
        "items": items,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=True)
