import type { ReadSheetResponse, ScanKeyResponse } from "./readerContract.ts";
import type { TemplateId } from "./schema.ts";

export interface OpticalReaderPort {
  readSheetImage(
    templateId: TemplateId,
    file: File,
  ): Promise<ReadSheetResponse>;
  scanKeyFromImage(templateId: TemplateId, file: File): Promise<ScanKeyResponse>;
}
