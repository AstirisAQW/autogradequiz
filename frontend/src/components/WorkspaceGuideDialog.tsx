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
      description="Recommended local folder layout and manual Save to folder workflow."
      hideFooter
      onClose={onClose}
    >
      <div className="space-y-4">
        <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5 text-xs leading-relaxed text-[var(--text-primary)]">
          {WORKSPACE_GUIDE_MARKDOWN}
        </pre>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" onClick={downloadWorkspaceGuide}>
            Download WORKSPACE_GUIDE.md
          </Button>
          <Button variant="primary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
