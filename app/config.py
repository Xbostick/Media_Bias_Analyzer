from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[1]
DATASETS_DIR = ROOT_DIR / "datasets"
UPLOADS_DIR = ROOT_DIR / "uploads"

MODEL_CANDIDATE_DIRS = [
    ROOT_DIR / "media-political-bias" / "models" / "linearsvc",
    ROOT_DIR / "models" / "linearsvc",
]

# Default concurrency for URL text extraction when env var URL_EXTRACT_WORKERS is not set.
# This is multiplied by CPU count at runtime and still capped in the endpoint.
URL_EXTRACT_WORKERS_PER_CPU = 5
URL_EXTRACT_WORKERS_MIN = 4
URL_EXTRACT_WORKERS_MAX = 32

DEFAULT_SOURCE_FILES = [
 
]
