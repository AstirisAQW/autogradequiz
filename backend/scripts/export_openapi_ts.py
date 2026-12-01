"""Generate TypeScript types from the FastAPI OpenAPI schema.

Run from `backend/`:
    python -m scripts.export_openapi_ts
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.domain.templates.geometry import TEMPLATE_SCHEMA_VERSION
from app.main import app

DEFAULT_OUTPUT_PATH = (
    Path(__file__).resolve().parents[2]
    / "frontend"
    / "src"
    / "lib"
    / "domain"
    / "readerContract.ts"
)

SKIP_SCHEMAS = {
    "Body_read_sheet_endpoint_read_sheet_post",
    "Body_scan_key_endpoint_scan_key_post",
    "HTTPValidationError",
    "ValidationError",
}


def _ref_name(ref: str) -> str:
    return ref.rsplit("/", 1)[-1]


def _schema_to_ts(schema: dict[str, Any]) -> str:
    if "$ref" in schema:
        return _ref_name(schema["$ref"])
    if "anyOf" in schema:
        members = [_schema_to_ts(part) for part in schema["anyOf"]]
        deduped = list(dict.fromkeys(members))
        return " | ".join(deduped)
    if "enum" in schema:
        return " | ".join(
            f'"{val}"' if isinstance(val, str) else str(val)
            for val in schema["enum"]
        )

    schema_type = schema.get("type")
    if schema_type == "string":
        return "string"
    if schema_type in ("integer", "number"):
        return "number"
    if schema_type == "boolean":
        return "boolean"
    if schema_type == "null":
        return "null"
    if schema_type == "array":
        item_ts = _schema_to_ts(schema.get("items", {}))
        if " | " in item_ts:
            return f"({item_ts})[]"
        return f"{item_ts}[]"
    if schema_type == "object":
        addl = schema.get("additionalProperties")
        if isinstance(addl, dict):
            return f"Record<string, {_schema_to_ts(addl)}>"
        props = schema.get("properties")
        if isinstance(props, dict):
            required = set(schema.get("required") or [])
            parts = []
            for key, prop in props.items():
                opt = "" if key in required else "?"
                parts.append(f"{key}{opt}: {_schema_to_ts(prop)}")
            return "{ " + "; ".join(parts) + " }"
        return "Record<string, unknown>"
    return "unknown"


def generate_ts_contract() -> str:
    spec = app.openapi()
    schemas: dict[str, dict[str, Any]] = spec.get("components", {}).get(
        "schemas", {}
    )
    lines: list[str] = [
        "/*",
        " * AUTO-GENERATED from FastAPI OpenAPI schema.",
        " * Re-run `python -m scripts.export_openapi_ts` from backend/ after schema changes.",
        " */",
        "",
        f"export const TEMPLATE_SCHEMA_VERSION = {TEMPLATE_SCHEMA_VERSION} as const;",
        'export type BubbleState = "filled" | "blank" | "ambiguous" | "multiple";',
        "",
    ]

    for name in sorted(schemas):
        if name in SKIP_SCHEMAS:
            continue
        schema = schemas[name]
        props: dict[str, Any] = schema.get("properties") or {}
        required = set(schema.get("required") or [])
        lines.append(f"export interface {name} {{")
        for prop_name, prop_schema in props.items():
            opt = "" if prop_name in required else "?"
            ts_type = _schema_to_ts(prop_schema)
            if (
                prop_name == "result"
                and ts_type == '"filled" | "blank" | "ambiguous" | "multiple"'
            ):
                ts_type = "BubbleState"
            lines.append(f"  {prop_name}{opt}: {ts_type};")
        lines.append("}")
        lines.append("")

    return "\n".join(lines).rstrip() + "\n"


def main(output_path: Path = DEFAULT_OUTPUT_PATH) -> None:
    content = generate_ts_contract()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(content, encoding="utf-8", newline="\n")
    print(f"Wrote {output_path}")


if __name__ == "__main__":
    main()
