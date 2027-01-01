// Jatah bulanan per akun.
//
// Budget Manual yang cuma satu angka global tidak cukup begitu jatahnya
// dibagi ke beberapa rekening: "sisa 1.237.337" tidak memberi tahu rekening
// MANA yang sudah mau jebol, dan itu justru satu-satunya hal yang perlu
// diketahui sebelum belanja berikutnya.
//
// Cermin dari src/utils/budgetPerAccount.js (web). Hitungannya cuma ada satu;
// kalau yang ini berubah sendiri, web dan mobile diam-diam beda jawaban.

import { isExpense, monthOf } from "./report.js";
import { findAccountForSource } from "./accountBalance.js";

// Aturan "terpakai" HARUS sama persis dengan spendBulananTerpakai() di
// report.js. Dua definisi yang beda sedikit bikin kartu bersebelahan
// menampilkan angka berbeda untuk hal yang sama -- itu bug yang sudah
// pernah terjadi di app ini.
export const spendBulananRealisasi = (transactions = [], bulan = "", todayStr = "") =>
  transactions.filter(
    (t) =>
      isExpense(t) &&
      t.danaDipakai === "Spend Bulanan" &&
      monthOf(t && t.date) === bulan &&
      (t.paidAt || String((t && t.date) || "").slice(0, 10) <= todayStr)
  );

export const jatahPerAkun = (
  accounts = [],
  transactions = [],
  bulan = "",
  todayStr = ""
) => {
  const pakai = spendBulananRealisasi(transactions, bulan, todayStr);

  const perId = new Map();
  accounts.forEach((a) => {
    perId.set(a.id, {
      account: a,
      jatah: Number(a.monthlyBudget) || 0,
      kepakai: 0,
      baris: 0,
    });
  });

  // Belanja yang tidak punya jatah: sumbernya tidak cocok akun mana pun, ATAU
  // akunnya ada tapi jatah bulanannya belum diisi.
  //
  // Akun tanpa jatah dulu tetap ditampilkan sebagai barisnya sendiri. Hasilnya
  // baris bernilai minus dengan catatan "akun ini tidak dianggarkan" -- ramai,
  // dan angka minusnya terbaca seperti jatah yang jebol padahal jatahnya
  // memang tidak pernah ada. Sekarang barisnya tidak digambar, tapi uangnya
  // pindah ke ember ini, bukan hilang: tanpa itu jumlah per akun tidak akan
  // pernah sama dengan totalnya, dan selisihnya tidak ada petunjuk sebabnya.
  let tanpaAkun = 0;
  let barisTanpaAkun = 0;

  pakai.forEach((t) => {
    const akun = findAccountForSource(accounts, t.source);
    const nilai = Number(t.amount) || 0;
    const baris = akun ? perId.get(akun.id) : null;
    if (baris) {
      baris.kepakai += nilai;
      baris.baris += 1;
    } else {
      tanpaAkun += nilai;
      barisTanpaAkun += 1;
    }
  });

  // Akun tanpa jatah yang ternyata dipakai belanja: uangnya dipindahkan ke
  // ember "tanpa jatah" supaya totalnya tetap utuh, lalu barisnya dibuang.
  perId.forEach((r) => {
    if (r.jatah <= 0 && r.kepakai > 0) {
      tanpaAkun += r.kepakai;
      barisTanpaAkun += r.baris;
    }
  });

  const rincian = [...perId.values()]
    .filter((r) => r.jatah > 0)
    .map((r) => {
      const sisa = r.jatah - r.kepakai;
      return {
        ...r,
        sisa,
        // Tanpa jatah, persennya tidak terdefinisi -- bukan nol, dan bukan
        // seratus. null supaya UI bisa memilih tidak menggambar apa pun.
        persen: r.jatah > 0 ? Math.min(100, (r.kepakai / r.jatah) * 100) : null,
        lewat: r.jatah > 0 && r.kepakai > r.jatah,
        // Mau habis: di atas 85% tapi belum lewat.
        mepet: r.jatah > 0 && r.kepakai <= r.jatah && r.kepakai / r.jatah >= 0.85,
      };
    })
    .sort((a, b) => b.kepakai - a.kepakai);

  const totalJatah = rincian.reduce((s, r) => s + r.jatah, 0);
  const totalKepakai = rincian.reduce((s, r) => s + r.kepakai, 0) + tanpaAkun;

  return {
    rincian,
    tanpaAkun,
    barisTanpaAkun,
    totalJatah,
    totalKepakai,
    totalSisa: totalJatah - totalKepakai,
    // Dipakai UI untuk memutuskan menampilkan rincian atau tidak: selama
    // belum ada satu pun jatah diisi, rincian per akun cuma bikin ramai.
    adaJatah: totalJatah > 0,
  };
};
