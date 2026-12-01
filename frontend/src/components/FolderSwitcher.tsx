"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  WorkspaceGuideDialog,
  useCanPickFolder,
} from "@/components/WorkspaceGuideDialog";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { FormField, TextInput } from "@/components/ui/Field";
import { ChevronDownIcon, FolderIcon } from "@/components/ui/Icons";
import { useToast } from "@/components/ui/Toast";
import { downloadBlob } from "@/lib/adapters/browserDownload";
import { pickWorkspaceDirectory } from "@/lib/adapters/workspaceFolder";
import { getErrorMessage } from "@/lib/domain/format";
import { validateFolderName } from "@/lib/domain/rosterRules";
import type { FolderSummary } from "@/lib/domain/schema";
import { workspaceStore } from "@/lib/features/workspace";

interface FolderSwitcherProps {
  summary: FolderSummary;
  onWorkspaceUpdated: () => void;
}

type PendingReplaceAction = "new" | "open-folder" | "close" | null;

export function FolderSwitcher({
  summary,
  onWorkspaceUpdated,
}: FolderSwitcherProps) {
  const router = useRouter();
  const { push: pushToast } = useToast();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuListRef = useRef<HTMLDivElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const canPickFolder = useCanPickFolder();
  const [menuOpen, setMenuOpen] = useState(false);
  const [savingFolder, setSavingFolder] = useState(false);

  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newTouched, setNewTouched] = useState(false);
  const [newError, setNewError] = useState<string | null>(null);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [renameTouched, setRenameTouched] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [guideOpen, setGuideOpen] = useState(false);
  const [discardAction, setDiscardAction] =
    useState<PendingReplaceAction>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const firstItem = menuListRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitem"]:not([disabled])',
    );
    firstItem?.focus();

    function onPointerDown(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenuOpen(false);
        triggerBtnRef.current?.focus();
        return;
      }
      if (e.key === "Tab") {
        setMenuOpen(false);
        return;
      }
      if (
        e.key !== "ArrowDown" &&
        e.key !== "ArrowUp" &&
        e.key !== "Home" &&
        e.key !== "End"
      ) {
        return;
      }
      const items = Array.from(
        menuListRef.current?.querySelectorAll<HTMLButtonElement>(
          '[role="menuitem"]:not([disabled])',
        ) ?? [],
      );
      if (items.length === 0) return;
      e.preventDefault();
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "Home") {
        items[0].focus();
      } else if (e.key === "End") {
        items[items.length - 1].focus();
      } else if (e.key === "ArrowDown") {
        items[(idx + 1 + items.length) % items.length].focus();
      } else {
        items[(idx - 1 + items.length) % items.length].focus();
      }
    }
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const saveActionRef = useRef<() => void>(() => {});

  useEffect(() => {
    function onGlobalKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveActionRef.current();
      }
    }
    function onExternalSave() {
      saveActionRef.current();
    }
    window.addEventListener("keydown", onGlobalKeyDown);
    window.addEventListener("agq:save-workspace", onExternalSave);
    return () => {
      window.removeEventListener("keydown", onGlobalKeyDown);
      window.removeEventListener("agq:save-workspace", onExternalSave);
    };
  }, []);

  const activeName = summary.name;
  const linkedFolderName = summary.linkedFolderName ?? null;
  const isDirty = Boolean(summary.isDirty);

  const newClientErr = validateFolderName(newName);
  const visibleNewErr = newError ?? (newTouched ? newClientErr : null);

  const renameClientErr = validateFolderName(renameValue);
  const visibleRenameErr =
    renameError ?? (renameTouched ? renameClientErr : null);

  function runWithNavigationGuard(proceed: () => void) {
    const event = new CustomEvent("agq:before-navigate", {
      cancelable: true,
      detail: { proceed },
    });
    if (window.dispatchEvent(event)) {
      proceed();
    }
  }

  function handleSaveWorkspaceJson() {
    setMenuOpen(false);
    try {
      const exported = workspaceStore.exportWorkspaceJson();
      downloadBlob(exported.blob, exported.filename);
      onWorkspaceUpdated();
      pushToast(
        `Saved ${exported.filename} — place it in your workspace folder to replace the old file.`,
        "success",
      );
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not save workspace."), "error");
    }
  }

  async function handleSaveToFolder(chooseNewFolder = false): Promise<boolean> {
    if (savingFolder) return false;
    if (!canPickFolder) {
      handleSaveWorkspaceJson();
      return true;
    }
    setMenuOpen(false);
    setSavingFolder(true);
    try {
      const needsPicker =
        chooseNewFolder || !workspaceStore.hasLinkedFolder();
      const targetDir = needsPicker
        ? await pickWorkspaceDirectory()
        : undefined;
      if (needsPicker && !targetDir) {
        return false;
      }
      const saved = await workspaceStore.saveToLinkedFolder(
        targetDir ?? undefined,
      );
      onWorkspaceUpdated();
      pushToast(`Saved workspace to folder "${saved.folderName}".`, "success");
      return true;
    } catch (err) {
      pushToast(
        getErrorMessage(err, "Could not save workspace to folder."),
        "error",
      );
      return false;
    } finally {
      setSavingFolder(false);
    }
  }

  useEffect(() => {
    saveActionRef.current = () => {
      void handleSaveToFolder(!linkedFolderName);
    };
  });

  async function handleOpenFolderAction() {
    if (!canPickFolder) {
      folderInputRef.current?.click();
      return;
    }
    try {
      const dir = await pickWorkspaceDirectory();
      if (!dir) return;
      const { summary: opened } =
        await workspaceStore.openWorkspaceDirectory(dir);
      onWorkspaceUpdated();
      router.push("/");
      pushToast(`Opened folder "${opened.name}".`, "success");
    } catch (err) {
      pushToast(
        getErrorMessage(err, "Could not open workspace folder."),
        "error",
      );
    }
  }

  async function handleFolderFilesSelected(
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (folderInputRef.current) folderInputRef.current.value = "";
    if (files.length === 0) return;
    try {
      const { summary: opened } =
        await workspaceStore.openWorkspaceFileList(files);
      onWorkspaceUpdated();
      router.push("/");
      pushToast(`Opened folder "${opened.name}".`, "success");
    } catch (err) {
      pushToast(
        getErrorMessage(err, "Could not open workspace folder."),
        "error",
      );
    }
  }

  function executeReplaceAction(action: Exclude<PendingReplaceAction, null>) {
    if (action === "new") {
      setNewName("");
      setNewTouched(false);
      setNewError(null);
      setNewOpen(true);
    } else if (action === "open-folder") {
      void handleOpenFolderAction();
    } else if (action === "close") {
      workspaceStore.closeWorkspace();
      onWorkspaceUpdated();
      router.push("/");
    }
  }

  function requestReplaceAction(action: Exclude<PendingReplaceAction, null>) {
    setMenuOpen(false);
    runWithNavigationGuard(() => {
      if (isDirty) {
        setDiscardAction(action);
      } else {
        executeReplaceAction(action);
      }
    });
  }

  function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setNewTouched(true);
    if (newClientErr) return;
    setNewError(null);
    try {
      const created = workspaceStore.createWorkspace(newName.trim());
      setNewOpen(false);
      setNewName("");
      setNewTouched(false);
      onWorkspaceUpdated();
      router.push("/");
      pushToast(`Started new workspace "${created.name}".`, "success");
    } catch (err) {
      setNewError(getErrorMessage(err, "Could not create workspace."));
    }
  }

  function handleRenameSubmit(e: React.FormEvent) {
    e.preventDefault();
    setRenameTouched(true);
    if (renameClientErr) return;
    setRenameError(null);
    try {
      const updated = workspaceStore.renameWorkspace(renameValue.trim());
      setRenameOpen(false);
      setRenameTouched(false);
      onWorkspaceUpdated();
      pushToast(`Renamed workspace to "${updated.name}".`, "success");
    } catch (err) {
      setRenameError(getErrorMessage(err, "Could not rename workspace."));
    }
  }

  const saveButtonLabel = savingFolder
    ? "Saving..."
    : !canPickFolder
      ? "Save workspace"
      : linkedFolderName
        ? "Save to folder"
        : "Save to folder...";

  return (
    <>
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
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => void handleFolderFilesSelected(e)}
        className="sr-only"
      />

      <div
        ref={menuRef}
        className="relative space-y-1.5 rounded-xl border border-white/15 bg-[var(--sidebar-surface)] p-1.5"
      >
        <button
          ref={triggerBtnRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-white transition-colors hover:bg-[var(--sidebar-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          title={
            linkedFolderName
              ? `Workspace: ${activeName} (Folder: ${linkedFolderName})`
              : `Workspace: ${activeName}`
          }
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="inline-flex shrink-0">
              <FolderIcon />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 text-[0.6875rem] leading-tight text-white/70">
                <span>{linkedFolderName ? "Folder" : "Workspace"}</span>
                {isDirty && (
                  <span className="rounded bg-[var(--gold)] px-1 py-0.5 text-[0.625rem] font-bold text-[var(--text-primary)]">
                    Unsaved
                  </span>
                )}
              </span>
              <span className="block truncate text-[0.8125rem] font-semibold text-white">
                {activeName}
              </span>
            </span>
          </span>
          <span className="shrink-0 opacity-80">
            <ChevronDownIcon />
          </span>
        </button>

        <button
          type="button"
          disabled={savingFolder}
          onClick={() => void handleSaveToFolder(!linkedFolderName)}
          className={`flex min-h-8 w-full items-center justify-center rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60 ${
            isDirty
              ? "bg-[var(--gold)] text-[var(--text-primary)] hover:brightness-95"
              : "border border-white/15 bg-white/10 text-white hover:bg-white/20"
          }`}
        >
          {saveButtonLabel}
        </button>

        {menuOpen && (
          <div
            ref={menuListRef}
            role="menu"
            className="absolute inset-x-0 z-50 mt-1 flex w-full flex-col gap-0.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 text-[var(--text-primary)] shadow-lg"
          >
            <div className="px-2.5 py-1.5 text-[0.6875rem] text-[var(--text-muted)] tabular-nums">
              {summary.quizCount}{" "}
              {summary.quizCount === 1 ? "quiz" : "quizzes"},{" "}
              {summary.paperCount}{" "}
              {summary.paperCount === 1 ? "paper" : "papers"},{" "}
              {summary.studentCount}{" "}
              {summary.studentCount === 1 ? "student" : "students"}
            </div>
            <div className="mx-1 my-0.5 h-px bg-[var(--border-hairline)]" />

            {canPickFolder && linkedFolderName && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  disabled={savingFolder}
                  onClick={() => void handleSaveToFolder(true)}
                  className="block w-full rounded-lg px-2.5 py-2 text-left text-[0.8125rem] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] focus-visible:bg-[var(--bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--brand)]"
                >
                  Save to another folder...
                </button>
                <div className="mx-1 my-0.5 h-px bg-[var(--border-hairline)]" />
              </>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => requestReplaceAction("open-folder")}
              className="block w-full rounded-lg px-2.5 py-2 text-left text-[0.8125rem] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] focus-visible:bg-[var(--bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--brand)]"
            >
              Open folder
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => requestReplaceAction("new")}
              className="block w-full rounded-lg px-2.5 py-2 text-left text-[0.8125rem] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] focus-visible:bg-[var(--bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--brand)]"
            >
              New workspace
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setRenameValue(activeName);
                setRenameTouched(false);
                setRenameError(null);
                setRenameOpen(true);
              }}
              className="block w-full rounded-lg px-2.5 py-2 text-left text-[0.8125rem] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] focus-visible:bg-[var(--bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--brand)]"
            >
              Rename workspace
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setGuideOpen(true);
              }}
              className="block w-full rounded-lg px-2.5 py-2 text-left text-[0.8125rem] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] focus-visible:bg-[var(--bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--brand)]"
            >
              Folder guide
            </button>
            <div className="mx-1 my-0.5 h-px bg-[var(--border-hairline)]" />
            <button
              type="button"
              role="menuitem"
              onClick={() => requestReplaceAction("close")}
              className="block w-full rounded-lg px-2.5 py-2 text-left text-[0.8125rem] font-medium text-[var(--danger)] hover:bg-[var(--danger-bg)] focus-visible:bg-[var(--danger-bg)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--danger)]"
            >
              Close workspace
            </button>
          </div>
        )}
      </div>

      <Dialog
        open={newOpen}
        title="New workspace"
        description={
          canPickFolder
            ? "Starts a blank grading workspace. Click Save to folder whenever you want to save it on your computer."
            : "Starts a blank grading workspace. Click Save workspace.json whenever you want to download it into your folder."
        }
        hideFooter
        onClose={() => {
          setNewOpen(false);
          setNewTouched(false);
        }}
      >
        <form
          noValidate
          onSubmit={(e) => handleCreateSubmit(e)}
          className="space-y-4"
        >
          <FormField
            id="switcher-new-folder-name"
            label="Workspace name"
            error={visibleNewErr}
          >
            <TextInput
              id="switcher-new-folder-name"
              type="text"
              maxLength={60}
              aria-required="true"
              hasError={Boolean(visibleNewErr)}
              placeholder="e.g. Finals Grade 11"
              value={newName}
              onBlur={() => setNewTouched(true)}
              onChange={(e) => {
                setNewName(e.target.value);
                if (newError) setNewError(null);
              }}
            />
          </FormField>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="secondary"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setNewOpen(false);
                setNewTouched(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Start workspace
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={renameOpen}
        title={`Rename workspace "${activeName}"`}
        hideFooter
        onClose={() => {
          setRenameOpen(false);
          setRenameTouched(false);
        }}
      >
        <form
          noValidate
          onSubmit={(e) => handleRenameSubmit(e)}
          className="space-y-4"
        >
          <FormField
            id="switcher-rename-folder"
            label="New workspace name"
            error={visibleRenameErr}
          >
            <TextInput
              id="switcher-rename-folder"
              type="text"
              maxLength={60}
              aria-required="true"
              hasError={Boolean(visibleRenameErr)}
              value={renameValue}
              onBlur={() => setRenameTouched(true)}
              onChange={(e) => {
                setRenameValue(e.target.value);
                if (renameError) setRenameError(null);
              }}
            />
          </FormField>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="secondary"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setRenameOpen(false);
                setRenameTouched(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Rename
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={discardAction !== null}
        title="You have unsaved changes"
        description={`"${activeName}" has changes that have not been saved yet.`}
        hideFooter
        busy={savingFolder}
        onClose={() => setDiscardAction(null)}
      >
        <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="secondary"
            disabled={savingFolder}
            onClick={() => setDiscardAction(null)}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={savingFolder}
            onClick={() => {
              const action = discardAction;
              setDiscardAction(null);
              if (action) executeReplaceAction(action);
            }}
          >
            Discard and continue
          </Button>
          <Button
            variant="primary"
            disabled={savingFolder}
            onClick={() => {
              const action = discardAction;
              void (async () => {
                const ok = await handleSaveToFolder(!linkedFolderName);
                if (ok) {
                  setDiscardAction(null);
                  if (action) executeReplaceAction(action);
                }
              })();
            }}
          >
            {savingFolder ? "Saving..." : "Save and continue"}
          </Button>
        </div>
      </Dialog>

      <WorkspaceGuideDialog
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
      />
    </>
  );
}
