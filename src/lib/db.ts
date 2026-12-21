/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { 
  User, Subject, Semester, Parcial, GradeRecord, Assignment, AssignmentSubmission, Institution, Exam, Submission, AppState, RecycleItem 
} from '../types';
import { backupAppState } from '../data/backupData';
export { backupAppState };

export function uid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export function now(): string {
  return new Date().toISOString();
}

export function fmtDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function fmtTime(iso?: string): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
}

export function avatarColor(name: string): string {
  const colors = ['#1a56db', '#0f7b3e', '#b45309', '#7c3aed', '#0e7490', '#be185d'];
  let h = 0;
  const target = name || 'A';
  for (let i = 0; i < target.length; i++) {
    h = (h * 31 + target.charCodeAt(i)) % colors.length;
  }
  return colors[Math.abs(h)];
}

export function avatarLetter(name: string): string {
  return (name || '?').charAt(0).toUpperCase();
}

/**
 * Genera automáticamente un código único para un estudiante (4 caracteres alfanuméricos en mayúscula).
 */
export function generateStudentCode(existingUsers: User[] = []): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let code = '';
  let attempts = 0;
  do {
    code = Array.from({ length: 4 }, () => chars.charAt(Math.floor(Math.random() * chars.length))).join('');
    attempts++;
  } while (existingUsers.some(u => (u.codigo || '').toUpperCase() === code) && attempts < 1000);
  return code;
}

/**
 * Genera automáticamente un código para una asignatura basado en su nombre o secuencia (ej. MAT-101, QUI-102, ASG-103).
 */
export function generateSubjectCode(nombre: string, existingSubjects: Subject[] = []): string {
  try {
    // Limpiar nombre y remover acentos
    const clean = (nombre || '')
      .trim()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9\s]/g, "");

    const words = clean.split(/\s+/).filter(Boolean);
    let prefix = 'ASG';

    if (words.length >= 3) {
      prefix = words.slice(0, 3).map(w => w[0]).join('');
    } else if (words.length === 2) {
      prefix = (words[0].substring(0, 2) + words[1].substring(0, 1)).padEnd(3, 'X');
    } else if (words.length === 1 && words[0].length >= 3) {
      prefix = words[0].substring(0, 3);
    } else if (words.length === 1 && words[0].length > 0) {
      prefix = words[0].padEnd(3, 'X');
    }

    if (!prefix || prefix.length < 3) {
      prefix = (prefix || 'ASG').padEnd(3, 'X');
    }

    // Filtrar de manera segura únicamente objetos válidos con código
    const safeList = Array.isArray(existingSubjects)
      ? existingSubjects.filter((s): s is Subject => Boolean(s && typeof s === 'object' && s.codigo))
      : [];

    let num = 101;
    while (safeList.some(s => (s.codigo || '').toUpperCase().trim() === `${prefix}-${num}`)) {
      num++;
    }

    return `${prefix}-${num}`;
  } catch (err) {
    console.warn('Error generating subject code safely, falling back:', err);
    return `ASG-${Math.floor(100 + Math.random() * 899)}`;
  }
}

/**
 * Genera automáticamente un código para un semestre basado en su nombre o el año actual (ej. SEM-26A, SEM-26B, SEM-27A).
 */
export function generateSemesterCode(nombre: string, existingSemesters: Semester[] = []): string {
  try {
    const currentYear = new Date().getFullYear();
    const yearSuffix = currentYear.toString().slice(-2); // "26"

    // Intentar detectar si el nombre contiene año (ej: 2026, 2027) y período (I, II, 1, 2, A, B)
    const clean = (nombre || '').trim().toUpperCase();
    const yearMatch = clean.match(/(?:20)?(\d{2})/);
    const detectedYear = yearMatch ? yearMatch[1] : yearSuffix;

    let period = 'A';
    if (clean.includes('-II') || clean.includes(' II') || clean.includes('-2') || clean.includes(' 2') || clean.includes('-B') || clean.includes(' B')) {
      period = 'B';
    } else if (clean.includes('-III') || clean.includes(' III') || clean.includes('-3') || clean.includes(' C')) {
      period = 'C';
    } else if (clean.includes('-I') || clean.includes(' I') || clean.includes('-1') || clean.includes(' A')) {
      period = 'A';
    } else {
      const safeSemesters = Array.isArray(existingSemesters)
        ? existingSemesters.filter((s): s is Semester => Boolean(s && typeof s === 'object'))
        : [];
      const countForYear = safeSemesters.filter(s => (s.codigo || '').includes(detectedYear)).length;
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      period = alphabet[countForYear % alphabet.length] || 'A';
    }

    let code = `SEM-${detectedYear}${period}`;
    let counter = 1;
    const safeSemesters = Array.isArray(existingSemesters)
      ? existingSemesters.filter((s): s is Semester => Boolean(s && typeof s === 'object' && s.codigo))
      : [];

    while (safeSemesters.some(s => (s.codigo || '').toUpperCase().trim() === code)) {
      code = `SEM-${detectedYear}${period}${counter}`;
      counter++;
    }

    return code;
  } catch (err) {
    console.warn('Error generating semester code safely, falling back:', err);
    return `SEM-${new Date().getFullYear().toString().slice(-2)}A`;
  }
}

export function sanitizeUserAsignaturas(users: User[], subjects: Subject[]): User[] {
  const validSubIds = new Set<string>();
  const nameToIdMap = new Map<string, string>();
  (subjects || []).forEach(s => {
    if (s && s.id) {
      validSubIds.add(s.id);
      if (s.nombre) {
        nameToIdMap.set(s.nombre.toLowerCase().trim(), s.id);
      }
    }
  });

  return (users || []).map(u => {
    if (!u) return u;
    const rawAsg = Array.isArray(u.asignaturas) ? u.asignaturas : [];
    const cleanAsg: string[] = [];

    rawAsg.forEach(asg => {
      if (!asg || typeof asg !== 'string') return;
      const cleanItem = asg.trim();
      // Explicitly remove phantom / invalid default IDs
      if (cleanItem === '1a098f29063_36705202' || cleanItem === '1a098f1b4d4_ae34adfd' || cleanItem === '1a098efffdd_ce06e4fb') {
        return;
      }
      if (cleanItem === 'sub-intro-at') {
        const intro = (subjects || []).find(s => (s.nombre || '').toLowerCase().includes('introducción al a.t') || s.codigo === 'IAT-101');
        if (intro) cleanAsg.push(intro.id);
        return;
      }
      if (validSubIds.has(cleanItem)) {
        cleanAsg.push(cleanItem);
      } else {
        const mappedId = nameToIdMap.get(cleanItem.toLowerCase());
        if (mappedId) {
          cleanAsg.push(mappedId);
        }
      }
    });

    return {
      ...u,
      asignaturas: Array.from(new Set(cleanAsg))
    };
  });
}

export function isBlankSemesterValue(val?: string): boolean {
  const norm = normalizeString(val);
  if (!norm) return true;
  return (
    norm === 'sin semestre' ||
    norm === 'sin_semestre' ||
    norm === 'sin asignar' ||
    norm === 'por definir' ||
    norm === 'ninguno' ||
    norm === 'ninguna' ||
    norm === 'n/a' ||
    norm === 'na' ||
    norm === 's/s'
  );
}

export function resolveStudentSemester(studentSem: string | undefined, semesters: Semester[]): Semester | undefined {
  if (isBlankSemesterValue(studentSem)) return undefined;
  const clean = normalizeString(studentSem);
  return (semesters || []).find(s =>
    s && (
      s.id === studentSem ||
      (s.nombre && normalizeString(s.nombre) === clean) ||
      (s.codigo && normalizeString(s.codigo) === clean)
    )
  );
}

/**
 * Compara dos valores de semestre (ID, código o nombre) de forma estricta y canónica,
 * evitando falsos positivos por subcadenas (ej. "Semestre I" nunca coincide con "Semestre II/III/IV").
 */
export function areSemestersEquivalent(
  semA?: string,
  semB?: string,
  semesters: Semester[] = []
): boolean {
  if (isBlankSemesterValue(semA) || isBlankSemesterValue(semB)) return false;

  const resolvedA = resolveStudentSemester(semA, semesters);
  const resolvedB = resolveStudentSemester(semB, semesters);

  if (resolvedA && resolvedB && resolvedA.id === resolvedB.id) {
    return true;
  }

  const labelA = resolvedA ? (resolvedA.nombre || resolvedA.codigo || semA!) : semA!;
  const labelB = resolvedB ? (resolvedB.nombre || resolvedB.codigo || semB!) : semB!;

  const normA = normalizeString(labelA);
  const normB = normalizeString(labelB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  const keyA = normalizeSemesterCanonicalKey(labelA);
  const keyB = normalizeSemesterCanonicalKey(labelB);
  return Boolean(keyA && keyB && keyA === keyB);
}

/**
 * Resuelve el semestre efectivo de un estudiante sin recurrir a coincidencia difusa por nombre.
 */
export function resolveEffectiveStudentSemester(
  student: User | null | undefined,
  users: User[] = []
): string {
  if (!student) return '';
  if (!isBlankSemesterValue(student.semestre)) {
    return (student.semestre || '').trim();
  }

  const cleanEmail = (student.email || '').trim().toLowerCase();
  const cleanCedula = (student.cedula || '').trim();
  const sibling = (users || []).find(u => {
    if (!u || u.id === student.id || u.rol !== 'estudiante' || isBlankSemesterValue(u.semestre)) {
      return false;
    }
    const uEmail = (u.email || '').trim().toLowerCase();
    const uCedula = (u.cedula || '').trim();
    return Boolean(
      (cleanEmail && uEmail && uEmail === cleanEmail) ||
      (cleanCedula && cleanCedula.length >= 4 && uCedula === cleanCedula)
    );
  });

  return sibling && sibling.semestre ? sibling.semestre.trim() : '';
}

/**
 * Devuelve únicamente las asignaturas explícitamente asignadas al estudiante (sin fallback por semestre).
 * Si el estudiante tiene semestre asignado, descarta asignaturas que pertenezcan a otro semestre.
 */
export function getStudentExplicitAssignedSubjects(
  student: User | null | undefined,
  subjects: Subject[] = [],
  semesters: Semester[] = [],
  users: User[] = []
): Subject[] {
  if (!student) return [];

  const cleanEmail = (student.email || '').trim().toLowerCase();
  const cleanCedula = (student.cedula || '').trim();
  const combinedAsignaturas = new Set<string>();

  const collectFrom = (list?: string[]) => {
    (list || []).forEach(item => {
      if (typeof item === 'string' && item.trim()) {
        combinedAsignaturas.add(item.trim());
      }
    });
  };

  collectFrom(student.asignaturas);
  (users || []).forEach(u => {
    if (!u || u.rol !== 'estudiante') return;
    if (u.id === student.id) {
      collectFrom(u.asignaturas);
      return;
    }
    const uEmail = (u.email || '').trim().toLowerCase();
    const uCedula = (u.cedula || '').trim();
    if (
      (cleanEmail && uEmail && uEmail === cleanEmail) ||
      (cleanCedula && cleanCedula.length >= 4 && uCedula === cleanCedula)
    ) {
      collectFrom(u.asignaturas);
    }
  });

  if (combinedAsignaturas.size === 0) return [];

  const normalizedAsg = new Set(Array.from(combinedAsignaturas).map(a => normalizeString(a)).filter(Boolean));
  const studentSem = resolveEffectiveStudentSemester(student, users);

  return (subjects || []).filter(s => {
    if (!s || !s.id) return false;
    const isExplicitlyAssigned =
      combinedAsignaturas.has(s.id) ||
      (s.nombre ? normalizedAsg.has(normalizeString(s.nombre)) : false) ||
      (s.codigo ? normalizedAsg.has(normalizeString(s.codigo)) : false);

    if (!isExplicitlyAssigned) return false;

    if (studentSem && !isBlankSemesterValue(s.semestre)) {
      return areSemestersEquivalent(studentSem, s.semestre, semesters);
    }

    return true;
  });
}

/**
 * Valida estrictamente si un estudiante puede ver y presentar un examen:
 * 1. El examen debe estar activo.
 * 2. El estudiante debe tener un semestre válido asignado.
 * 3. El estudiante debe tener materias asignadas explícitamente (los nuevos sin asignar ven 0 exámenes).
 * 4. El semestre del examen y el de su materia deben coincidir exactamente con el semestre del estudiante.
 * 5. La materia del examen debe estar dentro de las asignaturas explícitas del estudiante.
 */
export function canStudentAccessExam(
  student: User | null | undefined,
  exam: Exam | null | undefined,
  subjects: Subject[] = [],
  semesters: Semester[] = [],
  parciales: Parcial[] = [],
  users: User[] = []
): boolean {
  if (!exam) return false;
  if (!student || student.rol !== 'estudiante') return true;
  if (exam.estado !== 'activo') return false;

  const studentSem = resolveEffectiveStudentSemester(student, users);
  if (!studentSem) return false;

  const explicitSubjects = getStudentExplicitAssignedSubjects(student, subjects, semesters, users);
  if (explicitSubjects.length === 0) return false;

  const examSem = resolveExamSemester(exam, subjects, semesters, parciales);
  if (!areSemestersEquivalent(studentSem, examSem, semesters)) {
    return false;
  }

  const assignedIds = new Set(explicitSubjects.map(s => s.id));
  const assignedNames = new Set(explicitSubjects.map(s => normalizeString(s.nombre)).filter(Boolean));
  const assignedCodes = new Set(explicitSubjects.map(s => normalizeString(s.codigo)).filter(Boolean));

  const eMatRaw = (exam.materia || '').trim();
  const eMatNorm = normalizeString(exam.materia);

  const matchedSubjectInCatalog = (subjects || []).find(s =>
    s && (
      s.id === eMatRaw ||
      (s.nombre && normalizeString(s.nombre) === eMatNorm) ||
      (s.codigo && normalizeString(s.codigo) === eMatNorm)
    )
  );

  if (
    matchedSubjectInCatalog &&
    !isBlankSemesterValue(matchedSubjectInCatalog.semestre) &&
    !areSemestersEquivalent(studentSem, matchedSubjectInCatalog.semestre, semesters)
  ) {
    return false;
  }

  if (eMatRaw && assignedIds.has(eMatRaw)) return true;
  if (matchedSubjectInCatalog && assignedIds.has(matchedSubjectInCatalog.id)) return true;
  if (eMatNorm && (assignedNames.has(eMatNorm) || assignedCodes.has(eMatNorm))) return true;

  return false;
}

export function getStudentAssignedSubjects(student: User | null | undefined, subjects: Subject[], semesters: Semester[]): Subject[] {
  if (!student) return [];
  const userAsignaturas = student.asignaturas || [];
  const assignedByIdOrName = (subjects || []).filter(s => {
    if (!s || !s.id) return false;
    if (userAsignaturas.includes(s.id)) return true;
    if (userAsignaturas.some(asg => typeof asg === 'string' && normalizeString(asg) === normalizeString(s.nombre))) return true;
    return false;
  });

  if (assignedByIdOrName.length > 0) {
    return assignedByIdOrName;
  }

  // Fallback for MisMaterias display: if student has a valid semester, return ONLY subjects of that exact semester
  if (!isBlankSemesterValue(student.semestre)) {
    const semesterSubs = (subjects || []).filter(s => {
      if (!s || !s.id || isBlankSemesterValue(s.semestre)) return false;
      return areSemestersEquivalent(student.semestre, s.semestre, semesters);
    });
    if (semesterSubs.length > 0) {
      return semesterSubs;
    }
  }

  return [];
}

/**
 * Resuelve todos los IDs de usuario que pertenecen a la misma persona
 * (por ID exacto, correo normalizado, nombre normalizado o cédula).
 */
export function getAllMatchingUserIds(user: User | null | undefined, users: User[] = []): string[] {
  if (!user) return [];
  const ids = new Set<string>([user.id]);
  const cleanEmail = (user.email || '').trim().toLowerCase();
  const cleanName = normalizeString(user.nombre);
  const cleanCedula = (user.cedula || '').trim();

  (users || []).forEach(u => {
    if (!u || !u.id) return;
    if (u.id === user.id) {
      ids.add(u.id);
      return;
    }
    const uEmail = (u.email || '').trim().toLowerCase();
    const uName = normalizeString(u.nombre);
    const uCedula = (u.cedula || '').trim();
    if (
      (cleanEmail && uEmail && uEmail === cleanEmail) ||
      (cleanName && cleanName.length >= 3 && uName === cleanName) ||
      (cleanCedula && cleanCedula.length >= 4 && uCedula === cleanCedula)
    ) {
      ids.add(u.id);
    }
  });

  return Array.from(ids);
}

/**
 * Resuelve las asignaturas asignadas a un usuario independientemente de su rol:
 * - Docente / Admin: combina `subject.docenteId` (incluyendo IDs equivalentes del mismo usuario)
 *   y `user.asignaturas` (por ID, nombre o código).
 * - Estudiante: delega en `getStudentAssignedSubjects` contemplando cuentas equivalentes.
 */
export function getUserAssignedSubjects(
  user: User | null | undefined,
  subjects: Subject[] = [],
  semesters: Semester[] = [],
  users: User[] = []
): Subject[] {
  if (!user) return [];
  const matchingIds = new Set(getAllMatchingUserIds(user, users));
  const matchingUsers = (users || []).filter(u => u && matchingIds.has(u.id));
  const combinedAsignaturas = new Set<string>();
  const addAsg = (list?: string[]) => {
    (list || []).forEach(item => {
      if (typeof item === 'string' && item.trim()) {
        combinedAsignaturas.add(item.trim());
      }
    });
  };
  addAsg(user.asignaturas);
  matchingUsers.forEach(mu => addAsg(mu.asignaturas));

  if (user.rol === 'estudiante') {
    const mergedStudent: User = {
      ...user,
      asignaturas: Array.from(combinedAsignaturas)
    };
    return getStudentAssignedSubjects(mergedStudent, subjects, semesters);
  }

  const normalizedAsg = new Set(Array.from(combinedAsignaturas).map(a => normalizeString(a)));

  return (subjects || []).filter(s => {
    if (!s || !s.id) return false;
    if (s.docenteId && matchingIds.has(s.docenteId)) return true;
    if (combinedAsignaturas.has(s.id)) return true;
    const subNameNorm = normalizeString(s.nombre);
    const subCodeNorm = normalizeString(s.codigo);
    if (subNameNorm && normalizedAsg.has(subNameNorm)) return true;
    if (subCodeNorm && normalizedAsg.has(subCodeNorm)) return true;
    return false;
  });
}

export const EXTRA_ATTEMPTS_KEY = '__extraAttemptsAdded';
export const EXTRA_ATTEMPTS_META_KEY = '__extraAttemptsMeta';

export interface ExtraAttemptMeta {
  by?: string;
  at?: string;
  reason?: string;
}

export interface StudentExamAttemptStatus {
  usedAttempts: number;
  baseAttempts: number;
  extraGranted: number;
  totalAllowed: number;
  remainingAttempts: number;
  canTake: boolean;
  isUnlimited: boolean;
  hasTeacherGrant: boolean;
  grantReason?: string;
  grantedBy?: string;
  grantedAt?: string;
  studentSubmissions: Submission[];
  latestSubmission?: Submission;
}

export function getStudentExamAttemptStatus(
  student: User | null | undefined,
  exam: Exam | null | undefined,
  submissions: Submission[] = [],
  users: User[] = []
): StudentExamAttemptStatus {
  const rawIntentos = exam?.intentos;
  const parsedIntentos = typeof rawIntentos === 'number'
    ? rawIntentos
    : (rawIntentos !== undefined && rawIntentos !== null && rawIntentos !== '' ? Number(rawIntentos) : 1);
  const baseAttempts = isNaN(parsedIntentos) ? 1 : Math.max(0, parsedIntentos);
  const isUnlimited = baseAttempts === 0;

  if (!student || !exam) {
    return {
      usedAttempts: 0,
      baseAttempts,
      extraGranted: 0,
      totalAllowed: baseAttempts,
      remainingAttempts: isUnlimited ? Infinity : baseAttempts,
      canTake: false,
      isUnlimited,
      hasTeacherGrant: false,
      studentSubmissions: [],
    };
  }

  const matchingIds = new Set(getAllMatchingUserIds(student, users));
  const studentSubmissions = (submissions || [])
    .filter(s => s && s.id && s.examenId === exam.id && matchingIds.has(s.estudianteId))
    .sort((a, b) => parseSafeTimestamp(a.fecha || a.gradedAt) - parseSafeTimestamp(b.fecha || b.gradedAt));

  let extraGranted = 0;
  let latestMeta: ExtraAttemptMeta | undefined;
  let latestMetaTs = -1;

  studentSubmissions.forEach(sub => {
    const comments = sub.manualComments || {};
    const rawExtra = comments[EXTRA_ATTEMPTS_KEY];
    if (rawExtra !== undefined) {
      const n = parseInt(String(rawExtra), 10);
      if (!isNaN(n) && n > 0) {
        extraGranted += n;
      }
    }
    const rawMeta = comments[EXTRA_ATTEMPTS_META_KEY];
    if (rawMeta) {
      try {
        const parsed = typeof rawMeta === 'string' ? JSON.parse(rawMeta) : rawMeta;
        const ts = parseSafeTimestamp(parsed?.at || sub.gradedAt || sub.fecha);
        if (ts >= latestMetaTs) {
          latestMetaTs = ts;
          latestMeta = parsed;
        }
      } catch {}
    }
  });

  const usedAttempts = studentSubmissions.length;
  const totalAllowed = isUnlimited ? 0 : (baseAttempts + extraGranted);
  const remainingAttempts = isUnlimited ? Infinity : Math.max(0, totalAllowed - usedAttempts);
  const canTake = isUnlimited ? true : remainingAttempts > 0;
  const latestSubmission = studentSubmissions[studentSubmissions.length - 1];

  return {
    usedAttempts,
    baseAttempts,
    extraGranted,
    totalAllowed,
    remainingAttempts,
    canTake,
    isUnlimited,
    hasTeacherGrant: extraGranted > 0,
    grantReason: latestMeta?.reason,
    grantedBy: latestMeta?.by,
    grantedAt: latestMeta?.at,
    studentSubmissions,
    latestSubmission,
  };
}

export const SEMESTRES_OFICIALES = [
  'Semestre I',
  'Semestre II',
  'Semestre III',
  'Semestre IV',
  'Semestre V',
  'Semestre VI',
  'Semestre VII',
  'Semestre VIII',
  'Semestre IX'
];

export function resolveExamSemester(
  exam: Exam,
  subjects: Subject[] = [],
  semesters: Semester[] = [],
  parciales: Parcial[] = []
): string {
  if (!exam) return 'Semestre I';

  // 1. Direct property on exam
  if (exam.semestre) {
    const sem = (semesters || []).find(s => s && (s.id === exam.semestre || (s.nombre && s.nombre.toLowerCase().trim() === exam.semestre!.toLowerCase().trim())));
    if (sem) return sem.nombre;
    const matchOfficial = SEMESTRES_OFICIALES.find(so => so.toLowerCase() === exam.semestre!.toLowerCase().trim());
    if (matchOfficial) return matchOfficial;
    return exam.semestre;
  }

  // 2. Through linked Parcial
  if (exam.parcialId) {
    const p = (parciales || []).find(item => item && item.id === exam.parcialId);
    if (p) {
      if (p.semestre) {
        const sem = (semesters || []).find(s => s && (s.id === p.semestre || (s.nombre && s.nombre.toLowerCase().trim() === p.semestre.toLowerCase().trim())));
        if (sem) return sem.nombre;
        const matchOfficial = SEMESTRES_OFICIALES.find(so => so.toLowerCase() === p.semestre.toLowerCase().trim());
        if (matchOfficial) return matchOfficial;
      }
      if (p.asignatura) {
        const subj = (subjects || []).find(s => s && (s.id === p.asignatura || (s.nombre && s.nombre.toLowerCase().trim() === p.asignatura.toLowerCase().trim())));
        if (subj && subj.semestre) {
          const sem = (semesters || []).find(s => s && (s.id === subj.semestre || (s.nombre && s.nombre.toLowerCase().trim() === subj.semestre!.toLowerCase().trim())));
          if (sem) return sem.nombre;
          const matchOfficial = SEMESTRES_OFICIALES.find(so => so.toLowerCase() === subj.semestre!.toLowerCase().trim());
          if (matchOfficial) return matchOfficial;
          return subj.semestre;
        }
      }
    }
  }

  // 3. Through exam.materia
  if (exam.materia) {
    const cleanMat = (exam.materia || '').toLowerCase().trim();
    const subj = (subjects || []).find(s => 
      s && (
        s.id === exam.materia || 
        (s.nombre && s.nombre.toLowerCase().trim() === cleanMat) || 
        (s.codigo && s.codigo.toLowerCase().trim() === cleanMat)
      )
    );
    if (subj && subj.semestre) {
      const sem = (semesters || []).find(s => s && (s.id === subj.semestre || (s.nombre && s.nombre.toLowerCase().trim() === subj.semestre!.toLowerCase().trim())));
      if (sem) return sem.nombre;
      const matchOfficial = SEMESTRES_OFICIALES.find(so => so.toLowerCase() === subj.semestre!.toLowerCase().trim());
      if (matchOfficial) return matchOfficial;
      return subj.semestre;
    }
  }

  // 4. By searching subject names in exam.titulo
  const cleanTitle = (exam.titulo || '').toLowerCase().trim();
  for (const s of (subjects || [])) {
    if (!s || !s.nombre) continue;
    const sName = s.nombre.toLowerCase().trim();
    if (sName.length >= 3 && cleanTitle.includes(sName)) {
      if (s.semestre) {
        const sem = (semesters || []).find(sem => sem && (sem.id === s.semestre || (sem.nombre && sem.nombre.toLowerCase().trim() === s.semestre!.toLowerCase().trim())));
        if (sem) return sem.nombre;
        const matchOfficial = SEMESTRES_OFICIALES.find(so => so.toLowerCase() === s.semestre!.toLowerCase().trim());
        if (matchOfficial) return matchOfficial;
        return s.semestre;
      }
    }
  }

  // 5. Special keyword matching in title
  if (cleanTitle.includes('teologia') || cleanTitle.includes('etica') || cleanTitle.includes('antiguo testamento') || cleanTitle.includes('educacion cristiana i')) {
    return 'Semestre I';
  }
  if (cleanTitle.includes('cristologia') || cleanTitle.includes('geografia biblica') || cleanTitle.includes('nuevo testamento') || cleanTitle.includes('educacion cristiana ii')) {
    return 'Semestre II';
  }
  if (cleanTitle.includes('espiritu santo') || cleanTitle.includes('controversia') || cleanTitle.includes('pentateuco') || cleanTitle.includes('hermeneutica')) {
    return 'Semestre III';
  }
  if (cleanTitle.includes('homiletica') || cleanTitle.includes('libros historicos') || cleanTitle.includes('doctrina del hombre')) {
    return 'Semestre IV';
  }
  if (cleanTitle.includes('consejeria') || cleanTitle.includes('epistolas paulinas')) {
    return 'Semestre V';
  }
  if (cleanTitle.includes('profetas mayores') || cleanTitle.includes('evangelios')) {
    return 'Semestre VI';
  }
  if (cleanTitle.includes('apocalipsis') || cleanTitle.includes('escatologia')) {
    return 'Semestre VII';
  }

  return 'Semestre I';
}

export function exportFullBackupState(state: AppState): void {
  try {
    const exportPayload = {
      metadata: {
        version: '2026.1',
        exportedAt: new Date().toISOString(),
        institution: state.institutions?.[0]?.nombre || 'Instituto Bíblico',
        summary: {
          subjects: state.subjects?.length || 0,
          semesters: state.semesters?.length || 0,
          parciales: state.parciales?.length || 0,
          users: state.users?.length || 0,
          exams: state.exams?.length || 0,
          gradeRecords: state.gradeRecords?.length || 0,
          assignments: state.assignments?.length || 0
        }
      },
      users: state.users || [],
      institutions: state.institutions || [],
      subjects: state.subjects || [],
      semesters: state.semesters || [],
      parciales: state.parciales || [],
      exams: state.exams || [],
      submissions: state.submissions || [],
      gradeRecords: state.gradeRecords || [],
      assignments: state.assignments || [],
      assignmentSubmissions: state.assignmentSubmissions || []
    };

    const jsonStr = JSON.stringify(exportPayload, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStr = new Date().toISOString().split('T')[0];
    a.href = url;
    a.download = `respaldo_completo_instituto_${dateStr}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error('Error exporting full backup:', err);
    throw err;
  }
}

export function validateAndParseBackup(jsonString: string): AppState {
  const parsed = JSON.parse(jsonString);
  const target = parsed.users ? parsed : (parsed.data || parsed);
  
  const ensureArray = <T>(val: any): T[] => Array.isArray(val) ? val : [];

  const restoredState: AppState = {
    users: ensureArray(target.users),
    institutions: ensureArray(target.institutions),
    subjects: ensureArray(target.subjects),
    semesters: ensureArray(target.semesters),
    parciales: ensureArray(target.parciales),
    exams: ensureArray(target.exams),
    submissions: ensureArray(target.submissions),
    gradeRecords: ensureArray(target.gradeRecords),
    assignments: ensureArray(target.assignments),
    assignmentSubmissions: ensureArray(target.assignmentSubmissions)
  };

  // Restore deleted IDs protection
  const backupIds = new Set<string>();
  const keys: (keyof AppState)[] = [
    'users', 'institutions', 'subjects', 'semesters', 'parciales',
    'exams', 'submissions', 'gradeRecords', 'assignments', 'assignmentSubmissions'
  ];
  keys.forEach(k => {
    (restoredState[k] as any[]).forEach(item => {
      if (item && item.id) backupIds.add(item.id);
    });
  });
  const existingDeleted = getDeletedIds();
  backupIds.forEach(id => existingDeleted.delete(id));
  try {
    safeStorage.setItem('ep_deleted_ids', JSON.stringify(Array.from(existingDeleted)));
  } catch (e) {
    console.warn('Failed to update ep_deleted_ids:', e);
  }

  saveState(restoredState);
  return restoredState;
}

export function restoreBackupState(): AppState {
  const backup = buildDefaultSeedData();
  const deletedIds = getDeletedIds();
  const keys: (keyof AppState)[] = [
    'users',
    'institutions',
    'subjects',
    'semesters',
    'parciales',
    'exams',
    'submissions',
    'gradeRecords',
    'assignments',
    'assignmentSubmissions'
  ];
  keys.forEach(k => {
    (backup[k] as any) = ((backup[k] || []) as any[]).filter(item => item && item.id && !deletedIds.has(item.id));
  });

  saveState(backup);
  return backup;
}

const memoryStore = new Map<string, string>();
export const safeStorage = {
  getItem: (key: string): string | null => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) return window.localStorage.getItem(key);
      if (typeof localStorage !== 'undefined') return localStorage.getItem(key);
    } catch {}
    return memoryStore.get(key) ?? null;
  },
  setItem: (key: string, val: string): void => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, val);
        return;
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, val);
        return;
      }
    } catch {}
    memoryStore.set(key, val);
  },
  removeItem: (key: string): void => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
        return;
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(key);
        return;
      }
    } catch {}
    memoryStore.delete(key);
  }
};

export const PROTECTED_IDS = new Set<string>(['u-admin', 'u-1', 'inst-1', 'muecvgv0']);

export function buildDefaultSeedData(): AppState {
  return JSON.parse(JSON.stringify(backupAppState));
}

export function getDeletedIds(): Set<string> {
  try {
    const raw = safeStorage.getItem('ep_deleted_ids');
    const set = new Set<string>(raw ? JSON.parse(raw) : []);
    PROTECTED_IDS.forEach(id => set.delete(id));
    return set;
  } catch (e) {
    return new Set();
  }
}

export function markAsDeleted(id: string) {
  if (!id || PROTECTED_IDS.has(id)) return;
  try {
    const deleted = getDeletedIds();
    deleted.add(id);
    safeStorage.setItem('ep_deleted_ids', JSON.stringify(Array.from(deleted)));
  } catch (e) {
    console.error('Failed to mark entity as deleted', e);
  }
}

export function unmarkAsDeleted(id: string) {
  if (!id) return;
  try {
    const deleted = getDeletedIds();
    deleted.delete(id);
    safeStorage.setItem('ep_deleted_ids', JSON.stringify(Array.from(deleted)));
  } catch (e) {
    console.error('Failed to unmark entity as deleted', e);
  }
}

export function getRecycleBin(): RecycleItem[] {
  try {
    const raw = safeStorage.getItem('ep_recycle_bin');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export function saveRecycleBin(items: RecycleItem[]): void {
  try {
    safeStorage.setItem('ep_recycle_bin', JSON.stringify(items || []));
  } catch (e) {
    console.warn('Failed to save recycle bin locally:', e);
  }
}

export function getInitialState(): AppState {
  const defaults = buildDefaultSeedData();
  const deletedIds = getDeletedIds();
  const recycleBin = getRecycleBin();
  const recycleBinIds = new Set(recycleBin.map(r => r.originalId));

  const isInitialized = safeStorage.getItem('ep_initialized') === 'true';

  // Helper para cargar una colección sin resucitar eliminados ni reciclados
  const loadCollection = (key: string, defaultItems: any[] = []) => {
    try {
      const raw = safeStorage.getItem(key);
      if (raw !== null) {
        const loaded: any[] = JSON.parse(raw);
        if (Array.isArray(loaded)) {
          return loaded.filter(item => item && item.id && !deletedIds.has(item.id) && !recycleBinIds.has(item.id));
        }
      }
      // Solo recurrir a defaultItems si la app nunca ha sido inicializada
      if (!isInitialized) {
        return defaultItems.filter(item => item && item.id && !deletedIds.has(item.id) && !recycleBinIds.has(item.id));
      }
      return [];
    } catch (e) {
      return !isInitialized ? defaultItems.filter(item => item && item.id && !deletedIds.has(item.id) && !recycleBinIds.has(item.id)) : [];
    }
  };

  const users = loadCollection('ep_users', defaults.users);
  const institutions = loadCollection('ep_instituciones', defaults.institutions);
  const subjects = loadCollection('ep_subjects', defaults.subjects);
  const semesters = loadCollection('ep_semesters', defaults.semesters);
  const parciales = loadCollection('ep_parciales', defaults.parciales);
  const exams = loadCollection('ep_exams', defaults.exams);
  const submissions = loadCollection('ep_submissions', defaults.submissions);
  const gradeRecords = loadCollection('ep_notas', defaults.gradeRecords);
  const assignments = loadCollection('ep_trabajos', defaults.assignments);
  const assignmentSubmissions = loadCollection('ep_entregas_trabajos', defaults.assignmentSubmissions);

  // Si es la primera vez que se ejecuta la app (sin datos locales), inicializar con defaults
  if (!isInitialized && users.length === 0) {
    const freshDefaults = buildDefaultSeedData();
    const cleanFresh: AppState = {
      users: (freshDefaults.users || []).filter(u => !deletedIds.has(u.id) && !recycleBinIds.has(u.id)),
      institutions: (freshDefaults.institutions || []).filter(i => !deletedIds.has(i.id) && !recycleBinIds.has(i.id)),
      subjects: (freshDefaults.subjects || []).filter(s => !deletedIds.has(s.id) && !recycleBinIds.has(s.id)),
      semesters: (freshDefaults.semesters || []).filter(s => !deletedIds.has(s.id) && !recycleBinIds.has(s.id)),
      parciales: (freshDefaults.parciales || []).filter(p => !deletedIds.has(p.id) && !recycleBinIds.has(p.id)),
      exams: (freshDefaults.exams || []).filter(e => !deletedIds.has(e.id) && !recycleBinIds.has(e.id)),
      submissions: (freshDefaults.submissions || []).filter(s => !deletedIds.has(s.id) && !recycleBinIds.has(s.id)),
      gradeRecords: (freshDefaults.gradeRecords || []).filter(g => !deletedIds.has(g.id) && !recycleBinIds.has(g.id)),
      assignments: (freshDefaults.assignments || []).filter(a => !deletedIds.has(a.id) && !recycleBinIds.has(a.id)),
      assignmentSubmissions: (freshDefaults.assignmentSubmissions || []).filter(a => !deletedIds.has(a.id) && !recycleBinIds.has(a.id)),
      recycleBin
    };
    saveState(cleanFresh);
    return cleanFresh;
  }

  const rawState: AppState = {
    users: sanitizeUserAsignaturas(users, subjects),
    institutions,
    subjects,
    semesters,
    parciales,
    exams,
    submissions,
    gradeRecords,
    assignments,
    assignmentSubmissions,
    recycleBin
  };

  return rawState;
}

/**
 * Normaliza cadenas de texto para comparación segura (sin acentos, minúsculas, espacios colapsados)
 */
export function normalizeString(str?: string): string {
  if (!str) return '';
  return str
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Clave canónica unificada para materias bíblicas/teológicas.
 * Resuelve abreviaturas comunes (AT / Antiguo Testamento / Antiguo T, NT / Nuevo Testamento),
 * errores ortográficos (hitoricos / historicos), numerales romanos y conectores.
 */
export function normalizeSubjectCanonicalKey(name?: string, codigo?: string): string {
  const norm = normalizeString(name);
  if (!norm && !codigo) return '';

  let key = norm;

  // Unificar abreviaturas bíblicas fundamentales
  key = key.replace(/\b(a\.?\s*t\.?|antiguo\s+t\b|antiguo\s+testamento)\b/g, 'antiguo_testamento');
  key = key.replace(/\b(n\.?\s*t\.?|nuevo\s+t\b|nuevo\s+testamento)\b/g, 'nuevo_testamento');

  // Corregir errores ortográficos / variantes comunes
  key = key.replace(/\bhitoric(o|a)s?\b/g, 'historico');
  key = key.replace(/\bhistoric(o|a)s?\b/g, 'historico');
  key = key.replace(/\bintrocuccion\b/g, 'introduccion');

  // Numerales romanos o cardinales
  key = key.replace(/\b(i|primer|primera|1)\b/g, '1');
  key = key.replace(/\b(ii|segundo|segunda|2)\b/g, '2');
  key = key.replace(/\b(iii|tercer|tercera|3)\b/g, '3');
  key = key.replace(/\b(iv|cuarto|cuarta|4)\b/g, '4');
  key = key.replace(/\b(v|quinto|quinta|5)\b/g, '5');

  // Teología propia vs Teología
  key = key.replace(/\bteologia\s+propia\b/g, 'teologia');

  // Remover palabras conectoras (de, del, la, el, los, las, y, e, al, en, sobre)
  key = key.replace(/\b(de|del|la|el|los|las|y|e|al|en|sobre)\b/g, ' ');

  // Limpiar caracteres no alfanuméricos y colapsar espacios
  key = key.replace(/[^a-z0-9]/g, ' ').trim().replace(/\s+/g, '_');

  return key;
}

/**
 * Clave canónica unificada para semestres (Semestre 1 a 9).
 */
export function normalizeSemesterCanonicalKey(name?: string): string {
  const norm = normalizeString(name);
  if (!norm) return '';
  if (/\b(1|i|primer|primero|1er)\b/i.test(norm) || norm.endsWith(' 1') || norm.endsWith(' i') || (norm.includes('sem-26a') && !norm.includes('sem-26a1'))) return 'semestre_1';
  if (/\b(2|ii|segundo|2do)\b/i.test(norm) || norm.endsWith(' 2') || norm.endsWith(' ii') || norm.includes('sem-26b')) return 'semestre_2';
  if (/\b(3|iii|tercer|tercero|3er)\b/i.test(norm) || norm.endsWith(' 3') || norm.endsWith(' iii') || norm.includes('sem-27b')) return 'semestre_3';
  if (/\b(4|iv|cuarto|4to)\b/i.test(norm) || norm.endsWith(' 4') || norm.endsWith(' iv') || norm.includes('sem-26e')) return 'semestre_4';
  if (/\b(5|v|quinto|5to)\b/i.test(norm) || norm.endsWith(' 5') || norm.endsWith(' v') || norm.includes('sem-26c')) return 'semestre_5';
  if (/\b(6|vi|sexto|6to)\b/i.test(norm) || norm.endsWith(' 6') || norm.endsWith(' vi') || norm.includes('sem-26d')) return 'semestre_6';
  if (/\b(7|vii|septimo|7mo)\b/i.test(norm) || norm.endsWith(' 7') || norm.endsWith(' vii') || norm.includes('sem-26f')) return 'semestre_7';
  if (/\b(8|viii|octavo|8vo)\b/i.test(norm) || norm.endsWith(' 8') || norm.endsWith(' viii') || norm.includes('sem-26g')) return 'semestre_8';
  if (/\b(9|ix|noveno|9no)\b/i.test(norm) || norm.endsWith(' 9') || norm.endsWith(' ix') || norm.includes('sem-26a1')) return 'semestre_9';
  return norm;
}

/**
 * Deduplica semestres redundantes (ej. 18 semestres en lugar de 9),
 * unificándolos a los 9 periodos canónicos oficiales y reasignando referencias.
 */
export function deduplicateSemesters(
  state: AppState,
  options?: { persistLocalDeletions?: boolean }
): {
  state: AppState;
  duplicateIds: string[];
  report: string[];
} {
  const persistLocalDeletions = options?.persistLocalDeletions ?? false;
  const deletedIds = getDeletedIds();
  const semesters = (state.semesters || []).filter(s => s && s.id && !deletedIds.has(s.id));
  const duplicateIds: string[] = [];
  const report: string[] = [];
  const remapping = new Map<string, string>(); // duplicateId -> canonicalId
  const nameRemapping = new Map<string, string>(); // duplicateName -> canonicalName

  const groups = new Map<string, Semester[]>();
  semesters.forEach(s => {
    const key = normalizeSemesterCanonicalKey(s.nombre || s.codigo);
    if (!key) return;
    const list = groups.get(key) || [];
    list.push(s);
    groups.set(key, list);
  });

  const survivors: Semester[] = [];

  groups.forEach((group) => {
    if (group.length === 1) {
      survivors.push(group[0]);
      return;
    }

    // Clasificar semestre canónico
    const ranked = [...group].map(sem => {
      const subjectsLinked = (state.subjects || []).filter(s => s.semestre === sem.id || s.semestre === sem.nombre).length;
      const studentsLinked = (state.users || []).filter(u => u.semestre === sem.id || u.semestre === sem.nombre).length;
      const parcialesLinked = (state.parciales || []).filter(p => p.semestre === sem.id || p.semestre === sem.nombre).length;
      const isOfficialName = /^Semestre\s+(I|II|III|IV|V|VI|VII|VIII|IX)$/.test(sem.nombre || '');
      const score = (subjectsLinked * 10) + (studentsLinked * 5) + (parcialesLinked * 5) + (isOfficialName ? 50 : 0);
      return { sem, score };
    });

    ranked.sort((a, b) => b.score - a.score);
    const canonical = ranked[0].sem;
    survivors.push(canonical);

    for (let i = 1; i < ranked.length; i++) {
      const dup = ranked[i].sem;
      duplicateIds.push(dup.id);
      remapping.set(dup.id, canonical.id);
      if (dup.nombre && canonical.nombre) {
        nameRemapping.set(dup.nombre.toLowerCase().trim(), canonical.nombre);
      }
      if (persistLocalDeletions) {
        markAsDeleted(dup.id);
      }
      report.push(`Semestre duplicado unificado: "${dup.nombre}" (${dup.id}) -> "${canonical.nombre}" (${canonical.id})`);
    }
  });

  // Reasignar referencias en materias
  const updatedSubjects = (state.subjects || []).map(s => {
    if (!s) return s;
    const targetId = s.semestre ? remapping.get(s.semestre) : undefined;
    const targetName = s.semestre ? nameRemapping.get(s.semestre.toLowerCase().trim()) : undefined;
    if (targetId || targetName) {
      return { ...s, semestre: targetName || targetId || s.semestre };
    }
    return s;
  });

  // Reasignar referencias en estudiantes
  const updatedUsers = (state.users || []).map(u => {
    if (!u) return u;
    const targetId = u.semestre ? remapping.get(u.semestre) : undefined;
    const targetName = u.semestre ? nameRemapping.get(u.semestre.toLowerCase().trim()) : undefined;
    if (targetId || targetName) {
      return { ...u, semestre: targetName || targetId || u.semestre };
    }
    return u;
  });

  // Reasignar referencias en parciales
  const updatedParciales = (state.parciales || []).map(p => {
    if (!p) return p;
    const targetId = p.semestre ? remapping.get(p.semestre) : undefined;
    if (targetId) {
      return { ...p, semestre: targetId };
    }
    return p;
  });

  const nextState: AppState = {
    ...state,
    semesters: survivors,
    subjects: updatedSubjects,
    users: updatedUsers,
    parciales: updatedParciales
  };

  return { state: nextState, duplicateIds, report };
}

/**
 * Identifica el periodo canónico de un parcial (Parcial 1, 2, 3, 4, Final)
 */
export function normalizeParcialPeriod(name?: string): string {
  const norm = normalizeString(name);
  if (!norm) return '';
  if (norm.includes('final')) return 'parcial_final';
  if (/\b(iv|cuarto|cuarta|corte\s*4|parcial\s*4|evaluacion\s*4)\b/i.test(norm) || /\b4$/.test(norm)) return 'parcial_4';
  if (/\b(iii|tercer|tercero|tercera|corte\s*3|parcial\s*3|evaluacion\s*3)\b/i.test(norm) || /\b3$/.test(norm)) return 'parcial_3';
  if (/\b(ii|segundo|segunda|corte\s*2|parcial\s*2|evaluacion\s*2)\b/i.test(norm) || /\b2$/.test(norm)) return 'parcial_2';
  if (/\b(primer|primero|primera|corte\s*1|parcial\s*1|evaluacion\s*1)\b/i.test(norm) || /\b(1|i)$/.test(norm) || /\b(evaluacion|parcial|corte)\s+i\b/i.test(norm)) return 'parcial_1';
  return norm;
}

export function resolveParcialSubject(
  parcial: Parcial,
  subjects: Subject[] = [],
  exams: Exam[] = []
): { subject: Subject | null; label: string; isOrphan: boolean; resolvedFromExam: boolean } {
  const exact = subjects.find(s => s.id === parcial.asignatura);
  if (exact) {
    return { subject: exact, label: exact.nombre, isOrphan: false, resolvedFromExam: false };
  }

  const linkedExams = exams.filter(e => e.parcialId === parcial.id);
  for (const ex of linkedExams) {
    const rawMat = (ex.materia || '').trim();
    if (!rawMat) continue;
    const byId = subjects.find(s => s.id === rawMat);
    if (byId) {
      return { subject: byId, label: byId.nombre, isOrphan: true, resolvedFromExam: true };
    }
    const targetKey = normalizeSubjectCanonicalKey(rawMat);
    if (targetKey) {
      const candidates = subjects.filter(s => normalizeSubjectCanonicalKey(s.nombre, s.codigo) === targetKey);
      if (candidates.length > 0) {
        const best = candidates.find(c => normalizeSemesterCanonicalKey(c.semestre) === normalizeSemesterCanonicalKey(ex.semestre)) || candidates[0];
        return { subject: best, label: best.nombre, isOrphan: true, resolvedFromExam: true };
      }
    }
    return { subject: null, label: rawMat, isOrphan: true, resolvedFromExam: true };
  }

  return { subject: null, label: 'Sin materia vinculada', isOrphan: true, resolvedFromExam: false };
}

/**
 * Detecta y unifica materias o asignaturas duplicadas (por nombre canónico, abreviaturas o código)
 * conservando la versión canónica más completa y reasignando referencias de exámenes, usuarios y parciales.
 */
export function deduplicateSubjects(
  state: AppState,
  options?: { persistLocalDeletions?: boolean }
): {
  state: AppState;
  duplicateIds: string[];
  report: string[];
} {
  const persistLocalDeletions = options?.persistLocalDeletions ?? false;
  const deletedIds = getDeletedIds();
  const subjects = (state.subjects || []).filter(s => s && s.id && !deletedIds.has(s.id));
  const duplicateIds: string[] = [];
  const report: string[] = [];
  const remapping = new Map<string, string>(); // duplicateId -> canonicalId

  // Agrupar materias ÚNICAMENTE por clave canónica normalizada Y dentro del mismo semestre
  const groups = new Map<string, Subject[]>();

  subjects.forEach(s => {
    const semKey = normalizeSemesterCanonicalKey(s.semestre) || (s.semestre || 'sin_semestre').trim().toLowerCase();
    const nameKey = normalizeSubjectCanonicalKey(s.nombre, s.codigo);
    if (!nameKey) return;
    
    // Solo son duplicadas si comparten nombre canónico Y pertenecen al mismo semestre
    const groupKey = `${semKey}:::${nameKey}`;
    const list = groups.get(groupKey) || [];
    list.push(s);
    groups.set(groupKey, list);
  });

  const survivors: Subject[] = [];

  groups.forEach((group) => {
    if (group.length === 1) {
      survivors.push(group[0]);
      return;
    }

    // Clasificar candidatos priorizando entregas reales, notas oficiales y exámenes vinculados
    const ranked = [...group].map(sub => {
      const linkedParcialIds = new Set((state.parciales || []).filter(p => p.asignatura === sub.id).map(p => p.id));
      const linkedExams = (state.exams || []).filter(
        e => e.materia === sub.id || (e as any).materiaId === sub.id || (e.parcialId && linkedParcialIds.has(e.parcialId))
      );
      const linkedExamIds = new Set(linkedExams.map(e => e.id));
      const subsCount = (state.submissions || []).filter(s => linkedExamIds.has(s.examenId)).length;
      const examsCount = linkedExams.length;
      const usersCount = (state.users || []).filter(u => Array.isArray(u.asignaturas) && u.asignaturas.includes(sub.id)).length;
      const parcialesCount = linkedParcialIds.size;
      const gradeRecordsCount = (state.gradeRecords || []).filter(g => g.asignaturaId === sub.id).length;
      const hasCode = Boolean(sub.codigo && sub.codigo.trim());
      const score =
        (subsCount * 1000) +
        (gradeRecordsCount * 500) +
        (examsCount * 50) +
        (usersCount * 10) +
        (parcialesCount * 2) +
        (hasCode ? 1 : 0);
      return { sub, score };
    });

    ranked.sort((a, b) => b.score - a.score);
    const canonical = ranked[0].sub;
    survivors.push(canonical);

    // Los demás son duplicados
    for (let i = 1; i < ranked.length; i++) {
      const dup = ranked[i].sub;
      duplicateIds.push(dup.id);
      remapping.set(dup.id, canonical.id);
      if (persistLocalDeletions) {
        markAsDeleted(dup.id);
      }
      report.push(`Asignatura duplicada unificada: "${dup.nombre}" (${dup.id}) -> "${canonical.nombre}" (${canonical.id})`);
    }
  });

  // Reasignar referencias en exámenes
  const updatedExams = (state.exams || []).map(e => {
    const targetMateria = remapping.get(e.materia);
    const targetMateriaId = (e as any).materiaId ? remapping.get((e as any).materiaId) : undefined;
    if (targetMateria || targetMateriaId) {
      return {
        ...e,
        materia: targetMateria || targetMateriaId || e.materia,
        materiaId: targetMateriaId || targetMateria || (e as any).materiaId
      };
    }
    return e;
  });

  // Reasignar referencias en parciales
  const updatedParciales = (state.parciales || []).map(p => {
    const target = remapping.get(p.asignatura);
    if (target) {
      return { ...p, asignatura: target };
    }
    return p;
  });

  // Reasignar referencias en asignaturas asignadas a usuarios
  const updatedUsers = (state.users || []).map(u => {
    if (!Array.isArray(u.asignaturas)) return u;
    const remapped = Array.from(new Set(u.asignaturas.map(id => remapping.get(id) || id)));
    return { ...u, asignaturas: remapped };
  });

  // Reasignar referencias en registros de notas oficiales
  const updatedGradeRecords = (state.gradeRecords || []).map(gr => {
    const target = remapping.get(gr.asignaturaId);
    if (target) {
      return { ...gr, asignaturaId: target };
    }
    return gr;
  });

  // Reasignar referencias en trabajos
  const updatedAssignments = (state.assignments || []).map(a => {
    const target = a.asignatura ? remapping.get(a.asignatura) : undefined;
    if (target) {
      return { ...a, asignatura: target };
    }
    return a;
  });

  const nextState: AppState = {
    ...state,
    subjects: survivors,
    exams: updatedExams,
    parciales: updatedParciales,
    users: updatedUsers,
    gradeRecords: updatedGradeRecords,
    assignments: updatedAssignments,
  };

  return { state: nextState, duplicateIds, report };
}

/**
 * Detecta y elimina parciales duplicados para la misma asignatura/periodo,
 * protegiendo prioritariamente aquellos que ya tienen exámenes y entregas presentadas por estudiantes.
 * Los exámenes vinculados a los parciales duplicados se reasocian automáticamente al parcial canónico.
 */
export function deduplicateParciales(
  state: AppState,
  options?: { persistLocalDeletions?: boolean }
): {
  state: AppState;
  duplicateIds: string[];
  report: string[];
} {
  const persistLocalDeletions = options?.persistLocalDeletions ?? false;
  const deletedIds = getDeletedIds();
  const parciales = (state.parciales || []).filter(p => p && p.id && !deletedIds.has(p.id));
  const duplicateIds: string[] = [];
  const report: string[] = [];
  const remapping = new Map<string, string>(); // duplicateId -> canonicalId

  // Agrupar por asignatura y periodo normalizado
  const groups = new Map<string, Parcial[]>();
  parciales.forEach(p => {
    const asigKey = p.asignatura || 'sin_asignatura';
    const periodKey = normalizeParcialPeriod(p.nombre);
    const key = `${asigKey}__${periodKey}`;
    const list = groups.get(key) || [];
    list.push(p);
    groups.set(key, list);
  });

  const survivors: Parcial[] = [];

  groups.forEach((group) => {
    if (group.length === 1) {
      survivors.push(group[0]);
      return;
    }

    // Evaluar cada parcial del grupo para priorizar entregas reales de estudiantes
    const ranked = group.map(p => {
      const examsLinked = (state.exams || []).filter(e => e.parcialId === p.id);
      const studentSubs = (state.submissions || []).filter(s => examsLinked.some(e => e.id === s.examenId));
      const gradeRecords = (state.gradeRecords || []).filter(g => g.parcialId === p.id);
      const assignments = (state.assignments || []).filter(a => a.parcialId === p.id);

      // Prioridad máxima: entregas de estudiantes > actas oficiales > exámenes creados > tareas
      const score = (studentSubs.length * 1000) + (gradeRecords.length * 500) + (examsLinked.length * 10) + (assignments.length * 5);
      return {
        p,
        score,
        studentSubsCount: studentSubs.length,
        examsCount: examsLinked.length,
        gradeRecordsCount: gradeRecords.length
      };
    });

    ranked.sort((a, b) => b.score - a.score);
    const canonical = ranked[0].p;
    survivors.push(canonical);

    // Los parciales restantes son duplicados — PROTEGER siempre los que tengan entregas o actas reales
    for (let i = 1; i < ranked.length; i++) {
      const dup = ranked[i];
      if (dup.studentSubsCount > 0 || dup.gradeRecordsCount > 0) {
        // Nunca eliminar un parcial que tenga entregas reales o notas oficiales registradas
        survivors.push(dup.p);
        report.push(
          `Parcial conservado por seguridad: "${dup.p.nombre}" (ID: ${dup.p.id}) tiene ${dup.studentSubsCount} entregas / ${dup.gradeRecordsCount} actas.`
        );
        continue;
      }
      duplicateIds.push(dup.p.id);
      remapping.set(dup.p.id, canonical.id);
      if (persistLocalDeletions) {
        markAsDeleted(dup.p.id);
      }
      report.push(
        `Parcial duplicado eliminado: "${dup.p.nombre}" (ID: ${dup.p.id}, ${dup.studentSubsCount} entregas de alumnos) -> Unificado en "${canonical.nombre}" (ID: ${canonical.id}, ${ranked[0].studentSubsCount} entregas)`
      );
    }
  });

  // Reasociar exámenes que apuntaban a parciales duplicados hacia el parcial canónico
  const updatedExams = (state.exams || []).map(e => {
    if (e.parcialId && remapping.has(e.parcialId)) {
      return { ...e, parcialId: remapping.get(e.parcialId)! };
    }
    return e;
  });

  const updatedGradeRecords = (state.gradeRecords || []).map(gr => {
    if (gr.parcialId && remapping.has(gr.parcialId)) {
      return { ...gr, parcialId: remapping.get(gr.parcialId)! };
    }
    return gr;
  });

  const updatedAssignments = (state.assignments || []).map(a => {
    if (a.parcialId && remapping.has(a.parcialId)) {
      return { ...a, parcialId: remapping.get(a.parcialId)! };
    }
    return a;
  });

  const nextState: AppState = {
    ...state,
    parciales: survivors,
    exams: updatedExams,
    gradeRecords: updatedGradeRecords,
    assignments: updatedAssignments,
  };

  return { state: nextState, duplicateIds, report };
}

/**
 * Detecta y agrupa estudiantes duplicados por cédula, correo o nombre normalizado.
 * Conserva como principal al estudiante con mayor historial (entregas de exámenes, notas, trabajos).
 * Los registros duplicados se devuelven para ser trasladados a la Papelera de Reciclaje.
 */
export function deduplicateStudents(state: AppState): {
  state: AppState;
  duplicateStudents: User[];
  report: string[];
} {
  const users = state.users || [];
  const students = users.filter(u => u.rol === 'estudiante');
  const nonStudents = users.filter(u => u.rol !== 'estudiante');
  
  const groups = new Map<string, User[]>();

  students.forEach(st => {
    const cleanCedula = (st.cedula || '').trim();
    const cleanEmail = (st.email || '').trim().toLowerCase();
    const cleanName = normalizeString(st.nombre);

    let key = '';
    if (cleanCedula && cleanCedula.length >= 4) {
      key = `ced_${cleanCedula}`;
    } else if (cleanEmail && !cleanEmail.includes('estudiante.') && !cleanEmail.includes('@instituto.edu.co')) {
      key = `email_${cleanEmail}`;
    } else if (cleanName) {
      key = `name_${cleanName}`;
    } else {
      key = `id_${st.id}`;
    }

    const list = groups.get(key) || [];
    list.push(st);
    groups.set(key, list);
  });

  const survivors: User[] = [];
  const duplicateStudents: User[] = [];
  const report: string[] = [];
  const remapping = new Map<string, string>(); // duplicateId -> canonicalId

  groups.forEach((group) => {
    if (group.length === 1) {
      survivors.push(group[0]);
      return;
    }

    // Puntuar cada estudiante para conservar prioritariamente el que tiene notas/entregas reales
    const ranked = group.map(st => {
      const subs = (state.submissions || []).filter(s => s.estudianteId === st.id);
      const grades = (state.gradeRecords || []).filter(g => g.estudianteId === st.id);
      const assignments = (state.assignmentSubmissions || []).filter(a => a.estudianteId === st.id);
      const score = (subs.length * 100) + (grades.length * 50) + (assignments.length * 20);
      return { st, score, hasDetails: Boolean(st.cedula || st.celular) };
    });

    ranked.sort((a, b) => b.score - a.score || (b.hasDetails ? 1 : 0) - (a.hasDetails ? 1 : 0));

    const canonical = ranked[0].st;
    survivors.push(canonical);

    for (let i = 1; i < ranked.length; i++) {
      const dup = ranked[i].st;
      duplicateStudents.push(dup);
      remapping.set(dup.id, canonical.id);
      report.push(`Estudiante duplicado: "${dup.nombre}" unificado con "${canonical.nombre}".`);
    }
  });

  // Reasignar entregas y notas si algún registro duplicado tenía datos
  const updatedSubmissions = (state.submissions || []).map(s => {
    if (s.estudianteId && remapping.has(s.estudianteId)) {
      return { ...s, estudianteId: remapping.get(s.estudianteId)! };
    }
    return s;
  });

  const updatedGradeRecords = (state.gradeRecords || []).map(g => {
    if (g.estudianteId && remapping.has(g.estudianteId)) {
      return { ...g, estudianteId: remapping.get(g.estudianteId)! };
    }
    return g;
  });

  const updatedAssignmentSubmissions = (state.assignmentSubmissions || []).map(a => {
    if (a.estudianteId && remapping.has(a.estudianteId)) {
      return { ...a, estudianteId: remapping.get(a.estudianteId)! };
    }
    return a;
  });

  const nextState: AppState = {
    ...state,
    users: [...nonStudents, ...survivors],
    submissions: updatedSubmissions,
    gradeRecords: updatedGradeRecords,
    assignmentSubmissions: updatedAssignmentSubmissions,
  };

  return { state: nextState, duplicateStudents, report };
}

export function saveState(state: AppState) {
  try {
    const deletedIds = getDeletedIds();
    const recycleBin = state.recycleBin || getRecycleBin();
    const recycleBinIds = new Set(recycleBin.map(r => r.originalId));

    const filterAlive = (list: any[] = []) => {
      if (!Array.isArray(list)) return [];
      return list.filter(item => item && item.id && !deletedIds.has(item.id) && !recycleBinIds.has(item.id));
    };

    safeStorage.setItem('ep_users', JSON.stringify(filterAlive(state.users)));
    safeStorage.setItem('ep_instituciones', JSON.stringify(filterAlive(state.institutions)));
    safeStorage.setItem('ep_subjects', JSON.stringify(filterAlive(state.subjects)));
    safeStorage.setItem('ep_semesters', JSON.stringify(filterAlive(state.semesters)));
    safeStorage.setItem('ep_parciales', JSON.stringify(filterAlive(state.parciales)));
    safeStorage.setItem('ep_exams', JSON.stringify(filterAlive(state.exams)));
    safeStorage.setItem('ep_submissions', JSON.stringify(filterAlive(state.submissions)));
    safeStorage.setItem('ep_notas', JSON.stringify(filterAlive(state.gradeRecords)));
    safeStorage.setItem('ep_trabajos', JSON.stringify(filterAlive(state.assignments)));
    safeStorage.setItem('ep_entregas_trabajos', JSON.stringify(filterAlive(state.assignmentSubmissions || [])));
    safeStorage.setItem('ep_recycle_bin', JSON.stringify(recycleBin));
    safeStorage.setItem('ep_initialized', 'true');
  } catch (e) {
    console.warn('Unable to persist full state to localStorage:', e);
  }
}

/**
 * Parses timestamps safely across multiple formats (ISO, epoch, regional DD/MM/YYYY)
 * to avoid lexical string comparison errors and regional date ambiguities.
 */
export function parseSafeTimestamp(val?: string | number | null): number {
  if (!val) return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const str = String(val).trim();
  if (!str) return 0;
  if (/^\d+$/.test(str)) {
    const num = Number(str);
    return isNaN(num) ? 0 : num;
  }

  // 1. Prioritize regional DD/MM/YYYY (or DD-MM-YYYY) before Date.parse to avoid V8 MM/DD/YYYY misinterpretation
  const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    const hour = Number(dmyMatch[4] || 0);
    const minute = Number(dmyMatch[5] || 0);
    const second = Number(dmyMatch[6] || 0);

    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
      return 0;
    }
    const d = new Date(year, month - 1, day, hour, minute, second);
    // Reject impossible calendar dates (e.g. 31/02/2026 rolls over to March)
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
      return 0;
    }
    return d.getTime();
  }

  // 2. Standard ISO 8601 or other standard formats
  const parsed = Date.parse(str);
  if (!isNaN(parsed)) return parsed;

  return 0;
}

/**
 * Counts non-empty answers to prevent empty draft payloads from overwriting real student responses
 */
export function countMeaningfulAnswers(resObj: Record<string, any> = {}): number {
  if (!resObj || typeof resObj !== 'object') return 0;
  return Object.values(resObj).filter(v => {
    if (v === undefined || v === null || v === '') return false;
    if (Array.isArray(v) && v.length === 0) return false;
    if (typeof v === 'object' && Object.keys(v).length === 0) return false;
    return true;
  }).length;
}

export function mergeStates(local: AppState, remote: AppState): AppState {
  const defaults = buildDefaultSeedData();
  const deletedIds = getDeletedIds();
  const recycleBin = local.recycleBin || remote.recycleBin || getRecycleBin();
  const recycleBinIds = new Set(recycleBin.map(r => r.originalId));
  const merged: AppState = { ...remote, recycleBin };

  const keys: (keyof AppState)[] = [
    'users',
    'institutions',
    'subjects',
    'semesters',
    'parciales',
    'exams',
    'submissions',
    'gradeRecords',
    'assignments',
    'assignmentSubmissions'
  ];

  keys.forEach((key) => {
    let localList = ((local[key] || []) as any[]).filter(item => item && item.id && !deletedIds.has(item.id) && !recycleBinIds.has(item.id));
    let remoteList = ((remote[key] || []) as any[]).filter(item => item && item.id && !deletedIds.has(item.id) && !recycleBinIds.has(item.id));

    // Fall back to seed defaults only if both are empty and not initialized
    const isInit = typeof localStorage !== 'undefined' && localStorage.getItem('ep_initialized') === 'true';
    if (!isInit && localList.length === 0 && remoteList.length === 0 && defaults[key] && defaults[key].length > 0) {
      localList = (defaults[key] as any[]).filter(item => item && item.id && !deletedIds.has(item.id) && !recycleBinIds.has(item.id));
    }

    const itemMap = new Map<string, any>();

    // 1. Remote items from Supabase (PostgreSQL)
    remoteList.forEach((remoteItem: any) => {
      if (remoteItem && remoteItem.id && !deletedIds.has(remoteItem.id) && !recycleBinIds.has(remoteItem.id)) {
        itemMap.set(remoteItem.id, remoteItem);
      }
    });

    // 2. Local items: add new ones, or merge with remote with conflict and integrity protection
    localList.forEach((localItem: any) => {
      if (!localItem || !localItem.id || deletedIds.has(localItem.id)) return;

      const remoteItem = itemMap.get(localItem.id);
      if (!remoteItem) {
        itemMap.set(localItem.id, localItem);
      } else {
        if (key === 'submissions') {
          // Dedicated safe merge for exam submissions
          const localGraded = localItem.estado === 'calificado' || (localItem.manualScores && Object.keys(localItem.manualScores).length > 0);
          const remoteGraded = remoteItem.estado === 'calificado' || (remoteItem.manualScores && Object.keys(remoteItem.manualScores).length > 0);

          if (localGraded && !remoteGraded) {
            // Local tiene calificación del docente; remoto sigue pendiente -> preservar local
            itemMap.set(localItem.id, localItem);
          } else if (!localGraded && remoteGraded) {
            // Remoto tiene calificación; local sigue pendiente -> preservar remoto
            itemMap.set(localItem.id, remoteItem);
          } else {
            // Ambos calificados o ambos pendientes: comparar prioridad temporal numérica exacta
            const localMs = parseSafeTimestamp(localItem.actualizado || localItem.gradedAt || localItem.fecha || localItem.creado);
            const remoteMs = parseSafeTimestamp(remoteItem.actualizado || remoteItem.gradedAt || remoteItem.fecha || remoteItem.creado);

            if (localMs > remoteMs) {
              itemMap.set(localItem.id, localItem);
            } else if (remoteMs > localMs) {
              itemMap.set(localItem.id, remoteItem);
            } else {
              // Timestamps idénticos o no especificados:
              if (localItem.puntaje !== remoteItem.puntaje) {
                console.warn(`[Sync Conflict] Calificaciones divergentes en entrega ${localItem.id}: local=${localItem.puntaje}% vs remoto=${remoteItem.puntaje}%. Se preserva versión activa local.`);
              }

              // Contar únicamente respuestas con contenido real (evitando borradores vacíos)
              const localMeaningful = countMeaningfulAnswers(localItem.respuestas);
              const remoteMeaningful = countMeaningfulAnswers(remoteItem.respuestas);

              // Si uno de los dos tiene respuestas significativas y el otro no (o menos), priorizar el significativo
              let baseItem: any;
              if (localMeaningful > remoteMeaningful) {
                baseItem = localItem;
              } else if (remoteMeaningful > localMeaningful) {
                baseItem = remoteItem;
              } else {
                baseItem = localItem;
              }

              // Protección contra versiones incompatibles de exámenes:
              // Comprobar si las preguntas respondidas en local y remoto pertenecen a versiones incompatibles
              const localRespKeys = Object.keys(localItem.respuestas || {});
              const remoteRespKeys = Object.keys(remoteItem.respuestas || {});
              const hasBothResp = localRespKeys.length > 0 && remoteRespKeys.length > 0;
              const sharedKeys = hasBothResp ? localRespKeys.filter(k => remoteRespKeys.includes(k)) : [];
              const isDifferentExam = localItem.examenId && remoteItem.examenId && localItem.examenId !== remoteItem.examenId;
              const incompatibleVersions = isDifferentExam || (hasBothResp && sharedKeys.length === 0);

              let finalScores: Record<string, number> = {};
              let finalComments: Record<string, string> = {};

              if (incompatibleVersions) {
                console.warn(`[Sync Conflict] Incompatibilidad de versión de examen detectada en entrega ${localItem.id}. Se preserva versión base sin mezclar preguntas ni notas ajenas.`);
                finalScores = baseItem.manualScores || {};
                finalComments = baseItem.manualComments || {};
              } else {
                // Versiones compatibles: fusionar notas y comentarios manuales respetando únicamente preguntas válidas
                const mergedComments = { ...(remoteItem.manualComments || {}), ...(localItem.manualComments || {}) };
                const mergedScores = { ...(remoteItem.manualScores || {}), ...(localItem.manualScores || {}) };

                const allowedQuestions = new Set(Object.keys(baseItem.respuestas || {}));
                if (allowedQuestions.size > 0) {
                  Object.entries(mergedScores).forEach(([qId, val]) => {
                    if (allowedQuestions.has(qId)) finalScores[qId] = val as number;
                  });
                  Object.entries(mergedComments).forEach(([qId, val]) => {
                    if (allowedQuestions.has(qId) || qId === EXTRA_ATTEMPTS_KEY || qId === EXTRA_ATTEMPTS_META_KEY) {
                      finalComments[qId] = val as string;
                    }
                  });
                } else {
                  finalScores = mergedScores;
                  finalComments = mergedComments;
                }
              }

              itemMap.set(localItem.id, {
                ...baseItem,
                manualScores: Object.keys(finalScores).length > 0 ? finalScores : baseItem.manualScores,
                manualComments: Object.keys(finalComments).length > 0 ? finalComments : baseItem.manualComments,
              });
            }
          }
        } else if (key === 'exams') {
          // Protección especial para exámenes:
          // 1. La marca temporal (actualizado || creado) define qué versión (incluyendo estado activo/borrador/cerrado) es más reciente.
          // 2. Un borrador antiguo con más preguntas o sin timestamp nunca debe degradar un examen activo más reciente.
          const localQs = Array.isArray(localItem.preguntas) ? localItem.preguntas : [];
          const remoteQs = Array.isArray(remoteItem.preguntas) ? remoteItem.preguntas : [];
          const localMs = parseSafeTimestamp(localItem.actualizado || localItem.creado);
          const remoteMs = parseSafeTimestamp(remoteItem.actualizado || remoteItem.creado);

          let winner: any;
          let loser: any;

          if (localMs > remoteMs) {
            winner = localItem;
            loser = remoteItem;
          } else if (remoteMs > localMs) {
            winner = remoteItem;
            loser = localItem;
          } else {
            // Timestamps iguales o ausentes: si uno está activo y el otro en borrador, SIEMPRE conservar 'activo'
            if (localItem.estado === 'activo' && remoteItem.estado === 'borrador') {
              winner = localItem;
              loser = remoteItem;
            } else if (remoteItem.estado === 'activo' && localItem.estado === 'borrador') {
              winner = remoteItem;
              loser = localItem;
            } else if (localQs.length >= remoteQs.length) {
              winner = localItem;
              loser = remoteItem;
            } else {
              winner = remoteItem;
              loser = localItem;
            }
          }

          const winnerQs = Array.isArray(winner.preguntas) ? winner.preguntas : [];
          const loserQs = Array.isArray(loser.preguntas) ? loser.preguntas : [];
          if (winnerQs.length === 0 && loserQs.length > 0) {
            itemMap.set(localItem.id, { ...winner, preguntas: loserQs });
          } else {
            itemMap.set(localItem.id, winner);
          }
        } else {
          // Comparación robusta para las demás entidades usando milisegundos numéricos
          const localMs = parseSafeTimestamp(localItem.actualizado || localItem.creado || localItem.fecha);
          const remoteMs = parseSafeTimestamp(remoteItem.actualizado || remoteItem.creado || remoteItem.fecha);
          if (localMs > remoteMs) {
            itemMap.set(localItem.id, localItem);
          } else if (remoteMs > localMs) {
            itemMap.set(localItem.id, remoteItem);
          } else if (localMs === 0 && remoteMs === 0) {
            const localKeys = Object.keys(localItem).length;
            const remoteKeys = Object.keys(remoteItem).length;
            if (localKeys >= remoteKeys) {
              itemMap.set(localItem.id, localItem);
            }
          }
        }
      }
    });

    // 3. Fallback for uninitialized databases only: seed defaults if the collection is entirely empty
    if (!isInit && itemMap.size === 0 && defaults[key] && (defaults[key] as any[]).length > 0) {
      (defaults[key] as any[]).forEach(dItem => {
        if (dItem && dItem.id && !deletedIds.has(dItem.id)) {
          itemMap.set(dItem.id, dItem);
        }
      });
    }

    merged[key] = Array.from(itemMap.values()) as any;
  });

  if (merged.users && merged.subjects) {
    merged.users = sanitizeUserAsignaturas(merged.users, merged.subjects);
  }

  // IMPORTANTE: No ejecutar deduplicación automática destructiva en mergeStates
  // para evitar ocultar parciales/materias recién creados o desincronizados en localStorage.
  // La depuración se realiza de forma explícita y propagando primero las referencias en la nube.
  merged.recycleBin = recycleBin;

  return merged;
}

export function cleanExamTitle(rawTitle?: string): string {
  if (!rawTitle) return '—';
  let t = rawTitle
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/EVALUACIÓN\s+(I|II|III|IV|V)\s*-\s*INSTITUTO\s+BÍBLICO\s+PATRICIO\s+SYMES\s*-\s*/gi, 'EVALUACIÓN $1 - ')
    .replace(/APOCALIPSIS\s+(I|II|III|IV|V)\s*-\s*INSTITUTO\s+BÍBLICO\s+PATRICIO\s+SYMES\s*-\s*/gi, 'EVALUACIÓN $1 - ')
    .replace(/INSTITUTO\s+BÍBLICO\s+PATRICIO\s+SYMES\s*-\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t;
}

export const PASSING_SCORE_PERCENT = 70; // 70% = 3.5 / 5.0
export const PASSING_GRADE_5 = 3.5; // Escala institucional 0.0 - 5.0

export function getEffectivePassingPercent(examAprobacion?: number | null): number {
  const raw = typeof examAprobacion === 'number' ? examAprobacion : Number(examAprobacion);
  if (isNaN(raw) || raw <= 0) return PASSING_SCORE_PERCENT;
  return Math.max(PASSING_SCORE_PERCENT, raw);
}

export function isScoreApproved(scorePercent?: number | null, examAprobacion?: number | null): boolean {
  const num = typeof scorePercent === 'number' ? scorePercent : Number(scorePercent);
  if (isNaN(num)) return false;
  return num >= getEffectivePassingPercent(examAprobacion);
}

export function isGrade5Approved(grade?: number | null): boolean {
  const num = typeof grade === 'number' ? grade : Number(grade);
  if (isNaN(num)) return false;
  return num >= PASSING_GRADE_5;
}

export function formatGrade5(score?: number): string {
  if (typeof score !== 'number' || isNaN(score)) return '0.0';
  const val = score <= 5 ? score : (score / 20);
  return val.toFixed(1);
}

/**
 * Resuelve el nombre oficial de la asignatura asociada a un examen.
 */
export function resolveExamSubjectName(exam: Exam, subjects: Subject[] = []): string {
  if (!exam) return 'Sin Asignatura';
  const rawMat = (exam.materia || '').trim();
  const rawMatLower = rawMat.toLowerCase();
  const matched = (subjects || []).find(s =>
    s && (
      s.id === rawMat ||
      (s.nombre && s.nombre.toLowerCase().trim() === rawMatLower) ||
      (s.codigo && s.codigo.toLowerCase().trim() === rawMatLower)
    )
  );
  if (matched?.nombre) return matched.nombre.trim();
  if (rawMat) return rawMat;
  return 'Sin Asignatura';
}

/**
 * Extrae el número de secuencia del parcial / evaluación (1, 2, 3, 4, 5...)
 * para garantizar que Evaluación I / Parcial 1 siempre aparezca antes que Evaluación II / Parcial 2.
 */
export function extractPartialSequenceNumber(
  exam: Exam,
  parciales: Parcial[] = [],
  subjects: Subject[] = []
): number {
  const parseFromText = (txt?: string): number | null => {
    if (!txt) return null;
    const clean = txt
      .replace(/\r?\n/g, ' ')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    if (!clean) return null;

    // 1. Etiquetas explícitas: Evaluación I/II/1/2, Parcial 1/2, Corte 1/2
    const explicitMatch = clean.match(/(?:evaluacion|parcial|corte|examen)\s*[-–—:#.]*\s*(iv|iii|ii|i|v|[1-9])\b/i);
    if (explicitMatch) {
      const token = explicitMatch[1].toLowerCase();
      if (token === 'i' || token === '1') return 1;
      if (token === 'ii' || token === '2') return 2;
      if (token === 'iii' || token === '3') return 3;
      if (token === 'iv' || token === '4') return 4;
      if (token === 'v' || token === '5') return 5;
      const num = Number(token);
      if (!isNaN(num)) return num;
    }

    // 2. Ordinales escritos
    if (/\b(primer[oa]?|1r[oa]|1er[oa]?)\b/.test(clean)) return 1;
    if (/\b(segund[oa]?|2d[oa])\b/.test(clean)) return 2;
    if (/\b(tercer[oa]?|3r[oa]|3er[oa]?)\b/.test(clean)) return 3;
    if (/\b(cuart[oa]?|4t[oa])\b/.test(clean)) return 4;
    if (/\b(quint[oa]?|5t[oa]|final)\b/.test(clean)) return 5;

    return null;
  };

  // Prioridad 1: Título y subtítulo del examen (removiendo primero el nombre de la asignatura si trae "I" o "II")
  const subjName = resolveExamSubjectName(exam, subjects);
  const subjNorm = subjName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  const titleNoSubj = (exam.titulo || '')
    .replace(/\r?\n/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(subjNorm, ' ')
    .trim();

  const fromTitleExplicit = parseFromText(exam.titulo) ?? parseFromText(exam.subtitulo);
  if (fromTitleExplicit !== null) return fromTitleExplicit;

  // Prioridad 2: Parcial vinculado
  if (exam.parcialId) {
    const linked = (parciales || []).find(p => p && p.id === exam.parcialId);
    if (linked) {
      const fromParcial = parseFromText(linked.nombre);
      if (fromParcial !== null) return fromParcial;
      const tailParcialMatch = (linked.nombre || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .match(/\b(iv|iii|ii|i|v|[1-5])\b/);
      if (tailParcialMatch) {
        const t = tailParcialMatch[1];
        if (t === 'i' || t === '1') return 1;
        if (t === 'ii' || t === '2') return 2;
        if (t === 'iii' || t === '3') return 3;
        if (t === 'iv' || t === '4') return 4;
        if (t === 'v' || t === '5') return 5;
      }
    }
  }

  // Prioridad 3: Número suelto en el resto del título sin el nombre de la materia (ej. "N.T. 1" vs "N.T. 2")
  const looseMatch = titleNoSubj
    .replace(/\bibps\b/g, ' ')
    .match(/\b(iv|iii|ii|i|v|[1-5])\b/);
  if (looseMatch) {
    const t = looseMatch[1];
    if (t === 'i' || t === '1') return 1;
    if (t === 'ii' || t === '2') return 2;
    if (t === 'iii' || t === '3') return 3;
    if (t === 'iv' || t === '4') return 4;
    if (t === 'v' || t === '5') return 5;
  }

  return 999;
}

/**
 * Agrupa los exámenes por asignatura (para que todos los parciales de la misma materia
 * queden juntos) y los ordena secuencialmente (Parcial 1 / Evaluación I -> Parcial 2 / Evaluación II).
 */
export function sortExamsBySubjectAndSequence(
  exams: Exam[] = [],
  subjects: Subject[] = [],
  parciales: Parcial[] = []
): Exam[] {
  return [...exams].sort((a, b) => {
    const subjA = normalizeString(resolveExamSubjectName(a, subjects));
    const subjB = normalizeString(resolveExamSubjectName(b, subjects));
    const subjCmp = subjA.localeCompare(subjB, 'es', { sensitivity: 'base' });
    if (subjCmp !== 0) return subjCmp;

    const seqA = extractPartialSequenceNumber(a, parciales, subjects);
    const seqB = extractPartialSequenceNumber(b, parciales, subjects);
    if (seqA !== seqB) return seqA - seqB;

    const createdA = parseSafeTimestamp(a.creado);
    const createdB = parseSafeTimestamp(b.creado);
    if (createdA !== createdB) return createdA - createdB;

    return cleanExamTitle(a.titulo).localeCompare(cleanExamTitle(b.titulo), 'es', { sensitivity: 'base' });
  });
}

const PENDING_SUBMISSIONS_KEY = 'ep_pending_submission_ids';

export function getPendingSubmissionIds(): string[] {
  try {
    const raw = safeStorage.getItem(PENDING_SUBMISSIONS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
  } catch {
    return [];
  }
}

export function addPendingSubmissionId(subId: string): void {
  if (!subId) return;
  try {
    const current = new Set(getPendingSubmissionIds());
    current.add(subId);
    safeStorage.setItem(PENDING_SUBMISSIONS_KEY, JSON.stringify(Array.from(current)));
  } catch {}
}

export function removePendingSubmissionId(subId: string): void {
  if (!subId) return;
  try {
    const next = getPendingSubmissionIds().filter(id => id !== subId);
    safeStorage.setItem(PENDING_SUBMISSIONS_KEY, JSON.stringify(next));
  } catch {}
}

