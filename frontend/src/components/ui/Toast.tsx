"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type ToastTone = "success" | "error" | "info";

export interface ToastActionOptions {
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
  durationMs?: number;
}

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
  durationMs: number;
}

export type ToastPushFn = (
  message: string,
  tone?: ToastTone,
  options?: ToastActionOptions,
) => void;

interface ToastContextValue {
  push: ToastPushFn;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_CLASSES: Record<ToastTone, string> = {
  success:
    "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-text)]",
  error:
    "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-text)]",
  info: "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]",
};

interface TimerState {
  timerId: number | null;
  startedAt: number;
  remainingMs: number;
  hovered: boolean;
  focused: boolean;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(0);
  const timersRef = useRef<Map<number, TimerState>>(new Map());

  const dismiss = useCallback((id: number) => {
    const state = timersRef.current.get(id);
    if (state?.timerId !== null && state?.timerId !== undefined) {
      window.clearTimeout(state.timerId);
    }
    timersRef.current.delete(id);
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const syncTimer = useCallback(
    (id: number, patch: Partial<Pick<TimerState, "hovered" | "focused">>) => {
      const state = timersRef.current.get(id);
      if (!state) return;
      if (patch.hovered !== undefined) state.hovered = patch.hovered;
      if (patch.focused !== undefined) state.focused = patch.focused;

      if (state.hovered || state.focused) {
        if (state.timerId !== null) {
          window.clearTimeout(state.timerId);
          const elapsed = Date.now() - state.startedAt;
          state.remainingMs = Math.max(500, state.remainingMs - elapsed);
          state.timerId = null;
        }
      } else if (state.timerId === null) {
        state.startedAt = Date.now();
        state.timerId = window.setTimeout(() => dismiss(id), state.remainingMs);
      }
    },
    [dismiss],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((state) => {
        if (state.timerId !== null) window.clearTimeout(state.timerId);
      });
      timers.clear();
    };
  }, []);

  const push = useCallback(
    (
      message: string,
      tone: ToastTone = "info",
      options?: ToastActionOptions,
    ) => {
      nextIdRef.current += 1;
      const id = nextIdRef.current;
      const durationMs =
        options?.durationMs ??
        (tone === "error" ? 8000 : options?.actionLabel ? 6500 : 4000);
      setItems((prev) => [
        ...prev,
        {
          id,
          tone,
          message,
          actionLabel: options?.actionLabel,
          onAction: options?.onAction,
          durationMs,
        },
      ]);
      const timerId = window.setTimeout(() => dismiss(id), durationMs);
      timersRef.current.set(id, {
        timerId,
        startedAt: Date.now(),
        remainingMs: durationMs,
        hovered: false,
        focused: false,
      });
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col gap-2 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-full sm:max-w-sm"
      >
        {items.map((item) => (
          <div
            key={item.id}
            role={item.tone === "error" ? "alert" : "status"}
            onMouseEnter={() => syncTimer(item.id, { hovered: true })}
            onMouseLeave={() => syncTimer(item.id, { hovered: false })}
            onFocus={() => syncTimer(item.id, { focused: true })}
            onBlur={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) {
                return;
              }
              syncTimer(item.id, { focused: false });
            }}
            className={`pointer-events-auto flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-sm shadow-sm ${TONE_CLASSES[item.tone]}`}
          >
            <span>{item.message}</span>
            <div className="flex shrink-0 items-center gap-2">
              {item.actionLabel && item.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    const fn = item.onAction;
                    dismiss(item.id);
                    if (fn) void fn();
                  }}
                  className="rounded-md border border-current/25 bg-black/5 px-2.5 py-1 text-xs font-semibold underline-offset-2 hover:bg-black/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
                >
                  {item.actionLabel}
                </button>
              )}
              <button
                type="button"
                onClick={() => dismiss(item.id)}
                aria-label="Dismiss notification"
                className="rounded px-1.5 py-1 text-xs font-medium opacity-80 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
              >
                Dismiss
              </button>
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within ToastProvider");
  }
  return ctx;
}
