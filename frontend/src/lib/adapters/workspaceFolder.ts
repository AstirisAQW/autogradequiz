import { validateFolderName } from "../domain/rosterRules.ts";
import {
  WORKSPACE_BUNDLE_VERSION,
  type Paper,
  type Quiz,
  type WorkspaceBundleV1,
} from "../domain/schema.ts";
import {
  MAX_WORKSPACE_ENTRIES,
  MAX_WORKSPACE_TOTAL_BYTES,
  base64ToBytes,
  jpegBytesToDataUrl,
  validateBundleShape,
} from "./workspaceBundle.ts";

export interface WorkspaceFileWritable {
  write(data: Uint8Array | string): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface WorkspaceFileHandle {
  readonly kind: "file";
  readonly name: string;
  getFile(): Promise<{
    size: number;
    arrayBuffer(): Promise<ArrayBuffer>;
    text(): Promise<string>;
  }>;
  createWritable(): Promise<WorkspaceFileWritable>;
}

export interface WorkspaceDirectoryHandle {
  readonly kind: "directory";
  readonly name: string;
  values(): AsyncIterable<WorkspaceFileHandle | WorkspaceDirectoryHandle>;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<WorkspaceFileHandle>;
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<WorkspaceDirectoryHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  queryPermission?(descriptor?: {
    mode?: "read" | "readwrite";
  }): Promise<string>;
  requestPermission?(descriptor?: {
    mode?: "read" | "readwrite";
  }): Promise<string>;
}

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: {
    mode?: "read" | "readwrite";
  }) => Promise<WorkspaceDirectoryHandle>;
};

export type FolderSourceFormat = "bundle" | "legacy" | "empty";

export interface LoadedWorkspaceFolder {
  bundle: WorkspaceBundleV1;
  alignedPreviews: Record<string, string>;
  sourceFormat: FolderSourceFormat;
  embeddedPreviewIds: string[];
}

export interface RelativeFileLike {
  readonly name: string;
  readonly size: number;
  readonly webkitRelativePath?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}

export function createDirectoryHandleFromFileList(
  files: Iterable<RelativeFileLike>,
  fallbackRootName = "Workspace",
): WorkspaceDirectoryHandle {
  type NodeDir = {
    kind: "directory";
    name: string;
    children: Map<string, NodeDir | NodeFile>;
  };
  type NodeFile = {
    kind: "file";
    name: string;
    file: RelativeFileLike;
  };

  const fileList = Array.from(files);
  let rootName = fallbackRootName;
  const firstRel = fileList[0]?.webkitRelativePath ?? "";
  if (firstRel.includes("/")) {
    const firstSeg = firstRel.split("/")[0]?.trim();
    if (firstSeg) rootName = firstSeg;
  }

  const root: NodeDir = {
    kind: "directory",
    name: rootName,
    children: new Map(),
  };

  for (const file of fileList) {
    const rawRel = (file.webkitRelativePath || file.name).replace(/\\/g, "/");
    const parts = rawRel.split("/").filter(Boolean);
    const relParts =
      parts.length > 1 && parts[0] === rootName ? parts.slice(1) : parts;
    if (relParts.length === 0) continue;

    let current = root;
    for (let i = 0; i < relParts.length - 1; i += 1) {
      const seg = relParts[i];
      let next = current.children.get(seg);
      if (!next || next.kind !== "directory") {
        next = { kind: "directory", name: seg, children: new Map() };
        current.children.set(seg, next);
      }
      current = next;
    }
    const leaf = relParts[relParts.length - 1];
    current.children.set(leaf, { kind: "file", name: leaf, file });
  }

  function wrapFile(node: NodeFile): WorkspaceFileHandle {
    return {
      kind: "file",
      name: node.name,
      async getFile() {
        return {
          size: node.file.size,
          arrayBuffer: () => node.file.arrayBuffer(),
          text: () => node.file.text(),
        };
      },
      async createWritable() {
        throw new Error(
          "Direct folder writing is not supported in this browser.",
        );
      },
    };
  }

  function wrapDir(node: NodeDir): WorkspaceDirectoryHandle {
    return {
      kind: "directory",
      name: node.name,
      async *values() {
        for (const child of node.children.values()) {
          yield child.kind === "directory" ? wrapDir(child) : wrapFile(child);
        }
      },
      async getFileHandle(name: string) {
        const child = node.children.get(name);
        if (!child || child.kind !== "file") {
          throw new Error(`File ${name} not found.`);
        }
        return wrapFile(child);
      },
      async getDirectoryHandle(name: string) {
        const child = node.children.get(name);
        if (!child || child.kind !== "directory") {
          throw new Error(`Directory ${name} not found.`);
        }
        return wrapDir(child);
      },
      async removeEntry() {
        throw new Error(
          "Direct folder writing is not supported in this browser.",
        );
      },
    };
  }

  return wrapDir(root);
}

const IGNORED_SYSTEM_ENTRIES = new Set([
  ".ds_store",
  "thumbs.db",
  "desktop.ini",
]);

function isIgnoredSystemEntry(name: string): boolean {
  return name.startsWith(".") || IGNORED_SYSTEM_ENTRIES.has(name.toLowerCase());
}

export function supportsDirectoryPicker(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as DirectoryPickerWindow).showDirectoryPicker === "function"
  );
}

export async function pickWorkspaceDirectory(): Promise<WorkspaceDirectoryHandle | null> {
  if (!supportsDirectoryPicker()) {
    throw new Error(
      "Direct folder access is not supported in this browser. Open AutoGradeQuiz in Chrome or Edge to use a local workspace folder.",
    );
  }
  try {
    return await (window as DirectoryPickerWindow).showDirectoryPicker!({
      mode: "readwrite",
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return null;
    }
    throw err;
  }
}

async function listDirectoryEntries(
  dir: WorkspaceDirectoryHandle,
): Promise<Array<WorkspaceFileHandle | WorkspaceDirectoryHandle>> {
  const entries: Array<WorkspaceFileHandle | WorkspaceDirectoryHandle> = [];
  for await (const entry of dir.values()) {
    entries.push(entry);
    if (entries.length > MAX_WORKSPACE_ENTRIES) {
      throw new Error("Selected folder contains too many entries.");
    }
  }
  return entries;
}

async function readJsonFile(
  fileHandle: WorkspaceFileHandle,
  label: string,
  budget?: { bytes: number; count: number },
): Promise<unknown> {
  const file = await fileHandle.getFile();
  if (budget) {
    budget.bytes += file.size;
    if (budget.bytes > MAX_WORKSPACE_TOTAL_BYTES) {
      throw new Error("Workspace folder exceeds the 150 MB size limit.");
    }
  }
  const text = await file.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON in ${label}.`);
  }
}

async function readAlignedDirectory(
  alignedDir: WorkspaceDirectoryHandle,
  budget: { bytes: number; count: number },
  validPaperIds?: ReadonlySet<string>,
): Promise<Record<string, string>> {
  const previews: Record<string, string> = {};
  const entries = await listDirectoryEntries(alignedDir);
  for (const entry of entries) {
    if (entry.kind !== "file") continue;
    const match = /^(.+)\.(?:jpg|jpeg)$/i.exec(entry.name);
    if (!match) continue;
    let paperId = match[1];
    try {
      paperId = decodeURIComponent(paperId);
    } catch {
      // Keep raw stem if not percent-encoded.
    }
    if (validPaperIds && !validPaperIds.has(paperId)) continue;
    budget.count += 1;
    if (budget.count > MAX_WORKSPACE_ENTRIES) {
      throw new Error("Workspace folder contains too many preview files.");
    }
    const file = await entry.getFile();
    if (file.size === 0) continue;
    budget.bytes += file.size;
    if (budget.bytes > MAX_WORKSPACE_TOTAL_BYTES) {
      throw new Error("Workspace folder exceeds the 150 MB size limit.");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    previews[paperId] = jpegBytesToDataUrl(bytes);
  }
  return previews;
}

async function readLegacyWorkspaceDirectory(
  dir: WorkspaceDirectoryHandle,
  entryByName: Map<string, WorkspaceFileHandle | WorkspaceDirectoryHandle>,
): Promise<LoadedWorkspaceFolder> {
  const folderEntry = entryByName.get("folder.json");
  if (!folderEntry || folderEntry.kind !== "file") {
    throw new Error("Legacy workspace folder is missing folder.json.");
  }
  const folderMeta = (await readJsonFile(folderEntry, "folder.json")) as Record<
    string,
    unknown
  >;
  const nowIso = new Date().toISOString();
  const rawName =
    typeof folderMeta?.name === "string" && folderMeta.name.trim()
      ? folderMeta.name.trim()
      : dir.name;

  const classesEntry = entryByName.get("classes.json");
  const rawClasses =
    classesEntry && classesEntry.kind === "file"
      ? await readJsonFile(classesEntry, "classes.json")
      : [];

  const studentsEntry = entryByName.get("students.json");
  const rawStudents =
    studentsEntry && studentsEntry.kind === "file"
      ? await readJsonFile(studentsEntry, "students.json")
      : [];

  const rawQuizzes: Quiz[] = [];
  const rawPapersByQuiz: Record<string, Paper[]> = {};
  const alignedPreviews: Record<string, string> = {};
  const budget = { bytes: 0, count: 0 };

  const quizzesDir = entryByName.get("quizzes");
  if (quizzesDir && quizzesDir.kind === "directory") {
    const quizSubdirs = await listDirectoryEntries(quizzesDir);
    for (const subdir of quizSubdirs) {
      if (subdir.kind !== "directory" || isIgnoredSystemEntry(subdir.name)) {
        continue;
      }
      const subEntries = await listDirectoryEntries(subdir);
      const subByName = new Map(subEntries.map((e) => [e.name, e]));
      const quizFile = subByName.get("quiz.json");
      if (!quizFile || quizFile.kind !== "file") continue;

      const quizObj = (await readJsonFile(
        quizFile,
        `quizzes/${subdir.name}/quiz.json`,
      )) as Quiz;
      if (!quizObj || typeof quizObj.id !== "string" || !quizObj.id) {
        throw new Error(
          `Invalid workspace file: malformed quiz in quizzes/${subdir.name}/quiz.json.`,
        );
      }
      rawQuizzes.push(quizObj);

      const alignedFilesByName = new Map<string, WorkspaceFileHandle>();
      const alignedSubdir = subByName.get("aligned");
      if (alignedSubdir && alignedSubdir.kind === "directory") {
        for (const imgEntry of await listDirectoryEntries(alignedSubdir)) {
          if (imgEntry.kind === "file") {
            alignedFilesByName.set(imgEntry.name, imgEntry);
          }
        }
      }

      const quizPapers: Paper[] = [];
      const papersSubdir = subByName.get("papers");
      if (papersSubdir && papersSubdir.kind === "directory") {
        for (const pEntry of await listDirectoryEntries(papersSubdir)) {
          if (pEntry.kind !== "file" || !pEntry.name.endsWith(".json")) {
            continue;
          }
          const rawPaper = (await readJsonFile(
            pEntry,
            `quizzes/${subdir.name}/papers/${pEntry.name}`,
          )) as Record<string, unknown>;
          const imagePaths = rawPaper?.imagePaths as
            | { aligned?: unknown }
            | undefined;
          const cleanPaper = { ...rawPaper };
          delete cleanPaper.imagePaths;
          quizPapers.push(cleanPaper as unknown as Paper);

          const paperId =
            typeof cleanPaper.id === "string" ? cleanPaper.id : "";
          if (!paperId) continue;

          let alignedHandle: WorkspaceFileHandle | undefined;
          if (typeof imagePaths?.aligned === "string") {
            const baseName = imagePaths.aligned.split("/").pop() ?? "";
            alignedHandle = alignedFilesByName.get(baseName);
          }
          if (!alignedHandle) {
            alignedHandle =
              alignedFilesByName.get(`${paperId}.jpg`) ??
              alignedFilesByName.get(`${encodeURIComponent(paperId)}.jpg`);
          }
          if (!alignedHandle) {
            const shortToken = `_${paperId.slice(0, 6)}_aligned.`;
            for (const [fname, handle] of alignedFilesByName.entries()) {
              if (fname.includes(shortToken)) {
                alignedHandle = handle;
                break;
              }
            }
          }
          if (alignedHandle) {
            budget.count += 1;
            if (budget.count > MAX_WORKSPACE_ENTRIES) {
              throw new Error(
                "Workspace folder contains too many preview files.",
              );
            }
            const imgFile = await alignedHandle.getFile();
            if (imgFile.size > 0) {
              budget.bytes += imgFile.size;
              if (budget.bytes > MAX_WORKSPACE_TOTAL_BYTES) {
                throw new Error(
                  "Workspace folder exceeds the 150 MB size limit.",
                );
              }
              const bytes = new Uint8Array(await imgFile.arrayBuffer());
              alignedPreviews[paperId] = jpegBytesToDataUrl(bytes);
            }
          }
        }
      }
      rawPapersByQuiz[quizObj.id] = quizPapers;
    }
  }

  const bundle = validateBundleShape({
    schemaVersion: WORKSPACE_BUNDLE_VERSION,
    name: rawName,
    createdAt:
      typeof folderMeta?.createdAt === "string" ? folderMeta.createdAt : nowIso,
    lastModified:
      typeof folderMeta?.lastModified === "string"
        ? folderMeta.lastModified
        : nowIso,
    classes: rawClasses,
    students: rawStudents,
    quizzes: rawQuizzes,
    papersByQuiz: rawPapersByQuiz,
  });

  return {
    bundle,
    alignedPreviews,
    sourceFormat: "legacy",
    embeddedPreviewIds: [],
  };
}

export async function readWorkspaceDirectory(
  dir: WorkspaceDirectoryHandle,
): Promise<LoadedWorkspaceFolder> {
  const entries = await listDirectoryEntries(dir);
  const entryByName = new Map(entries.map((e) => [e.name, e]));

  const manifestEntry = entryByName.get("workspace.json");
  if (manifestEntry && manifestEntry.kind === "file") {
    const budget = { bytes: 0, count: 0 };
    const parsed = await readJsonFile(manifestEntry, "workspace.json", budget);
    const validated = validateBundleShape(parsed);
    const bundle: WorkspaceBundleV1 = {
      schemaVersion: validated.schemaVersion,
      name: validated.name,
      createdAt: validated.createdAt,
      lastModified: validated.lastModified,
      classes: validated.classes,
      students: validated.students,
      quizzes: validated.quizzes,
      papersByQuiz: validated.papersByQuiz,
    };
    const validPaperIds = new Set(
      Object.values(bundle.papersByQuiz).flatMap((list) =>
        list.map((p) => p.id),
      ),
    );
    const embeddedPreviews: Record<string, string> = {};
    for (const [paperId, dataUrl] of Object.entries(
      validated.alignedPreviews ?? {},
    )) {
      if (validPaperIds.has(paperId)) {
        embeddedPreviews[paperId] = dataUrl;
      }
    }
    const alignedDir = entryByName.get("aligned");
    const diskPreviews =
      alignedDir && alignedDir.kind === "directory"
        ? await readAlignedDirectory(alignedDir, budget, validPaperIds)
        : {};
    const alignedPreviews = { ...diskPreviews, ...embeddedPreviews };
    const embeddedPreviewIds = Object.keys(embeddedPreviews);
    return {
      bundle,
      alignedPreviews,
      sourceFormat: "bundle",
      embeddedPreviewIds,
    };
  }

  if (entryByName.has("folder.json")) {
    return readLegacyWorkspaceDirectory(dir, entryByName);
  }

  const meaningfulEntries = entries.filter(
    (e) => !isIgnoredSystemEntry(e.name),
  );
  if (meaningfulEntries.length === 0) {
    const nowIso = new Date().toISOString();
    const safeName =
      validateFolderName(dir.name) === null ? dir.name.trim() : "Workspace";
    return {
      bundle: {
        schemaVersion: WORKSPACE_BUNDLE_VERSION,
        name: safeName,
        createdAt: nowIso,
        lastModified: nowIso,
        classes: [],
        students: [],
        quizzes: [],
        papersByQuiz: {},
      },
      alignedPreviews: {},
      sourceFormat: "empty",
      embeddedPreviewIds: [],
    };
  }

  throw new Error(
    "This folder does not contain an AutoGradeQuiz workspace (workspace.json). Select an existing workspace folder or an empty folder.",
  );
}

async function ensureWritePermission(
  dir: WorkspaceDirectoryHandle,
): Promise<void> {
  if (typeof dir.queryPermission === "function") {
    const current = await dir.queryPermission({ mode: "readwrite" });
    if (current === "granted") return;
  }
  if (typeof dir.requestPermission === "function") {
    const granted = await dir.requestPermission({ mode: "readwrite" });
    if (granted !== "granted") {
      throw new Error("Folder write permission was not granted.");
    }
  }
}

async function writeFileToDirectory(
  dir: WorkspaceDirectoryHandle,
  filename: string,
  data: Uint8Array | string,
): Promise<void> {
  const handle = await dir.getFileHandle(filename, { create: true });
  const writable = await handle.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (err) {
    await writable.abort?.().catch(() => {});
    throw err;
  }
}

export async function writeWorkspaceDirectory(
  dir: WorkspaceDirectoryHandle,
  bundle: WorkspaceBundleV1,
  alignedPreviews: Record<string, string>,
  guideMarkdown: string,
  dirtyPreviewIds?: ReadonlySet<string>,
): Promise<void> {
  await ensureWritePermission(dir);

  await writeFileToDirectory(dir, "README.md", guideMarkdown);

  const previewEntries = Object.entries(alignedPreviews).filter(
    ([paperId, dataUrl]) => Boolean(paperId && dataUrl),
  );
  const expectedNames = new Set(
    previewEntries.map(([paperId]) => `${encodeURIComponent(paperId)}.jpg`),
  );

  let alignedDir: WorkspaceDirectoryHandle | null = null;
  if (previewEntries.length > 0) {
    alignedDir = await dir.getDirectoryHandle("aligned", { create: true });
  } else {
    try {
      alignedDir = await dir.getDirectoryHandle("aligned", { create: false });
    } catch {
      alignedDir = null;
    }
  }

  let existingAlignedEntries: Array<
    WorkspaceFileHandle | WorkspaceDirectoryHandle
  > = [];
  if (alignedDir) {
    existingAlignedEntries = await listDirectoryEntries(alignedDir);
    const existingFileNames = new Set(
      existingAlignedEntries
        .filter((e) => e.kind === "file")
        .map((e) => e.name),
    );
    for (const [paperId, dataUrl] of previewEntries) {
      const filename = `${encodeURIComponent(paperId)}.jpg`;
      if (
        dirtyPreviewIds &&
        !dirtyPreviewIds.has(paperId) &&
        existingFileNames.has(filename)
      ) {
        continue;
      }
      await writeFileToDirectory(alignedDir, filename, base64ToBytes(dataUrl));
    }
  }

  await writeFileToDirectory(
    dir,
    "workspace.json",
    JSON.stringify(bundle, null, 2) + "\n",
  );

  if (alignedDir) {
    for (const entry of existingAlignedEntries) {
      if (
        entry.kind === "file" &&
        /\.(?:jpg|jpeg)$/i.test(entry.name) &&
        !expectedNames.has(entry.name)
      ) {
        await alignedDir.removeEntry(entry.name);
      }
    }
  }
}
