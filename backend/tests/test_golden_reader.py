from __future__ import annotations

import base64
import json
from pathlib import Path

import pytest

from app.domain.templates.catalog import get_template_spec
from app.domain.templates.geometry import ANSWER_CHOICES, TEMPLATE_SCHEMA_VERSION
from app.scanner.read_sheet import read_sheet_image
from tests.synthetic_sheets.generator import generate_synthetic_sheet

GOLDEN_PATH = Path(__file__).resolve().parent / "golden_read_vectors.json"
GOLDEN_CASES = json.loads(GOLDEN_PATH.read_text(encoding="utf-8"))


@pytest.mark.parametrize("case_name", sorted(GOLDEN_CASES.keys()))
def test_read_sheet_matches_golden_vectors(case_name: str):
    expected = GOLDEN_CASES[case_name]
    spec = get_template_spec(expected["template_id"])
    sheet = generate_synthetic_sheet(
        spec,
        seed=expected["seed"],
        key_version=expected["expected_key_version"],
    )

    response = read_sheet_image(
        sheet.image,
        spec,
        ocr_reader=lambda _crop: ("", 0.0),
    )

    assert response.template_id == spec.template_id
    assert response.template_version == TEMPLATE_SCHEMA_VERSION

    jpeg_bytes = base64.b64decode(response.aligned_preview_jpeg_base64)
    assert jpeg_bytes[:2] == b"\xff\xd8"

    assert response.key_version.result == expected["key_version"]["result"]
    assert (
        response.key_version.marked_choices == expected["key_version"]["marked"]
    )
    assert set(response.key_version.bubbles.keys()) == {"A", "B", "C", "D"}

    assert len(response.questions) == spec.question_count
    actual_questions = [
        {
            "q": q.question_number,
            "r": q.result,
            "m": q.marked_choices,
        }
        for q in response.questions
    ]
    assert actual_questions == expected["questions"]

    for q in response.questions:
        assert set(q.bubbles.keys()) == set(ANSWER_CHOICES)
        for measurement in q.bubbles.values():
            assert 0.0 <= measurement.mean_ink <= 1.0
            assert 0.0 <= measurement.peak_ink <= 1.0
            assert 0.0 <= measurement.blob_ratio <= 1.0
