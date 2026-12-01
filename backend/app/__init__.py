import os


def _resolve_opencv_pixel_limit() -> str:
    raw = os.environ.get("AUTOGRADE_MAX_IMAGE_PIXELS", "25000000").strip()
    try:
        value = int(raw)
    except ValueError:
        return "25000000"
    return str(value) if value >= 1_000_000 else "25000000"


# Guard OpenCV against PNG/JPEG decompression bombs before cv2 is imported.
os.environ.setdefault(
    "OPENCV_IO_MAX_IMAGE_PIXELS", _resolve_opencv_pixel_limit()
)
