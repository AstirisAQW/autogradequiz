import { useEffect, useState } from "react";

export interface UseDirtyKeyNavigationGuardParams<TTab extends string> {
  isBlocked: boolean;
  onDiscardCleared: () => void;
  onNavigateHref: (href: string) => void;
  onSwitchTab: (tab: TTab) => void;
  onTriggerUpload: () => void;
}

export function useDirtyKeyNavigationGuard<TTab extends string>({
  isBlocked,
  onDiscardCleared,
  onNavigateHref,
  onSwitchTab,
  onTriggerUpload,
}: UseDirtyKeyNavigationGuardParams<TTab>) {
  const [pendingTab, setPendingTab] = useState<TTab | null>(null);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(
    null,
  );
  const [pendingUploadAfterDiscard, setPendingUploadAfterDiscard] =
    useState(false);

  useEffect(() => {
    if (!isBlocked) return;

    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }

    function onDocumentClick(e: MouseEvent) {
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      const anchor = (e.target as HTMLElement | null)?.closest("a[href]");
      if (!anchor) return;
      if (
        anchor.getAttribute("target") === "_blank" ||
        anchor.hasAttribute("download")
      ) {
        return;
      }
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin) return;
      const nextPath = `${url.pathname}${url.search}${url.hash}`;
      const currPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextPath === currPath) return;
      e.preventDefault();
      e.stopPropagation();
      setPendingHref(nextPath);
    }

    function onBeforeNavigate(e: Event) {
      const custom = e as CustomEvent<{ proceed?: () => void }>;
      if (typeof custom.detail?.proceed === "function") {
        e.preventDefault();
        const proceed = custom.detail.proceed;
        setPendingAction(() => proceed);
      }
    }

    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("agq:before-navigate", onBeforeNavigate);
    document.addEventListener("click", onDocumentClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("agq:before-navigate", onBeforeNavigate);
      document.removeEventListener("click", onDocumentClick, true);
    };
  }, [isBlocked]);

  function promptTabSwitch(nextTab: TTab, uploadAfterDiscard = false) {
    setPendingTab(nextTab);
    setPendingUploadAfterDiscard(uploadAfterDiscard);
  }

  function confirmDiscard() {
    const targetTab = pendingTab;
    const targetHref = pendingHref;
    const targetAction = pendingAction;
    const shouldUpload = pendingUploadAfterDiscard;
    setPendingTab(null);
    setPendingHref(null);
    setPendingAction(null);
    setPendingUploadAfterDiscard(false);
    onDiscardCleared();
    if (targetAction) {
      targetAction();
      return;
    }
    if (targetHref) {
      onNavigateHref(targetHref);
      return;
    }
    if (targetTab) onSwitchTab(targetTab);
    if (shouldUpload) onTriggerUpload();
  }

  function cancelDiscard() {
    setPendingTab(null);
    setPendingHref(null);
    setPendingAction(null);
    setPendingUploadAfterDiscard(false);
  }

  return {
    dialogOpen:
      pendingTab !== null || pendingHref !== null || pendingAction !== null,
    promptTabSwitch,
    confirmDiscard,
    cancelDiscard,
  };
}
