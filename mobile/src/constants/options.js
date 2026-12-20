// Mirror dari VITE_CATEGORIES / VITE_FUND_SOURCES / VITE_DANA_DIPAKAI_OPTIONS di app web (.env).
export const categories = [
  "Account Transfer",
  "Food",
  "Transportation",
  "Groceries",
  "Utilities",
  "Entertainment",
  "Internet",
  "Shopping",
  "Health",
  "Education",
  "Miscellaneous",
];

export const incomeCategories = [
  "Gaji",
  "Bonus",
  "Freelance",
  "Hasil Jual",
  "Transfer Masuk",
  "Refund",
  // Cashback bank datang tiap bulan dan BUKAN refund: refund itu uang
  // sendiri yang balik, cashback itu uang baru. Dipisah supaya laporan
  // bulanan tidak mencampur keduanya.
  "Cashback",
  "Lainnya",
];

export const fundSources = [
  "Mandiri",
  "BCA",
  "BNI",
  "Credit Card - BCA",
  "Credit Card - BNI",
  "Blu",
  "Superbank",
  "Cash",
];

export const danaDipakaiOptions = [
  "Spend Bulanan",
  "Ambil dari tabungan",
  "Bagian THR",
  "Spend CC",
  "Other",
  "Liburan",
  "Gajian",
];

export const goalIcons = [
  "✈️", "🚨", "🏠", "🚗", "📚", "📈", "💳", "🎯", "🎁", "💍", "🛍️", "🏥",
];

export const goalColors = [
  "#8b5cf6", "#f97316", "#22c55e", "#3b82f6",
  "#f59e0b", "#a855f7", "#ef4444", "#14b8a6",
];
