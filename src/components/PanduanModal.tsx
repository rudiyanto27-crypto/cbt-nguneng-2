import React from 'react';
import { BookOpen, CheckCircle2, KeyRound, ShieldCheck, Smartphone, X } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface PanduanModalProps {
  isOpen: boolean;
  schoolName: string;
  onClose: () => void;
}

export const PanduanModal: React.FC<PanduanModalProps> = ({ isOpen, schoolName, onClose }) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="panduan-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 bg-[#0F2A56] px-5 py-4 text-white sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
              <BookOpen className="h-5 w-5 text-white" />
            </div>
            <div>
              <h2 id="panduan-modal-title" className="text-base font-bold sm:text-lg">
                Panduan Ujian &amp; Aplikasi
              </h2>
              <p className="text-xs text-blue-100">
                NEXORA CBT · {schoolName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-blue-100 transition-colors hover:bg-white/15 hover:text-white cursor-pointer"
            aria-label="Tutup panduan"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-6 overflow-y-auto p-5 sm:p-6">
          {/* 1. Langkah Mengikuti Ujian */}
          <section>
            <div className="flex items-center gap-2 text-sm font-bold text-[#0F2A56]">
              <KeyRound className="h-4 w-4 text-blue-700" />
              <h3>1. Cara Mengikuti Ujian di NEXORA CBT</h3>
            </div>
            <ol className="mt-3 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-700 sm:text-sm">
              <li className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#0F2A56] font-mono text-[11px] font-bold text-white">
                  1
                </span>
                <span>Pastikan paket ujian aktif yang dipilih sesuai dengan jadwal mata pelajaran hari ini.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#0F2A56] font-mono text-[11px] font-bold text-white">
                  2
                </span>
                <span>Isi <strong>Nama Lengkap</strong>, <strong>NISN / Nomor Absen</strong>, <strong>Kelas</strong>, dan <strong>Token Ujian</strong> dari guru atau pengawas.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#0F2A56] font-mono text-[11px] font-bold text-white">
                  3
                </span>
                <span>Tekan tombol <strong>MULAI UJIAN</strong>, kerjakan soal secara berurutan, dan periksa daftar nomor soal sebelum menyelesaikan ujian.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#0F2A56] font-mono text-[11px] font-bold text-white">
                  4
                </span>
                <span>Tekan tombol <strong>Selesai Ujian</strong> jika seluruh soal sudah diperiksa. Nilai tersimpan otomatis ke server sekolah.</span>
              </li>
            </ol>
          </section>

          {/* 2. Instalasi PWA di Android / Chromebook */}
          <section>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0F2A56]">
                <Smartphone className="h-4 w-4 text-blue-700" />
                <h3>2. Instalasi di HP Android &amp; Chromebook</h3>
              </div>
              <PWAInstallButton />
            </div>
            <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-700 space-y-2 sm:text-sm">
              <p>
                Aplikasi NEXORA CBT dapat dipasang langsung ke layar utama HP Android, tablet, atau Chromebook tanpa perlu mengunduh lewat Play Store:
              </p>
              <ul className="list-disc list-inside space-y-1 text-slate-600">
                <li>Buka tautan NEXORA CBT menggunakan <strong>Google Chrome</strong> pada perangkat siswa.</li>
                <li>Tekan tombol <strong>Instal Aplikasi</strong> di atas, atau ketuk menu titik tiga (<strong>⋮</strong>) Chrome lalu pilih <strong>Tambahkan ke layar utama</strong>.</li>
                <li>Ikon NEXORA CBT akan muncul di layar utama dan berjalan dalam tampilan layar penuh yang rapi.</li>
              </ul>
            </div>
          </section>

          {/* 3. Ketentuan Pengawasan & Keamanan Jawaban */}
          <section>
            <div className="flex items-center gap-2 text-sm font-bold text-[#0F2A56]">
              <ShieldCheck className="h-4 w-4 text-blue-700" />
              <h3>3. Pengawasan &amp; Keamanan Jawaban</h3>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-700">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <div>
                  <p className="font-semibold text-slate-900">Simpan Otomatis</p>
                  <p className="mt-0.5 text-slate-600">Setiap pilihan jawaban langsung tersimpan otomatis di perangkat dan server.</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-700">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                <div>
                  <p className="font-semibold text-slate-900">Mode Fokus Ujian</p>
                  <p className="mt-0.5 text-slate-600">Selama ujian berlangsung, hindari berpindah tab atau keluar dari layar penuh.</p>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Footer Action */}
        <div className="border-t border-slate-200 bg-slate-50 px-5 py-3.5 sm:px-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] w-full rounded-xl bg-[#0F2A56] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#16376E] sm:w-auto cursor-pointer"
          >
            Mengerti, Tutup Panduan
          </button>
        </div>
      </div>
    </div>
  );
};
