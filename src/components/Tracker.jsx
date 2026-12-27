import { useMemo, useState, useRef, useEffect } from "react";
import {
    PlusCircle,
    Search,
    Wallet,
    FileText,
    PiggyBank,
    Pencil,
    Check,
    X,
    AlertTriangle,
    Tag,
    CreditCard,
    CalendarDays,
    Banknote,
    ArrowDownLeft,
    ArrowUpRight,
} from "lucide-react";

import { Card, CardContent } from "./ui/card";
import { Button } from "./ui/button";
import StatCard from "./StatCard";
import SelectField from "./SelectField";
import TransactionList from "./TransactionList";

import {
    categories,
    danaDipakaiOptions,
    fundSources,
    incomeCategories,
} from "../constants/options";

import {
    currentMonth,
    getTransactionMonth,
    normalizeDate,
    shiftMonth,
    today,
    addMonthsToDate,
    formatMonthLabel,
} from "../utils/date";

import { formatCurrency, formatThousands, parseAmount } from "../utils/currency";
import { findCreditCardForSource } from "../utils/accountBalance";
import {
    findDuplicateTransaction,
    compareTransactionsNewestFirst,
} from "../utils/transactions";
import {
    getBillingMonth,
    getFirstInstallmentMonthOffset,
    getStatementDay,
} from "../utils/billingCycle";
import {
    formatInstallmentTitle,
    getInstallmentBaseTitle,
} from "../utils/installmentTitle";
import { isExpense } from "../utils/report";
import { jatahPerAkun } from "../utils/budgetPerAccount";
import { withUsedValues } from "../utils/optionList";

export default function Tracker({
    transactions,
    addTransaction,
    deleteTransaction,
    updateTransaction,
    budget,
    leftBudget,
    budgetInput,
    setBudgetInput,
    saveBudget,
    accounts = [],
    addInstallment,
}) {
    // Rincian jatah per akun. Begitu jatahnya dibagi ke beberapa rekening,
    // satu angka "Sisa Budget" tidak lagi memberi tahu rekening MANA yang
    // mau jebol -- dan itu satu-satunya hal yang perlu diketahui sebelum
    // belanja berikutnya.
    const jatah = useMemo(
        () => jatahPerAkun(accounts, transactions, currentMonth(), today()),
        [accounts, transactions]
    );

    const [query, setQuery] = useState("");
    const [categoryFilter, setCategoryFilter] = useState("all");
    const [sourceFilter, setSourceFilter] = useState("all");
    const [danaFilter, setDanaFilter] = useState("all");
    const [historyPage, setHistoryPage] = useState(1);
    const [isEditingBudget, setIsEditingBudget] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const isSubmittingRef = useRef(false);

    useEffect(() => {
        if (!isSubmitting) {
            isSubmittingRef.current = false;
        }
    }, [isSubmitting]);

    const historyPageSize = 20;
    const DAILY_LIMIT = 300000;

    const activeFundSources = fundSources;

    const [form, setForm] = useState({
        title: "",
        amount: "",
        type: "expense",
        category: "Food",
        source: activeFundSources[0] || "Mandiri",
        danaDipakai: "Spend Bulanan",
        date: today(),
        time: "",
    });

    const isIncome = form.type === "income";
    const activeCategories = isIncome ? incomeCategories : categories;

    const [isInstallment, setIsInstallment] = useState(false);

    // Ganti jenis transaksi sekalian ganti kategorinya: daftar kategori
    // pemasukan dan pengeluaran nggak beririsan, jadi kategori lama pasti
    // jadi pilihan yang nggak ada di daftar baru.
    const setTransactionType = (type) => {
        setForm((prev) => ({
            ...prev,
            type,
            category: type === "income" ? incomeCategories[0] : categories[0],
        }));
        if (type === "income") setIsInstallment(false);
    };

    const [installmentDetails, setInstallmentDetails] = useState({
        provider: "",
        totalLoan: "",
        remainingTerm: "",
        dueDate: "",
    });

    // Kategori itu sifatnya "milik pembelian", bukan milik satu baris cicilan
    // doang -- jadi kalau kategori satu cicilan (mis. "Chakolab ke 2") diubah,
    // samain juga ke cicilan lain yang berasal dari pembelian yang sama
    // (dicocokkan lewat base title, tanpa suffix " ke N"), biar nggak perlu
    // edit satu-satu.
    const handleUpdateTransaction = async (id, updatedForm) => {
        const existing = transactions.find((t) => t.id === id);
        const wasSaved = await updateTransaction(id, updatedForm);

        if (wasSaved && existing && updatedForm.category !== existing.category) {
            const baseTitle = getInstallmentBaseTitle(existing.title);
            const siblings = baseTitle
                ? transactions.filter(
                      (t) => t.id !== id && getInstallmentBaseTitle(t.title) === baseTitle
                  )
                : [];
            await Promise.all(
                siblings.map((sibling) =>
                    updateTransaction(sibling.id, { ...sibling, category: updatedForm.category })
                )
            );
        }

        return wasSaved;
    };

    // Cicilan cuma ada di belanja kartu kredit -- uang masuk nggak pernah dicicil.
    const isSpendCC = !isIncome && form.danaDipakai === "Spend CC";

    // Amount = cicilan bulanan; begitu Total Harga Barang & Sisa Tenor keisi,
    // hitung otomatis (dibulatkan ke atas) biar konsisten.
    const recalcInstallmentAmount = (totalLoanVal, remainingTermVal) => {
        const totalLoanNum = parseAmount(totalLoanVal);
        const termNum = Number(remainingTermVal || "");
        if (totalLoanNum > 0 && termNum > 0) {
            setForm((prev) => ({ ...prev, amount: formatThousands(String(Math.ceil(totalLoanNum / termNum))) }));
        }
    };

    const currentMonthTransactions = useMemo(() => {
        return transactions.filter(
            (item) => getTransactionMonth(item.date) === currentMonth()
        );
    }, [transactions]);

    const selectedDateSpending = useMemo(() => {
        const selectedDate = normalizeDate(form.date);

        return transactions
            .filter((item) => normalizeDate(item.date) === selectedDate && isExpense(item))
            .reduce((sum, item) => sum + Number(item.amount), 0);
    }, [transactions, form.date]);

    // Cuma pengeluaran yang dihitung ke limit harian. Nominal yang lagi diketik
    // ikut diperhitungkan supaya peringatannya muncul sebelum disimpan, tapi
    // pemasukan tidak -- uang yang masuk bukan belanja, dan menghitungnya bikin
    // peringatan "melewati limit" nongol waktu mencatat gaji.
    // Kartu kredit tidak langsung memotong uang: belanja pada/sesudah tanggal
    // tutup buku baru tercetak di tagihan bulan berikutnya. Dihitung di sini
    // supaya form bisa bilang bulan tagihannya sebelum disimpan -- dan supaya
    // belanja yang tagihannya geser tidak ikut dijumlah ke limit hari ini.
    const kartuTagihan = isSpendCC
        ? findCreditCardForSource(
              accounts,
              activeFundSources.includes(form.source) ? form.source : (activeFundSources[0] || "Mandiri")
          )
        : null;

    const bulanTagihan = isSpendCC
        ? getBillingMonth(normalizeDate(form.date), getStatementDay(kartuTagihan))
        : "";

    const tagihanGeserBulan =
        !!bulanTagihan && bulanTagihan !== getTransactionMonth(form.date);

    const previewAmount = isIncome || tagihanGeserBulan
        ? 0
        : parseAmount(form.amount);

    const selectedDateTotalAfterInput = selectedDateSpending + previewAmount;

    const isNearDailyLimit =
        selectedDateTotalAfterInput >= DAILY_LIMIT * 0.8 &&
        selectedDateTotalAfterInput < DAILY_LIMIT;

    const isOverDailyLimit = selectedDateTotalAfterInput >= DAILY_LIMIT;

    const totals = useMemo(() => {
        const todayStr = today();

        // Cicilan yang jatuh temponya masih di depan belum benar-benar keluar
        // duitnya -- kecuali yang sudah dibayar lebih awal.
        const realised = currentMonthTransactions.filter(
            (item) => item.paidAt || normalizeDate(item.date) <= todayStr
        );

        const totalSpending = realised
            .filter(isExpense)
            .reduce((sum, item) => sum + Number(item.amount), 0);

        const totalIncome = realised
            .filter((item) => item.type === "income")
            .reduce((sum, item) => sum + Number(item.amount), 0);

        return {
            totalSpending,
            totalIncome,
            net: totalIncome - totalSpending,
            remainingBudget: Number(leftBudget) || 0,
            currentMonthTransactionCount: currentMonthTransactions.length,
        };
    }, [currentMonthTransactions, leftBudget]);

    // Dibanding bulan lalu -- angka bulan ini sendirian tidak memberi tahu
    // apakah pengeluarannya sedang naik atau turun.
    const spendingComparison = useMemo(() => {
        const prevMonth = shiftMonth(currentMonth(), -1);
        const prevTotal = transactions
            .filter(
                (item) =>
                    getTransactionMonth(item.date) === prevMonth && isExpense(item)
            )
            .reduce((sum, item) => sum + Number(item.amount), 0);

        if (prevTotal === 0) return null;

        const diff = totals.totalSpending - prevTotal;

        return {
            percent: Math.abs(Math.round((diff / prevTotal) * 100)),
            isIncrease: diff > 0,
        };
    }, [transactions, totals.totalSpending]);

    const incomeShare =
        totals.totalIncome + totals.totalSpending > 0
            ? totals.totalIncome / (totals.totalIncome + totals.totalSpending)
            : 0.5;

    // Selalu bulan berjalan, disaring atau tidak. Cakupan yang berubah-ubah
    // mengikuti ada tidaknya filter sempat dicoba dan justru membingungkan:
    // memilih satu sumber dana tiba-tiba memunculkan bulan-bulan lama yang
    // tidak diminta. Satu aturan yang sama di segala keadaan lebih mudah
    // dipercaya. Kartu statistik di atas juga per bulan, jadi keduanya sejalan.
    const filteredTransactions = useMemo(() => {
        return currentMonthTransactions
            .filter((item) => {
                const matchesQuery =
                    `${item.title} ${item.category} ${item.source} ${item.danaDipakai}`
                        .toLowerCase()
                        .includes(query.toLowerCase());

                const matchesCategory =
                    categoryFilter === "all" || item.category === categoryFilter;

                const matchesSource =
                    sourceFilter === "all" || item.source === sourceFilter;

                const matchesDana =
                    danaFilter === "all" || item.danaDipakai === danaFilter;

                return matchesQuery && matchesCategory && matchesSource && matchesDana;
            })
            .sort(compareTransactionsNewestFirst);
    }, [currentMonthTransactions, query, categoryFilter, sourceFilter, danaFilter]);

    // Dikelompokkan per tanggal dulu sebelum dipaginasi, biar transaksi di satu
    // tanggal nggak pernah kepotong jadi dua grup terpisah di dua halaman
    // (mirror dari mobile app: mobile/App.js dateGroupsAll/transactionPages).
    const dateGroupsAll = useMemo(() => {
        const groups = {};
        filteredTransactions.forEach((item) => {
            const key = normalizeDate(item.date);
            if (!groups[key]) groups[key] = [];
            groups[key].push(item);
        });
        return Object.entries(groups)
            .sort((a, b) => b[0].localeCompare(a[0]))
            .map(([date, items]) => ({
                date,
                items,
                total: items
                    .filter(isExpense)
                    .reduce((sum, item) => sum + Number(item.amount), 0),
            }));
    }, [filteredTransactions]);

    const historyPages = useMemo(() => {
        const pages = [];
        let current = [];
        let currentCount = 0;
        // Tanggal diisi dulu, baru halaman ditutup setelah kuotanya terlampaui.
        // Kalau dicek sebelum diisi, satu tanggal yang ramai memaksa tanggal
        // kecil sebelumnya berdiri sendirian -- halaman 1 sempat cuma berisi
        // satu transaksi karena tanggal berikutnya punya 23 dan tidak muat.
        dateGroupsAll.forEach((group) => {
            current.push(group);
            currentCount += group.items.length;

            if (currentCount >= historyPageSize) {
                pages.push(current);
                current = [];
                currentCount = 0;
            }
        });
        if (current.length > 0) pages.push(current);
        return pages.length > 0 ? pages : [[]];
    }, [dateGroupsAll]);

    const totalHistoryPages = historyPages.length;

    // Derive the in-range page during render instead of syncing it back via an
    // effect (avoids the extra render pass react-hooks/set-state-in-effect warns about).
    const safeHistoryPage = Math.min(Math.max(historyPage, 1), totalHistoryPages);

    const groupedPageTransactions = historyPages[safeHistoryPage - 1] || [];

    const paginatedTransactions = groupedPageTransactions.flatMap(
        (group) => group.items
    );

    // Set when addTransaction refuses a save because an equivalent row exists;
    // holds the existing row so the user can compare before deciding.
    const [duplicateWarning, setDuplicateWarning] = useState(null);

    const handleSubmit = (event) => {
        event.preventDefault();
        void submitTransaction({ allowDuplicate: false });
    };

    const submitTransaction = async ({ allowDuplicate }) => {
        if (isSubmittingRef.current) return;

        const amount = parseAmount(form.amount);
        if (!form.title.trim() || !amount) return;

        isSubmittingRef.current = true;
        setIsSubmitting(true);
        setDuplicateWarning(null);

        const activeSource = activeFundSources.includes(form.source)
            ? form.source
            : (activeFundSources[0] || "Mandiri");

        const wantsInstallment = isSpendCC && isInstallment;
        const totalLoan = parseAmount(installmentDetails.totalLoan);

        if (wantsInstallment && !totalLoan) {
            isSubmittingRef.current = false;
            setIsSubmitting(false);
            return;
        }

        try {
            let firstTransactionId = null;
            const matchedCard = findCreditCardForSource(accounts, activeSource);

            if (wantsInstallment) {
                const term = Number(installmentDetails.remainingTerm) || 1;
                const d = parseInt(form.date.split('-')[2], 10);

                // Cicilan pertama nempel di tagihan pertama setelah belanja.
                // Kartu tutup buku tiap tanggal `statementDay`, jadi belanja
                // pada/sesudah tanggal itu baru ditagih bulan berikutnya --
                // belanja 29 Agu (tutup buku 25) jatuh di Sep, Okt, Nov.
                const statementDay = getStatementDay(matchedCard);
                const monthOffset = getFirstInstallmentMonthOffset(
                    d,
                    statementDay,
                    installmentDetails.dueDate
                );

                const candidates = Array.from({ length: term }, (_, i) => ({
                    ...form,
                    title: formatInstallmentTitle(form.title, i + 1),
                    amount: amount,
                    date: addMonthsToDate(form.date, i + monthOffset),
                    id: crypto.randomUUID(),
                    source: activeSource,
                    installmentTotalLoan: i === 0 ? totalLoan : 0,
                }));

                // Check every payment before adding any, so a duplicate found
                // on the 2nd month never leaves the 1st month half-saved.
                if (!allowDuplicate) {
                    const duplicateOf = candidates
                        .map((c) => findDuplicateTransaction(transactions, c))
                        .find(Boolean);
                    if (duplicateOf) {
                        setDuplicateWarning(duplicateOf);
                        return;
                    }
                }

                firstTransactionId = candidates[0].id;
                for (const candidate of candidates) {
                    addTransaction(candidate, { allowDuplicate });
                }
            } else {
                firstTransactionId = crypto.randomUUID();
                const result = addTransaction({
                    ...form,
                    title: form.title.trim(),
                    amount: amount,
                    id: firstTransactionId,
                    source: activeSource,
                    // Pemasukan nggak "memakai" dana dari mana pun -- sama
                    // seperti di aplikasi mobile, field ini dikosongkan.
                    danaDipakai: isIncome ? "" : form.danaDipakai,
                    installmentTotalLoan: null,
                }, { allowDuplicate });

                if (result.reason === "duplicate") {
                    setDuplicateWarning(result.duplicateOf);
                    return;
                }
            }

            if (wantsInstallment && firstTransactionId) {
                if (matchedCard && addInstallment) {
                    await addInstallment({
                        accountId: matchedCard.id,
                        transactionId: firstTransactionId,
                        name: form.title.trim(),
                        provider: installmentDetails.provider.trim(),
                        totalLoan,
                        remainingBalance: totalLoan,
                        monthlyInstallment: amount,
                        remainingTerm: installmentDetails.remainingTerm
                            ? Number(installmentDetails.remainingTerm)
                            : null,
                        dueDate: installmentDetails.dueDate
                            ? Number(installmentDetails.dueDate)
                            : null,
                    });
                }
            }

            setForm({
                title: "",
                amount: "",
                type: "expense",
                category: "Food",
                source: activeFundSources[0] || "Mandiri",
                danaDipakai: "Spend Bulanan",
                date: today(),
                time: "",
            });
            setIsInstallment(false);
            setInstallmentDetails({ provider: "", totalLoan: "", remainingTerm: "", dueDate: "" });
        } catch (error) {
            console.error("Failed to add transaction:", error);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleBudgetEditOpen = () => {
        setBudgetInput(formatThousands(String(budget || "")));
        setIsEditingBudget(true);
    };

    const handleBudgetSave = (event) => {
        saveBudget(event);
        setIsEditingBudget(false);
    };

    const handleBudgetCancel = () => {
        setBudgetInput("");
        setIsEditingBudget(false);
    };

    return (
        <>
            {(isNearDailyLimit || isOverDailyLimit) && (
                <div
                    className={`rounded-[1.5rem] border p-4 text-sm font-semibold shadow-sm ${isOverDailyLimit
                            ? "border-rose-500/30 bg-rose-500/15 text-rose-300"
                            : "border-yellow-500/30 bg-yellow-500/15 text-yellow-300"
                        }`}
                >
                    <div className="flex items-start gap-3">
                        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />

                        <div>
                            <p>
                                {isOverDailyLimit
                                    ? "Pengeluaran pada tanggal ini sudah melewati limit harian."
                                    : "Pengeluaran pada tanggal ini sudah mendekati limit harian."}
                            </p>

                            <p className="mt-1 text-xs font-medium">
                                Total: {formatCurrency(selectedDateTotalAfterInput)} / Limit:{" "}
                                {formatCurrency(DAILY_LIMIT)}
                            </p>
                        </div>
                    </div>
                </div>
            )}

            <section className="grid gap-4 xl:grid-cols-3">
                {/* Warnanya sengaja dibikin sama persis dengan kartu yang sama
                    di app mobile -- pink ke ungu, teksnya putih. */}
                <Card className="h-full overflow-hidden rounded-[1.75rem] border-0 bg-gradient-to-br from-[#0d5c8a] to-[#1683c0] shadow-xl">
                    <CardContent className="flex h-full flex-col justify-center p-6">
                        <p className="text-sm font-bold text-fuchsia-200">Selisih bulan ini</p>
                        <p
                            className={`mt-2.5 text-3xl font-black tracking-tight ${
                                totals.net >= 0 ? "text-emerald-200" : "text-rose-200"
                            }`}
                        >
                            {totals.net >= 0 ? "+" : "-"}
                            {formatCurrency(Math.abs(totals.net))}
                        </p>

                        {/* Proporsi masuk vs keluar -- angka saja tidak langsung
                            memberi tahu mana yang lebih besar. */}
                        <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-white/25">
                            <div
                                className="bg-emerald-400"
                                style={{ width: `${incomeShare * 100}%` }}
                            />
                            <div
                                className="bg-rose-400"
                                style={{ width: `${(1 - incomeShare) * 100}%` }}
                            />
                        </div>

                        <div className="mt-4 grid grid-cols-2 divide-x divide-white/25">
                            <div className="pr-4">
                                <p className="flex items-center gap-1.5 text-xs font-bold text-fuchsia-200">
                                    <ArrowDownLeft className="h-3.5 w-3.5" />
                                    Pemasukan
                                </p>
                                <p className="mt-0.5 text-lg font-black text-white">
                                    {formatCurrency(totals.totalIncome)}
                                </p>
                            </div>
                            <div className="pl-4">
                                <p className="flex items-center gap-1.5 text-xs font-bold text-fuchsia-200">
                                    <ArrowUpRight className="h-3.5 w-3.5" />
                                    Pengeluaran
                                </p>
                                <p className="mt-0.5 text-lg font-black text-white">
                                    {formatCurrency(totals.totalSpending)}
                                </p>
                            </div>
                        </div>

                        {spendingComparison && (
                            <p className="mt-3.5 inline-flex self-start rounded-full bg-white/20 px-3 py-1.5 text-xs font-extrabold text-white">
                                {spendingComparison.isIncrease ? "\u25B2" : "\u25BC"}{" "}
                                {spendingComparison.percent}% pengeluaran dari bulan lalu
                            </p>
                        )}
                    </CardContent>
                </Card>

                <Card className="overflow-hidden rounded-[1.75rem] border-white/10 bg-surface/85 shadow-xl backdrop-blur">
                    <CardContent className="space-y-5 p-5">
                        <div className="flex min-w-0 items-start gap-4">
                            <div className="shrink-0 rounded-2xl bg-sky-500/15 p-3 text-sky-400">
                                <PiggyBank className="h-6 w-6" />
                            </div>

                            <div className="min-w-0 flex-1">
                                <div className="mb-2 flex items-center justify-between gap-3">
                                    <p className="text-sm font-semibold text-slate-500">
                                        Budget Manual
                                    </p>

                                    {!isEditingBudget && (
                                        <button
                                            type="button"
                                            onClick={handleBudgetEditOpen}
                                            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-surface transition hover:bg-slate-50"
                                        >
                                            <Pencil className="h-5 w-5 text-slate-600" />
                                        </button>
                                    )}
                                </div>

                                {!isEditingBudget ? (
                                    <p className="break-words text-3xl font-black tracking-tight text-slate-950 md:text-4xl">
                                        {formatCurrency(budget)}
                                    </p>
                                ) : (
                                    <form
                                        onSubmit={handleBudgetSave}
                                        className="grid min-w-0 gap-2 sm:grid-cols-[1fr_auto_auto]"
                                    >
                                        <div className="flex min-w-0 w-full items-center overflow-hidden rounded-2xl border border-slate-200 bg-surface px-4 py-3">
                                            <span className="mr-2 shrink-0 text-xl font-semibold">
                                                Rp
                                            </span>

                                            <input
                                                value={budgetInput}
                                                onChange={(event) =>
                                                    setBudgetInput(formatThousands(event.target.value))
                                                }
                                                autoFocus
                                                inputMode="numeric"
                                                placeholder="5.000.000"
                                                className="min-w-0 flex-1 bg-transparent text-xl font-bold outline-none md:text-3xl"
                                            />
                                        </div>

                                        <button
                                            type="submit"
                                            className="inline-flex h-11 w-full items-center justify-center rounded-full bg-slate-950 text-white sm:w-11"
                                        >
                                            <Check className="h-4 w-4" />
                                        </button>

                                        <button
                                            type="button"
                                            onClick={handleBudgetCancel}
                                            className="inline-flex h-11 w-full items-center justify-center rounded-full border border-slate-200 bg-surface sm:w-11"
                                        >
                                            <X className="h-4 w-4" />
                                        </button>
                                    </form>
                                )}
                            </div>
                        </div>

                        <div className="border-t border-slate-200 pt-5">
                            <div className="flex min-w-0 items-center justify-between gap-3">
                                <p className="text-base font-semibold text-slate-500">
                                    Sisa Budget
                                </p>

                                <p
                                    className={`shrink-0 text-2xl font-black tracking-tight md:text-3xl ${totals.remainingBudget < 0
                                            ? "text-rose-400"
                                            : "text-slate-950"
                                        }`}
                                >
                                    {formatCurrency(totals.remainingBudget)}
                                </p>
                            </div>
                        </div>

                        {jatah.adaJatah && (
                            <div className="border-t border-slate-200 pt-4">
                                <p className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
                                    Jatah per akun
                                </p>

                                <ul className="space-y-2.5">
                                    {jatah.rincian.map((r) => (
                                        <li key={r.account.id}>
                                            <div className="flex items-baseline justify-between gap-3">
                                                <span className="truncate text-sm font-bold text-slate-700">
                                                    {r.account.name}
                                                </span>
                                                <span
                                                    className={`shrink-0 text-sm font-black ${r.lewat ? "text-rose-500" : r.mepet ? "text-amber-500" : "text-slate-900"}`}
                                                >
                                                    {formatCurrency(r.sisa)}
                                                </span>
                                            </div>

                                            {/* Bar-nya cuma digambar kalau ada jatahnya. Akun tanpa
                                                jatah persennya tidak terdefinisi -- bukan nol, bukan
                                                seratus -- jadi bar apa pun di situ akan berbohong. */}
                                            {r.persen !== null ? (
                                                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                                                    <div
                                                        className={`h-full rounded-full ${r.lewat ? "bg-rose-500" : r.mepet ? "bg-amber-500" : "bg-sky-500"}`}
                                                        style={{ width: `${r.persen}%` }}
                                                    />
                                                </div>
                                            ) : null}

                                            <p className="mt-1 text-[11px] font-semibold text-slate-400">
                                                {r.tanpaJatah
                                                    ? `Kepakai ${formatCurrency(r.kepakai)} — akun ini tidak dianggarkan`
                                                    : `${formatCurrency(r.kepakai)} dari ${formatCurrency(r.jatah)}${r.lewat ? " — lewat jatah" : r.mepet ? " — mau habis" : ""}`}
                                            </p>
                                        </li>
                                    ))}
                                </ul>

                                {/* Belanja yang sumbernya tidak cocok akun mana pun. Tanpa
                                    baris ini, jumlah per akun tidak akan pernah sama dengan
                                    totalnya dan selisihnya tidak ada petunjuk sebabnya. */}
                                {jatah.tanpaAkun > 0 && (
                                    <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-700">
                                        {formatCurrency(jatah.tanpaAkun)} dari {jatah.barisTanpaAkun} transaksi
                                        sumbernya tidak cocok akun mana pun — ikut terhitung di total, tapi
                                        tidak masuk rincian di atas.
                                    </p>
                                )}
                            </div>
                        )}
                    </CardContent>
                </Card>

                <StatCard
                    icon={FileText}
                    label="Transactions"
                    value={`${totals.currentMonthTransactionCount} items`}
                />
            </section>

            <section className="grid gap-6 xl:grid-cols-[340px_minmax(0,1fr)]">
                <Card className="w-full min-w-0 overflow-hidden rounded-[1.75rem] border-white/10 bg-surface/85 shadow-xl backdrop-blur">
                    <CardContent className="p-5">
                        <h2 className="mb-4 text-xl font-black text-slate-950">
                            Add transaction
                        </h2>

                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1">
                                <button
                                    type="button"
                                    onClick={() => setTransactionType("expense")}
                                    className={`rounded-xl px-4 py-2.5 text-sm font-bold transition ${
                                        isIncome
                                            ? "text-slate-500 hover:text-slate-700"
                                            : "bg-sky-500 text-white shadow"
                                    }`}
                                >
                                    Pengeluaran
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setTransactionType("income")}
                                    className={`rounded-xl px-4 py-2.5 text-sm font-bold transition ${
                                        isIncome
                                            ? "bg-emerald-500 text-white shadow"
                                            : "text-slate-500 hover:text-slate-700"
                                    }`}
                                >
                                    Pemasukan
                                </button>
                            </div>

                            <label className="block min-w-0 space-y-2">
                                <span className="flex items-center gap-2 text-sm font-semibold text-slate-600">
                                    <Pencil className="h-4 w-4 text-sky-400" />
                                    Title
                                </span>

                                <input
                                    value={form.title}
                                    onChange={(event) =>
                                        setForm((prev) => ({
                                            ...prev,
                                            title: event.target.value,
                                        }))
                                    }
                                    placeholder="e.g. Groceries"
                                    className="w-full min-w-0 rounded-2xl border border-slate-200 bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-sky-500/30"
                                />
                            </label>

                            <label className="block min-w-0 space-y-2">
                                <span className="flex items-center gap-2 text-sm font-semibold text-slate-600">
                                    <Banknote className="h-4 w-4 text-blue-400" />
                                    Amount
                                </span>

                                <input
                                    value={form.amount}
                                    onChange={(event) =>
                                        setForm((prev) => ({
                                            ...prev,
                                            amount: formatThousands(event.target.value),
                                        }))
                                    }
                                    inputMode="numeric"
                                    placeholder="50.000"
                                    className="w-full min-w-0 rounded-2xl border border-slate-200 bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-sky-500/30"
                                />
                            </label>

                            <div className="grid min-w-0 gap-3 md:grid-cols-3 xl:grid-cols-1">
                                <div className="space-y-2">
                                    <span className="flex items-center gap-2 text-sm font-semibold text-slate-600">
                                        <Tag className="h-4 w-4 text-violet-300" />
                                        Category
                                    </span>

                                    <SelectField
                                        label=""
                                        value={form.category}
                                        options={activeCategories}
                                        onChange={(value) =>
                                            setForm((prev) => ({
                                                ...prev,
                                                category: value,
                                            }))
                                        }
                                    />
                                </div>

                                <div className="space-y-2">
                                    <span className="flex items-center gap-2 text-sm font-semibold text-slate-600">
                                        <CreditCard className="h-4 w-4 text-blue-400" />
                                        {isIncome ? "Masuk Ke" : "Sumber Dana"}
                                    </span>

                                    <SelectField
                                        label=""
                                        value={activeFundSources.includes(form.source) ? form.source : (activeFundSources[0] || "")}
                                        options={activeFundSources}
                                        onChange={(value) =>
                                            setForm((prev) => ({
                                                ...prev,
                                                source: value,
                                            }))
                                        }
                                    />
                                </div>

                                <div className={`space-y-2 ${isIncome ? "hidden" : ""}`}>
                                    <span className="flex items-center gap-2 text-sm font-semibold text-slate-600">
                                        <Wallet className="h-4 w-4 text-sky-400" />
                                        Dana Dipakai
                                    </span>

                                    <SelectField
                                        label=""
                                        value={form.danaDipakai}
                                        options={danaDipakaiOptions}
                                        onChange={(value) => {
                                            setForm((prev) => ({
                                                ...prev,
                                                danaDipakai: value,
                                            }));
                                            if (value !== "Spend CC") {
                                                setIsInstallment(false);
                                            }
                                        }}
                                    />
                                </div>
                            </div>

                            {isSpendCC && bulanTagihan && (
                                <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                                    <p className="text-xs font-bold text-amber-900">
                                        Masuk tagihan {formatMonthLabel(bulanTagihan)}
                                    </p>
                                    <p className="mt-0.5 text-[11px] font-semibold text-amber-700">
                                        {kartuTagihan?.name
                                            ? `${kartuTagihan.name} tutup buku tgl ${getStatementDay(kartuTagihan)}. `
                                            : `Tutup buku tgl ${getStatementDay(kartuTagihan)}. `}
                                        {tagihanGeserBulan
                                            ? "Belanja ini sudah lewat tutup buku, jadi uangnya baru keluar bulan depan -- tidak ikut dijumlah ke limit belanja hari ini."
                                            : "Belanja ini masih masuk tagihan yang sedang berjalan."}
                                    </p>
                                </div>
                            )}

                            {isSpendCC && (
                                <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                                    <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                                        <input
                                            type="checkbox"
                                            checked={isInstallment}
                                            onChange={(event) => setIsInstallment(event.target.checked)}
                                            className="h-4 w-4 rounded border-slate-300 text-sky-400 focus:ring-sky-500/30"
                                        />
                                        Ini cicilan?
                                    </label>

                                    {isInstallment && (
                                        <>
                                            <p className="text-xs font-medium text-slate-500">
                                                Transaksi akan otomatis dibuat untuk sisa tenor (bulan) ke depan. Limit kartu akan terpotong per bulan sebesar cicilan.
                                            </p>

                                            <div className="space-y-2">
                                                <span className="text-xs font-bold text-slate-600">Provider (opsional)</span>
                                                <input
                                                    value={installmentDetails.provider}
                                                    onChange={(event) =>
                                                        setInstallmentDetails((prev) => ({
                                                            ...prev,
                                                            provider: event.target.value,
                                                        }))
                                                    }
                                                    placeholder="Home Credit"
                                                    className="w-full rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500/30"
                                                />
                                            </div>

                                            <div className="space-y-2">
                                                <span className="text-xs font-bold text-slate-600">Total Harga Barang (Rp)</span>
                                                <input
                                                    value={installmentDetails.totalLoan}
                                                    onChange={(event) => {
                                                        const value = formatThousands(event.target.value);
                                                        setInstallmentDetails((prev) => ({
                                                            ...prev,
                                                            totalLoan: value,
                                                        }));
                                                        recalcInstallmentAmount(value, installmentDetails.remainingTerm);
                                                    }}
                                                    inputMode="numeric"
                                                    placeholder="3.000.000"
                                                    className="w-full rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500/30"
                                                />
                                            </div>

                                            {/* Kolomnya flex-col dan inputnya didorong ke bawah
                                                dengan mt-auto. "Tanggal Jatuh Tempo" lebih panjang
                                                dari "Sisa Tenor (bulan)", jadi di kolom sesempit ini
                                                dia bungkus jadi dua baris -- dan dengan space-y biasa
                                                input di sebelahnya ikut melorot sendirian. */}
                                            <div className="grid grid-cols-2 gap-3">
                                                <div className="flex flex-col">
                                                    <span className="mb-2 block text-xs font-bold text-slate-600">Sisa Tenor (bulan)</span>
                                                    <input
                                                        value={installmentDetails.remainingTerm}
                                                        onChange={(event) => {
                                                            const value = event.target.value.replace(/[^\d]/g, "");
                                                            setInstallmentDetails((prev) => ({
                                                                ...prev,
                                                                remainingTerm: value,
                                                            }));
                                                            recalcInstallmentAmount(installmentDetails.totalLoan, value);
                                                        }}
                                                        inputMode="numeric"
                                                        placeholder="6"
                                                        className="mt-auto w-full rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500/30"
                                                    />
                                                </div>
                                                <div className="flex flex-col">
                                                    <span className="mb-2 block text-xs font-bold text-slate-600">Tanggal Jatuh Tempo</span>
                                                    <input
                                                        value={installmentDetails.dueDate}
                                                        onChange={(event) =>
                                                            setInstallmentDetails((prev) => ({
                                                                ...prev,
                                                                dueDate: event.target.value.replace(/[^\d]/g, "").slice(0, 2),
                                                            }))
                                                        }
                                                        inputMode="numeric"
                                                        placeholder="10"
                                                        className="mt-auto w-full rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500/30"
                                                    />
                                                </div>
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}

                            {/* Sama seperti blok tenor di atas: label "Tanggal" membawa
                                ikon dan "Waktu" tidak, jadi tingginya tidak pernah persis
                                sama. Input didorong ke bawah supaya keduanya tetap sejajar. */}
                            <div className="grid min-w-0 grid-cols-[1fr_120px] gap-3">
                                <label className="flex min-w-0 flex-col">
                                    <span className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-600">
                                        <CalendarDays className="h-4 w-4 text-blue-400" />
                                        Tanggal
                                    </span>

                                    <input
                                        value={form.date}
                                        onChange={(event) =>
                                            setForm((prev) => ({
                                                ...prev,
                                                date: event.target.value,
                                            }))
                                        }
                                        type="date"
                                        style={{ WebkitAppearance: "none" }}
                                        className="mt-auto w-full min-w-0 max-w-full appearance-none rounded-2xl border border-slate-200 bg-surface px-4 py-3 text-base outline-none focus:ring-2 focus:ring-sky-500/30"
                                    />
                                </label>

                                <label className="flex min-w-0 flex-col">
                                    <span className="mb-2 text-sm font-semibold text-slate-600">
                                        Waktu
                                    </span>

                                    <input
                                        value={form.time}
                                        onChange={(event) =>
                                            setForm((prev) => ({
                                                ...prev,
                                                time: event.target.value,
                                            }))
                                        }
                                        type="time"
                                        style={{ WebkitAppearance: "none" }}
                                        className="mt-auto w-full min-w-0 max-w-full appearance-none rounded-2xl border border-slate-200 bg-surface px-3 py-3 text-base outline-none focus:ring-2 focus:ring-sky-500/30"
                                    />
                                </label>
                            </div>

                            {duplicateWarning && (
                                <div className="space-y-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
                                    <p className="text-sm font-bold text-amber-200">
                                        Transaksi serupa sudah ada
                                    </p>
                                    <p className="text-sm text-amber-200">
                                        <span className="font-semibold">{duplicateWarning.title}</span>
                                        {" • "}
                                        {formatCurrency(duplicateWarning.amount)}
                                        {" • "}
                                        {duplicateWarning.date}
                                        {duplicateWarning.time ? ` ${duplicateWarning.time}` : ""}
                                        {" • "}
                                        {duplicateWarning.source}
                                    </p>
                                    <p className="text-xs text-amber-300">
                                        Kalau ini memang pembelian yang berbeda, tetap simpan.
                                    </p>
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() => void submitTransaction({ allowDuplicate: true })}
                                            className="flex-1 rounded-xl bg-amber-600 px-3 py-2 text-sm font-bold text-white hover:bg-amber-700 transition"
                                        >
                                            Tetap simpan
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setDuplicateWarning(null)}
                                            className="flex-1 rounded-xl border border-amber-500/40 bg-surface px-3 py-2 text-sm font-bold text-amber-200 hover:bg-amber-500/15 transition"
                                        >
                                            Batal
                                        </button>
                                    </div>
                                </div>
                            )}

                            <Button
                                type="submit"
                                disabled={isSubmitting}
                                className="flex w-full items-center justify-center rounded-2xl bg-gradient-to-r from-sky-500 to-blue-600 py-6 text-base font-bold text-white shadow-lg hover:opacity-95"
                            >
                                <PlusCircle className="mr-2 h-5 w-5" />
                                {isSubmitting ? "Adding..." : "Add transaction"}
                            </Button>
                        </form>
                    </CardContent>
                </Card>

                <Card className="w-full min-w-0 min-h-[750px] overflow-hidden rounded-[1.75rem] border-white/10 bg-surface/85 shadow-xl backdrop-blur">
                    <CardContent className="p-5">
                        <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                            <h2 className="text-xl font-black text-slate-950">
                                Transactions
                            </h2>

                            <div className="grid w-full gap-2 md:grid-cols-[1fr_170px_170px_170px]">
                                <div className="relative">
                                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />

                                    <input
                                        value={query}
                                        onChange={(event) => {
                                            setQuery(event.target.value);
                                            setHistoryPage(1);
                                        }}
                                        placeholder="Search"
                                        className="w-full min-w-0 rounded-2xl border border-slate-200 bg-surface py-2 pl-9 pr-3 outline-none focus:ring-2 focus:ring-sky-500/30"
                                    />
                                </div>

                                <select
                                    value={categoryFilter}
                                    onChange={(event) => {
                                        setCategoryFilter(event.target.value);
                                        setHistoryPage(1);
                                    }}
                                    className="rounded-2xl border border-slate-200 bg-surface px-3 py-2 outline-none focus:ring-2 focus:ring-sky-500/30"
                                >
                                    <option value="all">All categories</option>

                                    {withUsedValues(categories, transactions, "category").map((category) => (
                                        <option key={category.value} value={category.value}>
                                            {category.label}
                                        </option>
                                    ))}
                                </select>

                                <select
                                    value={sourceFilter}
                                    onChange={(event) => {
                                        setSourceFilter(event.target.value);
                                        setHistoryPage(1);
                                    }}
                                    className="rounded-2xl border border-slate-200 bg-surface px-3 py-2 outline-none focus:ring-2 focus:ring-sky-500/30"
                                >
                                    <option value="all">All sources</option>

                                    {withUsedValues(activeFundSources, transactions, "source").map((source) => (
                                        <option key={source.value} value={source.value}>
                                            {source.label}
                                        </option>
                                    ))}
                                </select>

                                <select
                                    value={danaFilter}
                                    onChange={(event) => {
                                        setDanaFilter(event.target.value);
                                        setHistoryPage(1);
                                    }}
                                    className="rounded-2xl border border-slate-200 bg-surface px-3 py-2 outline-none focus:ring-2 focus:ring-sky-500/30"
                                >
                                    <option value="all">Semua dana</option>

                                    {withUsedValues(danaDipakaiOptions, transactions, "danaDipakai").map((dana) => (
                                        <option key={dana.value} value={dana.value}>
                                            {dana.label}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        <TransactionList
                            dateGroups={groupedPageTransactions}
                            deleteTransaction={deleteTransaction}
                            updateTransaction={handleUpdateTransaction}
                            accounts={accounts}
                            addInstallment={addInstallment}
                            addTransaction={addTransaction}
                        />

                        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-surface/70 p-3 text-sm">
                            <p className="font-medium text-slate-500">
                                Showing {paginatedTransactions.length} of{" "}
                                {filteredTransactions.length} transactions bulan ini
                            </p>

                            <div className="flex items-center gap-2">
                                <Button
                                    type="button"
                                    variant="outline"
                                    className="rounded-xl border-slate-200"
                                    disabled={safeHistoryPage === 1}
                                    onClick={() => setHistoryPage(safeHistoryPage - 1)}
                                >
                                    Previous
                                </Button>

                                <span className="text-slate-500">
                                    Page {safeHistoryPage} / {totalHistoryPages}
                                </span>

                                <Button
                                    type="button"
                                    variant="outline"
                                    className="rounded-xl border-slate-200"
                                    disabled={safeHistoryPage === totalHistoryPages}
                                    onClick={() => setHistoryPage(safeHistoryPage + 1)}
                                >
                                    Next
                                </Button>
                            </div>
                        </div>
                    </CardContent>
                </Card>
            </section>
        </>
    );
}
