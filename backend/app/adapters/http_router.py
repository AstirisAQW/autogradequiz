from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from weakref import WeakKeyDictionary

import cv2
import numpy as np
from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from app.adapters.rapidocr_reader import DEFAULT_HEADER_OCR
from app.config import get_settings
from app.domain.exceptions import (
    ReaderNotFoundError,
    ReaderValidationError,
    ScanImageUnreadableError,
)
from app.domain.models import (
    ReadSheetResponse,
    ScanKeyResponse,
    TemplateSpecResponse,
    TemplateSummaryResponse,
)
from app.domain.templates.builder import build_template_spec_response
from app.domain.templates.catalog import (
    TEMPLATE_PDF_SOURCE_NAMES,
    get_template_spec,
    list_template_specs,
)
from app.domain.templates.geometry import TEMPLATE_SCHEMA_VERSION
from app.scanner.read_sheet import read_sheet_image, scan_master_key_image

ALLOWED_IMAGE_TYPES = {"image/png", "image/jpeg"}
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_REQUEST_BODY_BYTES = MAX_UPLOAD_BYTES + 65_536
SCAN_QUEUE_TIMEOUT_SECONDS = 15.0

reader_router = APIRouter(tags=["reader"])


class _ScanGate:
    def __init__(self, max_concurrent: int, max_pending: int) -> None:
        self._sem = asyncio.Semaphore(max_concurrent)
        self._max_pending = max_pending
        self._in_flight = 0

    @asynccontextmanager
    async def acquire(self) -> AsyncIterator[None]:
        if self._in_flight >= self._max_pending:
            raise HTTPException(
                status_code=503,
                detail="Scanner is busy. Please retry in a moment.",
            )
        self._in_flight += 1
        acquired = False
        try:
            try:
                await asyncio.wait_for(
                    self._sem.acquire(), timeout=SCAN_QUEUE_TIMEOUT_SECONDS
                )
                acquired = True
            except TimeoutError as exc:
                raise HTTPException(
                    status_code=503,
                    detail="Scanner queue timed out. Please retry in a moment.",
                ) from exc
            yield
        finally:
            if acquired:
                self._sem.release()
            self._in_flight -= 1


_SCAN_GATES: WeakKeyDictionary[asyncio.AbstractEventLoop, _ScanGate] = (
    WeakKeyDictionary()
)


def _get_scan_gate() -> _ScanGate:
    loop = asyncio.get_running_loop()
    gate = _SCAN_GATES.get(loop)
    if gate is None:
        max_concurrent = get_settings().autograde_max_concurrent_scans
        gate = _ScanGate(
            max_concurrent=max_concurrent,
            max_pending=max(4, max_concurrent * 4),
        )
        _SCAN_GATES[loop] = gate
    return gate


def _templates_root() -> Path:
    return Path(get_settings().autograde_data_dir) / "templates"


def decode_image_bytes(
    content: bytes, max_pixels: int | None = None
) -> np.ndarray:
    limit = (
        max_pixels
        if max_pixels is not None
        else get_settings().autograde_max_image_pixels
    )
    try:
        decoded = cv2.imdecode(
            np.frombuffer(content, dtype=np.uint8), cv2.IMREAD_COLOR
        )
    except cv2.error as exc:
        raise ScanImageUnreadableError(
            "Could not decode uploaded scan image."
        ) from exc
    if decoded is None:
        raise ScanImageUnreadableError("Could not decode uploaded scan image.")
    height, width = decoded.shape[:2]
    if height * width > limit:
        raise ReaderValidationError(
            f"Uploaded scan resolution ({width}x{height}) exceeds the maximum allowed size."
        )
    return decoded


def _require_allowed_image_type(file: UploadFile) -> None:
    if file.content_type not in ALLOWED_IMAGE_TYPES:
        raise ReaderValidationError(
            f"Unsupported content type: {file.content_type}"
        )


async def read_upload_bytes(file: UploadFile) -> bytes:
    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if not content or len(content) > MAX_UPLOAD_BYTES:
        raise ReaderValidationError("Invalid scan file size.")
    return content


@reader_router.get("/templates")
def list_templates_endpoint() -> list[TemplateSummaryResponse]:
    return [
        TemplateSummaryResponse(
            template_id=spec.template_id,
            template_version=TEMPLATE_SCHEMA_VERSION,
            question_count=spec.question_count,
            pdf_filename=TEMPLATE_PDF_SOURCE_NAMES[spec.template_id],
        )
        for spec in list_template_specs()
    ]


@reader_router.get("/templates/{template_id}")
def download_template_pdf_endpoint(template_id: str) -> FileResponse:
    get_template_spec(template_id)
    src_name = TEMPLATE_PDF_SOURCE_NAMES.get(template_id)
    pdf_path = _templates_root() / template_id / src_name if src_name else Path()
    if not src_name or not pdf_path.is_file():
        raise ReaderNotFoundError(
            f"Printable PDF for template '{template_id}' not found."
        )
    return FileResponse(
        path=pdf_path,
        media_type="application/pdf",
        filename=src_name,
    )


@reader_router.get("/templates/{template_id}/spec")
def get_template_spec_endpoint(template_id: str) -> TemplateSpecResponse:
    spec = get_template_spec(template_id)
    return build_template_spec_response(spec)


@reader_router.post("/read-sheet")
async def read_sheet_endpoint(
    template_id: str,
    file: UploadFile = File(...),
) -> ReadSheetResponse:
    spec = get_template_spec(template_id)
    _require_allowed_image_type(file)
    async with _get_scan_gate().acquire():
        content = await read_upload_bytes(file)
        return await run_in_threadpool(
            lambda: read_sheet_image(
                decode_image_bytes(content), spec, DEFAULT_HEADER_OCR
            )
        )


@reader_router.post("/scan-key")
async def scan_key_endpoint(
    template_id: str,
    file: UploadFile = File(...),
) -> ScanKeyResponse:
    spec = get_template_spec(template_id)
    _require_allowed_image_type(file)
    async with _get_scan_gate().acquire():
        content = await read_upload_bytes(file)
        return await run_in_threadpool(
            lambda: scan_master_key_image(decode_image_bytes(content), spec)
        )
