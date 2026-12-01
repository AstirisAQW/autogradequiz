import { useEffect, useMemo, useRef, useState } from "react";
import type { ToastPushFn } from "@/components/ui/Toast";
import { getErrorMessage } from "@/lib/domain/format";
import {
  computePaperPoints,
  getPaperDisplayName,
} from "@/lib/domain/rosterRules";
import type { Paper, Quiz } from "@/lib/domain/schema";
import { gradeQuizPaper } from "@/lib/features/grading/gradeSheet";
import {
  createUploadBatchRunner,
  type UploadBatchRunner,
} from "@/lib/features/grading/uploadBatchRunner";
import { workspaceStore } from "@/lib/features/workspace";

export interface UploadProgressRow {
  localId: string;
  file: File;
  paperId?: string;
  phase: "queued" | "grading" | "done" | "failed";
  statusText: string;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;

export interface UsePaperUploadQueueParams {
  quiz: Quiz;
  papers: Paper[];
  keyUnset: boolean;
  onReload: () => void | Promise<void>;
  pushToast: ToastPushFn;
}

export function usePaperUploadQueue({
  quiz,
  papers,
  keyUnset,
  onReload,
  pushToast,
}: UsePaperUploadQueueParams) {
  const [uploads, setUploads] = useState<UploadProgressRow[]>([]);
  const [uploading, setUploading] = useState(false);
  const runnerRef = useRef<UploadBatchRunner<File> | null>(null);
  const uploadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const quizIdRef = useRef(quiz.id);
  const onReloadRef = useRef(onReload);

  useEffect(() => {
    quizIdRef.current = quiz.id;
    onReloadRef.current = onReload;
  }, [quiz.id, onReload]);

  useEffect(() => {
    mountedRef.current = true;
    const runner = createUploadBatchRunner<File>({
      concurrency: 2,
      onBatchStart: () => {
        if (mountedRef.current) setUploading(true);
      },
      runJob: async ({ localId, payload: file }) => {
        if (!mountedRef.current) return false;
        setUploads((prev) =>
          prev.map((r) =>
            r.localId === localId
              ? { ...r, phase: "grading", statusText: "Grading..." }
              : r,
          ),
        );
        try {
          const saved = await gradeQuizPaper(quizIdRef.current, file);
          if (mountedRef.current) {
            setUploads((prev) =>
              prev.map((r) =>
                r.localId === localId
                  ? { ...r, paperId: saved.id, phase: "done", statusText: "Done" }
                  : r,
              ),
            );
          }
          return true;
        } catch (err) {
          if (mountedRef.current) {
            const message = getErrorMessage(err, "Grading failed.");
            setUploads((prev) =>
              prev.map((r) =>
                r.localId === localId
                  ? { ...r, phase: "failed", statusText: message }
                  : r,
              ),
            );
          }
          return false;
        }
      },
      onBatchDone: (_hadSuccess, stopped) => {
        if (!stopped && mountedRef.current) {
          setUploading(false);
          void onReloadRef.current();
        }
      },
    });
    runnerRef.current = runner;
    return () => {
      mountedRef.current = false;
      runner.stop();
      runnerRef.current = null;
    };
  }, []);

  const regradeInputRef = useRef<HTMLInputElement | null>(null);
  const [regradeTarget, setRegradeTarget] = useState<Paper | null>(null);
  const [regradeConfirmTarget, setRegradeConfirmTarget] =
    useState<Paper | null>(null);
  const [regradingId, setRegradingId] = useState<string | null>(null);

  const [deletePaperTarget, setDeletePaperTarget] = useState<Paper | null>(
    null,
  );
  const [deletingPaper, setDeletingPaper] = useState(false);

  const [inspectedPaperId, setInspectedPaperId] = useState<string | null>(null);
  const appliedInitialPaperRef = useRef(false);

  useEffect(() => {
    if (appliedInitialPaperRef.current) return;
    queueMicrotask(() => {
      if (appliedInitialPaperRef.current) return;
      try {
        const paperParam = new URLSearchParams(window.location.search).get(
          "paper_id",
        );
        if (!paperParam) {
          appliedInitialPaperRef.current = true;
          return;
        }
        if (papers.some((p) => p.id === paperParam)) {
          appliedInitialPaperRef.current = true;
          setInspectedPaperId(paperParam);
        }
      } catch {
        appliedInitialPaperRef.current = true;
      }
    });
  }, [papers]);

  const sortedPapers = useMemo(
    () =>
      [...papers].sort(
        (a, b) =>
          Number(Boolean(b.needsReview)) - Number(Boolean(a.needsReview)),
      ),
    [papers],
  );

  const paperById = useMemo(
    () => new Map(papers.map((p) => [p.id, p])),
    [papers],
  );

  const pointsByPaperId = useMemo(
    () => new Map(papers.map((p) => [p.id, computePaperPoints(quiz, p)])),
    [quiz, papers],
  );

  async function handleFilesSelected(files: File[]) {
    if (keyUnset) return;
    const validFiles: File[] = [];
    for (const file of files) {
      if (file.size > MAX_FILE_BYTES) {
        pushToast(`${file.name} exceeds the 10 MB limit.`, "error");
      } else {
        validFiles.push(file);
      }
    }
    if (validFiles.length === 0) return;

    const initialRows: UploadProgressRow[] = validFiles.map((file) => {
      uploadSeqRef.current += 1;
      return {
        localId: `${Date.now()}-${uploadSeqRef.current}-${file.name}`,
        file,
        phase: "queued",
        statusText: "Queued",
      };
    });
    setUploads((prev) => [...initialRows, ...prev]);
    runnerRef.current?.enqueue(
      initialRows.map((row) => ({ localId: row.localId, payload: row.file })),
    );
  }

  async function handleRetryUpload(row: UploadProgressRow) {
    if (row.phase !== "failed") return;
    const enqueued = runnerRef.current?.enqueueIfAbsent({
      localId: row.localId,
      payload: row.file,
    });
    if (!enqueued) return;
    setUploads((prev) =>
      prev.map((r) =>
        r.localId === row.localId && r.phase === "failed"
          ? {
              ...r,
              phase: "queued",
              statusText: "Queued",
            }
          : r,
      ),
    );
  }

  function cancelPendingUploads() {
    const cancelled = runnerRef.current?.cancelPending() ?? [];
    if (cancelled.length === 0) return;
    const cancelledIds = new Set(cancelled);
    setUploads((prev) => prev.filter((r) => !cancelledIds.has(r.localId)));
  }

  function dismissCompletedUploads() {
    setUploads((prev) =>
      prev.filter(
        (r) =>
          r.phase === "grading" || r.phase === "queued" || r.phase === "failed",
      ),
    );
  }

  function dismissUploadRow(localId: string) {
    setUploads((prev) => prev.filter((r) => r.localId !== localId));
  }

  function dismissFailedUploads() {
    setUploads((prev) => prev.filter((r) => r.phase !== "failed"));
  }

  function requestRescan(paper: Paper) {
    if (regradingId !== null) return;
    if (Object.keys(paper.corrections).length > 0) {
      setRegradeConfirmTarget(paper);
      return;
    }
    setRegradeTarget(paper);
    regradeInputRef.current?.click();
  }

  function confirmRescanAndClearCorrections() {
    const target = regradeConfirmTarget;
    setRegradeConfirmTarget(null);
    if (!target) return;
    setRegradeTarget(target);
    regradeInputRef.current?.click();
  }

  async function handleRegradeFileChange(
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = e.target.files?.[0];
    if (regradeInputRef.current) regradeInputRef.current.value = "";
    const target = regradeTarget;
    setRegradeTarget(null);
    if (!file || !target || regradingId !== null) return;

    setRegradingId(target.id);
    try {
      await gradeQuizPaper(quiz.id, file, target.id);
      await onReload();
      pushToast(`Re-scanned ${getPaperDisplayName(target)}.`, "success");
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not grade scan."), "error");
    } finally {
      setRegradingId(null);
    }
  }

  function handleDeletePaperConfirm() {
    if (!deletePaperTarget || deletingPaper) return;
    setDeletingPaper(true);
    try {
      const target = deletePaperTarget;
      workspaceStore.deletePaper(quiz.id, target.id);
      setDeletePaperTarget(null);
      if (inspectedPaperId === target.id) setInspectedPaperId(null);
      void onReload();
      pushToast(
        `Deleted paper for ${getPaperDisplayName(target)}.`,
        "success",
      );
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not delete paper."), "error");
    } finally {
      setDeletingPaper(false);
    }
  }

  const inspectedPaper = inspectedPaperId
    ? (paperById.get(inspectedPaperId) ?? null)
    : null;

  return {
    uploads,
    uploading,
    regradeInputRef,
    regradeConfirmTarget,
    setRegradeConfirmTarget,
    regradingId,
    deletePaperTarget,
    setDeletePaperTarget,
    deletingPaper,
    inspectedPaperId,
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
  };
}
