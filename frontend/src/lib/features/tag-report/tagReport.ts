import { resolveQuizKeyForVersion } from "../../domain/keyVersion.ts";
import type { Paper, Quiz } from "../../domain/schema.ts";
import { evaluateQuestionScore } from "../../domain/scoring.ts";

export interface TagPerformanceRow {
  tag: string;
  questionNumbers: number[];
  questionCount: number;
  gradedPaperCount: number;
  earnedPoints: number;
  possiblePoints: number;
  avgPct: number;
  proficientCount: number;
}

export interface QuizTagReport {
  gradedPaperCount: number;
  tags: TagPerformanceRow[];
}

export function collectAllQuizTags(quiz: Quiz): string[] {
  const set = new Set<string>(quiz.tags ?? []);
  for (const rule of quiz.questionRules ?? []) {
    for (const tag of rule.tags ?? []) {
      const cleaned = tag.trim();
      if (cleaned) set.add(cleaned);
    }
  }
  for (const ver of Object.values(quiz.keyVersions ?? {})) {
    for (const rule of ver?.questionRules ?? []) {
      for (const tag of rule.tags ?? []) {
        const cleaned = tag.trim();
        if (cleaned) set.add(cleaned);
      }
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function computeTagReport(quiz: Quiz, papers: Paper[]): QuizTagReport {
  const graded = papers.filter(
    (p) => p.answers.length === quiz.answerKey.length,
  );

  const questionNumsByTag = new Map<string, Set<number>>();
  const registerTags = (rules: Quiz["questionRules"]) => {
    rules?.forEach((rule, idx) => {
      for (const rawTag of rule.tags ?? []) {
        const tag = rawTag.trim();
        if (!tag) continue;
        if (!questionNumsByTag.has(tag)) {
          questionNumsByTag.set(tag, new Set());
        }
        questionNumsByTag.get(tag)!.add(idx + 1);
      }
    });
  };
  registerTags(quiz.questionRules);
  for (const ver of Object.values(quiz.keyVersions ?? {})) {
    registerTags(ver?.questionRules);
  }

  const totalsByTag = new Map<
    string,
    {
      totalEarned: number;
      totalPossible: number;
      proficientCount: number;
      taggedPaperCount: number;
    }
  >();
  for (const tag of questionNumsByTag.keys()) {
    totalsByTag.set(tag, {
      totalEarned: 0,
      totalPossible: 0,
      proficientCount: 0,
      taggedPaperCount: 0,
    });
  }

  for (const paper of graded) {
    const resolved = resolveQuizKeyForVersion(quiz, paper.keyVersion);
    const { answerKey, points, questionRules } = resolved;
    const paperTotalsByTag = new Map<
      string,
      { earned: number; possible: number }
    >();

    for (let idx = 0; idx < answerKey.length; idx += 1) {
      const rawTags = questionRules?.[idx]?.tags;
      if (!rawTags || rawTags.length === 0) continue;

      const uniqueTags = new Set<string>();
      for (const rawTag of rawTags) {
        const cleaned = rawTag.trim();
        if (cleaned) uniqueTags.add(cleaned);
      }
      if (uniqueTags.size === 0) continue;

      const res = evaluateQuestionScore({
        questionNumber: idx + 1,
        answerKey,
        points,
        questionRules,
        answers: paper.answers,
        flags: paper.flags,
        corrections: paper.corrections,
      });

      for (const tag of uniqueTags) {
        let entry = paperTotalsByTag.get(tag);
        if (!entry) {
          entry = { earned: 0, possible: 0 };
          paperTotalsByTag.set(tag, entry);
        }
        entry.earned += res.earned;
        entry.possible += res.max;
      }
    }

    for (const [tag, paperEntry] of paperTotalsByTag.entries()) {
      const agg = totalsByTag.get(tag);
      if (!agg) continue;
      agg.totalEarned += paperEntry.earned;
      agg.totalPossible += paperEntry.possible;
      if (paperEntry.possible > 0) {
        agg.taggedPaperCount += 1;
        if (paperEntry.earned / paperEntry.possible >= 0.7) {
          agg.proficientCount += 1;
        }
      }
    }
  }

  const rows: TagPerformanceRow[] = [];
  for (const [tag, qSet] of questionNumsByTag.entries()) {
    const questionNumbers = Array.from(qSet).sort((a, b) => a - b);
    const agg = totalsByTag.get(tag)!;
    const avgPct =
      agg.totalPossible > 0
        ? Math.round((agg.totalEarned / agg.totalPossible) * 1000) / 10
        : 0;

    rows.push({
      tag,
      questionNumbers,
      questionCount: questionNumbers.length,
      gradedPaperCount: agg.taggedPaperCount,
      earnedPoints: Math.round(agg.totalEarned * 100) / 100,
      possiblePoints: Math.round(agg.totalPossible * 100) / 100,
      avgPct,
      proficientCount: agg.proficientCount,
    });
  }

  rows.sort((a, b) => a.tag.localeCompare(b.tag));
  return { gradedPaperCount: graded.length, tags: rows };
}
