import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  BellRing,
  Calculator,
  CalendarClock,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FilePlus2,
  FileSpreadsheet,
  Home,
  KeyRound,
  ListChecks,
  LogIn,
  MessageSquare,
  Network,
  Pencil,
  PlusCircle,
  Printer,
  Receipt,
  RefreshCw,
  Router,
  Save,
  Search,
  Send,
  Server,
  ShieldAlert,
  Trash2,
  Wallet,
  Wifi,
  X,
} from 'lucide-react';
import {
  addWaLog,
  batchUpdateCustomersBillingConfig,
  createBillingInvoice,
  deleteCustomerCascade,
  generateMonthlyInvoicesBatch,
  resetCustomerAccount,
  topUpCustomerBalance,
  updateAcsDeviceCommand,
  updateCustomerBillingConfig,
  updateCustomerBillingStatus,
  updateInvoiceStatus,
  updatePppoeAccountStatus,
  updateWaSettings,
} from '../services/firestoreService';
import { getDefaultWaSettings } from '../services/localStoreService';
import {
  deleteHotspotVoucherFromRouters,
  deleteSecretFromRouters,
  getCustomersDueWithinLeadDays,
  pushHotspotVouchersToRouters,
  pushSecretChangeToRouters,
  runAutoGenerateUpcomingInvoices,
  runAutoIsolateOverdueCustomers,
  runGenieAcsRemoteTask,
  syncCustomerActiveStatusFromMikrotik,
  syncUsersToRadiusServer,
} from '../services/syncOrchestrator';
import type {
  AcsDevice,
  ActiveModule,
  BillingStatus,
  Customer,
  FinancialTransaction,
  InternetPackage,
  MikrotikRouter,
  NetworkNode,
  PaymentMethod,
  PppoeAccount,
  PppoeProfile,
  TransactionStatus,
  WaSettings,
} from '../types';
import { formatRupiah, formatTimestamp } from '../utils/format';
import { calculateNodeOpticalBudget } from '../utils/fiberOptics';
import { buildUnifiedPlanOptions, findUnifiedPlanOption } from '../utils/packageProfileSync';
import {
  calculateProrataAmount,
  computeCustomerProrataForMonth,
  getDaysInMonth,
  parseFirestoreOrLocalDate,
  toIsoDateInput,
  type ProrataBasis,
} from '../utils/prorata';
import {
  generatePortalPin,
  sendPendingInvoiceWa,
  sendResetAccountWa,
  sendWaInvoiceWithPdf,
  type WaInvoiceAttachmentData,
} from '../utils/whatsapp';
import { EditCustomerModal } from './EditCustomerModal';

interface TagihanViewProps {
  uid: string;
  cashierName: string;
  brandName: string;
  officeAddress?: string;
  whatsappNumber?: string;
  customers: Customer[];
  packages: InternetPackage[];
  pppoeAccounts: PppoeAccount[];
  pppoeProfiles?: PppoeProfile[];
  devices: AcsDevice[];
  nodes: NetworkNode[];
  transactions: FinancialTransaction[];
  mikrotikRouters?: MikrotikRouter[];
  waSettings: WaSettings;
  onNavigate?: (mod: ActiveModule) => void;
  onImpersonateCustomer?: (customer: Customer) => void;
}

interface PrintableBillingDoc {
  mode: 'invoice' | 'struk';
  invoiceNumber: string;
  issueDate: string;
  dueDateLabel: string;
  statusLabel: 'LUNAS' | 'BELUM BAYAR' | 'TERISOLIR' | 'BATAL';
  customerName: string;
  customerCode: string;
  customerPhone: string;
  customerAddress: string;
  packageName: string;
  description: string;
  amount: number;
  paymentMethod: string;
  cashierName: string;
}

function formatWaPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function getDefaultPeriodLabel(): string {
  return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(new Date());
}

function getDaysUntilDue(dueDay: number): number {
  const todayDay = new Date().getDate();
  return dueDay - todayDay;
}

function formatManualDateTimeDisplay(dateStr: string, timeStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  const t = /^(\d{2}):(\d{2})$/.exec((timeStr || '09:00').trim());
  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    t ? Number(t[1]) : 9,
    t ? Number(t[2]) : 0
  );
  if (Number.isNaN(d.getTime())) return `${dateStr} ${timeStr || ''}`.trim();
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function extractManualDateTag(description?: string): string | null {
  if (!description) return null;
  const m = /\[Tgl:\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?\]/.exec(description);
  if (!m) return null;
  return formatManualDateTimeDisplay(m[1], m[2] || '09:00');
}

function getEffectiveTxIssueDate(tx: FinancialTransaction): string {
  return extractManualDateTag(tx.description) || formatTimestamp(tx.createdAt);
}

function syncIsoDateYearMonth(currentIso: string, targetYear: number, targetMonth: number): string {
  const dayMatch = /^\d{4}-\d{2}-(\d{2})$/.exec(currentIso.trim());
  const oldDay = dayMatch ? Number(dayMatch[1]) : 10;
  const maxDay = getDaysInMonth(targetYear, targetMonth);
  const clampedDay = Math.max(1, Math.min(maxDay, oldDay || 10));
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function getDefaultProrataDates(customer?: Customer | null): { startDate: string; endDate: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const endOfMonth = new Date(y, m, getDaysInMonth(y, m));
  let start = now;
  if (customer?.createdAt) {
    const created = parseFirestoreOrLocalDate(customer.createdAt);
    if (
      created &&
      created.getFullYear() === y &&
      created.getMonth() === m &&
      created.getDate() > 1
    ) {
      start = created;
    }
  }
  return {
    startDate: toIsoDateInput(start),
    endDate: toIsoDateInput(endOfMonth),
  };
}

export const TagihanView: React.FC<TagihanViewProps> = ({
  uid,
  cashierName,
  brandName,
  officeAddress = 'Kantor Operasional RT-RW Net',
  whatsappNumber = '-',
  customers,
  packages,
  pppoeAccounts,
  pppoeProfiles = [],
  devices,
  nodes,
  transactions,
  mikrotikRouters = [],
  waSettings,
  onImpersonateCustomer,
}) => {
  const [subTab, setSubTab] = useState<'pelanggan' | 'invoice'>('pelanggan');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'semua' | 'jatuh_tempo' | 'belum_bayar' | 'isolir' | 'lunas'
  >('semua');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<'semua' | TransactionStatus>('semua');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchMethod, setBatchMethod] = useState<PaymentMethod>('Tunai');
  const [batchPaying, setBatchPaying] = useState(false);

  const [feedback, setFeedback] = useState<{
    ok: boolean;
    message: string;
    waLink?: string;
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Modal: Atur Tagihan Pelanggan
  const [editTarget, setEditTarget] = useState<Customer | null>(null);
  const [editPackageId, setEditPackageId] = useState('');
  const [editProfileName, setEditProfileName] = useState('');
  const [editMonthlyFee, setEditMonthlyFee] = useState(0);
  const [editDueDay, setEditDueDay] = useState(10);
  const [editStatus, setEditStatus] = useState<BillingStatus>('belum_bayar');
  const [syncNetworkOnSave, setSyncNetworkOnSave] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  // Modal: Atur Massal Pelanggan Terpilih (Checklist)
  const [showBulkEditModal, setShowBulkEditModal] = useState(false);
  const [bulkApplyDueDay, setBulkApplyDueDay] = useState(true);
  const [bulkDueDay, setBulkDueDay] = useState(10);
  const [bulkApplyPlan, setBulkApplyPlan] = useState(false);
  const [bulkProfileName, setBulkProfileName] = useState('');
  const [bulkMonthlyFee, setBulkMonthlyFee] = useState(0);
  const [bulkApplyStatus, setBulkApplyStatus] = useState(false);
  const [bulkStatus, setBulkStatus] = useState<BillingStatus>('belum_bayar');
  const [bulkSyncNetwork, setBulkSyncNetwork] = useState(true);
  const [savingBulkEdit, setSavingBulkEdit] = useState(false);

  // Modal: Buat Invoice / Catat Pembayaran (+ Prorata)
  const [invoiceTarget, setInvoiceTarget] = useState<Customer | null>(null);
  const [invoiceAllowSwitchCustomer, setInvoiceAllowSwitchCustomer] = useState(false);
  const [invoiceMode, setInvoiceMode] = useState<'pending' | 'lunas'>('pending');
  const [invoiceAmount, setInvoiceAmount] = useState(0);
  const [invoiceMethod, setInvoiceMethod] = useState<PaymentMethod>('QRIS');
  const [invoiceDesc, setInvoiceDesc] = useState('');
  const [useProrata, setUseProrata] = useState(false);
  const [prorataStartDate, setProrataStartDate] = useState(() => getDefaultProrataDates().startDate);
  const [prorataEndDate, setProrataEndDate] = useState(() => getDefaultProrataDates().endDate);
  const [prorataBasis, setProrataBasis] = useState<ProrataBasis>('calendar');
  const [prorataBaseFee, setProrataBaseFee] = useState(0);
  const [sendWaOnInvoicePay, setSendWaOnInvoicePay] = useState(true);
  const [savingInvoice, setSavingInvoice] = useState(false);

  // Modal: Generate Tagihan Bulanan Massal (+ Checklist Pelanggan)
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [batchMonth, setBatchMonth] = useState(() => new Date().getMonth());
  const [batchYear, setBatchYear] = useState(() => new Date().getFullYear());
  const [resetPaidCycle, setResetPaidCycle] = useState(false);
  const [batchProrataNew, setBatchProrataNew] = useState(true);
  const [batchProrataBasis, setBatchProrataBasis] = useState<ProrataBasis>('calendar');
  const [batchSelectedCustomerIds, setBatchSelectedCustomerIds] = useState<string[]>([]);
  const [batchCustomerSearch, setBatchCustomerSearch] = useState('');
  const [sendWaOnBatchGenerate, setSendWaOnBatchGenerate] = useState(true);
  const [generatingBatch, setGeneratingBatch] = useState(false);

  // Modal: Invoice Manual (Transaksi Lampau / Backdated + Cetak Langsung)
  const [showManualModal, setShowManualModal] = useState(false);
  const [manualCustomerId, setManualCustomerId] = useState('');
  const [manualMonth, setManualMonth] = useState(() => new Date().getMonth());
  const [manualYear, setManualYear] = useState(() => new Date().getFullYear());
  const [manualDate, setManualDate] = useState(() => toIsoDateInput(new Date()));
  const [manualTime, setManualTime] = useState('09:00');
  const [manualAmount, setManualAmount] = useState(0);
  const [manualMethod, setManualMethod] = useState<PaymentMethod>('Tunai');
  const [manualStatus, setManualStatus] = useState<TransactionStatus>('lunas');
  const [manualNote, setManualNote] = useState('');
  const [manualKeepBillingStatus, setManualKeepBillingStatus] = useState(true);
  const [savingManualInvoice, setSavingManualInvoice] = useState(false);

  // Modal: Lunasi Pending Invoice
  const [settleTx, setSettleTx] = useState<FinancialTransaction | null>(null);
  const [settleMethod, setSettleMethod] = useState<PaymentMethod>('Tunai');
  const [sendWaOnSettle, setSendWaOnSettle] = useState(true);
  const [settlingTx, setSettlingTx] = useState(false);

  // Modal: Top-up Saldo Pelanggan
  const [topUpTarget, setTopUpTarget] = useState<Customer | null>(null);
  const [topUpAmount, setTopUpAmount] = useState('50000');
  const [topUpMethod, setTopUpMethod] = useState<PaymentMethod>('Tunai');
  const [topUpSendWa, setTopUpSendWa] = useState(true);
  const [savingTopUp, setSavingTopUp] = useState(false);

  // Modal: Cetak Invoice / Struk Pembayaran
  const [printDoc, setPrintDoc] = useState<PrintableBillingDoc | null>(null);

  // Pengaturan Peringatan Tagihan H-X Hari Sebelum Jatuh Tempo
  const activeReminderDays = Math.max(0, Math.min(30, waSettings.reminderDaysBeforeDue ?? 3));
  const [reminderDaysDraft, setReminderDaysDraft] = useState<number>(activeReminderDays);
  const [autoSendInvoiceDraft, setAutoSendInvoiceDraft] = useState<boolean>(waSettings.autoSendInvoice);
  const [savingReminderCfg, setSavingReminderCfg] = useState(false);
  const [showReminderModal, setShowReminderModal] = useState(false);
  const [sendingBatchWa, setSendingBatchWa] = useState(false);

  // Modal: Reset Akun Pelanggan
  const [resetTarget, setResetTarget] = useState<Customer | null>(null);
  const [resetPassword, setResetPassword] = useState('iqomedia123');
  const [resetPortalPin, setResetPortalPin] = useState('');
  const [resetSendWa, setResetSendWa] = useState(true);
  const [resetPppoeSession, setResetPppoeSession] = useState(true);
  const [resetPortalBinding, setResetPortalBinding] = useState(true);
  const [resetBillingToUnpaid, setResetBillingToUnpaid] = useState(false);
  const [resetOnt, setResetOnt] = useState(false);
  const [resettingAccount, setResettingAccount] = useState(false);

  // Modal: Hapus Pelanggan
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const [deletingCustomer, setDeletingCustomer] = useState(false);

  // Modal: Edit Pelanggan Lengkap
  const [fullEditTarget, setFullEditTarget] = useState<Customer | null>(null);
  const [syncingActive, setSyncingActive] = useState(false);
  const [autoIsolirBusy, setAutoIsolirBusy] = useState(false);
  const [autoGenBusy, setAutoGenBusy] = useState(false);
  const upcomingH10List = useMemo(
    () => getCustomersDueWithinLeadDays(customers, transactions, 10),
    [customers, transactions]
  );

  const unifiedPlans = useMemo(
    () => buildUnifiedPlanOptions(pppoeProfiles, packages),
    [pppoeProfiles, packages]
  );

  useEffect(() => {
    setReminderDaysDraft(Math.max(0, Math.min(30, waSettings.reminderDaysBeforeDue ?? 3)));
    setAutoSendInvoiceDraft(waSettings.autoSendInvoice);
  }, [waSettings.reminderDaysBeforeDue, waSettings.autoSendInvoice]);

  const stats = useMemo(() => {
    const totalMonthly = customers.reduce((acc, c) => acc + c.monthlyFee, 0);
    const paid = customers.filter((c) => c.billingStatus === 'lunas');
    const unpaid = customers.filter((c) => c.billingStatus === 'belum_bayar');
    const isolir = customers.filter((c) => c.billingStatus === 'isolir');
    const overdueUnpaidCount = unpaid.filter((c) => getDaysUntilDue(c.dueDay) < 0).length;
    const dueNowCount = customers.filter(
      (c) => c.billingStatus !== 'lunas' && (c.billingStatus === 'isolir' || getDaysUntilDue(c.dueDay) <= 0)
    ).length;
    const activeMikrotikCount = customers.filter((c) => {
      const acc = pppoeAccounts.find(
        (p) => p.customerId === c.id || (c.pppoeUser && p.username === c.pppoeUser)
      );
      return acc?.status === 'aktif';
    }).length;
    const offlineMikrotikCount = Math.max(0, customers.length - activeMikrotikCount - isolir.length);
    return {
      totalMonthly,
      activeMikrotikCount,
      offlineMikrotikCount,
      paidCount: paid.length,
      paidAmount: paid.reduce((acc, c) => acc + c.monthlyFee, 0),
      unpaidCount: unpaid.length,
      unpaidAmount: unpaid.reduce((acc, c) => acc + c.monthlyFee, 0),
      overdueUnpaidCount,
      dueNowCount,
      isolirCount: isolir.length,
      isolirAmount: isolir.reduce((acc, c) => acc + c.monthlyFee, 0),
    };
  }, [customers, pppoeAccounts]);

  const billingTransactions = useMemo(
    () => transactions.filter((t) => t.category === 'Tagihan Bulanan'),
    [transactions]
  );

  const pendingInvoiceByCustomer = useMemo(() => {
    const map = new Map<string, FinancialTransaction>();
    for (const tx of billingTransactions) {
      if (tx.status === 'pending' && tx.customerId && !map.has(tx.customerId)) {
        map.set(tx.customerId, tx);
      }
    }
    return map;
  }, [billingTransactions]);

  const paidInvoiceByCustomer = useMemo(() => {
    const map = new Map<string, FinancialTransaction>();
    for (const tx of billingTransactions) {
      if (tx.status === 'lunas' && tx.customerId && !map.has(tx.customerId)) {
        map.set(tx.customerId, tx);
      }
    }
    return map;
  }, [billingTransactions]);

  const openPrintFromCustomer = (c: Customer, mode: 'invoice' | 'struk') => {
    const linkedTx =
      mode === 'struk'
        ? paidInvoiceByCustomer.get(c.id) || pendingInvoiceByCustomer.get(c.id)
        : pendingInvoiceByCustomer.get(c.id) || paidInvoiceByCustomer.get(c.id);
    const todayStr = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' }).format(new Date());
    const ym = new Date().toISOString().slice(2, 7).replace('-', '');
    setPrintDoc({
      mode,
      invoiceNumber: linkedTx?.invoiceNumber || `INV-${ym}-${c.customerCode.replace(/\D/g, '') || '001'}`,
      issueDate: linkedTx ? getEffectiveTxIssueDate(linkedTx) : todayStr,
      dueDateLabel: `Tanggal ${c.dueDay} / bulan`,
      statusLabel:
        c.billingStatus === 'lunas'
          ? 'LUNAS'
          : c.billingStatus === 'isolir'
            ? 'TERISOLIR'
            : 'BELUM BAYAR',
      customerName: c.fullName,
      customerCode: c.customerCode,
      customerPhone: c.phone,
      customerAddress: `${c.address} (${c.rtRw})`,
      packageName: c.packageName,
      description:
        linkedTx?.description || `Tagihan Internet ${getDefaultPeriodLabel()} - ${c.packageName}`,
      amount: linkedTx?.amount ?? c.monthlyFee,
      paymentMethod: linkedTx?.paymentMethod || 'QRIS / Transfer Bank / Tunai',
      cashierName: linkedTx?.cashierName || cashierName,
    });
  };

  const openPrintFromTransaction = (tx: FinancialTransaction, mode: 'invoice' | 'struk') => {
    const c = customers.find((item) => item.id === tx.customerId);
    setPrintDoc({
      mode,
      invoiceNumber: tx.invoiceNumber,
      issueDate: getEffectiveTxIssueDate(tx),
      dueDateLabel: c ? `Tanggal ${c.dueDay} / bulan` : 'Sesuai periode tagihan',
      statusLabel:
        tx.status === 'lunas'
          ? 'LUNAS'
          : tx.status === 'batal'
            ? 'BATAL'
            : c?.billingStatus === 'isolir'
              ? 'TERISOLIR'
              : 'BELUM BAYAR',
      customerName: tx.customerName || c?.fullName || 'Pelanggan',
      customerCode: c?.customerCode || '-',
      customerPhone: c?.phone || '-',
      customerAddress: c ? `${c.address} (${c.rtRw})` : '-',
      packageName: c?.packageName || 'Layanan Internet RT-RW Net',
      description: tx.description,
      amount: tx.amount,
      paymentMethod: tx.paymentMethod,
      cashierName: tx.cashierName,
    });
  };

  const dueReminderCustomers = useMemo(() => {
    return customers.filter((c) => {
      if (c.billingStatus === 'lunas') return false;
      const diff = getDaysUntilDue(c.dueDay);
      return diff <= activeReminderDays;
    });
  }, [customers, activeReminderDays]);

  const nodeLookup = useMemo(() => {
    const map: Record<string, NetworkNode> = {};
    nodes.forEach((n) => {
      map[n.id] = n;
    });
    return map;
  }, [nodes]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (statusFilter === 'jatuh_tempo') {
        if (c.billingStatus === 'lunas') return false;
        if (c.billingStatus !== 'isolir' && getDaysUntilDue(c.dueDay) > 0) return false;
      } else if (statusFilter === 'belum_bayar') {
        if (c.billingStatus !== 'belum_bayar') return false;
      } else if (statusFilter === 'isolir') {
        if (c.billingStatus !== 'isolir') return false;
      } else if (statusFilter === 'lunas') {
        if (c.billingStatus !== 'lunas') return false;
      }
      if (!q) return true;
      const odp = c.odpId ? nodeLookup[c.odpId] : undefined;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        c.pppoeUser.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.rtRw.toLowerCase().includes(q) ||
        (odp?.code || '').toLowerCase().includes(q)
      );
    });
  }, [customers, nodeLookup, search, statusFilter]);

  const batchChecklistCustomers = useMemo(() => {
    const q = batchCustomerSearch.trim().toLowerCase();
    return customers.filter((c) => {
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        c.packageName.toLowerCase().includes(q) ||
        c.pppoeUser.toLowerCase().includes(q)
      );
    });
  }, [customers, batchCustomerSearch]);

  const batchProrataPreviewMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeCustomerProrataForMonth>>();
    if (!batchProrataNew) return map;
    for (const c of customers) {
      map.set(
        c.id,
        computeCustomerProrataForMonth({
          monthlyFee: c.monthlyFee,
          createdAt: c.createdAt,
          targetYear: batchYear,
          targetMonth: batchMonth,
          basis: batchProrataBasis,
        })
      );
    }
    return map;
  }, [customers, batchProrataNew, batchYear, batchMonth, batchProrataBasis]);

  const batchSelectedTotalAmount = useMemo(() => {
    const set = new Set(batchSelectedCustomerIds);
    return customers.reduce((sum, c) => {
      if (!set.has(c.id)) return sum;
      const preview = batchProrataPreviewMap.get(c.id);
      return sum + (preview?.applied ? preview.amount : c.monthlyFee);
    }, 0);
  }, [customers, batchSelectedCustomerIds, batchProrataPreviewMap]);

  const selectedVisibleCustomers = useMemo(
    () => filteredCustomers.filter((c) => selectedIds.includes(c.id)),
    [filteredCustomers, selectedIds]
  );

  const selectedVisibleTotalAmount = useMemo(
    () =>
      selectedVisibleCustomers.reduce(
        (sum, c) => sum + (pendingInvoiceByCustomer.get(c.id)?.amount ?? c.monthlyFee),
        0
      ),
    [selectedVisibleCustomers, pendingInvoiceByCustomer]
  );

  const allVisibleSelected =
    filteredCustomers.length > 0 && selectedVisibleCustomers.length === filteredCustomers.length;

  const toggleSelectCustomer = (customerId: string) => {
    setSelectedIds((prev) =>
      prev.includes(customerId) ? prev.filter((id) => id !== customerId) : [...prev, customerId]
    );
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(filteredCustomers.map((c) => c.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      const merged = new Set(selectedIds);
      filteredCustomers.forEach((c) => merged.add(c.id));
      setSelectedIds(Array.from(merged));
    }
  };

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return billingTransactions.filter((t) => {
      if (invoiceStatusFilter !== 'semua' && t.status !== invoiceStatusFilter) return false;
      if (!q) return true;
      return (
        t.invoiceNumber.toLowerCase().includes(q) ||
        (t.customerName || '').toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
      );
    });
  }, [billingTransactions, search, invoiceStatusFilter]);

  const syncNetworkState = async (
    customer: Customer,
    nextBilling: BillingStatus,
    options?: { skipRadiusSync?: boolean }
  ): Promise<{ mikrotikSucceeded: number; mikrotikErrors: string[] }> => {
    if (nextBilling !== 'isolir' && nextBilling !== 'lunas') {
      return { mikrotikSucceeded: 0, mikrotikErrors: [] };
    }
    const isIsolir = nextBilling === 'isolir';
    const normCustUser = (customer.pppoeUser || '').trim().toLowerCase();
    const linkedPppoe = pppoeAccounts.find(
      (p) => p.customerId === customer.id || (normCustUser && p.username.trim().toLowerCase() === normCustUser)
    );
    const linkedDev = devices.find(
      (d) => d.customerId === customer.id || (normCustUser && (d.pppoeUser || '').trim().toLowerCase() === normCustUser)
    );

    const matchedPlan = findUnifiedPlanOption(unifiedPlans, {
      profileName: linkedPppoe?.profile,
      packageId: customer.packageId,
      packageName: customer.packageName,
    });
    const restoreProfile =
      matchedPlan?.profileName ||
      pppoeProfiles.find((pf) => pf.name !== 'ISOLIR-POOL')?.name ||
      '20M-Home';

    let mikrotikSucceeded = 0;
    let mikrotikErrors: string[] = [];
    const effectivePppoeUsername = (linkedPppoe?.username || customer.pppoeUser || '').trim();
    const targetPppoeProfile = isIsolir ? 'ISOLIR-POOL' : restoreProfile;

    if (customer.serviceType === 'hotspot_rumahan') {
      const hsUser = (customer.hotspotUsername || customer.pppoeUser || '').trim();
      if (hsUser) {
        const mkHs = await pushHotspotVouchersToRouters(mikrotikRouters, {
          targetRouterId: customer.mikrotikRouterId,
          users: [
            {
              code: hsUser,
              password: customer.hotspotPassword || hsUser,
              profileName: customer.hotspotProfileName || customer.packageName || 'default',
              durationLabel: '',
              disabled: isIsolir,
              comment: `Hotspot Rumahan · ${customer.customerCode} · ${isIsolir ? 'Isolir' : 'Lunas'}`,
            },
          ],
        });
        mikrotikSucceeded = mkHs.succeeded;
        mikrotikErrors = mkHs.errors;
      }
    } else if (linkedPppoe || effectivePppoeUsername) {
      if (linkedPppoe) {
        await updatePppoeAccountStatus(
          linkedPppoe,
          isIsolir ? 'isolir' : 'offline',
          targetPppoeProfile
        );
      }
      const mkPush = await pushSecretChangeToRouters(mikrotikRouters, {
        targetRouterId: customer.mikrotikRouterId || linkedPppoe?.mikrotikRouterId,
        username: effectivePppoeUsername,
        profile: targetPppoeProfile,
        rateLimit: isIsolir ? '64k/64k' : matchedPlan?.rateLimit,
        disabled: isIsolir,
        kickActive: true,
      });
      mikrotikSucceeded = mkPush.succeeded;
      mikrotikErrors = mkPush.errors;
    }
    if (!options?.skipRadiusSync) {
      const nextCusts = customers.map((c) =>
        c.id === customer.id ? { ...c, billingStatus: nextBilling } : c
      );
      const nextAccounts = linkedPppoe
        ? pppoeAccounts.map((a) =>
            a.id === linkedPppoe.id
              ? {
                  ...a,
                  status: (isIsolir ? 'isolir' : 'offline') as 'isolir' | 'offline',
                  profile: targetPppoeProfile,
                }
              : a
          )
        : pppoeAccounts;
      void syncUsersToRadiusServer({
        pppoeProfiles,
        pppoeAccounts: nextAccounts,
        customers: nextCusts,
      }).catch(() => {});
    }
    if (linkedDev) {
      await updateAcsDeviceCommand(
        linkedDev.id,
        isIsolir ? 'Isolir Tagihan Pelanggan' : 'Aktivasi Lunas Tagihan',
        {
          status: isIsolir ? 'los' : 'online',
          rxPowerDbm: isIsolir ? -40.0 : linkedDev.rxPowerDbm <= -35 ? -19.5 : linkedDev.rxPowerDbm,
          uptimeSeconds: isIsolir ? 0 : Math.max(60, linkedDev.uptimeSeconds),
        }
      );
      if (linkedDev.genieAcsId) {
        await runGenieAcsRemoteTask(linkedDev, 'refresh');
      }
    }
    return { mikrotikSucceeded, mikrotikErrors };
  };

  const openEditModal = (c: Customer) => {
    const linkedPppoe = pppoeAccounts.find(
      (p) => p.customerId === c.id || p.username === c.pppoeUser
    );
    const matchedPlan = findUnifiedPlanOption(unifiedPlans, {
      profileName: linkedPppoe?.profile,
      packageId: c.packageId,
      packageName: c.packageName,
    });
    setEditTarget(c);
    setEditPackageId(matchedPlan?.packageId || c.packageId || packages[0]?.id || '');
    setEditProfileName(
      matchedPlan?.profileName ||
        (linkedPppoe?.profile && !linkedPppoe.profile.toUpperCase().includes('ISOLIR')
          ? linkedPppoe.profile
          : unifiedPlans[0]?.profileName || '20M-Home')
    );
    setEditMonthlyFee(c.monthlyFee);
    setEditDueDay(c.dueDay || 10);
    setEditStatus(c.billingStatus);
    setSyncNetworkOnSave(true);
  };

  const handleSelectPlanInEdit = (profileName: string) => {
    setEditProfileName(profileName);
    const plan = unifiedPlans.find((u) => u.profileName === profileName);
    if (plan) {
      setEditPackageId(plan.packageId);
      setEditMonthlyFee(plan.monthlyPrice);
    }
  };

  const handleSaveCustomerBilling = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    setFeedback(null);
    try {
      const selectedPlan =
        unifiedPlans.find((u) => u.profileName === editProfileName) ||
        findUnifiedPlanOption(unifiedPlans, { packageId: editPackageId });
      const pkgName = selectedPlan?.packageName || editTarget.packageName;
      const nextPkgId = selectedPlan?.packageId || editPackageId || editTarget.packageId;
      await updateCustomerBillingConfig(editTarget.id, {
        packageId: nextPkgId,
        packageName: pkgName,
        monthlyFee: editMonthlyFee,
        dueDay: editDueDay,
        billingStatus: editStatus,
      });
      let mkWarn = '';
      if (syncNetworkOnSave) {
        if (editStatus !== editTarget.billingStatus) {
          const syncRes = await syncNetworkState(
            { ...editTarget, packageId: nextPkgId, packageName: pkgName },
            editStatus
          );
          if (syncRes.mikrotikSucceeded === 0 && syncRes.mikrotikErrors.length > 0) {
            mkWarn = ` (MikroTik gagal: ${syncRes.mikrotikErrors[0]})`;
          }
        } else if (selectedPlan && editStatus !== 'isolir') {
          const linkedPppoe = pppoeAccounts.find(
            (p) => p.customerId === editTarget.id || p.username === editTarget.pppoeUser
          );
          if (
            linkedPppoe &&
            (linkedPppoe.profile !== selectedPlan.profileName || nextPkgId !== editTarget.packageId)
          ) {
            await updatePppoeAccountStatus(
              linkedPppoe,
              linkedPppoe.status,
              selectedPlan.profileName
            );
            const mkPush = await pushSecretChangeToRouters(mikrotikRouters, {
              targetRouterId: editTarget.mikrotikRouterId || linkedPppoe.mikrotikRouterId,
              username: linkedPppoe.username,
              profile: selectedPlan.profileName,
              rateLimit: selectedPlan.rateLimit,
              kickActive: true,
            });
            if (mkPush.succeeded === 0 && mkPush.errors.length > 0) {
              mkWarn = ` (MikroTik gagal: ${mkPush.errors[0]})`;
            }
            void syncUsersToRadiusServer({
              pppoeProfiles,
              pppoeAccounts,
              customers,
            }).catch(() => {});
          }
        }
      }
      setFeedback({
        ok: true,
        message: `Pengaturan tagihan ${editTarget.fullName} (Jatuh tempo tgl ${editDueDay}, tarif ${formatRupiah(editMonthlyFee)}) berhasil disimpan & disinkronkan${mkWarn}.`,
      });
      setEditTarget(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const openBulkEditModal = () => {
    if (selectedVisibleCustomers.length === 0) return;
    const first = selectedVisibleCustomers[0];
    const defaultPlan = unifiedPlans[0];
    setBulkApplyDueDay(true);
    setBulkDueDay(first.dueDay || 10);
    setBulkApplyPlan(false);
    setBulkProfileName(defaultPlan?.profileName || '');
    setBulkMonthlyFee(defaultPlan?.monthlyPrice ?? first.monthlyFee);
    setBulkApplyStatus(false);
    setBulkStatus(first.billingStatus);
    setBulkSyncNetwork(true);
    setShowBulkEditModal(true);
  };

  const handleSaveBulkEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedVisibleCustomers.length === 0) return;
    if (!bulkApplyDueDay && !bulkApplyPlan && !bulkApplyStatus) {
      setFeedback({
        ok: false,
        message: 'Centang minimal satu pengaturan yang ingin diterapkan ke pelanggan terpilih.',
      });
      return;
    }

    setSavingBulkEdit(true);
    setFeedback(null);
    try {
      const selectedPlan = bulkApplyPlan
        ? unifiedPlans.find((u) => u.profileName === bulkProfileName) || unifiedPlans[0]
        : undefined;
      const updates: {
        packageId?: string;
        packageName?: string;
        monthlyFee?: number;
        dueDay?: number;
        billingStatus?: BillingStatus;
      } = {};
      if (bulkApplyDueDay) updates.dueDay = bulkDueDay;
      if (bulkApplyPlan && selectedPlan) {
        updates.packageId = selectedPlan.packageId;
        updates.packageName = selectedPlan.packageName;
        updates.monthlyFee = bulkMonthlyFee;
      }
      if (bulkApplyStatus) {
        updates.billingStatus = bulkStatus;
      }

      const targetIds = selectedVisibleCustomers.map((c) => c.id);
      const count = await batchUpdateCustomersBillingConfig(targetIds, updates);

      let mkSynced = 0;
      if (bulkSyncNetwork && (bulkApplyStatus || (bulkApplyPlan && selectedPlan))) {
        for (const c of selectedVisibleCustomers) {
          const nextStatus = bulkApplyStatus ? bulkStatus : c.billingStatus;
          const nextCustomer: Customer = {
            ...c,
            ...(updates.packageId ? { packageId: updates.packageId } : {}),
            ...(updates.packageName ? { packageName: updates.packageName } : {}),
            ...(typeof updates.monthlyFee === 'number' ? { monthlyFee: updates.monthlyFee } : {}),
            billingStatus: nextStatus,
          };
          if (bulkApplyStatus && bulkStatus !== c.billingStatus) {
            const res = await syncNetworkState(nextCustomer, bulkStatus, { skipRadiusSync: true });
            if (res.mikrotikSucceeded > 0) mkSynced += 1;
          } else if (bulkApplyPlan && selectedPlan && nextStatus !== 'isolir') {
            const linkedPppoe = pppoeAccounts.find(
              (p) => p.customerId === c.id || p.username === c.pppoeUser
            );
            if (linkedPppoe) {
              await updatePppoeAccountStatus(
                linkedPppoe,
                linkedPppoe.status,
                selectedPlan.profileName
              );
              const mkPush = await pushSecretChangeToRouters(mikrotikRouters, {
                targetRouterId: c.mikrotikRouterId || linkedPppoe.mikrotikRouterId,
                username: linkedPppoe.username,
                profile: selectedPlan.profileName,
                rateLimit: selectedPlan.rateLimit,
                kickActive: true,
              });
              if (mkPush.succeeded > 0) mkSynced += 1;
            }
          }
        }
        void syncUsersToRadiusServer({
          pppoeProfiles,
          pppoeAccounts,
          customers,
        }).catch(() => {});
      }

      setShowBulkEditModal(false);
      setSelectedIds([]);
      setFeedback({
        ok: true,
        message: `${count} pelanggan berhasil diperbarui secara massal${
          mkSynced > 0 ? ` · ${mkSynced} perangkat MikroTik tersinkron` : ''
        }.`,
      });
    } finally {
      setSavingBulkEdit(false);
    }
  };

  const prorataPreview = useMemo(
    () =>
      calculateProrataAmount({
        monthlyFee: prorataBaseFee,
        startDate: prorataStartDate,
        endDate: prorataEndDate,
        basis: prorataBasis,
      }),
    [prorataBaseFee, prorataStartDate, prorataEndDate, prorataBasis]
  );

  const applyProrataValues = (
    target: Customer,
    startDate: string,
    endDate: string,
    basis: ProrataBasis,
    baseFee: number
  ) => {
    const calc = calculateProrataAmount({
      monthlyFee: baseFee,
      startDate,
      endDate,
      basis,
    });
    if (calc.valid) {
      setInvoiceAmount(calc.amount);
      setInvoiceDesc(
        `Tagihan Prorata ${calc.activeDays}/${calc.totalCycleDays} hr (${calc.periodText}) - ${target.fullName} (${target.packageName})`
      );
    }
  };

  const openInvoiceModal = (
    c: Customer,
    defaultMode: 'pending' | 'lunas',
    enableProrata?: boolean,
    allowSwitchCustomer = false
  ) => {
    const { startDate, endDate } = getDefaultProrataDates(c);
    const pendingTx = pendingInvoiceByCustomer.get(c.id);
    const now = new Date();
    const autoProrata =
      enableProrata === undefined && !(defaultMode === 'lunas' && pendingTx)
        ? computeCustomerProrataForMonth({
            monthlyFee: c.monthlyFee,
            createdAt: c.createdAt,
            targetYear: now.getFullYear(),
            targetMonth: now.getMonth(),
            basis: 'calendar',
          })
        : null;
    const shouldUseProrata = enableProrata ?? Boolean(autoProrata?.applied);

    setInvoiceTarget(c);
    setInvoiceAllowSwitchCustomer(allowSwitchCustomer);
    setInvoiceMode(defaultMode);
    setInvoiceMethod('QRIS');
    setSendWaOnInvoicePay(Boolean(c.phone && c.phone !== '-' && (waSettings.autoSendInvoice ?? true)));
    setProrataStartDate(startDate);
    setProrataEndDate(endDate);
    setProrataBasis('calendar');
    setProrataBaseFee(c.monthlyFee);
    setUseProrata(shouldUseProrata);
    if (shouldUseProrata) {
      applyProrataValues(c, startDate, endDate, 'calendar', c.monthlyFee);
    } else if (defaultMode === 'lunas' && pendingTx) {
      setInvoiceAmount(pendingTx.amount);
      setInvoiceDesc(pendingTx.description);
    } else {
      setInvoiceAmount(c.monthlyFee);
      setInvoiceDesc(`Tagihan ${getDefaultPeriodLabel()} - ${c.fullName} (${c.packageName})`);
    }
  };

  const handleToggleProrata = (enabled: boolean) => {
    setUseProrata(enabled);
    if (!invoiceTarget) return;
    if (enabled) {
      const fee = prorataBaseFee > 0 ? prorataBaseFee : invoiceTarget.monthlyFee;
      setProrataBaseFee(fee);
      applyProrataValues(invoiceTarget, prorataStartDate, prorataEndDate, prorataBasis, fee);
    } else {
      setInvoiceAmount(invoiceTarget.monthlyFee);
      setInvoiceDesc(
        `Tagihan ${getDefaultPeriodLabel()} - ${invoiceTarget.fullName} (${invoiceTarget.packageName})`
      );
    }
  };

  const handleSelectProrataCustomer = (customerId: string) => {
    const picked = customers.find((c) => c.id === customerId);
    if (!picked) return;
    openInvoiceModal(picked, invoiceMode, useProrata, true);
  };

  const buildWaInvoicePayload = (
    customer: Customer,
    invoiceNumber: string,
    amount: number,
    paymentMethod: string,
    description?: string,
    remainingBalance?: number
  ): WaInvoiceAttachmentData => ({
    invoiceNumber,
    brandName: brandName || 'IQO MEDIA',
    officeAddress,
    whatsappNumber,
    customerName: customer.fullName,
    customerCode: customer.customerCode,
    customerPhone: customer.phone,
    customerAddress: `${customer.address}${customer.rtRw ? ` (${customer.rtRw})` : ''}`,
    packageName: customer.packageName,
    description: description || `Tagihan ${getDefaultPeriodLabel()} - ${customer.packageName}`,
    amount,
    paymentMethod,
    periodLabel: getDefaultPeriodLabel(),
    cashierName,
    remainingBalance:
      typeof remainingBalance === 'number' ? remainingBalance : customer.balance || 0,
    statusLabel: 'LUNAS',
  });

  const dispatchPaidInvoiceWa = async (
    customer: Customer,
    invoiceData: WaInvoiceAttachmentData,
    detailLabel: string,
    opts?: { template?: string; templateType?: string }
  ): Promise<{ ok: boolean; withPdf?: boolean; fallbackUrl: string }> => {
    const tpl = opts?.template || waSettings.tplPembayaran || getDefaultWaSettings().tplPembayaran;
    const res = await sendWaInvoiceWithPdf({
      phone: customer.phone,
      template: tpl,
      invoiceData,
    });
    await addWaLog(uid, {
      recipient: res.recipient || customer.phone,
      templateType: opts?.templateType || 'faktur-pembayaran',
      message: res.message,
      channel: res.ok ? 'baileys-bot' : 'wa-web',
      status: 'terkirim',
      detail: res.ok
        ? `${detailLabel}${res.withPdf ? ' (+PDF)' : ''}`
        : `${detailLabel} (tautan WA Web)`,
    }).catch(() => {});
    return { ok: res.ok, withPdf: res.withPdf, fallbackUrl: res.fallbackUrl };
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceTarget || invoiceAmount <= 0) return;
    if (useProrata && !prorataPreview.valid) {
      setFeedback({
        ok: false,
        message: 'Rentang tanggal prorata tidak valid. Pastikan tanggal mulai tidak melewati tanggal akhir.',
      });
      return;
    }
    if (
      invoiceMode === 'lunas' &&
      invoiceMethod === 'Saldo Pelanggan' &&
      (invoiceTarget.balance || 0) < invoiceAmount
    ) {
      setFeedback({
        ok: false,
        message: `Saldo ${invoiceTarget.fullName} (${formatRupiah(invoiceTarget.balance || 0)}) tidak mencukupi untuk pembayaran ${formatRupiah(invoiceAmount)}. Silakan Top-up Saldo terlebih dahulu.`,
      });
      return;
    }
    setSavingInvoice(true);
    setFeedback(null);
    try {
      const pendingTx = pendingInvoiceByCustomer.get(invoiceTarget.id);
      const cleanDesc =
        invoiceDesc.trim() ||
        pendingTx?.description ||
        `Tagihan Bulanan - ${invoiceTarget.fullName}`;
      const nextRemainingBalance =
        invoiceMethod === 'Saldo Pelanggan'
          ? Math.max(0, (invoiceTarget.balance || 0) - invoiceAmount)
          : invoiceTarget.balance || 0;

      if (invoiceMode === 'lunas' && pendingTx) {
        const overrides =
          useProrata ||
          invoiceAmount !== pendingTx.amount ||
          cleanDesc !== pendingTx.description
            ? {
                amount: invoiceAmount,
                description: cleanDesc,
              }
            : undefined;
        await updateInvoiceStatus(
          pendingTx.id,
          'lunas',
          invoiceTarget.id,
          invoiceMethod,
          overrides
        );
        await syncNetworkState(invoiceTarget, 'lunas');
        let waNote = '';
        let waLink: string | undefined;
        if (sendWaOnInvoicePay && invoiceTarget.phone && invoiceTarget.phone !== '-') {
          const waRes = await dispatchPaidInvoiceWa(
            invoiceTarget,
            buildWaInvoicePayload(
              invoiceTarget,
              pendingTx.invoiceNumber,
              invoiceAmount,
              invoiceMethod,
              cleanDesc,
              nextRemainingBalance
            ),
            `Faktur ${pendingTx.invoiceNumber}`
          );
          waNote = waRes.ok
            ? ` · Faktur WA${waRes.withPdf ? ' + PDF' : ''} terkirim`
            : ' · Faktur WA siap dikirim via WhatsApp Web';
          if (!waRes.ok) waLink = waRes.fallbackUrl;
        }
        setFeedback({
          ok: true,
          message: `Invoice ${pendingTx.invoiceNumber} milik ${invoiceTarget.fullName} telah dilunasi (${formatRupiah(invoiceAmount)})${
            useProrata ? ` · ${prorataPreview.summary}` : ''
          }${waNote}.`,
          waLink,
        });
      } else {
        const invNumber = await createBillingInvoice({
          uid,
          cashierName,
          customer: invoiceTarget,
          amount: invoiceAmount,
          paymentMethod: invoiceMethod,
          description: cleanDesc,
          status: invoiceMode,
        });
        let waNote = '';
        let waLink: string | undefined;
        if (invoiceMode === 'lunas') {
          await syncNetworkState(invoiceTarget, 'lunas');
          if (sendWaOnInvoicePay && invoiceTarget.phone && invoiceTarget.phone !== '-') {
            const waRes = await dispatchPaidInvoiceWa(
              invoiceTarget,
              buildWaInvoicePayload(
                invoiceTarget,
                invNumber,
                invoiceAmount,
                invoiceMethod,
                cleanDesc,
                nextRemainingBalance
              ),
              `Faktur ${invNumber}`
            );
            waNote = waRes.ok
              ? ` · Faktur WA${waRes.withPdf ? ' + PDF' : ''} terkirim`
              : ' · Faktur WA siap dikirim via WhatsApp Web';
            if (!waRes.ok) waLink = waRes.fallbackUrl;
          }
        } else if (sendWaOnInvoicePay && invoiceTarget.phone && invoiceTarget.phone !== '-') {
          const waRes = await sendPendingInvoiceWa({
            phone: invoiceTarget.phone,
            template: waSettings.tplInvoice || getDefaultWaSettings().tplInvoice,
            dueDateLabel: `Tanggal ${invoiceTarget.dueDay || 10}`,
            invoiceData: {
              ...buildWaInvoicePayload(
                invoiceTarget,
                invNumber,
                invoiceAmount,
                'QRIS / Transfer',
                cleanDesc,
                invoiceTarget.balance || 0
              ),
              statusLabel: 'BELUM BAYAR',
            },
          });
          await addWaLog(uid, {
            recipient: waRes.recipient || invoiceTarget.phone,
            templateType: 'tagihan-baru',
            message: waRes.message,
            channel: waRes.ok ? 'baileys-bot' : 'wa-web',
            status: waRes.ok ? 'terkirim' : 'gagal',
            detail: waRes.ok
              ? `Invoice ${invNumber}${waRes.withPdf ? ' (+PDF)' : ''}`
              : waRes.error || 'Bot WA belum terhubung',
          }).catch(() => {});
          waNote = waRes.ok
            ? ` · Tagihan WA${waRes.withPdf ? ' + PDF' : ''} terkirim`
            : ` · WA gagal (${waRes.error || 'Bot WA belum aktif'}) — klik tombol WA Web`;
          if (!waRes.ok) waLink = waRes.fallbackUrl;
        }
        setFeedback({
          ok: true,
          message:
            invoiceMode === 'lunas'
              ? `Pembayaran ${invNumber} (${formatRupiah(invoiceAmount)}) dicatat LUNAS${
                  useProrata ? ` · ${prorataPreview.summary}` : ''
                }${waNote}.`
              : `Invoice ${invNumber} (${formatRupiah(invoiceAmount)}) diterbitkan sebagai tagihan pending${
                  useProrata ? ` · ${prorataPreview.summary}` : ''
                }${waNote}.`,
          waLink,
        });
      }
      setInvoiceTarget(null);
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Gagal memproses tagihan pelanggan.',
      });
    } finally {
      setSavingInvoice(false);
    }
  };

  const handleBatchMarkLunas = async () => {
    if (selectedVisibleCustomers.length === 0) return;
    setBatchPaying(true);
    setFeedback(null);
    let paidOk = 0;
    let totalPaid = 0;
    let mkOk = 0;
    const skippedInsufficient: string[] = [];
    const paidIds = new Set<string>();
    try {
      const periodLabel = getDefaultPeriodLabel();
      const nowForProrata = new Date();
      for (const customer of selectedVisibleCustomers) {
        const pendingTx = pendingInvoiceByCustomer.get(customer.id);
        const prorataInfo =
          !pendingTx && customer.monthlyFee > 0
            ? computeCustomerProrataForMonth({
                monthlyFee: customer.monthlyFee,
                createdAt: customer.createdAt,
                targetYear: nowForProrata.getFullYear(),
                targetMonth: nowForProrata.getMonth(),
                basis: 'calendar',
              })
            : null;
        const nominal = pendingTx?.amount ?? (prorataInfo?.applied ? prorataInfo.amount : customer.monthlyFee);
        if (batchMethod === 'Saldo Pelanggan' && (customer.balance || 0) < nominal) {
          skippedInsufficient.push(customer.fullName);
          continue;
        }
        try {
          if (pendingTx) {
            await updateInvoiceStatus(pendingTx.id, 'lunas', customer.id, batchMethod);
          } else if (customer.monthlyFee > 0) {
            await createBillingInvoice({
              uid,
              cashierName,
              customer,
              amount: nominal,
              paymentMethod: batchMethod,
              description: prorataInfo?.applied && prorataInfo.calc
                ? `Tagihan Prorata ${prorataInfo.calc.activeDays}/${prorataInfo.calc.totalCycleDays} hr (${prorataInfo.calc.periodText}) - ${customer.fullName} (${customer.packageName})`
                : `Tagihan ${periodLabel} - ${customer.fullName} (${customer.packageName})`,
              status: 'lunas',
            });
          } else {
            await updateCustomerBillingStatus(customer.id, 'lunas');
          }
          const syncRes = await syncNetworkState(customer, 'lunas', { skipRadiusSync: true });
          if (syncRes.mikrotikSucceeded > 0) mkOk += 1;
          paidIds.add(customer.id);
          paidOk += 1;
          totalPaid += nominal;
        } catch {
          skippedInsufficient.push(customer.fullName);
        }
      }

      const nextCustomers = customers.map((c) =>
        paidIds.has(c.id) ? { ...c, billingStatus: 'lunas' as const } : c
      );
      void syncUsersToRadiusServer({
        pppoeProfiles,
        pppoeAccounts,
        customers: nextCustomers,
      }).catch(() => {});

      setSelectedIds((prev) => prev.filter((id) => !paidIds.has(id)));
      setFeedback({
        ok: paidOk > 0,
        message:
          paidOk > 0
            ? `${paidOk} pelanggan berhasil dilunasi sekaligus (${formatRupiah(totalPaid)}) via ${batchMethod}${
                mkOk > 0 ? ` · ${mkOk} akun MikroTik diaktifkan kembali` : ''
              }${
                skippedInsufficient.length > 0
                  ? ` · Dilewati karena saldo kurang: ${skippedInsufficient.join(', ')}`
                  : ''
              }.`
            : `Tidak ada pelanggan yang dapat dilunasi (${skippedInsufficient.join(', ')} saldo tidak mencukupi).`,
      });
    } finally {
      setBatchPaying(false);
    }
  };

  const handleToggleIsolir = async (c: Customer) => {
    const nextStatus: BillingStatus = c.billingStatus === 'isolir' ? 'lunas' : 'isolir';
    setBusyId(c.id);
    setFeedback(null);
    try {
      await updateCustomerBillingStatus(c.id, nextStatus);
      const syncRes = await syncNetworkState(c, nextStatus);
      const hasMkError = syncRes.mikrotikSucceeded === 0 && syncRes.mikrotikErrors.length > 0;
      const mkNote =
        syncRes.mikrotikSucceeded > 0
          ? ` & MikroTik terputus/tersinkron`
          : syncRes.mikrotikErrors.length > 0
            ? ` (MikroTik gagal: ${syncRes.mikrotikErrors[0]})`
            : '';
      setFeedback({
        ok: !hasMkError,
        message:
          nextStatus === 'isolir'
            ? `Pelanggan ${c.fullName} diisolir (layanan & perangkat disinkronkan${mkNote}).`
            : `Layanan ${c.fullName} diaktifkan kembali dan status tagihan diset LUNAS${mkNote}.`,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSendWaReminder = async (
    customer: Customer,
    templateMode: 'invoice' | 'isolir' | 'pembayaran',
    invoiceCode?: string,
    amountOverride?: number,
    methodLabel?: string
  ) => {
    if (templateMode === 'pembayaran') {
      const paidTx = paidInvoiceByCustomer.get(customer.id);
      const invNumber =
        invoiceCode || paidTx?.invoiceNumber || `INV-${customer.customerCode}`;
      const amount = amountOverride ?? paidTx?.amount ?? customer.monthlyFee;
      const method = methodLabel || paidTx?.paymentMethod || 'Tunai / QRIS';
      const invData = buildWaInvoicePayload(
        customer,
        invNumber,
        amount,
        method,
        paidTx?.description,
        customer.balance || 0
      );
      setBusyId(customer.id);
      setFeedback(null);
      try {
        const waRes = await dispatchPaidInvoiceWa(
          customer,
          invData,
          `Faktur Pembayaran ${invNumber}`
        );
        if (waRes.ok) {
          setFeedback({
            ok: true,
            message: `Faktur Pembayaran${waRes.withPdf ? ' + PDF' : ''} berhasil dikirim ke WhatsApp ${customer.fullName} (${customer.phone}).`,
          });
        } else {
          setFeedback({
            ok: true,
            message: `Bot WhatsApp belum terhubung. Klik tombol di kanan untuk mengirim Faktur Pembayaran ke ${customer.fullName} via WhatsApp Web.`,
            waLink: waRes.fallbackUrl,
          });
        }
      } finally {
        setBusyId(null);
      }
      return;
    }

    const rawTpl =
      templateMode === 'isolir'
        ? waSettings.tplIsolir
        : waSettings.tplInvoice;

    const pendingTx = pendingInvoiceByCustomer.get(customer.id);
    const inv = invoiceCode || pendingTx?.invoiceNumber || `TAG-${customer.customerCode}`;
    const nominal = formatRupiah(amountOverride ?? pendingTx?.amount ?? customer.monthlyFee);
    const msg = rawTpl
      .replace(/\{\{nama\}\}/g, customer.fullName)
      .replace(/\{\{kode_pelanggan\}\}/g, customer.customerCode)
      .replace(/\{\{paket\}\}/g, customer.packageName)
      .replace(/\{\{tagihan\}\}/g, nominal)
      .replace(/\{\{invoice\}\}/g, inv)
      .replace(/\{\{jatuh_tempo\}\}/g, `Tanggal ${customer.dueDay}`)
      .replace(/\{\{metode\}\}/g, methodLabel || 'QRIS / Transfer')
      .replace(/\{\{brand\}\}/g, brandName || 'IQO MEDIA');

    const waPhone = formatWaPhone(customer.phone);
    const waLink = `https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`;

    setBusyId(customer.id);
    setFeedback(null);
    try {
      const resp = await fetch('/api/wa/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: customer.phone, message: msg }),
      });
      const json = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (resp.ok && json.ok) {
        await addWaLog(uid, {
          recipient: customer.phone,
          templateType: templateMode,
          message: msg,
          channel: 'baileys-bot',
          status: 'terkirim',
          detail: `Pengingat tagihan ${customer.fullName}`,
        });
        setFeedback({
          ok: true,
          message: `Pesan WhatsApp tagihan berhasil dikirim otomatis ke ${customer.fullName} (${customer.phone}).`,
        });
      } else {
        await addWaLog(uid, {
          recipient: customer.phone,
          templateType: templateMode,
          message: msg,
          channel: 'wa-web',
          status: 'terkirim',
          detail: 'Disiapkan via tautan WhatsApp Web',
        });
        setFeedback({
          ok: true,
          message: `Bot WhatsApp Web belum terhubung. Klik tombol di kanan untuk mengirim langsung ke ${customer.fullName} via WhatsApp Web.`,
          waLink,
        });
      }
    } catch {
      setFeedback({
        ok: true,
        message: `Siapkan pengiriman tagihan ${customer.fullName} melalui WhatsApp Web.`,
        waLink,
      });
    } finally {
      setBusyId(null);
    }
  };

  const openBatchGenerateModal = (preselectedIds?: string[]) => {
    setBatchCustomerSearch('');
    const eligibleWithoutPending = customers.filter(
      (c) => c.monthlyFee > 0 && !pendingInvoiceByCustomer.has(c.id)
    );
    if (preselectedIds && preselectedIds.length > 0) {
      const preSet = new Set(preselectedIds);
      const validPre = eligibleWithoutPending
        .filter((c) => preSet.has(c.id))
        .map((c) => c.id);
      setBatchSelectedCustomerIds(validPre);
    } else {
      const unpaidEligible = eligibleWithoutPending
        .filter((c) => c.billingStatus !== 'lunas')
        .map((c) => c.id);
      setBatchSelectedCustomerIds(
        unpaidEligible.length > 0
          ? unpaidEligible
          : eligibleWithoutPending.map((c) => c.id)
      );
    }
    setSendWaOnBatchGenerate(waSettings.autoSendInvoice ?? true);
    setShowBatchModal(true);
  };

  const toggleBatchCustomer = (customerId: string) => {
    setBatchSelectedCustomerIds((prev) =>
      prev.includes(customerId) ? prev.filter((id) => id !== customerId) : [...prev, customerId]
    );
  };

  const openManualInvoiceModal = (preselectedCustomer?: Customer) => {
    const target = preselectedCustomer || filteredCustomers[0] || customers[0];
    if (!target) {
      setFeedback({
        ok: false,
        message: 'Belum ada data pelanggan untuk dibuatkan invoice manual.',
      });
      return;
    }
    const now = new Date();
    const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, Math.min(target.dueDay || 10, 28));
    const initYear = prevMonthDate.getFullYear();
    const initMonth = prevMonthDate.getMonth();
    setManualCustomerId(target.id);
    setManualMonth(initMonth);
    setManualYear(initYear);
    setManualDate(syncIsoDateYearMonth(toIsoDateInput(prevMonthDate), initYear, initMonth));
    setManualTime('09:00');
    setManualAmount(target.monthlyFee > 0 ? target.monthlyFee : 100000);
    setManualMethod('Tunai');
    setManualStatus('lunas');
    setManualNote('');
    setManualKeepBillingStatus(true);
    setShowManualModal(true);
  };

  const handleSaveManualInvoice = async (printAfter: boolean) => {
    const cust = customers.find((c) => c.id === manualCustomerId);
    if (!cust) {
      setFeedback({ ok: false, message: 'Pilih pelanggan terlebih dahulu.' });
      return;
    }
    const safeAmount = Math.max(1000, Math.round(Number(manualAmount) || 0));
    if (
      manualStatus === 'lunas' &&
      manualMethod === 'Saldo Pelanggan' &&
      (cust.balance || 0) < safeAmount
    ) {
      setFeedback({
        ok: false,
        message: `Saldo ${cust.fullName} (${formatRupiah(cust.balance || 0)}) tidak mencukupi untuk nominal ${formatRupiah(safeAmount)}.`,
      });
      return;
    }
    const monthName = MONTH_NAMES_ID[manualMonth] || MONTH_NAMES_ID[0];
    const periodText = `${monthName} ${manualYear}`;
    const safeDate = manualDate || toIsoDateInput(new Date());
    const safeTime = manualTime || '09:00';
    const customNote = manualNote.trim();
    const composedDesc = `Tagihan Manual ${periodText} [Tgl: ${safeDate} ${safeTime}] - ${cust.fullName} (${
      customNote || cust.packageName
    })`.slice(0, 240);

    setSavingManualInvoice(true);
    setFeedback(null);
    try {
      const invNumber = await createBillingInvoice({
        uid,
        cashierName,
        customer: cust,
        amount: safeAmount,
        paymentMethod: manualMethod,
        description: composedDesc,
        status: manualStatus,
        preserveCustomerBillingStatus: manualKeepBillingStatus,
      });
      const displayDate = formatManualDateTimeDisplay(safeDate, safeTime);
      setShowManualModal(false);
      setFeedback({
        ok: true,
        message: `Invoice Manual ${invNumber} (${periodText} · ${displayDate}) untuk ${cust.fullName} senilai ${formatRupiah(safeAmount)} berhasil disimpan.`,
      });
      if (printAfter) {
        setPrintDoc({
          mode: 'invoice',
          invoiceNumber: invNumber,
          issueDate: displayDate,
          dueDateLabel: `${periodText} (Tgl ${cust.dueDay})`,
          statusLabel:
            manualStatus === 'lunas'
              ? 'LUNAS'
              : cust.billingStatus === 'isolir'
                ? 'TERISOLIR'
                : 'BELUM BAYAR',
          customerName: cust.fullName,
          customerCode: cust.customerCode,
          customerPhone: cust.phone,
          customerAddress: `${cust.address} (${cust.rtRw})`,
          packageName: cust.packageName,
          description: composedDesc,
          amount: safeAmount,
          paymentMethod: manualMethod,
          cashierName,
        });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Gagal membuat invoice manual.',
      });
    } finally {
      setSavingManualInvoice(false);
    }
  };

  const handleBatchGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (batchSelectedCustomerIds.length === 0) {
      setFeedback({
        ok: false,
        message: 'Centang minimal satu pelanggan pada checklist untuk menerbitkan tagihan.',
      });
      return;
    }
    const periodLabel = `${MONTH_NAMES_ID[batchMonth] || 'Januari'} ${batchYear}`;
    setGeneratingBatch(true);
    setFeedback(null);
    try {
      const createdInvoices = await generateMonthlyInvoicesBatch({
        uid,
        cashierName,
        customers,
        existingTransactions: transactions,
        periodLabel,
        resetPaidToUnpaid: resetPaidCycle,
        customerIds: batchSelectedCustomerIds,
        prorataNewCustomers: batchProrataNew,
        prorataBasis: batchProrataBasis,
        targetYear: batchYear,
        targetMonth: batchMonth,
      });

      let waSentOk = 0;
      let waFailed = 0;
      let firstWaFallback: string | undefined;
      if (sendWaOnBatchGenerate && createdInvoices.length > 0) {
        const customerMap = new Map(customers.map((c) => [c.id, c]));
        const invoiceTpl = waSettings.tplInvoice || getDefaultWaSettings().tplInvoice;
        for (const item of createdInvoices) {
          const customer = customerMap.get(item.customerId);
          if (!customer || !customer.phone || customer.phone === '-') continue;
          const waRes = await sendPendingInvoiceWa({
            phone: customer.phone,
            template: invoiceTpl,
            dueDateLabel: `Tanggal ${customer.dueDay || 10}`,
            invoiceData: {
              ...buildWaInvoicePayload(
                customer,
                item.invoiceNumber,
                item.amount,
                'QRIS / Transfer',
                item.description,
                customer.balance || 0
              ),
              periodLabel: item.periodLabel,
              statusLabel: 'BELUM BAYAR',
            },
          });
          await addWaLog(uid, {
            recipient: waRes.recipient || customer.phone,
            templateType: 'tagihan-baru',
            message: waRes.message,
            channel: waRes.ok ? 'baileys-bot' : 'wa-web',
            status: waRes.ok ? 'terkirim' : 'gagal',
            detail: waRes.ok
              ? `Invoice ${item.invoiceNumber}${item.isProrata ? ' (Prorata)' : ''}${waRes.withPdf ? ' (+PDF)' : ''}`
              : waRes.error || 'Bot WA belum terhubung',
          }).catch(() => {});
          if (waRes.ok) {
            waSentOk += 1;
          } else {
            waFailed += 1;
            if (!firstWaFallback) firstWaFallback = waRes.fallbackUrl;
          }
        }
      }

      const prorataCount = createdInvoices.filter((x) => x.isProrata).length;
      const waSummary =
        !sendWaOnBatchGenerate || createdInvoices.length === 0
          ? ''
          : waSentOk > 0
            ? ` · ${waSentOk} tagihan WA terkirim${waFailed > 0 ? ` (${waFailed} gagal)` : ''}`
            : waFailed > 0
              ? ` · WA gagal dikirim ke ${waFailed} pelanggan (pastikan Bot WA aktif)`
              : '';

      setShowBatchModal(false);
      setSelectedIds([]);
      setFeedback({
        ok: true,
        message:
          createdInvoices.length > 0
            ? `${createdInvoices.length} invoice tagihan periode ${periodLabel} berhasil diterbitkan${
                prorataCount > 0 ? ` (${prorataCount} dihitung prorata)` : ''
              }${waSummary}.`
            : 'Semua pelanggan yang dicentang sudah memiliki invoice pending.',
        waLink: waSentOk === 0 ? firstWaFallback : undefined,
      });
    } finally {
      setGeneratingBatch(false);
    }
  };

  const handleConfirmSettleTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTx) return;
    const linkedCustomer = customers.find((c) => c.id === settleTx.customerId);
    if (
      settleMethod === 'Saldo Pelanggan' &&
      linkedCustomer &&
      (linkedCustomer.balance || 0) < settleTx.amount
    ) {
      setFeedback({
        ok: false,
        message: `Saldo ${linkedCustomer.fullName} (${formatRupiah(linkedCustomer.balance || 0)}) tidak mencukupi untuk melunasi ${formatRupiah(settleTx.amount)}.`,
      });
      return;
    }
    setSettlingTx(true);
    setFeedback(null);
    try {
      await updateInvoiceStatus(settleTx.id, 'lunas', settleTx.customerId, settleMethod);
      if (linkedCustomer) {
        await syncNetworkState(linkedCustomer, 'lunas');
      }
      let waNote = '';
      let waLink: string | undefined;
      if (
        sendWaOnSettle &&
        linkedCustomer &&
        linkedCustomer.phone &&
        linkedCustomer.phone !== '-'
      ) {
        const nextBalance =
          settleMethod === 'Saldo Pelanggan'
            ? Math.max(0, (linkedCustomer.balance || 0) - settleTx.amount)
            : linkedCustomer.balance || 0;
        const waRes = await dispatchPaidInvoiceWa(
          linkedCustomer,
          buildWaInvoicePayload(
            linkedCustomer,
            settleTx.invoiceNumber,
            settleTx.amount,
            settleMethod,
            settleTx.description,
            nextBalance
          ),
          `Faktur ${settleTx.invoiceNumber}`
        );
        waNote = waRes.ok
          ? ` · Faktur WA${waRes.withPdf ? ' + PDF' : ''} terkirim`
          : ' · Faktur WA siap dikirim via WhatsApp Web';
        if (!waRes.ok) waLink = waRes.fallbackUrl;
      }
      setFeedback({
        ok: true,
        message: `Invoice ${settleTx.invoiceNumber} (${formatRupiah(settleTx.amount)}) dilunasi via ${settleMethod}${waNote}.`,
        waLink,
      });
      setSettleTx(null);
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Gagal melunasi invoice.',
      });
    } finally {
      setSettlingTx(false);
    }
  };

  const handleCancelInvoice = async (tx: FinancialTransaction) => {
    setBusyId(tx.id);
    setFeedback(null);
    try {
      await updateInvoiceStatus(tx.id, 'batal');
      setFeedback({
        ok: true,
        message: `Invoice ${tx.invoiceNumber} dibatalkan.`,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveReminderSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const safeDays = Math.max(0, Math.min(30, Math.round(reminderDaysDraft || 0)));
    setSavingReminderCfg(true);
    setFeedback(null);
    try {
      const defaultWa = getDefaultWaSettings();
      await updateWaSettings(uid, {
        botNumber: waSettings.botNumber,
        autoSendInvoice: autoSendInvoiceDraft,
        reminderDaysBeforeDue: safeDays,
        autoSendVoucher: waSettings.autoSendVoucher,
        autoSendOutage: waSettings.autoSendOutage,
        tplGangguan: waSettings.tplGangguan,
        tplVoucher: waSettings.tplVoucher,
        tplInvoice: waSettings.tplInvoice,
        tplPembayaran: waSettings.tplPembayaran,
        tplPerpanjangan: waSettings.tplPerpanjangan || defaultWa.tplPerpanjangan,
        tplPelangganBaru: waSettings.tplPelangganBaru || defaultWa.tplPelangganBaru,
        tplResetAkun: waSettings.tplResetAkun || defaultWa.tplResetAkun,
        tplTopUpSaldo: waSettings.tplTopUpSaldo || defaultWa.tplTopUpSaldo,
        tplIsolir: waSettings.tplIsolir,
      });
      setFeedback({
        ok: true,
        message:
          safeDays === 0
            ? 'Pengingat tagihan diatur tepat pada hari jatuh tempo (H-0).'
            : `Pengaturan peringatan tagihan disimpan: dikirim kurang ${safeDays} hari (H-${safeDays}) sebelum jatuh tempo.`,
      });
    } finally {
      setSavingReminderCfg(false);
    }
  };

  const handleSendDueBatchWa = async () => {
    if (dueReminderCustomers.length === 0) return;
    setSendingBatchWa(true);
    setFeedback(null);
    let sentOk = 0;
    let firstWaFallback: string | undefined;
    try {
      for (const customer of dueReminderCustomers) {
        const templateMode = customer.billingStatus === 'isolir' ? 'isolir' : 'invoice';
        const rawTpl = templateMode === 'isolir' ? waSettings.tplIsolir : waSettings.tplInvoice;
        const pendingTx = pendingInvoiceByCustomer.get(customer.id);
        const inv = pendingTx?.invoiceNumber || `TAG-${customer.customerCode}`;
        const nominal = formatRupiah(pendingTx?.amount ?? customer.monthlyFee);
        const msg = rawTpl
          .replace(/\{\{nama\}\}/g, customer.fullName)
          .replace(/\{\{kode_pelanggan\}\}/g, customer.customerCode)
          .replace(/\{\{paket\}\}/g, customer.packageName)
          .replace(/\{\{tagihan\}\}/g, nominal)
          .replace(/\{\{invoice\}\}/g, inv)
          .replace(/\{\{jatuh_tempo\}\}/g, `Tanggal ${customer.dueDay}`)
          .replace(/\{\{metode\}\}/g, 'QRIS / Transfer')
          .replace(/\{\{brand\}\}/g, brandName || 'IQO MEDIA');

        if (!firstWaFallback) {
          firstWaFallback = `https://wa.me/${formatWaPhone(customer.phone)}?text=${encodeURIComponent(msg)}`;
        }

        try {
          const resp = await fetch('/api/wa/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone: customer.phone, message: msg }),
          });
          const json = (await resp.json().catch(() => ({}))) as { ok?: boolean };
          if (resp.ok && json.ok) {
            sentOk += 1;
            await addWaLog(uid, {
              recipient: customer.phone,
              templateType: `pengingat-H${activeReminderDays}`,
              message: msg,
              channel: 'baileys-bot',
              status: 'terkirim',
              detail: `Pengingat jatuh tempo H-${activeReminderDays} ${customer.fullName}`,
            });
          }
        } catch {
          // ignore individual failure and continue batch
        }
      }

      setShowReminderModal(false);
      if (sentOk > 0) {
        setFeedback({
          ok: true,
          message: `Berhasil mengirim pengingat WA otomatis ke ${sentOk} dari ${dueReminderCustomers.length} pelanggan dalam jendela H-${activeReminderDays}.`,
        });
      } else {
        setFeedback({
          ok: false,
          message: `Bot WhatsApp belum terhubung untuk kirim massal. Hubungkan QR Bot di Pengaturan WA atau kirim satu per satu lewat WhatsApp Web.`,
          waLink: firstWaFallback,
        });
      }
    } finally {
      setSendingBatchWa(false);
    }
  };

  const openResetModal = (c: Customer) => {
    const linkedPppoe = pppoeAccounts.find(
      (p) => p.customerId === c.id || p.username === c.pppoeUser
    );
    const linkedDev = devices.find(
      (d) => d.customerId === c.id || d.pppoeUser === c.pppoeUser
    );
    setResetTarget(c);
    setResetPassword('iqomedia123');
    setResetPortalPin(generatePortalPin());
    setResetSendWa(Boolean(c.phone && c.phone !== '-'));
    setResetPppoeSession(Boolean(linkedPppoe));
    setResetPortalBinding(true);
    setResetBillingToUnpaid(false);
    setResetOnt(Boolean(linkedDev));
  };

  const handleConfirmResetAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    const linkedPppoe = pppoeAccounts.find(
      (p) => p.customerId === resetTarget.id || p.username === resetTarget.pppoeUser
    );
    const linkedDev = devices.find(
      (d) => d.customerId === resetTarget.id || d.pppoeUser === resetTarget.pppoeUser
    );
    const matchedPlan = findUnifiedPlanOption(unifiedPlans, {
      profileName: linkedPppoe?.profile,
      packageId: resetTarget.packageId,
      packageName: resetTarget.packageName,
    });
    const matchingPkg = packages.find((p) => p.id === resetTarget.packageId);
    const defaultProfileName =
      matchedPlan?.profileName ||
      pppoeProfiles.find((p) => p.name !== 'ISOLIR-POOL')?.name ||
      (matchingPkg ? `${matchingPkg.speedMbps}M-Home` : '20M-Home');

    setResettingAccount(true);
    setFeedback(null);
    try {
      const nextPass = resetPassword.trim() || 'iqomedia123';
      const nextPin = resetPortalPin.trim() || generatePortalPin();
      const resetRes = await resetCustomerAccount({
        customer: resetTarget,
        linkedPppoe,
        linkedDevice: linkedDev,
        defaultProfileName,
        newPppoePassword: nextPass,
        newPortalPin: nextPin,
        resetPppoeSession: Boolean(resetPppoeSession && linkedPppoe),
        resetPortalBinding,
        resetBillingToUnpaid,
        resetOnt: Boolean(resetOnt && linkedDev),
      });
      if (resetPppoeSession && linkedPppoe) {
        await pushSecretChangeToRouters(mikrotikRouters, {
          targetRouterId: resetTarget.mikrotikRouterId || linkedPppoe.mikrotikRouterId,
          username: linkedPppoe.username,
          password: nextPass,
          profile: defaultProfileName,
          disabled: false,
          kickActive: true,
        });
      }
      void syncUsersToRadiusServer({
        pppoeProfiles,
        pppoeAccounts,
        customers,
      }).catch(() => {});
      if (resetOnt && linkedDev?.genieAcsId) {
        await runGenieAcsRemoteTask(linkedDev, 'reboot');
      }

      let waNote = '';
      let waLink: string | undefined;
      if (resetSendWa && resetTarget.phone && resetTarget.phone !== '-') {
        const defaultWa = getDefaultWaSettings();
        const waRes = await sendResetAccountWa({
          phone: resetTarget.phone,
          template: waSettings.tplResetAkun || defaultWa.tplResetAkun || '',
          customerName: resetTarget.fullName,
          customerCode: resetTarget.customerCode,
          portalPin: resetRes.portalPin,
          pppoePassword:
            resetPppoeSession && linkedPppoe
              ? nextPass
              : linkedPppoe?.password || resetTarget.hotspotPassword || '-',
          packageName: resetTarget.packageName,
          brandName,
        });
        await addWaLog(uid, {
          recipient: waRes.recipient || resetTarget.phone,
          templateType: 'reset-akun',
          message: waRes.message,
          channel: waRes.ok ? 'baileys-bot' : 'wa-web',
          status: waRes.ok ? 'terkirim' : 'gagal',
          detail: waRes.ok
            ? `Reset akun ${resetTarget.customerCode}`
            : waRes.error || 'Bot WA belum terhubung',
        }).catch(() => {});
        waNote = waRes.ok
          ? ' · WA ID & Password Portal terkirim'
          : ' · WA siap dikirim via WhatsApp Web';
        if (!waRes.ok) waLink = waRes.fallbackUrl;
      }

      setFeedback({
        ok: true,
        message: `Akun pelanggan ${resetTarget.fullName} (${resetTarget.customerCode}) berhasil direset · Password Portal: ${resetRes.portalPin}${
          resetPppoeSession && linkedPppoe ? ` · Password PPPoE: ${nextPass}` : ''
        }${waNote}.`,
        waLink,
      });
      setResetTarget(null);
    } finally {
      setResettingAccount(false);
    }
  };

  const handleConfirmDeleteCustomer = async () => {
    if (!deleteTarget) return;
    setDeletingCustomer(true);
    setFeedback(null);
    try {
      const isHotspotRumahan = deleteTarget.serviceType === 'hotspot_rumahan';
      const relatedAccounts = pppoeAccounts.filter(
        (p) =>
          p.customerId === deleteTarget.id ||
          p.customerId === deleteTarget.customerCode ||
          (deleteTarget.pppoeUser &&
            p.username.trim().toLowerCase() === deleteTarget.pppoeUser.trim().toLowerCase())
      );
      const allUsernames = Array.from(
        new Set(
          [
            deleteTarget.hotspotUsername,
            deleteTarget.pppoeUser,
            ...relatedAccounts.map((a) => a.username),
          ]
            .map((u) => (u || '').trim())
            .filter(Boolean)
        )
      );
      const targetUser = allUsernames[0] || '';
      const targetRouter =
        deleteTarget.mikrotikRouterId ||
        relatedAccounts.find((a) => a.mikrotikRouterId)?.mikrotikRouterId;

      const mkDel = targetUser
        ? isHotspotRumahan
          ? await deleteHotspotVoucherFromRouters(mikrotikRouters, {
              code: targetUser,
              targetRouterId: targetRouter,
            })
          : await deleteSecretFromRouters(mikrotikRouters, {
              username: targetUser,
              additionalUsernames: allUsernames.slice(1),
              targetRouterId: targetRouter,
            })
        : { attempted: 0, succeeded: 0, deleted: 0, errors: [] as string[] };
      const result = await deleteCustomerCascade(deleteTarget, pppoeAccounts, devices, nodes);
      const removedLower = new Set(allUsernames.map((u) => u.toLowerCase()));
      void syncUsersToRadiusServer({
        pppoeProfiles,
        pppoeAccounts: pppoeAccounts.filter(
          (a) =>
            a.customerId !== deleteTarget.id &&
            !removedLower.has(a.username.trim().toLowerCase())
        ),
        customers: customers.filter((c) => c.id !== deleteTarget.id),
      }).catch(() => {});

      const baseMsg = `Pelanggan ${deleteTarget.fullName} (${deleteTarget.customerCode}) dihapus beserta ${
        isHotspotRumahan ? 'akun Hotspot Rumahan' : `${result.deletedPppoe} akun PPPoE`
      }, ${result.deletedDevices} ONT, port ODP dibebaskan`;
      if (mkDel.errors && mkDel.errors.length > 0) {
        setFeedback({
          ok: false,
          message: `${baseMsg}, namun gagal menghapus dari MikroTik: ${mkDel.errors.join('; ')}.`,
        });
      } else {
        setFeedback({
          ok: true,
          message: `${baseMsg}${
            (mkDel.deleted ?? 0) > 0
              ? `, dan akun MikroTik (${allUsernames.join(', ')}) ikut terhapus (${mkDel.succeeded} router)`
              : mkDel.succeeded > 0
                ? ` (akun bersih di ${mkDel.succeeded} router MikroTik)`
                : ''
          }.`,
        });
      }
      setDeleteTarget(null);
    } finally {
      setDeletingCustomer(false);
    }
  };

  const handleConfirmTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topUpTarget) return;
    const amount = Math.max(1000, Math.round(Number(topUpAmount) || 0));
    setSavingTopUp(true);
    setFeedback(null);
    try {
      const res = await topUpCustomerBalance({
        uid,
        customer: topUpTarget,
        amount,
        paymentMethod: topUpMethod,
        cashierName,
        description: `Top-up Saldo Pelanggan - ${topUpTarget.fullName} (${topUpTarget.customerCode})`,
      });
      let waNote = '';
      let waLink: string | undefined;
      if (topUpSendWa && topUpTarget.phone && topUpTarget.phone !== '-') {
        const defaultWa = getDefaultWaSettings();
        const waRes = await dispatchPaidInvoiceWa(
          topUpTarget,
          buildWaInvoicePayload(
            topUpTarget,
            res.invoiceNumber,
            amount,
            topUpMethod,
            `Top-up Saldo Pelanggan`,
            res.newBalance
          ),
          `Faktur Top-up Saldo ${res.invoiceNumber}`,
          {
            template: waSettings.tplTopUpSaldo || defaultWa.tplTopUpSaldo,
            templateType: 'topup-saldo',
          }
        );
        waNote = waRes.ok
          ? ` · Faktur WA${waRes.withPdf ? ' + PDF' : ''} terkirim`
          : ' · Faktur WA siap dikirim via WhatsApp Web';
        if (!waRes.ok) waLink = waRes.fallbackUrl;
      }
      setFeedback({
        ok: true,
        message: `Saldo ${topUpTarget.fullName} bertambah +${formatRupiah(amount)} (Saldo baru: ${formatRupiah(res.newBalance)}) · ${res.invoiceNumber}${waNote}.`,
        waLink,
      });
      setTopUpTarget(null);
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Gagal menambah saldo pelanggan.',
      });
    } finally {
      setSavingTopUp(false);
    }
  };

  return (
    <>
      <div className="space-y-6 print:hidden">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Potensi Tagihan / Bulan</span>
            <Wallet className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono text-slate-900 tabular-nums">
            {formatRupiah(stats.totalMonthly)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            <span className="font-semibold text-emerald-700">{stats.activeMikrotikCount} aktif MikroTik</span>
            {' · '}
            {customers.length} total pelanggan
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Sudah Lunas</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono text-emerald-700 tabular-nums">
            {formatRupiah(stats.paidAmount)}
          </div>
          <div className="mt-1 text-xs text-slate-500">{stats.paidCount} pelanggan lunas</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Menunggu Pembayaran</span>
            <CalendarClock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono text-amber-700 tabular-nums">
            {formatRupiah(stats.unpaidAmount)}
          </div>
          <div className="mt-1 text-xs text-slate-500">{stats.unpaidCount} pelanggan belum bayar</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Tunggakan / Terisolir</span>
            <ShieldAlert className="w-4 h-4 text-red-600" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono text-red-700 tabular-nums">
            {formatRupiah(stats.isolirAmount)}
          </div>
          <div className="mt-1 text-xs text-slate-500">{stats.isolirCount} akun diisolir</div>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-3 text-xs rounded-lg border flex flex-wrap items-center justify-between gap-3 ${
            feedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <span>{feedback.message}</span>
          <div className="flex items-center gap-3">
            {feedback.waLink && (
              <a
                href={feedback.waLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-md hover:bg-emerald-700 whitespace-nowrap"
              >
                Buka WhatsApp Web
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-slate-500 hover:text-slate-800"
              aria-label="Tutup pemberitahuan"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Pengaturan Peringatan Tagihan H-X Hari Sebelum Jatuh Tempo */}
      <form
        onSubmit={(e) => void handleSaveReminderSettings(e)}
        className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
      >
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-amber-50 text-amber-700 shrink-0">
            <BellRing className="w-4 h-4" />
          </div>
          <div className="text-sm font-semibold text-slate-900">
            Pengingat Jatuh Tempo WhatsApp
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
            <span>Kirim kurang</span>
            <input
              type="number"
              min={0}
              max={30}
              required
              value={reminderDaysDraft}
              onChange={(e) =>
                setReminderDaysDraft(Math.max(0, Math.min(30, Number(e.target.value) || 0)))
              }
              className="w-14 px-2 py-1 text-xs font-mono font-semibold text-center bg-white border border-slate-300 rounded-md tabular-nums"
            />
            <span>hari dari jatuh tempo</span>
          </label>

          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 rounded-lg text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={autoSendInvoiceDraft}
              onChange={(e) => setAutoSendInvoiceDraft(e.target.checked)}
              className="rounded border-slate-300 text-sky-600"
            />
            <span>Aktifkan Pengingat WA</span>
          </label>

          <button
            type="submit"
            disabled={savingReminderCfg}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {savingReminderCfg ? 'Menyimpan...' : 'Simpan Pengaturan'}
          </button>

          <button
            type="button"
            onClick={() => setShowReminderModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            Daftar Siap Kirim H-{activeReminderDays} ({dueReminderCustomers.length})
          </button>
        </div>
      </form>

      {/* Sub-Tab & Batch Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('pelanggan')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              subTab === 'pelanggan'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Receipt className="w-3.5 h-3.5 text-sky-600" />
            Pengaturan Tagihan Pelanggan
          </button>
          <button
            type="button"
            onClick={() => setSubTab('invoice')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              subTab === 'invoice'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-sky-600" />
            Daftar Invoice ({billingTransactions.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={autoGenBusy}
            onClick={async () => {
              setAutoGenBusy(true);
              setFeedback(null);
              try {
                const res = await runAutoGenerateUpcomingInvoices({
                  uid,
                  cashierName: cashierName || 'Auto H-10',
                  customers,
                  transactions,
                  waSettings,
                  brandName,
                  officeAddress,
                  whatsappNumber,
                  leadDays: 10,
                });
                if (res.generatedCount === 0) {
                  setFeedback({
                    ok: true,
                    message:
                      'Tidak ada pelanggan dalam jendela H-10 sebelum jatuh tempo yang belum memiliki invoice.',
                  });
                } else {
                  setFeedback({
                    ok: true,
                    message: `Auto-Generate H-10: ${res.generatedCount} invoice (${res.names.slice(0, 4).join(', ')}${res.names.length > 4 ? ` +${res.names.length - 4} lainnya` : ''}) diterbitkan${
                      res.waSentOk > 0
                        ? ` · ${res.waSentOk} WA terkirim`
                        : res.waFailed > 0
                          ? ` · ${res.waFailed} WA gagal`
                          : ''
                    }.`,
                  });
                }
              } finally {
                setAutoGenBusy(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-sky-900 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100 disabled:opacity-60 whitespace-nowrap"
          >
            <FilePlus2 className={`w-3.5 h-3.5 ${autoGenBusy ? 'animate-pulse' : ''}`} />
            {autoGenBusy
              ? 'Menerbitkan...'
              : `Auto-Tagihan H-10 (${upcomingH10List.length})`}
          </button>
          <button
            type="button"
            disabled={autoIsolirBusy}
            onClick={async () => {
              setAutoIsolirBusy(true);
              setFeedback(null);
              try {
                const res = await runAutoIsolateOverdueCustomers({
                  uid,
                  customers,
                  pppoeAccounts,
                  devices,
                  pppoeProfiles,
                  transactions,
                  mikrotikRouters,
                  waSettings,
                  brandName,
                  officeAddress,
                  whatsappNumber,
                });
                if (res.isolatedCount === 0 && res.renewedCount === 0) {
                  setFeedback({
                    ok: true,
                    message:
                      'Tidak ada pelanggan belum bayar yang melewati tanggal jatuh tempo hari ini.',
                  });
                } else {
                  const parts: string[] = [];
                  if (res.renewedCount > 0) {
                    parts.push(
                      `Auto-Perpanjang Saldo: ${res.renewedCount} pelanggan (${res.renewedNames.join(', ')}) diperpanjang otomatis & dikirim faktur WA`
                    );
                  }
                  if (res.isolatedCount > 0) {
                    parts.push(
                      `Auto-Isolir Jatuh Tempo: ${res.isolatedCount} pelanggan (${res.names.join(', ')}) diisolir otomatis`
                    );
                  }
                  if (res.mikrotikSynced > 0) {
                    parts.push(`${res.mikrotikSynced} perangkat MikroTik tersinkron`);
                  }
                  if (res.errors.length > 0) {
                    parts.push(`Catatan: ${res.errors[0]}`);
                  }
                  setFeedback({
                    ok: res.errors.length === 0,
                    message: `${parts.join(' · ')}.`,
                  });
                }
              } finally {
                setAutoIsolirBusy(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 disabled:opacity-60 whitespace-nowrap"
          >
            <Ban className={`w-3.5 h-3.5 ${autoIsolirBusy ? 'animate-pulse' : ''}`} />
            {autoIsolirBusy
              ? 'Memproses Isolir...'
              : `Auto-Isolir Jatuh Tempo (${stats.overdueUnpaidCount})`}
          </button>
          <button
            type="button"
            disabled={syncingActive}
            onClick={async () => {
              setSyncingActive(true);
              setFeedback(null);
              try {
                const res = await syncCustomerActiveStatusFromMikrotik({
                  mikrotikRouters,
                  pppoeAccounts,
                  customers,
                  updateUptimeOnlyChanges: true,
                });
                setFeedback({
                  ok: res.routersChecked > 0,
                  message:
                    res.routersChecked > 0
                      ? `Status aktif MikroTik diperbarui: ${res.activeConnections} pelanggan online dari ${res.routersChecked} router.`
                      : res.notes[0] || 'Belum ada router MikroTik dengan kredensial tersimpan.',
                });
              } finally {
                setSyncingActive(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingActive ? 'animate-spin' : ''}`} />
            {syncingActive ? 'Mengecek...' : 'Cek Koneksi MikroTik'}
          </button>
          <button
            type="button"
            onClick={() => openManualInvoiceModal()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 whitespace-nowrap"
          >
            <Receipt className="w-3.5 h-3.5" />
            Invoice Manual
          </button>
          <button
            type="button"
            onClick={() => {
              const target = filteredCustomers[0] || customers[0];
              if (!target) {
                setFeedback({
                  ok: false,
                  message: 'Belum ada data pelanggan untuk dibuatkan tagihan prorata.',
                });
                return;
              }
              openInvoiceModal(target, 'pending', true, true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 whitespace-nowrap"
          >
            <Calculator className="w-3.5 h-3.5" />
            Tagihan Prorata
          </button>
          <button
            type="button"
            onClick={() => openBatchGenerateModal()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 whitespace-nowrap"
          >
            <FilePlus2 className="w-4 h-4" />
            Terbitkan Tagihan Bulanan
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              subTab === 'pelanggan'
                ? 'Cari nama, kode PLG, nomor WA...'
                : 'Cari nomor invoice, nama pelanggan...'
            }
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
          />
        </div>

        {subTab === 'pelanggan' ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'semua', label: `Semua Pelanggan (${customers.length})` },
                { id: 'jatuh_tempo', label: `Sudah Jatuh Tempo (${stats.dueNowCount})` },
                { id: 'belum_bayar', label: `Belum Bayar (${stats.unpaidCount})` },
                { id: 'isolir', label: `Terisolir (${stats.isolirCount})` },
                { id: 'lunas', label: `Lunas (${stats.paidCount})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  statusFilter === opt.id
                    ? 'bg-sky-50 border-sky-200 text-sky-800'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'semua', label: 'Semua' },
                { id: 'pending', label: 'Pending' },
                { id: 'lunas', label: 'Lunas' },
                { id: 'batal', label: 'Batal' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setInvoiceStatusFilter(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  invoiceStatusFilter === opt.id
                    ? 'bg-sky-50 border-sky-200 text-sky-800'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {subTab === 'pelanggan' && selectedVisibleCustomers.length > 0 && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="text-xs text-emerald-950">
            <span className="font-semibold">{selectedVisibleCustomers.length} pelanggan dicentang</span>
            <span className="mx-1.5 text-emerald-600">·</span>
            Estimasi nominal:{' '}
            <span className="font-mono font-bold tabular-nums">
              {formatRupiah(selectedVisibleTotalAmount)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={batchPaying}
              onClick={() => openBatchGenerateModal(selectedVisibleCustomers.map((c) => c.id))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Generate Tagihan ({selectedVisibleCustomers.length})
            </button>
            <button
              type="button"
              disabled={batchPaying}
              onClick={openBulkEditModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
            >
              <ListChecks className="w-3.5 h-3.5" />
              Atur Massal ({selectedVisibleCustomers.length})
            </button>
            <div className="flex items-center gap-1.5">
              <select
                value={batchMethod}
                onChange={(e) => setBatchMethod(e.target.value as PaymentMethod)}
                disabled={batchPaying}
                aria-label="Metode pembayaran massal"
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-emerald-300 rounded-lg text-slate-800"
              >
                <option value="Tunai">Tunai</option>
                <option value="QRIS">QRIS</option>
                <option value="Transfer Bank">Transfer Bank</option>
                <option value="Saldo Pelanggan">Saldo Pelanggan</option>
              </select>
              <button
                type="button"
                disabled={batchPaying}
                onClick={() => void handleBatchMarkLunas()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-60 whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {batchPaying
                  ? 'Memproses...'
                  : `Lunasi Terpilih (${selectedVisibleCustomers.length})`}
              </button>
            </div>
            <button
              type="button"
              disabled={batchPaying}
              onClick={() => setSelectedIds([])}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
            >
              Batal Pilih
            </button>
          </div>
        </div>
      )}

      {/* Main Table */}
      {subTab === 'pelanggan' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      aria-label="Pilih semua pelanggan jatuh tempo"
                      className="rounded border-slate-300 text-emerald-600 cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-4">Pelanggan</th>
                  <th className="py-3 px-4">Paket &amp; Tarif Bulanan</th>
                  <th className="py-3 px-4">Jatuh Tempo</th>
                  <th className="py-3 px-4">Status Tagihan</th>
                  <th className="py-3 px-4 text-right">Aksi Pengaturan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCustomers.map((c) => {
                  const pendingTx = pendingInvoiceByCustomer.get(c.id);
                  const isBusy = busyId === c.id;
                  const linkedOdp = c.odpId ? nodeLookup[c.odpId] : undefined;
                  const linkedOdpBudget = linkedOdp
                    ? calculateNodeOpticalBudget(linkedOdp, nodeLookup)
                    : null;
                  const linkedPppoe = pppoeAccounts.find(
                    (p) => p.customerId === c.id || p.username === c.pppoeUser
                  );
                  const linkedDev = devices.find(
                    (d) => d.customerId === c.id || d.pppoeUser === c.pppoeUser
                  );
                  const routerIdRef = c.mikrotikRouterId || linkedPppoe?.mikrotikRouterId || '';
                  const routerLabel =
                    c.mikrotikRouterName ||
                    linkedPppoe?.mikrotikRouterName ||
                    (routerIdRef ? mikrotikRouters.find((r) => r.id === routerIdRef)?.name : '') ||
                    '';
                  const isChecked = selectedIds.includes(c.id);
                  return (
                    <tr
                      key={c.id}
                      className={isChecked ? 'bg-emerald-50/40 hover:bg-emerald-50/70' : 'hover:bg-slate-50/70'}
                    >
                      <td className="py-3.5 px-3 text-center align-top">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectCustomer(c.id)}
                          aria-label={`Pilih ${c.fullName}`}
                          className="mt-1 rounded border-slate-300 text-emerald-600 cursor-pointer"
                        />
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{c.fullName}</span>
                          {c.serviceType === 'hotspot_rumahan' && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                              <Home className="w-3 h-3" />
                              Hotspot Rumahan
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 font-mono">
                          {c.customerCode} · {c.phone} · {c.rtRw}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11px]">
                          {linkedOdp ? (
                            <span className="inline-flex items-center gap-1 font-mono text-sky-700">
                              <Network className="w-3 h-3" />
                              {linkedOdp.code}
                              {c.odpPortNumber ? ` · P${c.odpPortNumber}` : ''}
                              {linkedOdpBudget?.oltSourcePort ? ` · ${linkedOdpBudget.oltSourcePort}` : ''}
                            </span>
                          ) : (
                            <span className="text-slate-400">Tanpa ODP</span>
                          )}
                          {c.serviceType === 'hotspot_rumahan' ? (
                            <span
                              className={`inline-flex items-center gap-1 font-medium ${
                                c.billingStatus === 'isolir' ? 'text-red-700' : 'text-amber-800'
                              }`}
                            >
                              <Wifi className="w-3 h-3" />
                              Hotspot: {c.hotspotUsername || c.pppoeUser || '-'}
                            </span>
                          ) : linkedPppoe ? (
                            <span
                              className={`inline-flex items-center gap-1 font-medium ${
                                linkedPppoe.status === 'aktif'
                                  ? 'text-emerald-700'
                                  : linkedPppoe.status === 'isolir'
                                    ? 'text-red-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              <Wifi className="w-3 h-3" />
                              {linkedPppoe.status === 'aktif'
                                ? 'Aktif (Online MikroTik)'
                                : linkedPppoe.status === 'isolir'
                                  ? 'Isolir (MikroTik)'
                                  : 'Offline (MikroTik)'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-slate-400">
                              <Wifi className="w-3 h-3" />
                              Offline (Belum ada PPPoE)
                            </span>
                          )}
                          {routerLabel && (
                            <span className="inline-flex items-center gap-1 font-mono text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">
                              <Server className="w-3 h-3" />
                              {c.serviceType === 'hotspot_rumahan' ? 'Router' : 'Secret'}: {routerLabel}
                            </span>
                          )}
                          {linkedDev && (
                            <span
                              className={`inline-flex items-center gap-1 font-mono ${
                                linkedDev.status === 'online' ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              <Router className="w-3 h-3" />
                              {linkedDev.status === 'online'
                                ? `${linkedDev.rxPowerDbm.toFixed(1)} dBm`
                                : 'ONT LOS'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-800">{c.packageName}</div>
                        <div className="text-xs font-mono font-semibold text-slate-900 tabular-nums">
                          {formatRupiah(c.monthlyFee)} / bulan
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="inline-flex items-center gap-1 font-mono font-semibold px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 tabular-nums">
                            <Wallet className="w-3 h-3" />
                            Saldo: {formatRupiah(c.balance || 0)}
                          </span>
                          {(c.autoRenewFromBalance ?? true) && (
                            <span className="text-[10px] font-medium text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                              Auto-Perpanjang
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700 font-mono tabular-nums">
                        <div>Tgl {c.dueDay} tiap bulan</div>
                        {c.billingStatus !== 'lunas' && (
                          <div
                            className={`mt-1 inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold ${
                              getDaysUntilDue(c.dueDay) < 0
                                ? 'bg-red-50 text-red-700'
                                : getDaysUntilDue(c.dueDay) <= activeReminderDays
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {getDaysUntilDue(c.dueDay) < 0
                              ? `Telat ${Math.abs(getDaysUntilDue(c.dueDay))} hr`
                              : getDaysUntilDue(c.dueDay) === 0
                                ? 'Jatuh Tempo Hari Ini'
                                : `H-${getDaysUntilDue(c.dueDay)}`}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-md ${
                              c.billingStatus === 'lunas'
                                ? 'bg-emerald-50 text-emerald-700'
                                : c.billingStatus === 'belum_bayar'
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {c.billingStatus === 'lunas'
                              ? 'Lunas'
                              : c.billingStatus === 'belum_bayar'
                                ? 'Belum Bayar'
                                : 'Terisolir'}
                          </span>
                          {pendingTx && (
                            <span className="text-[11px] font-mono text-sky-700">
                              Invoice: {pendingTx.invoiceNumber}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {onImpersonateCustomer && (
                            <button
                              type="button"
                              onClick={() => onImpersonateCustomer(c)}
                              title="Masuk ke Portal Pelanggan sebagai pelanggan ini (Impersonate)"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md whitespace-nowrap"
                            >
                              <LogIn className="w-3.5 h-3.5" />
                              Portal
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setFullEditTarget(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-md whitespace-nowrap"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openResetModal(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md disabled:opacity-50 whitespace-nowrap"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            Reset Akun
                          </button>

                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Atur
                          </button>

                          <button
                            type="button"
                            onClick={() => openPrintFromCustomer(c, 'invoice')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md whitespace-nowrap"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Invoice
                          </button>

                          {(c.billingStatus === 'lunas' || paidInvoiceByCustomer.has(c.id)) && (
                            <button
                              type="button"
                              onClick={() => openPrintFromCustomer(c, 'struk')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              Struk
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => openManualInvoiceModal(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md whitespace-nowrap"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            Invoice Manual
                          </button>

                          <button
                            type="button"
                            onClick={() => openInvoiceModal(c, 'pending', true)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-md whitespace-nowrap"
                          >
                            <Calculator className="w-3.5 h-3.5" />
                            Prorata
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setTopUpTarget(c);
                              setTopUpAmount(String(c.monthlyFee > 0 ? c.monthlyFee : 50000));
                              setTopUpMethod('Tunai');
                              setTopUpSendWa(Boolean(c.phone && c.phone !== '-'));
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded-md whitespace-nowrap"
                          >
                            <PlusCircle className="w-3.5 h-3.5" />
                            Top-up Saldo
                          </button>

                          {c.billingStatus !== 'lunas' ? (
                            <button
                              type="button"
                              onClick={() => openInvoiceModal(c, 'lunas')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Lunasi
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openInvoiceModal(c, 'pending')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md whitespace-nowrap"
                            >
                              <FilePlus2 className="w-3.5 h-3.5" />
                              Buat Tagihan
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleSendWaReminder(
                                c,
                                c.billingStatus === 'isolir'
                                  ? 'isolir'
                                  : c.billingStatus === 'lunas'
                                    ? 'pembayaran'
                                    : 'invoice'
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md disabled:opacity-50 whitespace-nowrap"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            WA
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleIsolir(c)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md disabled:opacity-50 whitespace-nowrap ${
                              c.billingStatus === 'isolir'
                                ? 'text-sky-700 bg-sky-50 hover:bg-sky-100'
                                : 'text-red-700 bg-red-50 hover:bg-red-100'
                            }`}
                          >
                            <Ban className="w-3.5 h-3.5" />
                            {c.billingStatus === 'isolir' ? 'Buka Isolir' : 'Isolir'}
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setDeleteTarget(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md disabled:opacity-50 whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Hapus
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredCustomers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                      Tidak ada data pelanggan yang sesuai dengan filter tagihan saat ini.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500">
            Centang satu atau beberapa pelanggan untuk menerbitkan tagihan massal, mengubah paket/jatuh tempo/status sekaligus, atau melunasi tagihan secara cepat.
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">No. Invoice</th>
                  <th className="py-3 px-4">Pelanggan &amp; Keterangan</th>
                  <th className="py-3 px-4">Metode</th>
                  <th className="py-3 px-4">Nominal</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInvoices.map((tx) => {
                  const linkedCustomer = customers.find((c) => c.id === tx.customerId);
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4">
                        <div className="font-mono font-semibold text-slate-900">
                          {tx.invoiceNumber}
                        </div>
                        <div className="text-xs text-slate-500">
                          {getEffectiveTxIssueDate(tx)}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-900">
                          {tx.customerName || 'Pelanggan'}
                        </div>
                        <div className="text-xs text-slate-500">{tx.description}</div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700">
                        <div>{tx.paymentMethod}</div>
                        <div className="text-slate-500">Petugas: {tx.cashierName}</div>
                      </td>
                      <td className="py-3.5 px-4 font-mono font-semibold text-slate-900 tabular-nums">
                        {formatRupiah(tx.amount)}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-md ${
                            tx.status === 'lunas'
                              ? 'bg-emerald-50 text-emerald-700'
                              : tx.status === 'pending'
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {tx.status === 'lunas'
                            ? 'Lunas'
                            : tx.status === 'pending'
                              ? 'Pending'
                              : 'Batal'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {linkedCustomer && (
                            <>
                              {onImpersonateCustomer && (
                                <button
                                  type="button"
                                  onClick={() => onImpersonateCustomer(linkedCustomer)}
                                  title="Masuk ke Portal Pelanggan"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md whitespace-nowrap"
                                >
                                  <LogIn className="w-3.5 h-3.5" />
                                  Portal
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setFullEditTarget(linkedCustomer)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-md whitespace-nowrap"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={busyId === linkedCustomer.id}
                                onClick={() => openResetModal(linkedCustomer)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md disabled:opacity-50 whitespace-nowrap"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                Reset Akun
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => openPrintFromTransaction(tx, 'invoice')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md whitespace-nowrap"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Cetak Invoice
                          </button>

                          {tx.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setSettleTx(tx);
                                  setSettleMethod(tx.paymentMethod || 'Tunai');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Lunasi
                              </button>
                              {linkedCustomer && (
                                <button
                                  type="button"
                                  disabled={busyId === linkedCustomer.id}
                                  onClick={() =>
                                    void handleSendWaReminder(
                                      linkedCustomer,
                                      'invoice',
                                      tx.invoiceNumber,
                                      tx.amount
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  Kirim WA
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busyId === tx.id}
                                onClick={() => void handleCancelInvoice(tx)}
                                className="px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-md whitespace-nowrap"
                              >
                                Batalkan
                              </button>
                            </>
                          )}

                          {tx.status === 'lunas' && (
                            <>
                              <button
                                type="button"
                                onClick={() => openPrintFromTransaction(tx, 'struk')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                              >
                                <Receipt className="w-3.5 h-3.5" />
                                Cetak Struk
                              </button>
                              {linkedCustomer && (
                                <button
                                  type="button"
                                  disabled={busyId === linkedCustomer.id}
                                  onClick={() =>
                                    void handleSendWaReminder(
                                      linkedCustomer,
                                      'pembayaran',
                                      tx.invoiceNumber,
                                      tx.amount,
                                      tx.paymentMethod
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                                >
                                  <MessageSquare className="w-3.5 h-3.5" />
                                  Bukti WA
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredInvoices.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                      Belum ada invoice tagihan bulanan yang cocok.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: Atur Paket, Jatuh Tempo & Status Tagihan Pelanggan */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveCustomerBilling(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Atur Tagihan Pelanggan
                </h3>
                <p className="text-xs text-slate-500">
                  {editTarget.fullName} ({editTarget.customerCode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Paket / Profil PPPoE
                </label>
                <select
                  value={editProfileName}
                  onChange={(e) => handleSelectPlanInEdit(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  {unifiedPlans.map((u) => (
                    <option key={u.profileName} value={u.profileName}>
                      {u.label}
                    </option>
                  ))}
                  {!unifiedPlans.some((u) => u.profileName === editProfileName) && editProfileName && (
                    <option value={editProfileName}>
                      {editTarget.packageName} ({editProfileName}) — {formatRupiah(editMonthlyFee)}
                    </option>
                  )}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tarif Tagihan / Bulan (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editMonthlyFee}
                    onChange={(e) => setEditMonthlyFee(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tanggal Jatuh Tempo (1–31)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    required
                    value={editDueDay}
                    onChange={(e) => setEditDueDay(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Status Tagihan Saat Ini
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as BillingStatus)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="belum_bayar">Belum Bayar</option>
                  <option value="lunas">Lunas</option>
                  <option value="isolir">Isolir (Tunggakan)</option>
                </select>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncNetworkOnSave}
                  onChange={(e) => setSyncNetworkOnSave(e.target.checked)}
                  className="rounded border-slate-300 text-sky-600"
                />
                Sinkronkan status Isolir / Aktif langsung ke PPPoE &amp; ONT ACS
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
              >
                {savingEdit ? 'Menyimpan...' : 'Simpan Pengaturan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Buat Invoice / Catat Pelunasan (+ Kalkulator Prorata) */}
      {invoiceTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleCreateInvoice(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {useProrata
                    ? 'Tagihan Prorata Pelanggan'
                    : invoiceMode === 'lunas'
                      ? 'Catat Pembayaran Tagihan'
                      : 'Terbitkan Invoice Baru'}
                </h3>
                <p className="text-xs text-slate-500">
                  {invoiceTarget.fullName} ({invoiceTarget.customerCode}) · {invoiceTarget.packageName} · Saldo:{' '}
                  <span className="font-mono font-semibold text-sky-700">
                    {formatRupiah(invoiceTarget.balance || 0)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInvoiceTarget(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              {invoiceAllowSwitchCustomer && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Pilih Pelanggan
                  </label>
                  <select
                    value={invoiceTarget.id}
                    onChange={(e) => handleSelectProrataCustomer(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {customers.map((cust) => (
                      <option key={cust.id} value={cust.id}>
                        {cust.fullName} ({cust.customerCode}) — {cust.packageName} ·{' '}
                        {formatRupiah(cust.monthlyFee)}/bln
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setInvoiceMode('pending')}
                  className={`py-2 px-3 text-xs font-semibold rounded-lg border ${
                    invoiceMode === 'pending'
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  Invoice Pending (Portal)
                </button>
                <button
                  type="button"
                  onClick={() => setInvoiceMode('lunas')}
                  className={`py-2 px-3 text-xs font-semibold rounded-lg border ${
                    invoiceMode === 'lunas'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  Langsung Lunas
                </button>
              </div>

              {/* Prorata Toggle & Calculator */}
              <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-lg space-y-3">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <div className="flex items-center gap-2 text-xs font-semibold text-indigo-950">
                    <Calculator className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span>Hitung Tagihan Prorata (Pemakaian Parsial)</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={useProrata}
                    onChange={(e) => handleToggleProrata(e.target.checked)}
                    className="rounded border-indigo-300 text-indigo-600"
                  />
                </label>

                {useProrata && (
                  <div className="space-y-2.5 pt-2 border-t border-indigo-200/70">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-indigo-900 mb-1">
                          Mulai Aktif / Hitung
                        </label>
                        <input
                          type="date"
                          required
                          value={prorataStartDate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setProrataStartDate(val);
                            applyProrataValues(
                              invoiceTarget,
                              val,
                              prorataEndDate,
                              prorataBasis,
                              prorataBaseFee
                            );
                          }}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-indigo-200 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-indigo-900 mb-1">
                          Akhir Periode
                        </label>
                        <input
                          type="date"
                          required
                          value={prorataEndDate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setProrataEndDate(val);
                            applyProrataValues(
                              invoiceTarget,
                              prorataStartDate,
                              val,
                              prorataBasis,
                              prorataBaseFee
                            );
                          }}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-indigo-200 rounded-md"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-indigo-900 mb-1">
                          Tarif Paket / Bulan (Rp)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={1000}
                          value={prorataBaseFee}
                          onChange={(e) => {
                            const fee = Math.max(0, Number(e.target.value) || 0);
                            setProrataBaseFee(fee);
                            applyProrataValues(
                              invoiceTarget,
                              prorataStartDate,
                              prorataEndDate,
                              prorataBasis,
                              fee
                            );
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-indigo-200 rounded-md tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-indigo-900 mb-1">
                          Basis Pembagi Hari
                        </label>
                        <select
                          value={prorataBasis}
                          onChange={(e) => {
                            const basis = e.target.value as ProrataBasis;
                            setProrataBasis(basis);
                            applyProrataValues(
                              invoiceTarget,
                              prorataStartDate,
                              prorataEndDate,
                              basis,
                              prorataBaseFee
                            );
                          }}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-indigo-200 rounded-md"
                        >
                          <option value="calendar">Kalender Bulan (28–31 hari)</option>
                          <option value="fixed30">Standar 30 Hari</option>
                        </select>
                      </div>
                    </div>

                    <div
                      className={`p-2.5 rounded-md border text-[11px] ${
                        prorataPreview.valid
                          ? 'bg-white border-indigo-200 text-slate-700'
                          : 'bg-red-50 border-red-200 text-red-700'
                      }`}
                    >
                      {prorataPreview.valid ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            Pemakaian{' '}
                            <strong className="text-indigo-950">
                              {prorataPreview.activeDays} / {prorataPreview.totalCycleDays} hari
                            </strong>{' '}
                            · {formatRupiah(Math.round(prorataPreview.dailyRate))}/hr
                          </span>
                          <span className="font-mono font-bold text-indigo-700 tabular-nums">
                            Total: {formatRupiah(prorataPreview.amount)}
                          </span>
                        </div>
                      ) : (
                        <span>{prorataPreview.summary}</span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nominal Tagihan (Rp)
                  </label>
                  <input
                    type="number"
                    min={1000}
                    required
                    value={invoiceAmount}
                    onChange={(e) => setInvoiceAmount(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Metode Pembayaran
                  </label>
                  <select
                    value={invoiceMethod}
                    onChange={(e) => setInvoiceMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="QRIS">QRIS</option>
                    <option value="Tunai">Tunai</option>
                    <option value="Transfer Bank">Transfer Bank</option>
                    {invoiceMode === 'lunas' && (
                      <option value="Saldo Pelanggan">
                        Saldo Pelanggan ({formatRupiah(invoiceTarget.balance || 0)})
                      </option>
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Keterangan Invoice
                </label>
                <input
                  type="text"
                  required
                  value={invoiceDesc}
                  onChange={(e) => setInvoiceDesc(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>

              {invoiceTarget.phone && invoiceTarget.phone !== '-' && (
                <label className="flex items-center gap-2 text-xs text-slate-700 p-2.5 bg-emerald-50/70 border border-emerald-200 rounded-lg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sendWaOnInvoicePay}
                    onChange={(e) => setSendWaOnInvoicePay(e.target.checked)}
                    className="rounded border-emerald-300 text-emerald-600"
                  />
                  <span>
                    {invoiceMode === 'lunas'
                      ? `Kirim Faktur Pembayaran + PDF ke WhatsApp (${invoiceTarget.phone})`
                      : `Kirim Tagihan (Invoice) + PDF langsung ke WhatsApp (${invoiceTarget.phone})`}
                  </span>
                </label>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setInvoiceTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingInvoice || (useProrata && !prorataPreview.valid)}
                className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
              >
                {savingInvoice
                  ? 'Memproses...'
                  : invoiceMode === 'lunas'
                    ? 'Simpan & Tandai Lunas'
                    : useProrata
                      ? 'Terbitkan Tagihan Prorata'
                      : 'Terbitkan Invoice'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Terbitkan Tagihan Bulanan Massal (Checklist Pelanggan) */}
      {showBatchModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
          <form
            onSubmit={(e) => void handleBatchGenerate(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] flex flex-col shadow-xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Terbitkan Tagihan Bulanan Massal
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pilih pelanggan lewat checklist di bawah untuk menerbitkan invoice tagihan lebih cepat.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBatchModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm overflow-y-auto flex-1 min-h-0">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Pilih Bulan &amp; Tahun Tagihan
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label="Bulan tagihan"
                      value={batchMonth}
                      onChange={(e) => setBatchMonth(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      {MONTH_NAMES_ID.map((mName, idx) => (
                        <option key={mName} value={idx}>
                          {mName}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Tahun tagihan"
                      value={batchYear}
                      onChange={(e) => setBatchYear(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg bg-white"
                    >
                      {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 2 + i).map(
                        (yr) => (
                          <option key={yr} value={yr}>
                            {yr}
                          </option>
                        )
                      )}
                    </select>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Periode terpilih:{' '}
                    <strong className="text-slate-800">
                      {MONTH_NAMES_ID[batchMonth]} {batchYear}
                    </strong>
                  </div>
                </div>
                <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-lg space-y-2 text-xs text-indigo-950">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={batchProrataNew}
                      onChange={(e) => setBatchProrataNew(e.target.checked)}
                      className="mt-0.5 rounded border-indigo-300 text-indigo-600"
                    />
                    <span>
                      <strong className="block">Prorata otomatis pelanggan baru</strong>
                      Hitung proporsional jika terdaftar setelah tgl 1.
                    </span>
                  </label>
                  {batchProrataNew && (
                    <select
                      value={batchProrataBasis}
                      onChange={(e) => setBatchProrataBasis(e.target.value as ProrataBasis)}
                      aria-label="Basis prorata tagihan massal"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-indigo-200 rounded-md"
                    >
                      <option value="calendar">Basis Kalender Bulan (28–31 hari)</option>
                      <option value="fixed30">Basis Standar 30 Hari</option>
                    </select>
                  )}
                </div>
              </div>

              {/* Checklist Pelanggan */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="bg-slate-50 px-3.5 py-2.5 border-b border-slate-200 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-800">
                      Checklist Pelanggan ({batchSelectedCustomerIds.length} dipilih · Est.{' '}
                      <span className="font-mono text-sky-700">
                        {formatRupiah(batchSelectedTotalAmount)}
                      </span>
                      )
                    </div>
                    <div className="relative w-full sm:w-56">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={batchCustomerSearch}
                        onChange={(e) => setBatchCustomerSearch(e.target.value)}
                        placeholder="Cari nama / paket..."
                        className="w-full pl-8 pr-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() =>
                        setBatchSelectedCustomerIds(
                          customers
                            .filter((c) => c.monthlyFee > 0 && !pendingInvoiceByCustomer.has(c.id))
                            .map((c) => c.id)
                        )
                      }
                      className="px-2.5 py-1 font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 rounded-md"
                    >
                      Semua Belum Ada Pending
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setBatchSelectedCustomerIds(
                          customers
                            .filter(
                              (c) =>
                                c.monthlyFee > 0 &&
                                !pendingInvoiceByCustomer.has(c.id) &&
                                c.billingStatus !== 'lunas'
                            )
                            .map((c) => c.id)
                        )
                      }
                      className="px-2.5 py-1 font-medium bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 rounded-md"
                    >
                      Belum Bayar / Isolir
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setBatchSelectedCustomerIds(
                          customers
                            .filter(
                              (c) =>
                                c.monthlyFee > 0 &&
                                !pendingInvoiceByCustomer.has(c.id) &&
                                c.billingStatus !== 'lunas' &&
                                (c.billingStatus === 'isolir' || getDaysUntilDue(c.dueDay) <= 0)
                            )
                            .map((c) => c.id)
                        )
                      }
                      className="px-2.5 py-1 font-medium bg-red-50 border border-red-200 text-red-800 hover:bg-red-100 rounded-md"
                    >
                      Jatuh Tempo
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setBatchSelectedCustomerIds(
                          customers
                            .filter(
                              (c) =>
                                c.monthlyFee > 0 &&
                                !pendingInvoiceByCustomer.has(c.id) &&
                                c.billingStatus === 'lunas'
                            )
                            .map((c) => c.id)
                        )
                      }
                      className="px-2.5 py-1 font-medium bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 rounded-md"
                    >
                      Lunas (Siklus Baru)
                    </button>
                    <button
                      type="button"
                      onClick={() => setBatchSelectedCustomerIds([])}
                      className="px-2.5 py-1 font-medium bg-white border border-slate-200 text-slate-500 hover:bg-slate-100 rounded-md"
                    >
                      Kosongkan
                    </button>
                  </div>
                </div>

                <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                  {batchChecklistCustomers.map((c) => {
                    const hasPending = pendingInvoiceByCustomer.has(c.id);
                    const disabled = c.monthlyFee <= 0 || hasPending;
                    const checked = !disabled && batchSelectedCustomerIds.includes(c.id);
                    const prorataInfo = batchProrataPreviewMap.get(c.id);
                    const rowAmount = prorataInfo?.applied ? prorataInfo.amount : c.monthlyFee;
                    return (
                      <label
                        key={c.id}
                        className={`flex items-center justify-between gap-3 px-3.5 py-2 text-xs ${
                          disabled
                            ? 'bg-slate-50/70 text-slate-400 cursor-not-allowed'
                            : checked
                              ? 'bg-sky-50/50 hover:bg-sky-50 cursor-pointer'
                              : 'hover:bg-slate-50 cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            disabled={disabled}
                            checked={checked}
                            onChange={() => toggleBatchCustomer(c.id)}
                            className="rounded border-slate-300 text-sky-600 disabled:opacity-50"
                          />
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 truncate">
                              {c.fullName}{' '}
                              <span className="font-mono text-[11px] text-slate-500">
                                ({c.customerCode})
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 truncate flex items-center gap-1.5 flex-wrap">
                              <span>
                                {c.packageName} · Tgl {c.dueDay}
                              </span>
                              {prorataInfo?.applied && prorataInfo.calc && (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded">
                                  Prorata {prorataInfo.calc.activeDays}/{prorataInfo.calc.totalCycleDays} hr
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <span className="font-mono font-semibold text-slate-800 tabular-nums">
                              {formatRupiah(rowAmount)}
                            </span>
                            {prorataInfo?.applied && (
                              <div className="font-mono text-[10px] text-slate-400 line-through tabular-nums">
                                {formatRupiah(c.monthlyFee)}
                              </div>
                            )}
                          </div>
                          {hasPending ? (
                            <span className="px-2 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                              Pending Ada
                            </span>
                          ) : (
                            <span
                              className={`px-2 py-0.5 text-[10px] font-semibold rounded ${
                                c.billingStatus === 'lunas'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : c.billingStatus === 'isolir'
                                    ? 'bg-red-50 text-red-700'
                                    : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {c.billingStatus === 'lunas'
                                ? 'Lunas'
                                : c.billingStatus === 'isolir'
                                  ? 'Isolir'
                                  : 'Belum Bayar'}
                            </span>
                          )}
                        </div>
                      </label>
                    );
                  })}
                  {batchChecklistCustomers.length === 0 && (
                    <div className="py-6 text-center text-xs text-slate-500">
                      Tidak ada pelanggan yang cocok dengan pencarian.
                    </div>
                  )}
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-700 p-3 bg-emerald-50/70 border border-emerald-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendWaOnBatchGenerate}
                  onChange={(e) => setSendWaOnBatchGenerate(e.target.checked)}
                  className="mt-0.5 rounded border-emerald-300 text-emerald-600"
                />
                <span>
                  <strong className="text-emerald-950">Kirim tagihan otomatis ke WhatsApp pelanggan</strong>{' '}
                  segera setelah invoice diterbitkan (lampirkan PDF invoice).
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-slate-700 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetPaidCycle}
                  onChange={(e) => setResetPaidCycle(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-sky-600"
                />
                <span>
                  Buka siklus bulan baru otomatis untuk pelanggan{' '}
                  <strong>Lunas</strong> yang dicentang di atas (status berubah menjadi{' '}
                  <strong>Belum Bayar</strong> dengan invoice pending baru).
                </span>
              </label>
            </div>

            <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-slate-100 bg-white shrink-0">
              <button
                type="button"
                onClick={() => setShowBatchModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={generatingBatch || batchSelectedCustomerIds.length === 0}
                className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
              >
                {generatingBatch
                  ? 'Menerbitkan...'
                  : `Terbitkan ${batchSelectedCustomerIds.length} Tagihan`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Atur Massal Pelanggan Terpilih (Checklist) */}
      {showBulkEditModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
          <form
            onSubmit={(e) => void handleSaveBulkEdit(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92vh] flex flex-col shadow-xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-semibold text-slate-900">
                Atur Massal ({selectedVisibleCustomers.length} Pelanggan)
              </h3>
              <button
                type="button"
                onClick={() => setShowBulkEditModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-sm overflow-y-auto flex-1 min-h-0">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulkApplyDueDay}
                    onChange={(e) => setBulkApplyDueDay(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  Ubah Tanggal Jatuh Tempo (1–31)
                </label>
                {bulkApplyDueDay && (
                  <input
                    type="number"
                    min={1}
                    max={31}
                    required
                    value={bulkDueDay}
                    onChange={(e) => setBulkDueDay(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg tabular-nums"
                  />
                )}
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulkApplyPlan}
                    onChange={(e) => setBulkApplyPlan(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  Ubah Paket / Profil PPPoE &amp; Tarif Bulanan
                </label>
                {bulkApplyPlan && (
                  <div className="space-y-2 pt-1">
                    <select
                      value={bulkProfileName}
                      onChange={(e) => {
                        const profName = e.target.value;
                        setBulkProfileName(profName);
                        const plan = unifiedPlans.find((u) => u.profileName === profName);
                        if (plan) setBulkMonthlyFee(plan.monthlyPrice);
                      }}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                    >
                      {unifiedPlans.map((u) => (
                        <option key={u.profileName} value={u.profileName}>
                          {u.label}
                        </option>
                      ))}
                    </select>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Tarif Bulanan (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={bulkMonthlyFee}
                        onChange={(e) => setBulkMonthlyFee(Number(e.target.value))}
                        className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg tabular-nums"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulkApplyStatus}
                    onChange={(e) => setBulkApplyStatus(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  Ubah Status Tagihan
                </label>
                {bulkApplyStatus && (
                  <select
                    value={bulkStatus}
                    onChange={(e) => setBulkStatus(e.target.value as BillingStatus)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="belum_bayar">Belum Bayar</option>
                    <option value="lunas">Lunas</option>
                    <option value="isolir">Terisolir</option>
                  </select>
                )}
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bulkSyncNetwork}
                  onChange={(e) => setBulkSyncNetwork(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Sinkronkan perubahan paket / isolir langsung ke MikroTik, RADIUS &amp; ONT
              </label>
            </div>

            <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-slate-100 bg-white shrink-0">
              <button
                type="button"
                onClick={() => setShowBulkEditModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingBulkEdit}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
              >
                {savingBulkEdit
                  ? 'Menyimpan...'
                  : `Terapkan ke ${selectedVisibleCustomers.length} Pelanggan`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Konfirmasi Pelunasan Invoice */}
      {settleTx && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmSettleTx(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Pelunasan Invoice</h3>
              <button
                type="button"
                onClick={() => setSettleTx(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
              <div className="font-mono font-semibold text-slate-900">{settleTx.invoiceNumber}</div>
              <div className="text-slate-700">{settleTx.customerName}</div>
              <div className="text-base font-mono font-bold text-slate-900 tabular-nums pt-1">
                {formatRupiah(settleTx.amount)}
              </div>
              {(() => {
                const linkedCust = customers.find((c) => c.id === settleTx.customerId);
                return linkedCust ? (
                  <div className="text-[11px] text-sky-700 font-mono">
                    Saldo Pelanggan: {formatRupiah(linkedCust.balance || 0)}
                  </div>
                ) : null;
              })()}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Metode Pembayaran Diterima
              </label>
              <select
                value={settleMethod}
                onChange={(e) => setSettleMethod(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="Tunai">Tunai</option>
                <option value="QRIS">QRIS</option>
                <option value="Transfer Bank">Transfer Bank</option>
                <option value="Saldo Pelanggan">Saldo Pelanggan</option>
              </select>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 p-2.5 bg-emerald-50/70 border border-emerald-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={sendWaOnSettle}
                onChange={(e) => setSendWaOnSettle(e.target.checked)}
                className="rounded border-emerald-300 text-emerald-600"
              />
              <span>Kirim Faktur Pembayaran + PDF ke WhatsApp pelanggan</span>
            </label>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSettleTx(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={settlingTx}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
              >
                {settlingTx ? 'Menyimpan...' : 'Konfirmasi Lunas'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Daftar Pelanggan Siap Kirim Pengingat H-X */}
      {showReminderModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-4 shadow-xl max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                Pengingat Jatuh Tempo H-{activeReminderDays}
              </h3>
              <button
                type="button"
                onClick={() => setShowReminderModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {dueReminderCustomers.map((c) => {
                const diff = getDaysUntilDue(c.dueDay);
                return (
                  <div key={c.id} className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">
                        {c.fullName}{' '}
                        <span className="font-mono text-slate-500">({c.customerCode})</span>
                      </div>
                      <div className="text-slate-500 font-mono mt-0.5">
                        {c.phone} · Tgl {c.dueDay} · {formatRupiah(c.monthlyFee)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 font-semibold rounded ${
                          diff < 0
                            ? 'bg-red-50 text-red-700'
                            : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {diff < 0
                          ? `Telat ${Math.abs(diff)} hr`
                          : diff === 0
                            ? 'Hari Ini'
                            : `H-${diff}`}
                      </span>
                      <button
                        type="button"
                        disabled={busyId === c.id}
                        onClick={() =>
                          void handleSendWaReminder(
                            c,
                            c.billingStatus === 'isolir' ? 'isolir' : 'invoice'
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Kirim WA
                      </button>
                    </div>
                  </div>
                );
              })}
              {dueReminderCustomers.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-500">
                  Tidak ada pelanggan belum bayar yang mendekati jatuh tempo H-{activeReminderDays}.
                </div>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowReminderModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Tutup
              </button>
              {dueReminderCustomers.length > 0 && (
                <button
                  type="button"
                  disabled={sendingBatchWa}
                  onClick={() => void handleSendDueBatchWa()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sendingBatchWa
                    ? 'Mengirim Pengingat...'
                    : `Kirim Semua via Bot WA (${dueReminderCustomers.length})`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Reset Akun Pelanggan */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmResetAccount(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Reset Akun Pelanggan</h3>
                <p className="text-xs text-slate-500">
                  {resetTarget.fullName} ({resetTarget.customerCode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-700">
              <div className="p-3 bg-sky-50/70 border border-sky-200 rounded-lg space-y-1.5">
                <label className="block font-semibold text-slate-900">
                  Password / PIN Portal Pelanggan Baru (ID: <span className="font-mono">{resetTarget.customerCode}</span>)
                </label>
                <input
                  type="text"
                  required
                  minLength={4}
                  maxLength={32}
                  value={resetPortalPin}
                  onChange={(e) => setResetPortalPin(e.target.value)}
                  placeholder="Contoh: 482910"
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-sky-300 rounded-md"
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 bg-emerald-50/70 border border-emerald-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetSendWa}
                  onChange={(e) => setResetSendWa(e.target.checked)}
                  disabled={!resetTarget.phone || resetTarget.phone === '-'}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600"
                />
                <span>
                  <strong className="text-slate-900 block">Kirim Kredensial Portal via WhatsApp</strong>
                  Kirim ID Pelanggan (<span className="font-mono">{resetTarget.customerCode}</span>) &amp; Password Portal baru ke{' '}
                  <span className="font-mono">{resetTarget.phone || '-'}</span>.
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetPortalBinding}
                  onChange={(e) => setResetPortalBinding(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-sky-600"
                />
                <span>
                  <strong className="text-slate-900 block">Perbarui Tautan Portal Akun Pelanggan</strong>
                  Perbarui kredensial login portal untuk ID{' '}
                  <span className="font-mono">{resetTarget.customerCode}</span>.
                </span>
              </label>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={resetPppoeSession}
                    onChange={(e) => setResetPppoeSession(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-sky-600"
                  />
                  <span>
                    <strong className="text-slate-900 block">Reset Sesi &amp; Password PPPoE</strong>
                    Hapus MAC Caller-ID, reset uptime sesi, dan atur ulang password PPPoE (
                    <span className="font-mono">{resetTarget.pppoeUser}</span>).
                  </span>
                </label>
                {resetPppoeSession && (
                  <div className="pl-6">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Password PPPoE Baru
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={64}
                      value={resetPassword}
                      onChange={(e) => setResetPassword(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                )}
              </div>

              <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetOnt}
                  onChange={(e) => setResetOnt(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-sky-600"
                />
                <span>
                  <strong className="text-slate-900 block">Reset / Reboot ONT ACS TR-069</strong>
                  Reset uptime ONT &amp; kirim perintah reboot remote jika perangkat tertaut.
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 bg-amber-50/70 border border-amber-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetBillingToUnpaid}
                  onChange={(e) => setResetBillingToUnpaid(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-amber-600"
                />
                <span>
                  <strong className="text-amber-900 block">Reset Status Tagihan ke Belum Bayar</strong>
                  Ubah status tagihan pelanggan menjadi Belum Bayar (buka status isolir jika ada).
                </span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={resettingAccount}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {resettingAccount ? 'Mereset Akun...' : 'Reset Akun Sekarang'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Konfirmasi Hapus Pelanggan */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-red-700">Hapus Pelanggan Permanen</h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900 space-y-1.5">
              <div className="font-semibold text-sm">
                {deleteTarget.fullName} ({deleteTarget.customerCode})
              </div>
              <div>PPPoE: <span className="font-mono">{deleteTarget.pppoeUser}</span></div>
              <p className="text-red-800 pt-1">
                Data pelanggan ini beserta akun PPPoE dan perangkat ONT ACS yang tertaut akan dihapus. Riwayat transaksi keuangan yang sudah tercatat tetap dipertahankan di laporan kas.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingCustomer}
                onClick={() => void handleConfirmDeleteCustomer()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deletingCustomer ? 'Menghapus...' : 'Ya, Hapus Pelanggan'}
              </button>
            </div>
          </div>
        </div>
      )}

      </div>

      {/* Modal: Cetak Invoice & Struk Pembayaran (Printable Clean View) */}
      {printDoc && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0">
          <div
            className={`bg-white border border-slate-200 rounded-xl w-full p-6 space-y-4 shadow-xl print:shadow-none print:border-0 print:p-2 ${
              printDoc.mode === 'invoice' ? 'max-w-2xl' : 'max-w-md'
            }`}
          >
            {/* Modal Toolbar (Hidden saat Print) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 print:hidden">
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setPrintDoc({ ...printDoc, mode: 'invoice' })}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    printDoc.mode === 'invoice'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Format Invoice
                </button>
                <button
                  type="button"
                  onClick={() => setPrintDoc({ ...printDoc, mode: 'struk' })}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    printDoc.mode === 'struk'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Format Struk Pembayaran
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPrintDoc(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {printDoc.mode === 'invoice' ? (
              <div className="space-y-5 text-sm text-slate-800 border border-slate-200 rounded-xl p-6 print:border-slate-300">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-4">
                  <div>
                    <div className="text-lg font-bold text-slate-900">
                      {brandName || 'IQO MEDIA'}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">{officeAddress}</div>
                    <div className="text-xs text-slate-500">WhatsApp Layanan: {whatsappNumber}</div>
                  </div>
                  <div className="sm:text-right">
                    <div className="text-xs font-semibold uppercase tracking-wider text-sky-700">
                      INVOICE TAGIHAN
                    </div>
                    <div className="text-base font-mono font-bold text-slate-900">
                      {printDoc.invoiceNumber}
                    </div>
                    <div
                      className={`inline-block mt-1 px-2.5 py-0.5 text-[11px] font-bold rounded border ${
                        printDoc.statusLabel === 'LUNAS'
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                          : printDoc.statusLabel === 'BELUM BAYAR'
                            ? 'bg-amber-50 border-amber-300 text-amber-800'
                            : 'bg-red-50 border-red-300 text-red-800'
                      }`}
                    >
                      {printDoc.statusLabel}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1">
                    <div className="text-slate-500 font-semibold uppercase">Ditagihkan Kepada</div>
                    <div className="font-semibold text-sm text-slate-900">{printDoc.customerName}</div>
                    <div className="font-mono text-slate-600">
                      ID: {printDoc.customerCode} · WA: {printDoc.customerPhone}
                    </div>
                    <div className="text-slate-600">{printDoc.customerAddress}</div>
                  </div>
                  <div className="space-y-1 sm:text-right">
                    <div className="text-slate-500 font-semibold uppercase">Detail Periode</div>
                    <div className="text-slate-700">
                      Tanggal Terbit: <span className="font-medium text-slate-900">{printDoc.issueDate}</span>
                    </div>
                    <div className="text-slate-700">
                      Jatuh Tempo: <span className="font-medium text-slate-900">{printDoc.dueDateLabel}</span>
                    </div>
                    <div className="text-slate-700">
                      Metode: <span className="font-medium text-slate-900">{printDoc.paymentMethod}</span>
                    </div>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <th className="py-2.5 px-3">Layanan &amp; Keterangan</th>
                        <th className="py-2.5 px-3 text-right">Jumlah</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900">{printDoc.packageName}</div>
                          <div className="text-slate-500 mt-0.5">{printDoc.description}</div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatRupiah(printDoc.amount)}
                        </td>
                      </tr>
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-50 border-t border-slate-200">
                        <td className="py-3 px-3 font-bold text-slate-900">TOTAL TAGIHAN</td>
                        <td className="py-3 px-3 text-right text-base font-mono font-bold text-slate-900 tabular-nums">
                          {formatRupiah(printDoc.amount)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-500 pt-2 border-t border-dashed border-slate-200">
                  <span>Harap lakukan pembayaran sebelum tanggal jatuh tempo untuk menghindari isolir otomatis.</span>
                  <span className="font-medium text-slate-700">Petugas: {printDoc.cashierName}</span>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5 font-mono text-xs text-slate-800 bg-slate-50 p-4 rounded-lg border border-slate-200 print:bg-white">
                <div className="text-center border-b border-dashed border-slate-300 pb-3">
                  <div className="font-bold text-sm text-slate-900">
                    {(brandName || 'IQO MEDIA').toUpperCase()}
                  </div>
                  <div className="text-[11px] text-slate-500">{officeAddress}</div>
                  <div className="text-[11px] text-slate-500">WA: {whatsappNumber}</div>
                  <div className="font-semibold text-slate-700 mt-1">
                    STRUK PEMBAYARAN TAGIHAN
                  </div>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">No. Invoice</span>
                  <span className="font-semibold">{printDoc.invoiceNumber}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Tanggal</span>
                  <span>{printDoc.issueDate}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">ID / Pelanggan</span>
                  <span className="text-right">
                    {printDoc.customerCode} · {printDoc.customerName}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Paket</span>
                  <span className="text-right">{printDoc.packageName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Metode Bayar</span>
                  <span>{printDoc.paymentMethod}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Status</span>
                  <span
                    className={`font-bold ${
                      printDoc.statusLabel === 'LUNAS' ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {printDoc.statusLabel}
                  </span>
                </div>
                <div className="flex justify-between border-t border-dashed border-slate-300 pt-2 text-sm font-bold text-slate-900">
                  <span>TOTAL BAYAR</span>
                  <span className="tabular-nums">{formatRupiah(printDoc.amount)}</span>
                </div>
                <div className="text-center text-slate-600 pt-2 border-t border-dashed border-slate-300">
                  <div>Petugas: {printDoc.cashierName}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Terima kasih telah menggunakan layanan {brandName || 'IQO MEDIA'}
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 print:hidden">
              <button
                type="button"
                onClick={() => setPrintDoc(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700"
              >
                <Printer className="w-3.5 h-3.5" />
                {printDoc.mode === 'invoice' ? 'Cetak Invoice' : 'Cetak Struk'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal: Edit Data Pelanggan Lengkap */}
      {fullEditTarget && (
        <EditCustomerModal
          customer={fullEditTarget}
          customers={customers}
          linkedPppoe={
            pppoeAccounts.find(
              (p) => p.customerId === fullEditTarget.id || p.username === fullEditTarget.pppoeUser
            ) || null
          }
          linkedDevice={
            devices.find(
              (d) => d.customerId === fullEditTarget.id || d.pppoeUser === fullEditTarget.pppoeUser
            ) || null
          }
          nodes={nodes}
          packages={packages}
          pppoeProfiles={pppoeProfiles}
          mikrotikRouters={mikrotikRouters}
          onClose={() => setFullEditTarget(null)}
          onSaved={(msg) => {
            void syncUsersToRadiusServer({
              pppoeProfiles,
              pppoeAccounts,
              customers,
            }).catch(() => {});
            setFeedback({ ok: true, message: msg });
          }}
        />
      )}

      {/* Modal: Top-up Saldo Pelanggan */}
      {topUpTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmTopUp(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Top-up Saldo Pelanggan</h3>
                <p className="text-xs text-slate-500">
                  {topUpTarget.fullName} ({topUpTarget.customerCode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTopUpTarget(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-sky-50 border border-sky-200 rounded-lg text-xs flex items-center justify-between">
              <span className="text-sky-900 font-medium">Saldo Saat Ini</span>
              <span className="font-mono font-bold text-sky-900 tabular-nums">
                {formatRupiah(topUpTarget.balance || 0)}
              </span>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nominal Top-up (Rp)
                </label>
                <input
                  type="number"
                  min={1000}
                  step={1000}
                  required
                  value={topUpAmount}
                  onChange={(e) => setTopUpAmount(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono tabular-nums"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {[50000, 100000, 150000, 250000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setTopUpAmount(String(preset))}
                      className="px-2.5 py-1 text-[11px] font-mono font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md"
                    >
                      +{formatRupiah(preset)}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Metode Pembayaran Diterima
                </label>
                <select
                  value={topUpMethod}
                  onChange={(e) => setTopUpMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="Tunai">Tunai</option>
                  <option value="QRIS">QRIS</option>
                  <option value="Transfer Bank">Transfer Bank</option>
                </select>
              </div>

              {topUpTarget.phone && topUpTarget.phone !== '-' && (
                <label className="flex items-center gap-2 text-xs text-slate-700 p-2.5 bg-emerald-50/70 border border-emerald-200 rounded-lg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={topUpSendWa}
                    onChange={(e) => setTopUpSendWa(e.target.checked)}
                    className="rounded border-emerald-300 text-emerald-600"
                  />
                  <span>Kirim Faktur Top-up + PDF ke WhatsApp ({topUpTarget.phone})</span>
                </label>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setTopUpTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingTopUp}
                className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
              >
                {savingTopUp ? 'Menyimpan...' : 'Simpan Top-up Saldo'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Buat Invoice Manual (Transaksi Lampau / Backdated + Cetak) */}
      {showManualModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-3 sm:p-4 overflow-y-auto print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4 shadow-xl my-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Buat Invoice Manual (Transaksi Lampau)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pilih pelanggan, bulan periode, serta tanggal &amp; jam transaksi lalu simpan atau langsung cetak.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3.5 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  1. Pilih Pelanggan
                </label>
                <select
                  value={manualCustomerId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setManualCustomerId(nextId);
                    const picked = customers.find((c) => c.id === nextId);
                    if (picked && picked.monthlyFee > 0) {
                      setManualAmount(picked.monthlyFee);
                    }
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.customerCode} — {c.fullName} ({c.packageName} · {formatRupiah(c.monthlyFee)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    2. Pilih Bulan Tagihan
                  </label>
                  <select
                    value={manualMonth}
                    onChange={(e) => {
                      const nextMonth = Number(e.target.value);
                      setManualMonth(nextMonth);
                      setManualDate((prev) => syncIsoDateYearMonth(prev, manualYear, nextMonth));
                      const now = new Date();
                      setManualKeepBillingStatus(
                        manualYear !== now.getFullYear() || nextMonth !== now.getMonth()
                      );
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {MONTH_NAMES_ID.map((mName, idx) => (
                      <option key={mName} value={idx}>
                        {mName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tahun
                  </label>
                  <select
                    value={manualYear}
                    onChange={(e) => {
                      const nextYear = Number(e.target.value);
                      setManualYear(nextYear);
                      setManualDate((prev) => syncIsoDateYearMonth(prev, nextYear, manualMonth));
                      const now = new Date();
                      setManualKeepBillingStatus(
                        nextYear !== now.getFullYear() || manualMonth !== now.getMonth()
                      );
                    }}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                  >
                    {Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 5 + i).map(
                      (yr) => (
                        <option key={yr} value={yr}>
                          {yr}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    3. Pilih Tanggal Transaksi
                  </label>
                  <input
                    type="date"
                    required
                    value={manualDate}
                    onChange={(e) => setManualDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Jam Transaksi
                  </label>
                  <input
                    type="time"
                    required
                    value={manualTime}
                    onChange={(e) => setManualTime(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nominal (Rp)
                  </label>
                  <input
                    type="number"
                    min={1000}
                    required
                    value={manualAmount}
                    onChange={(e) => setManualAmount(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Metode Pembayaran
                  </label>
                  <select
                    value={manualMethod}
                    onChange={(e) => setManualMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="Tunai">Tunai</option>
                    <option value="QRIS">QRIS</option>
                    <option value="Transfer Bank">Transfer Bank</option>
                    <option value="Saldo Pelanggan">Saldo Pelanggan</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Status Invoice
                  </label>
                  <select
                    value={manualStatus}
                    onChange={(e) => setManualStatus(e.target.value as TransactionStatus)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="lunas">Lunas</option>
                    <option value="pending">Pending / Belum Bayar</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Catatan Tambahan (Opsional)
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={manualNote}
                  onChange={(e) => setManualNote(e.target.value)}
                  placeholder="Contoh: Pembayaran susulan bulan lalu via kolektor"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>

              <label className="flex items-start gap-2 text-xs text-slate-700 p-2.5 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={manualKeepBillingStatus}
                  onChange={(e) => setManualKeepBillingStatus(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-sky-600"
                />
                <span>
                  Catat sebagai arsip transaksi lama (jangan ubah status tagihan bulan berjalan pelanggan)
                </span>
              </label>

              <div className="px-3 py-2 bg-sky-50 border border-sky-200 rounded-lg text-[11px] text-sky-900">
                Pratinjau tanggal cetak:{' '}
                <strong className="font-mono">
                  {formatManualDateTimeDisplay(manualDate, manualTime)}
                </strong>{' '}
                · Periode:{' '}
                <strong>
                  {MONTH_NAMES_ID[manualMonth]} {manualYear}
                </strong>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={savingManualInvoice}
                onClick={() => void handleSaveManualInvoice(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                {savingManualInvoice ? 'Menyimpan...' : 'Simpan Saja'}
              </button>
              <button
                type="button"
                disabled={savingManualInvoice}
                onClick={() => void handleSaveManualInvoice(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" />
                {savingManualInvoice ? 'Memproses...' : 'Simpan & Cetak'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
