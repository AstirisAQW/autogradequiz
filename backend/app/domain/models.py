from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from typing import Literal

from pydantic import BaseModel

BubbleState = Literal["filled", "blank", "ambiguous", "multiple"]


class BubbleResult(Enum):
    FILLED = "filled"
    BLANK = "blank"
    AMBIGUOUS = "ambiguous"
    MULTIPLE = "multiple"


@dataclass(frozen=True)
class BubbleFill:
    mean_ink: float
    result: BubbleResult
    peak_ink: float = 0.0
    blob_ratio: float = 0.0


@dataclass(frozen=True)
class QuestionFill:
    result: BubbleResult
    marked_choices: tuple[str, ...]
    bubble_fills: tuple[tuple[str, BubbleFill], ...]
    confidence: float = 0.0


class BubbleMeasurement(BaseModel):
    mean_ink: float
    peak_ink: float
    blob_ratio: float
    result: BubbleState


class KeyVersionReading(BaseModel):
    result: BubbleState
    marked_choices: list[str]
    confidence: float
    bubbles: dict[str, BubbleMeasurement]


class QuestionReading(BaseModel):
    question_number: int
    result: BubbleState
    marked_choices: list[str]
    confidence: float
    bubbles: dict[str, BubbleMeasurement]


class HeaderFieldReading(BaseModel):
    text: str
    confidence: float


class ReadSheetResponse(BaseModel):
    template_id: str
    template_version: int
    aligned_preview_jpeg_base64: str
    key_version: KeyVersionReading
    questions: list[QuestionReading]
    header_fields: dict[str, HeaderFieldReading]


class ScanKeyResponse(BaseModel):
    template_id: str
    template_version: int
    answer_key: list[str]
    flagged_questions: list[int]


class TemplateSummaryResponse(BaseModel):
    template_id: str
    template_version: int
    question_count: int
    pdf_filename: str


class TemplatePageModel(BaseModel):
    width_mm: float
    height_mm: float
    dpi: int


class TemplateMarkerPointModel(BaseModel):
    id: str
    x: float
    y: float


class TemplateFiducialsModel(BaseModel):
    corners: list[TemplateMarkerPointModel]
    mid_markers: list[TemplateMarkerPointModel]


class TemplateTextFieldModel(BaseModel):
    id: str
    x: float
    y: float
    width: float
    height: float


class TemplateColumnModel(BaseModel):
    origin_x: float
    origin_y: float
    question_start: int
    question_end: int


class TemplateAnswerGridModel(BaseModel):
    question_count: int
    choices: list[str]
    columns: list[TemplateColumnModel]
    row_spacing: float
    choice_spacing: float
    bubble_radius: float


class TemplateKeyVersionStripModel(BaseModel):
    choices: list[str]
    origin_x: float
    origin_y: float
    choice_spacing: float
    bubble_radius: float


class TemplateSpecResponse(BaseModel):
    template_id: str
    template_version: int
    page: TemplatePageModel
    fiducials: TemplateFiducialsModel
    text_fields: list[TemplateTextFieldModel]
    answer_grid: TemplateAnswerGridModel
    key_version_strip: TemplateKeyVersionStripModel | None = None
