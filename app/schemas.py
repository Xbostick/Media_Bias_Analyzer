from __future__ import annotations

from pydantic import BaseModel, Field


class SelectDatasetRequest(BaseModel):
    name: str = Field(..., min_length=1)


class AnalyzeRequest(BaseModel):
    extract_from_urls: bool = False


class VisualizeRequest(BaseModel):
    media_names: list[str] = Field(default_factory=list)
    start_date: str | None = None
    end_date: str | None = None
    # Optional UI theming. Frontend may omit these; backend endpoint still references them.
    palette: dict[str, str] | None = None
    custom_color: str | None = None


class ArticlesInHistogramBinRequest(BaseModel):
    bin_index: int = Field(..., ge=0, le=19)
    media_label: str | None = None
    media_names: list[str] = Field(default_factory=list)
    start_date: str | None = None
    end_date: str | None = None
    limit: int | None = Field(default=None, ge=1, le=20000)


class ArticleTextRequest(BaseModel):
    row_id: int = Field(..., ge=0)


class ArticlesByMediaRequest(BaseModel):
    media_name: str = Field(..., min_length=1)
    media_names: list[str] = Field(default_factory=list)
    start_date: str | None = None
    end_date: str | None = None
    limit: int | None = Field(default=None, ge=1, le=20000)


class ArticlesByTimelinePointRequest(BaseModel):
    date: str = Field(..., min_length=1)  # YYYY-MM-DD from chart label
    media_name: str | None = None  # null means "Overall" (all visible media)
    media_names: list[str] = Field(default_factory=list)
    start_date: str | None = None
    end_date: str | None = None
    limit: int | None = Field(default=None, ge=1, le=20000)
