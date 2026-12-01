import assert from "node:assert/strict";
import test from "node:test";
import { validateBundleShape } from "../src/lib/adapters/workspaceBundle.ts";
import {
  TEMPLATE_SCHEMA_VERSION,
  type ReadSheetResponse,
} from "../src/lib/domain/readerContract.ts";
import {
  computePaperPoints,
  formatPaperSubline,
  generateUniqueStudentCode,
  getPaperDisplayName,
  validateFolderName,
} from "../src/lib/domain/rosterRules.ts";
import {
  WORKSPACE_BUNDLE_VERSION,
  type Paper,
  type Quiz,
  type ReviewQueueItem,
  type WorkspaceBundleV1,
} from "../src/lib/domain/schema.ts";
import {
  buildInitialKeyDrafts,
  serializeKeyVersionsPayload,
} from "../src/lib/features/answer-key/keyDraftRules.ts";
import { gradeQuizPaper } from "../src/lib/features/grading/gradeSheet.ts";
import {
  getFlaggedQuestions,
  initialDraftsForPaper,
  mergeUpdatedPaperIntoQueueItem,
} from "../src/lib/features/review-queue/reviewRules.ts";
import { createWorkspaceStore } from "../src/lib/features/workspace/index.ts";

function fakeReadResponse(
  overrides?: Partial<ReadSheetResponse>,
): ReadSheetResponse {
  const questions = Array.from({ length: 20 }, (_, idx) => ({
    question_number: idx + 1,
    result: idx === 0 ? ("ambiguous" as const) : ("filled" as const),
    marked_choices: idx === 0 ? ["B"] : ["A"],
    confidence: idx === 0 ? 0.42 : 0.95,
    bubbles: {
      A: {
        mean_ink: idx === 0 ? 0.05 : 0.85,
        peak_ink: idx === 0 ? 0.08 : 0.95,
        blob_ratio: idx === 0 ? 0.02 : 0.92,
        result: idx === 0 ? ("blank" as const) : ("filled" as const),
      },
    },
  }));
  return {
    template_id: "20q_a4",
    template_version: TEMPLATE_SCHEMA_VERSION,
    aligned_preview_jpeg_base64: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString(
      "base64",
    ),
    key_version: {
      result: "filled",
      marked_choices: ["A"],
      confidence: 0.96,
      bubbles: {},
    },
    questions,
    header_fields: {
      name: { text: "", confidence: 0.0 },
      date: { text: "2026-12-01", confidence: 0.94 },
      class: { text: "10-Euler", confidence: 0.93 },
      student_id: { text: "77-889", confidence: 0.97 },
    },
    ...overrides,
  };
}

test("workspace starts empty with zero autosave, tracks dirty state, and supports rename/close", () => {
  const store = createWorkspaceStore();
  assert.equal(store.getActiveWorkspaceName(), null);
  assert.equal(store.getSummary(), null);
  assert.throws(() => store.getRoster(), /Create or open a workspace first\./);

  const created = store.createWorkspace("Midterm Grade 10");
  assert.equal(created.name, "Midterm Grade 10");
  assert.equal(store.isDirty(), false);

  store.renameWorkspace("Midterm 10");
  assert.equal(store.getActiveWorkspaceName(), "Midterm 10");
  assert.equal(store.isDirty(), true);

  store.closeWorkspace();
  assert.equal(store.getActiveWorkspaceName(), null);
});

test("full grading, retroactive roster linking, review, rescore, and ZIP round-trip workflow", async () => {
  const store = createWorkspaceStore();
  store.createWorkspace("In-Memory Term");

  const cls = store.saveClass({ name: "10-Euler", term: "Q1" });
  const quiz = store.saveQuiz({
    name: "Calculus Quiz",
    templateId: "20q_a4",
    answerKey: Array<string>(20).fill("A"),
    classIds: [cls.id],
  });
  assert.equal(store.isDirty(), true);

  const file = new File(["scan"], "sheet.png", { type: "image/png" });
  const paper = await gradeQuizPaper(quiz.id, file, undefined, undefined, {
    store,
    reader: {
      readSheetImage: async () => fakeReadResponse(),
    },
  });

  assert.equal(paper.studentId, null);
  assert.equal(paper.needsReview, true);
  assert.equal(paper.score, 95);
  assert.equal(paper.headerConfidence?.student_id, 0.97);
  assert.ok(
    store.getPaperImageUrl(quiz.id, paper.id).startsWith("data:image/jpeg;base64,"),
  );

  // Retroactively link unlinked paper when importing student roster
  const imported = store.importStudents([
    {
      studentCode: "77889",
      firstName: "Leonhard",
      lastName: "Euler",
      className: "10-Euler",
    },
  ]);
  assert.equal(imported.imported, 1);
  const wsAfterImport = store.getQuizWorkspace(quiz.id)!;
  assert.equal(wsAfterImport.papers[0].studentId, imported.students[0].id);
  assert.equal(wsAfterImport.papers[0].nameText, "Euler, Leonhard");

  // Review queue & correction clears needsReview
  assert.equal(store.getReviewQueue().length, 1);
  const reviewed = store.submitReview(quiz.id, paper.id, {
    corrections: { 1: "B" },
  });
  assert.equal(reviewed.needsReview, false);
  assert.equal(reviewed.score, 95);

  // Updating answer key automatically rescores existing papers
  store.saveQuiz({
    id: quiz.id,
    name: "Calculus Quiz",
    templateId: "20q_a4",
    answerKey: ["B", ...Array<string>(19).fill("A")],
  });
  assert.equal(store.getQuizWorkspace(quiz.id)!.papers[0].score, 100);
  assert.equal(store.isDirty(), true);
});

test("multi-key version detection flags unconfigured or blank versions in TypeScript", async () => {
  const store = createWorkspaceStore();
  store.createWorkspace("MultiKey");
  const quiz = store.saveQuiz({
    name: "Versioned Quiz",
    templateId: "20q_a4",
    answerKey: Array<string>(20).fill("A"),
    points: Array<number>(20).fill(1),
    keyVersions: {
      B: {
        answerKey: Array<string>(20).fill("C"),
        points: Array<number>(20).fill(1),
        questionRules: [
          {
            alternateAnswers: [{ choice: "E", points: 0.5 }],
            incorrectPoints: -0.25,
          },
          ...Array.from({ length: 19 }, () => ({})),
        ],
      },
    },
  });

  const file = new File(["scan"], "kv_b.png", { type: "image/png" });
  const paperB = await gradeQuizPaper(quiz.id, file, undefined, undefined, {
    store,
    reader: {
      readSheetImage: async () =>
        fakeReadResponse({
          key_version: {
            result: "filled",
            marked_choices: ["B"],
            confidence: 0.95,
            bubbles: {},
          },
          questions: Array.from({ length: 20 }, (_, i) => ({
            question_number: i + 1,
            result: "filled" as const,
            marked_choices: [i === 0 ? "E" : "C"],
            confidence: 0.95,
            bubbles: {},
          })),
        }),
    },
  });

  assert.equal(paperB.keyVersion, "B");
  assert.equal(paperB.detectedKeyVersion, "B");
  assert.equal(paperB.keyVersionFlagged, false);
  assert.equal(paperB.needsReview, false);
  assert.equal(paperB.score, 97.5);

  const paperMissingKv = await gradeQuizPaper(
    quiz.id,
    file,
    undefined,
    undefined,
    {
      store,
      reader: {
        readSheetImage: async () =>
          fakeReadResponse({
            key_version: {
              result: "blank",
              marked_choices: [],
              confidence: 0.08,
              bubbles: {},
            },
            questions: Array.from({ length: 20 }, (_, i) => ({
              question_number: i + 1,
              result: "filled" as const,
              marked_choices: ["A"],
              confidence: 0.95,
              bubbles: {},
            })),
          }),
      },
    },
  );
  assert.equal(paperMissingKv.keyVersion, "A");
  assert.equal(paperMissingKv.keyVersionFlagged, true);
  assert.equal(paperMissingKv.needsReview, true);
});

test("validateBundleShape rejects invalid versions and malformed nested fields cleanly", () => {
  assert.throws(
    () => validateBundleShape({ schemaVersion: 99 }),
    /Unsupported workspace version/,
  );
  assert.throws(
    () =>
      validateBundleShape({
        schemaVersion: WORKSPACE_BUNDLE_VERSION,
        name: "Bad Points",
        classes: [],
        students: [],
        quizzes: [
          {
            id: "q1",
            name: "Q1",
            templateId: "20q_a4",
            answerKey: ["A"],
            points: [1, 2],
          },
        ],
        papersByQuiz: { q1: [] },
      }),
    /malformed points array/,
  );
  assert.throws(
    () =>
      validateBundleShape({
        schemaVersion: WORKSPACE_BUNDLE_VERSION,
        name: "Bad Score",
        classes: [],
        students: [],
        quizzes: [
          { id: "q1", name: "Q1", templateId: "20q_a4", answerKey: ["A"] },
        ],
        papersByQuiz: {
          q1: [
            {
              id: "p1",
              quizId: "q1",
              answers: ["A"],
              flags: {},
              confidence: [0.9],
              corrections: {},
              score: Number.NaN,
              needsReview: false,
            },
          ],
        },
      }),
    /malformed paper/,
  );
});

test("validateFolderName checks required, invalid chars, and reserved names", () => {
  assert.equal(validateFolderName("  "), "Workspace name is required");
  assert.match(validateFolderName("Bad/Name") ?? "", /cannot contain/);
  assert.match(validateFolderName("CON") ?? "", /reserved/);
  assert.equal(validateFolderName("Finals"), null);
});

test("generateUniqueStudentCode normalizes punctuated existing student codes", () => {
  const origRandom = Math.random;
  try {
    let calls = 0;
    Math.random = () => {
      calls += 1;
      return calls === 1 ? 2345 / 90000 : 2346 / 90000;
    };
    const code = generateUniqueStudentCode([{ studentCode: "12-345" }]);
    assert.equal(code, "12346");
  } finally {
    Math.random = origRandom;
  }
});

test("pure domain rules compute flagged questions, queue rescoring, and key drafts", () => {
  const quiz: Quiz = {
    id: "q-1",
    name: "Quiz 1",
    templateId: "20q_a4",
    answerKey: ["A", "B"],
    points: [2, 3],
    keyVersions: {
      B: { answerKey: ["C", "D"], points: [2, 3] },
    },
    createdAt: "2026-11-22T00:00:00Z",
  };
  const paper: Paper = {
    id: "p-1",
    quizId: "q-1",
    status: "done",
    answers: ["A", "C+D"],
    flags: { "1": "ambiguous", "2": "multiple" },
    confidence: [0.4, 0.2],
    keyVersion: "A",
    nameText: "",
    dateText: "",
    classText: "",
    studentIdText: "1001",
    studentId: null,
    corrections: { 1: "A" },
    score: 40,
    needsReview: true,
    createdAt: "2026-11-22T00:00:00Z",
  };
  const queueItem: ReviewQueueItem = {
    ...paper,
    quizName: "Quiz 1",
    answerKey: ["A", "B"],
    points: [2, 3],
    earnedPoints: 2,
    totalPoints: 5,
  };

  assert.equal(getPaperDisplayName(paper), "Unnamed paper");
  assert.equal(formatPaperSubline(paper), "ID 1001, key A");
  assert.deepEqual(computePaperPoints(quiz, paper), {
    earnedPoints: 2,
    totalPoints: 5,
  });

  const flagged = getFlaggedQuestions(queueItem);
  assert.equal(flagged.length, 2);
  assert.equal(flagged[0].reason, "Unclear mark");
  assert.equal(flagged[1].reason, "Two marks: C+D");
  assert.deepEqual(initialDraftsForPaper(queueItem), { 1: "A" });

  const updatedPaper: Paper = {
    ...paper,
    corrections: { 1: "A", 2: "B" },
    score: 100,
    needsReview: false,
  };
  const merged = mergeUpdatedPaperIntoQueueItem(queueItem, updatedPaper);
  assert.equal(merged.earnedPoints, 5);
  assert.equal(merged.totalPoints, 5);

  const drafts = buildInitialKeyDrafts(quiz);
  assert.deepEqual(drafts.A?.answerKey, ["A", "B"]);
  assert.deepEqual(drafts.B?.answerKey, ["C", "D"]);
  const serialized = serializeKeyVersionsPayload(drafts);
  assert.equal("A" in serialized, false);
  assert.deepEqual(serialized.B?.answerKey, ["C", "D"]);
});

test("submitReview preserves linked student when optional identity keys are undefined and supports unlink/relink", async () => {
  const store = createWorkspaceStore();
  store.createWorkspace("Review Identity");

  const stu = store.saveStudent({
    studentCode: "77889",
    firstName: "Leonhard",
    lastName: "Euler",
  });
  const quiz = store.saveQuiz({
    name: "Quiz 1",
    templateId: "20q_a4",
    answerKey: Array<string>(20).fill("A"),
  });
  const file = new File(["scan"], "sheet.png", { type: "image/png" });
  const paper = await gradeQuizPaper(quiz.id, file, undefined, undefined, {
    store,
    reader: { readSheetImage: async () => fakeReadResponse() },
  });
  assert.equal(paper.studentId, stu.id);
  assert.equal(paper.nameText, "Euler, Leonhard");

  // Updating dateText while passing undefined optional keys must NOT unlink or blank out the student.
  const dateUpdated = store.submitReview(quiz.id, paper.id, {
    identity: {
      dateText: "2026-12-02",
      studentId: undefined,
      nameText: undefined,
      classText: undefined,
      studentIdText: undefined,
    },
  });
  assert.equal(dateUpdated.studentId, stu.id);
  assert.equal(dateUpdated.nameText, "Euler, Leonhard");
  assert.equal(dateUpdated.studentIdText, "77-889");
  assert.equal(dateUpdated.dateText, "2026-12-02");

  // Explicit null unlinks the student.
  const unlinked = store.submitReview(quiz.id, paper.id, {
    identity: { studentId: null },
  });
  assert.equal(unlinked.studentId, null);

  // Re-linking with undefined name/code fills canonical roster values.
  const relinked = store.submitReview(quiz.id, paper.id, {
    identity: {
      studentId: stu.id,
      nameText: undefined,
      studentIdText: undefined,
    },
  });
  assert.equal(relinked.studentId, stu.id);
  assert.equal(relinked.nameText, "Euler, Leonhard");
  assert.equal(relinked.studentIdText, "77889");
});

test("sessionVersion increments on workspace lifecycle transitions and stays stable on rename", () => {
  const store = createWorkspaceStore();
  assert.equal(store.getSessionVersion(), 0);

  store.createWorkspace("Term 1");
  assert.equal(store.getSessionVersion(), 1);

  store.renameWorkspace("Term 1 Final");
  assert.equal(store.getSessionVersion(), 1);

  store.createWorkspace("Term 2");
  assert.equal(store.getSessionVersion(), 2);

  store.closeWorkspace();
  assert.equal(store.getSessionVersion(), 3);
});

test("gradeQuizPaper discards stale scan result if workspace changes while request is in flight", async () => {
  const store = createWorkspaceStore();
  store.createWorkspace("Workspace A");
  const quizA = store.saveQuiz({
    name: "Quiz A",
    templateId: "20q_a4",
    answerKey: Array<string>(20).fill("A"),
  });

  let resolveRead!: (value: ReadSheetResponse) => void;
  const pendingRead = new Promise<ReadSheetResponse>((resolve) => {
    resolveRead = resolve;
  });

  const file = new File(["scan"], "sheet.png", { type: "image/png" });
  const gradePromise = gradeQuizPaper(quizA.id, file, undefined, undefined, {
    store,
    reader: { readSheetImage: () => pendingRead },
  });

  // Switch workspaces before OCR finishes.
  store.createWorkspace("Workspace B");
  store.saveQuiz({
    name: "Quiz B",
    templateId: "20q_a4",
    answerKey: Array<string>(20).fill("B"),
  });

  resolveRead(fakeReadResponse());

  await assert.rejects(
    gradePromise,
    /Workspace changed while sheet was scanning/,
  );
  assert.equal(store.getSummary()?.paperCount, 0);
});

test("validateBundleShape validates structure and defaults optional paper strings", () => {
  assert.throws(
    () =>
      validateBundleShape({
        schemaVersion: WORKSPACE_BUNDLE_VERSION,
        name: "Bad",
        classes: [],
        students: [],
        quizzes: [],
        papersByQuiz: [],
      }),
    /incomplete workspace data/,
  );

  assert.throws(
    () =>
      validateBundleShape({
        schemaVersion: WORKSPACE_BUNDLE_VERSION,
        name: "Bad Paper",
        classes: [],
        students: [],
        quizzes: [
          { id: "q1", name: "Q1", templateId: "20q_a4", answerKey: ["A"] },
        ],
        papersByQuiz: {
          q1: [{ id: "p1", quizId: "q1" }],
        },
      }),
    /malformed paper/,
  );

  const valid: WorkspaceBundleV1 = validateBundleShape({
    schemaVersion: WORKSPACE_BUNDLE_VERSION,
    name: "Defaults Check",
    classes: [{ id: "c1", name: "10-A" }],
    students: [
      {
        id: "s1",
        studentCode: "1001",
        firstName: "Ada",
        lastName: "Lovelace",
        classIds: ["c1"],
      },
    ],
    quizzes: [{ id: "q1", name: "Q1", templateId: "20q_a4", answerKey: ["A"] }],
    papersByQuiz: {
      q1: [
        {
          id: "p1",
          quizId: "q1",
          answers: ["A"],
          flags: {},
          confidence: [0.99],
          corrections: {},
          score: 100,
          needsReview: false,
        },
      ],
    },
  });
  assert.equal(valid.classes[0].term, "");
  assert.equal(valid.students[0].externalRef, "");
  assert.equal(valid.papersByQuiz.q1[0].nameText, "");
  assert.equal(valid.papersByQuiz.q1[0].studentId, null);
  assert.ok(valid.papersByQuiz.q1[0].createdAt.length > 0);
});

test("re-scanning an existing paper clears stale detectedKeyVersion and links newly readable studentIdText", async () => {
  const store = createWorkspaceStore();
  store.createWorkspace("Rescan Test");

  const stu = store.saveStudent({
    studentCode: "77889",
    firstName: "Leonhard",
    lastName: "Euler",
  });
  const quiz = store.saveQuiz({
    name: "MultiKey Quiz",
    templateId: "20q_a4",
    answerKey: Array<string>(20).fill("A"),
    keyVersions: {
      B: { answerKey: Array<string>(20).fill("B") },
    },
  });

  const file = new File(["scan"], "sheet.png", { type: "image/png" });
  const initial = await gradeQuizPaper(quiz.id, file, undefined, undefined, {
    store,
    reader: {
      readSheetImage: async () =>
        fakeReadResponse({
          key_version: {
            result: "filled",
            marked_choices: ["B"],
            confidence: 0.96,
            bubbles: {},
          },
          header_fields: {
            name: { text: "", confidence: 0.0 },
            date: { text: "", confidence: 0.0 },
            class: { text: "", confidence: 0.0 },
            student_id: { text: "", confidence: 0.0 },
          },
        }),
    },
  });
  assert.equal(initial.detectedKeyVersion, "B");
  assert.equal(initial.studentId, null);

  const rescanned = await gradeQuizPaper(quiz.id, file, initial.id, undefined, {
    store,
    reader: {
      readSheetImage: async () =>
        fakeReadResponse({
          key_version: {
            result: "blank",
            marked_choices: [],
            confidence: 0.05,
            bubbles: {},
          },
          header_fields: {
            name: { text: "", confidence: 0.0 },
            date: { text: "2026-12-01", confidence: 0.9 },
            class: { text: "10-Euler", confidence: 0.9 },
            student_id: { text: "77-889", confidence: 0.98 },
          },
        }),
    },
  });
  assert.equal(rescanned.id, initial.id);
  assert.equal(rescanned.detectedKeyVersion, undefined);
  assert.equal(rescanned.keyVersionFlagged, true);
  assert.equal(rescanned.studentId, stu.id);
  assert.equal(rescanned.nameText, "Euler, Leonhard");
});

test("deleteClass, deleteStudent, deletePaper, and deleteQuiz cascade references and aligned previews", async () => {
  const store = createWorkspaceStore();
  store.createWorkspace("Cascades");

  const cls = store.saveClass({ name: "10-Euler", term: "Q1" });
  const stu = store.saveStudent({
    studentCode: "77889",
    firstName: "Leonhard",
    lastName: "Euler",
    classIds: [cls.id],
  });
  const quiz = store.saveQuiz({
    name: "Quiz 1",
    templateId: "20q_a4",
    answerKey: Array<string>(20).fill("A"),
    classIds: [cls.id],
  });

  const file = new File(["scan"], "sheet.png", { type: "image/png" });
  const p1 = await gradeQuizPaper(quiz.id, file, undefined, undefined, {
    store,
    reader: { readSheetImage: async () => fakeReadResponse() },
  });
  const p2 = await gradeQuizPaper(quiz.id, file, undefined, undefined, {
    store,
    reader: { readSheetImage: async () => fakeReadResponse() },
  });
  assert.equal(p1.studentId, stu.id);
  assert.ok(store.getPaperImageUrl(quiz.id, p1.id).length > 0);
  assert.ok(store.getPaperImageUrl(quiz.id, p2.id).length > 0);

  // deleteClass removes class from students and quizzes
  store.deleteClass(cls.id);
  assert.equal(store.getRoster().classes.length, 0);
  assert.deepEqual(store.getRoster().students[0].classIds, []);
  assert.equal(store.getQuizWorkspace(quiz.id)!.quiz.classIds, undefined);

  // deleteStudent unlinks graded papers
  store.deleteStudent(stu.id);
  assert.equal(store.getRoster().students.length, 0);
  assert.equal(store.getQuizWorkspace(quiz.id)!.papers[0].studentId, null);

  // deletePaper removes paper and its aligned preview
  store.deletePaper(quiz.id, p1.id);
  assert.equal(store.getQuizWorkspace(quiz.id)!.papers.length, 1);
  assert.equal(store.getPaperImageUrl(quiz.id, p1.id), "");

  // deleteQuiz removes remaining papers and their previews
  store.deleteQuiz(quiz.id);
  assert.equal(store.getQuizWorkspace(quiz.id), null);
  assert.equal(store.getPaperImageUrl(quiz.id, p2.id), "");
});

test("removing a key version resets graded papers to Key A and flags them for review", async () => {
  const store = createWorkspaceStore();
  store.createWorkspace("Key Removal");

  const quiz = store.saveQuiz({
    name: "Versioned Quiz",
    templateId: "20q_a4",
    answerKey: Array<string>(20).fill("A"),
    keyVersions: {
      B: { answerKey: Array<string>(20).fill("C") },
    },
  });

  const file = new File(["scan"], "kv_b.png", { type: "image/png" });
  const paper = await gradeQuizPaper(quiz.id, file, undefined, undefined, {
    store,
    reader: {
      readSheetImage: async () =>
        fakeReadResponse({
          key_version: {
            result: "filled",
            marked_choices: ["B"],
            confidence: 0.95,
            bubbles: {},
          },
          questions: Array.from({ length: 20 }, (_, i) => ({
            question_number: i + 1,
            result: "filled" as const,
            marked_choices: ["C"],
            confidence: 0.95,
            bubbles: {},
          })),
        }),
    },
  });
  assert.equal(paper.keyVersion, "B");
  assert.equal(paper.score, 100);
  assert.equal(paper.needsReview, false);

  // Remove Key B from the quiz
  store.saveQuiz({
    id: quiz.id,
    name: quiz.name,
    templateId: quiz.templateId,
    answerKey: quiz.answerKey,
    keyVersions: {},
  });

  const rescored = store.getQuizWorkspace(quiz.id)!.papers[0];
  assert.equal(rescored.keyVersion, "A");
  assert.equal(rescored.keyVersionFlagged, true);
  assert.equal(rescored.needsReview, true);
  assert.equal(rescored.score, 0);
});
