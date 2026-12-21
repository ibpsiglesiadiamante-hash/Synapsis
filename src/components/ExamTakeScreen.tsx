/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { 
  ChevronLeft, Check, AlertTriangle, 
  Clock, GraduationCap, School, Milestone, Lock 
} from 'lucide-react';
import { Exam, Question, Submission, Institution, Parcial, Subject, Semester, User } from '../types';
import { uid, now, getStudentExamAttemptStatus, getEffectivePassingPercent, isScoreApproved, formatGrade5 } from '../lib/db';
import { normalizeExamQuestions, isIncisoItemVF, isQuestionIncisosVF, toNumericIndexArray } from '../lib/questionAdapter';
import AutoExpandingTextarea from './AutoExpandingTextarea';

interface ExamTakeScreenProps {
  examId: string;
  exams: Exam[];
  institutions: Institution[];
  parciales: Parcial[];
  subjects: Subject[];
  semesters: Semester[];
  submissions?: Submission[];
  users?: User[];
  currentUser: any;
  onExit: () => void;
  onSubmit: (sub: Submission) => Promise<{ remoteSynced?: boolean; error?: string; blocked?: boolean } | void> | void;
  toast: (msg: string, type: 'success' | 'error' | 'warning') => void;
}

function isQuestionAnswered(item: Question, ans: any): boolean {
  if (ans === undefined || ans === null) return false;
  if (typeof ans === 'string') return ans.trim() !== '';
  if (typeof ans === 'number') return !isNaN(ans);
  if (Array.isArray(ans)) return ans.length > 0;
  if (typeof ans === 'object') {
    return Object.values(ans).some(v => v !== undefined && v !== null && String(v).trim() !== '');
  }
  return Boolean(ans);
}

export default function ExamTakeScreen({ 
  examId, exams, institutions, parciales, subjects, semesters, 
  submissions = [], users = [], currentUser, onExit, onSubmit, toast 
}: ExamTakeScreenProps) {

  const exam = exams.find(e => e.id === examId);
  if (!exam) return null;

  const attemptStatus = getStudentExamAttemptStatus(currentUser, exam, submissions, users);
  const [resultsState, setResultsState] = useState<Submission | null>(null);
  const isBlockedByAttemptLimit = currentUser?.rol === 'estudiante' && !attemptStatus.canTake && !resultsState;

  // Hydrate live normalized questions from exam.preguntas while preserving only the shuffled ID order in localStorage
  // (avoids serving stale snapshots without options/incisos if the teacher updated the exam).
  const questions = useMemo<Question[]>(() => {
    const liveList = normalizeExamQuestions(exam);
    const userKey = currentUser?.id || 'temp';
    const legacyKeyQuestions = `synapsis_exam_questions_${userKey}_${examId}`;
    const orderKey = `synapsis_exam_qorder_${userKey}_${examId}`;

    if (!exam.aleatorio) {
      try { localStorage.removeItem(legacyKeyQuestions); } catch {}
      return liveList;
    }

    let orderedIds: string[] | null = null;
    try {
      const savedOrder = localStorage.getItem(orderKey);
      if (savedOrder) {
        const parsed = JSON.parse(savedOrder);
        if (Array.isArray(parsed) && parsed.length > 0) {
          orderedIds = parsed;
        }
      } else {
        const legacySaved = localStorage.getItem(legacyKeyQuestions);
        if (legacySaved) {
          const parsedLegacy = JSON.parse(legacySaved);
          if (Array.isArray(parsedLegacy) && parsedLegacy.length > 0) {
            orderedIds = parsedLegacy.map((q: any) => q?.id).filter(Boolean);
          }
          localStorage.removeItem(legacyKeyQuestions);
        }
      }
    } catch {
      orderedIds = null;
    }

    if (orderedIds && orderedIds.length > 0) {
      const liveMap = new Map(liveList.map(q => [q.id, q]));
      const ordered: Question[] = [];
      const seen = new Set<string>();
      orderedIds.forEach(id => {
        const found = liveMap.get(id);
        if (found && !seen.has(id)) {
          ordered.push(found);
          seen.add(id);
        }
      });
      liveList.forEach(q => {
        if (!seen.has(q.id)) ordered.push(q);
      });
      try { localStorage.setItem(orderKey, JSON.stringify(ordered.map(q => q.id))); } catch {}
      return ordered;
    }

    const shuffled = [...liveList].sort(() => Math.random() - 0.5);
    try { localStorage.setItem(orderKey, JSON.stringify(shuffled.map(q => q.id))); } catch {}
    return shuffled;
  }, [exam, examId, currentUser?.id]);

  const [currentQIdx, setCurrentQIdx] = useState<number>(() => {
    const storageKeyQIdx = `synapsis_exam_qidx_${currentUser?.id || 'temp'}_${examId}`;
    const savedQIdx = localStorage.getItem(storageKeyQIdx);
    if (savedQIdx) {
      const parsedIdx = parseInt(savedQIdx, 10);
      return isNaN(parsedIdx) ? 0 : parsedIdx;
    }
    return 0;
  });

  const [answers, setAnswers] = useState<Record<string, any>>(() => {
    const storageKeyAnswers = `synapsis_exam_answers_${currentUser?.id || 'temp'}_${examId}`;
    const savedAnswers = localStorage.getItem(storageKeyAnswers);
    if (savedAnswers) {
      try {
        return JSON.parse(savedAnswers);
      } catch (e) {
        // Fallback below
      }
    }
    return {};
  });
  
  // Timers
  const [timeLeft, setTimeLeft] = useState<number>(() => {
    if (exam.tiempo === 0) return 0;
    const storageKeyTime = `synapsis_exam_time_${currentUser?.id || 'temp'}_${examId}`;
    const savedTime = localStorage.getItem(storageKeyTime);
    if (savedTime) {
      const parsedTime = parseInt(savedTime, 10);
      return isNaN(parsedTime) ? exam.tiempo * 60 : parsedTime;
    }
    return exam.tiempo * 60;
  });
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  // Modals & submission lock states
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showResultModal, setShowResultModal] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [remoteSyncStatus, setRemoteSyncStatus] = useState<'saving' | 'synced' | 'queued'>('saving');
  const hasSubmittedRef = useRef(false);
  const answersRef = useRef<Record<string, any>>(answers);
  answersRef.current = answers;
  const timeLeftRef = useRef<number>(timeLeft);
  timeLeftRef.current = timeLeft;
  const autoSubmitCallbackRef = useRef<() => void>(() => {});

  // Helper to remove all cached local drafts
  const clearPersistedData = () => {
    const userKey = currentUser?.id || 'temp';
    const storageKeyQuestions = `synapsis_exam_questions_${userKey}_${examId}`;
    const storageKeyOrder = `synapsis_exam_qorder_${userKey}_${examId}`;
    const storageKeyAnswers = `synapsis_exam_answers_${userKey}_${examId}`;
    const storageKeyTime = `synapsis_exam_time_${userKey}_${examId}`;
    const storageKeyQIdx = `synapsis_exam_qidx_${userKey}_${examId}`;

    localStorage.removeItem(storageKeyQuestions);
    localStorage.removeItem(storageKeyOrder);
    localStorage.removeItem(storageKeyAnswers);
    localStorage.removeItem(storageKeyTime);
    localStorage.removeItem(storageKeyQIdx);
  };

  // Save answers, active question index and remaining time on modification dynamically
  useEffect(() => {
    if (!examId) return;
    const storageKeyAnswers = `synapsis_exam_answers_${currentUser?.id || 'temp'}_${examId}`;
    localStorage.setItem(storageKeyAnswers, JSON.stringify(answers));
  }, [answers, examId, currentUser?.id]);

  useEffect(() => {
    if (!examId) return;
    const storageKeyQIdx = `synapsis_exam_qidx_${currentUser?.id || 'temp'}_${examId}`;
    localStorage.setItem(storageKeyQIdx, currentQIdx.toString());
  }, [currentQIdx, examId, currentUser?.id]);

  useEffect(() => {
    if (!examId || exam.tiempo === 0) return;
    const storageKeyTime = `synapsis_exam_time_${currentUser?.id || 'temp'}_${examId}`;
    localStorage.setItem(storageKeyTime, timeLeft.toString());
  }, [timeLeft, examId, exam.tiempo, currentUser?.id]);

  // Clear stale draft if attempt limit is already reached
  useEffect(() => {
    if (isBlockedByAttemptLimit) {
      localStorage.removeItem('synapsis_activeTakeExamId');
      clearPersistedData();
    }
  }, [isBlockedByAttemptLimit, examId]);

  // Timers tick
  useEffect(() => {
    if (exam.tiempo === 0 || isBlockedByAttemptLimit || resultsState) return;

    timerRef.current = setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(timerRef.current!);
          autoSubmitCallbackRef.current();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [examId, exam.tiempo, isBlockedByAttemptLimit, resultsState]);

  const handleAutoSubmit = () => {
    toast('Tiempo agotado. El examen se enviará de manera automática.', 'warning');
    processSubmitPayload();
  };
  autoSubmitCallbackRef.current = handleAutoSubmit;

  const handleSetAnswer = (qid: string, value: any) => {
    setAnswers(prev => ({
      ...prev,
      [qid]: value,
    }));
  };

  const handleToggleCheckbox = (qid: string, valIdx: number) => {
    const list: number[] = toNumericIndexArray(answers[qid]);
    let nextList: number[] = [];
    if (list.includes(valIdx)) {
      nextList = list.filter(item => item !== valIdx);
    } else {
      const q = questions.find(item => item.id === qid);
      const maxAllowed = q?.maxRespuestas !== undefined ? q.maxRespuestas : 3;
      if (maxAllowed && list.length >= maxAllowed) {
        toast(`Solo puedes seleccionar hasta ${maxAllowed} respuesta${maxAllowed > 1 ? 's' : ''} en esta pregunta`, 'warning');
        return;
      }
      nextList = [...list, valIdx];
    }
    handleSetAnswer(qid, nextList);
  };

  const calculateAnswersPercentage = () => {
    if (questions.length === 0) return 0;
    const answeredCount = questions.filter(q => isQuestionAnswered(q, answers[q.id])).length;
    return Math.round((answeredCount / questions.length) * 100);
  };

  const confirmExit = () => {
    setShowExitConfirm(true);
  };

  const triggerConfirmModal = () => {
    setShowConfirmModal(true);
  };

  const processSubmitPayload = async () => {
    if (hasSubmittedRef.current || isSubmitting) return;

    if (currentUser?.rol === 'estudiante' && !attemptStatus.canTake) {
      localStorage.removeItem('synapsis_activeTakeExamId');
      clearPersistedData();
      toast('Ya utilizaste tu intento permitido en esta evaluación. Comunícate con tu docente para analizar la causa.', 'warning');
      onExit();
      return;
    }

    hasSubmittedRef.current = true;
    setIsSubmitting(true);
    setRemoteSyncStatus('saving');
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    let autoEarnedSum = 0;
    let maxPtsSum = 0;
    let correctCount = 0;
    let incorrectCount = 0;
    let pendingGrading = false;

    const latestAnswers = answersRef.current || answers;
    questions.forEach(q => {
      maxPtsSum += q.puntos;
      const ans = latestAnswers[q.id];

      if (isQuestionIncisosVF(q)) {
        const userAnsObj = typeof ans === 'object' && ans !== null && !Array.isArray(ans) ? ans : {};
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
        autoEarnedSum += q.puntos * fraction;
        if (correctVFCount === incisosList.length) {
          correctCount++;
        } else {
          incorrectCount++;
        }
      } else if (q.tipo === 'abierta' || q.tipo === 'escala' || q.tipo === 'incisos') {
        pendingGrading = true;
      } else if (q.tipo === 'multiple' || (q.tipo as string) === 'opcion_multiple' || q.tipo === 'tf' || q.tipo === 'dropdown') {
        const selected = Number(ans);
        const correctList = Array.isArray(q.correctas) && q.correctas.length > 0
          ? q.correctas
          : ((q as any).correcta !== undefined ? [Number((q as any).correcta)] : []);
        if (correctList.includes(selected)) {
          autoEarnedSum += q.puntos;
          correctCount++;
        } else {
          incorrectCount++;
        }
      } else if (q.tipo === 'matching') {
        const userMatchedObj = ans || {};
        const matchesList = q.matchCorrectos || [];
        const enunciadosList = q.enunciados || [];
        let matchesCorrectSum = 0;
        
        enunciadosList.forEach((_, eIdx) => {
          const userVal = userMatchedObj[eIdx];
          const correctVal = matchesList[eIdx];
          if (userVal !== undefined && userVal !== '' && Number(userVal) === Number(correctVal)) {
            matchesCorrectSum++;
          }
        });
        
        const fraction = enunciadosList.length > 0 ? (matchesCorrectSum / enunciadosList.length) : 0;
        autoEarnedSum += q.puntos * fraction;
        
        if (matchesCorrectSum === enunciadosList.length) {
          correctCount++;
        } else {
          incorrectCount++;
        }
      } else if (q.tipo === 'table') {
        const userAnswersObj = ans || {};
        let totalBlanksCount = 0;
        let correctBlanksCount = 0;

        // Group elements by column index to validate dynamically by category column
        const colBlanksConfig: Record<number, number[]> = {};
        const colBlanksStudentAnswers: Record<number, number[]> = {};

        (q.tableRows || []).forEach((row, rIdx) => {
          row.cells.forEach((cell, cIdx) => {
            if (cell.tipo === 'blank') {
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
        autoEarnedSum += q.puntos * fraction;

        if (totalBlanksCount > 0 && correctBlanksCount === totalBlanksCount) {
          correctCount++;
        } else {
          incorrectCount++;
        }
      } else if (q.tipo === 'checkbox') {
        const selectedList = toNumericIndexArray(ans);
        const correctList = toNumericIndexArray(q.correctas);
        const isMatched =
          JSON.stringify([...selectedList].sort((a, b) => a - b)) ===
          JSON.stringify([...correctList].sort((a, b) => a - b));
        if (isMatched) {
          autoEarnedSum += q.puntos;
          correctCount++;
        } else {
          incorrectCount++;
        }
      } else if (q.tipo === 'table_matching') {
        const userMatchedObj = ans || {};
        const rows = q.tableRows || [];
        let correctCountInTable = 0;
        rows.forEach((row: any, rIdx: number) => {
          const userVal = userMatchedObj[rIdx];
          const correctVal = row.correctOptionIdx;
          if (userVal !== undefined && userVal !== '' && Number(userVal) === Number(correctVal)) {
            correctCountInTable++;
          }
        });
        const fraction = rows.length > 0 ? (correctCountInTable / rows.length) : 0;
        autoEarnedSum += q.puntos * fraction;
        if (rows.length > 0 && correctCountInTable === rows.length) {
          correctCount++;
        } else {
          incorrectCount++;
        }
      }
    });

    const percent = maxPtsSum > 0 ? Math.round((autoEarnedSum / maxPtsSum) * 100) : 0;
    const isApproved = isScoreApproved(percent, exam.aprobacion);

    const formatElapsedTime = () => {
      if (exam.tiempo === 0) return '—';
      const elapsed = Math.max(0, exam.tiempo * 60 - timeLeftRef.current);
      const mins = Math.floor(elapsed / 60);
      const secs = elapsed % 60;
      return `${mins}m ${secs}s`;
    };

    const studentAnswers: Record<string, any> = {};
    const rawAnsMap = answersRef.current || answers || {};
    Object.keys(rawAnsMap).forEach(k => {
      const val = rawAnsMap[k];
      if (typeof val === 'string') {
        studentAnswers[k] = val.trim();
      } else if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
        const subMap: Record<string, any> = {};
        Object.keys(val).forEach(subK => {
          subMap[subK] = typeof val[subK] === 'string' ? val[subK].trim() : val[subK];
        });
        studentAnswers[k] = subMap;
      } else {
        studentAnswers[k] = val;
      }
    });

    const submission: Submission = {
      id: uid(),
      examenId: exam.id,
      estudianteId: currentUser.id,
      estudianteNombre: currentUser.nombre || currentUser.email || '',
      respuestas: studentAnswers,
      puntaje: percent,
      aprobado: isApproved,
      correctas: correctCount,
      incorrectas: incorrectCount,
      tiempoUsado: formatElapsedTime(),
      fecha: now(),
      estado: pendingGrading ? 'pendiente' : 'calificado',
      manualScores: {},
      manualComments: {},
      autoPuntaje: percent,
    };

    // Persistir inmediatamente tanto en memoria/localStorage como en Supabase antes o mientras se muestra el modal
    localStorage.removeItem('synapsis_activeTakeExamId');
    clearPersistedData();
    setResultsState(submission);
    setShowConfirmModal(false);

    if (exam.mostrarNota) {
      setShowResultModal(true);
    }

    let blockedByRemote = false;
    try {
      const result = await onSubmit(submission);
      if (result && (result as any).blocked) {
        blockedByRemote = true;
        setShowResultModal(false);
        setResultsState(null);
        hasSubmittedRef.current = false;
        toast(result.error || 'Ya existe un intento registrado para este parcial. Comunícate con tu docente.', 'warning');
        onExit();
        return;
      }
      if (result && result.remoteSynced === false) {
        setRemoteSyncStatus('queued');
      } else {
        setRemoteSyncStatus('synced');
      }
    } catch (err) {
      console.error('Error propagating submission:', err);
      setRemoteSyncStatus('queued');
    } finally {
      setIsSubmitting(false);
    }

    if (!exam.mostrarNota && !blockedByRemote) {
      toast('Examen enviado exitosamente ✓', 'success');
      onExit();
    }
  };

  const handleCloseResultsModal = () => {
    setShowResultModal(false);
    onExit();
  };

  const formatTimer = () => {
    if (exam.tiempo === 0) return 'Sin límite';
    const m = Math.floor(timeLeft / 60);
    const s = timeLeft % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const scrollToQuestion = (idx: number) => {
    setCurrentQIdx(idx);
    const element = document.getElementById(`question-card-${idx}`);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const totalQuestions = questions.length;

  // Find Institutional mapping
  const inst = institutions[0] || { nombre: 'Instituto Synapsis' };
  const parcial = exam.parcialId ? parciales.find(p => p.id === exam.parcialId) : null;
  const subject = parcial ? subjects.find(s => s.id === parcial.asignatura) : null;

  if (isBlockedByAttemptLimit) {
    return (
      <div id="examTakeScreen" className="fixed inset-0 bg-[#f0ebf8] z-[100] flex items-center justify-center p-4 text-slate-800">
        <div className="bg-white border border-amber-200 border-t-8 border-t-amber-500 rounded-2xl shadow-xl max-w-md w-full p-7 text-center space-y-4">
          <div className="w-16 h-16 rounded-full bg-amber-50 border-2 border-amber-200 flex items-center justify-center mx-auto text-amber-600">
            <Lock className="w-8 h-8" />
          </div>
          <h3 className="text-xl font-black text-slate-900">Intento ya utilizado</h3>
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">{exam.titulo}</p>
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 leading-relaxed text-left">
            <p className="font-bold mb-1">
              Intentos registrados: {attemptStatus.usedAttempts} / {attemptStatus.totalAllowed}
            </p>
            <p>
              Ya utilizaste tu intento permitido para esta evaluación y no está habilitada la opción de volver a presentarla. Si tuviste algún inconveniente, comunícate directamente con tu docente para analizar la causa y solicitar un nuevo intento.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              localStorage.removeItem('synapsis_activeTakeExamId');
              clearPersistedData();
              onExit();
            }}
            className="w-full py-2.5 px-4 bg-[#673ab7] hover:bg-[#58319d] text-white font-bold text-sm rounded-xl shadow cursor-pointer transition"
          >
            Volver al portal
          </button>
        </div>
      </div>
    );
  }

  return (
    <div id="examTakeScreen" className="fixed inset-0 bg-[#f0ebf8] z-[100] overflow-y-auto block text-slate-800 pb-20">
      
      {/* STICKY HEADER */}
      <div className="exam-take-header bg-white border-b border-[#dadce0] text-slate-800 p-4 flex items-center justify-between sticky top-0 z-[110] shadow-sm">
        <button 
          onClick={confirmExit}
          className="btn border border-[#dadce0] bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 text-xs py-1.5 px-3.5 rounded-md shadow-sm font-bold transition-all duration-150 flex items-center gap-1.5 cursor-pointer focus:outline-none"
        >
          <ChevronLeft className="w-4 h-4 text-cyan-600" />
          <span>Volver a Estudiante</span>
        </button>

        <h3 className="exam-take-title text-sm md:text-base font-bold text-slate-800 truncate max-w-sm hidden sm:block">
          {exam.titulo}
        </h3>

        <div className="flex items-center gap-2">
          <div className="text-[11px] text-emerald-600 bg-emerald-50 border border-emerald-100 rounded-md px-2.5 py-1.5 font-bold flex items-center gap-1.5 shadow-sm select-none">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
            <span>✓ Auto-guardado</span>
          </div>

          <div className={`timer-box font-mono font-bold text-sm tracking-wide px-3.5 py-1.5 border rounded-md flex items-center gap-1.5 transition-colors ${
            timeLeft <= 300 && exam.tiempo > 0 
              ? 'bg-rose-50 border-rose-300 text-rose-700 animate-pulse' 
              : 'bg-indigo-50/70 border-indigo-200 text-[#673ab7]'
          }`}>
            <Clock className="w-4 h-4 text-[#673ab7]" />
            <span>{formatTimer()}</span>
          </div>
        </div>
      </div>

      {/* STICKY PROGRESS BAR ACCENT */}
      <div className="sticky top-[53px] z-[109] h-1.5 w-full bg-slate-200 bg-opacity-80">
        <div 
          className="h-full bg-[#673ab7] transition-all duration-300"
          style={{ width: `${calculateAnswersPercentage()}%` }}
        />
      </div>

      {/* CORE WRAPPER */}
      <div className="exam-take-body max-w-2xl mx-auto px-4 py-8 font-sans">
        
        {/* GOOGLE FORMS HOODED HEADER CARD */}
        <div className="bg-white rounded-lg border border-[#dadce0] shadow-sm mb-4 overflow-hidden relative theme-bg-surface text-left">
          {/* Accent top belt or Custom Banner Image */}
          {exam.bannerUrl ? (
            <div className="w-full h-36 md:h-44 relative bg-slate-100 overflow-hidden border-b border-[#dadce0]">
              <img
                src={exam.bannerUrl}
                alt="Examen banner"
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
              <div className="absolute inset-x-0 bottom-0 h-1.5 bg-[#673ab7]" />
            </div>
          ) : (
            <div className="h-2.5 w-full bg-[#673ab7]" />
          )}
          
          <div className="p-6 md:p-8">
            <div className="text-center pb-5 border-b border-slate-100 flex flex-col items-center mb-6">
              {/* Splitted Title Header */}
              <div className="flex flex-col items-center justify-center gap-1.5 px-2">
                {(() => {
                  const t = exam.titulo || 'EVALUACIÓN';
                  let lines = [t];
                  if (t.includes('\n')) {
                    lines = t.split('\n');
                  } else {
                    const separators = [' - ', ' – ', ' — '];
                    for (const sep of separators) {
                      if (t.includes(sep)) {
                        lines = t.split(sep);
                        break;
                      }
                    }
                  }
                  
                  return lines.map((line, idx) => (
                    <div 
                      key={idx} 
                      className={`text-center tracking-wide text-slate-900 ${
                        idx === 0 
                          ? 'font-extrabold text-base md:text-lg text-[#1a237e]' 
                          : 'font-semibold text-xs md:text-sm text-slate-600 mt-0.5'
                      }`}
                      style={{ letterSpacing: '0.04em' }}
                    >
                      {line.trim()}
                    </div>
                  ));
                })()}
              </div>

              {/* Subtitle / Bible Verse / Quote */}
              {exam.subtitulo && exam.subtitulo.trim() && (
                <div className="mt-4 px-6 py-2.5 border-t border-b border-dashed border-slate-200 max-w-xl text-center select-none bg-amber-50/20 rounded-lg">
                  <p className="text-xs md:text-sm text-slate-600 font-serif italic leading-relaxed">
                    “{exam.subtitulo}”
                  </p>
                </div>
              )}

              {/* General Description / Instructions */}
              {exam.descripcion && exam.descripcion.trim() && (
                <p className="text-xs text-slate-550 mt-3 max-w-lg leading-relaxed text-center px-4">
                  {exam.descripcion}
                </p>
              )}
            </div>
            
            <div className="text-sm text-slate-600 space-y-2.5 mb-6 border-b border-slate-100 pb-5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-1">
                <span className="font-semibold text-slate-800 w-28 shrink-0">🏫 Instituto:</span>
                <span className="text-slate-700 font-medium">{inst.nombre}</span>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-1">
                <span className="font-semibold text-slate-800 w-28 shrink-0">📚 Materia:</span>
                <span className="text-slate-700 font-medium">{subject ? subject.nombre : exam.materia}</span>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-1">
                <span className="font-semibold text-slate-800 w-28 shrink-0">📝 Parcial:</span>
                <span className="text-slate-700 font-medium">{parcial ? parcial.nombre : 'Evaluación Parcial'}</span>
              </div>
              
              {exam.tiempo > 0 && (
                <div className="flex items-center gap-2 mt-4.5 py-1.5 px-3 rounded-md bg-amber-50 border border-amber-200 text-amber-800 w-fit text-xs font-semibold">
                  ⏱ Límite de tiempo: {exam.tiempo} minutos
                </div>
              )}
            </div>

            {/* Email registered account notice mimicking Google Forms */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs text-slate-600 flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-700 flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block"></span>
                  Sesión activa
                </span>
                <span className="text-[10px] bg-slate-200 px-2 py-0.5 rounded text-slate-500 font-semibold font-mono">
                  ESTUDIANTE
                </span>
              </div>
              <div className="mt-1 leading-relaxed">
                El examen se registrará bajo el nombre de <strong className="text-slate-900">{currentUser.nombre}</strong> ({currentUser.correo || 'estudiante.instituto@educacion.com'}).
              </div>
              <div className="text-rose-600 text-[11px] font-bold mt-1">
                * Indica que la pregunta es obligatoria
              </div>
            </div>
          </div>
        </div>

        {/* BUBBLE FAST NAVIGATOR DIRECTORY */}
        <div className="question-map flex items-center flex-wrap gap-2 mb-5 bg-white p-3.5 rounded-lg border border-[#dadce0] shadow-sm text-left">
          <span className="text-xs font-bold text-slate-400 uppercase tracking-widest block mr-1 sm:inline shrink-0">Ir a pregunta:</span>
          <div className="flex flex-wrap gap-1.5">
            {questions.map((item, idx) => {
              const isCurrent = idx === currentQIdx;
              const isAnswered = isQuestionAnswered(item, answers[item.id]);

              return (
                <button
                  key={item.id}
                  onClick={() => scrollToQuestion(idx)}
                  className={`w-7.5 h-7.5 rounded-full flex items-center justify-center text-xs font-bold border transition-all cursor-pointer ${
                    isCurrent 
                      ? 'bg-[#673ab7] border-[#673ab7] text-white' 
                      : isAnswered 
                        ? 'bg-[#673ab7]/10 border-[#673ab7]/30 text-[#673ab7]' 
                        : 'bg-white border-[#dadce0] text-slate-500 hover:bg-slate-50'
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </div>

        {/* QUESTIONS LIST MULTI-CARD */}
        <div className="space-y-4">
          {questions.map((qItem, idx) => {
            const isCurrent = idx === currentQIdx;

            return (
              <div 
                key={qItem.id}
                id={`question-card-${idx}`}
                onClick={() => setCurrentQIdx(idx)}
                className={`bg-white rounded-lg border transition-all duration-200 p-6 md:p-8 text-left relative cursor-pointer ${
                  isCurrent 
                    ? 'border-transparent shadow-md focus-within:shadow-md ring-1 ring-[#673ab7]/15 border-l-6 border-l-[#673ab7]' 
                    : 'border-[#dadce0] shadow-sm border-l-1 hover:shadow-md'
                }`}
              >
                <div className="flex justify-between items-start gap-4 mb-3">
                  <div className="flex items-start">
                    <span className="text-slate-900 text-[15px] sm:text-[15.5px] font-bold leading-relaxed whitespace-pre-wrap">
                      <span className="font-extrabold mr-1 text-slate-950">{idx + 1}.</span> {qItem.texto || (qItem as any).enunciado || 'Pregunta sin texto'}
                    </span>
                    <span className="text-rose-600 font-bold ml-1 text-base leading-none" title="Pregunta obligatoria">*</span>
                  </div>
                  
                  <span className="text-[11px] text-slate-700 font-bold shrink-0 bg-slate-100 border border-slate-200 px-2.5 py-0.5 rounded-md font-mono select-none shadow-2xs">
                    {qItem.puntos} {qItem.puntos === 1 ? 'punto' : 'puntos'}
                  </span>
                </div>

                <div className="space-y-2 mt-1">
                  
                  {/* Radio Multiple Choice & True/False */}
                  {(qItem.tipo === 'multiple' || (qItem.tipo as string) === 'opcion_multiple' || qItem.tipo === 'tf') && (
                    (qItem.tipo === 'tf' && (!qItem.opciones || qItem.opciones.length === 0) ? ['Verdadero', 'Falso'] : qItem.opciones).length > 0 ? (
                      (qItem.tipo === 'tf' && (!qItem.opciones || qItem.opciones.length === 0) ? ['Verdadero', 'Falso'] : qItem.opciones).map((opt, oIdx) => {
                        const isChecked = answers[qItem.id] === oIdx;
                        return (
                          <div 
                            key={oIdx}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSetAnswer(qItem.id, oIdx);
                            }}
                            className="flex items-center gap-2.5 py-2 px-2 hover:bg-slate-100/70 rounded-md transition duration-150 cursor-pointer group"
                          >
                            <div className={`w-4.5 h-4.5 rounded-full border-2 flex items-center justify-center transition-colors shrink-0 ${
                              isChecked 
                                ? 'border-[#673ab7]' 
                                : 'border-slate-400 group-hover:border-slate-800'
                            }`}>
                              {isChecked && (
                                <div className="w-2 h-2 rounded-full bg-[#673ab7]" />
                              )}
                            </div>
                            <span className="text-slate-900 text-[13.5px] leading-relaxed font-semibold whitespace-pre-wrap">{opt}</span>
                          </div>
                        );
                      })
                    ) : (
                      <div className="mt-2">
                        <AutoExpandingTextarea
                          value={typeof answers[qItem.id] === 'string' ? answers[qItem.id] : ''}
                          onClick={(e) => e.stopPropagation()}
                          onChange={e => handleSetAnswer(qItem.id, e.target.value)}
                          placeholder="Escribe aquí tu respuesta..."
                          rows={2}
                          minHeight={52}
                          className="w-full bg-white border-2 border-slate-300 focus:border-indigo-600 rounded-lg p-2.5 text-sm text-slate-900 placeholder-slate-400 outline-none transition font-sans block"
                        />
                      </div>
                    )
                  )}

                  {/* Checkboxes items list */}
                  {qItem.tipo === 'checkbox' && (
                    <div className="space-y-2">
                      <div className="text-[12px] font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-md inline-flex items-center gap-1.5 mb-1 select-none">
                        <span>ℹ️</span>
                        <span>
                          {qItem.maxRespuestas !== undefined 
                            ? `Selecciona hasta ${qItem.maxRespuestas} respuesta${qItem.maxRespuestas > 1 ? 's' : ''}` 
                            : 'Selecciona hasta 3 respuestas'}
                          {` (${toNumericIndexArray(answers[qItem.id]).length} seleccionada${toNumericIndexArray(answers[qItem.id]).length === 1 ? '' : 's'})`}
                        </span>
                      </div>

                      {qItem.opciones.map((opt, oIdx) => {
                        const answersList: number[] = toNumericIndexArray(answers[qItem.id]);
                        const isChecked = answersList.includes(oIdx);
                        return (
                          <div 
                            key={oIdx}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleCheckbox(qItem.id, oIdx);
                            }}
                            className="flex items-center gap-2.5 py-2 px-2 hover:bg-slate-100/70 rounded-md transition duration-150 cursor-pointer group"
                          >
                            <div className={`w-[17px] h-[17px] rounded border-2 flex items-center justify-center transition-all shrink-0 ${
                              isChecked 
                                ? 'border-[#673ab7] bg-[#673ab7] text-white' 
                                : 'border-slate-400 bg-transparent group-hover:border-slate-800'
                            }`}>
                              {isChecked && (
                                <Check className="w-3.5 h-3.5 stroke-[3px]" />
                              )}
                            </div>
                            <span className="text-slate-900 text-[13.5px] leading-relaxed font-semibold whitespace-pre-wrap">{opt}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Dropdown menu */}
                  {qItem.tipo === 'dropdown' && (
                    <div className="max-w-md mt-2 relative">
                      <select
                        value={answers[qItem.id] !== undefined ? answers[qItem.id] : ''}
                        onClick={(e) => e.stopPropagation()}
                        onChange={e => handleSetAnswer(qItem.id, e.target.value !== '' ? Number(e.target.value) : '')}
                        className="w-full min-w-0 max-w-full p-2.5 border-2 border-slate-300 rounded-xl bg-white text-xs sm:text-sm text-slate-900 font-bold focus:outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20 transition-all cursor-pointer shadow-xs truncate"
                      >
                        <option value="">-- Selecciona una opción del menú desplegable --</option>
                        {qItem.opciones.map((opt, oIdx) => (
                          <option key={oIdx} value={oIdx}>{opt}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Matching question with Word bank and fields */}
                  {qItem.tipo === 'matching' && (
                    <div className="space-y-4 mt-2 text-left animate-fade-in">
                      {/* Interactive pill representation of Word Bank */}
                      <div className="bg-indigo-50/70 border border-indigo-200/80 p-4 rounded-xl text-left shadow-sm">
                        <span className="text-[11px] font-extrabold text-indigo-900 uppercase tracking-wider block mb-2.5 select-none">
                          📋 Caja de palabras / Banco de opciones (Se tachan automáticamente cuando las colocas)
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {qItem.opciones.map((opt, oIdx) => {
                            const currentMap = answers[qItem.id] || {};
                            const isUsed = Object.values(currentMap).includes(oIdx);
                            return (
                              <span 
                                key={oIdx} 
                                className={`text-xs font-bold px-3 py-1.5 rounded-lg border transition duration-200 select-none shadow-sm flex items-start gap-2 max-w-full break-words ${
                                  isUsed 
                                    ? 'bg-slate-200/80 border-slate-300 text-slate-500 line-through' 
                                    : 'bg-white border-slate-300 text-slate-900 hover:border-indigo-400'
                                }`}
                              >
                                {isUsed && (
                                  <span className="w-3.5 h-3.5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[8px] font-black shrink-0 mt-0.5">✓</span>
                                )}
                                <span className="flex-1 min-w-0 leading-relaxed">{opt}</span>
                              </span>
                            );
                          })}
                        </div>
                      </div>

                      {/* Statements rows */}
                      <div className="space-y-3">
                        {(qItem.enunciados || []).map((enun, eIdx) => {
                          const currentMap = answers[qItem.id] || {};
                          const selectedValue = currentMap[eIdx] !== undefined ? currentMap[eIdx] : '';
                          const hasValue = selectedValue !== '';

                          return (
                            <div 
                              key={eIdx} 
                              className={`flex flex-col md:flex-row md:items-center justify-between gap-3 p-4 border rounded-xl transition duration-200 text-left shadow-sm w-full max-w-full overflow-hidden ${
                                hasValue 
                                  ? 'bg-indigo-50/40 border-indigo-300' 
                                  : 'bg-slate-50/70 border-slate-200 hover:border-slate-300'
                              }`}
                            >
                              <div className="flex items-start gap-2.5 flex-1 min-w-0">
                                <span className={`font-black select-none shrink-0 w-6 h-6 flex items-center justify-center rounded-md text-xs mt-0.5 ${
                                  hasValue 
                                    ? 'bg-indigo-600 text-white' 
                                    : 'bg-slate-200 text-slate-700'
                                }`}>
                                  {eIdx + 1}
                                </span>
                                <div className="flex-1 min-w-0">
                                  <span className="text-slate-900 text-sm font-bold leading-relaxed whitespace-pre-wrap break-words block">
                                    {enun}
                                  </span>
                                  {hasValue && (
                                    <div className="mt-2 text-[11.5px] text-indigo-950 font-semibold bg-white/95 p-2.5 rounded-lg border border-indigo-200/90 shadow-2xs flex items-start gap-2 break-words">
                                      <span className="text-emerald-700 font-extrabold shrink-0 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded text-[10px]">
                                        ✓ Asignado:
                                      </span>
                                      <span className="flex-1 min-w-0 font-medium text-slate-900 leading-snug">
                                        {qItem.opciones[selectedValue]}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              </div>
                              
                              <div className="w-full md:w-80 lg:w-96 md:max-w-[48%] shrink-0 flex items-center gap-2 min-w-0">
                                <select
                                  value={selectedValue}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => {
                                    const nextMap = { ...currentMap, [eIdx]: e.target.value !== '' ? Number(e.target.value) : '' };
                                    handleSetAnswer(qItem.id, nextMap);
                                  }}
                                  title={hasValue ? qItem.opciones[selectedValue] : 'Seleccionar opción'}
                                  className={`w-full min-w-0 max-w-full p-2.5 border rounded-lg bg-white text-xs font-bold text-slate-900 truncate focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-300 transition cursor-pointer shadow-xs ${
                                    hasValue 
                                      ? 'border-indigo-500 text-indigo-900 ring-1 ring-indigo-200' 
                                      : 'border-slate-300 text-slate-800'
                                  }`}
                                >
                                  <option value="">-- Seleccionar --</option>
                                  {qItem.opciones.map((opt, oIdx) => (
                                    <option key={oIdx} value={oIdx} title={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                                
                                {hasValue && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const nextMap = { ...currentMap };
                                      delete nextMap[eIdx];
                                      handleSetAnswer(qItem.id, nextMap);
                                    }}
                                    className="p-2 text-rose-600 hover:text-rose-850 hover:bg-rose-50 rounded-lg border border-rose-200 transition shadow-xs font-bold text-xs shrink-0 cursor-pointer"
                                    title="Quitar selección"
                                  >
                                    ✕
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {qItem.tipo === 'table' && (
                    <div className="space-y-4 mt-2 text-left animate-fade-in">
                      {/* Word bank banner */}
                      <div className="bg-indigo-50/70 border border-indigo-200/80 p-4 rounded-xl text-left shadow-sm">
                        <span className="text-[11px] font-extrabold text-indigo-900 uppercase tracking-wider block mb-2 select-none">
                          📦 Caja de palabras (Se tachan automáticamente cuando las colocas en la tabla)
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {qItem.opciones.map((opt, oIdx) => {
                            const currentMap = answers[qItem.id] || {};
                            const isUsed = Object.values(currentMap).includes(oIdx);
                            return (
                              <span 
                                key={oIdx} 
                                className={`text-xs font-bold px-3 py-1.5 rounded-lg border transition duration-200 select-none shadow-sm flex items-center gap-1.5 ${
                                  isUsed 
                                    ? 'bg-slate-200/80 border-slate-300 text-slate-500 line-through' 
                                    : 'bg-white border-slate-300 text-slate-900 hover:border-indigo-400'
                                }`}
                              >
                                {isUsed && (
                                  <span className="w-3.5 h-3.5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[8px] font-black shrink-0">✓</span>
                                )}
                                <span>{opt}</span>
                              </span>
                            );
                          })}
                        </div>
                      </div>

                      {/* Interactive Table Grid */}
                      <div className="overflow-x-auto rounded-xl border border-slate-300 bg-white shadow-sm">
                        <table className="w-full text-sm border-collapse">
                          <thead>
                             <tr className="bg-slate-100 border-b border-slate-300">
                              {(qItem.columnas || []).map((col, colIdx) => (
                                <th 
                                  key={colIdx} 
                                  className="p-4 text-xs font-black text-slate-900 uppercase tracking-wider text-left border-r border-slate-200 last:border-0"
                                >
                                  {col}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {(qItem.tableRows || []).map((row, rIdx) => {
                              const currentMap = answers[qItem.id] || {};
                              return (
                                <tr key={rIdx} className="border-b border-slate-200 last:border-0 hover:bg-slate-50 transition">
                                  {row.cells.map((cell: any, cIdx: number) => {
                                    const selectedValue = currentMap[`${rIdx}-${cIdx}`] !== undefined ? currentMap[`${rIdx}-${cIdx}`] : '';
                                    const hasValue = selectedValue !== '';

                                    return (
                                      <td 
                                        key={cIdx} 
                                        className={`p-4 text-slate-900 border-r border-slate-200 last:border-0 font-medium whitespace-normal align-middle transition-colors ${
                                          hasValue ? 'bg-indigo-50/30' : ''
                                        }`}
                                      >
                                        {cell.tipo === 'texto' ? (
                                          <span className="text-slate-900 font-bold block">{cell.valor}</span>
                                        ) : (
                                          <div className="flex items-center gap-1.5 my-1 max-w-xs">
                                            <select
                                              value={selectedValue}
                                              onClick={(e) => e.stopPropagation()}
                                              onChange={(e) => {
                                                const nextValue = e.target.value !== '' ? Number(e.target.value) : '';
                                                const nextMap = { ...currentMap, [`${rIdx}-${cIdx}`]: nextValue };
                                                handleSetAnswer(qItem.id, nextMap);
                                              }}
                                              className={`w-full min-w-0 max-w-full p-2 border rounded-lg bg-white text-xs font-bold transition shadow-xs cursor-pointer focus:outline-none focus:border-indigo-600 truncate ${
                                                hasValue 
                                                  ? 'border-indigo-500 text-indigo-900 ring-1 ring-indigo-200' 
                                                  : 'border-slate-300 text-slate-800'
                                              }`}
                                            >
                                              <option value="">-- Elige --</option>
                                              {qItem.opciones.map((opt, oIdx) => (
                                                <option key={oIdx} value={oIdx}>{opt}</option>
                                              ))}
                                            </select>
                                            
                                            {hasValue && (
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  const nextMap = { ...currentMap };
                                                  delete nextMap[`${rIdx}-${cIdx}`];
                                                  handleSetAnswer(qItem.id, nextMap);
                                                }}
                                                className="p-2 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-lg border border-rose-200 transition shrink-0 cursor-pointer"
                                                title="Quitar"
                                              >
                                                ✕
                                              </button>
                                            )}
                                          </div>
                                        )}
                                      </td>
                                    );
                                  })}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {qItem.tipo === 'table_matching' && (
                    <div className="space-y-4 mt-2 text-left animate-fade-in">
                      {/* Word bank banner */}
                      {qItem.tableOptions && qItem.tableOptions.length > 0 && (
                        <div className="bg-indigo-50/70 border border-indigo-200/80 p-4 rounded-xl text-left shadow-sm">
                          <span className="text-[11px] font-extrabold text-indigo-900 uppercase tracking-wider block mb-2 select-none">
                            📦 Opciones para la tabla (Se tachan al seleccionarlas)
                          </span>
                          <div className="flex flex-wrap gap-2">
                            {qItem.tableOptions.map((opt, oIdx) => {
                              const currentMap = answers[qItem.id] || {};
                              const isUsed = Object.values(currentMap).includes(oIdx);
                              return (
                                <span
                                  key={oIdx}
                                  className={`text-xs font-bold px-3 py-1.5 rounded-lg border transition duration-200 select-none shadow-sm flex items-center gap-1.5 ${
                                    isUsed
                                      ? 'bg-slate-200/80 border-slate-300 text-slate-500 line-through'
                                      : 'bg-white border-slate-300 text-slate-900 hover:border-indigo-400'
                                  }`}
                                >
                                  {isUsed && (
                                    <span className="w-3.5 h-3.5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[8px] font-black shrink-0">✓</span>
                                  )}
                                  <span>{opt}</span>
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Interactive Table Grid */}
                      <div className="overflow-x-auto rounded-xl border border-slate-300 bg-white shadow-sm">
                        <table className="w-full text-sm border-collapse">
                          <thead>
                            <tr className="bg-slate-100 border-b border-slate-300">
                              {(qItem.tableColumns || []).map((col, colIdx) => (
                                <th
                                  key={colIdx}
                                  className="p-4 text-xs font-black text-slate-900 uppercase tracking-wider text-left border-r border-slate-200 last:border-0"
                                >
                                  {col}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {(qItem.tableRows || []).map((row: any, rIdx: number) => {
                              const currentMap = answers[qItem.id] || {};
                              const selectedValue = currentMap[rIdx] !== undefined ? currentMap[rIdx] : '';
                              const hasValue = selectedValue !== '';

                              return (
                                <tr key={rIdx} className="border-b border-slate-200 last:border-0 hover:bg-slate-50 transition">
                                  {(row.cells || []).map((cellText: string, cIdx: number) => (
                                    <td
                                      key={cIdx}
                                      className="p-4 text-slate-900 border-r border-slate-200 font-bold whitespace-normal align-middle"
                                    >
                                      <span className="text-slate-900 font-semibold">{cellText}</span>
                                    </td>
                                  ))}
                                  {/* Final column with the select */}
                                  <td className="p-4 border-r-0 align-middle">
                                    <div className="flex items-center gap-1.5 my-1 min-w-[180px]">
                                      <select
                                        value={selectedValue}
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={(e) => {
                                          const nextValue = e.target.value !== '' ? Number(e.target.value) : '';
                                          const nextMap = { ...currentMap, [rIdx]: nextValue };
                                          handleSetAnswer(qItem.id, nextMap);
                                        }}
                                        className={`w-full min-w-0 max-w-full p-2 border rounded-lg bg-white text-xs font-bold transition shadow-xs cursor-pointer focus:outline-none focus:border-indigo-600 truncate ${
                                          hasValue
                                            ? 'border-indigo-500 text-indigo-900 ring-1 ring-indigo-200'
                                            : 'border-slate-300 text-slate-800'
                                        }`}
                                      >
                                        <option value="">-- Seleccionar --</option>
                                        {(qItem.tableOptions || []).map((opt, oIdx) => (
                                          <option key={oIdx} value={oIdx}>{opt}</option>
                                        ))}
                                      </select>
                                      {hasValue && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            const nextMap = { ...currentMap };
                                            delete nextMap[rIdx];
                                            handleSetAnswer(qItem.id, nextMap);
                                          }}
                                          className="p-2 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-lg border border-rose-200 transition shrink-0 cursor-pointer"
                                          title="Quitar selección"
                                        >
                                          ✕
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
                  )}

                  {/* Open written responses with high fidelity underline style */}
                  {qItem.tipo === 'abierta' && (
                    <div className="relative mt-2 max-w-xl">
                      <AutoExpandingTextarea 
                        value={answers[qItem.id] || ''}
                        onClick={(e) => e.stopPropagation()}
                        onChange={e => handleSetAnswer(qItem.id, e.target.value)}
                        placeholder="Tu respuesta"
                        rows={1}
                        minHeight={38}
                        className="w-full bg-transparent border-b border-dashed border-slate-400 focus:border-b-2 focus:border-indigo-600 outline-none py-2 text-sm text-slate-950 font-medium placeholder-slate-400 transition-all duration-200"
                      />
                    </div>
                  )}

                  {/* Incisos multi-part question: V/F or free text */}
                  {qItem.tipo === 'incisos' && (
                    <div className="space-y-4 mt-3 text-left">
                      {(qItem.incisos || []).length === 0 ? (
                        <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2">
                          <label className="text-xs font-bold text-slate-700 block">
                            ✍️ Escribe aquí tu respuesta:
                          </label>
                          <AutoExpandingTextarea
                            value={
                              typeof answers[qItem.id] === 'string'
                                ? answers[qItem.id]
                                : (typeof answers[qItem.id] === 'object' && answers[qItem.id] !== null ? (answers[qItem.id][0] || '') : '')
                            }
                            onClick={(e) => e.stopPropagation()}
                            onChange={e => handleSetAnswer(qItem.id, e.target.value)}
                            placeholder="Escribe aquí tu respuesta completa..."
                            rows={3}
                            minHeight={64}
                            className="w-full bg-white border-2 border-slate-300 focus:border-indigo-600 rounded-lg p-3 text-xs sm:text-sm text-slate-900 placeholder-slate-400 outline-none transition shadow-2xs font-sans block"
                          />
                        </div>
                      ) : (
                        (qItem.incisos || []).map((inc, iIdx) => {
                          const letter = String.fromCharCode(97 + iIdx); // a, b, c, d, e...
                          const isVF = isIncisoItemVF(qItem, inc);
                          const currentAnswers = answers[qItem.id] || {};
                          const val = typeof currentAnswers === 'object' && !Array.isArray(currentAnswers) 
                            ? (currentAnswers[iIdx] || '') 
                            : '';

                          return (
                            <div key={iIdx} className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2.5">
                              <div className="flex items-start gap-2.5">
                                <span className="text-xs font-black px-2.5 py-0.5 rounded-md bg-white text-slate-900 border border-slate-300 shrink-0 uppercase tracking-wide shadow-2xs">
                                  {letter})
                                </span>
                                <p className="text-sm font-bold text-slate-900 leading-relaxed whitespace-pre-wrap">
                                  {inc.texto}
                                </p>
                              </div>

                              {/* Clean V/F Pill Buttons */}
                              {isVF ? (
                                <div className="pl-0 sm:pl-7 flex flex-wrap items-center gap-3 pt-1">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const nextAnswers = typeof currentAnswers === 'object' && !Array.isArray(currentAnswers) 
                                        ? { ...currentAnswers, [iIdx]: 'V' } 
                                        : { [iIdx]: 'V' };
                                      handleSetAnswer(qItem.id, nextAnswers);
                                    }}
                                    className={`px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 cursor-pointer border ${
                                      val === 'V'
                                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm ring-2 ring-emerald-400/30'
                                        : 'bg-white text-slate-800 border-slate-300 hover:border-slate-500 shadow-2xs'
                                    }`}
                                  >
                                    <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center text-[9px] ${
                                      val === 'V' ? 'border-white bg-white text-emerald-700' : 'border-slate-400'
                                    }`}>
                                      {val === 'V' && '✓'}
                                    </span>
                                    <span>Verdadero (V)</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const nextAnswers = typeof currentAnswers === 'object' && !Array.isArray(currentAnswers) 
                                        ? { ...currentAnswers, [iIdx]: 'F' } 
                                        : { [iIdx]: 'F' };
                                      handleSetAnswer(qItem.id, nextAnswers);
                                    }}
                                    className={`px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 cursor-pointer border ${
                                      val === 'F'
                                        ? 'bg-rose-600 text-white border-rose-600 shadow-sm ring-2 ring-rose-400/30'
                                        : 'bg-white text-slate-800 border-slate-300 hover:border-slate-500 shadow-2xs'
                                    }`}
                                  >
                                    <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center text-[9px] ${
                                      val === 'F' ? 'border-white bg-white text-rose-700' : 'border-slate-400'
                                    }`}>
                                      {val === 'F' && '✕'}
                                    </span>
                                    <span>Falso (F)</span>
                                  </button>
                                </div>
                              ) : (
                                <div className="pl-0 sm:pl-7 space-y-1.5">
                                  <label className="text-[11px] font-bold text-indigo-800 block">
                                    ✍️ Respuesta para el literal {letter}:
                                  </label>
                                  <AutoExpandingTextarea
                                    value={val}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={e => {
                                      const nextAnswers = typeof currentAnswers === 'object' && !Array.isArray(currentAnswers) 
                                        ? { ...currentAnswers, [iIdx]: e.target.value } 
                                        : { [iIdx]: e.target.value };
                                      handleSetAnswer(qItem.id, nextAnswers);
                                    }}
                                    placeholder={`Escribe aquí tu respuesta para el literal ${letter}...`}
                                    rows={2}
                                    minHeight={56}
                                    className="w-full bg-white border-2 border-slate-300 focus:border-indigo-600 rounded-lg p-3 text-xs sm:text-sm text-slate-900 placeholder-slate-400 outline-none transition shadow-2xs font-sans block"
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {/* Linear scale range */}
                  {qItem.tipo === 'escala' && (
                    <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-4 max-w-xl bg-slate-50/50 p-4 rounded-lg border border-[#dadce0]">
                      <span className="text-xs font-bold text-[#5f6368] self-center">Bajo / Poco</span>
                      <div className="flex gap-4 justification-center items-center">
                        {[1, 2, 3, 4, 5].map(n => {
                          const isSelected = answers[qItem.id] === n;
                          return (
                            <div 
                              key={n}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSetAnswer(qItem.id, n);
                              }}
                              className="flex flex-col items-center gap-1.5 cursor-pointer select-none"
                            >
                              <span className="text-xs text-slate-500 font-bold">{n}</span>
                              <div className={`w-9 h-9 rounded-full border flex items-center justify-center transition-all ${
                                isSelected 
                                  ? 'bg-[#673ab7] border-[#673ab7] text-white scale-[1.05] shadow-sm' 
                                  : 'bg-white border-[#dadce0] hover:border-slate-400 text-[#5f6368]'
                              }`}>
                                {isSelected ? <Check className="w-4 h-4 stroke-[3px]" /> : <span className="text-xs font-semibold">{n}</span>}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <span className="text-xs font-bold text-[#5f6368] self-center">Alto / Excelente</span>
                    </div>
                  )}

                </div>
              </div>
            );
          })}
        </div>

        {/* BOTTOM FORM SUBMISSION ACTIONS */}
        <div className="mt-8 pt-4 flex items-center justify-between">
          <button
            onClick={confirmExit}
            className="text-[#673ab7] hover:bg-[#673ab7]/5 px-4 py-2 rounded font-semibold text-sm transition-colors cursor-pointer"
          >
            Borrar formulario
          </button>

          <button 
            onClick={triggerConfirmModal}
            className="bg-[#673ab7] hover:bg-[#58319d] text-white font-bold py-2 px-6 rounded shadow transition-all duration-200 transform active:scale-95 flex items-center gap-2 cursor-pointer"
          >
            <Check className="w-4 h-4 animate-bounce" />
            <span>Enviar respuestas</span>
          </button>
        </div>

      </div>

      {/* CONFIRMATION SUBMISSION MODAL */}
      {showConfirmModal && (
        <div className="modal-overlay fixed inset-0 bg-black/45 flex items-center justify-center z-[200] p-4 text-left">
          <div className="modal bg-white rounded-lg shadow-xl w-full max-w-sm p-6 theme-bg-surface">
            <h4 className="font-semibold text-lg text-slate-900 mb-2 flex items-center gap-1.5 border-none">
              <AlertTriangle className="w-5 h-5 text-amber-500" />
              <span>Confirmar envío</span>
            </h4>
            
            {/* Warning if unanswered exits */}
            {(() => {
              const unansweredCount = questions.filter(item => !isQuestionAnswered(item, answers[item.id])).length;
              return unansweredCount > 0 ? (
                <div className="space-y-2 mt-2">
                  <p className="text-sm font-medium text-slate-700 leading-relaxed">
                    Tienes <strong className="text-rose-600">{unansweredCount} pregunta{unansweredCount > 1 ? 's' : ''} sin contestar</strong>.
                  </p>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Si envías el examen ahora, esas preguntas se considerarán nulas o en blanco. ¿Aceptar envío?
                  </p>
                </div>
              ) : (
                <p className="text-sm text-slate-600 leading-relaxed mt-2 animate-none">
                  Has completado todas las preguntas registradas en la evaluación. ¿Deseas enviar tus respuestas definitivamente?
                </p>
              );
            })()}

            <div className="flex gap-2.5 mt-6 justify-end border-t border-slate-100 pt-4">
              <button 
                disabled={isSubmitting}
                onClick={() => setShowConfirmModal(false)}
                className="text-slate-500 hover:bg-slate-100 px-4 py-1.5 rounded text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Revisar
              </button>
              <button 
                disabled={isSubmitting}
                onClick={processSubmitPayload}
                className="bg-[#673ab7] hover:bg-[#58319d] text-white text-xs px-4.5 py-2 rounded font-bold shadow-sm cursor-pointer disabled:opacity-60"
              >
                {isSubmitting ? 'Enviando...' : 'Enviar ahora'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONGRATULATIONS RESULT MODAL FEEDBACK */}
      {showResultModal && resultsState && (
        <div className="modal-overlay fixed inset-0 bg-black/45 flex items-center justify-center z-[200] p-4 text-left">
          <div className="modal bg-white rounded-lg shadow-xl w-full max-w-md p-6 theme-bg-surface text-center flex flex-col items-center border-t-8 border-t-[#673ab7]">
            
            <div className={`w-[100px] h-[100px] rounded-full border-4 flex flex-col items-center justify-center font-bold mb-4 ${
              resultsState.aprobado 
                ? 'bg-emerald-50 border-emerald-500 text-emerald-700' 
                : 'bg-rose-50 border-rose-500 text-rose-700'
            }`}>
              <span className="text-3xl font-extrabold">{resultsState.puntaje}%</span>
              <span className="text-[10px] font-bold uppercase tracking-wide mt-0.5">
                {resultsState.aprobado ? 'Aprobado' : 'Reprobado'}
              </span>
            </div>

            <h3 className="text-xl font-bold text-slate-900 leading-snug border-none">{exam.titulo}</h3>
            <span className="text-xs bg-slate-100 text-slate-600 px-2.5 py-1 rounded-full font-semibold mt-2">{exam.materia}</span>
            
            <p className="text-xs text-slate-500 mt-3 leading-relaxed max-w-sm">
              Tu examen ha sido registrado. Nota mínima requerida para aprobar: {getEffectivePassingPercent(exam.aprobacion)}% ({formatGrade5(getEffectivePassingPercent(exam.aprobacion))} / 5.0)
            </p>
            {!attemptStatus.isUnlimited && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2.5 leading-relaxed max-w-sm">
                Has completado este intento. Si tuviste algún problema técnico y necesitas solicitar otro intento, comunícate con tu docente.
              </p>
            )}

            {/* Cloud sync verification pill */}
            <div className={`mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold border ${
              remoteSyncStatus === 'synced'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : remoteSyncStatus === 'saving'
                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200'
            }`}>
              {remoteSyncStatus === 'synced' && '✓ Guardado y sincronizado en la nube'}
              {remoteSyncStatus === 'saving' && '⏳ Guardando entrega en la nube...'}
              {remoteSyncStatus === 'queued' && '⚠ Guardado local · Reintentando envío al servidor'}
            </div>

            {/* Score Grid details */}
            <div className="grid grid-cols-3 gap-2.5 w-full mt-4 bg-slate-50 p-3.5 rounded-lg border border-slate-150 text-left">
              <div className="text-center">
                <span className="block text-md font-bold text-emerald-600">{resultsState.correctas}</span>
                <span className="text-[9px] uppercase font-bold text-slate-400">Correctas</span>
              </div>
              <div className="text-center">
                <span className="block text-md font-bold text-rose-500">{resultsState.incorrectas}</span>
                <span className="text-[9px] uppercase font-bold text-slate-400">Incorrectas</span>
              </div>
              <div className="text-center">
                <span className="block text-md font-bold text-slate-600">{resultsState.tiempoUsado}</span>
                <span className="text-[9px] uppercase font-bold text-slate-400">Tiempo</span>
              </div>
            </div>

            <button 
              onClick={handleCloseResultsModal}
              disabled={remoteSyncStatus === 'saving'}
              className="w-full bg-[#673ab7] hover:bg-[#58319d] text-white p-2.5 rounded shadow font-bold tracking-wide mt-6 block cursor-pointer transition-colors disabled:opacity-60"
            >
              {remoteSyncStatus === 'saving' ? 'Completando guardado...' : 'Cerrar y ver resultados'}
            </button>
          </div>
         </div>
      )}

      {/* EXIT DEVIATION DIALOG COUPLING GOOGLE STYLE */}
      {showExitConfirm && (
        <div className="modal-overlay fixed inset-0 bg-black/45 flex items-center justify-center z-[200] p-4 text-left">
          <div className="modal bg-white rounded-lg shadow-xl w-full max-w-sm p-6 theme-bg-surface">
            <h4 className="font-semibold text-lg text-slate-900 mb-2 flex items-center gap-1.5 border-none">
              <AlertTriangle className="w-5 h-5 text-amber-500" />
              <span>¿Salir de la evaluación?</span>
            </h4>
            <p className="text-sm text-slate-600 leading-relaxed mt-2 font-sans">
              Tu progreso activo en el parcial se perderá de forma definitiva. ¿Estás seguro que deseas salir?
            </p>
            <div className="flex gap-2.5 mt-6 justify-end border-t border-slate-100 pt-4">
              <button 
                onClick={() => setShowExitConfirm(false)}
                className="text-slate-500 hover:bg-slate-100 px-4 py-1.5 rounded text-xs font-semibold cursor-pointer"
              >
                Continuar examen
              </button>
              <button 
                onClick={() => {
                  clearPersistedData();
                  onExit();
                }}
                className="bg-rose-600 hover:bg-rose-700 text-white text-xs px-4.5 py-2 rounded font-bold shadow-sm cursor-pointer"
              >
                Sí, salir
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
