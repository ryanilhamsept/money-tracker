// Dijalankan juga terhadap salinan web lewat scratchpad.
import { getAccountBalanceDeltas } from "./accountBalance.js";
import { isExpense, isIncome } from "./report.js";

let pass = 0, fail = 0;
const check = (nama, dapat, harap) => {
  const ok = JSON.stringify(dapat) === JSON.stringify(harap);
  if (ok) pass++; else fail++;
  console.log((ok ? "  OK   " : "GAGAL  ") + nama + (ok ? "" : `\n         dapat ${JSON.stringify(dapat)}, harap ${JSON.stringify(harap)}`));
};

const ccBca = { id: "cc", name: "CC BCA", type: "Kartu Kredit", totalLimit: 10000000 };
const bca = { id: "bca", name: "BCA", type: "Bank" };
const akun = [ccBca, bca];

const ringkas = (deltas) =>
  deltas.map((d) => [d.account.name, d.amount]).sort((a, b) => a[0].localeCompare(b[0]));

// source = nama kartunya sendiri (ditulis tombol "Bayar Tagihan")
const dariTombol = {
  id: "x", title: "Bayar CC BCA", category: "Account Transfer",
  source: "CC BCA", danaDipakai: "Spend CC", type: "expense", amount: 1000000,
};
// source = rekening pembayar (ditulis tangan / importir dari email myBCA)
const ditulisTangan = {
  id: "y", title: "Bayar CC BCA", category: "Account Transfer",
  source: "BCA", danaDipakai: "Gajian", type: "expense", amount: 1000000,
};

console.log("bayar tagihan kartu");

check("hapus baris dari tombol: utang kartu balik SEKALI, bukan dua kali",
  ringkas(getAccountBalanceDeltas(akun, dariTombol, null)), [["CC BCA", 1000000]]);

check("hapus baris tulis tangan: rekening balik, utang kartu balik",
  ringkas(getAccountBalanceDeltas(akun, ditulisTangan, null)),
  [["BCA", 1000000], ["CC BCA", 1000000]]);

check("tambah baris tulis tangan: rekening kepotong, utang kartu turun",
  ringkas(getAccountBalanceDeltas(akun, null, ditulisTangan)),
  [["BCA", -1000000], ["CC BCA", -1000000]]);

check("tambah baris dari tombol: utang kartu turun sekali",
  ringkas(getAccountBalanceDeltas(akun, null, dariTombol)), [["CC BCA", -1000000]]);

check("bayar kartu lain tidak menyentuh kartu ini",
  ringkas(getAccountBalanceDeltas(akun, { ...ditulisTangan, title: "Bayar CC BNI" }, null)),
  [["BCA", 1000000]]);

// Belanja kartu biasa tidak ikut berubah.
check("belanja kartu nambah utang",
  ringkas(getAccountBalanceDeltas(akun, null, {
    id: "z", title: "SHOPEE.CO.ID", source: "Credit Card - BCA",
    danaDipakai: "Spend CC", type: "expense", amount: 831820,
  })), [["CC BCA", 831820]]);

// Pindah uang antar rekening sendiri: BCA 1 Des kirim Rp 5 juta ke blu.
// Satu baris, dua akun -- dan bukan pemasukan maupun pengeluaran.
const blu = { id: "blu", name: "Blu", type: "Bank" };
const akunPindah = [bca, blu, ccBca];
const pindah = {
  id: "p", title: "Pindah dari BCA", category: "Account Transfer",
  source: "Blu", danaDipakai: "", type: "income",
  date: "2026-12-01", time: "11:12", amount: 5000000,
};

console.log("\npindah uang antar rekening sendiri");

check("tambah baris: blu naik, BCA turun",
  ringkas(getAccountBalanceDeltas(akunPindah, null, pindah)),
  [["BCA", -5000000], ["Blu", 5000000]]);

check("hapus baris: dua-duanya balik",
  ringkas(getAccountBalanceDeltas(akunPindah, pindah, null)),
  [["BCA", 5000000], ["Blu", -5000000]]);

check("tidak dihitung sebagai pemasukan", isIncome(pindah), false);
check("tidak dihitung sebagai pengeluaran", isExpense(pindah), false);

check("pemasukan dari orang lain tetap dihitung",
  isIncome({ ...pindah, title: "RIZKI FADILAH" }), true);

check("asal tidak ketemu: blu tetap naik, tidak ada efek menggantung",
  ringkas(getAccountBalanceDeltas(akunPindah, null, { ...pindah, title: "Pindah dari Jenius" })),
  [["Blu", 5000000]]);

console.log(`\n${pass} lolos, ${fail} gagal`);
process.exit(fail ? 1 : 0);
