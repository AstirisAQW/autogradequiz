import { useEffect, useMemo, useRef, useState } from "react";
import type { ToastPushFn } from "@/components/ui/Toast";
import { scanKeyFromImage } from "@/lib/adapters/readerClient";
import { getErrorMessage } from "@/lib/domain/format";
import {
  ANSWER_CHOICES,
  KEY_VERSION_IDS,
  type KeyVersionId,
  type QuestionRule,
  type Quiz,
  type TemplateId,
} from "@/lib/domain/schema";
import {
  buildInitialKeyDrafts,
  collectDraftTagSuggestions,
  normalizeRulesList,
  serializeKeyVersionsPayload,
  type VersionDraft,
} from "@/lib/features/answer-key/keyDraftRules";
import { workspaceStore } from "@/lib/features/workspace";

export interface UseAnswerKeyDraftsParams {
  quiz: Quiz;
  paperCount: number;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved: () => void | Promise<void>;
  pushToast: ToastPushFn;
}

export function useAnswerKeyDrafts({
  quiz,
  paperCount,
  onDirtyChange,
  onSaved,
  pushToast,
}: UseAnswerKeyDraftsParams) {
  const questionCount = quiz.answerKey.length;

  const initialDrafts = useMemo(() => buildInitialKeyDrafts(quiz), [quiz]);
  const initialSnapshot = useMemo(
    () => JSON.stringify(initialDrafts),
    [initialDrafts],
  );

  const [versionsDraft, setVersionsDraft] = useState<
    Partial<Record<KeyVersionId, VersionDraft>>
  >(() => initialDrafts);
  const [activeVersion, setActiveVersion] = useState<KeyVersionId>("A");
  const [savingKey, setSavingKey] = useState(false);
  const [scanningKey, setScanningKey] = useState(false);
  const keyFileRef = useRef<HTMLInputElement | null>(null);

  const [detailQuestionIdx, setDetailQuestionIdx] = useState<number | null>(
    null,
  );
  const [bulkPointsOpen, setBulkPointsOpen] = useState(false);
  const [bulkPointsStr, setBulkPointsStr] = useState("1");
  const [bulkPointsTouched, setBulkPointsTouched] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const enabledVersions = KEY_VERSION_IDS.filter(
    (v) => versionsDraft[v] !== undefined,
  );
  const effectiveActiveVersion: KeyVersionId = versionsDraft[activeVersion]
    ? activeVersion
    : "A";
  const activeDraft = versionsDraft[effectiveActiveVersion]!;

  const isDirty = useMemo(
    () => JSON.stringify(versionsDraft) !== initialSnapshot,
    [versionsDraft, initialSnapshot],
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const allTagSuggestions = useMemo(
    () => collectDraftTagSuggestions(quiz, versionsDraft),
    [quiz, versionsDraft],
  );

  function updateActiveDraft(updater: (prev: VersionDraft) => VersionDraft) {
    setVersionsDraft((prev) => {
      const curr = prev[effectiveActiveVersion];
      if (!curr) return prev;
      return {
        ...prev,
        [effectiveActiveVersion]: updater(curr),
      };
    });
  }

  function handleAddKeyVersion() {
    const nextVer = (["B", "C", "D"] as const).find(
      (v) => versionsDraft[v] === undefined,
    );
    if (!nextVer) return;
    const primary = versionsDraft.A!;
    setVersionsDraft((prev) => ({
      ...prev,
      [nextVer]: {
        answerKey: [...primary.answerKey],
        points: [...primary.points],
        questionRules: normalizeRulesList(questionCount, primary.questionRules),
      },
    }));
    setActiveVersion(nextVer);
    pushToast(
      `Added Key ${nextVer} copied from Key A. Edit differences then save.`,
      "info",
    );
  }

  function handleRemoveVersion(ver: KeyVersionId) {
    if (ver === "A") return;
    const removedDraft = versionsDraft[ver];
    setVersionsDraft((prev) => {
      const next = { ...prev };
      delete next[ver];
      return next;
    });
    if (effectiveActiveVersion === ver) {
      setActiveVersion("A");
    }
    if (removedDraft) {
      pushToast(`Removed Key ${ver}.`, "info", {
        actionLabel: "Undo",
        onAction: () => {
          setVersionsDraft((prev) => ({ ...prev, [ver]: removedDraft }));
          setActiveVersion(ver);
          pushToast(`Restored Key ${ver}.`, "success");
        },
      });
    }
  }

  function handleConfirmClearAll() {
    const targetVer = effectiveActiveVersion;
    const previousEntries = [...activeDraft.answerKey];
    setVersionsDraft((prev) => {
      const curr = prev[targetVer];
      if (!curr) return prev;
      return {
        ...prev,
        [targetVer]: {
          ...curr,
          answerKey: Array<string>(questionCount).fill(""),
        },
      };
    });
    setClearConfirmOpen(false);
    pushToast(`Cleared all answers in Key ${targetVer}.`, "info", {
      actionLabel: "Undo",
      onAction: () => {
        setVersionsDraft((prev) => {
          const existing = prev[targetVer];
          if (!existing) return prev;
          return {
            ...prev,
            [targetVer]: { ...existing, answerKey: previousEntries },
          };
        });
        setActiveVersion(targetVer);
        pushToast(`Restored Key ${targetVer} answers.`, "success");
      },
    });
  }

  function handleFillRepeatingPattern() {
    const targetVer = effectiveActiveVersion;
    const previousEntries = [...activeDraft.answerKey];
    const nextEntries = Array.from(
      { length: questionCount },
      (_, idx) => ANSWER_CHOICES[idx % ANSWER_CHOICES.length],
    );
    setVersionsDraft((prev) => {
      const curr = prev[targetVer];
      if (!curr) return prev;
      return {
        ...prev,
        [targetVer]: { ...curr, answerKey: nextEntries },
      };
    });
    if (previousEntries.some((entry) => entry !== "")) {
      pushToast(
        `Filled Key ${targetVer} with repeating A, B, C, D, E.`,
        "info",
        {
          actionLabel: "Undo",
          onAction: () => {
            setVersionsDraft((prev) => {
              const existing = prev[targetVer];
              if (!existing) return prev;
              return {
                ...prev,
                [targetVer]: { ...existing, answerKey: previousEntries },
              };
            });
            setActiveVersion(targetVer);
            pushToast(`Restored Key ${targetVer} answers.`, "success");
          },
        },
      );
    }
  }

  function handleDiscardChanges() {
    setVersionsDraft(buildInitialKeyDrafts(quiz));
    if (!quiz.keyVersions?.[activeVersion]) {
      setActiveVersion("A");
    }
    pushToast("Discarded unsaved answer key changes.");
  }

  async function handleScanMasterKey(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (keyFileRef.current) keyFileRef.current.value = "";
    if (!file || scanningKey) return;
    setScanningKey(true);
    try {
      const scanned = await scanKeyFromImage(quiz.templateId as TemplateId, file);
      updateActiveDraft((curr) => ({
        ...curr,
        answerKey: scanned.answer_key,
      }));
      if (scanned.flagged_questions.length > 0) {
        pushToast(
          `Scanned key with ${scanned.flagged_questions.length} unclear question(s). Review before saving.`,
          "info",
        );
      } else {
        pushToast(
          `Answer key scanned into Key ${effectiveActiveVersion}. Select Save answer key to apply.`,
          "success",
        );
      }
    } catch (err) {
      pushToast(
        getErrorMessage(err, "Could not scan master key image."),
        "error",
      );
    } finally {
      setScanningKey(false);
    }
  }

  const bulkVal = Number(bulkPointsStr);
  const bulkPointsError =
    bulkPointsStr.trim() === "" || !Number.isFinite(bulkVal) || bulkVal < 0
      ? "Points must be a non-negative number (e.g. 0.5, 1, 2.5)."
      : null;

  function handleApplyBulkPoints() {
    setBulkPointsTouched(true);
    if (bulkPointsError) return;
    updateActiveDraft((curr) => ({
      ...curr,
      points: Array<number>(questionCount).fill(bulkVal),
    }));
    setBulkPointsOpen(false);
  }

  function handleSaveQuestionDetail({
    entry,
    primaryPoints,
    rule,
  }: {
    entry: string;
    primaryPoints: number;
    rule: QuestionRule;
  }) {
    if (detailQuestionIdx === null) return;
    updateActiveDraft((curr) => ({
      ...curr,
      answerKey: curr.answerKey.map((val, idx) =>
        idx === detailQuestionIdx ? entry : val,
      ),
      points: curr.points.map((val, idx) =>
        idx === detailQuestionIdx ? primaryPoints : val,
      ),
      questionRules: curr.questionRules.map((val, idx) =>
        idx === detailQuestionIdx ? rule : val,
      ),
    }));
    setDetailQuestionIdx(null);
  }

  function handleSaveAnswerKey() {
    if (savingKey) return;
    for (const ver of enabledVersions) {
      const draft = versionsDraft[ver];
      if (!draft || draft.answerKey.some((entry) => !entry)) {
        setActiveVersion(ver);
        pushToast(
          `Select an answer for every question in Key ${ver} before saving.`,
          "error",
        );
        return;
      }
    }

    const primary = versionsDraft.A!;
    const keyVersionsPayload = serializeKeyVersionsPayload(versionsDraft);

    setSavingKey(true);
    try {
      workspaceStore.saveQuiz({
        id: quiz.id,
        name: quiz.name,
        templateId: quiz.templateId,
        date: quiz.date,
        classIds: quiz.classIds,
        tags: quiz.tags,
        answerKey: primary.answerKey,
        points: primary.points,
        questionRules: primary.questionRules,
        keyVersions: keyVersionsPayload,
      });
      void onSaved();
      pushToast(
        paperCount > 0
          ? `Saved answer key and regraded ${paperCount} ${paperCount === 1 ? "paper" : "papers"}.`
          : "Saved answer key.",
        "success",
      );
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not save answer key."), "error");
    } finally {
      setSavingKey(false);
    }
  }

  const anyIncomplete = enabledVersions.some((v) =>
    versionsDraft[v]?.answerKey.some((entry) => !entry),
  );
  const canAddMoreKeys = enabledVersions.length < KEY_VERSION_IDS.length;
  const nextVer = (["B", "C", "D"] as const).find(
    (v) => versionsDraft[v] === undefined,
  );

  return {
    questionCount,
    enabledVersions,
    effectiveActiveVersion,
    activeDraft,
    isDirty,
    savingKey,
    scanningKey,
    keyFileRef,
    detailQuestionIdx,
    setDetailQuestionIdx,
    bulkPointsOpen,
    setBulkPointsOpen,
    bulkPointsStr,
    setBulkPointsStr,
    bulkPointsTouched,
    setBulkPointsTouched,
    bulkPointsError,
    clearConfirmOpen,
    setClearConfirmOpen,
    allTagSuggestions,
    anyIncomplete,
    canAddMoreKeys,
    nextVer,
    setActiveVersion,
    updateActiveDraft,
    handleAddKeyVersion,
    handleRemoveVersion,
    handleConfirmClearAll,
    handleFillRepeatingPattern,
    handleDiscardChanges,
    handleScanMasterKey,
    handleApplyBulkPoints,
    handleSaveQuestionDetail,
    handleSaveAnswerKey,
  };
}
