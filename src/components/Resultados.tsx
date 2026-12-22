/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { 
  BarChart3, Users, Award, Percent, Calendar, 
  ChevronRight, CalendarDays, Clock, Check, X, AlertCircle, RefreshCw, Trash2, Settings, Search,
  Download, Copy, FileText, RotateCcw, ShieldCheck
} from 'lucide-react';
import { User, Exam, Submission, Subject, Parcial, RecycleItem } from '../types';
import { 
  avatarColor, avatarLetter, fmtDate, fmtTime, now, cleanExamTitle, formatGrade5, sortExamsBySubjectAndSequence,
  EXTRA_ATTEMPTS_KEY, EXTRA_ATTEMPTS_META_KEY, getStudentExamAttemptStatus, StudentExamAttemptStatus, getRecycleBin,
  PASSING_SCORE_PERCENT, isScoreApproved
} from '../lib/db';
import { fetchExamsByIdsFromSupabase } from '../lib/supabase';
import { normalizeExamQuestions, detectOrphanAnswers, countCompoundQuestions, SubmissionIntegrityResult, isIncisoItemVF, isQuestionIncisosVF, toNumericIndexArray, toSafeRecord } from '../lib/questionAdapter';

interface ResultadosProps {
  currentUser: User;
  users: User[];
  exams: Exam[];
  submissions: Submission[];
  subjects?: Subject[];
  parciales?: Parcial[];
  recycleBin?: RecycleItem[];
  onRestoreRecycleItem?: (item: RecycleItem) => void;
  onRestoreExamFromCloud?: (exam: Exam) => Promise<void> | void;
  onDeleteExamFromCloud?: (examId: string, examTitle: string) => Promise<void> | void;
  onUpdateSubmissions: (
    updated: Submission[], 
    forceIds?: string[]
  ) => Promise<{ 
    success: boolean; 
    remoteSynced: boolean; 
    error?: string;
    successfulIds?: string[];
    failedIds?: string[];
  }> | void;
  onRefreshSubmissions?: () => Promise<void> | void;
  toast: (msg: string, type: 'success' | 'error' | 'warning' | 'info') => void;
}

export default function Resultados({ 
  currentUser, users, exams, submissions, subjects = [], parciales = [], recycleBin, onRestoreRecycleItem, onRestoreExamFromCloud, onDeleteExamFromCloud, onUpdateSubmissions, onRefreshSubmissions, toast 
}: ResultadosProps) {

  const [activeSubId, setActiveSubId] = useState<string | null>(null);
  const [showDangerZone, setShowDangerZone] = useState(false);
  const [deletingSubId, setDeletingSubId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyWithSubmissions, setOnlyWithSubmissions] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  
  // Local grading scores & comment forms
  const [manualScores, setManualScores] = useState<Record<string, number>>({});
  const [manualComments, setManualComments] = useState<Record<string, string>>({});
  const [isSavingGrading, setIsSavingGrading] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [failedSubmissionIds, setFailedSubmissionIds] = useState<string[]>([]);

  // Per-student extra attempt grant modal state
  const [grantModal, setGrantModal] = useState<{
    exam: Exam;
    submission: Submission;
    studentName: string;
    status: StudentExamAttemptStatus;
  } | null>(null);
  const [grantReason, setGrantReason] = useState('');
  const [isSavingGrant, setIsSavingGrant] = useState(false);

  // Cloud metadata recovery for exams missing locally (e.g. cached in ep_deleted_ids or recycleBin)
  const [cloudOrphanExams, setCloudOrphanExams] = useState<Record<string, Exam>>({});
  const attemptedCloudIdsRef = useRef<Set<string>>(new Set());
  const [confirmDeleteCloudExamId, setConfirmDeleteCloudExamId] = useState<string | null>(null);
  const [isMutatingCloudExam, setIsMutatingCloudExam] = useState(false);
  const [showArchivedExams, setShowArchivedExams] = useState(false);

  const handleDeleteSubmission = async (subId: string, studentName: string) => {
    try {
      setIsDeleting(true);
      const updated = submissions.filter(sub => sub.id !== subId);
      await onUpdateSubmissions(updated);
      toast(`Intento de ${studentName} eliminado con éxito`, 'success');
    } catch {
      toast('Error al eliminar el intento', 'error');
    } finally {
      setIsDeleting(false);
      setDeletingSubId(null);
    }
  };

  const handleConfirmGrantAttempt = async () => {
    if (!grantModal || isSavingGrant) return;
    const { submission, studentName, exam } = grantModal;
    setIsSavingGrant(true);
    try {
      const timeNow = now();
      const prevExtra = parseInt(String(submission.manualComments?.[EXTRA_ATTEMPTS_KEY] || '0'), 10);
      const safePrevExtra = isNaN(prevExtra) || prevExtra < 0 ? 0 : prevExtra;
      const nextExtra = safePrevExtra + 1;
      const reasonText = grantReason.trim() || 'Autorización docente tras análisis del caso';

      const updatedSubs = submissions.map(s => {
        if (s.id !== submission.id) return s;
        return {
          ...s,
          gradedAt: timeNow,
          actualizado: timeNow,
          manualComments: {
            ...(s.manualComments || {}),
            [EXTRA_ATTEMPTS_KEY]: String(nextExtra),
            [EXTRA_ATTEMPTS_META_KEY]: JSON.stringify({
              by: currentUser.nombre || 'Docente',
              at: timeNow,
              reason: reasonText
            })
          }
        };
      });

      const res = await onUpdateSubmissions(updatedSubs, [submission.id]);
      if (res && res.remoteSynced) {
        toast(`Se habilitó +1 intento adicional para ${studentName} en "${cleanExamTitle(exam.titulo)}" ✓`, 'success');
      } else {
        toast(`+1 intento guardado localmente para ${studentName}. Sincronización pendiente con la nube.`, 'warning');
      }
      setGrantModal(null);
      setGrantReason('');
    } catch {
      toast('Error al habilitar el intento adicional', 'error');
    } finally {
      setIsSavingGrant(false);
    }
  };

  const handleRevokeExtraAttempt = async (submission: Submission, studentName: string, exam: Exam) => {
    if (isSavingGrant) return;
    setIsSavingGrant(true);
    try {
      const timeNow = now();
      // Find all submissions for this student & exam that hold extra attempts, decrement 1 from the latest granted one
      const studentObj = users.find(u => u.id === submission.estudianteId) || {
        id: submission.estudianteId,
        nombre: studentName,
        email: '',
        pass: '',
        rol: 'estudiante' as const,
        creado: ''
      };
      const status = getStudentExamAttemptStatus(studentObj, exam, submissions, users);
      const targetGrantSub = [...status.studentSubmissions].find(sub => {
        const val = parseInt(String(sub.manualComments?.[EXTRA_ATTEMPTS_KEY] || '0'), 10);
        return !isNaN(val) && val > 0;
      });
      if (!targetGrantSub) {
        toast('No hay intentos adicionales activos para revocar', 'info');
        return;
      }

      const currentVal = parseInt(String(targetGrantSub.manualComments?.[EXTRA_ATTEMPTS_KEY] || '0'), 10) || 0;
      const nextVal = Math.max(0, currentVal - 1);

      const updatedSubs = submissions.map(s => {
        if (s.id !== targetGrantSub.id) return s;
        const nextComments = { ...(s.manualComments || {}) };
        if (nextVal > 0) {
          nextComments[EXTRA_ATTEMPTS_KEY] = String(nextVal);
        } else {
          delete nextComments[EXTRA_ATTEMPTS_KEY];
          delete nextComments[EXTRA_ATTEMPTS_META_KEY];
        }
        return {
          ...s,
          gradedAt: timeNow,
          actualizado: timeNow,
          manualComments: nextComments
        };
      });

      const res = await onUpdateSubmissions(updatedSubs, [targetGrantSub.id]);
      if (res && res.remoteSynced) {
        toast(`Intento adicional revocado para ${studentName} ✓`, 'success');
      } else {
        toast(`Intento adicional revocado localmente para ${studentName}.`, 'warning');
      }
    } catch {
      toast('Error al revocar el intento adicional', 'error');
    } finally {
      setIsSavingGrant(false);
    }
  };

  // Warn if user attempts to close window while grading persistence is in progress
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isSavingGrading) {
        e.preventDefault();
        e.returnValue = 'Hay calificaciones guardándose en el servidor. Si sales ahora, la persistencia remota podría interrumpirse.';
        return e.returnValue;
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isSavingGrading]);

  const allMyUserIds = (users && currentUser)
    ? users.filter(u => u.nombre === currentUser.nombre || (u.email || '').toLowerCase() === (currentUser.email || '').toLowerCase()).map(u => u.id)
    : [currentUser.id];
  const userAsignaturas = currentUser.asignaturas || [];

  const normalizeMatch = (str?: string) =>
    (str || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

  const findMatchingSubject = (materia?: string) => {
    if (!materia) return undefined;
    const targetNorm = normalizeMatch(materia);
    return (subjects || []).find(
      s => s.id === materia || normalizeMatch(s.nombre) === targetNorm || normalizeMatch(s.codigo) === targetNorm
    );
  };

  const canUserGradeExam = (exam?: Exam | null): boolean => {
    if (!exam) return false;
    if (currentUser.rol === 'admin') return true;
    if (exam.docenteId && (exam.docenteId === currentUser.id || allMyUserIds.includes(exam.docenteId))) return true;
    const subj = findMatchingSubject(exam.materia);
    if (
      subj &&
      (userAsignaturas.includes(subj.id) ||
        subj.docenteId === currentUser.id ||
        (subj.docenteId && allMyUserIds.includes(subj.docenteId)))
    ) {
      return true;
    }
    if (exam.materia && userAsignaturas.includes(exam.materia)) return true;
    return false;
  };

  const filteredExams = exams
    .filter(e => canUserGradeExam(e))
    .filter(e => {
      if (onlyWithSubmissions) {
        const hasSubs = submissions.some(s => s.examenId === e.id);
        if (!hasSubs) return false;
      }
      const q = searchQuery.toLowerCase().trim();
      if (!q) return true;
      const subj = findMatchingSubject(e.materia);
      const subjName = subj ? subj.nombre.toLowerCase() : '';
      const matchesExam = e.titulo.toLowerCase().includes(q) || (e.materia || '').toLowerCase().includes(q) || subjName.includes(q);
      if (matchesExam) return true;
      
      // Check if student name or cedula matches
      const examSubs = submissions.filter(s => s.examenId === e.id);
      return examSubs.some(s => {
        const student = users.find(u => u.id === s.estudianteId);
        const name = student ? student.nombre : (s.estudianteNombre || '');
        const cedula = student?.cedula || '';
        return name.toLowerCase().includes(q) || cedula.toLowerCase().includes(q);
      });
    });

  const myExams = sortExamsBySubjectAndSequence(filteredExams, subjects, parciales);

  const effectiveRecycleBin = recycleBin && recycleBin.length > 0 ? recycleBin : getRecycleBin();
  const activeExamIdsSet = new Set(exams.map(e => e.id));

  const missingOrphanExamIds = Array.from(
    new Set(
      submissions
        .filter(s => Boolean(s.examenId) && !activeExamIdsSet.has(s.examenId))
        .map(s => s.examenId)
        .filter(id => !cloudOrphanExams[id] && !attemptedCloudIdsRef.current.has(id))
    )
  );
  const missingOrphanExamIdsKey = missingOrphanExamIds.join(',');

  useEffect(() => {
    if (!missingOrphanExamIdsKey) return;
    const idsToFetch = missingOrphanExamIdsKey.split(',').filter(Boolean);
    idsToFetch.forEach(id => attemptedCloudIdsRef.current.add(id));
    let cancelled = false;
    fetchExamsByIdsFromSupabase(idsToFetch).then(fetched => {
      if (cancelled || !fetched || fetched.length === 0) return;
      setCloudOrphanExams(prev => {
        const next = { ...prev };
        fetched.forEach(ex => {
          if (ex && ex.id) next[ex.id] = ex;
        });
        return next;
      });
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [missingOrphanExamIdsKey]);

  // Entregas registradas en la BD cuyo examen fue enviado a la papelera u ocultado localmente
  const orphanSubmissions = [...submissions]
    .filter(s => !activeExamIdsSet.has(s.examenId))
    .filter(s => {
      const recycledItem = effectiveRecycleBin.find(r => r.tipo === 'examen' && r.originalId === s.examenId);
      const recycledExam = (recycledItem?.data || recycledItem?.payload) as Exam | undefined;
      const cloudExam = cloudOrphanExams[s.examenId];
      const refExam = recycledExam || cloudExam;

      if (currentUser.rol !== 'admin') {
        if (!refExam) return false;
        const belongsToDocente =
          (refExam.docenteId && (refExam.docenteId === currentUser.id || allMyUserIds.includes(refExam.docenteId))) ||
          (refExam.materia && userAsignaturas.includes(refExam.materia));
        if (!belongsToDocente) return false;
      }

      const q = searchQuery.toLowerCase().trim();
      if (!q) return true;
      const student = users.find(u => u.id === s.estudianteId);
      const stName = (student?.nombre || s.estudianteNombre || '').toLowerCase();
      const cedula = (student?.cedula || '').toLowerCase();
      const recTitle = (refExam?.titulo || recycledItem?.titulo || '').toLowerCase();
      return (
        stName.includes(q) ||
        cedula.includes(q) ||
        recTitle.includes(q) ||
        (s.examenId || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));

  const groupedOrphanExams = React.useMemo(() => {
    const map = new Map<string, {
      examId: string;
      cleanTitle: string;
      recycledItem?: RecycleItem;
      cloudExam?: Exam;
      subs: Submission[];
    }>();

    orphanSubmissions.forEach(s => {
      const key = s.examenId || 'sin-examen';
      let group = map.get(key);
      if (!group) {
        const recycledItem = effectiveRecycleBin.find(r => r.tipo === 'examen' && r.originalId === s.examenId);
        const recycledExam = (recycledItem?.data || recycledItem?.payload) as Exam | undefined;
        const cloudExam = cloudOrphanExams[s.examenId];
        const rawTitle = recycledExam?.titulo || recycledItem?.titulo || cloudExam?.titulo;
        group = {
          examId: s.examenId,
          cleanTitle: rawTitle ? cleanExamTitle(rawTitle) : 'Evaluación archivada',
          recycledItem,
          cloudExam,
          subs: []
        };
        map.set(key, group);
      }
      group.subs.push(s);
    });

    return Array.from(map.values());
  }, [orphanSubmissions, effectiveRecycleBin, cloudOrphanExams]);

  const examsPerPage = 10;
  const totalPages = Math.ceil(myExams.length / examsPerPage) || 1;
  const currentActivePage = Math.min(currentPage, totalPages);
  const paginatedExams = myExams.slice((currentActivePage - 1) * examsPerPage, currentActivePage * examsPerPage);
  
  const activeSub = submissions.find(s => s.id === activeSubId);
  const activeExamFromList = exams.find(e => e.id === activeSub?.examenId);
  const activeRecycledItem = activeSub ? effectiveRecycleBin.find(r => r.tipo === 'examen' && r.originalId === activeSub.examenId) : undefined;
  const activeRecycledExam = (activeRecycledItem?.data || activeRecycledItem?.payload) as Exam | undefined;
  const activeCloudExam = activeSub ? cloudOrphanExams[activeSub.examenId] : undefined;
  const activeExam: Exam | undefined = activeExamFromList || activeRecycledExam || activeCloudExam || (activeSub ? {
    id: activeSub.examenId,
    titulo: 'Examen oculto o eliminado localmente',
    materia: 'Sin asignatura',
    docenteId: '',
    estado: 'cerrado',
    tiempo: 0,
    intentos: 1,
    aprobacion: PASSING_SCORE_PERCENT,
    aleatorio: false,
    mostrarNota: false,
    preguntas: [],
    creado: activeSub.fecha || ''
  } : undefined);
  const activeOrphanStatus: SubmissionIntegrityResult = activeExamFromList
    ? detectOrphanAnswers(activeSub, activeExam)
    : {
        hasOrphans: false,
        orphanKeys: [],
        examQuestionIds: [],
        isExamEmpty: !activeRecycledExam && !activeCloudExam,
        isMissingAnswersWithGrade: false,
        hasOutOfRangeAnswers: false,
        outOfRangeDetails: [],
        isBlocked: true,
        isWarning: false,
        reason: activeRecycledExam
          ? 'La entrega del estudiante está guardada correctamente, pero este examen figura en tu Papelera de Reciclaje. Se muestra en modo lectura protegida (puedes restaurar el examen si deseas editar o recalificar).'
          : activeCloudExam
            ? `La entrega está guardada correctamente. El examen "${cleanExamTitle(activeCloudExam.titulo)}" existe en Supabase (${activeCloudExam.estado === 'activo' ? 'activo para estudiantes' : 'cerrado'}), pero estaba oculto en la caché local de este navegador. Se muestra en modo lectura protegida (puedes restaurarlo a tu lista o eliminarlo de la nube).`
            : 'Esta entrega corresponde a un examen que ya no se encuentra en tu dispositivo ni en la nube. Se muestra en modo lectura protegida.'
      };
  const activeNormalizedQuestions = normalizeExamQuestions(activeExam);
  const grName = activeSub ? (users.find(u => u.id === activeSub.estudianteId)?.nombre || activeSub.estudianteNombre) : '';

  const handleOpenGradingModal = (subId: string) => {
    const sub = submissions.find(s => s.id === subId);
    if (!sub) return;
    setActiveSubId(subId);
    setManualScores(sub.manualScores || {});
    setManualComments(sub.manualComments || {});
    setSaveError(null);
    setFailedSubmissionIds([]);
  };

  const handleManualScoreChange = (qid: string, val: number, max: number) => {
    if (activeOrphanStatus.isBlocked) return;
    const clamped = Math.max(0, Math.min(max, val));
    setManualScores(prev => ({ ...prev, [qid]: clamped }));
  };

  const handleManualCommentChange = (qid: string, val: string) => {
    if (activeOrphanStatus.isBlocked) return;
    setManualComments(prev => ({ ...prev, [qid]: val }));
  };

  const handleSaveGrading = async (isRetry = false) => {
    if (!activeSubId || isSavingGrading) return;
    const sub = submissions.find(s => s.id === activeSubId);
    const exam = exams.find(e => e.id === sub?.examenId);
    if (!sub || !exam) return;

    // Validación de protección de integridad académica:
    // Impide el recálculo destructivo si el examen está incompleto, si existen respuestas huérfanas
    // o si contiene respuestas con opciones eliminadas / fuera de rango
    const orphanStatus = detectOrphanAnswers(sub, exam);
    if (orphanStatus.isBlocked) {
      toast(orphanStatus.reason || 'Guardado bloqueado por protección de integridad académica.', 'warning');
      return;
    }

    setIsSavingGrading(true);
    setSaveError(null);
    toast(isRetry ? 'Reintentando sincronización con el servidor…' : 'Guardando calificaciones en el servidor…', 'info');

    const normQuestions = normalizeExamQuestions(exam);
    let manualSum = 0;
    let autoSum = 0;
    let totalMax = 0;
    let correctCount = 0;
    let incorrectCount = 0;

    const safeRespuestasMap = toSafeRecord(sub.respuestas);
    normQuestions.forEach(q => {
      totalMax += q.puntos;
      const ans = safeRespuestasMap[q.id];

      if (isQuestionIncisosVF(q)) {
        const userAnsObj = toSafeRecord(ans);
        const incisosList = q.incisos || [];
        let correctVFCount = 0;
        incisosList.forEach((inc, iIdx) => {
          const userVal = userAnsObj[iIdx];
          const expected = inc.respuestaVF || 'V';
          if (userVal === expected) {
            correctVFCount++;
          }
        });
        const fraction = incisosList.length > 0 ? (correctVFCount / incisosList.length) : 0;
        autoSum += q.puntos * fraction;
        if (correctVFCount === incisosList.length) {
          correctCount++;
        } else {
          incorrectCount++;
        }
      } else if (q.tipo === 'abierta' || q.tipo === 'escala' || q.tipo === 'incisos') {
        const score = manualScores[q.id] !== undefined ? Number(manualScores[q.id]) : 0;
        manualSum += score;
        if (score >= q.puntos * 0.7) {
          correctCount++;
        } else {
          incorrectCount++;
        }
      } else if (q.tipo === 'multiple' || q.tipo === 'tf' || q.tipo === 'dropdown') {
        if (q.correctas.includes(Number(ans))) {
          autoSum += q.puntos;
          correctCount++;
        } else {
          incorrectCount++;
        }
      } else if (q.tipo === 'matching') {
        const userMatchedObj = toSafeRecord(ans);
        const matchesList = Array.isArray(q.matchCorrectos) ? q.matchCorrectos : [];
        const enunciadosList = Array.isArray(q.enunciados) ? q.enunciados : [];
        let matchesCorrectSum = 0;
        
        enunciadosList.forEach((_, eIdx) => {
          const userVal = userMatchedObj[eIdx];
          const correctVal = matchesList[eIdx];
          if (userVal !== undefined && userVal !== '' && Number(userVal) === Number(correctVal)) {
            matchesCorrectSum++;
          }
        });
        
        const fraction = enunciadosList.length > 0 ? (matchesCorrectSum / enunciadosList.length) : 0;
        autoSum += q.puntos * fraction;
        
        if (matchesCorrectSum === enunciadosList.length) {
          correctCount++;
        } else {
          incorrectCount++;
        }
      } else if (q.tipo === 'table') {
        const userAnswersObj = toSafeRecord(ans);
        let totalBlanksCount = 0;
        let correctBlanksCount = 0;

        // Group elements by column index to validate dynamically by category column
        const colBlanksConfig: Record<number, number[]> = {};
        const colBlanksStudentAnswers: Record<number, number[]> = {};

        (Array.isArray(q.tableRows) ? q.tableRows : []).forEach((row, rIdx) => {
          (Array.isArray(row?.cells) ? row.cells : []).forEach((cell, cIdx) => {
            if (cell?.tipo === 'blank') {
              totalBlanksCount++;
              const correctVal = cell.correctOptionIdx ?? 0;
              if (!colBlanksConfig[cIdx]) colBlanksConfig[cIdx] = [];
              colBlanksConfig[cIdx].push(correctVal);

              const userVal = userAnswersObj[`${rIdx}-${cIdx}`];
              if (userVal !== undefined && userVal !== '') {
                if (!colBlanksStudentAnswers[cIdx]) colBlanksStudentAnswers[cIdx] = [];
                colBlanksStudentAnswers[cIdx].push(Number(userVal));
              }
            }
          });
        });

        // Evaluate column-by-column (Flexible category matching)
        Object.keys(colBlanksConfig).forEach((keyStr) => {
          const cIdx = Number(keyStr);
          const allowed = [...colBlanksConfig[cIdx]];
          const studentAnswers = colBlanksStudentAnswers[cIdx] || [];

          studentAnswers.forEach((val) => {
            const indexInAllowed = allowed.indexOf(val);
            if (indexInAllowed !== -1) {
              correctBlanksCount++;
              allowed.splice(indexInAllowed, 1);
            }
          });
        });

        const fraction = totalBlanksCount > 0 ? (correctBlanksCount / totalBlanksCount) : 0;
        autoSum += q.puntos * fraction;

        if (totalBlanksCount > 0 && correctBlanksCount === totalBlanksCount) {
          correctCount++;
        } else {
          incorrectCount++;
        }
      } else if (q.tipo === 'checkbox') {
        const answersList = toNumericIndexArray(ans);
        const correctList = toNumericIndexArray(q.correctas);
        const isMatched =
          JSON.stringify([...answersList].sort((a, b) => a - b)) ===
          JSON.stringify([...correctList].sort((a, b) => a - b));
        if (isMatched) {
          autoSum += q.puntos;
          correctCount++;
        } else {
          incorrectCount++;
        }
      } else if (q.tipo === 'table_matching') {
        const userMatchedObj = toSafeRecord(ans);
        const rows = Array.isArray(q.tableRows) ? q.tableRows : [];
        let correctCountInTable = 0;
        rows.forEach((row: any, rIdx: number) => {
          const userVal = userMatchedObj[rIdx];
          const correctVal = row?.correctOptionIdx;
          if (userVal !== undefined && userVal !== '' && Number(userVal) === Number(correctVal)) {
            correctCountInTable++;
          }
        });
        const fraction = rows.length > 0 ? (correctCountInTable / rows.length) : 0;
        autoSum += q.puntos * fraction;
        if (rows.length > 0 && correctCountInTable === rows.length) {
          correctCount++;
        } else {
          incorrectCount++;
        }
      }
    });

    const finalScore = totalMax > 0 ? Math.round(((autoSum + manualSum) / totalMax) * 100) : sub.puntaje;
    const isApproved = isScoreApproved(finalScore, exam.aprobacion);
    const timeNow = now();

    const updatedSubs = submissions.map(s => {
      if (s.id === activeSubId) {
        return {
          ...s,
          puntaje: finalScore,
          aprobado: isApproved,
          correctas: correctCount,
          incorrectas: incorrectCount,
          manualScores,
          manualComments,
          estado: 'calificado' as const,
          gradedBy: currentUser.id,
          gradedAt: timeNow,
          actualizado: timeNow,
        };
      }
      return s;
    });

    const forceIdsToSync = (isRetry || failedSubmissionIds.length > 0)
      ? (failedSubmissionIds.length > 0 ? failedSubmissionIds : (activeSubId ? [activeSubId] : undefined))
      : undefined;

    try {
      const result = await onUpdateSubmissions(updatedSubs, forceIdsToSync);
      if (result && result.success === true && result.remoteSynced === true) {
        setSaveError(null);
        setFailedSubmissionIds([]);
        setActiveSubId(null);
        toast('Calificaciones actualizadas y sincronizadas con éxito en el servidor', 'success');
      } else {
        const errMsg = (result && 'error' in result && result.error) || 'No se recibió confirmación verificable de persistencia remota';
        setSaveError(errMsg);
        if (result && 'failedIds' in result && result.failedIds && result.failedIds.length > 0) {
          setFailedSubmissionIds(result.failedIds);
        } else if (activeSubId) {
          setFailedSubmissionIds([activeSubId]);
        }
        toast(`Atención: Calificación guardada localmente, pero falló la sincronización con el servidor: ${errMsg}. Puede reintentar.`, 'warning');
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Error de red o conexión al contactar el servidor';
      setSaveError(errMsg);
      if (activeSubId) {
        setFailedSubmissionIds([activeSubId]);
      }
      toast(`Error de guardado en el servidor: ${errMsg}. Los datos se conservan localmente.`, 'error');
    } finally {
      setIsSavingGrading(false);
    }
  };

  const handleExportSubmissionsJson = () => {
    if (submissions.length === 0) {
      toast('No hay evaluaciones realizadas para exportar', 'warning');
      return;
    }
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify({ submissions }, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute("download", `evaluaciones_realizadas_backup_${now().slice(0, 10)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    toast('Copia de evaluaciones realizadas descargada con éxito', 'success');
  };

  const handleCopySubmissionsSummary = () => {
    if (submissions.length === 0) {
      toast('No hay evaluaciones realizadas para copiar', 'warning');
      return;
    }
    const summaryLines = submissions.map((sub, i) => {
      const ex = exams.find(e => e.id === sub.examenId);
      const student = users.find(u => u.id === sub.estudianteId);
      const studentName = student ? student.nombre : (sub.estudianteNombre || 'Estudiante');
      const examTitle = ex ? ex.titulo.replace(/\n/g, ' ') : 'Examen';
      return `${i + 1}. ${studentName} | ${examTitle} | Puntaje: ${sub.puntaje}/100 | ${isScoreApproved(sub.puntaje, ex?.aprobacion) ? 'APROBADO' : 'REPROBADO'} | Fecha: ${fmtDate(sub.fecha)}`;
    });
    const textToCopy = `=== REGISTRO DE EXÁMENES REALIZADOS ===\nTotal Evaluaciones Presentadas: ${submissions.length}\n\n` + summaryLines.join('\n');
    navigator.clipboard.writeText(textToCopy);
    toast('Resumen de exámenes realizados copiado al portapapeles', 'success');
  };

  return (
    <div className="page-resultados animate-fade-in pb-12">
      <div className="page-header mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="page-title text-2xl font-bold tracking-tight text-slate-900" style={{ color: 'var(--gray-900)' }}>
            Resultados de evaluaciones
          </h2>
          <div className="page-sub text-sm font-medium mt-1 text-slate-500">
            Revisa estadísticas, entregas de estudiantes y califica manualmente respuestas abiertas
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {onRefreshSubmissions && (
            <button
              type="button"
              disabled={isRefreshing}
              onClick={async () => {
                setIsRefreshing(true);
                try {
                  await onRefreshSubmissions();
                } finally {
                  setIsRefreshing(false);
                }
              }}
              className="px-3 py-1.5 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold rounded-xl transition duration-150 flex items-center justify-center gap-1.5 cursor-pointer shadow-xs select-none disabled:opacity-50"
              title="Descargar inmediatamente las entregas más recientes desde la nube"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>{isRefreshing ? 'Actualizando...' : 'Actualizar entregas'}</span>
            </button>
          )}
          {submissions.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleCopySubmissionsSummary}
                className="px-3 py-1.5 border border-indigo-200 bg-indigo-50/80 hover:bg-indigo-100 text-indigo-700 text-xs font-bold rounded-xl transition duration-150 flex items-center justify-center gap-1.5 cursor-pointer shadow-xs select-none"
                title="Copiar lista resumida de todos los exámenes realizados al portapapeles"
              >
                <Copy className="w-3.5 h-3.5 text-indigo-600" />
                <span>Copiar Resumen</span>
              </button>
              <button
                type="button"
                onClick={handleExportSubmissionsJson}
                className="px-3 py-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-xl transition duration-150 flex items-center justify-center gap-1.5 cursor-pointer shadow-xs select-none"
                title="Descargar archivo JSON con todas las entregas y respuestas de los exámenes realizados"
              >
                <Download className="w-3.5 h-3.5 text-indigo-600" />
                <span>Descargar Copia ({submissions.length})</span>
              </button>
            </>
          )}
          {currentUser.rol === 'admin' && (
            <button
              onClick={() => {
                setShowDangerZone(!showDangerZone);
                if (!showDangerZone) {
                  toast('Botones de eliminación de historial habilitados temporalmente.', 'warning');
                }
              }}
              className={`px-3 py-1.5 border text-xs font-extrabold rounded-xl transition duration-200 flex items-center justify-center gap-1.5 cursor-pointer shadow-sm shrink-0 select-none ${
                showDangerZone 
                  ? 'bg-rose-50 border-rose-300 text-rose-700 hover:bg-rose-100 hover:border-rose-450' 
                  : 'bg-white border-slate-200 text-slate-600 hover:border-slate-350'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>{showDangerZone ? '🔒 Desactivar Limpieza' : '🛠️ Modo Limpieza'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Caja de Búsqueda de Evaluaciones/Estudiantes */}
      <div className="mb-6 flex flex-col md:flex-row items-center gap-4 bg-white p-4 rounded-2xl border border-slate-200 shadow-sm theme-bg-surface theme-border justify-between">
        <div className="relative w-full md:max-w-md flex-1">
          <span className="absolute inset-y-0 left-0 flex items-center pl-3.5 pointer-events-none text-slate-400">
            <Search className="w-4 h-4" />
          </span>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Buscar por título de examen, materia o nombre del estudiante..."
            className="w-full pl-10 pr-9 py-2 bg-slate-50/50 hover:bg-slate-50 border border-slate-200 focus:border-indigo-500 focus:bg-white rounded-xl text-sm font-semibold text-slate-800 transition duration-150 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-150"
          />
          {searchQuery && (
            <button
              onClick={() => {
                setSearchQuery('');
                setCurrentPage(1);
              }}
              className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-600 cursor-pointer font-extrabold select-none text-xs transition"
              title="Limpiar búsqueda"
            >
              ✕
            </button>
          )}
        </div>
        <div className="flex items-center gap-2.5 flex-wrap self-start md:self-auto">
          <button
            type="button"
            onClick={() => {
              setOnlyWithSubmissions(prev => !prev);
              setCurrentPage(1);
            }}
            className={`text-xs font-bold px-3 py-1.5 rounded-lg border transition cursor-pointer select-none ${
              onlyWithSubmissions
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {onlyWithSubmissions ? '✓ Solo con entregas' : 'Mostrar solo con entregas'}
          </button>
          <div className="flex items-center gap-1.5 shrink-0 text-xs font-semibold text-slate-500 bg-slate-50/70 py-1.5 px-3 rounded-lg border border-slate-100 select-none">
            <span>Evaluaciones: </span>
            <span className="font-extrabold text-indigo-700">{myExams.length}</span>
          </div>
        </div>
      </div>

      {currentUser.rol === 'admin' && showDangerZone && submissions.length > 0 && (
        <div className="mb-6 p-4 rounded-2xl border-2 border-dashed border-rose-200 bg-rose-50/20 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-fade-in">
          <div className="space-y-1">
            <span className="text-xs font-black text-rose-700 uppercase tracking-widest block select-none">
              ⚠️ ZONA DE SEGURIDAD / ELIMINACIÓN HISTORIAL (ADMINISTRADOR)
            </span>
            <p className="text-[11px] font-semibold text-rose-600 leading-relaxed max-w-2xl">
              Estás en Modo Limpieza. Ahora puedes ver los botones ocultos para eliminar entregas individuales por estudiante debajo, limpiar un parcial completo, o borrar todo el historial masivamente.
            </p>
          </div>
          <button
            onClick={() => {
              if (window.confirm('🚨 ¡ATENCIÓN! ¿Estás totalmente seguro de que deseas eliminar absolutamente TODO el historial de entregas de todos los exámenes del sistema? Esta acción no se puede deshacer.')) {
                onUpdateSubmissions([]);
                toast('Se ha eliminado por completo todo el historial de entregas.', 'success');
                setShowDangerZone(false);
              }
            }}
            className="px-3 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold rounded-xl shadow-sm transition flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Eliminar Todo el Historial</span>
          </button>
        </div>
      )}

      {myExams.length === 0 && orphanSubmissions.length === 0 ? (
        <div className="card bg-white p-8 border rounded-2xl text-center flex flex-col items-center justify-center">
          <Search className="w-10 h-10 text-slate-350 mb-3" />
          <h4 className="font-bold text-slate-700">
            {searchQuery ? 'No se encontraron resultados' : 'Sin estadísticas disponibles'}
          </h4>
          <p className="text-xs text-slate-400 mt-1">
            {searchQuery ? 'Prueba ajustando el texto de tu búsqueda o busca un estudiante diferente.' : 'Cuando tengas exámenes creados con entregas aparecerán aquí.'}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {paginatedExams.map(exam => {
            const examSubs = [...submissions.filter(s => s.examenId === exam.id)].sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
            const totalScore = examSubs.reduce((acc, current) => acc + current.puntaje, 0);
            const avgScore = examSubs.length ? Math.round(totalScore / examSubs.length) : 0;
            const passCount = examSubs.filter(s => isScoreApproved(s.puntaje, exam.aprobacion)).length;
            const subjectObj = (subjects || []).find(s => s.id === exam.materia || s.nombre.toLowerCase().trim() === exam.materia.toLowerCase().trim());
            const subjectName = subjectObj?.nombre || exam.materia;

            return (
              <div key={exam.id} className="card bg-white p-5 rounded-2xl border border-slate-200 shadow-sm theme-bg-surface theme-border">
                <div className="flex justify-between items-start gap-4 mb-4 border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-lg font-bold text-slate-800" style={{ color: 'var(--gray-900)' }} title={exam.titulo}>
                      {cleanExamTitle(exam.titulo)}
                    </h3>
                    <div className="text-xs font-semibold text-slate-400 mt-1 uppercase tracking-wider select-none">
                      {(() => {
                        const comp = countCompoundQuestions(exam);
                        const qText = comp.totalEvaluableItems > comp.totalQuestions 
                          ? `${comp.totalQuestions} preguntas (${comp.totalEvaluableItems} ítems evaluables)`
                          : `${comp.totalQuestions} preguntas`;
                        const baseAtt = exam.intentos === undefined || exam.intentos === null ? 1 : Number(exam.intentos);
                        const attText = baseAtt === 0 ? 'Intentos ilimitados' : `Límite: ${baseAtt} ${baseAtt === 1 ? 'intento' : 'intentos'}`;
                        return `${subjectName} · ${qText} · ${attText} · ${examSubs.length} entregas`;
                      })()}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {currentUser.rol === 'admin' && showDangerZone && examSubs.length > 0 && (
                      <button
                        onClick={() => {
                          if (window.confirm(`¿Estás seguro de que deseas eliminar todas las entregas (${examSubs.length}) para el examen "${exam.titulo}"? Esta acción no se puede deshacer.`)) {
                            const updated = submissions.filter(s => s.examenId !== exam.id);
                            onUpdateSubmissions(updated);
                            toast(`Se han eliminado las entregas para el examen "${exam.titulo}"`, 'success');
                          }
                        }}
                        className="px-2.5 py-1 text-rose-600 hover:text-rose-700 hover:bg-rose-50 border border-rose-100 hover:border-rose-300 rounded-lg text-xs font-extrabold flex items-center gap-1 cursor-pointer transition animate-fade-in"
                        title="Eliminar historial completo de este examen"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Limpiar entregas</span>
                      </button>
                    )}
                    <span className={`inline-flex px-2 py-0.5 text-xs font-bold border rounded-full ${
                      exam.estado === 'activo' 
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-100' 
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}>
                      {exam.estado}
                    </span>
                  </div>
                </div>

                {/* Score Stats boxes */}
                <div className="grid grid-cols-3 gap-3 mb-5">
                  <div className="bg-slate-50 border border-slate-100 rounded-xl p-3 text-center theme-bg-surface">
                    <span className="block text-2xl font-bold text-slate-800" style={{ color: 'var(--gray-900)' }}>{examSubs.length}</span>
                    <span className="text-[10px] uppercase font-bold text-slate-400">Entregas</span>
                  </div>
                  <div className="bg-slate-50 border border-slate-100 rounded-xl p-3 text-center theme-bg-surface">
                    <span className="block text-2xl font-bold text-indigo-700">{avgScore}%</span>
                    <span className="text-[10px] uppercase font-bold text-slate-400">Promedio</span>
                  </div>
                  <div className="bg-slate-50 border border-slate-100 rounded-xl p-3 text-center theme-bg-surface">
                    <span className="block text-2xl font-bold text-emerald-600">{passCount}</span>
                    <span className="text-[10px] uppercase font-bold text-slate-400">Aprobados</span>
                  </div>
                </div>

                {/* Submissions list */}
                {examSubs.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-4 bg-slate-50 rounded-xl">Ningún estudiante ha tomado este examen todavía</p>
                ) : (
                  <div className="table-wrap overflow-hidden border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-sm text-slate-600">
                      <thead>
                        <tr className="bg-slate-50 text-slate-400 font-medium text-xs uppercase tracking-wider theme-bg-surface border-b border-slate-200">
                          <th className="py-2.5 px-4">Estudiante</th>
                          <th className="py-2.5 px-4">Nota</th>
                          <th className="py-2.5 px-4">Estado</th>
                          <th className="py-2.5 px-4">Tiempo</th>
                          <th className="py-2.5 px-4">Fecha</th>
                          <th className="py-2.5 px-4 text-right">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-105 font-medium">
                        {examSubs.map(s => {
                          const student = users.find(u => u.id === s.estudianteId);
                          const stName = student?.nombre || s.estudianteNombre;
                          const isPending = s.estado === 'pendiente';
                          const studentForAttempt: User = student || {
                            id: s.estudianteId,
                            nombre: stName,
                            email: '',
                            pass: '',
                            rol: 'estudiante',
                            creado: ''
                          };
                          const attemptStatus = getStudentExamAttemptStatus(studentForAttempt, exam, submissions, users);
                          const isLatestForStudent = attemptStatus.latestSubmission?.id === s.id;
                          const hasExtraActive = !attemptStatus.isUnlimited && attemptStatus.canTake && attemptStatus.extraGranted > 0;
                          const exceededLimit = !attemptStatus.isUnlimited && attemptStatus.usedAttempts > attemptStatus.totalAllowed;

                          return (
                            <tr key={s.id} className="hover:bg-slate-50/50">
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2">
                                  <div 
                                    className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white shadow-sm shrink-0"
                                    style={{ backgroundColor: avatarColor(stName) }}
                                  >
                                    {avatarLetter(stName)}
                                  </div>
                                  <div>
                                    <span className="text-slate-800 font-semibold block">{stName}</span>
                                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                                      {!attemptStatus.isUnlimited && (
                                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                                          exceededLimit
                                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                                            : hasExtraActive
                                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                              : 'bg-slate-100 text-slate-600 border-slate-200'
                                        }`}>
                                          Intentos: {attemptStatus.usedAttempts}/{attemptStatus.totalAllowed}
                                          {hasExtraActive ? ` (+${attemptStatus.remainingAttempts} extra activo)` : ''}
                                        </span>
                                      )}
                                      {isLatestForStudent && attemptStatus.grantReason && (
                                        <span
                                          className="text-[10px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded truncate max-w-[200px]"
                                          title={`Autorizado por ${attemptStatus.grantedBy || 'Docente'}: ${attemptStatus.grantReason}`}
                                        >
                                          Motivo: {attemptStatus.grantReason}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-bold border rounded-full ${
                                  isScoreApproved(s.puntaje, exam.aprobacion)
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-100' 
                                    : 'bg-rose-50 text-rose-700 border-rose-105'
                                }`}>
                                  <span>{formatGrade5(s.puntaje)}</span>
                                  <span className="text-[10px] font-medium opacity-70">({s.puntaje}%)</span>
                                </span>
                              </td>
                              <td className="py-3 px-4">
                                {isPending ? (
                                  <span className="text-amber-600 inline-flex items-center gap-1 text-xs">
                                    <AlertCircle className="w-3.5 h-3.5 animate-pulse" />
                                    <span>Pendiente grading</span>
                                  </span>
                                ) : isScoreApproved(s.puntaje, exam.aprobacion) ? (
                                  <span className="text-emerald-600 text-xs font-bold">Aprobado</span>
                                ) : (
                                  <span className="text-rose-600 text-xs font-bold">Reprobado</span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-xs text-slate-400">{s.tiempoUsado || '—'}</td>
                              <td className="py-3 px-4 text-xs text-slate-400">
                                {fmtDate(s.fecha)} {fmtTime(s.fecha)}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                  {isLatestForStudent && !attemptStatus.isUnlimited && (
                                    <>
                                      {hasExtraActive && (
                                        <button
                                          type="button"
                                          disabled={isSavingGrant}
                                          onClick={() => handleRevokeExtraAttempt(s, stName, exam)}
                                          className="px-2 py-1 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-[11px] font-bold rounded-lg transition cursor-pointer shadow-2xs disabled:opacity-50"
                                          title="Cancelar intento adicional no utilizado"
                                        >
                                          Revocar extra
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={isSavingGrant}
                                        onClick={() => {
                                          setGrantReason('');
                                          setGrantModal({
                                            exam,
                                            submission: s,
                                            studentName: stName,
                                            status: attemptStatus
                                          });
                                        }}
                                        className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs font-bold rounded-lg transition duration-150 flex items-center gap-1 cursor-pointer shadow-2xs disabled:opacity-50"
                                        title={`Habilitar 1 intento adicional para ${stName} tras analizar la causa`}
                                      >
                                        <RotateCcw className="w-3.5 h-3.5" />
                                        <span>+1 Intento</span>
                                      </button>
                                    </>
                                  )}

                                  <button 
                                    onClick={() => handleOpenGradingModal(s.id)}
                                    className="px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold rounded-lg transition duration-150 cursor-pointer shadow-2xs"
                                  >
                                    Ver respuestas
                                  </button>

                                  {deletingSubId === s.id ? (
                                    <div className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-lg shadow-xs animate-fade-in">
                                      <span className="text-[11px] font-bold text-rose-700">¿Eliminar?</span>
                                      <button
                                        type="button"
                                        disabled={isDeleting}
                                        onClick={() => handleDeleteSubmission(s.id, stName)}
                                        className="px-2 py-0.5 bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black rounded transition cursor-pointer disabled:opacity-50"
                                      >
                                        {isDeleting ? '...' : 'Sí'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isDeleting}
                                        onClick={() => setDeletingSubId(null)}
                                        className="px-2 py-0.5 bg-slate-200 hover:bg-slate-300 text-slate-700 text-[11px] font-bold rounded transition cursor-pointer"
                                      >
                                        No
                                      </button>
                                    </div>
                                  ) : (
                                    <button 
                                      type="button"
                                      onClick={() => setDeletingSubId(s.id)}
                                      className="px-2 py-1 bg-white hover:bg-rose-50 border border-rose-200 text-rose-600 hover:text-rose-700 text-xs font-bold rounded-lg transition duration-150 flex items-center gap-1 cursor-pointer shadow-2xs"
                                      title={`Eliminar este intento de ${stName}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      <span>Eliminar</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}

          {myExams.length > examsPerPage && (
            <div className="flex items-center justify-between p-4.5 rounded-2xl border border-slate-200 bg-white shadow-sm theme-bg-surface theme-border">
              <span className="text-xs font-semibold text-slate-400">
                Mostrando { (currentActivePage - 1) * examsPerPage + 1 } a { Math.min(currentActivePage * examsPerPage, myExams.length) } de { myExams.length } evaluaciones
              </span>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-500 mr-2">
                  Página {currentActivePage} de {totalPages}
                </span>
                <button
                  disabled={currentActivePage === 1}
                  onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                  className="px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-sm transition"
                >
                  Anterior
                </button>
                <button
                  disabled={currentActivePage === totalPages}
                  onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                  className="px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-sm transition"
                >
                  Siguiente
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECCIÓN COLAPSADA DE EVALUACIONES ARCHIVADAS / ELIMINADAS CON ENTREGAS CONSERVADAS */}
      {groupedOrphanExams.length > 0 && (
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white shadow-xs theme-bg-surface theme-border overflow-hidden">
          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-800" style={{ color: 'var(--gray-900)' }}>
                Historial de evaluaciones archivadas ({groupedOrphanExams.length})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {orphanSubmissions.length} entrega{orphanSubmissions.length === 1 ? '' : 's'} conservada{orphanSubmissions.length === 1 ? '' : 's'} de evaluaciones que fueron quitadas de la lista principal.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowArchivedExams(prev => !prev)}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold transition cursor-pointer self-start sm:self-auto shrink-0"
            >
              {(showArchivedExams || myExams.length === 0) ? 'Ocultar archivadas' : `Ver archivadas (${orphanSubmissions.length})`}
            </button>
          </div>

          {(showArchivedExams || myExams.length === 0) && (
            <div className="border-t border-slate-100 p-4 space-y-4 bg-slate-50/50">
              {groupedOrphanExams.map(group => (
                <div key={group.examId} className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs theme-bg-surface theme-border">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 mb-3 border-b border-slate-100">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900" style={{ color: 'var(--gray-900)' }}>
                        {group.cleanTitle}
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Evaluación archivada · {group.subs.length} {group.subs.length === 1 ? 'entrega' : 'entregas'}
                        {group.cloudExam?.estado === 'activo' ? ' · Aún visible para estudiantes' : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {group.recycledItem && onRestoreRecycleItem ? (
                        <button
                          type="button"
                          onClick={() => onRestoreRecycleItem(group.recycledItem!)}
                          className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-xs font-bold rounded-lg transition cursor-pointer flex items-center gap-1.5"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restaurar evaluación</span>
                        </button>
                      ) : group.cloudExam && onRestoreExamFromCloud ? (
                        <button
                          type="button"
                          disabled={isMutatingCloudExam}
                          onClick={async () => {
                            setIsMutatingCloudExam(true);
                            try {
                              await onRestoreExamFromCloud(group.cloudExam!);
                            } finally {
                              setIsMutatingCloudExam(false);
                            }
                          }}
                          className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-xs font-bold rounded-lg transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restaurar a mi lista</span>
                        </button>
                      ) : null}

                      {currentUser.rol === 'admin' && group.cloudExam && onDeleteExamFromCloud && (
                        confirmDeleteCloudExamId === group.examId ? (
                          <div className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-lg">
                            <span className="text-[11px] font-bold text-rose-800">¿Quitar para estudiantes?</span>
                            <button
                              type="button"
                              disabled={isMutatingCloudExam}
                              onClick={async () => {
                                setIsMutatingCloudExam(true);
                                try {
                                  await onDeleteExamFromCloud(group.cloudExam!.id, group.cleanTitle);
                                  setCloudOrphanExams(prev => {
                                    const next = { ...prev };
                                    delete next[group.cloudExam!.id];
                                    return next;
                                  });
                                } finally {
                                  setIsMutatingCloudExam(false);
                                  setConfirmDeleteCloudExamId(null);
                                }
                              }}
                              className="px-2 py-0.5 bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold rounded cursor-pointer disabled:opacity-50"
                            >
                              {isMutatingCloudExam ? '...' : 'Sí, quitar'}
                            </button>
                            <button
                              type="button"
                              disabled={isMutatingCloudExam}
                              onClick={() => setConfirmDeleteCloudExamId(null)}
                              className="px-2 py-0.5 bg-slate-200 hover:bg-slate-300 text-slate-700 text-[11px] font-bold rounded cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCloudExamId(group.examId)}
                            className="px-3 py-1.5 bg-slate-100 hover:bg-rose-50 border border-slate-200 hover:border-rose-200 text-slate-700 hover:text-rose-700 text-xs font-bold rounded-lg transition cursor-pointer"
                            title="Retira esta evaluación antigua para que los estudiantes no vuelvan a verla (las notas se conservan)"
                          >
                            Quitar de disponibles
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  <div className="table-wrap overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-sm text-slate-600">
                      <thead>
                        <tr className="bg-slate-50 text-slate-400 font-semibold text-xs uppercase tracking-wider border-b border-slate-200">
                          <th className="py-2 px-3">Estudiante</th>
                          <th className="py-2 px-3">Nota</th>
                          <th className="py-2 px-3">Fecha</th>
                          <th className="py-2 px-3 text-right">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-medium">
                        {group.subs.map(s => {
                          const student = users.find(u => u.id === s.estudianteId);
                          const stName = student?.nombre || s.estudianteNombre || 'Estudiante';
                          return (
                            <tr key={s.id} className="hover:bg-slate-50/60">
                              <td className="py-2.5 px-3">
                                <div className="flex items-center gap-2">
                                  <div
                                    className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white shadow-sm shrink-0"
                                    style={{ backgroundColor: avatarColor(stName) }}
                                  >
                                    {avatarLetter(stName)}
                                  </div>
                                  <span className="text-slate-800 font-semibold">{stName}</span>
                                </div>
                              </td>
                              <td className="py-2.5 px-3">
                                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-bold border rounded-full tabular-nums ${
                                  isScoreApproved(s.puntaje, group.cloudExam?.aprobacion)
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                                    : 'bg-rose-50 text-rose-700 border-rose-200'
                                }`}>
                                  <span>{formatGrade5(s.puntaje)}</span>
                                  <span className="text-[10px] font-medium opacity-70">({s.puntaje}%)</span>
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-xs text-slate-400 whitespace-nowrap">
                                {fmtDate(s.fecha)} {fmtTime(s.fecha)}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenGradingModal(s.id)}
                                    className="px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold rounded-lg transition cursor-pointer shadow-2xs"
                                  >
                                    Ver respuestas
                                  </button>
                                  {deletingSubId === s.id ? (
                                    <div className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-lg">
                                      <span className="text-[11px] font-bold text-rose-700">¿Eliminar?</span>
                                      <button
                                        type="button"
                                        disabled={isDeleting}
                                        onClick={() => handleDeleteSubmission(s.id, stName)}
                                        className="px-2 py-0.5 bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black rounded cursor-pointer disabled:opacity-50"
                                      >
                                        {isDeleting ? '...' : 'Sí'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isDeleting}
                                        onClick={() => setDeletingSubId(null)}
                                        className="px-2 py-0.5 bg-slate-200 hover:bg-slate-300 text-slate-700 text-[11px] font-bold rounded cursor-pointer"
                                      >
                                        No
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setDeletingSubId(s.id)}
                                      className="px-2 py-1 bg-white hover:bg-rose-50 border border-rose-200 text-rose-600 hover:text-rose-700 text-xs font-bold rounded-lg transition flex items-center gap-1 cursor-pointer shadow-2xs"
                                      title={`Eliminar esta entrega de ${stName}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      <span>Eliminar</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ACTIVE SUBMISSION GRADING MODAL */}
      {activeSubId && activeSub && activeExam && (
        <div className="modal-overlay fixed inset-0 bg-black/45 flex items-center justify-center z-[200] p-4">
          <div className="modal bg-white rounded-2xl shadow-xl w-full max-w-3xl overflow-y-auto max-h-[90vh] theme-bg-surface flex flex-col">
            <div className="modal-header border-b border-slate-100 p-4.5 flex items-center justify-between sticky top-0 bg-white z-10">
              <h3 className="modal-title font-bold text-slate-900 border-none">Detalles del Examen</h3>
              <button 
                onClick={() => setActiveSubId(null)} 
                className="modal-close hover:bg-slate-100 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 transition"
              >
                ✕
              </button>
            </div>

            <div className="modal-body p-5 space-y-5 overflow-y-auto flex-1 text-left">
              
              {/* Score circle layout */}
              <div className="text-center py-4 flex flex-col items-center">
                <div className={`w-[96px] h-[96px] rounded-full flex flex-col items-center justify-center border-4 ${
                  isScoreApproved(activeSub.puntaje, activeExam.aprobacion)
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-700' 
                    : 'border-rose-500 bg-rose-50 text-rose-700'
                }`}>
                  <span className="text-2xl font-extrabold">{activeSub.puntaje}%</span>
                  <span className="text-[10px] font-bold uppercase tracking-wide mt-0.5">
                    {isScoreApproved(activeSub.puntaje, activeExam.aprobacion) ? 'Aprobado' : 'Reprobado'}
                  </span>
                </div>
                <h4 className="text-base font-bold text-slate-800 mt-2.5">{grName}</h4>
                <p className="text-xs text-slate-400">{activeExam.titulo}</p>

                {/* Details banner */}
                <div className="grid grid-cols-3 gap-3 w-full max-w-sm mt-4">
                  <div className="bg-slate-50 border p-2 rounded-lg text-center">
                    <span className="block text-sm font-semibold text-slate-700">{activeSub.correctas}</span>
                    <span className="text-[9px] uppercase font-bold text-slate-400">Correctas</span>
                  </div>
                  <div className="bg-slate-50 border p-2 rounded-lg text-center">
                    <span className="block text-sm font-semibold text-slate-700">{activeSub.incorrectas}</span>
                    <span className="text-[9px] uppercase font-bold text-slate-400">Incorrectas</span>
                  </div>
                  <div className="bg-slate-50 border p-2 rounded-lg text-center">
                    <span className="block text-sm font-semibold text-slate-700">{activeSub.tiempoUsado}</span>
                    <span className="text-[9px] uppercase font-bold text-slate-400">Tiempo</span>
                  </div>
                </div>

                {/* Academic Integrity & Historical Grade Protection Banner */}
                {activeOrphanStatus.isBlocked && (
                  <div className="mt-4 w-full bg-amber-50/90 border border-amber-200 text-amber-900 p-3.5 rounded-xl text-left flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div className="text-xs">
                      <p className="font-bold text-amber-950 mb-0.5">Protección de Integridad Académica Activada</p>
                      <p className="text-amber-800 leading-relaxed">{activeOrphanStatus.reason}</p>
                      <p className="mt-1 font-semibold text-[11px] text-amber-700">
                        La nota histórica de esta entrega ({activeSub.puntaje}%) se encuentra protegida. El recálculo y guardado automático están deshabilitados para evitar pérdida de datos.
                      </p>
                    </div>
                  </div>
                )}

                {/* Version warning banner (Soft Warning: allows grading, alerts teacher) */}
                {!activeOrphanStatus.isBlocked && activeOrphanStatus.isWarning && (
                  <div className="mt-4 w-full bg-blue-50/90 border border-blue-200 text-blue-900 p-3.5 rounded-xl text-left flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                    <div className="text-xs">
                      <p className="font-bold text-blue-950 mb-0.5">
                        {activeOrphanStatus.hasOutOfRangeAnswers || activeOrphanStatus.hasOrphans
                          ? 'Aviso de Revisión de Respuestas'
                          : 'Aviso de Modificación Posterior del Examen'}
                      </p>
                      <p className="text-blue-800 leading-relaxed">{activeOrphanStatus.warningReason}</p>
                      <p className="mt-1 font-semibold text-[11px] text-blue-700">
                        Puedes calificar normalmente las preguntas abiertas y guardar la evaluación.
                      </p>
                    </div>
                  </div>
                )}
              </div>

              <hr className="border-slate-100" />

              {/* Questions Renderers for verification */}
              <div className="space-y-4">
                <h5 className="font-bold text-sm text-slate-800 mb-3">Respuestas enviadas:</h5>
                {activeNormalizedQuestions.map((q, index) => {
                  const activeRespuestasMap = toSafeRecord(activeSub.respuestas);
                  const studentAns = activeRespuestasMap[q.id];
                  const opcionesArr = Array.isArray(q.opciones) ? q.opciones : [];
                  const correctasArr = toNumericIndexArray(q.correctas);
                  let isCorrect: boolean | null = null;
                  let readableAnsText = '';
                  let matchingDetails: { enunciado: string; correctTerm: string; studentTerm: string; isItemCorrect: boolean }[] = [];
                  let tableDetails: { filaIdx: number; colIdx: number; colName: string; correctTerm: string; studentTerm: string; isItemCorrect: boolean }[] = [];
                  let tableMatchingDetails: { label: string; correctTerm: string; studentTerm: string; isItemCorrect: boolean }[] = [];

                  if (q.tipo === 'abierta') {
                    readableAnsText =
                      studentAns === undefined || studentAns === null || studentAns === ''
                        ? 'Sin respuesta'
                        : typeof studentAns === 'string'
                          ? studentAns
                          : JSON.stringify(studentAns);
                  } else if (q.tipo === 'multiple' || q.tipo === 'tf' || q.tipo === 'dropdown') {
                    const idx = Number(studentAns);
                    isCorrect = correctasArr.includes(idx);
                    readableAnsText = (q.tipo === 'tf' ? ['Verdadero', 'Falso'][idx] : opcionesArr[idx]) || 'Sin respuesta';
                  } else if (q.tipo === 'checkbox') {
                    const selected = toNumericIndexArray(studentAns);
                    isCorrect =
                      JSON.stringify([...selected].sort((a, b) => a - b)) ===
                      JSON.stringify([...correctasArr].sort((a, b) => a - b));
                    readableAnsText = selected.map((s: number) => opcionesArr[s]).filter(Boolean).join(', ') || 'Sin respuesta';
                  } else if (q.tipo === 'escala') {
                    readableAnsText = studentAns ? `Puntaje: ${studentAns}` : 'Sin responder';
                  } else if (q.tipo === 'matching') {
                    const userMatchedObj = toSafeRecord(studentAns);
                    const matchesList = Array.isArray(q.matchCorrectos) ? q.matchCorrectos : [];
                    const enunciadosList = Array.isArray(q.enunciados) ? q.enunciados : [];
                    let correctCountMatches = 0;

                    matchingDetails = enunciadosList.map((enun, eIdx) => {
                      const correctIdx = matchesList[eIdx];
                      const studentIdx = userMatchedObj[eIdx];
                      const correctTerm = opcionesArr[correctIdx] || '—';
                      const studentTerm = studentIdx !== undefined && studentIdx !== '' ? (opcionesArr[studentIdx] || 'Sin responder') : 'Sin responder';
                      const isItemCorrect = studentIdx !== undefined && studentIdx !== '' && Number(studentIdx) === Number(correctIdx);
                      if (isItemCorrect) correctCountMatches++;
                      return { enunciado: enun, correctTerm, studentTerm, isItemCorrect };
                    });

                    isCorrect = correctCountMatches === enunciadosList.length;
                    readableAnsText = `${correctCountMatches} de ${enunciadosList.length} correctas`;
                  } else if (q.tipo === 'table') {
                    const userAnswersObj = toSafeRecord(studentAns);
                    const safeRows = Array.isArray(q.tableRows) ? q.tableRows : [];
                    let totalBlanksCount = 0;
                    let correctBlanksCount = 0;

                    // Group all valid options allowed for each column
                    const allowedByCol: Record<number, number[]> = {};
                    safeRows.forEach((row) => {
                      (Array.isArray(row?.cells) ? row.cells : []).forEach((cell, cIdx) => {
                        if (cell?.tipo === 'blank') {
                          if (!allowedByCol[cIdx]) allowedByCol[cIdx] = [];
                          allowedByCol[cIdx].push(cell.correctOptionIdx ?? 0);
                        }
                      });
                    });

                    // Track used ones per column to avoid duplicate scoring
                    const consumedByCol: Record<number, number[]> = {};

                    safeRows.forEach((row, rIdx) => {
                      (Array.isArray(row?.cells) ? row.cells : []).forEach((cell, cIdx) => {
                        if (cell?.tipo === 'blank') {
                          totalBlanksCount++;
                          const colName = (q.columnas || [])[cIdx] || `Columna ${cIdx + 1}`;
                          const correctIdx = cell.correctOptionIdx ?? 0;
                          const studentIdx = userAnswersObj[`${rIdx}-${cIdx}`];
                          const correctTerm = opcionesArr[correctIdx] || '—';
                          const studentTerm = studentIdx !== undefined && studentIdx !== '' ? (opcionesArr[studentIdx] || 'Sin responder') : 'Sin responder';
                          
                          let isItemCorrect = false;
                          if (studentIdx !== undefined && studentIdx !== '') {
                            const sVal = Number(studentIdx);
                            const allowed = allowedByCol[cIdx] || [];
                            const consumed = consumedByCol[cIdx] || [];
                            const allowCount = allowed.filter(v => v === sVal).length;
                            const consumeCount = consumed.filter(v => v === sVal).length;
                            if (allowCount > consumeCount) {
                              if (!consumedByCol[cIdx]) consumedByCol[cIdx] = [];
                              consumedByCol[cIdx].push(sVal);
                              isItemCorrect = true;
                              correctBlanksCount++;
                            }
                          }

                          tableDetails.push({
                            filaIdx: rIdx,
                            colIdx: cIdx,
                            colName,
                            correctTerm,
                            studentTerm,
                            isItemCorrect
                          });
                        }
                      });
                    });

                    isCorrect = totalBlanksCount > 0 && correctBlanksCount === totalBlanksCount;
                  } else if (q.tipo === 'incisos') {
                    const isVF = isQuestionIncisosVF(q);
                    if (isVF) {
                      const userAnsObj = toSafeRecord(studentAns);
                      const incisosList = Array.isArray(q.incisos) ? q.incisos : [];
                      let correctVFCount = 0;
                      incisosList.forEach((inc, iIdx) => {
                        const userVal = userAnsObj[iIdx];
                        const expected = inc.respuestaVF || 'V';
                        if (userVal === expected) correctVFCount++;
                      });
                      isCorrect = incisosList.length > 0 && correctVFCount === incisosList.length;
                      readableAnsText = `${correctVFCount} de ${incisosList.length} afirmaciones correctas`;
                    } else if (typeof studentAns === 'string' && studentAns.trim() !== '') {
                      readableAnsText = studentAns;
                    } else {
                      readableAnsText = 'Respuestas por incisos (Texto libre)';
                    }
                  } else if (q.tipo === 'table_matching') {
                    const userMatchedObj = toSafeRecord(studentAns);
                    const rows = Array.isArray(q.tableRows) ? q.tableRows : [];
                    const opts = Array.isArray(q.tableOptions) ? q.tableOptions : [];
                    let correctCountInTable = 0;

                    tableMatchingDetails = rows.map((row: any, rIdx: number) => {
                      const correctIdx = row?.correctOptionIdx;
                      const studentIdx = userMatchedObj[rIdx];
                      const correctTerm = opts[correctIdx] || '—';
                      const studentTerm =
                        studentIdx !== undefined && studentIdx !== ''
                          ? (opts[studentIdx] || 'Sin responder')
                          : 'Sin responder';
                      const isItemCorrect =
                        studentIdx !== undefined &&
                        studentIdx !== '' &&
                        Number(studentIdx) === Number(correctIdx);
                      if (isItemCorrect) correctCountInTable++;
                      const label = Array.isArray(row?.cells) ? row.cells.filter(Boolean).join(' — ') : `Fila ${rIdx + 1}`;
                      return { label, correctTerm, studentTerm, isItemCorrect };
                    });

                    isCorrect = rows.length > 0 && correctCountInTable === rows.length;
                    readableAnsText = `${correctCountInTable} de ${rows.length} correctas`;
                  }

                  const isVFIncisos = isQuestionIncisosVF(q);
                  const isTextGraded = (q.tipo === 'abierta' || q.tipo === 'escala' || (q.tipo === 'incisos' && !isVFIncisos));
                  let earnedPoints = 0;
                  if (isTextGraded) {
                    earnedPoints = manualScores[q.id] !== undefined ? manualScores[q.id] : 0;
                  } else if (isVFIncisos) {
                    const userAnsObj = toSafeRecord(studentAns);
                    const incisosList = Array.isArray(q.incisos) ? q.incisos : [];
                    let correctVFCount = 0;
                    incisosList.forEach((inc, iIdx) => {
                      if (userAnsObj[iIdx] === (inc.respuestaVF || 'V')) correctVFCount++;
                    });
                    const fraction = incisosList.length > 0 ? (correctVFCount / incisosList.length) : 0;
                    earnedPoints = Math.round(q.puntos * fraction);
                  } else if (q.tipo === 'matching') {
                    const userMatchedObj = toSafeRecord(studentAns);
                    const matchesList = Array.isArray(q.matchCorrectos) ? q.matchCorrectos : [];
                    const enunciadosList = Array.isArray(q.enunciados) ? q.enunciados : [];
                    let matchesCorrectSum = 0;
                    enunciadosList.forEach((_, eIdx) => {
                      const userVal = userMatchedObj[eIdx];
                      const correctVal = matchesList[eIdx];
                      if (userVal !== undefined && userVal !== '' && Number(userVal) === Number(correctVal)) {
                        matchesCorrectSum++;
                      }
                    });
                    const fraction = enunciadosList.length > 0 ? (matchesCorrectSum / enunciadosList.length) : 0;
                    earnedPoints = Math.round(q.puntos * fraction);
                  } else if (q.tipo === 'table') {
                    const userAnswersObj = toSafeRecord(studentAns);
                    let totalBlanksCount = 0;
                    let correctBlanksCount = 0;

                    const colBlanksConfig: Record<number, number[]> = {};
                    const colBlanksStudentAnswers: Record<number, number[]> = {};

                    (Array.isArray(q.tableRows) ? q.tableRows : []).forEach((row, rIdx) => {
                      (Array.isArray(row?.cells) ? row.cells : []).forEach((cell, cIdx) => {
                        if (cell?.tipo === 'blank') {
                          totalBlanksCount++;
                          const correctVal = cell.correctOptionIdx ?? 0;
                          if (!colBlanksConfig[cIdx]) colBlanksConfig[cIdx] = [];
                          colBlanksConfig[cIdx].push(correctVal);

                          const userVal = userAnswersObj[`${rIdx}-${cIdx}`];
                          if (userVal !== undefined && userVal !== '') {
                            if (!colBlanksStudentAnswers[cIdx]) colBlanksStudentAnswers[cIdx] = [];
                            colBlanksStudentAnswers[cIdx].push(Number(userVal));
                          }
                        }
                      });
                    });

                    Object.keys(colBlanksConfig).forEach((keyStr) => {
                      const cIdx = Number(keyStr);
                      const allowed = [...colBlanksConfig[cIdx]];
                      const studentAnswers = colBlanksStudentAnswers[cIdx] || [];

                      studentAnswers.forEach((val) => {
                        const indexInAllowed = allowed.indexOf(val);
                        if (indexInAllowed !== -1) {
                          correctBlanksCount++;
                          allowed.splice(indexInAllowed, 1);
                        }
                      });
                    });

                    const fraction = totalBlanksCount > 0 ? (correctBlanksCount / totalBlanksCount) : 0;
                    earnedPoints = Math.round(q.puntos * fraction);
                  } else if (q.tipo === 'table_matching') {
                    const userMatchedObj = toSafeRecord(studentAns);
                    const rows = Array.isArray(q.tableRows) ? q.tableRows : [];
                    let correctCountInTable = 0;
                    rows.forEach((row: any, rIdx: number) => {
                      const userVal = userMatchedObj[rIdx];
                      const correctVal = row?.correctOptionIdx;
                      if (userVal !== undefined && userVal !== '' && Number(userVal) === Number(correctVal)) {
                        correctCountInTable++;
                      }
                    });
                    const fraction = rows.length > 0 ? (correctCountInTable / rows.length) : 0;
                    earnedPoints = Math.round(q.puntos * fraction);
                  } else {
                    earnedPoints = isCorrect ? q.puntos : 0;
                  }

                  const bannerBg = isTextGraded 
                    ? 'bg-slate-50 border-slate-205'
                    : isCorrect 
                      ? 'bg-emerald-50/55 border-emerald-100 text-slate-800' 
                      : 'bg-rose-50/55 border-rose-100 text-slate-800';

                  const canGrade = canUserGradeExam(activeExam);

                  return (
                    <div key={q.id} className={`p-4 rounded-xl border ${bannerBg} text-slate-700 text-xs`}>
                      <div className="flex justify-between items-start mb-2">
                        <span className="text-slate-400 font-semibold uppercase text-[9px] tracking-wider">
                          Pregunta {index + 1} · {q.puntos} pts
                        </span>
                        <span className="font-bold text-indigo-700">Puntos: {earnedPoints} / {q.puntos}</span>
                      </div>
                      
                      <p className="font-semibold text-slate-900 leading-snug mb-2 text-[12.5px] whitespace-pre-wrap">{q.texto}</p>
                      
                      <div className="flex items-start gap-1 p-2.5 bg-white dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 mt-2 font-medium shadow-2xs">
                        {isTextGraded ? (
                          <span className="text-indigo-600 dark:text-indigo-400 font-bold mr-1 text-sm">📝</span>
                        ) : isCorrect ? (
                          <span className="text-emerald-600 font-bold mr-1">✅</span>
                        ) : (
                          <span className="text-rose-600 font-bold mr-1">❌</span>
                        )}
                        <div className="flex-1 min-w-0">
                          {isTextGraded && (
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide block mb-0.5">
                              Respuesta escrita por el estudiante:
                            </span>
                          )}
                          <span className={`whitespace-pre-wrap ${!readableAnsText || readableAnsText === 'Sin respuesta' ? 'italic text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                            {readableAnsText}
                          </span>
                        </div>
                      </div>

                      {/* Clave modelo y criterio del docente para preguntas con respuestaEsperada o criterioDocente */}
                      {(q.respuestaEsperada || q.criterioDocente) && canGrade && (
                        <div className="mt-2.5 p-3 rounded-lg border border-indigo-200 bg-indigo-50/70 dark:bg-indigo-950/30 dark:border-indigo-900/50 text-left">
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-[10.5px] font-bold text-indigo-900 dark:text-indigo-300 uppercase tracking-wide flex items-center gap-1.5">
                              🔒 Clave Modelo / Guía de Calificación del Docente
                            </span>
                            <span className="text-[9px] bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200 font-extrabold px-1.5 py-0.5 rounded border border-indigo-200 dark:border-indigo-800">
                              Oculto al estudiante
                            </span>
                          </div>
                          <p className="text-xs text-indigo-950 dark:text-indigo-100 whitespace-pre-wrap leading-relaxed font-medium">
                            {q.respuestaEsperada}
                          </p>
                          {q.criterioDocente && (
                            <div className="mt-2 pt-1.5 border-t border-indigo-200/60 dark:border-indigo-900/60 text-[11px] text-indigo-800 dark:text-indigo-300">
                              <span className="font-bold">📋 Criterio / Rúbrica interna: </span>
                              <span>{q.criterioDocente}</span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* If matching question, present a detailed side-by-side matches breakdown */}
                      {q.tipo === 'matching' && matchingDetails.length > 0 && (
                        <div className="mt-3 space-y-2 p-4 rounded-xl border border-slate-200 bg-slate-50/50 dark:bg-slate-900/20 dark:border-slate-800">
                          <div className="text-[10px] font-extrabold text-slate-400 dark:text-slate-505 uppercase tracking-wide mb-2.5 block text-left">
                            Análisis de Relación de Conceptos:
                          </div>
                          <div className="space-y-1.5">
                            {matchingDetails.map((item, itemIdx) => (
                              <div 
                                key={itemIdx} 
                                className={`flex flex-col sm:flex-row sm:items-center justify-between text-[11px] gap-3 p-2.5 rounded-lg border bg-white shadow-sm font-medium text-left transition ${
                                  item.isItemCorrect 
                                    ? 'border-emerald-100 dark:border-emerald-900/30' 
                                    : 'border-rose-100 dark:border-rose-950/30'
                                }`}
                              >
                                <div className="flex items-start gap-1.5 flex-1 min-w-0">
                                  <span className="text-slate-400 font-extrabold shrink-0">{itemIdx + 1}.</span>
                                  <span className="text-slate-700 dark:text-slate-200 font-semibold whitespace-pre-wrap">{item.enunciado}</span>
                                </div>
                                <div className="flex flex-col sm:flex-row flex-wrap items-start sm:items-center gap-2 sm:justify-end max-w-full min-w-0">
                                  <span className={`px-2.5 py-1 rounded text-[10.5px] font-bold max-w-full break-words leading-relaxed text-left ${
                                    item.isItemCorrect 
                                      ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800' 
                                      : 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                                  }`}>
                                    Elegiste: {item.studentTerm}
                                  </span>
                                  {!item.isItemCorrect && (
                                    <span className="text-emerald-800 dark:text-emerald-200 text-[10.5px] font-bold bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1 rounded border border-emerald-200 dark:border-emerald-900 max-w-full break-words leading-relaxed text-left">
                                      Correcta: {item.correctTerm}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* If table question, present a detailed side-by-side matches breakdown */}
                      {q.tipo === 'table' && tableDetails.length > 0 && (
                        <div className="mt-3 space-y-2 p-4 rounded-xl border border-slate-200 bg-slate-50/50 dark:bg-slate-900/20 dark:border-slate-800">
                          <div className="text-[10px] font-extrabold text-slate-400 dark:text-slate-505 uppercase tracking-wide mb-2.5 block text-left">
                            Análisis de Respuestas en la Tabla:
                          </div>
                          <div className="space-y-1.5">
                            {tableDetails.map((item, itemIdx) => (
                              <div 
                                key={itemIdx} 
                                className={`flex flex-col sm:flex-row sm:items-center justify-between text-[11px] gap-3 p-2.5 rounded-lg border bg-white shadow-sm font-medium text-left transition ${
                                  item.isItemCorrect 
                                    ? 'border-emerald-100 dark:border-emerald-900/30' 
                                    : 'border-rose-100 dark:border-rose-950/30'
                                }`}
                              >
                                <div className="flex-1 min-w-0">
                                  <span className="text-slate-400 font-extrabold shrink-s mr-1.5 text-[10px]">Espacio {itemIdx + 1}:</span>
                                  <span className="text-slate-705 dark:text-slate-300">
                                    Fila {item.filaIdx + 1} · Columna <span className="text-indigo-600 font-bold dark:text-cyan-400">{item.colName}</span>
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                                    item.isItemCorrect 
                                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400' 
                                      : 'bg-rose-55 text-rose-700 dark:bg-rose-950/40 dark:text-rose-405'
                                  }`}>
                                    Pusiste: {item.studentTerm}
                                  </span>
                                  {!item.isItemCorrect && (
                                    <span className="text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded border border-emerald-100 dark:border-emerald-900">
                                      Correcta: {item.correctTerm}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* If table_matching question, present a detailed row-by-row breakdown */}
                      {q.tipo === 'table_matching' && tableMatchingDetails.length > 0 && (
                        <div className="mt-3 space-y-2 p-4 rounded-xl border border-slate-200 bg-slate-50/50 dark:bg-slate-900/20 dark:border-slate-800">
                          <div className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wide mb-2.5 block text-left">
                            Análisis de Emparejamiento en Tabla:
                          </div>
                          <div className="space-y-1.5">
                            {tableMatchingDetails.map((item, itemIdx) => (
                              <div
                                key={itemIdx}
                                className={`flex flex-col sm:flex-row sm:items-center justify-between text-[11px] gap-3 p-2.5 rounded-lg border bg-white shadow-sm font-medium text-left transition ${
                                  item.isItemCorrect
                                    ? 'border-emerald-100 dark:border-emerald-900/30'
                                    : 'border-rose-100 dark:border-rose-950/30'
                                }`}
                              >
                                <div className="flex items-start gap-1.5 flex-1 min-w-0">
                                  <span className="text-slate-400 font-extrabold shrink-0">{itemIdx + 1}.</span>
                                  <span className="text-slate-700 dark:text-slate-200 font-semibold whitespace-pre-wrap">{item.label}</span>
                                </div>
                                <div className="flex flex-col sm:flex-row flex-wrap items-start sm:items-center gap-2 sm:justify-end max-w-full min-w-0">
                                  <span className={`px-2.5 py-1 rounded text-[10.5px] font-bold max-w-full break-words leading-relaxed text-left ${
                                    item.isItemCorrect
                                      ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                      : 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                                  }`}>
                                    Elegiste: {item.studentTerm}
                                  </span>
                                  {!item.isItemCorrect && (
                                    <span className="text-emerald-800 dark:text-emerald-200 text-[10.5px] font-bold bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1 rounded border border-emerald-200 dark:border-emerald-900 max-w-full break-words leading-relaxed text-left">
                                      Correcta: {item.correctTerm}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* If incisos question, present a breakdown of each literal response */}
                      {q.tipo === 'incisos' && (q.incisos || []).length > 0 && (
                        <div className="mt-3 space-y-2 p-4 rounded-xl border border-slate-200 bg-slate-50/50 dark:bg-slate-900/20 dark:border-slate-800 text-left">
                          <div className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wide mb-2.5 block">
                            Respuestas por Incisos:
                          </div>
                          <div className="space-y-2">
                            {(q.incisos || []).map((inc, iIdx) => {
                              const letter = String.fromCharCode(97 + iIdx);
                              const isVF = isIncisoItemVF(q, inc);
                              const userAnsObj = toSafeRecord(studentAns);
                              const sVal = userAnsObj[iIdx];
                              const expectedVF = inc.respuestaVF || 'V';
                              const isItemCorrect = isVF && sVal === expectedVF;

                              return (
                                <div key={iIdx} className="p-3 bg-white dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 text-xs space-y-1.5 shadow-2xs">
                                  <div className="flex items-start gap-2">
                                    <span className="font-black text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-700 px-2 py-0.5 rounded uppercase text-[10.5px]">
                                      {letter})
                                    </span>
                                    <span className="font-semibold text-slate-900 dark:text-slate-100 flex-1">{inc.texto}</span>
                                    {isVF && sVal && (
                                      <span className={`px-2 py-0.5 rounded text-[10.5px] font-black shrink-0 ${
                                        isItemCorrect 
                                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400' 
                                          : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400'
                                      }`}>
                                        {isItemCorrect ? '✅ Correcto' : '❌ Incorrecto'}
                                      </span>
                                    )}
                                  </div>

                                  {isVF ? (
                                    <div className="pl-6 flex flex-wrap items-center gap-3 text-xs pt-0.5">
                                      <span className="font-bold text-slate-700 dark:text-slate-300">
                                        Elegiste: <span className="font-black underline">{sVal ? (sVal === 'V' ? 'Verdadero (V)' : 'Falso (F)') : 'Sin responder'}</span>
                                      </span>
                                      {!isItemCorrect && (
                                        <span className="text-emerald-700 dark:text-emerald-300 font-extrabold bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
                                          Correcta: {expectedVF === 'V' ? 'Verdadero (V)' : 'Falso (F)'}
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    <>
                                      <div className="pl-6 text-slate-900 dark:text-slate-100 font-medium bg-slate-50 dark:bg-slate-900/60 p-2 rounded border border-slate-100 dark:border-slate-800">
                                        <span className="text-[10px] text-slate-400 font-bold block mb-0.5">Respuesta del estudiante:</span>
                                        <p className="whitespace-pre-wrap">{sVal || 'Sin responder'}</p>
                                      </div>
                                      {inc.respuestaEsperada && (
                                        <div className="pl-6 text-[11px] text-emerald-700 dark:text-emerald-400">
                                          <span className="font-bold">Guía / Clave esperada:</span> {inc.respuestaEsperada}
                                        </div>
                                      )}
                                    </>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Expected correct options if wrong */}
                      {!isTextGraded && q.tipo !== 'matching' && q.tipo !== 'table' && q.tipo !== 'table_matching' && isCorrect === false && (
                        <div className="mt-2 text-[10px] text-emerald-600 font-bold">
                          ✓ Correcta: {q.correctas.map(idx => q.opciones[idx]).join(' + ')}
                        </div>
                      )}

                      {/* Manual grading form for open text answers */}
                      {isTextGraded && canGrade && activeOrphanStatus.isBlocked && (
                        <div className="mt-3 p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-800 flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                          <span>
                            Calificación manual bloqueada temporalmente: {activeOrphanStatus.reason || 'esta entrega se encuentra en modo lectura protegida.'}
                          </span>
                        </div>
                      )}
                      {isTextGraded && canGrade && !activeOrphanStatus.isBlocked && (
                        <div className="mt-3 p-3 bg-white dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row gap-3 items-center">
                          <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 select-none block shrink-0">Calificar puntos:</label>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <input 
                              type="number" 
                              min={0}
                              max={q.puntos}
                              value={manualScores[q.id] !== undefined ? manualScores[q.id] : ''}
                              onChange={e => handleManualScoreChange(q.id, Number(e.target.value), q.puntos)}
                              className="bg-slate-50 dark:bg-slate-900 w-18 p-1.5 border border-slate-300 dark:border-slate-600 rounded text-center text-xs font-bold text-slate-900 dark:text-white"
                              placeholder="0"
                            />
                            <span className="text-[11px] font-bold text-slate-500">/ {q.puntos} pts</span>
                          </div>

                          {/* Quick score buttons */}
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleManualScoreChange(q.id, q.puntos, q.puntos)}
                              className="px-2 py-1 text-[10.5px] font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 rounded transition cursor-pointer"
                              title="Asignar todo el puntaje"
                            >
                              ✓ Todo ({q.puntos})
                            </button>
                            <button
                              type="button"
                              onClick={() => handleManualScoreChange(q.id, Math.round(q.puntos / 2), q.puntos)}
                              className="px-2 py-1 text-[10.5px] font-bold bg-amber-50 text-amber-700 hover:bg-amber-100 border border-amber-200 rounded transition cursor-pointer"
                              title="Asignar mitad de puntos"
                            >
                              ½ ({Math.round(q.puntos / 2)})
                            </button>
                            <button
                              type="button"
                              onClick={() => handleManualScoreChange(q.id, 0, q.puntos)}
                              className="px-2 py-1 text-[10.5px] font-bold bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-200 rounded transition cursor-pointer"
                              title="Asignar 0 puntos"
                            >
                              0 pts
                            </button>
                          </div>

                          <input 
                            type="text" 
                            value={manualComments[q.id] || ''}
                            onChange={e => handleManualCommentChange(q.id, e.target.value)}
                            placeholder="Escribe comentarios u observaciones opcionales..."
                            className="bg-slate-50 dark:bg-slate-900 p-1.5 border border-slate-300 dark:border-slate-600 rounded text-xs flex-1 text-slate-700 dark:text-slate-200 outline-none w-full"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Preserved orphan answers section */}
                {activeOrphanStatus.orphanKeys.length > 0 && (
                  <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 dark:bg-amber-950/20 text-slate-700 text-xs mt-4">
                    <div className="flex items-center gap-2 mb-2 font-bold text-amber-900 dark:text-amber-200">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Respuestas históricas conservadas (Preguntas ausentes en el examen actual):</span>
                    </div>
                    <p className="text-[11px] text-amber-700 dark:text-amber-400 mb-3">
                      Estas respuestas forman parte de la entrega original del estudiante, pero sus IDs no corresponden a preguntas del examen actual. Han sido protegidas sin alteración:
                    </p>
                    <div className="space-y-2">
                      {activeOrphanStatus.orphanKeys.map((orphanId) => (
                        <div key={orphanId} className="p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-amber-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                          <span className="font-mono text-slate-500 font-semibold">{orphanId}</span>
                          <span className="font-bold text-slate-800 dark:text-slate-200">
                            Respuesta registrada: {(() => {
                              const rawOrphan = toSafeRecord(activeSub.respuestas)[orphanId];
                              return typeof rawOrphan === 'object' && rawOrphan !== null ? JSON.stringify(rawOrphan) : String(rawOrphan ?? '');
                            })()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Out of range answers section */}
                {activeOrphanStatus.hasOutOfRangeAnswers && (
                  <div className="p-4 rounded-xl border border-rose-200 bg-rose-50/50 dark:bg-rose-950/20 text-slate-700 text-xs mt-4">
                    <div className="flex items-center gap-2 mb-2 font-bold text-rose-900 dark:text-rose-200">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>Respuestas con opciones eliminadas o fuera de rango:</span>
                    </div>
                    <p className="text-[11px] text-rose-700 dark:text-rose-400 mb-2">
                      La entrega contiene respuestas objetivas con opciones fuera del rango actual o en formato antiguo. Puedes calificar normalmente las preguntas de texto libre y guardar la evaluación; revisa estos ítems:
                    </p>
                    <ul className="list-disc list-inside space-y-1 text-rose-800 dark:text-rose-300 text-[11px]">
                      {activeOrphanStatus.outOfRangeDetails.map((detail, dIdx) => (
                        <li key={dIdx}>{detail}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Explicit Administrative Audit Box for Protected Submissions */}
                {activeOrphanStatus.isBlocked && (
                  <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 dark:bg-slate-900/60 text-slate-700 text-xs mt-4">
                    <div className="flex items-center gap-2 mb-2 font-bold text-slate-900 dark:text-slate-100">
                      <span className="w-2 h-2 rounded-full bg-amber-500 inline-block"></span>
                      <span>Registro de Auditoría y Consulta Histórica</span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-1 leading-relaxed">
                      <p>• Calificación original preservada: <strong className="text-slate-900 dark:text-slate-200">{activeSub.puntaje}%</strong> ({isScoreApproved(activeSub.puntaje, activeExam.aprobacion) ? 'Aprobado' : 'Reprobado'})</p>
                      <p>• Fecha de entrega: <strong className="text-slate-900 dark:text-slate-200">{activeSub.fecha || 'No especificada'}</strong> | Tiempo: <strong className="text-slate-900 dark:text-slate-200">{activeSub.tiempoUsado || '—'}</strong></p>
                      <p>• Respuestas registradas en el envío: <strong className="text-slate-900 dark:text-slate-200">{Object.keys(activeSub.respuestas || {}).length}</strong></p>
                      <p className="mt-2 text-slate-500 italic">
                        Esta entrega se conserva íntegra y consultable. No se permite el recálculo automático destructivo. Si la institución requiere rectificar la nota oficial por vía administrativa, debe asentarse en el Libro Oficial de Actas sin atribuir respuestas ficticias al estudiante.
                      </p>
                    </div>
                  </div>
                )}
              </div>

            </div>

            {saveError && (
              <div className="mx-4 mb-2 p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl flex items-center justify-between text-xs text-amber-800 dark:text-amber-200 animate-fade-in">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span><strong>Sincronización remota pendiente:</strong> {saveError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleSaveGrading(true)}
                  disabled={isSavingGrading}
                  className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold transition shrink-0 cursor-pointer disabled:opacity-50"
                >
                  Reintentar sincronización
                </button>
              </div>
            )}

            <div className="modal-footer border-t border-slate-100 p-4 shrink-0 flex justify-end gap-2.5 bg-slate-50 rounded-b-2xl">
              <button 
                type="button"
                onClick={() => {
                  if (isSavingGrading) {
                    if (!window.confirm('Hay un guardado en curso hacia el servidor. ¿Deseas salir igualmente?')) return;
                  }
                  setActiveSubId(null);
                  setSaveError(null);
                  setFailedSubmissionIds([]);
                }}
                disabled={isSavingGrading}
                className="btn btn-secondary px-4 py-2 border rounded-xl hover:bg-slate-100 cursor-pointer text-slate-700 bg-white disabled:opacity-50"
              >
                Cerrar
              </button>
              {canUserGradeExam(activeExam) && (
                <button 
                  type="button"
                  onClick={() => handleSaveGrading(false)}
                  disabled={activeOrphanStatus.isBlocked || isSavingGrading}
                  title={activeOrphanStatus.isBlocked ? (activeOrphanStatus.reason || 'Guardado bloqueado por protección de notas') : 'Guardar evaluación'}
                  className={`btn px-4.5 py-2 font-semibold rounded-xl flex items-center gap-1.5 transition ${
                    activeOrphanStatus.isBlocked || isSavingGrading
                      ? 'bg-slate-200 text-slate-400 cursor-not-allowed border border-slate-300' 
                      : 'text-white cursor-pointer shadow-sm'
                  }`}
                  style={activeOrphanStatus.isBlocked || isSavingGrading ? {} : { backgroundColor: 'var(--primary)' }}
                >
                  {isSavingGrading ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Guardando en el servidor…</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      <span>{activeOrphanStatus.isBlocked ? 'Guardado protegido' : 'Guardar evaluación'}</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL PARA AUTORIZAR +1 INTENTO ADICIONAL AL ESTUDIANTE */}
      {grantModal && (
        <div className="modal-overlay fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-[210] p-4">
          <div className="modal bg-white rounded-2xl shadow-2xl w-full max-w-md border border-slate-200 overflow-hidden theme-bg-surface theme-border animate-fade-in">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-indigo-50/60">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-extrabold text-slate-900 text-sm">Habilitar Nuevo Intento</h4>
                  <p className="text-[11px] text-slate-500 font-semibold truncate max-w-[260px]">
                    {cleanExamTitle(grantModal.exam.titulo)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSavingGrant}
                onClick={() => setGrantModal(null)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-left">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1 text-xs">
                <p className="font-bold text-slate-800">Estudiante: {grantModal.studentName}</p>
                <p className="text-slate-600">
                  Uso actual: <strong>{grantModal.status.usedAttempts}</strong> de <strong>{grantModal.status.totalAllowed}</strong> intento(s) permitido(s)
                  {grantModal.status.extraGranted > 0 ? ` (${grantModal.status.extraGranted} extra otorgado antes)` : ''}
                </p>
                {grantModal.status.remainingAttempts > 0 && (
                  <p className="text-emerald-700 font-semibold pt-1">
                    Nota: Este estudiante todavía tiene {grantModal.status.remainingAttempts} intento disponible. Si continúas, tendrá {grantModal.status.remainingAttempts + 1} disponibles.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Causa o motivo de la autorización (opcional)
                </label>
                <textarea
                  value={grantReason}
                  onChange={e => setGrantReason(e.target.value)}
                  rows={3}
                  placeholder="Ej: Se desconectó el internet durante el envío / Cierre accidental / Autorizado por coordinación..."
                  className="w-full rounded-xl border border-slate-300 focus:border-indigo-500 p-3 text-xs text-slate-800 outline-none resize-none"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Se habilitará exactamente <strong>1 intento adicional</strong> solo para este estudiante. En cuanto lo utilice, la evaluación volverá a bloquearse automáticamente.
                </p>
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={isSavingGrant}
                onClick={() => setGrantModal(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-200/70 rounded-xl transition cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isSavingGrant}
                onClick={handleConfirmGrantAttempt}
                className="px-4 py-2 text-xs font-extrabold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${isSavingGrant ? 'animate-spin' : ''}`} />
                <span>{isSavingGrant ? 'Habilitando...' : 'Autorizar +1 Intento'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
