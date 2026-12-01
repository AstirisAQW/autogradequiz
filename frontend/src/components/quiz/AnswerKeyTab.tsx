"use client";

import { useRef } from "react";
import { AnswerDetailDialog } from "@/components/quiz/AnswerDetailDialog";
import { AnswerKeyGrid } from "@/components/quiz/AnswerKeyGrid";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Dialog";
import { FormField, TextInput } from "@/components/ui/Field";
import { WarningIcon } from "@/components/ui/Icons";
import { useToast } from "@/components/ui/Toast";
import { useAnswerKeyDrafts } from "@/hooks/useAnswerKeyDrafts";
import type { Quiz } from "@/lib/domain/schema";

export interface AnswerKeyTabProps {
  quiz: Quiz;
  paperCount: number;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved: () => void | Promise<void>;
}

export function AnswerKeyTab({
  quiz,
  paperCount,
  onDirtyChange,
  onSaved,
}: AnswerKeyTabProps) {
  const { push: pushToast } = useToast();
  const versionTabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const {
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
  } = useAnswerKeyDrafts({
    quiz,
    paperCount,
    onDirtyChange,
    onSaved,
    pushToast,
  });

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Answer key versions"
            className="inline-flex flex-wrap items-center gap-1 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5"
          >
            {enabledVersions.map((ver, idx) => {
              const selected = ver === effectiveActiveVersion;
              return (
                <button
                  key={ver}
                  ref={(el) => {
                    versionTabRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveVersion(ver)}
                  onKeyDown={(e) => {
                    let nextIdx: number | null = null;
                    if (e.key === "ArrowRight") {
                      nextIdx = (idx + 1) % enabledVersions.length;
                    } else if (e.key === "ArrowLeft") {
                      nextIdx =
                        (idx - 1 + enabledVersions.length) %
                        enabledVersions.length;
                    } else if (e.key === "Home") {
                      nextIdx = 0;
                    } else if (e.key === "End") {
                      nextIdx = enabledVersions.length - 1;
                    }
                    if (nextIdx !== null) {
                      e.preventDefault();
                      setActiveVersion(enabledVersions[nextIdx]);
                      versionTabRefs.current[nextIdx]?.focus();
                    }
                  }}
                  className={`min-h-8 rounded-lg px-3 py-1.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)] ${
                    selected
                      ? "bg-[var(--brand)] font-semibold text-white"
                      : "font-medium text-[var(--text-secondary)] hover:bg-black/[0.04] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Key {ver}
                </button>
              );
            })}
          </div>
          {canAddMoreKeys && nextVer && (
            <Button
              variant="secondary"
              size="sm"
              onClick={handleAddKeyVersion}
            >
              Add Key {nextVer}
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={keyFileRef}
            type="file"
            accept="image/png,image/jpeg"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => void handleScanMasterKey(e)}
            className="sr-only"
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={scanningKey}
            onClick={() => keyFileRef.current?.click()}
          >
            {scanningKey ? "Scanning..." : "Scan key from sheet"}
          </Button>
          <ActionMenu
            label="More answer key actions"
            items={[
              {
                id: "fill-pattern",
                label: "Fill A, B, C, D, E pattern",
                onClick: handleFillRepeatingPattern,
              },
              { kind: "divider", id: "div-key-fill" },
              {
                id: "clear-answers",
                label: "Clear all answers",
                variant: "danger",
                onClick: () => setClearConfirmOpen(true),
              },
              ...(effectiveActiveVersion !== "A"
                ? [
                    { kind: "divider" as const, id: "div-key-remove" },
                    {
                      id: "remove-version",
                      label: `Remove Key ${effectiveActiveVersion}`,
                      variant: "danger" as const,
                      onClick: () =>
                        handleRemoveVersion(effectiveActiveVersion),
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </div>

      {isDirty ? (
        <div className="sticky top-14 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-[0.8125rem] shadow-sm lg:top-3">
          <div className="flex items-center gap-2.5 font-medium text-[var(--warning-text)]">
            <WarningIcon />
            <span>
              {anyIncomplete
                ? `${activeDraft.answerKey.filter(Boolean).length} of ${questionCount} answered on Key ${effectiveActiveVersion} — fill remaining questions to save.`
                : paperCount > 0
                  ? `Unsaved changes. Saving will regrade ${paperCount} ${paperCount === 1 ? "paper" : "papers"}.`
                  : "Unsaved changes to answer key."}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={savingKey}
              onClick={handleDiscardChanges}
            >
              Discard
            </Button>
            <Button
              variant="primary"
              disabled={savingKey || anyIncomplete}
              disabledReason={
                anyIncomplete
                  ? "Select an answer for every question across all key versions"
                  : undefined
              }
              onClick={() => void handleSaveAnswerKey()}
            >
              {savingKey ? "Saving..." : "Save answer key"}
            </Button>
          </div>
        </div>
      ) : quiz.answerKey.some((a) => !a) ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3 text-[0.8125rem] font-medium text-[var(--warning-text)]">
          <WarningIcon />
          <span>
            Answer key not set yet. Type A–E or click bubbles below (or scan a
            master sheet), then save to enable grading.
          </span>
        </div>
      ) : (
        <p className="text-[0.8125rem] text-[var(--text-secondary)]">
          Key {effectiveActiveVersion} is saved.
          {paperCount > 0
            ? ` Saving changes to this key regrades ${paperCount} ${paperCount === 1 ? "paper" : "papers"}.`
            : " Select bubbles, point weights, or the row settings icon for alternate answers and tags."}
        </p>
      )}

      <AnswerKeyGrid
        questionCount={questionCount}
        entries={activeDraft.answerKey}
        points={activeDraft.points}
        questionRules={activeDraft.questionRules}
        onChangeEntries={(nextEntries) =>
          updateActiveDraft((curr) => ({ ...curr, answerKey: nextEntries }))
        }
        onChangePoints={(nextPoints) =>
          updateActiveDraft((curr) => ({ ...curr, points: nextPoints }))
        }
        onOpenDetail={(qIdx) => setDetailQuestionIdx(qIdx)}
        onOpenBulkPoints={() => {
          setBulkPointsStr("1");
          setBulkPointsTouched(false);
          setBulkPointsOpen(true);
        }}
      />

      <AnswerDetailDialog
        key={
          detailQuestionIdx !== null
            ? `detail-${effectiveActiveVersion}-${detailQuestionIdx}`
            : "detail-closed"
        }
        open={detailQuestionIdx !== null}
        questionNumber={
          detailQuestionIdx !== null ? detailQuestionIdx + 1 : null
        }
        activeVersionLabel={`Key ${effectiveActiveVersion}`}
        entry={
          detailQuestionIdx !== null
            ? (activeDraft.answerKey[detailQuestionIdx] ?? "")
            : ""
        }
        primaryPoints={
          detailQuestionIdx !== null
            ? (activeDraft.points[detailQuestionIdx] ?? 1)
            : 1
        }
        rule={
          detailQuestionIdx !== null
            ? activeDraft.questionRules[detailQuestionIdx]
            : undefined
        }
        tagSuggestions={allTagSuggestions}
        onSave={handleSaveQuestionDetail}
        onClose={() => setDetailQuestionIdx(null)}
      />

      <Dialog
        open={clearConfirmOpen}
        title={`Clear all answers in Key ${effectiveActiveVersion}?`}
        description={`Clears all ${questionCount} selected answers in Key ${effectiveActiveVersion}.${paperCount > 0 ? ` Saving afterwards will regrade ${paperCount} ${paperCount === 1 ? "paper" : "papers"}.` : ""}`}
        confirmLabel="Clear answers"
        confirmVariant="danger"
        onConfirm={handleConfirmClearAll}
        onClose={() => setClearConfirmOpen(false)}
      />

      <Dialog
        open={bulkPointsOpen}
        title={`Set all points (Key ${effectiveActiveVersion})`}
        description="Apply the same point value (decimals allowed, e.g. 0.5, 1, 2.5) to every question in this key version."
        busy={false}
        hideFooter
        onClose={() => {
          setBulkPointsOpen(false);
          setBulkPointsTouched(false);
        }}
      >
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            handleApplyBulkPoints();
          }}
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {["0.5", "1", "2"].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setBulkPointsStr(preset);
                  setBulkPointsTouched(false);
                }}
                className={`min-h-8 rounded-md border px-2.5 py-1 text-xs font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)] ${
                  bulkPointsStr === preset
                    ? "border-[var(--brand)] bg-[var(--brand-subtle)] text-[var(--brand-text)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                }`}
              >
                {preset} {preset === "1" ? "pt" : "pts"}
              </button>
            ))}
          </div>
          <FormField
            id="bulk-points-input"
            label="Points per question"
            error={bulkPointsTouched ? bulkPointsError : null}
          >
            <TextInput
              id="bulk-points-input"
              type="number"
              step="0.25"
              min="0"
              hasError={Boolean(bulkPointsTouched && bulkPointsError)}
              value={bulkPointsStr}
              onBlur={() => setBulkPointsTouched(true)}
              onChange={(e) => setBulkPointsStr(e.target.value)}
              className="font-mono tabular-nums"
            />
          </FormField>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="secondary"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setBulkPointsOpen(false);
                setBulkPointsTouched(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Apply to all
            </Button>
          </div>
        </form>
      </Dialog>
    </Card>
  );
}
