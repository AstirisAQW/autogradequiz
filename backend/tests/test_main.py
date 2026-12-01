from __future__ import annotations

import asyncio
import base64
import logging
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import _resolve_opencv_pixel_limit
from app.adapters.http_router import (
    MAX_REQUEST_BODY_BYTES,
    MAX_UPLOAD_BYTES,
    _ScanGate,
    decode_image_bytes,
)
from app.adapters.renderer import (
    blank_canvas,
    draw_text_field_values,
    render_sheet,
)
from app.config import get_settings
from app.domain.exceptions import ReaderValidationError
from app.domain.templates.builder import A4_PAGE
from app.domain.templates.catalog import TWENTY_QUESTIONS
from app.domain.templates.geometry import (
    TEMPLATE_SCHEMA_VERSION,
    bubble_position_px,
    bubble_radius_px,
    key_version_bubble_position_px,
    key_version_bubble_radius_px,
)
from app.main import app
from tests.synthetic_sheets.mark_drawing import draw_perfect_mark


def _encode_png(image: Any) -> bytes:
    ok, buf = cv2.imencode(".png", image)
    assert ok
    return buf.tobytes()


def _encode_jpeg(image: Any) -> bytes:
    ok, buf = cv2.imencode(".jpg", image)
    assert ok
    return buf.tobytes()


def test_health_and_favicon():
    client = TestClient(app)

    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/favicon.ico").status_code == 204


def test_templates_listing_spec_and_pdf_endpoints():
    client = TestClient(app)

    list_resp = client.get("/templates")
    assert list_resp.status_code == 200
    items = list_resp.json()
    assert {item["template_id"] for item in items} == {
        "20q_a4",
        "50q_a4",
        "100q_a4",
    }
    assert all(
        item["template_version"] == TEMPLATE_SCHEMA_VERSION for item in items
    )

    spec_resp = client.get("/templates/20q_a4/spec")
    assert spec_resp.status_code == 200
    spec_body = spec_resp.json()
    assert spec_body["template_id"] == "20q_a4"
    assert spec_body["template_version"] == TEMPLATE_SCHEMA_VERSION
    assert spec_body["answer_grid"]["question_count"] == 20
    assert spec_body["key_version_strip"]["choices"] == ["A", "B", "C", "D"]

    pdf_resp = client.get("/templates/20q_a4")
    assert pdf_resp.status_code == 200
    assert pdf_resp.content[:4] == b"%PDF"

    assert client.get("/templates/unknown").status_code == 422
    assert client.get("/templates/unknown/spec").status_code == 422


def test_scan_key_endpoint_and_upload_validation():
    client = TestClient(app)

    canvas = render_sheet(TWENTY_QUESTIONS, page=A4_PAGE)
    radius_px = bubble_radius_px(TWENTY_QUESTIONS, A4_PAGE)
    for q in range(1, 21):
        draw_perfect_mark(
            canvas, bubble_position_px(TWENTY_QUESTIONS, q, 0, A4_PAGE), radius_px
        )
    valid_img = _encode_png(canvas)

    key_resp = client.post(
        "/scan-key?template_id=20q_a4",
        files={"file": ("key.png", valid_img, "image/png")},
    )
    assert key_resp.status_code == 200
    body = key_resp.json()
    assert body["template_version"] == TEMPLATE_SCHEMA_VERSION
    assert body["answer_key"] == ["A"] * 20
    assert body["flagged_questions"] == []

    jpeg_resp = client.post(
        "/scan-key?template_id=20q_a4",
        files={"file": ("key.jpg", _encode_jpeg(canvas), "image/jpeg")},
    )
    assert jpeg_resp.status_code == 200
    assert jpeg_resp.json()["answer_key"] == ["A"] * 20

    assert (
        client.post(
            "/scan-key?template_id=20q_a4",
            files={"file": ("empty.png", b"", "image/png")},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/scan-key?template_id=20q_a4",
            files={"file": ("notes.txt", b"not an image", "text/plain")},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/scan-key?template_id=20q_a4",
            files={"file": ("corrupt.png", b"bad-bytes", "image/png")},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/scan-key?template_id=20q_a4",
            files={
                "file": (
                    "blank.png",
                    _encode_png(blank_canvas(A4_PAGE)),
                    "image/png",
                )
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/scan-key?template_id=unknown_template",
            files={"file": ("sheet.png", valid_img, "image/png")},
        ).status_code
        == 422
    )
    oversized = b"\x89PNG\r\n\x1a\n" + b"0" * MAX_UPLOAD_BYTES
    assert (
        client.post(
            "/scan-key?template_id=20q_a4",
            files={"file": ("huge.png", oversized, "image/png")},
        ).status_code
        == 422
    )
    too_large_body = b"0" * (MAX_REQUEST_BODY_BYTES + 1024)
    too_large_resp = client.post(
        "/scan-key?template_id=20q_a4",
        content=too_large_body,
        headers={
            "content-type": "application/octet-stream",
            "origin": "http://localhost:3000",
        },
    )
    assert too_large_resp.status_code == 413
    assert (
        too_large_resp.headers.get("access-control-allow-origin")
        == "http://localhost:3000"
    )


def test_scan_key_flags_blank_and_multiple_marked_questions():
    client = TestClient(app)

    canvas = render_sheet(TWENTY_QUESTIONS, page=A4_PAGE)
    radius_px = bubble_radius_px(TWENTY_QUESTIONS, A4_PAGE)
    # Q1: blank; Q2: A + B; Q3..Q20: C
    draw_perfect_mark(
        canvas, bubble_position_px(TWENTY_QUESTIONS, 2, 0, A4_PAGE), radius_px
    )
    draw_perfect_mark(
        canvas, bubble_position_px(TWENTY_QUESTIONS, 2, 1, A4_PAGE), radius_px
    )
    for q in range(3, 21):
        draw_perfect_mark(
            canvas, bubble_position_px(TWENTY_QUESTIONS, q, 2, A4_PAGE), radius_px
        )

    resp = client.post(
        "/scan-key?template_id=20q_a4",
        files={"file": ("flagged_key.png", _encode_png(canvas), "image/png")},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["answer_key"][0] == ""
    assert body["answer_key"][1] == "A+B"
    assert body["answer_key"][2:] == ["C"] * 18
    assert body["flagged_questions"] == [1, 2]


def test_read_sheet_endpoint_returns_measurements_ocr_and_logs_no_pii(
    caplog: pytest.LogCaptureFixture,
):
    client = TestClient(app)

    canvas = render_sheet(TWENTY_QUESTIONS, page=A4_PAGE)
    draw_text_field_values(
        canvas,
        {
            "name": "Ada Lovelace",
            "student_id": "10021",
            "class": "10-Rizal",
            "date": "2026-11-25",
        },
        page=A4_PAGE,
    )
    draw_perfect_mark(
        canvas,
        key_version_bubble_position_px(1, A4_PAGE),
        key_version_bubble_radius_px(A4_PAGE),
    )
    radius_px = bubble_radius_px(TWENTY_QUESTIONS, A4_PAGE)
    for q in range(1, 21):
        choice_idx = (q - 1) % 5
        draw_perfect_mark(
            canvas,
            bubble_position_px(TWENTY_QUESTIONS, q, choice_idx, A4_PAGE),
            radius_px,
        )

    with caplog.at_level(logging.DEBUG):
        resp = client.post(
            "/read-sheet?template_id=20q_a4",
            files={"file": ("sheet.png", _encode_png(canvas), "image/png")},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["template_id"] == "20q_a4"
    assert body["template_version"] == TEMPLATE_SCHEMA_VERSION
    assert body["key_version"]["result"] == "filled"
    assert body["key_version"]["marked_choices"] == ["B"]
    assert len(body["questions"]) == 20
    assert body["questions"][0]["result"] == "filled"
    assert body["questions"][0]["marked_choices"] == ["A"]
    assert body["questions"][0]["bubbles"]["A"]["mean_ink"] > 0.5
    assert body["questions"][0]["bubbles"]["B"]["result"] == "blank"

    preview_bytes = base64.b64decode(body["aligned_preview_jpeg_base64"])
    assert preview_bytes[:2] == b"\xff\xd8"

    assert "Ada" in body["header_fields"]["name"]["text"]
    assert body["header_fields"]["name"]["confidence"] > 0.5
    assert "10021" in body["header_fields"]["student_id"]["text"]

    all_logs = "\n".join(record.getMessage() for record in caplog.records)
    assert "Ada Lovelace" not in all_logs
    assert "10021" not in all_logs


def test_template_pdf_returns_404_when_asset_missing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    client = TestClient(app)
    try:
        monkeypatch.setenv("AUTOGRADE_DATA_DIR", str(tmp_path))
        get_settings.cache_clear()
        resp = client.get("/templates/20q_a4")
        assert resp.status_code == 404
        assert "not found" in resp.json()["detail"].lower()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


def test_read_sheet_rejects_oversized_pixel_dimensions(
    monkeypatch: pytest.MonkeyPatch,
):
    # 1200x1200 = 1.44M pixels compresses to a tiny PNG (<10 KB) but exceeds a 1M pixel cap.
    img = np.full((1200, 1200, 3), 255, dtype=np.uint8)
    png_bytes = _encode_png(img)

    with pytest.raises(ReaderValidationError, match="resolution"):
        decode_image_bytes(png_bytes, max_pixels=1_000_000)

    client = TestClient(app)
    try:
        monkeypatch.setenv("AUTOGRADE_MAX_IMAGE_PIXELS", "1000000")
        get_settings.cache_clear()
        assert get_settings() is get_settings()
        resp = client.post(
            "/read-sheet?template_id=20q_a4",
            files={"file": ("big_dims.png", png_bytes, "image/png")},
        )
        assert resp.status_code == 422
        assert "resolution" in resp.json()["detail"].lower()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


def test_scan_gate_caps_concurrency_and_rejects_overload():
    async def run() -> None:
        gate = _ScanGate(max_concurrent=1, max_pending=2)
        started = asyncio.Event()
        release = asyncio.Event()
        active = 0
        peak = 0

        async def worker() -> None:
            nonlocal active, peak
            async with gate.acquire():
                active += 1
                peak = max(peak, active)
                started.set()
                await release.wait()
                active -= 1

        t1 = asyncio.create_task(worker())
        await started.wait()
        t2 = asyncio.create_task(worker())
        await asyncio.sleep(0)

        with pytest.raises(HTTPException) as exc_info:
            async with gate.acquire():
                pass
        assert exc_info.value.status_code == 503

        release.set()
        await asyncio.gather(t1, t2)
        assert peak == 1

    asyncio.run(run())


def test_resolve_opencv_pixel_limit_reads_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("AUTOGRADE_MAX_IMAGE_PIXELS", "50000000")
    assert _resolve_opencv_pixel_limit() == "50000000"

    monkeypatch.setenv("AUTOGRADE_MAX_IMAGE_PIXELS", "not-a-number")
    assert _resolve_opencv_pixel_limit() == "25000000"
