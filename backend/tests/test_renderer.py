from app.adapters.renderer import render_sheet
from app.domain.templates.builder import A4_PAGE
from app.domain.templates.catalog import HUNDRED_QUESTIONS, TWENTY_QUESTIONS
from app.domain.templates.geometry import mm_to_px


def test_mm_to_px_scales_by_dpi():
    x_px, y_px = mm_to_px(25.4, 25.4, A4_PAGE)

    assert x_px == A4_PAGE.dpi
    assert y_px == A4_PAGE.dpi


def test_render_sheet_produces_page_sized_canvas():
    canvas = render_sheet(TWENTY_QUESTIONS)
    width_px, height_px = mm_to_px(A4_PAGE.width_mm, A4_PAGE.height_mm, A4_PAGE)

    assert canvas.shape == (height_px, width_px, 3)


def test_render_sheet_works_for_template_with_mid_markers():
    canvas = render_sheet(HUNDRED_QUESTIONS)

    assert canvas.min() < 255
