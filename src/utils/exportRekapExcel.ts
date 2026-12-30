import * as XLSX from 'xlsx';
import type { Submission } from '../types';

export const REKAP_EXCEL_FILENAME = 'REKAP_NILAI_TKA_SDN2_NGUNENG.xlsx';

export interface RekapExcelRow {
  No: number;
  'Nama Siswa': string;
  NISN: string;
  Kelas: string;
  'Mata Pelajaran': string;
  'Paket Ujian': string;
  'Tanggal Ujian': string;
  Nilai: number;
  Status: string;
  Benar: number;
  Salah: number;
  'Tidak Dijawab': number;
  'Total Soal': number;
  Pelanggaran: number;
}

export function buildRekapExcelRows(submissions: Submission[]): RekapExcelRow[] {
  return submissions.map((s, idx) => {
    const wrong =
      typeof s.wrongCount === 'number'
        ? s.wrongCount
        : Math.max(0, s.totalQuestions - s.correctCount - (s.unansweredCount ?? 0));
    const unanswered = typeof s.unansweredCount === 'number' ? s.unansweredCount : 0;
    const statusLabel = s.completionReason === 'timeout' ? 'WAKTU HABIS' : 'SELESAI';

    return {
      No: idx + 1,
      'Nama Siswa': s.studentName,
      NISN: s.nisn,
      Kelas: s.className,
      'Mata Pelajaran': s.subject,
      'Paket Ujian': s.examTitle,
      'Tanggal Ujian': new Date(s.submittedAt).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      Nilai: s.score,
      Status: statusLabel,
      Benar: s.correctCount,
      Salah: wrong,
      'Tidak Dijawab': unanswered,
      'Total Soal': s.totalQuestions,
      Pelanggaran: s.tabSwitches,
    };
  });
}

export function createRekapExcelWorkbook(submissions: Submission[]): XLSX.WorkBook {
  const rows = buildRekapExcelRows(submissions);
  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 5 },  // No
    { wch: 26 }, // Nama Siswa
    { wch: 15 }, // NISN
    { wch: 10 }, // Kelas
    { wch: 20 }, // Mata Pelajaran
    { wch: 30 }, // Paket Ujian
    { wch: 20 }, // Tanggal Ujian
    { wch: 10 }, // Nilai
    { wch: 14 }, // Status
    { wch: 8 },  // Benar
    { wch: 8 },  // Salah
    { wch: 14 }, // Tidak Dijawab
    { wch: 11 }, // Total Soal
    { wch: 12 }, // Pelanggaran
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Rekap Hasil Ujian');
  return workbook;
}

export function generateRekapExcelArrayBuffer(submissions: Submission[]): ArrayBuffer {
  const workbook = createRekapExcelWorkbook(submissions);
  return XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
}

export function downloadRekapExcel(
  submissions: Submission[]
): { ok: true; filename: string; count: number } | { ok: false; message: string } {
  if (!Array.isArray(submissions) || submissions.length === 0) {
    return { ok: false, message: 'Belum ada data untuk diunduh' };
  }

  const buffer = generateRekapExcelArrayBuffer(submissions);
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = REKAP_EXCEL_FILENAME;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);

  return {
    ok: true,
    filename: REKAP_EXCEL_FILENAME,
    count: submissions.length,
  };
}
