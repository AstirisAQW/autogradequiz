from __future__ import annotations

import ast
from pathlib import Path

from scripts.export_openapi_ts import DEFAULT_OUTPUT_PATH, generate_ts_contract

APP_ROOT = Path(__file__).resolve().parent.parent / "app"


def _imported_modules(py_file: Path) -> set[str]:
    tree = ast.parse(
        py_file.read_text(encoding="utf-8"), filename=str(py_file)
    )
    imports: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.add(alias.name)
        elif isinstance(node, ast.ImportFrom) and node.module:
            imports.add(node.module)
    return imports


def test_circle1_domain_has_no_outer_dependencies():
    forbidden_prefixes = (
        "fastapi",
        "cv2",
        "numpy",
        "rapidocr",
        "onnxruntime",
        "PIL",
        "pathlib",
        "os",
        "shutil",
        "tempfile",
        "app.scanner",
        "app.adapters",
        "app.main",
        "app.config",
    )
    domain_files = list((APP_ROOT / "domain").rglob("*.py"))
    assert domain_files

    for py_file in domain_files:
        for mod in _imported_modules(py_file):
            assert not mod.startswith(forbidden_prefixes), (
                f"Circle 1 (domain) file {py_file.relative_to(APP_ROOT)} "
                f"imports outer module '{mod}'"
            )


def test_circle2_scanner_never_imports_adapters_or_ocr_engine():
    forbidden_prefixes = (
        "fastapi",
        "rapidocr",
        "onnxruntime",
        "PIL",
        "app.adapters",
        "app.main",
        "app.config",
    )
    scanner_files = list((APP_ROOT / "scanner").rglob("*.py"))
    assert len(scanner_files) >= 4

    for py_file in scanner_files:
        for mod in _imported_modules(py_file):
            assert not mod.startswith(forbidden_prefixes), (
                f"Circle 2 (scanner) file {py_file.relative_to(APP_ROOT)} "
                f"imports outer module '{mod}'"
            )


def test_backend_has_only_three_layer_packages():
    package_dirs = {
        p.name
        for p in APP_ROOT.iterdir()
        if p.is_dir() and not p.name.startswith("__")
    }
    assert package_dirs == {"domain", "scanner", "adapters"}


def test_openapi_typescript_contract_is_up_to_date():
    assert DEFAULT_OUTPUT_PATH.is_file(), (
        f"Missing generated contract at {DEFAULT_OUTPUT_PATH}. "
        "Run `python -m scripts.export_openapi_ts` from backend/."
    )
    expected = generate_ts_contract()
    actual = DEFAULT_OUTPUT_PATH.read_text(encoding="utf-8")
    assert actual == expected, (
        "frontend/src/lib/domain/readerContract.ts is out of sync with FastAPI "
        "OpenAPI schema. Run `python -m scripts.export_openapi_ts` from backend/."
    )
