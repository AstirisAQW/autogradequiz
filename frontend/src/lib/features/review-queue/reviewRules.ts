import {
  ANSWER_CHOICES,
  type CorrectionValue,
  type Paper,
  type ReviewQueueItem,
} from "../../domain/schema.ts";
import { scorePaper } from "../../domain/scoring.ts";

export interface FlaggedQuestion {
  number: number;
  reason: string;
  readValue: string;
}

export function getFlaggedQuestions(paper: ReviewQueueItem): FlaggedQuestion[] {
  const items: FlaggedQuestion[] = [];
  for (const [key, flagReason] of Object.entries(paper.flags)) {
    const num = Number(key);
    if (!Number.isInteger(num) || num < 1) continue;
    const raw = paper.answers[num - 1] ?? "";
    if (flagReason === "ambiguous") {
      items.push({
        number: num,
        reason: "Unclear mark",
        readValue: raw || "blank",
      });
    } else if (flagReason === "multiple") {
      items.push({
        number: num,
        reason: `Two marks: ${raw || "?"}`,
        readValue: raw || "blank",
      });
    }
  }
  return items.sort((a, b) => a.number - b.number);
}

export function initialDraftsForPaper(
  paper: ReviewQueueItem | null,
): Record<number, CorrectionValue> {
  if (!paper) return {};
  const flagged = getFlaggedQuestions(paper);
  const drafts: Record<number, CorrectionValue> = {};

  for (const q of flagged) {
    const saved = paper.corrections[q.number];
    if (
      saved !== undefined &&
      (saved === "" ||
        ANSWER_CHOICES.includes(saved as (typeof ANSWER_CHOICES)[number]))
    ) {
      drafts[q.number] = saved as CorrectionValue;
    }
  }
  return drafts;
}

export function mergeUpdatedPaperIntoQueueItem(
  item: ReviewQueueItem,
  updated: Paper,
): ReviewQueueItem {
  if (
    item.answerKey.length > 0 &&
    updated.answers.length === item.answerKey.length
  ) {
    const rescored = scorePaper({
      answerKey: item.answerKey,
      points:
        item.points?.length === item.answerKey.length ? item.points : undefined,
      questionRules: item.questionRules,
      keyVersionFlagged: updated.keyVersionFlagged,
      answers: updated.answers,
      flags: updated.flags,
      corrections: updated.corrections,
    });
    return {
      ...item,
      ...updated,
      earnedPoints: rescored.earnedPoints,
      totalPoints: rescored.totalPoints,
    };
  }
  const earnedPoints =
    item.totalPoints > 0
      ? Math.round((updated.score / 100) * item.totalPoints * 100) / 100
      : 0;
  return {
    ...item,
    ...updated,
    earnedPoints,
  };
}

export function applyReviewQueueUpdate(
  queue: ReviewQueueItem[],
  selectedIndex: number,
  updated: Paper,
): {
  remainingQueue: ReviewQueueItem[];
  nextTarget: ReviewQueueItem | null;
  slideDir: "next" | "";
} {
  const remainingQueue = updated.needsReview
    ? queue.map((item) =>
        item.id === updated.id
          ? mergeUpdatedPaperIntoQueueItem(item, updated)
          : item,
      )
    : queue.filter((item) => item.id !== updated.id);

  const safeIndex = Math.max(0, selectedIndex);
  const nextTarget =
    remainingQueue[Math.min(safeIndex, Math.max(0, remainingQueue.length - 1))] ??
    null;

  return {
    remainingQueue,
    nextTarget,
    slideDir: updated.needsReview ? "" : "next",
  };
}
