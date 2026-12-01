import { useEffect, useMemo, useRef, useState } from "react";
import type { ToastPushFn } from "@/components/ui/Toast";
import { getErrorMessage } from "@/lib/domain/format";
import {
  computePaperPoints,
  getPaperDisplayName,
} from "@/lib/domain/rosterRules";
import type { Paper, Quiz } from "@/lib/domain/schema";
import { gradeQuizPaper } from "@/lib/features/grading/gradeSheet";
import { workspaceStore } from "@/lib/features/workspace";

export interface UploadProgressRow {
  localId: string;
  file: File;
  paperId?: string;
  phase: "grading" | "done" | "failed";
  progressPct: number;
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
  const pendingQueueRef = useRef<Array<{ localId: string; file: File }>>([]);
  const activeWorkersRef = useRef(0);
  const anySucceededRef = useRef(false);
  const uploadSeqRef = useRef(0);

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

  async function gradeOneUploadRow(
    localId: string,
    file: File,
    notify = true,
  ): Promise<boolean> {
    try {
      const saved = await gradeQuizPaper(quiz.id, file, undefined, { notify });
      setUploads((prev) =>
        prev.map((r) =>
          r.localId === localId
            ? {
                ...r,
                paperId: saved.id,
                phase: "done",
                progressPct: 100,
                statusText: "Done",
              }
            : r,
        ),
      );
      return true;
    } catch (err) {
      const message = getErrorMessage(err, "Grading failed.");
      setUploads((prev) =>
        prev.map((r) =>
          r.localId === localId
            ? {
                ...r,
                phase: "failed",
                progressPct: 100,
                statusText: message,
              }
            : r,
        ),
      );
      return false;
    }
  }

  function startWorkersIfNeeded() {
    if (pendingQueueRef.current.length === 0) return;
    setUploading(true);
    while (
      activeWorkersRef.current < 2 &&
      pendingQueueRef.current.length > 0
    ) {
      activeWorkersRef.current += 1;
      void (async () => {
        try {
          while (pendingQueueRef.current.length > 0) {
            const next = pendingQueueRef.current.shift();
            if (!next) break;
            if (await gradeOneUploadRow(next.localId, next.file, false)) {
              anySucceededRef.current = true;
            }
          }
        } finally {
          activeWorkersRef.current -= 1;
          if (
            activeWorkersRef.current === 0 &&
            pendingQueueRef.current.length === 0
          ) {
            const hadSuccess = anySucceededRef.current;
            anySucceededRef.current = false;
            setUploading(false);
            if (hadSuccess) {
              workspaceStore.notifyWorkspaceChanged();
            }
            await onReload();
          }
        }
      })();
    }
  }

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
        phase: "grading",
        progressPct: 45,
        statusText: "Grading...",
      };
    });
    setUploads((prev) => [...initialRows, ...prev]);
    for (const row of initialRows) {
      pendingQueueRef.current.push({ localId: row.localId, file: row.file });
    }
    startWorkersIfNeeded();
  }

  async function handleRetryUpload(row: UploadProgressRow) {
    setUploads((prev) =>
      prev.map((r) =>
        r.localId === row.localId
          ? {
              ...r,
              phase: "grading",
              progressPct: 45,
              statusText: "Retrying...",
            }
          : r,
      ),
    );
    pendingQueueRef.current.push({ localId: row.localId, file: row.file });
    startWorkersIfNeeded();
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
    requestRescan,
    confirmRescanAndClearCorrections,
    handleRegradeFileChange,
    handleDeletePaperConfirm,
  };
}
