import { useCallback, useEffect, useMemo, useState } from "react";
import type { ToastPushFn } from "@/components/ui/Toast";
import { getErrorMessage } from "@/lib/domain/format";
import type {
  CorrectionValue,
  KeyVersionId,
  Paper,
  ReviewQueueItem,
  Student,
} from "@/lib/domain/schema";
import { scorePaper } from "@/lib/domain/scoring";
import {
  getFlaggedQuestions,
  initialDraftsForPaper,
  mergeUpdatedPaperIntoQueueItem,
} from "@/lib/features/review-queue/reviewRules";
import { workspaceStore } from "@/lib/features/workspace";

export interface UseReviewQueueParams {
  pushToast: ToastPushFn;
}

export function useReviewQueue({ pushToast }: UseReviewQueueParams) {
  const [queue, setQueue] = useState<ReviewQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusedQuestion, setFocusedQuestion] = useState<number | null>(null);
  const [slideDir, setSlideDir] = useState<"next" | "prev" | "">("");

  const [scopeQuizId, setScopeQuizId] = useState<string | null>(null);
  const [scopeQuizName, setScopeQuizName] = useState<string | null>(null);

  const [draftsByPaperId, setDraftsByPaperId] = useState<
    Record<string, Record<number, CorrectionValue>>
  >({});
  const [students, setStudents] = useState<Student[]>([]);
  const [savingCorrections, setSavingCorrections] = useState(false);

  const selectPaper = useCallback(
    (paper: ReviewQueueItem | null, dir: "next" | "prev" | "" = "") => {
      setSlideDir(dir);
      setSelectedId(paper?.id ?? null);
      const flagged = paper ? getFlaggedQuestions(paper) : [];
      setFocusedQuestion(flagged[0]?.number ?? null);
    },
    [],
  );

  const clearPaperDraft = useCallback((paperId: string) => {
    setDraftsByPaperId((prev) => {
      if (!(paperId in prev)) return prev;
      const next = { ...prev };
      delete next[paperId];
      return next;
    });
  }, []);

  const loadReviewQueue = useCallback(
    (
      preferredId: string | null = null,
      quizFilter: string | null = null,
      preserveDrafts = false,
    ) => {
      setLoading(true);
      setQueueError(null);
      try {
        const rawData = workspaceStore.getReviewQueue();
        const roster = workspaceStore.getRoster();
        const filtered = quizFilter
          ? rawData.filter((item) => item.quizId === quizFilter)
          : rawData;
        if (quizFilter && filtered[0]?.quizName) {
          setScopeQuizName(filtered[0].quizName);
        }
        if (!preserveDrafts) {
          setDraftsByPaperId({});
        }
        setQueue(filtered);
        setStudents(roster.students);
        const next =
          (preferredId !== null
            ? filtered.find((item) => item.id === preferredId)
            : undefined) ??
          filtered[0] ??
          null;
        selectPaper(next, "");
      } catch (err) {
        setQueue([]);
        setDraftsByPaperId({});
        selectPaper(null, "");
        setQueueError(getErrorMessage(err, "Could not load review queue."));
      } finally {
        setLoading(false);
      }
    },
    [selectPaper],
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      let initialPaperId: string | null = null;
      let initialQuizId: string | null = null;
      try {
        const params = new URLSearchParams(window.location.search);
        initialPaperId = params.get("paper_id");
        initialQuizId = params.get("quiz_id");
      } catch {
        initialPaperId = null;
        initialQuizId = null;
      }
      setScopeQuizId(initialQuizId);
      loadReviewQueue(initialPaperId, initialQuizId);
    });
    return () => {
      active = false;
    };
  }, [loadReviewQueue]);

  const selectedPaper = useMemo(
    () => queue.find((item) => item.id === selectedId) ?? null,
    [queue, selectedId],
  );

  const imageUrl = useMemo(() => {
    if (!selectedPaper) return null;
    const url = workspaceStore.getPaperImageUrl(
      selectedPaper.quizId,
      selectedPaper.id,
    );
    return url || null;
  }, [selectedPaper]);

  const selectedIndex = useMemo(
    () =>
      selectedPaper
        ? queue.findIndex((item) => item.id === selectedPaper.id)
        : -1,
    [queue, selectedPaper],
  );
  const prevPaper = selectedIndex > 0 ? queue[selectedIndex - 1] : null;
  const nextPaper =
    selectedIndex >= 0 && selectedIndex < queue.length - 1
      ? queue[selectedIndex + 1]
      : null;

  const flaggedQuestions = useMemo(
    () => (selectedPaper ? getFlaggedQuestions(selectedPaper) : []),
    [selectedPaper],
  );
  const draftCorrections = useMemo(
    () =>
      selectedPaper
        ? (draftsByPaperId[selectedPaper.id] ??
          initialDraftsForPaper(selectedPaper))
        : {},
    [selectedPaper, draftsByPaperId],
  );
  const updateSelectedDrafts = useCallback(
    (
      updater: (
        prev: Record<number, CorrectionValue>,
      ) => Record<number, CorrectionValue>,
    ) => {
      if (!selectedPaper) return;
      const paperId = selectedPaper.id;
      setDraftsByPaperId((prev) => ({
        ...prev,
        [paperId]: updater(
          prev[paperId] ?? initialDraftsForPaper(selectedPaper),
        ),
      }));
    },
    [selectedPaper],
  );

  const hasGradedAnswers = (selectedPaper?.answers.length ?? 0) > 0;
  const answeredCount = flaggedQuestions.filter(
    (q) => draftCorrections[q.number] !== undefined,
  ).length;
  const remainingCount = flaggedQuestions.length - answeredCount;
  const allFlaggedChosen =
    hasGradedAnswers && flaggedQuestions.length > 0 && remainingCount === 0;

  const handleSaveAndNext = useCallback(() => {
    if (!selectedPaper || !allFlaggedChosen || savingCorrections) return;

    const corrections: Record<number, string> = {};
    for (const q of flaggedQuestions) {
      corrections[q.number] = draftCorrections[q.number];
    }

    setSavingCorrections(true);
    try {
      const updated = workspaceStore.submitReview(
        selectedPaper.quizId,
        selectedPaper.id,
        { corrections },
      );
      const remainingQueue = updated.needsReview
        ? queue.map((item) =>
            item.id === updated.id
              ? mergeUpdatedPaperIntoQueueItem(item, updated)
              : item,
          )
        : queue.filter((item) => item.id !== selectedPaper.id);

      clearPaperDraft(selectedPaper.id);
      setQueue(remainingQueue);
      const nextTarget =
        remainingQueue[
          Math.min(selectedIndex, Math.max(0, remainingQueue.length - 1))
        ] ?? null;
      selectPaper(nextTarget, updated.needsReview ? "" : "next");
      const paperLabel =
        updated.nameText || selectedPaper.nameText || "Unnamed paper";
      if (updated.needsReview) {
        pushToast(
          `Saved answers for ${paperLabel}. Confirm Key version above to finish review.`,
          "info",
        );
      } else {
        pushToast(
          `Saved review for ${paperLabel} (${updated.score.toFixed(1)}%).`,
          "success",
        );
      }
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not save corrections."), "error");
    } finally {
      setSavingCorrections(false);
    }
  }, [
    selectedPaper,
    allFlaggedChosen,
    savingCorrections,
    flaggedQuestions,
    draftCorrections,
    queue,
    selectedIndex,
    clearPaperDraft,
    selectPaper,
    pushToast,
  ]);

  const handleConfirmKeyVersion = useCallback(
    (version: KeyVersionId) => {
      if (!selectedPaper || savingCorrections) return;
      setSavingCorrections(true);
      try {
        const updated = workspaceStore.submitReview(
          selectedPaper.quizId,
          selectedPaper.id,
          { keyVersion: version },
        );
        if (!updated.needsReview) {
          clearPaperDraft(selectedPaper.id);
          const remainingQueue = queue.filter(
            (item) => item.id !== selectedPaper.id,
          );
          setQueue(remainingQueue);
          const nextTarget =
            remainingQueue[
              Math.min(selectedIndex, Math.max(0, remainingQueue.length - 1))
            ] ?? null;
          selectPaper(nextTarget, "next");
          const paperLabel =
            updated.nameText || selectedPaper.nameText || "Unnamed paper";
          pushToast(
            `Confirmed Key ${version} for ${paperLabel} (${updated.score.toFixed(1)}%).`,
            "success",
          );
        } else {
          loadReviewQueue(updated.id, scopeQuizId, true);
          pushToast(
            `Selected Key ${version}. Finish resolving flagged marks.`,
            "info",
          );
        }
      } catch (err) {
        pushToast(
          getErrorMessage(err, "Could not update key version."),
          "error",
        );
      } finally {
        setSavingCorrections(false);
      }
    },
    [
      selectedPaper,
      savingCorrections,
      queue,
      selectedIndex,
      clearPaperDraft,
      selectPaper,
      loadReviewQueue,
      scopeQuizId,
      pushToast,
    ],
  );

  const handleConfirmBlankSheet = useCallback(() => {
    if (!selectedPaper || savingCorrections) return;
    setSavingCorrections(true);
    try {
      const updated = workspaceStore.submitReview(
        selectedPaper.quizId,
        selectedPaper.id,
        { corrections: { 1: "" } },
      );
      clearPaperDraft(selectedPaper.id);
      const remainingQueue = updated.needsReview
        ? queue.map((item) =>
            item.id === updated.id
              ? mergeUpdatedPaperIntoQueueItem(item, updated)
              : item,
          )
        : queue.filter((item) => item.id !== selectedPaper.id);
      setQueue(remainingQueue);
      const nextTarget =
        remainingQueue[
          Math.min(selectedIndex, Math.max(0, remainingQueue.length - 1))
        ] ?? null;
      selectPaper(nextTarget, "next");
      const paperLabel =
        updated.nameText || selectedPaper.nameText || "Unnamed paper";
      pushToast(
        `Confirmed blank sheet for ${paperLabel} (${updated.score.toFixed(1)}%).`,
        "success",
      );
    } catch (err) {
      pushToast(
        getErrorMessage(err, "Could not confirm blank sheet."),
        "error",
      );
    } finally {
      setSavingCorrections(false);
    }
  }, [
    selectedPaper,
    savingCorrections,
    queue,
    selectedIndex,
    clearPaperDraft,
    selectPaper,
    pushToast,
  ]);

  const handleIdentityUpdated = useCallback(
    (updated: Paper) => {
      if (!selectedPaper) return;
      if (
        !updated.needsReview ||
        (updated.keyVersion ?? "A") !== (selectedPaper.keyVersion ?? "A") ||
        Boolean(updated.keyVersionFlagged) !==
          Boolean(selectedPaper.keyVersionFlagged)
      ) {
        if (!updated.needsReview) {
          clearPaperDraft(updated.id);
        }
        loadReviewQueue(
          updated.needsReview ? updated.id : null,
          scopeQuizId,
          updated.needsReview,
        );
        return;
      }
      setQueue((prev) =>
        prev.map((item) =>
          item.id === updated.id
            ? mergeUpdatedPaperIntoQueueItem(item, updated)
            : item,
        ),
      );
      try {
        setStudents(workspaceStore.getRoster().students);
      } catch {
      }
    },
    [selectedPaper, clearPaperDraft, loadReviewQueue, scopeQuizId],
  );

  const liveScore = useMemo(() => {
    if (!selectedPaper) return null;
    if (
      selectedPaper.answerKey.length > 0 &&
      selectedPaper.answers.length === selectedPaper.answerKey.length
    ) {
      return scorePaper({
        answerKey: selectedPaper.answerKey,
        points:
          selectedPaper.points?.length === selectedPaper.answerKey.length
            ? selectedPaper.points
            : undefined,
        questionRules: selectedPaper.questionRules,
        keyVersionFlagged: selectedPaper.keyVersionFlagged,
        answers: selectedPaper.answers,
        flags: selectedPaper.flags,
        corrections: {
          ...selectedPaper.corrections,
          ...draftCorrections,
        },
      });
    }
    return {
      earnedPoints: selectedPaper.earnedPoints,
      totalPoints: selectedPaper.totalPoints,
      score: selectedPaper.score,
    };
  }, [selectedPaper, draftCorrections]);

  return {
    queue,
    loading,
    queueError,
    selectedId,
    selectedPaper,
    selectedIndex,
    prevPaper,
    nextPaper,
    focusedQuestion,
    setFocusedQuestion,
    slideDir,
    scopeQuizId,
    scopeQuizName,
    students,
    savingCorrections,
    imageUrl,
    retryImage: () => loadReviewQueue(selectedId, scopeQuizId, true),
    flaggedQuestions,
    draftCorrections,
    updateSelectedDrafts,
    hasGradedAnswers,
    remainingCount,
    allFlaggedChosen,
    liveScore,
    selectPaper,
    loadReviewQueue,
    handleSaveAndNext,
    handleConfirmKeyVersion,
    handleConfirmBlankSheet,
    handleIdentityUpdated,
  };
}
