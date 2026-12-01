from __future__ import annotations

from collections.abc import Iterator

import cv2
import numpy as np

from app.domain.exceptions import ScanAlignmentError
from app.domain.templates.builder import A4_PAGE, FIDUCIAL_MARGIN_MM
from app.domain.templates.geometry import (
    FIDUCIAL_SIZE_MM,
    PageSize,
    mm_length_to_px,
    mm_to_px,
)
from app.domain.templates.layout_spec import TemplateSpec

ROTATIONS = (
    None,
    cv2.ROTATE_90_CLOCKWISE,
    cv2.ROTATE_180,
    cv2.ROTATE_90_COUNTERCLOCKWISE,
)

MIN_WINDOW_CONTRAST = 40
MIN_MARKER_AREA = 150
MIN_AREA_RATIO = 0.4
MIN_ASPECT_RATIO = 0.75
BORDER_MARGIN_FACTOR = 0.6
MIN_TRANSFORM_DET = 1e-6
MAX_MID_MARKER_INTENSITY = 160.0


def _fiducial_center_px(x_mm: float, y_mm: float, page: PageSize) -> list[float]:
    x0, y0 = mm_to_px(x_mm, y_mm, page)
    x1, y1 = mm_to_px(x_mm + FIDUCIAL_SIZE_MM, y_mm + FIDUCIAL_SIZE_MM, page)
    return [(x0 + x1) / 2.0, (y0 + y1) / 2.0]


def marker_long_side_ok(
    long_side: float, fid_px: float, touches_border: bool
) -> bool:
    min_long_side = fid_px * 0.5 if touches_border else fid_px * 0.55
    return min_long_side <= long_side <= fid_px * 1.3


def _find_marker_in_window(
    gray_image: np.ndarray,
    x0: int,
    y0: int,
    x1: int,
    y1: int,
    target_x: float,
    target_y: float,
    fid_px: float,
) -> tuple[float, float] | None:
    img_h, img_w = gray_image.shape[:2]
    sub = gray_image[y0:y1, x0:x1]
    if sub.size == 0 or int(sub.max()) - int(sub.min()) < MIN_WINDOW_CONTRAST:
        return None
    _, binary = cv2.threshold(
        sub, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU
    )
    contours, _ = cv2.findContours(
        binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
    )

    border_margin = fid_px * BORDER_MARGIN_FACTOR
    candidates: list[tuple[float, float]] = []
    for contour in contours:
        area = cv2.contourArea(contour)
        if area < MIN_MARKER_AREA:
            continue
        (cx, cy), (w, h), _ = cv2.minAreaRect(contour)
        if w == 0 or h == 0:
            continue
        long_side, short_side = max(w, h), min(w, h)
        bx, by, bw, bh = cv2.boundingRect(contour)
        gx, gy = x0 + bx, y0 + by
        gcx, gcy = x0 + cx, y0 + cy
        near_left = gx <= border_margin
        near_right = (gx + bw) >= img_w - border_margin
        near_top = gy <= border_margin
        near_bottom = (gy + bh) >= img_h - border_margin
        touches_border = near_left or near_right or near_top or near_bottom

        if (
            not marker_long_side_ok(long_side, fid_px, touches_border)
            or area / (w * h) < MIN_AREA_RATIO
        ):
            continue
        if not touches_border and short_side / long_side < MIN_ASPECT_RATIO:
            continue
        if near_left and bw < fid_px * 0.9:
            gcx = (gx + bw) - fid_px / 2.0
        elif near_right and bw < fid_px * 0.9:
            gcx = gx + fid_px / 2.0
        if near_top and bh < fid_px * 0.9:
            gcy = (gy + bh) - fid_px / 2.0
        elif near_bottom and bh < fid_px * 0.9:
            gcy = gy + fid_px / 2.0
        candidates.append((gcx, gcy))

    if not candidates:
        return None
    return min(
        candidates,
        key=lambda pt: (pt[0] - target_x) ** 2 + (pt[1] - target_y) ** 2,
    )


def _mid_marker_replacement(
    gray_image: np.ndarray,
    found: list[tuple[float, float] | None],
    dst_corners: np.ndarray,
    replace_idx: int,
    template_spec: TemplateSpec,
    page: PageSize,
    fid_px: float,
    win_w: int,
    win_h: int,
) -> tuple[np.ndarray, np.ndarray] | None:
    img_h, img_w = gray_image.shape[:2]
    page_w_px, page_h_px = mm_to_px(page.width_mm, page.height_mm, page)
    want_left = replace_idx in (0, 3)
    for mx_mm, my_mm in template_spec.mid_marker_positions_mm:
        if (mx_mm < page.width_mm / 2.0) != want_left:
            continue
        dst_m = _fiducial_center_px(mx_mm, my_mm, page)
        tx = dst_m[0] * (img_w / page_w_px)
        ty = dst_m[1] * (img_h / page_h_px)
        x0 = max(0, int(tx - win_w // 2))
        y0 = max(0, int(ty - win_h // 2))
        x1 = min(img_w, x0 + win_w)
        y1 = min(img_h, y0 + win_h)
        src_m = _find_marker_in_window(
            gray_image, x0, y0, x1, y1, tx, ty, fid_px
        )
        if src_m is not None:
            src_pts = [
                src_m if idx == replace_idx else pt
                for idx, pt in enumerate(found)
            ]
            dst_pts = dst_corners.copy()
            dst_pts[replace_idx] = dst_m
            return np.array(src_pts, dtype=np.float32), dst_pts
    return None


def _candidate_alignment_pairs(
    gray_image: np.ndarray,
    dst_corners: np.ndarray,
    template_spec: TemplateSpec,
    page: PageSize = A4_PAGE,
) -> Iterator[tuple[np.ndarray, np.ndarray]]:
    img_h, img_w = gray_image.shape[:2]
    page_w_px, _ = mm_to_px(page.width_mm, page.height_mm, page)
    fid_px = mm_length_to_px(FIDUCIAL_SIZE_MM, page) * (
        min(img_w, img_h) / page_w_px
    )

    win_h, win_w = int(img_h * 0.30), img_w // 3
    windows = (
        (0, 0, win_w, win_h, 0.0, 0.0),
        (img_w - win_w, 0, img_w, win_h, float(img_w), 0.0),
        (img_w - win_w, img_h - win_h, img_w, img_h, float(img_w), float(img_h)),
        (0, img_h - win_h, win_w, img_h, 0.0, float(img_h)),
    )

    found = [
        _find_marker_in_window(gray_image, x0, y0, x1, y1, cx, cy, fid_px)
        for x0, y0, x1, y1, cx, cy in windows
    ]
    missing = [i for i, pt in enumerate(found) if pt is None]
    if len(missing) > 1:
        return
    if len(missing) == 1:
        replaced = _mid_marker_replacement(
            gray_image,
            found,
            dst_corners,
            missing[0],
            template_spec,
            page,
            fid_px,
            win_w,
            win_h,
        )
        if replaced is not None:
            yield replaced
        return

    yield (np.array(found, dtype=np.float32), dst_corners)
    # Lazily allow replacing any single false-positive corner match (e.g. a
    # filled bubble picked when a corner fiducial is torn or occluded) with its
    # side's mid-marker only if the 4-corner warp fails mid-marker verification.
    for corner_idx in range(4):
        replaced = _mid_marker_replacement(
            gray_image,
            found,
            dst_corners,
            corner_idx,
            template_spec,
            page,
            fid_px,
            win_w,
            win_h,
        )
        if replaced is not None:
            yield replaced


EARLY_STOP_MID_MARKER_INTENSITY = 60.0


def _mid_marker_mean_intensity(
    gray_image: np.ndarray, template_spec: TemplateSpec, page: PageSize
) -> float:
    means = []
    for x_mm, y_mm in template_spec.mid_marker_positions_mm:
        x0, y0 = mm_to_px(x_mm, y_mm, page)
        x1, y1 = mm_to_px(x_mm + FIDUCIAL_SIZE_MM, y_mm + FIDUCIAL_SIZE_MM, page)
        means.append(float(gray_image[y0:y1, x0:x1].mean()))
    if not means:
        return 255.0
    return float(np.mean(means))


def align_scan(
    image: np.ndarray, template_spec: TemplateSpec, page: PageSize = A4_PAGE
) -> np.ndarray:
    margin = FIDUCIAL_MARGIN_MM
    size = FIDUCIAL_SIZE_MM
    dst_corners = np.array(
        [
            _fiducial_center_px(margin, margin, page),
            _fiducial_center_px(page.width_mm - margin - size, margin, page),
            _fiducial_center_px(
                page.width_mm - margin - size,
                page.height_mm - margin - size,
                page,
            ),
            _fiducial_center_px(margin, page.height_mm - margin - size, page),
        ],
        dtype=np.float32,
    )
    width_px, height_px = mm_to_px(page.width_mm, page.height_mm, page)
    gray_src = (
        cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    )

    best_rotation: int | None = None
    best_matrix: np.ndarray | None = None
    best_warped_gray: np.ndarray | None = None
    best_intensity = float("inf")

    for rotation in ROTATIONS:
        gray = gray_src if rotation is None else cv2.rotate(gray_src, rotation)
        candidates = _candidate_alignment_pairs(
            gray, dst_corners, template_spec, page
        )
        for idx, (src_pts, dst_pts) in enumerate(candidates):
            matrix = cv2.getPerspectiveTransform(src_pts, dst_pts)
            if (
                not np.all(np.isfinite(matrix))
                or abs(float(np.linalg.det(matrix))) < MIN_TRANSFORM_DET
            ):
                continue
            warped_gray = cv2.warpPerspective(
                gray,
                matrix,
                (width_px, height_px),
                borderMode=cv2.BORDER_CONSTANT,
                borderValue=255,
            )
            intensity = _mid_marker_mean_intensity(
                warped_gray, template_spec, page
            )
            if intensity > MAX_MID_MARKER_INTENSITY:
                continue
            if intensity < best_intensity:
                best_intensity = intensity
                best_rotation = rotation
                best_matrix = matrix
                best_warped_gray = warped_gray
            if idx == 0:
                break
        if best_matrix is not None and best_intensity < EARLY_STOP_MID_MARKER_INTENSITY:
            break

    if best_matrix is None or best_warped_gray is None:
        raise ScanAlignmentError(
            "Could not find four corner fiducials in any orientation."
        )
    if image.ndim == 2:
        return best_warped_gray
    rotated_color = (
        image if best_rotation is None else cv2.rotate(image, best_rotation)
    )
    return cv2.warpPerspective(
        rotated_color,
        best_matrix,
        (width_px, height_px),
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(255, 255, 255),
    )
