"use client";

import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { downloadBlob } from "@/lib/adapters/browserDownload";
import { supportsDirectoryPicker } from "@/lib/adapters/workspaceFolder";
import { WORKSPACE_GUIDE_MARKDOWN } from "@/lib/features/workspace";

const noopSubscribe = () => () => {};

export function useCanPickFolder(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    supportsDirectoryPicker,
    () => false,
  );
}

export function downloadWorkspaceGuide(): void {
  const blob = new Blob([WORKSPACE_GUIDE_MARKDOWN], {
    type: "text/markdown;charset=utf-8;",
  });
  downloadBlob(blob, "WORKSPACE_GUIDE.md");
}

interface WorkspaceGuideDialogProps {
  open: boolean;
  onClose: () => void;
}

export function WorkspaceGuideDialog({
  open,
  onClose,
}: WorkspaceGuideDialogProps) {
  return (
    <Dialog
      open={open}
      title="Workspace Folder Guide"
      description="How local grading folders work and when files are saved."
      size="lg"
      hideFooter
      onClose={onClose}
    >
      <div className="space-y-4 text-xs leading-relaxed text-[var(--text-secondary)]">
        <div className="space-y-1.5">
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
            Daily workflow
          </h3>
          <ol className="list-decimal space-y-1.5 pl-4">
            <li>
              <strong className="text-[var(--text-primary)]">
                Open or create a folder:
              </strong>{" "}
              Keep one folder per school term or course on your computer, cloud
              drive, or USB drive.
            </li>
            <li>
              <strong className="text-[var(--text-primary)]">
                Set up classes, roster, and quizzes:
              </strong>{" "}
              Import students from CSV, print blank A4 answer sheets, and enter
              or scan your answer key.
            </li>
            <li>
              <strong className="text-[var(--text-primary)]">
                Scan and review papers:
              </strong>{" "}
              Upload PNG or JPEG scans and confirm any flagged bubbles in Review
              papers.
            </li>
            <li>
              <strong className="text-[var(--text-primary)]">
                Save manually (Ctrl+S):
              </strong>{" "}
              Chrome and Edge write directly to your folder. Firefox and Safari
              download an updated <code>workspace.json</code> to drop into your
              folder.
            </li>
          </ol>
        </div>

        <div className="space-y-1.5">
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
            Recommended folder layout
          </h3>
          <pre className="overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 font-mono text-[0.7rem] text-[var(--text-primary)]">
{`2026-Term-1/
  workspace.json   (classes, rosters, quizzes, grades)
  aligned/         (scan previews for offline review)
  rosters/         (your CSV files — untouched)
  scans/           (your original scan photos — untouched)
  grades/          (exported gradebook CSVs — untouched)`}
          </pre>
        </div>

        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-3">
          <strong className="text-[var(--text-primary)]">
            Offline review &amp; privacy:
          </strong>{" "}
          Scans are read in memory and discarded immediately. Once your folder
          is open, you can review grades, inspect overlays, and export CSVs
          offline.
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" onClick={downloadWorkspaceGuide}>
            Download guide
          </Button>
          <Button variant="primary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
