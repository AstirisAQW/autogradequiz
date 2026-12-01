"use client";

import { useRef, useState } from "react";
import {
  WorkspaceGuideDialog,
  downloadWorkspaceGuide,
  useCanPickFolder,
} from "@/components/WorkspaceGuideDialog";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FormField, TextInput } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { pickWorkspaceDirectory } from "@/lib/adapters/workspaceFolder";
import { getErrorMessage } from "@/lib/domain/format";
import { validateFolderName } from "@/lib/domain/rosterRules";
import { workspaceStore } from "@/lib/features/workspace";

interface FolderGateProps {
  onWorkspaceReady: () => void;
}

export function FolderGate({ onWorkspaceReady }: FolderGateProps) {
  const { push: pushToast } = useToast();
  const canPickFolder = useCanPickFolder();
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [opening, setOpening] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const clientErr = validateFolderName(name);
  const visibleError = error ?? (touched ? clientErr : null);

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (clientErr || creating) return;
    setCreating(true);
    setError(null);
    try {
      const created = workspaceStore.createWorkspace(name.trim());
      setName("");
      setTouched(false);
      onWorkspaceReady();
      pushToast(`Started workspace "${created.name}".`, "success");
    } catch (err) {
      setError(getErrorMessage(err, "Could not create workspace."));
    } finally {
      setCreating(false);
    }
  }

  async function handleOpenFolder() {
    if (opening) return;
    if (!canPickFolder) {
      folderInputRef.current?.click();
      return;
    }
    setOpening(true);
    setError(null);
    try {
      const dir = await pickWorkspaceDirectory();
      if (!dir) return;
      const { summary, sourceFormat } =
        await workspaceStore.openWorkspaceDirectory(dir);
      onWorkspaceReady();
      if (sourceFormat === "empty") {
        pushToast(
          `Opened empty folder "${summary.name}". Click Save to folder when ready.`,
          "success",
        );
      } else {
        pushToast(
          `Opened folder "${summary.name}" (${summary.quizCount} ${summary.quizCount === 1 ? "quiz" : "quizzes"}, ${summary.paperCount} ${summary.paperCount === 1 ? "paper" : "papers"}).`,
          "success",
        );
      }
    } catch (err) {
      const msg = getErrorMessage(err, "Could not open workspace folder.");
      setError(msg);
      pushToast(msg, "error");
    } finally {
      setOpening(false);
    }
  }

  async function handleFolderFilesSelected(
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (folderInputRef.current) folderInputRef.current.value = "";
    if (files.length === 0 || opening) return;
    setOpening(true);
    setError(null);
    try {
      const { summary } = await workspaceStore.openWorkspaceFileList(files);
      onWorkspaceReady();
      pushToast(
        `Opened folder "${summary.name}" (${summary.quizCount} ${summary.quizCount === 1 ? "quiz" : "quizzes"}, ${summary.paperCount} ${summary.paperCount === 1 ? "paper" : "papers"}).`,
        "success",
      );
    } catch (err) {
      const msg = getErrorMessage(err, "Could not open workspace folder.");
      setError(msg);
      pushToast(msg, "error");
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6 py-8">
      <div className="space-y-1.5 text-center">
        <h1>AutoGradeQuiz</h1>
        <p className="text-sm text-[var(--text-secondary)]">
          Open a local workspace folder on your computer, or start a fresh
          workspace and save it when you are ready.
        </p>
      </div>

      <input
        ref={(el) => {
          folderInputRef.current = el;
          if (el) {
            el.setAttribute("webkitdirectory", "");
            el.setAttribute("directory", "");
          }
        }}
        type="file"
        multiple
        onChange={(e) => void handleFolderFilesSelected(e)}
        className="sr-only"
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="flex flex-col justify-between gap-4">
          <div className="space-y-1.5">
            <h2>Open workspace folder</h2>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              {canPickFolder ? (
                <>
                  Open an existing AutoGradeQuiz folder (containing{" "}
                  <code className="rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[0.7rem]">
                    workspace.json
                  </code>
                  ) or an empty folder on your computer to save directly on
                  click.
                </>
              ) : (
                <>
                  Open an existing AutoGradeQuiz folder (containing{" "}
                  <code className="rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[0.7rem]">
                    workspace.json
                  </code>
                  ) on your computer. When saving in Firefox or Safari,
                  AutoGradeQuiz downloads an updated{" "}
                  <code className="rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[0.7rem]">
                    workspace.json
                  </code>{" "}
                  for your folder.
                </>
              )}
            </p>
          </div>
          <Button
            variant="primary"
            disabled={opening}
            onClick={() => void handleOpenFolder()}
          >
            {opening ? "Opening..." : "Open folder"}
          </Button>
        </Card>

        <Card>
          <form
            noValidate
            onSubmit={(e) => handleCreate(e)}
            className="flex h-full flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <h2>New workspace</h2>
              <FormField
                id="gate-folder-name"
                label="Workspace name"
                error={visibleError}
              >
                <TextInput
                  id="gate-folder-name"
                  type="text"
                  maxLength={60}
                  aria-required="true"
                  hasError={Boolean(visibleError)}
                  placeholder="e.g. Midterm Grade 10"
                  value={name}
                  onBlur={() => setTouched(true)}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (error) setError(null);
                  }}
                />
              </FormField>
            </div>

            <Button type="submit" variant="secondary" disabled={creating}>
              {creating ? "Creating..." : "Create new workspace"}
            </Button>
          </form>
        </Card>
      </div>

      <Card className="space-y-2.5 bg-[var(--bg-subtle)]/50">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Privacy &amp; folder ownership
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setGuideOpen(true)}
            >
              Read folder guide
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={downloadWorkspaceGuide}
            >
              Download guide (.md)
            </Button>
          </div>
        </div>
        <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-[var(--text-secondary)]">
          <li>
            <strong>No server storage:</strong> Uploaded scans (including
            student names and IDs) are sent temporarily to the optical reader
            server to read bubbles and header text, then immediately discarded.
            Neither images nor OCR text are stored or logged on the server.
          </li>
          <li>
            <strong>No autosave:</strong> This site never writes to your
            computer automatically. Click{" "}
            <strong>
              {canPickFolder ? "Save to folder" : "Save workspace.json"}
            </strong>{" "}
            whenever you want to save your workspace.
          </li>
        </ul>
      </Card>

      <WorkspaceGuideDialog
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
      />
    </div>
  );
}
