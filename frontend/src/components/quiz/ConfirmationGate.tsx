"use client";

import Link from "next/link";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";

interface ConfirmationGateProps {
  title: string;
  description: string;
  confirmed: number;
  needed: number;
  unconfirmedCount: number;
  quizId: string;
  onUploadPapers?: () => void;
}

export function ConfirmationGate({
  title,
  description,
  confirmed,
  needed,
  unconfirmedCount,
  quizId,
  onUploadPapers,
}: ConfirmationGateProps) {
  return (
    <Card className="space-y-4">
      <div className="space-y-1">
        <h2>{title}</h2>
        <p className="text-sm text-[var(--text-secondary)]">
          {description}
        </p>
      </div>

      <div className="max-w-[360px] space-y-1.5">
        <p className="text-[0.8125rem] font-medium text-[var(--text-primary)] tabular-nums">
          {confirmed} of {needed} confirmed papers
        </p>
        <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
          <div
            className="h-full rounded-full bg-[var(--brand)] transition-[width]"
            style={{
              width: `${(Math.min(confirmed, needed) / needed) * 100}%`,
            }}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {unconfirmedCount > 0 && (
          <Link
            href={`/review?quiz_id=${quizId}`}
            className={buttonClasses({ variant: "primary" })}
          >
            Review {unconfirmedCount}{" "}
            {unconfirmedCount === 1 ? "paper" : "papers"}
          </Link>
        )}
        {onUploadPapers &&
          (unconfirmedCount === 0 || confirmed + unconfirmedCount < needed) && (
            <Button
              variant={unconfirmedCount > 0 ? "secondary" : "primary"}
              onClick={onUploadPapers}
            >
              Upload papers
            </Button>
          )}
      </div>
    </Card>
  );
}
