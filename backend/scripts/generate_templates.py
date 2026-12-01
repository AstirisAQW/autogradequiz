import json
from pathlib import Path

import cv2
from PIL import Image

from app.adapters.renderer import render_sheet
from app.config import get_settings
from app.domain.templates.builder import build_template_spec_response
from app.domain.templates.catalog import list_template_specs
from app.domain.templates.layout_spec import TemplateSpec


def templates_output_dir() -> Path:
    settings = get_settings()
    return Path(settings.autograde_data_dir) / "templates"


def write_template_files(template_spec: TemplateSpec, output_root: Path) -> None:
    output_dir = output_root / template_spec.template_id
    output_dir.mkdir(parents=True, exist_ok=True)

    spec_json = build_template_spec_response(template_spec).model_dump(
        exclude_none=True
    )
    json_filename = f"autograde{template_spec.question_count}Questions_template.json"
    json_path = output_dir / json_filename
    json_path.write_text(json.dumps(spec_json, indent=2), encoding="utf-8")

    sheet = render_sheet(template_spec)
    image_filename = f"autograde{template_spec.question_count}Questions.png"
    sheet_path = output_dir / image_filename
    cv2.imwrite(str(sheet_path), sheet)

    pdf_filename = f"autograde{template_spec.question_count}Questions.pdf"
    pdf_path = output_dir / pdf_filename

    rgb_sheet = cv2.cvtColor(sheet, cv2.COLOR_BGR2RGB)
    pil_image = Image.fromarray(rgb_sheet)
    pil_image.save(str(pdf_path), "PDF", resolution=300.0)

    print(f"Wrote {json_path}")
    print(f"Wrote {sheet_path}")
    print(f"Wrote {pdf_path}")


def main() -> None:
    output_root = templates_output_dir()
    for template_spec in list_template_specs():
        write_template_files(template_spec, output_root)


if __name__ == "__main__":
    main()

