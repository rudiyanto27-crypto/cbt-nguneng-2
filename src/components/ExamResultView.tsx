import React from 'react';
import { ArrowLeft, Award, CheckCircle2, Clock, MinusCircle, XCircle } from 'lucide-react';
import type { Submission } from '../types';

interface ExamResultViewProps {
  result: Submission & { showResultToStudent?: boolean };
  onBackHome: () => void;
}

const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

function formatPointValue(val: number): string {
  const rounded = Math.round(val * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
}

function getPredicateInfo(score: number, serverLabel?: string): {
  label: string;
  badgeClass: string;
  cardClass: string;
} {
  if (score >= 90) {
    return {
      label: serverLabel || 'Sangat Baik (Lulus Memuaskan)',
      badgeClass: 'border-emerald-300 bg-emerald-100 text-emerald-900',
      cardClass: 'border-emerald-200 bg-gradient-to-br from-emerald-50 to-teal-50 text-emerald-900',
    };
  }
  if (score >= 75) {
    return {
      label: serverLabel || 'Baik (Tuntas)',
      badgeClass: 'border-blue-300 bg-blue-100 text-blue-900',
      cardClass: 'border-blue-200 bg-gradient-to-br from-blue-50 to-indigo-50 text-blue-900',
    };
  }
  if (score >= 60) {
    return {
      label: serverLabel || 'Cukup (Perlu Pengayaan)',
      badgeClass: 'border-amber-300 bg-amber-100 text-amber-900',
      cardClass: 'border-amber-200 bg-gradient-to-br from-amber-50 to-yellow-50 text-amber-900',
    };
  }
  return {
    label: serverLabel || 'Perlu Bimbingan',
    badgeClass: 'border-rose-300 bg-rose-100 text-rose-900',
    cardClass: 'border-rose-200 bg-gradient-to-br from-rose-50 to-orange-50 text-rose-900',
  };
}

export const ExamResultView: React.FC<ExamResultViewProps> = ({ result, onBackHome }) => {
  const formatDuration = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins} menit ${rem} detik`;
  };

  const wrongCount =
    typeof result.wrongCount === 'number'
      ? result.wrongCount
      : Math.max(0, result.totalQuestions - result.correctCount - (result.unansweredCount ?? 0));
  const unansweredCount = typeof result.unansweredCount === 'number' ? result.unansweredCount : 0;
  const partialCount = typeof result.partialCount === 'number' ? result.partialCount : 0;
  const totalScore = typeof result.totalScore === 'number' ? result.totalScore : result.correctCount;
  const maxScore = typeof result.maxScore === 'number' ? result.maxScore : result.totalQuestions;
  const predicate = getPredicateInfo(result.score, result.resultLabel);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xs">
        {/* Post-Exam Completion Confirmation Banner */}
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-6 text-center">
          <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-xs">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">
            UJIAN SELESAI!
          </h1>
          <p className="mt-2 text-sm font-semibold text-slate-800">
            Terima kasih telah mengikuti ujian di NEXORA CBT.
          </p>
          <p className="mt-0.5 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
            SMART DIGITAL EXAMINATION · SD NEGERI 2 NGUNENG
          </p>
          <p className="mt-1 text-sm text-emerald-800 font-medium">
            Jawaban Anda berhasil disimpan.
          </p>
          <p className="mt-1 text-xs font-medium text-slate-600">
            Silakan tunggu arahan guru.
          </p>
          {result.completionReason === 'timeout' && (
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900">
              <Clock className="w-3.5 h-3.5" />
              Ujian diselesaikan otomatis karena waktu pengerjaan telah habis
            </div>
          )}
        </div>

        {/* Hero Result Card: Student Identity + Score (0-100) + Keterangan Hasil */}
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-12 items-stretch border-b border-slate-100 pb-6">
          <div className="md:col-span-7 rounded-2xl border border-slate-200 bg-slate-50/70 p-5 flex flex-col justify-between">
            <div>
              <span className="inline-flex items-center rounded-md border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-700">
                HASIL PENILAIAN OTOMATIS · SESI TERKUNCI
              </span>
              <h2 className="mt-2.5 text-xl font-bold text-slate-900">{result.studentName}</h2>
              <p className="mt-0.5 text-xs font-medium text-slate-500">
                NISN {result.nisn} · {result.className}
              </p>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 border-t border-slate-200/80 pt-3.5 text-xs">
              <div>
                <p className="text-slate-500">Mata Pelajaran</p>
                <p className="font-bold text-slate-900 mt-0.5">{result.subject}</p>
              </div>
              <div>
                <p className="text-slate-500">Paket Ujian</p>
                <p className="font-semibold text-slate-800 mt-0.5">{result.examTitle}</p>
              </div>
              <div>
                <p className="text-slate-500">Durasi Pengerjaan</p>
                <p className="font-mono font-semibold text-slate-800 mt-0.5 tabular-nums">
                  {formatDuration(result.durationSeconds)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Waktu Selesai</p>
                <p className="font-mono font-semibold text-slate-800 mt-0.5 tabular-nums">
                  {new Date(result.submittedAt).toLocaleString('id-ID')}
                </p>
              </div>
            </div>
          </div>

          <div className={`md:col-span-5 rounded-2xl border p-6 flex flex-col items-center justify-center text-center ${predicate.cardClass}`}>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider opacity-85">
              <Award className="w-4 h-4" />
              Nilai Akhir (Skala 0–100)
            </div>
            <p className="mt-2 font-mono text-5xl font-extrabold tracking-tight tabular-nums">
              {formatPointValue(result.score)}
            </p>
            <div className="mt-3">
              <span className={`inline-flex items-center rounded-lg border px-3 py-1 text-xs font-bold ${predicate.badgeClass}`}>
                {predicate.label}
              </span>
            </div>
            <p className="mt-2.5 text-xs font-medium opacity-80 tabular-nums">
              Total Skor: <strong>{formatPointValue(totalScore)}</strong> / {formatPointValue(maxScore)} poin
            </p>
          </div>
        </div>

        {/* Detailed Grade Breakdown Metrics */}
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <p className="text-xs text-slate-500">Jumlah Soal</p>
            <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
              {result.totalQuestions}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
            <p className="text-xs text-emerald-800">Jumlah Benar</p>
            <p className="mt-1 font-mono text-xl font-bold text-emerald-800 tabular-nums">
              {result.correctCount}
            </p>
          </div>
          <div className="rounded-xl border border-red-200 bg-red-50/70 p-3.5">
            <p className="text-xs text-red-800">Jumlah Salah</p>
            <p className="mt-1 font-mono text-xl font-bold text-red-700 tabular-nums">
              {wrongCount}
            </p>
            {partialCount > 0 && (
              <p className="text-[10px] font-semibold text-amber-700 mt-0.5 tabular-nums">
                ({partialCount} skor parsial)
              </p>
            )}
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <p className="text-xs text-slate-500">Tidak Dijawab</p>
            <p className="mt-1 font-mono text-xl font-bold text-slate-800 tabular-nums">
              {unansweredCount}
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-xl border border-blue-200 bg-blue-50/70 p-3.5">
            <p className="text-xs text-blue-800">Total Skor</p>
            <p className="mt-1 font-mono text-lg font-bold text-blue-800 tabular-nums">
              {formatPointValue(totalScore)}
              <span className="text-xs font-medium text-blue-700">/{formatPointValue(maxScore)}</span>
            </p>
          </div>
        </div>

        {/* Question Review (if enabled by teacher; never shows answer keys to students) */}
        {result.showResultToStudent !== false && result.breakdown && result.breakdown.length > 0 && (
          <div className="mt-8">
            <h3 className="text-base font-bold text-slate-900">Rincian Jawaban &amp; Skor Per Soal</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Soal Pilihan Ganda Kompleks dinilai secara parsial proporsional. Kunci jawaban tidak ditampilkan demi kerahasiaan bank soal.
            </p>
            <div className="mt-4 space-y-4">
              {result.breakdown.map((item, idx) => {
                const isUnanswered = item.isAnswered === false || item.selectedAnswer === null;
                return (
                  <div
                    key={item.questionId}
                    className="rounded-xl border border-slate-200 bg-white p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <p className="text-sm font-semibold text-slate-900 flex-1 min-w-[200px]">
                        <span className="tabular-nums mr-1.5">{idx + 1}.</span>
                        {item.prompt}
                      </p>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs font-bold text-slate-700 tabular-nums">
                          Skor: {formatPointValue(item.earnedPoints)} / {formatPointValue(item.maxPoints)}
                        </span>
                        {item.isCorrect ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Benar
                          </span>
                        ) : item.isPartial ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs font-semibold text-amber-800">
                            <MinusCircle className="w-3.5 h-3.5" />
                            Parsial
                          </span>
                        ) : isUnanswered ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600">
                            Kosong
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-red-50 border border-red-200 px-2.5 py-1 text-xs font-semibold text-red-700">
                            <XCircle className="w-3.5 h-3.5" />
                            Salah
                          </span>
                        )}
                      </div>
                    </div>

                    {item.type === 'single' && item.options && (
                      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                        Jawaban Anda:{' '}
                        <strong className="text-slate-900">
                          {typeof item.selectedAnswer === 'number'
                            ? `${OPTION_LABELS[item.selectedAnswer]}. ${item.options[item.selectedAnswer]}`
                            : 'Tidak dijawab'}
                        </strong>
                      </div>
                    )}

                    {item.type === 'complex' && item.options && (
                      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                        Jawaban Anda:{' '}
                        <strong className="text-slate-900">
                          {Array.isArray(item.selectedAnswer) && item.selectedAnswer.length > 0
                            ? (item.selectedAnswer as number[])
                                .map((i) => `${OPTION_LABELS[i]}. ${item.options?.[i] ?? ''}`)
                                .join(' · ')
                            : 'Tidak dijawab'}
                        </strong>
                      </div>
                    )}

                    {(item.type === 'true_false' || item.type === 'match_agree') &&
                      item.statementTexts &&
                      item.statementTexts.length > 0 && (
                        <div className="mt-3 space-y-1.5 text-xs">
                          {typeof item.matchedStatements === 'number' &&
                            typeof item.totalStatements === 'number' && (
                              <p className="text-[11px] font-semibold text-slate-600">
                                Ketepatan pernyataan: {item.matchedStatements} dari {item.totalStatements} pernyataan tepat
                              </p>
                            )}
                          {item.statementTexts.map((stmtText, sIdx) => {
                            const studentArr = Array.isArray(item.selectedAnswer)
                              ? (item.selectedAnswer as Array<boolean | null>)
                              : [];
                            const picked = studentArr[sIdx];
                            const tLbl = item.type === 'true_false' ? 'Benar' : 'Sesuai';
                            const fLbl = item.type === 'true_false' ? 'Salah' : 'Tidak Sesuai';
                            return (
                              <div
                                key={sIdx}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                              >
                                <span className="text-slate-800">{stmtText}</span>
                                <span className="text-slate-600 shrink-0">
                                  Jawaban Anda:{' '}
                                  <strong className="text-slate-900">
                                    {picked === true ? tLbl : picked === false ? fLbl : 'Tidak dijawab'}
                                  </strong>
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                    {item.explanation && (
                      <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50/60 px-3.5 py-2.5 text-xs text-blue-950">
                        <span className="font-bold">Pembahasan:</span> {item.explanation}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-8 flex justify-end border-t border-slate-100 pt-6">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0F2A56] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#16376E] transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Kembali ke Beranda NEXORA CBT
          </button>
        </div>
      </div>
    </div>
  );
};
