from __future__ import annotations

import shutil
from pathlib import Path

import pandas as pd

from app.config import DATASETS_DIR, DEFAULT_SOURCE_FILES, UPLOADS_DIR


class DatasetService:
    def __init__(self) -> None:
        DATASETS_DIR.mkdir(parents=True, exist_ok=True)
        UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
        self._seed_default_datasets()

    def _seed_default_datasets(self) -> None:
        for src in DEFAULT_SOURCE_FILES:
            if not src.exists():
                continue
            parquet_target = DATASETS_DIR / self.parquet_name_for_source(src.name)
            if parquet_target.exists():
                continue
            try:
                if src.suffix.lower() == ".csv":
                    df = pd.read_csv(src)
                elif src.suffix.lower() == ".parquet":
                    df = pd.read_parquet(src)
                elif src.suffix.lower() == ".json":
                    df = pd.read_json(src)
                else:
                    continue
                if "full_text" not in df.columns:
                    df["full_text"] = None
                if "title" not in df.columns:
                    df["title"] = ""
                df["text"] = df["full_text"].fillna(df["title"]).fillna("")
                df = df[df["text"].astype(str).str.len() > 50].reset_index(drop=True)
                df.to_parquet(parquet_target, index=False)
            except Exception:
                # Keep startup resilient; user can still upload and process datasets.
                continue

    def list_datasets(self) -> list[str]:
        allowed = {".parquet"}
        return sorted(
            [file.name for file in DATASETS_DIR.iterdir() if file.is_file() and file.suffix.lower() in allowed]
        )

    def resolve_dataset_path(self, dataset_name: str) -> Path:
        path = (DATASETS_DIR / dataset_name).resolve()
        datasets_resolved = DATASETS_DIR.resolve()
        if not str(path).startswith(str(datasets_resolved)):
            raise ValueError("Invalid dataset path.")
        if not path.exists():
            raise FileNotFoundError(f"Dataset '{dataset_name}' was not found.")
        return path

    def load_dataset(self, path: Path) -> pd.DataFrame:
        suffix = path.suffix.lower()
        if suffix == ".csv":
            return pd.read_csv(path)
        if suffix == ".parquet":
            return pd.read_parquet(path)
        if suffix == ".json":
            return pd.read_json(path)
        raise ValueError(f"Unsupported dataset format: {suffix}")

    def save_uploaded_file(self, filename: str, content: bytes) -> Path:
        safe_name = Path(filename).name
        destination = UPLOADS_DIR / safe_name
        destination.write_bytes(content)
        return destination

    def save_to_bundled(self, source_path: Path, bundled_name: str | None = None) -> Path:
        target_name = bundled_name or source_path.name
        target = DATASETS_DIR / Path(target_name).name
        shutil.copy2(source_path, target)
        return target

    @staticmethod
    def parquet_name_for_source(source_name: str, suffix: str = "_with_texts") -> str:
        stem = Path(source_name).stem
        if stem.endswith(suffix):
            return f"{stem}.parquet"
        return f"{stem}{suffix}.parquet"

    def save_dataframe_parquet(self, df: pd.DataFrame, source_name: str, suffix: str = "_with_texts") -> Path:
        parquet_name = self.parquet_name_for_source(source_name, suffix=suffix)
        target = DATASETS_DIR / parquet_name
        df.to_parquet(target, index=False)
        return target
