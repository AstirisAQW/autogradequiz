import {
  WORKSPACE_BUNDLE_VERSION,
  type ClassRecord,
  type KeyVersionData,
  type KeyVersionId,
  type Paper,
  type QuestionRule,
  type Quiz,
  type Student,
  type WorkspaceBundleV1,
} from "../domain/schema.ts";

const JPEG_DATA_URL_PREFIX = "data:image/jpeg;base64,";
export const MAX_WORKSPACE_TOTAL_BYTES = 150 * 1024 * 1024;
export const MAX_WORKSPACE_ENTRIES = 5_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function isFiniteNumberArray(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every((v) => typeof v === "number" && Number.isFinite(v))
  );
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, "").trim();
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(clean, "base64"));
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function jpegBytesToDataUrl(bytes: Uint8Array): string {
  return `${JPEG_DATA_URL_PREFIX}${bytesToBase64(bytes)}`;
}

function validateClassRecord(
  item: unknown,
  idx: number,
  fallbackTs: string,
): ClassRecord {
  if (
    !isPlainObject(item) ||
    typeof item.id !== "string" ||
    !item.id ||
    typeof item.name !== "string" ||
    (item.term !== undefined && typeof item.term !== "string") ||
    (item.createdAt !== undefined && typeof item.createdAt !== "string")
  ) {
    throw new Error(`Invalid workspace file: malformed class at index ${idx}.`);
  }
  return {
    id: item.id,
    name: item.name,
    term: typeof item.term === "string" ? item.term : "",
    createdAt: typeof item.createdAt === "string" ? item.createdAt : fallbackTs,
  };
}

function validateStudentRecord(
  item: unknown,
  idx: number,
  fallbackTs: string,
): Student {
  if (
    !isPlainObject(item) ||
    typeof item.id !== "string" ||
    !item.id ||
    typeof item.studentCode !== "string" ||
    typeof item.firstName !== "string" ||
    typeof item.lastName !== "string" ||
    !isStringArray(item.classIds) ||
    (item.externalRef !== undefined && typeof item.externalRef !== "string") ||
    (item.createdAt !== undefined && typeof item.createdAt !== "string")
  ) {
    throw new Error(
      `Invalid workspace file: malformed student at index ${idx}.`,
    );
  }
  return {
    id: item.id,
    studentCode: item.studentCode,
    firstName: item.firstName,
    lastName: item.lastName,
    externalRef: typeof item.externalRef === "string" ? item.externalRef : "",
    classIds: [...item.classIds],
    createdAt: typeof item.createdAt === "string" ? item.createdAt : fallbackTs,
  };
}

function validateQuestionRulesField(
  rules: unknown,
  expectedLength: number,
  label: string,
): QuestionRule[] | undefined {
  if (rules === undefined) return undefined;
  if (
    !Array.isArray(rules) ||
    rules.length !== expectedLength ||
    !rules.every((r) => isPlainObject(r))
  ) {
    throw new Error(`Invalid workspace file: malformed questionRules in ${label}.`);
  }
  return rules as unknown as QuestionRule[];
}

function validateQuizRecord(
  item: unknown,
  idx: number,
  fallbackTs: string,
): Quiz {
  if (
    !isPlainObject(item) ||
    typeof item.id !== "string" ||
    !item.id ||
    typeof item.name !== "string" ||
    typeof item.templateId !== "string" ||
    !isStringArray(item.answerKey) ||
    (item.createdAt !== undefined && typeof item.createdAt !== "string") ||
    (item.date !== undefined && typeof item.date !== "string") ||
    (item.classIds !== undefined && !isStringArray(item.classIds)) ||
    (item.tags !== undefined && !isStringArray(item.tags))
  ) {
    throw new Error(`Invalid workspace file: malformed quiz at index ${idx}.`);
  }
  const qLen = item.answerKey.length;
  if (
    item.points !== undefined &&
    (!isFiniteNumberArray(item.points) || item.points.length !== qLen)
  ) {
    throw new Error(
      `Invalid workspace file: malformed points array in quiz at index ${idx}.`,
    );
  }
  const questionRules = validateQuestionRulesField(
    item.questionRules,
    qLen,
    `quiz at index ${idx}`,
  );
  let keyVersions: Partial<Record<KeyVersionId, KeyVersionData>> | undefined;
  if (item.keyVersions !== undefined) {
    if (!isPlainObject(item.keyVersions)) {
      throw new Error(
        `Invalid workspace file: malformed keyVersions in quiz at index ${idx}.`,
      );
    }
    const parsedVersions: Partial<Record<KeyVersionId, KeyVersionData>> = {};
    for (const [ver, rawVer] of Object.entries(item.keyVersions)) {
      if (
        !isPlainObject(rawVer) ||
        !isStringArray(rawVer.answerKey) ||
        rawVer.answerKey.length !== qLen
      ) {
        throw new Error(
          `Invalid workspace file: malformed keyVersion '${ver}' in quiz at index ${idx}.`,
        );
      }
      if (
        rawVer.points !== undefined &&
        (!isFiniteNumberArray(rawVer.points) || rawVer.points.length !== qLen)
      ) {
        throw new Error(
          `Invalid workspace file: malformed points in keyVersion '${ver}' in quiz at index ${idx}.`,
        );
      }
      const verRules = validateQuestionRulesField(
        rawVer.questionRules,
        qLen,
        `keyVersion '${ver}' in quiz at index ${idx}`,
      );
      parsedVersions[ver as KeyVersionId] = {
        answerKey: [...rawVer.answerKey],
        ...(rawVer.points ? { points: [...rawVer.points] } : {}),
        ...(verRules ? { questionRules: verRules } : {}),
      };
    }
    keyVersions = parsedVersions;
  }

  return {
    ...(item as unknown as Quiz),
    id: item.id,
    name: item.name,
    templateId: item.templateId,
    answerKey: [...item.answerKey],
    createdAt: typeof item.createdAt === "string" ? item.createdAt : fallbackTs,
    ...(questionRules ? { questionRules } : {}),
    ...(keyVersions ? { keyVersions } : {}),
  };
}

function validatePaperRecord(
  item: unknown,
  quizId: string,
  idx: number,
  fallbackTs: string,
): Paper {
  if (
    !isPlainObject(item) ||
    typeof item.id !== "string" ||
    !item.id ||
    typeof item.quizId !== "string" ||
    !isStringArray(item.answers) ||
    !isPlainObject(item.flags) ||
    !isFiniteNumberArray(item.confidence) ||
    !isPlainObject(item.corrections) ||
    typeof item.score !== "number" ||
    !Number.isFinite(item.score) ||
    typeof item.needsReview !== "boolean" ||
    (item.nameText !== undefined && typeof item.nameText !== "string") ||
    (item.dateText !== undefined && typeof item.dateText !== "string") ||
    (item.classText !== undefined && typeof item.classText !== "string") ||
    (item.studentIdText !== undefined &&
      typeof item.studentIdText !== "string") ||
    (item.studentId !== undefined &&
      item.studentId !== null &&
      typeof item.studentId !== "string") ||
    (item.createdAt !== undefined && typeof item.createdAt !== "string")
  ) {
    throw new Error(
      `Invalid workspace file: malformed paper at index ${idx} in quiz '${quizId}'.`,
    );
  }
  return {
    ...(item as unknown as Paper),
    id: item.id,
    quizId: item.quizId,
    status: "done",
    answers: [...item.answers],
    confidence: [...item.confidence],
    nameText: typeof item.nameText === "string" ? item.nameText : "",
    dateText: typeof item.dateText === "string" ? item.dateText : "",
    classText: typeof item.classText === "string" ? item.classText : "",
    studentId: typeof item.studentId === "string" ? item.studentId : null,
    score: item.score,
    needsReview: item.needsReview,
    createdAt: typeof item.createdAt === "string" ? item.createdAt : fallbackTs,
  };
}

export function validateBundleShape(raw: unknown): WorkspaceBundleV1 {
  if (!isPlainObject(raw)) {
    throw new Error("Invalid workspace file: expected a JSON object.");
  }
  if (raw.schemaVersion !== WORKSPACE_BUNDLE_VERSION) {
    throw new Error(
      `Unsupported workspace version (${String(raw.schemaVersion ?? "missing")}). Expected version ${WORKSPACE_BUNDLE_VERSION}.`,
    );
  }
  if (typeof raw.name !== "string" || !raw.name.trim()) {
    throw new Error("Invalid workspace file: missing workspace name.");
  }
  if (
    !Array.isArray(raw.classes) ||
    !Array.isArray(raw.students) ||
    !Array.isArray(raw.quizzes) ||
    !isPlainObject(raw.papersByQuiz)
  ) {
    throw new Error("Invalid workspace file: incomplete workspace data.");
  }

  const nowIso = new Date().toISOString();
  const createdAt = typeof raw.createdAt === "string" ? raw.createdAt : nowIso;
  const lastModified =
    typeof raw.lastModified === "string" ? raw.lastModified : nowIso;

  const classes = raw.classes.map((c, idx) =>
    validateClassRecord(c, idx, createdAt),
  );
  const students = raw.students.map((s, idx) =>
    validateStudentRecord(s, idx, createdAt),
  );
  const quizzes = raw.quizzes.map((q, idx) =>
    validateQuizRecord(q, idx, createdAt),
  );

  const papersByQuiz: Record<string, Paper[]> = {};
  for (const quiz of quizzes) {
    const rawList = Object.hasOwn(raw.papersByQuiz, quiz.id)
      ? raw.papersByQuiz[quiz.id]
      : [];
    if (!Array.isArray(rawList)) {
      throw new Error(
        `Invalid workspace file: papers list for quiz '${quiz.id}' must be an array.`,
      );
    }
    papersByQuiz[quiz.id] = rawList.map((p, idx) =>
      validatePaperRecord(p, quiz.id, idx, createdAt),
    );
  }

  let alignedPreviews: Record<string, string> | undefined;
  if (raw.alignedPreviews !== undefined) {
    if (!isPlainObject(raw.alignedPreviews)) {
      throw new Error("Invalid workspace file: malformed alignedPreviews.");
    }
    alignedPreviews = {};
    for (const [paperId, dataUrl] of Object.entries(raw.alignedPreviews)) {
      if (typeof dataUrl !== "string") {
        throw new Error(
          `Invalid workspace file: malformed preview for paper '${paperId}'.`,
        );
      }
      if (paperId && dataUrl) {
        alignedPreviews[paperId] = dataUrl;
      }
    }
  }

  return {
    schemaVersion: WORKSPACE_BUNDLE_VERSION,
    name: raw.name.trim(),
    createdAt,
    lastModified,
    classes,
    students,
    quizzes,
    papersByQuiz,
    ...(alignedPreviews && Object.keys(alignedPreviews).length > 0
      ? { alignedPreviews }
      : {}),
  };
}
