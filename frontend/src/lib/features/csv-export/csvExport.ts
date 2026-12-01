import { downloadBlob } from "../../adapters/browserDownload.ts";
import { slugifySegment } from "../../domain/rosterRules.ts";
import type { Paper, Quiz } from "../../domain/schema.ts";
import { resolveEffectiveChoice } from "../../domain/scoring.ts";

function escapeCsvCell(value: string | number): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  const str = String(value ?? "");
  const isPlainSignedNumber = /^-?\d+(?:\.\d+)?$/.test(str);
  const safe =
    !isPlainSignedNumber && /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvContent(
  headers: string[],
  rows: (string | number)[][],
): string {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  return `\ufeff${lines.join("\r\n")}`;
}

export function buildQuizGradesCsv(quiz: Quiz, papers: Paper[]): string {
  const qCount = quiz.answerKey.length;
  const headers = [
    "name",
    "student_id",
    "date",
    "class",
    "key_version",
    "score",
    "needs_review",
    ...Array.from({ length: qCount }, (_, i) => `q${i + 1}`),
  ];
  const rows = papers.map((paper) => {
    const roundedScore = Math.round(paper.score * 10) / 10;
    const scoreStr = roundedScore.toFixed(1);
    const answers = Array.from(
      { length: qCount },
      (_, idx) =>
        resolveEffectiveChoice(
          idx + 1,
          paper.answers,
          paper.flags,
          paper.corrections,
        ).choice,
    );
    return [
      paper.nameText || "",
      paper.studentIdText || "",
      paper.dateText || "",
      paper.classText || "",
      paper.keyVersion || "A",
      scoreStr,
      paper.needsReview ? "True" : "False",
      ...answers,
    ];
  });
  return buildCsvContent(headers, rows);
}

export function buildQuizGradesCsvBlob(quiz: Quiz, papers: Paper[]): Blob {
  return new Blob([buildQuizGradesCsv(quiz, papers)], {
    type: "text/csv;charset=utf-8;",
  });
}

export function slugifyFilename(name: string, fallback = "quiz"): string {
  return slugifySegment(name, fallback, 0);
}

export function downloadTableCsv(
  filename: string,
  headers: string[],
  rows: (string | number)[][],
): void {
  const csv = buildCsvContent(headers, rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  downloadBlob(blob, filename);
}
