/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { FileSpreadsheet, Plus, Trash2, Edit2, Search, UserCheck, AlertCircle, ChevronLeft, ChevronRight, Printer, Sparkles } from 'lucide-react';
import { User, Subject, Parcial, Semester, GradeRecord, Assignment, AssignmentSubmission } from '../types';
import { uid, now, fmtDate, avatarColor, avatarLetter, isGrade5Approved, resolveStudentSemester, isBlankSemesterValue, normalizeParcialPeriod } from '../lib/db';
import { SearchableSelect } from './SearchableSelect';

interface RegistroNotasProps {
  gradeRecords: GradeRecord[];
  users: User[];
  subjects: Subject[];
  parciales: Parcial[];
  semesters?: Semester[];
  onUpdateGradeRecords: (updated: GradeRecord[]) => void;
  toast: (msg: string, type: 'success' | 'error' | 'warning' | 'info') => void;
  currentUser?: User;
  assignments?: Assignment[];
  assignmentSubmissions?: AssignmentSubmission[];
}

export default function RegistroNotas({ 
  gradeRecords, users, subjects, parciales, semesters = [], onUpdateGradeRecords, toast, currentUser,
  assignments, assignmentSubmissions 
}: RegistroNotasProps) {
  const isTeacher = currentUser?.rol === 'docente';
  const allMyUserIds = (users && currentUser)
    ? users.filter(u => u.nombre === currentUser.nombre || u.email.toLowerCase() === currentUser.email.toLowerCase()).map(u => u.id)
    : (currentUser ? [currentUser.id] : []);

  const teacherSubjects = isTeacher 
    ? subjects.filter(s => (s.docenteId && allMyUserIds.includes(s.docenteId)) || currentUser?.asignaturas?.includes(s.id))
    : subjects;
  const teacherSubjectIds = teacherSubjects.map(s => s.id);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Filters search
  const [query, setQuery] = useState('');
  const [semesterFilter, setSemesterFilter] = useState('todos');

  // Form states
  const [estudianteId, setEstudianteId] = useState('');
  const [asignaturaId, setAsignaturaId] = useState('');
  const [parcialId, setParcialId] = useState('');
  
  // Three grades states (EV1, EV2, Trabajos)
  const [notaEV1, setNotaEV1] = useState(3.0);
  const [notaEV2, setNotaEV2] = useState(3.0);
  const [notaTrabajo, setNotaTrabajo] = useState(3.0);
  
  const [comentario, setComentario] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const estudiantes = users.filter(u => u.rol === 'estudiante');

  const getRecordSemesterLabel = (student?: User, sub?: Subject, parc?: Parcial): string => {
    const candidates = [parc?.semestre, sub?.semestre, student?.semestre];
    for (const raw of candidates) {
      if (isBlankSemesterValue(raw)) continue;
      const resolved = resolveStudentSemester(raw, semesters);
      if (resolved?.nombre) return resolved.nombre;
      return String(raw).trim();
    }
    return '—';
  };

  const getSemesterSortRank = (label: string): number => {
    const m = label.match(/semestre\s+([ivxlcdm]+|\d+)/i);
    if (!m) return label === '—' ? 999 : 500;
    const tok = m[1].toUpperCase();
    if (/^\d+$/.test(tok)) return parseInt(tok, 10);
    const roman: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };
    let total = 0;
    for (let i = 0; i < tok.length; i++) {
      const curr = roman[tok[i]] || 0;
      const next = roman[tok[i + 1]] || 0;
      total += curr < next ? -curr : curr;
    }
    return total > 0 ? total : 500;
  };

  const teacherScopedRecords = gradeRecords.filter(r =>
    isTeacher ? teacherSubjectIds.includes(r.asignaturaId) : true
  );

  const availableSemesterOptions = Array.from(
    new Set(
      teacherScopedRecords.map(r => {
        const student = users.find(u => u.id === r.estudianteId);
        const sub = subjects.find(s => s.id === r.asignaturaId);
        const parc = parciales.find(p => p.id === r.parcialId);
        return getRecordSemesterLabel(student, sub, parc);
      })
    )
  ).sort((a, b) => getSemesterSortRank(a) - getSemesterSortRank(b) || a.localeCompare(b, 'es'));

  const filteredRecords = teacherScopedRecords
    .filter(r => {
      const student = users.find(u => u.id === r.estudianteId);
      const sub = subjects.find(s => s.id === r.asignaturaId);
      const parc = parciales.find(p => p.id === r.parcialId);
      const semLabel = getRecordSemesterLabel(student, sub, parc);
      if (semesterFilter !== 'todos' && semLabel !== semesterFilter) return false;
      const q = query.toLowerCase();
      const matchQuery = (student?.nombre || '').toLowerCase().includes(q) || 
                         (sub?.nombre || '').toLowerCase().includes(q) ||
                         semLabel.toLowerCase().includes(q);
      return matchQuery;
    })
    .sort((a, b) => {
      const stA = users.find(u => u.id === a.estudianteId);
      const stB = users.find(u => u.id === b.estudianteId);
      const subA = subjects.find(s => s.id === a.asignaturaId);
      const subB = subjects.find(s => s.id === b.asignaturaId);
      const pA = parciales.find(p => p.id === a.parcialId);
      const pB = parciales.find(p => p.id === b.parcialId);
      const semA = getRecordSemesterLabel(stA, subA, pA);
      const semB = getRecordSemesterLabel(stB, subB, pB);
      const rankDiff = getSemesterSortRank(semA) - getSemesterSortRank(semB);
      if (rankDiff !== 0) return rankDiff;
      const semCmp = semA.localeCompare(semB, 'es');
      if (semCmp !== 0) return semCmp;
      const subCmp = (subA?.nombre || '').localeCompare(subB?.nombre || '', 'es');
      if (subCmp !== 0) return subCmp;
      return (stA?.nombre || '').localeCompare(stB?.nombre || '', 'es');
    });

  // Pagination states & calculations
  const itemsPerPage = 8;
  const [currentPage, setCurrentPage] = useState(1);
  const totalPages = Math.ceil(filteredRecords.length / itemsPerPage) || 1;
  const activePage = currentPage > totalPages ? totalPages : currentPage;

  const currentRecords = filteredRecords.slice((activePage - 1) * itemsPerPage, activePage * itemsPerPage);

  const getSubjectParciales = (subId: string) => {
    const orderMap: Record<string, number> = {
      parcial_1: 1,
      parcial_2: 2,
      parcial_3: 3,
      parcial_4: 4,
      parcial_final: 5,
    };
    return parciales
      .filter(p => p.asignatura === subId)
      .sort((a, b) => {
        const ka = orderMap[normalizeParcialPeriod(a.nombre) || ''] || 99;
        const kb = orderMap[normalizeParcialPeriod(b.nombre) || ''] || 99;
        return ka - kb || a.nombre.localeCompare(b.nombre);
      });
  };

  const getPrimaryParcialId = (subId: string) => {
    const list = getSubjectParciales(subId);
    return list[0]?.id || '';
  };

  const handleOpenCreateModal = () => {
    setEditingId(null);
    setEstudianteId(estudiantes[0]?.id || '');
    const firstSubId = teacherSubjects[0]?.id || '';
    setAsignaturaId(firstSubId);
    setParcialId(getPrimaryParcialId(firstSubId));
    
    setNotaEV1(3.0);
    setNotaEV2(3.0);
    setNotaTrabajo(3.0);
    setComentario('');
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (rec: GradeRecord) => {
    setEditingId(rec.id);
    setEstudianteId(rec.estudianteId);
    setAsignaturaId(rec.asignaturaId);
    setParcialId(rec.parcialId || getPrimaryParcialId(rec.asignaturaId));
    const nEV1 = rec.notaEV1 != null ? Number(rec.notaEV1) : (rec.nota != null ? Number(rec.nota) : 3.0);
    const nEV2 = rec.notaEV2 != null ? Number(rec.notaEV2) : (rec.nota != null ? Number(rec.nota) : 3.0);
    const nTr = rec.notaTrabajo != null ? Number(rec.notaTrabajo) : (rec.nota != null ? Number(rec.nota) : 3.0);
    setNotaEV1(!isNaN(nEV1) ? nEV1 : 3.0);
    setNotaEV2(!isNaN(nEV2) ? nEV2 : 3.0);
    setNotaTrabajo(!isNaN(nTr) ? nTr : 3.0);
    setComentario(rec.comentario || '');
    setIsModalOpen(true);
  };

  const existingDuplicateRecord = !editingId && estudianteId && asignaturaId
    ? gradeRecords.find(r => r.estudianteId === estudianteId && r.asignaturaId === asignaturaId)
    : undefined;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveParcialId = parcialId || getPrimaryParcialId(asignaturaId);
    if (!estudianteId || !asignaturaId) {
      toast('Selecciona el estudiante y la asignatura', 'error');
      return;
    }
    if (!effectiveParcialId) {
      toast('Esta asignatura aún no tiene parciales creados. Crea primero Evaluación I y Evaluación II en Parciales.', 'error');
      return;
    }

    const n1 = Number(notaEV1);
    const n2 = Number(notaEV2);
    const nT = Number(notaTrabajo);
    
    if (
      isNaN(n1) || n1 < 0.0 || n1 > 5.0 ||
      isNaN(n2) || n2 < 0.0 || n2 > 5.0 ||
      isNaN(nT) || nT < 0.0 || nT > 5.0
    ) {
      toast('Cada una de las calificaciones (EV1, EV2 y Trabajos) debe estar entre 0.0 y 5.0', 'error');
      return;
    }

    // Calculate final grade: sum of three components, divided by 3
    const finalAvg = Number(((n1 + n2 + nT) / 3).toFixed(2));
    const isApproved = isGrade5Approved(finalAvg);

    const nextRecords = [...gradeRecords];
    const targetEditId = editingId || existingDuplicateRecord?.id || null;

    if (targetEditId) {
      const idx = nextRecords.findIndex(r => r.id === targetEditId);
      if (idx > -1) {
        nextRecords[idx] = {
          ...nextRecords[idx],
          estudianteId,
          asignaturaId,
          parcialId: effectiveParcialId,
          nota: finalAvg,
          notaEV1: n1,
          notaEV2: n2,
          notaTrabajo: nT,
          aprobado: isApproved,
          comentario: comentario.trim(),
          actualizado: now(),
        };
        onUpdateGradeRecords(nextRecords);
        toast('Calificación consolidada (EV1, EV2 y Trabajo) guardada con éxito', 'success');
      }
    } else {
      const newRec: GradeRecord = {
        id: uid(),
        estudianteId,
        asignaturaId,
        parcialId: effectiveParcialId,
        nota: finalAvg,
        notaEV1: n1,
        notaEV2: n2,
        notaTrabajo: nT,
        aprobado: isApproved,
        comentario: comentario.trim(),
        creado: now(),
      };
      onUpdateGradeRecords([...nextRecords, newRec]);
      toast('Calificación consolidada (EV1, EV2 y Trabajo) registrada correctamente', 'success');
    }

    setIsModalOpen(false);
  };

  const handleDelete = (id: string) => {
    const nextRecords = gradeRecords.filter(r => r.id !== id);
    onUpdateGradeRecords(nextRecords);
    toast('Calificación eliminada correctamente', 'success');
  };

  // SYNC ACADEMIC ASSIGNMENTS TO OFFICIAL GRADEBOOK AS 3RD EVALUATION (33.3%)
  const handleSyncTrabajos = () => {
    if (!assignments || !assignmentSubmissions || assignmentSubmissions.length === 0) {
      toast('No hay entregas registradas en Trabajos Académicos para sincronizar', 'warning');
      return;
    }

    const gradedSubs = assignmentSubmissions.filter(s => s.estado === 'calificado' && s.calificacion != null);
    if (gradedSubs.length === 0) {
      toast('Aún no hay trabajos calificados por el docente para importar', 'warning');
      return;
    }

    let updatedCount = 0;
    const nextRecords = [...gradeRecords];

    gradedSubs.forEach(sub => {
      const assign = assignments.find(a => a.id === (sub.assignmentId || sub.trabajoId));
      if (!assign) return;

      // Filter by teacher's assigned subjects if teacher
      if (isTeacher && !teacherSubjectIds.includes(assign.asignatura)) {
        return;
      }

      const maxPts = assign.puntosMaximos || assign.puntos || 100;
      const scaled5 = maxPts > 5
        ? Number(((sub.calificacion! / maxPts) * 5).toFixed(2))
        : Number(sub.calificacion!.toFixed(2));

      const recIdx = nextRecords.findIndex(r => 
        r.estudianteId === sub.estudianteId &&
        r.asignaturaId === assign.asignatura &&
        (!assign.parcialId || r.parcialId === assign.parcialId)
      );

      if (recIdx >= 0) {
        const existing = nextRecords[recIdx];
        const ev1 = typeof existing.notaEV1 === 'number' && !isNaN(existing.notaEV1) ? existing.notaEV1 : (typeof existing.nota === 'number' && !isNaN(existing.nota) ? existing.nota : 3.0);
        const ev2 = typeof existing.notaEV2 === 'number' && !isNaN(existing.notaEV2) ? existing.notaEV2 : (typeof existing.nota === 'number' && !isNaN(existing.nota) ? existing.nota : 3.0);
        const def = Number(((ev1 + ev2 + scaled5) / 3).toFixed(2));

        nextRecords[recIdx] = {
          ...existing,
          notaTrabajo: scaled5,
          nota: def,
          aprobado: isGrade5Approved(def),
          comentario: existing.comentario ? `${existing.comentario} · [Trabajo sincronizado: ${assign.titulo} (${scaled5}/5.0)]` : `Trabajo: ${assign.titulo} (${scaled5}/5.0)`
        };
        updatedCount++;
      } else {
        const targetParcId = assign.parcialId || (parciales.find(p => p.asignatura === assign.asignatura)?.id || parciales[0]?.id || '');
        const def = Number(((3.0 + 3.0 + scaled5) / 3).toFixed(2));
        nextRecords.push({
          id: uid(),
          estudianteId: sub.estudianteId,
          asignaturaId: assign.asignatura,
          parcialId: targetParcId,
          notaEV1: 3.0,
          notaEV2: 3.0,
          notaTrabajo: scaled5,
          nota: def,
          aprobado: isGrade5Approved(def),
          comentario: `Sincronizado de Trabajo: ${assign.titulo} (${scaled5}/5.0)`,
          creado: now()
        });
        updatedCount++;
      }
    });

    if (updatedCount > 0) {
      onUpdateGradeRecords(nextRecords);
      toast(`¡Se sincronizaron con éxito ${updatedCount} notas de trabajos académicos al libro oficial!`, 'success');
    } else {
      toast('Las notas de los trabajos ya están al día en el registro oficial', 'info');
    }
  };

  // EXPORT TO EXCEL COMPLIANT WITH SPANISH REGIONAL KEYWORDS AND COLUMNS
  const exportToExcel = () => {
    let csvContent = "\uFEFF"; // UTF-8 BOM
    csvContent += "Estudiante;Cédula/Documento;Materia/Sílaba;Semestre;Evaluación 1 (EV1);Evaluación 2 (EV2);Trabajos;Nota Final;Aprobado;Observaciones;Fecha Registro\r\n";
    
    filteredRecords.forEach(rec => {
      const student = users.find(u => u.id === rec.estudianteId);
      const sub = subjects.find(s => s.id === rec.asignaturaId);
      const parc = parciales.find(p => p.id === rec.parcialId);
      const stName = student?.nombre || 'Estudiante';
      const stDoc = student?.cedula || '—';
      const subName = sub ? sub.nombre : '—';
      const semName = getRecordSemesterLabel(student, sub, parc);
      
      const v1 = (rec.notaEV1 != null && !isNaN(rec.notaEV1)) ? Number(rec.notaEV1) : (rec.nota != null && !isNaN(rec.nota) ? Number(rec.nota) : 0);
      const v2 = (rec.notaEV2 != null && !isNaN(rec.notaEV2)) ? Number(rec.notaEV2) : (rec.nota != null && !isNaN(rec.nota) ? Number(rec.nota) : 0);
      const vT = (rec.notaTrabajo != null && !isNaN(rec.notaTrabajo)) ? Number(rec.notaTrabajo) : (rec.nota != null && !isNaN(rec.nota) ? Number(rec.nota) : 0);
      const vF = (rec.nota != null && !isNaN(rec.nota)) ? Number(rec.nota) : 0;
      
      const aprStr = isGrade5Approved(vF) ? "Aprobado" : "Reprobado";
      const obs = (rec.comentario || "").replace(/;/g, ",").replace(/\r?\n|\r/g, " ");
      const dateStr = fmtDate(rec.creado);
      
      const f1 = v1.toFixed(1).replace(".", ",");
      const f2 = v2.toFixed(1).replace(".", ",");
      const fT = vT.toFixed(1).replace(".", ",");
      const fF = vF.toFixed(2).replace(".", ",");
      
      csvContent += `"${stName}";"${stDoc}";"${subName}";"${semName}";${f1};${f2};${fT};${fF};"${aprStr}";"${obs}";"${dateStr}"\r\n`;
    });
    
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `planilla_notas_consolidada_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast("Planilla con notas parciales (EV1, EV2, Trabajos) exportada a Excel", "success");
  };

  // PRINT PDF REPORT
  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="page-registroNotas animate-fade-in pb-12">
      <div className="page-header flex flex-col md:flex-row md:items-center justify-between gap-3 mb-6">
        <div>
          <h2 className="page-title text-2xl font-bold tracking-tight text-slate-900" style={{ color: 'var(--gray-900)' }}>
            Registro manual de calificaciones
          </h2>
          <div className="page-sub text-sm font-medium mt-1 text-slate-500 font-sans">
            Guarda notas presenciales, acumulativos, quiz intermedios y reportes definitivos con pesos del 33.3% para EV1, EV2 y Trabajos
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {/* BOTÓN SINCRONIZAR NOTAS DE TRABAJOS ACADÉMICOS AL LIBRO */}
          <button
            onClick={handleSyncTrabajos}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-indigo-700 hover:text-indigo-900 font-bold text-xs bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 shadow-sm transition-all cursor-pointer"
            title="Importar y sincronizar todas las notas de trabajos y talleres evaluados como la 3ra nota (Trabajos 33.3%)"
          >
            <Sparkles className="w-4 h-4 text-indigo-600 animate-pulse" />
            <span>Sincronizar Trabajos (33.3%)</span>
          </button>

          <button
            onClick={exportToExcel}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-white font-semibold text-xs bg-emerald-600 hover:bg-emerald-700 shadow transition-all cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Exportar a Excel</span>
          </button>
          
          <button
            onClick={handlePrint}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-slate-700 hover:text-slate-800 font-semibold text-xs bg-slate-100 hover:bg-slate-200 shadow transition-all cursor-pointer border border-slate-200"
          >
            <Printer className="w-4 h-4" />
            <span>Imprimir / PDF</span>
          </button>

          <button
            onClick={handleOpenCreateModal}
            className="btn btn-primary flex items-center gap-1.5 px-4.5 py-2 rounded-xl text-white font-semibold shadow hover:scale-[1.02] transition-transform cursor-pointer shrink-0"
            style={{ backgroundColor: 'var(--primary)' }}
          >
            <Plus className="w-4 h-4" />
            <span>Registrar nota</span>
          </button>
        </div>
      </div>

      {/* FILTER SEARCH INPUT AND META */}
      <div className="filters-meta flex flex-col sm:flex-row gap-3 mb-5 items-stretch sm:items-center justify-between print:hidden">
        <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
          <div className="relative w-full sm:max-w-xs">
            <Search className="absolute left-2.5 top-2.5 w-4.5 h-4.5 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar estudiante o materia..."
              value={query}
              onChange={e => { setQuery(e.target.value); setCurrentPage(1); }}
              className="w-full pl-9 p-2.5 text-xs font-semibold rounded-xl border border-slate-200 outline-none focus:border-indigo-550 bg-white"
            />
          </div>
          <select
            value={semesterFilter}
            onChange={e => { setSemesterFilter(e.target.value); setCurrentPage(1); }}
            className="px-3 py-2.5 text-xs font-semibold rounded-xl border border-slate-200 outline-none focus:border-indigo-500 bg-white text-slate-700 cursor-pointer"
          >
            <option value="todos">Todos los semestres (ordenados)</option>
            {availableSemesterOptions.map(sem => (
              <option key={sem} value={sem}>{sem}</option>
            ))}
          </select>
        </div>
        <span className="text-slate-400 text-xs font-bold font-mono tracking-wide">{filteredRecords.length} calificaciones listadas</span>
      </div>

      {/* GRID LOGS OF GRADES */}
      <div className="card bg-white rounded-2xl border border-slate-205 shadow-sm overflow-hidden theme-bg-surface theme-border">
        {filteredRecords.length === 0 ? (
          <div className="empty py-12 text-center text-slate-500 flex flex-col items-center">
            <FileSpreadsheet className="w-12 h-12 text-slate-300 mb-3" />
            <h4 className="font-bold text-slate-755">No hay notas registradas</h4>
            <p className="text-xs text-slate-400 mt-1">Inserta una nueva tupla de notas usando el control de arriba</p>
          </div>
        ) : (
          <div className="overflow-x-auto w-full">
            <table className="w-full text-left text-sm text-slate-600">
              <thead>
                <tr className="bg-slate-50 text-slate-400 font-medium text-xs uppercase tracking-wider theme-bg-surface border-b border-slate-200">
                  <th className="py-3 px-4">Estudiante</th>
                  <th className="py-3 px-4">Materia / Silabo</th>
                  <th className="py-3 px-4">Semestre</th>
                  <th className="py-3 px-1 text-center font-bold">EV1 (33%)</th>
                  <th className="py-3 px-1 text-center font-bold">EV2 (33%)</th>
                  <th className="py-3 px-1 text-center font-bold">Trabajo (33%)</th>
                  <th className="py-3 px-4 text-center font-bold">Definitiva</th>
                  <th className="py-3 px-4">Observaciones</th>
                  <th className="py-3 px-4">Registrado</th>
                  <th className="py-3 px-4 text-right print:hidden">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {currentRecords.map(rec => {
                  const student = users.find(u => u.id === rec.estudianteId);
                  const sub = subjects.find(s => s.id === rec.asignaturaId);
                  const parc = parciales.find(p => p.id === rec.parcialId);
                  const stName = student?.nombre || 'Estudiante eliminado';

                  // Extract subgrades gracefully with backward compatibility fallbacks
                  const numOrZero = (val: any) => {
                    if (val === null || val === undefined) return 0;
                    const parsed = Number(val);
                    return !isNaN(parsed) ? parsed : 0;
                  };

                  const v1 = rec.notaEV1 != null ? numOrZero(rec.notaEV1) : numOrZero(rec.nota);
                  const v2 = rec.notaEV2 != null ? numOrZero(rec.notaEV2) : numOrZero(rec.nota);
                  const vT = rec.notaTrabajo != null ? numOrZero(rec.notaTrabajo) : numOrZero(rec.nota);
                  const vFinal = numOrZero(rec.nota);

                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/50">
                      <td className="py-4 px-4">
                        <div className="flex items-center gap-2">
                          <div 
                            className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold text-white shadow-sm shrink-0"
                            style={{ backgroundColor: avatarColor(stName) }}
                          >
                            {avatarLetter(stName)}
                          </div>
                          <span className="text-slate-800 font-bold" style={{ color: 'var(--gray-900)' }}>{stName}</span>
                        </div>
                      </td>
                      <td className="py-4 px-4 text-xs font-bold text-indigo-700">
                        {sub ? sub.nombre : '—'}
                      </td>
                      <td className="py-4 px-4 text-xs font-semibold text-slate-600 whitespace-nowrap">
                        {getRecordSemesterLabel(student, sub, parc)}
                      </td>
                      <td className="py-4 px-1 text-center text-xs font-semibold text-slate-700">
                        {v1.toFixed(1)}
                      </td>
                      <td className="py-4 px-1 text-center text-xs font-semibold text-slate-700">
                        {v2.toFixed(1)}
                      </td>
                      <td className="py-4 px-1 text-center text-xs font-semibold text-slate-700">
                        {vT.toFixed(1)}
                      </td>
                      <td className="py-4 px-4 text-center">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-black border ${
                          isGrade5Approved(vFinal)
                            ? 'bg-emerald-50 border-emerald-100 text-emerald-700' 
                            : 'bg-rose-50 border-rose-105 text-rose-700'
                        }`}>
                          {vFinal.toFixed(2)}
                        </span>
                      </td>
                      <td className="py-4 px-4 text-xs text-slate-400 italic max-w-[200px] truncate" title={rec.comentario}>
                        {rec.comentario || 'Sin observaciones'}
                      </td>
                      <td className="py-4 px-4 text-xs text-slate-400">{fmtDate(rec.creado)}</td>
                      <td className="py-4 px-4 text-right">
                        <div className="inline-flex gap-1.5 justify-end">
                          <button
                            onClick={() => handleOpenEditModal(rec)}
                            className="p-1 rounded border border-slate-200 hover:bg-slate-100 text-slate-500"
                            title="Editar calificación"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          {confirmDeleteId === rec.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => {
                                  handleDelete(rec.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="px-2 py-0.5 rounded text-[10px] uppercase font-bold bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
                              >
                                Sí
                              </button>
                              <button
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-0.5 rounded text-[10px] uppercase font-bold bg-slate-100 text-slate-500 hover:bg-slate-200 cursor-pointer"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setConfirmDeleteId(rec.id)}
                              className="p-1 rounded border border-rose-225 bg-rose-50 text-rose-600 hover:bg-rose-100 cursor-pointer"
                              title="Eliminar calificación"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {filteredRecords.length > itemsPerPage && (
              <div className="px-4 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between flex-wrap gap-3 theme-bg-surface">
                <div className="text-xs text-slate-500 select-none">
                  Mostrando <span className="font-semibold" style={{ color: 'var(--gray-900)' }}>{((activePage - 1) * itemsPerPage) + 1}</span> a{' '}
                  <span className="font-semibold" style={{ color: 'var(--gray-900)' }}>
                    {Math.min(activePage * itemsPerPage, filteredRecords.length)}
                  </span>{' '}
                  de <span className="font-semibold" style={{ color: 'var(--gray-900)' }}>{filteredRecords.length}</span> calificaciones
                </div>
                <div className="flex items-center gap-1.5 font-sans">
                  <button
                    disabled={activePage === 1}
                    onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                    <button
                      key={page}
                      onClick={() => setCurrentPage(page)}
                      className={`px-3 py-1 text-xs font-semibold rounded-lg transition cursor-pointer ${
                        activePage === page
                          ? 'text-white'
                          : 'border border-slate-200 bg-white hover:bg-slate-50 text-slate-600'
                      }`}
                      style={activePage === page ? { backgroundColor: 'var(--primary)', borderColor: 'var(--primary)' } : {}}
                    >
                      {page}
                    </button>
                  ))}

                  <button
                    disabled={activePage === totalPages}
                    onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* RECORD GRADE MODAL DIALOG */}
      {isModalOpen && (
        <div className="modal-overlay fixed inset-0 bg-black/45 flex items-center justify-center z-[200] p-4 text-left">
          <div className="modal bg-white rounded-2xl shadow-2xl w-full max-w-3xl theme-bg-surface overflow-hidden">
            <div className="modal-header border-b border-slate-100 px-6 py-4 flex items-center justify-between bg-white">
              <div>
                <h3 className="modal-title text-lg font-extrabold text-slate-900 border-none leading-tight">
                  {editingId ? 'Editar calificación' : 'Registrar calificación'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Registra en un solo paso Evaluación I, Evaluación II y Trabajo de la asignatura.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="modal-close hover:bg-slate-100 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="modal-body p-6 space-y-4">
              {/* Row 1: Student + Subject side by side */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="form-group flex flex-col">
                  <label className="form-label text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1.5">
                    Seleccionar estudiante <span className="text-red-500">*</span>
                  </label>
                  <SearchableSelect
                    options={estudiantes.map(e => ({
                      value: e.id,
                      label: e.nombre,
                      subLabel: e.email
                    }))}
                    value={estudianteId}
                    onChange={val => setEstudianteId(val)}
                    placeholder="-- Escoger estudiante --"
                    id="grade-student-select"
                  />
                </div>

                <div className="form-group flex flex-col">
                  <label className="form-label text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1.5">
                    Asignatura <span className="text-red-500">*</span>
                  </label>
                  <SearchableSelect
                    options={teacherSubjects.map(s => ({
                      value: s.id,
                      label: s.nombre,
                      subLabel: s.codigo ? `Código: ${s.codigo}` : undefined
                    }))}
                    value={asignaturaId}
                    onChange={val => {
                      setAsignaturaId(val);
                      setParcialId(getPrimaryParcialId(val));
                    }}
                    placeholder="-- Escoger materia --"
                    id="grade-subject-select"
                  />
                </div>
              </div>

              {/* Row 2: Horizontal linked semester & parciales bar */}
              {asignaturaId && (() => {
                const subObj = subjects.find(s => s.id === asignaturaId);
                const linkedParcs = getSubjectParciales(asignaturaId);
                const semLabel = getRecordSemesterLabel(
                  users.find(u => u.id === estudianteId),
                  subObj,
                  linkedParcs[0]
                );
                return (
                  <div className="px-4 py-2.5 rounded-xl border border-indigo-100 bg-indigo-50/60 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-indigo-800 uppercase tracking-wider text-[10px]">
                        Semestre:
                      </span>
                      <span className="font-extrabold text-slate-800">{semLabel}</span>
                    </div>
                    <div className="text-slate-600 font-medium">
                      {linkedParcs.length > 0 ? (
                        <span>
                          Parciales vinculados:{' '}
                          <strong className="text-indigo-700">
                            {linkedParcs.map(p => p.nombre).join(' + ')}
                          </strong>
                        </span>
                      ) : (
                        <span className="text-rose-600 font-semibold">
                          Esta materia aún no tiene parciales creados.
                        </span>
                      )}
                    </div>
                  </div>
                );
              })()}

              {existingDuplicateRecord && (
                <div className="px-4 py-2 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800 font-medium">
                  Este estudiante ya tiene una calificación registrada en esta asignatura; al guardar se actualizarán sus notas (EV1, EV2 y Trabajo).
                </div>
              )}

              {/* Row 3: Grades + Observations side by side */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
                <div className="md:col-span-7 flex flex-col justify-between gap-3 p-4 bg-slate-50 border border-slate-200 rounded-xl">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black text-indigo-700 uppercase tracking-widest font-sans">
                      Componentes de Calificación
                    </span>
                    <span className="text-[10px] text-slate-400 font-semibold">Escala 0.0 – 5.0</span>
                  </div>
                  
                  <div className="grid grid-cols-3 gap-3">
                    <div className="form-group flex flex-col">
                      <label className="form-label text-[10px] font-bold text-slate-500 uppercase block mb-1 font-sans text-center">
                        EV1 (33.3%) <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0.0"
                        max="5.0"
                        required
                        value={notaEV1}
                        onChange={e => setNotaEV1(Number(e.target.value))}
                        placeholder="EV1"
                        className="form-control w-full p-2.5 border border-slate-300 bg-white rounded-xl text-base text-center font-extrabold text-slate-800 focus:outline-indigo-600"
                      />
                    </div>
                    <div className="form-group flex flex-col">
                      <label className="form-label text-[10px] font-bold text-slate-500 uppercase block mb-1 font-sans text-center">
                        EV2 (33.3%) <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0.0"
                        max="5.0"
                        required
                        value={notaEV2}
                        onChange={e => setNotaEV2(Number(e.target.value))}
                        placeholder="EV2"
                        className="form-control w-full p-2.5 border border-slate-300 bg-white rounded-xl text-base text-center font-extrabold text-slate-800 focus:outline-indigo-600"
                      />
                    </div>
                    <div className="form-group flex flex-col">
                      <label className="form-label text-[10px] font-bold text-slate-500 uppercase block mb-1 font-sans text-center">
                        Trabajo (33.3%) <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0.0"
                        max="5.0"
                        required
                        value={notaTrabajo}
                        onChange={e => setNotaTrabajo(Number(e.target.value))}
                        placeholder="TRA"
                        className="form-control w-full p-2.5 border border-slate-300 bg-white rounded-xl text-base text-center font-extrabold text-slate-800 focus:outline-indigo-600"
                      />
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-slate-200 flex items-center justify-between text-xs font-sans">
                    <span className="font-bold text-slate-600">Promedio Definitivo:</span>
                    <span className={`px-3 py-1.5 rounded-lg font-black border text-sm ${
                      isGrade5Approved((Number(notaEV1) + Number(notaEV2) + Number(notaTrabajo)) / 3)
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}>
                      {((Number(notaEV1) + Number(notaEV2) + Number(notaTrabajo)) / 3).toFixed(2)} / 5.0
                    </span>
                  </div>
                </div>

                <div className="md:col-span-5 flex flex-col">
                  <label className="form-label text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1.5">
                    Observaciones de retroalimentación
                  </label>
                  <textarea
                    value={comentario}
                    onChange={e => setComentario(e.target.value)}
                    placeholder="Retroalimentación opcional para el boletín académico..."
                    rows={5}
                    className="form-control w-full flex-1 p-3 border border-slate-300 rounded-xl text-sm focus:outline-indigo-600 bg-white resize-none"
                  />
                </div>
              </div>

              <div className="modal-footer border-t border-slate-100 flex justify-end gap-2.5 pt-4 mt-2 bg-slate-50 -mx-6 -mb-6 px-6 py-4">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="btn btn-secondary px-5 py-2.5 border border-slate-300 rounded-xl hover:bg-slate-100 text-slate-700 bg-white font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary px-6 py-2.5 text-white font-bold rounded-xl shadow cursor-pointer"
                  style={{ backgroundColor: 'var(--primary)' }}
                >
                  {editingId ? 'Guardar cambios' : 'Registrar nota'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
