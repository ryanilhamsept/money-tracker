// Tes jatah per akun: `node src/utils/budgetPerAccount.test.mjs`
import { jatahPerAkun, spendBulananRealisasi } from "./budgetPerAccount.js";

let lolos = 0, gagal = 0;
const check = (nama, dapat, harap) => {
  const ok = JSON.stringify(dapat) === JSON.stringify(harap);
  ok ? lolos++ : gagal++;
  console.log(`  ${ok ? "OK " : "GAGAL"}  ${nama}${ok ? "" : `\n        dapat ${JSON.stringify(dapat)}\n        mau   ${JSON.stringify(harap)}`}`);
};

const akun = [
  { id: "a1", name: "BCA", type: "Bank", monthlyBudget: 1500000 },
  { id: "a2", name: "BLU BCA", type: "Bank", monthlyBudget: 2000000 },
  { id: "a3", name: "BNI", type: "Bank", monthlyBudget: 500000 },
  { id: "a4", name: "Mandiri", type: "Bank", monthlyBudget: 0 },
];
const BULAN = "2026-12";
const HARI = "2026-12-20";
const tx = (o) => ({
  type: "expense", danaDipakai: "Spend Bulanan", date: "2026-12-05",
  amount: 0, source: "BCA", title: "Belanja", ...o,
});
const cari = (h, nama) => h.rincian.find((r) => r.account.name === nama);

console.log("pembagian dasar");
{
  const h = jatahPerAkun(akun, [
    tx({ source: "BCA", amount: 320000 }),
    tx({ source: "BLU BCA", amount: 980000 }),
    tx({ source: "BNI", amount: 10000 }),
  ], BULAN, HARI);
  check("tiap akun dapat kepakainya sendiri",
    ["BCA", "BLU BCA", "BNI"].map((n) => cari(h, n).kepakai), [320000, 980000, 10000]);
  check("sisa = jatah - kepakai",
    ["BCA", "BLU BCA", "BNI"].map((n) => cari(h, n).sisa), [1180000, 1020000, 490000]);
  check("total jatah dijumlah", h.totalJatah, 4000000);
  check("total kepakai dijumlah", h.totalKepakai, 1310000);
  check("total sisa", h.totalSisa, 2690000);
  // Mandiri jatahnya 0 dan tidak dipakai -> tidak perlu muncul.
  check("akun tanpa jatah dan tanpa belanja disembunyikan",
    Boolean(cari(h, "Mandiri")), false);
  check("diurutkan dari yang paling banyak kepakai",
    h.rincian.map((r) => r.account.name), ["BLU BCA", "BCA", "BNI"]);
}

console.log("penanda");
{
  const h = jatahPerAkun(akun, [
    tx({ source: "BCA", amount: 1600000 }),      // lewat jatah
    tx({ source: "BLU BCA", amount: 1800000 }),  // 90%, mepet
    tx({ source: "BNI", amount: 10000 }),        // santai
  ], BULAN, HARI);
  check("yang lewat ditandai lewat", cari(h, "BCA").lewat, true);
  check("yang lewat tidak ikut ditandai mepet", cari(h, "BCA").mepet, false);
  check("sisa boleh minus", cari(h, "BCA").sisa, -100000);
  check("persen dipotong di 100", cari(h, "BCA").persen, 100);
  check("90 persen ditandai mepet", cari(h, "BLU BCA").mepet, true);
  check("yang mepet belum lewat", cari(h, "BLU BCA").lewat, false);
  check("2 persen tidak ditandai apa-apa",
    [cari(h, "BNI").lewat, cari(h, "BNI").mepet], [false, false]);
}

console.log("akun tanpa jatah tapi dipakai");
{
  // Akunnya tidak digambar sebagai baris sendiri -- barisnya dulu bernilai
  // minus dengan catatan "tidak dianggarkan", dan minus itu terbaca seperti
  // jatah jebol padahal jatahnya memang tidak pernah ada.
  //
  // Tapi uangnya TIDAK BOLEH hilang: dia pindah ke ember "tanpa jatah",
  // supaya jumlah per akun tetap bisa dicocokkan dengan totalnya.
  const h = jatahPerAkun(akun, [tx({ source: "Mandiri", amount: 150000 })], BULAN, HARI);
  check("barisnya tidak digambar", Boolean(cari(h, "Mandiri")), false);
  check("uangnya pindah ke ember tanpa jatah", h.tanpaAkun, 150000);
  check("jumlah transaksinya ikut pindah", h.barisTanpaAkun, 1);
  check("total kepakai tetap utuh", h.totalKepakai, 150000);
  check("tidak ada baris yang jatahnya nol",
    h.rincian.every((r) => r.jatah > 0), true);
  check("rincian + ember = total",
    h.rincian.reduce((s, r) => s + r.kepakai, 0) + h.tanpaAkun, h.totalKepakai);
}

console.log("sumber yang tidak cocok akun mana pun");
{
  const h = jatahPerAkun(akun, [
    tx({ source: "BCA", amount: 100000 }),
    tx({ source: "Dompet Tunai", amount: 75000 }),
  ], BULAN, HARI);
  check("masuk ember tanpa akun", h.tanpaAkun, 75000);
  check("barisnya dihitung", h.barisTanpaAkun, 1);
  // Kalau ini tidak dijumlahkan, rincian per akun tidak akan pernah sama
  // dengan totalnya dan orang mencari selisih yang tidak ada petunjuknya.
  check("tetap masuk total kepakai", h.totalKepakai, 175000);
  check("dan tidak nyasar ke akun mana pun",
    h.rincian.reduce((s, r) => s + r.kepakai, 0), 100000);
}

console.log("yang TIDAK dihitung belanja");
{
  const h = jatahPerAkun(akun, [
    tx({ source: "BCA", amount: 100000 }),
    tx({ source: "BCA", amount: 50000, type: "income" }),
    tx({ source: "BCA", amount: 50000, title: "Pindah dari Mandiri" }),
    tx({ source: "BCA", amount: 50000, title: "Bayar CC BCA" }),
    tx({ source: "BCA", amount: 50000, title: "Koreksi saldo BCA 2026-12-05" }),
    tx({ source: "BCA", amount: 50000, category: "Pembayaran CC" }),
    tx({ source: "BCA", amount: 50000, danaDipakai: "Spend CC" }),
    tx({ source: "BCA", amount: 50000, date: "2026-11-30" }),
    // Bertanggal depan dan belum dibayar: belum memotong jatah.
    tx({ source: "BCA", amount: 50000, date: "2026-12-28" }),
  ], BULAN, HARI);
  check("cuma belanja sungguhan yang dihitung", cari(h, "BCA").kepakai, 100000);
  check("barisnya satu", cari(h, "BCA").baris, 1);
}

console.log("tanggal depan yang sudah dibayar tetap dihitung");
{
  const h = jatahPerAkun(akun, [
    tx({ source: "BCA", amount: 70000, date: "2026-12-28", paidAt: "2026-12-19" }),
  ], BULAN, HARI);
  check("paidAt mengalahkan tanggal depan", cari(h, "BCA").kepakai, 70000);
}

console.log("pencocokan sumber ke akun");
{
  const h = jatahPerAkun(akun, [
    tx({ source: "blu", amount: 25000 }),
    tx({ source: "bca", amount: 35000 }),
  ], BULAN, HARI);
  check("huruf kecil 'blu' ketemu BLU BCA", cari(h, "BLU BCA").kepakai, 25000);
  check("huruf kecil 'bca' ketemu BCA", cari(h, "BCA").kepakai, 35000);
}

console.log("tahan isian kosong");
{
  const kosong = jatahPerAkun([], [], BULAN, HARI);
  check("tanpa akun tidak error", kosong.rincian, []);
  check("adaJatah mati", kosong.adaJatah, false);
  check("total nol", [kosong.totalJatah, kosong.totalKepakai], [0, 0]);
  check("tanpa argumen sama sekali tidak error",
    jatahPerAkun().rincian, []);
  check("adaJatah hidup begitu ada jatah",
    jatahPerAkun(akun, [], BULAN, HARI).adaJatah, true);
  check("jatah bukan angka dianggap nol",
    jatahPerAkun([{ id: "x", name: "X", monthlyBudget: null }],
      [tx({ source: "X", amount: 1 })], BULAN, HARI).totalJatah, 0);
}

console.log("realisasi konsisten dengan report.js");
{
  const daftar = [
    tx({ source: "BCA", amount: 100000 }),
    tx({ source: "BNI", amount: 200000 }),
    tx({ source: "BCA", amount: 300000, date: "2026-12-28" }),
  ];
  const h = jatahPerAkun(akun, daftar, BULAN, HARI);
  check("jumlah baris realisasi cocok",
    spendBulananRealisasi(daftar, BULAN, HARI).length, 2);
  check("totalnya cocok dengan rincian", h.totalKepakai, 300000);
}

console.log(`\n${lolos} lolos, ${gagal} gagal`);
process.exit(gagal ? 1 : 0);
