from __future__ import annotations

import logging
import threading
from typing import Any

import numpy as np

logger = logging.getLogger(__name__)


def _extract_segments(output: Any) -> list[tuple[float, str, float]]:
    txts = getattr(output, "txts", None)
    if not txts:
        return []
    scores = getattr(output, "scores", None) or [0.0] * len(txts)
    boxes = getattr(output, "boxes", None)
    segments: list[tuple[float, str, float]] = []
    for index, raw_text in enumerate(txts):
        cleaned = str(raw_text or "").strip()
        if not cleaned:
            continue
        score = float(scores[index]) if index < len(scores) else 0.0
        left_x = float(index)
        if boxes is not None and index < len(boxes):
            box = boxes[index]
            try:
                left_x = float(min(pt[0] for pt in box))
            except (TypeError, IndexError, ValueError):
                left_x = float(index)
        segments.append((left_x, cleaned, score))
    segments.sort(key=lambda item: item[0])
    return segments


class RapidOcrHeaderReader:
    """Lazy-loaded, thread-safe RapidOCR adapter for single-line header fields.

    Privacy guarantee: never logs image pixels, buffers, or recognized text.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._engine: Any = None
        self._init_error_logged = False

    def _get_engine(self) -> Any:
        if self._engine is None:
            from rapidocr import RapidOCR

            logging.getLogger("RapidOCR").setLevel(logging.WARNING)
            self._engine = RapidOCR(params={"Global.log_level": "warning"})
            self._init_error_logged = False
        return self._engine

    def __call__(self, crop: np.ndarray) -> tuple[str, float]:
        if crop.size == 0:
            return "", 0.0
        with self._lock:
            try:
                engine = self._get_engine()
            except Exception as exc:
                if not self._init_error_logged:
                    logger.warning(
                        "RapidOCR initialization failed (%s).",
                        type(exc).__name__,
                    )
                    self._init_error_logged = True
                return "", 0.0
            try:
                det_output = engine(
                    crop, use_det=True, use_cls=False, use_rec=True
                )
                segments = _extract_segments(det_output)
                if not segments:
                    rec_output = engine(
                        crop, use_det=False, use_cls=False, use_rec=True
                    )
                    segments = _extract_segments(rec_output)
            except Exception as exc:
                logger.warning(
                    "RapidOCR inference failed (%s).", type(exc).__name__
                )
                return "", 0.0

        if not segments:
            return "", 0.0
        text = " ".join(part for _, part, _ in segments)
        avg_confidence = sum(score for _, _, score in segments) / len(segments)
        return text, float(avg_confidence)


DEFAULT_HEADER_OCR = RapidOcrHeaderReader()
