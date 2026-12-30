import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CloudUpload,
  DownloadCloud,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  LogOut,
  ShieldAlert,
} from 'lucide-react';
import { DEFAULT_SPREADSHEET_ID } from '../data/seedExams';
import type { ExamPackage, PublicSchoolSettings, Submission } from '../types';
import {
  clearCachedGoogleAccessToken,
  getCachedGoogleAccessToken,
  initGoogleAuth,
  signInWithGoogleForSheets,
  signOutGoogle,
} from '../utils/googleAuth';
import { GoogleSignInButton } from './GoogleSignInButton';

interface GoogleSheetsSyncPanelProps {
  operatorPin: string;
  settings: PublicSchoolSettings;
  exams: ExamPackage[];
  submissions: Submission[];
  compact?: boolean;
  onSettingsUpdated: (next: PublicSchoolSettings) => void;
  onSyncedFromSheets: () => Promise<void>;
}

type ConfirmAction = 'push' | 'pull' | null;

export const GoogleSheetsSyncPanel: React.FC<GoogleSheetsSyncPanelProps> = ({
  operatorPin,
  settings,
  exams,
  submissions,
  compact = false,
  onSettingsUpdated,
  onSyncedFromSheets,
}) => {
  const [needsAuth, setNeedsAuth] = useState(() => !getCachedGoogleAccessToken());
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(() => getCachedGoogleAccessToken());
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [spreadsheetInput, setSpreadsheetInput] = useState(
    settings.spreadsheetId || DEFAULT_SPREADSHEET_ID
  );
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (settings.spreadsheetId) {
      setSpreadsheetInput(settings.spreadsheetId);
    }
  }, [settings.spreadsheetId]);

  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (user, token) => {
        setGoogleUser(user);
        setAccessToken(token);
        setNeedsAuth(false);
      },
      () => {
        setGoogleUser(null);
        setAccessToken(null);
        setNeedsAuth(true);
      }
    );
    return () => unsubscribe();
  }, []);

  const totalQuestions = exams.reduce((acc, ex) => acc + ex.questions.length, 0);
  const activeSpreadsheetId =
    spreadsheetInput.trim().match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{10,120})/)?.[1] ||
    spreadsheetInput.trim() ||
    DEFAULT_SPREADSHEET_ID;

  const tryAutoPullOnSignIn = async (token: string) => {
    try {
      const res = await fetch('/api/sheets/pull', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-operator-pin': operatorPin,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          spreadsheetId: activeSpreadsheetId,
          onlyIfDefault: true,
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.skipped) return;
      if (data.settings) {
        onSettingsUpdated(data.settings as PublicSchoolSettings);
      }
      await onSyncedFromSheets();
      setStatusMsg(
        `Paket soal tersimpan (${data.counts.exams} paket, ${data.counts.questions} soal) otomatis dimuat dari "${data.spreadsheetTitle}".`
      );
    } catch {
      // ignore silent auto-pull errors on login
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setIsLoggingIn(true);
    try {
      const res = await signInWithGoogleForSheets();
      if (res) {
        setGoogleUser(res.user);
        setAccessToken(res.accessToken);
        setNeedsAuth(false);
        await tryAutoPullOnSignIn(res.accessToken);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal masuk dengan akun Google.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleGoogleLogout = async () => {
    await signOutGoogle();
    setGoogleUser(null);
    setAccessToken(null);
    setNeedsAuth(true);
    setStatusMsg(null);
  };

  const executeConfirmedSync = async () => {
    const action = confirmAction;
    if (!action) return;

    const token = accessToken || getCachedGoogleAccessToken();
    if (!token) {
      setConfirmAction(null);
      setNeedsAuth(true);
      setErrorMsg('Sesi Google Anda belum aktif. Klik Sign in with Google terlebih dahulu.');
      return;
    }

    setConfirmAction(null);
    setIsSyncing(true);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const endpoint = action === 'push' ? '/api/sheets/push' : '/api/sheets/pull';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-operator-pin': operatorPin,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ spreadsheetId: activeSpreadsheetId }),
      });

      const data = await res.json();
      if (res.status === 401 && !String(data.error || '').includes('PIN')) {
        clearCachedGoogleAccessToken();
        setAccessToken(null);
        setNeedsAuth(true);
        throw new Error(data.error || 'Sesi Google kedaluwarsa. Silakan login Google kembali.');
      }
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menyinkronkan data dengan Google Spreadsheet.');
      }

      if (action === 'push') {
        onSettingsUpdated({
          ...settings,
          spreadsheetId: data.spreadsheetId,
          lastSheetsSyncAt: data.syncedAt,
        });
        setStatusMsg(
          `Tersimpan ke "${data.spreadsheetTitle}" (${data.counts.exams} paket, ${data.counts.questions} soal, ${data.counts.submissions} nilai siswa).`
        );
      } else {
        if (data.settings) {
          onSettingsUpdated(data.settings as PublicSchoolSettings);
        }
        await onSyncedFromSheets();
        setStatusMsg(
          `Data berhasil dimuat dari "${data.spreadsheetTitle}" (${data.counts.exams} paket, ${data.counts.questions} soal, ${data.counts.submissions} nilai siswa).`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Terjadi kesalahan sinkronisasi.');
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <>
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Penyimpanan Google Sheets
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Simpan pengaturan, paket ujian, bank soal, dan rekap nilai siswa ke Google Spreadsheet Anda.
              </p>
              {settings.lastSheetsSyncAt && (
                <p className="mt-1 text-[11px] font-medium text-emerald-700 tabular-nums">
                  Sinkron terakhir: {new Date(settings.lastSheetsSyncAt).toLocaleString('id-ID')}
                </p>
              )}
            </div>
          </div>

          <a
            href={`https://docs.google.com/spreadsheets/d/${activeSpreadsheetId}/edit`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
          >
            <span>Buka Spreadsheet</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        {!compact && (
          <div className="mt-4">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              ID atau URL Google Spreadsheet Tujuan
            </label>
            <input
              type="text"
              value={spreadsheetInput}
              onChange={(e) => setSpreadsheetInput(e.target.value)}
              placeholder={DEFAULT_SPREADSHEET_ID}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-xs text-slate-900"
            />
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
          {needsAuth || !accessToken ? (
            <div className="flex flex-wrap items-center justify-between gap-3 w-full">
              <span className="text-xs text-slate-600">
                Masuk dengan akun Google pemilik Spreadsheet untuk membaca dan menyimpan data.
              </span>
              <GoogleSignInButton
                onClick={handleGoogleLogin}
                disabled={isLoggingIn}
                label={isLoggingIn ? 'Menghubungkan...' : 'Sign in with Google'}
              />
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 w-full">
              <div className="text-xs">
                <p className="font-semibold text-slate-900">
                  Terhubung: {googleUser?.email || 'Akun Google Aktif'}
                </p>
                <p className="text-[11px] font-mono text-slate-500 truncate max-w-xs sm:max-w-md">
                  ID: {activeSpreadsheetId}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => setConfirmAction('pull')}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  <DownloadCloud className="w-4 h-4" />
                  Muat dari Sheets
                </button>
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => setConfirmAction('push')}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                >
                  {isSyncing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CloudUpload className="w-4 h-4" />
                  )}
                  {isSyncing ? 'Menyinkronkan...' : 'Simpan Semua ke Spreadsheet'}
                </button>
                <button
                  type="button"
                  onClick={handleGoogleLogout}
                  title="Keluar dari akun Google"
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        {settings.publicReadEnabled === false && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 leading-relaxed">
            <span className="font-bold">Info Link Share Siswa:</span> Agar <strong>Portal Siswa</strong> di link Share otomatis membaca semua paket ujian dari Spreadsheet Anda tanpa perlu muat manual, buka Spreadsheet lalu klik <strong>Bagikan (Share) → Siapa saja yang memiliki link → Pelihat</strong>.
          </div>
        )}

        {settings.publicReadEnabled === true && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2 text-xs font-medium text-emerald-800">
            Sinkron baca otomatis ke Portal Siswa aktif — semua paket ujian aktif di Spreadsheet langsung terlihat oleh siswa.
          </div>
        )}

        {errorMsg && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {statusMsg && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
            {statusMsg}
          </div>
        )}
      </div>

      {/* Mandatory Explicit Confirmation Modal before Mutating User's Spreadsheet or Local Store */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sheets-confirm-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 id="sheets-confirm-title" className="text-base font-bold text-slate-900">
                  {confirmAction === 'push'
                    ? 'Simpan Semua Data ke Google Spreadsheet?'
                    : 'Muat Data dari Google Spreadsheet?'}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  {confirmAction === 'push'
                    ? 'Tindakan ini akan membuat atau memperbarui tab Pengaturan, PaketUjian, BankSoal, dan NilaiSiswa di Google Spreadsheet Anda:'
                    : 'Tindakan ini akan membaca data dari Google Spreadsheet Anda dan memperbarui data paket soal, pengaturan, serta nilai yang tersimpan di server aplikasi:'}
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1.5 text-slate-700">
              <p className="font-mono text-[11px] break-all">
                <span className="font-semibold text-slate-900">Spreadsheet ID:</span> {activeSpreadsheetId}
              </p>
              {confirmAction === 'push' && (
                <p className="tabular-nums">
                  <span className="font-semibold text-slate-900">Data yang akan ditulis:</span>{' '}
                  {exams.length} paket ujian, {totalQuestions} butir soal, {submissions.length} hasil nilai siswa, dan pengaturan sekolah.
                </p>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={executeConfirmedSync}
                className="min-h-[40px] rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
              >
                {confirmAction === 'push' ? 'Ya, Simpan ke Spreadsheet' : 'Ya, Muat Data Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
