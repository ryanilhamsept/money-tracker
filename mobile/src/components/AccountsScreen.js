import React, { useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  StyleSheet,
  Modal,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
} from "react-native";
import Svg, { Rect, Line as SvgLine, Polyline, Circle, Text as SvgText } from "react-native-svg";
import { formatCurrency, formatThousands, parseAmount } from "../utils/formatters";
import { formatMonthLabel } from "../utils/date";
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
  { key: GROUP_WALLET, label: "E-wallet & lainnya", fill: "#2563eb" },
  { key: GROUP_CASH, label: "Bank & tunai", fill: "#34d399" },
  { key: GROUP_INVESTMENT, label: "Investasi", fill: "#8b5cf6" },
  { key: GROUP_DEBT, label: "Hutang & tagihan", fill: "#f59e0b" },
];
import { findCreditCardForSource } from "../utils/accountBalance";
import {
  getFirstInstallmentMonthOffset,
  getOutstandingWindowStart,
  getStatementDay,
} from "../utils/billingCycle";
import { addMonthsToDate } from "../utils/date";
import { recomputeCardUsed, splitCardOutstanding } from "../utils/creditCardUsed";
import { getInstallmentBaseTitle } from "../utils/installmentTitle";
import { jadwalUlangCicilan } from "../utils/installmentReschedule";
import Dropdown from "./Dropdown";
import { colors } from "../theme";

const ACCOUNT_TYPES = ["Bank", "Tabungan", "E-Wallet", "Kartu Kredit", "Tunai"];
const CARD_COLORS = ["#0f172a", "#1e293b", "#1d4ed8", "#78350f", "#1e3a8a"];

const generateId = () =>
  `acc-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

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

export default function AccountsScreen({ accounts, onAdd, onDelete, onUpdateBalance, onUpdateFields, installments = [], onAddInstallment, onDeleteInstallment, transactions = [], onAddTransaction, onDeleteTransaction, onMarkPaid, onUpdateTransaction, onUpdateInstallment }) {
  // Dulu nyentang satu kotak langsung nandai lunas satu baris, jadi melunasi
  // cicilan 6x berarti enam kali konfirmasi. Sekarang centangnya memilih dulu,
  // persis app web, dan pelunasannya dilakukan sekali buat semua yang dipilih.
  const [selectedPaidIds, setSelectedPaidIds] = useState(() => new Set());
  const [isMarkingPaid, setIsMarkingPaid] = useState(false);

  const toggleSelectedPaid = (id) => {
    setSelectedPaidIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Satu kotak buat seluruh angsuran grup. Kalau semuanya sudah tercentang,
  // tekan lagi buat melepas -- kotak yang sama dipakai dua arah.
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
  // transaksi biasa karena itu melempar angsuran itu keluar dari grupnya.
  // Tombol ini mengubah nama dasarnya untuk seluruh angsuran sekaligus.
  const [renamingGroup, setRenamingGroup] = useState(null);
  // Transaksi biasa yang lagi diubah jadi cicilan: { id, tenor }.
  // Cerminan dari src/components/Accounts.jsx (web).
  const [converting, setConverting] = useState(null);
  const [isConvertBusy, setIsConvertBusy] = useState(false);

  // Tanggal angsuran ke-1 kalau satu belanja diubah jadi cicilan. Bukan
  // tanggal belanjanya: belanja pada/sesudah tanggal tutup buku baru masuk
  // tagihan bulan berikutnya.
  const tanggalAngsuranPertama = (t) => {
    const kartu = findCreditCardForSource(accounts, t.source);
    const hari = parseInt(String(t.date).split("-")[2], 10);
    const geser = getFirstInstallmentMonthOffset(hari, getStatementDay(kartu));
    return addMonthsToDate(t.date, geser);
  };

  const saveConvertToInstallment = async (t) => {
    const tenor = Number(converting?.tenor) || 0;
    if (tenor < 2 || isConvertBusy) return;

    const rencana = jadwalUlangCicilan([t], tenor, getInstallmentBaseTitle(t.title), {
      tanggalMulai: tanggalAngsuranPertama(t),
      totalPinjaman: Number(t.amount) || 0,
    });
    if (!rencana.valid) return;

    setIsConvertBusy(true);
    try {
      for (const { patch } of rencana.ubah) {
        await onUpdateTransaction?.(patch);
      }
      for (const baris of rencana.tambah) {
        await onAddTransaction?.(baris);
      }

      const kartu = findCreditCardForSource(accounts, t.source);
      if (kartu && onAddInstallment) {
        await onAddInstallment({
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
  // Cerminan dari saveGroupRename di src/components/Accounts.jsx (web).
  //
  // Semua eksekusinya lewat onAddTransaction/onUpdateTransaction/
  // onDeleteTransaction -- BUKAN tulis langsung ke database. Tiga fungsi itu
  // yang menggerakkan limit kartu; melewatinya bikin angka kartu meleset.
  const saveGroupRename = async (baseTitle, installment) => {
    const nextBase = String(renamingGroup?.value || "").trim();
    if (!nextBase || isRenamingBusy) return;

    // Seluruh angsuran yang sejudul, BUKAN cuma yang tampil di kartu.
    // Kartu kredit cuma menampilkan angsuran di dalam jendela tagihan, jadi
    // angsuran awal yang sudah lewat tidak ikut terlihat -- kalau yang diubah
    // cuma itu, angsuran lama malah tertinggal dengan nama dasar yang berbeda
    // dan pecah jadi grup sendiri.
    const semuaAngsuran = transactions
      .filter((t) => getInstallmentBaseTitle(t.title) === baseTitle)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (!semuaAngsuran.length) return;

    const tenorBaru = Number(renamingGroup?.tenor) || semuaAngsuran.length;
    const rencana = jadwalUlangCicilan(semuaAngsuran, tenorBaru, nextBase);
    if (!rencana.valid) return;

    setIsRenamingBusy(true);
    try {
      // Ubah dulu, lalu tambah, baru hapus. Kalau menghapus duluan dan
      // langkah berikutnya gagal, angsuran yang sudah terhapus tidak bisa
      // dikembalikan.
      for (const { patch } of rencana.ubah) {
        await onUpdateTransaction?.(patch);
      }
      for (const baris of rencana.tambah) {
        await onAddTransaction?.(baris);
      }
      for (const id of rencana.hapus) {
        await onDeleteTransaction?.(id);
      }

      if (installment) {
        await onUpdateInstallment?.({
          ...installment,
          name: nextBase,
          remainingTerm: tenorBaru,
        });
      }
      setRenamingGroup(null);
    } finally {
      setIsRenamingBusy(false);
    }
  };
  // Nyentang = nandai lunas, BUKAN hapus. Barisnya tetap ada di daftar
  // transaksi dan tetap kehitung sebagai pengeluaran; yang hilang cuma
  // bebannya di kartu. Dikonfirmasi dulu, mirror dari dialog di app web.
  // Sekali konfirmasi buat semua yang dipilih. Dijalankan berurutan dan
  // ditunggu satu per satu -- kalau diparalelkan, dua penyesuaian saldo bisa
  // saling menimpa dan angkanya kehitung dobel.
  const confirmMarkSelectedPaid = (dipilih) => {
    if (dipilih.length === 0 || isMarkingPaid) return;
    const total = dipilih.reduce((sum, t) => sum + Number(t.amount || 0), 0);

    Alert.alert(
      "Tandai Lunas",
      `${dipilih.length} transaksi \u2022 ${formatCurrency(total)}\n\nBarisnya tetap ada di daftar transaksi, cuma keluar dari kartu ini.`,
      [
        { text: "Batal", style: "cancel" },
        {
          text: "Tandai Lunas",
          onPress: async () => {
            setIsMarkingPaid(true);
            try {
              for (const t of dipilih) {
                await onMarkPaid?.(t.id, true);
              }
              setSelectedPaidIds((prev) => {
                const next = new Set(prev);
                dipilih.forEach((t) => next.delete(t.id));
                return next;
              });
            } finally {
              setIsMarkingPaid(false);
            }
          },
        },
      ]
    );
  };

  const [searchQuery, setSearchQuery] = useState("");
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editBalanceVal, setEditBalanceVal] = useState("");
  const [editBudgetVal, setEditBudgetVal] = useState("");
  const [editCardVal, setEditCardVal] = useState({ startingBalance: "", totalLimit: "", dueDate: "" });
  const [newAccount, setNewAccount] = useState(emptyNewAccount);
  const [isSaving, setIsSaving] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentAccountId, setPaymentAccountId] = useState(null);
  const [paymentForm, setPaymentForm] = useState({ amount: "", date: new Date().toISOString().split("T")[0] });
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState({});

  const toggleGroup = (groupKey) => {
    setExpandedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  const isCreditCardForm = newAccount.type === "Kartu Kredit";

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

  const filteredAccounts = useMemo(() => {
    return accounts.filter((a) =>
      a.name.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [accounts, searchQuery]);

  const regularAccounts = useMemo(
    () => filteredAccounts.filter((a) => a.type !== "Kartu Kredit"),
    [filteredAccounts]
  );

  // Daftar akun dikelompokkan persis seperti legenda di kartu kekayaan bersih,
  // lengkap dengan subtotalnya. Tanpa ini, angka "Bank & tunai" di kartu cuma
  // angka -- nggak kelihatan akun mana saja yang membentuknya. Subtotalnya
  // dihitung dari baris yang benar-benar tampil, jadi tetap jujur waktu
  // daftarnya lagi disaring.
  const accountGroups = useMemo(() => {
    const definitions = [
      { key: GROUP_CASH, label: "Bank & tunai", fill: "#34d399" },
      { key: GROUP_INVESTMENT, label: "Investasi", fill: "#8b5cf6" },
      { key: GROUP_WALLET, label: "E-wallet & lainnya", fill: "#2563eb" },
    ];

    const counted = regularAccounts.filter((a) => !isExcludedAccount(a));
    const excluded = regularAccounts.filter((a) => isExcludedAccount(a));

    const groups = definitions
      .map((definition) => {
        const members = counted.filter((a) => getAccountGroup(a) === definition.key);
        return {
          ...definition,
          members,
          total: members.reduce(
            (sum, a) => sum + (Number(a.startingBalance) || 0),
            0
          ),
        };
      })
      .filter((group) => group.members.length > 0);

    if (excluded.length > 0) {
      groups.push({
        key: "excluded",
        label: "Piutang",
        fill: "#cbd5e1",
        note: "Tidak dihitung",
        members: excluded,
        total: excluded.reduce((sum, a) => sum + (Number(a.startingBalance) || 0), 0),
      });
    }

    return groups;
  }, [regularAccounts]);

  const creditCardAccounts = useMemo(
    () => filteredAccounts.filter((a) => a.type === "Kartu Kredit"),
    [filteredAccounts]
  );

  const creditCardTotals = useMemo(() => {
    let totalLimit = 0;
    let used = 0;

    // `starting_balance` udah nyakup semua transaksi cicilan (parent + tiap
    // cicilan bulanan dicatet lewat ledger transaksi biasa), jadi nggak perlu
    // nambahin installments.remainingBalance lagi -- itu dobel hitung.
    creditCardAccounts.forEach(a => {
        totalLimit += (Number(a.totalLimit) || 0);
        used += (Number(a.startingBalance) || 0);
    });

    const utilization = totalLimit > 0 ? (used / totalLimit) * 100 : 0;
    return { totalLimit, used, remaining: totalLimit - used, utilization };
  }, [creditCardAccounts]);

  const handleAddSubmit = async () => {
    if (!newAccount.name.trim()) return;
    setIsSaving(true);
    try {
      await onAdd({
        id: generateId(),
        name: newAccount.name.trim(),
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
      setNewAccount(emptyNewAccount);
      setShowAddModal(false);
    } finally {
      setIsSaving(false);
    }
  };

  const startEdit = (account) => {
    setEditingId(account.id);
    if (account.type === "Kartu Kredit") {
      setEditCardVal({
        startingBalance: formatThousands(account.startingBalance, { allowNegative: true }),
        totalLimit: account.totalLimit ? formatThousands(account.totalLimit) : "",
        dueDate: account.dueDate ? String(account.dueDate) : "",
      });
    } else {
      setEditBalanceVal(formatThousands(account.startingBalance, { allowNegative: true }));
      // Nol ditampilkan sebagai kolom KOSONG, bukan "0": kolom berisi nol
      // mengundang orang menambah digit di belakangnya.
      setEditBudgetVal(
        Number(account.monthlyBudget) > 0 ? formatThousands(account.monthlyBudget) : ""
      );
    }
  };

  const saveEdit = async (account) => {
    setIsSaving(true);
    try {
      if (account.type === "Kartu Kredit") {
        await onUpdateFields(account.id, {
          startingBalance: parseAmount(editCardVal.startingBalance),
          totalLimit: parseAmount(editCardVal.totalLimit),
          dueDate: editCardVal.dueDate ? Number(editCardVal.dueDate) : null,
        });
      } else {
        // Jatah lewat endpoint fields, saldo lewat endpoint-nya sendiri.
        // Jatah cuma dikirim kalau memang berubah.
        const jatahBaru = parseAmount(editBudgetVal) || 0;
        if (jatahBaru !== (Number(account.monthlyBudget) || 0)) {
          await onUpdateFields(account.id, { monthlyBudget: jatahBaru });
        }
        await onUpdateBalance(account.id, parseAmount(editBalanceVal));
      }
      setEditingId(null);
    } finally {
      setIsSaving(false);
    }
  };

  const handlePaymentSubmit = async () => {
    if (!paymentAccountId || !paymentForm.amount || !paymentForm.date) return;
    const amount = parseAmount(paymentForm.amount);
    if (amount <= 0) return;
    setPaymentLoading(true);
    try {
      const response = await fetch(`/api/accounts/${paymentAccountId}/pay-cc`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount, date: paymentForm.date }),
      });
      if (response.ok) {
        setShowPaymentModal(false);
        setPaymentForm({ amount: "", date: new Date().toISOString().split("T")[0] });
        setPaymentAccountId(null);
      } else {
        const err = await response.json();
        alert("Error: " + (err.error || "Payment failed"));
      }
    } catch (err) {
      alert("Error: " + err.message);
    } finally {
      setPaymentLoading(false);
    }
  };


  const renderAccountCard = (account) => {
    const isCard = account.type === "Kartu Kredit";
    const isEditing = editingId === account.id;
    const isCardEditing = isEditing && isCard;
    const totalLimit = Number(account.totalLimit) || 0;

    // `starting_balance` udah nyakup semua transaksi cicilan lewat ledger
    // transaksi biasa, jadi ini nggak perlu nambahin installments.remainingBalance
    // lagi (itu dobel hitung -- lihat riwayat transaksi di bawah buat rinciannya).
    const used = Number(account.startingBalance) || 0;
    // "Used" itu angka tersimpan yang cuma bergerak lewat app. Daftar di bawah
    // kartu dihitung ulang tiap render, jadi keduanya bisa cerita beda -- dan
    // kalau beda, yang benar hampir selalu barisnya. Mirror dari Accounts.jsx.
    const recomputedUsed = isCard ? recomputeCardUsed(account, accounts, transactions) : 0;
    const usedDrift = recomputedUsed - used;
    // Utang kartu itu dua hal yang beda: yang sudah tercetak di tagihan
    // (tinggal dibayar) dan yang belum ditagih sama sekali. Mirror dari
    // Accounts.jsx (web).
    const pecah = isCard
      ? splitCardOutstanding(account, accounts, transactions)
      : { ditagih: { total: 0 }, belumDitagih: { total: 0 } };
    const remaining = totalLimit - used;
    const usedPct = totalLimit > 0 ? Math.min(100, Math.max(0, (used / totalLimit) * 100)) : 0;

    // Mulai satu siklus ke belakang, bukan dari tutup buku terakhir. Dibatasi
    // siklus berjalan, belanja bulan ini lenyap dari daftar tepat saat
    // tagihannya terbit -- justru ketika paling perlu dilihat. Jendela ini
    // memuat tagihan yang jatuh tempo sekaligus belanja sesudahnya.
    // Mirror dari Accounts.jsx (web).
    const windowStart = getOutstandingWindowStart(getStatementDay(account));
    // Yang sudah dibayar keluar dari kartu: kartu ini menjawab "berapa yang
    // masih harus dibayar", bukan riwayat belanja. Barisnya sendiri tetap ada
    // di daftar transaksi dan tetap terhitung sebagai pengeluaran.
    const cardTransactions = isCard
      ? transactions.filter(
          (t) =>
            t.danaDipakai === "Spend CC" &&
            !t.paidAt &&
            t.date >= windowStart &&
            findCreditCardForSource(accounts, t.source)?.id === account.id
        )
      : [];

    const cardInstallments = installments.filter((i) => i.accountId === account.id);

    const parentByBaseTitle = new Map();
    cardTransactions.forEach((t) => {
      if (Number(t.installmentTotalLoan) > 0) {
        parentByBaseTitle.set(getInstallmentBaseTitle(t.title), t);
      }
    });

    // Rencana cicilan juga menandai sebuah grup, bukan cuma baris transaksinya.
    // Total pinjaman cuma tercatat di angsuran "ke 1", dan baris itu keluar
    // dari daftar begitu ditandai lunas -- tanpa jalur kedua ini, melunasi
    // angsuran pertama bikin sisa jadwalnya kehilangan kartu grup dan tampil
    // satu-satu.
    const installmentByBaseTitle = new Map();
    cardInstallments.forEach((i) => {
      installmentByBaseTitle.set(getInstallmentBaseTitle(i.name), i);
    });

    const historyGroups = new Map();
    const historyUngrouped = [];

    cardTransactions.forEach((t) => {
      const baseTitle = getInstallmentBaseTitle(t.title);
      const parent = parentByBaseTitle.get(baseTitle);
      const installment = installmentByBaseTitle.get(baseTitle);

      if (!parent && !installment) {
        historyUngrouped.push(t);
        return;
      }

      if (!historyGroups.has(baseTitle)) {
        historyGroups.set(baseTitle, {
          parent,
          installment,
          // Cicilan ditampilkan sebagai jadwal utuh, bukan dipotong siklus
          // tagihan: satu cicilan adalah satu komitmen lintas bulan.
          children: cardTransactions
            .filter((x) => getInstallmentBaseTitle(x.title) === baseTitle)
            // Diurut menaik biar kebaca cicilan ke-1, ke-2, dst.
            .sort((a, b) => String(a.date).localeCompare(String(b.date))),
        });
      }
    });

    // Yang benar-benar dirender: baris lepas + seluruh angsuran tiap grup.
    // Jadi acuan buat angka "Riwayat Transaksi (N)" sekaligus buat pilihan
    // centang -- kalau pilihannya pakai daftar yang tersaring siklus, angsuran
    // di luar siklus bisa dicentang tapi nggak ikut kehitung.
    const historyShownTransactions = [
      ...historyUngrouped,
      ...[...historyGroups.values()].flatMap((g) => g.children),
    ];
    const historyShownCount = historyShownTransactions.length;

    return (
      <View key={account.id} style={styles.accountCard}>
        <View style={styles.accountRow}>
          <View style={styles.accountInfo}>
            <Text style={styles.accountName} numberOfLines={1}>
              {account.name}
            </Text>
            <Text style={styles.accountType} numberOfLines={1}>
              {account.type} · IDR
              {Number(account.monthlyBudget) > 0
                ? `  ·  jatah ${formatCurrency(account.monthlyBudget)}`
                : ""}
            </Text>
          </View>

          {isCardEditing ? (
            <View style={styles.editRow}>
              <Pressable
                style={styles.iconButtonDark}
                onPress={() => saveEdit(account)}
                disabled={isSaving}
              >
                <Text style={styles.iconButtonDarkText}>✓</Text>
              </Pressable>
              <Pressable style={styles.iconButton} onPress={() => setEditingId(null)}>
                <Text style={styles.iconButtonText}>✕</Text>
              </Pressable>
            </View>
          ) : isEditing ? (
            <View style={styles.editRow}>
              <TextInput
                style={styles.editInput}
                keyboardType="numeric"
                value={editBalanceVal}
                onChangeText={(v) => setEditBalanceVal(formatThousands(v, { allowNegative: true }))}
                autoFocus
              />
              <TextInput
                style={[styles.editInput, styles.editInputJatah]}
                keyboardType="numeric"
                value={editBudgetVal}
                onChangeText={(v) => setEditBudgetVal(formatThousands(v))}
                placeholder="jatah"
                placeholderTextColor="#7aa0b8"
              />
              <Pressable
                style={styles.iconButtonDark}
                onPress={() => saveEdit(account)}
                disabled={isSaving}
              >
                <Text style={styles.iconButtonDarkText}>✓</Text>
              </Pressable>
              <Pressable style={styles.iconButton} onPress={() => setEditingId(null)}>
                <Text style={styles.iconButtonText}>✕</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.balanceRow}>
              <Text style={styles.accountBalance}>
                {formatCurrency(account.startingBalance)}
              </Text>
              <Pressable
                style={[styles.iconButton, styles.iconButtonSpaced]}
                onPress={() => startEdit(account)}
              >
                <Text style={styles.iconButtonText}>✎</Text>
              </Pressable>
              <Pressable
                style={styles.iconButtonDanger}
                onPress={() => onDelete(account.id)}
              >
                <Text style={styles.iconButtonDangerText}>🗑</Text>
              </Pressable>
            </View>
          )}
        </View>

        {isCardEditing ? (
          <View style={styles.editCardPanel}>
            <View style={styles.editCardRow}>
              <View style={styles.editCardField}>
                <Text style={styles.editCardLabel}>Total Limit (Rp)</Text>
                <TextInput
                  style={styles.editCardInput}
                  keyboardType="numeric"
                  value={editCardVal.totalLimit}
                  onChangeText={(v) =>
                    setEditCardVal((p) => ({ ...p, totalLimit: formatThousands(v) }))
                  }
                />
              </View>
              <View style={styles.editCardField}>
                <Text style={styles.editCardLabel}>Saldo Terpakai (Rp)</Text>
                <TextInput
                  style={styles.editCardInput}
                  keyboardType="numeric"
                  value={editCardVal.startingBalance}
                  onChangeText={(v) =>
                    setEditCardVal((p) => ({ ...p, startingBalance: formatThousands(v, { allowNegative: true }) }))
                  }
                />
              </View>
            </View>
            <View style={styles.editCardField}>
              <Text style={styles.editCardLabel}>Tanggal Tutup Buku (tanggal cetak tagihan)</Text>
              <TextInput
                style={styles.editCardInput}
                keyboardType="numeric"
                placeholder="25"
                placeholderTextColor="#94a3b8"
                value={editCardVal.dueDate}
                onChangeText={(v) =>
                  setEditCardVal((p) => ({ ...p, dueDate: v.replace(/[^\d]/g, "").slice(0, 2) }))
                }
              />
            </View>
          </View>
        ) : (
          isCard &&
          totalLimit > 0 && (
            <View style={[styles.remainingBox, { backgroundColor: account.color || "#0f172a" }]}>
              <View style={styles.remainingHeaderRow}>
                <Text style={styles.remainingLabel}>Remaining limit</Text>
                <Text style={styles.remainingValue}>{formatCurrency(remaining)}</Text>
              </View>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${usedPct}%` }]} />
              </View>
              <View style={styles.remainingMetaRow}>
                <Text style={styles.remainingMetaText}>
                  Used {formatCurrency(used)} / {formatCurrency(totalLimit)}
                </Text>
                {account.dueDate ? (
                  <Text style={styles.remainingMetaText}>Tutup buku tgl {account.dueDate}</Text>
                ) : null}
              </View>
              {pecah.ditagih.total + pecah.belumDitagih.total > 0 && (
                <View style={styles.pecahRow}>
                  <View style={styles.pecahBox}>
                    <Text style={styles.pecahLabel}>TAGIHAN BERJALAN</Text>
                    <Text style={styles.pecahNilai}>{formatCurrency(pecah.ditagih.total)}</Text>
                  </View>
                  <View style={styles.pecahBox}>
                    <Text style={styles.pecahLabel}>BELUM DITAGIH</Text>
                    <Text style={styles.pecahNilai}>{formatCurrency(pecah.belumDitagih.total)}</Text>
                  </View>
                </View>
              )}
              {usedDrift !== 0 && (
                <View style={styles.driftPanel}>
                  <Text style={styles.driftTitle}>
                    Dihitung ulang dari transaksi: {formatCurrency(recomputedUsed)}
                  </Text>
                  <Text style={styles.driftNote}>
                    Angka di atas {usedDrift > 0 ? "kurang" : "lebih"}{" "}
                    {formatCurrency(Math.abs(usedDrift))} dari jumlah barisnya.
                  </Text>
                  <Pressable
                    onPress={() => onUpdateBalance(account.id, recomputedUsed)}
                    style={styles.driftButton}
                  >
                    <Text style={styles.driftButtonText}>Samakan dengan transaksi</Text>
                  </Pressable>
                </View>
              )}
              {used > 0 && (
                <Pressable
                  onPress={() => {
                    setPaymentAccountId(account.id);
                    setPaymentForm({ amount: formatThousands(used), date: new Date().toISOString().split("T")[0] });
                    setShowPaymentModal(true);
                  }}
                  style={styles.paymentButton}
                >
                  <Text style={styles.paymentButtonText}>Bayar Tagihan</Text>
                </Pressable>
              )}
            </View>
          )
        )}
        
        {isCard && cardTransactions.length > 0 && (
            <View style={styles.installmentsWrap}>
                <Text style={styles.historyTitle}>
                    RIWAYAT TRANSAKSI ({historyShownCount})
                </Text>

                {(() => {
                    const dipilih = historyShownTransactions.filter((t) =>
                        selectedPaidIds.has(t.id)
                    );
                    if (dipilih.length === 0) return null;
                    const total = dipilih.reduce((sum, t) => sum + Number(t.amount || 0), 0);
                    return (
                        <View style={styles.bulkBar}>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.bulkTitle}>
                                    {dipilih.length} transaksi dipilih
                                </Text>
                                <Text style={styles.bulkMeta}>Total {formatCurrency(total)}</Text>
                            </View>
                            <Pressable
                                style={styles.bulkCancel}
                                onPress={() =>
                                    setSelectedPaidIds((prev) => {
                                        const next = new Set(prev);
                                        dipilih.forEach((t) => next.delete(t.id));
                                        return next;
                                    })
                                }
                            >
                                <Text style={styles.bulkCancelText}>Batal</Text>
                            </Pressable>
                            <Pressable
                                style={[styles.bulkPay, isMarkingPaid && styles.disabled]}
                                disabled={isMarkingPaid}
                                onPress={() => confirmMarkSelectedPaid(dipilih)}
                            >
                                <Text style={styles.bulkPayText}>
                                    {isMarkingPaid ? "..." : "Tandai Lunas"}
                                </Text>
                            </Pressable>
                        </View>
                    );
                })()}

                {Array.from(historyGroups.entries()).map(([title, { parent, children, installment }]) => {
                    const isExpanded = expandedGroups[title];
                    return (
                        <View key={title}>
                            <View style={styles.historyGroupRow}>
                                <Pressable
                                    style={styles.installmentItem}
                                    onPress={() => toggleGroup(title)}
                                >
                                    <Pressable
                                        style={[
                                            styles.checkbox,
                                            children.length > 0 &&
                                                children.every((x) => selectedPaidIds.has(x.id)) &&
                                                styles.checkboxChecked,
                                        ]}
                                        onPress={() =>
                                            toggleSelectedPaidMany(children.map((x) => x.id))
                                        }
                                    >
                                        <Text style={styles.checkboxMark}>
                                            {children.length > 0 &&
                                            children.every((x) => selectedPaidIds.has(x.id))
                                                ? "✓"
                                                : " "}
                                        </Text>
                                    </Pressable>
                                    <View style={styles.installmentInfo}>
                                        <Text style={styles.installmentName} numberOfLines={1}>
                                            {title}
                                        </Text>
                                        <Text style={styles.installmentTerm} numberOfLines={2}>
                                            {installment
                                                ? `Sisa ${formatCurrency(
                                          children.reduce((sum, t) => sum + (Number(t.amount) || 0), 0)
                                        )} dari ${formatCurrency(installment.totalLoan)}`
                                                : `Cicilan • ${children.length}x pembayaran`}
                                            {children.length ? ` • ${children.length}x` : ""}
                                            {installment?.dueDate ? ` • Tgl ${installment.dueDate}` : ""}
                                        </Text>
                                    </View>
                                    <View style={styles.historyGroupRight}>
                                        <Text
                                            style={styles.installmentName}
                                            numberOfLines={1}
                                            adjustsFontSizeToFit
                                            minimumFontScale={0.8}
                                        >
                                            {formatCurrency(
                                                parent?.installmentTotalLoan ??
                                                    installment?.totalLoan ??
                                                    0
                                            )}
                                        </Text>
                                        <Text style={styles.historyChevron}>{isExpanded ? "▲" : "▼"}</Text>
                                    </View>
                                </Pressable>
                                <View style={styles.historyActions}>
                                    {onUpdateTransaction && (
                                        <Pressable
                                            style={styles.installmentDelete}
                                            onPress={() =>
                                                setRenamingGroup({
                                                    key: title,
                                                    value: title,
                                                    // Dihitung dari SELURUH angsuran sejudul, bukan
                                                    // yang tampil di kartu -- kartu cuma menampilkan
                                                    // satu jendela tagihan.
                                                    tenor: String(
                                                        transactions.filter(
                                                            (t) =>
                                                                getInstallmentBaseTitle(t.title) === title
                                                        ).length
                                                    ),
                                                })
                                            }
                                        >
                                            <Text style={styles.iconButtonText}>✎</Text>
                                        </Pressable>
                                    )}
                                    {installment && (
                                        <Pressable
                                            style={styles.installmentDelete}
                                            onPress={() => onDeleteInstallment?.(installment.id)}
                                        >
                                            <Text style={styles.iconButtonDangerText}>🗑</Text>
                                        </Pressable>
                                    )}
                                </View>
                            </View>

                            {renamingGroup?.key === title && (
                                <>
                                    <View style={styles.groupRenameRow}>
                                        <TextInput
                                            style={styles.groupRenameInput}
                                            value={renamingGroup.value}
                                            onChangeText={(v) =>
                                                setRenamingGroup((prev) => ({ ...prev, value: v }))
                                            }
                                            placeholder="Nama cicilan"
                                            placeholderTextColor="#94a3b8"
                                            autoFocus
                                        />
                                        <TextInput
                                            style={styles.groupTenorInput}
                                            value={renamingGroup.tenor ?? ""}
                                            onChangeText={(v) =>
                                                setRenamingGroup((prev) => ({
                                                    ...prev,
                                                    tenor: v.replace(/[^\d]/g, "").slice(0, 2),
                                                }))
                                            }
                                            keyboardType="number-pad"
                                            placeholder="bln"
                                            placeholderTextColor="#94a3b8"
                                        />
                                        <Pressable
                                            style={[styles.groupRenameSave, isRenamingBusy && styles.disabled]}
                                            disabled={isRenamingBusy}
                                            onPress={() => saveGroupRename(title, installment)}
                                        >
                                            <Text style={styles.groupRenameSaveText}>
                                                {isRenamingBusy ? "..." : "Simpan"}
                                            </Text>
                                        </Pressable>
                                        <Pressable
                                            style={styles.bulkCancel}
                                            onPress={() => setRenamingGroup(null)}
                                        >
                                            <Text style={styles.bulkCancelText}>✕</Text>
                                        </Pressable>
                                    </View>
                                    {(() => {
                                        const semua = transactions.filter(
                                            (t) => getInstallmentBaseTitle(t.title) === title
                                        );
                                        const rencana = jadwalUlangCicilan(
                                            semua,
                                            Number(renamingGroup.tenor) || 0,
                                            renamingGroup.value || title
                                        );
                                        const nama = (renamingGroup.value || "nama").trim();

                                        if (!rencana.valid) {
                                            return (
                                                <Text style={styles.groupRenameWarn}>
                                                    Isi tenornya dulu (minimal 1 bulan).
                                                </Text>
                                            );
                                        }

                                        const tenor = rencana.ubah.length + rencana.tambah.length;
                                        return (
                                            <Text style={styles.groupRenameHint}>
                                                {semua.length} angsuran jadi {tenor}: "{nama} ke 1" … "
                                                {nama} ke {tenor}". Total {formatCurrency(rencana.total)}{" "}
                                                tetap, per bulan jadi {formatCurrency(rencana.perBulan)}
                                                {rencana.terakhir !== rencana.perBulan
                                                    ? ` (terakhir ${formatCurrency(rencana.terakhir)})`
                                                    : ""}
                                                .
                                                {rencana.hapus.length
                                                    ? ` ${rencana.hapus.length} angsuran terakhir dihapus.`
                                                    : ""}
                                            </Text>
                                        );
                                    })()}
                                </>
                            )}

                            {isExpanded && (
                                <View style={styles.historyGroupChildren}>
                                    {children.map((t) => (
                                        <View key={t.id} style={styles.historyChildItem}>
                                            <View style={styles.historyChildInfo}>
                                                <Text
                                                    style={styles.installmentName}
                                                    numberOfLines={1}
                                                    ellipsizeMode="tail"
                                                >
                                                    {t.title}
                                                </Text>
                                                <Text
                                                    style={styles.historyChildMeta}
                                                    numberOfLines={1}
                                                >
                                                    {t.date}
                                                    {t.time ? ` • ${t.time}` : ""}
                                                </Text>
                                            </View>
                                            <View style={styles.historyAmountRow}>
                                                <Text style={styles.installmentName}>
                                                    {formatCurrency(t.amount)}
                                                </Text>
                                                <Pressable
                                                    style={[
                                                        styles.checkbox,
                                                        selectedPaidIds.has(t.id) && styles.checkboxChecked,
                                                    ]}
                                                    onPress={() => toggleSelectedPaid(t.id)}
                                                >
                                                    <Text style={styles.checkboxMark}>
                                                        {selectedPaidIds.has(t.id) ? "✓" : " "}
                                                    </Text>
                                                </Pressable>
                                            </View>
                                        </View>
                                    ))}
                                </View>
                            )}
                        </View>
                    );
                })}

                {historyUngrouped.map((t) => (
                  <View key={t.id}>
                    <View style={styles.historyGroupRow}>
                        <Pressable
                            style={[
                                styles.checkbox,
                                selectedPaidIds.has(t.id) && styles.checkboxChecked,
                            ]}
                            onPress={() => toggleSelectedPaid(t.id)}
                        >
                            <Text style={styles.checkboxMark}>
                                {selectedPaidIds.has(t.id) ? "✓" : " "}
                            </Text>
                        </Pressable>
                        <View style={styles.installmentItem}>
                            <View style={styles.installmentInfo}>
                                <Text style={styles.installmentName} numberOfLines={1}>
                                    {t.title}
                                </Text>
                                <Text style={styles.installmentTerm}>
                                    {t.date}
                                    {t.time ? ` • ${t.time}` : ""}
                                </Text>
                            </View>
                            <Text style={styles.installmentName}>{formatCurrency(t.amount)}</Text>
                        </View>
                        <View style={styles.historyActions}>
                            {onUpdateTransaction && onAddTransaction && (
                                <Pressable
                                    style={styles.installmentDelete}
                                    onPress={() =>
                                        setConverting(
                                            converting?.id === t.id ? null : { id: t.id, tenor: "" }
                                        )
                                    }
                                >
                                    <Text style={styles.iconButtonText}>✎</Text>
                                </Pressable>
                            )}
                        </View>
                    </View>

                    {converting?.id === t.id && (() => {
                        const tenor = Number(converting.tenor) || 0;
                        const rencana = jadwalUlangCicilan([t], tenor, "x", {
                            tanggalMulai: tanggalAngsuranPertama(t),
                        });
                        return (
                            <>
                                <View style={styles.groupRenameRow}>
                                    <Text style={styles.convertLabel}>Jadikan cicilan</Text>
                                    <TextInput
                                        style={styles.groupTenorInput}
                                        value={converting.tenor}
                                        onChangeText={(v) =>
                                            setConverting((prev) => ({
                                                ...prev,
                                                tenor: v.replace(/[^\d]/g, "").slice(0, 2),
                                            }))
                                        }
                                        keyboardType="number-pad"
                                        placeholder="bln"
                                        placeholderTextColor="#94a3b8"
                                        autoFocus
                                    />
                                    <Pressable
                                        style={[
                                            styles.groupRenameSave,
                                            (isConvertBusy || tenor < 2) && styles.disabled,
                                        ]}
                                        disabled={isConvertBusy || tenor < 2}
                                        onPress={() => saveConvertToInstallment(t)}
                                    >
                                        <Text style={styles.groupRenameSaveText}>
                                            {isConvertBusy ? "..." : "Simpan"}
                                        </Text>
                                    </Pressable>
                                    <Pressable
                                        style={styles.bulkCancel}
                                        onPress={() => setConverting(null)}
                                    >
                                        <Text style={styles.bulkCancelText}>✕</Text>
                                    </Pressable>
                                </View>
                                <Text
                                    style={tenor < 2 ? styles.groupRenameWarn : styles.groupRenameHint}
                                >
                                    {tenor < 2
                                        ? "Isi jumlah bulannya, minimal 2."
                                        : `${formatCurrency(t.amount)} dipecah jadi ${tenor} angsuran ` +
                                          `${formatCurrency(rencana.perBulan)}` +
                                          (rencana.terakhir !== rencana.perBulan
                                              ? ` (terakhir ${formatCurrency(rencana.terakhir)})`
                                              : "") +
                                          `, mulai ${tanggalAngsuranPertama(t)}.`}
                                </Text>
                            </>
                        );
                    })()}
                  </View>
                ))}
            </View>
        )}
      </View>
    );
  };

  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Text style={styles.title}>Akun</Text>

      {/* Kekayaan bersih -- menggantikan "Total Saldo Akun", yang menjumlah
          akun piutang sebagai kekayaan dan malah ikut menambahkan tagihan
          kartu. Dua angka besar yang berbeda cuma bikin ragu. */}
      <View style={styles.netWorthPanel}>
        <Text style={styles.netWorthLabel}>Kekayaan bersih</Text>
        <Text style={styles.netWorthValue}>{formatCurrency(netWorth.net)}</Text>

        {netWorthHistory.length > 0
          ? (() => {
              const positiveOf = (e) =>
                e.totals[GROUP_WALLET] + e.totals[GROUP_CASH] + e.totals[GROUP_INVESTMENT];
              const maxPositive = Math.max(...netWorthHistory.map(positiveOf), 1);
              const maxDebt = Math.max(
                ...netWorthHistory.map((e) => e.totals[GROUP_DEBT]),
                0
              );

              const width = 320;
              const height = 170;
              const padTop = 10;
              const padBottom = 24;
              const plotHeight = height - padTop - padBottom;
              const range = maxPositive + maxDebt || 1;
              const toY = (v) => padTop + ((maxPositive - v) * plotHeight) / range;
              const zeroY = toY(0);
              const slot = width / netWorthHistory.length;
              const barWidth = Math.min(slot * 0.5, 30);
              const centreOf = (i) => slot * i + slot / 2;
              const stacked = [GROUP_CASH, GROUP_INVESTMENT, GROUP_WALLET];

              return (
                <View style={styles.netWorthChartWrap}>
                  <View style={styles.netWorthChartHeader}>
                    <Text style={styles.netWorthChartTitle}>Pertumbuhan aset</Text>
                    <Text style={styles.netWorthChartMeta}>
                      {netWorthHistory.length} bulan terakhir
                    </Text>
                  </View>

                  <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
                    <SvgLine x1="0" x2={width} y1={zeroY} y2={zeroY} stroke="#e2e8f0" strokeWidth="1" />

                    {netWorthHistory.map((entry, index) => {
                      const x = centreOf(index) - barWidth / 2;
                      let cursor = zeroY;
                      return stacked
                        .map((group) => {
                          const value = entry.totals[group];
                          if (value <= 0) return null;
                          const barHeight = (value * plotHeight) / range;
                          cursor -= barHeight;
                          return (
                            <Rect
                              key={entry.month + group}
                              x={x}
                              y={cursor}
                              width={barWidth}
                              height={barHeight}
                              fill={NET_WORTH_GROUPS.find((g) => g.key === group).fill}
                            />
                          );
                        })
                        .concat(
                          entry.totals[GROUP_DEBT] > 0
                            ? [
                                <Rect
                                  key={entry.month + "debt"}
                                  x={x}
                                  y={zeroY}
                                  width={barWidth}
                                  height={(entry.totals[GROUP_DEBT] * plotHeight) / range}
                                  fill="#f59e0b"
                                />,
                              ]
                            : []
                        );
                    })}

                    <Polyline
                      fill="none"
                      stroke="#0f172a"
                      strokeWidth="2"
                      points={netWorthHistory
                        .map((e, i) => `${centreOf(i)},${toY(e.net)}`)
                        .join(" ")}
                    />

                    {netWorthHistory.map((entry, index) => (
                      <Circle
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
                      <SvgText
                        key={entry.month}
                        x={centreOf(index)}
                        y={height - 7}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="700"
                        fill="#94a3b8"
                      >
                        {formatMonthLabel(entry.month).split(" ")[0].slice(0, 3)}
                      </SvgText>
                    ))}
                  </Svg>
                </View>
              );
            })()
          : null}

        <View style={styles.netWorthGrid}>
          {NET_WORTH_GROUPS.filter((g) => netWorth.members[g.key].length > 0).map((group) => (
            <View key={group.key} style={styles.netWorthGridItem}>
              <View style={styles.netWorthLegendRow}>
                <View style={[styles.netWorthDot, { backgroundColor: group.fill }]} />
                <Text style={styles.netWorthGroupLabel}>{group.label}</Text>
              </View>
              <Text style={styles.netWorthGroupValue} numberOfLines={1}>
                {group.key === GROUP_DEBT ? "-" : ""}
                {formatCurrency(netWorth.totals[group.key])}
              </Text>
            </View>
          ))}
        </View>

        {netWorthChange ? (
          <View style={styles.netWorthChange}>
            <Text style={styles.netWorthChangeTitle}>
              {formatMonthLabel(netWorthChange.month).split(" ")[0]}{" "}
              {netWorthChange.amount >= 0 ? "naik" : "turun"}{" "}
              {formatCurrency(Math.abs(netWorthChange.amount))}
            </Text>
            <Text style={styles.netWorthChangeMeta}>
              Dari {formatMonthLabel(netWorthChange.previousMonth).split(" ")[0]}
            </Text>
          </View>
        ) : null}

        <Text style={styles.netWorthNote}>
          Bulan-bulan sebelumnya dihitung mundur dari catatan transaksi. Akun yang
          saldonya diisi manual dan tidak pernah punya transaksi (Bibit, CRYPTO)
          dianggap tetap, karena riwayat saldonya memang tidak tersimpan. Akun
          piutang tidak dihitung sebagai kekayaan.
        </Text>
      </View>

      <View style={styles.headerRow}>
        <Text style={styles.sectionTitle}>Akun Saya</Text>
        <Pressable
          onPress={() => setShowAddModal(true)}
          style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}
        >
          <Text style={styles.addButtonText}>+ Tambah</Text>
        </Pressable>
      </View>

      <TextInput
        style={styles.searchInput}
        placeholder="Cari akun..."
        placeholderTextColor="#94a3b8"
        value={searchQuery}
        onChangeText={setSearchQuery}
      />

      {regularAccounts.length === 0 ? (
        <View style={styles.list}>
          <Text style={styles.emptyText}>
            Tidak ada akun ditemukan. Tap "+ Tambah" untuk menambahkan akun baru.
          </Text>
        </View>
      ) : (
        accountGroups.map((group) => (
          <View key={group.key} style={styles.accountGroup}>
            <View style={styles.accountGroupHeader}>
              <View style={styles.accountGroupLabelRow}>
                <View style={[styles.netWorthDot, { backgroundColor: group.fill }]} />
                <Text style={styles.accountGroupLabel}>{group.label}</Text>
                {group.note ? (
                  <View style={styles.accountGroupBadge}>
                    <Text style={styles.accountGroupBadgeText}>{group.note}</Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.accountGroupTotal}>{formatCurrency(group.total)}</Text>
            </View>

            <View style={styles.list}>{group.members.map(renderAccountCard)}</View>
          </View>
        ))
      )}

      {creditCardAccounts.length > 0 && (
        <View style={styles.list}>
          <Text style={styles.sectionTitle}>Credit Card</Text>

          <View style={styles.cardsPanel}>
            <Text style={styles.cardsPanelTitle}>Cards</Text>
            <View style={styles.cardsGrid}>
              <View style={styles.cardsTile}>
                <Text style={styles.cardsTileLabel}>Total Limit</Text>
                <Text style={styles.cardsTileValue} numberOfLines={1}>
                  {formatCurrency(creditCardTotals.totalLimit)}
                </Text>
              </View>
              <View style={styles.cardsTile}>
                <Text style={styles.cardsTileLabel}>Limit Used</Text>
                <Text style={styles.cardsTileValue} numberOfLines={1}>
                  {formatCurrency(creditCardTotals.used)}
                </Text>
              </View>
              <View style={styles.cardsTile}>
                <Text style={styles.cardsTileLabel}>Remaining Limit</Text>
                <Text style={styles.cardsTileValue} numberOfLines={1}>
                  {formatCurrency(creditCardTotals.remaining)}
                </Text>
              </View>
              <View style={styles.cardsTile}>
                <Text style={styles.cardsTileLabel}>Utilization</Text>
                <Text style={styles.cardsTileValue} numberOfLines={1}>
                  {creditCardTotals.utilization.toFixed(1)}%
                </Text>
              </View>
            </View>
          </View>

          {creditCardAccounts.map(renderAccountCard)}
        </View>
      )}

      <Modal visible={showAddModal} animationType="slide" transparent onRequestClose={() => setShowAddModal(false)}>
        <View style={styles.backdrop}>
          <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheet}>
              <Text style={styles.sheetTitle}>Tambah Akun Baru</Text>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Nama Akun</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. BCA, Tabungan Haji, OVO"
                  placeholderTextColor="#94a3b8"
                  value={newAccount.name}
                  onChangeText={(v) => setNewAccount((p) => ({ ...p, name: v }))}
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Tipe Akun</Text>
                <Dropdown
                  value={newAccount.type}
                  onChange={(v) => setNewAccount((p) => ({ ...p, type: v }))}
                  options={ACCOUNT_TYPES.map((t) => ({ label: t, value: t }))}
                />
              </View>

              {isCreditCardForm ? (
                <>
                  <View style={styles.editCardRow}>
                    <View style={styles.editCardField}>
                      <Text style={styles.label}>Bank / Penerbit</Text>
                      <TextInput
                        style={styles.input}
                        placeholder="Chase"
                        placeholderTextColor="#94a3b8"
                        value={newAccount.issuer}
                        onChangeText={(v) => setNewAccount((p) => ({ ...p, issuer: v }))}
                      />
                    </View>
                    <View style={styles.editCardField}>
                      <Text style={styles.label}>Nama Produk</Text>
                      <TextInput
                        style={styles.input}
                        placeholder="Everyday Card"
                        placeholderTextColor="#94a3b8"
                        value={newAccount.productName}
                        onChangeText={(v) => setNewAccount((p) => ({ ...p, productName: v }))}
                      />
                    </View>
                  </View>

                  <Pressable
                    style={styles.checkboxRow}
                    onPress={() =>
                      setNewAccount((p) => ({ ...p, sharesLimit: !p.sharesLimit }))
                    }
                  >
                    <View style={[styles.checkbox, newAccount.sharesLimit && styles.checkboxChecked]}>
                      {newAccount.sharesLimit ? <Text style={styles.checkboxMark}>✓</Text> : null}
                    </View>
                    <Text style={styles.checkboxLabel}>
                      Kartu ini berbagi limit dengan kartu lain
                    </Text>
                  </Pressable>

                  <View style={styles.inputGroup}>
                    <Text style={styles.label}>Total Limit (Rp)</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="20.000.000"
                      placeholderTextColor="#94a3b8"
                      keyboardType="numeric"
                      value={newAccount.totalLimit}
                      onChangeText={(v) =>
                        setNewAccount((p) => ({ ...p, totalLimit: formatThousands(v) }))
                      }
                    />
                  </View>

                  <View style={styles.inputGroup}>
                    <Text style={styles.label}>Saldo Terpakai Saat Ini (Rp)</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="0"
                      placeholderTextColor="#94a3b8"
                      keyboardType="numeric"
                      value={newAccount.startingBalance}
                      onChangeText={(v) =>
                        setNewAccount((p) => ({ ...p, startingBalance: formatThousands(v, { allowNegative: true }) }))
                      }
                    />
                  </View>

                  <View style={styles.inputGroup}>
                    <Text style={styles.label}>Tanggal Tutup Buku (tanggal cetak tagihan)</Text>
                    <Text style={styles.hint}>Belanja pada atau sesudah tanggal ini masuk tagihan bulan berikutnya. Bukan tanggal jatuh tempo pembayaran.</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="25"
                      placeholderTextColor="#94a3b8"
                      keyboardType="numeric"
                      value={newAccount.dueDate}
                      onChangeText={(v) =>
                        setNewAccount((p) => ({ ...p, dueDate: v.replace(/[^\d]/g, "").slice(0, 2) }))
                      }
                    />
                  </View>

                  <View style={styles.inputGroup}>
                    <Text style={styles.label}>Warna Kartu</Text>
                    <View style={styles.colorRow}>
                      {CARD_COLORS.map((c) => (
                        <Pressable
                          key={c}
                          onPress={() => setNewAccount((p) => ({ ...p, color: c }))}
                          style={[
                            styles.colorSwatch,
                            { backgroundColor: c },
                            newAccount.color === c && styles.colorSwatchSelected,
                          ]}
                        />
                      ))}
                    </View>
                  </View>
                </>
              ) : (
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>Saldo Awal (Rp)</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="10.000.000"
                    placeholderTextColor="#94a3b8"
                    keyboardType="numeric"
                    value={newAccount.startingBalance}
                    onChangeText={(v) =>
                      setNewAccount((p) => ({ ...p, startingBalance: formatThousands(v, { allowNegative: true }) }))
                    }
                  />
                </View>
              )}

              <Pressable
                style={[styles.saveButton, isSaving && styles.disabled]}
                onPress={handleAddSubmit}
                disabled={isSaving}
              >
                {isSaving ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.saveButtonText}>Simpan Akun</Text>
                )}
              </Pressable>

              <Pressable style={styles.cancelButton} onPress={() => setShowAddModal(false)}>
                <Text style={styles.cancelButtonText}>Batal</Text>
              </Pressable>
            </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      {/* Payment Modal */}
      <Modal visible={showPaymentModal} transparent animationType="slide">
        <View style={styles.backdrop}>
          <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"}>
            <View style={styles.sheet}>
              <Text style={styles.sheetTitle}>Bayar Tagihan CC</Text>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Jumlah Pembayaran (Rp)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="0"
                  placeholderTextColor="#94a3b8"
                  keyboardType="numeric"
                  value={paymentForm.amount}
                  onChangeText={(v) =>
                    setPaymentForm((p) => ({ ...p, amount: formatThousands(v) }))
                  }
                  autoFocus
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>Tanggal Pembayaran</Text>
                <TextInput
                  style={styles.input}
                  placeholder="2026-08-28"
                  placeholderTextColor="#94a3b8"
                  value={paymentForm.date}
                  onChangeText={(v) =>
                    setPaymentForm((p) => ({ ...p, date: v }))
                  }
                />
              </View>

              <Pressable
                style={[styles.saveButton, paymentLoading && styles.disabled]}
                onPress={handlePaymentSubmit}
                disabled={paymentLoading}
              >
                {paymentLoading ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.saveButtonText}>Bayar</Text>
                )}
              </Pressable>

              <Pressable
                style={styles.cancelButton}
                onPress={() => setShowPaymentModal(false)}
                disabled={paymentLoading}
              >
                <Text style={styles.cancelButtonText}>Batal</Text>
              </Pressable>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, paddingBottom: 60, gap: 16 },
  title: { color: "#e8f3fb", fontSize: 28, fontWeight: "900" },
  netWorthPanel: { backgroundColor: colors.surface, borderColor: colors.surfaceBorder, borderWidth: 1, borderRadius: 24, padding: 20 },
  netWorthLabel: { color: "#9cbed4", fontSize: 13, fontWeight: "700" },
  netWorthValue: { color: "#e8f3fb", fontSize: 30, fontWeight: "900", marginTop: 4 },
  netWorthChartWrap: { marginTop: 18 },
  netWorthChartHeader: { alignItems: "baseline", flexDirection: "row", justifyContent: "space-between" },
  netWorthChartTitle: { color: "#e8f3fb", fontSize: 15, fontWeight: "900" },
  netWorthChartMeta: { color: "#7aa0b8", fontSize: 11, fontWeight: "700" },
  netWorthGrid: { borderTopColor: "#06324c", borderTopWidth: 1, flexDirection: "row", flexWrap: "wrap", marginTop: 16, paddingTop: 16 },
  netWorthGridItem: { marginBottom: 12, paddingRight: 10, width: "50%" },
  netWorthLegendRow: { alignItems: "center", flexDirection: "row", gap: 6 },
  netWorthDot: { borderRadius: 5, height: 9, width: 9 },
  netWorthGroupLabel: { color: "#9cbed4", fontSize: 12, fontWeight: "700" },
  netWorthGroupValue: { color: "#e8f3fb", fontSize: 16, fontWeight: "900", marginTop: 2 },
  netWorthChange: { borderTopColor: "#06324c", borderTopWidth: 1, marginTop: 4, paddingTop: 16 },
  netWorthChangeTitle: { color: "#e8f3fb", fontSize: 15, fontWeight: "900" },
  netWorthChangeMeta: { color: "#9cbed4", fontSize: 13, fontWeight: "600", marginTop: 2 },
  bulkBar: { alignItems: "center", backgroundColor: "rgba(244,114,182,0.14)", borderColor: "rgba(244,114,182,0.22)", borderRadius: 16, borderWidth: 1, flexDirection: "row", gap: 8, marginBottom: 10, padding: 10 },
  bulkTitle: { color: "#f9a8d4", fontSize: 12, fontWeight: "900" },
  bulkMeta: { color: "#f9a8d4", fontSize: 11, fontWeight: "700", marginTop: 1 },
  bulkCancel: { backgroundColor: "#083c5a", borderColor: "rgba(244,114,182,0.22)", borderRadius: 12, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 7 },
  bulkCancelText: { color: "#f9a8d4", fontSize: 12, fontWeight: "800" },
  bulkPay: { backgroundColor: "#0ea5e9", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  bulkPayText: { color: "#ffffff", fontSize: 12, fontWeight: "800" },
  groupRenameRow: { alignItems: "center", backgroundColor: "rgba(244,114,182,0.14)", borderColor: "rgba(244,114,182,0.22)", borderRadius: 16, borderWidth: 1, flexDirection: "row", gap: 6, marginTop: 6, padding: 8 },
  groupRenameInput: { backgroundColor: "#083c5a", borderColor: "rgba(244,114,182,0.22)", borderRadius: 12, borderWidth: 1, color: "#e8f3fb", flex: 1, fontSize: 12, fontWeight: "700", paddingHorizontal: 10, paddingVertical: 7 },
  groupRenameSave: { backgroundColor: "#0ea5e9", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  groupRenameSaveText: { color: "#ffffff", fontSize: 12, fontWeight: "800" },
  convertLabel: { flex: 1, color: "#9cbed4", fontSize: 12, fontWeight: "800" },
  groupTenorInput: {
    width: 48,
    borderWidth: 1,
    borderColor: "#0f5479",
    backgroundColor: "#06324c",
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 8,
    color: "#e8f3fb",
    fontSize: 12,
    fontWeight: "800",
    textAlign: "center",
  },
  groupRenameWarn: { color: "#fb7185", fontSize: 11, fontWeight: "800", marginTop: 4 },
  groupRenameHint: { color: "#9cbed4", fontSize: 10, marginTop: 4, paddingHorizontal: 4 },
  accountGroup: { gap: 10 },
  accountGroupHeader: { alignItems: "baseline", flexDirection: "row", justifyContent: "space-between", gap: 10 },
  accountGroupLabelRow: { alignItems: "center", flexDirection: "row", flexShrink: 1, gap: 6 },
  accountGroupLabel: { color: "#9cbed4", fontSize: 12, fontWeight: "900", letterSpacing: 0.4, textTransform: "uppercase" },
  accountGroupBadge: { backgroundColor: "#06324c", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  accountGroupBadgeText: { color: "#9cbed4", fontSize: 10, fontWeight: "800" },
  accountGroupTotal: { color: "#e8f3fb", fontSize: 13, fontWeight: "900" },
  netWorthNote: { color: "#7aa0b8", fontSize: 11, lineHeight: 16, marginTop: 14 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sectionTitle: { color: "#e8f3fb", fontSize: 18, fontWeight: "900" },
  addButton: { backgroundColor: "#083c5a", borderColor: "#0f5479", borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  addButtonText: { color: "#cfe3f0", fontSize: 13, fontWeight: "800" },
  searchInput: { backgroundColor: "#083c5a", borderColor: "#0f5479", borderWidth: 1, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12, color: "#e8f3fb" },
  list: { gap: 10 },
  emptyText: { color: "#9cbed4", fontSize: 13, textAlign: "center", padding: 20 },
  accountCard: { backgroundColor: colors.surface, borderColor: colors.surfaceBorder, borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  accountRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  accountInfo: { flex: 1, minWidth: 0 },
  accountName: { color: "#e8f3fb", fontSize: 15, fontWeight: "900" },
  editInputJatah: { borderColor: "#0ea5e9", backgroundColor: "rgba(14,165,233,0.1)" },
  accountType: { color: "#9cbed4", fontSize: 12, fontWeight: "700", marginTop: 2 },
  balanceRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", flexShrink: 0, gap: 10 },
  accountBalance: { color: "#e8f3fb", fontSize: 15, fontWeight: "900" },
  editRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  editInput: { flex: 1, backgroundColor: colors.surfaceMuted, borderColor: "#0f5479", borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8, color: "#e8f3fb" },
  iconButton: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: "#0f5479", backgroundColor: "#083c5a", alignItems: "center", justifyContent: "center" },
  iconButtonSpaced: { marginRight: 4 },
  iconButtonText: { color: "#9cbed4", fontSize: 14 },
  iconButtonDark: { width: 34, height: 34, borderRadius: 17, backgroundColor: "#0b5f8d", alignItems: "center", justifyContent: "center" },
  iconButtonDarkText: { color: "#ffffff", fontSize: 14, fontWeight: "900" },
  iconButtonDanger: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: "rgba(251,113,133,0.22)", backgroundColor: "rgba(251,113,133,0.16)", alignItems: "center", justifyContent: "center" },
  iconButtonDangerText: { fontSize: 13 },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.6 },
  remainingBox: { borderRadius: 16, padding: 14 },
  remainingHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  remainingLabel: { color: "rgba(255,255,255,0.7)", fontSize: 12, fontWeight: "700" },
  remainingValue: { color: "#ffffff", fontSize: 16, fontWeight: "900" },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.2)", marginTop: 8, overflow: "hidden" },
  progressFill: { height: "100%", borderRadius: 3, backgroundColor: "#083c5a" },
  remainingMetaRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 8 },
  remainingMetaText: { color: "rgba(255,255,255,0.7)", fontSize: 11, fontWeight: "700" },
  paymentButton: { backgroundColor: "rgba(255,255,255,0.2)", borderRadius: 12, paddingVertical: 10, marginTop: 12 },
  paymentButtonText: { color: "#ffffff", fontSize: 13, fontWeight: "700", textAlign: "center" },
  pecahRow: { flexDirection: "row", gap: 8, marginTop: 12 },
  pecahBox: { flex: 1, backgroundColor: "rgba(255,255,255,0.1)", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  pecahLabel: { color: "rgba(255,255,255,0.5)", fontSize: 10, fontWeight: "800" },
  pecahNilai: { color: "#ffffff", fontSize: 14, fontWeight: "900", marginTop: 2 },
  driftPanel: { backgroundColor: "rgba(255,255,255,0.1)", borderRadius: 12, padding: 12, marginTop: 12 },
  driftTitle: { color: "#ffffff", fontSize: 12, fontWeight: "800" },
  driftNote: { color: "rgba(255,255,255,0.6)", fontSize: 11, fontWeight: "700", marginTop: 2 },
  driftButton: { borderColor: "rgba(255,255,255,0.4)", borderWidth: 1, borderRadius: 10, paddingVertical: 7, marginTop: 8 },
  driftButtonText: { color: "#ffffff", fontSize: 12, fontWeight: "700", textAlign: "center" },
  editCardPanel: { backgroundColor: colors.surfaceMuted, borderRadius: 16, padding: 14, gap: 10 },
  editCardRow: { flexDirection: "row", gap: 10 },
  editCardField: { flex: 1, gap: 6 },
  hint: { fontSize: 11, fontWeight: "600", color: "#7aa0b8", marginTop: -2, lineHeight: 15 },
  editCardLabel: { fontSize: 11, fontWeight: "700", color: "#9cbed4", textTransform: "uppercase" },
  editCardInput: { backgroundColor: "#083c5a", borderColor: "#0f5479", borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8, color: "#e8f3fb", fontSize: 13, fontWeight: "700" },
  cardsPanel: { backgroundColor: "#0b5f8d", borderRadius: 24, padding: 20 },
  cardsPanelTitle: { color: "#ffffff", fontSize: 18, fontWeight: "900" },
  cardsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 14 },
  cardsTile: { flexBasis: "47%", flexGrow: 1, backgroundColor: "rgba(255,255,255,0.1)", borderRadius: 16, padding: 12 },
  cardsTileLabel: { color: "rgba(255,255,255,0.5)", fontSize: 10, fontWeight: "700", textTransform: "uppercase" },
  cardsTileValue: { color: "#ffffff", fontSize: 16, fontWeight: "900", marginTop: 4 },
  checkboxRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  checkbox: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: "#0f5479", alignItems: "center", justifyContent: "center" },
  checkboxChecked: { backgroundColor: "#0ea5e9", borderColor: "#0ea5e9" },
  checkboxMark: { color: "#ffffff", fontSize: 12, fontWeight: "900" },
  checkboxLabel: { fontSize: 13, fontWeight: "600", color: "#cfe3f0", flex: 1 },
  colorRow: { flexDirection: "row", gap: 10 },
  colorSwatch: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, borderColor: "#083c5a" },
  colorSwatchSelected: { borderColor: "#0ea5e9" },
  backdrop: { flex: 1, backgroundColor: "rgba(15, 23, 42, 0.55)", justifyContent: "flex-end" },
  sheetScroll: { maxHeight: "88%" },
  sheet: { backgroundColor: "#083c5a", borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 32, gap: 16 },
  sheetTitle: { color: "#e8f3fb", fontSize: 20, fontWeight: "900" },
  inputGroup: { gap: 8 },
  label: { color: "#9cbed4", fontSize: 12, fontWeight: "700", textTransform: "uppercase" },
  input: { backgroundColor: colors.surfaceMuted, borderColor: "#0f5479", borderWidth: 1, borderRadius: 16, color: "#e8f3fb", fontSize: 15, paddingHorizontal: 14, paddingVertical: 12 },
  colorButton: { alignItems: "center", borderRadius: 16, height: 48, justifyContent: "center", width: 48 },
  installmentsWrap: {
    marginTop: 12,
  },
  historyTitle: {
    color: "#7aa0b8",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.5,
    marginBottom: 8,
    textTransform: "uppercase",
  },
  historyGroupRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  historyGroupRight: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 0,
    gap: 6,
    maxWidth: "46%",
  },
  historyChevron: {
    color: "#7aa0b8",
    fontSize: 10,
  },
  historyGroupChildren: {
    marginLeft: 16,
    marginTop: -4,
    marginBottom: 8,
    paddingLeft: 12,
    borderLeftWidth: 2,
    borderLeftColor: "#0f5479",
    gap: 6,
  },
  historyChildItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#083c5a",
    borderColor: "#06324c",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  // Tanpa flex:1 pembungkusnya melebar ngikut panjang judul, jadi nominal dan
  // kotak centangnya kedorong keluar kartu. Header grup sudah punya ini
  // (installmentInfo) -- anaknya yang kelewat.
  historyChildInfo: {
    flex: 1,
    paddingRight: 10,
  },
  historyChildMeta: {
    color: "#9cbed4",
    fontSize: 11,
    fontWeight: "600",
  },
  historyAmountRow: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    gap: 8,
  },
  checkbox: {
    alignItems: "center",
    justifyContent: "center",
    height: 18,
    width: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: "#0f5479",
    backgroundColor: "#083c5a",
  },
  checkboxMark: {
    fontSize: 11,
  },
  installmentItem: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#06324c",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: "#06324c",
  },
  installmentInfo: {
    flex: 1,
    // Tanpa ini kolom teks menolak menyusut dan malah mematah per kata.
    minWidth: 0,
  },
  installmentName: {
    color: "#cfe3f0",
    fontSize: 13,
    fontWeight: "800",
    marginBottom: 2,
  },
  installmentTerm: {
    color: "#9cbed4",
    fontSize: 11,
    fontWeight: "600",
  },
  // Lebar dikunci 70 (dua tombol 32 + celah 6) supaya baris yang cuma punya
  // satu tombol -- atau tidak punya sama sekali -- tetap berakhir di garis
  // yang sama. Tanpa ini, TELKOMSEL yang tidak punya tombol hapus melar
  // 38px lebih panjang dari baris lain di sebelahnya.
  historyActions: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 0,
    gap: 6,
    justifyContent: "flex-end",
    width: 70,
  },
  installmentDelete: {
    alignItems: "center",
    backgroundColor: "#083c5a",
    borderColor: "#0f5479",
    borderRadius: 24,
    borderWidth: 1,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  saveButton: { alignItems: "center", backgroundColor: "#0ea5e9", borderRadius: 16, justifyContent: "center", paddingVertical: 15 },
  saveButtonText: { color: "#ffffff", fontSize: 15, fontWeight: "900" },
  cancelButton: { alignItems: "center", justifyContent: "center", paddingVertical: 10 },
  cancelButtonText: { color: "#9cbed4", fontSize: 14, fontWeight: "700" },
});
