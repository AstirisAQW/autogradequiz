import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  readWorkspaceDirectory,
  type WorkspaceDirectoryHandle,
  type WorkspaceFileHandle,
  type WorkspaceFileWritable,
} from "../src/lib/adapters/workspaceFolder.ts";
import { TEMPLATE_SCHEMA_VERSION } from "../src/lib/domain/readerContract.ts";
import { gradeQuizPaper } from "../src/lib/features/grading/gradeSheet.ts";
import { createWorkspaceStore } from "../src/lib/features/workspace/index.ts";

class FakeFileHandle implements WorkspaceFileHandle {
  readonly kind = "file" as const;
  readonly name: string;
  data: Uint8Array;

  constructor(name: string, initial: Uint8Array | string = new Uint8Array()) {
    this.name = name;
    this.data =
      typeof initial === "string" ? new TextEncoder().encode(initial) : initial;
  }

  async getFile() {
    const bytes = this.data;
    return {
      size: bytes.byteLength,
      async arrayBuffer() {
        return bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer;
      },
      async text() {
        return new TextDecoder().decode(bytes);
      },
    };
  }

  async createWritable(): Promise<WorkspaceFileWritable> {
    let staged: Uint8Array = new Uint8Array();
    return {
      write: async (chunk: Uint8Array | string) => {
        staged =
          typeof chunk === "string"
            ? new TextEncoder().encode(chunk)
            : new Uint8Array(chunk);
      },
      close: async () => {
        this.data = staged;
      },
      abort: async () => {
        staged = new Uint8Array();
      },
    };
  }
}

class FakeDirectoryHandle implements WorkspaceDirectoryHandle {
  readonly kind = "directory" as const;
  readonly name: string;
  readonly entries = new Map<string, FakeFileHandle | FakeDirectoryHandle>();
  permission: "granted" | "denied" = "granted";

  constructor(name: string) {
    this.name = name;
  }

  async *values(): AsyncIterable<WorkspaceFileHandle | WorkspaceDirectoryHandle> {
    for (const entry of this.entries.values()) {
      yield entry;
    }
  }

  async getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<WorkspaceFileHandle> {
    const existing = this.entries.get(name);
    if (existing) {
      if (existing.kind !== "file") {
        throw new Error(`${name} is not a file.`);
      }
      return existing;
    }
    if (!options?.create) {
      throw new Error(`File ${name} not found.`);
    }
    const created = new FakeFileHandle(name);
    this.entries.set(name, created);
    return created;
  }

  async getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<WorkspaceDirectoryHandle> {
    const existing = this.entries.get(name);
    if (existing) {
      if (existing.kind !== "directory") {
        throw new Error(`${name} is not a directory.`);
      }
      return existing;
    }
    if (!options?.create) {
      throw new Error(`Directory ${name} not found.`);
    }
    const created = new FakeDirectoryHandle(name);
    this.entries.set(name, created);
    return created;
  }

  async removeEntry(name: string): Promise<void> {
    this.entries.delete(name);
  }

  async queryPermission(): Promise<string> {
    return this.permission;
  }

  async requestPermission(): Promise<string> {
    return this.permission;
  }
}

function createNodeReadOnlyDirHandle(absPath: string): WorkspaceDirectoryHandle {
  const dirName = path.basename(absPath);
  return {
    kind: "directory",
    name: dirName,
    async *values() {
      for (const entry of fs.readdirSync(absPath, { withFileTypes: true })) {
        const full = path.join(absPath, entry.name);
        if (entry.isDirectory()) {
          yield createNodeReadOnlyDirHandle(full);
        } else if (entry.isFile()) {
          yield {
            kind: "file" as const,
            name: entry.name,
            async getFile() {
              const buf = fs.readFileSync(full);
              return {
                size: buf.byteLength,
                async arrayBuffer() {
                  return buf.buffer.slice(
                    buf.byteOffset,
                    buf.byteOffset + buf.byteLength,
                  ) as ArrayBuffer;
                },
                async text() {
                  return buf.toString("utf-8");
                },
              };
            },
            async createWritable() {
              throw new Error("Read-only test handle.");
            },
          };
        }
      }
    },
    async getFileHandle() {
      throw new Error("Read-only test handle.");
    },
    async getDirectoryHandle() {
      throw new Error("Read-only test handle.");
    },
    async removeEntry() {
      throw new Error("Read-only test handle.");
    },
  };
}

test("empty folder opens with zero autosave, saves manually on click, cleans deleted previews, and preserves user subfolders", async () => {
  const dir = new FakeDirectoryHandle("Midterm 2026");
  const store = createWorkspaceStore();

  const opened = await store.openWorkspaceDirectory(dir);
  assert.equal(opened.sourceFormat, "empty");
  assert.equal(opened.summary.name, "Midterm 2026");
  assert.equal(opened.summary.linkedFolderName, "Midterm 2026");
  assert.equal(store.isDirty(), false);
  // Zero autosave: nothing written on open.
  assert.equal(dir.entries.size, 0);

  const quiz = store.saveQuiz({
    name: "Quiz 1",
    templateId: "20q_a4",
    answerKey: Array<string>(20).fill("A"),
  });
  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64");
  const paper = await gradeQuizPaper(
    quiz.id,
    new File(["img"], "sheet.png", { type: "image/png" }),
    "paper.1:rev",
    undefined,
    {
      store,
      reader: {
        readSheetImage: async () => ({
          template_id: "20q_a4",
          template_version: TEMPLATE_SCHEMA_VERSION,
          aligned_preview_jpeg_base64: fakeJpeg,
          key_version: {
            result: "filled",
            marked_choices: ["A"],
            confidence: 0.99,
            bubbles: {},
          },
          questions: Array.from({ length: 20 }, (_, i) => ({
            question_number: i + 1,
            result: "filled" as const,
            marked_choices: ["A"],
            confidence: 0.99,
            bubbles: {},
          })),
          header_fields: {
            name: { text: "Ada Lovelace", confidence: 0.98 },
            student_id: { text: "1001", confidence: 0.98 },
          },
        }),
      },
    },
  );
  // Still zero autosave before manual Save!
  assert.equal(store.isDirty(), true);
  assert.equal(dir.entries.size, 0);

  // Simulate user's own unrelated subfolder inside the workspace folder.
  const rostersDir = (await dir.getDirectoryHandle("rosters", {
    create: true,
  })) as FakeDirectoryHandle;
  rostersDir.entries.set(
    "roster.csv",
    new FakeFileHandle("roster.csv", "Name\nAda Lovelace\n"),
  );

  // Manual save writes workspace.json, README.md, and aligned/<encoded-id>.jpg.
  const saved = await store.saveToLinkedFolder();
  assert.equal(saved.folderName, "Midterm 2026");
  assert.equal(store.isDirty(), false);
  assert.ok(dir.entries.has("workspace.json"));
  assert.ok(dir.entries.has("README.md"));
  const alignedDir = dir.entries.get("aligned") as FakeDirectoryHandle;
  assert.ok(alignedDir.entries.has("paper.1%3Arev.jpg"));
  assert.ok(dir.entries.has("rosters"));

  // Reopen in a fresh store and confirm full round-trip including aligned preview.
  const reopenedStore = createWorkspaceStore();
  const reopened = await reopenedStore.openWorkspaceDirectory(dir);
  assert.equal(reopened.sourceFormat, "bundle");
  assert.equal(reopened.summary.quizCount, 1);
  assert.equal(reopened.summary.paperCount, 1);
  assert.equal(
    reopenedStore.getPaperImageUrl(quiz.id, paper.id),
    `data:image/jpeg;base64,${fakeJpeg}`,
  );

  // Deleting paper and saving removes stale aligned JPEG but leaves user's rosters/ intact.
  reopenedStore.deletePaper(quiz.id, paper.id);
  await reopenedStore.saveToLinkedFolder();
  assert.equal(alignedDir.entries.has("paper.1%3Arev.jpg"), false);
  assert.ok(dir.entries.has("rosters"));
});

test("readWorkspaceDirectory loads legacy multi-file folders like Testcases Suite without mutating disk", async () => {
  const dir = new FakeDirectoryHandle("Legacy Suite");
  dir.entries.set(
    "folder.json",
    new FakeFileHandle(
      "folder.json",
      JSON.stringify({
        name: "Legacy Suite",
        createdAt: "2026-11-23T20:54:45.793Z",
        lastModified: "2026-11-23T21:29:19.891Z",
        schemaVersion: 2,
      }),
    ),
  );
  dir.entries.set(
    "classes.json",
    new FakeFileHandle(
      "classes.json",
      JSON.stringify([
        {
          id: "c1",
          name: "10-Rizal",
          term: "SY 2026",
          createdAt: "2026-11-23T20:54:45.803Z",
        },
      ]),
    ),
  );
  dir.entries.set(
    "students.json",
    new FakeFileHandle(
      "students.json",
      JSON.stringify([
        {
          id: "s1",
          studentCode: "202601",
          firstName: "Maria",
          lastName: "Santos",
          externalRef: "",
          classIds: ["c1"],
          createdAt: "2026-11-23T20:54:46.528Z",
        },
      ]),
    ),
  );

  const quizzesDir = new FakeDirectoryHandle("quizzes");
  const quizSub = new FakeDirectoryHandle("20q-quiz-q1");
  quizSub.entries.set(
    "quiz.json",
    new FakeFileHandle(
      "quiz.json",
      JSON.stringify({
        id: "q1",
        name: "Legacy Quiz",
        templateId: "20q_a4",
        answerKey: Array<string>(20).fill("A"),
        createdAt: "2026-11-23T20:55:00.565Z",
      }),
    ),
  );
  const papersSub = new FakeDirectoryHandle("papers");
  papersSub.entries.set(
    "fea693.json",
    new FakeFileHandle(
      "fea693.json",
      JSON.stringify({
        id: "fea693a9-be0e-4dc1-b978-7e49ae10c196",
        quizId: "q1",
        status: "done",
        answers: Array<string>(20).fill("A"),
        flags: {},
        confidence: Array<number>(20).fill(0.95),
        nameText: "Santos, Maria",
        dateText: "2026-11-24",
        classText: "10-Rizal",
        studentIdText: "202601",
        studentId: "s1",
        corrections: {},
        score: 100,
        needsReview: false,
        createdAt: "2026-11-23T20:55:03.237Z",
        keyVersion: "A",
        imagePaths: {
          raw: "uploads/202601_Santos-Maria_fea693_raw.png",
          aligned: "aligned/202601_Santos-Maria_fea693_aligned.jpg",
        },
      }),
    ),
  );
  const alignedSub = new FakeDirectoryHandle("aligned");
  const rawJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  alignedSub.entries.set(
    "202601_Santos-Maria_fea693_aligned.jpg",
    new FakeFileHandle("202601_Santos-Maria_fea693_aligned.jpg", rawJpeg),
  );
  quizSub.entries.set("papers", papersSub);
  quizSub.entries.set("aligned", alignedSub);
  quizzesDir.entries.set("20q-quiz-q1", quizSub);
  dir.entries.set("quizzes", quizzesDir);

  const store = createWorkspaceStore();
  const opened = await store.openWorkspaceDirectory(dir);
  assert.equal(opened.sourceFormat, "legacy");
  assert.equal(opened.summary.name, "Legacy Suite");
  assert.equal(opened.summary.classCount, 1);
  assert.equal(opened.summary.studentCount, 1);
  assert.equal(opened.summary.quizCount, 1);
  assert.equal(opened.summary.paperCount, 1);
  assert.equal(
    store.getPaperImageUrl("q1", "fea693a9-be0e-4dc1-b978-7e49ae10c196"),
    `data:image/jpeg;base64,${Buffer.from(rawJpeg).toString("base64")}`,
  );
  const loadedPaper = store.getQuizWorkspace("q1")!.papers[0] as unknown as Record<
    string,
    unknown
  >;
  assert.equal("imagePaths" in loadedPaper, false);
  // Zero mutation on open.
  assert.equal(dir.entries.has("workspace.json"), false);
});

test("readWorkspaceDirectory rejects unrelated non-empty folders and saveToLinkedFolder respects denied permissions", async () => {
  const randomDir = new FakeDirectoryHandle("Documents");
  randomDir.entries.set(
    "notes.txt",
    new FakeFileHandle("notes.txt", "personal notes"),
  );
  await assert.rejects(
    () => readWorkspaceDirectory(randomDir),
    /does not contain an AutoGradeQuiz workspace/,
  );

  const deniedDir = new FakeDirectoryHandle("Locked Folder");
  deniedDir.permission = "denied";
  const store = createWorkspaceStore();
  store.createWorkspace("Test");
  store.saveClass({ name: "10-A" });
  assert.equal(store.isDirty(), true);

  await assert.rejects(
    () => store.saveToLinkedFolder(deniedDir),
    /permission was not granted/,
  );
  assert.equal(store.isDirty(), true);
  assert.equal(store.hasLinkedFolder(), false);
});

test("real workspace/Testcases Suite folder loads cleanly when present on disk", async () => {
  const testsDir = path.dirname(fileURLToPath(import.meta.url));
  const suiteDir = path.resolve(testsDir, "../../workspace/Testcases Suite");
  if (!fs.existsSync(suiteDir)) {
    return;
  }
  const loaded = await readWorkspaceDirectory(
    createNodeReadOnlyDirHandle(suiteDir),
  );
  assert.equal(loaded.sourceFormat, "legacy");
  assert.equal(loaded.bundle.name, "Testcases Suite");
  assert.ok(loaded.bundle.quizzes.length >= 4);
  assert.ok(loaded.bundle.students.length >= 1);
  assert.ok(Object.keys(loaded.alignedPreviews).length >= 1);
});

test("saveToLinkedFolder skips rewriting unchanged aligned JPEGs and preserves isDirty on mid-save edits", async () => {
  const dir = new FakeDirectoryHandle("Incremental");
  const store = createWorkspaceStore();
  await store.openWorkspaceDirectory(dir);
  const quiz = store.saveQuiz({
    name: "Quiz 1",
    templateId: "20q_a4",
    answerKey: Array<string>(20).fill("A"),
  });
  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64");
  store.saveGradedPaper(
    quiz.id,
    {
      answers: Array<string>(20).fill("A"),
      flags: {},
      confidence: Array<number>(20).fill(0.95),
      keyVersion: "A",
      keyVersionFlagged: false,
      nameText: "Ada Lovelace",
      dateText: "2026-12-01",
      classText: "10-A",
      studentIdText: "1001",
      alignedPreviewJpegBase64: fakeJpeg,
    },
    "p1",
  );

  await store.saveToLinkedFolder();
  const alignedDir = dir.entries.get("aligned") as FakeDirectoryHandle;
  const imgHandle = alignedDir.entries.get("p1.jpg") as FakeFileHandle;
  let imgWrites = 0;
  const origCreateWritable = imgHandle.createWritable.bind(imgHandle);
  imgHandle.createWritable = async () => {
    imgWrites += 1;
    return origCreateWritable();
  };

  // Metadata-only edit should NOT rewrite p1.jpg
  store.renameWorkspace("Incremental Renamed");
  await store.saveToLinkedFolder();
  assert.equal(imgWrites, 0);
  assert.equal(store.isDirty(), false);

  // Mid-save edit keeps isDirty true after the earlier save finishes
  const origGetFile = dir.getFileHandle.bind(dir);
  let releaseWrite!: () => void;
  const writeGate = new Promise<void>((resolve) => {
    releaseWrite = resolve;
  });
  dir.getFileHandle = async (name, opts) => {
    if (name === "workspace.json") {
      await writeGate;
    }
    return origGetFile(name, opts);
  };

  store.saveClass({ name: "11-A" });
  const savePromise = store.saveToLinkedFolder();
  await Promise.resolve();
  await assert.rejects(
    () => store.saveToLinkedFolder(),
    /already in progress/,
  );
  store.saveClass({ name: "11-B" });
  releaseWrite();
  await savePromise;
  assert.equal(store.isDirty(), true);
});

test("writeWorkspaceDirectory does not overwrite workspace.json if writing an aligned JPEG fails", async () => {
  const dir = new FakeDirectoryHandle("AtomicOrder");
  const store = createWorkspaceStore();
  await store.openWorkspaceDirectory(dir);
  const quiz = store.saveQuiz({
    name: "Quiz 1",
    templateId: "20q_a4",
    answerKey: Array<string>(20).fill("A"),
  });
  await store.saveToLinkedFolder();
  const beforeJson = await (
    await (dir.entries.get("workspace.json") as FakeFileHandle).getFile()
  ).text();

  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64");
  store.saveGradedPaper(
    quiz.id,
    {
      answers: Array<string>(20).fill("A"),
      flags: {},
      confidence: Array<number>(20).fill(0.95),
      keyVersion: "A",
      keyVersionFlagged: false,
      nameText: "Ada",
      dateText: "",
      classText: "",
      studentIdText: "1001",
      alignedPreviewJpegBase64: fakeJpeg,
    },
    "p-fail",
  );

  const origGetDir = dir.getDirectoryHandle.bind(dir);
  dir.getDirectoryHandle = async (name, opts) => {
    const sub = (await origGetDir(name, opts)) as FakeDirectoryHandle;
    if (name === "aligned") {
      sub.getFileHandle = async () => {
        throw new Error("Disk full");
      };
    }
    return sub;
  };

  await assert.rejects(() => store.saveToLinkedFolder(), /Disk full/);
  const afterJson = await (
    await (dir.entries.get("workspace.json") as FakeFileHandle).getFile()
  ).text();
  assert.equal(afterJson, beforeJson);
  assert.equal(store.isDirty(), true);
});

test("Firefox webkitdirectory folder open and workspace.json save round-trip preserves aligned previews", async () => {
  const store = createWorkspaceStore();
  store.createWorkspace("Firefox Term");
  const quiz = store.saveQuiz({
    name: "Quiz 1",
    templateId: "20q_a4",
    answerKey: Array<string>(20).fill("A"),
  });
  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64");
  store.saveGradedPaper(
    quiz.id,
    {
      answers: Array<string>(20).fill("A"),
      flags: {},
      confidence: Array<number>(20).fill(0.95),
      keyVersion: "A",
      keyVersionFlagged: false,
      nameText: "Ada Lovelace",
      dateText: "2026-12-01",
      classText: "10-A",
      studentIdText: "1001",
      alignedPreviewJpegBase64: fakeJpeg,
    },
    "p-ff",
  );

  // Firefox save downloads workspace.json with embedded aligned previews
  const exported = store.exportWorkspaceJson();
  assert.equal(exported.filename, "workspace.json");
  assert.equal(store.isDirty(), false);
  const jsonText = await exported.blob.text();

  // Reopen that folder via webkitdirectory FileList in Firefox
  const reopened = createWorkspaceStore();
  const opened = await reopened.openWorkspaceFileList([
    {
      name: "workspace.json",
      webkitRelativePath: "Firefox Term/workspace.json",
      size: Buffer.byteLength(jsonText),
      arrayBuffer: async () => new TextEncoder().encode(jsonText).buffer,
      text: async () => jsonText,
    },
  ]);
  assert.equal(opened.sourceFormat, "bundle");
  assert.equal(opened.summary.name, "Firefox Term");
  assert.equal(opened.summary.paperCount, 1);
  assert.equal(
    reopened.getPaperImageUrl(quiz.id, "p-ff"),
    `data:image/jpeg;base64,${fakeJpeg}`,
  );

  // Opening the same Firefox-saved folder in Chrome/Edge and saving writes aligned/p-ff.jpg to disk
  const chromeDir = new FakeDirectoryHandle("Firefox Term");
  chromeDir.entries.set(
    "workspace.json",
    new FakeFileHandle("workspace.json", jsonText),
  );
  // Pre-populate stale disk preview for p-ff and orphaned preview for a deleted paper
  const staleAligned = new FakeDirectoryHandle("aligned");
  const oldBytes = new Uint8Array([0xff, 0xd8, 0x00, 0x01]);
  staleAligned.entries.set("p-ff.jpg", new FakeFileHandle("p-ff.jpg", oldBytes));
  staleAligned.entries.set(
    "deleted-paper.jpg",
    new FakeFileHandle("deleted-paper.jpg", oldBytes),
  );
  chromeDir.entries.set("aligned", staleAligned);

  const chromeStore = createWorkspaceStore();
  await chromeStore.openWorkspaceDirectory(chromeDir);
  // Embedded Firefox preview must win over stale disk JPEG, and deleted paper preview must be ignored
  assert.equal(
    chromeStore.getPaperImageUrl(quiz.id, "p-ff"),
    `data:image/jpeg;base64,${fakeJpeg}`,
  );
  assert.equal(chromeStore.getPaperImageUrl(quiz.id, "deleted-paper"), "");

  // Saving in Chrome overwrites stale aligned/p-ff.jpg and prunes deleted-paper.jpg
  await chromeStore.saveToLinkedFolder();
  const alignedDir = chromeDir.entries.get("aligned") as FakeDirectoryHandle;
  assert.equal(alignedDir.entries.has("deleted-paper.jpg"), false);
  const updatedDiskBytes = (alignedDir.entries.get("p-ff.jpg") as FakeFileHandle)
    .data;
  assert.deepEqual(
    Array.from(updatedDiskBytes),
    [0xff, 0xd8, 0xff, 0xd9],
  );
});

test("readWorkspaceDirectory rejects workspace.json exceeding the 150 MB size limit", async () => {
  const hugeDir = new FakeDirectoryHandle("Oversized");
  const fakeLargeHandle: WorkspaceFileHandle = {
    kind: "file",
    name: "workspace.json",
    async getFile() {
      return {
        size: 151 * 1024 * 1024,
        async arrayBuffer() {
          return new ArrayBuffer(0);
        },
        async text() {
          throw new Error("Should not read oversized file");
        },
      };
    },
    async createWritable() {
      throw new Error("Read-only");
    },
  };
  hugeDir.entries.set(
    "workspace.json",
    fakeLargeHandle as unknown as FakeFileHandle,
  );
  await assert.rejects(
    () => readWorkspaceDirectory(hugeDir),
    /150 MB size limit/,
  );
});
