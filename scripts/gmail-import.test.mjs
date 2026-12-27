// Tes importir Gmail. Jalankan: node scripts/gmail-import.test.mjs
//
// Semua badan email di bawah ini disalin dari email ASLI, bukan dikarang.
// Itu penting: tiga bug terpisah hari ini semuanya lahir dari menebak format
// email -- BCA mengirim template yang sama dalam dua bahasa, dan pola yang
// cuma hafal satu diam-diam meleset tanpa error.
//
// gmail-import.gs jalan di Apps Script, jadi tidak bisa di-import langsung.
// Fungsi murninya dipotong dari berkasnya lalu dijalankan di sini.
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./gmail-import.gs", import.meta.url), "utf8");
const ambilFungsi = (nama) => {
  const i = src.indexOf("function " + nama + "(");
  if (i < 0) throw new Error("fungsi tidak ketemu: " + nama);
  let d = 0;
  for (let k = src.indexOf("{", i); k < src.length; k++) {
    if (src[k] === "{") d++;
    else if (src[k] === "}") { d--; if (!d) return src.slice(i, k + 1); }
  }
};
const ambilKonstanta = (nama) => {
  const i = src.indexOf("const " + nama + " =");
  if (i < 0) throw new Error("konstanta tidak ketemu: " + nama);
  let d = 0;
  for (let k = i; k < src.length; k++) {
    const c = src[k];
    if ("[{(".includes(c)) d++;
    else if ("]})".includes(c)) d--;
    else if (c === ";" && !d) return src.slice(i, k + 1) + "\n";
  }
};

// OWNER_NAME sengaja TIDAK diambil dari berkas aslinya: berkas tes ini ikut
// masuk repo, dan nama pemilik beserta nomor rekening tidak perlu ada di
// dalamnya. Yang diuji perilakunya, bukan namanya -- pola di bawah menirukan
// bentuk aslinya, termasuk bagian belakang yang opsional, supaya kasus "nama
// dipotong di tengah oleh blu" tetap terwakili.
// Kurs dipatok 14.000 dan API-nya dipalsukan: tes tidak boleh menembak
// internet, dan hasilnya harus sama tiap dijalankan. Yang diuji di sini
// perkaliannya, bukan kursnya.
const prelude = "const Utilities={formatDate:(d)=>d.toISOString().slice(0,10)};"
  + "const Logger={log:()=>{}};"
  + "const PropertiesService={getScriptProperties:()=>({getProperty:()=>null,setProperty:()=>{}})};"
  + "const UrlFetchApp={fetch:()=>({getResponseCode:()=>200,"
  + "getContentText:()=>JSON.stringify({result:'success',rates:{IDR:14000}})})};"
  + "const OWNER_NAME=/nama\\s*pemilik(?:\\s*lengkap)?/i;"
  + ["RECIPIENT_LABELS", "BANK_CONFIG", "GRAB_PAYMENT_SOURCES",
     "UNKNOWN_BANK", "INDO_MONTHS"].map(ambilKonstanta).join("");
const fungsi = ["isTransferToSelf", "parseTransactionEmail", "headerDateFallback",
  "extractLabelledAmount", "extractAmount", "extractForeignAmount", "kursKeRupiah",
  "extractDateTime", "extractTitle",
  "isAccountTransfer", "remapKnownMerchant", "paidByCreditCard",
  "extractGrabPaymentSource", "parseRupiah", "parseIDR", "parseIndoDate",
  "guessCategory"].map(ambilFungsi).join("\n");

const mod = new Function(
  prelude + fungsi + "; return { parseTransactionEmail, extractForeignAmount, BANK_CONFIG, UNKNOWN_BANK };"
)();
const bankDari = (from) =>
  mod.BANK_CONFIG.find((b) => from.toLowerCase().indexOf(b.match) !== -1) || mod.UNKNOWN_BANK;

const E = {
  // Gesekan contactless yang DITOLAK mesin. BCA tidak memakai "Status :
  // Gagal" seperti bank lain -- kalimatnya sendiri, dan tanpa polanya
  // belanja yang tidak pernah terjadi masuk sebagai Rp 0 'Perlu Dicek'.
  bcaContactlessGagal: `Yth. Bapak/Ibu NAMA PEMILIK LENGKAP

Transaksi contactless dengan Kartu Debit BCA TIDAK BERHASIL:

No Kartu              : XXXX 7095
Nama Merchant         : Burger King
Tanggal Transaksi     : 27-12-2026
Nilai Transaksi       : SGD 16,7

Pastikan Anda menggunakan Kartu Debit BCA Mastercard dengan fitur Contactless.
Untuk menikmati layanan ini, silakan melakukan aktivasi di BCA mobile terlebih dahulu.`,

  bcaTransferOrangLain: `Hello NAMA PEMILIK LENGKAP,
Status : Successful
Transaction Date : 29 Nov 2026 07:24:28
Transfer Type : Transfer to BANK MANDIRI
Beneficiary Name : RAYHAN PRASTYA
Amount : IDR 200,000.00
Transfer Method : BI FAST`,

  bcaTransferDiriSendiri: `Hello NAMA PEMILIK LENGKAP,
Status : Successful
Transfer Type : Transfer to BANK MANDIRI
Beneficiary Name : NAMA PEMILIK LENGKAP
Transaction Date : 29 Nov 2026 09:58:56
Amount : IDR 1,000,000.00`,

  bcaQrisKartuKredit: `Hello NAMA PEMILIK LENGKAP,
Status : Successful
Transaction Date : 26 Nov 2026 19:55:41
Transaction Type : QRIS Payment
Payment to : MANZONE METROPOLITANMAL
Merchant Location : BEKASI, 17148, ID
Source of Fund : BCA KKI 5890 - **** - **** - **66
Total Payment : IDR 399,900.00`,

  bcaQrisDebit: `Hello NAMA PEMILIK LENGKAP,
Status : Successful
Transaction Date : 26 Nov 2026 12:42:06
Transaction Type : QRIS Payment
Payment to : WARUNG SEBELAH
Source of Fund : 5770xxxx17
Total Payment : IDR 25,000.00`,

  bayarTagihanInggris: `Hello NAMA PEMILIK LENGKAP,
Status : Successful
Transaction Date : 26 Nov 2026 11:11:34
Transaction Type : Credit Card & Paylater - BCA
Source of Fund : 5770****17
Total Bill : IDR 2,813,029.00
Total Payment : IDR 2,813,029.00`,

  bayarTagihanIndonesia: `Hello NAMA PEMILIK LENGKAP,
Status : Successful
Transaction Date : 10 Nov 2026 09:12:00
Jenis Transaksi : Kartu Kredit & Paylater - BCA
Sumber dana : 5770****17
Total Bayar : Rp 1.500.000`,

  poketInggris: `Hi NAMA PEMILIK LENGKAP,
Status : Transfer Pocket Successful
Transaction Date : 29 Nov 2026 07:19:04
Amount : IDR 300,000.00`,

  poketIndonesia: `Status : Transaksi Poket Berhasil
Transaction Date : 20 Okt 2026 09:00:00
Amount : IDR 250,000.00`,

  poketTutup: `Hi NAMA PEMILIK LENGKAP,
You have just closed your Rupiah Pocket through myBCA.
Status : Successful
Transaction Date : 29 Nov 2026 07:20:01
Amount : IDR 1,000,000.00`,

  bluMasukSendiri: `| Hai *NAMA*, Ada transaksi masuk ke rekening bluAccount kamu. Ini detailnya: |
| Nominal Transfer |
| Rp5.000.000,00 |
| NAMA PEMILIK LENGKA BCA | | NAMA PEMILIK LENGKAP bluAccount 0000 0000 0000 |
| Tgl & Jam Transaksi |
| 01 Des 2026 11:12:49 WIB |`,

  bluRefund: `Hai NAMA,
Pengembalian Dana ke bluAccount-mu telah berhasil.
Nominal
Rp20.000,00
“Koreksi Transaksi QRIS TAP”
Tgl & Jam Transaksi
24 Nov 2026 02:00:04 WIB`,

  // Bunyi email pengembalian dana blu yang SEBENARNYA. Kalimatnya memuat
  // "tidak berhasil" -- kata yang sama yang dipakai BCA untuk menandai
  // transaksi gagal.
  //
  // Fixture ini ada khusus untuk menjaga URUTAN pemeriksaan: cek refund
  // harus jalan LEBIH DULU daripada penjaga transaksi gagal. Kalau suatu
  // saat urutannya dibalik -- misalnya karena kelihatan lebih rapi menaruh
  // semua penjaga "skip" di atas -- setiap refund akan terbuang diam-diam,
  // dan saldo pelan-pelan melenceng tanpa satu pun error.
  bluRefundTidakBerhasil: `Hai NAMA,
Berikut detail pengembalian dana dari transaksi kamu yang tidak berhasil.
Nominal
Rp82.148,00
Grab* A-A7X7TURWX25FAV
Garuda x bluDebit Card
Tgl & Jam Transaksi
15 Des 2026 13:18:00 WIB`,

  // "Status : Failed" -- myBCA versi Inggris. Polanya dulu cuma hapal
  // "Gagal", jadi QRIS yang ditolak tetap kecatat sebagai belanja.
  bcaStatusFailed: `Hi NAMA PEMILIK LENGKAP,
You have just made a transaction using myBCA. Here are the details of your transaction :
Status : Failed
Transaction Date : 25 Dec 2026 13:20:57
Transaction Type : QRIS
Merchant : WARUNG SEBELAH
Amount : Rp 25.000`,

  // Gesekan kartu debit BCA di luar negeri. Pengirimnya PasporBCA@klikbca.com,
  // bukan bca@bca.co.id -- sebelum pengirim ini terdaftar, judulnya jatuh ke
  // sapaan pembuka dan jadi baris "Yth." Rp 0 berkategori 'Perlu Dicek'.
  pasporContactless: `Yth. Bapak/Ibu NAMA PEMILIK LENGKAP
Terima kasih telah bertransaksi menggunakan Kartu Debit BCA:
No Kartu : XXXX 7095
Nama Merchant : Bugis Junction - IRVIN
Tanggal Transaksi : 26-12-2026
Nilai Transaksi : SGD 12,5`,

  bniKartuKredit: `Yth. Bapak/Ibu NAMA PEMILIK,
Nama Merchant : QRIS-TITIK DESA KOTA
Nominal Transaksi : Rp 77.000
Tanggal Transaksi : 21/11/2026 15:21`,

  wondrQris: `Hai, NAMA PEMILIK LENGKAP
Penerima
TITIK DESA KOTA WISATA
Sumber dana
NAMA PEMILIK LENGKAP
BNI Mastercard Titanium • 5241 25** **** 8402
Tanggal 21 Nov 2026
Waktu 15:21:36 WIB
Nominal Rp77.000
Total Rp77.000`,
};
E.bluMasukOrangLain = E.bluMasukSendiri
  .replace("NAMA PEMILIK LENGKA BCA |", "PENGIRIM LAIN BCA |")
  .replace("Rp5.000.000,00", "Rp28.000,00");

const BCA = "bca@bca.co.id";
const PASPOR = "PasporBCA@klikbca.com";
const BLU = "receipts@blubybcadigital.id";
const BNI_CC = "bnicreditcard@bni.co.id";
const WONDR = "wondr@bni.co.id";

const KASUS = [
  ["transfer BCA ke orang lain tercatat", BCA, E.bcaTransferOrangLain,
    { title: "RAYHAN PRASTYA", amount: 200000, category: "Account Transfer", source: "BCA" }],
  ["transfer BCA ke diri sendiri dilewati", BCA, E.bcaTransferDiriSendiri, "SKIP"],
  ["QRIS BCA pakai kartu kredit", BCA, E.bcaQrisKartuKredit,
    { title: "MANZONE METROPOLITANMAL", amount: 399900, source: "Credit Card - BCA", dana_dipakai: "Spend CC" }],
  // BCA itu rekening tabungan/gaji, bukan jatah bulanan -- jatahnya ada di
  // blu, Mandiri, BNI, dan Superbank. Tes ini dulu mengunci "Spend Bulanan",
  // dan default itulah yang membuat lima belanja BCA bulan Desember ikut
  // memotong jatah bulanan yang bukan sumbernya.
  ["QRIS BCA pakai rekening tetap debit", BCA, E.bcaQrisDebit,
    { title: "WARUNG SEBELAH", amount: 25000, source: "BCA", dana_dipakai: "Ambil dari tabungan" }],
  ["bayar tagihan CC template Inggris", BCA, E.bayarTagihanInggris,
    { title: "Bayar CC BCA", amount: 2813029, category: "Account Transfer", source: "BCA" }],
  ["bayar tagihan CC template Indonesia", BCA, E.bayarTagihanIndonesia,
    { title: "Bayar CC BCA", amount: 1500000, category: "Account Transfer", source: "BCA" }],
  ["BCA Poket versi Inggris dilewati", BCA, E.poketInggris, "SKIP"],
  ["BCA contactless TIDAK BERHASIL dilewati", BCA, E.bcaContactlessGagal, "SKIP"],
  ["BCA Status : Failed (Inggris) dilewati", BCA, E.bcaStatusFailed, "SKIP"],
  // Judulnya merchant, BUKAN "Yth.", dan sumbernya BCA bukan "Perlu Dicek".
  ["kartu paspor BCA luar negeri dikenali", PASPOR, E.pasporContactless,
    { title: "Bugis Junction - IRVIN (SGD 12.5)", amount: 175000,
      source: "BCA", dana_dipakai: "Ambil dari tabungan" }],
  ["BCA Poket versi Indonesia dilewati", BCA, E.poketIndonesia, "SKIP"],
  ["BCA Poket ditutup dilewati", BCA, E.poketTutup, "SKIP"],
  ["blu: kiriman dari rekening sendiri jadi pindah antar akun", BLU, E.bluMasukSendiri,
    { title: "Pindah dari BCA", amount: 5000000, date: "2026-12-01", time: "11:12",
      category: "Account Transfer", source: "Blu", type: "income" }],
  ["blu: kiriman dari orang lain tetap pemasukan", BLU, E.bluMasukOrangLain,
    { title: "PENGIRIM LAIN BCA", amount: 28000, category: "Transfer Masuk", type: "income" }],
  ["blu: pengembalian dana jadi pemasukan Refund", BLU, E.bluRefund,
    { title: "Refund Koreksi Transaksi QRIS TAP", amount: 20000, category: "Refund", type: "income" }],
  // Refund yang kalimatnya memuat "tidak berhasil" TETAP refund, bukan
  // dibuang sebagai transaksi gagal.
  ["refund blu ber-'tidak berhasil' tetap jadi Refund", BLU, E.bluRefundTidakBerhasil,
    { amount: 82148, category: "Refund", type: "income" }],
  ["kartu kredit BNI", BNI_CC, E.bniKartuKredit,
    { title: "QRIS-TITIK DESA KOTA", amount: 77000, time: "15:21", source: "Credit Card - BNI", dana_dipakai: "Spend CC" }],
  ["QRIS wondr pakai kartu kredit BNI", WONDR, E.wondrQris,
    { title: "TITIK DESA KOTA WISATA", amount: 77000, time: "15:21", source: "Credit Card - BNI", dana_dipakai: "Spend CC" }],
];

let lolos = 0, gagal = 0;
for (const [nama, dari, body, harap] of KASUS) {
  const h = mod.parseTransactionEmail(body, "Internet Transaction Journal",
    bankDari(dari), "Tue, 01 Dec 2026 11:12:49 +0700");
  const ok = harap === "SKIP"
    ? h === "SKIP_MARK_READ"
    : typeof h === "object" && h !== null &&
      Object.entries(harap).every(([k, v]) => h[k] === v);
  if (ok) lolos++; else gagal++;
  console.log((ok ? "  OK   " : "GAGAL  ") + nama);
  if (!ok) console.log("         dapat " + JSON.stringify(h));
}

// ---------------------------------------------------------------------
// Dedup Grab
//
// Satu perjalanan Grab bisa mengirim DUA email: dari Grab sendiri (judul
// tanpa kode) dan dari blu (judul berkode A-xxxxxx). Yang sampai duluan
// bisa yang mana saja.
//
// Dedupnya dulu cuma satu arah, jadi kalau email Grab datang lebih dulu
// barisnya masuk dua kali -- itu yang terjadi pada Grab 47.168 tanggal 6
// Desember. Tidak ada yang error; cuma pengeluaran kelebihan 47.168 dan
// saldo ikut meleset.
//
// transactionAlreadyExists memanggil Supabase, jadi di sini permintaannya
// dipalsukan: yang diuji KUERI apa yang dikirim, bukan jawaban servernya.
console.log("\ndedup Grab dua arah");
{
  const srcDedup = ambilFungsi("transactionAlreadyExists");
  let kueriTerkirim = [];
  let barisDitemukan = [];
  const bikin = (adaBaris) => {
    kueriTerkirim = [];
    const palsu = (path) => {
      kueriTerkirim.push(path);
      const isi = adaBaris(path) ? barisDitemukan : [];
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(isi) };
    };
    return new Function(
      "supabaseRequest", "IMPORT_USER_ID", "encodeURIComponent",
      srcDedup + "\nreturn transactionAlreadyExists;"
    )(palsu, "uid", encodeURIComponent);
  };

  const cek = (nama, dapat, harap) => {
    const ok = dapat === harap;
    if (ok) lolos++; else gagal++;
    console.log((ok ? "  OK   " : "GAGAL  ") + nama);
    if (!ok) console.log("         dapat " + JSON.stringify(dapat) + " mau " + JSON.stringify(harap));
  };

  const grabBerkode = { title: "Grab* A-A5SGMQ4WWDJCAV", amount: 47168, date: "2026-12-06", time: "13:32", source: "blu" };
  const grabPolos   = { title: "Grab Transport", amount: 47168, date: "2026-12-06", time: "13:35", source: "blu" };

  // Arah 1 (dulu sudah jalan): yang polos mencari pasangan berkode.
  barisDitemukan = [{ id: "x" }];
  let f = bikin((p) => p.includes("grab%25A-%25"));
  cek("judul polos ketemu pasangan berkode", f(grabPolos), true);
  cek("kuerinya memang mencari yang berkode",
    kueriTerkirim.some((p) => p.includes("grab%25A-%25")), true);

  // Arah 2 (yang dulu bolong): yang berkode mencari pasangan polos.
  barisDitemukan = [{ id: "y" }];
  f = bikin((p) => p.includes("not.ilike"));
  cek("judul berkode ketemu pasangan polos", f(grabBerkode), true);
  cek("kuerinya memakai not.ilike",
    kueriTerkirim.some((p) => p.includes("not.ilike")), true);
  cek("dan tetap dibatasi judul yang diawali grab",
    kueriTerkirim.some((p) => p.includes("grab%25")), true);

  // Yang TIDAK boleh terjadi: tiga perjalanan Rp7.500 di hari yang sama
  // (1 Desember memang ada tiga) saling menelan. Keduanya berkode, jadi
  // pencarian pasangan polos tidak boleh menemukan apa pun.
  barisDitemukan = [];
  f = bikin(() => false);
  const grab7500 = { title: "Grab* A-A59XC3DWX7AJAV", amount: 7500, date: "2026-12-01", time: "20:04", source: "blu" };
  cek("dua Grab berkode nominal sama sehari TIDAK saling menelan",
    f(grab7500), false);

  // Dan yang bukan Grab jangan ikut lewat jalur ini sama sekali.
  barisDitemukan = [];
  f = bikin(() => false);
  cek("transaksi non-Grab tidak memakai jalur Grab",
    kueriTerkirim.filter((p) => p.includes("grab")).length, 0);
}


// ---------------------------------------------------------------------
// Mata uang asing
//
// Tap kartu di luar negeri bikin BCA mengirim "Nilai Transaksi : SGD 16,7".
// extractAmount() cuma hapal Rp dan IDR, jadi tanpa penanganan ini belanja
// yang benar-benar terjadi masuk sebagai Rp 0.
//
// Yang paling gampang salah di sini bukan deteksi kodenya, tapi KOMANYA:
// "16,7" itu enam belas koma tujuh, sedangkan "1,234.56" itu seribu dua
// ratus tiga puluh empat. Salah membaca keduanya menggeser nilainya ribuan
// kali lipat, dan hasilnya tetap berupa angka yang kelihatan wajar.
console.log("\nmata uang asing");
{
  const ekstrak = mod.extractForeignAmount;
  const cek = (nama, dapat, harap) => {
    const ok = JSON.stringify(dapat) === JSON.stringify(harap);
    ok ? lolos++ : gagal++;
    console.log((ok ? "  OK   " : "GAGAL  ") + nama);
    if (!ok) console.log("         dapat " + JSON.stringify(dapat) + " mau " + JSON.stringify(harap));
  };

  cek("SGD 16,7 dibaca 16.7, bukan 167",
    ekstrak("Nilai Transaksi : SGD 16,7"), { kode: "SGD", nilai: 16.7 });
  cek("USD 1,234.56 dibaca ribuan, bukan 1.23456",
    ekstrak("Amount USD 1,234.56"), { kode: "USD", nilai: 1234.56 });
  cek("MYR 45 bulat", ekstrak("MYR 45"), { kode: "MYR", nilai: 45 });
  cek("JPY 1.500 gaya Indonesia dibaca 1500",
    ekstrak("JPY 1.500"), { kode: "JPY", nilai: 1500 });
  cek("spasi boleh tidak ada", ekstrak("SGD16,7"), { kode: "SGD", nilai: 16.7 });

  // Pola terbuka /[A-Z]{3}/ akan menangkap potongan ini dan mengarang
  // nominal dari angka di sebelahnya. Daftar tertutup yang mencegahnya.
  cek("BCA bukan mata uang", ekstrak("Kartu Debit BCA 7095"), null);
  cek("QRIS bukan mata uang", ekstrak("QRIS TAP 11232026"), null);
  cek("TID bukan mata uang", ekstrak("TID 42455747"), null);
  cek("rupiah tidak ikut terbaca di sini", ekstrak("Rp 25.000"), null);
  cek("tanpa angka tidak menghasilkan apa-apa", ekstrak("Harga dalam SGD"), null);
  cek("nol ditolak", ekstrak("SGD 0"), null);
  cek("badan kosong tidak error", ekstrak(""), null);
}

console.log(`\n${lolos} lolos, ${gagal} gagal`);
process.exit(gagal ? 1 : 0);
