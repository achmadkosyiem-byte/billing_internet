import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Home,
  MessageSquare,
  Network,
  PlusCircle,
  Printer,
  Receipt,
  Search,
  ShieldAlert,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AcsDevice,
  ActiveModule,
  Customer,
  FinancialTransaction,
  InternetPackage,
  MikrotikRouter,
  MitraPartner,
  NetworkNode,
  PaymentMethod,
  PppoeAccount,
  PppoeProfile,
  WaSettings,
} from '../types';
import {
  addWaLog,
  recordKasirPayment,
  recordManualExpenseOrIncome,
  topUpCustomerBalance,
} from '../services/firestoreService';
import { getDefaultWaSettings } from '../services/localStoreService';
import {
  pushHotspotVouchersToRouters,
  pushSecretChangeToRouters,
  runGenieAcsRemoteTask,
  syncUsersToRadiusServer,
} from '../services/syncOrchestrator';
import { formatRupiah, formatTimestamp } from '../utils/format';
import { buildUnifiedPlanOptions, findUnifiedPlanOption } from '../utils/packageProfileSync';
import { sendWaInvoiceWithPdf, type WaInvoiceAttachmentData } from '../utils/whatsapp';

interface KasirViewProps {
  uid: string;
  cashierName: string;
  brandName: string;
  officeAddress?: string;
  whatsappNumber?: string;
  customers: Customer[];
  transactions: FinancialTransaction[];
  pppoeAccounts: PppoeAccount[];
  pppoeProfiles: PppoeProfile[];
  devices: AcsDevice[];
  packages: InternetPackage[];
  nodes: NetworkNode[];
  partners: MitraPartner[];
  mikrotikRouters?: MikrotikRouter[];
  waSettings: WaSettings;
  onNavigate?: (mod: ActiveModule) => void;
}

export const KasirView: React.FC<KasirViewProps> = ({
  uid,
  cashierName,
  brandName,
  officeAddress = 'Kantor Operasional RT-RW Net',
  whatsappNumber = '-',
  customers,
  transactions,
  pppoeAccounts,
  pppoeProfiles,
  devices,
  packages,
  nodes,
  partners,
  mikrotikRouters = [],
  waSettings,
  onNavigate,
}) => {
  const [mode, setMode] = useState<'tagihan' | 'umum'>('tagihan');
  const [search, setSearch] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('Tunai');
  const [customAmount, setCustomAmount] = useState('');
  const [payCategory, setPayCategory] = useState('Tagihan Bulanan');
  const [sendWaAutoOnPay, setSendWaAutoOnPay] = useState(true);
  const [payError, setPayError] = useState<string | null>(null);

  // Top-up Saldo Pelanggan Modal
  const [showTopUpModal, setShowTopUpModal] = useState(false);
  const [topUpAmount, setTopUpAmount] = useState('50000');
  const [topUpMethod, setTopUpMethod] = useState<PaymentMethod>('Tunai');
  const [topUpSendWa, setTopUpSendWa] = useState(true);
  const [savingTopUp, setSavingTopUp] = useState(false);

  // General ledger entry state
  const [entryType, setEntryType] = useState<'pemasukan' | 'pengeluaran'>('pengeluaran');
  const [entryCategory, setEntryCategory] = useState('Perawatan Fiber');
  const [entryDesc, setEntryDesc] = useState('');
  const [entryAmount, setEntryAmount] = useState('');

  const [busy, setBusy] = useState(false);
  const [sendingWa, setSendingWa] = useState(false);
  const [waFeedback, setWaFeedback] = useState<{ message: string; waLink?: string } | null>(null);
  const [receipt, setReceipt] = useState<{
    invoiceNumber: string;
    customerName: string;
    customerCode: string;
    customerPhone: string;
    customerAddress?: string;
    packageName: string;
    description?: string;
    periodLabel?: string;
    remainingBalance?: number;
    amount: number;
    method: PaymentMethod;
    cashier: string;
    time: string;
    syncNotes: string[];
  } | null>(null);

  const nodeLookup = useMemo(() => {
    const map: Record<string, NetworkNode> = {};
    nodes.forEach((n) => {
      map[n.id] = n;
    });
    return map;
  }, [nodes]);

  const pendingInvoiceByCustomer = useMemo(() => {
    const map = new Map<string, FinancialTransaction>();
    for (const tx of transactions) {
      if (tx.category === 'Tagihan Bulanan' && tx.status === 'pending' && tx.customerId && !map.has(tx.customerId)) {
        map.set(tx.customerId, tx);
      }
    }
    return map;
  }, [transactions]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (!q) return true;
      const odp = c.odpId ? nodeLookup[c.odpId] : undefined;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        c.pppoeUser.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (odp?.code || '').toLowerCase().includes(q)
      );
    });
  }, [customers, nodeLookup, search]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const selectedPppoe = useMemo(
    () =>
      selectedCustomer
        ? pppoeAccounts.find(
            (p) => p.customerId === selectedCustomer.id || p.username === selectedCustomer.pppoeUser
          ) || null
        : null,
    [pppoeAccounts, selectedCustomer]
  );

  const selectedDevice = useMemo(
    () =>
      selectedCustomer
        ? devices.find(
            (d) => d.customerId === selectedCustomer.id || d.pppoeUser === selectedCustomer.pppoeUser
          ) || null
        : null,
    [devices, selectedCustomer]
  );

  const selectedPendingTx = useMemo(
    () => (selectedCustomer ? pendingInvoiceByCustomer.get(selectedCustomer.id) || null : null),
    [pendingInvoiceByCustomer, selectedCustomer]
  );

  const handleSelectCustomer = (c: Customer) => {
    setSelectedCustomerId(c.id);
    const pending = pendingInvoiceByCustomer.get(c.id);
    setCustomAmount(String(pending?.amount ?? c.monthlyFee));
    setPayError(null);
    setWaFeedback(null);
  };

  const dispatchKasirInvoiceWa = async (
    invData: WaInvoiceAttachmentData,
    detailLabel: string,
    opts?: { template?: string; templateType?: string }
  ) => {
    const tpl = opts?.template || waSettings.tplPembayaran || getDefaultWaSettings().tplPembayaran;
    const res = await sendWaInvoiceWithPdf({
      phone: invData.customerPhone || '',
      template: tpl,
      invoiceData: invData,
    });
    await addWaLog(uid, {
      recipient: res.recipient || `${invData.customerName} (${invData.customerPhone})`,
      templateType: opts?.templateType || 'faktur-pembayaran',
      message: res.message,
      channel: res.ok ? 'baileys-bot' : 'wa-web',
      status: 'terkirim',
      detail: res.ok
        ? `${detailLabel}${res.withPdf ? ' (+PDF)' : ''}`
        : `Tautan WA Web ${detailLabel}`,
    }).catch(() => {});
    if (res.ok) {
      setWaFeedback({
        message: `Faktur Pembayaran${res.withPdf ? ' + PDF' : ''} berhasil dikirim ke WhatsApp ${invData.customerName}.`,
      });
    } else {
      setWaFeedback({
        message: 'Bot WA belum aktif — klik tombol di samping untuk kirim Faktur via WhatsApp Web.',
        waLink: res.fallbackUrl,
      });
    }
  };

  const handleProcessPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    const amount = Number(customAmount) || selectedCustomer.monthlyFee;
    setPayError(null);
    if (payMethod === 'Saldo Pelanggan' && (selectedCustomer.balance || 0) < amount) {
      setPayError(
        `Saldo ${selectedCustomer.fullName} (${formatRupiah(selectedCustomer.balance || 0)}) tidak mencukupi untuk pembayaran ${formatRupiah(amount)}.`
      );
      return;
    }
    setBusy(true);
    setWaFeedback(null);
    try {
      const unifiedPlans = buildUnifiedPlanOptions(pppoeProfiles, packages);
      const matchedPlan = findUnifiedPlanOption(unifiedPlans, {
        profileName: selectedPppoe?.profile,
        packageId: selectedCustomer.packageId,
        packageName: selectedCustomer.packageName,
      });
      const matchedPkg = packages.find((p) => p.id === selectedCustomer.packageId);
      const normalProfile =
        matchedPlan?.profileName ||
        pppoeProfiles.find((p) => p.name !== 'ISOLIR-POOL')?.name ||
        (matchedPkg ? `${matchedPkg.speedMbps}M-Home` : '20M-Home');
      const linkedPartner = selectedCustomer.mitraId
        ? partners.find((p) => p.id === selectedCustomer.mitraId) || null
        : null;
      const pendingTx = payCategory === 'Tagihan Bulanan' ? selectedPendingTx : null;
      const descText = `${payCategory} - ${selectedCustomer.fullName} (${selectedCustomer.packageName})`;
      const periodLabel = new Intl.DateTimeFormat('id-ID', {
        month: 'long',
        year: 'numeric',
      }).format(new Date());

      const invoiceNumber = await recordKasirPayment({
        uid,
        cashierName,
        customer: selectedCustomer,
        paymentMethod: payMethod,
        amount,
        category: payCategory,
        description: descText,
        pendingTransaction: pendingTx,
        linkedPppoe: selectedPppoe,
        linkedDevice: selectedDevice,
        linkedPartner,
        defaultProfileName: normalProfile,
      });

      const syncNotes: string[] = ['Status Tagihan diperbarui ke LUNAS'];
      if (pendingTx) {
        syncNotes.push(`Invoice pending ${pendingTx.invoiceNumber} dilunasi otomatis`);
      }
      if (payMethod === 'Saldo Pelanggan') {
        syncNotes.push(
          `Saldo terpotong ${formatRupiah(amount)} (Sisa: ${formatRupiah(Math.max(0, (selectedCustomer.balance || 0) - amount))})`
        );
      }
      const wasIsolated =
        Boolean(selectedPppoe && (selectedPppoe.status === 'isolir' || selectedPppoe.profile === 'ISOLIR-POOL')) ||
        selectedCustomer.billingStatus === 'isolir';
      if (wasIsolated && selectedCustomer.serviceType === 'hotspot_rumahan') {
        const hsUser = (selectedCustomer.hotspotUsername || selectedCustomer.pppoeUser || '').trim();
        if (hsUser) {
          syncNotes.push(`Hotspot Rumahan ${hsUser} otomatis diaktifkan kembali`);
          const mkHs = await pushHotspotVouchersToRouters(mikrotikRouters, {
            targetRouterId: selectedCustomer.mikrotikRouterId,
            users: [
              {
                code: hsUser,
                password: selectedCustomer.hotspotPassword || hsUser,
                profileName: selectedCustomer.hotspotProfileName || selectedCustomer.packageName || 'default',
                durationLabel: '',
                disabled: false,
                comment: `Hotspot Rumahan · ${selectedCustomer.customerCode} · Lunas`,
              },
            ],
          });
          if (mkHs.succeeded > 0) {
            syncNotes.push(`Router MikroTik (${mkHs.succeeded}) membuka isolir Hotspot Rumahan`);
          }
          void syncUsersToRadiusServer({
            pppoeProfiles,
            pppoeAccounts,
            customers: customers.map((c) =>
              c.id === selectedCustomer.id ? { ...c, billingStatus: 'lunas' } : c
            ),
          }).catch(() => {});
        }
      } else if (selectedPppoe && wasIsolated) {
        syncNotes.push(`PPPoE ${selectedPppoe.username} otomatis diaktifkan kembali`);
        const mkPush = await pushSecretChangeToRouters(mikrotikRouters, {
          targetRouterId: selectedCustomer.mikrotikRouterId || selectedPppoe.mikrotikRouterId,
          username: selectedPppoe.username,
          profile: normalProfile,
          rateLimit: matchedPlan?.rateLimit,
          disabled: false,
          kickActive: true,
        });
        if (mkPush.succeeded > 0) {
          syncNotes.push(`Router MikroTik (${mkPush.succeeded}) membuka isolir & memulihkan profil ${normalProfile}`);
        }
        void syncUsersToRadiusServer({
          pppoeProfiles,
          pppoeAccounts: pppoeAccounts.map((a) =>
            a.id === selectedPppoe.id ? { ...a, status: 'offline', profile: normalProfile } : a
          ),
          customers: customers.map((c) =>
            c.id === selectedCustomer.id ? { ...c, billingStatus: 'lunas' } : c
          ),
        }).catch(() => {});
      }
      if (selectedDevice && (selectedDevice.status !== 'online' || selectedDevice.rxPowerDbm <= -35)) {
        syncNotes.push(`ONT ACS ${selectedDevice.serialNumber} dipulihkan ke Online`);
        if (selectedDevice.genieAcsId) {
          const gRes = await runGenieAcsRemoteTask(selectedDevice, 'refresh');
          if (gRes.executed && gRes.ok) {
            syncNotes.push(`GenieACS mengirim Refresh TR-069 ke ${selectedDevice.serialNumber}`);
          }
        }
      }
      if (linkedPartner && linkedPartner.status === 'aktif' && payCategory === 'Tagihan Bulanan') {
        const comm = Math.round((amount * (linkedPartner.revenueSharePct || 0)) / 100);
        if (comm > 0) {
          syncNotes.push(`Komisi Mitra ${linkedPartner.name} +${formatRupiah(comm)}`);
        }
      }

      const nextBalance =
        payMethod === 'Saldo Pelanggan'
          ? Math.max(0, (selectedCustomer.balance || 0) - amount)
          : selectedCustomer.balance || 0;
      const customerAddress = `${selectedCustomer.address}${selectedCustomer.rtRw ? ` (${selectedCustomer.rtRw})` : ''}`;

      const nextReceipt = {
        invoiceNumber,
        customerName: selectedCustomer.fullName,
        customerCode: selectedCustomer.customerCode,
        customerPhone: selectedCustomer.phone || '',
        customerAddress,
        packageName: selectedCustomer.packageName,
        description: descText,
        periodLabel,
        remainingBalance: nextBalance,
        amount,
        method: payMethod,
        cashier: cashierName,
        time: new Intl.DateTimeFormat('id-ID', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date()),
        syncNotes,
      };
      setReceipt(nextReceipt);

      if (sendWaAutoOnPay && selectedCustomer.phone && selectedCustomer.phone !== '-') {
        await dispatchKasirInvoiceWa(
          {
            invoiceNumber,
            brandName,
            officeAddress,
            whatsappNumber,
            customerName: selectedCustomer.fullName,
            customerCode: selectedCustomer.customerCode,
            customerPhone: selectedCustomer.phone,
            customerAddress,
            packageName: selectedCustomer.packageName,
            description: descText,
            amount,
            paymentMethod: payMethod,
            periodLabel,
            cashierName,
            remainingBalance: nextBalance,
            statusLabel: 'LUNAS',
          },
          `Faktur Kasir ${invoiceNumber}`
        );
      }
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Gagal memproses pembayaran.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    const amount = Math.max(1000, Math.round(Number(topUpAmount) || 0));
    setSavingTopUp(true);
    setPayError(null);
    setWaFeedback(null);
    try {
      const res = await topUpCustomerBalance({
        uid,
        customer: selectedCustomer,
        amount,
        paymentMethod: topUpMethod,
        cashierName,
        description: `Top-up Saldo Pelanggan - ${selectedCustomer.fullName} (${selectedCustomer.customerCode})`,
      });
      const customerAddress = `${selectedCustomer.address}${selectedCustomer.rtRw ? ` (${selectedCustomer.rtRw})` : ''}`;
      const periodLabel = new Intl.DateTimeFormat('id-ID', {
        month: 'long',
        year: 'numeric',
      }).format(new Date());
      setReceipt({
        invoiceNumber: res.invoiceNumber,
        customerName: selectedCustomer.fullName,
        customerCode: selectedCustomer.customerCode,
        customerPhone: selectedCustomer.phone || '',
        customerAddress,
        packageName: 'Top-up Saldo Pelanggan',
        description: `Top-up Saldo Pelanggan - ${selectedCustomer.fullName}`,
        periodLabel,
        remainingBalance: res.newBalance,
        amount,
        method: topUpMethod,
        cashier: cashierName,
        time: new Intl.DateTimeFormat('id-ID', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date()),
        syncNotes: [`Saldo pelanggan bertambah +${formatRupiah(amount)} (Total: ${formatRupiah(res.newBalance)})`],
      });
      setShowTopUpModal(false);
      if (topUpSendWa && selectedCustomer.phone && selectedCustomer.phone !== '-') {
        const defaultWa = getDefaultWaSettings();
        await dispatchKasirInvoiceWa(
          {
            invoiceNumber: res.invoiceNumber,
            brandName,
            officeAddress,
            whatsappNumber,
            customerName: selectedCustomer.fullName,
            customerCode: selectedCustomer.customerCode,
            customerPhone: selectedCustomer.phone,
            customerAddress,
            packageName: selectedCustomer.packageName,
            description: 'Top-up Saldo Pelanggan',
            amount,
            paymentMethod: topUpMethod,
            periodLabel,
            cashierName,
            remainingBalance: res.newBalance,
            statusLabel: 'LUNAS',
          },
          `Faktur Top-up ${res.invoiceNumber}`,
          {
            template: waSettings.tplTopUpSaldo || defaultWa.tplTopUpSaldo,
            templateType: 'topup-saldo',
          }
        );
      }
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Gagal menambah saldo pelanggan.');
    } finally {
      setSavingTopUp(false);
    }
  };

  const handleSendReceiptWa = async () => {
    if (!receipt || !receipt.customerPhone) return;
    setSendingWa(true);
    setWaFeedback(null);
    try {
      await dispatchKasirInvoiceWa(
        {
          invoiceNumber: receipt.invoiceNumber,
          brandName,
          officeAddress,
          whatsappNumber,
          customerName: receipt.customerName,
          customerCode: receipt.customerCode,
          customerPhone: receipt.customerPhone,
          customerAddress: receipt.customerAddress,
          packageName: receipt.packageName,
          description: receipt.description,
          amount: receipt.amount,
          paymentMethod: receipt.method,
          paidAtLabel: receipt.time,
          periodLabel: receipt.periodLabel,
          cashierName: receipt.cashier,
          remainingBalance: receipt.remainingBalance,
          statusLabel: 'LUNAS',
        },
        `Faktur Struk ${receipt.invoiceNumber}`
      );
    } finally {
      setSendingWa(false);
    }
  };

  const handleRecordGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(entryAmount);
    if (!entryDesc.trim() || !amount || amount <= 0) return;
    setBusy(true);
    try {
      await recordManualExpenseOrIncome({
        uid,
        cashierName,
        type: entryType,
        category: entryCategory,
        description: entryDesc.trim(),
        amount,
        paymentMethod: payMethod,
      });
      setEntryDesc('');
      setEntryAmount('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setMode('tagihan')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'tagihan' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Loket Pembayaran Pelanggan
          </button>
          <button
            type="button"
            onClick={() => setMode('umum')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'umum' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Catat Biaya / Kas Umum
          </button>
        </div>

        {onNavigate && (
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('tagihan')}
              className="px-3 py-1.5 font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              Kelola Tagihan
            </button>
            <button
              type="button"
              onClick={() => onNavigate('keuangan')}
              className="px-3 py-1.5 font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100"
            >
              Laporan Keuangan
            </button>
          </div>
        )}
      </div>

      {mode === 'tagihan' ? (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
          {/* Customer Picker & Payment Form */}
          <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900">Pilih Pelanggan untuk Pembayaran</h3>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama, kode PLG, WA, atau ODP..."
                  className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg w-64 focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                />
              </div>
            </div>

            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto border border-slate-200 rounded-lg">
              {filteredCustomers.map((c) => {
                const isSelected = c.id === selectedCustomerId;
                const odp = c.odpId ? nodeLookup[c.odpId] : undefined;
                const pendingTx = pendingInvoiceByCustomer.get(c.id);
                const linkedPppoe = pppoeAccounts.find(
                  (p) => p.customerId === c.id || p.username === c.pppoeUser
                );
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleSelectCustomer(c)}
                    className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                      isSelected ? 'bg-sky-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 flex flex-wrap items-center gap-2">
                        <span>{c.fullName}</span>
                        {c.serviceType === 'hotspot_rumahan' && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded">
                            <Home className="w-3 h-3" />
                            Hotspot Rumahan
                          </span>
                        )}
                        {linkedPppoe?.status === 'isolir' && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-red-700 bg-red-50 px-1.5 py-0.5 rounded">
                            <ShieldAlert className="w-3 h-3" />
                            PPPoE Isolir
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 font-mono flex flex-wrap items-center gap-x-2">
                        <span>{c.customerCode}</span>
                        <span>·</span>
                        <span>{c.packageName}</span>
                        <span>·</span>
                        <span className="text-sky-700 font-semibold">
                          Saldo {formatRupiah(c.balance || 0)}
                        </span>
                        {odp && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-0.5 text-sky-700">
                              <Network className="w-3 h-3" />
                              {odp.code}
                            </span>
                          </>
                        )}
                        {pendingTx && (
                          <>
                            <span>·</span>
                            <span className="text-amber-700">INV: {pendingTx.invoiceNumber}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-mono font-semibold text-slate-900 tabular-nums">
                        {formatRupiah(pendingTx?.amount ?? c.monthlyFee)}
                      </div>
                      <div
                        className={`text-xs font-semibold uppercase ${
                          c.billingStatus === 'lunas'
                            ? 'text-emerald-700'
                            : c.billingStatus === 'belum_bayar'
                            ? 'text-amber-700'
                            : 'text-red-700'
                        }`}
                      >
                        {c.billingStatus.replace('_', ' ')}
                      </div>
                    </div>
                  </button>
                );
              })}
              {filteredCustomers.length === 0 && (
                <div className="py-8 text-center text-sm text-slate-500">
                  Pelanggan tidak ditemukan.
                </div>
              )}
            </div>

            {selectedCustomer && (
              <form onSubmit={(e) => void handleProcessPayment(e)} className="pt-4 border-t border-slate-200 space-y-4">
                <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-slate-700">
                    <Wallet className="w-4 h-4 text-sky-600" />
                    <span>
                      Saldo <strong>{selectedCustomer.fullName}</strong>:{' '}
                      <span className="font-mono font-bold text-sky-800">
                        {formatRupiah(selectedCustomer.balance || 0)}
                      </span>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTopUpAmount(String(selectedCustomer.monthlyFee > 0 ? selectedCustomer.monthlyFee : 50000));
                      setTopUpMethod('Tunai');
                      setTopUpSendWa(Boolean(selectedCustomer.phone && selectedCustomer.phone !== '-'));
                      setShowTopUpModal(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-sky-800 bg-sky-100 hover:bg-sky-200 rounded-md whitespace-nowrap"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    Top-up Saldo
                  </button>
                </div>

                {payError && (
                  <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900">
                    {payError}
                  </div>
                )}

                {(selectedPendingTx || selectedPppoe?.status === 'isolir' || selectedDevice?.status === 'los') && (
                  <div className="px-3.5 py-2.5 bg-sky-50 border border-sky-200 rounded-lg text-xs text-sky-900 space-y-0.5">
                    <div className="font-semibold">Sinkronisasi Otomatis Saat Pelunasan:</div>
                    <div className="text-sky-800">
                      {[
                        selectedPendingTx ? `Melunasi invoice pending ${selectedPendingTx.invoiceNumber}` : null,
                        selectedPppoe?.status === 'isolir' ? `Membuka isolir PPPoE (${selectedPppoe.username})` : null,
                        selectedDevice && selectedDevice.status !== 'online' ? `Mengaktifkan ONT ACS (${selectedDevice.serialNumber})` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Jenis Pembayaran</label>
                    <select
                      value={payCategory}
                      onChange={(e) => setPayCategory(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="Tagihan Bulanan">Tagihan Bulanan</option>
                      <option value="Pasang Baru">Biaya Pasang Baru</option>
                      <option value="Voucher">Voucher Tambahan</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Metode Bayar</label>
                    <select
                      value={payMethod}
                      onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="Tunai">Tunai (Loket)</option>
                      <option value="QRIS">QRIS Statis / Dinamis</option>
                      <option value="Transfer Bank">Transfer Bank</option>
                      <option value="Saldo Pelanggan">
                        Saldo Pelanggan ({formatRupiah(selectedCustomer.balance || 0)})
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Nominal (Rp)</label>
                    <input
                      type="number"
                      min={1000}
                      required
                      value={customAmount}
                      onChange={(e) => setCustomAmount(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono tabular-nums"
                    />
                  </div>
                </div>

                {selectedCustomer.phone && selectedCustomer.phone !== '-' && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 p-2.5 bg-emerald-50/70 border border-emerald-200 rounded-lg cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sendWaAutoOnPay}
                      onChange={(e) => setSendWaAutoOnPay(e.target.checked)}
                      className="rounded border-emerald-300 text-emerald-600"
                    />
                    <span>
                      Kirim Faktur Pembayaran + PDF otomatis ke WhatsApp ({selectedCustomer.phone})
                    </span>
                  </label>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                >
                  <Receipt className="w-4 h-4" />
                  {busy ? 'Memproses...' : 'Bayar, Sinkronkan Layanan & Terbitkan Struk'}
                </button>
              </form>
            )}
          </div>

          {/* Digital Receipt Preview */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">Struk Pembayaran</h3>
              {receipt && (
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Cetak
                </button>
              )}
            </div>

            {receipt ? (
              <div className="space-y-3">
                <div className="space-y-3 font-mono text-xs text-slate-800 bg-slate-50 p-4 rounded-lg border border-slate-200">
                  <div className="text-center border-b border-dashed border-slate-300 pb-3">
                    <div className="font-bold text-sm text-slate-900 uppercase">{brandName}</div>
                    <div className="text-slate-500">Bukti Pembayaran Resmi</div>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">No. Invoice</span>
                    <span className="font-semibold">{receipt.invoiceNumber}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Tanggal</span>
                    <span>{receipt.time}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Pelanggan</span>
                    <span>{receipt.customerName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Paket</span>
                    <span>{receipt.packageName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Metode</span>
                    <span>{receipt.method}</span>
                  </div>
                  <div className="flex justify-between border-t border-dashed border-slate-300 pt-2 text-sm font-bold text-slate-900">
                    <span>TOTAL LUNAS</span>
                    <span className="tabular-nums">{formatRupiah(receipt.amount)}</span>
                  </div>
                  <div className="flex items-center justify-center gap-1.5 text-emerald-700 pt-2">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Kasir: {receipt.cashier}</span>
                  </div>
                </div>

                {receipt.syncNotes.length > 0 && (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] text-emerald-900 space-y-1">
                    <div className="font-semibold">Sinkronisasi Lintas Menu:</div>
                    {receipt.syncNotes.map((note) => (
                      <div key={note}>• {note}</div>
                    ))}
                  </div>
                )}

                {receipt.customerPhone && (
                  <button
                    type="button"
                    disabled={sendingWa}
                    onClick={() => void handleSendReceiptWa()}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-50"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    {sendingWa ? 'Mengirim Struk WA...' : `Kirim Struk ke WA (${receipt.customerPhone})`}
                  </button>
                )}

                {waFeedback && (
                  <div className="p-2.5 bg-sky-50 border border-sky-200 rounded-lg text-[11px] text-sky-900 flex items-center justify-between gap-2">
                    <span>{waFeedback.message}</span>
                    {waFeedback.waLink && (
                      <a
                        href={waFeedback.waLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline shrink-0"
                      >
                        Buka WA
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-slate-500">
                Pilih pelanggan dan proses pembayaran untuk menerbitkan struk, melunasi invoice, dan mengaktifkan kembali PPPoE &amp; ONT secara otomatis.
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">Catat Kas Masuk / Pengeluaran Operasional</h3>
          <form onSubmit={(e) => void handleRecordGeneral(e)} className="space-y-4 text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Jenis Arus Kas</label>
                <select
                  value={entryType}
                  onChange={(e) => setEntryType(e.target.value as 'pemasukan' | 'pengeluaran')}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="pengeluaran">Pengeluaran / Biaya</option>
                  <option value="pemasukan">Pemasukan Lainnya</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Kategori</label>
                <select
                  value={entryCategory}
                  onChange={(e) => setEntryCategory(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="Bandwidth Upstream">Bandwidth Upstream</option>
                  <option value="Perawatan Fiber">Perawatan Fiber</option>
                  <option value="Listrik & Sewa">Listrik &amp; Sewa Tiang</option>
                  <option value="Komisi Sales">Komisi Sales</option>
                  <option value="Voucher">Penjualan Voucher</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Metode</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="Tunai">Tunai</option>
                  <option value="Transfer Bank">Transfer Bank</option>
                  <option value="QRIS">QRIS</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Keterangan</label>
                <input
                  required
                  type="text"
                  value={entryDesc}
                  onChange={(e) => setEntryDesc(e.target.value)}
                  placeholder="Contoh: Pembelian splitter PLC 1:8"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nominal (Rp)</label>
                <input
                  required
                  type="number"
                  min={1000}
                  value={entryAmount}
                  onChange={(e) => setEntryAmount(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono tabular-nums"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2.5 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
            >
              {busy ? 'Menyimpan...' : 'Simpan ke Jurnal Real-Time'}
            </button>
          </form>
        </div>
      )}

      {/* Recent Cashier Log */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
          Riwayat Transaksi Loket Terakhir
        </div>
        <div className="divide-y divide-slate-100">
          {transactions.slice(0, 6).map((t) => (
            <div key={t.id} className="px-5 py-3 flex items-center justify-between gap-4 text-sm">
              <div>
                <div className="font-medium text-slate-900">{t.description}</div>
                <div className="text-xs text-slate-500 font-mono">
                  {t.invoiceNumber} · {t.paymentMethod} · Kasir {t.cashierName} · {formatTimestamp(t.createdAt)}
                </div>
              </div>
              <div
                className={`font-mono font-semibold tabular-nums ${
                  t.type === 'pemasukan' ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {t.type === 'pemasukan' ? '+' : '-'} {formatRupiah(t.amount)}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Modal: Top-up Saldo Pelanggan */}
      {showTopUpModal && selectedCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmTopUp(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Top-up Saldo Pelanggan</h3>
                <p className="text-xs text-slate-500">
                  {selectedCustomer.fullName} ({selectedCustomer.customerCode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTopUpModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-sky-50 border border-sky-200 rounded-lg text-xs flex items-center justify-between">
              <span className="text-sky-900 font-medium">Saldo Saat Ini</span>
              <span className="font-mono font-bold text-sky-900 tabular-nums">
                {formatRupiah(selectedCustomer.balance || 0)}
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

              {selectedCustomer.phone && selectedCustomer.phone !== '-' && (
                <label className="flex items-center gap-2 text-xs text-slate-700 p-2.5 bg-emerald-50/70 border border-emerald-200 rounded-lg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={topUpSendWa}
                    onChange={(e) => setTopUpSendWa(e.target.checked)}
                    className="rounded border-emerald-300 text-emerald-600"
                  />
                  <span>Kirim Faktur Top-up + PDF ke WA ({selectedCustomer.phone})</span>
                </label>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowTopUpModal(false)}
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
    </div>
  );
};
