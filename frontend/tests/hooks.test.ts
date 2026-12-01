import assert from "node:assert/strict";
import test from "node:test";
import { attachFocusTrap } from "../src/hooks/useFocusTrap.ts";
import type { Paper, ReviewQueueItem } from "../src/lib/domain/schema.ts";
import { createUploadBatchRunner } from "../src/lib/features/grading/uploadBatchRunner.ts";
import { applyReviewQueueUpdate } from "../src/lib/features/review-queue/reviewRules.ts";

interface FakeFocusNode {
  id: string;
  isConnected: boolean;
  offsetParent: object | null;
  focusCount: number;
  focus: () => void;
  getClientRects: () => Array<object>;
  contains: (node: unknown) => boolean;
  querySelectorAll: () => FakeFocusNode[];
  querySelector: () => FakeFocusNode | null;
}

function createFakeDom() {
  const doc = { activeElement: null as FakeFocusNode | null };
  const listeners = new Set<(e: KeyboardEvent) => void>();
  const win = {
    addEventListener(_type: string, fn: EventListenerOrEventListenerObject) {
      if (typeof fn === "function") listeners.add(fn as (e: KeyboardEvent) => void);
    },
    removeEventListener(_type: string, fn: EventListenerOrEventListenerObject) {
      if (typeof fn === "function") listeners.delete(fn as (e: KeyboardEvent) => void);
    },
  };

  function makeButton(id: string): FakeFocusNode {
    const node: FakeFocusNode = {
      id,
      isConnected: true,
      offsetParent: {},
      focusCount: 0,
      focus() {
        node.focusCount += 1;
        doc.activeElement = node;
      },
      getClientRects: () => [{}],
      contains: (other) => other === node,
      querySelectorAll: () => [],
      querySelector: () => null,
    };
    return node;
  }

  function makeContainer(id: string, children: FakeFocusNode[]): FakeFocusNode {
    const container: FakeFocusNode = {
      id,
      isConnected: true,
      offsetParent: {},
      focusCount: 0,
      focus() {
        container.focusCount += 1;
        doc.activeElement = container;
      },
      getClientRects: () => [{}],
      contains: (other) =>
        other === container || children.some((child) => child === other),
      querySelectorAll: () => children,
      querySelector: () => null,
    };
    return container;
  }

  function dispatchKey(key: string, shiftKey = false) {
    let prevented = false;
    const event = {
      key,
      shiftKey,
      preventDefault() {
        prevented = true;
      },
    } as unknown as KeyboardEvent;
    for (const fn of [...listeners]) {
      fn(event);
    }
    return prevented;
  }

  return { doc, win, makeButton, makeContainer, dispatchKey };
}

test("attachFocusTrap stacks traps so top dialog owns Tab and Escape without deadlocking lower trap", () => {
  const { doc, win, makeButton, makeContainer, dispatchKey } = createFakeDom();
  const trigger = makeButton("trigger");
  trigger.focus();

  const drawerBtn1 = makeButton("drawer-1");
  const drawerBtn2 = makeButton("drawer-2");
  const drawer = makeContainer("drawer", [drawerBtn1, drawerBtn2]);

  const dialogCancel = makeButton("dialog-cancel");
  const dialogConfirm = makeButton("dialog-confirm");
  const dialog = makeContainer("dialog", [dialogCancel, dialogConfirm]);

  let drawerEscapes = 0;
  let dialogEscapes = 0;
  let dialogBusy = true;

  const cleanupDrawer = attachFocusTrap(drawer as unknown as HTMLElement, {
    getOnEscape: () => () => {
      drawerEscapes += 1;
    },
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });
  assert.equal(doc.activeElement?.id, "drawer-1");

  const cleanupDialog = attachFocusTrap(dialog as unknown as HTMLElement, {
    getOnEscape: () => () => {
      dialogEscapes += 1;
    },
    isEscapeDisabled: () => dialogBusy,
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });
  assert.equal(doc.activeElement?.id, "dialog-cancel");

  // Pressing Tab from first button in dialog does NOT get hijacked by the lower drawer trap
  const tabPreventedFromFirst = dispatchKey("Tab");
  assert.equal(tabPreventedFromFirst, false);
  assert.equal(doc.activeElement?.id, "dialog-cancel");

  // Moving to last button and pressing Tab wraps inside the dialog
  dialogConfirm.focus();
  const tabWrapped = dispatchKey("Tab");
  assert.equal(tabWrapped, true);
  assert.equal(doc.activeElement?.id, "dialog-cancel");

  // Shift+Tab from first button wraps to last button in dialog
  const shiftWrapped = dispatchKey("Tab", true);
  assert.equal(shiftWrapped, true);
  assert.equal(doc.activeElement?.id, "dialog-confirm");

  // While dialog is busy (escapeDisabled=true), Escape must NOT leak to drawer
  dispatchKey("Escape");
  assert.equal(dialogEscapes, 0);
  assert.equal(drawerEscapes, 0);

  // Once not busy, Escape fires only on the top dialog
  dialogBusy = false;
  dispatchKey("Escape");
  assert.equal(dialogEscapes, 1);
  assert.equal(drawerEscapes, 0);

  // Closing dialog restores focus to drawer and gives drawer back Escape/Tab ownership
  cleanupDialog();
  assert.equal(doc.activeElement?.id, "drawer-1");
  dispatchKey("Escape");
  assert.equal(drawerEscapes, 1);

  cleanupDrawer();
  assert.equal(doc.activeElement?.id, "trigger");
});

test("createUploadBatchRunner enforces concurrency, deduplicates retries, cancels queued jobs, and stops on unmount", async () => {
  const resolvers = new Map<string, (ok: boolean) => void>();
  const started: string[] = [];
  const batchDoneCalls: Array<{ hadSuccess: boolean; stopped: boolean }> = [];
  let batchStarts = 0;

  const runner = createUploadBatchRunner<string>({
    concurrency: 2,
    onBatchStart: () => {
      batchStarts += 1;
    },
    runJob: (job) => {
      started.push(job.localId);
      return new Promise<boolean>((resolve) => {
        resolvers.set(job.localId, resolve);
      });
    },
    onBatchDone: (hadSuccess, stopped) => {
      batchDoneCalls.push({ hadSuccess, stopped });
    },
  });

  runner.enqueue([
    { localId: "j1", payload: "a.jpg" },
    { localId: "j2", payload: "b.jpg" },
    { localId: "j3", payload: "c.jpg" },
    { localId: "j4", payload: "d.jpg" },
  ]);

  assert.equal(batchStarts, 1);
  assert.deepEqual(started, ["j1", "j2"]);
  assert.equal(runner.getActiveCount(), 2);
  assert.equal(runner.getPendingCount(), 2);

  // Double-clicking Retry on an already-queued or in-flight job must be ignored
  assert.equal(runner.enqueueIfAbsent({ localId: "j1", payload: "a.jpg" }), false);
  assert.equal(runner.enqueueIfAbsent({ localId: "j3", payload: "c.jpg" }), false);

  // Cancel remaining queued jobs (j3, j4)
  assert.deepEqual(runner.cancelPending(), ["j3", "j4"]);
  assert.equal(runner.getPendingCount(), 0);

  // Finish j1 (fail) and j2 (success)
  resolvers.get("j1")?.(false);
  resolvers.get("j2")?.(true);
  await new Promise((r) => setTimeout(r, 0));

  assert.deepEqual(started, ["j1", "j2"]);
  assert.deepEqual(batchDoneCalls, [{ hadSuccess: true, stopped: false }]);

  // Enqueue retry for j1 + extra job j5, then stop() simulating unmount
  assert.equal(runner.enqueueIfAbsent({ localId: "j1", payload: "a.jpg" }), true);
  runner.enqueue([{ localId: "j5", payload: "e.jpg" }, { localId: "j6", payload: "f.jpg" }]);
  assert.deepEqual(started, ["j1", "j2", "j1", "j5"]);
  runner.stop();
  assert.equal(runner.getPendingCount(), 0);

  // Completing in-flight jobs after stop() does NOT start j6 and reports stopped=true
  resolvers.get("j1")?.(true);
  resolvers.get("j5")?.(false);
  await new Promise((r) => setTimeout(r, 0));

  assert.deepEqual(started, ["j1", "j2", "j1", "j5"]);
  assert.deepEqual(batchDoneCalls[1], { hadSuccess: true, stopped: true });
});

function makeQueueItem(id: string, overrides?: Partial<ReviewQueueItem>): ReviewQueueItem {
  return {
    id,
    quizId: "q1",
    quizName: "Quiz 1",
    status: "done",
    studentId: null,
    nameText: `Student ${id}`,
    dateText: "2026-01-01",
    classText: "10-A",
    studentIdText: id,
    answers: ["A", "B"],
    flags: { "1": "ambiguous" },
    confidence: [0.4, 0.95],
    corrections: {},
    score: 50,
    earnedPoints: 1,
    totalPoints: 2,
    needsReview: true,
    keyVersion: "A",
    keyVersionFlagged: false,
    availableKeyVersions: ["A", "B"],
    answerKey: ["A", "B"],
    points: [1, 1],
    createdAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

test("applyReviewQueueUpdate advances on completion and stays in place when review remains needed", () => {
  const q1 = makeQueueItem("p1");
  const q2 = makeQueueItem("p2");

  // Case 1: Blank/flagged paper still needs key-version review -> stays in place, no slide
  const stillNeedsReview: Paper = {
    ...q1,
    corrections: { 1: "A" },
    keyVersionFlagged: true,
    needsReview: true,
    score: 100,
  };
  const stayed = applyReviewQueueUpdate([q1, q2], 0, stillNeedsReview);
  assert.equal(stayed.remainingQueue.length, 2);
  assert.equal(stayed.nextTarget?.id, "p1");
  assert.equal(stayed.slideDir, "");
  assert.equal(stayed.remainingQueue[0].earnedPoints, 2);

  // Case 2: Paper finishes review -> removed, advances to p2 with slideDir "next"
  const finished: Paper = {
    ...q1,
    corrections: { 1: "A" },
    needsReview: false,
    score: 100,
  };
  const advanced = applyReviewQueueUpdate([q1, q2], 0, finished);
  assert.deepEqual(
    advanced.remainingQueue.map((item) => item.id),
    ["p2"],
  );
  assert.equal(advanced.nextTarget?.id, "p2");
  assert.equal(advanced.slideDir, "next");

  // Case 3: Finishing the last paper in queue clears selection cleanly
  const doneAll = applyReviewQueueUpdate([q2], 0, { ...q2, needsReview: false });
  assert.equal(doneAll.remainingQueue.length, 0);
  assert.equal(doneAll.nextTarget, null);
  assert.equal(doneAll.slideDir, "next");
});
