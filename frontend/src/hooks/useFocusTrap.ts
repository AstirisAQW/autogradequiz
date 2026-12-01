import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

const activeTraps: HTMLElement[] = [];

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (el) => el.offsetParent !== null || el.getClientRects().length > 0,
  );
}

export interface FocusTrapSessionOptions {
  getOnEscape?: () => (() => void) | undefined;
  isEscapeDisabled?: () => boolean;
  doc?: Pick<Document, "activeElement">;
  win?: Pick<Window, "addEventListener" | "removeEventListener">;
}

export function attachFocusTrap(
  container: HTMLElement,
  options: FocusTrapSessionOptions = {},
): () => void {
  const doc = options.doc ?? document;
  const win = options.win ?? window;

  activeTraps.push(container);
  const previouslyFocused = doc.activeElement as HTMLElement | null;

  if (!container.contains(previouslyFocused)) {
    const focusables = getFocusableElements(container);
    const autoFocused = container.querySelector<HTMLElement>("[autofocus]");
    const firstTarget = autoFocused ?? focusables[0] ?? container;
    firstTarget.focus();
  }

  function onKeyDown(e: KeyboardEvent) {
    if (activeTraps[activeTraps.length - 1] !== container) return;

    if (e.key === "Escape") {
      const onEscape = options.getOnEscape?.();
      if (!options.isEscapeDisabled?.() && onEscape) {
        e.preventDefault();
        onEscape();
      }
      return;
    }
    if (e.key !== "Tab") return;

    const focusables = getFocusableElements(container);
    if (focusables.length === 0) {
      e.preventDefault();
      container.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const current = doc.activeElement as HTMLElement | null;
    if (e.shiftKey) {
      if (!current || current === first || !container.contains(current)) {
        e.preventDefault();
        last.focus();
      }
    } else if (!current || current === last || !container.contains(current)) {
      e.preventDefault();
      first.focus();
    }
  }

  win.addEventListener("keydown", onKeyDown);
  return () => {
    win.removeEventListener("keydown", onKeyDown);
    const idx = activeTraps.lastIndexOf(container);
    if (idx !== -1) activeTraps.splice(idx, 1);
    if (previouslyFocused && previouslyFocused.isConnected) {
      previouslyFocused.focus();
    }
  };
}

export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
  options?: {
    onEscape?: () => void;
    escapeDisabled?: boolean;
  },
) {
  const onEscapeRef = useRef(options?.onEscape);
  const escapeDisabledRef = useRef(Boolean(options?.escapeDisabled));

  useEffect(() => {
    onEscapeRef.current = options?.onEscape;
    escapeDisabledRef.current = Boolean(options?.escapeDisabled);
  }, [options?.onEscape, options?.escapeDisabled]);

  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;
    return attachFocusTrap(container, {
      getOnEscape: () => onEscapeRef.current,
      isEscapeDisabled: () => escapeDisabledRef.current,
    });
  }, [active, containerRef]);
}
