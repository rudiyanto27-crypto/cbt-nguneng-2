import * as XLSX from 'xlsx';
import { DEFAULT_ACADEMIC_CLASSES, normalizeAcademicClasses } from '../data/seedExams.ts';
import type {
  ExamPackage,
  Question,
  QuestionType,
  SchoolSettings,
  StatementItem,
  StudentAnswerValue,
  Submission,
  ThemePresetId,
} from '../types.ts';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const TAB_SETTINGS = 'Pengaturan';
const TAB_EXAMS = 'PaketUjian';
const TAB_QUESTIONS = 'BankSoal';
const TAB_SUBMISSIONS = 'NilaiSiswa';
const ALL_TABS = [TAB_SETTINGS, TAB_EXAMS, TAB_QUESTIONS, TAB_SUBMISSIONS] as const;

const MAX_CELL_CHUNK = 40000;
const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

export class SheetsApiError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'SheetsApiError';
    this.statusCode = statusCode;
  }
}

export function extractSpreadsheetId(rawInput: string): string {
  const trimmed = rawInput.trim();
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{10,120})/);
  const candidate = urlMatch ? urlMatch[1] : trimmed;
  if (!/^[a-zA-Z0-9_-]{10,120}$/.test(candidate)) {
    throw new SheetsApiError(
      'Format ID Spreadsheet tidak valid. Masukkan ID atau URL Google Spreadsheet yang benar.',
      400
    );
  }
  return candidate;
}

async function sheetsFetch<T>(
  url: string,
  accessToken: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }

  if (!res.ok) {
    const apiErr = (json as { error?: { message?: string; status?: string } })?.error;
    if (res.status === 401) {
      throw new SheetsApiError(
        'Sesi login Google Anda sudah kedaluwarsa. Silakan klik tombol Sign in with Google kembali.',
        401
      );
    }
    if (res.status === 403) {
      throw new SheetsApiError(
        'Akun Google Anda belum memiliki izin akses/edit ke Spreadsheet ini. Pastikan akun Google tersebut adalah pemilik atau editor Spreadsheet.',
        403
      );
    }
    if (res.status === 404) {
      throw new SheetsApiError(
        'Google Spreadsheet tidak ditemukan. Periksa kembali ID Spreadsheet yang dimasukkan.',
        404
      );
    }
    throw new SheetsApiError(
      apiErr?.message || `Gagal berkomunikasi dengan Google Sheets (${res.status}).`,
      res.status
    );
  }

  return json as T;
}

interface SpreadsheetMetadata {
  properties?: { title?: string };
  sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
}

export async function inspectSpreadsheet(
  rawSpreadsheetId: string,
  accessToken: string
): Promise<{ spreadsheetId: string; title: string; sheetTitles: string[] }> {
  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);
  const meta = await sheetsFetch<SpreadsheetMetadata>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties(sheetId,title)`,
    accessToken
  );

  const sheetTitles = (meta.sheets ?? [])
    .map((s) => s.properties?.title || '')
    .filter(Boolean);

  return {
    spreadsheetId,
    title: meta.properties?.title || 'Google Spreadsheet',
    sheetTitles,
  };
}

function chunkKeyValue(key: string, value: string | undefined): Array<[string, string]> {
  if (!value) return [];
  if (value.length <= MAX_CELL_CHUNK) {
    return [[key, value]];
  }
  const rows: Array<[string, string]> = [];
  let idx = 0;
  for (let pos = 0; pos < value.length; pos += MAX_CELL_CHUNK) {
    rows.push([`${key}__${idx}`, value.slice(pos, pos + MAX_CELL_CHUNK)]);
    idx += 1;
  }
  return rows;
}

function formatQuestionKey(q: Question): string {
  const qType = q.type ?? 'single';
  if (qType === 'complex') {
    return (q.correctIndices ?? []).map((i) => OPTION_LABELS[i] ?? '').filter(Boolean).join(', ');
  }
  if (qType === 'true_false') {
    return (q.statements ?? []).map((st) => (st.answer ? 'B' : 'S')).join(', ');
  }
  if (qType === 'match_agree') {
    return (q.statements ?? []).map((st) => (st.answer ? 'S' : 'TS')).join(', ');
  }
  return OPTION_LABELS[q.correctIndex ?? 0] ?? 'A';
}

export interface StoreSnapshot {
  settings: SchoolSettings;
  exams: ExamPackage[];
  submissions: Submission[];
}

export async function pushStoreToSpreadsheet(
  rawSpreadsheetId: string,
  accessToken: string,
  store: StoreSnapshot
): Promise<{
  spreadsheetId: string;
  spreadsheetTitle: string;
  syncedAt: string;
  counts: { exams: number; questions: number; submissions: number };
}> {
  const info = await inspectSpreadsheet(rawSpreadsheetId, accessToken);
  const { spreadsheetId, title, sheetTitles } = info;
  const existingSet = new Set(sheetTitles);

  const missingTabs = ALL_TABS.filter((tab) => !existingSet.has(tab));
  if (missingTabs.length > 0) {
    await sheetsFetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: missingTabs.map((tabTitle) => ({
            addSheet: { properties: { title: tabTitle } },
          })),
        }),
      }
    );
  }

  const syncedAt = new Date().toISOString();

  // 1. Pengaturan rows (never writes operatorPin for security)
  const settingsRows: Array<[string, string]> = [
    ['Key', 'Value'],
    ['schoolName', store.settings.schoolName],
    ['academicYear', store.settings.academicYear],
    [
      'academicClasses',
      JSON.stringify(
        normalizeAcademicClasses(store.settings.academicClasses, DEFAULT_ACADEMIC_CLASSES)
      ),
    ],
    ['examTitleBanner', store.settings.examTitleBanner],
    ['themeColor', store.settings.themeColor ?? 'blue'],
    ['spreadsheetId', spreadsheetId],
    ['lastSheetsSyncAt', syncedAt],
    ...chunkKeyValue('logoDataUrl', store.settings.logoDataUrl),
    ...chunkKeyValue('heroImageDataUrl', store.settings.heroImageDataUrl),
    ...chunkKeyValue('pageBgImageDataUrl', store.settings.pageBgImageDataUrl),
  ];

  // 2. PaketUjian rows
  const examRows: Array<Array<string | number | boolean>> = [
    [
      'ID',
      'Judul',
      'Mapel',
      'Kelas',
      'DurasiMenit',
      'Token',
      'Aktif',
      'TampilNilai',
      'Deskripsi',
      'UpdatedAt',
    ],
    ...store.exams.map((ex) => [
      ex.id,
      ex.title,
      ex.subject,
      ex.grade,
      ex.durationMinutes,
      ex.token,
      ex.isActive ? 'YA' : 'TIDAK',
      ex.showResultToStudent ? 'YA' : 'TIDAK',
      ex.description,
      ex.updatedAt,
    ]),
  ];

  // 3. BankSoal rows
  let totalQuestions = 0;
  const questionRows: Array<Array<string>> = [
    [
      'ID',
      'ExamID',
      'Tipe',
      'Bacaan',
      'Pertanyaan',
      'OpsiA',
      'OpsiB',
      'OpsiC',
      'OpsiD',
      'PernyataanJSON',
      'Kunci',
      'Penjelasan',
    ],
  ];

  for (const exam of store.exams) {
    for (const q of exam.questions) {
      totalQuestions += 1;
      const qType = q.type ?? 'single';
      const stmts = q.statements ?? [];
      questionRows.push([
        q.id,
        exam.id,
        qType,
        q.stimulus || '',
        q.prompt,
        qType === 'single' || qType === 'complex' ? q.options?.[0] || '' : stmts[0]?.text || '',
        qType === 'single' || qType === 'complex' ? q.options?.[1] || '' : stmts[1]?.text || '',
        qType === 'single' || qType === 'complex' ? q.options?.[2] || '' : stmts[2]?.text || '',
        qType === 'single' || qType === 'complex' ? q.options?.[3] || '' : stmts[3]?.text || '',
        stmts.length > 0 ? JSON.stringify(stmts) : '',
        formatQuestionKey(q),
        q.explanation || '',
      ]);
    }
  }

  // 4. NilaiSiswa rows
  const submissionRows: Array<Array<string | number>> = [
    [
      'ID',
      'WaktuKirim',
      'NamaSiswa',
      'NISN',
      'Kelas',
      'ExamID',
      'PaketUjian',
      'Mapel',
      'Benar',
      'TotalSoal',
      'Nilai',
      'DurasiDetik',
      'PindahTab',
      'DetailJawabanJSON',
    ],
    ...store.submissions.map((sub) => [
      sub.id,
      sub.submittedAt,
      sub.studentName,
      sub.nisn,
      sub.className,
      sub.examId,
      sub.examTitle,
      sub.subject,
      sub.correctCount,
      sub.totalQuestions,
      sub.score,
      sub.durationSeconds,
      sub.tabSwitches,
      JSON.stringify(sub.answers ?? {}),
    ]),
  ];

  // Clear old data cleanly before writing fresh snapshot
  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        ranges: ALL_TABS.map((t) => `'${t}'!A1:Z`),
      }),
    }
  );

  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: [
          { range: `'${TAB_SETTINGS}'!A1`, values: settingsRows },
          { range: `'${TAB_EXAMS}'!A1`, values: examRows },
          { range: `'${TAB_QUESTIONS}'!A1`, values: questionRows },
          { range: `'${TAB_SUBMISSIONS}'!A1`, values: submissionRows },
        ],
      }),
    }
  );

  return {
    spreadsheetId,
    spreadsheetTitle: title,
    syncedAt,
    counts: {
      exams: store.exams.length,
      questions: totalQuestions,
      submissions: store.submissions.length,
    },
  };
}

interface BatchGetResponse {
  valueRanges?: Array<{
    range?: string;
    values?: string[][];
  }>;
}

function parseBoolCell(val: string | undefined, defaultVal = true): boolean {
  const s = (val ?? '').trim().toUpperCase();
  if (!s) return defaultVal;
  return ['YA', 'Y', 'IYA', 'TRUE', '1', 'YES', 'AKTIF', 'ON', 'BENAR'].includes(s);
}

function parseIndicesFromKey(rawKey: string): number[] {
  const parts = rawKey
    .toUpperCase()
    .split(/[,;\s/|]+/)
    .filter(Boolean);
  const out: number[] = [];
  for (const p of parts) {
    if (p === 'A' || p === '1') out.push(0);
    else if (p === 'B' || p === '2') out.push(1);
    else if (p === 'C' || p === '3') out.push(2);
    else if (p === 'D' || p === '4') out.push(3);
  }
  return Array.from(new Set(out)).sort((a, b) => a - b);
}

function parseStatementsFromRow(
  texts: string[],
  rawKey: string,
  jsonCol: string,
  qType: 'true_false' | 'match_agree'
): StatementItem[] {
  if (jsonCol.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(jsonCol) as Array<{ text?: string; answer?: boolean }>;
      const valid = parsed
        .map((st) => ({ text: String(st?.text ?? '').trim(), answer: Boolean(st?.answer) }))
        .filter((st) => st.text.length > 0);
      if (valid.length > 0) return valid;
    } catch {
      // fallback to text + key columns
    }
  }
  const cleanTexts = texts.map((t) => t.trim()).filter(Boolean);
  const keyTokens = rawKey
    .toUpperCase()
    .split(/[,;\s/|]+/)
    .filter(Boolean);

  return cleanTexts.map((txt, idx) => {
    const tok = keyTokens[idx] ?? '';
    let ans = true;
    if (qType === 'true_false') {
      ans = !['S', 'SALAH', 'FALSE', '0'].includes(tok);
    } else {
      ans = !['TS', 'TIDAK', 'TIDAK_SESUAI', 'FALSE', '0'].includes(tok);
    }
    return { text: txt, answer: ans };
  });
}

function buildStoreFromTables(
  tabValues: Map<string, string[][]>,
  spreadsheetId: string,
  currentStore: StoreSnapshot
): {
  nextStore: StoreSnapshot;
  counts: { exams: number; questions: number; submissions: number };
} {
  // 1. Parse Pengaturan
  const nextSettings: SchoolSettings = {
    ...currentStore.settings,
    spreadsheetId,
    lastSheetsSyncAt: new Date().toISOString(),
  };
  const settingsRows = tabValues.get(TAB_SETTINGS) ?? [];
  if (settingsRows.length > 1) {
    const kv = new Map<string, string>();
    for (let i = 1; i < settingsRows.length; i++) {
      const k = String(settingsRows[i]?.[0] ?? '').trim();
      const v = String(settingsRows[i]?.[1] ?? '');
      if (k) kv.set(k, v);
    }

    const reassemble = (baseKey: string): string | undefined => {
      if (kv.has(baseKey)) return kv.get(baseKey) || undefined;
      const chunks: Array<[number, string]> = [];
      for (const [k, v] of kv.entries()) {
        const m = k.match(new RegExp(`^${baseKey}__(\\d+)$`));
        if (m) chunks.push([Number(m[1]), v]);
      }
      if (chunks.length === 0) return undefined;
      chunks.sort((a, b) => a[0] - b[0]);
      return chunks.map((c) => c[1]).join('');
    };

    const allowedThemes = new Set<ThemePresetId>(['blue', 'emerald', 'rose', 'indigo', 'amber', 'slate']);
    const rawTheme = kv.get('themeColor') as ThemePresetId | undefined;
    nextSettings.schoolName = kv.get('schoolName')?.trim() || nextSettings.schoolName;
    nextSettings.academicYear = kv.get('academicYear')?.trim() || nextSettings.academicYear;
    const rawClasses = kv.get('academicClasses')?.trim();
    if (rawClasses) {
      let parsedClasses: string[] = [];
      try {
        const maybeJson = JSON.parse(rawClasses);
        if (Array.isArray(maybeJson)) {
          parsedClasses = normalizeAcademicClasses(maybeJson, []);
        }
      } catch {
        parsedClasses = normalizeAcademicClasses(rawClasses.split(','), []);
      }
      if (parsedClasses.length > 0) {
        nextSettings.academicClasses = parsedClasses;
      }
    }
    nextSettings.examTitleBanner = kv.get('examTitleBanner')?.trim() || nextSettings.examTitleBanner;
    if (rawTheme && allowedThemes.has(rawTheme)) {
      nextSettings.themeColor = rawTheme;
    }
    const logo = reassemble('logoDataUrl');
    const hero = reassemble('heroImageDataUrl');
    const pageBg = reassemble('pageBgImageDataUrl');
    if (logo !== undefined) nextSettings.logoDataUrl = logo;
    if (hero !== undefined) nextSettings.heroImageDataUrl = hero;
    if (pageBg !== undefined) nextSettings.pageBgImageDataUrl = pageBg;
  }

  // 2. Parse PaketUjian & BankSoal
  const examRows = tabValues.get(TAB_EXAMS) ?? [];
  const questionRows = tabValues.get(TAB_QUESTIONS) ?? [];

  const questionsByExam = new Map<string, Question[]>();
  let totalQuestions = 0;

  for (let i = 1; i < questionRows.length; i++) {
    const r = questionRows[i] ?? [];
    const qId = String(r[0] ?? '').trim() || `sh-q-${Date.now()}-${i}`;
    const examId = String(r[1] ?? '').trim();
    const rawType = String(r[2] ?? 'single').trim() as QuestionType;
    const stimulus = String(r[3] ?? '').trim() || undefined;
    const prompt = String(r[4] ?? '').trim();
    const optA = String(r[5] ?? '').trim();
    const optB = String(r[6] ?? '').trim();
    const optC = String(r[7] ?? '').trim();
    const optD = String(r[8] ?? '').trim();
    const stmtsJson = String(r[9] ?? '');
    const rawKey = String(r[10] ?? '');
    const explanation = String(r[11] ?? '').trim() || undefined;

    if (!examId || !prompt) continue;

    let qObj: Question;
    if (rawType === 'true_false' || rawType === 'match_agree') {
      const statements = parseStatementsFromRow(
        [optA, optB, optC, optD],
        rawKey,
        stmtsJson,
        rawType
      );
      if (statements.length === 0) continue;
      qObj = { id: qId, type: rawType, stimulus, prompt, statements, explanation };
    } else if (rawType === 'complex') {
      const indices = parseIndicesFromKey(rawKey);
      qObj = {
        id: qId,
        type: 'complex',
        stimulus,
        prompt,
        options: [optA, optB, optC, optD],
        correctIndices: indices.length > 0 ? indices : [0],
        explanation,
      };
    } else {
      const indices = parseIndicesFromKey(rawKey);
      qObj = {
        id: qId,
        type: 'single',
        stimulus,
        prompt,
        options: [optA, optB, optC, optD],
        correctIndex: indices[0] ?? 0,
        explanation,
      };
    }

    const list = questionsByExam.get(examId) ?? [];
    list.push(qObj);
    questionsByExam.set(examId, list);
    totalQuestions += 1;
  }

  let nextExams = currentStore.exams;
  if (examRows.length > 1) {
    const loadedExams: ExamPackage[] = [];
    for (let i = 1; i < examRows.length; i++) {
      const r = examRows[i] ?? [];
      const rawId = String(r[0] ?? '').trim();
      const examTitle = String(r[1] ?? '').trim();
      if (!examTitle) continue;
      const id = rawId || `sheet-paket-${i}`;
      loadedExams.push({
        id,
        title: examTitle,
        subject: String(r[2] ?? 'Umum').trim() || 'Umum',
        grade: String(r[3] ?? 'Kelas 6').trim() || 'Kelas 6',
        durationMinutes: Math.max(5, Number(r[4]) || 45),
        token: String(r[5] ?? 'NGN6TKA').trim().toUpperCase() || 'NGN6TKA',
        isActive: parseBoolCell(r[6], true),
        showResultToStudent: parseBoolCell(r[7], true),
        description: String(r[8] ?? '').trim(),
        updatedAt: String(r[9] ?? new Date().toISOString()).trim() || new Date().toISOString(),
        questions: questionsByExam.get(id) ?? [],
      });
    }
    if (loadedExams.length > 0) {
      nextExams = loadedExams;
    }
  }

  // 3. Parse NilaiSiswa
  let nextSubmissions = currentStore.submissions;
  const subRows = tabValues.get(TAB_SUBMISSIONS) ?? [];
  if (subRows.length > 0) {
    const loadedSubs: Submission[] = [];
    for (let i = 1; i < subRows.length; i++) {
      const r = subRows[i] ?? [];
      const id = String(r[0] ?? '').trim();
      const studentName = String(r[2] ?? '').trim();
      if (!id || !studentName) continue;
      let answers: Record<string, StudentAnswerValue> = {};
      try {
        answers = r[13] ? (JSON.parse(r[13]) as Record<string, StudentAnswerValue>) : {};
      } catch {
        answers = {};
      }
      loadedSubs.push({
        id,
        submittedAt: String(r[1] ?? new Date().toISOString()),
        studentName,
        nisn: String(r[3] ?? ''),
        className: String(r[4] ?? ''),
        examId: String(r[5] ?? ''),
        examTitle: String(r[6] ?? ''),
        subject: String(r[7] ?? ''),
        correctCount: Number(r[8]) || 0,
        totalQuestions: Number(r[9]) || 0,
        score: Number(r[10]) || 0,
        durationSeconds: Number(r[11]) || 0,
        tabSwitches: Number(r[12]) || 0,
        answers,
      });
    }
    nextSubmissions = loadedSubs;
  }

  return {
    nextStore: {
      settings: nextSettings,
      exams: nextExams,
      submissions: nextSubmissions,
    },
    counts: {
      exams: nextExams.length,
      questions: totalQuestions,
      submissions: nextSubmissions.length,
    },
  };
}

export async function pullStoreFromSpreadsheet(
  rawSpreadsheetId: string,
  accessToken: string,
  currentStore: StoreSnapshot
): Promise<{
  spreadsheetId: string;
  spreadsheetTitle: string;
  nextStore: StoreSnapshot;
  counts: { exams: number; questions: number; submissions: number };
}> {
  const info = await inspectSpreadsheet(rawSpreadsheetId, accessToken);
  const { spreadsheetId, title, sheetTitles } = info;
  const existingSet = new Set(sheetTitles);

  const tabsToRead = ALL_TABS.filter((t) => existingSet.has(t));
  if (tabsToRead.length === 0) {
    throw new SheetsApiError(
      'Spreadsheet masih kosong dan belum memiliki tab Pengaturan, PaketUjian, BankSoal, atau NilaiSiswa. Gunakan "Simpan Semua ke Spreadsheet" terlebih dahulu.',
      400
    );
  }

  const queryRanges = tabsToRead
    .map((t) => `ranges=${encodeURIComponent(`'${t}'!A1:Z`)}`)
    .join('&');

  const batchData = await sheetsFetch<BatchGetResponse>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${queryRanges}`,
    accessToken
  );

  const tabValues = new Map<string, string[][]>();
  (batchData.valueRanges ?? []).forEach((vr, idx) => {
    const tabName = tabsToRead[idx];
    if (tabName) {
      tabValues.set(tabName, vr.values ?? []);
    }
  });

  const built = buildStoreFromTables(tabValues, spreadsheetId, currentStore);
  return {
    spreadsheetId,
    spreadsheetTitle: title,
    nextStore: built.nextStore,
    counts: built.counts,
  };
}

async function fetchPublicCsvSheet(
  spreadsheetId: string,
  tabName: string
): Promise<string[][] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
      spreadsheetId
    )}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tabName)}`;
    const res = await fetch(url, { signal: controller.signal });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || contentType.includes('text/html')) {
      return null;
    }
    const csvText = await res.text();
    if (!csvText.trim() || csvText.trim().startsWith('<!DOCTYPE') || csvText.trim().startsWith('<html')) {
      return null;
    }
    const wb = XLSX.read(csvText, { type: 'string' });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) return null;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[firstSheetName], {
      header: 1,
      defval: '',
    });
    return rows.map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? '')) : []));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function pullStoreFromPublicSpreadsheet(
  rawSpreadsheetId: string,
  currentStore: StoreSnapshot
): Promise<{
  synced: boolean;
  nextStore: StoreSnapshot;
}> {
  let spreadsheetId: string;
  try {
    spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);
  } catch {
    return { synced: false, nextStore: currentStore };
  }

  const [examRows, questionRows, settingsRows] = await Promise.all([
    fetchPublicCsvSheet(spreadsheetId, TAB_EXAMS),
    fetchPublicCsvSheet(spreadsheetId, TAB_QUESTIONS),
    fetchPublicCsvSheet(spreadsheetId, TAB_SETTINGS),
  ]);

  if (!examRows || examRows.length <= 1) {
    return { synced: false, nextStore: currentStore };
  }

  // Verify the PaketUjian header looks like our CBT sheet
  const header = examRows[0].map((c) => c.trim().toLowerCase());
  if (!header.includes('id') || !header.includes('judul')) {
    return { synced: false, nextStore: currentStore };
  }

  const tabValues = new Map<string, string[][]>();
  tabValues.set(TAB_EXAMS, examRows);
  if (questionRows) tabValues.set(TAB_QUESTIONS, questionRows);
  if (settingsRows) tabValues.set(TAB_SETTINGS, settingsRows);

  const built = buildStoreFromTables(tabValues, spreadsheetId, currentStore);
  return { synced: true, nextStore: built.nextStore };
}

export async function checkPublicSpreadsheetReadable(rawSpreadsheetId: string): Promise<boolean> {
  try {
    const spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);
    const rows = await fetchPublicCsvSheet(spreadsheetId, TAB_EXAMS);
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}
