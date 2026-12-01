import {
  ANSWER_CHOICES,
  KEY_VERSION_IDS,
  type FlagReason,
  type KeyVersionData,
  type KeyVersionId,
  type QuestionRule,
  type Quiz,
} from "./schema.ts";

export type { FlagReason };

export interface RescoreInput {
  answerKey: string[];
  points?: number[];
  questionRules?: QuestionRule[];
  keyVersionFlagged?: boolean;
  answers: string[];
  flags: Record<string, FlagReason>;
  corrections: Record<number, string>;
}

export interface RescoreResult {
  score: number;
  needsReview: boolean;
  earnedPoints: number;
  totalPoints: number;
}

export type QuestionEvalStatus =
  | "correct"
  | "partial"
  | "wrong"
  | "blank"
  | "flagged";

export interface QuestionEvalResult {
  status: QuestionEvalStatus;
  earned: number;
  max: number;
  effectiveChoice: string;
}

export function formatPointsValue(pts: number): string {
  const rounded = Math.round(pts * 100) / 100;
  if (Number.isInteger(rounded)) {
    return String(rounded);
  }
  return rounded.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

export function normalizeKeyEntry(raw: string): string {
  const parts = (raw ?? "")
    .toUpperCase()
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error("Answer key entries cannot be empty.");
  }
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const choice of parts) {
    if (!ANSWER_CHOICES.includes(choice as (typeof ANSWER_CHOICES)[number])) {
      throw new Error(`Invalid answer choice '${choice}'.`);
    }
    if (!seen.has(choice)) {
      seen.add(choice);
      ordered.push(choice);
    }
  }
  return ordered.join("+");
}

export function isQuizKeyConfigured(quiz: Pick<Quiz, "answerKey">): boolean {
  return (
    quiz.answerKey.length > 0 &&
    quiz.answerKey.every((entry) => entry.trim().length > 0)
  );
}

export function validateQuizKeyAndPoints(
  questionCount: number,
  rawAnswerKey: string[],
  rawPoints?: number[],
): { answerKey: string[]; points?: number[] } {
  if (rawAnswerKey.length !== questionCount) {
    throw new Error(`Expected ${questionCount} answer key entries.`);
  }
  const answerKey = rawAnswerKey.map((entry) => normalizeKeyEntry(entry));
  if (rawPoints === undefined) {
    return { answerKey };
  }
  if (rawPoints.length !== questionCount) {
    throw new Error(`Expected ${questionCount} point values.`);
  }
  const points = rawPoints.map((val) => {
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0) {
      throw new Error("Point values must be finite non-negative numbers.");
    }
    return num;
  });
  return { answerKey, points };
}

export function validateQuizQuestionRules(
  questionCount: number,
  rawRules?: QuestionRule[],
): QuestionRule[] | undefined {
  if (rawRules === undefined) return undefined;
  if (rawRules.length !== questionCount) {
    throw new Error(`Expected ${questionCount} question rule entries.`);
  }
  return rawRules.map((rule) => {
    const cleaned: QuestionRule = {};
    if (rule?.alternateAnswers?.length) {
      cleaned.alternateAnswers = rule.alternateAnswers.map((alt) => {
        const pts = Number(alt.points);
        if (!Number.isFinite(pts) || pts < 0) {
          throw new Error("Alternate answer points must be non-negative.");
        }
        return {
          choice: normalizeKeyEntry(alt.choice),
          points: pts,
        };
      });
    }
    if (rule?.incorrectPoints !== undefined) {
      const num = Number(rule.incorrectPoints);
      if (!Number.isFinite(num)) {
        throw new Error("incorrectPoints must be a finite number.");
      }
      if (num !== 0) {
        cleaned.incorrectPoints = num;
      }
    }
    if (rule?.tags?.length) {
      const tags = Array.from(
        new Set(rule.tags.map((t) => t.trim()).filter(Boolean)),
      );
      if (tags.length > 0) {
        cleaned.tags = tags;
      }
    }
    return cleaned;
  });
}

export function validateQuizKeyVersions(
  questionCount: number,
  rawVersions?: Partial<Record<KeyVersionId, KeyVersionData>>,
): Partial<Record<KeyVersionId, KeyVersionData>> | undefined {
  if (rawVersions === undefined) return undefined;
  const out: Partial<Record<KeyVersionId, KeyVersionData>> = {};
  for (const ver of KEY_VERSION_IDS) {
    if (ver === "A") continue;
    const data = rawVersions[ver];
    if (!data) continue;
    const { answerKey, points } = validateQuizKeyAndPoints(
      questionCount,
      data.answerKey,
      data.points,
    );
    const rules = validateQuizQuestionRules(questionCount, data.questionRules);
    out[ver] = {
      answerKey,
      ...(points !== undefined ? { points } : {}),
      ...(rules && rules.some((r) => Object.keys(r).length > 0)
        ? { questionRules: rules }
        : {}),
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function scoringSnapshot(quiz: Quiz): string {
  return JSON.stringify({
    answerKey: quiz.answerKey,
    points: quiz.points ?? null,
    questionRules: quiz.questionRules ?? null,
    keyVersions: quiz.keyVersions ?? null,
  });
}

export function resolveEffectiveChoice(
  questionNumber: number,
  answers: string[],
  flags: Record<string, FlagReason>,
  corrections: Record<number, string>,
): { choice: string; isUnresolvedFlag: boolean; isCorrected: boolean } {
  if (corrections[questionNumber] !== undefined) {
    return {
      choice: corrections[questionNumber],
      isUnresolvedFlag: false,
      isCorrected: true,
    };
  }
  if (flags[String(questionNumber)] !== undefined) {
    return {
      choice: "",
      isUnresolvedFlag: true,
      isCorrected: false,
    };
  }
  return {
    choice: answers[questionNumber - 1] ?? "",
    isUnresolvedFlag: false,
    isCorrected: false,
  };
}

function buildAlternateMap(
  rule: QuestionRule | undefined,
): Map<string, number> {
  const map = new Map<string, number>();
  for (const alt of rule?.alternateAnswers ?? []) {
    const pts = Number(alt.points);
    if (!Number.isFinite(pts)) continue;
    for (const ch of alt.choice.split("+")) {
      const cleaned = ch.trim();
      if (!cleaned) continue;
      map.set(cleaned, Math.max(map.get(cleaned) ?? pts, pts));
    }
  }
  return map;
}

export function evaluateQuestionScore(params: {
  questionNumber: number;
  answerKey: string[];
  points?: number[];
  questionRules?: QuestionRule[];
  answers: string[];
  flags: Record<string, FlagReason>;
  corrections: Record<number, string>;
}): QuestionEvalResult {
  const {
    questionNumber,
    answerKey,
    points,
    questionRules,
    answers,
    flags,
    corrections,
  } = params;
  const idx = questionNumber - 1;
  const weight = points ? Number(points[idx] ?? 1) : 1;
  const rule = questionRules?.[idx];
  const hasAlternates = Boolean(rule?.alternateAnswers?.length);
  const altMap = hasAlternates ? buildAlternateMap(rule) : null;
  let max = weight > 0 ? weight : 0;
  if (altMap) {
    for (const pts of altMap.values()) {
      if (pts > max) max = pts;
    }
  }

  const { choice, isUnresolvedFlag } = resolveEffectiveChoice(
    questionNumber,
    answers,
    flags,
    corrections,
  );
  if (isUnresolvedFlag) {
    return { status: "flagged", earned: 0, max, effectiveChoice: "" };
  }
  if (choice === "") {
    return { status: "blank", earned: 0, max, effectiveChoice: "" };
  }

  const rawKey = answerKey[idx] ?? "";
  const isCorrect = rawKey.includes("+")
    ? rawKey.split("+").includes(choice)
    : rawKey === choice;
  if (isCorrect) {
    return { status: "correct", earned: weight, max, effectiveChoice: choice };
  }

  if (altMap?.has(choice)) {
    return {
      status: "partial",
      earned: altMap.get(choice) ?? 0,
      max,
      effectiveChoice: choice,
    };
  }

  const incorrectPts = Number(rule?.incorrectPoints ?? 0);
  return {
    status: "wrong",
    earned: Number.isFinite(incorrectPts) ? incorrectPts : 0,
    max,
    effectiveChoice: choice,
  };
}

export function scorePaper({
  answerKey,
  points,
  questionRules,
  keyVersionFlagged,
  answers,
  flags,
  corrections,
}: RescoreInput): RescoreResult {
  const questionCount = answerKey.length;
  if (points !== undefined && points.length !== questionCount) {
    throw new Error(
      `Expected ${questionCount} point values, got ${points.length}.`,
    );
  }

  let earnedPoints = 0;
  let totalPoints = 0;
  let hasUnresolvedFlag = false;
  let allBlank = questionCount > 0;

  for (let qNum = 1; qNum <= questionCount; qNum += 1) {
    const evalRes = evaluateQuestionScore({
      questionNumber: qNum,
      answerKey,
      points,
      questionRules,
      answers,
      flags,
      corrections,
    });
    totalPoints += evalRes.max;
    earnedPoints += evalRes.earned;
    if (evalRes.status === "flagged") {
      hasUnresolvedFlag = true;
    }
    if (allBlank) {
      const effective =
        corrections[qNum] !== undefined
          ? corrections[qNum]
          : (answers[qNum - 1] ?? "");
      if (effective !== "") {
        allBlank = false;
      }
    }
  }

  const hasAnyCorrection = Object.keys(corrections).length > 0;
  const needsReview =
    hasUnresolvedFlag ||
    Boolean(keyVersionFlagged) ||
    (allBlank && !hasAnyCorrection);
  const score = totalPoints > 0 ? (earnedPoints / totalPoints) * 100 : 0;

  return { score, needsReview, earnedPoints, totalPoints };
}
