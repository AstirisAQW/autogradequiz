from __future__ import annotations

from app.domain.models import (
    TemplateAnswerGridModel,
    TemplateColumnModel,
    TemplateFiducialsModel,
    TemplateKeyVersionStripModel,
    TemplateMarkerPointModel,
    TemplatePageModel,
    TemplateSpecResponse,
    TemplateTextFieldModel,
)
from app.domain.templates.geometry import (
    ANSWER_CHOICES,
    FIDUCIAL_SIZE_MM,
    KEY_VERSION_BUBBLE_RADIUS_MM,
    KEY_VERSION_CHOICES,
    KEY_VERSION_ORIGIN_X_MM,
    KEY_VERSION_ORIGIN_Y_MM,
    KEY_VERSION_SPACING_MM,
    TEMPLATE_SCHEMA_VERSION,
    PageSize,
    Point,
)
from app.domain.templates.layout_spec import (
    TemplateSpec,
    TextFieldSpecMm,
)

A4_PAGE = PageSize(width_mm=210.0, height_mm=297.0, dpi=300)

FIDUCIAL_MARGIN_MM = 6.0
JSON_DECIMAL_PLACES = 6

DEFAULT_TEXT_FIELDS: tuple[TextFieldSpecMm, ...] = (
    TextFieldSpecMm(
        id="name", label="Name", x_mm=20, y_mm=18, width_mm=90, height_mm=10
    ),
    TextFieldSpecMm(
        id="date", label="Date", x_mm=130, y_mm=18, width_mm=55, height_mm=10
    ),
    TextFieldSpecMm(
        id="class", label="Class", x_mm=20, y_mm=32, width_mm=60, height_mm=10
    ),
    TextFieldSpecMm(
        id="student_id",
        label="Student ID",
        x_mm=100,
        y_mm=32,
        width_mm=85,
        height_mm=10,
    ),
)


def _round_fraction(value: float) -> float:
    return round(value, JSON_DECIMAL_PLACES)


def mm_to_fraction(x_mm: float, y_mm: float, page: PageSize) -> Point:
    return Point(x=x_mm / page.width_mm, y=y_mm / page.height_mm)


def build_corner_fiducials(page: PageSize) -> dict[str, Point]:
    margin = FIDUCIAL_MARGIN_MM
    size = FIDUCIAL_SIZE_MM
    return {
        "top_left": mm_to_fraction(margin, margin, page),
        "top_right": mm_to_fraction(page.width_mm - margin - size, margin, page),
        "bottom_left": mm_to_fraction(
            margin, page.height_mm - margin - size, page
        ),
        "bottom_right": mm_to_fraction(
            page.width_mm - margin - size,
            page.height_mm - margin - size,
            page,
        ),
    }


def build_template_spec_response(
    template_spec: TemplateSpec,
    text_field_specs: tuple[TextFieldSpecMm, ...] = DEFAULT_TEXT_FIELDS,
    page: PageSize = A4_PAGE,
) -> TemplateSpecResponse:
    corners = [
        TemplateMarkerPointModel(
            id=marker_id,
            x=_round_fraction(point.x),
            y=_round_fraction(point.y),
        )
        for marker_id, point in build_corner_fiducials(page).items()
    ]
    mid_markers = [
        TemplateMarkerPointModel(
            id=f"mid_{index}",
            x=_round_fraction(x_mm / page.width_mm),
            y=_round_fraction(y_mm / page.height_mm),
        )
        for index, (x_mm, y_mm) in enumerate(
            template_spec.mid_marker_positions_mm
        )
    ]
    text_fields = [
        TemplateTextFieldModel(
            id=field.id,
            x=_round_fraction(field.x_mm / page.width_mm),
            y=_round_fraction(field.y_mm / page.height_mm),
            width=_round_fraction(field.width_mm / page.width_mm),
            height=_round_fraction(field.height_mm / page.height_mm),
        )
        for field in text_field_specs
    ]
    columns = [
        TemplateColumnModel(
            origin_x=_round_fraction(col.origin_x_mm / page.width_mm),
            origin_y=_round_fraction(col.origin_y_mm / page.height_mm),
            question_start=col.question_start,
            question_end=col.question_end,
        )
        for col in template_spec.columns
    ]
    key_version_strip = TemplateKeyVersionStripModel(
        choices=list(KEY_VERSION_CHOICES),
        origin_x=_round_fraction(KEY_VERSION_ORIGIN_X_MM / page.width_mm),
        origin_y=_round_fraction(KEY_VERSION_ORIGIN_Y_MM / page.height_mm),
        choice_spacing=_round_fraction(KEY_VERSION_SPACING_MM / page.width_mm),
        bubble_radius=_round_fraction(
            KEY_VERSION_BUBBLE_RADIUS_MM / page.width_mm
        ),
    )
    return TemplateSpecResponse(
        template_id=template_spec.template_id,
        template_version=TEMPLATE_SCHEMA_VERSION,
        page=TemplatePageModel(
            width_mm=page.width_mm,
            height_mm=page.height_mm,
            dpi=page.dpi,
        ),
        fiducials=TemplateFiducialsModel(
            corners=corners,
            mid_markers=mid_markers,
        ),
        text_fields=text_fields,
        answer_grid=TemplateAnswerGridModel(
            question_count=template_spec.question_count,
            choices=list(ANSWER_CHOICES),
            columns=columns,
            row_spacing=_round_fraction(
                template_spec.row_spacing_mm / page.height_mm
            ),
            choice_spacing=_round_fraction(
                template_spec.choice_spacing_mm / page.width_mm
            ),
            bubble_radius=_round_fraction(
                template_spec.bubble_radius_mm / page.width_mm
            ),
        ),
        key_version_strip=key_version_strip,
    )
