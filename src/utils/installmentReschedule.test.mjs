// Tes jadwal ulang cicilan: `node mobile/src/utils/installmentReschedule.test.mjs`
import { jadwalUlangCicilan } from "./installmentReschedule.js";

let lolos = 0, gagal = 0;
const cek = (nama, dapat, harap) => {
  const ok = JSON.stringify(dapat) === JSON.stringify(harap);
  if (ok) lolos++; else gagal++;
  console.log((ok ? "  OK   " : "GAGAL  ") + nama);
  if (!ok) console.log("         dapat " + JSON.stringify(dapat) + "\n         mau   " + JSON.stringify(harap));
};

const baris = (n, tgl, nominal) => ({
  id: "id" + n, title: "TELKOMSEL ke " + n, amount: nominal, date: tgl,
  time: "13:35", source: "Credit Card - BNI", danaDipakai: "Spend CC",
  category: "Utilities", paidAt: null,
});

// TELKOMSEL nyata: 3 x 629.000 = 1.887.000
const tiga = [
  baris(1, "2026-12-10", 629000),
  baris(2, "2027-01-10", 629000),
  baris(3, "2027-02-10", 629000),
];

console.log("3 bulan -> 6 bulan");
{
  const h = jadwalUlangCicilan(tiga, 6, "TELKOMSEL");
  cek("3 baris lama diubah", h.ubah.length, 3);
  cek("3 baris baru ditambah", h.tambah.length, 3);
  cek("tidak ada yang dihapus", h.hapus.length, 0);
  cek("per bulan 1.887.000 / 6", h.perBulan, 314500);
  cek("JUMLAH TETAP 1.887.000",
    [...h.ubah.map((x) => x.patch.amount), ...h.tambah.map((x) => x.amount)]
      .reduce((a, b) => a + b, 0), 1887000);
  cek("judulnya berurutan 1..6",
    [...h.ubah.map((x) => x.patch.title), ...h.tambah.map((x) => x.title)],
    ["TELKOMSEL ke 1","TELKOMSEL ke 2","TELKOMSEL ke 3",
     "TELKOMSEL ke 4","TELKOMSEL ke 5","TELKOMSEL ke 6"]);
  cek("tanggalnya maju sebulan-sebulan dari angsuran pertama",
    [...h.ubah.map((x) => x.patch.date), ...h.tambah.map((x) => x.date)],
    ["2026-12-10","2027-01-10","2027-02-10","2027-03-10","2027-04-10","2027-05-10"]);
  cek("baris baru ikut kartu yang sama", h.tambah[0].source, "Credit Card - BNI");
  cek("baris baru ikut dana dipakai yang sama", h.tambah[0].danaDipakai, "Spend CC");
  cek("baris baru belum lunas", h.tambah[0].paidAt, null);
  cek("baris baru tidak bawa id lama", h.tambah[0].id, undefined);
}

console.log("pembagian yang tidak bulat");
{
  // 1.887.000 / 7 = 269.571,43 -- sisanya ditumpuk di angsuran terakhir.
  const h = jadwalUlangCicilan(tiga, 7, "TELKOMSEL");
  const semua = [...h.ubah.map((x) => x.patch.amount), ...h.tambah.map((x) => x.amount)];
  cek("enam angsuran pertama dibulatkan ke bawah", semua.slice(0, 6), Array(6).fill(269571));
  cek("angsuran terakhir menyerap sisanya", semua[6], 1887000 - 269571 * 6);
  cek("JUMLAH TETAP UTUH", semua.reduce((a, b) => a + b, 0), 1887000);
}

console.log("tenor dipersingkat");
{
  const h = jadwalUlangCicilan(tiga, 2, "TELKOMSEL");
  cek("2 baris diubah", h.ubah.length, 2);
  cek("tidak ada yang ditambah", h.tambah.length, 0);
  cek("1 baris dihapus", h.hapus, ["id3"]);
  cek("yang dihapus memang angsuran terakhir", h.hapus[0], tiga[2].id);
  cek("JUMLAH TETAP UTUH",
    h.ubah.reduce((s, x) => s + x.patch.amount, 0), 1887000);
}

console.log("tenor sama, cuma ganti nama");
{
  const h = jadwalUlangCicilan(tiga, 3, "Telkomsel Halo");
  cek("tidak ada yang ditambah/dihapus", [h.tambah.length, h.hapus.length], [0, 0]);
  cek("namanya ikut berubah", h.ubah[0].patch.title, "Telkomsel Halo ke 1");
  cek("nominalnya tidak berubah", h.ubah.map((x) => x.patch.amount), [629000, 629000, 629000]);
}

console.log("urutan masukan acak");
{
  const acak = [tiga[2], tiga[0], tiga[1]];
  const h = jadwalUlangCicilan(acak, 3, "TELKOMSEL");
  cek("tetap diurutkan dari tanggal paling awal",
    h.ubah.map((x) => x.patch.date), ["2026-12-10", "2027-01-10", "2027-02-10"]);
}

console.log("masukan tidak masuk akal");
{
  cek("tenor 0 ditolak", jadwalUlangCicilan(tiga, 0, "X").valid, false);
  cek("tenor minus ditolak", jadwalUlangCicilan(tiga, -3, "X").valid, false);
  cek("daftar kosong ditolak", jadwalUlangCicilan([], 6, "X").valid, false);
  cek("tenor pecahan dibulatkan ke bawah", jadwalUlangCicilan(tiga, 6.9, "X").ubah.length, 3);
}

console.log("ubah transaksi biasa jadi cicilan");
{
  // Satu baris belanja Rp 799.000 tanggal 27 Des, kartu tutup buku 13 -- jadi
  // angsuran pertamanya Januari, bukan Desember. Pemanggil yang menghitung
  // pergeserannya dan menyerahkannya lewat tanggalMulai.
  const satu = [{
    id: "c1", title: "CROCS SMRCN BKS CX1I", amount: 799000, date: "2026-12-27",
    time: "16:27", source: "Credit Card - BCA", danaDipakai: "Spend CC",
    category: "Shopping", paidAt: null,
  }];
  const h = jadwalUlangCicilan(satu, 6, "CROCS SMRCN BKS CX1I", {
    tanggalMulai: "2027-01-27", totalPinjaman: 799000,
  });
  const semua = [...h.ubah.map((x) => x.patch.amount), ...h.tambah.map((x) => x.amount)];

  cek("1 baris diubah, 5 ditambah", [h.ubah.length, h.tambah.length], [1, 5]);
  cek("angsuran ke-1 geser ke Januari", h.ubah[0].patch.date, "2027-01-27");
  cek("angsuran terakhir Juni", h.tambah[4].date, "2027-06-27");
  cek("JUMLAH TETAP 799.000", semua.reduce((a, b) => a + b, 0), 799000);
  cek("sisa pembagian di angsuran terakhir", semua[5], 799000 - 133166 * 5);
  cek("total pinjaman ditulis di angsuran ke-1",
    h.ubah[0].patch.installmentTotalLoan, 799000);
  cek("angsuran lain tidak ikut bawa total pinjaman",
    h.tambah.every((x) => x.installmentTotalLoan === 0), true);
  cek("kartunya tetap sama", h.tambah[0].source, "Credit Card - BCA");
}

console.log("tanpa opsi, perilaku lama tidak berubah");
{
  const h = jadwalUlangCicilan(tiga, 6, "TELKOMSEL");
  cek("tanggal ke-1 tetap tanggal asli", h.ubah[0].patch.date, "2026-12-10");
  cek("installmentTotalLoan tidak disentuh",
    Object.prototype.hasOwnProperty.call(h.ubah[0].patch, "installmentTotalLoan"), false);
}

// Regresi: angsuran baru pernah dikirim membawa kunci `id` bernilai undefined.
// Kunci itu menimpa id yang dibuat pemanggil lewat spread, jadi barisnya sampai
// ke server tanpa id dan ditolak "null value in column id" -- lalu nyangkut
// selamanya di antrean offline sambil tampil seolah sudah tersimpan.
console.log("angsuran baru tidak membawa kunci id");
{
  const h = jadwalUlangCicilan(
    [{ id: "lama-1", date: "2027-01-14", title: "TELKOMSEL ke 1", amount: 314500 }],
    3,
    "TELKOMSEL"
  );
  cek("dua angsuran baru dibuat", h.tambah.length, 2);
  cek("tidak ada kunci id sama sekali",
    h.tambah.every((b) => !Object.prototype.hasOwnProperty.call(b, "id")), true);
  // Bukan cuma soal nilainya undefined: kunci yang ada tetap menimpa lewat spread.
  cek("id pemanggil tidak tertimpa",
    h.tambah.every((b) => ({ id: "dibuat-pemanggil", ...b }).id === "dibuat-pemanggil"), true);
}

// Regresi TELKOMSEL: pinjaman 1.887.000 untuk 6 bulan, tapi cuma 3 angsuran
// yang tercatat. Menjumlahkan barisnya cuma dapat 943.500, dan membaginya 6
// menghasilkan 157.250 -- separuh dari cicilan yang sebenarnya. Total tersimpan
// harus menang atas jumlah baris.
console.log("total tersimpan dipakai, bukan jumlah baris yang ada");
{
  const tigaDariEnam = [
    { id: "t1", date: "2027-01-14", title: "TELKOMSEL ke 1", amount: 314500, installmentTotalLoan: 1887000 },
    { id: "t2", date: "2027-02-14", title: "TELKOMSEL ke 2", amount: 314500 },
    { id: "t3", date: "2027-03-14", title: "TELKOMSEL ke 3", amount: 314500 },
  ];
  const h = jadwalUlangCicilan(tigaDariEnam, 6, "TELKOMSEL", { totalPinjaman: 1887000 });
  cek("total pakai angka tersimpan", h.total, 1887000);
  cek("cicilan bulanannya tidak mengecil", h.perBulan, 314500);
  cek("tiga angsuran baru dibuat", h.tambah.length, 3);
  cek("angsuran lama nominalnya tidak berubah",
    h.ubah.every((u) => u.patch.amount === 314500), true);
  cek("angsuran ke-4 April", h.tambah[0].date, "2027-04-14");
  cek("angsuran ke-6 Juni", h.tambah[2].date, "2027-06-14");
  const semua = h.ubah.map((u) => u.patch.amount).concat(h.tambah.map((t) => t.amount));
  cek("JUMLAH JADI 1.887.000", semua.reduce((a, b) => a + b, 0), 1887000);
}

console.log("tanpa total tersimpan, jumlah baris tetap dipakai");
{
  const h = jadwalUlangCicilan(
    [{ id: "x1", date: "2027-01-14", title: "A ke 1", amount: 300000 },
     { id: "x2", date: "2027-02-14", title: "A ke 2", amount: 300000 }],
    4,
    "A"
  );
  cek("total dari jumlah baris", h.total, 600000);
  cek("dibagi empat", h.perBulan, 150000);
}

console.log(`\n${lolos} lolos, ${gagal} gagal`);
process.exit(gagal ? 1 : 0);
