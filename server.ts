import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  DEFAULT_ACADEMIC_CLASSES,
  DEFAULT_SETTINGS,
  DEFAULT_SPREADSHEET_ID,
  normalizeAcademicClasses,
  SEED_EXAMS,
} from './src/data/seedExams.ts';
import {
  createExcelTemplateBuffer,
  parseOrGenerateQuestionsFromFile,
  UpstreamBusyError,
  type ImportMode,
  type QuestionComposition,
} from './src/server/documentQuestionParser.ts';
import {
  checkPublicSpreadsheetReadable,
  extractSpreadsheetId,
  inspectSpreadsheet,
  pullStoreFromPublicSpreadsheet,
  pullStoreFromSpreadsheet,
  pushStoreToSpreadsheet,
  SheetsApiError,
} from './src/server/googleSheetsSync.ts';
import type {
  ActivityLogAction,
  ActivityLogEntry,
  ExamPackage,
  ExamSessionRecord,
  ExamViolation,
  PublicExamSummary,
  PublicQuestion,
  Question,
  SchoolSettings,
  StudentAnswerValue,
  StudentRecord,
  Submission,
  SubmissionBreakdownItem,
  ViolationType,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface StoreData {
  settings: SchoolSettings;
  exams: ExamPackage[];
  submissions: Submission[];
  examSessions: ExamSessionRecord[];
  students: StudentRecord[];
  activityLogs: ActivityLogEntry[];
}

const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'cbt-store.json');
let cachedStore: StoreData | null = null;

function buildNormalizedStore(parsed: Partial<StoreData>): StoreData {
  const submissions = Array.isArray(parsed.submissions) ? parsed.submissions : [];
  const examSessions = Array.isArray(parsed.examSessions) ? parsed.examSessions : [];
  let students = Array.isArray(parsed.students) ? parsed.students : [];
  const activityLogs = Array.isArray(parsed.activityLogs) ? parsed.activityLogs : [];

  if (students.length === 0 && (examSessions.length > 0 || submissions.length > 0)) {
    const byNisn = new Map<string, StudentRecord>();
    for (const s of [...examSessions, ...submissions]) {
      const key = s.nisn.trim().toLowerCase();
      if (!key) continue;
      if (!byNisn.has(key)) {
        byNisn.set(key, {
          id: `stu-${key}`,
          nisn: s.nisn.trim(),
          studentName: s.studentName.trim(),
          className: s.className.trim(),
          registeredAt: s.startedAt || new Date().toISOString(),
          lastActiveAt: s.startedAt || new Date().toISOString(),
          lastExamId: s.examId,
        });
      }
    }
    students = Array.from(byNisn.values());
  }

  const mergedSettings: SchoolSettings = {
    ...DEFAULT_SETTINGS,
    ...(parsed.settings ?? {}),
    academicClasses: normalizeAcademicClasses(
      parsed.settings?.academicClasses,
      DEFAULT_ACADEMIC_CLASSES
    ),
  };

  return {
    settings: mergedSettings,
    exams: Array.isArray(parsed.exams) && parsed.exams.length > 0 ? parsed.exams : SEED_EXAMS,
    submissions,
    examSessions,
    students,
    activityLogs,
  };
}

function ensureStore(): StoreData {
  if (cachedStore) {
    return cachedStore;
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    const initial = buildNormalizedStore({});
    saveStore(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    cachedStore = buildNormalizedStore(parsed);
    return cachedStore;
  } catch {
    const fallback = buildNormalizedStore({});
    saveStore(fallback);
    return fallback;
  }
}

function saveStore(data: StoreData): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  cachedStore = data;
  const tmpPath = `${STORE_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function upsertStudentRecord(
  store: StoreData,
  info: { nisn: string; studentName: string; className: string; examId?: string; activeAt?: string }
): void {
  const cleanNisn = info.nisn.trim();
  const key = cleanNisn.toLowerCase();
  if (!key) return;
  const nowIso = info.activeAt || new Date().toISOString();
  const existing = store.students.find((st) => st.nisn.trim().toLowerCase() === key);
  if (existing) {
    existing.studentName = info.studentName.trim() || existing.studentName;
    existing.className = info.className.trim() || existing.className;
    existing.lastActiveAt = nowIso;
    if (info.examId) existing.lastExamId = info.examId;
  } else {
    store.students.unshift({
      id: `stu-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      nisn: cleanNisn,
      studentName: info.studentName.trim(),
      className: info.className.trim(),
      registeredAt: nowIso,
      lastActiveAt: nowIso,
      lastExamId: info.examId,
    });
  }
}

function appendActivityLog(
  store: StoreData,
  entry: {
    sessionId: string;
    examId: string;
    nisn: string;
    studentName: string;
    className: string;
    action: ActivityLogAction;
    detail: string;
    occurredAt?: string;
  }
): void {
  store.activityLogs.unshift({
    id: `log-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    sessionId: entry.sessionId,
    examId: entry.examId,
    nisn: entry.nisn,
    studentName: entry.studentName,
    className: entry.className,
    action: entry.action,
    detail: entry.detail.slice(0, 240),
    occurredAt: entry.occurredAt || new Date().toISOString(),
  });
  if (store.activityLogs.length > 1000) {
    store.activityLogs = store.activityLogs.slice(0, 1000);
  }
}

function sanitizeSessionForAdmin(session: ExamSessionRecord): ExamSessionRecord {
  const { sessionSecret: _omit, ...safeSession } = session;
  return safeSession;
}

function verifySessionSecret(session: ExamSessionRecord, providedSecret?: unknown): boolean {
  if (!session.sessionSecret) {
    return true;
  }
  if (typeof providedSecret !== 'string' || !providedSecret) {
    return false;
  }
  const expectedBuf = Buffer.from(session.sessionSecret, 'utf8');
  const providedBuf = Buffer.from(providedSecret, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function toPublicSummary(exam: ExamPackage): PublicExamSummary {
  return {
    id: exam.id,
    title: exam.title,
    subject: exam.subject,
    grade: exam.grade,
    durationMinutes: exam.durationMinutes,
    isActive: exam.isActive,
    showResultToStudent: exam.showResultToStudent,
    description: exam.description,
    questionCount: exam.questions.length,
  };
}

function toPublicQuestion(q: ExamPackage['questions'][number]): PublicQuestion {
  const qType = q.type ?? 'single';
  return {
    id: q.id,
    type: qType,
    stimulus: q.stimulus,
    prompt: q.prompt,
    options: qType === 'single' || qType === 'complex' ? q.options : undefined,
    statements:
      qType === 'true_false' || qType === 'match_agree'
        ? (q.statements ?? []).map((st) => st.text)
        : undefined,
  };
}

function getExpectedPin(store: StoreData): string {
  return process.env.OPERATOR_PIN || store.settings.operatorPin || '123456';
}

function isAuthorizedOperator(req: express.Request, store: StoreData): boolean {
  const headerPin = req.header('x-operator-pin') || '';
  return headerPin.trim() !== '' && headerPin.trim() === getExpectedPin(store);
}

let lastPublicSheetCheckAt = 0;
let inFlightSheetSync: Promise<StoreData> | null = null;
const localModifiedExamIds = new Set<string>();
const localDeletedExamIds = new Set<string>();

function mergePublicSheetStore(
  current: StoreData,
  remote: { settings: SchoolSettings; exams: ExamPackage[] }
): StoreData {
  const remoteMap = new Map(remote.exams.map((ex) => [ex.id, ex]));
  const mergedExams: ExamPackage[] = [];
  const seenIds = new Set<string>();

  // Keep any locally created/modified exam newer than or missing from sheet
  for (const localEx of current.exams) {
    if (localDeletedExamIds.has(localEx.id)) continue;
    const remoteEx = remoteMap.get(localEx.id);
    if (localModifiedExamIds.has(localEx.id)) {
      if (!remoteEx || Date.parse(localEx.updatedAt) >= Date.parse(remoteEx.updatedAt)) {
        mergedExams.push(localEx);
        seenIds.add(localEx.id);
        continue;
      }
    }
    if (remoteEx) {
      mergedExams.push(remoteEx);
      seenIds.add(remoteEx.id);
    }
  }

  for (const remoteEx of remote.exams) {
    if (localDeletedExamIds.has(remoteEx.id) || seenIds.has(remoteEx.id)) continue;
    mergedExams.push(remoteEx);
    seenIds.add(remoteEx.id);
  }

  return {
    settings: remote.settings,
    exams: mergedExams.length > 0 ? mergedExams : current.exams,
    submissions: current.submissions,
    examSessions: current.examSessions,
    students: current.students,
    activityLogs: current.activityLogs,
  };
}

const VALID_VIOLATION_TYPES = new Set<ViolationType>([
  'tab_switch',
  'window_blur',
  'fullscreen_exit',
  'page_refresh',
  'close_attempt',
]);

function getViolationLabel(type: ViolationType): string {
  switch (type) {
    case 'tab_switch':
      return 'Berpindah Tab / Meminimalkan Browser';
    case 'window_blur':
      return 'Meninggalkan Halaman / Jendela Ujian';
    case 'fullscreen_exit':
      return 'Keluar dari Mode Layar Penuh';
    case 'page_refresh':
      return 'Melakukan Refresh Halaman Ujian';
    case 'close_attempt':
      return 'Mencoba Menutup Tab / Jendela Ujian';
  }
}

function countAnsweredQuestions(
  exam: ExamPackage,
  answers: Record<string, StudentAnswerValue>
): number {
  let count = 0;
  for (const q of exam.questions) {
    const qType = q.type ?? 'single';
    const val = answers[q.id];
    if (qType === 'single') {
      if (typeof val === 'number') count += 1;
    } else if (qType === 'complex') {
      if (Array.isArray(val) && val.length > 0) count += 1;
    } else {
      const stmtCount = q.statements?.length ?? 0;
      if (
        stmtCount > 0 &&
        Array.isArray(val) &&
        val.length >= stmtCount &&
        val.slice(0, stmtCount).every((v) => typeof v === 'boolean')
      ) {
        count += 1;
      }
    }
  }
  return count;
}

function recordSessionViolation(
  session: ExamSessionRecord,
  type: ViolationType,
  details?: string
): { added: boolean; violation: ExamViolation } {
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const lastViolation = session.violations[session.violations.length - 1];

  if (lastViolation) {
    const lastMs = Date.parse(lastViolation.occurredAt);
    // Upgrade close_attempt -> page_refresh if reload happens right after beforeunload
    if (
      type === 'page_refresh' &&
      lastViolation.type === 'close_attempt' &&
      Number.isFinite(lastMs) &&
      nowMs - lastMs < 5000
    ) {
      lastViolation.type = 'page_refresh';
      lastViolation.label = getViolationLabel('page_refresh');
      lastViolation.occurredAt = nowIso;
      if (details) lastViolation.details = details;
      session.lastSeenAt = nowIso;
      return { added: false, violation: lastViolation };
    }
    // Deduplicate rapid double-events from blur + visibilitychange on one switch
    if (Number.isFinite(lastMs) && nowMs - lastMs < 1500) {
      session.lastSeenAt = nowIso;
      return { added: false, violation: lastViolation };
    }
  }

  session.violationCount += 1;
  const entry: ExamViolation = {
    id: `vio-${nowMs}-${crypto.randomBytes(3).toString('hex')}`,
    type,
    label: getViolationLabel(type),
    occurredAt: nowIso,
    warningNumber: session.violationCount,
    details: details ? details.slice(0, 200) : undefined,
  };
  session.violations.push(entry);
  if (session.violationCount >= 3) {
    session.teacherNotified = true;
  }
  session.acknowledgedByTeacher = false;
  session.lastSeenAt = nowIso;
  return { added: true, violation: entry };
}

function pruneExamSessions(sessions: ExamSessionRecord[]): ExamSessionRecord[] {
  if (sessions.length <= 400) return sessions;
  const active = sessions.filter((s) => s.status === 'in_progress');
  const completed = sessions.filter((s) => s.status !== 'in_progress').slice(0, 200);
  return [...active, ...completed];
}

async function syncFromPublicSheetIfNeeded(force = false): Promise<StoreData> {
  const initialStore = ensureStore();
  const targetId = initialStore.settings.spreadsheetId || DEFAULT_SPREADSHEET_ID;
  const now = Date.now();
  if (!force && now - lastPublicSheetCheckAt < 15_000) {
    return initialStore;
  }
  if (inFlightSheetSync) {
    return inFlightSheetSync;
  }
  inFlightSheetSync = (async () => {
    try {
      const result = await pullStoreFromPublicSpreadsheet(targetId, initialStore);
      lastPublicSheetCheckAt = Date.now();
      // Always re-read latest live store AFTER network await so concurrent sessions/submissions are NEVER overwritten
      const latestStore = ensureStore();
      if (result.synced) {
        const merged = mergePublicSheetStore(latestStore, {
          settings: result.nextStore.settings,
          exams: result.nextStore.exams,
        });
        saveStore(merged);
        return merged;
      }
      return latestStore;
    } catch {
      lastPublicSheetCheckAt = Date.now();
      return ensureStore();
    } finally {
      inFlightSheetSync = null;
    }
  })();
  return inFlightSheetSync;
}

function roundPoints(val: number): number {
  return Math.round(val * 10000) / 10000;
}

function roundFinalScore(val: number): number {
  return Math.round(val * 100) / 100;
}

function getResultPredicate(score: number): string {
  if (score >= 90) return 'Sangat Baik (Lulus Memuaskan)';
  if (score >= 75) return 'Baik (Tuntas)';
  if (score >= 60) return 'Cukup (Perlu Pengayaan)';
  return 'Perlu Bimbingan';
}

function gradeExamSubmission(
  exam: ExamPackage,
  safeAnswers: Record<string, StudentAnswerValue>,
  includeAnswerKeys: boolean
): {
  breakdown: SubmissionBreakdownItem[];
  correctCount: number;
  wrongCount: number;
  partialCount: number;
  unansweredCount: number;
  totalScore: number;
  maxScore: number;
  score: number;
  resultLabel: string;
} {
  let correctCount = 0;
  let wrongCount = 0;
  let partialCount = 0;
  let unansweredCount = 0;
  let totalScoreRaw = 0;
  let maxScoreRaw = 0;

  const breakdown: SubmissionBreakdownItem[] = exam.questions.map((q) => {
    const qType = q.type ?? 'single';
    const maxPoints =
      typeof q.weight === 'number' && Number.isFinite(q.weight) && q.weight > 0
        ? roundPoints(q.weight)
        : 1;
    maxScoreRaw += maxPoints;

    const rawAns = safeAnswers[q.id];
    let isCorrect = false;
    let isPartial = false;
    let isAnswered = false;
    let earnedPoints = 0;
    let selectedAnswer: StudentAnswerValue | null = null;
    let matchedStatements: number | undefined;
    let totalStatements: number | undefined;

    if (qType === 'single') {
      if (typeof rawAns === 'number') {
        isAnswered = true;
        selectedAnswer = rawAns;
        isCorrect = rawAns === (q.correctIndex ?? 0);
        earnedPoints = isCorrect ? maxPoints : 0;
      }
    } else if (qType === 'complex') {
      const expected = Array.from(new Set(q.correctIndices ?? [])).sort((a, b) => a - b);
      if (Array.isArray(rawAns)) {
        const picked = Array.from(
          new Set(rawAns.filter((n): n is number => typeof n === 'number'))
        ).sort((a, b) => a - b);
        if (picked.length > 0) isAnswered = true;
        selectedAnswer = picked;
        const truePositives = picked.filter((i) => expected.includes(i)).length;
        const falsePositives = picked.filter((i) => !expected.includes(i)).length;
        const ratio =
          expected.length > 0
            ? Math.max(0, (truePositives - falsePositives) / expected.length)
            : 0;
        earnedPoints = roundPoints(ratio * maxPoints);
        isCorrect =
          expected.length > 0 &&
          picked.length === expected.length &&
          picked.every((val, idx) => val === expected[idx]);
        isPartial = isAnswered && !isCorrect && earnedPoints > 0;
      }
    } else {
      const stmts = q.statements ?? [];
      totalStatements = stmts.length;
      if (Array.isArray(rawAns)) {
        const picked = stmts.map((_, idx) =>
          typeof rawAns[idx] === 'boolean' ? (rawAns[idx] as boolean) : null
        );
        isAnswered = picked.some((v) => typeof v === 'boolean');
        selectedAnswer = picked;
        matchedStatements = stmts.filter((st, idx) => picked[idx] === st.answer).length;
        const ratio = totalStatements > 0 ? matchedStatements / totalStatements : 0;
        earnedPoints = roundPoints(ratio * maxPoints);
        isCorrect = totalStatements > 0 && matchedStatements === totalStatements;
        isPartial = isAnswered && !isCorrect && earnedPoints > 0;
      } else {
        matchedStatements = 0;
      }
    }

    totalScoreRaw += earnedPoints;

    if (!isAnswered) {
      unansweredCount += 1;
    } else if (isCorrect) {
      correctCount += 1;
    } else {
      wrongCount += 1;
      if (isPartial) {
        partialCount += 1;
      }
    }

    const baseItem: SubmissionBreakdownItem = {
      questionId: q.id,
      type: qType,
      prompt: q.prompt,
      options: q.options,
      statementTexts: q.statements ? q.statements.map((st) => st.text) : undefined,
      selectedAnswer,
      isCorrect,
      isPartial,
      isAnswered,
      earnedPoints,
      maxPoints,
      matchedStatements,
      totalStatements,
      explanation: q.explanation,
    };

    if (includeAnswerKeys) {
      if (qType === 'single') {
        baseItem.correctIndex = q.correctIndex ?? 0;
      } else if (qType === 'complex') {
        baseItem.correctIndices = q.correctIndices ?? [];
      } else if (q.statements) {
        baseItem.statements = q.statements;
      }
    }

    return baseItem;
  });

  const totalScore = roundPoints(totalScoreRaw);
  const maxScore = roundPoints(maxScoreRaw);
  const score = maxScore > 0 ? roundFinalScore((totalScore / maxScore) * 100) : 0;
  const resultLabel = getResultPredicate(score);

  return {
    breakdown,
    correctCount,
    wrongCount,
    partialCount,
    unansweredCount,
    totalScore,
    maxScore,
    score,
    resultLabel,
  };
}

function finalizeExpiredSessions(store: StoreData): boolean {
  const nowMs = Date.now();
  const graceMs = 15_000;
  let changed = false;

  for (const session of store.examSessions) {
    if (session.status !== 'in_progress') continue;
    const startMs = Date.parse(session.startedAt);
    if (!Number.isFinite(startMs)) continue;
    const deadlineMs = startMs + session.durationMinutes * 60_000 + graceMs;
    if (nowMs <= deadlineMs) continue;

    const exam = store.exams.find((e) => e.id === session.examId);
    const cleanNisn = session.nisn.trim().toLowerCase();
    const existingSub = store.submissions.find(
      (s) =>
        s.sessionId === session.sessionId ||
        (s.examId === session.examId && s.nisn.trim().toLowerCase() === cleanNisn)
    );

    const endIso = new Date(startMs + session.durationMinutes * 60_000).toISOString();
    const durationSeconds = session.durationMinutes * 60;

    if (existingSub) {
      session.status = 'completed';
      session.completionReason = existingSub.completionReason ?? 'timeout';
      session.submittedAt = existingSub.submittedAt;
      session.durationSeconds = existingSub.durationSeconds;
      session.score = existingSub.score;
      session.correctCount = existingSub.correctCount;
      session.wrongCount = existingSub.wrongCount;
      session.unansweredCount = existingSub.unansweredCount;
      changed = true;
      continue;
    }

    if (!exam) continue;

    const safeAnswers = session.answers ?? {};
    const graded = gradeExamSubmission(exam, safeAnswers, false);
    const submission: Submission = {
      id: `sub-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      sessionId: session.sessionId,
      examId: exam.id,
      examTitle: exam.title,
      subject: exam.subject,
      studentName: session.studentName,
      nisn: session.nisn,
      className: session.className,
      score: graded.score,
      totalScore: graded.totalScore,
      maxScore: graded.maxScore,
      resultLabel: graded.resultLabel,
      correctCount: graded.correctCount,
      wrongCount: graded.wrongCount,
      partialCount: graded.partialCount,
      unansweredCount: graded.unansweredCount,
      totalQuestions: exam.questions.length,
      durationSeconds,
      tabSwitches: session.violationCount ?? 0,
      startedAt: session.startedAt,
      submittedAt: endIso,
      completionReason: 'timeout',
      answers: safeAnswers,
    };

    session.status = 'completed';
    session.completionReason = 'timeout';
    session.submittedAt = endIso;
    session.durationSeconds = durationSeconds;
    session.answeredCount = exam.questions.length - graded.unansweredCount;
    session.correctCount = graded.correctCount;
    session.wrongCount = graded.wrongCount;
    session.unansweredCount = graded.unansweredCount;
    session.score = graded.score;

    store.submissions.unshift(submission);
    appendActivityLog(store, {
      sessionId: session.sessionId,
      examId: exam.id,
      nisn: session.nisn,
      studentName: session.studentName,
      className: session.className,
      action: 'exam_completed',
      detail: `Ujian diselesaikan otomatis (waktu habis). Nilai akhir: ${graded.score}`,
      occurredAt: endIso,
    });
    changed = true;
  }

  if (changed) {
    saveStore(store);
  }
  return changed;
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '25mb' }));

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'cbt-tka-sdn-2-nguneng' });
  });

  // Public school settings (never leaks operator PIN or spreadsheet ID)
  app.get('/api/settings', async (_req, res) => {
    const store = await syncFromPublicSheetIfNeeded();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      schoolName: store.settings.schoolName,
      academicYear: store.settings.academicYear,
      academicClasses: normalizeAcademicClasses(store.settings.academicClasses, DEFAULT_ACADEMIC_CLASSES),
      examTitleBanner: store.settings.examTitleBanner,
      themeColor: store.settings.themeColor ?? 'blue',
      heroImageDataUrl: store.settings.heroImageDataUrl || undefined,
      pageBgImageDataUrl: store.settings.pageBgImageDataUrl || undefined,
      logoDataUrl: store.settings.logoDataUrl || undefined,
    });
  });

  // Public exam list (never leaks tokens or answer keys)
  app.get('/api/exams', async (_req, res) => {
    const store = await syncFromPublicSheetIfNeeded();
    res.setHeader('Cache-Control', 'no-store');
    const list = store.exams.filter((e) => e.isActive).map(toPublicSummary);
    res.json(list);
  });

  // Verify student token & start or resume exam session
  app.post('/api/exams/verify-token', async (req, res) => {
    const store = await syncFromPublicSheetIfNeeded();
    finalizeExpiredSessions(store);
    const { examId, token, studentName, nisn, className } = req.body as {
      examId?: string;
      token?: string;
      studentName?: string;
      nisn?: string;
      className?: string;
    };

    if (!examId || !token || !studentName?.trim() || !nisn?.trim() || !className?.trim()) {
      res.status(400).json({ error: 'Lengkapi paket ujian, nama lengkap, NISN/No. Absen, kelas, dan token ujian.' });
      return;
    }

    const exam = store.exams.find((e) => e.id === examId);
    if (!exam || !exam.isActive) {
      res.status(404).json({ error: 'Paket ujian tidak ditemukan atau sedang nonaktif.' });
      return;
    }

    if (exam.token.trim().toUpperCase() !== token.trim().toUpperCase()) {
      res.status(401).json({ error: 'Token ujian tidak sesuai. Periksa kembali token dari guru/pengawas.' });
      return;
    }

    if (exam.questions.length === 0) {
      res.status(400).json({ error: 'Paket ujian belum memiliki soal. Hubungi operator sekolah.' });
      return;
    }

    const cleanName = studentName.trim();
    const cleanNisn = nisn.trim();
    const cleanClass = className.trim();
    const nowIso = new Date().toISOString();

    // Lock exam: block re-entry if student already completed this exam
    const alreadySubmitted = store.submissions.some(
      (s) =>
        s.examId === exam.id &&
        s.nisn.trim().toLowerCase() === cleanNisn.toLowerCase()
    );
    const completedSession = store.examSessions.find(
      (s) =>
        s.status === 'completed' &&
        s.examId === exam.id &&
        s.nisn.trim().toLowerCase() === cleanNisn.toLowerCase()
    );
    if (alreadySubmitted || completedSession) {
      res.status(403).json({
        error:
          'Anda sudah menyelesaikan ujian ini dan sesi ujian telah dikunci. Siswa tidak dapat mengerjakan ulang ujian yang sama.',
        locked: true,
      });
      return;
    }

    upsertStudentRecord(store, {
      nisn: cleanNisn,
      studentName: cleanName,
      className: cleanClass,
      examId: exam.id,
      activeAt: nowIso,
    });

    // Resume existing in-progress session so student cannot reset timer or lose answers
    let activeSession = store.examSessions.find(
      (s) =>
        s.status === 'in_progress' &&
        s.examId === exam.id &&
        s.nisn.trim().toLowerCase() === cleanNisn.toLowerCase()
    );

    if (activeSession) {
      activeSession.lastSeenAt = nowIso;
      activeSession.studentName = cleanName;
      activeSession.className = cleanClass;
      if (!activeSession.sessionSecret) {
        activeSession.sessionSecret = crypto.randomBytes(24).toString('hex');
      }
      appendActivityLog(store, {
        sessionId: activeSession.sessionId,
        examId: exam.id,
        nisn: cleanNisn,
        studentName: cleanName,
        className: cleanClass,
        action: 'session_resumed',
        detail: `Siswa melanjutkan sesi ujian ${exam.subject}`,
        occurredAt: nowIso,
      });
    } else {
      activeSession = {
        sessionId: `ses-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`,
        sessionSecret: crypto.randomBytes(24).toString('hex'),
        examId: exam.id,
        examTitle: exam.title,
        subject: exam.subject,
        grade: exam.grade,
        studentName: cleanName,
        nisn: cleanNisn,
        className: cleanClass,
        startedAt: nowIso,
        lastSeenAt: nowIso,
        durationMinutes: exam.durationMinutes,
        status: 'in_progress',
        answeredCount: 0,
        totalQuestions: exam.questions.length,
        answers: {},
        flagged: {},
        violationCount: 0,
        violations: [],
        teacherNotified: false,
      };
      store.examSessions = pruneExamSessions([activeSession, ...store.examSessions]);
      appendActivityLog(store, {
        sessionId: activeSession.sessionId,
        examId: exam.id,
        nisn: cleanNisn,
        studentName: cleanName,
        className: cleanClass,
        action: 'session_started',
        detail: `Siswa mulai mengerjakan ${exam.subject} (${exam.title})`,
        occurredAt: nowIso,
      });
    }
    saveStore(store);

    res.json({
      sessionId: activeSession.sessionId,
      sessionSecret: activeSession.sessionSecret,
      examId: exam.id,
      title: exam.title,
      subject: exam.subject,
      grade: exam.grade,
      durationMinutes: exam.durationMinutes,
      showResultToStudent: exam.showResultToStudent,
      token: exam.token,
      studentName: activeSession.studentName,
      nisn: activeSession.nisn,
      className: activeSession.className,
      startedAt: activeSession.startedAt,
      questions: exam.questions.map(toPublicQuestion),
      restoredAnswers: activeSession.answers,
      restoredFlagged: activeSession.flagged,
      restoredViolationCount: activeSession.violationCount,
      restoredViolations: activeSession.violations,
      serverTime: new Date().toISOString(),
    });
  });

  // Resume active session after browser refresh / reconnect
  app.post('/api/exam-sessions/resume', (req, res) => {
    const store = ensureStore();
    finalizeExpiredSessions(store);
    const { sessionId, examId, nisn, token, isReload } = req.body as {
      sessionId?: string;
      examId?: string;
      nisn?: string;
      token?: string;
      isReload?: boolean;
    };

    if (!sessionId || !examId || !nisn?.trim() || !token?.trim()) {
      res.status(400).json({ error: 'Data sesi ujian tidak lengkap.' });
      return;
    }

    const exam = store.exams.find((e) => e.id === examId);
    if (!exam || !exam.isActive) {
      res.status(404).json({ error: 'Paket ujian sudah tidak aktif.' });
      return;
    }

    if (exam.token.trim().toUpperCase() !== token.trim().toUpperCase()) {
      res.status(401).json({ error: 'Token sesi ujian tidak valid.' });
      return;
    }

    const anySession = store.examSessions.find(
      (s) =>
        s.sessionId === sessionId &&
        s.examId === examId &&
        s.nisn.trim().toLowerCase() === nisn.trim().toLowerCase()
    );

    const existingSubmission = store.submissions.find(
      (s) =>
        s.sessionId === sessionId ||
        (s.examId === examId && s.nisn.trim().toLowerCase() === nisn.trim().toLowerCase())
    );

    if (anySession?.status === 'completed' || existingSubmission) {
      let completedResult: (Submission & { showResultToStudent?: boolean }) | undefined;
      if (existingSubmission) {
        const graded = gradeExamSubmission(exam, existingSubmission.answers ?? {}, false);
        completedResult = {
          ...existingSubmission,
          showResultToStudent: exam.showResultToStudent,
          breakdown: exam.showResultToStudent ? graded.breakdown : undefined,
        };
      }
      res.status(409).json({
        error: 'Ujian ini sudah selesai dan dikunci oleh sistem.',
        locked: true,
        completedResult,
      });
      return;
    }

    const session = anySession && anySession.status === 'in_progress' ? anySession : null;
    if (!session) {
      res.status(404).json({ error: 'Sesi ujian tidak ditemukan atau sudah selesai.' });
      return;
    }

    if (!session.sessionSecret) {
      session.sessionSecret = crypto.randomBytes(24).toString('hex');
    }

    if (isReload) {
      recordSessionViolation(session, 'page_refresh', 'Siswa melakukan refresh halaman ujian');
      appendActivityLog(store, {
        sessionId: session.sessionId,
        examId: exam.id,
        nisn: session.nisn,
        studentName: session.studentName,
        className: session.className,
        action: 'violation',
        detail: `Refresh halaman ujian (Peringatan ke-${session.violationCount})`,
      });
    } else {
      session.lastSeenAt = new Date().toISOString();
      appendActivityLog(store, {
        sessionId: session.sessionId,
        examId: exam.id,
        nisn: session.nisn,
        studentName: session.studentName,
        className: session.className,
        action: 'session_resumed',
        detail: 'Sesi ujian dipulihkan setelah koneksi terhubung kembali',
      });
    }
    upsertStudentRecord(store, {
      nisn: session.nisn,
      studentName: session.studentName,
      className: session.className,
      examId: exam.id,
      activeAt: session.lastSeenAt,
    });
    saveStore(store);

    res.json({
      sessionId: session.sessionId,
      sessionSecret: session.sessionSecret,
      examId: exam.id,
      title: exam.title,
      subject: exam.subject,
      grade: exam.grade,
      durationMinutes: exam.durationMinutes,
      showResultToStudent: exam.showResultToStudent,
      token: exam.token,
      studentName: session.studentName,
      nisn: session.nisn,
      className: session.className,
      startedAt: session.startedAt,
      questions: exam.questions.map(toPublicQuestion),
      restoredAnswers: session.answers,
      restoredFlagged: session.flagged,
      restoredViolationCount: session.violationCount,
      restoredViolations: session.violations,
      resumedAfterReload: Boolean(isReload),
      serverTime: new Date().toISOString(),
    });
  });

  // Auto-save student answers & heartbeat during active exam
  app.post('/api/exam-sessions/sync', (req, res) => {
    const store = ensureStore();
    const { sessionId, sessionSecret, examId, nisn, answers, flagged } = req.body as {
      sessionId?: string;
      sessionSecret?: string;
      examId?: string;
      nisn?: string;
      answers?: Record<string, StudentAnswerValue>;
      flagged?: Record<string, boolean>;
    };

    if (!sessionId || !examId || !nisn?.trim()) {
      res.status(400).json({ error: 'Identitas sesi tidak lengkap.' });
      return;
    }

    const session = store.examSessions.find(
      (s) =>
        s.sessionId === sessionId &&
        s.examId === examId &&
        s.nisn.trim().toLowerCase() === nisn.trim().toLowerCase() &&
        s.status === 'in_progress'
    );

    if (!session) {
      res.status(404).json({ error: 'Sesi ujian aktif tidak ditemukan.' });
      return;
    }

    if (!verifySessionSecret(session, sessionSecret)) {
      res.status(403).json({ error: 'Akses sesi ujian tidak valid.' });
      return;
    }

    const exam = store.exams.find((e) => e.id === examId);
    const safeAnswers = answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : session.answers;
    const safeFlagged = flagged && typeof flagged === 'object' && !Array.isArray(flagged) ? flagged : session.flagged;

    session.answers = safeAnswers;
    session.flagged = safeFlagged;
    session.answeredCount = exam ? countAnsweredQuestions(exam, safeAnswers) : Object.keys(safeAnswers).length;
    session.lastSeenAt = new Date().toISOString();
    upsertStudentRecord(store, {
      nisn: session.nisn,
      studentName: session.studentName,
      className: session.className,
      examId: session.examId,
      activeAt: session.lastSeenAt,
    });
    saveStore(store);

    res.json({
      ok: true,
      lastSeenAt: session.lastSeenAt,
      answeredCount: session.answeredCount,
      totalQuestions: session.totalQuestions,
    });
  });

  // Lightweight heartbeat endpoint for live monitoring connection status
  app.post('/api/exam-sessions/heartbeat', (req, res) => {
    const store = ensureStore();
    const { sessionId, sessionSecret, examId, nisn } = req.body as {
      sessionId?: string;
      sessionSecret?: string;
      examId?: string;
      nisn?: string;
    };

    if (!sessionId || !examId || !nisn?.trim()) {
      res.status(400).json({ error: 'Identitas sesi tidak lengkap.' });
      return;
    }

    const session = store.examSessions.find(
      (s) =>
        s.sessionId === sessionId &&
        s.examId === examId &&
        s.nisn.trim().toLowerCase() === nisn.trim().toLowerCase() &&
        s.status === 'in_progress'
    );

    if (!session) {
      res.status(404).json({ error: 'Sesi ujian aktif tidak ditemukan.' });
      return;
    }

    if (!verifySessionSecret(session, sessionSecret)) {
      res.status(403).json({ error: 'Akses sesi ujian tidak valid.' });
      return;
    }

    session.lastSeenAt = new Date().toISOString();
    saveStore(store);

    res.json({
      ok: true,
      lastSeenAt: session.lastSeenAt,
      serverTime: session.lastSeenAt,
    });
  });

  // Record anti-cheating violation for an active student exam session
  app.post('/api/exam-sessions/violation', (req, res) => {
    const store = ensureStore();
    const { sessionId, sessionSecret, examId, nisn, type, details } = req.body as {
      sessionId?: string;
      sessionSecret?: string;
      examId?: string;
      nisn?: string;
      type?: ViolationType;
      details?: string;
    };

    if (!sessionId || !examId || !nisn?.trim() || !type || !VALID_VIOLATION_TYPES.has(type)) {
      res.status(400).json({ error: 'Data pelanggaran tidak valid.' });
      return;
    }

    const session = store.examSessions.find(
      (s) =>
        s.sessionId === sessionId &&
        s.examId === examId &&
        s.nisn.trim().toLowerCase() === nisn.trim().toLowerCase() &&
        s.status === 'in_progress'
    );

    if (!session) {
      res.status(404).json({ error: 'Sesi ujian aktif tidak ditemukan.' });
      return;
    }

    if (!verifySessionSecret(session, sessionSecret)) {
      res.status(403).json({ error: 'Akses sesi ujian tidak valid.' });
      return;
    }

    const result = recordSessionViolation(session, type, typeof details === 'string' ? details : undefined);
    if (result.added) {
      appendActivityLog(store, {
        sessionId: session.sessionId,
        examId: session.examId,
        nisn: session.nisn,
        studentName: session.studentName,
        className: session.className,
        action: 'violation',
        detail: `${result.violation.label} (Peringatan ke-${result.violation.warningNumber})`,
        occurredAt: result.violation.occurredAt,
      });
    }
    saveStore(store);

    res.json({
      added: result.added,
      violationCount: session.violationCount,
      teacherNotified: session.teacherNotified,
      violation: result.violation,
    });
  });

  // Grade & record exam submission server-side
  app.post('/api/submissions', (req, res) => {
    const store = ensureStore();
    finalizeExpiredSessions(store);
    const {
      sessionId,
      sessionSecret,
      examId,
      token,
      studentName,
      nisn,
      className,
      answers,
      startedAt,
      tabSwitches,
      completionReason,
    } = req.body as {
      sessionId?: string;
      sessionSecret?: string;
      examId?: string;
      token?: string;
      studentName?: string;
      nisn?: string;
      className?: string;
      answers?: Record<string, StudentAnswerValue>;
      startedAt?: string;
      tabSwitches?: number;
      completionReason?: 'manual' | 'timeout';
    };

    if (!examId || !token || !studentName?.trim() || !nisn?.trim() || !className?.trim()) {
      res.status(400).json({ error: 'Data pengiriman jawaban tidak lengkap.' });
      return;
    }

    const exam = store.exams.find((e) => e.id === examId);
    if (!exam) {
      res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
      return;
    }

    if (exam.token.trim().toUpperCase() !== token.trim().toUpperCase()) {
      res.status(401).json({ error: 'Token ujian tidak valid untuk pengiriman jawaban.' });
      return;
    }

    const cleanNisn = nisn.trim();
    const existingSubmission = store.submissions.find(
      (s) =>
        (sessionId && s.sessionId === sessionId) ||
        (s.examId === exam.id && s.nisn.trim().toLowerCase() === cleanNisn.toLowerCase())
    );
    const completedSession = store.examSessions.find(
      (s) =>
        s.status === 'completed' &&
        ((sessionId && s.sessionId === sessionId) ||
          (s.examId === exam.id && s.nisn.trim().toLowerCase() === cleanNisn.toLowerCase()))
    );
    if (existingSubmission || completedSession) {
      let existingView: (Submission & { showResultToStudent?: boolean }) | undefined;
      if (existingSubmission && sessionId && existingSubmission.sessionId === sessionId) {
        const graded = gradeExamSubmission(exam, existingSubmission.answers ?? {}, false);
        existingView = {
          ...existingSubmission,
          showResultToStudent: exam.showResultToStudent,
          breakdown: exam.showResultToStudent ? graded.breakdown : undefined,
        };
      }
      res.status(409).json({
        error: 'Jawaban ujian ini sudah dikirim dan dikunci sebelumnya.',
        locked: true,
        submission: existingView,
      });
      return;
    }

    const matchedSession = store.examSessions.find(
      (s) =>
        s.status === 'in_progress' &&
        ((sessionId && s.sessionId === sessionId) ||
          (s.examId === exam.id && s.nisn.trim().toLowerCase() === cleanNisn.toLowerCase()))
    );

    if (matchedSession && !verifySessionSecret(matchedSession, sessionSecret)) {
      res.status(403).json({ error: 'Akses sesi ujian tidak valid.' });
      return;
    }

    const safeAnswers =
      answers && typeof answers === 'object' && !Array.isArray(answers)
        ? answers
        : matchedSession?.answers ?? {};
    const graded = gradeExamSubmission(exam, safeAnswers, false);
    const {
      breakdown,
      correctCount,
      wrongCount,
      partialCount,
      unansweredCount,
      totalScore,
      maxScore,
      score,
      resultLabel,
    } = graded;

    const totalQuestions = exam.questions.length;

    const authoritativeStart = matchedSession?.startedAt || startedAt || new Date().toISOString();
    const startTimeMs = Date.parse(authoritativeStart);
    const nowMs = Date.now();
    const rawElapsedSec = Number.isFinite(startTimeMs)
      ? Math.max(1, Math.round((nowMs - startTimeMs) / 1000))
      : 1;
    const maxDurationSec = exam.durationMinutes * 60;
    const durationSeconds = Math.min(rawElapsedSec, maxDurationSec);
    const resolvedCompletionReason: 'manual' | 'timeout' =
      completionReason === 'timeout' || rawElapsedSec >= maxDurationSec ? 'timeout' : 'manual';

    const totalViolations = Math.max(
      typeof tabSwitches === 'number' && tabSwitches >= 0 ? tabSwitches : 0,
      matchedSession?.violationCount ?? 0
    );

    const nowIso = new Date().toISOString();
    const resolvedSessionId =
      matchedSession?.sessionId ||
      sessionId ||
      `ses-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;

    const submission: Submission = {
      id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      sessionId: resolvedSessionId,
      examId: exam.id,
      examTitle: exam.title,
      subject: exam.subject,
      studentName: studentName.trim(),
      nisn: cleanNisn,
      className: className.trim(),
      score,
      totalScore,
      maxScore,
      resultLabel,
      correctCount,
      wrongCount,
      partialCount,
      unansweredCount,
      totalQuestions,
      durationSeconds,
      tabSwitches: totalViolations,
      startedAt: authoritativeStart,
      submittedAt: nowIso,
      completionReason: resolvedCompletionReason,
      answers: safeAnswers,
    };

    const answeredCount = totalQuestions - unansweredCount;
    if (matchedSession) {
      matchedSession.status = 'completed';
      matchedSession.completionReason = resolvedCompletionReason;
      matchedSession.submittedAt = nowIso;
      matchedSession.lastSeenAt = nowIso;
      matchedSession.durationSeconds = durationSeconds;
      matchedSession.answers = safeAnswers;
      matchedSession.answeredCount = answeredCount;
      matchedSession.correctCount = correctCount;
      matchedSession.wrongCount = wrongCount;
      matchedSession.unansweredCount = unansweredCount;
      matchedSession.score = score;
    } else {
      store.examSessions = pruneExamSessions([
        {
          sessionId: resolvedSessionId,
          sessionSecret: crypto.randomBytes(24).toString('hex'),
          examId: exam.id,
          examTitle: exam.title,
          subject: exam.subject,
          grade: exam.grade,
          studentName: studentName.trim(),
          nisn: cleanNisn,
          className: className.trim(),
          startedAt: authoritativeStart,
          lastSeenAt: nowIso,
          durationMinutes: exam.durationMinutes,
          status: 'completed',
          completionReason: resolvedCompletionReason,
          submittedAt: nowIso,
          durationSeconds,
          answeredCount,
          totalQuestions,
          correctCount,
          wrongCount,
          unansweredCount,
          score,
          answers: safeAnswers,
          flagged: {},
          violationCount: totalViolations,
          violations: [],
          teacherNotified: totalViolations >= 3,
        },
        ...store.examSessions,
      ]);
    }

    upsertStudentRecord(store, {
      nisn: cleanNisn,
      studentName: studentName.trim(),
      className: className.trim(),
      examId: exam.id,
      activeAt: nowIso,
    });
    appendActivityLog(store, {
      sessionId: resolvedSessionId,
      examId: exam.id,
      nisn: cleanNisn,
      studentName: studentName.trim(),
      className: className.trim(),
      action: 'exam_completed',
      detail: `Ujian selesai (${resolvedCompletionReason === 'timeout' ? 'waktu habis' : 'manual'}). Nilai: ${score}`,
      occurredAt: nowIso,
    });

    store.submissions.unshift(submission);
    saveStore(store);

    res.status(201).json({
      ...submission,
      showResultToStudent: exam.showResultToStudent,
      breakdown: exam.showResultToStudent ? breakdown : undefined,
    });
  });

  // Operator login verification
  app.post('/api/admin/login', (req, res) => {
    const store = ensureStore();
    const { pin } = req.body as { pin?: string };
    if (!pin || pin.trim() !== getExpectedPin(store)) {
      res.status(401).json({ error: 'PIN Operator salah. Default awal adalah 123456.' });
      return;
    }
    res.json({ authenticated: true });
  });

  // Operator: get full exams (with tokens & answer keys)
  app.get('/api/admin/exams', async (req, res) => {
    const authStore = ensureStore();
    if (!isAuthorizedOperator(req, authStore)) {
      res.status(401).json({ error: 'Akses ditolak. Diperlukan PIN Operator.' });
      return;
    }
    const store = await syncFromPublicSheetIfNeeded();
    res.setHeader('Cache-Control', 'no-store');
    res.json(store.exams);
  });

  // Operator: get admin settings (including spreadsheetId & sync status)
  app.get('/api/admin/settings', async (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak. Diperlukan PIN Operator.' });
      return;
    }
    const spreadsheetId = store.settings.spreadsheetId || DEFAULT_SPREADSHEET_ID;
    const publicReadEnabled = await checkPublicSpreadsheetReadable(spreadsheetId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      schoolName: store.settings.schoolName,
      academicYear: store.settings.academicYear,
      academicClasses: normalizeAcademicClasses(store.settings.academicClasses, DEFAULT_ACADEMIC_CLASSES),
      examTitleBanner: store.settings.examTitleBanner,
      themeColor: store.settings.themeColor ?? 'blue',
      heroImageDataUrl: store.settings.heroImageDataUrl || undefined,
      pageBgImageDataUrl: store.settings.pageBgImageDataUrl || undefined,
      logoDataUrl: store.settings.logoDataUrl || undefined,
      spreadsheetId,
      lastSheetsSyncAt: store.settings.lastSheetsSyncAt || undefined,
      publicReadEnabled,
    });
  });

  // Operator: create exam package
  app.post('/api/admin/exams', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }

    const body = req.body as Partial<ExamPackage>;
    if (!body.title?.trim() || !body.subject?.trim() || !body.grade?.trim() || !body.token?.trim()) {
      res.status(400).json({ error: 'Judul, mata pelajaran, kelas, dan token wajib diisi.' });
      return;
    }

    const created: ExamPackage = {
      id: `tka-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: body.title.trim(),
      subject: body.subject.trim(),
      grade: body.grade.trim(),
      durationMinutes: Number(body.durationMinutes) > 0 ? Number(body.durationMinutes) : 45,
      token: body.token.trim().toUpperCase(),
      isActive: body.isActive ?? true,
      showResultToStudent: body.showResultToStudent ?? true,
      description: body.description?.trim() || 'Paket soal Tes Kemampuan Akademik SDN 2 Nguneng.',
      questions: Array.isArray(body.questions) ? body.questions : [],
      updatedAt: new Date().toISOString(),
    };

    localModifiedExamIds.add(created.id);
    localDeletedExamIds.delete(created.id);
    store.exams.unshift(created);
    saveStore(store);
    res.status(201).json(created);
  });

  // Operator: update exam package or its questions
  app.put('/api/admin/exams/:id', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }

    const idx = store.exams.findIndex((e) => e.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
      return;
    }

    const existing = store.exams[idx];
    const body = req.body as Partial<ExamPackage>;
    const updated: ExamPackage = {
      ...existing,
      title: body.title !== undefined ? body.title.trim() : existing.title,
      subject: body.subject !== undefined ? body.subject.trim() : existing.subject,
      grade: body.grade !== undefined ? body.grade.trim() : existing.grade,
      durationMinutes:
        body.durationMinutes !== undefined && Number(body.durationMinutes) > 0
          ? Number(body.durationMinutes)
          : existing.durationMinutes,
      token: body.token !== undefined ? body.token.trim().toUpperCase() : existing.token,
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive,
      showResultToStudent:
        body.showResultToStudent !== undefined
          ? Boolean(body.showResultToStudent)
          : existing.showResultToStudent,
      description: body.description !== undefined ? body.description.trim() : existing.description,
      questions: Array.isArray(body.questions) ? body.questions : existing.questions,
      updatedAt: new Date().toISOString(),
    };

    localModifiedExamIds.add(updated.id);
    store.exams[idx] = updated;
    saveStore(store);
    res.json(updated);
  });

  // Operator: delete exam package
  app.delete('/api/admin/exams/:id', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }

    const next = store.exams.filter((e) => e.id !== req.params.id);
    if (next.length === store.exams.length) {
      res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
      return;
    }

    localModifiedExamIds.delete(req.params.id);
    localDeletedExamIds.add(req.params.id);
    store.exams = next;
    saveStore(store);
    res.json({ deleted: true });
  });

  // Operator: download Excel (.xlsx) question template
  app.get('/api/admin/template-excel', (_req, res) => {
    const buffer = Buffer.from(createExcelTemplateBuffer());
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="template-soal-cbt-sdn2nguneng.xlsx"');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(buffer.length));
    res.end(buffer);
  });

  // Operator: parse or auto-generate questions+answers from Word (.docx), PDF, or Excel (.xlsx/.xls/.csv)
  app.post('/api/admin/import-questions', async (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak. Diperlukan PIN Operator.' });
      return;
    }

    const { fileName, mimeType, base64Data, mode, targetCount, composition } = req.body as {
      fileName?: string;
      mimeType?: string;
      base64Data?: string;
      mode?: ImportMode;
      targetCount?: number;
      composition?: QuestionComposition;
    };

    if (!fileName || !base64Data) {
      res.status(400).json({ error: 'File dokumen belum dipilih atau kosong.' });
      return;
    }

    try {
      const result = await parseOrGenerateQuestionsFromFile({
        fileName,
        mimeType: mimeType || '',
        base64Data,
        mode: mode === 'generate' ? 'generate' : 'extract',
        targetCount,
        composition,
      });
      res.json({
        questions: result.questions,
        sourceType: result.sourceType,
        count: result.questions.length,
      });
    } catch (err) {
      if (err instanceof UpstreamBusyError) {
        res.status(err.statusCode).json({ error: err.message, retryable: true });
        return;
      }
      const message = err instanceof Error ? err.message : 'Gagal memproses file soal.';
      res.status(422).json({ error: message });
    }
  });

  // Operator: append imported/generated questions into an existing exam
  app.post('/api/admin/exams/:id/append-questions', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }

    const idx = store.exams.findIndex((e) => e.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
      return;
    }

    const { questions, replaceAll } = req.body as {
      questions?: Question[];
      replaceAll?: boolean;
    };

    if (!Array.isArray(questions) || questions.length === 0) {
      res.status(400).json({ error: 'Daftar soal yang akan ditambahkan kosong.' });
      return;
    }

    const existing = store.exams[idx];
    const updated: ExamPackage = {
      ...existing,
      questions: replaceAll ? questions : [...existing.questions, ...questions],
      updatedAt: new Date().toISOString(),
    };

    localModifiedExamIds.add(updated.id);
    store.exams[idx] = updated;
    saveStore(store);
    res.json(updated);
  });

  // Operator: list all student submissions
  app.get('/api/admin/submissions', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    finalizeExpiredSessions(store);
    res.setHeader('Cache-Control', 'no-store');
    res.json(store.submissions);
  });

  // Operator: detailed per-question breakdown (including partial scores & answer keys) for a submission
  app.get('/api/admin/submissions/:id', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    const sub = store.submissions.find((s) => s.id === req.params.id);
    if (!sub) {
      res.status(404).json({ error: 'Data hasil ujian tidak ditemukan.' });
      return;
    }
    const exam = store.exams.find((e) => e.id === sub.examId);
    const graded = exam ? gradeExamSubmission(exam, sub.answers ?? {}, true) : null;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      submission: {
        ...sub,
        totalScore: sub.totalScore ?? graded?.totalScore ?? sub.correctCount,
        maxScore: sub.maxScore ?? graded?.maxScore ?? sub.totalQuestions,
        resultLabel: sub.resultLabel ?? getResultPredicate(sub.score),
      },
      breakdown: graded?.breakdown ?? [],
    });
  });

  // Operator: delete a single submission (reset student attempt & unlock exam)
  app.delete('/api/admin/submissions/:id', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    const target = store.submissions.find((s) => s.id === req.params.id);
    store.submissions = store.submissions.filter((s) => s.id !== req.params.id);
    if (target) {
      store.examSessions = store.examSessions.filter(
        (ses) =>
          !(
            ses.examId === target.examId &&
            ses.nisn.trim().toLowerCase() === target.nisn.trim().toLowerCase()
          )
      );
      appendActivityLog(store, {
        sessionId: target.sessionId || target.id,
        examId: target.examId,
        nisn: target.nisn,
        studentName: target.studentName,
        className: target.className,
        action: 'session_reset',
        detail: 'Guru mereset hasil & membuka kunci ujian peserta',
      });
    }
    saveStore(store);
    res.json({ deleted: true });
  });

  // Operator & Teacher: Live Exam Monitoring & Anti-Cheating Logs
  app.get('/api/admin/monitoring', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak. Diperlukan PIN Operator.' });
      return;
    }
    finalizeExpiredSessions(store);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      sessions: store.examSessions.map(sanitizeSessionForAdmin),
      students: store.students,
      serverTime: new Date().toISOString(),
    });
  });

  // Operator & Teacher: List persisted students and activity logs
  app.get('/api/admin/students', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ students: store.students, activityLogs: store.activityLogs });
  });

  // Operator & Teacher: Acknowledge violation alert / add note
  app.post('/api/admin/monitoring/:sessionId/acknowledge', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    const session = store.examSessions.find((s) => s.sessionId === req.params.sessionId);
    if (!session) {
      res.status(404).json({ error: 'Sesi ujian tidak ditemukan.' });
      return;
    }
    const { teacherNote } = (req.body ?? {}) as { teacherNote?: string };
    session.acknowledgedByTeacher = true;
    if (typeof teacherNote === 'string') {
      session.teacherNote = teacherNote.trim().slice(0, 300);
    }
    saveStore(store);
    res.json(sanitizeSessionForAdmin(session));
  });

  // Operator & Teacher: Reset warnings for a student session
  app.post('/api/admin/monitoring/:sessionId/reset-warnings', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    const session = store.examSessions.find((s) => s.sessionId === req.params.sessionId);
    if (!session) {
      res.status(404).json({ error: 'Sesi ujian tidak ditemukan.' });
      return;
    }
    session.violationCount = 0;
    session.violations = [];
    session.teacherNotified = false;
    session.acknowledgedByTeacher = true;
    saveStore(store);
    res.json(sanitizeSessionForAdmin(session));
  });

  // Operator & Teacher: Delete a monitoring session log
  app.delete('/api/admin/monitoring/:sessionId', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }
    const before = store.examSessions.length;
    store.examSessions = store.examSessions.filter((s) => s.sessionId !== req.params.sessionId);
    if (store.examSessions.length === before) {
      res.status(404).json({ error: 'Sesi ujian tidak ditemukan.' });
      return;
    }
    saveStore(store);
    res.json({ deleted: true });
  });

  // Operator: update school settings, appearance & PIN
  app.put('/api/settings', (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak.' });
      return;
    }

    const body = req.body as Partial<SchoolSettings>;
    const allowedThemes = new Set(['blue', 'emerald', 'rose', 'indigo', 'amber', 'slate']);
    const nextTheme =
      body.themeColor && allowedThemes.has(body.themeColor)
        ? body.themeColor
        : store.settings.themeColor ?? 'blue';

    const sanitizeImageField = (
      incoming: string | undefined,
      existing: string | undefined
    ): string | undefined => {
      if (incoming === undefined) return existing;
      const trimmed = incoming.trim();
      if (trimmed === '') return undefined;
      if (trimmed.startsWith('data:image/')) return trimmed;
      return existing;
    };

    let nextSpreadsheetId = store.settings.spreadsheetId || DEFAULT_SPREADSHEET_ID;
    if (body.spreadsheetId !== undefined && body.spreadsheetId.trim() !== '') {
      try {
        nextSpreadsheetId = extractSpreadsheetId(body.spreadsheetId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Format ID Spreadsheet tidak valid.';
        res.status(400).json({ error: msg });
        return;
      }
    }

    let nextAcademicClasses = normalizeAcademicClasses(
      store.settings.academicClasses,
      DEFAULT_ACADEMIC_CLASSES
    );
    if (body.academicClasses !== undefined) {
      if (!Array.isArray(body.academicClasses)) {
        res.status(400).json({ error: 'Format daftar kelas tidak valid.' });
        return;
      }
      const seen = new Set<string>();
      const cleaned: string[] = [];
      for (const raw of body.academicClasses) {
        if (typeof raw !== 'string' || !raw.trim()) {
          res.status(400).json({ error: 'Nama kelas tidak boleh kosong.' });
          return;
        }
        const trimmed = raw.trim();
        const key = trimmed.toLowerCase();
        if (seen.has(key)) {
          res.status(400).json({ error: `Nama kelas "${trimmed}" duplikat.` });
          return;
        }
        seen.add(key);
        cleaned.push(trimmed);
      }
      if (cleaned.length === 0) {
        res.status(400).json({ error: 'Daftar kelas tidak boleh kosong (minimal 1 kelas).' });
        return;
      }
      nextAcademicClasses = cleaned;
    }

    store.settings = {
      schoolName: body.schoolName?.trim() || store.settings.schoolName,
      academicYear: body.academicYear?.trim() || store.settings.academicYear,
      academicClasses: nextAcademicClasses,
      examTitleBanner: body.examTitleBanner?.trim() || store.settings.examTitleBanner,
      operatorPin:
        body.operatorPin && body.operatorPin.trim().length >= 4
          ? body.operatorPin.trim()
          : store.settings.operatorPin,
      themeColor: nextTheme,
      heroImageDataUrl: sanitizeImageField(body.heroImageDataUrl, store.settings.heroImageDataUrl),
      pageBgImageDataUrl: sanitizeImageField(body.pageBgImageDataUrl, store.settings.pageBgImageDataUrl),
      logoDataUrl: sanitizeImageField(body.logoDataUrl, store.settings.logoDataUrl),
      spreadsheetId: nextSpreadsheetId,
      lastSheetsSyncAt: store.settings.lastSheetsSyncAt,
    };
    saveStore(store);

    res.json({
      schoolName: store.settings.schoolName,
      academicYear: store.settings.academicYear,
      academicClasses: store.settings.academicClasses,
      examTitleBanner: store.settings.examTitleBanner,
      themeColor: store.settings.themeColor ?? 'blue',
      heroImageDataUrl: store.settings.heroImageDataUrl || undefined,
      pageBgImageDataUrl: store.settings.pageBgImageDataUrl || undefined,
      logoDataUrl: store.settings.logoDataUrl || undefined,
      spreadsheetId: store.settings.spreadsheetId || DEFAULT_SPREADSHEET_ID,
      lastSheetsSyncAt: store.settings.lastSheetsSyncAt || undefined,
    });
  });

  function extractBearerToken(req: express.Request): string | null {
    const authHeader = req.header('authorization') || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : null;
  }

  // Operator: inspect Google Spreadsheet metadata
  app.post('/api/sheets/inspect', async (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak. Diperlukan PIN Operator.' });
      return;
    }
    const accessToken = extractBearerToken(req);
    if (!accessToken) {
      res.status(401).json({ error: 'Silakan Sign in with Google terlebih dahulu.' });
      return;
    }

    try {
      const targetId =
        (req.body as { spreadsheetId?: string })?.spreadsheetId ||
        store.settings.spreadsheetId ||
        DEFAULT_SPREADSHEET_ID;
      const meta = await inspectSpreadsheet(targetId, accessToken);
      res.json(meta);
    } catch (err) {
      if (err instanceof SheetsApiError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Gagal memeriksa Google Spreadsheet.' });
    }
  });

  // Operator: push all settings, exams, questions, and student submissions to Google Sheets
  app.post('/api/sheets/push', async (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak. Diperlukan PIN Operator.' });
      return;
    }
    const accessToken = extractBearerToken(req);
    if (!accessToken) {
      res.status(401).json({ error: 'Silakan Sign in with Google terlebih dahulu.' });
      return;
    }

    try {
      const targetId =
        (req.body as { spreadsheetId?: string })?.spreadsheetId ||
        store.settings.spreadsheetId ||
        DEFAULT_SPREADSHEET_ID;
      const result = await pushStoreToSpreadsheet(targetId, accessToken, store);

      store.settings.spreadsheetId = result.spreadsheetId;
      store.settings.lastSheetsSyncAt = result.syncedAt;
      localModifiedExamIds.clear();
      localDeletedExamIds.clear();
      lastPublicSheetCheckAt = Date.now();
      saveStore(store);

      res.json(result);
    } catch (err) {
      if (err instanceof SheetsApiError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Gagal menyimpan data ke Google Spreadsheet.' });
    }
  });

  // Operator: pull all settings, exams, questions, and student submissions from Google Sheets
  app.post('/api/sheets/pull', async (req, res) => {
    const store = ensureStore();
    if (!isAuthorizedOperator(req, store)) {
      res.status(401).json({ error: 'Akses ditolak. Diperlukan PIN Operator.' });
      return;
    }
    const accessToken = extractBearerToken(req);
    if (!accessToken) {
      res.status(401).json({ error: 'Silakan Sign in with Google terlebih dahulu.' });
      return;
    }

    try {
      const { spreadsheetId: bodySheetId, onlyIfDefault } = (req.body ?? {}) as {
        spreadsheetId?: string;
        onlyIfDefault?: boolean;
      };
      if (onlyIfDefault) {
        const seedIds = new Set(SEED_EXAMS.map((s) => s.id));
        const hasCustomOrEdited =
          localModifiedExamIds.size > 0 ||
          store.exams.some((ex) => !seedIds.has(ex.id));
        if (hasCustomOrEdited) {
          res.json({ skipped: true });
          return;
        }
      }

      const targetId =
        bodySheetId ||
        store.settings.spreadsheetId ||
        DEFAULT_SPREADSHEET_ID;
      const result = await pullStoreFromSpreadsheet(targetId, accessToken, store);

      localModifiedExamIds.clear();
      localDeletedExamIds.clear();
      lastPublicSheetCheckAt = Date.now();
      const freshStore = ensureStore();
      saveStore({
        ...result.nextStore,
        examSessions: freshStore.examSessions,
        students: freshStore.students,
        activityLogs: freshStore.activityLogs,
      });

      const publicReadEnabled = await checkPublicSpreadsheetReadable(result.spreadsheetId);

      res.json({
        spreadsheetId: result.spreadsheetId,
        spreadsheetTitle: result.spreadsheetTitle,
        counts: result.counts,
        settings: {
          schoolName: result.nextStore.settings.schoolName,
          academicYear: result.nextStore.settings.academicYear,
          academicClasses: normalizeAcademicClasses(
            result.nextStore.settings.academicClasses,
            DEFAULT_ACADEMIC_CLASSES
          ),
          examTitleBanner: result.nextStore.settings.examTitleBanner,
          themeColor: result.nextStore.settings.themeColor ?? 'blue',
          heroImageDataUrl: result.nextStore.settings.heroImageDataUrl || undefined,
          pageBgImageDataUrl: result.nextStore.settings.pageBgImageDataUrl || undefined,
          logoDataUrl: result.nextStore.settings.logoDataUrl || undefined,
          spreadsheetId: result.nextStore.settings.spreadsheetId || DEFAULT_SPREADSHEET_ID,
          lastSheetsSyncAt: result.nextStore.settings.lastSheetsSyncAt || undefined,
          publicReadEnabled,
        },
      });
    } catch (err) {
      if (err instanceof SheetsApiError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Gagal memuat data dari Google Spreadsheet.' });
    }
  });

  const httpServer = http.createServer(app);

  // Vite middleware for development or static serving for production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const transformed = await vite.transformRequest('/@vite/client');
        if (!transformed) return next();
        const patched = transformed.code
          .replaceAll('await wsTransport.connect(handlers);', 'return;')
          .replaceAll('await wsTransport.disconnect();', 'return;')
          .replaceAll('wsTransport.send(data);', 'return;');
        res.setHeader('Content-Type', 'application/javascript');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`CBT TKA SDN 2 Nguneng server running at http://localhost:${PORT}`);
  });
}

startServer();
