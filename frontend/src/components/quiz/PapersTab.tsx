"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { PaperInspectionDrawer } from "@/components/quiz/PaperInspectionDrawer";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { Dialog } from "@/components/ui/Dialog";
import { Dropzone } from "@/components/ui/Dropzone";
import { EmptyState } from "@/components/ui/EmptyState";
import { DocumentIcon } from "@/components/ui/Icons";
import { useToast } from "@/components/ui/Toast";
import { usePaperUploadQueue } from "@/hooks/usePaperUploadQueue";
import {
  computePaperPoints,
  formatPaperSubline,
  getPaperDisplayName,
} from "@/lib/domain/rosterRules";
import type { Paper, Quiz } from "@/lib/domain/schema";
import { formatPointsValue } from "@/lib/domain/scoring";

export interface PapersTabProps {
  quiz: Quiz;
  papers: Paper[];
  keyUnset?: boolean;
  queuedFiles?: File[];
  onQueuedFilesConsumed?: () => void;
  onGoToAnswerKey?: () => void;
  onReload: () => void | Promise<void>;
}

export function PapersTab({
  quiz,
  papers,
  keyUnset = false,
  queuedFiles,
  onQueuedFilesConsumed,
  onGoToAnswerKey,
  onReload,
}: PapersTabProps) {
  const router = useRouter();
  const { push: pushToast } = useToast();

  const {
    uploads,
    uploading,
    regradeInputRef,
    regradeConfirmTarget,
    setRegradeConfirmTarget,
    regradingId,
    deletePaperTarget,
    setDeletePaperTarget,
    deletingPaper,
    setInspectedPaperId,
    inspectedPaper,
    sortedPapers,
    paperById,
    pointsByPaperId,
    handleFilesSelected,
    handleRetryUpload,
    cancelPendingUploads,
    dismissCompletedUploads,
    dismissUploadRow,
    dismissFailedUploads,
    requestRescan,
    confirmRescanAndClearCorrections,
    handleRegradeFileChange,
    handleDeletePaperConfirm,
  } = usePaperUploadQueue({
    quiz,
    papers,
    keyUnset,
    onReload,
    pushToast,
  });

  useEffect(() => {
    if (!queuedFiles || queuedFiles.length === 0) return;
    onQueuedFilesConsumed?.();
    void handleFilesSelected(queuedFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedFiles]);

  function handleSelectPaperRow(paper: Paper) {
    if (paper.needsReview) {
      router.push(`/review?quiz_id=${quiz.id}&paper_id=${paper.id}`);
    } else {
      setInspectedPaperId(paper.id);
    }
  }

  const columns: DataTableColumn<Paper>[] = [
    {
      key: "student",
      header: "Student",
      render: (row) => (
        <div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleSelectPaperRow(row);
            }}
            className="text-left font-semibold text-[var(--text-primary)] hover:text-[var(--brand-text)] hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
          >
            {getPaperDisplayName(row)}
          </button>
          <div className="text-xs text-[var(--text-secondary)] tabular-nums">
            {formatPaperSubline(row)}
          </div>
        </div>
      ),
    },
    {
      key: "score",
      header: "Score",
      align: "right",
      render: (row) => {
        const pts =
          pointsByPaperId.get(row.id) ?? computePaperPoints(quiz, row);
        return (
          <span className="inline-flex flex-wrap items-baseline justify-end gap-1.5 tabular-nums">
            <span className="font-bold text-[var(--text-primary)]">
              {formatPointsValue(pts.earnedPoints)} /{" "}
              {formatPointsValue(pts.totalPoints)} pts
            </span>
            <span className="text-[0.8125rem] text-[var(--text-secondary)]">
              ({row.score.toFixed(1)}%)
            </span>
          </span>
        );
      },
    },
    {
      key: "status",
      header: "Status",
      render: (row) =>
        row.needsReview ? (
          <span className="text-[0.8125rem] font-medium text-[var(--warning-text)]">
            Needs review
          </span>
        ) : (
          <span className="text-[0.8125rem] font-medium text-[var(--success-text)]">
            Confirmed
          </span>
        ),
    },
  ];

  function renderPaperActions(row: Paper) {
    return (
      <>
        {row.needsReview && (
          <Link
            href={`/review?quiz_id=${quiz.id}&paper_id=${row.id}`}
            className="inline-flex min-h-9 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 text-[0.8125rem] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] [@media(pointer:coarse)]:min-h-12"
          >
            Review
          </Link>
        )}
        <ActionMenu
          label={`Actions for ${row.nameText || "paper"}`}
          items={[
            row.needsReview
              ? {
                  id: "review",
                  label: "Review flagged",
                  href: `/review?quiz_id=${quiz.id}&paper_id=${row.id}`,
                }
              : {
                  id: "view",
                  label: "View scan",
                  onClick: () => setInspectedPaperId(row.id),
                },
            {
              id: "rescan",
              label: "Re-scan sheet",
              onClick: () => requestRescan(row),
            },
            { kind: "divider", id: "div-1" },
            {
              id: "delete",
              label: "Delete paper",
              variant: "danger",
              onClick: () => setDeletePaperTarget(row),
            },
          ]}
        />
      </>
    );
  }

  return (
    <div
      className="space-y-4"
      onDragOver={(e) => {
        if (!keyUnset && papers.length > 0) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!keyUnset && papers.length > 0 && e.dataTransfer.files?.length) {
          e.preventDefault();
          void handleFilesSelected(Array.from(e.dataTransfer.files));
        }
      }}
    >
      <input
        ref={regradeInputRef}
        type="file"
        accept="image/png,image/jpeg"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => void handleRegradeFileChange(e)}
        className="sr-only"
      />

      {uploads.length > 0 && (() => {
        const doneCount = uploads.filter(
          (r) =>
            r.phase === "done" ||
            (r.paperId && paperById.has(r.paperId) && r.phase !== "grading"),
        ).length;
        const failedRows = uploads.filter((r) => r.phase === "failed");
        const activeRows = uploads.filter((r) => r.phase === "grading");
        const queuedCount = uploads.filter((r) => r.phase === "queued").length;
        const finishedCount = doneCount + failedRows.length;
        const progressRatio =
          uploads.length > 0 ? Math.min(1, finishedCount / uploads.length) : 0;
        const visibleRows = [...activeRows, ...failedRows];

        return (
          <Card
            padded={false}
            className="divide-y divide-[var(--border-hairline)]"
          >
            <div className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium text-[var(--text-primary)] tabular-nums">
                  {uploading
                    ? `Grading ${finishedCount} of ${uploads.length} ${uploads.length === 1 ? "paper" : "papers"}`
                    : `${doneCount} of ${uploads.length} ${uploads.length === 1 ? "paper" : "papers"} graded`}
                  <span className="ml-2 font-normal text-[var(--text-secondary)]">
                    {[
                      activeRows.length > 0
                        ? `${activeRows.length} active`
                        : null,
                      queuedCount > 0 ? `${queuedCount} queued` : null,
                      failedRows.length > 0
                        ? `${failedRows.length} failed`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {queuedCount > 0 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={cancelPendingUploads}
                    >
                      Cancel remaining ({queuedCount})
                    </Button>
                  )}
                  {doneCount > 0 && !uploading && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={dismissCompletedUploads}
                    >
                      Dismiss completed
                    </Button>
                  )}
                  {failedRows.length > 0 && !uploading && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={dismissFailedUploads}
                    >
                      Dismiss failed
                    </Button>
                  )}
                </div>
              </div>
              <div
                role="progressbar"
                aria-label="Paper grading progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progressRatio * 100)}
                className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]"
              >
                <div
                  className={`h-full origin-left transition-transform duration-300 motion-reduce:transition-none ${
                    failedRows.length > 0 && !uploading
                      ? "bg-[var(--danger)]"
                      : "bg-[var(--brand)]"
                  }`}
                  style={{ transform: `scaleX(${progressRatio})` }}
                />
              </div>
            </div>

            {visibleRows.map((row) => (
              <div
                key={row.localId}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-[var(--text-primary)]">
                    {row.file.name}
                  </span>
                  <span
                    className={
                      row.phase === "failed"
                        ? "text-[var(--danger)]"
                        : "text-[var(--text-secondary)]"
                    }
                  >
                    {row.statusText}
                  </span>
                </div>
                {row.phase === "failed" && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleRetryUpload(row)}
                    >
                      Retry
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => dismissUploadRow(row.localId)}
                    >
                      Dismiss
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </Card>
        );
      })()}

      {papers.length === 0 ? (
        keyUnset ? (
          <EmptyState
            icon={<DocumentIcon />}
            title="Set the answer key first"
            description="Papers cannot be graded until this quiz has a saved answer key."
            action={
              onGoToAnswerKey ? (
                <Button variant="primary" onClick={onGoToAnswerKey}>
                  Open answer key
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Dropzone
            accept="image/png,image/jpeg"
            multiple
            disabled={uploading}
            disabledReason={
              uploading ? "Wait for current uploads to finish" : undefined
            }
            label="Drop PNG or JPEG papers here to grade"
            hint="Or select Upload papers above, up to 10 MB each"
            onFiles={(files) => void handleFilesSelected(files)}
          />
        )
      ) : (
        <>
          <ul className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] md:hidden">
            {sortedPapers.map((row) => {
              const pts =
                pointsByPaperId.get(row.id) ?? computePaperPoints(quiz, row);
              return (
                <li
                  key={row.id}
                  onClick={(e) => {
                    const target = e.target as HTMLElement | null;
                    if (
                      target?.closest(
                        'button, a, input, select, [data-stop-row="true"]',
                      )
                    ) {
                      return;
                    }
                    handleSelectPaperRow(row);
                  }}
                  className="cursor-pointer space-y-2.5 px-4 py-3.5 transition-colors hover:bg-black/[0.02]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => handleSelectPaperRow(row)}
                        className="block max-w-full truncate rounded text-left font-semibold text-[var(--text-primary)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
                      >
                        {getPaperDisplayName(row)}
                      </button>
                      <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                        {formatPaperSubline(row)}
                      </div>
                    </div>
                    {row.needsReview ? (
                      <span className="shrink-0 text-[0.8125rem] font-medium text-[var(--warning-text)]">
                        Needs review
                      </span>
                    ) : (
                      <span className="shrink-0 text-[0.8125rem] font-medium text-[var(--success-text)]">
                        Confirmed
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm tabular-nums">
                      <span className="font-bold text-[var(--text-primary)]">
                        {formatPointsValue(pts.earnedPoints)} /{" "}
                        {formatPointsValue(pts.totalPoints)} pts
                      </span>{" "}
                      <span className="text-[0.8125rem] text-[var(--text-secondary)]">
                        ({row.score.toFixed(1)}%)
                      </span>
                    </span>
                    <div
                      data-stop-row="true"
                      className="inline-flex shrink-0 items-center justify-end gap-2"
                    >
                      {renderPaperActions(row)}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="hidden md:block">
            <DataTable
              rows={sortedPapers}
              columns={columns}
              rowKey={(row) => row.id}
              tableClassName="table-fixed min-w-[680px]"
              actionsHeaderSrOnly
              colgroup={
                <colgroup>
                  <col />
                  <col style={{ width: "170px" }} />
                  <col style={{ width: "130px" }} />
                  <col style={{ width: "176px" }} />
                </colgroup>
              }
              onRowClick={handleSelectPaperRow}
              renderActions={renderPaperActions}
            />
          </div>
        </>
      )}

      <Dialog
        open={deletePaperTarget !== null}
        title="Delete graded paper?"
        description={
          deletePaperTarget
            ? `This permanently deletes ${getPaperDisplayName(deletePaperTarget)} and its scan images from this folder.`
            : "This permanently deletes the paper and its scan images from this folder."
        }
        confirmLabel="Delete paper"
        confirmVariant="danger"
        busy={deletingPaper}
        onConfirm={() => void handleDeletePaperConfirm()}
        onClose={() => setDeletePaperTarget(null)}
      />

      <PaperInspectionDrawer
        key={inspectedPaper?.id ?? "closed"}
        quiz={quiz}
        paper={inspectedPaper}
        points={
          inspectedPaper ? pointsByPaperId.get(inspectedPaper.id) : undefined
        }
        regradingId={regradingId}
        guardClosing={regradeConfirmTarget !== null}
        onRequestRescan={requestRescan}
        onReload={onReload}
        onClose={() => setInspectedPaperId(null)}
      />

      <Dialog
        open={regradeConfirmTarget !== null}
        title="Re-scan and clear manual fixes?"
        description={(() => {
          const count = regradeConfirmTarget
            ? Object.keys(regradeConfirmTarget.corrections).length
            : 0;
          return `Re-scanning ${regradeConfirmTarget?.nameText || "this paper"} will clear ${count} manual review ${count === 1 ? "correction" : "corrections"}.`;
        })()}
        confirmLabel="Choose scan"
        confirmVariant="danger"
        onConfirm={confirmRescanAndClearCorrections}
        onClose={() => setRegradeConfirmTarget(null)}
      />
    </div>
  );
}
