from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[1]
DATASETS_DIR = ROOT_DIR / "datasets"
UPLOADS_DIR = ROOT_DIR / "uploads"

MODEL_CANDIDATE_DIRS = [
    ROOT_DIR / "media-political-bias" / "models" / "linearsvc",
    ROOT_DIR / "models" / "linearsvc",
]

DEFAULT_SOURCE_FILES = [
    ROOT_DIR / "news.csv",
    ROOT_DIR / "bigBlackCock.csv",
]
