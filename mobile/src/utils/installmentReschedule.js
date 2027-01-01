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

// Opsi:
//   tanggalMulai    -- geser angsuran ke-1 ke tanggal ini. Dipakai waktu
//                      MENGUBAH transaksi biasa jadi cicilan: belanja pada/
//                      sesudah tanggal tutup buku baru ditagih bulan depan,
//                      jadi angsuran pertamanya tidak boleh jatuh di tanggal
//                      belanjanya. Untuk grup yang sudah jadi cicilan, jangan
//                      diisi -- tanggal angsuran pertamanya sudah benar.
//   totalPinjaman   -- total utang yang sebenarnya. Dipakai sebagai angka
//                      yang DIBAGI, dan ditulis ke installmentTotalLoan di
//                      angsuran ke-1.
//
//                      Ini penting waktu sebagian angsuran belum tercatat.
//                      TELKOMSEL 1.887.000 untuk 6 bulan cuma punya 3 baris
//                      di database; menjumlahkan barisnya cuma dapat 943.500,
//                      dan membaginya 6 menghasilkan 157.250 -- separuh dari
//                      cicilan yang sebenarnya. Angka tersimpan selalu lebih
//                      dipercaya daripada jumlah baris yang ada.
//
//                      Kalau tidak diisi (atau bukan angka positif), barulah
//                      jumlah barisnya yang dipakai.
export const jadwalUlangCicilan = (
  angsuran = [],
  tenorBaru = 0,
  namaBaru = "",
  { tanggalMulai = "", totalPinjaman = null } = {}
) => {
  const tenor = Math.floor(Number(tenorBaru) || 0);
  const urut = [...angsuran].sort((a, b) =>
    String(a.date || "").localeCompare(String(b.date || ""))
  );

  if (tenor < 1 || urut.length === 0) {
    return { ubah: [], tambah: [], hapus: [], total: 0, perBulan: 0, valid: false };
  }

  const jumlahBaris = urut.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const diketahui = Number(totalPinjaman);
  const total = Number.isFinite(diketahui) && diketahui > 0 ? diketahui : jumlahBaris;
  const perBulan = Math.floor(total / tenor);
  // Sisa pembagian ditumpuk di angsuran terakhir supaya penjumlahannya utuh.
  const terakhir = total - perBulan * (tenor - 1);

  const awal = urut[0];
  const nama = String(namaBaru || "").trim();
  const mulai = String(tanggalMulai || "").trim() || awal.date;

  const ubah = [];
  const tambah = [];
  const hapus = [];

  for (let i = 0; i < tenor; i++) {
    const nominal = i === tenor - 1 ? terakhir : perBulan;
    const isi = {
      title: formatInstallmentTitle(nama, i + 1),
      amount: nominal,
      date: addMonthsToDate(mulai, i),
    };

    if (i < urut.length) {
      const patch = { ...urut[i], ...isi };
      if (totalPinjaman != null) patch.installmentTotalLoan = i === 0 ? totalPinjaman : 0;
      ubah.push({ id: urut[i].id, patch });
    } else {
      // Baris baru meniru baris pertama: kategori, sumber dana, jam, dan
      // penanda kartunya harus sama, kalau tidak angsuran tambahan keluar
      // dari kartu yang sama atau hilang dari laporan.
      // `id` sengaja tidak disebut sama sekali. Menulis `id: undefined` tetap
      // membuat kunci `id` ada di objeknya, dan kunci itu menimpa id yang
      // dibuat pemanggil -- angsuran barunya terkirim tanpa id dan ditolak
      // server. Pemanggil yang memberi id-nya.
      const dasar = { ...awal };
      delete dasar.id;
      tambah.push({
        ...dasar,
        ...isi,
        paidAt: null,
        installmentTotalLoan: 0,
      });
    }
  }

  for (let i = tenor; i < urut.length; i++) hapus.push(urut[i].id);

  return { ubah, tambah, hapus, total, perBulan, terakhir, valid: true };
};
