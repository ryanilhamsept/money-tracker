import { useMemo, useState, useEffect } from "react";
import { APP_VERSION, BUILD_DATE } from "../constants/version";
import { motion } from "framer-motion";
import {
    PiggyBank,
    Home,
    PieChart,
    CalendarRange,
    Wallet,
    RefreshCw,
} from "lucide-react";

import Tracker from "../components/Tracker";
import Plan from "../components/Plan";
import MonthlyReport from "../components/MonthlyReport";
import YearlyReport from "../components/YearlyReport";
import { isExpense, totalSpentSinceStart } from "../utils/report";
import Accounts from "../components/Accounts";
import Login from "../components/Login";
import { useAccounts } from "../hooks/useAccounts";
import { useInstallments } from "../hooks/useInstallments";

import { useTransactions } from "../hooks/useTransactions";
import { useBudget } from "../hooks/useBudget";
import { formatCurrency } from "../utils/currency";
import { currentMonth, getTransactionMonth, today } from "../utils/date";
import { supabase } from "../services/supabase";
import { getInstallmentBaseTitle } from "../utils/installmentTitle";

export default function App() {
    const [activePage, setActivePage] = useState("tracker");
    const [user, setUser] = useState(null);
    const [isAuthChecking, setIsAuthChecking] = useState(true);

    useEffect(() => {
        supabase.auth.getSession().then(({ data: { session } }) => {
            setUser(session?.user ?? null);
            setIsAuthChecking(false);
        });

        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
            setUser(session?.user ?? null);
        });

        return () => subscription.unsubscribe();
    }, []);

    const {
        budget,
        budgetInput,
        setBudgetInput,
        saveBudget,
        reloadBudget,
    } = useBudget(user?.id);

    const {
        accounts,
        isLoading: isAccountsLoading,
        error: accountsError,
        addAccount,
        deleteAccount,
        updateStartingBalance,
        updateAccountFields,
        applyTransactionBalanceChange,
        syncAccountBalancesForTransaction,
        reloadAccounts,
    } = useAccounts(user?.id);

    const {
        installments,
        addInstallment,
        updateInstallment,
        deleteInstallment,
    } = useInstallments(user?.id);

    const {
        transactions,
        isLoading,
        syncStatus,
        pendingSyncCount,
        addTransaction,
        updateTransaction,
        deleteTransaction,
        markTransactionPaid,
        retryPendingSync,
        reloadTransactions,
    } = useTransactions({
        userId: user?.id,
        applyTransactionBalanceChange,
        syncAccountBalancesForTransaction,
        reloadAccounts,
    });

    const currentMonthSpendBulanan = useMemo(() => {
        return transactions
            .filter((item) => getTransactionMonth(item.date) === currentMonth() && item.danaDipakai === "Spend Bulanan" && isExpense(item))
            .reduce((sum, item) => sum + Number(item.amount), 0);
    }, [transactions]);

    const leftBudget = useMemo(() => {
        return Math.max(0, budget - currentMonthSpendBulanan);
    }, [budget, currentMonthSpendBulanan]);

    const [isManualSyncing, setIsManualSyncing] = useState(false);
    const [manualSyncStatus, setManualSyncStatus] = useState("");

    const handleManualSync = async () => {
        if (isManualSyncing) return;

        try {
            setIsManualSyncing(true);
            setManualSyncStatus(
                pendingSyncCount > 0
                    ? `Syncing ${pendingSyncCount} queued transaction...`
                    : "Fetching latest data..."
            );

            const pendingOk = await retryPendingSync({
                showStatus: false,
            }).catch(() => false);

            const [txOk, budgetOk, accountsOk] = await Promise.all([
                reloadTransactions().catch(() => false),
                reloadBudget().catch(() => false),
                reloadAccounts().catch(() => false),
            ]);

            const allOk = pendingOk && txOk && budgetOk && accountsOk;
            setManualSyncStatus(
                allOk
                    ? "All data is up to date!"
                    : "Sync done, but some sources failed to load."
            );
            setTimeout(() => setManualSyncStatus(""), 3000);
        } catch (error) {
            console.error("MANUAL SYNC ERROR:", error);
            setManualSyncStatus("Failed to sync data.");
            setTimeout(() => setManualSyncStatus(""), 3000);
        } finally {
            setIsManualSyncing(false);
        }
    };



    const totalAllTimeSpending = useMemo(
        () => totalSpentSinceStart(transactions, today()),
        [transactions]
    );

    // Ubah pemetaan satu transaksi dari laporan tahunan: kategori / sumber dana /
    // ambil dari mana, tanpa menyentuh judul, nominal, maupun tanggalnya.
    //
    // Cascade kategorinya disalin dari handleUpdateTransaction di Tracker:
    // kategori itu sifatnya milik sebuah pembelian, bukan milik satu baris
    // cicilan, jadi mengubahnya di satu angsuran berlaku untuk angsuran lain
    // dari pembelian yang sama. Pergeseran saldo akun saat sumber dananya
    // ganti sudah ditangani di dalam updateTransaction itu sendiri.
    const handleRemapTransaction = async (transaction, patch) => {
        const wasSaved = await updateTransaction(transaction.id, { ...transaction, ...patch });

        if (wasSaved && patch.category !== transaction.category) {
            const baseTitle = getInstallmentBaseTitle(transaction.title);
            const siblings = baseTitle
                ? transactions.filter(
                      (t) =>
                          t.id !== transaction.id &&
                          getInstallmentBaseTitle(t.title) === baseTitle
                  )
                : [];
            await Promise.all(
                siblings.map((sibling) =>
                    updateTransaction(sibling.id, { ...sibling, category: patch.category })
                )
            );
        }

        return wasSaved;
    };

    const handleDeleteTransaction = async (id) => {
        const deletedTx = transactions.find(t => t.id === id);
        const success = await deleteTransaction(id);
        
        if (success && deletedTx) {
            // Find linked installment by explicit ID or by matching title and amount
            const linkedInst = installments.find(inst =>
                inst.transactionId === id ||
                (getInstallmentBaseTitle(inst.name) === getInstallmentBaseTitle(deletedTx.title) && inst.monthlyInstallment === deletedTx.amount)
            );
            if (linkedInst) {
                // Nyentang lunas 1 baris cicilan = ngurangin sisa saldo cicilan
                // sebesar cicilan itu, bukan langsung hapus seluruh record.
                // Record cicilan baru bener-bener dihapus kalau ini transaksi
                // primary-nya, atau sisa saldonya udah lunas (<= 0).
                const isPrimary = linkedInst.transactionId === id;
                const newRemaining = Number(linkedInst.remainingBalance) - Number(deletedTx.amount);
                if (isPrimary || newRemaining <= 0) {
                    await deleteInstallment(linkedInst.id);
                } else {
                    await updateInstallment(linkedInst.id, { remainingBalance: newRemaining });
                }
            }
        }
        return success;
    };

    const handleDeleteInstallment = async (id) => {
        const inst = installments.find(i => i.id === id);
        const success = await deleteInstallment(id);
        
        if (success && inst) {
            // Delete the primary transaction if it exists
            if (inst.transactionId) {
                await deleteTransaction(inst.transactionId);
            }
            
            // Delete any generated future transactions that match the name and amount
            const relatedTxs = transactions.filter(t =>
                getInstallmentBaseTitle(t.title) === getInstallmentBaseTitle(inst.name) &&
                t.amount === inst.monthlyInstallment &&
                t.type === "expense" &&
                t.id !== inst.transactionId // skip if already deleted
            );
            for (const tx of relatedTxs) {
                await deleteTransaction(tx.id);
            }
        }
        return success;
    };

    const navItems = [
        {
            id: "tracker",
            label: "Tracker",
            icon: Home,
        },
        {
            id: "accounts",
            label: "Akun",
            icon: Wallet,
        },
        {
            id: "plan",
            label: "Plan",
            icon: PiggyBank,
        },
        {
            id: "report",
            label: "Bulanan",
            icon: PieChart,
        },
        {
            id: "yearly",
            label: "Tahunan",
            icon: CalendarRange,
        },
    ];

    if (isAuthChecking) {
        return (
            <main className="flex min-h-screen items-center justify-center bg-[#0b5f8d] p-4 text-white">
                <div className="space-y-4 text-center">
                    <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-sky-500/20 border-t-pink-500" />
                    <p className="text-base font-semibold">Checking session...</p>
                </div>
            </main>
        );
    }

    if (!user) {
        return <Login />;
    }

    if (isLoading || isAccountsLoading) {
        return (
            <main className="flex min-h-screen items-center justify-center bg-[#04324c] p-4 text-slate-950">
                <div className="space-y-4 text-center">
                    <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-sky-500/20 border-t-pink-500" />

                    <div>
                        <p className="text-base font-semibold">
                            Loading app data...
                        </p>

                        <p className="mt-1 text-sm text-slate-500">
                            Syncing data from database.
                        </p>
                    </div>
                </div>
            </main>
        );
    }

    return (
        <main className="min-h-screen bg-gradient-to-br from-[#02202f] via-[#04324c] to-[#021a28] p-4 pb-28 text-slate-950 md:p-8">
            <div className="mx-auto max-w-[1600px] space-y-6">
                <motion.header
                    initial={{ opacity: 0, y: -12 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="overflow-hidden rounded-[2rem] border border-white/10 bg-surface/80 p-5 shadow-xl backdrop-blur md:p-8"
                >
                    <div className="flex items-center justify-between gap-4">
                        <div className="flex min-w-0 items-center gap-2">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-lg">
                                <Wallet className="h-5 w-5" />
                            </div>

                            <div className="min-w-0">
                                <p className="truncate text-base sm:text-lg font-black tracking-tight text-slate-900">
                                    {user?.email?.split('@')[0] || "User"}'s Money Tracker
                                </p>
                                <p className="truncate text-[10px] font-semibold text-slate-400">
                                    v{APP_VERSION} &middot; {BUILD_DATE}
                                </p>
                            </div>
                        </div>

                        <button
                            onClick={() => supabase.auth.signOut()}
                            className="shrink-0 whitespace-nowrap rounded-2xl border border-slate-200 bg-surface px-3 py-2 text-xs font-bold text-slate-600 shadow-sm transition hover:bg-slate-50 hover:text-rose-400 hover:border-rose-500/20 sm:px-5 sm:py-2.5"
                        >
                            Log Out
                        </button>
                    </div>

                    <div className="mt-8 grid gap-8 xl:grid-cols-[1.5fr_0.8fr] xl:items-center">
                        <div>
                            <p className="mb-3 inline-flex rounded-full bg-sky-500/15 px-4 py-2 text-xs font-bold text-sky-400">
                                All-in-one money tracker
                            </p>

                            <h1 className="max-w-4xl text-4xl font-black leading-tight tracking-tight md:text-5xl xl:text-6xl">
                                Track your spending clearly.
                            </h1>

                            <p className="mt-4 max-w-2xl text-base font-medium text-slate-500 md:text-lg">
                                Add spending, review daily reports, and analyze monthly summaries.
                            </p>
                        </div>

                        <div className="rounded-[1.75rem] bg-gradient-to-br from-blue-600 to-sky-400 p-5 text-white shadow-xl">
                            <p className="text-sm font-semibold text-white/80">
                                Uang yang sudah keluar
                            </p>

                            <p className="mt-1 text-xs font-medium text-white/70">
                                Januari 2026 - Sekarang
                            </p>

                            <p className="mt-5 text-3xl font-black tracking-tight md:text-4xl xl:text-5xl">
                                {formatCurrency(totalAllTimeSpending)}
                            </p>

                            <div className="mt-5 h-2 overflow-hidden rounded-full bg-white/25">
                                <div className="h-full w-full rounded-full bg-surface" />
                            </div>
                        </div>
                    </div>
                </motion.header>

                <nav className="hidden grid-cols-5 gap-3 rounded-[1.5rem] border border-white/10 bg-surface/80 p-2 shadow-lg backdrop-blur md:grid">
                    {navItems.map((item) => {
                        const Icon = item.icon;

                        return (
                            <button
                                key={item.id}
                                onClick={() => setActivePage(item.id)}
                                className={`flex min-w-0 items-center justify-center gap-2 rounded-2xl px-4 py-4 text-sm font-bold transition ${activePage === item.id
                                        ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-lg"
                                        : "text-slate-500 hover:bg-slate-100"
                                    }`}
                            >
                                <Icon className="h-5 w-5 shrink-0" />

                                <span className="truncate">
                                    {item.label}
                                </span>
                            </button>
                        );
                    })}
                </nav>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-white/10 bg-surface/80 p-4 text-sm font-medium shadow-md backdrop-blur transition-all duration-300">
                    <div className="flex items-center gap-2.5">
                        {isManualSyncing ? (
                            <>
                                <div className="h-4 w-4 animate-spin rounded-full border-2 border-blue-500/30 border-t-indigo-600" />
                                <span className="font-semibold text-slate-700">{manualSyncStatus}</span>
                            </>
                        ) : manualSyncStatus ? (
                            <>
                                <div className="h-2 w-2 rounded-full bg-blue-600" />
                                <span className="font-semibold text-blue-400">{manualSyncStatus}</span>
                            </>
                        ) : pendingSyncCount > 0 ? (
                            <>
                                <div className="h-2 w-2 rounded-full bg-blue-600 shadow-[0_0_8px_rgba(99,102,241,0.55)] animate-pulse" />
                                <span className="font-semibold text-slate-700">
                                    {pendingSyncCount} transaction saved locally. Auto-sync is running.
                                </span>
                            </>
                        ) : syncStatus ? (
                            <>
                                <div className="h-4 w-4 animate-spin rounded-full border-2 border-blue-500/30 border-t-indigo-600" />
                                <span className="font-semibold text-slate-700">{syncStatus}</span>
                            </>
                        ) : (
                            <>
                                <div className="h-2 w-2 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.6)] animate-pulse" />
                                <span className="text-slate-500 font-medium">All data in sync with database.</span>
                            </>
                        )}
                    </div>
                    
                    <button
                        onClick={handleManualSync}
                        disabled={isLoading || isManualSyncing}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-4 py-2 text-xs font-black text-white shadow-md hover:from-sky-600 hover:to-blue-700 hover:shadow-lg active:scale-95 disabled:opacity-50 disabled:pointer-events-none transition-all duration-200 shrink-0"
                    >
                        <RefreshCw className={`h-3.5 w-3.5 ${isManualSyncing ? "animate-spin" : ""}`} />
                        {pendingSyncCount > 0
                            ? `Sync Now (${pendingSyncCount})`
                            : "Sync Now"}
                    </button>
                </div>

                {activePage === "tracker" && (
                    <Tracker
                        transactions={transactions}
                        addTransaction={addTransaction}
                        deleteTransaction={handleDeleteTransaction}
                        updateTransaction={updateTransaction}
                        budget={budget}
                        leftBudget={leftBudget}
                        budgetInput={budgetInput}
                        setBudgetInput={setBudgetInput}
                        saveBudget={saveBudget}
                        accounts={accounts}
                        addInstallment={addInstallment}
                    />
                )}

                {activePage === "accounts" && (
                    <Accounts
                        accounts={accounts}
                        error={accountsError}
                        addAccount={addAccount}
                        deleteAccount={deleteAccount}
                        updateStartingBalance={updateStartingBalance}
                        updateAccountFields={updateAccountFields}
                        addTransaction={addTransaction}
                        installments={installments}
                        deleteInstallment={handleDeleteInstallment}
                        transactions={transactions}
                        deleteTransaction={handleDeleteTransaction}
                        markTransactionPaid={markTransactionPaid}
                        updateTransaction={updateTransaction}
                        updateInstallment={updateInstallment}
                    />
                )}

                {activePage === "plan" && (
                    <Plan userId={user?.id} />
                )}

                {activePage === "report" && (
                    <MonthlyReport
                        transactions={transactions}
                        budget={budget}
                        deleteTransaction={handleDeleteTransaction}
                    />
                )}

                {activePage === "yearly" && (
                    <YearlyReport
                        transactions={transactions}
                        onRemap={handleRemapTransaction}
                        onDelete={handleDeleteTransaction}
                    />
                )}
            </div>

            <nav className="fixed bottom-4 left-1/2 z-50 grid w-[calc(100%-2rem)] max-w-md -translate-x-1/2 grid-cols-5 items-center rounded-[2rem] border border-white/10 bg-surface/90 p-2 shadow-2xl backdrop-blur md:hidden">
                {navItems.map((item) => {
                    const Icon = item.icon;

                    return (
                        <button
                            key={item.id}
                            onClick={() => setActivePage(item.id)}
                            className={`flex flex-col items-center justify-center gap-1 rounded-2xl px-3 py-3 text-xs font-bold transition ${activePage === item.id
                                    ? "bg-sky-500 text-white shadow-lg"
                                    : "text-slate-400"
                                }`}
                        >
                            <Icon className="h-5 w-5" />

                            <span>{item.label}</span>
                        </button>
                    );
                })}
            </nav>
        </main>
    );
}
