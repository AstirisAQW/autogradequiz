from __future__ import annotations

import base64

import cv2
import numpy as np

from app.domain.models import (
    BubbleMeasurement,
    BubbleResult,
    KeyVersionReading,
    QuestionFill,
    QuestionReading,
    ReadSheetResponse,
    ScanKeyResponse,
)
from app.domain.templates.builder import A4_PAGE
from app.domain.templates.geometry import TEMPLATE_SCHEMA_VERSION
from app.domain.templates.layout_spec import TemplateSpec
from app.scanner.aligner import align_scan
from app.scanner.classifier import (
    calibrate_sheet_ink,
    classify_key_version,
    classify_sheet,
    to_grayscale,
)
from app.scanner.header_reader import HeaderTextReader, read_header_fields


def encode_downscaled_jpeg_bytes(
    image: np.ndarray, max_dim: int = 1200
) -> bytes:
    height, width = image.shape[:2]
    largest = max(height, width)
    preview = image
    if largest > max_dim:
        scale = max_dim / largest
        preview = cv2.resize(
            image,
            (
                max(1, int(round(width * scale))),
                max(1, int(round(height * scale))),
            ),
            interpolation=cv2.INTER_AREA,
        )
    ok, buf = cv2.imencode(".jpg", preview, [cv2.IMWRITE_JPEG_QUALITY, 80])
    if not ok:
        raise RuntimeError("Failed to encode aligned preview JPEG.")
    return buf.tobytes()


def _bubbles_payload(fill: QuestionFill) -> dict[str, BubbleMeasurement]:
    return {
        choice: BubbleMeasurement(
            mean_ink=round(bf.mean_ink, 4),
            peak_ink=round(bf.peak_ink, 4),
            blob_ratio=round(bf.blob_ratio, 4),
            result=bf.result.value,
        )
        for choice, bf in fill.bubble_fills
    }


def read_sheet_image(
    decoded_image: np.ndarray,
    template_spec: TemplateSpec,
    ocr_reader: HeaderTextReader,
) -> ReadSheetResponse:
    aligned = align_scan(decoded_image, template_spec)
    ink_map = calibrate_sheet_ink(to_grayscale(aligned), A4_PAGE)
    kv_fill = classify_key_version(aligned, A4_PAGE, ink_map=ink_map)
    question_fills = classify_sheet(aligned, template_spec, ink_map=ink_map)
    del ink_map
    preview_b64 = base64.b64encode(
        encode_downscaled_jpeg_bytes(aligned)
    ).decode("ascii")
    header_fields = read_header_fields(aligned, ocr_reader, A4_PAGE)

    questions = [
        QuestionReading(
            question_number=q_num,
            result=question_fills[q_num].result.value,
            marked_choices=list(question_fills[q_num].marked_choices),
            confidence=round(question_fills[q_num].confidence, 4),
            bubbles=_bubbles_payload(question_fills[q_num]),
        )
        for q_num in range(1, template_spec.question_count + 1)
    ]

    return ReadSheetResponse(
        template_id=template_spec.template_id,
        template_version=TEMPLATE_SCHEMA_VERSION,
        aligned_preview_jpeg_base64=preview_b64,
        key_version=KeyVersionReading(
            result=kv_fill.result.value,
            marked_choices=list(kv_fill.marked_choices),
            confidence=round(kv_fill.confidence, 4),
            bubbles=_bubbles_payload(kv_fill),
        ),
        questions=questions,
        header_fields=header_fields,
    )


def scan_master_key_image(
    decoded_image: np.ndarray,
    template_spec: TemplateSpec,
) -> ScanKeyResponse:
    aligned_gray = align_scan(to_grayscale(decoded_image), template_spec)
    fills = classify_sheet(aligned_gray, template_spec)
    answer_key: list[str] = []
    flagged_questions: list[int] = []
    for q_num in range(1, template_spec.question_count + 1):
        fill = fills[q_num]
        answer_key.append("+".join(fill.marked_choices))
        if fill.result != BubbleResult.FILLED:
            flagged_questions.append(q_num)

    return ScanKeyResponse(
        template_id=template_spec.template_id,
        template_version=TEMPLATE_SCHEMA_VERSION,
        answer_key=answer_key,
        flagged_questions=flagged_questions,
    )
