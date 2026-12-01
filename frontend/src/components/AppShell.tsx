"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { FolderGate } from "@/components/FolderGate";
import { FolderSwitcher } from "@/components/FolderSwitcher";
import { Button } from "@/components/ui/Button";
import {
  DocumentIcon,
  MenuIcon,
  ReviewCheckIcon,
  StudentIcon,
  UsersIcon,
  WarningIcon,
} from "@/components/ui/Icons";
import { getHealth, templatePdfUrl } from "@/lib/adapters/readerClient";
import type { FolderSummary } from "@/lib/domain/schema";
import { workspaceStore } from "@/lib/features/workspace";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [healthy, setHealthy] = useState<boolean | null>(null);
  const [workspaceSummary, setWorkspaceSummary] =
    useState<FolderSummary | null>(() => workspaceStore.getSummary());
  const [sessionVersion, setSessionVersion] = useState<number>(() =>
    workspaceStore.getSessionVersion(),
  );
  const [mobileOpen, setMobileOpen] = useState(false);

  const checkHealth = useCallback(() => {
    getHealth()
      .then((res) => setHealthy(res.status === "ok"))
      .catch(() => setHealthy(false));
  }, []);

  const syncWorkspaceState = useCallback(() => {
    setWorkspaceSummary(workspaceStore.getSummary());
    setSessionVersion(workspaceStore.getSessionVersion());
  }, []);

  useEffect(() => {
    queueMicrotask(() => setMobileOpen(false));
  }, [pathname]);

  useEffect(() => {
    checkHealth();
    const id = window.setInterval(() => {
      if (!document.hidden && navigator.onLine) {
        checkHealth();
      }
    }, 30_000);
    function onVisibleOrOnline() {
      if (!document.hidden && navigator.onLine) {
        checkHealth();
      }
    }
    document.addEventListener("visibilitychange", onVisibleOrOnline);
    window.addEventListener("online", onVisibleOrOnline);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibleOrOnline);
      window.removeEventListener("online", onVisibleOrOnline);
    };
  }, [checkHealth]);

  useEffect(() => {
    return workspaceStore.subscribe(syncWorkspaceState);
  }, [syncWorkspaceState]);

  const isDirty = Boolean(workspaceSummary?.isDirty);

  useEffect(() => {
    if (!isDirty) return;
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const offlineBanner =
    healthy === false ? (
      <div
        role="alert"
        className="border-b border-amber-700/25 bg-[var(--warning-bg)] px-5 py-2.5 text-[0.8125rem] text-[var(--warning-text)] lg:px-12"
      >
        <div className="mx-auto flex w-full max-w-[1160px] flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-medium">
            <WarningIcon />
            <span>
              Optical reader offline. You can inspect, edit, and export your
              workspace, but scanning new sheets is paused.
            </span>
          </div>
          <Button variant="secondary" size="sm" onClick={checkHealth}>
            Reconnect
          </Button>
        </div>
      </div>
    ) : null;

  if (!workspaceSummary) {
    return (
      <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
        {offlineBanner}
        <main className="mx-auto w-full max-w-[920px] px-5 py-9">
          <FolderGate onWorkspaceReady={syncWorkspaceState} />
        </main>
      </div>
    );
  }

  const activeName = workspaceSummary.name;
  const reviewCount = workspaceSummary.needsReviewCount;

  const navItems = [
    {
      href: "/",
      label: "Quizzes",
      icon: <DocumentIcon />,
      active: pathname === "/" || pathname.startsWith("/quizzes/"),
      badge: 0,
    },
    {
      href: "/classes",
      label: "Classes",
      icon: <UsersIcon />,
      active: pathname.startsWith("/classes"),
      badge: 0,
    },
    {
      href: "/students",
      label: "Students",
      icon: <StudentIcon />,
      active: pathname.startsWith("/students"),
      badge: 0,
    },
    {
      href: "/review",
      label: "Review papers",
      icon: <ReviewCheckIcon />,
      active: pathname.startsWith("/review"),
      badge: reviewCount,
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)] lg:grid lg:grid-cols-[240px_minmax(0,1fr)]">
      {mobileOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
        />
      )}

      <aside
        aria-label="Primary navigation"
        className={`fixed inset-y-0 left-0 z-40 w-[256px] bg-[var(--sidebar-bg)] text-white transition-transform duration-150 lg:static lg:w-auto lg:translate-x-0 ${
          mobileOpen ? "translate-x-0 shadow-xl" : "-translate-x-full"
        }`}
      >
        <div className="sticky top-0 flex h-screen flex-col gap-4 overflow-y-auto overflow-x-hidden px-3 py-4">
          <div className="px-1 py-1">
            <Link
              href="/"
              onClick={() => setMobileOpen(false)}
              className="flex items-center gap-2 rounded-lg font-[family-name:var(--font-heading)] text-base font-bold tracking-tight text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <span className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-lg bg-white/15 text-[0.8125rem] font-bold">
                A
              </span>
              <span className="truncate">AutoGradeQuiz</span>
            </Link>
          </div>

          <FolderSwitcher
            summary={workspaceSummary}
            onWorkspaceUpdated={syncWorkspaceState}
          />

          <nav className="flex flex-1 flex-col gap-1">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                aria-current={item.active ? "page" : undefined}
                className={`flex min-h-[40px] items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                  item.active
                    ? "bg-[var(--sidebar-active)] font-semibold text-white"
                    : "font-medium text-white/85 hover:bg-[var(--sidebar-hover)] hover:text-white"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="inline-flex shrink-0">{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge > 0 && (
                  <span
                    aria-label={`${item.badge} ${item.badge === 1 ? "paper needs" : "papers need"} review`}
                    className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[var(--gold)] px-1.5 text-[0.6875rem] font-bold text-zinc-900 tabular-nums"
                  >
                    {item.badge}
                  </span>
                )}
              </Link>
            ))}
          </nav>

          <div className="border-t border-white/10 pt-3">
            <p className="px-2 text-[0.6875rem] font-medium tracking-wider text-white/65 uppercase">
              Blank A4 sheets (PDF)
            </p>
            <div className="mt-2 grid grid-cols-3 gap-1.5 px-1">
              {(
                [
                  ["20Q", "20q_a4"],
                  ["50Q", "50q_a4"],
                  ["100Q", "100q_a4"],
                ] as const
              ).map(([label, tid]) => (
                <a
                  key={tid}
                  href={templatePdfUrl(tid)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-8 items-center justify-center rounded-lg border border-white/15 bg-white/10 px-2 py-1 text-xs font-medium text-white transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  {label}
                </a>
              ))}
            </div>
          </div>
        </div>
      </aside>

      <div className="min-w-0">
        <div className="sticky top-0 z-20 flex items-center gap-3 bg-[var(--sidebar-bg)] px-4 py-2.5 text-white lg:hidden">
          <button
            type="button"
            aria-label="Open navigation menu"
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((v) => !v)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-white/15 text-white hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <MenuIcon />
          </button>
          <span className="truncate font-semibold">{activeName}</span>
          {isDirty && (
            <span className="ml-auto rounded-full bg-[var(--gold)] px-2 py-0.5 text-[0.6875rem] font-semibold text-zinc-900">
              Unsaved
            </span>
          )}
        </div>

        {offlineBanner}

        <main
          key={sessionVersion}
          className={`mx-auto w-full ${
            pathname.startsWith("/review")
              ? "max-w-[1200px]"
              : "max-w-[980px]"
          } px-5 py-7 lg:px-10 lg:py-8`}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
