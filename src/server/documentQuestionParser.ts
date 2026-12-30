import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import type { Question, QuestionType, StatementItem } from '../types.ts';

export type ImportMode = 'extract' | 'generate';

export interface QuestionComposition {
  single: number;
  complex: number;
  true_false: number;
  match_agree: number;
}

export interface ImportRequest {
  fileName: string;
  mimeType: string;
  base64Data: string;
  mode: ImportMode;
  targetCount?: number;
  composition?: QuestionComposition;
}

export interface ImportResult {
  questions: Question[];
  sourceType: 'excel-direct' | 'word-direct' | 'ai-parsed';
}

export const DEFAULT_COMPOSITION_30: QuestionComposition = {
  single: 15,
  complex: 5,
  true_false: 5,
  match_agree: 5,
};

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum terkonfigurasi di server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function stripOptionPrefix(text: string): string {
  return text.replace(/^\s*[A-Da-d][.)\]:-]\s+/, '').trim();
}

function normalizeAnswerIndices(raw: unknown): number[] {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return [];
  const parts = s.split(/[,;\s/|]+/).filter(Boolean);
  const indices: number[] = [];
  for (const p of parts) {
    if (p === 'A' || p === '1') indices.push(0);
    else if (p === 'B' || p === '2') indices.push(1);
    else if (p === 'C' || p === '3') indices.push(2);
    else if (p === 'D' || p === '4') indices.push(3);
  }
  return Array.from(new Set(indices)).sort((a, b) => a - b);
}

function normalizeQuestionType(raw: unknown): QuestionType {
  const val = String(raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (val === 'complex' || val === 'kompleks' || val === 'pilgan_kompleks' || val === 'pg_kompleks') {
    return 'complex';
  }
  if (val === 'true_false' || val === 'benar_salah' || val === 'bs' || val === 'b_s') {
    return 'true_false';
  }
  if (
    val === 'match_agree' ||
    val === 'sesuai_tidak_sesuai' ||
    val === 'sts' ||
    val === 'sesuai'
  ) {
    return 'match_agree';
  }
  return 'single';
}

function parseBoolToken(raw: string): boolean | null {
  const s = raw.trim().toUpperCase();
  if (['B', 'BENAR', 'TRUE', 'YA', 'S', 'SESUAI', '1'].includes(s)) return true;
  if (['S', 'SALAH', 'FALSE', 'TIDAK', 'TS', 'TIDAK SESUAI', '0'].includes(s)) {
    // Disambiguate single letter 'S': handled by context below
    return false;
  }
  return null;
}

function parseStatementsFromExcelRow(
  texts: string[],
  rawKeys: string,
  qType: 'true_false' | 'match_agree'
): StatementItem[] | null {
  const validTexts = texts.map((t) => t.trim()).filter(Boolean);
  if (validTexts.length === 0) return null;

  const keyTokens = rawKeys
    .split(/[,;\s/|]+/)
    .map((k) => k.trim().toUpperCase())
    .filter(Boolean);

  if (keyTokens.length < validTexts.length) return null;

  const items: StatementItem[] = [];
  for (let i = 0; i < validTexts.length; i++) {
    const tok = keyTokens[i];
    let ans: boolean | null = null;
    if (qType === 'true_false') {
      if (tok === 'B' || tok === 'BENAR' || tok === 'TRUE' || tok === '1') ans = true;
      else if (tok === 'S' || tok === 'SALAH' || tok === 'FALSE' || tok === '0') ans = false;
    } else {
      if (tok === 'S' || tok === 'SESUAI' || tok === 'TRUE' || tok === '1') ans = true;
      else if (tok === 'TS' || tok === 'TIDAK' || tok === 'TIDAK_SESUAI' || tok === 'FALSE' || tok === '0') {
        ans = false;
      }
    }
    if (ans === null) ans = parseBoolToken(tok);
    if (ans === null) return null;
    items.push({ text: validTexts[i], answer: ans });
  }
  return items;
}

interface RawGeminiQuestion {
  type?: string;
  stimulus?: string;
  prompt?: string;
  options?: string[];
  correctIndices?: number[];
  statements?: Array<{ text?: string; answer?: boolean }>;
}

function sanitizeQuestions(rawItems: RawGeminiQuestion[]): Question[] {
  const result: Question[] = [];
  const baseStamp = Date.now();

  rawItems.forEach((item, idx) => {
    const prompt = typeof item.prompt === 'string' ? item.prompt.trim() : '';
    if (!prompt) return;

    const qType = normalizeQuestionType(item.type);
    const stimulus =
      typeof item.stimulus === 'string' && item.stimulus.trim().length > 0
        ? item.stimulus.trim()
        : undefined;

    if (qType === 'true_false' || qType === 'match_agree') {
      const rawStmts = Array.isArray(item.statements) ? item.statements : [];
      const cleanStmts: StatementItem[] = rawStmts
        .map((st) => ({
          text: String(st?.text ?? '').trim(),
          answer: Boolean(st?.answer),
        }))
        .filter((st) => st.text.length > 0);

      if (cleanStmts.length === 0) return;

      result.push({
        id: `imp-${baseStamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        type: qType,
        stimulus,
        prompt,
        statements: cleanStmts,
      });
      return;
    }

    const rawOpts = Array.isArray(item.options) ? item.options : [];
    const cleanedOpts = rawOpts.slice(0, 4).map((o) => stripOptionPrefix(String(o ?? '')));
    if (cleanedOpts.length < 4 || cleanedOpts.some((o) => o.length === 0)) {
      return;
    }

    const rawIndices = Array.isArray(item.correctIndices) ? item.correctIndices : [0];
    const validIndices = Array.from(
      new Set(
        rawIndices
          .map((n) => Math.floor(Number(n)))
          .filter((n) => Number.isFinite(n) && n >= 0 && n <= 3)
      )
    ).sort((a, b) => a - b);

    if (qType === 'complex') {
      const indices = validIndices.length >= 1 ? validIndices : [0, 1];
      result.push({
        id: `imp-${baseStamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'complex',
        stimulus,
        prompt,
        options: [cleanedOpts[0], cleanedOpts[1], cleanedOpts[2], cleanedOpts[3]],
        correctIndices: indices,
      });
      return;
    }

    // Default: single
    result.push({
      id: `imp-${baseStamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      type: 'single',
      stimulus,
      prompt,
      options: [cleanedOpts[0], cleanedOpts[1], cleanedOpts[2], cleanedOpts[3]],
      correctIndex: validIndices[0] ?? 0,
    });
  });

  return result;
}

function tryDirectExcelParse(buffer: Buffer): Question[] | null {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return null;

  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  if (rows.length === 0) return null;

  const parsed: Question[] = [];
  const stamp = Date.now();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const entries = Object.entries(row);
    const findVal = (patterns: RegExp[]): unknown => {
      for (const [k, v] of entries) {
        if (patterns.some((rx) => rx.test(k.trim()))) {
          return v;
        }
      }
      return undefined;
    };

    const typeVal = findVal([/^(tipe|jenis|type)$/i]);
    const qType = normalizeQuestionType(typeVal);
    const prompt = String(findVal([/^(soal|pertanyaan|question|tanya)$/i, /pertanyaan|soal/i]) ?? '').trim();
    const stimulus = String(findVal([/^(bacaan|stimulus|wacana|teks)$/i]) ?? '').trim();
    const a = stripOptionPrefix(String(findVal([/^(a|opsi\s*a|pilihan\s*a|pernyataan\s*1)$/i]) ?? ''));
    const b = stripOptionPrefix(String(findVal([/^(b|opsi\s*b|pilihan\s*b|pernyataan\s*2)$/i]) ?? ''));
    const c = stripOptionPrefix(String(findVal([/^(c|opsi\s*c|pilihan\s*c|pernyataan\s*3)$/i]) ?? ''));
    const d = stripOptionPrefix(String(findVal([/^(d|opsi\s*d|pilihan\s*d|pernyataan\s*4)$/i]) ?? ''));
    const keyVal = findVal([/^(kunci|jawaban|kunci\s*jawaban|answer|key)$/i]);

    if (!prompt) continue;

    if (qType === 'true_false' || qType === 'match_agree') {
      const statements = parseStatementsFromExcelRow([a, b, c, d], String(keyVal ?? ''), qType);
      if (statements) {
        parsed.push({
          id: `xls-${stamp}-${i}`,
          type: qType,
          stimulus: stimulus || undefined,
          prompt,
          statements,
        });
      }
      continue;
    }

    if (!a || !b || !c || !d) continue;
    const indices = normalizeAnswerIndices(keyVal);
    if (indices.length === 0) continue;

    if (qType === 'complex') {
      parsed.push({
        id: `xls-${stamp}-${i}`,
        type: 'complex',
        stimulus: stimulus || undefined,
        prompt,
        options: [a, b, c, d],
        correctIndices: indices,
      });
    } else {
      parsed.push({
        id: `xls-${stamp}-${i}`,
        type: 'single',
        stimulus: stimulus || undefined,
        prompt,
        options: [a, b, c, d],
        correctIndex: indices[0],
      });
    }
  }

  return parsed.length > 0 ? parsed : null;
}

function excelBufferToText(buffer: Buffer): string {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const parts: string[] = [];
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    const csv = XLSX.utils.sheet_to_csv(sheet);
    if (csv.trim()) {
      parts.push(`--- Sheet: ${name} ---\n${csv}`);
    }
  }
  return parts.join('\n\n');
}

function tryDirectNumberedTextParse(rawText: string): Question[] | null {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return null;

  // Extract optional answer key section at the end of document, e.g. "Kunci Jawaban:\n1. A\n2. B"
  const answerMap = new Map<number, string>();
  let bodyText = normalized;
  const keySectionMatch = normalized.match(/\n\s*(?:KUNCI\s+JAWABAN|KUNCI)\s*:?\s*\n([\s\S]+)$/i);
  if (keySectionMatch && keySectionMatch.index !== undefined) {
    const keySection = keySectionMatch[1];
    const pairMatches = keySection.matchAll(/(?:^|[\n,;\s])(\d{1,3})\s*[.):-]?\s*([A-D](?:\s*[,/&]\s*[A-D])*)/gi);
    let foundPairs = 0;
    for (const m of pairMatches) {
      const qNum = Number(m[1]);
      if (qNum > 0) {
        answerMap.set(qNum, m[2].toUpperCase());
        foundPairs++;
      }
    }
    if (foundPairs >= 2) {
      bodyText = normalized.slice(0, keySectionMatch.index).trim();
    }
  }

  // Split by numbered items at start of lines: "1. ", "2) "
  const blocks = bodyText.split(/(?:^|\n)\s*(?=\d{1,3}[.)]\s+)/).map((b) => b.trim()).filter(Boolean);
  if (blocks.length === 0) return null;

  const parsed: Question[] = [];
  const stamp = Date.now();

  for (const block of blocks) {
    const numMatch = block.match(/^(\d{1,3})[.)]\s+([\s\S]+)$/);
    if (!numMatch) continue;
    const qNum = Number(numMatch[1]);
    let rest = numMatch[2].trim();

    // Check inline key inside block, e.g. "Kunci: B" or "Jawaban: A, C"
    let rawKey = answerMap.get(qNum) || '';
    const inlineKeyMatch = rest.match(/(?:\n|\s)(?:Kunci(?:\s+Jawaban)?|Jawaban)\s*:\s*([A-D](?:\s*[,/&]\s*[A-D])*)\s*$/i);
    if (inlineKeyMatch && inlineKeyMatch.index !== undefined) {
      rawKey = inlineKeyMatch[1].toUpperCase();
      rest = rest.slice(0, inlineKeyMatch.index).trim();
    }

    // Extract options A, B, C, D (line-based or inline)
    const optMatch = rest.match(
      /([\s\S]+?)\n?\s*A[.)]\s+([\s\S]+?)\n?\s*B[.)]\s+([\s\S]+?)\n?\s*C[.)]\s+([\s\S]+?)\n?\s*D[.)]\s+([\s\S]+)$/i
    );
    if (!optMatch) continue;

    const prompt = optMatch[1].trim();
    const optA = optMatch[2].trim();
    const optB = optMatch[3].trim();
    const optC = optMatch[4].trim();
    const optD = optMatch[5].trim();
    if (!prompt || !optA || !optB || !optC || !optD) continue;

    const indices = normalizeAnswerIndices(rawKey);
    if (indices.length === 0) continue;

    if (indices.length > 1) {
      parsed.push({
        id: `doc-${stamp}-${qNum}`,
        type: 'complex',
        prompt,
        options: [optA, optB, optC, optD],
        correctIndices: indices,
      });
    } else {
      parsed.push({
        id: `doc-${stamp}-${qNum}`,
        type: 'single',
        prompt,
        options: [optA, optB, optC, optD],
        correctIndex: indices[0],
      });
    }
  }

  return parsed.length >= 2 ? parsed : null;
}

function extractGeminiErrorDetails(err: unknown): { code?: number; status?: string; rawMessage: string } {
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : JSON.stringify(err ?? '');

  let code: number | undefined;
  let status: string | undefined;

  if (err && typeof err === 'object') {
    const anyErr = err as { status?: number; code?: number; error?: { code?: number; status?: string } };
    code = anyErr.status ?? anyErr.code ?? anyErr.error?.code;
    status = anyErr.error?.status;
  }

  // Handle JSON-serialized GoogleGenAI ApiError message: {"error":{"code":503,"message":"...","status":"UNAVAILABLE"}}
  if (rawMessage.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMessage) as {
        error?: { code?: number; message?: string; status?: string };
        code?: number;
        status?: string;
      };
      code = code ?? parsed.error?.code ?? parsed.code;
      status = status ?? parsed.error?.status ?? parsed.status;
    } catch {
      // ignore invalid json
    }
  }

  return { code, status, rawMessage };
}

export class UpstreamBusyError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = 'UpstreamBusyError';
    this.statusCode = statusCode;
  }
}

async function runSingleGeminiBatch(params: {
  mode: ImportMode;
  composition: QuestionComposition;
  textContent?: string;
  pdfBase64?: string;
}): Promise<Question[]> {
  const ai = getGeminiClient();
  const { single, complex, true_false, match_agree } = params.composition;
  const totalCount = single + complex + true_false + match_agree;
  if (totalCount <= 0) return [];

  const formatGuide = `
Format JSON yang wajib dipatuhi untuk 4 tipe soal:
1. "single" (Pilihan Ganda Tunggal ABCD):
   - type: "single"
   - options: tepat 4 string pilihan jawaban tanpa awalan huruf A/B/C/D.
   - correctIndices: array berisi TEPAT 1 angka indeks benar, misal [1].
   - statements: [] (array kosong).
2. "complex" (Pilihan Ganda Kompleks — Multi Jawaban):
   - type: "complex"
   - options: tepat 4 string pilihan jawaban tanpa awalan huruf A/B/C/D.
   - correctIndices: array berisi 2 atau 3 angka indeks yang benar, misal [0, 2].
   - statements: [] (array kosong).
3. "true_false" (Pilihan Ganda Kompleks — Benar / Salah):
   - type: "true_false"
   - options: [] (array kosong).
   - correctIndices: [] (array kosong).
   - statements: array berisi 3 sampai 4 pernyataan { text: "...", answer: true/false } (true = Benar, false = Salah).
4. "match_agree" (Pilihan Ganda Kompleks — Sesuai / Tidak Sesuai):
   - type: "match_agree"
   - options: [] (array kosong).
   - correctIndices: [] (array kosong).
   - statements: array berisi 3 sampai 4 pernyataan { text: "...", answer: true/false } (true = Sesuai, false = Tidak Sesuai).
`;

  const requestedList = [
    single > 0 ? `- ${single} soal tipe "single" (Pilihan Ganda Tunggal ABCD)` : '',
    complex > 0 ? `- ${complex} soal tipe "complex" (Pilihan Ganda Kompleks Multi Jawaban)` : '',
    true_false > 0 ? `- ${true_false} soal tipe "true_false" (Benar / Salah)` : '',
    match_agree > 0 ? `- ${match_agree} soal tipe "match_agree" (Sesuai / Tidak Sesuai)` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const instructionText =
    params.mode === 'generate'
      ? `Anda adalah penyusun soal ujian SD untuk CBT TKA SDN 2 Nguneng.
Berdasarkan materi dokumen terlampir, buatkan TEPAT ${totalCount} butir soal dan kunci jawabannya dengan komposisi berikut:
${requestedList}

Aturan penting:
1. HANYA hasilkan soal dan jawaban (tanpa pembahasan panjang atau teks pengantar).
2. Isi "stimulus" hanya bila soal memerlukan teks bacaan/data pendukung, jika tidak perlu isi "".
3. Gunakan bahasa Indonesia yang baku dan sesuai tingkat siswa SD.
${formatGuide}`
      : `Anda adalah parser soal ujian untuk CBT TKA SDN 2 Nguneng.
Ekstrak seluruh soal dan kunci jawaban dari dokumen terlampir. Identifikasi jenis masing-masing soal ke salah satu tipe: "single" (ABCD tunggal), "complex" (pilgan kompleks lebih dari satu jawaban benar), "true_false" (Benar/Salah), atau "match_agree" (Sesuai/Tidak Sesuai).
Aturan penting:
1. HANYA ekstrak soal dan kunci jawabannya (tanpa pembahasan tambahan).
2. Jika kunci jawaban tidak tertulis di dokumen, tentukan jawaban paling benar secara akurat.
3. Jika dokumen hanya berupa materi atau soal kurang dari ${totalCount}, lengkapi hingga berjumlah sekitar ${totalCount} soal mengikuti komposisi ${single} single, ${complex} complex, ${true_false} true_false, ${match_agree} match_agree bila relevan, atau ekstrak semua soal yang ada bila dokumen memang berisi kumpulan soal lengkap.
${formatGuide}`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  if (params.pdfBase64) {
    parts.push({
      inlineData: {
        mimeType: 'application/pdf',
        data: params.pdfBase64,
      },
    });
  }

  parts.push({
    text: params.textContent
      ? `${instructionText}\n\nIsi Dokumen:\n${params.textContent.slice(0, 120000)}`
      : instructionText,
  });

  const responseSchema = {
    type: Type.ARRAY,
    items: {
      type: Type.OBJECT,
      properties: {
        type: {
          type: Type.STRING,
          description: 'Salah satu dari: single, complex, true_false, match_agree',
        },
        stimulus: {
          type: Type.STRING,
          description: 'Teks bacaan/data pendukung jika ada, atau string kosong.',
        },
        prompt: {
          type: Type.STRING,
          description: 'Teks pertanyaan utama tanpa nomor urut.',
        },
        options: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '4 pilihan jawaban untuk tipe single/complex, atau [] untuk true_false/match_agree.',
        },
        correctIndices: {
          type: Type.ARRAY,
          items: { type: Type.INTEGER },
          description: 'Indeks 0..3 jawaban benar untuk single/complex, atau [] untuk true_false/match_agree.',
        },
        statements: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              text: { type: Type.STRING },
              answer: { type: Type.BOOLEAN },
            },
            required: ['text', 'answer'],
          },
          description: 'Daftar 3-4 pernyataan untuk true_false/match_agree, atau [] untuk single/complex.',
        },
      },
      required: ['type', 'prompt'],
    },
  };

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const isTransientError = (err: unknown): boolean => {
    const { code, status, rawMessage } = extractGeminiErrorDetails(err);
    return (
      code === 503 ||
      code === 429 ||
      status === 'UNAVAILABLE' ||
      status === 'RESOURCE_EXHAUSTED' ||
      rawMessage.includes('503') ||
      rawMessage.includes('UNAVAILABLE') ||
      rawMessage.includes('high demand') ||
      rawMessage.includes('429') ||
      rawMessage.includes('RESOURCE_EXHAUSTED') ||
      rawMessage.includes('ECONNRESET') ||
      rawMessage.includes('ETIMEDOUT') ||
      rawMessage.includes('fetch failed')
    );
  };

  const attempts: Array<{ model: string; useThinking: boolean; delayMs: number }> = [
    { model: 'gemini-4-hydrogen', useThinking: true, delayMs: 0 },
    { model: 'gemini-3.1-flash-lite', useThinking: false, delayMs: 1200 },
    { model: 'gemini-4-hydrogen', useThinking: true, delayMs: 2800 },
    { model: 'gemini-3.1-flash-lite', useThinking: false, delayMs: 4500 },
  ];

  let responseText: string | undefined;
  let lastError: unknown;

  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      const jitter = Math.floor(Math.random() * 500);
      await sleep(attempt.delayMs + jitter);
    }
    try {
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: { parts },
        config: {
          ...(attempt.useThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
      if (response.text && response.text.trim()) {
        responseText = response.text;
        break;
      }
    } catch (err) {
      lastError = err;
      if (!isTransientError(err)) {
        break;
      }
    }
  }

  if (responseText === undefined) {
    const { code, status, rawMessage } = extractGeminiErrorDetails(lastError);
    if (
      code === 503 ||
      status === 'UNAVAILABLE' ||
      rawMessage.includes('503') ||
      rawMessage.includes('UNAVAILABLE') ||
      rawMessage.includes('high demand')
    ) {
      throw new UpstreamBusyError(
        'Layanan AI sedang mengalami lonjakan permintaan sementara (503). Tunggu beberapa detik lalu klik "Generate Soal & Jawaban" lagi, atau gunakan Template Excel (.xlsx) / naskah Word bernomor untuk impor langsung tanpa menunggu server AI.',
        503
      );
    }
    if (code === 429 || status === 'RESOURCE_EXHAUSTED' || rawMessage.includes('429') || rawMessage.includes('RESOURCE_EXHAUSTED')) {
      throw new UpstreamBusyError(
        'Batas permintaan AI sementara tercapai (429). Silakan tunggu sebentar lalu coba lagi, atau gunakan Template Excel (.xlsx).',
        429
      );
    }
    if (code === 403 || rawMessage.includes('API_KEY_INVALID') || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('403')) {
      throw new Error(
        'Kunci API Gemini tidak valid atau belum aktif. Periksa pengaturan kunci API di panel Settings > Secrets.'
      );
    }
    throw new Error('Gagal memproses dokumen soal dengan layanan AI. Silakan coba beberapa saat lagi.');
  }

  const cleanedJson = responseText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '');

  const parsed = JSON.parse(cleanedJson || '[]') as RawGeminiQuestion[];
  return sanitizeQuestions(Array.isArray(parsed) ? parsed : []);
}

async function generateQuestionsWithGemini(params: {
  mode: ImportMode;
  composition: QuestionComposition;
  textContent?: string;
  pdfBase64?: string;
}): Promise<Question[]> {
  const { single, complex, true_false, match_agree } = params.composition;
  const totalCount = single + complex + true_false + match_agree;

  // Split large generate requests (e.g. 30 questions) into 2 balanced batches to prevent timeouts and JSON truncation
  if (params.mode === 'generate' && totalCount > 15 && single + complex > 0 && true_false + match_agree > 0) {
    const batch1 = await runSingleGeminiBatch({
      ...params,
      composition: { single, complex, true_false: 0, match_agree: 0 },
    });
    const batch2 = await runSingleGeminiBatch({
      ...params,
      composition: { single: 0, complex: 0, true_false, match_agree },
    });
    const combined = [...batch1, ...batch2];
    if (combined.length === 0) {
      throw new Error('Tidak ada soal valid yang berhasil dihasilkan dari file ini.');
    }
    return combined;
  }

  const questions = await runSingleGeminiBatch(params);
  if (questions.length === 0) {
    throw new Error('Tidak ada soal valid yang berhasil dihasilkan dari file ini.');
  }
  return questions;
}

export async function parseOrGenerateQuestionsFromFile(req: ImportRequest): Promise<ImportResult> {
  const ext = req.fileName.split('.').pop()?.toLowerCase() || '';
  const buffer = Buffer.from(req.base64Data, 'base64');

  const comp: QuestionComposition = req.composition
    ? {
        single: Math.max(0, Number(req.composition.single) || 0),
        complex: Math.max(0, Number(req.composition.complex) || 0),
        true_false: Math.max(0, Number(req.composition.true_false) || 0),
        match_agree: Math.max(0, Number(req.composition.match_agree) || 0),
      }
    : DEFAULT_COMPOSITION_30;

  if (comp.single + comp.complex + comp.true_false + comp.match_agree === 0) {
    comp.single = Number(req.targetCount) || 30;
  }

  if (buffer.length === 0) {
    throw new Error('File kosong atau gagal dibaca.');
  }

  // Excel / CSV
  if (
    ext === 'xlsx' ||
    ext === 'xls' ||
    ext === 'csv' ||
    req.mimeType.includes('spreadsheet') ||
    req.mimeType.includes('excel') ||
    req.mimeType === 'text/csv'
  ) {
    if (req.mode === 'extract') {
      const direct = tryDirectExcelParse(buffer);
      if (direct && direct.length > 0) {
        return { questions: direct, sourceType: 'excel-direct' };
      }
    }
    const textContent = excelBufferToText(buffer);
    if (!textContent.trim()) {
      throw new Error('File Excel/CSV kosong.');
    }
    const questions = await generateQuestionsWithGemini({
      mode: req.mode,
      composition: comp,
      textContent,
    });
    return { questions, sourceType: 'ai-parsed' };
  }

  // Word (.docx)
  if (
    ext === 'docx' ||
    req.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const extracted = await mammoth.extractRawText({ buffer });
    const textContent = extracted.value.trim();
    if (!textContent) {
      throw new Error('Isi dokumen Word (.docx) kosong atau tidak terbaca.');
    }
    if (req.mode === 'extract') {
      const directWord = tryDirectNumberedTextParse(textContent);
      if (directWord && directWord.length > 0) {
        return { questions: directWord, sourceType: 'word-direct' };
      }
    }
    const questions = await generateQuestionsWithGemini({
      mode: req.mode,
      composition: comp,
      textContent,
    });
    return { questions, sourceType: 'ai-parsed' };
  }

  if (ext === 'doc') {
    throw new Error(
      'Format .doc lama belum didukung langsung. Simpan ulang file Word sebagai .docx atau .pdf terlebih dahulu.'
    );
  }

  // PDF (.pdf)
  if (ext === 'pdf' || req.mimeType === 'application/pdf') {
    const questions = await generateQuestionsWithGemini({
      mode: req.mode,
      composition: comp,
      pdfBase64: req.base64Data,
    });
    return { questions, sourceType: 'ai-parsed' };
  }

  throw new Error(
    'Format file belum didukung. Gunakan file Word (.docx), PDF (.pdf), atau Excel (.xlsx / .xls / .csv).'
  );
}

export function createExcelTemplateBuffer(): Buffer {
  const sampleRows = [
    {
      Tipe: 'tunggal',
      Bacaan: 'Setiap hari Senin siswa SDN 2 Nguneng mengikuti upacara bendera.',
      Pertanyaan: 'Hari apakah upacara bendera dilaksanakan di SDN 2 Nguneng?',
      A: 'Senin',
      B: 'Selasa',
      C: 'Rabu',
      D: 'Kamis',
      Kunci: 'A',
    },
    {
      Tipe: 'kompleks',
      Bacaan: '',
      Pertanyaan: 'Pilihlah dua bilangan prima di bawah ini!',
      A: '2',
      B: '4',
      C: '5',
      D: '9',
      Kunci: 'A, C',
    },
    {
      Tipe: 'benar_salah',
      Bacaan: '',
      Pertanyaan: 'Tentukan Benar (B) atau Salah (S) untuk setiap pernyataan!',
      A: 'Matahari terbit di sebelah timur.',
      B: 'Air membeku pada suhu 100 derajat Celcius.',
      C: 'Indonesia memiliki dua musim yaitu kemarau dan penghujan.',
      D: '',
      Kunci: 'B, S, B',
    },
    {
      Tipe: 'sesuai_tidak_sesuai',
      Bacaan: 'Perpustakaan memiliki 120 buku cerita dan 80 buku pelajaran.',
      Pertanyaan: 'Tentukan Sesuai (S) atau Tidak Sesuai (TS) untuk pernyataan berikut!',
      A: 'Jumlah buku cerita lebih banyak dari buku pelajaran.',
      B: 'Total seluruh buku di perpustakaan adalah 150 buku.',
      C: 'Selisih buku cerita dan buku pelajaran adalah 40 buku.',
      D: '',
      Kunci: 'S, TS, S',
    },
  ];
  const worksheet = XLSX.utils.json_to_sheet(sampleRows);
  worksheet['!cols'] = [
    { wch: 22 }, // Tipe
    { wch: 42 }, // Bacaan
    { wch: 46 }, // Pertanyaan
    { wch: 30 }, // A
    { wch: 30 }, // B
    { wch: 30 }, // C
    { wch: 30 }, // D
    { wch: 14 }, // Kunci
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Template Soal TKA');
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}
