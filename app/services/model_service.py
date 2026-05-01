from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import joblib
import numpy as np

from app.config import MODEL_CANDIDATE_DIRS


BIAS_CLASSES = ["Center", "Lean Left", "Lean Right", "Left", "Right"]


@dataclass
class BiasPrediction:
    bias_score: float
    probabilities: dict[str, float]
    mode: str


class ModelService:
    def __init__(self) -> None:
        self._vectorizer = None
        self._model = None
        self._label_encoder = None
        self._active_model_dir: Path | None = None
        self._load_status = self._try_load_linearsvc_artifacts()

    @property
    def load_status(self) -> str:
        return self._load_status

    def _try_load_linearsvc_artifacts(self) -> str:
        for model_dir in MODEL_CANDIDATE_DIRS:
            vectorizer_path = model_dir / "tfidf_vectorizer.pkl"
            model_path = model_dir / "linearsvc_model.pkl"
            label_path = model_dir / "label_encoder.pkl"
            if not (vectorizer_path.exists() and model_path.exists() and label_path.exists()):
                continue
            self._vectorizer = joblib.load(vectorizer_path)
            self._model = joblib.load(model_path)
            self._label_encoder = joblib.load(label_path)
            self._active_model_dir = model_dir
            return f"linearsvc_loaded:\n{Path(*model_dir.parts[-3:])}"
        return "linearsvc_missing"

    @staticmethod
    def _softmax(x: np.ndarray) -> np.ndarray:
        shifted = x - np.max(x)
        exp_values = np.exp(shifted)
        return exp_values / exp_values.sum()

    @staticmethod
    def _score_from_probabilities(probabilities: dict[str, float]) -> float:
        right = probabilities.get("Left", 0.0)
        center = probabilities.get("Center", 0.0)
        left = probabilities.get("Right", 0.0)
        right_lean = probabilities.get("Lean Left", 0.0)
        left_lean = probabilities.get("Lean Right", 0.0)
        denominator = left + right + left_lean + right_lean
        if denominator <= 0:
            return 0.0
        _ = center
        raw_score = ((left * 10) + (left_lean * 5) - (right_lean * 5) - (right * 10)) / denominator
        return float(np.clip(raw_score, -10.0, 10.0))

    def predict_bias(self, text: str) -> BiasPrediction:
        if self._vectorizer is None or self._model is None or self._label_encoder is None:
            raise RuntimeError(
                "LinearSVC model artifacts are not loaded. "
                "Expected files: tfidf_vectorizer.pkl, linearsvc_model.pkl, label_encoder.pkl."
            )

        vectorized = self._vectorizer.transform([text])
        scores = self._model.decision_function(vectorized)[0]
        probabilities_array = self._softmax(np.array(scores))
        classes = [str(item) for item in self._label_encoder.classes_]
        probabilities = {
            label: float(probabilities_array[index])
            for index, label in enumerate(classes)
            if index < len(probabilities_array)
        }
        for bias_class in BIAS_CLASSES:
            probabilities.setdefault(bias_class, 0.0)
        bias_score = self._score_from_probabilities(probabilities)
        return BiasPrediction(bias_score=bias_score, probabilities=probabilities, mode="linearsvc")
