/*
 * AUTO-GENERATED from FastAPI OpenAPI schema.
 * Re-run `python -m scripts.export_openapi_ts` from backend/ after schema changes.
 */

export const TEMPLATE_SCHEMA_VERSION = 1 as const;
export type BubbleState = "filled" | "blank" | "ambiguous" | "multiple";

export interface BubbleMeasurement {
  mean_ink: number;
  peak_ink: number;
  blob_ratio: number;
  result: BubbleState;
}

export interface HeaderFieldReading {
  text: string;
  confidence: number;
}

export interface KeyVersionReading {
  result: BubbleState;
  marked_choices: string[];
  confidence: number;
  bubbles: Record<string, BubbleMeasurement>;
}

export interface QuestionReading {
  question_number: number;
  result: BubbleState;
  marked_choices: string[];
  confidence: number;
  bubbles: Record<string, BubbleMeasurement>;
}

export interface ReadSheetResponse {
  template_id: string;
  template_version: number;
  aligned_preview_jpeg_base64: string;
  key_version: KeyVersionReading;
  questions: QuestionReading[];
  header_fields: Record<string, HeaderFieldReading>;
}

export interface ScanKeyResponse {
  template_id: string;
  template_version: number;
  answer_key: string[];
  flagged_questions: number[];
}

export interface TemplateAnswerGridModel {
  question_count: number;
  choices: string[];
  columns: TemplateColumnModel[];
  row_spacing: number;
  choice_spacing: number;
  bubble_radius: number;
}

export interface TemplateColumnModel {
  origin_x: number;
  origin_y: number;
  question_start: number;
  question_end: number;
}

export interface TemplateFiducialsModel {
  corners: TemplateMarkerPointModel[];
  mid_markers: TemplateMarkerPointModel[];
}

export interface TemplateKeyVersionStripModel {
  choices: string[];
  origin_x: number;
  origin_y: number;
  choice_spacing: number;
  bubble_radius: number;
}

export interface TemplateMarkerPointModel {
  id: string;
  x: number;
  y: number;
}

export interface TemplatePageModel {
  width_mm: number;
  height_mm: number;
  dpi: number;
}

export interface TemplateSpecResponse {
  template_id: string;
  template_version: number;
  page: TemplatePageModel;
  fiducials: TemplateFiducialsModel;
  text_fields: TemplateTextFieldModel[];
  answer_grid: TemplateAnswerGridModel;
  key_version_strip?: TemplateKeyVersionStripModel | null;
}

export interface TemplateSummaryResponse {
  template_id: string;
  template_version: number;
  question_count: number;
  pdf_filename: string;
}

export interface TemplateTextFieldModel {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
