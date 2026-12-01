"use client";

import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { Button } from "./Button";

export interface DialogProps {
  open: boolean;
  title: string;
  description?: string;
  size?: "sm" | "md" | "lg";
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: "primary" | "danger";
  busy?: boolean;
  hideFooter?: boolean;
  onConfirm?: () => void;
  onClose: () => void;
  children?: ReactNode;
}

const DIALOG_SIZE_CLASSES = {
  sm: "max-w-md",
  md: "max-w-lg",
  lg: "max-w-2xl",
} as const;

export function Dialog({
  open,
  title,
  description,
  size = "sm",
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  confirmVariant = "primary",
  busy = false,
  hideFooter = false,
  onConfirm,
  onClose,
  children,
}: DialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);

  useFocusTrap(panelRef, open, {
    onEscape: onClose,
    escapeDisabled: busy,
  });

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`max-h-[90vh] w-full ${DIALOG_SIZE_CLASSES[size]} overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 focus:outline-none`}
      >
        <h2
          id={titleId}
          className="text-base font-medium text-[var(--text-primary)]"
        >
          {title}
        </h2>
        {description && (
          <p
            id={descriptionId}
            className="mt-2 text-sm text-[var(--text-secondary)]"
          >
            {description}
          </p>
        )}
        {children && <div className="mt-4">{children}</div>}
        {!hideFooter && (
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              {cancelLabel}
            </Button>
            {onConfirm && (
              <Button
                variant={confirmVariant}
                onClick={onConfirm}
                disabled={busy}
              >
                {busy ? "Working..." : confirmLabel}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
