import { useState, useMemo } from "react";
import { motion } from "framer-motion";
import {
    Check,
    Pencil,
    Trash2,
    X,
} from "lucide-react";

import { Button } from "./ui/button";
import { formatCurrency, formatThousands, parseAmount } from "../utils/currency";
import { formatDisplayDate, normalizeDate, addMonthsToDate } from "../utils/date";
import { findCreditCardForSource } from "../utils/accountBalance";
import {
    formatInstallmentTitle,
    getInstallmentBaseTitle,
} from "../utils/installmentTitle";

import {
    categories,
    danaDipakaiOptions,
    fundSources,
} from "../constants/options";
import { withCurrentValue } from "../utils/optionList";
import { getFirstInstallmentMonthOffset, getStatementDay } from "../utils/billingCycle";

// Emoji + warna disamain persis sama mobile app (mobile/App.js CATEGORY_ICONS)
// biar tampilan list transaksi konsisten di web & mobile.
const categoryIcons = {
    "Account Transfer": { emoji: "🔁", bg: "#dcfce7" },
    Food: { emoji: "🍔", bg: "#ffedd5" },
    Transportation: { emoji: "🚗", bg: "#dbeafe" },
    Groceries: { emoji: "🛒", bg: "#fef9c3" },
    Utilities: { emoji: "💡", bg: "#fef3c7" },
    Entertainment: { emoji: "🎮", bg: "#fce7f3" },
    Internet: { emoji: "🌐", bg: "#cffafe" },
    Shopping: { emoji: "🛍️", bg: "#ede9fe" },
    Health: { emoji: "❤️", bg: "#ffe4e6" },
    Education: { emoji: "📚", bg: "#e0e7ff" },
    Miscellaneous: { emoji: "✨", bg: "#f1f5f9" },
};

const WEEKDAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const formatDayHeader = (dateStr) => {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dow = new Date(y, m - 1, d).getDay();
    return `${WEEKDAYS[dow]}, ${formatDisplayDate(dateStr)}`;
};

const emptyInstallmentDetails = {
    provider: "",
    totalLoan: "",
    remainingTerm: "",
    dueDate: "",
};

export default function TransactionList({
    dateGroups = [],
    deleteTransaction,
    updateTransaction,
    accounts = [],
    addInstallment,
    addTransaction,
}) {
    const [editingId, setEditingId] = useState("");
    const [paidInstallments, setPaidInstallments] = useState({});

    const transactions = useMemo(
        () => dateGroups.flatMap((group) => group.items),
        [dateGroups]
    );

    const [editForm, setEditForm] = useState({
        title: "",
        amount: "",
        category: "Food",
        source: "Mandiri",
        danaDipakai: "Spend Bulanan",
        type: "expense",
        date: "",
        time: "",
    });

    const [isInstallment, setIsInstallment] = useState(false);
    const [installmentDetails, setInstallmentDetails] = useState(emptyInstallmentDetails);

    // Simple grouping: if base title (tanpa suffix " ke N") muncul lebih dari
    // sekali = installment group. Tiap baris cicilan dikasih judul beda
    // ("Chakolab ke 1", "ke 2", dst) biar gampang dibedain di list, jadi
    // pencocokan grup harus lewat base title, bukan title persis.
    // Semua transaksi dikelompokkan per tanggal saja. Kartu ringkasan cicilan
    // yang dulu berdiri sendiri di atas daftar sudah dilepas -- jadwal cicilan
    // sudah tampil utuh di kartu kartu kredit, dan di sini ia cuma memotong
    // urutan tanggal jadi sulit dibaca.
    const dayGroupsForDisplay = useMemo(
        () => dateGroups.filter((group) => group.items.length > 0),
        [dateGroups]
    );

    // Amount = cicilan bulanan; begitu Total Harga Barang & Sisa Tenor keisi,
    // hitung otomatis (dibulatkan ke atas) biar konsisten.
    const recalcInstallmentAmount = (totalLoanVal, remainingTermVal) => {
        const totalLoanNum = parseAmount(totalLoanVal);
        const termNum = Number(remainingTermVal || "");
        if (totalLoanNum > 0 && termNum > 0) {
            setEditForm((prev) => ({ ...prev, amount: formatThousands(String(Math.ceil(totalLoanNum / termNum))) }));
        }
    };

    const openEdit = (item) => {
        setEditingId(item.id);

        setEditForm({
            title: item.title,
            amount: formatThousands(String(item.amount)),
            category: item.category,
            source: item.source,
            danaDipakai: item.danaDipakai,
            type: item.type || "expense",
            date: normalizeDate(item.date),
            time: item.time || "",
        });
        setIsInstallment(false);
        setInstallmentDetails(emptyInstallmentDetails);
    };

    const closeEdit = () => {
        setEditingId("");

        setEditForm({
            title: "",
            amount: "",
            category: "Food",
            source: "Mandiri",
            danaDipakai: "Spend Bulanan",
            type: "expense",
            date: "",
            time: "",
        });
        setIsInstallment(false);
        setInstallmentDetails(emptyInstallmentDetails);
    };

    const saveEdit = async (id) => {
        const wantsInstallment = editForm.danaDipakai === "Spend CC" && isInstallment;
        const totalLoan = parseAmount(installmentDetails.totalLoan);

        if (wantsInstallment && !totalLoan) return;

        const baseTitle = editForm.title.trim();

        // Angsuran pertama nempel di tagihan pertama SESUDAH belanja. Kartu
        // tutup buku tiap tanggal `statementDay`, jadi belanja pada/sesudah
        // tanggal itu baru ditagih bulan berikutnya -- belanja 28 Nov (tutup
        // buku 25) angsuran ke-1 nya jatuh di Desember, bukan November.
        //
        // Jalur "transaksi baru" sudah lama menggeser tanggalnya; jalur ubah
        // jadi cicilan ini belum, jadi seluruh jadwalnya maju sebulan.
        const installmentCard = wantsInstallment
            ? findCreditCardForSource(accounts, editForm.source)
            : null;
        const monthOffset = wantsInstallment
            ? getFirstInstallmentMonthOffset(
                  parseInt(String(editForm.date).split("-")[2], 10),
                  getStatementDay(installmentCard),
                  installmentDetails.dueDate
              )
            : 0;
        const firstDate = wantsInstallment
            ? addMonthsToDate(editForm.date, monthOffset)
            : editForm.date;

        const wasSaved = await updateTransaction(id, {
            ...editForm,
            date: firstDate,
            title: wantsInstallment ? formatInstallmentTitle(baseTitle, 1) : editForm.title,
            danaDipakai: editForm.type === "income" ? "" : editForm.danaDipakai,
            installmentTotalLoan: wantsInstallment ? totalLoan : null,
        });

        if (wasSaved) {
            if (wantsInstallment && addInstallment) {
                const matchedCard = findCreditCardForSource(accounts, editForm.source);
                if (matchedCard) {
                    const monthlyAmount = parseAmount(editForm.amount);
                    await addInstallment({
                        accountId: matchedCard.id,
                        transactionId: id,
                        name: baseTitle,
                        provider: installmentDetails.provider.trim(),
                        totalLoan,
                        remainingBalance: totalLoan,
                        monthlyInstallment: monthlyAmount,
                        remainingTerm: installmentDetails.remainingTerm
                            ? Number(installmentDetails.remainingTerm)
                            : null,
                        dueDate: installmentDetails.dueDate
                            ? Number(installmentDetails.dueDate)
                            : null,
                    });
                }
            }

            if (wantsInstallment && addTransaction) {
                const term = Number(installmentDetails.remainingTerm) || 1;

                for (let i = 1; i < term; i++) {
                    const dateString = addMonthsToDate(firstDate, i);

                    addTransaction({
                        ...editForm,
                        title: formatInstallmentTitle(baseTitle, i + 1),
                        date: dateString,
                        installmentTotalLoan: null,
                        type: editForm.type || "expense",
                    });
                }
            }

            closeEdit();
        }
    };

    if (!transactions.length) {
        return (
            <div className="rounded-3xl bg-slate-50 p-8 text-center text-slate-500">
                No transactions yet.
            </div>
        );
    }

    return (
        <div className="space-y-4">
            {/* Semua transaksi, dikelompokkan per tanggal (mirror mobile app) */}
            {dayGroupsForDisplay.map((dayGroup) => (
                <div key={dayGroup.date} className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                        <h3 className="text-sm font-black text-slate-600">
                            {formatDayHeader(dayGroup.date)}
                        </h3>
                        <span className="text-sm font-bold text-rose-400">
                            Total {formatCurrency(dayGroup.total)}
                        </span>
                    </div>

                    {dayGroup.items.map((item) => {
                        const isEditing = editingId === item.id;

                        const categoryData =
                            categoryIcons[item.category] ||
                            categoryIcons["Miscellaneous"];

                        return (
                            <motion.div
                                key={item.id}
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                className="overflow-hidden rounded-2xl border border-white/10 bg-surface/90 p-3.5 shadow-sm backdrop-blur"
                            >
                                {!isEditing ? (
                                    <>
                                        <div className="flex items-start justify-between gap-4">
                                            <div className="flex min-w-0 flex-1 items-start gap-3">
                                                <div
                                                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xl"
                                                    style={{
                                                        backgroundColor:
                                                            item.type === "income"
                                                                ? "#dcfce7"
                                                                : categoryData.bg,
                                                    }}
                                                >
                                                    {item.type === "income" ? "💰" : categoryData.emoji}
                                                </div>

                                                <div className="min-w-0 flex-1">
                                                    <div className="flex min-w-0 items-start justify-between gap-3">
                                                        <div className="min-w-0">
                                                            <h3 className="truncate text-base font-black text-slate-950">
                                                                {item.title}
                                                            </h3>

                                                            <p className="mt-0.5 text-xs font-semibold text-slate-500">
                                                                {item.source}
                                                                {item.type !== "income" && item.danaDipakai
                                                                    ? ` · ${item.danaDipakai}`
                                                                    : ""}
                                                                {item.time ? ` · ${item.time}` : ""}
                                                            </p>

                                                            {item.syncState === "pending" && (
                                                                <p className="mt-2 inline-flex rounded-full bg-blue-500/10 px-3 py-1 text-xs font-black text-blue-400">
                                                                    Queued for sync
                                                                </p>
                                                            )}

                                                            {item.syncState === "error" && (
                                                                <p className="mt-2 inline-flex rounded-full bg-amber-500/10 px-3 py-1 text-xs font-black text-amber-300">
                                                                    Will retry sync
                                                                </p>
                                                            )}
                                                        </div>

                                                        <div className="flex shrink-0 items-center gap-2">
                                                            <p
                                                                className={`text-right text-lg font-black ${
                                                                    item.type === "income"
                                                                        ? "text-emerald-400"
                                                                        : "text-rose-400"
                                                                }`}
                                                            >
                                                                {item.type === "income" ? "+" : "-"}
                                                                {formatCurrency(item.amount)}
                                                            </p>

                                                            <button
                                                                type="button"
                                                                onClick={() => openEdit(item)}
                                                                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-surface text-slate-400 transition hover:bg-slate-50 hover:text-slate-600 active:scale-95"
                                                                aria-label="Edit transaction"
                                                            >
                                                                <Pencil className="h-4 w-4" />
                                                            </button>

                                                            <button
                                                                type="button"
                                                                onClick={() => deleteTransaction(item.id)}
                                                                className="flex h-9 w-9 items-center justify-center rounded-xl border border-rose-500/20 bg-rose-500/10 text-rose-400 transition hover:bg-rose-500/15 hover:text-rose-400 active:scale-95"
                                                                aria-label="Delete transaction"
                                                            >
                                                                <Trash2 className="h-4 w-4" />
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>

                                    </>
                                ) : (
                            <div className="min-w-0 space-y-3 overflow-hidden">
                                <input
                                    value={editForm.title}
                                    onChange={(event) =>
                                        setEditForm((prev) => ({
                                            ...prev,
                                            title: event.target.value,
                                        }))
                                    }
                                    placeholder="Nama transaksi"
                                    className="w-full min-w-0 max-w-full rounded-2xl border-2 border-slate-100 bg-surface px-3 py-2 outline-none focus:border-sky-400"
                                />

                                <input
                                    value={editForm.amount}
                                    onChange={(event) =>
                                        setEditForm((prev) => ({
                                            ...prev,
                                            amount: formatThousands(event.target.value),
                                        }))
                                    }
                                    inputMode="numeric"
                                    placeholder="Nominal"
                                    className="w-full min-w-0 max-w-full rounded-2xl border-2 border-slate-100 bg-surface px-3 py-2 outline-none focus:border-sky-400"
                                />

                                <div className="grid min-w-0 grid-cols-[1fr_100px] gap-2">
                                    <input
                                        value={editForm.date}
                                        onChange={(event) =>
                                            setEditForm((prev) => ({
                                                ...prev,
                                                date: event.target.value,
                                            }))
                                        }
                                        type="date"
                                        style={{ WebkitAppearance: "none" }}
                                        className="w-full min-w-0 max-w-full appearance-none rounded-2xl border-2 border-slate-100 bg-surface px-3 py-2 text-base outline-none focus:border-sky-400"
                                    />
                                    <input
                                        value={editForm.time}
                                        onChange={(event) =>
                                            setEditForm((prev) => ({
                                                ...prev,
                                                time: event.target.value,
                                            }))
                                        }
                                        type="time"
                                        style={{ WebkitAppearance: "none" }}
                                        className="w-full min-w-0 max-w-full appearance-none rounded-2xl border-2 border-slate-100 bg-surface px-3 py-2 text-base outline-none focus:border-sky-400"
                                    />
                                </div>

                                <select
                                    value={editForm.category}
                                    onChange={(event) =>
                                        setEditForm((prev) => ({
                                            ...prev,
                                            category: event.target.value,
                                        }))
                                    }
                                    className="w-full min-w-0 max-w-full rounded-2xl border-2 border-slate-100 bg-surface px-3 py-2 outline-none focus:border-sky-400"
                                >
                                    {withCurrentValue(categories, editForm.category).map((item) => (
                                        <option key={item.value} value={item.value}>
                                            {item.label}
                                        </option>
                                    ))}
                                </select>

                                <select
                                    value={editForm.source}
                                    onChange={(event) =>
                                        setEditForm((prev) => ({
                                            ...prev,
                                            source: event.target.value,
                                        }))
                                    }
                                    className="w-full min-w-0 max-w-full rounded-2xl border-2 border-slate-100 bg-surface px-3 py-2 outline-none focus:border-sky-400"
                                >
                                    {withCurrentValue(fundSources, editForm.source).map((item) => (
                                        <option key={item.value} value={item.value}>
                                            {item.label}
                                        </option>
                                    ))}
                                </select>

                                {editForm.type !== "income" && (
                                    <select
                                        value={editForm.danaDipakai}
                                        onChange={(event) => {
                                            setEditForm((prev) => ({
                                                ...prev,
                                                danaDipakai: event.target.value,
                                            }));
                                            if (event.target.value !== "Spend CC") {
                                                setIsInstallment(false);
                                            }
                                        }}
                                        className="w-full min-w-0 max-w-full rounded-2xl border-2 border-slate-100 bg-surface px-3 py-2 outline-none focus:border-sky-400"
                                    >
                                        {withCurrentValue(danaDipakaiOptions, editForm.danaDipakai).map((item) => (
                                            <option key={item.value} value={item.value}>
                                                {item.label}
                                            </option>
                                        ))}
                                    </select>
                                )}

                                {editForm.type !== "income" && editForm.danaDipakai === "Spend CC" && (
                                    <div className="space-y-3 rounded-2xl border-2 border-slate-100 bg-slate-50 p-3">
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
                                                    Amount di atas dicatat sebagai cicilan bulanan. Limit kartu akan kepotong sebesar Total Harga Barang penuh.
                                                </p>

                                                <input
                                                    value={installmentDetails.provider}
                                                    onChange={(event) =>
                                                        setInstallmentDetails((prev) => ({
                                                            ...prev,
                                                            provider: event.target.value,
                                                        }))
                                                    }
                                                    placeholder="Provider (opsional)"
                                                    className="w-full min-w-0 max-w-full rounded-xl border-2 border-slate-100 bg-surface px-3 py-2 text-sm outline-none focus:border-sky-400"
                                                />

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
                                                    placeholder="Total Harga Barang (Rp)"
                                                    className="w-full min-w-0 max-w-full rounded-xl border-2 border-slate-100 bg-surface px-3 py-2 text-sm outline-none focus:border-sky-400"
                                                />

                                                <div className="grid grid-cols-2 gap-2">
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
                                                        placeholder="Sisa Tenor (bulan)"
                                                        className="w-full min-w-0 max-w-full rounded-xl border-2 border-slate-100 bg-surface px-3 py-2 text-sm outline-none focus:border-sky-400"
                                                    />
                                                    <input
                                                        value={installmentDetails.dueDate}
                                                        onChange={(event) =>
                                                            setInstallmentDetails((prev) => ({
                                                                ...prev,
                                                                dueDate: event.target.value.replace(/[^\d]/g, "").slice(0, 2),
                                                            }))
                                                        }
                                                        inputMode="numeric"
                                                        placeholder="Tgl Jatuh Tempo"
                                                        className="w-full min-w-0 max-w-full rounded-xl border-2 border-slate-100 bg-surface px-3 py-2 text-sm outline-none focus:border-sky-400"
                                                    />
                                                </div>
                                            </>
                                        )}
                                    </div>
                                )}

                                <div className="grid grid-cols-2 gap-2">
                                    <Button
                                        type="button"
                                        onClick={() => saveEdit(item.id)}
                                        className="rounded-2xl bg-gradient-to-r from-sky-500 to-blue-500 font-bold text-white"
                                    >
                                        <Check className="mr-2 h-4 w-4" />
                                        Save
                                    </Button>

                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={closeEdit}
                                        className="rounded-2xl border-slate-200 font-bold"
                                    >
                                        <X className="mr-2 h-4 w-4" />
                                        Cancel
                                    </Button>
                                </div>
                            </div>
                                )}
                            </motion.div>
                        );
                    })}
                </div>
            ))}
        </div>
    );
}
