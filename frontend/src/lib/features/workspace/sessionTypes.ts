import type { WorkspaceDirectoryHandle } from "../../adapters/workspaceFolder.ts";
import type {
  ClassRecord,
  FlagReason,
  KeyVersionId,
  Paper,
  Quiz,
  Student,
} from "../../domain/schema.ts";

export interface GradedPaperDraft {
  answers: string[];
  flags: Record<string, FlagReason>;
  confidence: number[];
  keyVersion: KeyVersionId;
  detectedKeyVersion?: string;
  keyVersionFlagged: boolean;
  nameText: string;
  dateText: string;
  classText: string;
  studentIdText: string;
  headerConfidence?: Record<string, number>;
  alignedPreviewJpegBase64: string;
  needsReviewHint?: boolean;
}

export interface WorkspaceSession {
  name: string;
  createdAt: string;
  lastModified: string;
  classes: ClassRecord[];
  students: Student[];
  quizzes: Quiz[];
  papersByQuiz: Record<string, Paper[]>;
  alignedPreviews: Record<string, string>;
  dirtyPreviewIds: Set<string>;
  isDirty: boolean;
  lastExportedAt: string | null;
  directoryHandle: WorkspaceDirectoryHandle | null;
}

export interface ReviewIdentityUpdate {
  nameText?: string;
  dateText?: string;
  classText?: string;
  studentIdText?: string;
  studentId?: string | null;
}

export function createId(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
