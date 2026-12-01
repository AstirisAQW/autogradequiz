import assert from "node:assert/strict";
import test from "node:test";
import type { Paper, Quiz } from "../src/lib/domain/schema.ts";
import {
  buildCsvContent,
  buildQuizGradesCsv,
  slugifyFilename,
} from "../src/lib/features/csv-export/csvExport.ts";

test("buildCsvContent prepends UTF-8 BOM and uses CRLF line endings", () => {
  const csv = buildCsvContent(["Name", "Score"], [["Ada", 20]]);
  assert.ok(csv.startsWith("\ufeffName,Score\r\nAda,20"));
});

test("buildCsvContent quotes commas, quotes, and newlines", () => {
  const csv = buildCsvContent(
    ["Tag", "Note"],
    [['Topic "A", Unit 1', "Line 1\nLine 2"]],
  );
  assert.equal(
    csv,
    '\ufeffTag,Note\r\n"Topic ""A"", Unit 1","Line 1\nLine 2"',
  );
});

test("buildCsvContent neutralizes spreadsheet formula prefixes", () => {
  const csv = buildCsvContent(
    ["A", "B", "C", "D", "E", "F"],
    [["=SUM(A1)", "+Addition", "-Negative", "@mention", "\tTab", "\rCR"]],
  );
  assert.equal(
    csv,
    '\ufeffA,B,C,D,E,F\r\n\'=SUM(A1),\'+Addition,\'-Negative,\'@mention,\'\tTab,"\'\rCR"',
  );
});

test("buildQuizGradesCsv exports effective answers with corrections and formula safety", () => {
  const quiz: Quiz = {
    id: "q1",
    name: "Unit 1",
    templateId: "20q_a4",
    answerKey: ["A", "B"],
    createdAt: "2026-12-01T00:00:00Z",
  };
  const papers: Paper[] = [
    {
      id: "p1",
      quizId: "q1",
      status: "done",
      answers: ["A", "C"],
      flags: { "2": "ambiguous" },
      confidence: [0.95, 0.4],
      keyVersion: "B",
      nameText: "Lovelace, Ada",
      studentIdText: "10021",
      dateText: "2026-12-01",
      classText: "10-Rizal",
      studentId: "s1",
      corrections: { 2: "B" },
      score: 100,
      needsReview: false,
      createdAt: "2026-12-01T00:00:00Z",
    },
  ];
  const csv = buildQuizGradesCsv(quiz, papers);
  assert.equal(
    csv,
    '\ufeffname,student_id,date,class,key_version,score,needs_review,q1,q2\r\n"Lovelace, Ada",10021,2026-12-01,10-Rizal,B,100.0,False,A,B',
  );
});

test("buildQuizGradesCsv exports blank for unresolved flagged questions and rounds score to 1 decimal", () => {
  const quiz: Quiz = {
    id: "q2",
    name: "Unit 2",
    templateId: "20q_a4",
    answerKey: ["A", "B", "C"],
    createdAt: "2026-12-01T00:00:00Z",
  };
  const papers: Paper[] = [
    {
      id: "p2",
      quizId: "q2",
      status: "done",
      answers: ["A", "B", "C"],
      flags: { "2": "ambiguous" },
      confidence: [0.95, 0.35, 0.92],
      keyVersion: "A",
      nameText: "Noether, Emmy",
      studentIdText: "10022",
      dateText: "2026-12-01",
      classText: "10-Rizal",
      studentId: null,
      corrections: {},
      score: 66.66666666666666,
      needsReview: true,
      createdAt: "2026-12-01T00:00:00Z",
    },
  ];
  const csv = buildQuizGradesCsv(quiz, papers);
  assert.equal(
    csv,
    '\ufeffname,student_id,date,class,key_version,score,needs_review,q1,q2,q3\r\n"Noether, Emmy",10022,2026-12-01,10-Rizal,A,66.7,True,A,,C',
  );
});

test("buildCsvContent preserves negative numbers without apostrophe prefix", () => {
  const csv = buildCsvContent(
    ["Score", "Disc", "TextNeg"],
    [[-25.5, "-0.33", "-Negative"]],
  );
  assert.equal(csv, "\ufeffScore,Disc,TextNeg\r\n-25.5,-0.33,'-Negative");
});

test("slugifyFilename normalizes spaces, punctuation, and trims edge hyphens", () => {
  assert.equal(slugifyFilename("Unit 1: Algebra!"), "unit-1-algebra");
  assert.equal(slugifyFilename("  --Quiz #2--  "), "quiz-2");
  assert.equal(slugifyFilename("Unit 1!"), "unit-1");
  assert.equal(slugifyFilename("!!!"), "quiz");
  assert.equal(slugifyFilename("", "report"), "report");
});
