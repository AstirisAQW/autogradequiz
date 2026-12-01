import {
  createDirectoryHandleFromFileList,
  readWorkspaceDirectory,
  writeWorkspaceDirectory,
  type FolderSourceFormat,
  type RelativeFileLike,
  type WorkspaceDirectoryHandle,
} from "../../adapters/workspaceFolder.ts";
import { validateFolderName } from "../../domain/rosterRules.ts";
import {
  WORKSPACE_BUNDLE_VERSION,
  type ClassDetail,
  type ClassSummary,
  type ClassWithCount,
  type FolderSummary,
  type KeyVersionData,
  type KeyVersionId,
  type Paper,
  type QuestionRule,
  type Quiz,
  type QuizSummary,
  type QuizWorkspace,
  type ReviewQueueItem,
  type Roster,
  type Student,
  type StudentDetail,
  type WorkspaceBundleV1,
} from "../../domain/schema.ts";
import {
  deletePaperInSession,
  deleteQuizInSession,
  readQuizSummaries,
  readQuizWorkspace,
  readReviewQueue,
  saveGradedPaperInSession,
  saveQuizInSession,
  submitReviewInSession,
} from "./quizPaperMutations.ts";
import {
  deleteClassInSession,
  deleteStudentInSession,
  importStudentsInSession,
  readClassDetail,
  readClassSummaries,
  readRoster,
  readStudentDetail,
  saveClassInSession,
  saveStudentInSession,
} from "./rosterMutations.ts";
import type {
  GradedPaperDraft,
  ReviewIdentityUpdate,
  WorkspaceSession,
} from "./sessionTypes.ts";
import { WORKSPACE_GUIDE_MARKDOWN } from "./workspaceGuide.ts";

export type { GradedPaperDraft, ReviewIdentityUpdate };

type WorkspaceListener = () => void;

export class InMemoryWorkspaceStore {
  private session: WorkspaceSession | null = null;
  private sessionVersion = 0;
  private lastTsMs = 0;
  private saveInFlight = false;
  private readonly listeners = new Set<WorkspaceListener>();

  private nextTimestamp = (): string => {
    const now = Date.now();
    this.lastTsMs = now > this.lastTsMs ? now : this.lastTsMs + 1;
    return new Date(this.lastTsMs).toISOString();
  };

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  subscribe(listener: WorkspaceListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  notifyWorkspaceChanged(): void {
    this.emit();
  }

  private requireSession(): WorkspaceSession {
    if (!this.session) {
      throw new Error("Create or open a workspace first.");
    }
    return this.session;
  }

  private touchModified(session: WorkspaceSession, dirty = true): void {
    session.lastModified = this.nextTimestamp();
    if (dirty) {
      session.isDirty = true;
    }
  }

  getSessionVersion(): number {
    return this.sessionVersion;
  }

  getActiveWorkspaceName(): string | null {
    return this.session?.name ?? null;
  }

  isDirty(): boolean {
    return this.session?.isDirty ?? false;
  }

  hasLinkedFolder(): boolean {
    return Boolean(this.session?.directoryHandle);
  }

  private buildBundle(session: WorkspaceSession): WorkspaceBundleV1 {
    return {
      schemaVersion: WORKSPACE_BUNDLE_VERSION,
      name: session.name,
      createdAt: session.createdAt,
      lastModified: session.lastModified,
      classes: structuredClone(session.classes),
      students: structuredClone(session.students),
      quizzes: structuredClone(session.quizzes),
      papersByQuiz: structuredClone(session.papersByQuiz),
    };
  }

  getSummary(): FolderSummary | null {
    if (!this.session) return null;
    let paperCount = 0;
    let needsReviewCount = 0;
    for (const papers of Object.values(this.session.papersByQuiz)) {
      paperCount += papers.length;
      for (const p of papers) {
        if (p.needsReview) needsReviewCount += 1;
      }
    }
    return {
      name: this.session.name,
      createdAt: this.session.createdAt,
      lastModified: this.session.lastModified,
      classCount: this.session.classes.length,
      studentCount: this.session.students.length,
      quizCount: this.session.quizzes.length,
      paperCount,
      needsReviewCount,
      isDirty: this.session.isDirty,
      lastExportedAt: this.session.lastExportedAt,
      linkedFolderName: this.session.directoryHandle?.name ?? null,
    };
  }

  createWorkspace(name: string): FolderSummary {
    const err = validateFolderName(name);
    if (err) throw new Error(err);
    const now = this.nextTimestamp();
    this.session = {
      name: name.trim(),
      createdAt: now,
      lastModified: now,
      classes: [],
      students: [],
      quizzes: [],
      papersByQuiz: {},
      alignedPreviews: {},
      dirtyPreviewIds: new Set(),
      isDirty: false,
      lastExportedAt: null,
      directoryHandle: null,
    };
    this.sessionVersion += 1;
    this.emit();
    return this.getSummary()!;
  }

  renameWorkspace(newName: string): FolderSummary {
    const session = this.requireSession();
    const err = validateFolderName(newName);
    if (err) throw new Error(err);
    const cleaned = newName.trim();
    if (cleaned !== session.name) {
      session.name = cleaned;
      this.touchModified(session, true);
      this.emit();
    }
    return this.getSummary()!;
  }

  closeWorkspace(): void {
    this.session = null;
    this.sessionVersion += 1;
    this.emit();
  }

  async openWorkspaceDirectory(dir: WorkspaceDirectoryHandle): Promise<{
    summary: FolderSummary;
    sourceFormat: FolderSourceFormat;
  }> {
    const { bundle, alignedPreviews, sourceFormat, embeddedPreviewIds } =
      await readWorkspaceDirectory(dir);
    this.session = {
      name: bundle.name,
      createdAt: bundle.createdAt,
      lastModified: bundle.lastModified,
      classes: structuredClone(bundle.classes),
      students: structuredClone(bundle.students),
      quizzes: structuredClone(bundle.quizzes),
      papersByQuiz: structuredClone(bundle.papersByQuiz),
      alignedPreviews: { ...alignedPreviews },
      dirtyPreviewIds:
        sourceFormat === "legacy"
          ? new Set(Object.keys(alignedPreviews))
          : new Set(embeddedPreviewIds),
      isDirty: false,
      lastExportedAt: sourceFormat === "empty" ? null : bundle.lastModified,
      directoryHandle: dir,
    };
    this.sessionVersion += 1;
    this.emit();
    return { summary: this.getSummary()!, sourceFormat };
  }

  async openWorkspaceFileList(files: Iterable<RelativeFileLike>): Promise<{
    summary: FolderSummary;
    sourceFormat: FolderSourceFormat;
  }> {
    const dir = createDirectoryHandleFromFileList(files);
    const { bundle, alignedPreviews, sourceFormat } =
      await readWorkspaceDirectory(dir);
    this.session = {
      name: bundle.name,
      createdAt: bundle.createdAt,
      lastModified: bundle.lastModified,
      classes: structuredClone(bundle.classes),
      students: structuredClone(bundle.students),
      quizzes: structuredClone(bundle.quizzes),
      papersByQuiz: structuredClone(bundle.papersByQuiz),
      alignedPreviews: { ...alignedPreviews },
      dirtyPreviewIds: new Set(),
      isDirty: false,
      lastExportedAt: sourceFormat === "empty" ? null : bundle.lastModified,
      directoryHandle: null,
    };
    this.sessionVersion += 1;
    this.emit();
    return { summary: this.getSummary()!, sourceFormat };
  }

  exportWorkspaceJson(): {
    filename: string;
    blob: Blob;
    summary: FolderSummary;
  } {
    const session = this.requireSession();
    const bundle = this.buildBundle(session);
    if (Object.keys(session.alignedPreviews).length > 0) {
      bundle.alignedPreviews = { ...session.alignedPreviews };
    }
    const json = JSON.stringify(bundle, null, 2) + "\n";
    session.isDirty = false;
    session.lastExportedAt = this.nextTimestamp();
    this.emit();

    const blob = new Blob([json], { type: "application/json;charset=utf-8;" });
    return { filename: "workspace.json", blob, summary: this.getSummary()! };
  }

  async saveToLinkedFolder(targetDir?: WorkspaceDirectoryHandle): Promise<{
    folderName: string;
    summary: FolderSummary;
  }> {
    if (this.saveInFlight) {
      throw new Error("A folder save is already in progress.");
    }
    const session = this.requireSession();
    const dir = targetDir ?? session.directoryHandle;
    if (!dir) {
      throw new Error("No folder is linked to this workspace yet.");
    }
    const startVersion = this.sessionVersion;
    const snapshotModified = session.lastModified;
    const bundleSnapshot = this.buildBundle(session);
    const previewsSnapshot = { ...session.alignedPreviews };
    const isSwitchingFolder =
      targetDir !== undefined && targetDir !== session.directoryHandle;
    const dirtyIdsSnapshot = isSwitchingFolder
      ? undefined
      : new Set(session.dirtyPreviewIds);

    this.saveInFlight = true;
    try {
      await writeWorkspaceDirectory(
        dir,
        bundleSnapshot,
        previewsSnapshot,
        WORKSPACE_GUIDE_MARKDOWN,
        dirtyIdsSnapshot,
      );
    } finally {
      this.saveInFlight = false;
    }

    const savedAt = this.nextTimestamp();
    if (this.sessionVersion !== startVersion || this.session !== session) {
      let paperCount = 0;
      let needsReviewCount = 0;
      for (const papers of Object.values(bundleSnapshot.papersByQuiz)) {
        paperCount += papers.length;
        for (const p of papers) {
          if (p.needsReview) needsReviewCount += 1;
        }
      }
      return {
        folderName: dir.name,
        summary: this.getSummary() ?? {
          name: bundleSnapshot.name,
          createdAt: bundleSnapshot.createdAt,
          lastModified: bundleSnapshot.lastModified,
          classCount: bundleSnapshot.classes.length,
          studentCount: bundleSnapshot.students.length,
          quizCount: bundleSnapshot.quizzes.length,
          paperCount,
          needsReviewCount,
          isDirty: false,
          lastExportedAt: savedAt,
          linkedFolderName: dir.name,
        },
      };
    }

    if (dirtyIdsSnapshot) {
      for (const id of dirtyIdsSnapshot) {
        if (session.alignedPreviews[id] === previewsSnapshot[id]) {
          session.dirtyPreviewIds.delete(id);
        }
      }
    } else {
      for (const [id, dataUrl] of Object.entries(previewsSnapshot)) {
        if (session.alignedPreviews[id] === dataUrl) {
          session.dirtyPreviewIds.delete(id);
        }
      }
    }

    session.directoryHandle = dir;
    if (session.lastModified === snapshotModified) {
      session.isDirty = false;
    }
    session.lastExportedAt = savedAt;
    this.emit();
    return { folderName: dir.name, summary: this.getSummary()! };
  }

  getRoster(): Roster {
    return readRoster(this.requireSession());
  }

  listClassSummaries(): ClassSummary[] {
    return readClassSummaries(this.requireSession());
  }

  getClassDetail(classId: string): ClassDetail | null {
    const session = this.requireSession();
    return readClassDetail(session, classId, readQuizSummaries(session));
  }

  saveClass(input: {
    id?: string;
    name: string;
    term?: string;
  }): ClassWithCount {
    const session = this.requireSession();
    const saved = saveClassInSession(session, input, this.nextTimestamp);
    this.touchModified(session, true);
    this.emit();
    return saved;
  }

  deleteClass(classId: string): void {
    const session = this.requireSession();
    deleteClassInSession(session, classId);
    this.touchModified(session, true);
    this.emit();
  }

  getStudentDetail(studentId: string): StudentDetail | null {
    return readStudentDetail(this.requireSession(), studentId);
  }

  saveStudent(input: {
    id?: string;
    studentCode: string;
    firstName: string;
    lastName: string;
    externalRef?: string;
    classIds?: string[];
  }): Student {
    const session = this.requireSession();
    const saved = saveStudentInSession(session, input, this.nextTimestamp);
    this.touchModified(session, true);
    this.emit();
    return saved;
  }

  importStudents(
    items: Array<{
      studentCode?: string;
      firstName: string;
      lastName: string;
      externalRef?: string;
      className?: string;
    }>,
  ): { imported: number; skipped: number; students: Student[] } {
    const session = this.requireSession();
    const result = importStudentsInSession(session, items, this.nextTimestamp);
    if (result.imported > 0) {
      this.touchModified(session, true);
      this.emit();
    }
    return result;
  }

  deleteStudent(studentId: string): void {
    const session = this.requireSession();
    deleteStudentInSession(session, studentId);
    this.touchModified(session, true);
    this.emit();
  }

  listQuizSummaries(): QuizSummary[] {
    return readQuizSummaries(this.requireSession());
  }

  getQuizWorkspace(quizId: string): QuizWorkspace | null {
    return readQuizWorkspace(this.requireSession(), quizId);
  }

  saveQuiz(input: {
    id?: string;
    name: string;
    templateId: string;
    answerKey: string[];
    points?: number[];
    date?: string;
    classIds?: string[];
    tags?: string[];
    questionRules?: QuestionRule[];
    keyVersions?: Partial<Record<KeyVersionId, KeyVersionData>>;
  }): Quiz {
    const session = this.requireSession();
    const saved = saveQuizInSession(session, input, this.nextTimestamp);
    this.touchModified(session, true);
    this.emit();
    return saved;
  }

  deleteQuiz(quizId: string): void {
    const session = this.requireSession();
    deleteQuizInSession(session, quizId);
    this.touchModified(session, true);
    this.emit();
  }

  saveGradedPaper(
    quizId: string,
    draft: GradedPaperDraft,
    paperId?: string,
    options?: { notify?: boolean },
  ): Paper {
    const session = this.requireSession();
    const saved = saveGradedPaperInSession(
      session,
      quizId,
      draft,
      this.nextTimestamp,
      paperId,
    );
    this.touchModified(session, true);
    if (options?.notify !== false) {
      this.emit();
    }
    return saved;
  }

  getReviewQueue(): ReviewQueueItem[] {
    return readReviewQueue(this.requireSession());
  }

  submitReview(
    quizId: string,
    paperId: string,
    update: {
      corrections?: Record<number, string>;
      keyVersion?: KeyVersionId;
      identity?: ReviewIdentityUpdate;
    },
  ): Paper {
    const session = this.requireSession();
    const saved = submitReviewInSession(
      session,
      quizId,
      paperId,
      update,
      this.nextTimestamp,
    );
    this.touchModified(session, true);
    this.emit();
    return saved;
  }

  deletePaper(quizId: string, paperId: string): void {
    const session = this.requireSession();
    deletePaperInSession(session, quizId, paperId);
    this.touchModified(session, true);
    this.emit();
  }

  getPaperImageUrl(_quizId: string, paperId: string): string {
    return this.session?.alignedPreviews[paperId] ?? "";
  }
}

export function createWorkspaceStore(): InMemoryWorkspaceStore {
  return new InMemoryWorkspaceStore();
}

export const workspaceStore = createWorkspaceStore();
