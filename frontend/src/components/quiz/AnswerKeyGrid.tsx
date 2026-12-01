"use client";

import { useRef } from "react";
import { SlidersIcon } from "@/components/ui/Icons";
import { ANSWER_CHOICES, type QuestionRule } from "@/lib/domain/schema";
import { formatPointsValue } from "@/lib/domain/scoring";

const POINT_OPTIONS = [1, 2, 0] as const;

interface AnswerKeyGridProps {
  questionCount: number;
  entries: string[];
  points: number[];
  questionRules?: QuestionRule[];
  onChangeEntries: (nextEntries: string[]) => void;
  onChangePoints: (nextPoints: number[]) => void;
  onOpenDetail?: (questionIndex: number) => void;
  onOpenBulkPoints?: () => void;
}

function columnsForCount(questionCount: number): number[][] {
  const rowsPerCol =
    questionCount <= 20 ? Math.max(1, Math.ceil(questionCount / 2)) : 25;
  const cols: number[][] = [];
  for (let start = 0; start < questionCount; start += rowsPerCol) {
    const end = Math.min(start + rowsPerCol, questionCount);
    cols.push(Array.from({ length: end - start }, (_, i) => start + i));
  }
  return cols;
}

export function AnswerKeyGrid({
  questionCount,
  entries,
  points,
  questionRules,
  onChangeEntries,
  onChangePoints,
  onOpenDetail,
  onOpenBulkPoints,
}: AnswerKeyGridProps) {
  const columns = columnsForCount(questionCount);
  const firstBubbleRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function toggleChoice(index: number, choice: string) {
    const current = (entries[index] ?? "").split("+").filter(Boolean);
    const has = current.includes(choice);
    const nextChoices = has
      ? current.filter((c) => c !== choice)
      : [...current, choice];
    nextChoices.sort(
      (a, b) =>
        ANSWER_CHOICES.indexOf(a as (typeof ANSWER_CHOICES)[number]) -
        ANSWER_CHOICES.indexOf(b as (typeof ANSWER_CHOICES)[number]),
    );
    const next = Array.from({ length: questionCount }, (_, i) =>
      i === index ? nextChoices.join("+") : (entries[i] ?? ""),
    );
    onChangeEntries(next);
  }

  function setSingleChoice(index: number, choice: string) {
    const next = Array.from({ length: questionCount }, (_, i) =>
      i === index ? choice : (entries[i] ?? ""),
    );
    onChangeEntries(next);
  }

  function cyclePoint(index: number) {
    const curr = points[index] ?? 1;
    const pos = POINT_OPTIONS.indexOf(curr as (typeof POINT_OPTIONS)[number]);
    const nextVal = POINT_OPTIONS[(pos + 1) % POINT_OPTIONS.length];
    const next = Array.from({ length: questionCount }, (_, i) =>
      i === index ? nextVal : (points[i] ?? 1),
    );
    onChangePoints(next);
  }

  function handleRowKeyDown(e: React.KeyboardEvent<HTMLDivElement>, qIdx: number) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key.toUpperCase();
    if (ANSWER_CHOICES.includes(key as (typeof ANSWER_CHOICES)[number])) {
      e.preventDefault();
      if (e.shiftKey) {
        toggleChoice(qIdx, key);
      } else {
        setSingleChoice(qIdx, key);
        if (qIdx + 1 < questionCount) {
          firstBubbleRefs.current[qIdx + 1]?.focus();
        }
      }
      return;
    }
    if (e.key === "ArrowDown" && qIdx + 1 < questionCount) {
      e.preventDefault();
      firstBubbleRefs.current[qIdx + 1]?.focus();
    } else if (e.key === "ArrowUp" && qIdx > 0) {
      e.preventDefault();
      firstBubbleRefs.current[qIdx - 1]?.focus();
    }
  }

  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 sm:p-3.5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--text-secondary)]">
          Click bubbles or type A–E to fill and advance (Shift+A–E for A+B).
          Select any point button to cycle 1, 2, or 0 pts.
        </span>
        {onOpenBulkPoints && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenBulkPoints}
              className="min-h-8 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
            >
              Set all points
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-x-5 gap-y-4 overflow-x-auto">
        {columns.map((indices, colIdx) => (
          <div key={colIdx} className="min-w-0 space-y-1.5">
            {indices.map((qIdx) => {
              const selected = (entries[qIdx] ?? "").split("+").filter(Boolean);
              const pt = points[qIdx] ?? 1;
              const rule = questionRules?.[qIdx];
              const hasRule = Boolean(
                rule &&
                  ((rule.alternateAnswers?.length ?? 0) > 0 ||
                    rule.incorrectPoints !== undefined ||
                    (rule.tags?.length ?? 0) > 0),
              );
              const formattedPt = formatPointsValue(pt);
              return (
                <div
                  key={qIdx}
                  onKeyDown={(e) => handleRowKeyDown(e, qIdx)}
                  className="group flex items-center justify-between gap-1.5 rounded-lg px-1 py-1 hover:bg-[var(--bg-surface)]/80 sm:gap-2 sm:px-1.5"
                >
                  <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                    <span className="w-6 shrink-0 text-right font-mono text-xs font-semibold text-[var(--text-secondary)] tabular-nums sm:w-7">
                      Q{qIdx + 1}
                    </span>
                    <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
                      {ANSWER_CHOICES.map((choice, cIdx) => {
                        const active = selected.includes(choice);
                        return (
                          <button
                            key={choice}
                            ref={
                              cIdx === 0
                                ? (el) => {
                                    firstBubbleRefs.current[qIdx] = el;
                                  }
                                : undefined
                            }
                            type="button"
                            onClick={() => toggleChoice(qIdx, choice)}
                            aria-label={`Question ${qIdx + 1} choice ${choice}`}
                            aria-pressed={active}
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)] sm:h-8 sm:w-8 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 ${
                              active
                                ? "border-[var(--brand)] bg-[var(--brand)] text-white"
                                : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--brand)]"
                            }`}
                          >
                            {choice}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
                    <button
                      type="button"
                      onClick={() => cyclePoint(qIdx)}
                      aria-label={`Question ${qIdx + 1} point weight: ${formattedPt} point${pt === 1 ? "" : "s"}. Click to cycle.`}
                      title="Click to cycle point value (1, 2, 0)"
                      className={`min-h-8 min-w-9 shrink-0 cursor-pointer rounded-md border px-1.5 py-1 text-center font-mono text-[0.6875rem] font-semibold tabular-nums shadow-[0_1px_0_rgb(0_0_0/0.04)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)] sm:min-w-11 sm:px-2 [@media(pointer:coarse)]:min-h-10 ${
                        pt === 0
                          ? "border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--text-muted)]"
                          : pt > 1
                            ? "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-text)] hover:border-[var(--brand)]"
                            : pt < 1
                              ? "border-[var(--brand)]/35 bg-[var(--brand-subtle)] text-[var(--brand-text)] hover:border-[var(--brand)]"
                              : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--brand)] hover:bg-[var(--brand-subtle)]/50"
                      }`}
                    >
                      {formattedPt} pt
                    </button>
                    {onOpenDetail && (
                      <button
                        type="button"
                        onClick={() => onOpenDetail(qIdx)}
                        aria-label={`Question ${qIdx + 1} details, alternate answers, and tags`}
                        title="Question details, alternate answers, and tags"
                        className={`relative inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)] sm:h-8 sm:w-8 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 ${
                          hasRule
                            ? "border-[var(--brand)] bg-[var(--brand-subtle)] text-[var(--brand-text)] opacity-100"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] opacity-85 group-hover:opacity-100 group-focus-within:opacity-100 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] focus-visible:opacity-100"
                        }`}
                      >
                        <SlidersIcon />
                        {hasRule && (
                          <span
                            aria-hidden="true"
                            className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-[var(--brand)]"
                          />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
