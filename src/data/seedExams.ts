import type { ExamPackage, SchoolSettings } from '../types.ts';

export const DEFAULT_SPREADSHEET_ID = '1i5Gq3Z0t_lgT4G3itlk1xVYrrtTF3zo6TQLdIKnlatI';

export const DEFAULT_ACADEMIC_CLASSES = ['4A', '4B', '5A', '5B', '6A', '6B'];

export function normalizeAcademicClasses(
  input: unknown,
  fallback: string[] = DEFAULT_ACADEMIC_CLASSES
): string[] {
  if (!Array.isArray(input)) {
    return [...fallback];
  }
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(trimmed);
  }
  return cleaned.length > 0 ? cleaned : [...fallback];
}

export const DEFAULT_SETTINGS: SchoolSettings = {
  schoolName: 'SDN 2 Nguneng',
  academicYear: '2025/2026',
  academicClasses: [...DEFAULT_ACADEMIC_CLASSES],
  examTitleBanner: 'Tes Kemampuan Akademik (TKA) Berbasis Komputer',
  operatorPin: '123456',
  themeColor: 'blue',
  spreadsheetId: DEFAULT_SPREADSHEET_ID,
};

export const SEED_EXAMS: ExamPackage[] = [
  {
    id: 'tka-literasi-k6',
    title: 'TKA Literasi Membaca — Paket A',
    subject: 'Bahasa Indonesia',
    grade: 'Kelas 6',
    durationMinutes: 45,
    token: 'NGN6LIT',
    isActive: true,
    showResultToStudent: true,
    description: 'Meliputi Pilgan Tunggal ABCD, Pilgan Kompleks, Benar/Salah, dan Sesuai/Tidak Sesuai berbasis teks TKA SD.',
    updatedAt: '2026-11-20T08:00:00.000Z',
    questions: [
      {
        id: 'lit-1',
        type: 'single',
        stimulus:
          'Setiap Jumat pagi, siswa SDN 2 Nguneng mengikuti kegiatan "Jumat Bersih dan Tanam". Siswa kelas 4 hingga kelas 6 membawa bibit tanaman toga seperti jahe, kunyit, dan serai untuk ditanam di kebun sekolah. Hasil panen tanaman tersebut dimanfaatkan untuk kegiatan UKS dan pembelajaran IPAS.',
        prompt: 'Berdasarkan bacaan di atas, apa tujuan utama kegiatan penanaman tanaman toga di SDN 2 Nguneng?',
        options: [
          'Untuk dijual ke pasar desa setiap akhir pekan',
          'Dimanfaatkan untuk kegiatan UKS dan pembelajaran IPAS',
          'Menggantikan seluruh pelajaran olahraga di hari Jumat',
          'Menghiasi ruang kepala sekolah saja',
        ],
        correctIndex: 1,
        explanation: 'Pada kalimat terakhir bacaan dijelaskan bahwa hasil panen dimanfaatkan untuk kegiatan UKS dan pembelajaran IPAS.',
      },
      {
        id: 'lit-2',
        type: 'complex',
        stimulus:
          'Pagi itu langit desa tampak mendung. Raka tetap mengayuh sepedanya lebih cepat agar tidak kehujanan di jalan menuju sekolah. Sesampainya di gerbang, bel masuk belum berbunyi. Raka merasa lega karena masih sempat menaruh tas dan membantu piket menyapu kelas.',
        prompt: 'Pilihlah dua pernyataan yang tepat mengenai sikap Raka dalam cerita tersebut!',
        options: [
          'Raka berusaha datang tepat waktu meskipun cuaca mendung',
          'Raka menunda berangkat karena takut kehujanan',
          'Raka peduli kebersihan dengan membantu piket menyapu kelas',
          'Raka datang terlambat setelah bel masuk berbunyi',
        ],
        correctIndices: 0 === 0 ? [0, 2] : [0, 2],
        explanation: 'Raka mengayuh sepeda lebih cepat agar tiba sebelum bel (tepat waktu) dan membantu piket menyapu kelas.',
      },
      {
        id: 'lit-3',
        type: 'true_false',
        stimulus:
          'Sampah plastik membutuhkan waktu ratusan tahun untuk terurai secara alami di dalam tanah. Oleh karena itu, sekolah menerapkan program membawa botol minum isi ulang (tumbler) dari rumah untuk mengurangi sampah botol plastik sekali pakai di lingkungan kantin.',
        prompt: 'Tentukan Benar atau Salah untuk setiap pernyataan berikut berdasarkan teks!',
        statements: [
          {
            text: 'Sampah plastik dapat hancur di tanah hanya dalam waktu beberapa hari.',
            answer: false,
          },
          {
            text: 'Program membawa tumbler bertujuan mengurangi sampah botol plastik sekali pakai.',
            answer: true,
          },
          {
            text: 'Kebijakan membawa botol minum isi ulang diterapkan di lingkungan sekolah.',
            answer: true,
          },
        ],
      },
      {
        id: 'lit-4',
        type: 'match_agree',
        stimulus:
          'Perpustakaan SDN 2 Nguneng mencatat peminjaman buku selama tiga bulan: Januari sebanyak 120 buku, Februari sebanyak 145 buku, dan Maret sebanyak 180 buku. Peningkatan ini terjadi setelah pojok baca di setiap kelas diperbarui dengan buku cerita bergambar.',
        prompt: 'Tentukan apakah pernyataan berikut Sesuai atau Tidak Sesuai dengan isi bacaan!',
        statements: [
          {
            text: 'Jumlah buku yang dipinjam pada bulan Maret lebih banyak daripada bulan Januari.',
            answer: true,
          },
          {
            text: 'Peminjaman buku mengalami penurunan pada bulan Februari.',
            answer: false,
          },
          {
            text: 'Pembaruan pojok baca ikut mendorong minat pinjam buku siswa.',
            answer: true,
          },
        ],
      },
      {
        id: 'lit-5',
        type: 'single',
        prompt: 'Manakah kalimat berikut yang menggunakan ejaan huruf kapital dan tanda baca yang benar?',
        options: [
          'ibu pergi ke pasar ponorogo pada hari minggu.',
          'Ibu pergi ke Pasar Ponorogo pada hari Minggu.',
          'Ibu pergi ke pasar Ponorogo pada Hari minggu.',
          'ibu Pergi ke pasar ponorogo pada hari Minggu.',
        ],
        correctIndex: 1,
      },
      {
        id: 'lit-6',
        type: 'single',
        prompt: 'Sinonim dari kata "tekun" dalam kalimat "Siti belajar dengan tekun menjelang ujian" adalah...',
        options: [
          'Giat dan bersungguh-sungguh',
          'Cepat dan tergesa-gesa',
          'Santai dan jarang membaca',
          'Ragu-ragu dalam menjawab',
        ],
        correctIndex: 0,
      },
    ],
  },
  {
    id: 'tka-numerasi-k6',
    title: 'TKA Numerasi Matematika — Paket A',
    subject: 'Matematika',
    grade: 'Kelas 6',
    durationMinutes: 60,
    token: 'NGN6NUM',
    isActive: true,
    showResultToStudent: true,
    description: 'Menguji operasi bilangan, pecahan, bangun datar/ruang dengan soal Pilgan Tunggal, Kompleks, Benar/Salah, dan Sesuai/Tidak Sesuai.',
    updatedAt: '2026-11-20T08:00:00.000Z',
    questions: [
      {
        id: 'num-1',
        type: 'single',
        prompt: 'Hasil dari 2.450 - 785 + 340 adalah...',
        options: ['1.905', '2.005', '2.105', '1.995'],
        correctIndex: 1,
      },
      {
        id: 'num-2',
        type: 'complex',
        stimulus:
          'Koperasi SDN 2 Nguneng memiliki persediaan 12 kotak pensil. Setiap kotak berisi 15 buah pensil. Semua pensil tersebut dibagikan sama banyak kepada 30 siswa.',
        prompt: 'Pilihlah dua pernyataan yang bernilai benar dari informasi di atas!',
        options: [
          'Jumlah seluruh pensil yang tersedia adalah 180 buah',
          'Setiap siswa menerima 5 pensil',
          'Setiap siswa menerima 6 pensil',
          'Jika dibagi ke 15 siswa, setiap siswa menerima 10 pensil',
        ],
        correctIndices: [0, 2],
      },
      {
        id: 'num-3',
        type: 'true_false',
        stimulus:
          'Sebuah taman sekolah berbentuk persegi panjang memiliki panjang 18 meter dan lebar 12 meter.',
        prompt: 'Tentukan Benar atau Salah untuk setiap pernyataan tentang ukuran taman tersebut!',
        statements: [
          {
            text: 'Keliling taman tersebut adalah 60 meter.',
            answer: true,
          },
          {
            text: 'Luas taman tersebut adalah 200 meter persegi.',
            answer: false,
          },
          {
            text: 'Selisih panjang dan lebar taman adalah 6 meter.',
            answer: true,
          },
        ],
      },
      {
        id: 'num-4',
        type: 'match_agree',
        stimulus: 'Data nilai ulangan harian Matematika 5 siswa adalah: 80, 90, 75, 85, dan 70.',
        prompt: 'Tentukan Sesuai atau Tidak Sesuai untuk pernyataan berikut!',
        statements: [
          {
            text: 'Rata-rata (mean) nilai kelima siswa tersebut adalah 80.',
            answer: true,
          },
          {
            text: 'Nilai tertinggi yang diperoleh siswa adalah 85.',
            answer: false,
          },
          {
            text: 'Jumlah seluruh nilai kelima siswa adalah 400.',
            answer: true,
          },
        ],
      },
      {
        id: 'num-5',
        type: 'single',
        prompt: 'FPB (Faktor Persekutuan Terbesar) dari bilangan 24 dan 36 adalah...',
        options: ['6', '8', '12', '72'],
        correctIndex: 2,
      },
    ],
  },
  {
    id: 'tka-ipas-k6',
    title: 'TKA IPAS Terpadu — Paket A',
    subject: 'IPAS',
    grade: 'Kelas 6',
    durationMinutes: 45,
    token: 'NGN6IPA',
    isActive: true,
    showResultToStudent: true,
    description: 'Evaluasi IPAS mengenai ekosistem, energi, tata surya, serta keragaman budaya Indonesia.',
    updatedAt: '2026-11-20T08:00:00.000Z',
    questions: [
      {
        id: 'ipa-1',
        type: 'single',
        prompt: 'Pada rantai makanan di sawah: Padi -> Belalang -> Katak -> Ular. Jika populasi katak menurun drastis, dampak yang paling mungkin terjadi adalah...',
        options: [
          'Populasi belalang meningkat dan populasi ular menurun',
          'Populasi padi meningkat pesat',
          'Populasi belalang ikut punah seketika',
          'Populasi ular bertambah dua kali lipat',
        ],
        correctIndex: 0,
      },
      {
        id: 'ipa-2',
        type: 'true_false',
        prompt: 'Tentukan Benar atau Salah untuk pernyataan tentang sumber energi dan perubahan wujud berikut!',
        statements: [
          {
            text: 'Panel surya mengubah energi cahaya matahari menjadi energi listrik.',
            answer: true,
          },
          {
            text: 'Perubahan wujud dari gas menjadi cair disebut menguap.',
            answer: false,
          },
          {
            text: 'Rotasi bumi pada porosnya menyebabkan terjadinya siang dan malam.',
            answer: true,
          },
        ],
      },
      {
        id: 'ipa-3',
        type: 'match_agree',
        prompt: 'Tentukan Sesuai atau Tidak Sesuai untuk pernyataan berikut tentang tata surya dan tumbuhan!',
        statements: [
          {
            text: 'Planet Saturnus memiliki cincin yang tersusun dari es dan debu.',
            answer: true,
          },
          {
            text: 'Bagian tumbuhan yang menyerap air dan mineral dari tanah adalah daun.',
            answer: false,
          },
        ],
      },
    ],
  },
];
