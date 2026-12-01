"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ReviewIdentityBar,
  type ReviewIdentityBarHandle,
} from "@/components/review/ReviewIdentityBar";
import { ScanPreviewPane } from "@/components/review/ScanPreviewPane";
import { ShortcutsDialog } from "@/components/review/ShortcutsDialog";
import { Badge } from "@/components/ui/Badge";
import { Breadcrumb } from "@/components/ui/Breadcrumb";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { SelectInput } from "@/components/ui/Field";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  WarningIcon,
} from "@/components/ui/Icons";
import { SkeletonRows } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { useDirtyKeyNavigationGuard } from "@/hooks/useDirtyKeyNavigationGuard";
import { useReviewQueue } from "@/hooks/useReviewQueue";
import {
  ANSWER_CHOICES,
  type CorrectionValue,
  type KeyVersionId,
  type ReviewQueueItem,
} from "@/lib/domain/schema";
import { formatPointsValue } from "@/lib/domain/scoring";
import {
  questionRegionPercent,
  rowCropAspect,
} from "@/lib/domain/sheetGeometry";
import { getFlaggedQuestions } from "@/lib/features/review-queue/reviewRules";

export default function ReviewPage() {
  const router = useRouter();
  const { push: pushToast } = useToast();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [identityDirty, setIdentityDirty] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<{
    paper: ReviewQueueItem | null;
    dir: "next" | "prev" | "";
  } | null>(null);
  const identityBarRef = useRef<ReviewIdentityBarHandle | null>(null);

  const {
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
    retryImage,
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
    handleDeletePaper,
    handleIdentityUpdated,
  } = useReviewQueue({ pushToast });

  const requestSelectPaper = useCallback(
    (paper: ReviewQueueItem | null, dir: "next" | "prev" | "" = "") => {
      if (identityBarRef.current?.isDirty()) {
        setPendingSwitch({ paper, dir });
        return;
      }
      selectPaper(paper, dir);
    },
    [selectPaper],
  );

  const submitCurrentReview = useCallback(() => {
    const patch = identityBarRef.current?.getPendingPatch() ?? null;
    if (patch === "invalid") {
      pushToast("Fix the student name before saving.", "error");
      return;
    }
    if (handleSaveAndNext(patch ?? undefined)) {
      identityBarRef.current?.resetEdits();
    }
  }, [handleSaveAndNext, pushToast]);

  const submitKeyVersion = useCallback(
    (version: KeyVersionId) => {
      const patch = identityBarRef.current?.getPendingPatch() ?? null;
      if (patch === "invalid") {
        pushToast("Fix the student name before saving.", "error");
        return;
      }
      handleConfirmKeyVersion(version, patch ?? undefined);
    },
    [handleConfirmKeyVersion, pushToast],
  );

  const submitBlankSheet = useCallback(() => {
    const patch = identityBarRef.current?.getPendingPatch() ?? null;
    if (patch === "invalid") {
      pushToast("Fix the student name before saving.", "error");
      return;
    }
    if (handleConfirmBlankSheet(patch ?? undefined)) {
      identityBarRef.current?.resetEdits();
    }
  }, [handleConfirmBlankSheet, pushToast]);

  const hasUnsavedDraft =
    identityDirty ||
    flaggedQuestions.some((q) => {
      const chosen = draftCorrections[q.number];
      return (
        chosen !== undefined &&
        chosen !== selectedPaper?.corrections?.[q.number]
      );
    });

  const navGuard = useDirtyKeyNavigationGuard<string>({
    isBlocked: hasUnsavedDraft,
    onDiscardCleared: () => {
      identityBarRef.current?.resetEdits();
      setIdentityDirty(false);
    },
    onNavigateHref: (href) => router.push(href),
    onSwitchTab: () => {},
    onTriggerUpload: () => {},
  });

  useEffect(() => {
    if (!selectedPaper) return;

    function advanceAfterChoice(activeQ: number) {
      if (flaggedQuestions.length <= 1) return;
      const idx = flaggedQuestions.findIndex((q) => q.number === activeQ);
      for (let offset = 1; offset < flaggedQuestions.length; offset++) {
        const candidate =
          flaggedQuestions[(idx + offset) % flaggedQuestions.length];
        if (draftCorrections[candidate.number] === undefined) {
          setFocusedQuestion(candidate.number);
          return;
        }
      }
      if (idx >= 0 && idx < flaggedQuestions.length - 1) {
        setFocusedQuestion(flaggedQuestions[idx + 1].number);
      }
    }

    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[role="dialog"]')) {
        return;
      }
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return;
      }

      if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === "ArrowLeft" && prevPaper) {
        e.preventDefault();
        requestSelectPaper(prevPaper, "prev");
        return;
      }
      if (e.key === "ArrowRight" && nextPaper) {
        e.preventDefault();
        requestSelectPaper(nextPaper, "next");
        return;
      }
      if (e.key === "ArrowUp" && flaggedQuestions.length > 0) {
        e.preventDefault();
        const idx = flaggedQuestions.findIndex(
          (q) => q.number === focusedQuestion,
        );
        const nextIdx = idx <= 0 ? flaggedQuestions.length - 1 : idx - 1;
        setFocusedQuestion(flaggedQuestions[nextIdx].number);
        return;
      }
      if (e.key === "ArrowDown" && flaggedQuestions.length > 0) {
        e.preventDefault();
        const idx = flaggedQuestions.findIndex(
          (q) => q.number === focusedQuestion,
        );
        const nextIdx =
          idx < 0 || idx >= flaggedQuestions.length - 1 ? 0 : idx + 1;
        setFocusedQuestion(flaggedQuestions[nextIdx].number);
        return;
      }
      if (e.key === "Enter" && allFlaggedChosen) {
        const isSelectedChoice = Boolean(
          target?.closest('button[data-review-choice="true"][aria-pressed="true"]'),
        );
        if (
          !e.ctrlKey &&
          !e.metaKey &&
          !isSelectedChoice &&
          target?.closest('button, a, [role="menuitem"]')
        ) {
          return;
        }
        e.preventDefault();
        submitCurrentReview();
        return;
      }

      const activeQ = focusedQuestion ?? flaggedQuestions[0]?.number ?? null;
      if (activeQ === null) return;

      const upper = e.key.toUpperCase();
      if (
        ANSWER_CHOICES.includes(upper as (typeof ANSWER_CHOICES)[number]) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        updateSelectedDrafts((prev) => ({
          ...prev,
          [activeQ]: upper as CorrectionValue,
        }));
        advanceAfterChoice(activeQ);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        updateSelectedDrafts((prev) => ({ ...prev, [activeQ]: "" }));
        advanceAfterChoice(activeQ);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    selectedPaper,
    prevPaper,
    nextPaper,
    requestSelectPaper,
    flaggedQuestions,
    draftCorrections,
    focusedQuestion,
    setFocusedQuestion,
    allFlaggedChosen,
    submitCurrentReview,
    updateSelectedDrafts,
  ]);

  const highlightBox =
    focusedQuestion !== null && selectedPaper
      ? questionRegionPercent(
          focusedQuestion,
          selectedPaper.answers.length || 20,
        )
      : null;

  const displayedEarnedPoints =
    liveScore?.earnedPoints ?? selectedPaper?.earnedPoints ?? 0;
  const displayedTotalPoints =
    liveScore?.totalPoints ?? selectedPaper?.totalPoints ?? 0;
  const displayedScorePct = liveScore?.score ?? selectedPaper?.score ?? 0;

  const liveAnnouncement = selectedPaper
    ? `Reviewing ${selectedPaper.nameText || "Unnamed paper"}, ${selectedPaper.quizName || "Quiz"}, Provisional score ${formatPointsValue(displayedEarnedPoints)} of ${formatPointsValue(displayedTotalPoints)} points (${displayedScorePct.toFixed(1)}%). ${focusedQuestion !== null ? `Focused on Question ${focusedQuestion}.` : ""}`
    : "";

  const activeQuizName = scopeQuizName ?? selectedPaper?.quizName ?? null;

  return (
    <div className="space-y-5">
      <div aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </div>

      <div>
        {scopeQuizId && (
          <Breadcrumb
            items={[
              { label: "Quizzes", href: "/" },
              {
                label: activeQuizName || "Quiz",
                href: `/quizzes/${scopeQuizId}`,
              },
              { label: "Review papers" },
            ]}
          />
        )}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1>Review papers</h1>
          <Button
            variant="secondary"
            size="sm"
            aria-label="Keyboard shortcuts reference"
            onClick={() => setShortcutsOpen(true)}
          >
            Keyboard shortcuts
          </Button>
        </div>
      </div>

      {loading ? (
        <SkeletonRows rows={6} />
      ) : queueError ? (
        <EmptyState
          tone="error"
          icon={<WarningIcon />}
          title="Could not load review queue"
          description={queueError}
          nextStep="Try reloading this workspace."
          action={
            <Button
              variant="primary"
              onClick={() => void loadReviewQueue(selectedId, scopeQuizId)}
            >
              Try again
            </Button>
          }
        />
      ) : queue.length === 0 ? (
        <EmptyState
          icon={<CheckIcon />}
          title={
            scopeQuizId
              ? `All papers in ${scopeQuizName || "this quiz"} are reviewed`
              : "All papers are reviewed"
          }
          description="No flagged marks or provisional scores remain."
          nextStep={
            scopeQuizId
              ? "Return to the quiz to inspect final scores or export grades."
              : "Return to Quizzes to view confirmed scores or upload new papers."
          }
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                variant="primary"
                onClick={() =>
                  window.dispatchEvent(new CustomEvent("agq:save-workspace"))
                }
              >
                Save workspace
              </Button>
              <Link
                href={scopeQuizId ? `/quizzes/${scopeQuizId}` : "/"}
                className={buttonClasses({ variant: "secondary" })}
              >
                {scopeQuizId
                  ? `Back to ${scopeQuizName || "quiz"}`
                  : "Open quizzes"}
              </Link>
            </div>
          }
        />
      ) : (
        <div className="space-y-3">
          {queue.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2">
              <span className="px-1 text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                {selectedIndex + 1} / {queue.length}
              </span>
              <Button
                variant="secondary"
                size="sm"
                inlineReason={false}
                disabled={selectedIndex <= 0}
                onClick={() => {
                  if (selectedIndex > 0) {
                    requestSelectPaper(queue[selectedIndex - 1], "prev");
                  }
                }}
                aria-label="Previous paper"
              >
                <ChevronLeftIcon />
                Prev
              </Button>
              <SelectInput
                id="queue-paper-select"
                aria-label={`Select paper (${queue.length} in queue)`}
                selectSize="sm"
                value={selectedId ?? ""}
                onChange={(e) => {
                  const targetIdx = queue.findIndex(
                    (q) => q.id === e.target.value,
                  );
                  const target = targetIdx >= 0 ? queue[targetIdx] : null;
                  const dir =
                    targetIdx > selectedIndex
                      ? "next"
                      : targetIdx < selectedIndex
                        ? "prev"
                        : "";
                  requestSelectPaper(target, dir);
                }}
                className="min-w-[200px] flex-1"
              >
                {queue.map((item) => {
                  const count = getFlaggedQuestions(item).length;
                  const labelName =
                    item.nameText || item.quizName || "Unnamed paper";
                  const quizSuffix =
                    !scopeQuizId && item.quizName ? ` · ${item.quizName}` : "";
                  return (
                    <option key={item.id} value={item.id}>
                      {labelName}
                      {quizSuffix} ({count} flagged,{" "}
                      {formatPointsValue(item.earnedPoints)} /{" "}
                      {formatPointsValue(item.totalPoints)} pts)
                    </option>
                  );
                })}
              </SelectInput>
              <Button
                variant="secondary"
                size="sm"
                inlineReason={false}
                disabled={
                  selectedIndex < 0 || selectedIndex >= queue.length - 1
                }
                onClick={() => {
                  if (selectedIndex >= 0 && selectedIndex < queue.length - 1) {
                    requestSelectPaper(queue[selectedIndex + 1], "next");
                  }
                }}
                aria-label="Next paper"
              >
                Next
                <ChevronRightIcon />
              </Button>
            </div>
          )}

          {selectedPaper && (
            <Card
              key={selectedPaper.id}
              padded={false}
              className={`flex flex-col ${
                slideDir === "next"
                  ? "slide-next"
                  : slideDir === "prev"
                    ? "slide-prev"
                    : ""
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-t-xl border-b border-[var(--border-hairline)] px-5 py-3">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2>{selectedPaper.nameText || "Unnamed paper"}</h2>
                    {hasUnsavedDraft && (
                      <Badge variant="warning">Unsaved draft</Badge>
                    )}
                  </div>
                  {selectedPaper.quizName && (
                    <p className="text-xs text-[var(--text-secondary)]">
                      Quiz:{" "}
                      <Link
                        href={`/quizzes/${selectedPaper.quizId}`}
                        className="font-medium text-[var(--brand-text)] underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
                      >
                        {selectedPaper.quizName}
                      </Link>
                    </p>
                  )}
                </div>
                <span className="text-sm tabular-nums">
                  <span className="font-bold text-[var(--text-primary)]">
                    {formatPointsValue(displayedEarnedPoints)} /{" "}
                    {formatPointsValue(displayedTotalPoints)} pts
                  </span>{" "}
                  <span className="text-[var(--text-secondary)]">
                    ({displayedScorePct.toFixed(1)}%)
                  </span>
                </span>
              </div>

              <ReviewIdentityBar
                key={`${selectedPaper.id}-${selectedPaper.keyVersion ?? "A"}-${Boolean(selectedPaper.keyVersionFlagged)}`}
                ref={identityBarRef}
                paper={selectedPaper}
                students={students}
                onUpdated={handleIdentityUpdated}
                onDirtyChange={setIdentityDirty}
              />

              <div className="grid items-start gap-5 p-4 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:p-5">
                <div className="md:sticky md:top-4">
                  <ScanPreviewPane
                    scanId={selectedPaper.id}
                    imageUrl={imageUrl}
                    highlightBox={highlightBox}
                    onRetryImage={retryImage}
                    answerKey={selectedPaper.answerKey}
                    points={selectedPaper.points}
                    questionRules={selectedPaper.questionRules}
                    keyVersion={selectedPaper.keyVersion}
                    showKeyVersion={
                      (selectedPaper.availableKeyVersions?.length ?? 1) > 1 ||
                      Boolean(selectedPaper.keyVersionFlagged)
                    }
                    answers={selectedPaper.answers}
                    flags={selectedPaper.flags}
                    corrections={{
                      ...selectedPaper.corrections,
                      ...draftCorrections,
                    }}
                  />
                </div>

                <div className="space-y-3">
                  {selectedPaper.keyVersionFlagged && (
                    <div className="space-y-2 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[0.8125rem] font-semibold text-[var(--warning-text)]">
                          Confirm Key version
                        </span>
                        <Badge variant="warning">Key strip flagged</Badge>
                      </div>
                      <p className="text-xs text-[var(--warning-text)]">
                        {selectedPaper.detectedKeyVersion
                          ? `Detected bubble "${selectedPaper.detectedKeyVersion}", which is not configured on this quiz.`
                          : "The printed Key strip (A to D) had an unclear or multiple mark."}
                      </p>
                      <div className="flex flex-wrap gap-2 pt-1">
                        {(selectedPaper.availableKeyVersions ?? ["A"]).map(
                          (ver) => (
                            <Button
                              key={ver}
                              variant={
                                ver === (selectedPaper.keyVersion ?? "A")
                                  ? "primary"
                                  : "secondary"
                              }
                              size="sm"
                              disabled={savingCorrections}
                              onClick={() => submitKeyVersion(ver)}
                            >
                              Use Key {ver}
                            </Button>
                          ),
                        )}
                      </div>
                    </div>
                  )}

                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Flagged questions ({flaggedQuestions.length})
                  </h3>

                  {!hasGradedAnswers ? (
                    <p className="rounded-lg bg-[var(--warning-bg)] px-3.5 py-2.5 text-sm text-[var(--warning-text)]">
                      This scan has no graded answers.
                    </p>
                  ) : flaggedQuestions.length === 0 ? (
                    selectedPaper.keyVersionFlagged ? (
                      <p className="text-sm text-[var(--text-secondary)]">
                        No answer bubbles are flagged. Select a Key version
                        above to finish review.
                      </p>
                    ) : (
                      <div className="space-y-3 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-bg)] p-4">
                        <div>
                          <p className="text-sm font-semibold text-[var(--warning-text)]">
                            Blank answer sheet
                          </p>
                          <p className="mt-1 text-[0.8125rem] text-[var(--warning-text)]">
                            Every bubble on this scan appears unmarked. Confirm
                            to score it as 0 points, or delete this scan from
                            the quiz.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={savingCorrections}
                            onClick={() => submitBlankSheet()}
                          >
                            {savingCorrections
                              ? "Saving..."
                              : "Confirm blank sheet (0 pts)"}
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={savingCorrections}
                            onClick={() => setDeleteConfirmOpen(true)}
                          >
                            Delete paper
                          </Button>
                        </div>
                      </div>
                    )
                  ) : (
                    <ul className="space-y-3">
                      {flaggedQuestions.map((q) => {
                        const chosen = draftCorrections[q.number];
                        const isFocused = focusedQuestion === q.number;
                        const rowCrop = questionRegionPercent(
                          q.number,
                          selectedPaper.answers.length || 20,
                        );
                        const cropAspect = rowCropAspect(rowCrop);
                        const hint = q.reason.startsWith("Two marks")
                          ? `Two marks (${q.readValue}). Select the intended answer.`
                          : `Scanner read ${q.readValue}. Select the intended answer.`;
                        return (
                          <li
                            key={q.number}
                            onClick={() => setFocusedQuestion(q.number)}
                            onFocus={() => setFocusedQuestion(q.number)}
                            className={`cursor-pointer rounded-xl border p-3.5 transition-colors ${
                              isFocused
                                ? "border-[var(--brand)] bg-[var(--brand)]/[0.025] ring-1 ring-[var(--brand)]"
                                : "border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-bold text-[var(--text-primary)]">
                                  Q{q.number}
                                </span>
                                {chosen !== undefined && (
                                  <Badge variant="success">
                                    Confirmed:{" "}
                                    {chosen === "" ? "Blank" : chosen}
                                  </Badge>
                                )}
                              </div>
                              <span className="text-xs font-medium text-[var(--warning-text)]">
                                {q.reason}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-[var(--text-secondary)]">
                              {hint}
                            </p>

                            {imageUrl && (
                              <div
                                aria-hidden="true"
                                className="mt-2 w-full max-w-[260px] overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1"
                                style={{ aspectRatio: `${cropAspect}` }}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={imageUrl}
                                  alt=""
                                  decoding="async"
                                  loading="lazy"
                                  className="block h-auto max-w-none select-none"
                                  style={{
                                    width: `${10000 / rowCrop.width}%`,
                                    transform: `translate(-${rowCrop.left}%, -${rowCrop.top}%)`,
                                    transformOrigin: "top left",
                                  }}
                                />
                              </div>
                            )}

                            <div className="mt-2.5 flex flex-wrap gap-1.5">
                              {ANSWER_CHOICES.map((choice) => {
                                const active = chosen === choice;
                                return (
                                  <button
                                    key={choice}
                                    type="button"
                                    data-review-choice="true"
                                    aria-pressed={active}
                                    aria-label={`Question ${q.number} choice ${choice}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setFocusedQuestion(q.number);
                                      updateSelectedDrafts((prev) => ({
                                        ...prev,
                                        [q.number]: choice,
                                      }));
                                    }}
                                    className={`min-h-9 min-w-9 rounded-lg border px-3 py-1.5 text-[0.8125rem] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)] ${
                                      active
                                        ? "border-[var(--brand)] bg-[var(--brand)] text-white"
                                        : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                                    }`}
                                  >
                                    {choice}
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                data-review-choice="true"
                                aria-pressed={chosen === ""}
                                aria-label={`Question ${q.number} Blank`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setFocusedQuestion(q.number);
                                  updateSelectedDrafts((prev) => ({
                                    ...prev,
                                    [q.number]: "",
                                  }));
                                }}
                                className={`ml-1 min-h-9 rounded-lg border px-3.5 py-1.5 text-[0.8125rem] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)] ${
                                  chosen === ""
                                    ? "border-[var(--brand)] bg-[var(--brand)] text-white"
                                    : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                                }`}
                              >
                                Blank
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>

              {flaggedQuestions.length > 0 && (
                <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-5 py-3 backdrop-blur-xs">
                  <span className="text-xs text-[var(--text-secondary)]">
                    {identityDirty
                      ? "Student details will save together with this paper."
                      : ""}
                  </span>
                  <Button
                    variant="primary"
                    inlineReason={false}
                    disabled={!allFlaggedChosen || savingCorrections}
                    onClick={() => submitCurrentReview()}
                  >
                    {savingCorrections
                      ? "Saving..."
                      : !hasGradedAnswers
                        ? "No graded answers"
                        : remainingCount > 0
                          ? `Confirm ${remainingCount} more to save`
                          : nextPaper
                            ? "Save and next"
                            : "Save"}
                  </Button>
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      <Dialog
        open={deleteConfirmOpen && selectedPaper !== null}
        title="Delete this paper?"
        description={`Remove "${selectedPaper?.nameText || "Unnamed paper"}" from ${selectedPaper?.quizName || "this quiz"}. This removes its scan and score from the workspace.`}
        confirmLabel="Delete paper"
        confirmVariant="danger"
        busy={savingCorrections}
        onConfirm={() => {
          setDeleteConfirmOpen(false);
          handleDeletePaper();
        }}
        onClose={() => setDeleteConfirmOpen(false)}
      />

      <Dialog
        open={pendingSwitch !== null}
        title="Unsaved student details"
        description="Save your student link and detail edits before switching to another paper, or discard them."
        confirmLabel="Discard and switch"
        confirmVariant="danger"
        onConfirm={() => {
          const target = pendingSwitch;
          setPendingSwitch(null);
          identityBarRef.current?.resetEdits();
          if (target) selectPaper(target.paper, target.dir);
        }}
        onClose={() => setPendingSwitch(null)}
      >
        <div className="flex justify-end pt-1">
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              const target = pendingSwitch;
              if (!identityBarRef.current?.commitPending()) {
                pushToast("Fix the student name before saving.", "error");
                setPendingSwitch(null);
                return;
              }
              setPendingSwitch(null);
              if (target) selectPaper(target.paper, target.dir);
            }}
          >
            Save identity and switch
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={navGuard.dialogOpen}
        title="Discard unsaved review changes?"
        description="You have unsaved student details or flagged-question selections on this paper."
        confirmLabel="Discard changes"
        confirmVariant="danger"
        onConfirm={navGuard.confirmDiscard}
        onClose={navGuard.cancelDiscard}
      />

      <ShortcutsDialog
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
  );
}
