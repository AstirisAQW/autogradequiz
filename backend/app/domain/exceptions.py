from __future__ import annotations


class ReaderError(Exception):
    """Base class for all optical reader domain errors."""


class ReaderValidationError(ValueError, ReaderError):
    """Raised when input image or template parameters fail validation (HTTP 422)."""


class ReaderNotFoundError(ReaderError):
    """Raised when a requested printable template asset does not exist (HTTP 404)."""


class UnknownTemplateError(ReaderValidationError):
    def __init__(self, template_id: str) -> None:
        super().__init__(f"No template exists with id {template_id}.")


class ScanImageUnreadableError(ReaderValidationError):
    def __init__(self, detail: str = "Could not decode uploaded scan image.") -> None:
        super().__init__(detail)


class ScanAlignmentError(ReaderValidationError):
    pass
