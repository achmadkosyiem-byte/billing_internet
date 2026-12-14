import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  Network,
  Printer,
  Receipt,
  Search,
  ShieldAlert,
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
} from '../services/firestoreService';
import {
  pushSecretChangeToRouters,
  runGenieAcsRemoteTask,
  syncUsersToRadiusServer,
} from '../services/syncOrchestrator';
import { formatRupiah, formatTimestamp } from '../utils/format';
import { buildUnifiedPlanOptions, findUnifiedPlanOption } from '../utils/packageProfileSync';

interface KasirViewProps {
  uid: string;
  cashierName: string;
  brandName: string;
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

function formatWaPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  return digits;
}

export const KasirView: React.FC<KasirViewProps> = ({
  uid,
  cashierName,
  brandName,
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
    packageName: string;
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
    setWaFeedback(null);
  };

  const handleProcessPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    const amount = Number(customAmount) || selectedCustomer.monthlyFee;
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

      const invoiceNumber = await recordKasirPayment({
        uid,
        cashierName,
        customer: selectedCustomer,
        paymentMethod: payMethod,
        amount,
        category: payCategory,
        description: `${payCategory} - ${selectedCustomer.fullName} (${selectedCustomer.packageName})`,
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
      const wasIsolated =
        Boolean(selectedPppoe && (selectedPppoe.status === 'isolir' || selectedPppoe.profile === 'ISOLIR-POOL')) ||
        selectedCustomer.billingStatus === 'isolir';
      if (selectedPppoe && wasIsolated) {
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

      setReceipt({
        invoiceNumber,
        customerName: selectedCustomer.fullName,
        customerCode: selectedCustomer.customerCode,
        customerPhone: selectedCustomer.phone || '',
        packageName: selectedCustomer.packageName,
        amount,
        method: payMethod,
        cashier: cashierName,
        time: new Intl.DateTimeFormat('id-ID', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date()),
        syncNotes,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSendReceiptWa = async () => {
    if (!receipt || !receipt.customerPhone) return;
    setSendingWa(true);
    setWaFeedback(null);
    const tpl =
      waSettings.tplPembayaran ||
      'Terima kasih {nama}, pembayaran tagihan {paket} sebesar {nominal} ({invoice}) telah LUNAS. Layanan {brand} aktif kembali.';
    const message = tpl
      .replace(/\{nama\}/g, receipt.customerName)
      .replace(/\{paket\}/g, receipt.packageName)
      .replace(/\{nominal\}/g, formatRupiah(receipt.amount))
      .replace(/\{invoice\}/g, receipt.invoiceNumber)
      .replace(/\{brand\}/g, brandName);
    const waPhone = formatWaPhone(receipt.customerPhone);
    const waLink = `https://wa.me/${waPhone}?text=${encodeURIComponent(message)}`;

    try {
      const resp = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: waPhone, message }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (resp.ok && data.ok) {
        await addWaLog(uid, {
          recipient: `${receipt.customerName} (${receipt.customerPhone})`,
          templateType: 'Pembayaran Lunas',
          message,
          channel: 'baileys-bot',
          status: 'terkirim',
          detail: `Struk Kasir ${receipt.invoiceNumber}`,
        });
        setWaFeedback({ message: `Struk berhasil dikirim ke WhatsApp ${receipt.customerName}.` });
      } else {
        await addWaLog(uid, {
          recipient: `${receipt.customerName} (${receipt.customerPhone})`,
          templateType: 'Pembayaran Lunas',
          message,
          channel: 'wa-web',
          status: 'terkirim',
          detail: `Tautan WA Web Struk ${receipt.invoiceNumber}`,
        });
        setWaFeedback({
          message: 'Bot WA belum aktif — klik tombol di samping untuk kirim via WhatsApp Web.',
          waLink,
        });
      }
    } catch {
      setWaFeedback({
        message: 'Siap kirim struk pembayaran via WhatsApp Web.',
        waLink,
      });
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
    </div>
  );
};
