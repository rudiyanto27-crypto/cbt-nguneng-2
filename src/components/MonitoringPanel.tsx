import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { ExamPackage, ExamSessionRecord, StudentRecord } from '../types';

interface MonitoringPanelProps {
  operatorPin: string;
  sessions: ExamSessionRecord[];
  students?: StudentRecord[];
  exams: ExamPackage[];
  serverTime?: string | null;
  lastRefreshedAt: string | null;
  isRefreshing: boolean;
  onRefresh: () => Promise<void> | void;
}

type IndicatorLevel = 'green' | 'yellow' | 'red';

type ParticipantStatusCode =
  | 'BELUM MULAI'
  | 'SEDANG MENGERJAKAN'
  | 'TERPUTUS KONEKSI'
  | 'PERINGATAN'
  | 'SELESAI'
  | 'WAKTU HABIS';

const DISCONNECT_THRESHOLD_MS = 30_000;

function getIndicatorLevel(session: ExamSessionRecord): IndicatorLevel {
  if (session.violationCount >= 3) return 'red';
  if (session.violationCount >= 1) return 'yellow';
  return 'green';
}

function getRemainingSeconds(session: ExamSessionRecord, nowMs: number): number {
  if (session.status === 'not_started') {
    return session.durationMinutes * 60;
  }
  if (session.status === 'completed') {
    return 0;
  }
  const startedMs = Date.parse(session.startedAt);
  if (!Number.isFinite(startedMs)) {
    return session.durationMinutes * 60;
  }
  const endMs = startedMs + session.durationMinutes * 60_000;
  return Math.max(0, Math.floor((endMs - nowMs) / 1000));
}

function formatCountdown(totalSec: number): string {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function getParticipantStatus(
  session: ExamSessionRecord,
  nowMs: number
): {
  code: ParticipantStatusCode;
  badgeClass: string;
  subNote?: string;
  isDisconnected: boolean;
} {
  if (session.status === 'not_started') {
    return {
      code: 'BELUM MULAI',
      badgeClass: 'border-slate-200 bg-slate-100 text-slate-600',
      isDisconnected: false,
    };
  }
  if (session.status === 'completed') {
    if (session.completionReason === 'timeout') {
      return {
        code: 'WAKTU HABIS',
        badgeClass: 'border-orange-300 bg-orange-50 text-orange-800',
        isDisconnected: false,
      };
    }
    return {
      code: 'SELESAI',
      badgeClass: 'border-blue-200 bg-blue-50 text-blue-800',
      isDisconnected: false,
    };
  }

  const startedMs = Date.parse(session.startedAt);
  const expired =
    Number.isFinite(startedMs) && nowMs > startedMs + session.durationMinutes * 60_000;
  const lastMs = Date.parse(session.lastSeenAt);
  const disconnected = Number.isFinite(lastMs) && nowMs - lastMs > DISCONNECT_THRESHOLD_MS;

  if (expired) {
    return {
      code: 'WAKTU HABIS',
      badgeClass: 'border-orange-300 bg-orange-50 text-orange-800',
      subNote: disconnected ? 'Menunggu pengiriman otomatis' : undefined,
      isDisconnected: disconnected,
    };
  }
  if (disconnected) {
    return {
      code: 'TERPUTUS KONEKSI',
      badgeClass: 'border-amber-300 bg-amber-100 text-amber-900',
      subNote:
        session.violationCount > 0
          ? `${session.violationCount}× pelanggaran tercatat`
          : 'Menunggu siswa terhubung kembali',
      isDisconnected: true,
    };
  }
  if (session.violationCount > 0) {
    return {
      code: 'PERINGATAN',
      badgeClass:
        session.violationCount >= 3
          ? 'border-red-300 bg-red-600 text-white'
          : 'border-amber-300 bg-amber-100 text-amber-900',
      isDisconnected: false,
    };
  }
  return {
    code: 'SEDANG MENGERJAKAN',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    isDisconnected: false,
  };
}

function formatConnectionAgo(session: ExamSessionRecord, nowMs: number): {
  label: string;
  isOnline: boolean;
} {
  if (session.status === 'completed') {
    return { label: 'Sesi selesai', isOnline: true };
  }
  if (session.status === 'not_started') {
    return { label: 'Belum mulai', isOnline: false };
  }
  const lastMs = Date.parse(session.lastSeenAt);
  if (!Number.isFinite(lastMs)) {
    return { label: 'Tidak diketahui', isOnline: false };
  }
  const diffSec = Math.max(0, Math.floor((nowMs - lastMs) / 1000));
  const isOnline = diffSec * 1000 <= DISCONNECT_THRESHOLD_MS;
  if (diffSec < 5) {
    return { label: 'Online · Baru saja', isOnline: true };
  }
  if (diffSec < 60) {
    return {
      label: `${isOnline ? 'Online' : 'Terputus'} · ${diffSec}d lalu`,
      isOnline,
    };
  }
  const mins = Math.floor(diffSec / 60);
  return {
    label: `Terputus · ${mins}m lalu`,
    isOnline: false,
  };
}

function formatDurationCompact(session: ExamSessionRecord, nowMs: number): string {
  if (session.status === 'not_started') return '—';
  let seconds = session.durationSeconds;
  if (typeof seconds !== 'number') {
    const startMs = Date.parse(session.startedAt);
    const refMs = session.submittedAt ? Date.parse(session.submittedAt) : nowMs;
    if (!Number.isFinite(startMs) || !Number.isFinite(refMs)) return '—';
    seconds = Math.max(0, Math.min(session.durationMinutes * 60, Math.round((refMs - startMs) / 1000)));
  }
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}d`;
}

function formatDateTimeId(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const MonitoringPanel: React.FC<MonitoringPanelProps> = ({
  operatorPin,
  sessions,
  students = [],
  exams,
  serverTime,
  lastRefreshedAt,
  isRefreshing,
  onRefresh,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterExamId, setFilterExamId] = useState('all');
  const [filterLevel, setFilterLevel] = useState<'all' | IndicatorLevel>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | ParticipantStatusCode>('all');
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [teacherNoteInput, setTeacherNoteInput] = useState('');
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [clientNowMs, setClientNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClientNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const serverOffsetMs = useMemo(() => {
    if (!serverTime) return 0;
    const parsed = Date.parse(serverTime);
    return Number.isFinite(parsed) ? parsed - Date.now() : 0;
  }, [serverTime]);

  const nowMs = clientNowMs + serverOffsetMs;

  const counts = useMemo(() => {
    let green = 0;
    let yellow = 0;
    let red = 0;
    let activeNow = 0;
    let disconnectedNow = 0;
    let completedCount = 0;
    let unacknowledgedViolations = 0;

    for (const s of sessions) {
      const lvl = getIndicatorLevel(s);
      if (lvl === 'green') green += 1;
      else if (lvl === 'yellow') yellow += 1;
      else red += 1;

      const statusInfo = getParticipantStatus(s, nowMs);
      if (s.status === 'in_progress') {
        activeNow += 1;
        if (statusInfo.isDisconnected) disconnectedNow += 1;
      }
      if (s.status === 'completed') completedCount += 1;
      if (s.violationCount > 0 && !s.acknowledgedByTeacher) unacknowledgedViolations += 1;
    }

    return {
      total: sessions.length,
      registeredStudents: students.length,
      activeNow,
      disconnectedNow,
      completedCount,
      green,
      yellow,
      red,
      withViolations: yellow + red,
      unacknowledgedViolations,
    };
  }, [sessions, students.length, nowMs]);

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sessions
      .filter((s) => {
        if (filterExamId !== 'all' && s.examId !== filterExamId) return false;
        if (filterLevel !== 'all' && getIndicatorLevel(s) !== filterLevel) return false;
        if (filterStatus !== 'all' && getParticipantStatus(s, nowMs).code !== filterStatus) return false;
        if (q) {
          const match =
            s.studentName.toLowerCase().includes(q) ||
            s.nisn.toLowerCase().includes(q) ||
            s.className.toLowerCase().includes(q) ||
            s.subject.toLowerCase().includes(q);
          if (!match) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (b.violationCount !== a.violationCount) {
          return b.violationCount - a.violationCount;
        }
        if (a.status !== b.status) {
          return a.status === 'in_progress' ? -1 : 1;
        }
        return Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt);
      });
  }, [sessions, filterExamId, filterLevel, filterStatus, searchQuery, nowMs]);

  const recentViolationFeed = useMemo(() => {
    const entries: Array<{
      session: ExamSessionRecord;
      violationId: string;
      occurredAt: string;
      label: string;
      warningNumber: number;
    }> = [];

    for (const s of sessions) {
      for (const v of s.violations) {
        entries.push({
          session: s,
          violationId: v.id,
          occurredAt: v.occurredAt,
          label: v.label,
          warningNumber: v.warningNumber,
        });
      }
    }

    return entries
      .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
      .slice(0, 15);
  }, [sessions]);

  const selectedSession = useMemo(
    () => sessions.find((s) => s.sessionId === selectedSessionId) || null,
    [sessions, selectedSessionId]
  );

  const handleAcknowledge = async (sessionId: string, note?: string) => {
    setActionBusyId(sessionId);
    try {
      await fetch(`/api/admin/monitoring/${encodeURIComponent(sessionId)}/acknowledge`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-operator-pin': operatorPin,
        },
        body: JSON.stringify({ teacherNote: note }),
      });
      await onRefresh();
    } finally {
      setActionBusyId(null);
    }
  };

  const handleResetWarnings = async (sessionId: string) => {
    setActionBusyId(sessionId);
    try {
      await fetch(`/api/admin/monitoring/${encodeURIComponent(sessionId)}/reset-warnings`, {
        method: 'POST',
        headers: { 'x-operator-pin': operatorPin },
      });
      await onRefresh();
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    setActionBusyId(sessionId);
    try {
      await fetch(`/api/admin/monitoring/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
        headers: { 'x-operator-pin': operatorPin },
      });
      if (selectedSessionId === sessionId) {
        setSelectedSessionId(null);
      }
      await onRefresh();
    } finally {
      setActionBusyId(null);
    }
  };

  return (
    <div className="mt-6 space-y-6">
      {/* Branded Header Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2A56] px-2.5 py-1 text-xs font-extrabold tracking-wide text-white">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                NEXORA CBT
              </span>
              <span className="text-xs font-bold tracking-wide text-blue-700">
                SMART DIGITAL EXAMINATION · SD NEGERI 2 NGUNENG
              </span>
            </div>
            <h2 className="mt-2 text-xl font-bold text-slate-900">
              Monitoring Ujian &amp; Sistem Pengawasan Anti-Cheating
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Pantau aktivitas siswa secara langsung, deteksi pindah tab/layar penuh/refresh, dan tindak lanjuti pelanggaran.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {lastRefreshedAt && (
              <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                Pembaruan otomatis · {formatDateTimeId(lastRefreshedAt)}
              </span>
            )}
            <button
              type="button"
              disabled={isRefreshing}
              onClick={() => onRefresh()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              Muat Ulang
            </button>
          </div>
        </div>

        {/* Indicator Legend & Summary Cards */}
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold text-slate-500">Total Sesi Ujian</p>
            <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {counts.total}
            </p>
            <p className="mt-1 text-[11px] text-slate-600 tabular-nums">
              {counts.activeNow} aktif · {counts.completedCount} selesai
              {counts.disconnectedNow > 0 ? ` · ${counts.disconnectedNow} terputus` : ''}
            </p>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full bg-emerald-600 shrink-0" />
              <p className="text-xs font-bold text-emerald-900">HIJAU · Normal</p>
            </div>
            <p className="mt-1 font-mono text-2xl font-bold text-emerald-800 tabular-nums">
              {counts.green}
            </p>
            <p className="mt-1 text-[11px] text-emerald-800">
              Siswa mengerjakan ujian dengan normal
            </p>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-4">
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full bg-amber-500 shrink-0" />
              <p className="text-xs font-bold text-amber-900">KUNING · Peringatan (1–2×)</p>
            </div>
            <p className="mt-1 font-mono text-2xl font-bold text-amber-800 tabular-nums">
              {counts.yellow}
            </p>
            <p className="mt-1 text-[11px] text-amber-800">
              Siswa mendapat peringatan
            </p>
          </div>

          <div className="rounded-xl border border-red-300 bg-red-50/90 p-4">
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full bg-red-600 shrink-0" />
              <p className="text-xs font-bold text-red-900">MERAH · Berulang (≥ 3×)</p>
            </div>
            <p className="mt-1 font-mono text-2xl font-bold text-red-700 tabular-nums">
              {counts.red}
            </p>
            <p className="mt-1 text-[11px] text-red-800">
              Siswa melakukan pelanggaran berulang
            </p>
          </div>
        </div>
      </div>

      {/* Red Alert Banner when Violations Detected */}
      {counts.withViolations > 0 && (
        <div className="rounded-2xl border-2 border-red-300 bg-red-50 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white">
                <AlertOctagon className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-red-900">
                  Peringatan Pengawasan: {counts.withViolations} Siswa Terdeteksi Melakukan Pelanggaran
                </h3>
                <p className="mt-0.5 text-xs text-red-800">
                  {counts.red > 0
                    ? `${counts.red} siswa melakukan pelanggaran berulang (Peringatan 3 / Serius) dan memerlukan perhatian Guru atau Admin.`
                    : `${counts.yellow} siswa telah menerima Peringatan 1–2 selama ujian berlangsung.`}
                  {' '}Ujian siswa tidak dihentikan otomatis—Guru/Admin berwenang menentukan tindakan selanjutnya.
                </p>
              </div>
            </div>
            {counts.unacknowledgedViolations > 0 && (
              <span className="rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white tabular-nums">
                {counts.unacknowledgedViolations} Belum Ditindaklanjuti
              </span>
            )}
          </div>
        </div>
      )}

      {/* Main Table & Filters */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <div className="relative min-w-[220px] flex-1 max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Cari nama siswa, NISN, kelas, mapel..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-xs text-slate-900 focus:border-blue-700 focus:outline-none"
              />
            </div>

            <select
              value={filterExamId}
              onChange={(e) => setFilterExamId(e.target.value)}
              className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-700"
            >
              <option value="all">Semua Paket / Mapel</option>
              {exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.subject} — {ex.title}
                </option>
              ))}
            </select>

            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as 'all' | ParticipantStatusCode)}
              className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-700"
            >
              <option value="all">Semua Status Peserta</option>
              <option value="BELUM MULAI">BELUM MULAI</option>
              <option value="SEDANG MENGERJAKAN">SEDANG MENGERJAKAN</option>
              <option value="TERPUTUS KONEKSI">TERPUTUS KONEKSI</option>
              <option value="PERINGATAN">PERINGATAN</option>
              <option value="SELESAI">SELESAI</option>
              <option value="WAKTU HABIS">WAKTU HABIS</option>
            </select>

            <select
              value={filterLevel}
              onChange={(e) => setFilterLevel(e.target.value as 'all' | IndicatorLevel)}
              className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-700"
            >
              <option value="all">Semua Indikator</option>
              <option value="red">Merah (Berulang ≥ 3×)</option>
              <option value="yellow">Kuning (Peringatan 1–2×)</option>
              <option value="green">Hijau (Normal 0×)</option>
            </select>
          </div>
        </div>

        {filteredSessions.length === 0 ? (
          <div className="py-12 text-center">
            <ShieldCheck className="w-10 h-10 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-900">
              Belum ada aktivitas ujian yang tercatat.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Data siswa akan muncul otomatis begitu siswa menekan tombol Mulai Ujian.
            </p>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-3">Indikator</th>
                  <th className="px-3 py-3">Peserta &amp; Kelas</th>
                  <th className="px-3 py-3">Mata Pelajaran</th>
                  <th className="px-3 py-3">Waktu &amp; Koneksi Terakhir</th>
                  <th className="px-3 py-3 text-center">Sisa Waktu</th>
                  <th className="px-3 py-3 text-center">Progres Soal</th>
                  <th className="px-3 py-3">Pelanggaran</th>
                  <th className="px-3 py-3 text-center">Nilai</th>
                  <th className="px-3 py-3">Status Peserta</th>
                  <th className="px-3 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSessions.map((s) => {
                  const level = getIndicatorLevel(s);
                  const participantStatus = getParticipantStatus(s, nowMs);
                  const connInfo = formatConnectionAgo(s, nowMs);
                  const remainingSec = getRemainingSeconds(s, nowMs);
                  const unansweredCount = Math.max(0, s.totalQuestions - s.answeredCount);
                  const latestViolation = s.violations[s.violations.length - 1];
                  const uniqueViolationLabels = Array.from(
                    new Set(s.violations.map((v) => v.label))
                  );

                  const rowBg =
                    level === 'red'
                      ? 'bg-red-50/60 hover:bg-red-50'
                      : level === 'yellow'
                        ? 'bg-amber-50/40 hover:bg-amber-50/70'
                        : 'hover:bg-slate-50';

                  return (
                    <tr key={s.sessionId} className={rowBg}>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {level === 'red' && (
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white">
                            <span className="h-2 w-2 rounded-full bg-white" />
                            MERAH
                          </span>
                        )}
                        {level === 'yellow' && (
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900">
                            <span className="h-2 w-2 rounded-full bg-amber-600" />
                            KUNING
                          </span>
                        )}
                        {level === 'green' && (
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-900">
                            <span className="h-2 w-2 rounded-full bg-emerald-600" />
                            HIJAU
                          </span>
                        )}
                      </td>

                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1.5">
                          {s.violationCount > 0 && (
                            <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                          )}
                          <span className="font-bold text-slate-900">{s.studentName}</span>
                        </div>
                        <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                          NISN {s.nisn} · {s.className}
                        </p>
                      </td>

                      <td className="px-3 py-3">
                        <p className="font-semibold text-slate-800">{s.subject}</p>
                        <p className="text-[11px] text-slate-500 line-clamp-1">{s.examTitle}</p>
                      </td>

                      <td className="px-3 py-3 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                        <p>Mulai: {formatDateTimeId(s.startedAt)}</p>
                        <p className="mt-0.5 inline-flex items-center gap-1 text-[10px]">
                          {s.status === 'in_progress' ? (
                            connInfo.isOnline ? (
                              <Wifi className="w-3 h-3 text-emerald-600 shrink-0" />
                            ) : (
                              <WifiOff className="w-3 h-3 text-amber-600 shrink-0" />
                            )
                          ) : null}
                          <span
                            className={
                              s.status === 'in_progress'
                                ? connInfo.isOnline
                                  ? 'text-emerald-700 font-semibold'
                                  : 'text-amber-700 font-semibold'
                                : 'text-slate-500'
                            }
                          >
                            {s.submittedAt
                              ? `Selesai: ${formatDateTimeId(s.submittedAt)}`
                              : connInfo.label}
                          </span>
                        </p>
                        {latestViolation && !s.submittedAt && (
                          <p className="text-[10px] text-red-600">
                            Kejadian: {formatDateTimeId(latestViolation.occurredAt)}
                          </p>
                        )}
                      </td>

                      <td className="px-3 py-3 text-center font-mono text-xs tabular-nums whitespace-nowrap">
                        {s.status === 'in_progress' ? (
                          <div>
                            <span
                              className={`font-bold ${
                                remainingSec <= 300 ? 'text-red-600' : 'text-slate-900'
                              }`}
                            >
                              {formatCountdown(remainingSec)}
                            </span>
                            <p className="text-[10px] text-slate-500">
                              Jalan: {formatDurationCompact(s, nowMs)}
                            </p>
                          </div>
                        ) : (
                          <div>
                            <span className="text-slate-500">00:00</span>
                            <p className="text-[10px] text-slate-500">
                              Durasi: {formatDurationCompact(s, nowMs)}
                            </p>
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-3 text-center font-mono text-xs tabular-nums whitespace-nowrap">
                        <p className="font-bold text-slate-900">
                          {s.answeredCount}/{s.totalQuestions} dijawab
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {unansweredCount} belum dijawab
                        </p>
                      </td>

                      <td className="px-3 py-3 max-w-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {s.violationCount > 0 ? (
                            <span
                              className={`inline-flex items-center justify-center rounded-md px-1.5 py-0.5 font-mono text-[11px] font-extrabold ${
                                s.violationCount >= 3
                                  ? 'bg-red-600 text-white'
                                  : 'bg-red-100 text-red-800 border border-red-200'
                              }`}
                            >
                              {s.violationCount}×
                            </span>
                          ) : (
                            <span className="text-xs font-semibold text-emerald-700">0×</span>
                          )}
                          {uniqueViolationLabels.map((lbl) => (
                            <span
                              key={lbl}
                              className="inline-block rounded-md border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-800"
                            >
                              {lbl}
                            </span>
                          ))}
                        </div>
                        {s.acknowledgedByTeacher && (
                          <p className="mt-0.5 text-[10px] font-semibold text-slate-500">
                            ✓ Sudah ditindaklanjuti
                          </p>
                        )}
                      </td>

                      <td className="px-3 py-3 text-center font-mono text-sm font-bold tabular-nums whitespace-nowrap">
                        {s.status === 'completed' && typeof s.score === 'number' ? (
                          <span className="text-blue-700">{s.score}</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11px] font-bold ${participantStatus.badgeClass}`}
                        >
                          {participantStatus.code}
                        </span>
                        {participantStatus.subNote && (
                          <p className="mt-0.5 text-[10px] font-medium text-amber-700">
                            {participantStatus.subNote}
                          </p>
                        )}
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSessionId(s.sessionId);
                              setTeacherNoteInput(s.teacherNote || '');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Detail
                          </button>
                          {s.violationCount > 0 && !s.acknowledgedByTeacher && (
                            <button
                              type="button"
                              disabled={actionBusyId === s.sessionId}
                              onClick={() => handleAcknowledge(s.sessionId)}
                              title="Tandai sudah ditindaklanjuti"
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Tandai
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={actionBusyId === s.sessionId}
                            onClick={() => handleDeleteSession(s.sessionId)}
                            title="Hapus log sesi ini"
                            className="inline-flex items-center rounded-lg border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50 cursor-pointer"
                            aria-label={`Hapus log monitoring ${s.studentName}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Chronological Violation Feed */}
      {recentViolationFeed.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Clock className="w-4 h-4 text-red-600" />
            <h3 className="text-base font-bold text-slate-900">
              Log Kejadian Pelanggaran Terbaru
            </h3>
          </div>
          <div className="mt-4 divide-y divide-slate-100">
            {recentViolationFeed.map((item) => (
              <div
                key={item.violationId}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-0"
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold shrink-0 ${
                      item.warningNumber >= 3
                        ? 'bg-red-600 text-white'
                        : 'bg-red-100 text-red-800 border border-red-200'
                    }`}
                  >
                    Peringatan {item.warningNumber <= 3 ? item.warningNumber : `3 (${item.warningNumber}×)`}
                  </span>
                  <div className="text-xs">
                    <span className="font-bold text-slate-900">{item.session.studentName}</span>{' '}
                    <span className="text-slate-500">
                      (Kelas {item.session.className} · {item.session.subject})
                    </span>{' '}
                    — <span className="font-semibold text-red-700">{item.label}</span>
                  </div>
                </div>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  {formatDateTimeId(item.occurredAt)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Detail & Teacher Action Modal */}
      {selectedSession && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="my-8 w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <p className="text-xs font-bold text-blue-700">
                  NEXORA CBT · SD NEGERI 2 NGUNENG
                </p>
                <h3 className="mt-1 text-lg font-bold text-slate-900">
                  Detail Pengawasan: {selectedSession.studentName}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  NISN {selectedSession.nisn} · Kelas {selectedSession.className} · {selectedSession.subject}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSessionId(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="Tutup detail"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
              <div>
                <p className="text-xs text-slate-500">Progres Soal</p>
                <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                  {selectedSession.answeredCount}/{selectedSession.totalQuestions}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Durasi / Sisa</p>
                <p className="font-mono text-sm font-bold text-slate-900 tabular-nums mt-0.5">
                  {selectedSession.status === 'in_progress'
                    ? formatCountdown(getRemainingSeconds(selectedSession, nowMs))
                    : formatDurationCompact(selectedSession, nowMs)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Pelanggaran</p>
                <p
                  className={`font-mono text-base font-bold tabular-nums ${
                    selectedSession.violationCount >= 3
                      ? 'text-red-600'
                      : selectedSession.violationCount > 0
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {selectedSession.violationCount}×
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Status</p>
                <p className="text-xs font-bold text-slate-800 mt-1">
                  {getParticipantStatus(selectedSession, nowMs).code}
                </p>
              </div>
            </div>

            {selectedSession.status === 'completed' && (
              <div className="mt-3 grid grid-cols-4 gap-2 rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-center">
                <div>
                  <p className="text-[11px] text-blue-700">Nilai Akhir</p>
                  <p className="font-mono text-base font-bold text-blue-800 tabular-nums">
                    {selectedSession.score ?? 0}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-emerald-700">Benar</p>
                  <p className="font-mono text-base font-bold text-emerald-800 tabular-nums">
                    {selectedSession.correctCount ?? 0}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-red-700">Salah</p>
                  <p className="font-mono text-base font-bold text-red-700 tabular-nums">
                    {selectedSession.wrongCount ?? 0}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-600">Kosong</p>
                  <p className="font-mono text-base font-bold text-slate-800 tabular-nums">
                    {selectedSession.unansweredCount ?? 0}
                  </p>
                </div>
              </div>
            )}

            <div className="mt-4">
              <p className="text-xs font-bold text-slate-700 mb-2">
                Riwayat Kejadian Pelanggaran ({selectedSession.violations.length})
              </p>
              {selectedSession.violations.length === 0 ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                  Siswa mengerjakan ujian dengan normal tanpa pelanggaran.
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                  {selectedSession.violations.map((v) => (
                    <div
                      key={v.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50/70 p-3 text-xs"
                    >
                      <div>
                        <span className="inline-block rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          Peringatan {v.warningNumber}
                        </span>
                        <p className="mt-1 font-bold text-red-900">{v.label}</p>
                        {v.details && <p className="text-[11px] text-red-700">{v.details}</p>}
                      </div>
                      <span className="font-mono text-[11px] text-red-800 tabular-nums shrink-0">
                        {formatDateTimeId(v.occurredAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-4">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Catatan Tindakan Guru / Admin (Opsional)
              </label>
              <input
                type="text"
                placeholder="Contoh: Sudah diperingatkan pengawas ruang ujian..."
                value={teacherNoteInput}
                onChange={(e) => setTeacherNoteInput(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs text-slate-900"
              />
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
              {selectedSession.violationCount > 0 ? (
                <button
                  type="button"
                  disabled={actionBusyId === selectedSession.sessionId}
                  onClick={() => handleResetWarnings(selectedSession.sessionId)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Peringatan
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedSessionId(null)}
                  className="min-h-[38px] rounded-xl border border-slate-200 px-4 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  disabled={actionBusyId === selectedSession.sessionId}
                  onClick={async () => {
                    await handleAcknowledge(selectedSession.sessionId, teacherNoteInput);
                    setSelectedSessionId(null);
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Simpan &amp; Tandai Ditindaklanjuti
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
