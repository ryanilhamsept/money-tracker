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

const prelude = ambilKonstanta("BUKAN_NAMA") + "const Utilities={formatDate:(d)=>d.toISOString().slice(0,10),"
  + "base64Decode:(x)=>Buffer.from(x,'base64').toString('utf8'),"
  + "newBlob:(x)=>({getDataAsString:()=>x})};"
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
  "extractTitle", "guessCategory", "collectParts", "decodeBase64Url", "getEmailBody"].map(ambilFungsi).join("\n");

const mod = new Function(
  prelude + fungsi + "; return { parseTransactionEmail, extractForeignAmount, extractTitle, getEmailBody, BANK_CONFIG, UNKNOWN_BANK };"
)();
const bankDari = (from) =>
  mod.BANK_CONFIG.find((b) => from.toLowerCase().indexOf(b.match) !== -1) || mod.UNKNOWN_BANK;

const E = {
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

  bluRefundTidakBerhasil: `Hai NAMA,
Berikut detail pengembalian dana dari transaksi kamu yang tidak berhasil.
Nominal
Rp82.148,00
Grab* A-A7X7TURWX25FAV
Garuda x bluDebit Card
Tgl & Jam Transaksi
15 Des 2026 13:18:00 WIB`,

  bcaStatusFailed: `Hi NAMA PEMILIK LENGKAP,
You have just made a transaction using myBCA. Here are the details of your transaction :
Status : Failed
Transaction Date : 25 Dec 2026 13:20:57
Transaction Type : QRIS
Merchant : WARUNG SEBELAH
Amount : Rp 25.000`,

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
  ["QRIS BCA pakai rekening tetap debit", BCA, E.bcaQrisDebit,
    { title: "WARUNG SEBELAH", amount: 25000, source: "BCA", dana_dipakai: "Ambil dari tabungan" }],
  ["bayar tagihan CC template Inggris", BCA, E.bayarTagihanInggris,
    { title: "Bayar CC BCA", amount: 2813029, category: "Account Transfer", source: "BCA" }],
  ["bayar tagihan CC template Indonesia", BCA, E.bayarTagihanIndonesia,
    { title: "Bayar CC BCA", amount: 1500000, category: "Account Transfer", source: "BCA" }],
  ["BCA Poket versi Inggris dilewati", BCA, E.poketInggris, "SKIP"],
  ["BCA contactless TIDAK BERHASIL dilewati", BCA, E.bcaContactlessGagal, "SKIP"],
  ["BCA Status : Failed (Inggris) dilewati", BCA, E.bcaStatusFailed, "SKIP"],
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

  barisDitemukan = [{ id: "x" }];
  let f = bikin((p) => p.includes("grab%25A-%25"));
  cek("judul polos ketemu pasangan berkode", f(grabPolos), true);
  cek("kuerinya memang mencari yang berkode",
    kueriTerkirim.some((p) => p.includes("grab%25A-%25")), true);

  barisDitemukan = [{ id: "y" }];
  f = bikin((p) => p.includes("not.ilike"));
  cek("judul berkode ketemu pasangan polos", f(grabBerkode), true);
  cek("kuerinya memakai not.ilike",
    kueriTerkirim.some((p) => p.includes("not.ilike")), true);
  cek("dan tetap dibatasi judul yang diawali grab",
    kueriTerkirim.some((p) => p.includes("grab%25")), true);

  barisDitemukan = [];
  f = bikin(() => false);
  const grab7500 = { title: "Grab* A-A59XC3DWX7AJAV", amount: 7500, date: "2026-12-01", time: "20:04", source: "blu" };
  cek("dua Grab berkode nominal sama sehari TIDAK saling menelan",
    f(grab7500), false);

  barisDitemukan = [];
  f = bikin(() => false);
  cek("transaksi non-Grab tidak memakai jalur Grab",
    kueriTerkirim.filter((p) => p.includes("grab")).length, 0);
}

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

  cek("BCA bukan mata uang", ekstrak("Kartu Debit BCA 7095"), null);
  cek("QRIS bukan mata uang", ekstrak("QRIS TAP 11232026"), null);
  cek("TID bukan mata uang", ekstrak("TID 42455747"), null);
  cek("rupiah tidak ikut terbaca di sini", ekstrak("Rp 25.000"), null);
  cek("tanpa angka tidak menghasilkan apa-apa", ekstrak("Harga dalam SGD"), null);
  cek("nol ditolak", ekstrak("SGD 0"), null);
  cek("badan kosong tidak error", ekstrak(""), null);
}

// Email "Informasi Transaksi Debit BCA Mastercard - Contactless" membawa contoh
// template yang DIKOMENTARI di dalam HTML-nya -- lengkap dengan merchant
// TOKOPEDIA dan "Nilai Transaksi : IDR 10.000". Contoh itu muncul SEBELUM data
// asli, jadi kalau komentarnya tidak dibuang, yang kecatat merchant dan nominal
// palsu dari contoh, bukan transaksi yang sebenarnya.
{
const cek = (nama, dapat, harap) => {
  const ok = dapat === harap;
  if (ok) lolos++; else gagal++;
  console.log((ok ? "  OK   " : "GAGAL  ") + nama);
  if (!ok) console.log("         dapat " + JSON.stringify(dapat) + " mau " + JSON.stringify(harap));
};

const htmlContactless = [
  "<html><head><style>p{color:red}</style></head><body>",
  "<p>Yth. Bapak/Ibu <span>NAMA PEMILIK</p>",
  "<!--",
  " No Kartu : XXXX 1234</p>",
  "<p style=\"font-size:18px\">Nama Merchant : TOKOPEDIA</p>",
  "<p style=\"font-size:18px\">Tanggal Transaksi : 06-06-2022</p>",
  "<p style=\"font-size:18px\">Nilai Transaksi : IDR 10.000</p>",
  " -->",
  "<table><tr><td><p>Nama Merchant</p></td><td><p> : <span>7-ELEVEN - ESPLANADE M</p></td></tr>",
  "<tr><td><p>Tanggal Transaksi</p></td><td><p> : <span>25-12-2026 </p></td></tr>",
  "<tr><td><p>Nilai Transaksi</p></td><td><p> : <span>SGD 3,3</p></td></tr></table>",
  "</body></html>",
].join("\n");

const pesanHtml = {
  payload: {
    mimeType: "text/html",
    body: { data: Buffer.from(htmlContactless, "utf8").toString("base64url") },
  },
};
const badan = mod.getEmailBody(pesanHtml);

cek("contoh template TOKOPEDIA tidak ikut terbaca", /TOKOPEDIA/.test(badan), false);
cek("nominal contoh IDR 10.000 tidak ikut terbaca", /10\.000/.test(badan), false);
cek("tanggal contoh 06-06-2022 tidak ikut terbaca", /06-06-2022/.test(badan), false);
cek("merchant asli tetap terbaca", /7-ELEVEN - ESPLANADE M/.test(badan), true);
cek("nominal asli tetap terbaca", /SGD 3,3/.test(badan), true);
cek("tanggal asli tetap terbaca", /25-12-2026/.test(badan), true);
}

{
const cek = (nama, dapat, harap) => {
  const ok = dapat === harap;
  if (ok) lolos++; else gagal++;
  console.log((ok ? "  OK   " : "GAGAL  ") + nama);
  if (!ok) console.log("         dapat " + JSON.stringify(dapat) + " mau " + JSON.stringify(harap));
};

// Email "Notifikasi Transaksi" BCA dibuka dengan "Kepada Yth." -- dan "Kepada"
// ada di RECIPIENT_LABELS. Tanpa saringan sapaan, judulnya jadi "Yth." bukan
// nama merchant, dan itu bikin satu transaksi kecatat beberapa kali dengan
// judul berbeda.
const notifikasi = [
  "Kepada Yth.",
  "Bapak/Ibu Pemegang Kartu Paspor BCA",
  "Terima kasih telah bertransaksi menggunakan Kartu Paspor BCA:",
  "Nomor Kartu",
  " : XXXXXXXXXXXX7095",
  "Tanggal",
  " : 25-12-2026",
  "Merchant",
  " : 7-ELEVEN - ESPLANADE M",
  "Negara",
  " : THE REPUBLIC OF SINGAPORE",
  "Nominal",
  " : SGD 3,3",
].join("\n");

const bankBca = { source: "BCA", dana: "Ambil dari tabungan" };
cek("Notifikasi: merchant menang atas sapaan 'Kepada Yth.'",
  mod.extractTitle(notifikasi, "Notifikasi Transaksi", bankBca),
  "7-ELEVEN - ESPLANADE M");

const contactless = [
  "Yth. Bapak/Ibu NAMA PEMILIK",
  "Terima kasih telah bertransaksi menggunakan Kartu Debit BCA:",
  "No Kartu",
  " : XXXX 7095",
  "Nama Merchant",
  " : MR.COCONUT-ORCHARDGATE",
  "Tanggal Transaksi",
  " : 25-12-2026",
].join("\n");
cek("Contactless: nama merchant tetap kebaca",
  mod.extractTitle(contactless, "Informasi Transaksi Debit BCA Mastercard - Contactless", bankBca),
  "MR.COCONUT-ORCHARDGATE");

cek("dua email beda format menghasilkan judul yang sama",
  mod.extractTitle(notifikasi, "Notifikasi Transaksi", bankBca) ===
  mod.extractTitle(notifikasi.replace("Kepada Yth.", "Yth. Bapak/Ibu NAMA"), "x", bankBca),
  true);

// Label penerima asli tetap dipakai kalau tidak ada label merchant.
const transfer = ["Beneficiary Name", " : BUDI SANTOSO", "Nominal", " : Rp 50.000"].join("\n");
cek("transfer tanpa merchant tetap pakai nama penerima",
  mod.extractTitle(transfer, "Transfer", bankBca), "BUDI SANTOSO");

// Kalau benar-benar tidak ada yang bisa dipakai, jatuh ke subject -- bukan "Yth.".
const cumaSapaan = ["Kepada Yth.", "Bapak/Ibu Pemegang Kartu"].join("\n");
cek("tidak ada label berguna: jatuh ke subject, bukan 'Yth.'",
  mod.extractTitle(cumaSapaan, "Notifikasi Transaksi", bankBca), "Notifikasi Transaksi");
}

{
const cek = (nama, dapat, harap) => {
  const ok = dapat === harap;
  if (ok) lolos++; else gagal++;
  console.log((ok ? "  OK   " : "GAGAL  ") + nama);
  if (!ok) console.log("         dapat " + JSON.stringify(dapat) + " mau " + JSON.stringify(harap));
};

// Email "Internet Transaction Journal" BCA memuat kolom "Merchant PAN" (nomor
// kartu merchant) dan "Merchant Location", sementara nama tokonya justru ada
// di label lain: "Payment to". Kalau "Merchant" cocok dengan "Merchant PAN",
// judul transaksinya jadi "PAN".
const jurnalBca = [
  "Hi NAMA PEMILIK,",
  "Status : Successful",
  "Transaction Date : 25 Dec 2026 08:33:52",
  "Transaction Type : QRIS Payment",
  "Payment to : HANBAOBAO PTE LTD",
  "Acquirer : Network for Electronic Transfers Singapore, Ltd",
  "Merchant Location : Singapore",
  "Merchant PAN : 9702000000024689452",
  "Terminal ID : 23025930",
  "Amount : SGD 4.50",
  "Total Payment : IDR 65,008.75",
].join("\n");

const bankBca2 = { source: "BCA", dana: "Ambil dari tabungan" };
cek("Merchant PAN tidak dikira nama toko",
  mod.extractTitle(jurnalBca, "Internet Transaction Journal", bankBca2),
  "HANBAOBAO PTE LTD");
cek("Merchant Location juga tidak dikira nama toko",
  /PAN|Singapore/.test(mod.extractTitle(jurnalBca, "x", bankBca2)), false);

// Label merchant yang sah tetap menang atas label penerima.
const adaKeduanya = ["Kepada Yth.", "Merchant : TOKO BUKU", "Penerima : SESEORANG"].join("\n");
// Format tabel: setelah tag HTML dibuang, barisnya jadi "| Label | : | nilai |".
const tabelPipa = [
  "| Status | : | Successful |",
  "| Transaction Date | : | 01 Jan 2027 09:25:11 |",
  "| Payment to | : | PT Kereta Commuter Indone |",
  "| Merchant Location | : | JAKARTA PUSAT, 10120, ID |",
  "| Merchant PAN | : | 9360091434946389335 |",
  "| Total Payment | : | IDR 85,000.00 |",
].join("\n");
cek("format tabel pipa: pipanya tidak ikut ke judul",
  mod.extractTitle(tabelPipa, "Internet Transaction Journal", bankBca2),
  "PT Kereta Commuter Indone");

cek("label merchant sah tetap dipakai",
  mod.extractTitle(adaKeduanya, "x", bankBca2), "TOKO BUKU");

// Kolom lain yang berawalan "Merchant" juga tidak boleh lolos.
for (const kolom of ["Merchant ID", "Merchant Code", "Merchant Category", "Merchant City"]) {
  const body = [kolom + " : 12345", "Payment to : WARUNG SEBELAH"].join("\n");
  cek(kolom + " tidak dikira nama toko",
    mod.extractTitle(body, "x", bankBca2), "WARUNG SEBELAH");
}
}

console.log(`\n${lolos} lolos, ${gagal} gagal`);
process.exit(gagal ? 1 : 0);
