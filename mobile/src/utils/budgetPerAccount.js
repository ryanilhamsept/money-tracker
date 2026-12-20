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
  // Akun yang jatahnya nol tetap ikut DITAMPILKAN kalau ternyata dipakai
  // belanja. Menyembunyikannya berarti belanja yang tidak dianggarkan hilang
  // dari layar, padahal itu justru yang perlu dilihat.
  accounts.forEach((a) => {
    perId.set(a.id, {
      account: a,
      jatah: Number(a.monthlyBudget) || 0,
      kepakai: 0,
      baris: 0,
    });
  });

  // Belanja yang sumbernya tidak cocok dengan akun mana pun. Tanpa ember ini
  // uangnya lenyap dari rincian, dan jumlah per akun tidak akan pernah sama
  // dengan total -- selisih yang membingungkan tanpa petunjuk sebabnya.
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

  const rincian = [...perId.values()]
    .filter((r) => r.jatah > 0 || r.kepakai > 0)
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
        tanpaJatah: r.jatah <= 0 && r.kepakai > 0,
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
