import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  LayoutGrid,
  Maximize2,
  Send,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { NexoraLogo } from './NexoraLogo';
import type {
  CompletionReason,
  PublicQuestion,
  StudentAnswerValue,
  StudentSessionData,
  Submission,
  ViolationType,
} from '../types';

interface ExamRunnerProps {
  session: StudentSessionData;
  onComplete: (result: Submission & { showResultToStudent?: boolean }) => void;
  onAbort: () => void;
}

const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

function getQuestionTypeLabel(qType: PublicQuestion['type']): string {
  switch (qType) {
    case 'complex':
      return 'Pilihan Ganda Kompleks';
    case 'true_false':
      return 'Benar / Salah';
    case 'match_agree':
      return 'Sesuai / Tidak Sesuai';
    default:
      return 'Pilihan Ganda';
  }
}

function isQuestionAnswered(q: PublicQuestion, value: StudentAnswerValue | undefined): boolean {
  const qType = q.type ?? 'single';
  if (qType === 'single') {
    return typeof value === 'number';
  }
  if (qType === 'complex') {
    return Array.isArray(value) && value.length > 0;
  }
  const stmtCount = q.statements?.length ?? 0;
  return (
    stmtCount > 0 &&
    Array.isArray(value) &&
    value.length >= stmtCount &&
    value.slice(0, stmtCount).every((v) => typeof v === 'boolean')
  );
}

interface WarningModalState {
  warningNumber: number;
  typeLabel: string;
  wasFullscreenExit: boolean;
}

function getClientViolationLabel(type: ViolationType): string {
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

export const ExamRunner: React.FC<ExamRunnerProps> = ({ session, onComplete, onAbort }) => {
  const storageKey = `cbt_progress_${session.examId}_${session.nisn}`;

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, StudentAnswerValue>>(() => {
    let localAnswers: Record<string, StudentAnswerValue> = {};
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as { answers?: Record<string, StudentAnswerValue> };
        localAnswers = parsed.answers ?? {};
      }
    } catch {
      // ignore storage errors
    }
    return {
      ...(session.restoredAnswers ?? {}),
      ...localAnswers,
    };
  });
  const [flagged, setFlagged] = useState<Record<string, boolean>>(() => {
    let localFlagged: Record<string, boolean> = {};
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as { flagged?: Record<string, boolean> };
        localFlagged = parsed.flagged ?? {};
      }
    } catch {
      // ignore storage errors
    }
    return {
      ...(session.restoredFlagged ?? {}),
      ...localFlagged,
    };
  });
  const [fontSize, setFontSize] = useState<'sm' | 'md' | 'lg'>('md');
  const initialRemainingSeconds = useMemo(() => {
    const startedMs = Date.parse(session.startedAt);
    const serverRefMs = session.serverTime ? Date.parse(session.serverTime) : NaN;
    const refNowMs = Number.isFinite(serverRefMs) ? serverRefMs : Date.now();
    const totalSeconds = session.durationMinutes * 60;
    if (!Number.isFinite(startedMs)) return totalSeconds;
    const elapsed = Math.max(0, Math.floor((refNowMs - startedMs) / 1000));
    return Math.max(0, totalSeconds - elapsed);
  }, [session.startedAt, session.serverTime, session.durationMinutes]);

  const deadlineLocalMsRef = useRef<number>(Date.now() + initialRemainingSeconds * 1000);
  const [secondsLeft, setSecondsLeft] = useState(initialRemainingSeconds);
  const [tabSwitches, setTabSwitches] = useState(() => session.restoredViolationCount ?? 0);
  const tabSwitchesRef = useRef<number>(session.restoredViolationCount ?? 0);
  const [warningModal, setWarningModal] = useState<WarningModalState | null>(() => {
    if (session.resumedAfterReload && (session.restoredViolationCount ?? 0) > 0) {
      const latest = session.restoredViolations?.[session.restoredViolations.length - 1];
      return {
        warningNumber: session.restoredViolationCount ?? 1,
        typeLabel: latest?.label || 'Melakukan Refresh Halaman Ujian',
        wasFullscreenExit: false,
      };
    }
    return null;
  });
  const [syncState, setSyncState] = useState<'saved' | 'saving' | 'offline'>('saved');
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(document.fullscreenElement));
  const [showGridDrawer, setShowGridDrawer] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showExitModal, setShowExitModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const isSubmittingRef = useRef(false);
  const isAbortingRef = useRef(false);
  const wasFullscreenRef = useRef(Boolean(document.fullscreenElement));
  const lastViolationTriggerRef = useRef(0);
  const lastInternalActionRef = useRef(0);
  const latestAnswersRef = useRef(answers);
  const latestFlaggedRef = useRef(flagged);
  const pendingSyncRef = useRef<{
    answers: Record<string, StudentAnswerValue>;
    flagged: Record<string, boolean>;
  } | null>(null);
  const syncInFlightRef = useRef(false);
  latestAnswersRef.current = answers;
  latestFlaggedRef.current = flagged;
  tabSwitchesRef.current = tabSwitches;

  const isStandalonePWA = useMemo(() => {
    try {
      return window.matchMedia('(display-mode: standalone)').matches;
    } catch {
      return false;
    }
  }, []);

  const canUseFullscreen = useMemo(() => {
    return typeof document.documentElement.requestFullscreen === 'function' && !isStandalonePWA;
  }, [isStandalonePWA]);

  const enterFullscreen = useCallback(async () => {
    if (!canUseFullscreen) return;
    lastInternalActionRef.current = Date.now();
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
      wasFullscreenRef.current = true;
      setIsFullscreen(true);
    } catch {
      // Browser may require a direct tap/click gesture; banner button handles it
    }
  }, [canUseFullscreen]);

  const exitFullscreenSafely = useCallback(() => {
    lastInternalActionRef.current = Date.now();
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    } catch {
      // ignore
    }
  }, []);

  const questions = session.questions;
  const activeQuestion = questions[currentIndex];

  // Local instant persistence
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ answers, flagged }));
    } catch {
      // ignore quota error
    }
  }, [answers, flagged, storageKey]);

  // Server answer auto-sync (debounced on change + offline queue retry + 10s heartbeat)
  const syncAnswersToServer = useCallback(
    async (ans: Record<string, StudentAnswerValue>, flg: Record<string, boolean>) => {
      if (!session.sessionId || isSubmittingRef.current) return;
      if (syncInFlightRef.current) {
        pendingSyncRef.current = { answers: ans, flagged: flg };
        return;
      }
      syncInFlightRef.current = true;
      setSyncState('saving');
      try {
        const res = await fetch('/api/exam-sessions/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: session.sessionId,
            sessionSecret: session.sessionSecret,
            examId: session.examId,
            nisn: session.nisn,
            answers: ans,
            flagged: flg,
          }),
        });
        if (res.ok) {
          if (pendingSyncRef.current?.answers === ans && pendingSyncRef.current?.flagged === flg) {
            pendingSyncRef.current = null;
          } else if (!pendingSyncRef.current) {
            pendingSyncRef.current = null;
          }
          setSyncState('saved');
        } else {
          pendingSyncRef.current = { answers: ans, flagged: flg };
          setSyncState('offline');
        }
      } catch {
        pendingSyncRef.current = { answers: ans, flagged: flg };
        setSyncState('offline');
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [session.examId, session.nisn, session.sessionId, session.sessionSecret]
  );

  const sendHeartbeatToServer = useCallback(async () => {
    if (!session.sessionId || isSubmittingRef.current || isAbortingRef.current) return;
    if (pendingSyncRef.current) {
      const queued = pendingSyncRef.current;
      await syncAnswersToServer(queued.answers, queued.flagged);
      return;
    }
    try {
      const res = await fetch('/api/exam-sessions/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: session.sessionId,
          sessionSecret: session.sessionSecret,
          examId: session.examId,
          nisn: session.nisn,
        }),
      });
      if (res.ok) {
        setSyncState('saved');
      }
    } catch {
      setSyncState('offline');
    }
  }, [session.examId, session.nisn, session.sessionId, session.sessionSecret, syncAnswersToServer]);

  useEffect(() => {
    if (!session.sessionId) return;
    pendingSyncRef.current = { answers, flagged };
    const timer = window.setTimeout(() => {
      syncAnswersToServer(answers, flagged);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [answers, flagged, session.sessionId, syncAnswersToServer]);

  useEffect(() => {
    if (!session.sessionId) return;
    const retryTimer = window.setInterval(() => {
      if (pendingSyncRef.current) {
        syncAnswersToServer(pendingSyncRef.current.answers, pendingSyncRef.current.flagged);
      }
    }, 3000);
    const heartbeat = window.setInterval(() => {
      sendHeartbeatToServer();
    }, 10_000);
    const handleOnline = () => {
      const target = pendingSyncRef.current ?? {
        answers: latestAnswersRef.current,
        flagged: latestFlaggedRef.current,
      };
      syncAnswersToServer(target.answers, target.flagged);
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.clearInterval(retryTimer);
      window.clearInterval(heartbeat);
      window.removeEventListener('online', handleOnline);
    };
  }, [session.sessionId, sendHeartbeatToServer, syncAnswersToServer]);

  // Report anti-cheating violation to local warning modal & server database
  const reportViolation = useCallback(
    async (type: ViolationType, details?: string) => {
      if (isSubmittingRef.current || isAbortingRef.current) return;
      const now = Date.now();
      if (now - lastViolationTriggerRef.current < 1500) {
        return;
      }
      lastViolationTriggerRef.current = now;

      const optimisticCount = tabSwitchesRef.current + 1;
      tabSwitchesRef.current = optimisticCount;
      setTabSwitches(optimisticCount);
      setWarningModal({
        warningNumber: optimisticCount,
        typeLabel: getClientViolationLabel(type),
        wasFullscreenExit: type === 'fullscreen_exit',
      });

      if (!session.sessionId) return;
      try {
        const res = await fetch('/api/exam-sessions/violation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: session.sessionId,
            sessionSecret: session.sessionSecret,
            examId: session.examId,
            nisn: session.nisn,
            type,
            details,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            violationCount: number;
            violation?: { label?: string };
          };
          setTabSwitches(data.violationCount);
          setWarningModal({
            warningNumber: data.violationCount,
            typeLabel: data.violation?.label || getClientViolationLabel(type),
            wasFullscreenExit: type === 'fullscreen_exit',
          });
        }
      } catch {
        // Offline: keep optimistic count and local warning
      }
    },
    [session.examId, session.nisn, session.sessionId, session.sessionSecret]
  );

  // Attempt entering fullscreen when exam starts
  useEffect(() => {
    enterFullscreen();
  }, [enterFullscreen]);

  // Anti-cheating browser event listeners: visibilitychange, blur, fullscreenchange, beforeunload
  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) {
        reportViolation('tab_switch', 'Siswa berpindah tab atau meminimalkan browser');
      }
    };

    const handleWindowBlur = () => {
      if (document.hidden) return;
      if (Date.now() - lastInternalActionRef.current < 900) return;
      reportViolation('window_blur', 'Siswa meninggalkan jendela/fokus aplikasi ujian');
    };

    const handleFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (active) {
        wasFullscreenRef.current = true;
      } else if (wasFullscreenRef.current && !isSubmittingRef.current && !isAbortingRef.current) {
        reportViolation('fullscreen_exit', 'Siswa keluar dari mode layar penuh');
      }
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isSubmittingRef.current || isAbortingRef.current) return;
      e.preventDefault();
      e.returnValue = '';

      if (session.sessionId && navigator.sendBeacon) {
        try {
          navigator.sendBeacon(
            '/api/exam-sessions/sync',
            new Blob(
              [
                JSON.stringify({
                  sessionId: session.sessionId,
                  sessionSecret: session.sessionSecret,
                  examId: session.examId,
                  nisn: session.nisn,
                  answers: latestAnswersRef.current,
                  flagged: latestFlaggedRef.current,
                }),
              ],
              { type: 'application/json' }
            )
          );
          navigator.sendBeacon(
            '/api/exam-sessions/violation',
            new Blob(
              [
                JSON.stringify({
                  sessionId: session.sessionId,
                  sessionSecret: session.sessionSecret,
                  examId: session.examId,
                  nisn: session.nisn,
                  type: 'close_attempt',
                  details: 'Siswa mencoba menutup tab atau me-refresh halaman ujian',
                }),
              ],
              { type: 'application/json' }
            )
          );
        } catch {
          // ignore beacon error
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleWindowBlur);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [reportViolation, session.examId, session.nisn, session.sessionId, session.sessionSecret]);

  const handleSubmit = useCallback(
    async (reason: CompletionReason = 'manual') => {
      if (isSubmitting || isSubmittingRef.current) return;
      isSubmittingRef.current = true;
      setIsSubmitting(true);
      setSubmitError(null);

      try {
        const finalAnswers = latestAnswersRef.current;
        const response = await fetch('/api/submissions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: session.sessionId,
            sessionSecret: session.sessionSecret,
            examId: session.examId,
            token: session.token,
            studentName: session.studentName,
            nisn: session.nisn,
            className: session.className,
            answers: finalAnswers,
            startedAt: session.startedAt,
            tabSwitches,
            completionReason: reason,
          }),
        });

        const payload = await response.json();
        if (response.status === 409 && payload?.submission) {
          const finalResult = payload.submission as Submission & { showResultToStudent?: boolean };
          pendingSyncRef.current = null;
          try {
            localStorage.removeItem(storageKey);
          } catch {
            // ignore storage error
          }
          exitFullscreenSafely();
          onComplete(finalResult);
          return;
        }
        if (!response.ok) {
          throw new Error(payload.error || 'Gagal menyimpan jawaban ujian.');
        }

        pendingSyncRef.current = null;
        try {
          localStorage.removeItem(storageKey);
          const historyRaw = localStorage.getItem('cbt_local_history');
          const history: Submission[] = historyRaw ? JSON.parse(historyRaw) : [];
          history.unshift(payload);
          localStorage.setItem('cbt_local_history', JSON.stringify(history.slice(0, 20)));
        } catch {
          // ignore storage error
        }

        exitFullscreenSafely();
        onComplete(payload);
      } catch (err) {
        isSubmittingRef.current = false;
        setSubmitError(
          err instanceof Error
            ? err.message
            : 'Koneksi terputus saat menyimpan jawaban. Coba klik Kirim Ulang.'
        );
        setIsSubmitting(false);
      }
    },
    [exitFullscreenSafely, isSubmitting, onComplete, session, storageKey, tabSwitches]
  );

  const handleSubmitRef = useRef(handleSubmit);
  handleSubmitRef.current = handleSubmit;

  useEffect(() => {
    deadlineLocalMsRef.current = Date.now() + initialRemainingSeconds * 1000;
    setSecondsLeft(initialRemainingSeconds);

    if (initialRemainingSeconds <= 0) {
      handleSubmitRef.current('timeout');
      return;
    }

    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadlineLocalMsRef.current - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        window.clearInterval(timer);
        handleSubmitRef.current('timeout');
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [initialRemainingSeconds]);

  const answeredCount = useMemo(
    () => questions.filter((q) => isQuestionAnswered(q, answers[q.id])).length,
    [answers, questions]
  );
  const flaggedCount = useMemo(
    () => questions.filter((q) => flagged[q.id]).length,
    [flagged, questions]
  );
  const unansweredCount = questions.length - answeredCount;

  const formatTime = (totalSec: number) => {
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  };

  const selectSingleOption = (optIndex: number) => {
    if (!activeQuestion) return;
    setAnswers((prev) => ({
      ...prev,
      [activeQuestion.id]: optIndex,
    }));
  };

  const toggleComplexOption = (optIndex: number) => {
    if (!activeQuestion) return;
    setAnswers((prev) => {
      const current = Array.isArray(prev[activeQuestion.id])
        ? (prev[activeQuestion.id] as number[])
        : [];
      const exists = current.includes(optIndex);
      const next = exists
        ? current.filter((i) => i !== optIndex)
        : [...current, optIndex].sort((a, b) => a - b);
      return {
        ...prev,
        [activeQuestion.id]: next,
      };
    });
  };

  const selectStatementAnswer = (stmtIdx: number, val: boolean) => {
    if (!activeQuestion) return;
    const total = activeQuestion.statements?.length ?? 0;
    setAnswers((prev) => {
      const existing = Array.isArray(prev[activeQuestion.id])
        ? [...(prev[activeQuestion.id] as Array<boolean | null>)]
        : Array.from({ length: total }, () => null);
      while (existing.length < total) existing.push(null);
      existing[stmtIdx] = val;
      return {
        ...prev,
        [activeQuestion.id]: existing,
      };
    });
  };

  const toggleFlag = () => {
    if (!activeQuestion) return;
    setFlagged((prev) => ({
      ...prev,
      [activeQuestion.id]: !prev[activeQuestion.id],
    }));
  };

  const isTimeCritical = secondsLeft <= 300;
  const textSizeClass =
    fontSize === 'sm' ? 'text-sm leading-relaxed' : fontSize === 'lg' ? 'text-lg leading-relaxed' : 'text-base leading-relaxed';

  const activeType = activeQuestion.type ?? 'single';
  const activeAnswer = answers[activeQuestion.id];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Focused Exam Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <NexoraLogo className="hidden sm:block h-8 w-8 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold tracking-wider text-[#0F2A56] uppercase">
                NEXORA CBT · SMART DIGITAL EXAMINATION
              </p>
              <h1 className="truncate text-sm font-bold text-slate-900 sm:text-base">
                {session.title}
              </h1>
              <p className="truncate text-xs text-slate-500">
                {session.studentName} · NISN {session.nisn} · Kelas {session.className}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold sm:px-2.5 ${
                syncState === 'offline'
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
              title="Jawaban tersimpan otomatis ke server"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="whitespace-nowrap">
                {syncState === 'saving'
                  ? 'Menyimpan...'
                  : syncState === 'offline'
                    ? 'Antrean Offline'
                    : 'Tersimpan'}
              </span>
            </span>

            {tabSwitches > 0 && (
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold tabular-nums ${
                  tabSwitches >= 3
                    ? 'border-red-300 bg-red-50 text-red-700'
                    : 'border-amber-300 bg-amber-50 text-amber-800'
                }`}
                title="Jumlah peringatan pengawasan ujian"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                Peringatan: {tabSwitches}
              </span>
            )}

            <div className="hidden sm:flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setFontSize('sm')}
                className={`px-2 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  fontSize === 'sm' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
                aria-label="Ukuran huruf kecil"
              >
                A-
              </button>
              <button
                type="button"
                onClick={() => setFontSize('md')}
                className={`px-2 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  fontSize === 'md' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
                aria-label="Ukuran huruf normal"
              >
                A
              </button>
              <button
                type="button"
                onClick={() => setFontSize('lg')}
                className={`px-2 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  fontSize === 'lg' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
                aria-label="Ukuran huruf besar"
              >
                A+
              </button>
            </div>

            <div
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-sm font-semibold tabular-nums ${
                isTimeCritical
                  ? 'border-red-300 bg-red-50 text-red-700'
                  : 'border-slate-200 bg-slate-50 text-slate-900'
              }`}
              aria-label="Sisa waktu ujian"
            >
              <Clock className="w-4 h-4 shrink-0" />
              <span>{formatTime(secondsLeft)}</span>
            </div>

            <button
              type="button"
              onClick={() => setShowGridDrawer(true)}
              className="inline-flex lg:hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <LayoutGrid className="w-4 h-4" />
              <span>Nomor</span>
            </button>

            <button
              type="button"
              onClick={() => setShowConfirmModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span>SELESAI UJIAN</span>
            </button>

            <button
              type="button"
              onClick={() => setShowExitModal(true)}
              className="hidden sm:inline-flex items-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              Keluar
            </button>
          </div>
        </div>

        {/* Fullscreen Supervision Prompt Bar (shown only if browser requires direct click to enter fullscreen) */}
        {canUseFullscreen && !isFullscreen && (
          <div className="border-t border-blue-100 bg-blue-50/90 px-4 py-2 sm:px-6">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-blue-900">
                Pengawasan Ujian Aktif · Aktifkan mode layar penuh agar pengerjaan ujian lebih fokus.
              </span>
              <button
                type="button"
                onClick={() => enterFullscreen()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-800 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                Aktifkan Layar Penuh
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Two-Column Exam Stage */}
      <main className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-12">
        <section className="lg:col-span-8 flex flex-col">
          <div className="flex-1 rounded-2xl border border-slate-200 bg-white p-5 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                <span className="font-bold text-slate-900 tabular-nums">
                  Soal {currentIndex + 1} dari {questions.length}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-blue-700">{getQuestionTypeLabel(activeType)}</span>
                {flagged[activeQuestion.id] && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                      <Flag className="w-3.5 h-3.5" />
                      Ragu-ragu
                    </span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={toggleFlag}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  flagged[activeQuestion.id]
                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Flag className="w-3.5 h-3.5" />
                {flagged[activeQuestion.id] ? 'Batal Ragu-ragu' : 'Tandai Ragu-ragu'}
              </button>
            </div>

            {activeQuestion.stimulus && (
              <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
                <p className="text-xs font-semibold text-slate-500 mb-2">
                  Bacalah teks atau informasi berikut dengan saksama:
                </p>
                <p className={`whitespace-pre-line text-slate-800 ${textSizeClass}`}>
                  {activeQuestion.stimulus}
                </p>
              </div>
            )}

            <div className="mt-6">
              <p className={`font-medium text-slate-900 ${textSizeClass}`}>
                {activeQuestion.prompt}
              </p>
              {activeType === 'complex' && (
                <p className="mt-1.5 text-xs font-medium text-blue-700">
                  Pilih lebih dari satu jawaban yang benar.
                </p>
              )}
            </div>

            {/* Type 1: Single Choice ABCD */}
            {activeType === 'single' && activeQuestion.options && (
              <div className="mt-6 space-y-3" role="radiogroup" aria-label={`Pilihan jawaban soal ${currentIndex + 1}`}>
                {activeQuestion.options.map((optText, idx) => {
                  const isSelected = activeAnswer === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => selectSingleOption(idx)}
                      className={`flex w-full min-h-[52px] items-start gap-3.5 rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-blue-700 bg-blue-50/70 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                          isSelected
                            ? 'bg-blue-700 text-white'
                            : 'border border-slate-300 bg-slate-50 text-slate-700'
                        }`}
                      >
                        {OPTION_LABELS[idx]}
                      </span>
                      <span className={`flex-1 ${textSizeClass}`}>{optText}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Type 2: Complex Multi-Select */}
            {activeType === 'complex' && activeQuestion.options && (
              <div className="mt-6 space-y-3" role="group" aria-label={`Pilihan ganda kompleks soal ${currentIndex + 1}`}>
                {activeQuestion.options.map((optText, idx) => {
                  const pickedArr = Array.isArray(activeAnswer) ? (activeAnswer as number[]) : [];
                  const isSelected = pickedArr.includes(idx);
                  return (
                    <button
                      key={idx}
                      type="button"
                      role="checkbox"
                      aria-checked={isSelected}
                      onClick={() => toggleComplexOption(idx)}
                      className={`flex w-full min-h-[52px] items-start gap-3.5 rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-blue-700 bg-blue-50/70 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-xs font-bold ${
                          isSelected
                            ? 'border-blue-700 bg-blue-700 text-white'
                            : 'border-slate-300 bg-slate-50 text-slate-700'
                        }`}
                      >
                        {isSelected ? <Check className="w-4 h-4" /> : OPTION_LABELS[idx]}
                      </span>
                      <span className={`flex-1 ${textSizeClass}`}>{optText}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Type 3 & 4: Benar/Salah & Sesuai/Tidak Sesuai Statement Table */}
            {(activeType === 'true_false' || activeType === 'match_agree') && activeQuestion.statements && (
              <div className="mt-6 overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                    <tr>
                      <th className="px-4 py-3">Pernyataan</th>
                      <th className="px-3 py-3 text-center w-28">
                        {activeType === 'true_false' ? 'Benar' : 'Sesuai'}
                      </th>
                      <th className="px-3 py-3 text-center w-32">
                        {activeType === 'true_false' ? 'Salah' : 'Tidak Sesuai'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {activeQuestion.statements.map((stmtText, sIdx) => {
                      const pickedArr = Array.isArray(activeAnswer)
                        ? (activeAnswer as Array<boolean | null>)
                        : [];
                      const currentVal = pickedArr[sIdx];
                      const trueLabel = activeType === 'true_false' ? 'Benar' : 'Sesuai';
                      const falseLabel = activeType === 'true_false' ? 'Salah' : 'Tidak Sesuai';

                      return (
                        <tr key={sIdx} className="hover:bg-slate-50/70">
                          <td className={`px-4 py-3.5 text-slate-800 ${textSizeClass}`}>
                            {stmtText}
                          </td>
                          <td className="px-3 py-3 text-center">
                            <button
                              type="button"
                              onClick={() => selectStatementAnswer(sIdx, true)}
                              className={`inline-flex min-h-[40px] min-w-[84px] items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                                currentVal === true
                                  ? 'border-blue-700 bg-blue-700 text-white'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {trueLabel}
                            </button>
                          </td>
                          <td className="px-3 py-3 text-center">
                            <button
                              type="button"
                              onClick={() => selectStatementAnswer(sIdx, false)}
                              className={`inline-flex min-h-[40px] min-w-[96px] items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                                currentVal === false
                                  ? 'border-blue-700 bg-blue-700 text-white'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {falseLabel}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Previous / Next Controls */}
            <div className="mt-8 flex items-center justify-between gap-3 border-t border-slate-100 pt-5">
              <button
                type="button"
                disabled={currentIndex === 0}
                onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Sebelumnya
              </button>

              {currentIndex < questions.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setCurrentIndex((prev) => Math.min(questions.length - 1, prev + 1))}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 cursor-pointer"
                >
                  Berikutnya
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowConfirmModal(true)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  SELESAI UJIAN
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Desktop Question Navigation Panel */}
        <aside className="hidden lg:block lg:col-span-4">
          <div className="sticky top-24 rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-sm font-bold text-slate-900">Navigasi Nomor Soal</h2>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              {answeredCount} dijawab · {flaggedCount} ragu · {unansweredCount} kosong
            </p>

            <div className="mt-4 grid grid-cols-5 gap-2 max-h-80 overflow-y-auto pr-1">
              {questions.map((q, idx) => {
                const isAnswered = isQuestionAnswered(q, answers[q.id]);
                const isFlag = Boolean(flagged[q.id]);
                const isActive = idx === currentIndex;

                let stateClasses = 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50';
                if (isFlag) {
                  stateClasses = 'border-amber-300 bg-amber-50 text-amber-900';
                } else if (isAnswered) {
                  stateClasses = 'border-emerald-300 bg-emerald-50 text-emerald-900';
                }

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setCurrentIndex(idx)}
                    className={`relative flex min-h-[44px] items-center justify-center rounded-xl border text-sm font-semibold tabular-nums transition-colors cursor-pointer ${stateClasses} ${
                      isActive ? 'ring-2 ring-blue-700 ring-offset-1' : ''
                    }`}
                    aria-label={`Soal nomor ${idx + 1}`}
                  >
                    {idx + 1}
                    {isAnswered && !isFlag && (
                      <Check className="w-3 h-3 text-emerald-700 absolute top-1 right-1" />
                    )}
                    {isFlag && (
                      <Flag className="w-3 h-3 text-amber-700 absolute top-1 right-1" />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-5 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-emerald-300 bg-emerald-50 text-emerald-700">
                  <Check className="w-3 h-3" />
                </span>
                <span>Sudah dijawab</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-amber-300 bg-amber-50 text-amber-700">
                  <Flag className="w-3 h-3" />
                </span>
                <span>Ditandai ragu-ragu</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-slate-200 bg-white text-slate-500">
                  ·
                </span>
                <span>Belum dijawab</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowConfirmModal(true)}
              className="mt-6 flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 transition-colors cursor-pointer"
            >
              <Send className="w-4 h-4" />
              SELESAI UJIAN
            </button>
          </div>
        </aside>
      </main>

      {/* Mobile Question Grid Drawer */}
      {showGridDrawer && (
        <div className="fixed inset-0 z-50 flex items-end bg-slate-900/50 backdrop-blur-xs lg:hidden">
          <div className="w-full rounded-t-3xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">Nomor Soal</h2>
                <p className="text-xs text-slate-500 tabular-nums">
                  {answeredCount} dijawab · {flaggedCount} ragu · {unansweredCount} kosong
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGridDrawer(false)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="Tutup daftar soal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-5 gap-2 max-h-64 overflow-y-auto py-1">
              {questions.map((q, idx) => {
                const isAnswered = isQuestionAnswered(q, answers[q.id]);
                const isFlag = Boolean(flagged[q.id]);
                const isActive = idx === currentIndex;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      setCurrentIndex(idx);
                      setShowGridDrawer(false);
                    }}
                    className={`flex min-h-[44px] items-center justify-center rounded-xl border text-sm font-semibold tabular-nums cursor-pointer ${
                      isFlag
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : isAnswered
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 bg-white text-slate-700'
                    } ${isActive ? 'ring-2 ring-blue-700' : ''}`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setShowGridDrawer(false);
                  setShowExitModal(true);
                }}
                className="min-h-[44px] rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-700 cursor-pointer"
              >
                Keluar Ujian
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowGridDrawer(false);
                  setShowConfirmModal(true);
                }}
                className="min-h-[44px] rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white cursor-pointer"
              >
                SELESAI UJIAN
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Submit Confirmation Modal */}
      {showConfirmModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">Konfirmasi Penyelesaian Ujian</h3>
            <p className="mt-2 text-sm text-slate-600">
              Pastikan seluruh jawaban telah diperiksa. Setelah diselesaikan, sesi ujian akan dikunci dan jawaban tidak dapat diubah atau diulang.
            </p>

            <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
              <div>
                <p className="text-lg font-bold text-emerald-700 tabular-nums">{answeredCount}</p>
                <p className="text-xs text-slate-600">Sudah Dijawab</p>
              </div>
              <div>
                <p className="text-lg font-bold text-amber-700 tabular-nums">{flaggedCount}</p>
                <p className="text-xs text-slate-600">Ragu-ragu</p>
              </div>
              <div>
                <p className="text-lg font-bold text-slate-700 tabular-nums">{unansweredCount}</p>
                <p className="text-xs text-slate-600">Belum Dijawab</p>
              </div>
            </div>

            {unansweredCount > 0 && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>Masih ada {unansweredCount} soal yang belum dijawab.</span>
              </div>
            )}

            {submitError && (
              <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                {submitError}
              </div>
            )}

            <div className="mt-6 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setShowConfirmModal(false)}
                className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                KEMBALI MENGERJAKAN
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleSubmit('manual')}
                className="min-h-[44px] rounded-xl bg-emerald-600 px-4 py-2 text-xs sm:text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
              >
                {isSubmitting ? 'MENYIMPAN JAWABAN...' : 'YA, SELESAIKAN UJIAN'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Abort Confirmation Modal */}
      {showExitModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">Keluar dari Sesi Ujian?</h3>
            <p className="mt-2 text-sm text-slate-600">
              Jawaban Anda belum dikirim ke server guru. Jika Anda kembali menggunakan NISN yang sama, progres terakhir tetap tersimpan di perangkat ini.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowExitModal(false)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 cursor-pointer"
              >
                Lanjut Ujian
              </button>
              <button
                type="button"
                onClick={async () => {
                  isAbortingRef.current = true;
                  await syncAnswersToServer(latestAnswersRef.current, latestFlaggedRef.current);
                  exitFullscreenSafely();
                  onAbort();
                }}
                className="min-h-[40px] rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 cursor-pointer"
              >
                Keluar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Anti-Cheating Warning Modal */}
      {warningModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="anti-cheat-warning-title"
        >
          <div className="w-full max-w-md rounded-2xl border-2 border-red-300 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                    warningModal.warningNumber >= 3
                      ? 'bg-red-100 text-red-700'
                      : warningModal.warningNumber === 2
                        ? 'bg-orange-100 text-orange-700'
                        : 'bg-amber-100 text-amber-700'
                  }`}
                >
                  <ShieldAlert className="w-6 h-6" />
                </div>
                <div>
                  <span
                    className={`inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-bold ${
                      warningModal.warningNumber >= 3
                        ? 'bg-red-600 text-white'
                        : warningModal.warningNumber === 2
                          ? 'bg-orange-600 text-white'
                          : 'bg-amber-500 text-white'
                    }`}
                  >
                    {warningModal.warningNumber <= 3
                      ? `Peringatan ${warningModal.warningNumber}`
                      : `Peringatan 3 (Pelanggaran ke-${warningModal.warningNumber})`}
                  </span>
                  <p className="mt-1 text-xs font-medium text-slate-500">
                    {warningModal.typeLabel}
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-950">
              <p id="anti-cheat-warning-title" className="font-extrabold tracking-tight text-red-700">
                PERINGATAN!
              </p>
              <p className="mt-1.5 leading-relaxed font-medium">
                Anda terdeteksi meninggalkan halaman ujian.
                <br />
                Aktivitas ini tercatat dalam sistem pengawasan ujian.
                <br />
                Mohon tetap fokus mengerjakan soal.
              </p>
            </div>

            <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700">
              {warningModal.warningNumber === 1 && (
                <span>
                  Ini adalah <strong>Peringatan 1</strong>. Jawaban Anda tetap tersimpan otomatis dan ujian tetap dapat dilanjutkan.
                </span>
              )}
              {warningModal.warningNumber === 2 && (
                <span className="font-medium text-orange-900">
                  Ini adalah <strong>Peringatan 2 (Lebih Tegas)</strong>. Kejadian telah dicatat. Pelanggaran berikutnya akan mengirimkan notifikasi ke Guru &amp; Admin.
                </span>
              )}
              {warningModal.warningNumber >= 3 && (
                <span className="font-semibold text-red-800">
                  <strong>Peringatan 3 (Serius)</strong>: Pelanggaran berulang telah dikirim sebagai notifikasi ke Dashboard Guru &amp; Admin. Jawaban Anda tetap aman dan ujian tetap dilanjutkan menunggu keputusan Guru/Pengawas.
                </span>
              )}
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={async () => {
                  const shouldReenterFullscreen = warningModal.wasFullscreenExit && canUseFullscreen;
                  setWarningModal(null);
                  if (shouldReenterFullscreen) {
                    await enterFullscreen();
                  }
                }}
                className="w-full min-h-[44px] rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                {warningModal.wasFullscreenExit && canUseFullscreen
                  ? 'Kembali ke Layar Penuh & Lanjutkan Ujian'
                  : 'Saya Mengerti & Lanjutkan Ujian'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
