import { resolveQuizKeyForVersion } from "../../domain/keyVersion.ts";
import {
  codesMatch,
  generateUniqueStudentCodeFromSet,
  hasMinAlnum,
  normalizeCodeForMatch,
  parseFullName,
} from "../../domain/rosterRules.ts";
import type {
  ClassDetail,
  ClassRecord,
  ClassSummary,
  ClassWithCount,
  Paper,
  QuizSummary,
  Roster,
  Student,
  StudentDetail,
  StudentGradedPaperItem,
} from "../../domain/schema.ts";
import { scorePaper } from "../../domain/scoring.ts";
import {
  createId,
  type ReviewIdentityUpdate,
  type WorkspaceSession,
} from "./sessionTypes.ts";

type NextTimestampFn = () => string;

export function ensureClassInSession(
  session: WorkspaceSession,
  className: string,
  nextTimestamp: NextTimestampFn,
): ClassRecord | null {
  const trimmed = className.trim();
  if (!hasMinAlnum(trimmed, 2)) return null;
  const existing = session.classes.find(
    (c) => c.name.trim().toLowerCase() === trimmed.toLowerCase(),
  );
  if (existing) return existing;
  const created: ClassRecord = {
    id: createId(),
    name: trimmed,
    term: "",
    createdAt: nextTimestamp(),
  };
  session.classes.push(created);
  return created;
}

export function enrollStudentInClassText(
  session: WorkspaceSession,
  student: Student,
  classText: string,
  nextTimestamp: NextTimestampFn,
): string {
  const cls = ensureClassInSession(session, classText, nextTimestamp);
  if (cls && !student.classIds.includes(cls.id)) {
    student.classIds = [...student.classIds, cls.id];
  } else if (!classText.trim() && student.classIds.length > 0) {
    const first = session.classes.find((c) => c.id === student.classIds[0]);
    if (first) return first.name;
  }
  return classText;
}

export function createStudentFromOcr(
  session: WorkspaceSession,
  nameText: string,
  classText: string,
  studentCode: string,
  nextTimestamp: NextTimestampFn,
): string | null {
  const parsed = parseFullName(nameText);
  if (!parsed) return null;
  const cls = ensureClassInSession(session, classText, nextTimestamp);
  const created: Student = {
    id: createId(),
    studentCode,
    firstName: parsed.firstName,
    lastName: parsed.lastName,
    externalRef: "",
    classIds: cls ? [cls.id] : [],
    createdAt: nextTimestamp(),
  };
  session.students.push(created);
  return created.id;
}

export function syncNewPaperRoster(
  session: WorkspaceSession,
  studentCode: string,
  nameText: string,
  classText: string,
  nextTimestamp: NextTimestampFn,
): { studentId: string | null; nameText: string; classText: string } {
  if (!hasMinAlnum(studentCode, 2)) {
    return { studentId: null, nameText, classText };
  }
  const matched = session.students.find((s) =>
    codesMatch(studentCode, s.studentCode),
  );
  if (matched) {
    const resolvedName = nameText.trim()
      ? nameText
      : `${matched.lastName}, ${matched.firstName}`;
    const resolvedClass = enrollStudentInClassText(
      session,
      matched,
      classText,
      nextTimestamp,
    );
    return {
      studentId: matched.id,
      nameText: resolvedName,
      classText: resolvedClass,
    };
  }
  const createdId = createStudentFromOcr(
    session,
    nameText,
    classText,
    studentCode,
    nextTimestamp,
  );
  return { studentId: createdId, nameText, classText };
}

export function syncReviewedPaperRoster(
  session: WorkspaceSession,
  paper: Paper,
  ident: ReviewIdentityUpdate,
  nextTimestamp: NextTimestampFn,
): {
  studentId: string | null;
  studentIdText: string;
  nameText: string;
  classText: string;
} {
  const hasStudentId = ident.studentId !== undefined;
  const hasName = ident.nameText !== undefined;
  const hasClass = ident.classText !== undefined;
  const hasCode = ident.studentIdText !== undefined;

  let nextStudentId: string | null = hasStudentId
    ? ident.studentId!
    : paper.studentId;
  let nextCodeText = hasCode
    ? ident.studentIdText!.trim()
    : (paper.studentIdText ?? "");
  let nextNameText = hasName ? ident.nameText! : paper.nameText;
  let nextClassText = hasClass ? ident.classText! : paper.classText;

  const hasTextEdits = hasName || hasClass || hasCode;
  const studentLinkChanged =
    hasStudentId && nextStudentId !== paper.studentId;

  if (
    nextStudentId === null &&
    !hasStudentId &&
    hasMinAlnum(nextCodeText, 2)
  ) {
    const matched = session.students.find((s) =>
      codesMatch(nextCodeText, s.studentCode),
    );
    if (matched) {
      nextStudentId = matched.id;
    } else if (hasTextEdits) {
      const createdId = createStudentFromOcr(
        session,
        nextNameText,
        nextClassText,
        nextCodeText,
        nextTimestamp,
      );
      if (createdId) {
        nextStudentId = createdId;
      }
    }
  }

  if (nextStudentId !== null) {
    const student = session.students.find((s) => s.id === nextStudentId);
    if (!student) {
      throw new Error(`Student ${nextStudentId} not found.`);
    }
    const canonicalName = `${student.lastName}, ${student.firstName}`;
    if (studentLinkChanged) {
      if (!hasName) nextNameText = canonicalName;
      if (!hasCode) nextCodeText = student.studentCode;
      if (hasClass && hasMinAlnum(nextClassText, 2)) {
        nextClassText = enrollStudentInClassText(
          session,
          student,
          nextClassText,
          nextTimestamp,
        );
      } else if (!nextClassText.trim() && student.classIds.length > 0) {
        const firstClass = session.classes.find(
          (c) => c.id === student.classIds[0],
        );
        if (firstClass) nextClassText = firstClass.name;
      }
    } else {
      if (!hasName && !paper.nameText) {
        nextNameText = canonicalName;
      }
      if (!nextCodeText) {
        nextCodeText = student.studentCode;
      }
      if (hasTextEdits) {
        if (hasName) {
          const parsed = parseFullName(nextNameText);
          if (parsed) {
            student.firstName = parsed.firstName;
            student.lastName = parsed.lastName;
          }
        }
        const codeTaken = session.students.some(
          (s) => s.id !== student.id && codesMatch(nextCodeText, s.studentCode),
        );
        if (hasCode && hasMinAlnum(nextCodeText, 2) && !codeTaken) {
          student.studentCode = nextCodeText;
        }
        if (hasClass && hasMinAlnum(nextClassText, 2)) {
          nextClassText = enrollStudentInClassText(
            session,
            student,
            nextClassText,
            nextTimestamp,
          );
        }
      }
    }
  }

  return {
    studentId: nextStudentId,
    studentIdText: nextCodeText,
    nameText: nextNameText,
    classText: nextClassText,
  };
}

export function linkUnlinkedPapersForStudents(
  session: WorkspaceSession,
  studentsByNormCode: Map<string, Student>,
): void {
  if (studentsByNormCode.size === 0) return;
  for (const papers of Object.values(session.papersByQuiz)) {
    for (const paper of papers) {
      if (paper.studentId !== null) continue;
      const norm = normalizeCodeForMatch(paper.studentIdText);
      const matched = norm ? studentsByNormCode.get(norm) : undefined;
      if (!matched) continue;
      paper.studentId = matched.id;
      if (!paper.nameText.trim()) {
        paper.nameText = `${matched.lastName}, ${matched.firstName}`;
      }
    }
  }
}

export function readRoster(session: WorkspaceSession): Roster {
  const counts = new Map<string, number>();
  for (const student of session.students) {
    for (const cid of student.classIds) {
      counts.set(cid, (counts.get(cid) ?? 0) + 1);
    }
  }
  const classes: ClassWithCount[] = session.classes
    .map((cls) => ({
      ...structuredClone(cls),
      studentCount: counts.get(cls.id) ?? 0,
    }))
    .sort(
      (a, b) =>
        a.name.toLowerCase().localeCompare(b.name.toLowerCase()) ||
        a.name.localeCompare(b.name),
    );
  const students = session.students
    .map((s) => structuredClone(s))
    .sort(
      (a, b) =>
        a.lastName.toLowerCase().localeCompare(b.lastName.toLowerCase()) ||
        a.firstName.toLowerCase().localeCompare(b.firstName.toLowerCase()) ||
        a.studentCode.localeCompare(b.studentCode),
    );
  return { classes, students };
}

export function readClassSummaries(session: WorkspaceSession): ClassSummary[] {
  const roster = readRoster(session);
  const quizCounts = new Map<string, number>();
  for (const quiz of session.quizzes) {
    for (const cid of quiz.classIds ?? []) {
      quizCounts.set(cid, (quizCounts.get(cid) ?? 0) + 1);
    }
  }
  return roster.classes.map((cls) => ({
    ...cls,
    quizCount: quizCounts.get(cls.id) ?? 0,
  }));
}

export function readClassDetail(
  session: WorkspaceSession,
  classId: string,
  quizzes: QuizSummary[],
): ClassDetail | null {
  const roster = readRoster(session);
  const cls = roster.classes.find((c) => c.id === classId);
  if (!cls) return null;
  return {
    class: cls,
    students: roster.students.filter((s) => s.classIds.includes(classId)),
    quizzes: quizzes.filter((q) => (q.classIds ?? []).includes(classId)),
  };
}

export function saveClassInSession(
  session: WorkspaceSession,
  input: { id?: string; name: string; term?: string },
  nextTimestamp: NextTimestampFn,
): ClassWithCount {
  const trimmed = input.name.trim();
  if (!trimmed) {
    throw new Error("Class name cannot be empty.");
  }
  const existing = input.id
    ? session.classes.find((c) => c.id === input.id)
    : undefined;
  if (input.id && !existing) {
    throw new Error(`Class ${input.id} not found.`);
  }
  const targetId = existing?.id ?? input.id ?? createId();
  const conflict = session.classes.some(
    (c) =>
      c.id !== targetId &&
      c.name.trim().toLowerCase() === trimmed.toLowerCase(),
  );
  if (conflict) {
    throw new Error(`Class '${trimmed}' already exists.`);
  }
  const record: ClassRecord = {
    id: targetId,
    name: trimmed,
    term: input.term !== undefined ? input.term.trim() : (existing?.term ?? ""),
    createdAt: existing?.createdAt ?? nextTimestamp(),
  };
  session.classes = [
    ...session.classes.filter((c) => c.id !== targetId),
    record,
  ];
  const studentCount = session.students.filter((s) =>
    s.classIds.includes(targetId),
  ).length;
  return { ...structuredClone(record), studentCount };
}

export function deleteClassInSession(
  session: WorkspaceSession,
  classId: string,
): void {
  if (!session.classes.some((c) => c.id === classId)) {
    throw new Error(`Class ${classId} not found.`);
  }
  session.classes = session.classes.filter((c) => c.id !== classId);
  session.students = session.students.map((s) => ({
    ...s,
    classIds: s.classIds.filter((cid) => cid !== classId),
  }));
  session.quizzes = session.quizzes.map((q) => {
    if (!q.classIds?.includes(classId)) return q;
    const remaining = q.classIds.filter((cid) => cid !== classId);
    const next = { ...q };
    if (remaining.length > 0) {
      next.classIds = remaining;
    } else {
      delete next.classIds;
    }
    return next;
  });
}

export function readStudentDetail(
  session: WorkspaceSession,
  studentId: string,
): StudentDetail | null {
  const student = session.students.find((s) => s.id === studentId);
  if (!student) return null;
  const classById = new Map(session.classes.map((c) => [c.id, c]));
  const classes = student.classIds
    .map((cid) => classById.get(cid))
    .filter((c): c is ClassRecord => Boolean(c))
    .map((c) => structuredClone(c))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

  const gradedPapers: StudentGradedPaperItem[] = [];
  for (const quiz of session.quizzes) {
    for (const paper of session.papersByQuiz[quiz.id] ?? []) {
      if (paper.studentId !== studentId) continue;
      const resolved = resolveQuizKeyForVersion(quiz, paper.keyVersion);
      const scored = scorePaper({
        answerKey: resolved.answerKey,
        points: resolved.points,
        questionRules: resolved.questionRules,
        keyVersionFlagged: paper.keyVersionFlagged,
        answers: paper.answers,
        flags: paper.flags,
        corrections: paper.corrections,
      });
      gradedPapers.push({
        paper: structuredClone(paper),
        quiz: structuredClone(quiz),
        earnedPoints: scored.earnedPoints,
        totalPoints: scored.totalPoints,
      });
    }
  }
  gradedPapers.sort((a, b) =>
    String(b.quiz.date || b.paper.createdAt || "").localeCompare(
      String(a.quiz.date || a.paper.createdAt || ""),
    ),
  );
  return { student: structuredClone(student), classes, gradedPapers };
}

export function saveStudentInSession(
  session: WorkspaceSession,
  input: {
    id?: string;
    studentCode: string;
    firstName: string;
    lastName: string;
    externalRef?: string;
    classIds?: string[];
  },
  nextTimestamp: NextTimestampFn,
): Student {
  const code = input.studentCode.trim();
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  if (!code || !firstName || !lastName) {
    throw new Error("studentCode, firstName, and lastName are required.");
  }
  const existing = input.id
    ? session.students.find((s) => s.id === input.id)
    : undefined;
  if (input.id && !existing) {
    throw new Error(`Student ${input.id} not found.`);
  }
  const targetId = existing?.id ?? input.id ?? createId();
  const conflict = session.students.some(
    (s) => s.id !== targetId && codesMatch(code, s.studentCode),
  );
  if (conflict) {
    throw new Error(`Student code '${code}' already exists.`);
  }

  const knownClasses = new Set(session.classes.map((c) => c.id));
  const rawClasses =
    input.classIds !== undefined ? input.classIds : (existing?.classIds ?? []);
  const uniqueClasses = Array.from(new Set(rawClasses));
  for (const cid of uniqueClasses) {
    if (!knownClasses.has(cid)) {
      throw new Error(`Class ${cid} not found.`);
    }
  }

  const record: Student = {
    id: targetId,
    studentCode: code,
    firstName,
    lastName,
    externalRef:
      input.externalRef !== undefined
        ? input.externalRef.trim()
        : (existing?.externalRef ?? ""),
    classIds: uniqueClasses,
    createdAt: existing?.createdAt ?? nextTimestamp(),
  };
  session.students = [
    ...session.students.filter((s) => s.id !== targetId),
    record,
  ];

  const norm = normalizeCodeForMatch(code);
  if (norm) {
    linkUnlinkedPapersForStudents(session, new Map([[norm, record]]));
  }
  return structuredClone(record);
}

export function importStudentsInSession(
  session: WorkspaceSession,
  items: Array<{
    studentCode?: string;
    firstName: string;
    lastName: string;
    externalRef?: string;
    className?: string;
  }>,
  nextTimestamp: NextTimestampFn,
): { imported: number; skipped: number; students: Student[] } {
  const usedNormCodes = new Set(
    session.students
      .map((s) => normalizeCodeForMatch(s.studentCode))
      .filter(Boolean),
  );
  const createdStudents: Student[] = [];
  const newByNormCode = new Map<string, Student>();
  let skipped = 0;

  for (const item of items) {
    const firstName = (item.firstName ?? "").trim();
    const lastName = (item.lastName ?? "").trim();
    if (!firstName || !lastName) {
      skipped += 1;
      continue;
    }

    const rawCode = (item.studentCode ?? "").trim();
    let code: string;
    let normCode: string;
    if (rawCode) {
      normCode = normalizeCodeForMatch(rawCode);
      if (!normCode || usedNormCodes.has(normCode)) {
        skipped += 1;
        continue;
      }
      code = rawCode;
    } else {
      code = generateUniqueStudentCodeFromSet(usedNormCodes);
      normCode = normalizeCodeForMatch(code);
    }
    usedNormCodes.add(normCode);

    const className = (item.className ?? "").trim();
    const classRec = className
      ? ensureClassInSession(session, className, nextTimestamp)
      : null;

    const record: Student = {
      id: createId(),
      studentCode: code,
      firstName,
      lastName,
      externalRef: (item.externalRef ?? "").trim(),
      classIds: classRec ? [classRec.id] : [],
      createdAt: nextTimestamp(),
    };
    session.students.push(record);
    createdStudents.push(record);
    newByNormCode.set(normCode, record);
  }

  if (createdStudents.length > 0) {
    linkUnlinkedPapersForStudents(session, newByNormCode);
  }

  return {
    imported: createdStudents.length,
    skipped,
    students: createdStudents.map((s) => structuredClone(s)),
  };
}

export function deleteStudentInSession(
  session: WorkspaceSession,
  studentId: string,
): void {
  if (!session.students.some((s) => s.id === studentId)) {
    throw new Error(`Student ${studentId} not found.`);
  }
  session.students = session.students.filter((s) => s.id !== studentId);
  for (const papers of Object.values(session.papersByQuiz)) {
    for (const paper of papers) {
      if (paper.studentId === studentId) {
        paper.studentId = null;
      }
    }
  }
}
