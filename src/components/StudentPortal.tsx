import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  FileText,
  GraduationCap,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  User,
} from 'lucide-react';
import { DEFAULT_ACADEMIC_CLASSES } from '../data/seedExams';
import { getThemePreset } from '../utils/theme';
import { NexoraLogo } from './NexoraLogo';
import type { PublicExamSummary, PublicSchoolSettings, StudentSessionData, Submission } from '../types';

interface StudentPortalProps {
  settings: PublicSchoolSettings;
  exams: PublicExamSummary[];
  loadingExams: boolean;
  onRefreshExams?: () => Promise<void> | void;
  onStartSession: (session: StudentSessionData) => void;
  onOpenGuide: () => void;
}

export const StudentPortal: React.FC<StudentPortalProps> = ({
  settings,
  exams,
  loadingExams,
  onRefreshExams,
  onStartSession,
  onOpenGuide,
}) => {
  const classOptions = useMemo(() => {
    const raw = Array.isArray(settings.academicClasses)
      ? settings.academicClasses.map((cls) => cls.trim()).filter(Boolean)
      : [];
    return raw.length > 0 ? raw : DEFAULT_ACADEMIC_CLASSES;
  }, [settings.academicClasses]);

  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [studentName, setStudentName] = useState('');
  const [nisn, setNisn] = useState('');
  const [className, setClassName] = useState(() => classOptions[0] ?? '6A');
  const [token, setToken] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [localHistory, setLocalHistory] = useState<Submission[]>([]);
  const theme = getThemePreset(settings.themeColor);

  useEffect(() => {
    if (classOptions.length > 0 && !classOptions.includes(className)) {
      setClassName(classOptions[0]);
    }
  }, [classOptions, className]);

  useEffect(() => {
    if (exams.length > 0 && (!selectedExamId || !exams.some((e) => e.id === selectedExamId))) {
      setSelectedExamId(exams[0].id);
    }
  }, [exams, selectedExamId]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem('cbt_local_history');
      if (raw) {
        setLocalHistory(JSON.parse(raw) as Submission[]);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const selectedExam = exams.find((e) => e.id === selectedExamId) ?? exams[0] ?? null;

  const schoolDisplayName =
    !settings.schoolName?.trim() || settings.schoolName.trim() === 'SDN 2 Nguneng'
      ? 'SD NEGERI 2 NGUNENG'
      : settings.schoolName.trim();
  const academicYearDisplay = settings.academicYear?.trim() || '2025/2026';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!selectedExamId) {
      setErrorMsg('Pilih paket ujian terlebih dahulu.');
      return;
    }

    setIsStarting(true);
    try {
      const res = await fetch('/api/exams/verify-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          examId: selectedExamId,
          token: token.trim(),
          studentName: studentName.trim(),
          nisn: nisn.trim(),
          className,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Token ujian tidak valid.');
      }
      onStartSession(data as StudentSessionData);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memulai sesi ujian.');
    } finally {
      setIsStarting(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1100px] px-4 py-4 sm:px-6 sm:py-5">
      {/* Compact Navy Executive CBT Hero (No Image, Balanced Composition) */}
      <section className="rounded-xl border border-[#0F2A56] bg-[#0F2A56] px-5 py-4 text-white shadow-sm sm:px-6 sm:py-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold tracking-wider text-blue-200">
              <span className="uppercase">Penyelenggara: {schoolDisplayName}</span>
              <span className="text-blue-300/60" aria-hidden="true">•</span>
              <span>Tahun Ajaran {academicYearDisplay}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
                NEXORA CBT
              </h1>
              <span className="rounded-md border border-white/20 bg-white/10 px-2 py-0.5 text-[10px] font-bold tracking-wider text-blue-100 uppercase">
                SMART DIGITAL EXAMINATION
              </span>
            </div>
            <p className="mt-1.5 text-xs text-blue-100/90 sm:text-sm">
              Platform Ujian Digital yang Modern, Praktis, dan Terpercaya.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 md:justify-end">
            <div className="flex items-center gap-2 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs text-blue-50">
              <ShieldCheck className="h-4 w-4 text-blue-200 shrink-0" />
              <span className="font-medium">Sesi Terproteksi &amp; Simpan Otomatis</span>
            </div>
            <button
              type="button"
              onClick={onOpenGuide}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/25 bg-white/5 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/15 cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Panduan</span>
            </button>
          </div>
        </div>
      </section>

      {/* Main Two-Column CBT Console (Fits cleanly in 1366x768) */}
      <section className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
        {/* Left Column: Professional Exam Package Card */}
        <div className="lg:col-span-5 flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <span className="text-xs font-bold tracking-wide text-[#0F2A56] uppercase">
                Paket Ujian
              </span>
              <div className="flex items-center gap-2">
                {selectedExam && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                    <CheckCircle2 className="h-3 w-3" />
                    <span>Aktif</span>
                  </span>
                )}
                {onRefreshExams && (
                  <button
                    type="button"
                    disabled={loadingExams}
                    onClick={() => onRefreshExams()}
                    title="Muat ulang paket ujian"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-[#0F2A56] disabled:opacity-50 cursor-pointer"
                    aria-label="Muat ulang paket ujian"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingExams ? 'animate-spin' : ''}`} />
                  </button>
                )}
              </div>
            </div>

            {exams.length > 1 && (
              <div className="mt-3.5">
                <label htmlFor="examSelect" className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Pilih Paket Ujian ({exams.length} Tersedia)
                </label>
                <select
                  id="examSelect"
                  value={selectedExamId}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  disabled={loadingExams}
                  className={`w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 sm:text-sm ${theme.focusBorder}`}
                >
                  {exams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.subject} — {ex.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {loadingExams && !selectedExam ? (
              <div className="mt-4 flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50 px-4 py-10 text-center">
                <NexoraLogo className="h-9 w-9" />
                <p className="mt-2.5 text-xs font-bold tracking-wide text-[#0F2A56]">NEXORA CBT</p>
                <p className="mt-0.5 text-[11px] text-slate-500">Memuat paket ujian...</p>
              </div>
            ) : !selectedExam ? (
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-5 text-center">
                <p className="text-sm font-semibold text-slate-800">Belum ada paket ujian aktif</p>
                <p className="mt-1 text-xs text-slate-500">
                  Hubungi guru atau pengawas untuk mengaktifkan sesi ujian.
                </p>
              </div>
            ) : (
              <div className="mt-4">
                {/* Primary Subject Focus */}
                <p className="text-[11px] font-semibold tracking-wide text-blue-700 uppercase">
                  Mata Pelajaran
                </p>
                <h2 className="mt-0.5 text-xl font-bold tracking-tight text-[#0F2A56] sm:text-2xl">
                  {selectedExam.subject}
                </h2>
                <p className="mt-1 text-xs font-medium text-slate-600 sm:text-sm">
                  {selectedExam.title}
                </p>

                {/* Clean 2x2 Exam Specs Grid */}
                <dl className="mt-4 grid grid-cols-2 gap-2.5">
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5">
                    <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                      <FileText className="h-3.5 w-3.5 text-blue-700" />
                      <span>Jumlah Soal</span>
                    </dt>
                    <dd className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {selectedExam.questionCount} Butir
                    </dd>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5">
                    <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                      <Clock className="h-3.5 w-3.5 text-blue-700" />
                      <span>Durasi Ujian</span>
                    </dt>
                    <dd className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {selectedExam.durationMinutes} Menit
                    </dd>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5">
                    <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                      <GraduationCap className="h-3.5 w-3.5 text-blue-700" />
                      <span>Kelas</span>
                    </dt>
                    <dd className="mt-1 text-sm font-bold text-slate-900">
                      {selectedExam.grade}
                    </dd>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5">
                    <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Status Ujian</span>
                    </dt>
                    <dd className="mt-1 text-sm font-bold text-emerald-700">
                      Siap Dikerjakan
                    </dd>
                  </div>
                </dl>
              </div>
            )}
          </div>

          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-600">
            Gunakan perangkat dalam posisi stabil dan pastikan token sesuai arahan pengawas sebelum memulai sesi.
          </div>
        </div>

        {/* Right Column: Compact & Refined Student Identity Form */}
        <div className="lg:col-span-7 flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-[#0F2A56]">Identitas Peserta Ujian</h2>
                <p className="text-xs text-slate-500">
                  Masuk ke ruang ujian NEXORA CBT dengan data peserta yang benar.
                </p>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="studentName" className="mb-1 block text-xs font-semibold text-slate-700">
                  Nama Lengkap
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="studentName"
                    type="text"
                    required
                    autoComplete="name"
                    placeholder="Contoh: Siti Rahmawati"
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    className={`w-full h-11 rounded-lg border border-slate-300 bg-white pl-9 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 ${theme.focusBorder}`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label htmlFor="nisn" className="mb-1 block text-xs font-semibold text-slate-700">
                    NISN atau Nomor Absen
                  </label>
                  <input
                    id="nisn"
                    type="text"
                    required
                    inputMode="numeric"
                    placeholder="Contoh: 0134567890"
                    value={nisn}
                    onChange={(e) => setNisn(e.target.value)}
                    className={`w-full h-11 rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 ${theme.focusBorder}`}
                  />
                </div>

                <div>
                  <label htmlFor="className" className="mb-1 block text-xs font-semibold text-slate-700">
                    Kelas
                  </label>
                  <select
                    id="className"
                    value={className}
                    onChange={(e) => setClassName(e.target.value)}
                    className={`w-full h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 ${theme.focusBorder}`}
                  >
                    {classOptions.map((cls) => (
                      <option key={cls} value={cls}>
                        {/^kelas\s+/i.test(cls) ? cls : `Kelas ${cls}`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="token" className="mb-1 block text-xs font-semibold text-slate-700">
                  Token Ujian
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="token"
                    type="text"
                    required
                    autoCapitalize="characters"
                    placeholder="Masukkan token dari guru/pengawas"
                    value={token}
                    onChange={(e) => setToken(e.target.value.toUpperCase())}
                    className={`w-full h-11 rounded-lg border border-slate-300 bg-white pl-9 pr-3.5 font-mono text-sm font-semibold uppercase tracking-wider text-slate-900 placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:tracking-normal placeholder:text-slate-400 focus:outline-none focus:ring-2 ${theme.focusBorder}`}
                  />
                </div>
              </div>

              {errorMsg && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {errorMsg}
                </div>
              )}

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={isStarting || loadingExams || exams.length === 0}
                  className={`flex w-full min-h-[50px] items-center justify-between rounded-xl px-5 py-3 text-sm font-bold tracking-wide text-white shadow-sm transition-colors disabled:opacity-60 cursor-pointer sm:text-base ${theme.primaryBg} ${theme.primaryBgHover}`}
                >
                  <span>{isStarting ? 'MEMVERIFIKASI TOKEN...' : 'MULAI UJIAN'}</span>
                  <ArrowRight className="h-5 w-5 shrink-0" />
                </button>
              </div>
            </form>
          </div>
        </div>
      </section>

      {/* Compact Local History (Only rendered if student already completed an attempt on this device) */}
      {localHistory.length > 0 && (
        <section id="riwayat-nilai" className="mt-5 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <h2 className="text-sm font-bold text-[#0F2A56]">Riwayat Ujian di Perangkat Ini</h2>
            <span className="text-xs text-slate-500">5 hasil terakhir</span>
          </div>
          <div className="mt-2.5 overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Siswa</th>
                  <th className="py-2 pr-4">Paket Ujian</th>
                  <th className="py-2 pr-4">Waktu</th>
                  <th className="py-2 text-right">Nilai</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {localHistory.slice(0, 5).map((item) => (
                  <tr key={item.id}>
                    <td className="py-2 pr-4 font-medium text-slate-900 whitespace-nowrap">
                      {item.studentName}{' '}
                      <span className="text-xs font-normal text-slate-500">· {item.className}</span>
                    </td>
                    <td className="py-2 pr-4 text-slate-600">{item.examTitle}</td>
                    <td className="py-2 pr-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {new Date(item.submittedAt).toLocaleString('id-ID')}
                    </td>
                    <td className="py-2 text-right font-mono font-bold text-blue-700 tabular-nums">
                      {item.score}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
