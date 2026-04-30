# Media Bias Analyzer

Web application for exploring and analyzing political bias signals in news article datasets. The app provides a browser UI and a JSON API built with FastAPI.

## Features
- Upload a dataset or select a bundled dataset
- Run analysis and view summary + interactive charts in the UI
- Filter by media and date range and inspect articles behind bins/points
- Stream analysis progress for long-running URL text extraction

## Requirements (.venv)
- Python 3.12


## Models used for predictions
The prediction pipeline uses model artifacts from the `media-political-bias` project:
- Repository: `https://github.com/rijulpaul/media-political-bias`

Can be submoduled or 
```bash
git clone https://github.com/rijulpaul/media-political-bias
```

## Run locally 
```bash
git clone https://github.com/Xbostick/Media_Bias_Analyzer.git
cd Media_Bias_Analyzer
```

Set up the virtual enviroment:
```bash
python -m venv .venv
```

Activate the virtual environment:

```bash
source .venv/bin/activate
```

Set requirments:
```bash
pip install -r requirements.txt
```

Start the server:

```bash
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Open:
- UI: `http://127.0.0.1:8000/`

## API overview
- `GET /api/datasets`: list bundled datasets
- `POST /api/datasets/select`: select a bundled dataset
- `POST /api/datasets/upload`: upload a dataset file
- `POST /api/analyze`: run analysis (optionally extracting text from URLs)
- `POST /api/analyze_stream`: run analysis with server-sent events progress
- `GET /api/filters`: available filters after analysis
- `POST /api/visualize`: apply filters and get updated charts
- `POST /api/articles/bin`: inspect articles from a histogram bin
- `POST /api/articles/timeline_point`: inspect articles for a timeline date
- `POST /api/articles/media`: inspect top articles for a media outlet
- `POST /api/articles/text`: fetch text for a specific article row

## Dataset expectations
The application expects a tabular dataset (CSV or parquet) with some of the following columns:
- `title` (optional)
- `url` (optional; used for text extraction when enabled)
- `full_text` (optional)
- `indexed_date` (optional; used for timelines/date filters)
- `media_name` (optional; used for media filters)

If `full_text` is missing, the app can build text from `title` and/or extract from `url` (when enabled).

## Project layout
```
Media Bias Analyzer/
  app/
  datasets/
  models/
  uploads/
```

