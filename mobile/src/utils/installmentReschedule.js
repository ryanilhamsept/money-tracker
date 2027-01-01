// Menjadwal ulang satu grup cicilan ke tenor yang berbeda.
//
// Mirror dari src/utils/installmentReschedule.js di app web -- hitungannya cuma
// ada satu dan ditaruh di sini.
//
// Yang dijaga mati-matian: JUMLAH SELURUH ANGSURAN TIDAK BOLEH BERUBAH.
// Rp 1.887.000 dibagi 6 itu 314.500 pas, tapi dibagi 7 jadi 269.571,43 --
// kalau tiap baris dibulatkan sendiri-sendiri, totalnya meleset dari harga
// barang yang sebenarnya dan utang kartu ikut salah. Karena itu sisa
// pembagiannya ditumpuk di angsuran TERAKHIR, bukan disebar atau dibuang.
//
// Fungsi ini tidak menyentuh database. Dia cuma memetakan "dari keadaan
// sekarang ke keadaan yang diminta" jadi tiga daftar perintah, supaya
// pemanggilnya yang mengeksekusi lewat jalur app yang sudah benar
// (updateTransaction / addTransaction / deleteTransaction) -- jalur itu yang
// menggerakkan saldo kartu. Menulis langsung ke database akan melewatkannya.

import { addMonthsToDate } from "./date.js";
import { formatInstallmentTitle } from "./installmentTitle.js";

export const jadwalUlangCicilan = (angsuran = [], tenorBaru = 0, namaBaru = "") => {
  const tenor = Math.floor(Number(tenorBaru) || 0);
  const urut = [...angsuran].sort((a, b) =>
    String(a.date || "").localeCompare(String(b.date || ""))
  );

  if (tenor < 1 || urut.length === 0) {
    return { ubah: [], tambah: [], hapus: [], total: 0, perBulan: 0, valid: false };
  }

  const total = urut.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const perBulan = Math.floor(total / tenor);
  // Sisa pembagian ditumpuk di angsuran terakhir supaya penjumlahannya utuh.
  const terakhir = total - perBulan * (tenor - 1);

  const awal = urut[0];
  const nama = String(namaBaru || "").trim();

  const ubah = [];
  const tambah = [];
  const hapus = [];

  for (let i = 0; i < tenor; i++) {
    const nominal = i === tenor - 1 ? terakhir : perBulan;
    const isi = {
      title: formatInstallmentTitle(nama, i + 1),
      amount: nominal,
      date: addMonthsToDate(awal.date, i),
    };

    if (i < urut.length) {
      ubah.push({ id: urut[i].id, patch: { ...urut[i], ...isi } });
    } else {
      // Baris baru meniru baris pertama: kategori, sumber dana, jam, dan
      // penanda kartunya harus sama, kalau tidak angsuran tambahan keluar
      // dari kartu yang sama atau hilang dari laporan.
      tambah.push({
        ...awal,
        ...isi,
        id: undefined,
        paidAt: null,
        installmentTotalLoan: 0,
      });
    }
  }

  for (let i = tenor; i < urut.length; i++) hapus.push(urut[i].id);

  return { ubah, tambah, hapus, total, perBulan, terakhir, valid: true };
};
