// Kartu kredit tutup buku ("closing date") tiap tanggal tertentu -- untuk CC BCA
// tanggal 25. Transaksi mulai tanggal tutup buku sampai akhir bulan sudah masuk
// tagihan bulan berikutnya, bukan tagihan yang sedang berjalan.

export const DEFAULT_STATEMENT_DAY = 25;

const pad = (value) => String(value).padStart(2, "0");

const toDateString = (date) =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const getStatementDay = (account) =>
    Number(account?.dueDate) || DEFAULT_STATEMENT_DAY;

// Tanggal tutup buku terakhir yang sudah lewat -- awal siklus tagihan berjalan.
// Dipakai buat nyaring transaksi kartu yang belum ditagih.
export const getCurrentCycleStart = (statementDay, today = new Date()) => {
    const start = new Date(today.getFullYear(), today.getMonth(), statementDay);

    if (today.getDate() < statementDay) {
        start.setMonth(start.getMonth() - 1);
    }

    return toDateString(start);
};

// Bulan angsuran pertama, dihitung dari tanggal belanja.
//
// Kalau rencana cicilannya punya tanggal tagih sendiri (BNI nulisnya "Tgl 28"),
// ITU yang jadi patokan -- angsuran ditarik tiap tanggal segitu, jadi angsuran
// pertama jatuh di kesempatan terdekat: bulan yang sama kalau tanggalnya belum
// lewat, bulan depan kalau sudah. Kasus nyata ERAFONE: belanja 28 Nov dengan
// tanggal tagih 28 -> angsuran ke-1 November, bukan Desember.
//
// Kalau tanggal tagihnya tidak diisi, baru jatuh ke patokan lama: tanggal tutup
// buku kartu, karena belanja pada/sesudah tutup buku baru tercetak bulan depan.
export const getFirstInstallmentMonthOffset = (purchaseDay, statementDay, installmentDueDay) => {
    const tanggalTagih = Number(installmentDueDay);

    if (Number.isInteger(tanggalTagih) && tanggalTagih >= 1 && tanggalTagih <= 31) {
        return purchaseDay > tanggalTagih ? 1 : 0;
    }

    return purchaseDay >= statementDay ? 1 : 0;
};

// Siklus yang sedang berjalan bukan tagihan yang harus dibayar: begitu tanggal
// tutup buku lewat, siklus baru dimulai nyaris kosong sementara tagihan yang
// baru saja ditutup justru yang jatuh tempo. Riwayat kartu karena itu dimulai
// satu siklus ke belakang -- mencakup tagihan berjalan plus belanja sesudahnya.
export const getOutstandingWindowStart = (statementDay, today = new Date()) => {
    const start = new Date(today.getFullYear(), today.getMonth(), statementDay);

    if (today.getDate() < statementDay) {
        start.setMonth(start.getMonth() - 1);
    }

    start.setMonth(start.getMonth() - 1);

    return toDateString(start);
};

// Bulan tagihan yang bakal memuat belanja ini, format YYYY-MM.
//
// Belanja pada atau sesudah tanggal tutup buku baru tercetak di tagihan bulan
// berikutnya -- jadi belanja 27 Des di kartu yang tutup buku tgl 13 itu
// tagihannya Januari, bukan Desember. Dipakai buat ngasih tau pemiliknya di
// form sebelum disimpan, dan buat nentuin angsuran pertama cicilan.
export const getBillingMonth = (dateStr, statementDay) => {
    const [year, month, day] = String(dateStr || "").split("-").map(Number);
    if (!year || !month || !day) return "";

    const geser = getFirstInstallmentMonthOffset(day, statementDay);
    const bulan = new Date(year, month - 1 + geser, 1);

    return `${bulan.getFullYear()}-${pad(bulan.getMonth() + 1)}`;
};
