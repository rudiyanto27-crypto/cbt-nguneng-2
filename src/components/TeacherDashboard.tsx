import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileUp,
  GraduationCap,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  Smartphone,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { DEFAULT_ACADEMIC_CLASSES, normalizeAcademicClasses } from '../data/seedExams';
import { downloadRekapExcel } from '../utils/exportRekapExcel';
import { compressImageFileToDataUrl } from '../utils/imageResize';
import { getThemePreset, THEME_PRESETS } from '../utils/theme';
import { GoogleSheetsSyncPanel } from './GoogleSheetsSyncPanel';
import { ImportQuestionsModal } from './ImportQuestionsModal';
import { MonitoringPanel } from './MonitoringPanel';
import { NexoraLogo } from './NexoraLogo';
import type {
  ExamPackage,
  ExamSessionRecord,
  PublicSchoolSettings,
  Question,
  QuestionType,
  StatementItem,
  StudentRecord,
  Submission,
  SubmissionBreakdownItem,
  ThemePresetId,
} from '../types';

interface TeacherDashboardProps {
  settings: PublicSchoolSettings;
  onSettingsUpdated: (next: PublicSchoolSettings) => void;
  onExamsChanged: () => void;
  onBackHome: () => void;
}

type AdminTab = 'overview' | 'monitoring' | 'exams' | 'results' | 'settings';
const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

function formatPointNum(val: number): string {
  const rounded = Math.round(val * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
}

function getScoreLabelFallback(score: number): string {
  if (score >= 90) return 'Sangat Baik (Lulus Memuaskan)';
  if (score >= 75) return 'Baik (Tuntas)';
  if (score >= 60) return 'Cukup (Perlu Pengayaan)';
  return 'Perlu Bimbingan';
}

function getQuestionTypeText(t?: QuestionType): string {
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

export const TeacherDashboard: React.FC<TeacherDashboardProps> = ({
  settings,
  onSettingsUpdated,
  onExamsChanged,
  onBackHome,
}) => {
  const [pinInput, setPinInput] = useState('');
  const [operatorPin, setOperatorPin] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('cbt_operator_pin');
    } catch {
      return null;
    }
  });
  const [authError, setAuthError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [exams, setExams] = useState<ExamPackage[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [monitoringSessions, setMonitoringSessions] = useState<ExamSessionRecord[]>([]);
  const [monitoringStudents, setMonitoringStudents] = useState<StudentRecord[]>([]);
  const [monitoringServerTime, setMonitoringServerTime] = useState<string | null>(null);
  const [monitoringLastRefreshed, setMonitoringLastRefreshed] = useState<string | null>(null);
  const [isRefreshingMonitoring, setIsRefreshingMonitoring] = useState(false);
  const [isRefreshingResults, setIsRefreshingResults] = useState(false);
  const [loading, setLoading] = useState(false);
  const [copiedTokenId, setCopiedTokenId] = useState<string | null>(null);

  // Selected exam for editing questions
  const [editingExamId, setEditingExamId] = useState<string | null>(null);

  // Create new exam form state
  const [showNewExamModal, setShowNewExamModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importDefaultTarget, setImportDefaultTarget] = useState<'new' | 'append'>('new');
  const [adminSettings, setAdminSettings] = useState<PublicSchoolSettings>(settings);
  const [isCreatingExam, setIsCreatingExam] = useState(false);
  const [newExamError, setNewExamError] = useState<string | null>(null);
  const [newExam, setNewExam] = useState({
    title: '',
    subject: 'Bahasa Indonesia',
    grade: 'Kelas 6',
    durationMinutes: 45,
    token: 'NGN6NEW',
    description: '',
    showResultToStudent: true,
  });

  // Add/Edit question form state
  const [showQuestionModal, setShowQuestionModal] = useState(false);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [qForm, setQForm] = useState<{
    type: QuestionType;
    weight: number;
    stimulus: string;
    prompt: string;
    options: [string, string, string, string];
    correctIndex: number;
    correctIndices: number[];
    statements: StatementItem[];
    explanation: string;
  }>({
    type: 'single',
    weight: 1,
    stimulus: '',
    prompt: '',
    options: ['', '', '', ''],
    correctIndex: 0,
    correctIndices: [0, 1],
    statements: [
      { text: '', answer: true },
      { text: '', answer: false },
      { text: '', answer: true },
    ],
    explanation: '',
  });

  // Results filter, export notice & detail modal
  const [filterDate, setFilterDate] = useState('');
  const [filterClass, setFilterClass] = useState('all');
  const [filterSubject, setFilterSubject] = useState('all');
  const [excelNotice, setExcelNotice] = useState<{ type: 'error' | 'success'; message: string } | null>(null);
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [submissionDetail, setSubmissionDetail] = useState<{
    submission: Submission;
    breakdown: SubmissionBreakdownItem[];
  } | null>(null);

  // Settings & appearance form
  const [settingsForm, setSettingsForm] = useState<{
    schoolName: string;
    academicYear: string;
    academicClasses: string[];
    examTitleBanner: string;
    newPin: string;
    themeColor: ThemePresetId;
    heroImageDataUrl: string;
    pageBgImageDataUrl: string;
    logoDataUrl: string;
  }>({
    schoolName: settings.schoolName,
    academicYear: settings.academicYear,
    academicClasses: normalizeAcademicClasses(settings.academicClasses, DEFAULT_ACADEMIC_CLASSES),
    examTitleBanner: settings.examTitleBanner,
    newPin: '',
    themeColor: settings.themeColor ?? 'blue',
    heroImageDataUrl: settings.heroImageDataUrl || '',
    pageBgImageDataUrl: settings.pageBgImageDataUrl || '',
    logoDataUrl: settings.logoDataUrl || '',
  });
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null);
  const [settingsErrorMsg, setSettingsErrorMsg] = useState<string | null>(null);
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  // Class list management state (Pengaturan Daftar Kelas)
  const [newClassInput, setNewClassInput] = useState('');
  const [editingClassTarget, setEditingClassTarget] = useState<string | null>(null);
  const [editingClassValue, setEditingClassValue] = useState('');
  const [deleteClassConfirm, setDeleteClassConfirm] = useState<{
    name: string;
    studentCount: number;
    sessionCount: number;
    submissionCount: number;
  } | null>(null);
  const [classErrorMsg, setClassErrorMsg] = useState<string | null>(null);
  const [classSavedMsg, setClassSavedMsg] = useState<string | null>(null);
  const [isSavingClasses, setIsSavingClasses] = useState(false);

  useEffect(() => {
    setSettingsForm((prev) => ({
      ...prev,
      schoolName: settings.schoolName,
      academicYear: settings.academicYear,
      academicClasses: normalizeAcademicClasses(settings.academicClasses, DEFAULT_ACADEMIC_CLASSES),
      examTitleBanner: settings.examTitleBanner,
      themeColor: settings.themeColor ?? 'blue',
      heroImageDataUrl: settings.heroImageDataUrl || '',
      pageBgImageDataUrl: settings.pageBgImageDataUrl || '',
      logoDataUrl: settings.logoDataUrl || '',
    }));
  }, [settings]);

  useEffect(() => {
    setAdminSettings((prev) => ({ ...prev, ...settings }));
  }, [settings]);

  const fetchMonitoringData = useCallback(async (pin: string) => {
    setIsRefreshingMonitoring(true);
    try {
      const res = await fetch('/api/admin/monitoring', {
        headers: { 'x-operator-pin': pin },
        cache: 'no-store',
      });
      if (res.status === 401) {
        setOperatorPin(null);
        sessionStorage.removeItem('cbt_operator_pin');
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as {
          sessions?: ExamSessionRecord[];
          students?: StudentRecord[];
          serverTime?: string;
        };
        setMonitoringSessions(Array.isArray(data.sessions) ? data.sessions : []);
        setMonitoringStudents(Array.isArray(data.students) ? data.students : []);
        if (data.serverTime) setMonitoringServerTime(data.serverTime);
        setMonitoringLastRefreshed(new Date().toISOString());
      }
    } catch {
      // keep existing live data on transient network blip
    } finally {
      setIsRefreshingMonitoring(false);
    }
  }, []);

  const fetchSubmissionsQuiet = useCallback(async (pin: string) => {
    setIsRefreshingResults(true);
    try {
      const res = await fetch('/api/admin/submissions', {
        headers: { 'x-operator-pin': pin },
        cache: 'no-store',
      });
      if (res.status === 401) {
        setOperatorPin(null);
        sessionStorage.removeItem('cbt_operator_pin');
        return;
      }
      if (res.ok) {
        const subData = (await res.json()) as Submission[];
        if (Array.isArray(subData)) {
          setSubmissions(subData);
        }
      }
    } catch {
      // keep existing results on transient error
    } finally {
      setIsRefreshingResults(false);
    }
  }, []);

  const editingExamIdRef = React.useRef(editingExamId);
  editingExamIdRef.current = editingExamId;

  const fetchAdminData = useCallback(async (pin: string) => {
    setLoading(true);
    try {
      const headers = { 'x-operator-pin': pin };
      const [exRes, subRes, adminSetRes, monRes] = await Promise.all([
        fetch('/api/admin/exams', { headers, cache: 'no-store' }),
        fetch('/api/admin/submissions', { headers, cache: 'no-store' }),
        fetch('/api/admin/settings', { headers, cache: 'no-store' }),
        fetch('/api/admin/monitoring', { headers, cache: 'no-store' }),
      ]);
      if (exRes.status === 401 || subRes.status === 401) {
        setOperatorPin(null);
        sessionStorage.removeItem('cbt_operator_pin');
        return;
      }
      const exData = (await exRes.json()) as ExamPackage[];
      const subData = (await subRes.json()) as Submission[];
      if (adminSetRes.ok) {
        const admSet = (await adminSetRes.json()) as PublicSchoolSettings;
        setAdminSettings(admSet);
        onSettingsUpdated(admSet);
      }
      if (monRes.ok) {
        const monData = (await monRes.json()) as {
          sessions?: ExamSessionRecord[];
          students?: StudentRecord[];
          serverTime?: string;
        };
        setMonitoringSessions(Array.isArray(monData.sessions) ? monData.sessions : []);
        setMonitoringStudents(Array.isArray(monData.students) ? monData.students : []);
        if (monData.serverTime) setMonitoringServerTime(monData.serverTime);
        setMonitoringLastRefreshed(new Date().toISOString());
      }
      setExams(exData);
      setSubmissions(subData);
      if (exData.length > 0 && !editingExamIdRef.current) {
        setEditingExamId(exData[0].id);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (operatorPin) {
      fetchAdminData(operatorPin);
    }
  }, [operatorPin, fetchAdminData]);

  // Poll live monitoring and exam submissions every 3.5 seconds while Guru/Admin is logged in
  useEffect(() => {
    if (!operatorPin) return;
    const interval = window.setInterval(() => {
      fetchMonitoringData(operatorPin);
      fetchSubmissionsQuiet(operatorPin);
    }, 3500);
    return () => window.clearInterval(interval);
  }, [operatorPin, fetchMonitoringData, fetchSubmissionsQuiet]);

  // Sync latest data immediately when switching to live overview, monitoring, or results tab
  useEffect(() => {
    if (!operatorPin) return;
    if (activeTab === 'overview' || activeTab === 'monitoring' || activeTab === 'results') {
      fetchMonitoringData(operatorPin);
      fetchSubmissionsQuiet(operatorPin);
    }
  }, [activeTab, operatorPin, fetchMonitoringData, fetchSubmissionsQuiet]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setIsLoggingIn(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pinInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'PIN Operator salah.');
      }
      const validPin = pinInput.trim();
      setOperatorPin(validPin);
      sessionStorage.setItem('cbt_operator_pin', validPin);
      setPinInput('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Gagal masuk Portal Guru.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = () => {
    setOperatorPin(null);
    sessionStorage.removeItem('cbt_operator_pin');
  };

  const rotateToken = async (exam: ExamPackage) => {
    if (!operatorPin) return;
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let randomPart = '';
    for (let i = 0; i < 4; i++) {
      randomPart += chars[Math.floor(Math.random() * chars.length)];
    }
    const nextToken = `NGN${randomPart}`;
    await fetch(`/api/admin/exams/${exam.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-operator-pin': operatorPin,
      },
      body: JSON.stringify({ token: nextToken }),
    });
    await fetchAdminData(operatorPin);
    onExamsChanged();
  };

  const toggleExamActive = async (exam: ExamPackage) => {
    if (!operatorPin) return;
    await fetch(`/api/admin/exams/${exam.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-operator-pin': operatorPin,
      },
      body: JSON.stringify({ isActive: !exam.isActive }),
    });
    await fetchAdminData(operatorPin);
    onExamsChanged();
  };

  const activateAllExams = async () => {
    if (!operatorPin) return;
    const inactive = exams.filter((e) => !e.isActive);
    if (inactive.length === 0) return;
    await Promise.all(
      inactive.map((exam) =>
        fetch(`/api/admin/exams/${exam.id}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-operator-pin': operatorPin,
          },
          body: JSON.stringify({ isActive: true }),
        })
      )
    );
    await fetchAdminData(operatorPin);
    onExamsChanged();
  };

  const toggleShowResult = async (exam: ExamPackage) => {
    if (!operatorPin) return;
    await fetch(`/api/admin/exams/${exam.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-operator-pin': operatorPin,
      },
      body: JSON.stringify({ showResultToStudent: !exam.showResultToStudent }),
    });
    await fetchAdminData(operatorPin);
    onExamsChanged();
  };

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorPin) return;
    setNewExamError(null);
    setIsCreatingExam(true);
    try {
      const res = await fetch('/api/admin/exams', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-operator-pin': operatorPin,
        },
        body: JSON.stringify({
          ...newExam,
          isActive: true,
          questions: [],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menyimpan paket ujian baru.');
      }
      const created = data as ExamPackage;
      setShowNewExamModal(false);
      setNewExam({
        title: '',
        subject: 'Bahasa Indonesia',
        grade: 'Kelas 6',
        durationMinutes: 45,
        token: 'NGN6NEW',
        description: '',
        showResultToStudent: true,
      });
      setActiveTab('exams');
      await fetchAdminData(operatorPin);
      setEditingExamId(created.id);
      onExamsChanged();
    } catch (err) {
      setNewExamError(err instanceof Error ? err.message : 'Gagal membuat paket ujian baru.');
    } finally {
      setIsCreatingExam(false);
    }
  };

  const handleDeleteExam = async (examId: string) => {
    if (!operatorPin) return;
    await fetch(`/api/admin/exams/${examId}`, {
      method: 'DELETE',
      headers: { 'x-operator-pin': operatorPin },
    });
    if (editingExamId === examId) setEditingExamId(null);
    await fetchAdminData(operatorPin);
    onExamsChanged();
  };

  const selectedExam = useMemo(
    () => exams.find((e) => e.id === editingExamId) || exams[0] || null,
    [exams, editingExamId]
  );

  const openAddQuestion = () => {
    setEditingQuestionId(null);
    setQForm({
      type: 'single',
      weight: 1,
      stimulus: '',
      prompt: '',
      options: ['', '', '', ''],
      correctIndex: 0,
      correctIndices: [0, 1],
      statements: [
        { text: '', answer: true },
        { text: '', answer: false },
        { text: '', answer: true },
      ],
      explanation: '',
    });
    setShowQuestionModal(true);
  };

  const openEditQuestion = (q: Question) => {
    setEditingQuestionId(q.id);
    const qType = q.type ?? 'single';
    setQForm({
      type: qType,
      weight: typeof q.weight === 'number' && q.weight > 0 ? q.weight : 1,
      stimulus: q.stimulus || '',
      prompt: q.prompt,
      options: q.options ? ([...q.options] as [string, string, string, string]) : ['', '', '', ''],
      correctIndex: q.correctIndex ?? 0,
      correctIndices: q.correctIndices && q.correctIndices.length > 0 ? [...q.correctIndices] : [0, 1],
      statements:
        q.statements && q.statements.length > 0
          ? q.statements.map((st) => ({ ...st }))
          : [
              { text: '', answer: true },
              { text: '', answer: false },
              { text: '', answer: true },
            ],
      explanation: q.explanation || '',
    });
    setShowQuestionModal(true);
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorPin || !selectedExam) return;

    const baseId = editingQuestionId || `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cleanWeight = Number.isFinite(qForm.weight) && qForm.weight > 0 ? Number(qForm.weight) : 1;
    let cleanQuestion: Question;

    if (qForm.type === 'true_false' || qForm.type === 'match_agree') {
      const cleanStmts = qForm.statements
        .map((st) => ({ text: st.text.trim(), answer: st.answer }))
        .filter((st) => st.text.length > 0);
      if (cleanStmts.length === 0) return;

      cleanQuestion = {
        id: baseId,
        type: qForm.type,
        weight: cleanWeight,
        stimulus: qForm.stimulus.trim() || undefined,
        prompt: qForm.prompt.trim(),
        statements: cleanStmts,
        explanation: qForm.explanation.trim() || undefined,
      };
    } else if (qForm.type === 'complex') {
      cleanQuestion = {
        id: baseId,
        type: 'complex',
        weight: cleanWeight,
        stimulus: qForm.stimulus.trim() || undefined,
        prompt: qForm.prompt.trim(),
        options: [
          qForm.options[0].trim(),
          qForm.options[1].trim(),
          qForm.options[2].trim(),
          qForm.options[3].trim(),
        ],
        correctIndices: qForm.correctIndices.length > 0 ? qForm.correctIndices : [0],
        explanation: qForm.explanation.trim() || undefined,
      };
    } else {
      cleanQuestion = {
        id: baseId,
        type: 'single',
        weight: cleanWeight,
        stimulus: qForm.stimulus.trim() || undefined,
        prompt: qForm.prompt.trim(),
        options: [
          qForm.options[0].trim(),
          qForm.options[1].trim(),
          qForm.options[2].trim(),
          qForm.options[3].trim(),
        ],
        correctIndex: qForm.correctIndex,
        explanation: qForm.explanation.trim() || undefined,
      };
    }

    const nextQuestions = editingQuestionId
      ? selectedExam.questions.map((q) => (q.id === editingQuestionId ? cleanQuestion : q))
      : [...selectedExam.questions, cleanQuestion];

    await fetch(`/api/admin/exams/${selectedExam.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-operator-pin': operatorPin,
      },
      body: JSON.stringify({ questions: nextQuestions }),
    });

    setShowQuestionModal(false);
    await fetchAdminData(operatorPin);
    onExamsChanged();
  };

  const handleDeleteQuestion = async (questionId: string) => {
    if (!operatorPin || !selectedExam) return;
    const nextQuestions = selectedExam.questions.filter((q) => q.id !== questionId);
    await fetch(`/api/admin/exams/${selectedExam.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-operator-pin': operatorPin,
      },
      body: JSON.stringify({ questions: nextQuestions }),
    });
    await fetchAdminData(operatorPin);
    onExamsChanged();
  };

  const handleDeleteSubmission = async (subId: string) => {
    if (!operatorPin) return;
    await fetch(`/api/admin/submissions/${subId}`, {
      method: 'DELETE',
      headers: { 'x-operator-pin': operatorPin },
    });
    if (submissionDetail?.submission.id === subId) {
      setSubmissionDetail(null);
    }
    await fetchAdminData(operatorPin);
  };

  const openSubmissionDetail = async (subId: string) => {
    if (!operatorPin) return;
    setDetailLoadingId(subId);
    try {
      const res = await fetch(`/api/admin/submissions/${encodeURIComponent(subId)}`, {
        headers: { 'x-operator-pin': operatorPin },
        cache: 'no-store',
      });
      if (res.ok) {
        const data = (await res.json()) as {
          submission: Submission;
          breakdown: SubmissionBreakdownItem[];
        };
        setSubmissionDetail(data);
      }
    } finally {
      setDetailLoadingId(null);
    }
  };

  const availableClasses = useMemo(() => {
    const configured = normalizeAcademicClasses(settings.academicClasses, DEFAULT_ACADEMIC_CLASSES);
    return Array.from(
      new Set([
        ...configured,
        ...submissions.map((s) => s.className.trim()).filter(Boolean),
      ])
    ).sort((a, b) => a.localeCompare(b, 'id'));
  }, [settings.academicClasses, submissions]);

  const availableSubjects = useMemo(() => {
    return Array.from(
      new Set([
        ...exams.map((e) => e.subject.trim()).filter(Boolean),
        ...submissions.map((s) => s.subject.trim()).filter(Boolean),
      ])
    ).sort((a, b) => a.localeCompare(b, 'id'));
  }, [exams, submissions]);

  const filteredSubmissions = useMemo(() => {
    return submissions.filter((sub) => {
      if (filterClass !== 'all' && sub.className.trim() !== filterClass) return false;
      if (filterSubject !== 'all' && sub.subject.trim() !== filterSubject) return false;
      if (filterDate) {
        const d = new Date(sub.submittedAt);
        if (Number.isNaN(d.getTime())) return false;
        const localIsoDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (localIsoDate !== filterDate) return false;
      }
      return true;
    });
  }, [submissions, filterClass, filterSubject, filterDate]);

  const filteredAvgScore = useMemo(() => {
    if (filteredSubmissions.length === 0) return 0;
    const total = filteredSubmissions.reduce((acc, s) => acc + Number(s.score || 0), 0);
    return Math.round((total / filteredSubmissions.length) * 100) / 100;
  }, [filteredSubmissions]);

  const exportExcel = () => {
    try {
      const result = downloadRekapExcel(filteredSubmissions);
      if (result.ok === false) {
        setExcelNotice({ type: 'error', message: result.message });
        return;
      }
      setExcelNotice({
        type: 'success',
        message: `File ${result.filename} (${result.count} peserta) berhasil diunduh.`,
      });
    } catch {
      setExcelNotice({
        type: 'error',
        message: 'Gagal membuat file Excel. Silakan coba lagi.',
      });
    }
  };

  const handleUploadAppearanceImage = async (
    field: 'logoDataUrl' | 'heroImageDataUrl' | 'pageBgImageDataUrl',
    file: File | null
  ) => {
    if (!file) return;
    setSettingsErrorMsg(null);
    setSettingsSavedMsg(null);
    try {
      const dataUrl = await compressImageFileToDataUrl(
        file,
        field === 'logoDataUrl'
          ? { maxWidth: 320, maxHeight: 320, preserveAlpha: true, quality: 0.9 }
          : { maxWidth: 1400, maxHeight: 1000, preserveAlpha: false, quality: 0.82 }
      );
      setSettingsForm((prev) => ({ ...prev, [field]: dataUrl }));
    } catch (err) {
      setSettingsErrorMsg(err instanceof Error ? err.message : 'Gagal memproses gambar.');
    }
  };

  const handleSaveSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!operatorPin) return;
    setSettingsSavedMsg(null);
    setSettingsErrorMsg(null);
    setIsSavingSettings(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-operator-pin': operatorPin,
        },
        body: JSON.stringify({
          schoolName: settingsForm.schoolName,
          academicYear: settingsForm.academicYear,
          academicClasses: settingsForm.academicClasses,
          examTitleBanner: settingsForm.examTitleBanner,
          operatorPin: settingsForm.newPin.trim() || undefined,
          themeColor: settingsForm.themeColor,
          heroImageDataUrl: settingsForm.heroImageDataUrl,
          pageBgImageDataUrl: settingsForm.pageBgImageDataUrl,
          logoDataUrl: settingsForm.logoDataUrl,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menyimpan pengaturan.');
      }

      const updated = data as PublicSchoolSettings;
      setAdminSettings((prev) => ({ ...prev, ...updated }));
      onSettingsUpdated(updated);
      if (settingsForm.newPin.trim().length >= 4) {
        const nextPin = settingsForm.newPin.trim();
        setOperatorPin(nextPin);
        sessionStorage.setItem('cbt_operator_pin', nextPin);
      }
      setSettingsForm((prev) => ({ ...prev, newPin: '' }));
      setSettingsSavedMsg('Pengaturan sekolah & tampilan berhasil disimpan.');
    } catch (err) {
      setSettingsErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setIsSavingSettings(false);
    }
  };

  const persistAcademicClasses = async (nextClasses: string[], successMessage: string) => {
    if (!operatorPin) return false;
    setClassErrorMsg(null);
    setClassSavedMsg(null);
    setIsSavingClasses(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-operator-pin': operatorPin,
        },
        body: JSON.stringify({
          academicClasses: nextClasses,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menyimpan daftar kelas.');
      }
      const updated = data as PublicSchoolSettings;
      const savedList = normalizeAcademicClasses(updated.academicClasses, nextClasses);
      setAdminSettings((prev) => ({ ...prev, ...updated, academicClasses: savedList }));
      setSettingsForm((prev) => ({ ...prev, academicClasses: savedList }));
      onSettingsUpdated({ ...updated, academicClasses: savedList });
      setClassSavedMsg(successMessage);
      return true;
    } catch (err) {
      setClassErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan daftar kelas.');
      return false;
    } finally {
      setIsSavingClasses(false);
    }
  };

  const handleAddClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setClassErrorMsg(null);
    setClassSavedMsg(null);

    const trimmed = newClassInput.trim();
    if (!trimmed) {
      setClassErrorMsg('Nama kelas tidak boleh kosong.');
      return;
    }

    const current = settingsForm.academicClasses;
    const isDuplicate = current.some((c) => c.trim().toLowerCase() === trimmed.toLowerCase());
    if (isDuplicate) {
      setClassErrorMsg(`Kelas "${trimmed}" sudah ada dalam daftar.`);
      return;
    }

    const ok = await persistAcademicClasses(
      [...current, trimmed],
      `Kelas "${trimmed}" berhasil ditambahkan.`
    );
    if (ok) {
      setNewClassInput('');
    }
  };

  const handleStartEditClass = (cls: string) => {
    setClassErrorMsg(null);
    setClassSavedMsg(null);
    setDeleteClassConfirm(null);
    setEditingClassTarget(cls);
    setEditingClassValue(cls);
  };

  const handleSaveEditClass = async () => {
    if (!editingClassTarget) return;
    setClassErrorMsg(null);
    setClassSavedMsg(null);

    const trimmed = editingClassValue.trim();
    if (!trimmed) {
      setClassErrorMsg('Nama kelas tidak boleh kosong.');
      return;
    }

    const current = settingsForm.academicClasses;
    const targetIndex = current.findIndex((c) => c === editingClassTarget);
    if (targetIndex === -1) {
      setEditingClassTarget(null);
      return;
    }

    if (trimmed === editingClassTarget) {
      setEditingClassTarget(null);
      setEditingClassValue('');
      return;
    }

    const isDuplicate = current.some(
      (c, idx) => idx !== targetIndex && c.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (isDuplicate) {
      setClassErrorMsg(`Kelas "${trimmed}" sudah ada dalam daftar.`);
      return;
    }

    const nextClasses = current.map((c, idx) => (idx === targetIndex ? trimmed : c));
    const ok = await persistAcademicClasses(
      nextClasses,
      `Kelas "${editingClassTarget}" berhasil diubah menjadi "${trimmed}".`
    );
    if (ok) {
      setEditingClassTarget(null);
      setEditingClassValue('');
    }
  };

  const handleRequestDeleteClass = (cls: string) => {
    setClassErrorMsg(null);
    setClassSavedMsg(null);
    setEditingClassTarget(null);

    if (settingsForm.academicClasses.length <= 1) {
      setClassErrorMsg('Daftar kelas minimal harus memiliki 1 kelas aktif.');
      return;
    }

    const key = cls.trim().toLowerCase();
    const studentCount = monitoringStudents.filter(
      (st) => st.className.trim().toLowerCase() === key
    ).length;
    const sessionCount = monitoringSessions.filter(
      (ses) => ses.className.trim().toLowerCase() === key
    ).length;
    const submissionCount = submissions.filter(
      (sub) => sub.className.trim().toLowerCase() === key
    ).length;

    setDeleteClassConfirm({
      name: cls,
      studentCount,
      sessionCount,
      submissionCount,
    });
  };

  const handleConfirmDeleteClass = async () => {
    if (!deleteClassConfirm) return;
    const targetName = deleteClassConfirm.name;
    const nextClasses = settingsForm.academicClasses.filter((c) => c !== targetName);
    if (nextClasses.length === 0) {
      setClassErrorMsg('Daftar kelas minimal harus memiliki 1 kelas aktif.');
      return;
    }
    const ok = await persistAcademicClasses(
      nextClasses,
      `Kelas "${targetName}" berhasil dihapus dari daftar.`
    );
    if (ok) {
      setDeleteClassConfirm(null);
    }
  };

  const avgScore = useMemo(() => {
    if (submissions.length === 0) return 0;
    const total = submissions.reduce((acc, s) => acc + s.score, 0);
    return Math.round(total / submissions.length);
  }, [submissions]);

  const monitoringAlerts = useMemo(() => {
    const withViolations = monitoringSessions.filter((s) => s.violationCount > 0);
    const unacknowledged = withViolations.filter((s) => !s.acknowledgedByTeacher);
    const repeated = withViolations.filter((s) => s.violationCount >= 3);
    return {
      totalViolations: withViolations.length,
      unacknowledgedCount: unacknowledged.length,
      repeatedCount: repeated.length,
    };
  }, [monitoringSessions]);

  const copyToken = (id: string, token: string) => {
    navigator.clipboard?.writeText(token);
    setCopiedTokenId(id);
    window.setTimeout(() => setCopiedTokenId(null), 1500);
  };

  // PIN Login Gate
  if (!operatorPin) {
    return (
      <div className="mx-auto max-w-md px-4 py-14 sm:px-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xs">
          <div className="flex items-center gap-3">
            <NexoraLogo className="h-11 w-11 shrink-0" />
            <div>
              <p className="text-sm font-extrabold tracking-tight text-[#0F2A56]">NEXORA CBT</p>
              <p className="text-[10px] font-semibold tracking-wider text-blue-700 uppercase">
                SMART DIGITAL EXAMINATION
              </p>
            </div>
          </div>
          <h1 className="mt-5 text-xl font-bold text-slate-900">Portal Guru &amp; Operator</h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Platform Ujian Digital yang Modern, Praktis, dan Terpercaya. Masukkan PIN Operator untuk mengelola paket soal, token ujian, dan rekap nilai peserta {settings.schoolName}.
          </p>

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label htmlFor="operatorPin" className="block text-xs font-semibold text-slate-700 mb-1.5">
                PIN Operator
              </label>
              <input
                id="operatorPin"
                type="password"
                required
                autoFocus
                placeholder="Masukkan PIN (default awal: 123456)"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm tracking-widest text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
              />
            </div>

            {authError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={isLoggingIn}
              className="w-full min-h-[44px] rounded-xl bg-[#0F2A56] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#16376E] cursor-pointer"
            >
              {isLoggingIn ? 'Memeriksa PIN...' : 'Masuk Dasbor Guru'}
            </button>
          </form>

          <div className="mt-5 border-t border-slate-100 pt-4 flex items-center justify-between text-xs text-slate-500">
            <span>PIN awal: <code className="font-mono font-semibold text-slate-800">123456</code></span>
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Kembali
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-8">
      {/* Workspace Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="flex items-center gap-3">
          <NexoraLogo className="h-10 w-10 shrink-0" />
          <div>
            <p className="text-xs font-semibold text-blue-700">
              NEXORA CBT · SMART DIGITAL EXAMINATION · {settings.schoolName}
            </p>
            <h1 className="mt-0.5 text-2xl font-bold text-[#0F2A56]">Dasbor Manajemen Ujian</h1>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            Portal Siswa
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex min-h-[40px] items-center rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            Kunci Portal
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="mt-5 flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100 p-1 w-fit">
        {(
          [
            ['overview', 'Ringkasan & Token'],
            ['monitoring', 'Monitoring Ujian'],
            ['exams', 'Bank Soal & Paket'],
            ['results', 'Rekap Nilai'],
            ['settings', 'Pengaturan & APK'],
          ] as const
        ).map(([tabId, label]) => (
          <button
            key={tabId}
            type="button"
            onClick={() => setActiveTab(tabId)}
            className={`inline-flex items-center gap-2 min-h-[38px] rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === tabId
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>{label}</span>
            {tabId === 'monitoring' && monitoringAlerts.totalViolations > 0 && (
              <span
                className={`inline-flex items-center justify-center rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                  monitoringAlerts.unacknowledgedCount > 0 || monitoringAlerts.repeatedCount > 0
                    ? 'bg-red-600 text-white'
                    : 'bg-amber-500 text-white'
                }`}
              >
                {monitoringAlerts.totalViolations}
              </span>
            )}
          </button>
        ))}
      </div>

      {loading && exams.length === 0 ? (
        <div className="mt-6 flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-12 text-center">
          <NexoraLogo className="h-10 w-10" />
          <p className="mt-3 text-sm font-bold tracking-tight text-[#0F2A56]">NEXORA CBT</p>
          <p className="mt-0.5 text-xs text-slate-500">Memuat data dasbor guru...</p>
        </div>
      ) : (
        <>
          {/* TAB 1: OVERVIEW & TOKENS */}
          {activeTab === 'overview' && (
            <div className="mt-6 space-y-6">
              {monitoringAlerts.totalViolations > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-red-300 bg-red-50 px-5 py-4">
                  <div className="flex items-center gap-3">
                    <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white">
                      <ShieldAlert className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-red-900">
                        Notifikasi Pengawasan: {monitoringAlerts.totalViolations} Siswa Terdeteksi Melakukan Pelanggaran
                      </p>
                      <p className="text-xs text-red-800">
                        {monitoringAlerts.repeatedCount > 0
                          ? `${monitoringAlerts.repeatedCount} siswa mencapai Peringatan 3 (pelanggaran berulang). `
                          : ''}
                        Buka menu Monitoring Ujian untuk melihat detail waktu dan jenis pelanggaran.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('monitoring')}
                    className="min-h-[38px] rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer whitespace-nowrap"
                  >
                    Buka Monitoring Ujian
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-2xl border border-slate-200 bg-white p-5">
                  <p className="text-xs font-medium text-slate-500">Total Paket Ujian</p>
                  <p className="mt-1 font-mono text-3xl font-bold text-slate-900 tabular-nums">
                    {exams.length}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-5">
                  <p className="text-xs font-medium text-slate-500">Peserta Selesai Ujian</p>
                  <p className="mt-1 font-mono text-3xl font-bold text-slate-900 tabular-nums">
                    {submissions.length}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-5">
                  <p className="text-xs font-medium text-slate-500">Rata-Rata Nilai TKA</p>
                  <p className="mt-1 font-mono text-3xl font-bold text-blue-700 tabular-nums">
                    {avgScore}
                  </p>
                </div>
              </div>

              <GoogleSheetsSyncPanel
                operatorPin={operatorPin}
                settings={adminSettings}
                exams={exams}
                submissions={submissions}
                compact
                onSettingsUpdated={(next) => {
                  setAdminSettings(next);
                  onSettingsUpdated(next);
                }}
                onSyncedFromSheets={async () => {
                  await fetchAdminData(operatorPin);
                  onExamsChanged();
                }}
              />

              <div className="rounded-2xl border border-slate-200 bg-white p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Token &amp; Daftar Paket Ujian ({exams.filter((e) => e.isActive).length} dari {exams.length} Aktif)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Semua paket berstatus Aktif tampil di Portal Siswa. Bagikan token di bawah atau acak token baru kapan saja.
                    </p>
                  </div>
                  {exams.some((e) => !e.isActive) && (
                    <button
                      type="button"
                      onClick={activateAllExams}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                    >
                      Aktifkan Semua Paket
                    </button>
                  )}
                </div>

                <div className="mt-4 divide-y divide-slate-100">
                  {exams.map((exam) => (
                    <div
                      key={exam.id}
                      className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-2 last:pb-0"
                    >
                      <div>
                        <p className="text-sm font-bold text-slate-900">{exam.title}</p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {exam.subject} · {exam.grade} · {exam.questions.length} Soal · {exam.durationMinutes} Menit ·{' '}
                          <span className={exam.isActive ? 'font-semibold text-emerald-700' : 'text-slate-400'}>
                            {exam.isActive ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5">
                          <KeyRound className="w-3.5 h-3.5 text-slate-500" />
                          <span className="font-mono text-sm font-bold tracking-wider text-slate-900">
                            {exam.token}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyToken(exam.id, exam.token)}
                            className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                            aria-label="Salin token"
                          >
                            {copiedTokenId === exam.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => rotateToken(exam)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Acak Token
                        </button>

                        <button
                          type="button"
                          onClick={() => toggleExamActive(exam)}
                          className={`min-h-[36px] rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                            exam.isActive
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 bg-white text-slate-600'
                          }`}
                        >
                          {exam.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB: MONITORING UJIAN */}
          {activeTab === 'monitoring' && (
            <MonitoringPanel
              operatorPin={operatorPin}
              sessions={monitoringSessions}
              students={monitoringStudents}
              exams={exams}
              serverTime={monitoringServerTime}
              lastRefreshedAt={monitoringLastRefreshed}
              isRefreshing={isRefreshingMonitoring}
              onRefresh={async () => {
                await Promise.all([
                  fetchMonitoringData(operatorPin),
                  fetchSubmissionsQuiet(operatorPin),
                ]);
              }}
            />
          )}

          {/* TAB 2: EXAMS & QUESTION BANK */}
          {activeTab === 'exams' && (
            <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left: Exam List */}
              <div className="lg:col-span-4 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowNewExamModal(true)}
                  className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Buat Paket Ujian Baru
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setImportDefaultTarget('new');
                    setShowImportModal(true);
                  }}
                  className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  <FileUp className="w-4 h-4 text-blue-700" />
                  Upload Word / PDF / Excel
                </button>

                <div className="space-y-2">
                  {exams.map((exam) => {
                    const isSelected = selectedExam?.id === exam.id;
                    return (
                      <div
                        key={exam.id}
                        className={`rounded-2xl border p-4 transition-colors ${
                          isSelected
                            ? 'border-blue-700 bg-blue-50/40'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setEditingExamId(exam.id)}
                          className="w-full text-left cursor-pointer"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-bold text-slate-900">{exam.title}</p>
                            <span
                              className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                exam.isActive
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-500 border border-slate-200'
                              }`}
                            >
                              {exam.isActive ? 'Aktif' : 'Nonaktif'}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-500 tabular-nums">
                            {exam.subject} · {exam.questions.length} soal · Token {exam.token}
                          </p>
                        </button>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs">
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => toggleExamActive(exam)}
                              className="font-semibold text-blue-700 hover:underline cursor-pointer"
                            >
                              {exam.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>
                            <span className="text-slate-300">·</span>
                            <button
                              type="button"
                              onClick={() => toggleShowResult(exam)}
                              className="font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              {exam.showResultToStudent ? 'Nilai tampil' : 'Nilai tersembunyi'}
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteExam(exam.id)}
                            className="text-red-600 hover:text-red-800 font-semibold cursor-pointer"
                          >
                            Hapus
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Right: Questions inside selected Exam */}
              <div className="lg:col-span-8">
                {selectedExam ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-6">
                    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                      <div>
                        <h2 className="text-lg font-bold text-slate-900">{selectedExam.title}</h2>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {selectedExam.subject} · {selectedExam.grade} · {selectedExam.durationMinutes} menit · Token{' '}
                          <span className="font-mono font-bold text-slate-800">{selectedExam.token}</span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setImportDefaultTarget('append');
                            setShowImportModal(true);
                          }}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <FileUp className="w-4 h-4 text-blue-700" />
                          Upload Word/PDF/Excel
                        </button>
                        <button
                          type="button"
                          onClick={openAddQuestion}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          Tambah Soal
                        </button>
                      </div>
                    </div>

                    {selectedExam.questions.length === 0 ? (
                      <div className="py-12 text-center">
                        <p className="text-sm font-semibold text-slate-900">Belum ada soal pada paket ini.</p>
                        <p className="mt-1 text-xs text-slate-500">
                          Klik tombol &ldquo;Tambah Soal&rdquo; di kanan atas untuk mulai menyusun soal TKA.
                        </p>
                      </div>
                    ) : (
                      <div className="mt-4 space-y-4">
                        {selectedExam.questions.map((q, idx) => {
                          const qType = q.type ?? 'single';
                          return (
                            <div
                              key={q.id}
                              className="rounded-xl border border-slate-200 bg-slate-50/50 p-4"
                            >
                              <div className="flex items-start justify-between gap-4">
                                <div className="space-y-2 flex-1">
                                  <p className="text-xs font-semibold text-slate-500 tabular-nums">
                                    Soal #{idx + 1} ·{' '}
                                    <span className="text-blue-700">{getQuestionTypeText(qType)}</span>
                                    {' · '}
                                    <span>Bobot {formatPointNum(typeof q.weight === 'number' && q.weight > 0 ? q.weight : 1)} poin</span>
                                  </p>
                                  {q.stimulus && (
                                    <p className="rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-600 whitespace-pre-line">
                                      {q.stimulus}
                                    </p>
                                  )}
                                  <p className="text-sm font-semibold text-slate-900">{q.prompt}</p>

                                  {(qType === 'single' || qType === 'complex') && q.options && (
                                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 text-xs">
                                      {q.options.map((opt, optIdx) => {
                                        const isCorrect =
                                          qType === 'single'
                                            ? q.correctIndex === optIdx
                                            : (q.correctIndices ?? []).includes(optIdx);
                                        return (
                                          <div
                                            key={optIdx}
                                            className={`rounded-lg border px-3 py-1.5 ${
                                              isCorrect
                                                ? 'border-emerald-300 bg-emerald-50 font-semibold text-emerald-900'
                                                : 'border-slate-200 bg-white text-slate-700'
                                            }`}
                                          >
                                            {OPTION_LABELS[optIdx]}. {opt}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}

                                  {(qType === 'true_false' || qType === 'match_agree') && q.statements && (
                                    <div className="space-y-1.5 text-xs">
                                      {q.statements.map((st, sIdx) => {
                                        const tLbl = qType === 'true_false' ? 'Benar' : 'Sesuai';
                                        const fLbl = qType === 'true_false' ? 'Salah' : 'Tidak Sesuai';
                                        return (
                                          <div
                                            key={sIdx}
                                            className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-1.5"
                                          >
                                            <span className="text-slate-700">{st.text}</span>
                                            <span className="font-semibold text-emerald-800 shrink-0">
                                              {st.answer ? tLbl : fLbl}
                                            </span>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>

                              <div className="flex flex-col gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => openEditQuestion(q)}
                                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteQuestion(q.id)}
                                  className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 cursor-pointer"
                                >
                                  Hapus
                                </button>
                              </div>
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                    Pilih atau buat paket ujian di sebelah kiri.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: REKAP HASIL UJIAN */}
          {activeTab === 'results' && (
            <div className="mt-6 space-y-5">
              {/* Header & Action Buttons */}
              <div className="rounded-2xl border border-slate-200 bg-white p-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                  <div>
                    <h2 className="text-lg font-bold tracking-tight text-[#0F2A56]">
                      REKAP HASIL UJIAN
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      NEXORA CBT · SD NEGERI 2 NGUNENG · Ringkasan dan laporan nilai peserta ujian
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isRefreshingResults}
                      onClick={() => {
                        setExcelNotice(null);
                        fetchSubmissionsQuiet(operatorPin);
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingResults ? 'animate-spin' : ''}`} />
                      MUAT ULANG
                    </button>
                    <button
                      type="button"
                      onClick={exportExcel}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      UNDUH EXCEL (.XLSX)
                    </button>
                  </div>
                </div>

                {/* Two Summary Cards */}
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-5 py-4">
                    <p className="text-xs font-semibold text-slate-500">
                      Jumlah Peserta Selesai Ujian
                    </p>
                    <p className="mt-1 font-mono text-3xl font-bold text-[#0F2A56] tabular-nums">
                      {filteredSubmissions.length}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-5 py-4">
                    <p className="text-xs font-semibold text-slate-500">Rata-Rata Nilai</p>
                    <p className="mt-1 font-mono text-3xl font-bold text-blue-700 tabular-nums">
                      {filteredSubmissions.length > 0 ? formatPointNum(filteredAvgScore) : '0'}
                    </p>
                  </div>
                </div>

                {/* Three Clean Filters: Mata Pelajaran, Kelas, Tanggal Ujian */}
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="rekap-filter-subject"
                      className="mb-1 block text-[11px] font-semibold text-slate-600"
                    >
                      Mata Pelajaran
                    </label>
                    <select
                      id="rekap-filter-subject"
                      value={filterSubject}
                      onChange={(e) => {
                        setFilterSubject(e.target.value);
                        setExcelNotice(null);
                      }}
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 focus:border-blue-700 focus:outline-none"
                    >
                      <option value="all">Semua Mata Pelajaran</option>
                      {availableSubjects.map((subj) => (
                        <option key={subj} value={subj}>
                          {subj}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="rekap-filter-class"
                      className="mb-1 block text-[11px] font-semibold text-slate-600"
                    >
                      Kelas
                    </label>
                    <select
                      id="rekap-filter-class"
                      value={filterClass}
                      onChange={(e) => {
                        setFilterClass(e.target.value);
                        setExcelNotice(null);
                      }}
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 focus:border-blue-700 focus:outline-none"
                    >
                      <option value="all">Semua Kelas</option>
                      {availableClasses.map((cls) => (
                        <option key={cls} value={cls}>
                          {cls}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="rekap-filter-date"
                      className="mb-1 block text-[11px] font-semibold text-slate-600"
                    >
                      Tanggal Ujian
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="rekap-filter-date"
                        type="date"
                        value={filterDate}
                        onChange={(e) => {
                          setFilterDate(e.target.value);
                          setExcelNotice(null);
                        }}
                        aria-label="Tanggal ujian"
                        className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 focus:border-blue-700 focus:outline-none"
                      />
                      {(filterDate || filterClass !== 'all' || filterSubject !== 'all') && (
                        <button
                          type="button"
                          onClick={() => {
                            setFilterDate('');
                            setFilterClass('all');
                            setFilterSubject('all');
                            setExcelNotice(null);
                          }}
                          className="min-h-[40px] shrink-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Download Notice (Empty state or Download success) */}
                {excelNotice && (
                  <div
                    role="status"
                    className={`mt-4 flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
                      excelNotice.type === 'error'
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    }`}
                  >
                    <span>{excelNotice.message}</span>
                    <button
                      type="button"
                      onClick={() => setExcelNotice(null)}
                      className="rounded p-0.5 hover:bg-black/5 cursor-pointer"
                      aria-label="Tutup pemberitahuan"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Results Table */}
                {filteredSubmissions.length === 0 ? (
                  <div className="py-12 text-center">
                    <p className="text-sm font-medium text-slate-600">Belum ada hasil ujian.</p>
                  </div>
                ) : (
                  <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full text-left text-xs sm:text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <tr>
                          <th className="px-4 py-3 w-12 text-center">No</th>
                          <th className="px-4 py-3">Nama Siswa</th>
                          <th className="px-4 py-3">Kelas</th>
                          <th className="px-4 py-3">Mata Pelajaran</th>
                          <th className="px-4 py-3">Tanggal Ujian</th>
                          <th className="px-4 py-3 text-center">Nilai</th>
                          <th className="px-4 py-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {filteredSubmissions.map((sub, idx) => {
                          const isTimeout = sub.completionReason === 'timeout';
                          return (
                            <tr key={sub.id} className="hover:bg-slate-50/80">
                              <td className="px-4 py-3 text-center font-mono text-xs text-slate-500 tabular-nums">
                                {idx + 1}
                              </td>
                              <td className="px-4 py-3">
                                <button
                                  type="button"
                                  onClick={() => openSubmissionDetail(sub.id)}
                                  className="text-left font-semibold text-slate-900 hover:text-blue-700 hover:underline cursor-pointer"
                                  title="Klik untuk melihat rincian jawaban dan kunci"
                                >
                                  {sub.studentName}
                                </button>
                              </td>
                              <td className="px-4 py-3 font-medium text-slate-700 whitespace-nowrap">
                                {sub.className}
                              </td>
                              <td className="px-4 py-3 font-medium text-slate-800">
                                {sub.subject}
                              </td>
                              <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                                {new Date(sub.submittedAt).toLocaleString('id-ID', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </td>
                              <td className="px-4 py-3 text-center font-mono text-sm font-bold text-blue-700 tabular-nums whitespace-nowrap">
                                {formatPointNum(sub.score)}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={`inline-flex rounded-lg border px-2.5 py-0.5 text-[11px] font-bold ${
                                      isTimeout
                                        ? 'border-orange-300 bg-orange-50 text-orange-800'
                                        : 'border-blue-200 bg-blue-50 text-blue-800'
                                    }`}
                                  >
                                    {isTimeout ? 'WAKTU HABIS' : 'SELESAI'}
                                  </span>
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={detailLoadingId === sub.id}
                                      onClick={() => openSubmissionDetail(sub.id)}
                                      className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-1.5 text-blue-700 hover:bg-slate-50 cursor-pointer"
                                      title="Lihat rincian skor & kunci jawaban"
                                      aria-label={`Detail nilai ${sub.studentName}`}
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteSubmission(sub.id)}
                                      title="Hapus & buka kunci ujian siswa ini"
                                      className="inline-flex items-center rounded-lg border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50 cursor-pointer"
                                      aria-label={`Hapus nilai ${sub.studentName}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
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
            </div>
          )}

          {/* TAB 4: SETTINGS, APPEARANCE & APK DEPLOYMENT GUIDE */}
          {activeTab === 'settings' && (
            <div className="mt-6 space-y-6">
              <GoogleSheetsSyncPanel
                operatorPin={operatorPin}
                settings={adminSettings}
                exams={exams}
                submissions={submissions}
                onSettingsUpdated={(next) => {
                  setAdminSettings(next);
                  onSettingsUpdated(next);
                }}
                onSyncedFromSheets={async () => {
                  await fetchAdminData(operatorPin);
                  onExamsChanged();
                }}
              />

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="lg:col-span-6 space-y-6">
                <div className="rounded-2xl border border-slate-200 bg-white p-6">
                  <div className="flex items-center gap-2 border-b border-slate-100 pb-4">
                    <Settings className="w-4 h-4 text-blue-700" />
                    <h2 className="text-base font-bold text-slate-900">Identitas Sekolah & Keamanan PIN</h2>
                  </div>

                  <form onSubmit={handleSaveSettings} className="mt-5 space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Nama Sekolah
                      </label>
                      <input
                        type="text"
                        required
                        value={settingsForm.schoolName}
                        onChange={(e) => setSettingsForm({ ...settingsForm, schoolName: e.target.value })}
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Tahun Ajaran
                      </label>
                      <input
                        type="text"
                        required
                        value={settingsForm.academicYear}
                        onChange={(e) => setSettingsForm({ ...settingsForm, academicYear: e.target.value })}
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Judul Beranda Ujian
                      </label>
                      <input
                        type="text"
                        required
                        value={settingsForm.examTitleBanner}
                        onChange={(e) =>
                          setSettingsForm({ ...settingsForm, examTitleBanner: e.target.value })
                        }
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Ganti PIN Operator (opsional, minimal 4 karakter)
                      </label>
                      <input
                        type="password"
                        placeholder="Kosongkan jika tidak ingin mengubah PIN"
                        value={settingsForm.newPin}
                        onChange={(e) => setSettingsForm({ ...settingsForm, newPin: e.target.value })}
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm text-slate-900"
                      />
                    </div>

                    {settingsErrorMsg && (
                      <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700">
                        {settingsErrorMsg}
                      </div>
                    )}

                    {settingsSavedMsg && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
                        {settingsSavedMsg}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={isSavingSettings}
                      className="min-h-[44px] rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                    >
                      {isSavingSettings ? 'Menyimpan...' : 'Simpan Pengaturan & Tampilan'}
                    </button>
                  </form>
                </div>

                {/* Pengaturan Daftar Kelas */}
                <div className="rounded-2xl border border-slate-200 bg-white p-6">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-4">
                    <div className="flex items-center gap-2">
                      <GraduationCap className="w-4 h-4 text-blue-700" />
                      <div>
                        <h2 className="text-base font-bold text-slate-900">
                          Pengaturan Daftar Kelas
                        </h2>
                        <p className="text-xs text-slate-500">
                          Daftar ini otomatis tampil sebagai pilihan kelas pada Portal Siswa.
                        </p>
                      </div>
                    </div>
                    <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs font-bold text-[#0F2A56] tabular-nums">
                      {settingsForm.academicClasses.length} Kelas
                    </span>
                  </div>

                  {/* Form Tambah Kelas Baru */}
                  <form onSubmit={handleAddClass} className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      value={newClassInput}
                      onChange={(e) => {
                        setNewClassInput(e.target.value);
                        setClassErrorMsg(null);
                      }}
                      placeholder="Masukkan nama kelas baru (contoh: 6C)"
                      disabled={isSavingClasses}
                      aria-label="Nama kelas baru"
                      className="flex-1 min-h-[42px] rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-blue-700 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={isSavingClasses}
                      className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#0F2A56] px-4 py-2 text-xs font-bold text-white hover:bg-[#16376E] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Tambah Kelas</span>
                    </button>
                  </form>

                  {classErrorMsg && (
                    <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700">
                      <span>{classErrorMsg}</span>
                      <button
                        type="button"
                        onClick={() => setClassErrorMsg(null)}
                        className="rounded p-0.5 hover:bg-red-100 cursor-pointer"
                        aria-label="Tutup pesan error"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {classSavedMsg && (
                    <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
                      <span>{classSavedMsg}</span>
                      <button
                        type="button"
                        onClick={() => setClassSavedMsg(null)}
                        className="rounded p-0.5 hover:bg-emerald-100 cursor-pointer"
                        aria-label="Tutup pesan sukses"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Konfirmasi Hapus Kelas */}
                  {deleteClassConfirm && (
                    <div
                      role="alertdialog"
                      aria-labelledby="delete-class-confirm-title"
                      className={`mt-4 rounded-xl border p-4 text-xs ${
                        deleteClassConfirm.studentCount > 0 ||
                        deleteClassConfirm.sessionCount > 0 ||
                        deleteClassConfirm.submissionCount > 0
                          ? 'border-amber-300 bg-amber-50 text-amber-950'
                          : 'border-red-200 bg-red-50 text-red-950'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                        <div className="flex-1">
                          <p id="delete-class-confirm-title" className="font-bold">
                            Konfirmasi Hapus Kelas &ldquo;{deleteClassConfirm.name}&rdquo;
                          </p>
                          {deleteClassConfirm.studentCount > 0 ||
                          deleteClassConfirm.sessionCount > 0 ||
                          deleteClassConfirm.submissionCount > 0 ? (
                            <p className="mt-1 leading-relaxed">
                              <strong>Peringatan:</strong> Kelas ini sedang digunakan pada{' '}
                              <strong>
                                {Math.max(deleteClassConfirm.studentCount, deleteClassConfirm.sessionCount)} data peserta
                              </strong>{' '}
                              dan <strong>{deleteClassConfirm.submissionCount} hasil ujian</strong>.
                              Data peserta serta nilai lama tetap tersimpan, namun kelas ini tidak lagi muncul di pilihan Portal Siswa. Lanjutkan penghapusan?
                            </p>
                          ) : (
                            <p className="mt-1 leading-relaxed">
                              Apakah Anda yakin ingin menghapus kelas &ldquo;{deleteClassConfirm.name}&rdquo; dari daftar pilihan?
                            </p>
                          )}
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={isSavingClasses}
                              onClick={handleConfirmDeleteClass}
                              className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                            >
                              Ya, Hapus Kelas
                            </button>
                            <button
                              type="button"
                              disabled={isSavingClasses}
                              onClick={() => setDeleteClassConfirm(null)}
                              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Daftar Kelas Tersimpan */}
                  <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/40">
                    {settingsForm.academicClasses.map((cls, idx) => {
                      const isEditing = editingClassTarget === cls;
                      return (
                        <li
                          key={`${cls}-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                        >
                          {isEditing ? (
                            <div className="flex flex-1 flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={editingClassValue}
                                onChange={(e) => setEditingClassValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleSaveEditClass();
                                  } else if (e.key === 'Escape') {
                                    setEditingClassTarget(null);
                                    setEditingClassValue('');
                                  }
                                }}
                                autoFocus
                                disabled={isSavingClasses}
                                aria-label={`Ubah nama kelas ${cls}`}
                                className="flex-1 min-w-[140px] min-h-[36px] rounded-lg border border-blue-600 bg-white px-3 text-sm font-medium text-slate-900 focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={isSavingClasses}
                                onClick={handleSaveEditClass}
                                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Simpan
                              </button>
                              <button
                                type="button"
                                disabled={isSavingClasses}
                                onClick={() => {
                                  setEditingClassTarget(null);
                                  setEditingClassValue('');
                                }}
                                className="inline-flex min-h-[36px] items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white border border-slate-200 font-mono text-[11px] font-bold text-slate-500 tabular-nums">
                                  {idx + 1}
                                </span>
                                <span className="text-sm font-semibold text-slate-900 truncate">
                                  {cls}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={isSavingClasses}
                                  onClick={() => handleStartEditClass(cls)}
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                                  aria-label={`Ubah kelas ${cls}`}
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>Ubah</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isSavingClasses}
                                  onClick={() => handleRequestDeleteClass(cls)}
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                                  aria-label={`Hapus kelas ${cls}`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Hapus</span>
                                </button>
                              </div>
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-6">
                  <div className="flex items-center gap-2 border-b border-slate-100 pb-4">
                    <Smartphone className="w-4 h-4 text-blue-700" />
                    <h2 className="text-base font-bold text-slate-900">
                      Panduan Instalasi di Android & Export File .APK
                    </h2>
                  </div>

                  <div className="mt-4 space-y-4 text-xs leading-relaxed text-slate-600">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <h3 className="font-bold text-slate-900 text-sm">
                        Cara 1 (Tercepat): Instal Langsung ke HP/Tablet Siswa (PWA)
                      </h3>
                      <ol className="mt-2 space-y-1.5 list-decimal list-inside">
                        <li>Bagikan tautan aplikasi ini ke siswa atau pasang di tablet lab sekolah.</li>
                        <li>Buka lewat Google Chrome, lalu ketuk tombol <strong>Instal Aplikasi</strong> di beranda atau menu Chrome <strong>Tambahkan ke Layar Utama</strong>.</li>
                        <li>Ikon <strong>NEXORA CBT</strong> otomatis muncul di menu Android dan berjalan layar penuh tanpa bilah browser.</li>
                      </ol>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <h3 className="font-bold text-slate-900 text-sm">
                        Cara 2: Bungkus Menjadi File .APK Android (PWABuilder / TWA)
                      </h3>
                      <ol className="mt-2 space-y-1.5 list-decimal list-inside">
                        <li>Aplikasi ini sudah memiliki <strong>Web App Manifest</strong>, ikon maskable 512×512, dan <strong>Service Worker</strong> standar Google Play.</li>
                        <li>Setelah aplikasi dipublikasikan (URL aktif), salin URL aplikasi lalu masukkan ke layanan <strong>pwabuilder.com</strong>.</li>
                        <li>Pilih paket <strong>Android (TWA)</strong> untuk mengunduh file <code>.apk</code> siap pasang di seluruh perangkat siswa {settings.schoolName}.</li>
                      </ol>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Appearance, Theme Color, Logo & Background Images */}
              <div className="lg:col-span-6 rounded-2xl border border-slate-200 bg-white p-6 h-fit">
                <div className="flex items-center gap-2 border-b border-slate-100 pb-4">
                  <Palette className="w-4 h-4 text-blue-700" />
                  <h2 className="text-base font-bold text-slate-900">
                    Edit Tampilan, Background & Logo Sekolah
                  </h2>
                </div>

                <div className="mt-5 space-y-5">
                  {/* Theme Color Presets */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-2">
                      Pilihan Warna Tema Aplikasi
                    </label>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {Object.values(THEME_PRESETS).map((preset) => {
                        const active = settingsForm.themeColor === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              setSettingsForm({ ...settingsForm, themeColor: preset.id });
                              setSettingsSavedMsg(null);
                            }}
                            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'border-slate-900 bg-slate-50 text-slate-900'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <span className="flex items-center gap-2 truncate">
                              <span className={`h-4 w-4 rounded-full shrink-0 ${preset.swatchClass}`} />
                              <span className="truncate">{preset.label}</span>
                            </span>
                            {active && <Check className="w-3.5 h-3.5 text-slate-900 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* School Logo Upload */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold text-slate-900">Logo Sekolah</p>
                        <p className="text-[11px] text-slate-500">
                          Tampil di bilah atas aplikasi dan kartu login siswa (PNG/JPG/SVG).
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {settingsForm.logoDataUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              setSettingsForm({ ...settingsForm, logoDataUrl: '' });
                              setSettingsSavedMsg(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Hapus
                          </button>
                        )}
                        <label className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          Upload Logo
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                              handleUploadAppearanceImage('logoDataUrl', e.target.files?.[0] || null);
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>

                    {settingsForm.logoDataUrl && (
                      <div className="mt-3 flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-2.5">
                        <img
                          src={settingsForm.logoDataUrl}
                          alt="Pratinjau logo sekolah"
                          className="h-12 w-12 rounded-lg border border-slate-100 object-contain p-1"
                        />
                        <span className="text-xs text-slate-600">
                          Logo siap diterapkan. Klik tombol simpan di bawah untuk menyimpan perubahan.
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Hero Banner Image Upload */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold text-slate-900">Gambar Banner Beranda (Panel Kanan)</p>
                        <p className="text-[11px] text-slate-500">
                          Mengganti foto ruang kelas di halaman depan Portal Siswa.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {settingsForm.heroImageDataUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              setSettingsForm({ ...settingsForm, heroImageDataUrl: '' });
                              setSettingsSavedMsg(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Default
                          </button>
                        )}
                        <label className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer">
                          <ImageIcon className="w-3.5 h-3.5" />
                          Ganti Gambar
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                              handleUploadAppearanceImage('heroImageDataUrl', e.target.files?.[0] || null);
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 bg-slate-900 h-32">
                      <img
                        src={
                          settingsForm.heroImageDataUrl ||
                          '/src/assets/images/hero_sdn_cbt_1795664541542.jpg'
                        }
                        alt="Pratinjau gambar banner beranda"
                        className="h-full w-full object-cover"
                      />
                    </div>
                  </div>

                  {/* Page Background Image Upload */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold text-slate-900">
                          Gambar Background Halaman (Opsional)
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Tampil sebagai latar belakang seluruh halaman dengan lapisan lembut agar soal tetap jelas terbaca.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {settingsForm.pageBgImageDataUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              setSettingsForm({ ...settingsForm, pageBgImageDataUrl: '' });
                              setSettingsSavedMsg(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Hapus
                          </button>
                        )}
                        <label className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          Upload Background
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                              handleUploadAppearanceImage('pageBgImageDataUrl', e.target.files?.[0] || null);
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>

                    {settingsForm.pageBgImageDataUrl && (
                      <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 h-24 relative">
                        <img
                          src={settingsForm.pageBgImageDataUrl}
                          alt="Pratinjau background halaman"
                          className="h-full w-full object-cover"
                        />
                        <div className="absolute inset-0 bg-slate-50/70 flex items-center justify-center">
                          <span className="text-[11px] font-semibold text-slate-800">
                            Pratinjau Background Halaman Aktif
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {settingsErrorMsg && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700">
                      {settingsErrorMsg}
                    </div>
                  )}

                  {settingsSavedMsg && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
                      {settingsSavedMsg}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={isSavingSettings}
                    onClick={() => handleSaveSettings()}
                    className={`w-full min-h-[44px] rounded-xl px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer transition-colors ${getThemePreset(settingsForm.themeColor).primaryBg} ${getThemePreset(settingsForm.themeColor).primaryBgHover}`}
                  >
                    {isSavingSettings ? 'Menyimpan...' : 'Simpan Tampilan & Pengaturan'}
                  </button>
                </div>
              </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Modal: Create Exam Package */}
      {showNewExamModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">Buat Paket Ujian TKA Baru</h3>
            <form onSubmit={handleCreateExam} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Judul Paket Ujian</label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: TKA Literasi Bahasa Indonesia — Paket B"
                  value={newExam.title}
                  onChange={(e) => setNewExam({ ...newExam, title: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Mata Pelajaran</label>
                  <input
                    type="text"
                    required
                    value={newExam.subject}
                    onChange={(e) => setNewExam({ ...newExam, subject: e.target.value })}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kelas</label>
                  <input
                    type="text"
                    required
                    value={newExam.grade}
                    onChange={(e) => setNewExam({ ...newExam, grade: e.target.value })}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Durasi (Menit)</label>
                  <input
                    type="number"
                    min={5}
                    max={180}
                    required
                    value={newExam.durationMinutes}
                    onChange={(e) => setNewExam({ ...newExam, durationMinutes: Number(e.target.value) })}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Token Awal</label>
                  <input
                    type="text"
                    required
                    value={newExam.token}
                    onChange={(e) => setNewExam({ ...newExam, token: e.target.value.toUpperCase() })}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm uppercase"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Deskripsi Singkat</label>
                <textarea
                  rows={2}
                  value={newExam.description}
                  onChange={(e) => setNewExam({ ...newExam, description: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 p-3 text-sm"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newExam.showResultToStudent}
                  onChange={(e) =>
                    setNewExam({ ...newExam, showResultToStudent: e.target.checked })
                  }
                />
                Tampilkan nilai & pembahasan ke siswa setelah selesai
              </label>

              {newExamError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {newExamError}
                </div>
              )}

              <div className="mt-5 flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setNewExamError(null);
                    setShowNewExamModal(false);
                  }}
                  className="min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isCreatingExam}
                  className="min-h-[40px] rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  {isCreatingExam ? 'Menyimpan...' : 'Simpan Paket Ujian'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add / Edit Question */}
      {showQuestionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs overflow-y-auto">
          <div className="my-8 w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">
              {editingQuestionId ? 'Edit Soal TKA' : 'Tambah Soal TKA Baru'}
            </h3>

            <form onSubmit={handleSaveQuestion} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tipe Soal TKA
                  </label>
                  <select
                    value={qForm.type}
                    onChange={(e) => setQForm({ ...qForm, type: e.target.value as QuestionType })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900"
                  >
                    <option value="single">Pilihan Ganda Tunggal (ABCD)</option>
                    <option value="complex">Pilihan Ganda Kompleks (Multi Jawaban)</option>
                    <option value="true_false">Pilihan Ganda Kompleks (Benar / Salah)</option>
                    <option value="match_agree">Pilihan Ganda Kompleks (Sesuai / Tidak Sesuai)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Bobot Poin Maksimal
                  </label>
                  <input
                    type="number"
                    min={0.5}
                    max={100}
                    step={0.5}
                    value={qForm.weight}
                    onChange={(e) => setQForm({ ...qForm, weight: Number(e.target.value) })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Bacaan / Stimulus Soal (Opsional)
                </label>
                <textarea
                  rows={3}
                  placeholder="Tulis teks bacaan, cerita pendek, atau data pendukung soal..."
                  value={qForm.stimulus}
                  onChange={(e) => setQForm({ ...qForm, stimulus: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 p-3 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Pertanyaan Utama
                </label>
                <textarea
                  rows={2}
                  required
                  placeholder="Tulis pertanyaan soal..."
                  value={qForm.prompt}
                  onChange={(e) => setQForm({ ...qForm, prompt: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 p-3 text-sm"
                />
              </div>

              {(qForm.type === 'single' || qForm.type === 'complex') && (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {OPTION_LABELS.map((lbl, idx) => (
                      <div key={lbl}>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Pilihan {lbl}
                        </label>
                        <input
                          type="text"
                          required
                          value={qForm.options[idx]}
                          onChange={(e) => {
                            const next = [...qForm.options] as [string, string, string, string];
                            next[idx] = e.target.value;
                            setQForm({ ...qForm, options: next });
                          }}
                          className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                        />
                      </div>
                    ))}
                  </div>

                  {qForm.type === 'single' ? (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Kunci Jawaban Benar
                      </label>
                      <select
                        value={qForm.correctIndex}
                        onChange={(e) => setQForm({ ...qForm, correctIndex: Number(e.target.value) })}
                        className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                      >
                        {OPTION_LABELS.map((lbl, idx) => (
                          <option key={lbl} value={idx}>
                            Pilihan {lbl}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Kunci Jawaban Benar (Pilih lebih dari satu)
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {OPTION_LABELS.map((lbl, idx) => {
                          const checked = qForm.correctIndices.includes(idx);
                          return (
                            <button
                              key={lbl}
                              type="button"
                              onClick={() => {
                                const next = checked
                                  ? qForm.correctIndices.filter((i) => i !== idx)
                                  : [...qForm.correctIndices, idx].sort((a, b) => a - b);
                                setQForm({
                                  ...qForm,
                                  correctIndices: next.length > 0 ? next : [idx],
                                });
                              }}
                              className={`min-h-[38px] rounded-xl border px-4 py-1.5 text-xs font-semibold cursor-pointer ${
                                checked
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                  : 'border-slate-200 bg-white text-slate-600'
                              }`}
                            >
                              Pilihan {lbl}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}

              {(qForm.type === 'true_false' || qForm.type === 'match_agree') && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-semibold text-slate-700">
                      Daftar Pernyataan & Kunci Jawaban
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setQForm({
                          ...qForm,
                          statements: [...qForm.statements, { text: '', answer: true }],
                        })
                      }
                      className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      + Tambah Pernyataan
                    </button>
                  </div>

                  {qForm.statements.map((st, sIdx) => {
                    const tLbl = qForm.type === 'true_false' ? 'Benar' : 'Sesuai';
                    const fLbl = qForm.type === 'true_false' ? 'Salah' : 'Tidak Sesuai';
                    return (
                      <div key={sIdx} className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          required
                          placeholder={`Pernyataan ${sIdx + 1}...`}
                          value={st.text}
                          onChange={(e) => {
                            const next = qForm.statements.map((item, idx) =>
                              idx === sIdx ? { ...item, text: e.target.value } : item
                            );
                            setQForm({ ...qForm, statements: next });
                          }}
                          className="flex-1 min-w-[200px] min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                        />
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              const next = qForm.statements.map((item, idx) =>
                                idx === sIdx ? { ...item, answer: true } : item
                              );
                              setQForm({ ...qForm, statements: next });
                            }}
                            className={`min-h-[38px] rounded-lg border px-3 text-xs font-semibold cursor-pointer ${
                              st.answer
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                : 'border-slate-200 bg-white text-slate-500'
                            }`}
                          >
                            {tLbl}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const next = qForm.statements.map((item, idx) =>
                                idx === sIdx ? { ...item, answer: false } : item
                              );
                              setQForm({ ...qForm, statements: next });
                            }}
                            className={`min-h-[38px] rounded-lg border px-3 text-xs font-semibold cursor-pointer ${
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

              <div className="mt-5 flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowQuestionModal(false)}
                  className="min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 cursor-pointer"
                >
                  Simpan Soal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showImportModal && operatorPin && (
        <ImportQuestionsModal
          operatorPin={operatorPin}
          selectedExam={selectedExam}
          defaultTarget={importDefaultTarget}
          onClose={() => setShowImportModal(false)}
          onImported={async (targetId) => {
            await fetchAdminData(operatorPin);
            if (targetId) setEditingExamId(targetId);
            onExamsChanged();
          }}
        />
      )}

      {/* Modal: Teacher/Admin Submission Breakdown, Partial Scores & Answer Keys */}
      {submissionDetail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="my-8 w-full max-w-4xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <p className="text-xs font-bold text-blue-700">
                  RINCIAN SKOR &amp; KUNCI JAWABAN · KHUSUS GURU / ADMIN
                </p>
                <h3 className="mt-1 text-lg font-bold text-slate-900">
                  {submissionDetail.submission.studentName} ({submissionDetail.submission.className})
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  NISN {submissionDetail.submission.nisn} · {submissionDetail.submission.subject} —{' '}
                  {submissionDetail.submission.examTitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubmissionDetail(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="Tutup rincian nilai"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
              <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-center">
                <p className="text-[11px] font-semibold text-blue-800">Nilai Akhir</p>
                <p className="font-mono text-2xl font-extrabold text-blue-700 tabular-nums">
                  {formatPointNum(submissionDetail.submission.score)}
                </p>
                <p className="text-[10px] font-semibold text-blue-700">
                  {submissionDetail.submission.resultLabel ||
                    getScoreLabelFallback(submissionDetail.submission.score)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
                <p className="text-[11px] text-slate-500">Total Skor</p>
                <p className="font-mono text-lg font-bold text-slate-900 tabular-nums mt-1">
                  {formatPointNum(
                    submissionDetail.submission.totalScore ??
                      submissionDetail.submission.correctCount
                  )}
                  <span className="text-xs font-normal text-slate-500">
                    /{formatPointNum(
                      submissionDetail.submission.maxScore ??
                        submissionDetail.submission.totalQuestions
                    )}
                  </span>
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-center">
                <p className="text-[11px] text-emerald-800">Benar Penuh</p>
                <p className="font-mono text-xl font-bold text-emerald-800 tabular-nums mt-1">
                  {submissionDetail.submission.correctCount}
                </p>
              </div>
              <div className="rounded-xl border border-red-200 bg-red-50/70 p-3 text-center">
                <p className="text-[11px] text-red-800">Salah / Parsial</p>
                <p className="font-mono text-xl font-bold text-red-700 tabular-nums mt-1">
                  {submissionDetail.submission.wrongCount ??
                    Math.max(
                      0,
                      submissionDetail.submission.totalQuestions -
                        submissionDetail.submission.correctCount -
                        (submissionDetail.submission.unansweredCount ?? 0)
                    )}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
                <p className="text-[11px] text-slate-500">Tidak Dijawab</p>
                <p className="font-mono text-xl font-bold text-slate-800 tabular-nums mt-1">
                  {submissionDetail.submission.unansweredCount ?? 0}
                </p>
              </div>
            </div>

            <div className="mt-5 max-h-[55vh] overflow-y-auto space-y-3 pr-1">
              {submissionDetail.breakdown.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
                  Paket soal asli sudah tidak tersedia sehingga rincian per soal tidak dapat ditampilkan.
                </div>
              ) : (
                submissionDetail.breakdown.map((item, idx) => (
                  <div
                    key={item.questionId}
                    className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900">
                          Soal #{idx + 1} · {getQuestionTypeText(item.type)}
                        </span>
                        <p className="mt-1 text-sm font-medium text-slate-900">{item.prompt}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-mono font-bold text-blue-800 tabular-nums">
                          Skor: {formatPointNum(item.earnedPoints)} / {formatPointNum(item.maxPoints)}
                        </span>
                        {item.isCorrect ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-100 px-2 py-1 font-bold text-emerald-800">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Benar
                          </span>
                        ) : item.isPartial ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2 py-1 font-bold text-amber-900">
                            Parsial ({item.matchedStatements ?? 0}/{item.totalStatements ?? 0})
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-red-100 px-2 py-1 font-bold text-red-800">
                            <XCircle className="w-3.5 h-3.5" />
                            {item.isAnswered === false ? 'Kosong' : 'Salah'}
                          </span>
                        )}
                      </div>
                    </div>

                    {item.type === 'single' && item.options && (
                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-700">
                          Jawaban Siswa:{' '}
                          <strong className="text-slate-900">
                            {typeof item.selectedAnswer === 'number'
                              ? `${OPTION_LABELS[item.selectedAnswer]}. ${item.options[item.selectedAnswer]}`
                              : 'Tidak dijawab'}
                          </strong>
                        </div>
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
                          Kunci Jawaban:{' '}
                          <strong>
                            {typeof item.correctIndex === 'number'
                              ? `${OPTION_LABELS[item.correctIndex]}. ${item.options[item.correctIndex]}`
                              : '-'}
                          </strong>
                        </div>
                      </div>
                    )}

                    {item.type === 'complex' && item.options && (
                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-700">
                          Jawaban Siswa:{' '}
                          <strong className="text-slate-900">
                            {Array.isArray(item.selectedAnswer) && item.selectedAnswer.length > 0
                              ? (item.selectedAnswer as number[])
                                  .map((i) => OPTION_LABELS[i])
                                  .join(', ')
                              : 'Tidak dijawab'}
                          </strong>
                        </div>
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
                          Kunci Jawaban:{' '}
                          <strong>
                            {(item.correctIndices ?? []).map((i) => OPTION_LABELS[i]).join(', ')}
                          </strong>
                        </div>
                      </div>
                    )}

                    {(item.type === 'true_false' || item.type === 'match_agree') && item.statements && (
                      <div className="mt-3 space-y-1.5">
                        {item.statements.map((st, sIdx) => {
                          const studentArr = Array.isArray(item.selectedAnswer)
                            ? (item.selectedAnswer as Array<boolean | null>)
                            : [];
                          const picked = studentArr[sIdx];
                          const matched = picked === st.answer;
                          const tLbl = item.type === 'true_false' ? 'Benar' : 'Sesuai';
                          const fLbl = item.type === 'true_false' ? 'Salah' : 'Tidak Sesuai';
                          return (
                            <div
                              key={sIdx}
                              className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                                matched
                                  ? 'border-emerald-200 bg-emerald-50/50'
                                  : 'border-red-200 bg-red-50/40'
                              }`}
                            >
                              <span className="text-slate-800">{st.text}</span>
                              <span className="shrink-0 text-slate-600">
                                Siswa:{' '}
                                <strong className={matched ? 'text-emerald-800' : 'text-red-700'}>
                                  {picked === true ? tLbl : picked === false ? fLbl : 'Kosong'}
                                </strong>{' '}
                                · Kunci:{' '}
                                <strong className="text-emerald-800">
                                  {st.answer ? tLbl : fLbl}
                                </strong>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="mt-5 flex justify-end border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={() => setSubmissionDetail(null)}
                className="min-h-[40px] rounded-xl bg-slate-900 px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                Tutup Rincian
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
