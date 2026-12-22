/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Question, Exam, Submission } from '../types';

/**
 * Normaliza una pregunta de forma segura en memoria (read-only adapter).
 * Preserva el ID original inmutable sin generar valores aleatorios destructivos.
 * Mapea tipos históricos como 'opcion_multiple' a 'multiple',
 * campos de texto alternativos ('enunciado' -> 'texto'),
 * y respuestas únicas legacy ('correcta' -> 'correctas').
 */
export function normalizeQuestion(raw: any, fallbackIdx: number = 0): Question {
  if (!raw || typeof raw !== 'object') {
    return {
      id: `fallback_q_${fallbackIdx}`,
      texto: 'Pregunta no válida',
      tipo: 'multiple',
      puntos: 10,
      opciones: [],
      correctas: []
    };
  }

  // Preservar ID existente intacto (NUNCA Math.random para evitar desincronizar respuestas)
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `q_legacy_${fallbackIdx}`;

  // Mapear tipo de pregunta de manera segura
  const rawTipo = typeof raw.tipo === 'string' ? raw.tipo.trim().toLowerCase() : 'multiple';
  let tipo: Question['tipo'] = (rawTipo || 'multiple') as Question['tipo'];
  if (rawTipo === 'opcion_multiple') {
    tipo = 'multiple';
  }

  // Mapear texto: priorizar texto no vacío, o recuperar del campo histórico 'enunciado'
  const texto = typeof raw.texto === 'string' && raw.texto.trim()
    ? raw.texto
    : (typeof raw.enunciado === 'string' ? raw.enunciado : '');

  // Mapear puntos numéricos válidos
  let puntos = 10;
  if (typeof raw.puntos === 'number' && !isNaN(raw.puntos)) {
    puntos = raw.puntos;
  } else if (raw.puntos !== undefined && !isNaN(Number(raw.puntos))) {
    puntos = Number(raw.puntos);
  }

  // Mapear opciones
  const opciones: string[] = Array.isArray(raw.opciones) ? [...raw.opciones] : [];

  // Mapear correctas: si correctas está presente y tiene elementos, usarlas;
  // de lo contrario, si existe 'correcta' (índice único legacy), convertirlo a [correcta]
  let correctas: number[] = [];
  if (Array.isArray(raw.correctas) && raw.correctas.length > 0) {
    correctas = raw.correctas
      .map((c: any) => Number(c))
      .filter((n: number) => !isNaN(n));
  } else if (raw.correcta !== undefined && raw.correcta !== null && raw.correcta !== '' && !isNaN(Number(raw.correcta))) {
    correctas = [Number(raw.correcta)];
  }

  // Normalizar incisos (soporta arreglo, mapa numérico {0: ..., 1: ...} o string JSON legacy)
  let rawIncisos: any = raw.incisos;
  if (typeof rawIncisos === 'string') {
    try {
      rawIncisos = JSON.parse(rawIncisos);
    } catch {
      rawIncisos = undefined;
    }
  } else if (rawIncisos && typeof rawIncisos === 'object' && !Array.isArray(rawIncisos)) {
    rawIncisos = Object.keys(rawIncisos)
      .sort((a, b) => Number(a) - Number(b))
      .map(k => rawIncisos[k]);
  }

  const normalizedIncisos = Array.isArray(rawIncisos)
    ? rawIncisos
        .filter((inc: any) => inc !== null && inc !== undefined)
        .map((inc: any) => {
          if (typeof inc === 'string') {
            return { texto: inc, tipo: 'texto' as const, respuestaEsperada: '' };
          }
          const incTipo: 'texto' | 'vf' | undefined =
            inc.tipo === 'texto' || inc.tipo === 'vf' ? inc.tipo : undefined;
          return {
            ...inc,
            texto: typeof inc.texto === 'string' ? inc.texto : (typeof inc.enunciado === 'string' ? inc.enunciado : ''),
            tipo: incTipo,
            respuestaVF: inc.respuestaVF === 'F' ? ('F' as const) : (inc.respuestaVF === 'V' ? ('V' as const) : undefined),
            respuestaEsperada: typeof inc.respuestaEsperada === 'string' ? inc.respuestaEsperada : ''
          };
        })
    : undefined;

  // Normalizar modoIncisos explícito o inferido sin forzar V/F cuando los incisos son de texto libre
  let modoIncisos: 'texto' | 'vf' | undefined =
    raw.modoIncisos === 'texto' || raw.modoIncisos === 'vf' ? raw.modoIncisos : undefined;
  if (tipo === 'incisos' && !modoIncisos) {
    if (normalizedIncisos && normalizedIncisos.length > 0) {
      const hasExplicitTexto = normalizedIncisos.some(
        i => i.tipo === 'texto' || (i.respuestaEsperada && i.respuestaEsperada.trim() !== '' && !i.respuestaVF)
      );
      modoIncisos = hasExplicitTexto ? 'texto' : (normalizedIncisos.every(i => i.tipo === 'vf') ? 'vf' : 'texto');
    } else {
      modoIncisos = 'texto';
    }
  }

  return {
    ...raw,
    id,
    tipo,
    texto,
    puntos,
    opciones,
    correctas,
    // Preservar metadatos opcionales para tipos compuestos
    opcionIds: Array.isArray(raw.opcionIds) ? [...raw.opcionIds] : undefined,
    enunciados: Array.isArray(raw.enunciados) ? [...raw.enunciados] : undefined,
    enunciadoIds: Array.isArray(raw.enunciadoIds) ? [...raw.enunciadoIds] : undefined,
    matchCorrectos: Array.isArray(raw.matchCorrectos) ? [...raw.matchCorrectos] : undefined,
    tableRows: Array.isArray(raw.tableRows) ? [...raw.tableRows] : undefined,
    columnas: Array.isArray(raw.columnas) ? [...raw.columnas] : undefined,
    tableColumns: Array.isArray(raw.tableColumns) ? [...raw.tableColumns] : undefined,
    tableOptions: Array.isArray(raw.tableOptions) ? [...raw.tableOptions] : undefined,
    palabrasCaja: Array.isArray(raw.palabrasCaja) ? [...raw.palabrasCaja] : undefined,
    maxRespuestas: typeof raw.maxRespuestas === 'number' ? raw.maxRespuestas : undefined,
    modoIncisos,
    incisos: normalizedIncisos,
  };
}

/**
 * Determina de manera consistente si un literal individual de una pregunta 'incisos'
 * debe mostrarse y calificarse como Verdadero/Falso (V/F) o como Texto Libre.
 */
export function isIncisoItemVF(
  q: Pick<Question, 'modoIncisos' | 'incisos'>,
  inc?: { tipo?: 'texto' | 'vf'; respuestaVF?: 'V' | 'F'; respuestaEsperada?: string }
): boolean {
  if (q.modoIncisos === 'texto') return false;
  if (q.modoIncisos === 'vf') return true;
  if (inc?.tipo === 'texto') return false;
  if (inc?.tipo === 'vf') return true;
  if (inc?.respuestaEsperada && inc.respuestaEsperada.trim() !== '' && !inc.respuestaVF) return false;
  return false;
}

/**
 * Determina si toda la pregunta 'incisos' se califica automáticamente como Verdadero/Falso (V/F).
 */
export function isQuestionIncisosVF(q: Pick<Question, 'tipo' | 'modoIncisos' | 'incisos'>): boolean {
  if (q.tipo !== 'incisos') return false;
  if (q.modoIncisos === 'texto') return false;
  if (q.modoIncisos === 'vf') return true;
  const list = q.incisos || [];
  return list.length > 0 && list.every(i => isIncisoItemVF(q, i));
}

/**
 * Normaliza todas las preguntas de un examen para lectura segura en UI y calificación.
 */
export function normalizeExamQuestions(exam?: Exam | null): Question[] {
  if (!exam || !Array.isArray(exam.preguntas)) return [];
  return exam.preguntas.map((q, idx) => normalizeQuestion(q, idx));
}

/**
 * Convierte de forma segura cualquier valor de respuesta de tipo 'checkbox' (o 'correctas')
 * a un arreglo numérico de índices, evitando errores "is not iterable" cuando una entrega
 * histórica o sincronizada contiene un número, cadena, booleano u objeto en lugar de un arreglo.
 */
export function toNumericIndexArray(value: unknown): number[] {
  if (value === undefined || value === null || value === '' || typeof value === 'boolean') {
    return [];
  }

  if (Array.isArray(value)) {
    return value
      .filter(v => v !== undefined && v !== null && v !== '' && typeof v !== 'boolean')
      .map(v => Number(v))
      .filter(n => !isNaN(n) && Number.isInteger(n));
  }

  if (typeof value === 'number') {
    return !isNaN(value) && Number.isInteger(value) ? [value] : [];
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        return toNumericIndexArray(JSON.parse(trimmed));
      } catch {
        // continuar con el parseo por comas
      }
    }
    return trimmed
      .split(',')
      .map(part => part.trim())
      .filter(Boolean)
      .map(part => Number(part))
      .filter(n => !isNaN(n) && Number.isInteger(n));
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return [];
    const allBooleans = entries.every(([, v]) => typeof v === 'boolean');
    if (allBooleans) {
      return entries
        .filter(([, v]) => v === true)
        .map(([k]) => Number(k))
        .filter(n => !isNaN(n) && Number.isInteger(n));
    }
    return entries
      .map(([, v]) => v)
      .filter(v => v !== undefined && v !== null && v !== '' && typeof v !== 'boolean')
      .map(v => Number(v))
      .filter(n => !isNaN(n) && Number.isInteger(n));
  }

  return [];
}

/**
 * Devuelve un objeto plano seguro (Record) si el valor es un objeto no nulo y no arreglo;
 * de lo contrario devuelve un objeto vacío.
 */
export function toSafeRecord(value: unknown): Record<string, any> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, any>;
  }
  return {};
}

export interface SubmissionIntegrityResult {
  hasOrphans: boolean;
  orphanKeys: string[];
  examQuestionIds: string[];
  isExamEmpty: boolean;
  isMissingAnswersWithGrade: boolean;
  hasOutOfRangeAnswers: boolean;
  outOfRangeDetails: string[];
  isBlocked: boolean;
  isWarning: boolean;
  reason?: string;
  warningReason?: string;
}

// Mantener compatibilidad retroactiva con llamadas a OrphanAnswerDetectionResult
export type OrphanAnswerDetectionResult = SubmissionIntegrityResult;

/**
 * Valida si una respuesta individual hace referencia a opciones o elementos inexistentes
 * según la estructura actual de la pregunta (por ejemplo, opciones reducidas post-entrega).
 * Tolera representaciones numéricas históricas (como '0' o 0).
 */
export function isAnswerOutOfRange(q: Question, ans: any): boolean {
  if (ans === undefined || ans === null || ans === '') return false;

  switch (q.tipo) {
    case 'multiple':
    case 'tf':
    case 'dropdown':
    case 'opcion_multiple': {
      const parsed = Number(ans);
      if (isNaN(parsed) || !Number.isInteger(parsed)) return true;
      const rawMax = (q.opciones || []).length;
      const maxOptions = q.tipo === 'tf' && rawMax === 0 ? 2 : rawMax;
      return parsed < 0 || parsed >= maxOptions;
    }

    case 'checkbox': {
      if (typeof ans === 'boolean') return false;
      const maxOptions = (q.opciones || []).length;
      const parsedList = toNumericIndexArray(ans);
      if (Array.isArray(ans)) {
        return ans.some(item => {
          if (item === undefined || item === null || item === '') return false;
          const parsed = Number(item);
          return isNaN(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed >= maxOptions;
        });
      }
      if (parsedList.length === 0) {
        if (typeof ans === 'object' && ans !== null) {
          const vals = Object.values(ans as Record<string, unknown>);
          if (vals.length === 0 || vals.every(v => v === false || v === '' || v === null || v === undefined)) {
            return false;
          }
        }
        return true;
      }
      return parsedList.some(parsed => parsed < 0 || parsed >= maxOptions);
    }

    case 'matching': {
      if (!ans || typeof ans !== 'object' || Array.isArray(ans)) return true;
      const totalEnunciados = (q.enunciados || []).length;
      const totalOpciones = (q.opciones || []).length;
      for (const [key, val] of Object.entries(ans)) {
        if (val === undefined || val === null || val === '') continue;
        const eIdx = Number(key);
        const oIdx = Number(val);
        if (isNaN(eIdx) || !Number.isInteger(eIdx) || eIdx < 0 || eIdx >= totalEnunciados) return true;
        if (isNaN(oIdx) || !Number.isInteger(oIdx) || oIdx < 0 || oIdx >= totalOpciones) return true;
      }
      return false;
    }

    case 'table': {
      if (!ans || typeof ans !== 'object' || Array.isArray(ans)) return true;
      const rows = q.tableRows || [];
      const totalOpciones = (q.opciones || []).length;
      for (const [coord, val] of Object.entries(ans)) {
        if (val === undefined || val === null || val === '') continue;
        const parts = coord.split('-');
        if (parts.length !== 2) return true;
        const rIdx = Number(parts[0]);
        const cIdx = Number(parts[1]);
        if (isNaN(rIdx) || isNaN(cIdx) || rIdx < 0 || rIdx >= rows.length) return true;
        const targetCell = rows[rIdx]?.cells?.[cIdx];
        if (!targetCell || targetCell.tipo !== 'blank') return true;
        const oIdx = Number(val);
        if (isNaN(oIdx) || !Number.isInteger(oIdx) || oIdx < 0 || oIdx >= totalOpciones) return true;
      }
      return false;
    }

    case 'table_matching': {
      if (!ans || typeof ans !== 'object' || Array.isArray(ans)) return true;
      const rows = q.tableRows || [];
      const totalOptions = (q.tableOptions || []).length;
      for (const [key, val] of Object.entries(ans)) {
        if (val === undefined || val === null || val === '') continue;
        const rIdx = Number(key);
        const oIdx = Number(val);
        if (isNaN(rIdx) || !Number.isInteger(rIdx) || rIdx < 0 || rIdx >= rows.length) return true;
        if (isNaN(oIdx) || !Number.isInteger(oIdx) || oIdx < 0 || oIdx >= totalOptions) return true;
      }
      return false;
    }

    case 'abierta':
    case 'escala':
    case 'incisos':
      return false;

    default:
      return false;
  }
}

/**
 * Detecta respuestas huérfanas, inconsistencias estructurales o desajustes de versiones en una entrega.
 * 
 * Bloqueo Duro (Hard Block):
 * - Examen sin preguntas.
 * - Todas las respuestas son huérfanas (ninguna coincide con las preguntas del examen actual).
 * - Entregas históricas consolidadas sin desglose de respuestas pero con nota previa.
 * 
 * Advertencia de Riesgo (Soft Warning — permite calificar texto libre y guardar):
 * - Respuestas parciales de preguntas eliminadas posteriormente (se conservan intactas en el historial).
 * - Respuestas objetivas con índices u opciones fuera del rango válido actual (p. ej. tras editar opciones).
 * - Examen actualizado después de la entrega (exam.actualizado > sub.fecha) con estructura compatible.
 */
export function evaluateSubmissionIntegrity(
  sub?: Submission | null, 
  exam?: Exam | null
): SubmissionIntegrityResult {
  const examQuestions = normalizeExamQuestions(exam);
  const examQuestionIds = examQuestions.map(q => q.id);
  const isExamEmpty = examQuestions.length === 0;

  const studentAnswers = sub?.respuestas && typeof sub.respuestas === 'object' && !Array.isArray(sub.respuestas)
    ? sub.respuestas
    : {};
  const answerKeys = Object.keys(studentAnswers);
  const matchedKeys = answerKeys.filter(k => examQuestionIds.includes(k));
  const orphanKeys = answerKeys.filter(k => !examQuestionIds.includes(k));
  const hasOrphans = orphanKeys.length > 0;
  const hasOnlyOrphans = answerKeys.length > 0 && matchedKeys.length === 0;

  // Entrega histórica consolidada sin respuestas detalladas
  const isMissingAnswersWithGrade = answerKeys.length === 0 && 
    sub?.puntaje !== undefined && 
    sub?.puntaje !== null;

  // Validación de respuestas fuera de rango por tipo
  const outOfRangeDetails: string[] = [];
  if (!isExamEmpty && !isMissingAnswersWithGrade) {
    examQuestions.forEach((q, qIdx) => {
      const ans = studentAnswers[q.id];
      if (ans !== undefined && ans !== null && ans !== '') {
        if (isAnswerOutOfRange(q, ans)) {
          const previewRaw = typeof ans === 'object' ? JSON.stringify(ans) : String(ans);
          const preview = previewRaw.length > 80 ? `${previewRaw.slice(0, 77)}...` : previewRaw;
          outOfRangeDetails.push(`Pregunta ${qIdx + 1} (${q.tipo}): valor fuera de rango o no reconocido (${preview}).`);
        }
      }
    });
  }
  const hasOutOfRangeAnswers = outOfRangeDetails.length > 0;

  // Bloqueo duro únicamente ante incompatibilidad estructural grave
  // (si la mayoría/algunas preguntas coinciden, no bloquear la calificación manual de texto libre)
  const isBlocked = isExamEmpty || hasOnlyOrphans || isMissingAnswersWithGrade;
  let reason: string | undefined = undefined;

  if (isExamEmpty) {
    reason = 'El examen actual no tiene preguntas registradas en el sistema.';
  } else if (hasOnlyOrphans) {
    reason = `Ninguna de las ${orphanKeys.length} respuesta(s) registrada(s) coincide con las preguntas del examen actual. Se bloquea el recálculo para proteger la calificación histórica.`;
  } else if (isMissingAnswersWithGrade) {
    reason = `Esta entrega cuenta con una calificación histórica (${sub?.puntaje}%), pero no registra respuestas individuales desglosadas. Se bloquea el recálculo para impedir que sea sobrescrita a 0%.`;
  }

  // Advertencias no bloqueantes: permiten calificar preguntas abiertas y guardar
  let isWarning = false;
  const warningParts: string[] = [];
  if (!isBlocked && hasOrphans) {
    isWarning = true;
    warningParts.push(
      `Se detectó ${orphanKeys.length} respuesta(s) de pregunta(s) eliminada(s) del examen tras la entrega. Esas respuestas se conservan intactas en el historial y puedes calificar normalmente las preguntas abiertas vigentes (el puntaje se calculará sobre las preguntas actuales del examen).`
    );
  }
  if (!isBlocked && hasOutOfRangeAnswers) {
    isWarning = true;
    warningParts.push(
      `Se detectó ${outOfRangeDetails.length} respuesta(s) objetiva(s) con opciones fuera de rango o en formato antiguo (${outOfRangeDetails.join(' ')}). Puedes calificar normalmente las preguntas de texto libre y guardar la evaluación.`
    );
  }
  if (!isBlocked && exam?.actualizado && sub?.fecha) {
    const examTime = new Date(exam.actualizado).getTime();
    const subTime = new Date(sub.fecha).getTime();
    if (!isNaN(examTime) && !isNaN(subTime) && examTime > subTime) {
      isWarning = true;
      warningParts.push(
        `El examen fue actualizado (${exam.actualizado.slice(0, 10)}) después de la entrega del estudiante (${sub.fecha.slice(0, 10)}).`
      );
    }
  }
  const warningReason = warningParts.length > 0 ? warningParts.join(' ') : undefined;

  return {
    hasOrphans,
    orphanKeys,
    examQuestionIds,
    isExamEmpty,
    isMissingAnswersWithGrade,
    hasOutOfRangeAnswers,
    outOfRangeDetails,
    isBlocked,
    isWarning,
    reason,
    warningReason
  };
}

/**
 * Función exportada compatible con las implementaciones preexistentes.
 */
export function detectOrphanAnswers(
  sub?: Submission | null, 
  exam?: Exam | null
): SubmissionIntegrityResult {
  return evaluateSubmissionIntegrity(sub, exam);
}

export interface CompositeQuestionCount {
  totalQuestions: number;
  totalEvaluableItems: number;
  breakdown: Record<string, { count: number; items: number }>;
}

/**
 * Contador mejorado de preguntas compuestas:
 * Calcula tanto el número de preguntas macro como el número real de ítems evaluables
 * (por ejemplo, parejas en preguntas de relación 'matching' o celdas en blanco en 'table').
 */
export function countCompoundQuestions(exam?: Exam | null): CompositeQuestionCount {
  const questions = normalizeExamQuestions(exam);
  let totalEvaluableItems = 0;
  const breakdown: Record<string, { count: number; items: number }> = {};

  questions.forEach(q => {
    let itemsInQ = 1;

    if (q.tipo === 'matching') {
      itemsInQ = (q.enunciados && q.enunciados.length > 0) ? q.enunciados.length : 1;
    } else if (q.tipo === 'table') {
      let blanks = 0;
      (q.tableRows || []).forEach((row: any) => {
        (row.cells || []).forEach((cell: any) => {
          if (cell.tipo === 'blank') blanks++;
        });
      });
      itemsInQ = blanks > 0 ? blanks : 1;
    } else if (q.tipo === 'table_matching') {
      itemsInQ = (q.tableRows && q.tableRows.length > 0) ? q.tableRows.length : 1;
    } else if (q.tipo === 'incisos') {
      itemsInQ = (q.incisos && q.incisos.length > 0) ? q.incisos.length : 1;
    }

    totalEvaluableItems += itemsInQ;

    if (!breakdown[q.tipo]) {
      breakdown[q.tipo] = { count: 0, items: 0 };
    }
    breakdown[q.tipo].count++;
    breakdown[q.tipo].items += itemsInQ;
  });

  return {
    totalQuestions: questions.length,
    totalEvaluableItems,
    breakdown
  };
}
