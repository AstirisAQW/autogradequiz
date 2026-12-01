import {
  KEY_VERSION_IDS,
  type KeyVersionData,
  type KeyVersionId,
  type QuestionRule,
  type Quiz,
} from "../../domain/schema.ts";

export interface VersionDraft {
  answerKey: string[];
  points: number[];
  questionRules: QuestionRule[];
}

export function normalizeRulesList(
  count: number,
  raw?: QuestionRule[],
): QuestionRule[] {
  return Array.from({ length: count }, (_, i) => {
    const r = raw?.[i];
    if (!r) return {};
    return {
      ...(r.alternateAnswers?.length
        ? {
            alternateAnswers: r.alternateAnswers.map((a) => ({
              choice: a.choice,
              points: a.points,
            })),
          }
        : {}),
      ...(r.incorrectPoints !== undefined
        ? { incorrectPoints: r.incorrectPoints }
        : {}),
      ...(r.tags?.length ? { tags: [...r.tags] } : {}),
    };
  });
}

export function buildInitialKeyDrafts(
  quiz: Quiz,
): Partial<Record<KeyVersionId, VersionDraft>> {
  const n = quiz.answerKey.length;
  const defaultPts =
    quiz.points?.length === n ? [...quiz.points] : Array<number>(n).fill(1);
  const out: Partial<Record<KeyVersionId, VersionDraft>> = {
    A: {
      answerKey: [...quiz.answerKey],
      points: [...defaultPts],
      questionRules: normalizeRulesList(n, quiz.questionRules),
    },
  };
  for (const ver of ["B", "C", "D"] as const) {
    const verData = quiz.keyVersions?.[ver];
    if (verData) {
      out[ver] = {
        answerKey: [...verData.answerKey],
        points:
          verData.points?.length === n
            ? [...verData.points]
            : [...defaultPts],
        questionRules: normalizeRulesList(n, verData.questionRules),
      };
    }
  }
  return out;
}

export function serializeKeyVersionsPayload(
  versionsDraft: Partial<Record<KeyVersionId, VersionDraft>>,
): Partial<Record<KeyVersionId, KeyVersionData>> {
  const payload: Partial<Record<KeyVersionId, KeyVersionData>> = {};
  for (const ver of KEY_VERSION_IDS) {
    if (ver === "A") continue;
    const draft = versionsDraft[ver];
    if (draft) {
      payload[ver] = {
        answerKey: draft.answerKey,
        points: draft.points,
        questionRules: draft.questionRules,
      };
    }
  }
  return payload;
}

export function collectDraftTagSuggestions(
  quiz: Quiz,
  versionsDraft: Partial<Record<KeyVersionId, VersionDraft>>,
): string[] {
  const tagSet = new Set<string>(quiz.tags ?? []);
  for (const rule of quiz.questionRules ?? []) {
    for (const tag of rule.tags ?? []) {
      const cleaned = tag.trim();
      if (cleaned) tagSet.add(cleaned);
    }
  }
  for (const ver of KEY_VERSION_IDS) {
    for (const rule of versionsDraft[ver]?.questionRules ?? []) {
      for (const tag of rule.tags ?? []) {
        const cleaned = tag.trim();
        if (cleaned) tagSet.add(cleaned);
      }
    }
  }
  return Array.from(tagSet).sort((a, b) => a.localeCompare(b));
}
