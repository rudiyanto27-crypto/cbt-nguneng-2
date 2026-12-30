import React, { useState } from 'react';
import { Check, Download, FileSpreadsheet, FileText, FileUp, Loader2, X } from 'lucide-react';
import type { ExamPackage, Question, QuestionType } from '../types';

interface ImportQuestionsModalProps {
  operatorPin: string;
  selectedExam: ExamPackage | null;
  defaultTarget?: 'append' | 'replace' | 'new';
  onClose: () => void;
  onImported: (targetExamId?: string) => Promise<void>;
}

const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

function getTypeLabel(t?: QuestionType): string {
  switch (t) {
    case 'complex':
      return 'Pilgan Kompleks';
    case 'true_false':
      return 'Benar / Salah';
    case 'match_agree':
      return 'Sesuai / Tidak Sesuai';
    default:
      return 'Pilgan Tunggal ABCD';
  }
}

export const ImportQuestionsModal: React.FC<ImportQuestionsModalProps> = ({
  operatorPin,
  selectedExam,
  defaultTarget,
  onClose,
  onImported,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<'extract' | 'generate'>('extract');
  const [composition, setComposition] = useState({
    single: 15,
    complex: 5,
    true_false: 5,
    match_agree: 5,
  });
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [previewQuestions, setPreviewQuestions] = useState<Question[]>([]);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [saveTarget, setSaveTarget] = useState<'append' | 'replace' | 'new'>(
    defaultTarget ?? (selectedExam ? 'append' : 'new')
  );
  const [newExamTitle, setNewExamTitle] = useState('');
  const [newExamSubject, setNewExamSubject] = useState('Bahasa Indonesia');
  const [newExamGrade, setNewExamGrade] = useState('Kelas 6');
  const [newExamDuration, setNewExamDuration] = useState(60);
  const [newExamToken, setNewExamToken] = useState('NGN6TKA');
  const [isSaving, setIsSaving] = useState(false);

  const totalTarget =
    composition.single + composition.complex + composition.true_false + composition.match_agree;

  const readFileAsBase64 = (targetFile: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const commaIdx = res.indexOf(',');
        resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
      };
      reader.onerror = () => reject(new Error('Gagal membaca file dari perangkat.'));
      reader.readAsDataURL(targetFile);
    });
  };

  const [isDownloadingTemplate, setIsDownloadingTemplate] = useState(false);

  const handleDownloadTemplate = async () => {
    setIsDownloadingTemplate(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/admin/template-excel', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error('Gagal mengunduh file template Excel dari server.');
      }
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        throw new Error('Respons server bukan file Excel yang valid. Muat ulang halaman lalu coba lagi.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'template-soal-cbt-sdn2nguneng.xlsx');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengunduh template Excel.');
    } finally {
      setIsDownloadingTemplate(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0] || null;
    setFile(picked);
    setErrorMsg(null);
    if (picked && !newExamTitle) {
      const base = picked.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
      setNewExamTitle(`TKA — ${base}`);
    }
  };

  const handleProcessFile = async () => {
    if (!file) {
      setErrorMsg('Pilih file Word (.docx), PDF (.pdf), atau Excel (.xlsx / .csv) terlebih dahulu.');
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setErrorMsg('Ukuran file maksimal 15 MB.');
      return;
    }

    if (totalTarget <= 0) {
      setErrorMsg('Total target jumlah soal minimal 1 soal.');
      return;
    }

    setIsProcessing(true);
    setErrorMsg(null);
    try {
      const base64Data = await readFileAsBase64(file);
      const res = await fetch('/api/admin/import-questions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-operator-pin': operatorPin,
        },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type,
          base64Data,
          mode,
          targetCount: totalTarget,
          composition,
        }),
      });
      const rawText = await res.text();
      let data: { error?: string; questions?: Question[]; retryable?: boolean } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        data = { error: rawText };
      }

      if (!res.ok) {
        const rawErr = data.error || `Gagal memproses file soal (${res.status}).`;
        if (
          res.status === 503 ||
          rawErr.includes('503') ||
          rawErr.includes('UNAVAILABLE') ||
          rawErr.includes('high demand')
        ) {
          throw new Error(
            rawErr.trim().startsWith('{')
              ? 'Server AI sedang mengalami lonjakan permintaan sementara (503). Tunggu beberapa detik lalu klik "Coba Lagi", atau gunakan Template Excel (.xlsx).'
              : rawErr
          );
        }
        throw new Error(rawErr);
      }

      const list = (data.questions || []) as Question[];
      setPreviewQuestions(list);
      const nextSelected: Record<string, boolean> = {};
      list.forEach((q) => {
        nextSelected[q.id] = true;
      });
      setSelectedIds(nextSelected);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Terjadi kesalahan saat memproses file.');
    } finally {
      setIsProcessing(false);
    }
  };

  const updateSingleKey = (questionId: string, newCorrectIdx: number) => {
    setPreviewQuestions((prev) =>
      prev.map((q) => (q.id === questionId ? { ...q, correctIndex: newCorrectIdx } : q))
    );
  };

  const toggleComplexKey = (questionId: string, optIdx: number) => {
    setPreviewQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== questionId) return q;
        const curr = q.correctIndices ?? [];
        const next = curr.includes(optIdx)
          ? curr.filter((i) => i !== optIdx)
          : [...curr, optIdx].sort((a, b) => a - b);
        return { ...q, correctIndices: next.length > 0 ? next : [optIdx] };
      })
    );
  };

  const toggleStatementKey = (questionId: string, stmtIdx: number, val: boolean) => {
    setPreviewQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== questionId || !q.statements) return q;
        const nextStmts = q.statements.map((st, idx) =>
          idx === stmtIdx ? { ...st, answer: val } : st
        );
        return { ...q, statements: nextStmts };
      })
    );
  };

  const toggleSelectQuestion = (questionId: string) => {
    setSelectedIds((prev) => ({
      ...prev,
      [questionId]: !prev[questionId],
    }));
  };

  const chosenQuestions = previewQuestions.filter((q) => selectedIds[q.id]);

  const handleCommitQuestions = async () => {
    if (chosenQuestions.length === 0) {
      setErrorMsg('Pilih minimal 1 soal untuk disimpan ke ujian.');
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);
    try {
      if (saveTarget === 'new' || !selectedExam) {
        if (!newExamTitle.trim() || !newExamToken.trim()) {
          throw new Error('Isi judul paket ujian dan token terlebih dahulu.');
        }
        const res = await fetch('/api/admin/exams', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-operator-pin': operatorPin,
          },
          body: JSON.stringify({
            title: newExamTitle.trim(),
            subject: newExamSubject.trim() || 'Umum',
            grade: newExamGrade.trim() || 'Kelas 6',
            durationMinutes: Number(newExamDuration) || 60,
            token: newExamToken.trim().toUpperCase(),
            isActive: true,
            showResultToStudent: true,
            description: `Diimpor dari file ${file?.name || 'dokumen'}.`,
            questions: chosenQuestions,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal membuat paket ujian baru.');
        await onImported(data.id);
      } else {
        const res = await fetch(`/api/admin/exams/${selectedExam.id}/append-questions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-operator-pin': operatorPin,
          },
          body: JSON.stringify({
            questions: chosenQuestions,
            replaceAll: saveTarget === 'replace',
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal menyimpan soal ke paket ujian.');
        await onImported(selectedExam.id);
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan soal.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
    >
      <div className="my-6 w-full max-w-4xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h3 id="import-modal-title" className="text-lg font-bold text-slate-900">
              Upload Soal Word, PDF, atau Excel (Target 30 Soal TKA)
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Mendukung Pilgan Tunggal ABCD, Pilgan Kompleks, Benar/Salah, dan Sesuai/Tidak Sesuai. Hanya menghasilkan soal dan kunci jawaban.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            aria-label="Tutup"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-6 space-y-4">
            <label className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 p-6 text-center hover:border-blue-600 hover:bg-blue-50/30 transition-colors cursor-pointer">
              <FileUp className="w-7 h-7 text-blue-700 mb-2" />
              <span className="text-sm font-semibold text-slate-900">
                {file ? file.name : 'Pilih File Soal (.docx, .pdf, .xlsx, .csv)'}
              </span>
              <span className="mt-1 text-xs text-slate-500">
                {file
                  ? `${(file.size / 1024).toFixed(1)} KB · Klik untuk mengganti file`
                  : 'Maksimal 15 MB · Mendukung naskah soal maupun materi bacaan'}
              </span>
              <input
                type="file"
                accept=".docx,.pdf,.xlsx,.xls,.csv"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
              <div className="flex items-center gap-2 text-slate-600">
                <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Template Excel 4 tipe soal</span>
              </div>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                disabled={isDownloadingTemplate}
                className="inline-flex items-center gap-1.5 font-semibold text-blue-700 hover:underline whitespace-nowrap disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {isDownloadingTemplate ? 'Mengunduh...' : 'Unduh Template Excel (.xlsx)'}
              </button>
            </div>

            <div>
              <p className="text-xs font-semibold text-slate-700 mb-2">Mode Pemrosesan</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMode('extract')}
                  className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                    mode === 'extract'
                      ? 'border-blue-700 bg-blue-50/50 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <p className="text-xs font-bold">Ekstrak dari File</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Ambil soal & jawaban dari dokumen.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('generate')}
                  className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                    mode === 'generate'
                      ? 'border-blue-700 bg-blue-50/50 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <p className="text-xs font-bold">Generate Otomatis</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Susun soal baru dari materi file.
                  </p>
                </button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-4">
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-xs font-semibold text-slate-800">
                  Komposisi Tipe Soal (Total:{' '}
                  <span className="font-mono font-bold text-blue-700 tabular-nums">{totalTarget}</span>)
                </p>
                <button
                  type="button"
                  onClick={() =>
                    setComposition({ single: 15, complex: 5, true_false: 5, match_agree: 5 })
                  }
                  className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  Reset 30 Soal
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Pilgan Tunggal ABCD
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={40}
                    value={composition.single}
                    onChange={(e) =>
                      setComposition({ ...composition, single: Math.max(0, Number(e.target.value)) })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-sm font-bold text-slate-900"
                  />
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Pilgan Kompleks (Multi)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={composition.complex}
                    onChange={(e) =>
                      setComposition({ ...composition, complex: Math.max(0, Number(e.target.value)) })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-sm font-bold text-slate-900"
                  />
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Benar / Salah
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={composition.true_false}
                    onChange={(e) =>
                      setComposition({
                        ...composition,
                        true_false: Math.max(0, Number(e.target.value)),
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-sm font-bold text-slate-900"
                  />
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Sesuai / Tidak Sesuai
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={composition.match_agree}
                    onChange={(e) =>
                      setComposition({
                        ...composition,
                        match_agree: Math.max(0, Number(e.target.value)),
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-sm font-bold text-slate-900"
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={!file || isProcessing}
              onClick={handleProcessFile}
              className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              {isProcessing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Menyusun {totalTarget} Soal & Jawaban...
                </>
              ) : (
                <>
                  <FileText className="w-4 h-4" />
                  Generate Soal & Jawaban
                </>
              )}
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            <span className="flex-1">{errorMsg}</span>
            {file && !isProcessing && (
              <button
                type="button"
                onClick={handleProcessFile}
                className="shrink-0 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
              >
                Coba Lagi
              </button>
            )}
          </div>
        )}

        {/* Step 2: Preview Generated Questions & Answer Keys */}
        {previewQuestions.length > 0 && (
          <div className="mt-6 border-t border-slate-200 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900 tabular-nums">
                  Hasil Soal & Kunci Jawaban ({chosenQuestions.length} dari {previewQuestions.length} dipilih)
                </h4>
                <p className="text-xs text-slate-500">
                  Klik opsi atau status jawaban untuk menyesuaikan kunci jawaban sebelum disimpan.
                </p>
              </div>
            </div>

            <div className="mt-3 max-h-80 space-y-3 overflow-y-auto pr-1">
              {previewQuestions.map((q, idx) => {
                const isChecked = Boolean(selectedIds[q.id]);
                const qType = q.type ?? 'single';

                return (
                  <div
                    key={q.id}
                    className={`rounded-xl border p-4 transition-colors ${
                      isChecked ? 'border-slate-200 bg-slate-50/70' : 'border-slate-100 bg-white opacity-55'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleSelectQuestion(q.id)}
                        className="mt-1 h-4 w-4 accent-blue-700 cursor-pointer"
                        aria-label={`Pilih soal ${idx + 1}`}
                      />
                      <div className="flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                          <span className="font-bold text-slate-800 tabular-nums">Soal #{idx + 1}</span>
                          <span>·</span>
                          <span className="font-semibold text-blue-700">{getTypeLabel(qType)}</span>
                        </div>
                        {q.stimulus && (
                          <p className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs text-slate-600 whitespace-pre-line">
                            {q.stimulus}
                          </p>
                        )}
                        <p className="text-xs font-bold text-slate-900">{q.prompt}</p>

                        {(qType === 'single' || qType === 'complex') && q.options && (
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            {q.options.map((opt, optIdx) => {
                              const isKey =
                                qType === 'single'
                                  ? q.correctIndex === optIdx
                                  : (q.correctIndices ?? []).includes(optIdx);
                              return (
                                <button
                                  key={optIdx}
                                  type="button"
                                  onClick={() =>
                                    qType === 'single'
                                      ? updateSingleKey(q.id, optIdx)
                                      : toggleComplexKey(q.id, optIdx)
                                  }
                                  className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                                    isKey
                                      ? 'border-emerald-300 bg-emerald-50 font-semibold text-emerald-900'
                                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  <span className="truncate">
                                    {OPTION_LABELS[optIdx]}. {opt}
                                  </span>
                                  {isKey && <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {(qType === 'true_false' || qType === 'match_agree') && q.statements && (
                          <div className="space-y-1.5">
                            {q.statements.map((st, sIdx) => {
                              const tLbl = qType === 'true_false' ? 'Benar' : 'Sesuai';
                              const fLbl = qType === 'true_false' ? 'Salah' : 'Tidak Sesuai';
                              return (
                                <div
                                  key={sIdx}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                                >
                                  <span className="text-slate-800 flex-1">{st.text}</span>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => toggleStatementKey(q.id, sIdx, true)}
                                      className={`rounded-md border px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                                        st.answer
                                          ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                          : 'border-slate-200 bg-white text-slate-500'
                                      }`}
                                    >
                                      {tLbl}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => toggleStatementKey(q.id, sIdx, false)}
                                      className={`rounded-md border px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                                        !st.answer
                                          ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                          : 'border-slate-200 bg-white text-slate-500'
                                      }`}
                                    >
                                      {fLbl}
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {selectedExam && (
                  <>
                    <button
                      type="button"
                      onClick={() => setSaveTarget('append')}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        saveTarget === 'append'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white border border-slate-200 text-slate-700'
                      }`}
                    >
                      Tambahkan ke &ldquo;{selectedExam.title}&rdquo;
                    </button>
                    <button
                      type="button"
                      onClick={() => setSaveTarget('replace')}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        saveTarget === 'replace'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white border border-slate-200 text-slate-700'
                      }`}
                    >
                      Ganti Semua Soal Paket Ini
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setSaveTarget('new')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                    saveTarget === 'new' || !selectedExam
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-700'
                  }`}
                >
                  Simpan Sebagai Paket Ujian Baru
                </button>
              </div>

              {(saveTarget === 'new' || !selectedExam) && (
                <div className="space-y-2.5 pt-1">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                    <input
                      type="text"
                      placeholder="Judul Paket Ujian Baru"
                      value={newExamTitle}
                      onChange={(e) => setNewExamTitle(e.target.value)}
                      className="sm:col-span-2 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                    />
                    <input
                      type="text"
                      placeholder="Mapel (mis. IPAS)"
                      value={newExamSubject}
                      onChange={(e) => setNewExamSubject(e.target.value)}
                      className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                    />
                    <input
                      type="text"
                      placeholder="Token (mis. NGN6TKA)"
                      value={newExamToken}
                      onChange={(e) => setNewExamToken(e.target.value.toUpperCase())}
                      className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs uppercase"
                    />
                    <input
                      type="text"
                      placeholder="Kelas (mis. Kelas 6)"
                      value={newExamGrade}
                      onChange={(e) => setNewExamGrade(e.target.value)}
                      className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                    />
                    <input
                      type="number"
                      min={5}
                      max={180}
                      placeholder="Durasi (menit)"
                      value={newExamDuration}
                      onChange={(e) => setNewExamDuration(Number(e.target.value))}
                      className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs"
                    />
                  </div>
                  <p className="text-[11px] font-medium text-emerald-700">
                    Paket baru ini otomatis berstatus Aktif dan langsung muncul di Portal Siswa.
                  </p>
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSaving || chosenQuestions.length === 0}
                onClick={handleCommitQuestions}
                className="min-h-[40px] rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                {isSaving ? 'Menyimpan...' : `Simpan ${chosenQuestions.length} Soal ke Ujian`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
