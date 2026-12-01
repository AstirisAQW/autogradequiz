from __future__ import annotations

import logging

import cv2
import numpy as np
import pytest

from app.adapters.rapidocr_reader import RapidOcrHeaderReader
from app.adapters.renderer import draw_text_field_values, render_sheet
from app.domain.templates.builder import A4_PAGE
from app.domain.templates.catalog import TWENTY_QUESTIONS
from app.scanner.header_reader import read_header_fields


def test_header_reader_skips_blank_boxes_and_filters_short_noise():
    canvas = render_sheet(TWENTY_QUESTIONS, page=A4_PAGE)
    draw_text_field_values(
        canvas,
        {"name": "Ada Lovelace", "student_id": "10042"},
        page=A4_PAGE,
    )

    calls = 0

    def fake_ocr(_crop: np.ndarray) -> tuple[str, float]:
        nonlocal calls
        calls += 1
        if calls == 1:
            return "  Ada   Lovelace ", 0.94123
        return "X", 0.99

    readings = read_header_fields(canvas, fake_ocr, page=A4_PAGE)

    assert calls == 2
    assert readings["name"].text == "Ada Lovelace"
    assert readings["name"].confidence == pytest.approx(0.9412)
    assert readings["student_id"].text == ""
    assert readings["student_id"].confidence == 0.0
    assert readings["date"].text == ""
    assert readings["class"].text == ""


def test_header_reader_recovers_and_logs_warning_without_pii_if_adapter_raises(
    caplog: pytest.LogCaptureFixture,
):
    canvas = render_sheet(TWENTY_QUESTIONS, page=A4_PAGE)
    draw_text_field_values(canvas, {"name": "Grace Hopper"}, page=A4_PAGE)

    def broken_ocr(_crop: np.ndarray) -> tuple[str, float]:
        raise RuntimeError("transient inference failure")

    with caplog.at_level(logging.WARNING):
        readings = read_header_fields(canvas, broken_ocr, page=A4_PAGE)
    assert readings["name"].text == ""
    assert readings["name"].confidence == 0.0
    messages = "\n".join(r.getMessage() for r in caplog.records)
    assert "RuntimeError" in messages
    assert "Grace Hopper" not in messages


def test_rapidocr_logs_init_failure_once_without_pii(
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
):
    reader = RapidOcrHeaderReader()

    def boom() -> object:
        raise OSError("offline model download blocked")

    monkeypatch.setattr(reader, "_get_engine", boom)
    crop = np.full((60, 200, 3), 255, dtype=np.uint8)

    with caplog.at_level(logging.WARNING):
        assert reader(crop) == ("", 0.0)
        assert reader(crop) == ("", 0.0)

    init_warnings = [
        r.getMessage()
        for r in caplog.records
        if "initialization failed" in r.getMessage()
    ]
    assert len(init_warnings) == 1
    assert "OSError" in init_warnings[0]


def test_rapidocr_reads_rendered_header_text_without_logging_pii(
    caplog: pytest.LogCaptureFixture,
):
    reader = RapidOcrHeaderReader()
    canvas = render_sheet(TWENTY_QUESTIONS, page=A4_PAGE)
    draw_text_field_values(
        canvas,
        {
            "name": "Ana Cruz",
            "date": "2026-11-25",
            "class": "10-Rizal",
            "student_id": "10042",
        },
        page=A4_PAGE,
    )

    with caplog.at_level(logging.DEBUG):
        readings = read_header_fields(canvas, reader, page=A4_PAGE)

    assert "Ana" in readings["name"].text
    assert "Cruz" in readings["name"].text
    assert readings["name"].confidence > 0.5
    assert "10042" in readings["student_id"].text
    assert readings["student_id"].confidence > 0.5

    all_logs = "\n".join(record.getMessage() for record in caplog.records)
    assert "Ana Cruz" not in all_logs
    assert "10042" not in all_logs


def test_rapidocr_handles_empty_or_blank_crop():
    reader = RapidOcrHeaderReader()
    blank = np.full((60, 200, 3), 255, dtype=np.uint8)
    text, conf = reader(blank)
    assert text == ""
    assert conf == 0.0

    crop = np.full((80, 360, 3), 255, dtype=np.uint8)
    cv2.putText(
        crop,
        "Ana Cruz",
        (20, 56),
        cv2.FONT_HERSHEY_SIMPLEX,
        1.2,
        (0, 0, 0),
        2,
    )
    text_out, conf_out = reader(crop)
    assert "Ana" in text_out
    assert conf_out > 0.5
