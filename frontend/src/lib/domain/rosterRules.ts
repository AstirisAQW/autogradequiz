import { resolveQuizKeyForVersion } from "./keyVersion.ts";
import type { Paper, Quiz, Student } from "./schema.ts";
import { scorePaper } from "./scoring.ts";

export const MAX_WORKSPACE_NAME_LEN = 60;

const WINDOWS_RESERVED_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`),
]);

const INVALID_FOLDER_CHARS = /[\\/:*?"<>|]/;

export function validateFolderName(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "Workspace name is required";
  if (trimmed.length > MAX_WORKSPACE_NAME_LEN) {
    return `Workspace name must be at most ${MAX_WORKSPACE_NAME_LEN} characters`;
  }
  if (trimmed === "." || trimmed === ".." || /[.\s]$/.test(trimmed)) {
    return "Workspace name cannot be '.'/'..' or end with a period or space";
  }
  if (INVALID_FOLDER_CHARS.test(trimmed)) {
    return 'Workspace name cannot contain \\ / : * ? " < > |';
  }
  const stem = trimmed.split(".")[0]?.toUpperCase() ?? "";
  if (
    WINDOWS_RESERVED_NAMES.has(trimmed.toUpperCase()) ||
    WINDOWS_RESERVED_NAMES.has(stem)
  ) {
    return `Workspace name "${trimmed}" uses a reserved system name`;
  }
  return null;
}

export function slugifySegment(
  value: string,
  fallback = "workspace",
  maxLen = 48,
): string {
  let cleaned = (value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (maxLen > 0) {
    cleaned = cleaned.slice(0, maxLen).replace(/-+$/, "");
  }
  if (!cleaned) cleaned = fallback;
  if (WINDOWS_RESERVED_NAMES.has(cleaned.toUpperCase())) {
    cleaned = `w-${cleaned}`;
  }
  return cleaned;
}

export function normalizeCodeForMatch(value: string | null | undefined): string {
  return (value ?? "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
}

export function codesMatch(
  scannedText: string | null | undefined,
  studentCode: string,
): boolean {
  const a = normalizeCodeForMatch(scannedText);
  const b = normalizeCodeForMatch(studentCode);
  return Boolean(a && b && a === b);
}

export function hasMinAlnum(
  value: string | null | undefined,
  minimum = 2,
): boolean {
  const matches = (value ?? "").match(/[a-zA-Z0-9]/g);
  return (matches?.length ?? 0) >= minimum;
}

export function parseFullName(
  rawName: string,
): { firstName: string; lastName: string } | null {
  const normalized = (rawName ?? "").trim().replace(/\s+/g, " ");
  if (!normalized) return null;
  if (normalized.includes(",")) {
    const [last, ...rest] = normalized.split(",");
    const firstName = rest.join(" ").trim();
    const lastName = last.trim();
    return firstName && lastName ? { firstName, lastName } : null;
  }
  const parts = normalized.split(" ").filter(Boolean);
  if (parts.length < 2) return null;
  const firstName = parts.slice(0, -1).join(" ");
  const lastName = parts[parts.length - 1];
  return firstName && lastName ? { firstName, lastName } : null;
}

export function generateUniqueStudentCodeFromSet(
  usedNormCodes: ReadonlySet<string>,
): string {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = String(10000 + Math.floor(Math.random() * 90000));
    if (!usedNormCodes.has(candidate)) return candidate;
  }
  for (let code = 10000; code <= 99999; code += 1) {
    const candidate = String(code);
    if (!usedNormCodes.has(candidate)) return candidate;
  }
  return String(Date.now()).slice(-6);
}

export function generateUniqueStudentCode(
  existingStudents: Pick<Student, "studentCode">[],
): string {
  const used = new Set(
    existingStudents.map((s) => normalizeCodeForMatch(s.studentCode)),
  );
  return generateUniqueStudentCodeFromSet(used);
}

export function computePaperPoints(
  quiz: Quiz | undefined,
  paper: Paper,
): { earnedPoints: number; totalPoints: number } {
  const resolved = quiz
    ? resolveQuizKeyForVersion(quiz, paper.keyVersion)
    : undefined;
  const activeKey = resolved?.answerKey ?? quiz?.answerKey;
  const activePoints = resolved?.points ?? quiz?.points;
  const activeRules = resolved?.questionRules ?? quiz?.questionRules;

  if (!quiz || !activeKey || paper.answers.length !== activeKey.length) {
    const totalDefault = activeKey
      ? scorePaper({
          answerKey: activeKey,
          points: activePoints,
          questionRules: activeRules,
          answers: Array<string>(activeKey.length).fill(""),
          flags: {},
          corrections: {},
        }).totalPoints
      : paper.answers.length;
    return { earnedPoints: 0, totalPoints: totalDefault };
  }
  const { earnedPoints, totalPoints } = scorePaper({
    answerKey: activeKey,
    points: activePoints,
    questionRules: activeRules,
    answers: paper.answers,
    flags: paper.flags,
    corrections: paper.corrections,
  });
  return { earnedPoints, totalPoints };
}

export function getPaperDisplayName(paper: Pick<Paper, "nameText">): string {
  return paper.nameText || "Unnamed paper";
}

export type StudentSortField = "lastName" | "firstName" | "studentCode";

export function filterAndSortStudents(
  students: readonly Student[],
  options: {
    search?: string;
    sortBy: StudentSortField;
    classFilterId?: string;
  },
): Student[] {
  const q = (options.search ?? "").trim().toLowerCase();
  const classFilterId = options.classFilterId;
  const sortBy = options.sortBy;
  return students
    .filter((stu) => {
      if (classFilterId === "unassigned") {
        if (stu.classIds.length > 0) return false;
      } else if (classFilterId && classFilterId !== "all") {
        if (!stu.classIds.includes(classFilterId)) return false;
      }
      if (!q) return true;
      return (
        stu.firstName.toLowerCase().includes(q) ||
        stu.lastName.toLowerCase().includes(q) ||
        stu.studentCode.toLowerCase().includes(q) ||
        stu.externalRef.toLowerCase().includes(q)
      );
    })
    .sort(
      (a, b) =>
        a[sortBy].localeCompare(b[sortBy], undefined, {
          numeric: true,
          sensitivity: "base",
        }) ||
        a.lastName.localeCompare(b.lastName, undefined, {
          sensitivity: "base",
        }) ||
        a.firstName.localeCompare(b.firstName, undefined, {
          sensitivity: "base",
        }) ||
        a.studentCode.localeCompare(b.studentCode, undefined, {
          numeric: true,
          sensitivity: "base",
        }),
    );
}

export function formatPaperSubline(
  paper: Pick<Paper, "studentIdText" | "keyVersion">,
): string {
  return [
    paper.studentIdText ? `ID ${paper.studentIdText}` : "Unlinked",
    `key ${paper.keyVersion ?? "A"}`,
  ].join(", ");
}
