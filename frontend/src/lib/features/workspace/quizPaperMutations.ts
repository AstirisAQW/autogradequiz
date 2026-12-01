import {
  getAvailableKeyVersions,
  resolveQuizKeyForVersion,
} from "../../domain/keyVersion.ts";
import { hasMinAlnum } from "../../domain/rosterRules.ts";
import {
  ANSWER_CHOICES,
  TEMPLATE_QUESTION_COUNTS,
  type KeyVersionData,
  type KeyVersionId,
  type Paper,
  type QuestionRule,
  type Quiz,
  type QuizSummary,
  type QuizWorkspace,
  type ReviewQueueItem,
  type TemplateId,
} from "../../domain/schema.ts";
import {
  isQuizKeyConfigured,
  scorePaper,
  scoringSnapshot,
  validateQuizKeyAndPoints,
  validateQuizKeyVersions,
  validateQuizQuestionRules,
} from "../../domain/scoring.ts";
import {
  syncNewPaperRoster,
  syncReviewedPaperRoster,
} from "./rosterMutations.ts";
import {
  createId,
  type GradedPaperDraft,
  type ReviewIdentityUpdate,
  type WorkspaceSession,
} from "./sessionTypes.ts";

type NextTimestampFn = () => string;

export function applyRescoreToPaper(
  quiz: Quiz,
  paper: Paper,
  options?: {
    requestedVersion?: string;
    setKeyVersion?: boolean;
    kvFlagged?: boolean;
    extraNeedsReview?: boolean;
  },
): void {
  const resolved = resolveQuizKeyForVersion(
    quiz,
    options?.requestedVersion ?? paper.keyVersion,
  );
  if (options?.setKeyVersion) {
    paper.keyVersion = resolved.version;
  }
  if (options?.kvFlagged !== undefined) {
    paper.keyVersionFlagged = options.kvFlagged;
  }
  const scored = scorePaper({
    answerKey: resolved.answerKey,
    points: resolved.points,
    questionRules: resolved.questionRules,
    keyVersionFlagged: paper.keyVersionFlagged,
    answers: paper.answers,
    flags: paper.flags,
    corrections: paper.corrections,
  });
  paper.score = scored.score;
  paper.needsReview = scored.needsReview || Boolean(options?.extraNeedsReview);
}

export function readQuizSummaries(session: WorkspaceSession): QuizSummary[] {
  return session.quizzes
    .map((quiz) => {
      const papers = session.papersByQuiz[quiz.id] ?? [];
      return {
        ...structuredClone(quiz),
        paperCount: papers.length,
        needsReviewCount: papers.filter((p) => p.needsReview).length,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function readQuizWorkspace(
  session: WorkspaceSession,
  quizId: string,
): QuizWorkspace | null {
  const quiz = session.quizzes.find((q) => q.id === quizId);
  if (!quiz) return null;
  const papers = [...(session.papersByQuiz[quizId] ?? [])]
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    )
    .map((p) => structuredClone(p));
  return { quiz: structuredClone(quiz), papers };
}

export function saveQuizInSession(
  session: WorkspaceSession,
  input: {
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
  },
  nextTimestamp: NextTimestampFn,
): Quiz {
  const name = input.name.trim();
  if (!name) {
    throw new Error("Quiz name cannot be empty.");
  }
  const questionCount =
    TEMPLATE_QUESTION_COUNTS[input.templateId as TemplateId];
  if (!questionCount) {
    throw new Error(`Unknown template id: ${input.templateId}`);
  }
  if (input.answerKey.length !== questionCount) {
    throw new Error(`Expected ${questionCount} answer key entries.`);
  }

  const existing = input.id
    ? session.quizzes.find((q) => q.id === input.id)
    : undefined;
  const isAllBlank = input.answerKey.every((entry) => entry.trim() === "");

  let normKey: string[];
  let points: number[] | undefined;
  if (isAllBlank) {
    const alreadyConfigured =
      existing !== undefined &&
      (isQuizKeyConfigured(existing) ||
        (session.papersByQuiz[existing.id]?.length ?? 0) > 0);
    if (alreadyConfigured) {
      throw new Error(
        "Answer key cannot be blank once papers are graded or a key is set.",
      );
    }
    const validated = validateQuizKeyAndPoints(
      questionCount,
      Array<string>(questionCount).fill("A"),
      input.points,
    );
    normKey = Array<string>(questionCount).fill("");
    points = validated.points;
  } else {
    const validated = validateQuizKeyAndPoints(
      questionCount,
      input.answerKey,
      input.points,
    );
    normKey = validated.answerKey;
    points = validated.points;
  }

  const rules = validateQuizQuestionRules(questionCount, input.questionRules);
  const keyVersions = validateQuizKeyVersions(questionCount, input.keyVersions);

  const targetId = existing?.id ?? input.id ?? createId();
  const knownClasses = new Set(session.classes.map((c) => c.id));
  const resolvedClassIds =
    input.classIds !== undefined
      ? Array.from(new Set(input.classIds)).filter((cid) =>
          knownClasses.has(cid),
        )
      : [...(existing?.classIds ?? [])];
  const resolvedTags =
    input.tags !== undefined
      ? Array.from(new Set(input.tags.map((t) => t.trim()).filter(Boolean)))
      : [...(existing?.tags ?? [])];
  const resolvedDate =
    input.date !== undefined ? input.date.trim() : (existing?.date ?? "");

  const quiz: Quiz = {
    id: targetId,
    name,
    templateId: existing?.templateId ?? input.templateId,
    answerKey: normKey,
    createdAt: existing?.createdAt ?? nextTimestamp(),
    ...(resolvedDate ? { date: resolvedDate } : {}),
    ...(resolvedClassIds.length > 0 ? { classIds: resolvedClassIds } : {}),
    ...(resolvedTags.length > 0 ? { tags: resolvedTags } : {}),
    ...(points !== undefined
      ? { points }
      : existing?.points
        ? { points: [...existing.points] }
        : {}),
    ...(rules !== undefined
      ? rules.some((r) => Object.keys(r).length > 0)
        ? { questionRules: rules }
        : {}
      : existing?.questionRules
        ? { questionRules: structuredClone(existing.questionRules) }
        : {}),
    ...(input.keyVersions !== undefined
      ? keyVersions
        ? { keyVersions }
        : {}
      : existing?.keyVersions
        ? { keyVersions: structuredClone(existing.keyVersions) }
        : {}),
  };

  session.quizzes = [
    ...session.quizzes.filter((q) => q.id !== targetId),
    quiz,
  ];
  session.papersByQuiz[targetId] ??= [];

  if (existing && scoringSnapshot(existing) !== scoringSnapshot(quiz)) {
    const avail = new Set(getAvailableKeyVersions(quiz));
    for (const paper of session.papersByQuiz[targetId]) {
      const prevKv = (paper.keyVersion ?? "A") as KeyVersionId;
      const kvRemoved = !avail.has(prevKv);
      applyRescoreToPaper(quiz, paper, {
        requestedVersion: kvRemoved ? "A" : prevKv,
        setKeyVersion: kvRemoved,
        kvFlagged: kvRemoved || Boolean(paper.keyVersionFlagged),
      });
    }
  }

  return structuredClone(quiz);
}

export function deleteQuizInSession(
  session: WorkspaceSession,
  quizId: string,
): void {
  if (!session.quizzes.some((q) => q.id === quizId)) {
    throw new Error(`Quiz ${quizId} not found.`);
  }
  for (const paper of session.papersByQuiz[quizId] ?? []) {
    delete session.alignedPreviews[paper.id];
    session.dirtyPreviewIds.delete(paper.id);
  }
  delete session.papersByQuiz[quizId];
  session.quizzes = session.quizzes.filter((q) => q.id !== quizId);
}

export function saveGradedPaperInSession(
  session: WorkspaceSession,
  quizId: string,
  draft: GradedPaperDraft,
  nextTimestamp: NextTimestampFn,
  paperId?: string,
): Paper {
  const quiz = session.quizzes.find((q) => q.id === quizId);
  if (!quiz) {
    throw new Error(`Quiz ${quizId} not found.`);
  }
  const papers = (session.papersByQuiz[quizId] ??= []);
  const trimmedPaperId = paperId?.trim() || undefined;
  const existingIdx = trimmedPaperId
    ? papers.findIndex((p) => p.id === trimmedPaperId)
    : -1;
  const existing = existingIdx >= 0 ? papers[existingIdx] : undefined;

  const availableKvs = getAvailableKeyVersions(quiz);
  const multiKey = availableKvs.length > 1;
  const detectedKv = (draft.detectedKeyVersion ?? "").trim().toUpperCase();
  const activeVer = resolveQuizKeyForVersion(
    quiz,
    draft.keyVersion || detectedKv || existing?.keyVersion || "A",
  ).version;
  const kvFlagged =
    multiKey &&
    (draft.keyVersionFlagged ||
      !detectedKv ||
      !availableKvs.includes(detectedKv as KeyVersionId));

  let paper: Paper;
  if (existing) {
    const base = structuredClone(existing);
    delete base.detectedKeyVersion;

    const mergedCode = base.studentIdText || draft.studentIdText.trim();
    let nextStudentId = base.studentId;
    let nextName = base.nameText || draft.nameText;
    let nextClass = base.classText || draft.classText;
    if (nextStudentId === null && hasMinAlnum(mergedCode, 2)) {
      const synced = syncNewPaperRoster(
        session,
        mergedCode,
        nextName,
        nextClass,
        nextTimestamp,
      );
      nextStudentId = synced.studentId;
      nextName = synced.nameText;
      nextClass = synced.classText;
    }

    paper = {
      ...base,
      status: "done",
      answers: [...draft.answers],
      flags: { ...draft.flags },
      confidence: [...draft.confidence],
      corrections: {},
      keyVersion: activeVer,
      ...(detectedKv ? { detectedKeyVersion: detectedKv } : {}),
      nameText: nextName,
      dateText: base.dateText || draft.dateText,
      classText: nextClass,
      studentIdText: mergedCode,
      studentId: nextStudentId,
      ...(draft.headerConfidence
        ? { headerConfidence: { ...draft.headerConfidence } }
        : {}),
    };
  } else {
    const scannedCode = draft.studentIdText.trim();
    const synced = syncNewPaperRoster(
      session,
      scannedCode,
      draft.nameText,
      draft.classText,
      nextTimestamp,
    );
    paper = {
      id: trimmedPaperId ?? createId(),
      quizId: quiz.id,
      status: "done",
      answers: [...draft.answers],
      flags: { ...draft.flags },
      confidence: [...draft.confidence],
      keyVersion: activeVer,
      ...(detectedKv ? { detectedKeyVersion: detectedKv } : {}),
      nameText: synced.nameText,
      dateText: draft.dateText,
      classText: synced.classText,
      studentIdText: scannedCode,
      ...(draft.headerConfidence
        ? { headerConfidence: { ...draft.headerConfidence } }
        : {}),
      studentId: synced.studentId,
      corrections: {},
      score: 0,
      needsReview: false,
      createdAt: nextTimestamp(),
    };
  }

  applyRescoreToPaper(quiz, paper, {
    requestedVersion: activeVer,
    setKeyVersion: true,
    kvFlagged,
    extraNeedsReview: draft.needsReviewHint,
  });

  if (existingIdx >= 0) {
    papers[existingIdx] = paper;
  } else {
    papers.push(paper);
  }

  if (draft.alignedPreviewJpegBase64) {
    session.alignedPreviews[paper.id] = draft.alignedPreviewJpegBase64.startsWith(
      "data:",
    )
      ? draft.alignedPreviewJpegBase64
      : `data:image/jpeg;base64,${draft.alignedPreviewJpegBase64}`;
    session.dirtyPreviewIds.add(paper.id);
  }

  return structuredClone(paper);
}

export function readReviewQueue(session: WorkspaceSession): ReviewQueueItem[] {
  const queue: ReviewQueueItem[] = [];
  for (const quiz of session.quizzes) {
    const availKvs = getAvailableKeyVersions(quiz);
    for (const paper of session.papersByQuiz[quiz.id] ?? []) {
      if (!paper.needsReview) continue;
      const resolved = resolveQuizKeyForVersion(quiz, paper.keyVersion);
      const scored = scorePaper({
        answerKey: resolved.answerKey,
        points: resolved.points,
        questionRules: resolved.questionRules,
        keyVersionFlagged: paper.keyVersionFlagged,
        answers: paper.answers,
        flags: paper.flags,
        corrections: paper.corrections,
      });
      queue.push({
        ...structuredClone(paper),
        quizName: quiz.name,
        answerKey: [...resolved.answerKey],
        ...(resolved.points ? { points: [...resolved.points] } : {}),
        ...(resolved.questionRules
          ? { questionRules: structuredClone(resolved.questionRules) }
          : {}),
        availableKeyVersions: availKvs,
        earnedPoints: scored.earnedPoints,
        totalPoints: scored.totalPoints,
      });
    }
  }
  return queue.sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export function submitReviewInSession(
  session: WorkspaceSession,
  quizId: string,
  paperId: string,
  update: {
    corrections?: Record<number, string>;
    keyVersion?: KeyVersionId;
    identity?: ReviewIdentityUpdate;
  },
  nextTimestamp: NextTimestampFn,
): Paper {
  const quiz = session.quizzes.find((q) => q.id === quizId);
  if (!quiz) {
    throw new Error(`Quiz ${quizId} not found.`);
  }
  const papers = session.papersByQuiz[quizId] ?? [];
  const idx = papers.findIndex((p) => p.id === paperId);
  if (idx < 0) {
    throw new Error(`Paper ${paperId} not found.`);
  }
  const paper = papers[idx];
  const qCount = quiz.answerKey.length;

  const nextCorrections: Record<number, string> = { ...paper.corrections };
  if (update.corrections) {
    for (const [rawKey, choice] of Object.entries(update.corrections)) {
      const num = Number(rawKey);
      if (!Number.isInteger(num) || num < 1 || num > qCount) {
        throw new Error(`Question number ${rawKey} out of range.`);
      }
      if (
        choice !== "" &&
        !ANSWER_CHOICES.includes(choice as (typeof ANSWER_CHOICES)[number])
      ) {
        throw new Error(`Invalid correction choice '${choice}'.`);
      }
      nextCorrections[num] = choice;
    }
  }

  const ident = update.identity ?? {};
  const synced = syncReviewedPaperRoster(session, paper, ident, nextTimestamp);

  const updated: Paper = {
    ...structuredClone(paper),
    nameText: synced.nameText,
    dateText: ident.dateText !== undefined ? ident.dateText : paper.dateText,
    classText: synced.classText,
    studentIdText: synced.studentIdText,
    studentId: synced.studentId,
    corrections: nextCorrections,
  };

  const nextKvFlagged =
    update.keyVersion !== undefined ? false : Boolean(paper.keyVersionFlagged);
  applyRescoreToPaper(quiz, updated, {
    requestedVersion: update.keyVersion ?? paper.keyVersion ?? "A",
    setKeyVersion:
      update.keyVersion !== undefined || paper.keyVersion !== undefined,
    kvFlagged: nextKvFlagged,
  });

  papers[idx] = updated;
  return structuredClone(updated);
}

export function deletePaperInSession(
  session: WorkspaceSession,
  quizId: string,
  paperId: string,
): void {
  const papers = session.papersByQuiz[quizId];
  if (!papers || !papers.some((p) => p.id === paperId)) {
    throw new Error(`Paper ${paperId} not found.`);
  }
  session.papersByQuiz[quizId] = papers.filter((p) => p.id !== paperId);
  delete session.alignedPreviews[paperId];
  session.dirtyPreviewIds.delete(paperId);
}
