import { readSheetImage } from "../../adapters/readerClient.ts";
import {
  getAvailableKeyVersions,
  resolveQuizKeyForVersion,
} from "../../domain/keyVersion.ts";
import type { OpticalReaderPort } from "../../domain/ports.ts";
import {
  TEMPLATE_SCHEMA_VERSION,
  type ReadSheetResponse,
} from "../../domain/readerContract.ts";
import {
  KEY_VERSION_IDS,
  type FlagReason,
  type KeyVersionId,
  type Paper,
  type Quiz,
  type TemplateId,
} from "../../domain/schema.ts";
import { isQuizKeyConfigured } from "../../domain/scoring.ts";
import {
  workspaceStore,
  type GradedPaperDraft,
  type InMemoryWorkspaceStore,
} from "../workspace/index.ts";

export function buildPaperDraftFromReading(
  quiz: Quiz,
  reading: ReadSheetResponse,
): GradedPaperDraft {
  if (reading.template_version !== TEMPLATE_SCHEMA_VERSION) {
    throw new Error(
      `Template version mismatch: reader returned v${reading.template_version}, expected v${TEMPLATE_SCHEMA_VERSION}.`,
    );
  }

  const ordered = [...reading.questions].sort(
    (a, b) => a.question_number - b.question_number,
  );
  const answers = ordered.map((q) => q.marked_choices.join("+"));
  const flags: Record<string, FlagReason> = {};
  for (const q of ordered) {
    if (q.result === "ambiguous" || q.result === "multiple") {
      flags[String(q.question_number)] = q.result;
    }
  }
  const confidence = ordered.map((q) => q.confidence);

  const kvReading = reading.key_version;
  const rawDetectedKv =
    kvReading.result === "filled" &&
    kvReading.marked_choices.length === 1 &&
    KEY_VERSION_IDS.includes(kvReading.marked_choices[0] as KeyVersionId)
      ? kvReading.marked_choices[0]
      : "";
  const availableKvs = getAvailableKeyVersions(quiz);
  const multiKey = availableKvs.length > 1;
  const kvAmbiguousOrMulti =
    kvReading.result === "ambiguous" || kvReading.result === "multiple";
  const keyVersionFlagged =
    kvAmbiguousOrMulti ||
    (multiKey &&
      (!rawDetectedKv ||
        !availableKvs.includes(rawDetectedKv as KeyVersionId)));
  const activeKey = resolveQuizKeyForVersion(quiz, rawDetectedKv || "A");

  const headerFields = reading.header_fields ?? {};
  const headerConfidence: Record<string, number> = {};
  for (const [key, field] of Object.entries(headerFields)) {
    if (field && typeof field.confidence === "number") {
      headerConfidence[key] = field.confidence;
    }
  }

  const hasFlaggedQuestions = Object.keys(flags).length > 0;
  const allBlank = answers.length > 0 && answers.every((a) => a === "");

  return {
    answers,
    flags,
    confidence,
    keyVersion: activeKey.version,
    ...(rawDetectedKv ? { detectedKeyVersion: rawDetectedKv } : {}),
    keyVersionFlagged: multiKey ? keyVersionFlagged : false,
    nameText: headerFields.name?.text ?? "",
    dateText: headerFields.date?.text ?? "",
    classText: headerFields.class?.text ?? "",
    studentIdText: (headerFields.student_id?.text ?? "").trim(),
    headerConfidence,
    alignedPreviewJpegBase64: reading.aligned_preview_jpeg_base64,
    needsReviewHint:
      hasFlaggedQuestions || allBlank || (multiKey && keyVersionFlagged),
  };
}

export async function gradeQuizPaper(
  quizId: string,
  file: File,
  paperId?: string,
  options?: { notify?: boolean },
  deps?: {
    store?: InMemoryWorkspaceStore;
    reader?: Pick<OpticalReaderPort, "readSheetImage">;
  },
): Promise<Paper> {
  const store = deps?.store ?? workspaceStore;
  const readFn = deps?.reader?.readSheetImage ?? readSheetImage;

  const ws = store.getQuizWorkspace(quizId);
  if (!ws) {
    throw new Error(`Quiz ${quizId} not found.`);
  }
  if (!isQuizKeyConfigured(ws.quiz)) {
    throw new Error("Set and save the answer key before uploading papers.");
  }

  const startSessionVersion = store.getSessionVersion();
  const reading = await readFn(ws.quiz.templateId as TemplateId, file);
  if (store.getSessionVersion() !== startSessionVersion) {
    throw new Error(
      "Workspace changed while sheet was scanning; discarded stale scan.",
    );
  }
  const draft = buildPaperDraftFromReading(ws.quiz, reading);
  return store.saveGradedPaper(quizId, draft, paperId, options);
}
