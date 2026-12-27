// Dijalankan juga terhadap salinan web lewat scratchpad.
import { getBillingMonth, getFirstInstallmentMonthOffset, getStatementDay, DEFAULT_STATEMENT_DAY } from "./billingCycle.js";
import { addMonthsToDate } from "./date.js";

let pass = 0, fail = 0;
const check = (nama, dapat, harap) => {
  const ok = JSON.stringify(dapat) === JSON.stringify(harap);
  if (ok) pass++; else fail++;
  console.log((ok ? "  OK   " : "GAGAL  ") + nama + (ok ? "" : `\n         dapat ${JSON.stringify(dapat)}, harap ${JSON.stringify(harap)}`));
};

// Jadwal angsuran seperti yang dibangun app: tanggal belanja digeser dulu
// kalau belanjanya jatuh pada/sesudah tanggal tutup buku.
const jadwal = (tglBelanja, tenor, statementDay, tglTagih) => {
  const hari = parseInt(tglBelanja.split("-")[2], 10);
  const offset = getFirstInstallmentMonthOffset(hari, statementDay, tglTagih);
  const pertama = addMonthsToDate(tglBelanja, offset);
  return Array.from({ length: tenor }, (_, i) => addMonthsToDate(pertama, i));
};

console.log("angsuran pertama ikut tanggal tutup buku kartu");

check("tutup buku 25, kartu tanpa dueDate pakai bawaan", getStatementDay(null), DEFAULT_STATEMENT_DAY);
check("tutup buku dibaca dari kartu", getStatementDay({ dueDate: 28 }), 28);

check("belanja SEBELUM tutup buku ditagih bulan itu juga",
  getFirstInstallmentMonthOffset(24, 25), 0);
check("belanja PERSIS di tanggal tutup buku geser sebulan",
  getFirstInstallmentMonthOffset(25, 25), 1);
check("belanja SESUDAH tutup buku geser sebulan",
  getFirstInstallmentMonthOffset(28, 25), 1);

// Kasus nyata: ERAFONE 28 Nov 2026, cicilan 12 bulan di CC BNI, tanggal tagih
// cicilannya 28. BNI narik angsuran tiap tgl 28, dan tgl 28 Nov belum lewat
// waktu belanja, jadi angsuran ke-1 jatuh NOVEMBER -- bukan Desember.
const erafone = jadwal("2026-11-28", 12, 13, 28);
check("ERAFONE 28 Nov: angsuran ke-1 jatuh November", erafone[0], "2026-11-28");
check("ERAFONE: angsuran ke-2 Desember", erafone[1], "2026-12-28");
check("ERAFONE: angsuran terakhir Oktober 2027", erafone[11], "2027-10-28");
check("ERAFONE: angsuran ke-1 ada di bulan belanjanya",
  erafone.filter((d) => d.startsWith("2026-11")), ["2026-11-28"]);

// Tanggal tagih cicilan menang atas tanggal tutup buku kartu.
check("belanja sebelum tanggal tagih: angsuran ke-1 bulan itu juga",
  getFirstInstallmentMonthOffset(5, 13, 28), 0);
check("belanja PERSIS di tanggal tagih: masih bulan itu juga",
  getFirstInstallmentMonthOffset(28, 13, 28), 0);
check("belanja sesudah tanggal tagih: geser sebulan",
  getFirstInstallmentMonthOffset(29, 13, 28), 1);
check("tanggal tagih kosong: jatuh ke patokan tutup buku",
  getFirstInstallmentMonthOffset(28, 25, ""), 1);
check("tanggal tagih null: jatuh ke patokan tutup buku",
  getFirstInstallmentMonthOffset(20, 25, null), 0);
check("tanggal tagih ngaco (0) diabaikan",
  getFirstInstallmentMonthOffset(28, 25, 0), 1);
check("tanggal tagih ngaco (99) diabaikan",
  getFirstInstallmentMonthOffset(28, 25, 99), 1);

// Belanja sebelum tutup buku tidak boleh ikut digeser.
check("belanja 20 Nov: angsuran ke-1 tetap November",
  jadwal("2026-11-20", 3, 25), ["2026-11-20", "2026-12-20", "2027-01-20"]);

// Tanggal yang tidak ada di bulan berikutnya tidak bikin jadwalnya kacau
// (31 Jan + 1 bulan jatuh ke awal Maret, bukan error).
check("tanggal 31 tetap menghasilkan tanggal valid",
  jadwal("2027-01-31", 2, 25).every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)), true);



// Bulan tagihan: belanja pada/sesudah tutup buku dibayar bulan depan.
check("27 Des di kartu tutup buku 13 ditagih Januari", getBillingMonth("2026-12-27", 13), "2027-01");
check("13 Des (pas tutup buku) sudah geser ke Januari", getBillingMonth("2026-12-13", 13), "2027-01");
check("12 Des masih tagihan Desember", getBillingMonth("2026-12-12", 13), "2026-12");
check("31 Des ditagih Januari", getBillingMonth("2026-12-31", 13), "2027-01");
check("tutup buku 25: 27 Des ditagih Januari", getBillingMonth("2026-12-27", 25), "2027-01");
check("tutup buku 25: 24 Des masih Desember", getBillingMonth("2026-12-24", 25), "2026-12");
check("5 Jan tetap tagihan Januari", getBillingMonth("2026-01-05", 13), "2026-01");
check("31 Jan di kartu tutup buku 31 geser ke Februari", getBillingMonth("2026-01-31", 31), "2026-02");
check("tanggal kosong tidak bikin crash", getBillingMonth("", 13), "");
check("tanggal ngaco tidak bikin crash", getBillingMonth("bukan-tanggal", 13), "");
check("bulan tagihan konsisten dengan offset angsuran",
  getBillingMonth("2026-12-27", 13) === "2027-01" && getFirstInstallmentMonthOffset(27, 13) === 1, true);
console.log(`\n${pass} lolos, ${fail} gagal`);
process.exit(fail ? 1 : 0);
