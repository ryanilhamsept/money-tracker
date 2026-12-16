// Dicerminkan di src/utils/balanceReconcile.js di app web -- hitungannya cuma
// ada satu dan ditaruh di sini.
//
// Saldo di app selalu bisa melenceng dari saldo asli di bank, dan sebagian
// penyebabnya TIDAK bisa diperbaiki dengan parser sebagus apa pun: bank tidak
// mengirim email untuk cashback dan nota koreksi, dan gesek kartu di mesin
// EDC tidak menghasilkan notifikasi sama sekali. Jadi satu-satunya obatnya
// dicocokkan berkala.
//
// Fungsi ini menerjemahkan "saldo asli sekian" jadi satu baris transaksi yang
// menutup selisihnya. Sengaja lewat transaksi, bukan menimpa angka saldo
// langsung: saldo yang diubah diam-diam tidak meninggalkan jejak, sedangkan
// baris transaksi bisa dilihat, diubah namanya kalau nanti ketahuan koreksinya
// apa, dan dihapus kalau salah.

import { balanceCorrectionTitle } from "./report.js";

export const buildBalanceCorrection = ({
  account,
  saldoAsli,
  date,
  time = "",
  category = "Account Transfer",
}) => {
  if (!account) return null;

  const sekarang = Number(account.startingBalance) || 0;

  // Kolom kosong HARUS ditolak di sini. Number("") itu 0, bukan NaN -- tanpa
  // penjagaan ini, menekan simpan dengan kolom kosong berarti "saldo aslinya
  // nol" dan app bikin baris pengeluaran sebesar seluruh saldo rekeningnya.
  const mentah = String(saldoAsli === null || saldoAsli === undefined ? "" : saldoAsli).trim();
  if (!mentah) return null;

  const target = Number(mentah.replace(",", "."));
  if (!Number.isFinite(target)) return null;

  // Kartu kredit menyimpan saldo sebagai UTANG: angkanya naik waktu dipakai.
  // Jadi arah koreksinya kebalikan dari rekening biasa.
  const kartu = String(account.type || "").trim().toLowerCase() === "kartu kredit";
  const selisih = Math.round(target - sekarang);
  if (selisih === 0) return null;

  const naik = selisih > 0;
  return {
    title: balanceCorrectionTitle(account.name, date),
    date,
    time,
    amount: Math.abs(selisih),
    category,
    source: account.name,
    danaDipakai: kartu ? "Spend CC" : "",
    // Rekening biasa: saldo naik = pemasukan. Kartu: utang naik = belanja.
    type: kartu ? (naik ? "expense" : "income") : naik ? "income" : "expense",
    selisih,
  };
};
