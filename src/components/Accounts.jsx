import { useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
    Search,
    Plus,
    Trash2,
    Landmark,
    PiggyBank,
    CreditCard,
    Wallet,
    Pencil,
    Check,
    X,
    SlidersHorizontal,
    Banknote,
} from "lucide-react";

import { payCreditCard } from "../services/api";
import { formatCurrency, formatThousands, parseAmount } from "../utils/currency";
import { findCreditCardForSource } from "../utils/accountBalance";
import {
    getFirstInstallmentMonthOffset,
    getOutstandingWindowStart,
    getStatementDay,
} from "../utils/billingCycle";
import { recomputeCardUsed, splitCardOutstanding } from "../utils/creditCardUsed";
import { getInstallmentBaseTitle } from "../utils/installmentTitle";
import { jadwalUlangCicilan } from "../utils/installmentReschedule";
import { addMonthsToDate, formatMonthLabel } from "../utils/date";
import {
    summariseNetWorth,
    getNetWorthHistory,
    getAccountGroup,
    isExcludedAccount,
    GROUP_WALLET,
    GROUP_CASH,
    GROUP_INVESTMENT,
    GROUP_DEBT,
} from "../utils/netWorth";

// Urutan dan warna mengikuti kartu di aplikasi perbankan yang jadi acuan:
// aset menumpuk ke atas dari garis nol, utang turun ke bawah.
const NET_WORTH_GROUPS = [
    { key: GROUP_WALLET, label: "E-wallet & lainnya", fill: "#2563eb", dot: "bg-blue-600" },
    { key: GROUP_CASH, label: "Bank & tunai", fill: "#34d399", dot: "bg-emerald-400" },
    { key: GROUP_INVESTMENT, label: "Investasi", fill: "#8b5cf6", dot: "bg-blue-500" },
    { key: GROUP_DEBT, label: "Hutang & tagihan", fill: "#f59e0b", dot: "bg-amber-500" },
];

const CARD_COLORS = ["#0f172a", "#1e293b", "#1d4ed8", "#78350f", "#1e3a8a"];

export default function Accounts({
    accounts,
    error,
    addAccount,
    deleteAccount,
    updateStartingBalance,
    updateAccountFields,
    installments = [],
    addInstallment,
    deleteInstallment,
    transactions = [],
    addTransaction,
    deleteTransaction,
    markTransactionPaid,
    updateTransaction,
    updateInstallment,
}) {
    const [searchQuery, setSearchQuery] = useState("");
    const [filterType, setFilterType] = useState("all");
    const [showAddModal, setShowAddModal] = useState(false);
    const [editingId, setEditingId] = useState(null);
    const [editBudgetVal, setEditBudgetVal] = useState("");
    const [editBalanceVal, setEditBalanceVal] = useState("");
    const [editCardVal, setEditCardVal] = useState({ startingBalance: "", totalLimit: "", dueDate: "" });
    const [showPaymentModal, setShowPaymentModal] = useState(false);
    const [paymentAccountId, setPaymentAccountId] = useState(null);
    const [paymentForm, setPaymentForm] = useState({ amount: "", date: new Date().toISOString().split("T")[0] });
    const [paymentLoading, setPaymentLoading] = useState(false);
    const [expandedGroups, setExpandedGroups] = useState({});
    const [selectedPaidIds, setSelectedPaidIds] = useState(new Set());
    const [confirmingPaidIds, setConfirmingPaidIds] = useState(null);
    const [markingPaidLoading, setMarkingPaidLoading] = useState(false);

    const toggleSelectedPaid = (id) => {
        setSelectedPaidIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    // Centang satu grup cicilan sekaligus. Kalau semua anggotanya sudah
    // tercentang, klik berikutnya melepas semuanya -- jadi satu kotak yang
    // sama dipakai buat memilih dan membatalkan.
    const toggleSelectedPaidMany = (ids) => {
        setSelectedPaidIds((prev) => {
            const next = new Set(prev);
            const semuaTercentang = ids.length > 0 && ids.every((id) => next.has(id));
            ids.forEach((id) => (semuaTercentang ? next.delete(id) : next.add(id)));
            return next;
        });
    };

    // Nama cicilan dipegang bareng-bareng: grouping-nya dicocokkan dari judul
    // setelah akhiran " ke N" dibuang. Mengubah judul satu angsuran lewat form
    // transaksi biasa karena itu melempar angsuran itu keluar dari grupnya --
    // persis yang terjadi waktu "... ke 2" diubah jadi "PEEP EYEWEAR 2".
    // Tombol ini mengubah nama dasarnya untuk seluruh angsuran sekaligus,
    // plus nama rencana cicilannya, jadi grupnya tetap utuh.
    const [renamingGroup, setRenamingGroup] = useState(null);
    // Transaksi biasa yang lagi diubah jadi cicilan: { id, tenor }.
    const [converting, setConverting] = useState(null);
    const [isConvertBusy, setIsConvertBusy] = useState(false);
    // Kenapa penjadwalan ulang terakhir berhenti. Sebelumnya kegagalan
    // updateTransaction cuma jadi `false` yang diabaikan, jadi loop-nya
    // lanjut dan hasilnya setengah jadi tanpa ada yang memberi tahu.
    const [gagalJadwal, setGagalJadwal] = useState("");

    // Total utang satu grup cicilan yang SEBENARNYA.
    //
    // Bukan jumlah barisnya: kalau sebagian angsuran belum tercatat, jumlah
    // baris lebih kecil dari utang aslinya. TELKOMSEL 1.887.000 untuk 6 bulan
    // cuma punya 3 baris, jadi menjumlahkannya cuma dapat 943.500. Angka yang
    // benar sudah tersimpan -- kartunya memang menampilkan angka ini.
    const totalPinjamanGrup = (anggota = [], installment = null) => {
        const dariRencana = Number(installment?.totalLoan) || 0;
        if (dariRencana > 0) return dariRencana;
        const pembawa = anggota.find((t) => Number(t.installmentTotalLoan) > 0);
        return Number(pembawa?.installmentTotalLoan) || 0;
    };

    // Tanggal angsuran ke-1 kalau satu belanja diubah jadi cicilan.
    //
    // Bukan tanggal belanjanya: kartu tutup buku tiap tanggal tertentu, dan
    // belanja pada/sesudah tanggal itu baru masuk tagihan bulan berikutnya.
    // Belanja 27 Des di kartu yang tutup buku tgl 13 berarti angsuran
    // pertamanya Januari.
    const tanggalAngsuranPertama = (t) => {
        const kartu = findCreditCardForSource(accounts, t.source);
        const hari = parseInt(String(t.date).split("-")[2], 10);
        const geser = getFirstInstallmentMonthOffset(hari, getStatementDay(kartu));
        return addMonthsToDate(t.date, geser);
    };

    // Ubah satu transaksi biasa jadi grup cicilan.
    //
    // Sama seperti saveGroupRename, semuanya lewat jalur app supaya limit
    // kartu ikut bergerak. Record rencana cicilannya juga dibuat -- tanpa itu
    // grupnya muncul tanpa tombol hapus dan tanpa keterangan total pinjaman.
    const saveConvertToInstallment = async (t) => {
        const tenor = Number(converting?.tenor) || 0;
        if (tenor < 2 || isConvertBusy) return;

        const rencana = jadwalUlangCicilan([t], tenor, getInstallmentBaseTitle(t.title), {
            tanggalMulai: tanggalAngsuranPertama(t),
            totalPinjaman: Number(t.amount) || 0,
        });
        if (!rencana.valid) return;

        setIsConvertBusy(true);
        setGagalJadwal("");
        try {
            for (const { id, patch } of rencana.ubah) {
                if (!(await updateTransaction?.(id, patch))) {
                    setGagalJadwal(`Gagal mengubah "${patch.title}". Tidak ada yang diubah lebih lanjut.`);
                    return;
                }
            }
            for (const baris of rencana.tambah) {
                const hasil = await addTransaction?.(baris);
                if (hasil && hasil.ok === false) {
                    setGagalJadwal(`Gagal menambah "${baris.title}" (${hasil.reason}).`);
                    return;
                }
            }

            const kartu = findCreditCardForSource(accounts, t.source);
            if (kartu && addInstallment) {
                await addInstallment({
                    accountId: kartu.id,
                    transactionId: t.id,
                    name: getInstallmentBaseTitle(t.title),
                    provider: "",
                    totalLoan: rencana.total,
                    remainingBalance: rencana.total,
                    monthlyInstallment: rencana.perBulan,
                    remainingTerm: tenor,
                    dueDate: null,
                });
            }
            setConverting(null);
        } finally {
            setIsConvertBusy(false);
        }
    };

    const [isRenamingBusy, setIsRenamingBusy] = useState(false);

    // Simpan perubahan satu grup cicilan: nama, tenor, atau dua-duanya.
    //
    // Semua eksekusinya lewat addTransaction/updateTransaction/deleteTransaction
    // -- BUKAN tulis langsung ke database. Tiga fungsi itu yang menggerakkan
    // limit kartu; melewatinya bikin angka kartu meleset dan tidak ada yang
    // membetulkannya sendiri.
    const saveGroupRename = async (baseTitle, installment) => {
        const nextBase = String(renamingGroup?.value || "").trim();
        if (!nextBase || isRenamingBusy) return;

        // Seluruh angsuran yang sejudul, BUKAN cuma yang tampil di kartu.
        // Kartu kredit cuma menampilkan angsuran di dalam jendela tagihan, jadi
        // angsuran awal yang sudah lewat tidak ikut terlihat -- kalau yang
        // diubah cuma itu, angsuran lama malah tertinggal dengan nama dasar
        // yang berbeda dan pecah jadi grup sendiri.
        const semuaAngsuran = transactions
            .filter((t) => getInstallmentBaseTitle(t.title) === baseTitle)
            .sort((a, b) => String(a.date).localeCompare(String(b.date)));
        if (!semuaAngsuran.length) return;

        const tenorBaru = Number(renamingGroup?.tenor) || semuaAngsuran.length;
        const rencana = jadwalUlangCicilan(semuaAngsuran, tenorBaru, nextBase, {
            totalPinjaman: totalPinjamanGrup(semuaAngsuran, installment) || null,
        });
        if (!rencana.valid) return;

        setIsRenamingBusy(true);
        setGagalJadwal("");
        try {
            // Urutannya disengaja: ubah dulu, lalu tambah, baru hapus. Kalau
            // menghapus duluan dan langkah berikutnya gagal, angsuran yang
            // sudah terhapus tidak bisa dikembalikan.
            //
            // Setiap langkah diperiksa dan berhenti di kegagalan pertama.
            // Melanjutkan sesudah satu langkah gagal menghasilkan cicilan
            // setengah jadi -- sebagian angsuran pakai nominal baru, sebagian
            // nominal lama -- dan tidak ada yang membetulkannya sendiri.
            for (const { id, patch } of rencana.ubah) {
                if (!(await updateTransaction?.(id, patch))) {
                    setGagalJadwal(`Gagal mengubah "${patch.title}". Tidak ada yang diubah lebih lanjut.`);
                    return;
                }
            }
            for (const baris of rencana.tambah) {
                const hasil = await addTransaction?.(baris);
                if (hasil && hasil.ok === false) {
                    setGagalJadwal(`Gagal menambah "${baris.title}" (${hasil.reason}).`);
                    return;
                }
            }
            for (const id of rencana.hapus) {
                if (!(await deleteTransaction?.(id))) {
                    setGagalJadwal("Gagal menghapus angsuran sisa. Cek lagi daftarnya.");
                    return;
                }
            }

            if (installment) {
                await updateInstallment?.(installment.id, {
                    name: nextBase,
                    remainingTerm: tenorBaru,
                });
            }
            setRenamingGroup(null);
        } finally {
            setIsRenamingBusy(false);
        }
    };

    // Modal form state
    const emptyNewAccount = {
        name: "",
        type: "Bank",
        startingBalance: "",
        issuer: "",
        productName: "",
        sharesLimit: false,
        totalLimit: "",
        dueDate: "",
        color: CARD_COLORS[0],
    };
    const [newAccount, setNewAccount] = useState(emptyNewAccount);
    const isCreditCardForm = newAccount.type === "Kartu Kredit";

    // Display balances exactly as stored in Google Sheets.
    const accountsWithBalances = useMemo(() => {
        return accounts.map((account) => ({
            ...account,
            balance: Number(account.startingBalance) || 0,
        }));
    }, [accounts]);

    const netWorth = useMemo(() => summariseNetWorth(accounts), [accounts]);

    const netWorthHistory = useMemo(
        () => getNetWorthHistory(accounts, transactions),
        [accounts, transactions]
    );

    // Perbandingan dengan bulan sebelumnya -- baru ada artinya kalau grafiknya
    // punya minimal dua titik.
    const netWorthChange = useMemo(() => {
        if (netWorthHistory.length < 2) return null;
        const latest = netWorthHistory[netWorthHistory.length - 1];
        const previous = netWorthHistory[netWorthHistory.length - 2];
        return {
            month: latest.month,
            previousMonth: previous.month,
            amount: latest.net - previous.net,
        };
    }, [netWorthHistory]);

    // Filter accounts based on query and type filter
    const filteredAccounts = useMemo(() => {
        return accountsWithBalances.filter((acc) => {
            const matchesSearch = acc.name
                .toLowerCase()
                .includes(searchQuery.toLowerCase());
            const matchesType =
                filterType === "all" ||
                acc.type.toLowerCase() === filterType.toLowerCase();
            return matchesSearch && matchesType;
        });
    }, [accountsWithBalances, searchQuery, filterType]);

    const regularAccounts = useMemo(
        () => filteredAccounts.filter((acc) => acc.type !== "Kartu Kredit"),
        [filteredAccounts]
    );

    // Daftar akun dikelompokkan persis seperti legenda di kartu kekayaan
    // bersih, lengkap dengan subtotalnya. Tanpa ini, angka "Bank & tunai" di
    // kartu cuma angka -- nggak kelihatan akun mana saja yang membentuknya.
    // Subtotalnya dihitung dari baris yang benar-benar tampil, jadi tetap
    // jujur waktu daftarnya lagi disaring.
    const accountGroups = useMemo(() => {
        const definitions = [
            { key: GROUP_CASH, label: "Bank & tunai", dot: "bg-emerald-400" },
            { key: GROUP_INVESTMENT, label: "Investasi", dot: "bg-blue-500" },
            { key: GROUP_WALLET, label: "E-wallet & lainnya", dot: "bg-blue-600" },
        ];

        const counted = regularAccounts.filter((acc) => !isExcludedAccount(acc));
        const excluded = regularAccounts.filter((acc) => isExcludedAccount(acc));

        const groups = definitions
            .map((definition) => {
                const members = counted.filter(
                    (acc) => getAccountGroup(acc) === definition.key
                );
                return {
                    ...definition,
                    members,
                    total: members.reduce((sum, acc) => sum + acc.balance, 0),
                };
            })
            .filter((group) => group.members.length > 0);

        if (excluded.length > 0) {
            groups.push({
                key: "excluded",
                label: "Piutang",
                dot: "bg-slate-300",
                note: "Tidak dihitung sebagai kekayaan",
                members: excluded,
                total: excluded.reduce((sum, acc) => sum + acc.balance, 0),
            });
        }

        return groups;
    }, [regularAccounts]);

    const creditCardAccounts = useMemo(
        () => filteredAccounts.filter((acc) => acc.type === "Kartu Kredit"),
        [filteredAccounts]
    );

    const creditCardTotals = useMemo(() => {
        const totalLimit = creditCardAccounts.reduce((sum, acc) => sum + (Number(acc.totalLimit) || 0), 0);
        // acc.balance sudah mencerminkan cicilan (transaksi "... ke N" nambah ke
        // balance kartu lewat jalur normal) -- jangan tambah installments.remainingBalance
        // lagi di sini, itu bikin double-count (lihat widget per-kartu di bawah yang
        // cuma pakai acc.balance).
        const used = creditCardAccounts.reduce((sum, acc) => sum + (Number(acc.balance) || 0), 0);
        const utilization = totalLimit > 0 ? (used / totalLimit) * 100 : 0;
        return { totalLimit, used, remaining: totalLimit - used, utilization };
    }, [creditCardAccounts, installments]);

    const handleAddSubmit = async (e) => {
        e.preventDefault();
        if (!newAccount.name.trim()) return;

        const wasSaved = await addAccount({
            name: newAccount.name,
            type: newAccount.type,
            startingBalance: parseAmount(newAccount.startingBalance),
            ...(isCreditCardForm && {
                issuer: newAccount.issuer.trim(),
                productName: newAccount.productName.trim(),
                sharesLimit: newAccount.sharesLimit,
                totalLimit: parseAmount(newAccount.totalLimit),
                dueDate: newAccount.dueDate ? Number(newAccount.dueDate) : null,
                color: newAccount.color,
            }),
        });

        if (!wasSaved) return;

        // Reset
        setNewAccount(emptyNewAccount);
        setShowAddModal(false);
    };

    const handleEditClick = (acc) => {
        setEditingId(acc.id);
        if (acc.type === "Kartu Kredit") {
            setEditCardVal({
                startingBalance: formatThousands(String(acc.balance), { allowNegative: true }),
                totalLimit: acc.totalLimit ? formatThousands(String(acc.totalLimit)) : "",
                dueDate: acc.dueDate ? String(acc.dueDate) : "",
            });
        } else {
            setEditBalanceVal(formatThousands(String(acc.balance), { allowNegative: true }));
            // Nol ditampilkan sebagai kolom KOSONG, bukan "0". Kolom berisi
            // nol mengundang orang menambahkan digit di belakangnya; kolom
            // kosong jelas belum diisi.
            setEditBudgetVal(
                Number(acc.monthlyBudget) > 0 ? formatThousands(String(acc.monthlyBudget)) : ""
            );
        }
    };

    const handleEditSave = async (acc) => {
        if (acc.type === "Kartu Kredit") {
            const wasSaved = await updateAccountFields(acc.id, {
                startingBalance: parseAmount(editCardVal.startingBalance),
                totalLimit: parseAmount(editCardVal.totalLimit),
                dueDate: editCardVal.dueDate ? Number(editCardVal.dueDate) : null,
            });
            if (wasSaved) {
                setEditingId(null);
            }
            return;
        }

        // Jatah disimpan duluan dan hanya kalau memang berubah: saldo lewat
        // endpoint-nya sendiri, jadi menembakkan keduanya tiap kali cuma
        // menambah satu permintaan yang tidak mengubah apa pun.
        const jatahBaru = parseAmount(editBudgetVal) || 0;
        if (jatahBaru !== (Number(acc.monthlyBudget) || 0)) {
            await updateAccountFields(acc.id, { monthlyBudget: jatahBaru });
        }

        const parsedVal = parseAmount(editBalanceVal);
        const wasSaved = await updateStartingBalance(acc.id, parsedVal);
        if (wasSaved) {
            setEditingId(null);
        }
    };

    const handleEditCancel = () => {
        setEditingId(null);
    };

    const handlePaymentSubmit = async (e) => {
        e.preventDefault();
        if (!paymentAccountId || !paymentForm.amount || !paymentForm.date) return;

        const amount = parseAmount(paymentForm.amount);
        if (amount <= 0) return;

        setPaymentLoading(true);
        try {
            // Lewat payCreditCard, bukan fetch() telanjang: fetch langsung tidak
            // membawa Authorization header, jadi server membalas 401.
            await payCreditCard(paymentAccountId, { amount, date: paymentForm.date });

            setShowPaymentModal(false);
            setPaymentForm({ amount: "", date: new Date().toISOString().split("T")[0] });
            setPaymentAccountId(null);
        } catch (err) {
            alert("Error: " + (err.message || "Payment failed"));
        } finally {
            setPaymentLoading(false);
        }
    };

    // Helper to get corresponding icon for account type
    const getAccountIcon = (type, name) => {
        const lowerName = name.toLowerCase();
        const lowerType = type.toLowerCase();

        if (lowerType === "savings" || lowerType === "tabungan" || lowerName.includes("saving")) {
            return PiggyBank;
        }
        if (lowerType === "credit card" || lowerType === "kartu kredit" || lowerName.includes("credit")) {
            return CreditCard;
        }
        if (lowerType === "e-wallet" || lowerName.includes("gopay") || lowerName.includes("ovo") || lowerName.includes("dana") || lowerName.includes("shopeepay")) {
            return Wallet;
        }
        if (lowerType === "cash" || lowerType === "tunai" || lowerName.includes("cash") || lowerName.includes("tunai")) {
            return Banknote;
        }
        return Landmark;
    };

    // Helper to get soft color class for the icon background
    const getAccountColorClass = (name, type) => {
        const lowerName = name.toLowerCase();
        const lowerType = type.toLowerCase();

        if (lowerName.includes("bca")) {
            return "bg-blue-500/15 text-blue-400";
        }
        if (lowerName.includes("mandiri")) {
            return "bg-amber-500/15 text-amber-300";
        }
        if (lowerName.includes("blu")) {
            return "bg-cyan-500/15 text-cyan-300";
        }
        if (lowerName.includes("superbank")) {
            return "bg-blue-500/15 text-blue-400";
        }
        if (lowerType === "savings" || lowerType === "tabungan") {
            return "bg-emerald-500/15 text-emerald-400";
        }
        if (lowerType === "credit card") {
            return "bg-rose-500/15 text-rose-400";
        }
        if (lowerType === "cash" || lowerType === "tunai") {
            return "bg-green-500/15 text-green-400";
        }
        return "bg-slate-100 text-slate-600";
    };

    // Pemisah ribuan sambil diketik. Minus hanya untuk saldo -- limit kartu dan
    // nominal pembayaran tidak punya arti kalau negatif.
    const handleBalanceChange = (val, setter, { allowNegative = false } = {}) => {
        setter(formatThousands(val, { allowNegative }));
    };

    const renderAccountItem = (account) => {
        const IconComponent = getAccountIcon(account.type, account.name);
        const isEditing = editingId === account.id;
        const isCard = account.type === "Kartu Kredit";
        const isCardEditing = isEditing && isCard;

        return (
            <motion.div
                key={account.id}
                layout
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                className="overflow-hidden rounded-2xl border border-white/10 bg-surface/85 p-4 shadow-md backdrop-blur transition hover:shadow-lg"
            >
                <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                        <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${getAccountColorClass(account.name, account.type)}`}>
                            <IconComponent className="h-6 w-6" />
                        </div>

                        <div className="min-w-0">
                            <p className="text-base font-bold text-slate-900 truncate">
                                {account.name}
                            </p>
                            <p className="text-xs font-semibold text-slate-500">
                                {account.type} • IDR
                                {Number(account.monthlyBudget) > 0 && (
                                    <span className="ml-2 rounded-full bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-600">
                                        jatah {formatCurrency(account.monthlyBudget)}
                                    </span>
                                )}
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                        {isCardEditing ? (
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => handleEditSave(account)}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-white hover:bg-slate-800 transition"
                                >
                                    <Check className="h-4 w-4" />
                                </button>
                                <button
                                    onClick={handleEditCancel}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-surface text-slate-600 hover:bg-slate-50 transition"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>
                        ) : isEditing ? (
                            <div className="flex items-center gap-2">
                                <div className="flex items-center overflow-hidden rounded-xl border border-slate-200 bg-surface px-3 py-1.5 text-sm font-bold">
                                    <span className="mr-1 text-slate-500">Rp</span>
                                    <input
                                        value={editBalanceVal}
                                        onChange={(e) =>
                                            handleBalanceChange(e.target.value, setEditBalanceVal, {
                                                allowNegative: true,
                                            })
                                        }
                                        className="w-28 outline-none"
                                        autoFocus
                                    />
                                </div>
                                <div className="flex items-center overflow-hidden rounded-xl border border-sky-200 bg-sky-50/60 px-3 py-1.5 text-sm font-bold">
                                    <span className="mr-1 text-[10px] font-bold uppercase text-sky-600">jatah</span>
                                    <input
                                        value={editBudgetVal}
                                        onChange={(e) => setEditBudgetVal(formatThousands(e.target.value))}
                                        placeholder="0"
                                        inputMode="numeric"
                                        className="w-24 bg-transparent outline-none"
                                    />
                                </div>
                                <button
                                    onClick={() => handleEditSave(account)}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-white hover:bg-slate-800 transition"
                                >
                                    <Check className="h-4 w-4" />
                                </button>
                                <button
                                    onClick={handleEditCancel}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-surface text-slate-600 hover:bg-slate-50 transition"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>
                        ) : (
                            <div className="text-right">
                                <p className="text-base font-black text-slate-900">
                                    {formatCurrency(account.balance)}
                                </p>
                            </div>
                        )}

                        {!isEditing && (
                            <div className="flex items-center gap-1">
                                <button
                                    onClick={() => handleEditClick(account)}
                                    title="Ubah Saldo Awal"
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-100 bg-surface text-slate-500 hover:bg-slate-50 transition"
                                >
                                    <Pencil className="h-4 w-4" />
                                </button>
                                <button
                                    onClick={() => deleteAccount(account.id)}
                                    title="Hapus Akun"
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-100 bg-surface text-slate-400 hover:bg-rose-500/10 hover:text-rose-400 hover:border-rose-500/20 transition"
                                >
                                    <Trash2 className="h-4 w-4" />
                                </button>
                            </div>
                        )}
                    </div>

                </div>

                {isCardEditing ? (
                    <div className="mt-3 space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1">
                                <label className="text-xs font-bold text-slate-600">
                                    Total Limit (Rp)
                                </label>
                                <div className="flex items-center overflow-hidden rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm font-bold">
                                    <span className="mr-1 text-slate-500">Rp</span>
                                    <input
                                        value={editCardVal.totalLimit}
                                        onChange={(e) =>
                                            handleBalanceChange(e.target.value, (val) =>
                                                setEditCardVal((prev) => ({ ...prev, totalLimit: val }))
                                            )
                                        }
                                        className="w-full outline-none"
                                    />
                                </div>
                            </div>
                            <div className="space-y-1">
                                <label className="text-xs font-bold text-slate-600">
                                    Saldo Terpakai (Rp)
                                </label>
                                <div className="flex items-center overflow-hidden rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm font-bold">
                                    <span className="mr-1 text-slate-500">Rp</span>
                                    <input
                                        value={editCardVal.startingBalance}
                                        onChange={(e) =>
                                            handleBalanceChange(
                                                e.target.value,
                                                (val) =>
                                                    setEditCardVal((prev) => ({ ...prev, startingBalance: val })),
                                                { allowNegative: true }
                                            )
                                        }
                                        className="w-full outline-none"
                                    />
                                </div>
                            </div>
                        </div>
                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-600">
                                Tanggal Tutup Buku (tanggal cetak tagihan)
                            </label>
                            <input
                                value={editCardVal.dueDate}
                                onChange={(e) =>
                                    setEditCardVal((prev) => ({
                                        ...prev,
                                        dueDate: e.target.value.replace(/[^\d]/g, "").slice(0, 2),
                                    }))
                                }
                                inputMode="numeric"
                                placeholder="25"
                                className="w-full rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm font-bold outline-none"
                            />
                        </div>
                    </div>
                ) : (
                    account.type === "Kartu Kredit" && Number(account.totalLimit) > 0 && (
                        <div
                            className="mt-3 rounded-2xl p-4 text-white"
                            style={{ backgroundColor: account.color || "#0f172a" }}
                        >
                            {(() => {
                                const totalLimit = Number(account.totalLimit) || 0;
                                const used = Number(account.balance) || 0;
                                // "Used" itu angka tersimpan yang cuma bergerak lewat app.
                                // Daftar di bawah kartu dihitung ulang tiap render, jadi
                                // keduanya bisa cerita beda -- dan kalau beda, yang benar
                                // hampir selalu barisnya.
                                const recomputedUsed = recomputeCardUsed(
                                    account,
                                    accountsWithBalances,
                                    transactions
                                );
                                const usedDrift = recomputedUsed - used;
                                // Utang kartu itu dua hal yang beda: yang sudah
                                // tercetak di tagihan (tinggal dibayar) dan yang
                                // belum ditagih sama sekali. Satu angka gabungan
                                // bikin dua-duanya susah dibaca.
                                const pecah = splitCardOutstanding(
                                    account,
                                    accountsWithBalances,
                                    transactions
                                );
                                const remaining = totalLimit - used;
                                const usedPct = totalLimit > 0
                                    ? Math.min(100, Math.max(0, (used / totalLimit) * 100))
                                    : 0;

                                return (
                                    <>
                                        <div className="flex items-center justify-between">
                                            <span className="text-sm font-semibold text-white/70">
                                                Remaining limit
                                            </span>
                                            <span className="text-lg font-black">
                                                {formatCurrency(remaining)}
                                            </span>
                                        </div>
                                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                                            <div
                                                className="h-full rounded-full bg-surface"
                                                style={{ width: `${usedPct}%` }}
                                            />
                                        </div>
                                        <div className="mt-2 flex items-center justify-between text-xs font-semibold text-white/70">
                                            <span>
                                                Used {formatCurrency(used)} / {formatCurrency(totalLimit)}
                                            </span>
                                            {account.dueDate ? (
                                                <span>Tutup buku tgl {account.dueDate}</span>
                                            ) : null}
                                        </div>
                                        {pecah.ditagih.total + pecah.belumDitagih.total > 0 && (
                                            <div className="mt-3 grid grid-cols-2 gap-2">
                                                <div className="rounded-xl bg-white/10 px-3 py-2">
                                                    <p className="text-[10px] font-bold uppercase tracking-wide text-white/50">
                                                        Tagihan berjalan
                                                    </p>
                                                    <p className="text-sm font-black">
                                                        {formatCurrency(pecah.ditagih.total)}
                                                    </p>
                                                </div>
                                                <div className="rounded-xl bg-white/10 px-3 py-2">
                                                    <p className="text-[10px] font-bold uppercase tracking-wide text-white/50">
                                                        Belum ditagih
                                                    </p>
                                                    <p className="text-sm font-black">
                                                        {formatCurrency(pecah.belumDitagih.total)}
                                                    </p>
                                                </div>
                                            </div>
                                        )}
                                        {usedDrift !== 0 && (
                                            <div className="mt-3 rounded-xl bg-white/10 p-3">
                                                <p className="text-xs font-bold text-white">
                                                    Dihitung ulang dari transaksi: {formatCurrency(recomputedUsed)}
                                                </p>
                                                <p className="mt-0.5 text-[11px] font-semibold text-white/60">
                                                    Angka di atas {usedDrift > 0 ? "kurang" : "lebih"}{" "}
                                                    {formatCurrency(Math.abs(usedDrift))} dari jumlah barisnya.
                                                </p>
                                                <button
                                                    onClick={() =>
                                                        updateStartingBalance(account.id, recomputedUsed)
                                                    }
                                                    className="mt-2 w-full rounded-lg border border-white/40 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/15 transition"
                                                >
                                                    Samakan dengan transaksi
                                                </button>
                                            </div>
                                        )}
                                        {used > 0 && (
                                            <button
                                                onClick={() => {
                                                    setPaymentAccountId(account.id);
                                                    setPaymentForm({ amount: formatThousands(String(used)), date: new Date().toISOString().split("T")[0] });
                                                    setShowPaymentModal(true);
                                                }}
                                                className="mt-3 w-full rounded-lg bg-white/20 px-3 py-2 text-sm font-bold text-white hover:bg-white/30 transition"
                                            >
                                                Bayar Tagihan
                                            </button>
                                        )}
                                    </>
                                );
                            })()}
                        </div>
                    )
                )}

                {isCard && !isEditing && (() => {
                    // Mulai satu siklus ke belakang, bukan dari tutup buku terakhir.
                    // Dibatasi siklus berjalan, belanja bulan ini lenyap dari daftar
                    // tepat saat tagihannya terbit -- justru ketika paling perlu
                    // dilihat. Jendela ini memuat tagihan yang jatuh tempo sekaligus
                    // belanja sesudahnya.
                    const windowStart = getOutstandingWindowStart(
                        getStatementDay(account)
                    );
                    // Yang sudah dibayar keluar dari kartu: kartu ini menjawab
                    // "berapa yang masih harus dibayar", bukan riwayat belanja.
                    // Barisnya sendiri tidak hilang -- tetap ada di daftar
                    // transaksi dan tetap terhitung sebagai pengeluaran.
                    const cardTransactions = transactions.filter(
                        (t) =>
                            t.danaDipakai === "Spend CC" &&
                            !t.paidAt &&
                            t.date >= windowStart &&
                            findCreditCardForSource(accounts, t.source)?.id === account.id
                    );
                    if (cardTransactions.length === 0) return null;

                    const cardInstallments = installments.filter(
                        (i) => i.accountId === account.id
                    );

                    // Cari baris "ke 1" (yang nyimpen total pinjaman) di SELURUH
                    // transaksi kartu, bukan cuma yang lolos filter siklus. Angsuran
                    // pertama biasanya jatuh di siklus tagihan yang sudah lewat
                    // sementara sisanya baru ditagih bulan-bulan berikutnya -- kalau
                    // grouping bergantung pada baris itu ikut tampil, cicilan yang
                    // mulainya sebelum tutup buku ini bakal berserakan satu per satu.
                    const parentByBaseTitle = new Map();
                    cardTransactions.forEach((t) => {
                        if (Number(t.installmentTotalLoan) > 0) {
                            parentByBaseTitle.set(getInstallmentBaseTitle(t.title), t);
                        }
                    });

                    // Rencana cicilan juga menandai sebuah grup, bukan cuma baris
                    // transaksinya. Total pinjaman cuma tercatat di angsuran "ke 1",
                    // dan baris itu terhapus begitu ditandai lunas -- tanpa jalur
                    // kedua ini, melunasi angsuran pertama bikin sisa jadwalnya
                    // kehilangan kartu grup dan tampil satu-satu.
                    const installmentByBaseTitle = new Map();
                    cardInstallments.forEach((i) => {
                        installmentByBaseTitle.set(getInstallmentBaseTitle(i.name), i);
                    });

                    const groups = new Map();
                    const ungrouped = [];

                    cardTransactions.forEach((t) => {
                        const baseTitle = getInstallmentBaseTitle(t.title);
                        const parent = parentByBaseTitle.get(baseTitle);
                        const installment = installmentByBaseTitle.get(baseTitle);

                        if (!parent && !installment) {
                            ungrouped.push(t);
                            return;
                        }

                        if (!groups.has(baseTitle)) {
                            groups.set(baseTitle, {
                                parent,
                                installment,
                                // Cicilan ditampilkan sebagai jadwal utuh, bukan
                                // dipotong siklus tagihan: satu cicilan adalah satu
                                // komitmen lintas bulan, dan memotongnya bikin kartu
                                // yang mulainya sebelum tutup buku ini kelihatan
                                // kurang angsuran dibanding yang mulainya sesudah.
                                children: cardTransactions
                                    .filter(
                                        (x) => getInstallmentBaseTitle(x.title) === baseTitle
                                    )
                                    // Diurut menaik biar kebaca cicilan ke-1, ke-2, dst.
                                    .sort((a, b) =>
                                        String(a.date).localeCompare(String(b.date))
                                    ),
                            });
                        }
                    });

                    // Yang benar-benar dirender: baris lepas + seluruh angsuran tiap
                    // kartu cicilan. Jadi acuan buat angka "Riwayat Transaksi (N)"
                    // dan buat pilihan checkbox -- kalau dua-duanya masih pakai
                    // daftar yang tersaring siklus, angsuran di luar siklus bisa
                    // dicentang tapi nggak ikut kehitung.
                    const shownTransactions = [
                        ...ungrouped,
                        ...[...groups.values()].flatMap((group) => group.children),
                    ];
                    const toggleGroup = (groupKey) => {
                        setExpandedGroups((prev) => ({
                            ...prev,
                            [groupKey]: !prev[groupKey],
                        }));
                    };

                    const selectedInThisCard = shownTransactions.filter((t) =>
                        selectedPaidIds.has(t.id)
                    );
                    const selectedTotal = selectedInThisCard.reduce(
                        (sum, t) => sum + Number(t.amount || 0),
                        0
                    );

                    return (
                        <div className="mt-3 space-y-2">
                            <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                                Riwayat Transaksi ({shownTransactions.length})
                            </p>

                            {selectedInThisCard.length > 0 && (
                                <div className="flex items-center justify-between gap-3 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2">
                                    <div className="min-w-0">
                                        <p className="text-xs font-bold text-sky-200">
                                            {selectedInThisCard.length} transaksi dipilih
                                        </p>
                                        <p className="text-[11px] font-semibold text-sky-300">
                                            Total {formatCurrency(selectedTotal)}
                                        </p>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setSelectedPaidIds((prev) => {
                                                    const next = new Set(prev);
                                                    selectedInThisCard.forEach((t) => next.delete(t.id));
                                                    return next;
                                                })
                                            }
                                            className="rounded-xl border border-sky-500/30 bg-surface px-3 py-1.5 text-xs font-bold text-sky-300 hover:bg-sky-500/15 transition"
                                        >
                                            Batal
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setConfirmingPaidIds(selectedInThisCard)}
                                            className="rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-3 py-1.5 text-xs font-bold text-white shadow hover:opacity-95 transition"
                                        >
                                            Tandai Lunas
                                        </button>
                                    </div>
                                </div>
                            )}

                            {/* Grouped installments */}
                            {Array.from(groups.entries()).map(([title, { parent, children, installment }]) => {
                                const isExpanded = expandedGroups[title];

                                return (
                                    <div key={title}>
                                        <div className="flex items-center gap-1">
                                            {/* Satu kotak buat seluruh angsuran grup ini --
                                                sebelumnya tiap angsuran harus dicentang sendiri. */}
                                            <input
                                                type="checkbox"
                                                title="Pilih semua angsuran"
                                                checked={
                                                    children.length > 0 &&
                                                    children.every((t) => selectedPaidIds.has(t.id))
                                                }
                                                onChange={() =>
                                                    toggleSelectedPaidMany(children.map((t) => t.id))
                                                }
                                                className="h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 text-sky-400"
                                            />
                                            <button
                                                onClick={() => toggleGroup(title)}
                                                className="min-w-0 flex-1 flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 hover:bg-slate-100 transition text-left"
                                            >
                                                <div className="min-w-0">
                                                    <p className="truncate text-xs font-bold text-slate-700">
                                                        {title}
                                                    </p>
                                                    <p className="text-[11px] font-semibold text-slate-500">
                                                        {/* Sisanya dijumlah dari angsuran yang memang masih ada,
                                                            bukan dari installment.remainingBalance -- angka tersimpan
                                                            itu cuma berubah kalau rencananya diedit, jadi dia
                                                            ketinggalan dari barisnya sendiri. */}
                                                        {installment
                                                            ? `Sisa ${formatCurrency(
                                                                  children.reduce((sum, t) => sum + (Number(t.amount) || 0), 0)
                                                              )} dari ${formatCurrency(installment.totalLoan)}`
                                                            : `Cicilan • ${children.length}x pembayaran`}
                                                        {children.length ? ` • ${children.length}x` : ""}
                                                        {installment?.dueDate ? ` • Tgl ${installment.dueDate}` : ""}
                                                    </p>
                                                </div>
                                                <div className="flex items-center gap-2 shrink-0">
                                                    <p className="text-xs font-bold text-slate-700">
                                                        {formatCurrency(
                                                            parent?.installmentTotalLoan ??
                                                                installment?.totalLoan ??
                                                                0
                                                        )}
                                                    </p>
                                                    <svg
                                                        className={`w-4 h-4 text-slate-400 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                                                        fill="none"
                                                        stroke="currentColor"
                                                        viewBox="0 0 24 24"
                                                    >
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                                    </svg>
                                                </div>
                                            </button>
                                            {/* Lebarnya dipatok, bukan mengikuti isi. Tombol pensil
                                                cuma muncul kalau bisa diubah namanya dan tombol hapus
                                                cuma kalau ada rencana cicilannya -- tanpa lebar tetap,
                                                tiap baris berhenti di titik yang berbeda dan daftarnya
                                                terlihat bergerigi. */}
                                            <div className="flex w-[60px] shrink-0 items-center justify-end gap-1">
                                                {updateTransaction && (
                                                    <button
                                                        onClick={() =>
                                                            setRenamingGroup({
                                                                key: title,
                                                                value: title,
                                                                // Tenor rencananya lebih dipercaya daripada
                                                                // jumlah barisnya. Kalau sebagian angsuran
                                                                // belum tercatat, jumlah baris lebih pendek
                                                                // dari tenor yang sebenarnya -- CROCS tenor 3
                                                                // cuma punya 1 baris, dan mengisi kotaknya
                                                                // dengan 1 justru mengunci keadaan rusaknya.
                                                                //
                                                                // Barisnya dihitung dari SELURUH angsuran
                                                                // sejudul, bukan yang tampil di kartu --
                                                                // kartu cuma menampilkan satu jendela
                                                                // tagihan, jadi angsuran lama tidak
                                                                // kelihatan dan tenornya akan terbaca
                                                                // lebih pendek dari yang sebenarnya.
                                                                tenor: String(
                                                                    Number(installment?.remainingTerm) ||
                                                                        transactions.filter(
                                                                            (t) =>
                                                                                getInstallmentBaseTitle(t.title) ===
                                                                                title
                                                                        ).length
                                                                ),
                                                            })
                                                        }
                                                        title="Ubah nama atau tenor cicilan"
                                                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-surface text-slate-400 hover:bg-slate-50 hover:text-slate-600 transition"
                                                    >
                                                        <Pencil className="h-3.5 w-3.5" />
                                                    </button>
                                                )}
                                                {installment && (
                                                    <button
                                                        onClick={() => deleteInstallment?.(installment.id)}
                                                        title="Hapus Cicilan"
                                                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-surface text-slate-400 hover:bg-rose-500/10 hover:text-rose-400 transition"
                                                    >
                                                        <Trash2 className="h-3.5 w-3.5" />
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {renamingGroup?.key === title && (
                                            <div className="mt-1 flex items-center gap-1 rounded-xl border border-sky-500/30 bg-sky-500/10 p-2">
                                                <input
                                                    value={renamingGroup.value}
                                                    onChange={(e) =>
                                                        setRenamingGroup((prev) => ({
                                                            ...prev,
                                                            value: e.target.value,
                                                        }))
                                                    }
                                                    autoFocus
                                                    placeholder="Nama cicilan"
                                                    className="min-w-0 flex-1 rounded-lg border border-sky-500/30 bg-surface px-2 py-1.5 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-sky-500/30"
                                                />
                                                <input
                                                    value={renamingGroup.tenor ?? ""}
                                                    onChange={(e) =>
                                                        setRenamingGroup((prev) => ({
                                                            ...prev,
                                                            tenor: e.target.value
                                                                .replace(/[^\d]/g, "")
                                                                .slice(0, 2),
                                                        }))
                                                    }
                                                    inputMode="numeric"
                                                    placeholder="bln"
                                                    title="Tenor (jumlah bulan)"
                                                    className="w-12 shrink-0 rounded-lg border border-sky-500/30 bg-surface px-2 py-1.5 text-center text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-sky-500/30"
                                                />
                                                <button
                                                    type="button"
                                                    disabled={isRenamingBusy}
                                                    onClick={() => void saveGroupRename(title, installment)}
                                                    className="inline-flex h-7 shrink-0 items-center rounded-lg bg-sky-600 px-2.5 text-xs font-bold text-white hover:bg-sky-700 transition disabled:opacity-50"
                                                >
                                                    {isRenamingBusy ? "..." : "Simpan"}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setRenamingGroup(null)}
                                                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-surface text-slate-400 hover:bg-sky-500/15 transition"
                                                >
                                                    <X className="h-3.5 w-3.5" />
                                                </button>
                                            </div>
                                        )}

                                        {renamingGroup?.key === title && gagalJadwal && (
                                            <p className="mt-1 px-1 text-[11px] font-bold text-rose-500">
                                                {gagalJadwal}
                                            </p>
                                        )}

                                        {/* Pratinjau nominal baru sebelum disimpan. Mengubah tenor
                                            berarti membagi ulang total yang sama, dan orang perlu
                                            melihat angka per bulannya dulu -- bukan setelahnya. */}
                                        {renamingGroup?.key === title && (() => {
                                            const semua = transactions.filter(
                                                (t) => getInstallmentBaseTitle(t.title) === title
                                            );
                                            const rencana = jadwalUlangCicilan(
                                                semua,
                                                Number(renamingGroup.tenor) || 0,
                                                renamingGroup.value || title,
                                                {
                                                    totalPinjaman:
                                                        totalPinjamanGrup(semua, installment) || null,
                                                }
                                            );
                                            const nama = (renamingGroup.value || "nama").trim();

                                            if (!rencana.valid) {
                                                return (
                                                    <p className="mt-1 px-1 text-[11px] font-bold text-rose-500">
                                                        Isi tenornya dulu (minimal 1 bulan).
                                                    </p>
                                                );
                                            }

                                            const tenor = rencana.ubah.length + rencana.tambah.length;
                                            return (
                                                <p className="mt-1 px-1 text-[11px] font-medium text-slate-500">
                                                    {semua.length} angsuran jadi <b>{tenor}</b>:{" "}
                                                    "{nama} ke 1" … "{nama} ke {tenor}".
                                                    {" "}Total {formatCurrency(rencana.total)} tetap, per bulan jadi{" "}
                                                    <b>{formatCurrency(rencana.perBulan)}</b>
                                                    {rencana.terakhir !== rencana.perBulan
                                                        ? ` (terakhir ${formatCurrency(rencana.terakhir)})`
                                                        : ""}
                                                    .
                                                    {rencana.hapus.length
                                                        ? ` ${rencana.hapus.length} angsuran terakhir dihapus.`
                                                        : ""}
                                                </p>
                                            );
                                        })()}

                                        {isExpanded && (
                                            <div className="mt-1 ml-4 space-y-1 border-l-2 border-slate-200 pl-3">
                                                {children.map((t) => (
                                                    <div
                                                        key={t.id}
                                                        className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 bg-surface px-3 py-2"
                                                    >
                                                        <div className="min-w-0 flex-1">
                                                            <p className="truncate text-xs font-bold text-slate-700">
                                                                {t.title}
                                                            </p>
                                                            <p className="truncate text-[11px] font-semibold text-slate-500">
                                                                {t.date}
                                                                {t.time ? ` • ${t.time}` : ""}
                                                            </p>
                                                        </div>
                                                        <div className="flex shrink-0 items-center gap-2">
                                                            <p className="text-xs font-bold text-slate-700">
                                                                {formatCurrency(t.amount)}
                                                            </p>
                                                            <input
                                                                type="checkbox"
                                                                title="Tandai sudah dibayar"
                                                                checked={selectedPaidIds.has(t.id)}
                                                                onChange={() => toggleSelectedPaid(t.id)}
                                                                className="h-4 w-4 rounded border-slate-300 text-sky-400"
                                                            />
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}

                            {/* Ungrouped transactions */}
                            {/* Bentuknya ditiru PERSIS dari baris cicilan di atas: kotak
                                centang di kiri, isi di tengah, kolom aksi selebar 60px di
                                kanan. Dulu baris ini berdiri sendiri tanpa pembungkus, jadi
                                melar penuh sementara baris cicilan menjorok -- dua jenis
                                baris di daftar yang sama berhenti di tepi yang berbeda.
                                Kolom aksinya memang kosong di sini; yang penting tepinya
                                sejajar. */}
                            {ungrouped.map((t) => (
                                <div key={t.id}>
                                  <div className="flex items-center gap-1">
                                    <input
                                        type="checkbox"
                                        title="Tandai sudah dibayar"
                                        checked={selectedPaidIds.has(t.id)}
                                        onChange={() => toggleSelectedPaid(t.id)}
                                        className="h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 text-sky-400"
                                    />
                                    <div className="min-w-0 flex-1 flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
                                        <div className="min-w-0">
                                            <p className="truncate text-xs font-bold text-slate-700">
                                                {t.title}
                                            </p>
                                            <p className="text-[11px] font-semibold text-slate-500">
                                                {t.date}
                                                {t.time ? ` • ${t.time}` : ""}
                                            </p>
                                        </div>
                                        <p className="shrink-0 text-xs font-bold text-slate-700">
                                            {formatCurrency(t.amount)}
                                        </p>
                                    </div>
                                    {/* Lebarnya dipatok sama dengan baris grup cicilan
                                        supaya semua baris berakhir di garis yang sama. */}
                                    <div className="flex w-[60px] shrink-0 items-center justify-end gap-1">
                                        {updateTransaction && addTransaction && (
                                            <button
                                                onClick={() =>
                                                    setConverting(
                                                        converting?.id === t.id
                                                            ? null
                                                            : { id: t.id, tenor: "" }
                                                    )
                                                }
                                                title="Jadikan cicilan"
                                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-surface text-slate-400 hover:bg-slate-50 hover:text-slate-600 transition"
                                            >
                                                <Pencil className="h-3.5 w-3.5" />
                                            </button>
                                        )}
                                    </div>
                                  </div>

                                  {converting?.id === t.id && (() => {
                                      const tenor = Number(converting.tenor) || 0;
                                      const rencana = jadwalUlangCicilan([t], tenor, "x", {
                                          tanggalMulai: tanggalAngsuranPertama(t),
                                      });
                                      return (
                                          <>
                                              <div className="mt-1 flex items-center gap-1 rounded-xl border border-sky-500/30 bg-sky-500/10 p-2">
                                                  <span className="flex-1 truncate px-1 text-xs font-bold text-slate-600">
                                                      Jadikan cicilan berapa bulan?
                                                  </span>
                                                  <input
                                                      value={converting.tenor}
                                                      onChange={(e) =>
                                                          setConverting((prev) => ({
                                                              ...prev,
                                                              tenor: e.target.value
                                                                  .replace(/[^\d]/g, "")
                                                                  .slice(0, 2),
                                                          }))
                                                      }
                                                      autoFocus
                                                      inputMode="numeric"
                                                      placeholder="bln"
                                                      className="w-12 shrink-0 rounded-lg border border-sky-500/30 bg-surface px-2 py-1.5 text-center text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-sky-500/30"
                                                  />
                                                  <button
                                                      type="button"
                                                      disabled={isConvertBusy || tenor < 2}
                                                      onClick={() => void saveConvertToInstallment(t)}
                                                      className="inline-flex h-7 shrink-0 items-center rounded-lg bg-sky-600 px-2.5 text-xs font-bold text-white hover:bg-sky-700 transition disabled:opacity-50"
                                                  >
                                                      {isConvertBusy ? "..." : "Simpan"}
                                                  </button>
                                                  <button
                                                      type="button"
                                                      onClick={() => setConverting(null)}
                                                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-surface text-slate-400 hover:bg-sky-500/15 transition"
                                                  >
                                                      <X className="h-3.5 w-3.5" />
                                                  </button>
                                              </div>
                                              <p className="mt-1 px-1 text-[11px] font-medium text-slate-500">
                                                  {tenor < 2 ? (
                                                      "Isi jumlah bulannya, minimal 2."
                                                  ) : (
                                                      <>
                                                          {formatCurrency(t.amount)} dipecah jadi{" "}
                                                          <b>{tenor}</b> angsuran{" "}
                                                          <b>{formatCurrency(rencana.perBulan)}</b>
                                                          {rencana.terakhir !== rencana.perBulan
                                                              ? ` (terakhir ${formatCurrency(rencana.terakhir)})`
                                                              : ""}
                                                          , mulai {tanggalAngsuranPertama(t)}.
                                                      </>
                                                  )}
                                              </p>
                                          </>
                                      );
                                  })()}
                                </div>
                            ))}
                        </div>
                    );
                })()}
            </motion.div>
        );
    };

    return (
        <div className="space-y-6">
            <h1 className="text-3xl font-black tracking-tight text-slate-900">
                Akun
            </h1>

            {/* Kekayaan bersih -- menggantikan "Total Saldo Akun", yang menjumlah
                akun piutang sebagai kekayaan dan mengabaikan tagihan kartu.
                Dua angka besar yang berbeda di satu layar cuma bikin ragu. */}
            <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="overflow-hidden rounded-[2rem] border border-white/10 bg-surface/85 p-6 shadow-xl backdrop-blur md:p-8"
            >
                <p className="text-sm font-semibold text-slate-500">Kekayaan bersih</p>
                <p className="mt-1 text-4xl font-black tracking-tight text-slate-900 md:text-5xl">
                    {formatCurrency(netWorth.net)}
                </p>

                {netWorthHistory.length > 0 && (() => {
                    const positiveOf = (entry) =>
                        entry.totals[GROUP_WALLET] +
                        entry.totals[GROUP_CASH] +
                        entry.totals[GROUP_INVESTMENT];

                    const maxPositive = Math.max(
                        ...netWorthHistory.map(positiveOf),
                        1
                    );
                    const maxDebt = Math.max(
                        ...netWorthHistory.map((entry) => entry.totals[GROUP_DEBT]),
                        0
                    );

                    const width = 640;
                    const height = 200;
                    const padTop = 12;
                    const padBottom = 26;
                    const plotHeight = height - padTop - padBottom;
                    const range = maxPositive + maxDebt || 1;
                    const toY = (value) =>
                        padTop + ((maxPositive - value) * plotHeight) / range;
                    const zeroY = toY(0);

                    const slot = width / netWorthHistory.length;
                    const barWidth = Math.min(slot * 0.5, 34);
                    const centreOf = (index) => slot * index + slot / 2;

                    const stacked = [GROUP_CASH, GROUP_INVESTMENT, GROUP_WALLET];

                    return (
                        <div className="mt-6">
                            <div className="flex items-baseline justify-between gap-3">
                                <h3 className="text-base font-black text-slate-900">
                                    Pertumbuhan aset
                                </h3>
                                <p className="text-xs font-semibold text-slate-400">
                                    {netWorthHistory.length} bulan terakhir
                                </p>
                            </div>

                            <svg
                                viewBox={`0 0 ${width} ${height}`}
                                className="mt-3 w-full"
                                role="img"
                                aria-label="Grafik pertumbuhan aset per bulan"
                            >
                                <line
                                    x1="0"
                                    x2={width}
                                    y1={zeroY}
                                    y2={zeroY}
                                    stroke="#e2e8f0"
                                    strokeWidth="1"
                                />

                                {netWorthHistory.map((entry, index) => {
                                    const x = centreOf(index) - barWidth / 2;
                                    let cursor = zeroY;

                                    return (
                                        <g key={entry.month}>
                                            {stacked.map((group) => {
                                                const value = entry.totals[group];
                                                if (value <= 0) return null;
                                                const barHeight =
                                                    (value * plotHeight) / range;
                                                cursor -= barHeight;
                                                return (
                                                    <rect
                                                        key={group}
                                                        x={x}
                                                        y={cursor}
                                                        width={barWidth}
                                                        height={barHeight}
                                                        fill={
                                                            NET_WORTH_GROUPS.find(
                                                                (g) => g.key === group
                                                            ).fill
                                                        }
                                                    />
                                                );
                                            })}

                                            {entry.totals[GROUP_DEBT] > 0 && (
                                                <rect
                                                    x={x}
                                                    y={zeroY}
                                                    width={barWidth}
                                                    height={
                                                        (entry.totals[GROUP_DEBT] *
                                                            plotHeight) /
                                                        range
                                                    }
                                                    fill="#f59e0b"
                                                />
                                            )}
                                        </g>
                                    );
                                })}

                                <polyline
                                    fill="none"
                                    stroke="#0f172a"
                                    strokeWidth="2"
                                    points={netWorthHistory
                                        .map(
                                            (entry, index) =>
                                                `${centreOf(index)},${toY(entry.net)}`
                                        )
                                        .join(" ")}
                                />

                                {netWorthHistory.map((entry, index) => (
                                    <circle
                                        key={entry.month}
                                        cx={centreOf(index)}
                                        cy={toY(entry.net)}
                                        r="4"
                                        fill="#0f172a"
                                        stroke="#ffffff"
                                        strokeWidth="2"
                                    />
                                ))}

                                {netWorthHistory.map((entry, index) => (
                                    <text
                                        key={entry.month}
                                        x={centreOf(index)}
                                        y={height - 8}
                                        textAnchor="middle"
                                        className="fill-slate-400 text-[11px] font-semibold"
                                    >
                                        {formatMonthLabel(entry.month).split(" ")[0].slice(0, 3)}
                                    </text>
                                ))}
                            </svg>
                        </div>
                    );
                })()}

                <div className="mt-5 grid gap-x-6 gap-y-4 border-t border-slate-100 pt-5 sm:grid-cols-2">
                    {NET_WORTH_GROUPS.filter(
                        (group) => netWorth.members[group.key].length > 0
                    ).map((group) => (
                        <div key={group.key} className="min-w-0">
                            <p className="flex items-center gap-2 text-sm font-semibold text-slate-500">
                                <span
                                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${group.dot}`}
                                />
                                {group.label}
                            </p>
                            <p className="mt-0.5 truncate text-lg font-black text-slate-900">
                                {group.key === GROUP_DEBT ? "-" : ""}
                                {formatCurrency(netWorth.totals[group.key])}
                            </p>
                        </div>
                    ))}
                </div>

                {netWorthChange && (
                    <div className="mt-5 border-t border-slate-100 pt-5">
                        <p className="text-base font-black text-slate-900">
                            {formatMonthLabel(netWorthChange.month).split(" ")[0]}{" "}
                            {netWorthChange.amount >= 0 ? "naik" : "turun"}{" "}
                            {formatCurrency(Math.abs(netWorthChange.amount))}
                        </p>
                        <p className="text-sm font-medium text-slate-500">
                            Dari {formatMonthLabel(netWorthChange.previousMonth).split(" ")[0]}
                        </p>
                    </div>
                )}

                <p className="mt-4 text-xs leading-relaxed text-slate-400">
                    Bulan-bulan sebelumnya dihitung mundur dari catatan transaksi.
                    Akun yang saldonya diisi manual dan tidak pernah punya transaksi
                    (Bibit, CRYPTO) dianggap tetap, karena riwayat saldonya memang
                    tidak tersimpan. Akun piutang tidak dihitung sebagai kekayaan.
                </p>
            </motion.div>

            {/* List Controls */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="text-xl font-black text-slate-950">
                    Akun Saya
                </h2>

                <button
                    onClick={() => setShowAddModal(true)}
                    className="inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-surface px-5 py-3 text-sm font-bold text-slate-700 shadow-sm hover:bg-slate-50 transition active:scale-95 shrink-0"
                >
                    <Plus className="h-4 w-4 text-slate-600" />
                    Tambah
                </button>
            </div>

            {/* Search and Filter */}
            <div className="grid gap-2 sm:grid-cols-[1fr_200px]">
                <div className="relative">
                    <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />

                    <input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Cari akun..."
                        className="w-full min-w-0 rounded-2xl border border-slate-200 bg-surface py-3 pl-11 pr-4 outline-none focus:ring-2 focus:ring-sky-500/30"
                    />
                </div>

                <div className="relative flex items-center">
                    <SlidersHorizontal className="absolute left-4 h-4 w-4 text-slate-400 pointer-events-none" />
                    <select
                        value={filterType}
                        onChange={(e) => setFilterType(e.target.value)}
                        className="w-full pl-11 pr-4 py-3 rounded-2xl border border-slate-200 bg-surface outline-none focus:ring-2 focus:ring-sky-500/30 appearance-none"
                    >
                        <option value="all">Semua Tipe</option>
                        <option value="bank">Bank</option>
                        <option value="tabungan">Tabungan</option>
                        <option value="e-wallet">E-Wallet</option>
                        <option value="credit card">Kartu Kredit</option>
                        <option value="tunai">Tunai</option>
                    </select>
                </div>
            </div>

            {/* Accounts List -- dikelompokkan sesuai legenda kartu di atas */}
            {regularAccounts.length > 0 ? (
                <div className="space-y-6">
                    {accountGroups.map((group) => (
                        <div key={group.key} className="space-y-3">
                            <div className="flex min-w-0 items-baseline justify-between gap-3">
                                <div className="flex min-w-0 items-center gap-2">
                                    <span
                                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${group.dot}`}
                                    />
                                    <h3 className="truncate text-sm font-black uppercase tracking-wide text-slate-500">
                                        {group.label}
                                    </h3>
                                    {group.note && (
                                        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-500">
                                            {group.note}
                                        </span>
                                    )}
                                </div>
                                <p className="shrink-0 text-sm font-black text-slate-900">
                                    {formatCurrency(group.total)}
                                </p>
                            </div>

                            <div className="grid gap-3">
                                {group.members.map(renderAccountItem)}
                            </div>
                        </div>
                    ))}
                </div>
            ) : (
                <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-slate-500">
                    Tidak ada akun ditemukan. Klik "+ Tambah" untuk menambahkan akun baru.
                </div>
            )}

            {/* Credit Card Section */}
            {creditCardAccounts.length > 0 && (
                <div className="space-y-3">
                    <h2 className="text-xl font-black text-slate-950">
                        Credit Card
                    </h2>

                    <div className="overflow-hidden rounded-[2rem] border border-white/10 bg-gradient-to-br from-sky-700 to-blue-800 p-6 text-white shadow-xl backdrop-blur md:p-8">
                        <p className="text-xl font-black">Cards</p>

                        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                            <div className="rounded-2xl bg-white/10 p-4">
                                <p className="text-xs font-bold uppercase tracking-wide text-white/50">
                                    Total Limit
                                </p>
                                <p className="mt-1 truncate text-base font-black sm:text-lg">
                                    {formatCurrency(creditCardTotals.totalLimit)}
                                </p>
                            </div>
                            <div className="rounded-2xl bg-white/10 p-4">
                                <p className="text-xs font-bold uppercase tracking-wide text-white/50">
                                    Limit Used
                                </p>
                                <p className="mt-1 truncate text-base font-black sm:text-lg">
                                    {formatCurrency(creditCardTotals.used)}
                                </p>
                            </div>
                            <div className="rounded-2xl bg-white/10 p-4">
                                <p className="text-xs font-bold uppercase tracking-wide text-white/50">
                                    Remaining Limit
                                </p>
                                <p className="mt-1 truncate text-base font-black sm:text-lg">
                                    {formatCurrency(creditCardTotals.remaining)}
                                </p>
                            </div>
                            <div className="rounded-2xl bg-white/10 p-4">
                                <p className="text-xs font-bold uppercase tracking-wide text-white/50">
                                    Utilization
                                </p>
                                <p className="mt-1 truncate text-base font-black sm:text-lg">
                                    {creditCardTotals.utilization.toFixed(1)}%
                                </p>
                            </div>
                        </div>
                    </div>

                    <div className="grid gap-3">
                        {creditCardAccounts.map(renderAccountItem)}
                    </div>
                </div>
            )}

            {/* Modal Tambah Akun */}
            <AnimatePresence>
                {showAddModal && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-sm">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-[2rem] border border-slate-100 bg-surface p-6 shadow-2xl"
                        >
                            <div className="flex items-center justify-between mb-6">
                                <h3 className="text-xl font-black text-slate-950">
                                    Tambah Akun Baru
                                </h3>
                                <button
                                    onClick={() => setShowAddModal(false)}
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-100 bg-surface text-slate-400 hover:bg-slate-50 transition"
                                >
                                    <X className="h-5 w-5" />
                                </button>
                            </div>

                            <form onSubmit={handleAddSubmit} className="space-y-4">
                                <div className="space-y-2">
                                    <label className="text-sm font-bold text-slate-700">
                                        Nama Akun
                                    </label>
                                    <input
                                        value={newAccount.name}
                                        onChange={(e) =>
                                            setNewAccount((prev) => ({
                                                ...prev,
                                                name: e.target.value,
                                            }))
                                        }
                                        placeholder="e.g. BCA, Tabungan Haji, OVO"
                                        className="w-full rounded-2xl border border-slate-200 bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-sky-500/30 font-medium text-slate-900"
                                        required
                                    />
                                </div>

                                <div className="space-y-2">
                                    <label className="text-sm font-bold text-slate-700">
                                        Tipe Akun
                                    </label>
                                    <select
                                        value={newAccount.type}
                                        onChange={(e) =>
                                            setNewAccount((prev) => ({
                                                ...prev,
                                                type: e.target.value,
                                            }))
                                        }
                                        className="w-full rounded-2xl border border-slate-200 bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-sky-500/30 font-medium text-slate-900"
                                    >
                                        <option value="Bank">Bank</option>
                                        <option value="Tabungan">Tabungan (Savings)</option>
                                        <option value="E-Wallet">E-Wallet</option>
                                        <option value="Kartu Kredit">Kartu Kredit</option>
                                        <option value="Tunai">Tunai (Cash)</option>
                                    </select>
                                </div>

                                {isCreditCardForm ? (
                                    <>
                                        <div className="grid grid-cols-2 gap-3">
                                            <div className="space-y-2">
                                                <label className="text-sm font-bold text-slate-700">
                                                    Bank / Penerbit
                                                </label>
                                                <input
                                                    value={newAccount.issuer}
                                                    onChange={(e) =>
                                                        setNewAccount((prev) => ({
                                                            ...prev,
                                                            issuer: e.target.value,
                                                        }))
                                                    }
                                                    placeholder="Chase"
                                                    className="w-full rounded-2xl border border-slate-200 bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-sky-500/30 font-medium text-slate-900"
                                                />
                                            </div>
                                            <div className="space-y-2">
                                                <label className="text-sm font-bold text-slate-700">
                                                    Nama Produk
                                                </label>
                                                <input
                                                    value={newAccount.productName}
                                                    onChange={(e) =>
                                                        setNewAccount((prev) => ({
                                                            ...prev,
                                                            productName: e.target.value,
                                                        }))
                                                    }
                                                    placeholder="Everyday Card"
                                                    className="w-full rounded-2xl border border-slate-200 bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-sky-500/30 font-medium text-slate-900"
                                                />
                                            </div>
                                        </div>

                                        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                                            <input
                                                type="checkbox"
                                                checked={newAccount.sharesLimit}
                                                onChange={(e) =>
                                                    setNewAccount((prev) => ({
                                                        ...prev,
                                                        sharesLimit: e.target.checked,
                                                    }))
                                                }
                                                className="h-4 w-4 rounded border-slate-300 text-sky-400 focus:ring-sky-500/30"
                                            />
                                            Kartu ini berbagi limit dengan kartu lain
                                        </label>

                                        <div className="space-y-2">
                                            <label className="text-sm font-bold text-slate-700">
                                                Total Limit (Rp)
                                            </label>
                                            <div className="flex items-center overflow-hidden rounded-2xl border border-slate-200 bg-surface px-4 py-3 focus-within:ring-2 focus-within:ring-sky-500/30">
                                                <span className="mr-2 text-lg font-bold text-slate-500">Rp</span>
                                                <input
                                                    value={newAccount.totalLimit}
                                                    onChange={(e) =>
                                                        handleBalanceChange(
                                                            e.target.value,
                                                            (val) =>
                                                                setNewAccount((prev) => ({
                                                                    ...prev,
                                                                    totalLimit: val,
                                                                }))
                                                        )
                                                    }
                                                    inputMode="numeric"
                                                    placeholder="20.000.000"
                                                    className="w-full outline-none font-bold text-slate-900 text-lg"
                                                />
                                            </div>
                                        </div>

                                        <div className="space-y-2">
                                            <label className="text-sm font-bold text-slate-700">
                                                Saldo Terpakai Saat Ini (Rp)
                                            </label>
                                            <div className="flex items-center overflow-hidden rounded-2xl border border-slate-200 bg-surface px-4 py-3 focus-within:ring-2 focus-within:ring-sky-500/30">
                                                <span className="mr-2 text-lg font-bold text-slate-500">Rp</span>
                                                <input
                                                    value={newAccount.startingBalance}
                                                    onChange={(e) =>
                                                        handleBalanceChange(
                                                            e.target.value,
                                                            (val) =>
                                                                setNewAccount((prev) => ({
                                                                    ...prev,
                                                                    startingBalance: val,
                                                                })),
                                                            { allowNegative: true }
                                                        )
                                                    }
                                                    inputMode="numeric"
                                                    placeholder="0"
                                                    className="w-full outline-none font-bold text-slate-900 text-lg"
                                                />
                                            </div>
                                        </div>

                                        <div className="space-y-2">
                                            <label className="text-sm font-bold text-slate-700">
                                                Tanggal Tutup Buku (tanggal cetak tagihan)
                                            </label>
                                            <p className="text-[11px] font-semibold text-slate-400">
                                                Belanja pada atau sesudah tanggal ini masuk tagihan bulan berikutnya. Bukan tanggal jatuh tempo pembayaran.
                                            </p>
                                            <input
                                                value={newAccount.dueDate}
                                                onChange={(e) =>
                                                    setNewAccount((prev) => ({
                                                        ...prev,
                                                        dueDate: e.target.value.replace(/[^\d]/g, "").slice(0, 2),
                                                    }))
                                                }
                                                inputMode="numeric"
                                                placeholder="25"
                                                className="w-full rounded-2xl border border-slate-200 bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-sky-500/30 font-medium text-slate-900"
                                            />
                                        </div>

                                        <div className="space-y-2">
                                            <label className="text-sm font-bold text-slate-700">
                                                Warna Kartu
                                            </label>
                                            <div className="flex items-center gap-2">
                                                {CARD_COLORS.map((c) => (
                                                    <button
                                                        key={c}
                                                        type="button"
                                                        onClick={() =>
                                                            setNewAccount((prev) => ({ ...prev, color: c }))
                                                        }
                                                        style={{ backgroundColor: c }}
                                                        className={`h-9 w-9 rounded-full border-2 transition ${
                                                            newAccount.color === c
                                                                ? "border-sky-400 ring-2 ring-sky-500/30"
                                                                : "border-surface shadow"
                                                        }`}
                                                    />
                                                ))}
                                                <div className="mx-1 h-7 w-px bg-slate-200" />
                                                <label
                                                    className="relative h-9 w-9 shrink-0 cursor-pointer overflow-hidden rounded-full border-2 border-surface shadow"
                                                    style={{
                                                        background:
                                                            "conic-gradient(red, yellow, lime, cyan, blue, magenta, red)",
                                                    }}
                                                >
                                                    <input
                                                        type="color"
                                                        value={newAccount.color}
                                                        onChange={(e) =>
                                                            setNewAccount((prev) => ({
                                                                ...prev,
                                                                color: e.target.value,
                                                            }))
                                                        }
                                                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                                                    />
                                                </label>
                                            </div>
                                        </div>
                                    </>
                                ) : (
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold text-slate-700">
                                            Saldo Awal
                                        </label>
                                        <div className="flex items-center overflow-hidden rounded-2xl border border-slate-200 bg-surface px-4 py-3 focus-within:ring-2 focus-within:ring-sky-500/30">
                                            <span className="mr-2 text-lg font-bold text-slate-500">Rp</span>
                                            <input
                                                value={newAccount.startingBalance}
                                                onChange={(e) =>
                                                    handleBalanceChange(
                                                        e.target.value,
                                                        (val) =>
                                                            setNewAccount((prev) => ({
                                                                ...prev,
                                                                startingBalance: val,
                                                            })),
                                                        { allowNegative: true }
                                                    )
                                                }
                                                inputMode="numeric"
                                                placeholder="10.000.000"
                                                className="w-full outline-none font-bold text-slate-900 text-lg"
                                            />
                                        </div>
                                    </div>
                                )}

                                {error && (
                                    <p className="rounded-2xl bg-rose-500/10 px-4 py-3 text-sm font-bold text-rose-400">
                                        {error}
                                    </p>
                                )}

                                <div className="pt-4 flex gap-3">
                                    <button
                                        type="button"
                                        onClick={() => setShowAddModal(false)}
                                        className="flex-1 rounded-2xl border border-slate-200 py-3.5 text-sm font-bold text-slate-500 hover:bg-slate-50 transition"
                                    >
                                        Batal
                                    </button>
                                    <button
                                        type="submit"
                                        className="flex-1 rounded-2xl bg-gradient-to-r from-sky-500 to-blue-600 py-3.5 text-sm font-bold text-white hover:opacity-95 shadow-md hover:shadow-lg transition"
                                    >
                                        Simpan Akun
                                    </button>
                                </div>
                            </form>
                        </motion.div>
                    </div>
                )}

                {/* Confirm mark-as-paid Modal */}
                {confirmingPaidIds && confirmingPaidIds.length > 0 && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-sm">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="w-full max-w-md rounded-[2rem] border border-slate-100 bg-surface p-6 shadow-2xl"
                        >
                            <div className="flex items-center justify-between mb-4">
                                <h3 className="text-xl font-black text-slate-950">
                                    Tandai Lunas?
                                </h3>
                                <button
                                    onClick={() => setConfirmingPaidIds(null)}
                                    disabled={markingPaidLoading}
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-100 bg-surface text-slate-400 hover:bg-slate-50 transition disabled:opacity-50"
                                >
                                    <X className="h-5 w-5" />
                                </button>
                            </div>

                            <div className="max-h-48 overflow-y-auto space-y-2 mb-4">
                                {confirmingPaidIds.map((t) => (
                                    <div key={t.id} className="flex items-center justify-between gap-3">
                                        <div className="min-w-0">
                                            <p className="truncate text-sm text-slate-700">{t.title}</p>
                                            <p className="text-xs text-slate-400">
                                                {t.date}
                                                {t.time ? ` • ${t.time}` : ""}
                                            </p>
                                        </div>
                                        <p className="shrink-0 text-sm font-bold text-slate-700">
                                            {formatCurrency(t.amount)}
                                        </p>
                                    </div>
                                ))}
                            </div>

                            <div className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 mb-6">
                                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                                    Total yang harus dibayar ({confirmingPaidIds.length} transaksi)
                                </p>
                                <p className="text-2xl font-black text-slate-950">
                                    {formatCurrency(
                                        confirmingPaidIds.reduce((sum, t) => sum + Number(t.amount || 0), 0)
                                    )}
                                </p>
                            </div>

                            <p className="text-xs text-slate-400 mb-6">
                                Transaksi ini akan dihapus dari tagihan dan tidak bisa dikembalikan.
                            </p>

                            <div className="flex gap-3">
                                <button
                                    type="button"
                                    onClick={() => setConfirmingPaidIds(null)}
                                    disabled={markingPaidLoading}
                                    className="flex-1 rounded-2xl border border-slate-200 py-3.5 text-sm font-bold text-slate-500 hover:bg-slate-50 transition disabled:opacity-50"
                                >
                                    Batal
                                </button>
                                <button
                                    type="button"
                                    disabled={markingPaidLoading}
                                    onClick={async () => {
                                        if (markingPaidLoading) return;
                                        setMarkingPaidLoading(true);
                                        const ids = confirmingPaidIds.map((t) => t.id);
                                        // Sequential + awaited so a duplicate click can't
                                        // re-fire the same delete before the first one
                                        // lands -- that double-counted the balance delta.
                                        for (const id of ids) {
                                            await markTransactionPaid?.(id, true);
                                        }
                                        setSelectedPaidIds((prev) => {
                                            const next = new Set(prev);
                                            ids.forEach((id) => next.delete(id));
                                            return next;
                                        });
                                        setMarkingPaidLoading(false);
                                        setConfirmingPaidIds(null);
                                    }}
                                    className="flex-1 rounded-2xl bg-gradient-to-r from-sky-500 to-blue-600 py-3.5 text-sm font-bold text-white shadow-lg hover:opacity-95 transition disabled:opacity-50"
                                >
                                    {markingPaidLoading ? "Memproses..." : "Tandai Lunas"}
                                </button>
                            </div>
                        </motion.div>
                    </div>
                )}

                {/* Payment Modal */}
                {showPaymentModal && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-sm">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="w-full max-w-md rounded-[2rem] border border-slate-100 bg-surface p-6 shadow-2xl"
                        >
                            <div className="flex items-center justify-between mb-6">
                                <h3 className="text-xl font-black text-slate-950">
                                    Bayar Tagihan CC
                                </h3>
                                <button
                                    onClick={() => setShowPaymentModal(false)}
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-100 bg-surface text-slate-400 hover:bg-slate-50 transition"
                                >
                                    <X className="h-5 w-5" />
                                </button>
                            </div>

                            <form onSubmit={handlePaymentSubmit} className="space-y-4">
                                <div className="space-y-2">
                                    <label className="text-sm font-bold text-slate-700">
                                        Jumlah Pembayaran (Rp)
                                    </label>
                                    <div className="flex items-center overflow-hidden rounded-2xl border border-slate-200 bg-surface px-4 py-3 focus-within:ring-2 focus-within:ring-sky-500/30">
                                        <span className="mr-2 text-lg font-bold text-slate-500">Rp</span>
                                        <input
                                            value={paymentForm.amount}
                                            onChange={(e) =>
                                                handleBalanceChange(e.target.value, (val) =>
                                                    setPaymentForm((prev) => ({ ...prev, amount: val }))
                                                )
                                            }
                                            inputMode="numeric"
                                            placeholder="0"
                                            className="w-full outline-none font-bold text-slate-900 text-lg"
                                            autoFocus
                                        />
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <label className="text-sm font-bold text-slate-700">
                                        Tanggal Pembayaran
                                    </label>
                                    <input
                                        type="date"
                                        value={paymentForm.date}
                                        onChange={(e) =>
                                            setPaymentForm((prev) => ({ ...prev, date: e.target.value }))
                                        }
                                        className="w-full rounded-2xl border border-slate-200 bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-sky-500/30 font-medium text-slate-900"
                                    />
                                </div>

                                <div className="pt-4 flex gap-3">
                                    <button
                                        type="button"
                                        onClick={() => setShowPaymentModal(false)}
                                        disabled={paymentLoading}
                                        className="flex-1 rounded-2xl border border-slate-200 py-3.5 text-sm font-bold text-slate-500 hover:bg-slate-50 transition disabled:opacity-50"
                                    >
                                        Batal
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={paymentLoading}
                                        className="flex-1 rounded-2xl bg-gradient-to-r from-sky-500 to-blue-600 py-3.5 text-sm font-bold text-white hover:opacity-95 shadow-md hover:shadow-lg transition disabled:opacity-50"
                                    >
                                        {paymentLoading ? "Memproses..." : "Bayar"}
                                    </button>
                                </div>
                            </form>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>
        </div>
    );
}
