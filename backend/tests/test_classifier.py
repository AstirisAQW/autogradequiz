import cv2
import numpy as np

from app.adapters.renderer import render_sheet
from app.domain.models import BubbleResult
from app.domain.templates.builder import A4_PAGE
from app.domain.templates.catalog import (
    FIFTY_QUESTIONS,
    HUNDRED_QUESTIONS,
    TWENTY_QUESTIONS,
)
from app.domain.templates.geometry import bubble_position_px, bubble_radius_px
from app.scanner.classifier import DEFAULT_THRESHOLDS, classify_sheet
from tests.synthetic_sheets.mark_drawing import draw_marks_for_plan
from tests.synthetic_sheets.question_plan import (
    QuestionMarkKind,
    generate_question_plans,
)

SEED_WITH_EVERY_MARK_KIND = 0


def _classified_ground_truth():
    rng = np.random.default_rng(SEED_WITH_EVERY_MARK_KIND)
    canvas = render_sheet(HUNDRED_QUESTIONS, page=A4_PAGE)
    radius_px = bubble_radius_px(HUNDRED_QUESTIONS, A4_PAGE)

    question_plans = generate_question_plans(HUNDRED_QUESTIONS, rng)
    for plan in question_plans:
        draw_marks_for_plan(canvas, HUNDRED_QUESTIONS, plan, radius_px, A4_PAGE, rng)

    question_fills = classify_sheet(canvas, HUNDRED_QUESTIONS, A4_PAGE)
    return question_plans, question_fills


def test_perfect_marks_classify_as_filled_with_the_marked_choice():
    question_plans, question_fills = _classified_ground_truth()

    for plan in question_plans:
        if plan.mark_kind == QuestionMarkKind.PERFECT:
            fill = question_fills[plan.question_number]
            assert fill.result == BubbleResult.FILLED
            assert fill.marked_choices == plan.marked_choices


def test_blank_marks_classify_as_blank():
    question_plans, question_fills = _classified_ground_truth()

    for plan in question_plans:
        if plan.mark_kind == QuestionMarkKind.BLANK:
            assert question_fills[plan.question_number].result == BubbleResult.BLANK


def test_double_marks_classify_as_multiple():
    question_plans, question_fills = _classified_ground_truth()

    for plan in question_plans:
        if plan.mark_kind == QuestionMarkKind.DOUBLE:
            assert (
                question_fills[plan.question_number].result
                == BubbleResult.MULTIPLE
            )


def test_incomplete_off_center_and_non_circular_marks_classify_as_filled_or_ambiguous():
    question_plans, question_fills = _classified_ground_truth()
    borderline_kinds = {
        QuestionMarkKind.INCOMPLETE,
        QuestionMarkKind.OFF_CENTER,
        QuestionMarkKind.NON_CIRCULAR,
    }

    for plan in question_plans:
        if plan.mark_kind in borderline_kinds:
            result = question_fills[plan.question_number].result
            assert result in (BubbleResult.FILLED, BubbleResult.AMBIGUOUS)


def test_light_marks_never_read_as_blank_on_small_bubble_radii():
    question_plans, question_fills = _classified_ground_truth()

    for plan in question_plans:
        if plan.mark_kind == QuestionMarkKind.LIGHT:
            fill = question_fills[plan.question_number]
            assert fill.result in (BubbleResult.FILLED, BubbleResult.AMBIGUOUS)
            assert fill.marked_choices == plan.marked_choices


def test_clean_unmarked_template_has_peak_ink_at_or_below_0_002():
    for template in (TWENTY_QUESTIONS, FIFTY_QUESTIONS, HUNDRED_QUESTIONS):
        canvas = render_sheet(template, page=A4_PAGE)
        fills = classify_sheet(canvas, template, A4_PAGE)
        for fill in fills.values():
            for _, bubble_fill in fill.bubble_fills:
                assert bubble_fill.peak_ink <= 0.002


def test_printed_outline_alone_never_counts_as_trace():
    for template in (TWENTY_QUESTIONS, FIFTY_QUESTIONS, HUNDRED_QUESTIONS):
        canvas = render_sheet(template, page=A4_PAGE)
        fills = classify_sheet(canvas, template, A4_PAGE)
        for fill in fills.values():
            assert fill.result == BubbleResult.BLANK
            assert fill.marked_choices == ()
            for _, bubble_fill in fill.bubble_fills:
                assert bubble_fill.peak_ink < DEFAULT_THRESHOLDS.blank_peak_floor


def test_faint_gray_mark_is_detected_and_clean_blank_reads_blank():
    canvas = render_sheet(TWENTY_QUESTIONS, page=A4_PAGE)
    radius_px = bubble_radius_px(TWENTY_QUESTIONS, A4_PAGE)
    center_b = bubble_position_px(TWENTY_QUESTIONS, 1, 1, A4_PAGE)
    cv2.circle(canvas, center_b, radius_px, (200, 200, 200), -1)

    fills = classify_sheet(canvas, TWENTY_QUESTIONS, A4_PAGE)

    q1 = fills[1]
    assert q1.result == BubbleResult.AMBIGUOUS
    assert q1.marked_choices == ("B",)
    assert q1.confidence > 0.0
    q1_b = dict(q1.bubble_fills)["B"]
    assert q1_b.peak_ink >= DEFAULT_THRESHOLDS.blank_peak_floor
    assert q1_b.mean_ink < DEFAULT_THRESHOLDS.filled_min_mean_ink

    q2 = fills[2]
    assert q2.result == BubbleResult.BLANK
    assert q2.marked_choices == ()


def test_question_confidence_stays_within_unit_interval():
    _, question_fills = _classified_ground_truth()
    for fill in question_fills.values():
        assert 0.0 <= fill.confidence <= 1.0

    blank_canvas_img = render_sheet(TWENTY_QUESTIONS, page=A4_PAGE)
    blank_fills = classify_sheet(blank_canvas_img, TWENTY_QUESTIONS, A4_PAGE)
    assert blank_fills[1].result == BubbleResult.BLANK
    assert blank_fills[1].confidence >= 0.95
