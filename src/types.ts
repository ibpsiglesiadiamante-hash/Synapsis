/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface User {
  id: string;
  nombre: string;
  email: string;
  pass: string;
  rol: 'admin' | 'docente' | 'estudiante';
  creado: string;
  cedula?: string;
  celular?: string;
  asignaturas?: string[];
  semestre?: string;
  codigo?: string;
  foto?: string;
  avatarUrl?: string;
  titulo?: string;
  actualizado?: string;
  permisosCategorias?: string[]; // e.g. ['estudiante', 'recursos', 'gestion']
  permisosModulos?: string[]; // e.g. ['misMaterias', 'misExamenesTake', 'miHistorial']
}

export interface Subject {
  id: string;
  nombre: string;
  creado: string;
  codigo?: string;
  docenteId?: string;
  actualizado?: string;
  nivel?: string;
  semestre?: string;
}

export interface Semester {
  id: string;
  nombre: string;
  inicio?: string;
  fin?: string;
  creado: string;
  codigo?: string;
  estado: 'activo' | 'inactivo';
  actualizado?: string;
  nivel?: string;
}

export interface Parcial {
  id: string;
  nombre: string;
  semestre: string; // Semester ID
  asignatura: string; // Subject ID
  estado: 'abierto' | 'cerrado';
  porcentaje?: number;
  fechaInicio?: string;
  fechaFin?: string;
  creado: string;
  actualizado?: string;
}

export interface Nota {
  id: string;
  estudianteId: string;
  asignaturaId: string;
  parcialId: string;
  nota: number;
  aprobado: boolean;
  comentario?: string;
  creado: string;
  actualizado?: string;
  notaEV1?: number;
  notaEV2?: number;
  notaTrabajo?: number;
}

// Support alternative exported naming alias
export type GradeRecord = Nota;

export interface Trabajo {
  id: string;
  titulo: string;
  descripcion?: string;
  asignatura?: string;
  semestre?: string;
  parcialId?: string;
  fechaEntrega?: string;
  tipo?: string;
  porcentaje?: number;
  valor?: number;
  puntos?: number;
  puntosMaximos?: number;
  creado: string;
  actualizado?: string;
}

// Support alternative exported naming alias
export type Assignment = Trabajo;

export interface AssignmentSubmission {
  id: string;
  assignmentId: string;
  trabajoId?: string;
  estudianteId: string;
  estudianteNombre: string;
  fechaEntrega: string;
  archivoNombre: string;
  archivoUrl: string; // Base64 or URL
  comentarioEstudiante?: string;
  estado: 'pendiente' | 'entregado' | 'calificado';
  calificacion?: number;
  comentarioDocente?: string;
  retroalimentacion?: string;
  creado: string;
  actualizado?: string;
}

export interface DocenteAsignacion {
  id: string;
  docenteId: string;
  asignaturaId: string;
  semestreId: string;
}

export interface EstudianteAsignacion {
  id: string;
  estudianteId: string;
  asignaturaId: string;
  semestreId: string;
}

export interface Institution {
  id: string;
  nombre: string;
  tipo?: string;
  codigo?: string;
  ciudad?: string;
  direccion?: string;
  telefono?: string;
  email?: string;
  creado: string;
  actualizado?: string;
}

export interface Question {
  id: string;
  texto: string;
  enunciado?: string; // Campo histórico compatible
  tipo: 'multiple' | 'checkbox' | 'tf' | 'abierta' | 'escala' | 'dropdown' | 'matching' | 'table' | 'table_matching' | 'opcion_multiple' | 'incisos';
  puntos: number;
  opciones: string[]; // Options / Caja de palabras (list of terms to match)
  opcionIds?: string[]; // Stable internal IDs for options to prevent UI collision on deletion
  correctas: number[]; // Index of correct option(s) for multiple, tf, dropdown, checkbox
  correcta?: number; // Campo histórico compatible
  maxRespuestas?: number; // Límite de respuestas seleccionables (ej. hasta 3 respuestas) para preguntas de casillas/múltiple
  enunciados?: string[]; // Array of statements/definitions for matching type
  enunciadoIds?: string[]; // Stable internal IDs for enunciados to prevent UI collision on deletion
  matchCorrectos?: number[]; // Match indices corresponding to opciones for each enunciado
  columnas?: string[]; // Encabezados de columnas para tabla
  tableColumns?: string[];
  tableOptions?: string[];
  palabrasCaja?: string[];
  parejas?: any[];
  filas?: any[];
  tableRows?: any[];
  modoIncisos?: 'texto' | 'vf';
  incisos?: { texto: string; tipo?: 'texto' | 'vf'; respuestaVF?: 'V' | 'F'; respuestaEsperada?: string }[];
  incisoIds?: string[];
  respuestaEsperada?: string; // Clave de respuesta o guía privada del docente (solo para calificar)
  criterioDocente?: string; // Puntos clave o rúbrica de evaluación interna
}

export interface Exam {
  id: string;
  titulo: string;
  subtitulo?: string;
  materia: string;
  parcialId?: string | null;
  descripcion?: string;
  docenteId: string;
  estado: 'borrador' | 'activo' | 'cerrado';
  tiempo: number; // in minutes, 0 for unlimited
  intentos: number; // 0 for unlimited
  aprobacion: number; // percentage, minimum 70 (= 3.5 / 5.0)
  aleatorio: boolean;
  mostrarNota: boolean;
  creado: string;
  actualizado?: string;
  preguntas: Question[];
  bannerUrl?: string;
  semestre?: string;
  semestreId?: string;
}

export interface Submission {
  id: string;
  examenId: string;
  estudianteId: string;
  estudianteNombre: string;
  respuestas: Record<string, any>;
  puntaje: number; // final calculated percentage
  aprobado: boolean;
  correctas: number;
  incorrectas: number;
  tiempoUsado: string;
  fecha: string;
  estado: 'pendiente' | 'calificado';
  manualScores?: Record<string, number>;
  manualComments?: Record<string, string>;
  autoPuntaje?: number;
  gradedBy?: string;
  gradedAt?: string;
  actualizado?: string;
}

export interface RecycleItem {
  id: string;
  originalId: string;
  tipo: 'parcial' | 'estudiante' | 'examen' | 'materia' | 'semestre' | 'trabajo' | 'institucion' | 'otro';
  titulo: string;
  subtitulo?: string;
  detalles?: string;
  fechaEliminacion?: string;
  data: any; // Serialized entity for exact restoration
  payload?: any; // Compatibility alias
}

export interface AppState {
  users: User[];
  institutions: Institution[];
  subjects: Subject[];
  semesters: Semester[];
  parciales: Parcial[];
  exams: Exam[];
  submissions: Submission[];
  gradeRecords: GradeRecord[];
  assignments: Assignment[];
  assignmentSubmissions: AssignmentSubmission[];
  recycleBin?: RecycleItem[];
}
