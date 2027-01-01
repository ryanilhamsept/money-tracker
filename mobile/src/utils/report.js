// Mirror dari src/utils/report.js di app web -- angka laporan di dua app
// wajib sama persis, jadi hitungannya cuma ada satu dan ditaruh di sini.
//
// File ini sengaja murni: tanpa import, tanpa React, tanpa akses jaringan,
// dan daftar kategori/sumber dana dioper dari luar. Jadi isinya bisa sama
// baris per baris di web dan mobile, dan bisa diuji tanpa menjalankan app.

// Label buat transaksi yang kolomnya memang kosong. Bukan kategori, cuma
// cara menyebut "tidak diisi" tanpa menampilkan baris tanpa nama.
export const TANPA_ISI = "(Tanpa isi)";
// Bayar tagihan kartu kredit BUKAN pengeluaran baru. Belanjanya sudah
// tercatat satu per satu waktu kartunya dipakai; bayar tagihan cuma
// memindahkan uang dari rekening ke kartu buat melunasi utang yang sudah
// dihitung itu. Kalau ikut dijumlahkan, belanja yang sama kehitung dua kali:
// sekali sebagai belanjanya, sekali lagi sebagai bayarannya.
//
// Penandanya judul berawalan "Bayar CC" -- konvensi yang sama yang dipakai
// src/utils/accountBalance.js (dan importir Gmail yang menulis barisnya),
// yang justru PERLU baris ini supaya saldo rekening dan utang kartunya
// bergerak. Jadi barisnya tetap ada dan tetap mengubah saldo; yang berubah
// cuma: dia tidak lagi dihitung sebagai uang keluar di laporan.
// Satu aturan buat semua: judulnya berawalan "Bayar CC". Berlaku buat yang
// ditulis tangan, yang dari importir Gmail, maupun yang ditulis backend waktu
// tombol "Bayar Tagihan" ditekan.
//
// Kategori "Pembayaran CC" tetap dicek sebagai jaring pengaman. Tombol itu
// dulu nulis judul "CC Payment", yang tidak kena aturan di atas -- tanpa cek
// ini, baris-baris lama bakal kehitung sebagai uang keluar lagi. Type aslinya
// "cc_payment" tidak bisa dipakai: web maupun mobile sama-sama menormalkannya
// jadi "expense" waktu membaca.
export const isCcBillPayment = (t) => {
  if (!t) return false;
  const title = String(t.title || "").trim().toLowerCase();
  if (title.startsWith("bayar cc")) return true;
  return String(t.category || "").trim().toLowerCase() === "pembayaran cc";
};

// Pindah uang antar rekening SENDIRI bukan pemasukan dan bukan pengeluaran.
// Duitnya cuma geser tempat: satu rekening turun, satunya naik. Kalau ikut
// dijumlah, transfer Rp 5 juta dari BCA ke blu bikin "pemasukan bulan ini"
// naik 5 juta padahal tidak ada uang baru yang datang.
//
// Penandanya judul berawalan "Pindah dari" -- konvensi yang sama dipakai
// accountBalance.js, yang justru PERLU baris ini supaya DUA saldonya
// bergerak. Jadi barisnya tetap ada dan tetap mengubah saldo; yang berubah
// cuma: dia tidak dihitung sebagai uang masuk maupun uang keluar.
export const isAccountMove = (t) =>
  String((t && t.title) || "").trim().toLowerCase().startsWith("pindah dari");

// Baris koreksi saldo yang pernah dibuat tombol "Cocokkan" (tombolnya sudah
// dihapus). Baris lamanya masih ada di database, jadi tetap dikecualikan:
// dan saldo asli di aplikasi bank. Isinya transaksi yang memang terjadi tapi
// tidak pernah terbaca -- cashback, nota kredit, gesek EDC. Bank tidak
// mengirim email untuk sebagian hal itu, jadi importir tidak akan pernah
// bisa melihatnya; satu-satunya jalan ya dicocokkan berkala.
//
// Sengaja TIDAK dihitung sebagai uang masuk maupun uang keluar. Isinya
// campuran yang tidak diketahui -- memasukkannya ke "belanja bulan ini"
// berarti menaruh angka yang tidak bisa dijelaskan ke dalam analisis
// belanja. Yang dia perbaiki saldo, dan cuma itu.
//
// Kalau kemudian ketahuan koreksinya sebenarnya apa, tinggal ubah judulnya
// jadi nama aslinya -- begitu awalannya hilang, dia langsung ikut dihitung.
export const isBalanceCorrection = (t) =>
  String((t && t.title) || "").trim().toLowerCase().startsWith("koreksi saldo");

/** Transaksi yang benar-benar uang keluar -- bukan pemasukan, bukan transfer. */
export const isExpense = (t) =>
  !!t && t.type !== "income" && !isCcBillPayment(t) && !isAccountMove(t) &&
  !isBalanceCorrection(t);

/** Pemasukan yang benar-benar uang baru -- bukan pindah antar rekening. */
export const isIncome = (t) =>
  !!t && t.type === "income" && !isAccountMove(t) && !isBalanceCorrection(t);


export const yearOf = (date) => String(date || "").slice(0, 4);
export const monthOf = (date) => String(date || "").slice(0, 7);

export const BULAN = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

/** Tahun yang benar-benar punya pengeluaran, terbaru dulu. */
export const availableYears = (transactions = []) => {
  const years = new Set();
  transactions.forEach((t) => {
    if (isExpense(t) && yearOf(t.date).length === 4) years.add(yearOf(t.date));
  });
  return [...years].sort().reverse();
};

/**
 * Pengeluaran di satu tahun.
 *
 * Aturannya disamakan dengan laporan bulanan: di tahun BERJALAN, angsuran
 * yang tanggalnya masih di depan belum benar-benar keluar duitnya, jadi
 * belum dihitung. Kartunya berjudul "uang yang sudah keluar" -- kalau
 * jadwal bulan depan ikut dijumlahkan, judulnya bohong.
 *
 * Tahun yang sudah lewat semua tanggalnya di belakang, jadi penyaringan itu
 * tidak mengubah apa pun di sana. Tahun yang belum datang justru memang
 * isinya jadwal, jadi ditampilkan apa adanya -- sama seperti bulan depan di
 * laporan bulanan.
 */
export const expensesInYear = (transactions = [], year, todayStr) => {
  const inYear = transactions.filter(
    (t) => isExpense(t) && yearOf(t.date) === String(year)
  );

  if (String(year) !== yearOf(todayStr)) return inYear;
  return inYear.filter((t) => t.paidAt || String(t.date).slice(0, 10) <= todayStr);
};

/** Nilai sebuah kolom, dirapikan jadi satu bentuk baku. */
const valueOf = (row, key) => {
  const raw = row ? row[key] : "";
  return raw === undefined || raw === null ? "" : String(raw).trim();
};

/**
 * Jumlahkan per nilai sebuah kolom, dikelompokkan menurut isi datanya.
 *
 * Yang jadi baris adalah nilai yang BENAR-BENAR ada di transaksi, bukan
 * daftar pilihan di app. Dua versi sebelumnya sama-sama keliru:
 *
 *   - Laporan bulanan memetakan daftar pilihan lalu membuang yang nol,
 *     sehingga nilai yang tidak terdaftar hilang diam-diam dari rincian
 *     walaupun tetap ikut dijumlahkan ke total.
 *   - Laporan tahunan versi pertama mengumpulkan semuanya jadi satu baris
 *     "Tidak Terdaftar". Uangnya memang tidak hilang lagi, tapi beberapa
 *     nilai berbeda tertumpuk jadi satu angka besar tanpa nama -- dan baris
 *     berisi Rp 33 juta tanpa keterangan apa pun justru lebih membingungkan
 *     daripada tidak ditampilkan sama sekali.
 *
 * Sekarang tiap nilai tampil dengan namanya sendiri. `knownValues` tinggal
 * dipakai untuk MENANDAI mana yang di luar daftar pilihan (`unlisted`),
 * bukan untuk menentukan baris mana yang ada.
 */
export const totalsByKey = (expenses = [], key, knownValues = []) => {
  const sums = new Map();

  expenses.forEach((t) => {
    const value = valueOf(t, key);
    sums.set(value, (sums.get(value) || 0) + (Number(t.amount) || 0));
  });

  return [...sums.entries()]
    .filter(([, total]) => total > 0)
    .map(([value, total]) => ({
      value,
      label: value === "" ? TANPA_ISI : value,
      unlisted: !knownValues.includes(value),
      total,
    }))
    .sort((a, b) => b.total - a.total);
};

/**
 * Apakah transaksi ini isi dari baris rincian tersebut?
 *
 * Barisnya sekarang bernilai sama persis dengan isi datanya, jadi tinggal
 * dibandingkan -- lewat valueOf, supaya nilai yang kelebihan spasi di ujung
 * ("BCA ") tetap ketemu barisnya, sama seperti waktu dijumlahkan di atas.
 */
export const belongsTo = (bucket, value) =>
  valueOf({ v: value }, "v") === bucket;

/** Dua belas bulan, lengkap dengan yang kosong, supaya bentuk setahunnya kelihatan. */
export const totalsByMonth = (expenses = [], year) => {
  const sums = new Array(12).fill(0);
  const counts = new Array(12).fill(0);

  expenses.forEach((t) => {
    const index = Number(String(t.date).slice(5, 7)) - 1;
    if (index < 0 || index > 11) return;
    sums[index] += Number(t.amount) || 0;
    counts[index] += 1;
  });

  return sums.map((total, i) => ({
    month: `${year}-${String(i + 1).padStart(2, "0")}`,
    label: BULAN[i],
    total,
    count: counts[i],
  }));
};

/**
 * Seluruh isi laporan tahunan dalam satu panggilan.
 *
 * Persentase dihitung dari total yang sama dengan yang ditampilkan di atas,
 * bukan dari jumlah ulang rinciannya -- jadi angka besar di kartu dan
 * persentase di bawahnya tidak mungkin bercerita beda.
 */
export const yearSummary = (
  transactions = [],
  year,
  { categories = [], fundSources = [], danaDipakaiOptions = [], todayStr = "" } = {}
) => {
  const expenses = expensesInYear(transactions, year, todayStr);
  const total = expenses.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const withPercent = (rows) =>
    rows.map((r) => ({ ...r, percentage: total ? Math.round((r.total / total) * 100) : 0 }));

  const months = totalsByMonth(expenses, year);
  const monthsWithSpending = months.filter((m) => m.total > 0);

  return {
    year: String(year),
    total,
    count: expenses.length,
    byCategory: withPercent(totalsByKey(expenses, "category", categories)),
    bySource: withPercent(totalsByKey(expenses, "source", fundSources)),
    byDana: withPercent(totalsByKey(expenses, "danaDipakai", danaDipakaiOptions)),
    byMonth: months,
    // Rata-rata dibagi bulan yang ADA belanjanya, bukan 12. Tahun berjalan
    // baru sampai November; membaginya dengan 12 bikin rata-ratanya terlihat
    // lebih hemat dari kenyataan.
    monthlyAverage: monthsWithSpending.length
      ? Math.round(total / monthsWithSpending.length)
      : 0,
    busiestMonth: monthsWithSpending.length
      ? monthsWithSpending.reduce((a, b) => (b.total > a.total ? b : a))
      : null,
  };
};

/**
 * Total "uang yang sudah keluar" buat kartu di Home.
 *
 * Batas 2026-01-01 dipertahankan apa adanya: itu awal data yang dipakai
 * kartunya sejak dulu, dan menurunkannya bisa menarik masuk baris lama yang
 * memang sengaja tidak dihitung.
 *
 * Yang ditambahkan cuma satu: angsuran yang tanggalnya masih di depan dan
 * belum dibayar tidak ikut dijumlahkan. Sebelumnya ikut, sehingga kartu yang
 * berjudul "uang yang sudah KELUAR" menghitung uang yang belum keluar -- dan
 * angkanya jadi beda dengan laporan bulanan maupun tahunan, yang dari dulu
 * menyaringnya. Satu kalimat tidak boleh punya dua angka.
 */
// Awal tahun yang sedang berjalan, diambil dari tanggal hari ini.
//
// Dulu batasnya dipatok "2026-01-01". Begitu ganti tahun, kartu "Uang yang
// sudah keluar" jadi menumpuk 2026 + 2027 dalam satu angka -- dan angka
// gabungan seperti itu tidak memberi tahu apa pun tentang tahun yang sedang
// dijalani. Sekarang ikut tahunnya, jadi tiap 1 Januari mulai dari nol lagi.
export const awalTahunBerjalan = (todayStr = "") => {
  const tahun = String(todayStr || "").slice(0, 4);
  return /^\d{4}$/.test(tahun) ? tahun + "-01-01" : "2026-01-01";
};

export const totalSpentSinceStart = (transactions = [], todayStr = "") => {
  const mulai = awalTahunBerjalan(todayStr);
  return transactions
    .filter(
      (t) =>
        isExpense(t) &&
        String(t.date) >= mulai &&
        (t.paidAt || String(t.date).slice(0, 10) <= todayStr)
    )
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
};

// Uang "Spend Bulanan" yang sudah benar-benar keluar bulan ini -- angka yang
// dipotong dari Budget Manual.
//
// Belanja kartu kredit sengaja TIDAK ikut: waktu kartunya digesek uangnya
// belum keluar dari rekening. Yang memotong budget nanti barisnya "Bayar CC"
// waktu tagihannya dibayar. Kalau gesekannya langsung dipotong sekarang,
// belanja yang sama memotong budget dua kali.
//
// Aturan "sudah terjadi" sengaja sama persis dengan totalSpentSinceStart dan
// kartu Pengeluaran: paidAt, atau tanggalnya sudah lewat. Dulu sisa budget
// menjumlahkan SELURUH baris bulan ini termasuk yang tanggalnya masih di
// depan, padahal kartu Pengeluaran di sebelahnya tidak -- dua angka yang
// dipajang bersebelahan jadi memakai definisi yang beda, dan sisa budget
// menyusut lebih dulu karena cicilan yang belum jatuh tempo. Selisihnya tidak
// bisa dicocokkan ke angka mana pun di layar, jadi kelihatannya seperti
// salah hitung.
export const spendBulananTerpakai = (transactions = [], bulan = "", todayStr = "") =>
  transactions
    .filter(
      (t) =>
        isExpense(t) &&
        t.danaDipakai === "Spend Bulanan" &&
        String((t && t.date) || "").slice(0, 7) === bulan &&
        (t.paidAt || String(t.date).slice(0, 10) <= todayStr)
    )
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
