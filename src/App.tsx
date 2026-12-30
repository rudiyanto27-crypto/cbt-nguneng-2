import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Home, Lock, Wifi, WifiOff } from 'lucide-react';
import { ExamResultView } from './components/ExamResultView';
import { NexoraLogo } from './components/NexoraLogo';
import { ExamRunner } from './components/ExamRunner';
import { PanduanModal } from './components/PanduanModal';
import { OfflineIndicator } from './components/PWAInstallButton';
import { StudentPortal } from './components/StudentPortal';
import { TeacherDashboard } from './components/TeacherDashboard';
import { DEFAULT_SETTINGS } from './data/seedExams';
import { useOnlineStatus } from './hooks/usePWAInstall';
import type {
  PublicExamSummary,
  PublicSchoolSettings,
  StudentSessionData,
  Submission,
} from './types';

type AppView = 'student' | 'exam' | 'result' | 'teacher';

const ACTIVE_SESSION_STORAGE_KEY = 'cbt_active_exam_session';
const EXAM_MOUNTED_FLAG = 'cbt_exam_mounted';
const COMPLETED_RESULT_STORAGE_KEY = 'cbt_last_completed_result';

function isPageReloadNavigation(): boolean {
  try {
    const entries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (entries && entries.length > 0 && entries[0].type === 'reload') {
      return true;
    }
    return sessionStorage.getItem(EXAM_MOUNTED_FLAG) === '1';
  } catch {
    return false;
  }
}

function hasTeacherPortalIntent(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    const portalParam = (params.get('portal') || params.get('view') || '').toLowerCase();
    if (portalParam === 'guru' || portalParam === 'teacher' || portalParam === 'admin') {
      return true;
    }
    const hash = window.location.hash.toLowerCase();
    if (hash === '#guru' || hash === '#portal-guru' || hash === '#teacher') {
      return true;
    }
    if (sessionStorage.getItem('cbt_operator_pin')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export default function App() {
  const [view, setView] = useState<AppView>(() => (hasTeacherPortalIntent() ? 'teacher' : 'student'));
  const viewRef = useRef<AppView>(view);
  viewRef.current = view;

  const [settings, setSettings] = useState<PublicSchoolSettings>({
    schoolName: DEFAULT_SETTINGS.schoolName,
    academicYear: DEFAULT_SETTINGS.academicYear,
    academicClasses: DEFAULT_SETTINGS.academicClasses,
    examTitleBanner: DEFAULT_SETTINGS.examTitleBanner,
    themeColor: DEFAULT_SETTINGS.themeColor,
  });
  const [exams, setExams] = useState<PublicExamSummary[]>([]);
  const [loadingExams, setLoadingExams] = useState(true);
  const [activeSession, setActiveSession] = useState<StudentSessionData | null>(null);
  const [lastResult, setLastResult] = useState<(Submission & { showResultToStudent?: boolean }) | null>(null);
  const [showGuideModal, setShowGuideModal] = useState(false);
  const isOnline = useOnlineStatus();

  const schoolDisplayName =
    !settings.schoolName?.trim() || settings.schoolName.trim() === 'SDN 2 Nguneng'
      ? 'SD NEGERI 2 NGUNENG'
      : settings.schoolName.trim();
  const academicYearDisplay = settings.academicYear?.trim() || '2025/2026';

  const lastRefreshAtRef = useRef<number>(0);

  // Unregister any stale dev-sw.js service worker from earlier dev sessions so live client/API updates always load
  useEffect(() => {
    if (!import.meta.env.DEV || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }
    navigator.serviceWorker.getRegistrations().then((regs) => {
      regs.forEach((reg) => {
        const scriptUrl = reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
        if (scriptUrl.includes('dev-sw.js')) {
          reg.unregister().catch(() => {});
        }
      });
    }).catch(() => {});
  }, []);

  const saveActiveSessionPointer = (session: StudentSessionData) => {
    try {
      if (session.sessionId) {
        localStorage.setItem(
          ACTIVE_SESSION_STORAGE_KEY,
          JSON.stringify({
            sessionId: session.sessionId,
            sessionSecret: session.sessionSecret,
            examId: session.examId,
            nisn: session.nisn,
            token: session.token,
          })
        );
      }
      sessionStorage.setItem(EXAM_MOUNTED_FLAG, '1');
    } catch {
      // ignore storage errors
    }
  };

  const clearActiveSessionPointer = () => {
    try {
      localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
      sessionStorage.removeItem(EXAM_MOUNTED_FLAG);
    } catch {
      // ignore storage errors
    }
  };

  const loadPublicData = useCallback(async () => {
    lastRefreshAtRef.current = Date.now();
    setLoadingExams(true);
    try {
      const [settingsRes, examsRes] = await Promise.all([
        fetch('/api/settings', { cache: 'no-store' }),
        fetch('/api/exams', { cache: 'no-store' }),
      ]);
      if (settingsRes.ok) {
        const s = (await settingsRes.json()) as PublicSchoolSettings;
        setSettings(s);
      }
      if (examsRes.ok) {
        const ex = (await examsRes.json()) as PublicExamSummary[];
        setExams(ex);
      }
    } catch {
      // keep fallback state when offline
    } finally {
      setLoadingExams(false);
    }
  }, []);

  useEffect(() => {
    loadPublicData();
  }, [loadPublicData]);

  // Restore active exam session automatically if student refreshes or reopens browser
  useEffect(() => {
    if (hasTeacherPortalIntent()) {
      return;
    }
    let cancelled = false;
    const tryResume = async () => {
      try {
        const raw = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
        if (!raw) return;
        const pointer = JSON.parse(raw) as {
          sessionId?: string;
          sessionSecret?: string;
          examId?: string;
          nisn?: string;
          token?: string;
        };
        if (!pointer.sessionId || !pointer.examId || !pointer.nisn || !pointer.token) {
          clearActiveSessionPointer();
          return;
        }
        const isReload = isPageReloadNavigation();
        const res = await fetch('/api/exam-sessions/resume', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: pointer.sessionId,
            sessionSecret: pointer.sessionSecret,
            examId: pointer.examId,
            nisn: pointer.nisn,
            token: pointer.token,
            isReload,
          }),
        });
        if (!res.ok) {
          if (res.status === 409) {
            const errData = (await res.json().catch(() => null)) as {
              completedResult?: Submission & { showResultToStudent?: boolean };
            } | null;
            clearActiveSessionPointer();
            if (!cancelled && viewRef.current !== 'teacher' && errData?.completedResult) {
              try {
                sessionStorage.setItem(
                  COMPLETED_RESULT_STORAGE_KEY,
                  JSON.stringify(errData.completedResult)
                );
              } catch {
                // ignore storage error
              }
              setLastResult(errData.completedResult);
              setView('result');
            }
            return;
          }
          if (res.status === 404 || res.status === 401 || res.status === 403) {
            clearActiveSessionPointer();
          }
          return;
        }
        const restored = (await res.json()) as StudentSessionData;
        if (!cancelled && viewRef.current !== 'teacher') {
          saveActiveSessionPointer(restored);
          setActiveSession(restored);
          setView('exam');
        }
      } catch {
        // offline or transient failure; keep pointer for next try
      }
    };

    try {
      const hasActive = Boolean(localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY));
      const savedCompleted = sessionStorage.getItem(COMPLETED_RESULT_STORAGE_KEY);
      if (!hasActive && savedCompleted) {
        const parsed = JSON.parse(savedCompleted) as Submission & { showResultToStudent?: boolean };
        if (parsed && parsed.id) {
          setLastResult(parsed);
          setView('result');
          return;
        }
      }
    } catch {
      // ignore storage errors
    }

    tryResume();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (view !== 'student') return;
    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastRefreshAtRef.current > 5000) {
        loadPublicData();
      }
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [view, loadPublicData]);

  // Focused exam mode hides global chrome completely
  if (view === 'exam' && activeSession) {
    return (
      <>
        <ExamRunner
          session={activeSession}
          onComplete={(result) => {
            clearActiveSessionPointer();
            try {
              sessionStorage.setItem(COMPLETED_RESULT_STORAGE_KEY, JSON.stringify(result));
            } catch {
              // ignore storage error
            }
            setLastResult(result);
            setActiveSession(null);
            setView('result');
          }}
          onAbort={() => {
            clearActiveSessionPointer();
            setActiveSession(null);
            setView('student');
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <div
      className="min-h-screen bg-[#F8FAFC] flex flex-col relative"
      style={
        settings.pageBgImageDataUrl
          ? {
              backgroundImage: `url(${settings.pageBgImageDataUrl})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
              backgroundAttachment: 'fixed',
            }
          : undefined
      }
    >
      {settings.pageBgImageDataUrl && (
        <div className="pointer-events-none fixed inset-0 z-0 bg-[#F8FAFC]/88 backdrop-blur-[2px]" />
      )}

      {/* Thin, Clean CBT Platform Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex min-h-[60px] max-w-[1100px] items-center justify-between gap-3 px-3 py-2 sm:min-h-[64px] sm:gap-6 sm:px-6">
          {/* Brand Identity & System Status */}
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <button
              type="button"
              onClick={() => {
                loadPublicData();
                setView('student');
              }}
              className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer"
            >
              {settings.logoDataUrl ? (
                <img
                  src={settings.logoDataUrl}
                  alt={`Logo NEXORA CBT — ${schoolDisplayName}`}
                  className="h-8 w-8 rounded-lg object-contain bg-white border border-slate-200 p-0.5 shrink-0 sm:h-9 sm:w-9"
                />
              ) : (
                <NexoraLogo className="h-8 w-8 shrink-0 sm:h-9 sm:w-9" />
              )}
              <span className="flex flex-col gap-0.5 min-w-0">
                <span className="text-xs font-extrabold leading-none tracking-tight text-[#0F2A56] sm:text-sm whitespace-nowrap">
                  NEXORA CBT
                </span>
                <span className="truncate text-[9px] font-semibold leading-none tracking-wider text-blue-700 uppercase sm:text-[10px]">
                  SMART DIGITAL EXAMINATION
                </span>
              </span>
            </button>

            <span className="hidden md:block h-6 w-px bg-slate-200 shrink-0" aria-hidden="true" />

            <span
              className={`hidden md:inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold shrink-0 ${
                isOnline
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
              title={isOnline ? 'Koneksi sistem aktif' : 'Mode offline'}
            >
              {isOnline ? <Wifi className="h-3.5 w-3.5 shrink-0" /> : <WifiOff className="h-3.5 w-3.5 shrink-0" />}
              <span>{isOnline ? 'Online' : 'Offline'}</span>
            </span>
          </div>

          {/* Consistent Navigation: Beranda, Panduan, Portal Guru */}
          <nav className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                loadPublicData();
                setView('student');
              }}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:px-3.5 ${
                view === 'student'
                  ? 'border-slate-200 bg-slate-100 text-[#0F2A56]'
                  : 'border-transparent text-slate-600 hover:border-slate-200 hover:bg-slate-50 hover:text-[#0F2A56]'
              }`}
            >
              <Home className="h-3.5 w-3.5 shrink-0" />
              <span>Beranda</span>
            </button>

            <button
              type="button"
              onClick={() => setShowGuideModal(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-xs font-semibold text-slate-600 transition-colors hover:border-slate-200 hover:bg-slate-50 hover:text-[#0F2A56] whitespace-nowrap shrink-0 cursor-pointer sm:px-3.5"
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0" />
              <span>Panduan</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (view === 'teacher') {
                  loadPublicData();
                  setView('student');
                } else {
                  setView('teacher');
                }
              }}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:px-3.5 ${
                view === 'teacher'
                  ? 'border-[#0F2A56] bg-[#0F2A56] text-white hover:bg-[#16376E]'
                  : 'border-slate-300 bg-white text-[#0F2A56] hover:border-[#0F2A56]/50 hover:bg-slate-50'
              }`}
            >
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>{view === 'teacher' ? 'Portal Siswa' : 'Portal Guru'}</span>
            </button>
          </nav>
        </div>
      </header>

      <main id="top" className="relative z-10 flex-1">
        {view === 'student' && (
          <StudentPortal
            settings={settings}
            exams={exams}
            loadingExams={loadingExams}
            onRefreshExams={loadPublicData}
            onStartSession={(session) => {
              try {
                sessionStorage.removeItem(COMPLETED_RESULT_STORAGE_KEY);
              } catch {
                // ignore
              }
              saveActiveSessionPointer(session);
              setActiveSession(session);
              setView('exam');
            }}
            onOpenGuide={() => setShowGuideModal(true)}
          />
        )}

        {view === 'result' && lastResult && (
          <ExamResultView
            result={lastResult}
            onBackHome={() => {
              try {
                sessionStorage.removeItem(COMPLETED_RESULT_STORAGE_KEY);
              } catch {
                // ignore
              }
              setLastResult(null);
              loadPublicData();
              setView('student');
            }}
          />
        )}

        {view === 'teacher' && (
          <TeacherDashboard
            settings={settings}
            onSettingsUpdated={(next) => setSettings(next)}
            onExamsChanged={loadPublicData}
            onBackHome={() => {
              loadPublicData();
              setView('student');
            }}
          />
        )}
      </main>

      <footer className="relative z-10 border-t border-slate-200 bg-white py-4">
        <div className="mx-auto flex max-w-[1100px] flex-col gap-2.5 px-4 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <NexoraLogo className="h-6 w-6 shrink-0" />
            <div className="min-w-0">
              <p className="font-bold tracking-tight text-[#0F2A56]">
                NEXORA CBT{' '}
                <span className="font-semibold text-blue-700">· SMART DIGITAL EXAMINATION</span>
              </p>
              <p className="text-[11px] text-slate-500">
                Platform Ujian Digital yang Modern, Praktis, dan Terpercaya.
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-0.5 text-[11px] text-slate-500 sm:items-end sm:text-right">
            <p className="font-semibold text-slate-700">
              Penyelenggara: {schoolDisplayName}
            </p>
            <p>Tahun Ajaran {academicYearDisplay}</p>
          </div>
        </div>
      </footer>

      <PanduanModal
        isOpen={showGuideModal}
        schoolName={schoolDisplayName}
        onClose={() => setShowGuideModal(false)}
      />

      <OfflineIndicator />
    </div>
  );
}
