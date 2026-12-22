/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { 
  Users, Plus, Trash2, Edit2, Search, BookOpen, GraduationCap, 
  ChevronLeft, ChevronRight, Upload, Download, FileSpreadsheet, 
  Sparkles, RefreshCw, Key, ShieldCheck, Lock, CheckSquare, Layers, BookMarked, FileText,
  Eye, EyeOff, KeyRound, Copy, Milestone, AlertCircle
} from 'lucide-react';
import { User, Subject, Semester, Parcial, Exam } from '../types';
import {
  uid,
  now,
  fmtDate,
  avatarColor,
  avatarLetter,
  generateStudentCode,
  backupAppState,
  areSemestersEquivalent,
  getUserAssignedSubjects,
  isBlankSemesterValue,
  normalizeString,
  getDeletedIds
} from '../lib/db';
import { saveDocToSupabase, deleteDocFromSupabase, uploadUsersBatchToSupabase, registerDeletedIdInSupabase, findExistingUserInSupabase } from '../lib/supabase';

interface EstudiantesProps {
  currentUser?: User;
  users: User[];
  subjects: Subject[];
  semesters: Semester[];
  parciales?: Parcial[];
  exams?: Exam[];
  onUpdateUsers: (updated: User[]) => void;
  onUpdateParciales?: (updated: Parcial[]) => void;
  onNavigateToHistory: (studentId: string) => void;
  toast: (msg: string, type: 'success' | 'error' | 'warning' | 'info') => void;
  onDeduplicateStudents?: () => void;
  onSendToRecycle?: (student: User) => void;
}

export default function Estudiantes({ 
  currentUser, users, subjects, semesters, parciales = [], exams = [],
  onUpdateUsers, onUpdateParciales, onNavigateToHistory, toast,
  onDeduplicateStudents, onSendToRecycle
}: EstudiantesProps) {
  const isTeacher = currentUser?.rol === 'docente';
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Filter search
  const [query, setQuery] = useState('');
  const [semesterFilter, setSemesterFilter] = useState<string>('todos');

  // Form states
  const [nombre, setNombre] = useState('');
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [codigo, setCodigo] = useState('');
  const [cedula, setCedula] = useState('');
  const [celular, setCelular] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Linkage/enrollment modal states
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
  const [linkingStudent, setLinkingStudent] = useState<User | null>(null);
  const [selectedSemesterId, setSelectedSemesterId] = useState('');
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<string[]>([]);
  const [linkSearchQuery, setLinkSearchQuery] = useState('');
  const [filterBySemesterOnly, setFilterBySemesterOnly] = useState(false);

  // Student Category Permissions modal states
  const [isPermModalOpen, setIsPermModalOpen] = useState(false);
  const [permStudent, setPermStudent] = useState<User | null>(null);
  const [studentPermCategories, setStudentPermCategories] = useState<string[]>([]);

  const handleOpenPermModal = (st: User) => {
    setPermStudent(st);
    const existing = st.permisosCategorias && st.permisosCategorias.length > 0
      ? st.permisosCategorias
      : ['estudiante', 'recursos']; // Default for student
    setStudentPermCategories([...existing]);
    setIsPermModalOpen(true);
  };

  const handleTogglePermCategory = (catId: string) => {
    setStudentPermCategories(prev => 
      prev.includes(catId) ? prev.filter(c => c !== catId) : [...prev, catId]
    );
  };

  const handleApplyPreset = (preset: 'standard' | 'gestion' | 'monitor' | 'all') => {
    if (preset === 'standard') {
      setStudentPermCategories(['estudiante', 'recursos']);
    } else if (preset === 'gestion') {
      setStudentPermCategories(['estudiante', 'recursos', 'gestion']);
    } else if (preset === 'monitor') {
      setStudentPermCategories(['estudiante', 'recursos', 'docente']);
    } else if (preset === 'all') {
      setStudentPermCategories(['estudiante', 'recursos', 'gestion', 'docente', 'admin']);
    }
  };

  const handleSavePermCategories = () => {
    if (!permStudent) return;
    const finalCats = studentPermCategories.length > 0 ? studentPermCategories : ['estudiante', 'recursos'];
    const updatedUsers = users.map(u => {
      if (u.id === permStudent.id) {
        return {
          ...u,
          permisosCategorias: finalCats,
          actualizado: now()
        };
      }
      return u;
    });

    onUpdateUsers(updatedUsers);
    const updatedStudent = updatedUsers.find(u => u.id === permStudent.id);
    if (updatedStudent) {
      saveDocToSupabase('users', updatedStudent).catch(() => {});
    }

    toast(`Permisos de categorías actualizados para ${permStudent.nombre}`, 'success');
    setIsPermModalOpen(false);
  };

  const effectiveSubjects = (subjects && subjects.length > 0 ? subjects : (backupAppState.subjects as Subject[])) || [];
  const effectiveSemesters = (semesters && semesters.length > 0 ? semesters : (backupAppState.semesters as Semester[])) || [];

  // Scope subjects & semesters for docentes (admins see all)
  const teacherAssignedSubjects = isTeacher && currentUser
    ? getUserAssignedSubjects(currentUser, effectiveSubjects, effectiveSemesters, users)
    : effectiveSubjects;
  const teacherSubjectIds = new Set(teacherAssignedSubjects.map(s => s.id));

  const assignableSubjects = isTeacher ? teacherAssignedSubjects : effectiveSubjects;
  const assignableSemesters = isTeacher
    ? effectiveSemesters.filter(sem =>
        teacherAssignedSubjects.some(sub => areSemestersEquivalent(sub.semestre, sem.id, effectiveSemesters))
      )
    : effectiveSemesters;

  // Bulk semester assignment modal states
  const [isBulkAssignModalOpen, setIsBulkAssignModalOpen] = useState(false);
  const [bulkSemesterId, setBulkSemesterId] = useState('');
  const [bulkSubjectIds, setBulkSubjectIds] = useState<string[]>([]);
  const [bulkStudentIds, setBulkStudentIds] = useState<string[]>([]);
  const [bulkIncludeNoSemester, setBulkIncludeNoSemester] = useState(true);
  const [bulkStudentSearch, setBulkStudentSearch] = useState('');
  const [isBulkSaving, setIsBulkSaving] = useState(false);

  const getParcialesForSubject = (subId: string) => {
    const subObj = effectiveSubjects.find(s => s.id === subId);
    const subNameNorm = subObj ? normalizeString(subObj.nombre) : '';
    return (parciales || []).filter(p =>
      p && (p.asignatura === subId || (subNameNorm && normalizeString(p.asignatura) === subNameNorm))
    );
  };

  const getActiveExamsForSubject = (subId: string) => {
    const subObj = effectiveSubjects.find(s => s.id === subId);
    const subNameNorm = subObj ? normalizeString(subObj.nombre) : '';
    return (exams || []).filter(e =>
      e && e.estado === 'activo' && (e.materia === subId || (subNameNorm && normalizeString(e.materia) === subNameNorm))
    );
  };

  /**
   * Garantiza que toda asignatura asignada cuente con sus parciales vinculados
   * (si alguna materia aún no tiene cortes creados, genera EVALUACION I y II automáticamente).
   */
  const ensureParcialesForSubjects = (subjectIds: string[], fallbackSemId: string): { createdCount: number; totalLinkedParciales: number } => {
    const createdParciales: Parcial[] = [];
    let totalLinked = 0;

    subjectIds.forEach(subId => {
      const existing = getParcialesForSubject(subId);
      if (existing.length > 0) {
        totalLinked += existing.length;
        return;
      }
      const subObj = effectiveSubjects.find(s => s.id === subId);
      if (!subObj) return;

      const matchedSem = effectiveSemesters.find(sem =>
        areSemestersEquivalent(sem.id, subObj.semestre || fallbackSemId, effectiveSemesters)
      );
      const targetSemId = matchedSem?.id || fallbackSemId || subObj.semestre || '';

      const p1: Parcial = {
        id: uid(),
        nombre: 'EVALUACION I',
        semestre: targetSemId,
        asignatura: subObj.id,
        porcentaje: 50,
        estado: 'abierto',
        fechaInicio: '',
        fechaFin: '',
        creado: now(),
      };
      const p2: Parcial = {
        id: uid(),
        nombre: 'EVALUACION II',
        semestre: targetSemId,
        asignatura: subObj.id,
        porcentaje: 50,
        estado: 'abierto',
        fechaInicio: '',
        fechaFin: '',
        creado: now(),
      };
      createdParciales.push(p1, p2);
      totalLinked += 2;
    });

    if (createdParciales.length > 0 && onUpdateParciales) {
      onUpdateParciales([...(parciales || []), ...createdParciales]);
      createdParciales.forEach(p => {
        saveDocToSupabase('parciales', p).catch(() => {});
      });
    }

    return { createdCount: createdParciales.length, totalLinkedParciales: totalLinked };
  };

  const handleOpenLinkModal = (st: User) => {
    setLinkingStudent(st);
    const semMatch = effectiveSemesters.find(s =>
      areSemestersEquivalent(s.id, st.semestre, effectiveSemesters)
    );
    let initialSemId = semMatch ? semMatch.id : (isBlankSemesterValue(st.semestre) ? '' : (st.semestre || ''));

    // For teachers, default to student's semester if it's in teacher's semesters, otherwise first teacher semester
    if (isTeacher) {
      const studentSemAllowed = initialSemId && assignableSemesters.some(s => areSemestersEquivalent(s.id, initialSemId, effectiveSemesters));
      if (!studentSemAllowed) {
        initialSemId = assignableSemesters[0]?.id || '';
      }
    }
    setSelectedSemesterId(initialSemId);

    // Sanitize current student's asignaturas to remove any phantom IDs
    const validSubIds = (st.asignaturas || []).filter(asgId =>
      asgId !== '1a098f29063_36705202' &&
      asgId !== '1a098f1b4d4_ae34adfd' &&
      asgId !== '1a098efffdd_ce06e4fb' &&
      effectiveSubjects.some(s => s.id === asgId || normalizeString(s.nombre) === normalizeString(asgId))
    ).map(asgId => {
      const match = effectiveSubjects.find(s => s.id === asgId || normalizeString(s.nombre) === normalizeString(asgId));
      return match ? match.id : asgId;
    });

    const scopedValidSubIds = isTeacher
      ? validSubIds.filter(id => teacherSubjectIds.has(id))
      : validSubIds;

    // If student has no selected subjects in scope yet and we have a semester, preselect assignable subjects of that semester
    if (scopedValidSubIds.length === 0 && initialSemId) {
      const semSubIds = assignableSubjects
        .filter(s => areSemestersEquivalent(s.semestre, initialSemId, effectiveSemesters))
        .map(s => s.id);
      setSelectedSubjectIds(semSubIds);
    } else {
      setSelectedSubjectIds(scopedValidSubIds);
    }

    setLinkSearchQuery('');
    setFilterBySemesterOnly(true);
    setIsLinkModalOpen(true);
  };

  const handleSemesterChange = (newSemId: string) => {
    setSelectedSemesterId(newSemId);
    if (newSemId) {
      const semesterSubIds = assignableSubjects
        .filter(s => areSemestersEquivalent(s.semestre, newSemId, effectiveSemesters))
        .map(s => s.id);

      if (selectedSubjectIds.length === 0 || isTeacher) {
        // Keep selected subjects that belong to this semester or preselect teacher's subjects for the chosen semester
        const existingInSem = selectedSubjectIds.filter(id => {
          const sub = assignableSubjects.find(s => s.id === id);
          return sub ? areSemestersEquivalent(sub.semestre, newSemId, effectiveSemesters) : false;
        });
        setSelectedSubjectIds(existingInSem.length > 0 ? existingInSem : semesterSubIds);
      }
      setFilterBySemesterOnly(true);
    }
  };

  const handleSaveLinkage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkingStudent) return;

    // Filter out any phantom IDs before saving and keep within allowed scope
    const cleanSelectedIds = selectedSubjectIds.filter(id =>
      id !== '1a098f29063_36705202' &&
      id !== '1a098f1b4d4_ae34adfd' &&
      id !== '1a098efffdd_ce06e4fb' &&
      assignableSubjects.some(s => s.id === id)
    );

    // For teachers, preserve subjects assigned by other teachers that belong to the selected semester
    const preservedOtherTeacherIds = isTeacher
      ? (linkingStudent.asignaturas || [])
          .map(asgId => {
            const match = effectiveSubjects.find(s => s.id === asgId || normalizeString(s.nombre) === normalizeString(asgId));
            return match ? match.id : asgId;
          })
          .filter(id => {
            if (teacherSubjectIds.has(id)) return false;
            const subObj = effectiveSubjects.find(s => s.id === id);
            if (!subObj) return false;
            if (selectedSemesterId && !isBlankSemesterValue(subObj.semestre)) {
              return areSemestersEquivalent(subObj.semestre, selectedSemesterId, effectiveSemesters);
            }
            return true;
          })
      : [];

    const finalSubjectIds = Array.from(new Set([...preservedOtherTeacherIds, ...cleanSelectedIds]));
    const { totalLinkedParciales } = ensureParcialesForSubjects(cleanSelectedIds, selectedSemesterId);

    let updatedStudent: User | null = null;
    const nextUsers = users.map(u => {
      if (u.id === linkingStudent.id) {
        updatedStudent = {
          ...u,
          semestre: selectedSemesterId || undefined,
          asignaturas: finalSubjectIds,
          actualizado: now()
        };
        return updatedStudent;
      }
      return u;
    });

    onUpdateUsers(nextUsers);
    if (updatedStudent) {
      saveDocToSupabase('users', updatedStudent).catch(() => {});
      try {
        const currentSaved = localStorage.getItem('instituto_currentUser');
        if (currentSaved) {
          const cu = JSON.parse(currentSaved);
          if (cu && cu.id === linkingStudent.id) {
            localStorage.setItem('instituto_currentUser', JSON.stringify(updatedStudent));
          }
        }
      } catch (err) {}
    }
    toast(
      `Se asignaron ${cleanSelectedIds.length} materia(s) a ${linkingStudent.nombre} (${totalLinkedParciales} parciales vinculados automáticamente).`,
      'success'
    );
    setIsLinkModalOpen(false);
    setLinkingStudent(null);
  };

  const handleToggleSubject = (subId: string) => {
    setSelectedSubjectIds(prev =>
      prev.includes(subId) ? prev.filter(id => id !== subId) : [...prev, subId]
    );
  };

  const handleSelectAllInSemester = (semesterId: string) => {
    if (!semesterId) return;
    const semesterSubIds = assignableSubjects
      .filter(s => areSemestersEquivalent(s.semestre, semesterId, effectiveSemesters))
      .map(s => s.id);
    setSelectedSubjectIds(prev => Array.from(new Set([...prev, ...semesterSubIds])));
  };

  const handleReplaceWithSemesterSubjects = (semesterId: string) => {
    if (!semesterId) return;
    const semesterSubIds = assignableSubjects
      .filter(s => areSemestersEquivalent(s.semestre, semesterId, effectiveSemesters))
      .map(s => s.id);
    setSelectedSubjectIds(semesterSubIds);
  };

  const handleClearSelectedSubjects = () => {
    setSelectedSubjectIds([]);
  };

  const handleOpenBulkAssignModal = () => {
    const initialSem = (semesterFilter !== 'todos' && semesterFilter !== 'sin_semestre' &&
      assignableSemesters.some(s => areSemestersEquivalent(s.id, semesterFilter, effectiveSemesters)))
      ? semesterFilter
      : (assignableSemesters[0]?.id || '');

    setBulkSemesterId(initialSem);
    const semSubs = initialSem
      ? assignableSubjects.filter(s => areSemestersEquivalent(s.semestre, initialSem, effectiveSemesters)).map(s => s.id)
      : [];
    setBulkSubjectIds(semSubs);

    const matchingStudents = users
      .filter(u => u.rol === 'estudiante' && initialSem && areSemestersEquivalent(u.semestre, initialSem, effectiveSemesters))
      .map(u => u.id);
    setBulkStudentIds(matchingStudents);
    setBulkIncludeNoSemester(true);
    setBulkStudentSearch('');
    setIsBulkAssignModalOpen(true);
  };

  const handleBulkSemesterChange = (newSemId: string) => {
    setBulkSemesterId(newSemId);
    const semSubs = newSemId
      ? assignableSubjects.filter(s => areSemestersEquivalent(s.semestre, newSemId, effectiveSemesters)).map(s => s.id)
      : [];
    setBulkSubjectIds(semSubs);
    const matchingStudents = users
      .filter(u => u.rol === 'estudiante' && newSemId && areSemestersEquivalent(u.semestre, newSemId, effectiveSemesters))
      .map(u => u.id);
    setBulkStudentIds(matchingStudents);
  };

  const handleSaveBulkAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkSemesterId) {
      toast('Selecciona un semestre para realizar la asignación.', 'warning');
      return;
    }
    if (bulkSubjectIds.length === 0) {
      toast('Selecciona al menos una materia del semestre para asignar.', 'warning');
      return;
    }
    if (bulkStudentIds.length === 0) {
      toast('Selecciona al menos un estudiante del listado.', 'warning');
      return;
    }

    setIsBulkSaving(true);
    try {
      const targetStudentSet = new Set(bulkStudentIds);
      const { totalLinkedParciales } = ensureParcialesForSubjects(bulkSubjectIds, bulkSemesterId);
      const changedUsers: User[] = [];

      const nextUsers = users.map(u => {
        if (u.rol !== 'estudiante' || !targetStudentSet.has(u.id)) return u;

        const existingCompatibleIds = (u.asignaturas || [])
          .map(asgId => {
            const match = effectiveSubjects.find(s => s.id === asgId || normalizeString(s.nombre) === normalizeString(asgId));
            return match ? match.id : asgId;
          })
          .filter(id => {
            const subObj = effectiveSubjects.find(s => s.id === id);
            if (!subObj) return false;
            if (!isBlankSemesterValue(subObj.semestre)) {
              return areSemestersEquivalent(subObj.semestre, bulkSemesterId, effectiveSemesters);
            }
            return true;
          });

        const mergedAsignaturas = Array.from(new Set([...existingCompatibleIds, ...bulkSubjectIds]));
        const updatedStudent: User = {
          ...u,
          semestre: bulkSemesterId,
          asignaturas: mergedAsignaturas,
          actualizado: now(),
        };
        changedUsers.push(updatedStudent);
        return updatedStudent;
      });

      onUpdateUsers(nextUsers);
      if (changedUsers.length > 0) {
        await uploadUsersBatchToSupabase(changedUsers).catch(() => {
          changedUsers.forEach(cu => saveDocToSupabase('users', cu).catch(() => {}));
        });
      }

      toast(
        `¡Listo! Se asignaron ${bulkSubjectIds.length} materia(s) (${totalLinkedParciales} parciales vinculados) a ${changedUsers.length} estudiante(s).`,
        'success'
      );
      setIsBulkAssignModalOpen(false);
    } finally {
      setIsBulkSaving(false);
    }
  };

  // Batch import modal states
  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [batchRawText, setBatchRawText] = useState('');

  // Items per page option
  const [itemsPerPage, setItemsPerPage] = useState<number | 'all'>(25);
  const [currentPage, setCurrentPage] = useState(1);

  const estudiantes = users.filter(u => u.rol === 'estudiante');

  const filteredEstudiantes = estudiantes.filter(e => {
    if (semesterFilter === 'sin_semestre') {
      if (!isBlankSemesterValue(e.semestre)) return false;
    } else if (semesterFilter !== 'todos') {
      if (!areSemestersEquivalent(e.semestre, semesterFilter, effectiveSemesters)) return false;
    }

    const q = query.toLowerCase().trim();
    if (!q) return true;
    return (
      e.nombre.toLowerCase().includes(q) || 
      e.email.toLowerCase().includes(q) ||
      (e.cedula && e.cedula.toLowerCase().includes(q)) ||
      (e.codigo && e.codigo.toLowerCase().includes(q))
    );
  });

  const activeItemsPerPage = itemsPerPage === 'all' ? (filteredEstudiantes.length || 1) : itemsPerPage;
  const totalPages = Math.ceil(filteredEstudiantes.length / activeItemsPerPage) || 1;
  const activePage = currentPage > totalPages ? totalPages : currentPage;

  const currentEstudiantes = filteredEstudiantes.slice((activePage - 1) * activeItemsPerPage, activePage * activeItemsPerPage);

  const [showEditPass, setShowEditPass] = useState(false);

  const copyStudentCredentials = (st: User) => {
    const currentPass = st.pass || st.codigo || '123456';
    const text = `🎓 CREDENCIALES DE ACCESO - SYNAPSIS PORTAL
Estudiante: ${st.nombre}
Correo institucional: ${st.email}
Código de estudiante: ${st.codigo || 'N/A'}
Cédula: ${st.cedula || 'N/A'}
Contraseña de acceso: ${currentPass}
Enlace del portal: ${window.location.origin}`;

    navigator.clipboard.writeText(text);
    toast(`¡Credenciales de ${st.nombre} copiadas al portapapeles! Contraseña: ${currentPass}`, 'success');
  };

  const handleOpenCreateModal = () => {
    setEditingId(null);
    setNombre('');
    setEmail('');
    setPass('');
    setShowEditPass(false);
    setCodigo(generateStudentCode(users));
    setCedula('');
    setCelular('');
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (st: User) => {
    setEditingId(st.id);
    setNombre(st.nombre);
    setEmail(st.email || '');
    setPass(st.pass || ''); // Load current password so admin sees what the student has!
    setShowEditPass(false);
    setCodigo(st.codigo || generateStudentCode(users));
    setCedula(st.cedula || '');
    setCelular(st.celular || '');
    setIsModalOpen(true);
  };

  const handleRegenerateStudentCode = () => {
    const newCode = generateStudentCode(users);
    setCodigo(newCode);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nombre.trim()) {
      toast('Suministra el nombre del estudiante', 'error');
      return;
    }

    const normText = (v?: string) => (v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    const normDigits = (v?: string) => (v || '').replace(/\D/g, '').trim();
    const targetNameNorm = normText(nombre);
    const targetCedulaNorm = normDigits(cedula);
    const typedEmail = email.trim().toLowerCase();

    const nextUsers = [...users];
    const finalCode = (codigo.trim() || generateStudentCode(users)).toUpperCase();

    if (editingId) {
      const idx = nextUsers.findIndex(u => u.id === editingId);
      if (idx > -1) {
        if (typedEmail && users.some(u => u.id !== editingId && (u.email || '').trim().toLowerCase() === typedEmail)) {
          toast('Este correo de estudiante ya se encuentra en uso', 'error');
          return;
        }
        if (targetCedulaNorm.length >= 4 && users.some(u => u.id !== editingId && normDigits(u.cedula) === targetCedulaNorm)) {
          toast('Esta cédula/documento ya pertenece a otro estudiante', 'error');
          return;
        }

        const finalEmail = typedEmail || nextUsers[idx].email;
        const updatedUser: User = {
          ...nextUsers[idx],
          nombre: nombre.trim(),
          email: finalEmail.toLowerCase(),
          codigo: finalCode,
          cedula: cedula.trim() || undefined,
          celular: celular.trim() || undefined,
          actualizado: new Date().toISOString(),
          ...(pass.trim() ? { pass: pass.trim() } : {}),
        };
        nextUsers[idx] = updatedUser;
        saveDocToSupabase('users', updatedUser).catch(err => {
          console.error('Error saving updated student to Supabase:', err);
        });
        onUpdateUsers(nextUsers);
        toast(`Ficha de ${updatedUser.nombre} actualizada y sincronizada en Supabase`, 'success');
      }
    } else {
      // Validación estricta antes de generar correo aleatorio o crear registro
      if (typedEmail && users.some(u => (u.email || '').trim().toLowerCase() === typedEmail)) {
        toast('Ya existe un estudiante registrado con ese correo electrónico', 'error');
        return;
      }
      if (targetCedulaNorm.length >= 4 && users.some(u => normDigits(u.cedula) === targetCedulaNorm)) {
        toast('Ya existe un estudiante registrado con ese número de cédula/documento', 'error');
        return;
      }
      if (users.some(u => normText(u.nombre) === targetNameNorm)) {
        toast('Ya existe un estudiante con este mismo nombre completo. Edita su ficha en lugar de duplicarlo.', 'error');
        return;
      }

      const remoteDup = await findExistingUserInSupabase({
        email: typedEmail || undefined,
        cedula: cedula.trim() || undefined,
        nombre: nombre.trim()
      });
      if (remoteDup) {
        const label = remoteDup.reason === 'email' ? 'correo' : remoteDup.reason === 'cedula' ? 'documento/cédula' : 'nombre completo';
        toast(`Ya existe en la nube un usuario con el mismo ${label}: "${remoteDup.user.nombre}".`, 'error');
        return;
      }

      let finalEmail = typedEmail;
      if (!finalEmail) {
        const cleanName = targetNameNorm.replace(/[^a-z0-9]/g, '.');
        const slug = cleanName.split('.').filter(Boolean).join('.');
        const randomNum = Math.floor(1000 + Math.random() * 9000);
        finalEmail = `${slug || 'estudiante'}.${randomNum}@instituto.edu.co`;
      }

      const newSt: User = {
        id: uid(),
        nombre: nombre.trim(),
        email: finalEmail.toLowerCase(),
        pass: pass.trim() || finalCode,
        codigo: finalCode,
        rol: 'estudiante',
        creado: now(),
        actualizado: now(),
        cedula: cedula.trim() || undefined,
        celular: celular.trim() || undefined,
      };

      saveDocToSupabase('users', newSt).catch(err => {
        console.error('Error saving new student to Supabase:', err);
      });
      onUpdateUsers([...nextUsers, newSt]);
      toast(`Estudiante registrado y sincronizado. Correo: ${finalEmail} | Código: ${finalCode}`, 'success');
    }

    setIsModalOpen(false);
  };

  const handleDelete = (id: string) => {
    const student = users.find(u => u.id === id);
    if (student && onSendToRecycle) {
      onSendToRecycle(student);
      return;
    }
    registerDeletedIdInSupabase(id, 'users').catch(() => {});
    const nextUsers = users.filter(u => u.id !== id);
    onUpdateUsers(nextUsers);
    toast('Estudiante desvinculado del sistema correctamente', 'success');
  };

  // Batch import processing
  const handleProcessBatchImport = (e: React.FormEvent) => {
    e.preventDefault();
    if (!batchRawText.trim()) {
      toast('Ingresa la lista de nombres para matricular en lote', 'error');
      return;
    }

    const lines = batchRawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) {
      toast('No se encontraron líneas válidas', 'error');
      return;
    }

    const normText = (v?: string) => (v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    const normDigits = (v?: string) => (v || '').replace(/\D/g, '').trim();

    const newUsersList: User[] = [];
    let addedCount = 0;
    let skippedCount = 0;
    const existingEmails = new Set(users.map(u => (u.email || '').trim().toLowerCase()).filter(Boolean));
    const existingCedulas = new Set(users.map(u => normDigits(u.cedula)).filter(c => c.length >= 4));
    const existingNames = new Set(users.map(u => normText(u.nombre)).filter(Boolean));

    lines.forEach((line) => {
      const parts = line.split(/[,;\t|]+/).map(p => p.trim());
      const studentName = parts[0];
      if (!studentName || studentName.length < 2) return;

      const customEmail = (parts[1] || '').trim().toLowerCase();
      const customCedula = (parts[2] || '').trim();
      const customCelular = (parts[3] || '').trim();
      const nameNorm = normText(studentName);
      const cedulaNorm = normDigits(customCedula);

      // Omitir duplicados reales en lugar de inventar correos aleatorios
      if (
        (customEmail && existingEmails.has(customEmail)) ||
        (cedulaNorm.length >= 4 && existingCedulas.has(cedulaNorm)) ||
        existingNames.has(nameNorm)
      ) {
        skippedCount++;
        return;
      }

      const cleanName = nameNorm.replace(/[^a-z0-9]/g, '.');
      const slug = cleanName.split('.').filter(Boolean).join('.');

      let finalEmail = customEmail;
      if (!finalEmail) {
        let rand = Math.floor(1000 + Math.random() * 9000);
        finalEmail = `${slug || 'estudiante'}.${rand}@instituto.edu.co`;
        while (existingEmails.has(finalEmail)) {
          rand = Math.floor(1000 + Math.random() * 9000);
          finalEmail = `${slug || 'estudiante'}.${rand}@instituto.edu.co`;
        }
      }
      existingEmails.add(finalEmail);
      if (cedulaNorm.length >= 4) existingCedulas.add(cedulaNorm);
      existingNames.add(nameNorm);

      const automaticCode = generateStudentCode([...users, ...newUsersList]);

      const newSt: User = {
        id: uid(),
        nombre: studentName.trim(),
        email: finalEmail,
        pass: automaticCode,
        codigo: automaticCode,
        rol: 'estudiante',
        creado: now(),
        actualizado: now(),
        cedula: customCedula || undefined,
        celular: customCelular || undefined,
      };

      saveDocToSupabase('users', newSt).catch(() => {});
      newUsersList.push(newSt);
      addedCount++;
    });

    if (addedCount > 0) {
      onUpdateUsers([...users, ...newUsersList]);
      const skipMsg = skippedCount > 0 ? ` (${skippedCount} omitidos por estar ya registrados)` : '';
      toast(`¡Éxito! Se matricularon ${addedCount} estudiantes correctamente${skipMsg}.`, 'success');
      setIsBatchModalOpen(false);
      setBatchRawText('');
    } else if (skippedCount > 0) {
      toast(`Todos los registros (${skippedCount}) ya existían en el sistema; no se crearon duplicados.`, 'info');
    } else {
      toast('No se pudieron agregar estudiantes. Revisa el formato de entrada.', 'warning');
    }
  };

  // Export backup JSON of students
  const handleExportBackup = () => {
    const jsonStr = JSON.stringify(estudiantes, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `respaldo_estudiantes_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Copia de seguridad descargada correctamente.', 'success');
  };

  // Import backup JSON
  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const imported = JSON.parse(event.target?.result as string);
        if (Array.isArray(imported) && imported.length > 0) {
          const existingMap = new Map<string, User>();
          users.forEach(u => existingMap.set(u.id, u));

          imported.forEach((st: User) => {
            if (st && st.nombre) {
              const stId = st.id || uid();
              const existing = existingMap.get(stId);
              const mergedSt: User = {
                ...existing,
                ...st,
                id: stId,
                rol: 'estudiante',
              };
              existingMap.set(stId, mergedSt);
              saveDocToSupabase('users', mergedSt).catch(() => {});
            }
          });

          onUpdateUsers(Array.from(existingMap.values()));
          toast(`Se han restaurado/importado ${imported.length} estudiantes correctamente.`, 'success');
        } else {
          toast('El archivo JSON no contiene un listado de estudiantes válido.', 'error');
        }
      } catch (err) {
        toast('Error al leer el archivo de copia de seguridad.', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const [isSyncingSupabase, setIsSyncingSupabase] = useState(false);

  // Sync active students to Supabase (NEVER re-inject backupAppState.users to avoid resurrecting deleted/duplicate records)
  const handleSyncAllStudents = async () => {
    try {
      setIsSyncingSupabase(true);
      const deletedIds = getDeletedIds();
      const activeUsers = (users || []).filter(u => u && u.id && !deletedIds.has(u.id));
      const syncedCount = await uploadUsersBatchToSupabase(activeUsers);
      toast(`¡Se sincronizaron ${syncedCount} usuarios activos en Supabase sin reintroducir duplicados!`, 'success');
    } catch (e) {
      console.error(e);
      toast('Error al sincronizar estudiantes con Supabase', 'error');
    } finally {
      setIsSyncingSupabase(false);
    }
  };

  return (
    <div className="page-estudiantes animate-fade-in pb-12">
      <div className="page-header flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div>
          <h2 className="page-title text-2xl font-bold tracking-tight text-slate-900" style={{ color: 'var(--gray-900)' }}>
            {isTeacher ? 'Estudiantes y Asignación de Materias' : 'Matrícula de Estudiantes'}
          </h2>
          <div className="page-sub text-sm font-medium mt-1 text-slate-500 font-sans">
            {isTeacher
              ? `Asigna tus materias (${teacherAssignedSubjects.length}) a estudiantes de tus semestres con vinculación automática de parciales`
              : `Gestiona la admisión, matrícula y consulta los historiales de notas correspondientes (${estudiantes.length} registrados)`}
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {assignableSubjects.length > 0 && (
            <button
              type="button"
              onClick={handleOpenBulkAssignModal}
              className="btn flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-violet-800 bg-violet-50 hover:bg-violet-100 font-bold border border-violet-200 transition-all cursor-pointer text-xs shadow-xs"
              title="Asignar tus materias a varios estudiantes de un semestre a la vez"
            >
              <Layers className="w-4 h-4 text-violet-600" />
              <span>Asignación Masiva por Semestre</span>
            </button>
          )}

          {!isTeacher && (
            <>
              <button
                type="button"
                onClick={handleSyncAllStudents}
                disabled={isSyncingSupabase}
                className="btn flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-emerald-700 bg-emerald-50 hover:bg-emerald-100 font-bold border border-emerald-200 transition-all cursor-pointer text-xs disabled:opacity-50"
                title="Sincronizar y subir todos los estudiantes a Supabase (PostgreSQL)"
              >
                <Sparkles className={`w-4 h-4 text-emerald-600 ${isSyncingSupabase ? 'animate-spin' : ''}`} />
                <span>{isSyncingSupabase ? 'Sincronizando...' : 'Subir a BD'}</span>
              </button>

              {onDeduplicateStudents && (
                <button
                  type="button"
                  onClick={onDeduplicateStudents}
                  className="btn flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-amber-800 bg-amber-50 hover:bg-amber-100 font-bold border border-amber-200 transition-all cursor-pointer text-xs shadow-xs"
                  title="Detectar y unificar estudiantes repetidos enviando duplicados a la papelera sin perder historial"
                >
                  <RefreshCw className="w-4 h-4 text-amber-600" />
                  <span>Deduplicar Estudiantes</span>
                </button>
              )}

              <button
                onClick={() => setIsBatchModalOpen(true)}
                className="btn flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-slate-700 bg-slate-100 hover:bg-slate-200 font-bold border border-slate-200 transition-all cursor-pointer text-xs"
                title="Ingresa múltiples nombres a la vez"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <span>Carga Masiva</span>
              </button>

              <button
                onClick={handleExportBackup}
                className="btn flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-slate-700 bg-white hover:bg-slate-50 font-bold border border-slate-200 transition-all cursor-pointer text-xs"
                title="Descargar copia de seguridad en JSON"
              >
                <Download className="w-4 h-4 text-indigo-600" />
                <span>Exportar Copia</span>
              </button>

              <label
                className="btn flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-slate-700 bg-white hover:bg-slate-50 font-bold border border-slate-200 transition-all cursor-pointer text-xs"
                title="Restaurar lista desde archivo JSON"
              >
                <Upload className="w-4 h-4 text-violet-600" />
                <span>Restaurar Copia</span>
                <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
              </label>

              <button
                onClick={handleOpenCreateModal}
                className="btn btn-primary flex items-center gap-1.5 px-4.5 py-2 rounded-xl text-white font-semibold shadow hover:scale-[1.02] transition-transform cursor-pointer shrink-0 text-xs sm:text-sm"
                style={{ backgroundColor: 'var(--primary)' }}
              >
                <Plus className="w-4 h-4" />
                <span>Matricular estudiante</span>
              </button>
            </>
          )}
        </div>
      </div>

      {isTeacher && (
        <div className={`mb-5 p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          teacherAssignedSubjects.length > 0
            ? 'bg-indigo-50/70 border-indigo-200'
            : 'bg-amber-50 border-amber-200'
        }`}>
          <div className="flex items-start gap-3">
            <span className={`p-2 rounded-xl shrink-0 ${
              teacherAssignedSubjects.length > 0 ? 'bg-indigo-600 text-white' : 'bg-amber-500 text-white'
            }`}>
              <GraduationCap className="w-5 h-5" />
            </span>
            <div>
              <p className="text-xs font-extrabold text-slate-900">
                {teacherAssignedSubjects.length > 0
                  ? `Panel Docente: ${teacherAssignedSubjects.length} materia(s) asignadas en ${assignableSemesters.length} semestre(s)`
                  : 'Aún no tienes materias asignadas'}
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                {teacherAssignedSubjects.length > 0
                  ? 'Puedes asignar tus materias directamente a los estudiantes de tus semestres (individualmente o por semestre). Los parciales y exámenes de cada materia se vinculan automáticamente.'
                  : 'Solicita al administrador que te asigne tus materias en el módulo de Asignaturas para poder matricular estudiantes en ellas.'}
              </p>
              {assignableSemesters.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  <button
                    type="button"
                    onClick={() => { setSemesterFilter('todos'); setCurrentPage(1); }}
                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border transition cursor-pointer ${
                      semesterFilter === 'todos'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'
                    }`}
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    onClick={() => { setSemesterFilter('sin_semestre'); setCurrentPage(1); }}
                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border transition cursor-pointer ${
                      semesterFilter === 'sin_semestre'
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-white text-amber-800 border-amber-200 hover:bg-amber-50'
                    }`}
                  >
                    Sin semestre (Nuevos)
                  </button>
                  {assignableSemesters.map(sem => {
                    const activeChip = semesterFilter === sem.id;
                    return (
                      <button
                        key={sem.id}
                        type="button"
                        onClick={() => { setSemesterFilter(sem.id); setCurrentPage(1); }}
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border transition cursor-pointer ${
                          activeChip
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
                        }`}
                      >
                        {sem.nombre}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* FILTER CONTROLS */}
      <div className="filter-tools flex flex-col sm:flex-row gap-3.5 mb-5 items-center justify-between">
        <div className="flex flex-col sm:flex-row gap-2.5 w-full sm:w-auto flex-1">
          <div className="relative w-full sm:max-w-xs">
            <Search className="absolute left-2.5 top-2.5 w-4.5 h-4.5 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar por nombre, correo o cédula..."
              value={query}
              onChange={e => { setQuery(e.target.value); setCurrentPage(1); }}
              className="w-full pl-9 p-2.5 text-xs font-semibold rounded-xl border border-slate-200 outline-none focus:border-indigo-550 bg-white"
            />
          </div>
          <select
            value={semesterFilter}
            onChange={e => { setSemesterFilter(e.target.value); setCurrentPage(1); }}
            className="p-2.5 text-xs font-bold border border-slate-200 rounded-xl bg-white outline-none focus:border-indigo-500 text-slate-700 cursor-pointer"
          >
            <option value="todos">Todos los semestres</option>
            <option value="sin_semestre">Sin semestre asignado</option>
            {effectiveSemesters.map(sem => (
              <option key={sem.id} value={sem.id}>
                {sem.nombre}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <span>Mostrar:</span>
            <select
              value={itemsPerPage}
              onChange={e => setItemsPerPage(e.target.value === 'all' ? 'all' : Number(e.target.value))}
              className="p-1.5 text-xs font-bold border border-slate-200 rounded-lg bg-white outline-none focus:border-indigo-500"
            >
              <option value={10}>10 por pág.</option>
              <option value={25}>25 por pág.</option>
              <option value={50}>50 por pág.</option>
              <option value={100}>100 por pág.</option>
              <option value="all">TODOS ({filteredEstudiantes.length})</option>
            </select>
          </div>
          <span className="text-slate-500 text-xs font-bold font-mono bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200">
            Total: {filteredEstudiantes.length} estudiantes
          </span>
        </div>
      </div>

      <div className="card bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden theme-bg-surface theme-border">
        {filteredEstudiantes.length === 0 ? (
          <div className="empty py-12 text-center text-slate-500 flex flex-col items-center">
            <Users className="w-12 h-12 text-slate-300 mb-3" />
            <h4 className="font-bold text-slate-755">No hay estudiantes admitidos</h4>
            <p className="text-xs text-slate-450 mt-1">Matricula alumnos utilizando el botón de la parte superior</p>
          </div>
        ) : (
          <div className="overflow-x-auto w-full">
            <table className="w-full text-left text-sm text-slate-600">
              <thead>
                <tr className="bg-slate-50 text-slate-400 font-medium text-xs uppercase tracking-wider theme-bg-surface border-b border-slate-200">
                  <th className="py-3 px-4">Estudiante</th>
                  <th className="py-3 px-4">Cédula</th>
                  <th className="py-3 px-4">Celular</th>
                  <th className="py-3 px-4">Código único</th>
                  <th className="py-3 px-4">Correo</th>
                  <th className="py-3 px-4">Semestre / Materias</th>
                  <th className="py-3 px-4">Fecha Matrícula</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {currentEstudiantes.map(st => (
                  <tr key={st.id} className="hover:bg-slate-50/50">
                    <td className="py-4 px-4">
                      <div className="flex items-center gap-2.5">
                        <div 
                          className="w-8 h-8 rounded-full flex items-center justify-center font-bold text-white shadow-sm shrink-0"
                          style={{ backgroundColor: avatarColor(st.nombre) }}
                        >
                          {avatarLetter(st.nombre)}
                        </div>
                        <span className="text-slate-900 font-extrabold" style={{ color: 'var(--gray-900)' }}>
                          {st.nombre}
                        </span>
                      </div>
                    </td>
                    <td className="py-4 px-4 text-xs font-semibold text-slate-500">
                      {st.cedula || <span className="text-slate-350 italic text-[11px] font-normal">No registrada</span>}
                    </td>
                    <td className="py-4 px-4 text-xs font-semibold text-slate-500">
                      {st.celular || <span className="text-slate-350 italic text-[11px] font-normal">No registrado</span>}
                    </td>
                    <td className="py-4 px-4">
                      <span className="font-mono text-xs font-extrabold text-indigo-700 bg-indigo-50/50 px-2 py-1 rounded border border-indigo-100">
                        {st.codigo || st.id.substring(0,4).toUpperCase()}
                      </span>
                    </td>
                    <td className="py-4 px-4 text-xs font-mono text-slate-600 lowercase whitespace-nowrap overflow-hidden text-ellipsis max-w-xs email-display" title={st.email.toLowerCase()}>{st.email.toLowerCase()}</td>
                    <td className="py-4 px-4">
                      <div className="flex flex-col gap-1 max-w-[260px]">
                        <span className="text-xs font-bold text-violet-700 bg-violet-50/50 px-2 py-0.5 rounded border border-violet-100 max-w-max">
                          {effectiveSemesters.find(s => s.id === st.semestre)?.nombre || st.semestre || 'Sin semestre'}
                        </span>
                        {st.asignaturas && st.asignaturas.length > 0 ? (
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            {st.asignaturas.map(asgId => {
                              const sObj = effectiveSubjects.find(s => s.id === asgId || (s.nombre || '').toLowerCase().trim() === asgId.toLowerCase().trim());
                              const sName = sObj ? sObj.nombre : asgId;
                              return (
                                <span 
                                  key={asgId} 
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md truncate max-w-full"
                                  title={`${sName} ${sObj?.codigo ? `(${sObj.codigo})` : ''}`}
                                >
                                  <BookOpen className="w-3 h-3 text-indigo-500 shrink-0" />
                                  <span className="truncate">{sName}</span>
                                </span>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 font-medium">Ninguna materia asignada</span>
                        )}
                      </div>
                    </td>
                    <td className="py-4 px-4 text-xs text-slate-400">{fmtDate(st.creado)}</td>
                    <td className="py-4 px-4 text-right">
                      <div className="inline-flex gap-1.5 items-center justify-end">
                        {!isTeacher && (
                          <>
                            <button
                              type="button"
                              onClick={() => copyStudentCredentials(st)}
                              className="btn text-xs px-2.5 py-1.5 rounded-lg border border-cyan-200 bg-cyan-50 hover:bg-cyan-100 text-cyan-900 flex items-center gap-1 cursor-pointer font-bold shrink-0 shadow-2xs"
                              title="Copiar correo, código y contraseña para enviar al estudiante"
                            >
                              <KeyRound className="w-3.5 h-3.5 text-cyan-600" />
                              <span>Credenciales</span>
                            </button>
                            <button
                              onClick={() => handleOpenPermModal(st)}
                              className="btn text-xs px-2.5 py-1.5 rounded border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 flex items-center gap-1 cursor-pointer font-bold shrink-0 shadow-xs"
                              title="Configurar categorías y permisos de acceso para este estudiante"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
                              <span>Permisos</span>
                            </button>
                          </>
                        )}
                        <button
                          onClick={() => handleOpenLinkModal(st)}
                          disabled={isTeacher && assignableSubjects.length === 0}
                          className="btn text-xs px-2.5 py-1.5 rounded border border-violet-205 bg-violet-50 hover:bg-violet-100 text-violet-700 flex items-center gap-1 cursor-pointer font-bold shrink-0 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
                          title={isTeacher ? 'Asignar mis materias a este estudiante' : 'Asignar semestre y materias'}
                        >
                          <GraduationCap className="w-3.5 h-3.5 text-violet-600" />
                          <span>Asignar</span>
                        </button>
                        <button
                          onClick={() => onNavigateToHistory(st.id)}
                          className="btn text-xs px-2.5 py-1.5 rounded border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 flex items-center gap-1 cursor-pointer shrink-0"
                          title="Explorar notas e historial de exámenes"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>Historial</span>
                        </button>
                        {!isTeacher && (
                          <>
                            <button
                              onClick={() => handleOpenEditModal(st)}
                              className="p-1 rounded border border-slate-200 hover:bg-slate-100 text-slate-500 cursor-pointer"
                              title="Editar estudiante"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            {confirmDeleteId === st.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => {
                                    handleDelete(st.id);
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
                                onClick={() => setConfirmDeleteId(st.id)}
                                className="p-1 rounded border border-rose-225 bg-rose-50 text-rose-600 hover:bg-rose-100 cursor-pointer"
                                title="Eliminar estudiante"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {itemsPerPage !== 'all' && totalPages > 1 && (
              <div className="px-4 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between flex-wrap gap-3 theme-bg-surface">
                <div className="text-xs text-slate-500 select-none">
                  Mostrando <span className="font-semibold" style={{ color: 'var(--gray-900)' }}>{((activePage - 1) * activeItemsPerPage) + 1}</span> a{' '}
                  <span className="font-semibold" style={{ color: 'var(--gray-900)' }}>
                    {Math.min(activePage * activeItemsPerPage, filteredEstudiantes.length)}
                  </span>{' '}
                  de <span className="font-semibold" style={{ color: 'var(--gray-900)' }}>{filteredEstudiantes.length}</span> estudiantes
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

      {/* STUDENT REGISTRATION DIALOG */}
      {isModalOpen && (
        <div className="modal-overlay fixed inset-0 bg-black/45 flex items-center justify-center z-[200] p-4 text-left">
          <div className="modal bg-white rounded-2xl shadow-xl w-full max-w-sm theme-bg-surface">
            <div className="modal-header border-b border-slate-100 p-4.5 flex items-center justify-between sticky top-0 bg-white z-10">
              <h3 className="modal-title font-bold text-slate-900 border-none">
                {editingId ? 'Editar matrícula' : 'Matricular nuevo alumno'}
              </h3>
              <button onClick={() => setIsModalOpen(false)} className="modal-close hover:bg-slate-100 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-705 transition">✕</button>
            </div>

            <form onSubmit={handleSubmit} className="modal-body p-5 space-y-4">
              <div className="form-group flex flex-col">
                <label className="form-label text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Nombre Completo <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  required
                  value={nombre}
                  onChange={e => setNombre(e.target.value)}
                  placeholder="Tu nombre completo académico"
                  className="form-control w-full p-2.5 border rounded-xl text-sm focus:outline-indigo-650 bg-white"
                />
              </div>

              <div className="form-group flex flex-col">
                <label className="form-label text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Cédula de Ciudadanía</label>
                <input
                  type="text"
                  value={cedula}
                  onChange={e => setCedula(e.target.value)}
                  placeholder="Número de documento de identidad"
                  className="form-control w-full p-2.5 border rounded-xl text-sm focus:outline-indigo-650 bg-white"
                />
              </div>

              <div className="form-group flex flex-col">
                <label className="form-label text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Celular</label>
                <input
                  type="text"
                  value={celular}
                  onChange={e => setCelular(e.target.value)}
                  placeholder="Número de teléfono celular"
                  className="form-control w-full p-2.5 border rounded-xl text-sm focus:outline-indigo-650 bg-white"
                />
              </div>

              <div className="form-group flex flex-col">
                <label className="form-label text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Correo electrónico</label>
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="Opcional (se autogenerará si está vacío)"
                  className="form-control w-full p-2.5 border rounded-xl text-sm focus:outline-indigo-650 bg-white"
                />
              </div>

              <div className="form-group col-span-2">
                <div className="flex items-center justify-between mb-1">
                  <label className="form-label text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                    Código de estudiante <span className="text-indigo-600 font-semibold font-mono">(Automático)</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleRegenerateStudentCode}
                    className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer transition"
                    title="Generar otro código aleatorio"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Regenerar</span>
                  </button>
                </div>
                <div className="relative">
                  <input
                    type="text"
                    value={codigo}
                    onChange={e => setCodigo(e.target.value.toUpperCase())}
                    placeholder="Ej / X9B2"
                    maxLength={10}
                    className="form-control w-full p-2.5 border rounded-xl text-sm focus:outline-indigo-650 bg-slate-50 font-mono font-bold text-indigo-900 uppercase tracking-widest"
                  />
                  <span className="absolute right-3 top-3 pointer-events-none">
                    <Sparkles className="w-4 h-4 text-indigo-400" />
                  </span>
                </div>
                <p className="text-[10px] text-slate-400 mt-1 font-medium">
                  Código de 4 caracteres generado automáticamente para identificar al estudiante y acceder al sistema.
                </p>
              </div>

              {editingId ? (
                <div className="form-group flex flex-col">
                  <div className="flex items-center justify-between mb-1">
                    <label className="form-label text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                      Contraseña de acceso del estudiante
                    </label>
                    <button
                      type="button"
                      onClick={() => setPass('Est' + Math.floor(1000 + Math.random() * 9000))}
                      className="text-[11px] text-indigo-600 hover:text-indigo-800 font-bold cursor-pointer"
                    >
                      Generar aleatoria
                    </button>
                  </div>
                  <div className="relative flex items-center">
                    <input
                      type={showEditPass ? "text" : "password"}
                      value={pass}
                      onChange={e => setPass(e.target.value)}
                      placeholder="Escribe la nueva contraseña"
                      className="form-control w-full p-2.5 pr-10 border rounded-xl text-sm focus:outline-indigo-600 bg-white font-medium"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEditPass(!showEditPass)}
                      className="absolute right-2.5 text-slate-400 hover:text-slate-600 transition p-1 cursor-pointer"
                      title={showEditPass ? "Ocultar" : "Mostrar"}
                    >
                      {showEditPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1 font-medium">
                    Puedes ver la contraseña para enviársela al estudiante o definir una nueva. Se sincronizará inmediatamente en la nube.
                  </p>
                </div>
              ) : null}

              <div className="modal-footer border-t border-slate-100 flex justify-end gap-2.5 pt-4 mt-6 bg-slate-50 rounded-b-2xl -mx-5 -mb-5 p-4">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="btn btn-secondary px-4 py-2 border rounded-xl hover:bg-slate-100 text-slate-705 bg-white cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary px-4.5 py-2 text-white font-bold rounded-xl cursor-pointer"
                  style={{ backgroundColor: 'var(--primary)' }}
                >
                  {editingId ? 'Guardar cambios' : 'Matricular alumno'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* VINCULACIÓN ACADÉMICA (ASIGNATURAS Y SEMESTRE) */}
      {isLinkModalOpen && linkingStudent && (
        <div className="modal-overlay fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[200] p-4 text-left animate-fade-in">
          <div className="modal bg-white rounded-3xl shadow-2xl w-full max-w-xl theme-bg-surface overflow-hidden max-h-[92vh] flex flex-col">
            <div className="modal-header border-b border-slate-100 p-5 flex items-center justify-between bg-slate-50 shrink-0">
              <div className="flex items-center gap-3">
                <div 
                  className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-white shadow-sm shrink-0"
                  style={{ backgroundColor: avatarColor(linkingStudent.nombre) }}
                >
                  {avatarLetter(linkingStudent.nombre)}
                </div>
                <div>
                  <h3 className="modal-title font-extrabold text-slate-900 text-base md:text-lg leading-tight">
                    Asignación Académica
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    Estudiante: <strong className="text-slate-800">{linkingStudent.nombre}</strong> {linkingStudent.codigo ? `(${linkingStudent.codigo})` : ''}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => {
                  setIsLinkModalOpen(false);
                  setLinkingStudent(null);
                }} 
                className="modal-close bg-white border border-slate-200 hover:bg-slate-100 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveLinkage} className="modal-body p-5 md:p-6 space-y-4 overflow-y-auto flex-1 font-sans">
              {/* Semester Selection */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-1">
                  <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <GraduationCap className="w-4 h-4 text-indigo-600" />
                    <span>{isTeacher ? 'Tus Semestres Asignados' : 'Ciclo o Semestre Académico'} <span className="text-red-500">*</span></span>
                  </label>
                  {selectedSemesterId && (
                    <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                      Semestre seleccionado
                    </span>
                  )}
                </div>
                <select
                  required
                  value={selectedSemesterId}
                  onChange={e => handleSemesterChange(e.target.value)}
                  className="form-control w-full p-2.5 border border-slate-300 rounded-xl text-xs sm:text-sm focus:outline-indigo-500 bg-white font-semibold text-slate-800"
                >
                  <option value="">Selecciona un semestre o período académico...</option>
                  {assignableSemesters.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.nombre} {s.nivel ? `— ${s.nivel}` : ''} {s.estado === 'activo' ? '(Activo)' : ''}
                    </option>
                  ))}
                </select>

                {isTeacher && linkingStudent.semestre && selectedSemesterId && !areSemestersEquivalent(linkingStudent.semestre, selectedSemesterId, effectiveSemesters) && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                    <span>
                      El estudiante figura actualmente en <strong>{effectiveSemesters.find(s => areSemestersEquivalent(s.id, linkingStudent.semestre, effectiveSemesters))?.nombre || linkingStudent.semestre}</strong>. Al guardar, se matriculará en el semestre seleccionado con tus materias.
                    </span>
                  </p>
                )}

                {selectedSemesterId && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleReplaceWithSemesterSubjects(selectedSemesterId)}
                      className="text-xs px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-700 cursor-pointer shadow-xs transition"
                    >
                      ✓ Asignar {isTeacher ? 'mis ' : ''}materias de este semestre
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectAllInSemester(selectedSemesterId)}
                      className="text-xs px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold hover:bg-indigo-100 cursor-pointer transition"
                    >
                      + Sumar al listado
                    </button>
                  </div>
                )}
              </div>

              {/* Selected subjects chips preview */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-indigo-600" />
                    <span>{isTeacher ? 'Tus Materias Seleccionadas' : 'Materias Seleccionadas'} ({selectedSubjectIds.length})</span>
                  </span>
                  {selectedSubjectIds.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearSelectedSubjects}
                      className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                    >
                      Limpiar todas
                    </button>
                  )}
                </div>

                {selectedSubjectIds.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 p-2 bg-indigo-50/40 border border-indigo-100 rounded-xl max-h-24 overflow-y-auto">
                    {selectedSubjectIds.map(subId => {
                      const sObj = effectiveSubjects.find(s => s.id === subId);
                      const sName = sObj ? sObj.nombre : subId;
                      return (
                        <span 
                          key={subId}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-800 bg-white border border-indigo-200 px-2 py-0.5 rounded-lg shadow-xs"
                        >
                          <span className="truncate max-w-[180px]">{sName}</span>
                          <button
                            type="button"
                            onClick={() => handleToggleSubject(subId)}
                            className="text-indigo-400 hover:text-rose-600 ml-0.5 cursor-pointer font-bold"
                            title="Quitar esta materia"
                          >
                            ×
                          </button>
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-amber-600 bg-amber-50 p-2 rounded-lg border border-amber-200 font-medium">
                    ⚠️ Ninguna materia seleccionada. El estudiante no podrá ver evaluaciones de {isTeacher ? 'tus asignaturas' : 'este curso'} hasta que tenga materias asignadas.
                  </p>
                )}

                {isTeacher && (() => {
                  const otherSubjects = (linkingStudent.asignaturas || [])
                    .map(asgId => effectiveSubjects.find(s => s.id === asgId || normalizeString(s.nombre) === normalizeString(asgId)))
                    .filter((s): s is Subject => Boolean(s && !teacherSubjectIds.has(s.id) && (!selectedSemesterId || isBlankSemesterValue(s.semestre) || areSemestersEquivalent(s.semestre, selectedSemesterId, effectiveSemesters))));
                  if (otherSubjects.length === 0) return null;
                  return (
                    <div className="p-2 bg-slate-50 border border-slate-200 rounded-xl">
                      <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                        Otras materias ya inscritas (se conservan intactas):
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {otherSubjects.map(os => (
                          <span key={os.id} className="text-[10px] font-semibold text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-md">
                            {os.nombre}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* View filter tabs & search */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setFilterBySemesterOnly(true)}
                      className={`px-3 py-1 rounded-md transition cursor-pointer ${
                        filterBySemesterOnly 
                          ? 'bg-white text-indigo-700 shadow-xs font-bold' 
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Materias del semestre
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterBySemesterOnly(false)}
                      className={`px-3 py-1 rounded-md transition cursor-pointer ${
                        !filterBySemesterOnly 
                          ? 'bg-white text-indigo-700 shadow-xs font-bold' 
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {isTeacher ? `Todas mis materias (${assignableSubjects.length})` : `Todas las materias (${assignableSubjects.length})`}
                    </button>
                  </div>

                  <div className="relative flex-1 min-w-[160px]">
                    <input
                      type="text"
                      placeholder="Buscar por nombre o código..."
                      value={linkSearchQuery}
                      onChange={e => setLinkSearchQuery(e.target.value)}
                      className="w-full text-xs p-1.5 pl-7 border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-indigo-500"
                    />
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-2" />
                  </div>
                </div>

                {/* Subject checklist */}
                <div className="border border-slate-200 rounded-2xl max-h-56 overflow-y-auto divide-y divide-slate-100 bg-white p-1">
                  {assignableSubjects
                    .filter(sub => {
                      const q = linkSearchQuery.toLowerCase().trim();
                      const nameMatch = !q || sub.nombre.toLowerCase().includes(q) || (sub.codigo || '').toLowerCase().includes(q);
                      if (!nameMatch) return false;

                      if (filterBySemesterOnly && selectedSemesterId) {
                        return areSemestersEquivalent(sub.semestre, selectedSemesterId, effectiveSemesters);
                      }
                      return true;
                    })
                    .map(sub => {
                      const isChecked = selectedSubjectIds.includes(sub.id);
                      const subParcialesCount = getParcialesForSubject(sub.id).length;
                      const subExamsCount = getActiveExamsForSubject(sub.id).length;
                      return (
                        <label 
                          key={sub.id} 
                          className={`flex items-center gap-3 p-2.5 rounded-xl text-xs sm:text-sm cursor-pointer hover:bg-slate-50 transition ${
                            isChecked ? 'bg-indigo-50/60 border border-indigo-200' : 'border border-transparent'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleSubject(sub.id)}
                            className="w-4 h-4 rounded text-indigo-600 border-slate-300 focus:ring-indigo-500 cursor-pointer shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            <p className="font-bold text-slate-900 text-xs sm:text-sm truncate">{sub.nombre}</p>
                            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                              {sub.codigo && (
                                <span className="font-mono text-[9px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.2 rounded border border-indigo-150 uppercase">
                                  {sub.codigo}
                                </span>
                              )}
                              {sub.semestre && (
                                <span className="text-[10px] text-slate-500 font-medium">
                                  {sub.semestre}
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1 text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                                <Milestone className="w-2.5 h-2.5" />
                                {subParcialesCount > 0 ? `${subParcialesCount} parcial(es) vinculados` : 'Auto-creará 2 parciales'}
                              </span>
                              {subExamsCount > 0 && (
                                <span className="text-[9px] font-bold text-sky-700 bg-sky-50 px-1.5 py-0.2 rounded border border-sky-200">
                                  {subExamsCount} examen(es) act.
                                </span>
                              )}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                </div>
              </div>

              <div className="modal-footer border-t border-slate-100 flex items-center justify-between pt-3 mt-4 bg-slate-50 rounded-b-3xl -mx-5 -mb-5 md:-mx-6 md:-mb-6 p-4">
                <span className="text-xs text-slate-500 font-medium">
                  {selectedSubjectIds.length} materias seleccionadas · parciales automáticos
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsLinkModalOpen(false);
                      setLinkingStudent(null);
                    }}
                    className="btn px-4 py-2 border rounded-xl hover:bg-slate-100 text-slate-600 bg-white cursor-pointer text-xs font-bold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="btn px-5 py-2 text-white font-bold rounded-xl cursor-pointer text-xs shadow-sm"
                    style={{ backgroundColor: 'var(--primary)' }}
                  >
                    Guardar Asignación
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ASIGNACIÓN MASIVA POR SEMESTRE (DOCENTE / ADMIN) */}
      {isBulkAssignModalOpen && (
        <div className="modal-overlay fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[200] p-4 text-left animate-fade-in">
          <div className="modal bg-white rounded-3xl shadow-2xl w-full max-w-2xl theme-bg-surface overflow-hidden max-h-[92vh] flex flex-col">
            <div className="modal-header border-b border-slate-100 p-5 flex items-center justify-between bg-slate-50 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-violet-600 text-white flex items-center justify-center shadow-sm shrink-0">
                  <Layers className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="modal-title font-extrabold text-slate-900 text-base md:text-lg leading-tight">
                    Asignación Masiva por Semestre
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    Asigna tus materias a múltiples estudiantes de un semestre y vincula automáticamente sus parciales
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsBulkAssignModalOpen(false)}
                className="modal-close bg-white border border-slate-200 hover:bg-slate-100 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveBulkAssignment} className="modal-body p-5 md:p-6 space-y-4 overflow-y-auto flex-1 font-sans">
              {/* Step 1: Select semester */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                  <GraduationCap className="w-4 h-4 text-indigo-600" />
                  <span>1. Semestre a asignar <span className="text-red-500">*</span></span>
                </label>
                <select
                  required
                  value={bulkSemesterId}
                  onChange={e => handleBulkSemesterChange(e.target.value)}
                  className="form-control w-full p-2.5 border border-slate-300 rounded-xl text-xs sm:text-sm focus:outline-indigo-500 bg-white font-semibold text-slate-800"
                >
                  <option value="">Selecciona uno de tus semestres asignados...</option>
                  {assignableSemesters.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.nombre} {s.nivel ? `— ${s.nivel}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Step 2: Subjects in that semester */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-indigo-600" />
                    <span>2. Materias a vincular ({bulkSubjectIds.length})</span>
                  </span>
                  {bulkSemesterId && (
                    <button
                      type="button"
                      onClick={() => {
                        const allSemSubIds = assignableSubjects
                          .filter(s => areSemestersEquivalent(s.semestre, bulkSemesterId, effectiveSemesters))
                          .map(s => s.id);
                        setBulkSubjectIds(bulkSubjectIds.length === allSemSubIds.length ? [] : allSemSubIds);
                      }}
                      className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer"
                    >
                      Alternar todas
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto p-1">
                  {assignableSubjects
                    .filter(s => !bulkSemesterId || areSemestersEquivalent(s.semestre, bulkSemesterId, effectiveSemesters))
                    .map(sub => {
                      const checked = bulkSubjectIds.includes(sub.id);
                      const parcCount = getParcialesForSubject(sub.id).length;
                      return (
                        <label
                          key={sub.id}
                          className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition text-xs ${
                            checked ? 'bg-indigo-50/70 border-indigo-300' : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setBulkSubjectIds(prev => prev.includes(sub.id) ? prev.filter(id => id !== sub.id) : [...prev, sub.id])}
                            className="w-4 h-4 rounded text-indigo-600 mt-0.5 shrink-0 cursor-pointer"
                          />
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 truncate">{sub.nombre}</p>
                            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                              {sub.codigo && <span className="font-mono text-[9px] text-indigo-700 bg-indigo-50 px-1 rounded">{sub.codigo}</span>}
                              <span className="text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1.5 rounded border border-emerald-200">
                                {parcCount > 0 ? `${parcCount} parciales` : 'Auto-crea 2 parciales'}
                              </span>
                            </div>
                          </div>
                        </label>
                      );
                    })}
                </div>
              </div>

              {/* Step 3: Students checklist */}
              {(() => {
                const candidateStudents = estudiantes.filter(st => {
                  const matchesSem = bulkSemesterId && areSemestersEquivalent(st.semestre, bulkSemesterId, effectiveSemesters);
                  const isNoSem = isBlankSemesterValue(st.semestre);
                  if (!matchesSem && !(bulkIncludeNoSemester && isNoSem)) return false;
                  const q = bulkStudentSearch.toLowerCase().trim();
                  if (!q) return true;
                  return st.nombre.toLowerCase().includes(q) || st.email.toLowerCase().includes(q) || (st.codigo || '').toLowerCase().includes(q);
                });

                return (
                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-emerald-600" />
                        <span>3. Estudiantes seleccionados ({bulkStudentIds.length} de {candidateStudents.length})</span>
                      </span>
                      <div className="flex items-center gap-3">
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={bulkIncludeNoSemester}
                            onChange={e => setBulkIncludeNoSemester(e.target.checked)}
                            className="w-3.5 h-3.5 rounded text-indigo-600 cursor-pointer"
                          />
                          <span>Incluir nuevos sin semestre</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const visibleIds = candidateStudents.map(c => c.id);
                            const allSelected = visibleIds.length > 0 && visibleIds.every(id => bulkStudentIds.includes(id));
                            setBulkStudentIds(allSelected ? [] : visibleIds);
                          }}
                          className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer"
                        >
                          Seleccionar visibles
                        </button>
                      </div>
                    </div>

                    <div className="relative">
                      <input
                        type="text"
                        placeholder="Filtrar estudiante por nombre, correo o código..."
                        value={bulkStudentSearch}
                        onChange={e => setBulkStudentSearch(e.target.value)}
                        className="w-full text-xs p-2 pl-8 border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-indigo-500"
                      />
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    </div>

                    <div className="border border-slate-200 rounded-2xl max-h-48 overflow-y-auto divide-y divide-slate-100 bg-white p-1">
                      {candidateStudents.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-400">
                          No hay estudiantes en este semestre o sin semestre asignado.
                        </div>
                      ) : (
                        candidateStudents.map(st => {
                          const checked = bulkStudentIds.includes(st.id);
                          const stSemName = effectiveSemesters.find(s => areSemestersEquivalent(s.id, st.semestre, effectiveSemesters))?.nombre || st.semestre || 'Sin semestre';
                          return (
                            <label
                              key={st.id}
                              className={`flex items-center justify-between gap-3 p-2.5 rounded-xl text-xs cursor-pointer hover:bg-slate-50 transition ${
                                checked ? 'bg-emerald-50/60 border border-emerald-200' : 'border border-transparent'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => setBulkStudentIds(prev => prev.includes(st.id) ? prev.filter(id => id !== st.id) : [...prev, st.id])}
                                  className="w-4 h-4 rounded text-emerald-600 shrink-0 cursor-pointer"
                                />
                                <div className="min-w-0">
                                  <p className="font-bold text-slate-900 truncate">{st.nombre}</p>
                                  <p className="text-[10px] text-slate-400 truncate">{st.email}</p>
                                </div>
                              </div>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 border ${
                                isBlankSemesterValue(st.semestre)
                                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                                  : 'bg-violet-50 text-violet-700 border-violet-200'
                              }`}>
                                {stSemName}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })()}

              <div className="modal-footer border-t border-slate-100 flex items-center justify-between pt-3 mt-4 bg-slate-50 rounded-b-3xl -mx-5 -mb-5 md:-mx-6 md:-mb-6 p-4">
                <span className="text-xs text-slate-500 font-medium">
                  {bulkStudentIds.length} estudiante(s) · {bulkSubjectIds.length} materia(s)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsBulkAssignModalOpen(false)}
                    className="btn px-4 py-2 border rounded-xl hover:bg-slate-100 text-slate-600 bg-white cursor-pointer text-xs font-bold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isBulkSaving}
                    className="btn px-5 py-2 text-white font-bold rounded-xl cursor-pointer text-xs shadow-sm disabled:opacity-50"
                    style={{ backgroundColor: 'var(--primary)' }}
                  >
                    {isBulkSaving ? 'Asignando...' : 'Asignar y Vincular Parciales'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* BATCH IMPORT DIALOG */}
      {isBatchModalOpen && (
        <div className="modal-overlay fixed inset-0 bg-black/45 flex items-center justify-center z-[200] p-4 text-left">
          <div className="modal bg-white rounded-2xl shadow-xl w-full max-w-lg theme-bg-surface overflow-hidden">
            <div className="modal-header border-b border-slate-100 p-4.5 flex items-center justify-between sticky top-0 bg-white z-10">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                <h3 className="modal-title font-bold text-slate-900 border-none text-base">
                  Carga Masiva de Estudiantes
                </h3>
              </div>
              <button onClick={() => setIsBatchModalOpen(false)} className="modal-close hover:bg-slate-100 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-705 transition cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleProcessBatchImport} className="modal-body p-5 space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                Pega la lista de estudiantes (un nombre por línea). Opcionalmente puedes incluir correo o cédula separados por comas o tabulaciones.
              </p>

              <div className="p-3 bg-indigo-50/50 border border-indigo-100 rounded-xl text-[11px] text-indigo-900 font-mono space-y-1">
                <p className="font-bold">Ejemplo:</p>
                <p>Carlos Andrés Pérez</p>
                <p>Ana Isabel Rodríguez, ana@instituto.edu.co, 10203040</p>
              </div>

              <textarea
                rows={8}
                required
                value={batchRawText}
                onChange={e => setBatchRawText(e.target.value)}
                placeholder="Pega la lista aquí (un estudiante por línea)..."
                className="w-full p-3 text-xs font-mono border border-slate-200 rounded-xl outline-none focus:border-indigo-500 bg-white"
              />

              <div className="modal-footer border-t border-slate-100 flex justify-end gap-2.5 pt-4">
                <button
                  type="button"
                  onClick={() => setIsBatchModalOpen(false)}
                  className="btn px-4 py-2 border rounded-xl hover:bg-slate-100 text-slate-700 bg-white cursor-pointer text-xs font-bold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn px-5 py-2 text-white font-bold rounded-xl cursor-pointer text-xs bg-emerald-600 hover:bg-emerald-700 shadow-sm"
                >
                  Procesar y Matricular Todos
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* STUDENT CATEGORY PERMISSIONS MODAL */}
      {isPermModalOpen && permStudent && (
        <div className="modal-overlay fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[220] p-4 text-left animate-fade-in">
          <div className="modal bg-white rounded-3xl shadow-2xl w-full max-w-xl overflow-hidden border border-slate-200">
            {/* Header */}
            <div className="modal-header bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-teal-500/20 border border-teal-400/40 flex items-center justify-center text-teal-300">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="modal-title font-extrabold text-white text-base leading-tight">
                    Permisos de Categorías del Menú
                  </h3>
                  <div className="text-xs text-teal-300 mt-0.5">
                    Estudiante: <strong>{permStudent.nombre}</strong> {permStudent.codigo ? `(${permStudent.codigo})` : ''}
                  </div>
                </div>
              </div>
              <button 
                onClick={() => setIsPermModalOpen(false)} 
                className="hover:bg-white/10 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-white transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Body */}
            <div className="p-5 max-h-[75vh] overflow-y-auto space-y-4">
              <div className="bg-teal-50 border border-teal-200 rounded-2xl p-3.5 text-xs text-teal-900 flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="block font-bold">Control de Acceso Restringido:</strong>
                  Selecciona a qué categorías del menú tiene permiso este estudiante. Las categorías desmarcadas quedan completamente ocultas y bloqueadas para su perfil.
                </div>
              </div>

              {/* Presets */}
              <div>
                <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-2">
                  Plantillas de Permisos Rápidos:
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button
                    type="button"
                    onClick={() => handleApplyPreset('standard')}
                    className="p-2 rounded-xl text-center border border-slate-200 hover:border-teal-400 hover:bg-teal-50/50 text-xs font-bold text-slate-700 transition cursor-pointer"
                  >
                    Estándar
                    <div className="text-[10px] text-slate-400 font-normal">Estudiante + Recursos</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyPreset('gestion')}
                    className="p-2 rounded-xl text-center border border-slate-200 hover:border-teal-400 hover:bg-teal-50/50 text-xs font-bold text-slate-700 transition cursor-pointer"
                  >
                    + Gestión
                    <div className="text-[10px] text-slate-400 font-normal">Agenda y Boletines</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyPreset('monitor')}
                    className="p-2 rounded-xl text-center border border-slate-200 hover:border-teal-400 hover:bg-teal-50/50 text-xs font-bold text-slate-700 transition cursor-pointer"
                  >
                    Monitor
                    <div className="text-[10px] text-slate-400 font-normal">+ Módulos Docente</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyPreset('all')}
                    className="p-2 rounded-xl text-center border border-slate-200 hover:border-teal-400 hover:bg-teal-50/50 text-xs font-bold text-slate-700 transition cursor-pointer"
                  >
                    Acceso Total
                    <div className="text-[10px] text-slate-400 font-normal">Todas (22 mód.)</div>
                  </button>
                </div>
              </div>

              {/* Category Checkboxes Cards */}
              <div className="space-y-2.5 pt-1">
                <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                  Categorías Habilitadas:
                </label>

                {/* 1. Categoría Estudiante */}
                <div 
                  onClick={() => handleTogglePermCategory('estudiante')}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between ${
                    studentPermCategories.includes('estudiante')
                      ? 'bg-purple-50/80 border-purple-300 shadow-xs'
                      : 'bg-slate-50 border-slate-200 opacity-60'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input 
                      type="checkbox"
                      checked={studentPermCategories.includes('estudiante')}
                      onChange={() => {}}
                      className="w-4 h-4 rounded text-purple-600 pointer-events-none"
                    />
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-purple-600" />
                        <span>Categoría Estudiante</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 font-extrabold">3 módulos</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Mis Asignaturas · Exámenes Disponibles · Mi Historial Académico
                      </div>
                    </div>
                  </div>
                  <span className={`text-xs font-black ${studentPermCategories.includes('estudiante') ? 'text-purple-700' : 'text-slate-400'}`}>
                    {studentPermCategories.includes('estudiante') ? 'Habilitado ✓' : 'Bloqueado'}
                  </span>
                </div>

                {/* 2. Categoría Recursos y Comunidad */}
                <div 
                  onClick={() => handleTogglePermCategory('recursos')}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between ${
                    studentPermCategories.includes('recursos')
                      ? 'bg-emerald-50/80 border-emerald-300 shadow-xs'
                      : 'bg-slate-50 border-slate-200 opacity-60'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input 
                      type="checkbox"
                      checked={studentPermCategories.includes('recursos')}
                      onChange={() => {}}
                      className="w-4 h-4 rounded text-emerald-600 pointer-events-none"
                    />
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <BookMarked className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Categoría Recursos y Comunidad</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-extrabold">2 módulos</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Biblioteca de Conocimiento · La Sagrada Biblia
                      </div>
                    </div>
                  </div>
                  <span className={`text-xs font-black ${studentPermCategories.includes('recursos') ? 'text-emerald-700' : 'text-slate-400'}`}>
                    {studentPermCategories.includes('recursos') ? 'Habilitado ✓' : 'Bloqueado'}
                  </span>
                </div>

                {/* 3. Categoría Gestión Escolar */}
                <div 
                  onClick={() => handleTogglePermCategory('gestion')}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between ${
                    studentPermCategories.includes('gestion')
                      ? 'bg-teal-50/80 border-teal-300 shadow-xs'
                      : 'bg-slate-50 border-slate-200 opacity-60'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input 
                      type="checkbox"
                      checked={studentPermCategories.includes('gestion')}
                      onChange={() => {}}
                      className="w-4 h-4 rounded text-teal-600 pointer-events-none"
                    />
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <CheckSquare className="w-3.5 h-3.5 text-teal-600" />
                        <span>Categoría Gestión Escolar</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 font-extrabold">5 módulos</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Agenda Escolar · Tablón de Anuncios · Boletines Académicos · Asistencia · Finanzas
                      </div>
                    </div>
                  </div>
                  <span className={`text-xs font-black ${studentPermCategories.includes('gestion') ? 'text-teal-700' : 'text-slate-400'}`}>
                    {studentPermCategories.includes('gestion') ? 'Habilitado ✓' : 'Bloqueado'}
                  </span>
                </div>

                {/* 4. Categoría Docente */}
                <div 
                  onClick={() => handleTogglePermCategory('docente')}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between ${
                    studentPermCategories.includes('docente')
                      ? 'bg-cyan-50/80 border-cyan-300 shadow-xs'
                      : 'bg-slate-50 border-slate-200 opacity-60'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input 
                      type="checkbox"
                      checked={studentPermCategories.includes('docente')}
                      onChange={() => {}}
                      className="w-4 h-4 rounded text-cyan-600 pointer-events-none"
                    />
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-cyan-600" />
                        <span>Categoría Docente</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-100 text-cyan-800 font-extrabold">3 módulos</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Mis Exámenes (Banco) · Mis Parciales y Cortes · Calificación de Resultados
                      </div>
                    </div>
                  </div>
                  <span className={`text-xs font-black ${studentPermCategories.includes('docente') ? 'text-cyan-700' : 'text-slate-400'}`}>
                    {studentPermCategories.includes('docente') ? 'Habilitado ✓' : 'Bloqueado'}
                  </span>
                </div>

                {/* 5. Categoría Administrador */}
                <div 
                  onClick={() => handleTogglePermCategory('admin')}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between ${
                    studentPermCategories.includes('admin')
                      ? 'bg-rose-50/80 border-rose-300 shadow-xs'
                      : 'bg-slate-50 border-slate-200 opacity-60'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input 
                      type="checkbox"
                      checked={studentPermCategories.includes('admin')}
                      onChange={() => {}}
                      className="w-4 h-4 rounded text-rose-600 pointer-events-none"
                    />
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-rose-600" />
                        <span>Categoría Administrador</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-extrabold">9 módulos</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Usuarios · Sedes · Asignaturas · Semestres · Libro de Notas · Trabajos · Directorio · Papelera
                      </div>
                    </div>
                  </div>
                  <span className={`text-xs font-black ${studentPermCategories.includes('admin') ? 'text-rose-700' : 'text-slate-400'}`}>
                    {studentPermCategories.includes('admin') ? 'Habilitado ✓' : 'Bloqueado'}
                  </span>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-600">
                {studentPermCategories.length} de 5 categorías activas
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsPermModalOpen(false)}
                  className="px-4 py-2 border rounded-xl hover:bg-slate-100 text-slate-700 bg-white cursor-pointer text-xs font-bold"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleSavePermCategories}
                  className="px-5 py-2 text-white font-bold rounded-xl cursor-pointer text-xs bg-gradient-to-r from-teal-600 to-cyan-600 hover:from-teal-500 hover:to-cyan-500 shadow-sm"
                >
                  Guardar Permisos
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
