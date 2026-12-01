from __future__ import annotations

import logging
from collections.abc import Callable

import numpy as np

from app.domain.models import HeaderFieldReading
from app.domain.templates.builder import A4_PAGE, DEFAULT_TEXT_FIELDS
from app.domain.templates.geometry import PageSize, mm_to_px
from app.scanner.classifier import to_grayscale

logger = logging.getLogger(__name__)
HeaderTextReader = Callable[[np.ndarray], tuple[str, float]]

TEXT_BOX_OCR_INSET_PX = 8
TEXT_BOX_INK_INSET_PX = 16
TEXT_BOX_INK_DARK_OFFSET = 50
TEXT_BOX_MIN_INK_SHARE = 0.01


def box_has_ink(
    image: np.ndarray, x0: int, y0: int, x1: int, y1: int
) -> bool:
    interior = image[
        y0 + TEXT_BOX_INK_INSET_PX : y1 - TEXT_BOX_INK_INSET_PX,
        x0 + TEXT_BOX_INK_INSET_PX : x1 - TEXT_BOX_INK_INSET_PX,
    ]
    if interior.size == 0:
        return False
    gray = to_grayscale(interior)
    dark_share = float(
        np.mean(gray < float(np.median(gray)) - TEXT_BOX_INK_DARK_OFFSET)
    )
    return dark_share >= TEXT_BOX_MIN_INK_SHARE


def _normalize_reading(raw_text: str, raw_confidence: float) -> HeaderFieldReading:
    cleaned = " ".join((raw_text or "").strip().split())
    if sum(1 for ch in cleaned if ch.isalnum()) < 2:
        return HeaderFieldReading(text="", confidence=0.0)
    clamped = max(0.0, min(1.0, float(raw_confidence)))
    return HeaderFieldReading(text=cleaned, confidence=round(clamped, 4))


def _safe_read_crop(
    crop: np.ndarray, ocr_reader: HeaderTextReader
) -> HeaderFieldReading:
    if crop.size == 0:
        return HeaderFieldReading(text="", confidence=0.0)
    try:
        text, confidence = ocr_reader(crop)
    except Exception as exc:
        logger.warning("Header OCR failed (%s).", type(exc).__name__)
        return HeaderFieldReading(text="", confidence=0.0)
    return _normalize_reading(text, confidence)


def read_header_fields(
    image: np.ndarray,
    ocr_reader: HeaderTextReader,
    page: PageSize = A4_PAGE,
) -> dict[str, HeaderFieldReading]:
    readings: dict[str, HeaderFieldReading] = {}
    for field in DEFAULT_TEXT_FIELDS:
        x0, y0 = mm_to_px(field.x_mm, field.y_mm, page)
        x1, y1 = mm_to_px(
            field.x_mm + field.width_mm, field.y_mm + field.height_mm, page
        )
        if not box_has_ink(image, x0, y0, x1, y1):
            readings[field.id] = HeaderFieldReading(text="", confidence=0.0)
            continue
        crop = image[
            y0 + TEXT_BOX_OCR_INSET_PX : y1 - TEXT_BOX_OCR_INSET_PX,
            x0 + TEXT_BOX_OCR_INSET_PX : x1 - TEXT_BOX_OCR_INSET_PX,
        ]
        readings[field.id] = _safe_read_crop(crop, ocr_reader)
    return readings
