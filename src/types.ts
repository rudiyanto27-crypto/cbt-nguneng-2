export type QuestionType = 'single' | 'complex' | 'true_false' | 'match_agree';

export interface StatementItem {
  text: string;
  answer: boolean;
}

export interface Question {
  id: string;
  type?: QuestionType;
  stimulus?: string;
  prompt: string;
  options?: [string, string, string, string];
  correctIndex?: number;
  correctIndices?: number[];
  statements?: StatementItem[];
  explanation?: string;
  weight?: number;
}

export interface PublicQuestion {
  id: string;
  type: QuestionType;
  stimulus?: string;
  prompt: string;
  options?: [string, string, string, string];
  statements?: string[];
}

export type StudentAnswerValue = number | number[] | Array<boolean | null>;

export interface ExamPackage {
  id: string;
  title: string;
  subject: string;
  grade: string;
  durationMinutes: number;
  token: string;
  isActive: boolean;
  showResultToStudent: boolean;
  description: string;
  questions: Question[];
  updatedAt: string;
}

export interface PublicExamSummary {
  id: string;
  title: string;
  subject: string;
  grade: string;
  durationMinutes: number;
  isActive: boolean;
  showResultToStudent: boolean;
  description: string;
  questionCount: number;
}

export type ViolationType =
  | 'tab_switch'
  | 'window_blur'
  | 'fullscreen_exit'
  | 'page_refresh'
  | 'close_attempt';

export interface ExamViolation {
  id: string;
  type: ViolationType;
  label: string;
  occurredAt: string;
  warningNumber: number;
  details?: string;
}

export type ExamSessionStatus = 'not_started' | 'in_progress' | 'completed';

export type CompletionReason = 'manual' | 'timeout';

export interface ExamSessionRecord {
  sessionId: string;
  sessionSecret?: string;
  examId: string;
  examTitle: string;
  subject: string;
  grade: string;
  studentName: string;
  nisn: string;
  className: string;
  startedAt: string;
  lastSeenAt: string;
  durationMinutes: number;
  status: ExamSessionStatus;
  completionReason?: CompletionReason;
  submittedAt?: string;
  durationSeconds?: number;
  answeredCount: number;
  totalQuestions: number;
  correctCount?: number;
  wrongCount?: number;
  unansweredCount?: number;
  score?: number;
  answers: Record<string, StudentAnswerValue>;
  flagged: Record<string, boolean>;
  violationCount: number;
  violations: ExamViolation[];
  teacherNotified: boolean;
  acknowledgedByTeacher?: boolean;
  teacherNote?: string;
}

export interface StudentRecord {
  id: string;
  nisn: string;
  studentName: string;
  className: string;
  registeredAt: string;
  lastActiveAt: string;
  lastExamId?: string;
}

export type ActivityLogAction =
  | 'session_started'
  | 'session_resumed'
  | 'answers_synced'
  | 'violation'
  | 'exam_completed'
  | 'session_reset';

export interface ActivityLogEntry {
  id: string;
  sessionId: string;
  examId: string;
  nisn: string;
  studentName: string;
  className: string;
  action: ActivityLogAction;
  detail: string;
  occurredAt: string;
}

export interface StudentSessionData {
  sessionId?: string;
  sessionSecret?: string;
  examId: string;
  title: string;
  subject: string;
  grade: string;
  durationMinutes: number;
  showResultToStudent: boolean;
  token: string;
  studentName: string;
  nisn: string;
  className: string;
  startedAt: string;
  questions: PublicQuestion[];
  restoredAnswers?: Record<string, StudentAnswerValue>;
  restoredFlagged?: Record<string, boolean>;
  restoredViolationCount?: number;
  restoredViolations?: ExamViolation[];
  resumedAfterReload?: boolean;
  serverTime?: string;
}

export interface SubmissionBreakdownItem {
  questionId: string;
  type: QuestionType;
  prompt: string;
  options?: [string, string, string, string];
  statementTexts?: string[];
  statements?: StatementItem[];
  selectedAnswer: StudentAnswerValue | null;
  correctIndex?: number;
  correctIndices?: number[];
  isCorrect: boolean;
  isPartial?: boolean;
  isAnswered?: boolean;
  earnedPoints: number;
  maxPoints: number;
  matchedStatements?: number;
  totalStatements?: number;
  explanation?: string;
}

export interface Submission {
  id: string;
  sessionId?: string;
  examId: string;
  examTitle: string;
  subject: string;
  studentName: string;
  nisn: string;
  className: string;
  score: number;
  totalScore?: number;
  maxScore?: number;
  resultLabel?: string;
  correctCount: number;
  wrongCount?: number;
  partialCount?: number;
  unansweredCount?: number;
  totalQuestions: number;
  durationSeconds: number;
  tabSwitches: number;
  startedAt?: string;
  submittedAt: string;
  completionReason?: CompletionReason;
  answers: Record<string, StudentAnswerValue>;
  breakdown?: SubmissionBreakdownItem[];
}

export type ThemePresetId = 'blue' | 'emerald' | 'rose' | 'indigo' | 'amber' | 'slate';

export interface SchoolSettings {
  schoolName: string;
  academicYear: string;
  academicClasses?: string[];
  examTitleBanner: string;
  operatorPin: string;
  themeColor?: ThemePresetId;
  heroImageDataUrl?: string;
  pageBgImageDataUrl?: string;
  logoDataUrl?: string;
  spreadsheetId?: string;
  lastSheetsSyncAt?: string;
}

export interface PublicSchoolSettings {
  schoolName: string;
  academicYear: string;
  academicClasses?: string[];
  examTitleBanner: string;
  themeColor?: ThemePresetId;
  heroImageDataUrl?: string;
  pageBgImageDataUrl?: string;
  logoDataUrl?: string;
  spreadsheetId?: string;
  lastSheetsSyncAt?: string;
  publicReadEnabled?: boolean;
}
