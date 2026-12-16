// Dijalankan juga terhadap salinan web lewat scratchpad.
import { buildBalanceCorrection } from "./balanceReconcile.js";
import { isExpense, isIncome, isBalanceCorrection } from "./report.js";
import { getAccountBalanceDeltas } from "./accountBalance.js";

let pass = 0, fail = 0;
const check = (nama, dapat, harap) => {
  const ok = JSON.stringify(dapat) === JSON.stringify(harap);
  if (ok) pass++; else fail++;
  console.log((ok ? "  OK   " : "GAGAL  ") + nama + (ok ? "" : `\n         dapat ${JSON.stringify(dapat)}, harap ${JSON.stringify(harap)}`));
};

const blu = { id: "blu", name: "Blu", type: "Bank", startingBalance: 1000000 };
const ccBca = { id: "cc", name: "CC BCA", type: "Kartu Kredit", totalLimit: 10000000, startingBalance: 3000000 };
const akun = [blu, ccBca];
const buat = (account, saldoAsli) =>
  buildBalanceCorrection({ account, saldoAsli, date: "2026-12-16" });

console.log("cocokkan saldo");

const kurang = buat(blu, 1050000);
check("rekening biasa, saldo asli lebih besar -> pemasukan",
  [kurang.type, kurang.amount], ["income", 50000]);
check("judulnya memuat nama akun dan tanggal",
  kurang.title, "Koreksi saldo Blu 2026-12-16");

const lebih = buat(blu, 940000);
check("rekening biasa, saldo asli lebih kecil -> pengeluaran",
  [lebih.type, lebih.amount], ["expense", 60000]);

// Kartu kredit menyimpan UTANG, jadi arahnya kebalik.
const utangNaik = buat(ccBca, 3500000);
check("kartu, utang asli lebih besar -> belanja",
  [utangNaik.type, utangNaik.amount, utangNaik.danaDipakai],
  ["expense", 500000, "Spend CC"]);
const utangTurun = buat(ccBca, 2750000);
check("kartu, utang asli lebih kecil -> pemasukan",
  [utangTurun.type, utangTurun.amount], ["income", 250000]);

check("saldo sudah sama -> tidak bikin baris apa pun", buat(blu, 1000000), null);
check("saldo asli bukan angka -> tidak bikin baris", buat(blu, ""), null);
check("tanpa akun -> tidak bikin baris", buat(null, 123), null);

// Inti dari fitur ini: sesudah barisnya ditambahkan, saldo harus PAS.
const terapkan = (account, saldoAsli) => {
  const koreksi = buat(account, saldoAsli);
  const delta = getAccountBalanceDeltas(akun, null, koreksi)
    .filter((d) => d.account.id === account.id)
    .reduce((s, d) => s + d.amount, 0);
  return (Number(account.startingBalance) || 0) + delta;
};
check("rekening biasa: saldo sesudah koreksi pas", terapkan(blu, 1050000), 1050000);
check("rekening biasa: koreksi turun juga pas", terapkan(blu, 940000), 940000);
check("kartu: utang sesudah koreksi pas", terapkan(ccBca, 3500000), 3500000);
check("kartu: koreksi turun juga pas", terapkan(ccBca, 2750000), 2750000);

check("tidak dihitung sebagai pemasukan", isIncome(kurang), false);
check("tidak dihitung sebagai pengeluaran", isExpense(lebih), false);
check("dikenali sebagai baris koreksi", isBalanceCorrection(kurang), true);
check("baris biasa tidak dikira koreksi",
  isBalanceCorrection({ title: "Koreksi Transaksi QRIS TAP" }), false);

console.log(`\n${pass} lolos, ${fail} gagal`);
process.exit(fail ? 1 : 0);
