import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Database,
  ExternalLink,
  Router,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { addWaLog, recordKasirPayment } from '../services/firestoreService';
import { getDefaultWaSettings } from '../services/localStoreService';
import {
  pushHotspotVouchersToRouters,
  pushSecretChangeToRouters,
  runGenieAcsRemoteTask,
  syncUsersToRadiusServer,
} from '../services/syncOrchestrator';
import type {
  AcsDevice,
  Customer,
  FinancialTransaction,
  HotspotVoucher,
  InternetPackage,
  InventoryItem,
  MikrotikRouter,
  MitraPartner,
  NetworkNode,
  PaymentMethod,
  PppoeAccount,
  PppoeProfile,
  SalesLead,
  SupportTicket,
  WaSettings,
} from '../types';
import { formatRupiah, formatTimestamp } from '../utils/format';
import { buildUnifiedPlanOptions, findUnifiedPlanOption } from '../utils/packageProfileSync';
import { sendWaInvoiceWithPdf, type WaInvoiceAttachmentData } from '../utils/whatsapp';
import { WanTrafficPanel } from './WanTrafficPanel';

interface OverviewViewProps {
  uid: string | null;
  cashierName: string;
  isAdmin: boolean;
  isLoadingData: boolean;
  brandName?: string;
  officeAddress?: string;
  whatsappNumber?: string;
  waSettings?: WaSettings;
  customers: Customer[];
  devices: AcsDevice[];
  nodes: NetworkNode[];
  packages?: InternetPackage[];
  partners: MitraPartner[];
  salesLeads: SalesLead[];
  transactions: FinancialTransaction[];
  tickets: SupportTicket[];
  pppoeAccounts?: PppoeAccount[];
  pppoeProfiles?: PppoeProfile[];
  hotspotVouchers?: HotspotVoucher[];
  mikrotikRouters?: MikrotikRouter[];
  activeHotspotUsers?: string[];
  inventory?: InventoryItem[];
  seeding: boolean;
  onSeedData: () => Promise<void>;
}

interface OfflineEntry {
  key: string;
  name: string;
  username: string;
  statusLabel: string;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  uid,
  cashierName,
  isAdmin,
  isLoadingData,
  brandName = 'IQO MEDIA',
  officeAddress = 'Kantor Operasional RT-RW Net',
  whatsappNumber = '-',
  waSettings,
  customers,
  devices,
  nodes,
  packages = [],
  partners,
  salesLeads,
  transactions,
  tickets,
  pppoeAccounts = [],
  pppoeProfiles = [],
  hotspotVouchers = [],
  mikrotikRouters = [],
  activeHotspotUsers = [],
  inventory = [],
  seeding,
  onSeedData,
}) => {
  const [payTarget, setPayTarget] = useState<Customer | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('Tunai');
  const [sendWaFaktur, setSendWaFaktur] = useState(true);
  const [paying, setPaying] = useState(false);
  const [payFeedback, setPayFeedback] = useState<{
    ok: boolean;
    message: string;
    waLink?: string;
  } | null>(null);

  const normalizeKey = (val?: string | null) => (val || '').trim().toLowerCase();

  const { pppoeByCustomerId, pppoeByUsername } = useMemo(() => {
    const byCust = new Map<string, PppoeAccount>();
    const byUser = new Map<string, PppoeAccount>();
    for (const acc of pppoeAccounts) {
      if (acc.customerId && !byCust.has(acc.customerId)) {
        byCust.set(acc.customerId, acc);
      }
      const key = normalizeKey(acc.username);
      if (key) {
        const existing = byUser.get(key);
        if (!existing || (existing.status !== 'aktif' && acc.status === 'aktif')) {
          byUser.set(key, acc);
        }
      }
    }
    return { pppoeByCustomerId: byCust, pppoeByUsername: byUser };
  }, [pppoeAccounts]);

  const { devByCustomerId, devByUsername } = useMemo(() => {
    const byCust = new Map<string, AcsDevice>();
    const byUser = new Map<string, AcsDevice>();
    for (const dev of devices) {
      if (dev.customerId && !byCust.has(dev.customerId)) {
        byCust.set(dev.customerId, dev);
      }
      const key = normalizeKey(dev.pppoeUser);
      if (key && !byUser.has(key)) {
        byUser.set(key, dev);
      }
    }
    return { devByCustomerId: byCust, devByUsername: byUser };
  }, [devices]);

  const activeHotspotUserSet = useMemo(
    () => new Set(activeHotspotUsers.map((u) => normalizeKey(u)).filter(Boolean)),
    [activeHotspotUsers]
  );

  const onlineDevices = devices.filter((d) => d.status === 'online').length;
  const losDevices = devices.filter((d) => d.status !== 'online').length;
  const activePppoe = pppoeAccounts.filter((p) => p.status === 'aktif').length;
  const activeHotspotRumahan = customers.filter((c) => {
    if (c.serviceType !== 'hotspot_rumahan' || c.billingStatus === 'isolir') return false;
    const hsKey = normalizeKey(c.hotspotUsername || c.pppoeUser);
    return hsKey ? activeHotspotUserSet.has(hsKey) : false;
  }).length;
  const activeOnlineTotal = activePppoe + activeHotspotRumahan;
  const isolatedPppoe = pppoeAccounts.filter((p) => p.status === 'isolir').length;
  const activeCustomersCount = customers.filter((c) => {
    if (c.billingStatus === 'isolir') return false;
    if (c.serviceType === 'hotspot_rumahan') return true;
    const acc = pppoeByCustomerId.get(c.id) || pppoeByUsername.get(normalizeKey(c.pppoeUser));
    return acc?.status === 'aktif';
  }).length;

  const offlineEntries = useMemo<OfflineEntry[]>(() => {
    const list: OfflineEntry[] = [];
    const seenCustomerIds = new Set<string>();
    const seenUsernames = new Set<string>();

    for (const c of customers) {
      const custUserKey = normalizeKey(c.pppoeUser);
      const acc = pppoeByCustomerId.get(c.id) || (custUserKey ? pppoeByUsername.get(custUserKey) : undefined);
      const dev = devByCustomerId.get(c.id) || (custUserKey ? devByUsername.get(custUserKey) : undefined);

      if (c.billingStatus === 'isolir' || acc?.status === 'isolir') continue;

      if (c.serviceType === 'hotspot_rumahan') {
        if (dev?.status === 'los') {
          seenCustomerIds.add(c.id);
          const hsName = (c.hotspotUsername || c.pppoeUser || '-').trim() || '-';
          if (hsName !== '-') seenUsernames.add(normalizeKey(hsName));
          list.push({
            key: `cust-${c.id}`,
            name: c.fullName,
            username: hsName,
            statusLabel: 'LOS',
          });
        }
        continue;
      }

      const isAccActive = acc?.status === 'aktif';
      if (isAccActive) {
        // Pelanggan aktif di sesi PPPoE MikroTik tidak boleh terbaca offline
        seenCustomerIds.add(c.id);
        if (custUserKey) seenUsernames.add(custUserKey);
        if (acc?.username) seenUsernames.add(normalizeKey(acc.username));
        continue;
      }

      const isAccOffline = acc ? acc.status === 'offline' : true;
      const isDevOffline = dev ? dev.status !== 'online' : false;

      if (isAccOffline || isDevOffline) {
        seenCustomerIds.add(c.id);
        if (custUserKey) seenUsernames.add(custUserKey);
        if (acc?.username) seenUsernames.add(normalizeKey(acc.username));
        list.push({
          key: `cust-${c.id}`,
          name: c.fullName,
          username: acc?.username || c.pppoeUser || '-',
          statusLabel: dev && dev.status === 'los' ? 'LOS' : 'Offline',
        });
      }
    }

    for (const acc of pppoeAccounts) {
      if (acc.status !== 'offline') continue;
      if (acc.customerId && seenCustomerIds.has(acc.customerId)) continue;
      const accUserKey = normalizeKey(acc.username);
      if (accUserKey && seenUsernames.has(accUserKey)) continue;
      if (accUserKey) seenUsernames.add(accUserKey);
      list.push({
        key: `pppoe-${acc.id}`,
        name: acc.customerName || acc.username,
        username: acc.username,
        statusLabel: 'Offline',
      });
    }

    return list.sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }, [customers, pppoeAccounts, pppoeByCustomerId, pppoeByUsername, devByCustomerId, devByUsername]);

  const now = new Date();
  const todayDay = now.getDate();
  const daysInCurrentMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();

  const dueTodayCustomers = useMemo(() => {
    return customers
      .filter((c) => {
        if (c.billingStatus === 'lunas') return false;
        const rawDueDay = Number(c.dueDay) || 10;
        const effectiveDueDay = Math.min(Math.max(1, rawDueDay), daysInCurrentMonth);
        return effectiveDueDay === todayDay;
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'id'));
  }, [customers, todayDay, daysInCurrentMonth]);

  const pendingInvoiceByCustomer = useMemo(() => {
    const map = new Map<string, FinancialTransaction>();
    for (const tx of transactions) {
      if (
        tx.category === 'Tagihan Bulanan' &&
        tx.status === 'pending' &&
        tx.customerId &&
        !map.has(tx.customerId)
      ) {
        map.set(tx.customerId, tx);
      }
    }
    return map;
  }, [transactions]);

  const connectedRouters = mikrotikRouters.filter((r) => r.status === 'terhubung').length;
  const availableVouchers = hotspotVouchers.filter((v) => v.status === 'tersedia').length;
  const usedVouchers = hotspotVouchers.filter((v) => v.status === 'terpakai').length;
  const odpNodes = nodes.filter((n) => n.type === 'ODP');
  const totalOdpPorts = odpNodes.reduce((acc, n) => acc + (n.capacityPorts || 0), 0);
  const usedOdpPorts = odpNodes.reduce((acc, n) => acc + (n.usedPorts || 0), 0);
  const lowStockItems = inventory.filter((i) => i.stockQty <= i.minStock).length;

  const paidIncome = transactions
    .filter((t) => t.type === 'pemasukan' && t.status === 'lunas')
    .reduce((acc, t) => acc + t.amount, 0);
  const totalExpense = transactions
    .filter((t) => t.type === 'pengeluaran' && t.status === 'lunas')
    .reduce((acc, t) => acc + t.amount, 0);
  const netCash = paidIncome - totalExpense;
  const unpaidCount = customers.filter((c) => c.billingStatus !== 'lunas').length;
  const openTickets = tickets.filter((t) => t.status !== 'selesai').length;
  const activeLeads = salesLeads.filter((l) => l.stage !== 'aktif').length;

  const isEmptyWorkspace =
    !isLoadingData &&
    customers.length === 0 &&
    devices.length === 0 &&
    nodes.length === 0 &&
    transactions.length === 0;

  const openPayModal = (customer: Customer) => {
    const pendingTx = pendingInvoiceByCustomer.get(customer.id);
    setPayTarget(customer);
    setPayAmount(String(pendingTx?.amount ?? customer.monthlyFee ?? 0));
    setPayMethod('Tunai');
    setSendWaFaktur(Boolean(customer.phone && customer.phone !== '-'));
  };

  const handleConfirmPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || !payTarget) return;
    const amount = Number(payAmount) || payTarget.monthlyFee;
    if (payMethod === 'Saldo Pelanggan' && (payTarget.balance || 0) < amount) {
      setPayFeedback({
        ok: false,
        message: `Saldo ${payTarget.fullName} (${formatRupiah(payTarget.balance || 0)}) tidak mencukupi untuk pembayaran ${formatRupiah(amount)}.`,
      });
      return;
    }
    setPaying(true);
    setPayFeedback(null);
    try {
      const linkedPppoe =
        pppoeAccounts.find(
          (p) => p.customerId === payTarget.id || p.username === payTarget.pppoeUser
        ) || null;
      const linkedDevice =
        devices.find(
          (d) => d.customerId === payTarget.id || d.pppoeUser === payTarget.pppoeUser
        ) || null;
      const linkedPartner = payTarget.mitraId
        ? partners.find((p) => p.id === payTarget.mitraId) || null
        : null;
      const pendingTx = pendingInvoiceByCustomer.get(payTarget.id) || null;

      const unifiedPlans = buildUnifiedPlanOptions(pppoeProfiles, packages);
      const matchedPlan = findUnifiedPlanOption(unifiedPlans, {
        profileName: linkedPppoe?.profile,
        packageId: payTarget.packageId,
        packageName: payTarget.packageName,
      });
      const matchedPkg = packages.find((p) => p.id === payTarget.packageId);
      const normalProfile =
        matchedPlan?.profileName ||
        pppoeProfiles.find((p) => p.name !== 'ISOLIR-POOL')?.name ||
        (matchedPkg ? `${matchedPkg.speedMbps}M-Home` : '20M-Home');

      const invoiceNumber = await recordKasirPayment({
        uid,
        cashierName,
        customer: payTarget,
        paymentMethod: payMethod,
        amount,
        category: 'Tagihan Bulanan',
        description: `Tagihan Bulanan - ${payTarget.fullName} (${payTarget.packageName})`,
        pendingTransaction: pendingTx,
        linkedPppoe,
        linkedDevice,
        linkedPartner,
        defaultProfileName: normalProfile,
      });

      const wasIsolated =
        Boolean(
          linkedPppoe && (linkedPppoe.status === 'isolir' || linkedPppoe.profile === 'ISOLIR-POOL')
        ) || payTarget.billingStatus === 'isolir';

      if (wasIsolated && payTarget.serviceType === 'hotspot_rumahan') {
        const hsUser = (payTarget.hotspotUsername || payTarget.pppoeUser || '').trim();
        if (hsUser) {
          await pushHotspotVouchersToRouters(mikrotikRouters, {
            targetRouterId: payTarget.mikrotikRouterId,
            users: [
              {
                code: hsUser,
                password: payTarget.hotspotPassword || hsUser,
                profileName: payTarget.hotspotProfileName || payTarget.packageName || 'default',
                durationLabel: '',
                disabled: false,
                comment: `Hotspot Rumahan · ${payTarget.customerCode} · Lunas`,
              },
            ],
          }).catch(() => {});
          void syncUsersToRadiusServer({
            pppoeProfiles,
            pppoeAccounts,
            customers: customers.map((c) =>
              c.id === payTarget.id ? { ...c, billingStatus: 'lunas' } : c
            ),
          }).catch(() => {});
        }
      } else if (linkedPppoe && wasIsolated) {
        await pushSecretChangeToRouters(mikrotikRouters, {
          targetRouterId: payTarget.mikrotikRouterId || linkedPppoe.mikrotikRouterId,
          username: linkedPppoe.username,
          profile: normalProfile,
          rateLimit: matchedPlan?.rateLimit,
          disabled: false,
          kickActive: true,
        }).catch(() => {});

        void syncUsersToRadiusServer({
          pppoeProfiles,
          pppoeAccounts: pppoeAccounts.map((a) =>
            a.id === linkedPppoe.id ? { ...a, status: 'offline', profile: normalProfile } : a
          ),
          customers: customers.map((c) =>
            c.id === payTarget.id ? { ...c, billingStatus: 'lunas' } : c
          ),
        }).catch(() => {});
      }

      if (linkedDevice && linkedDevice.genieAcsId && linkedDevice.status !== 'online') {
        await runGenieAcsRemoteTask(linkedDevice, 'refresh').catch(() => {});
      }

      let waNote = '';
      let waLink: string | undefined;
      if (sendWaFaktur && payTarget.phone && payTarget.phone !== '-') {
        const nextBalance =
          payMethod === 'Saldo Pelanggan'
            ? Math.max(0, (payTarget.balance || 0) - amount)
            : payTarget.balance || 0;
        const periodLabel = new Intl.DateTimeFormat('id-ID', {
          month: 'long',
          year: 'numeric',
        }).format(new Date());
        const invData: WaInvoiceAttachmentData = {
          invoiceNumber,
          brandName,
          officeAddress,
          whatsappNumber,
          customerName: payTarget.fullName,
          customerCode: payTarget.customerCode,
          customerPhone: payTarget.phone,
          customerAddress: `${payTarget.address}${payTarget.rtRw ? ` (${payTarget.rtRw})` : ''}`,
          packageName: payTarget.packageName,
          description: `Tagihan Bulanan (${periodLabel}) - ${payTarget.packageName}`,
          amount,
          paymentMethod: payMethod,
          periodLabel,
          cashierName,
          remainingBalance: nextBalance,
          statusLabel: 'LUNAS',
        };
        const tpl = waSettings?.tplPembayaran || getDefaultWaSettings().tplPembayaran;
        const waRes = await sendWaInvoiceWithPdf({
          phone: payTarget.phone,
          template: tpl,
          invoiceData: invData,
        });
        await addWaLog(uid, {
          recipient: waRes.recipient || payTarget.phone,
          templateType: 'faktur-pembayaran',
          message: waRes.message,
          channel: waRes.ok ? 'baileys-bot' : 'wa-web',
          status: 'terkirim',
          detail: waRes.ok
            ? `Faktur Dashboard ${invoiceNumber}${waRes.withPdf ? ' (+PDF)' : ''}`
            : `Tautan WA Web ${invoiceNumber}`,
        }).catch(() => {});
        waNote = waRes.ok
          ? ` · Faktur WA${waRes.withPdf ? ' + PDF' : ''} terkirim`
          : ' · Siap kirim Faktur WA';
        if (!waRes.ok) waLink = waRes.fallbackUrl;
      }

      setPayFeedback({
        ok: true,
        message: `${payTarget.fullName} lunas (${formatRupiah(amount)}) · ${invoiceNumber}${waNote}`,
        waLink,
      });
      setPayTarget(null);
    } catch (err) {
      setPayFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Gagal memproses pembayaran.',
      });
    } finally {
      setPaying(false);
    }
  };

  return (
    <div className="space-y-6">
      {isEmptyWorkspace && isAdmin && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="text-sm font-medium text-slate-800">
            Database masih kosong. Muat data awal untuk memulai.
          </div>
          <button
            type="button"
            disabled={seeding}
            onClick={() => void onSeedData()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <Database className="w-4 h-4" />
            {seeding ? 'Memuat...' : 'Muat Data Awal'}
          </button>
        </div>
      )}

      {payFeedback && (
        <div
          className={`px-4 py-2.5 border text-xs rounded-xl flex items-center justify-between gap-2 ${
            payFeedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <span>{payFeedback.message}</span>
          <div className="flex items-center gap-2 shrink-0">
            {payFeedback.waLink && (
              <a
                href={payFeedback.waLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold bg-emerald-600 text-white rounded-md hover:bg-emerald-700 whitespace-nowrap"
              >
                Kirim WA
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <button
              type="button"
              onClick={() => setPayFeedback(null)}
              className="opacity-60 hover:opacity-100 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 4-column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Pelanggan Aktif</span>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums">
            {activeCustomersCount}{' '}
            <span className="text-sm font-normal text-slate-500">/ {customers.length}</span>
          </div>
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5 tabular-nums">
            <span className="text-emerald-700 font-medium">{activeOnlineTotal} online</span>
            <span aria-hidden="true">·</span>
            <span className={offlineEntries.length > 0 ? 'text-red-700 font-medium' : 'text-slate-500'}>
              {offlineEntries.length} offline
            </span>
            <span aria-hidden="true">·</span>
            <span className={unpaidCount > 0 || isolatedPppoe > 0 ? 'text-amber-700 font-medium' : 'text-slate-500'}>
              {unpaidCount} belum lunas
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>ONT · MikroTik · ODP</span>
            <Router className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums">
            {onlineDevices} / {devices.length} ONT
          </div>
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5 tabular-nums">
            <span className={losDevices > 0 ? 'text-red-700 font-medium' : 'text-emerald-700 font-medium'}>
              {losDevices} LOS
            </span>
            <span aria-hidden="true">·</span>
            <span>{connectedRouters}/{mikrotikRouters.length} MikroTik</span>
            <span aria-hidden="true">·</span>
            <span>ODP {usedOdpPorts}/{totalOdpPorts}</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Pemasukan Lunas</span>
            <Wallet className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums font-mono">
            {formatRupiah(paidIncome)}
          </div>
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5 tabular-nums">
            <span>Kas bersih: {formatRupiah(netCash)}</span>
            <span aria-hidden="true">·</span>
            <span>{availableVouchers} voucher ({usedVouchers} terpakai)</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Operasional</span>
            <TrendingUp className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums">
            {partners.length} Mitra · {activeLeads} Prospek
          </div>
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5 tabular-nums">
            <span>{openTickets} tiket</span>
            {lowStockItems > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700 font-medium">{lowStockItems} stok menipis</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Live MikroTik WAN Traffic Monitor */}
      {isAdmin && <WanTrafficPanel routers={mikrotikRouters} />}

      {/* Main Dashboard Panels: Jatuh Tempo Hari Ini & Pelanggan Offline */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Jatuh Tempo Hari Ini (Nama + Tombol Bayar saja) */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-amber-600 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900">
                Jatuh Tempo Hari Ini (Tgl {todayDay})
              </h3>
            </div>
            <span className="text-xs font-mono font-semibold text-amber-700 tabular-nums">
              {dueTodayCustomers.length} pelanggan
            </span>
          </div>

          <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
            {dueTodayCustomers.map((c) => (
              <div
                key={c.id}
                className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50/70"
              >
                <span className="text-sm font-medium text-slate-900 truncate">{c.fullName}</span>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => openPayModal(c)}
                    className="px-3.5 py-1.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Bayar
                  </button>
                )}
              </div>
            ))}
            {dueTodayCustomers.length === 0 && (
              <div className="px-5 py-10 text-center text-sm text-slate-500">
                Tidak ada pelanggan jatuh tempo hari ini.
              </div>
            )}
          </div>
        </div>

        {/* Pelanggan Offline */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <WifiOff className="w-4 h-4 text-red-600 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900">Pelanggan Offline</h3>
            </div>
            <span className="text-xs font-mono font-semibold text-red-700 tabular-nums">
              {offlineEntries.length} offline
            </span>
          </div>

          <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
            {offlineEntries.map((item) => (
              <div
                key={item.key}
                className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50/70"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 truncate">{item.name}</div>
                  {item.username !== '-' && (
                    <div className="text-xs font-mono text-slate-500 truncate">{item.username}</div>
                  )}
                </div>
                <span className="text-xs font-semibold text-red-700 shrink-0 whitespace-nowrap">
                  {item.statusLabel}
                </span>
              </div>
            ))}
            {offlineEntries.length === 0 && (
              <div className="px-5 py-10 text-center text-sm text-slate-500">
                Semua pelanggan online.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Live Streams: Transaksi Terbaru & Tiket Gangguan */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Transaksi Terbaru</h3>
          </div>
          <div className="divide-y divide-slate-100">
            {transactions.slice(0, 5).map((tx) => (
              <div key={tx.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 truncate">
                    {tx.description}
                  </div>
                  <div className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                    <span className="font-mono">{tx.invoiceNumber}</span>
                    <span aria-hidden="true">·</span>
                    <span>{tx.paymentMethod}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatTimestamp(tx.createdAt)}</span>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div
                    className={`text-sm font-mono font-semibold tabular-nums ${
                      tx.type === 'pemasukan' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {tx.type === 'pemasukan' ? '+' : '-'} {formatRupiah(tx.amount)}
                  </div>
                  <div className="text-xs text-slate-500 capitalize">{tx.status}</div>
                </div>
              </div>
            ))}
            {transactions.length === 0 && (
              <div className="px-5 py-8 text-center text-sm text-slate-500">
                Belum ada transaksi.
              </div>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Tiket Gangguan</h3>
          </div>
          <div className="divide-y divide-slate-100">
            {tickets.slice(0, 5).map((tk) => (
              <div key={tk.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 truncate">
                    {tk.subject}
                  </div>
                  <div className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                    <UserCheck className="w-3.5 h-3.5 text-slate-400" />
                    <span>{tk.customerName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{tk.category}</span>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span
                    className={`text-xs font-medium capitalize ${
                      tk.status === 'selesai'
                        ? 'text-emerald-700'
                        : tk.status === 'diproses'
                        ? 'text-amber-700'
                        : 'text-red-700'
                    }`}
                  >
                    {tk.status}
                  </span>
                </div>
              </div>
            ))}
            {tickets.length === 0 && (
              <div className="px-5 py-8 text-center text-sm text-slate-500">
                Tidak ada tiket gangguan.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal Bayar Cepat Jatuh Tempo */}
      {payTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmPay(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-5 space-y-4 shadow-lg"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Pembayaran Tagihan</h3>
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-0.5">
              <div className="text-xs text-slate-500">Pelanggan</div>
              <div className="text-sm font-semibold text-slate-900">{payTarget.fullName}</div>
              <div className="text-[11px] font-mono text-sky-700">
                Saldo Pelanggan: {formatRupiah(payTarget.balance || 0)}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nominal (Rp)
              </label>
              <input
                type="number"
                required
                min={0}
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500/30"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Metode Pembayaran
              </label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="Tunai">Tunai</option>
                <option value="QRIS">QRIS</option>
                <option value="Transfer Bank">Transfer Bank</option>
                <option value="Saldo Pelanggan">
                  Saldo Pelanggan ({formatRupiah(payTarget.balance || 0)})
                </option>
              </select>
            </div>

            {payTarget.phone && payTarget.phone !== '-' && (
              <label className="flex items-center gap-2 text-xs text-slate-700 p-2 bg-emerald-50/70 border border-emerald-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendWaFaktur}
                  onChange={(e) => setSendWaFaktur(e.target.checked)}
                  className="rounded border-emerald-300 text-emerald-600"
                />
                <span>Kirim Faktur Pembayaran + PDF ke WA ({payTarget.phone})</span>
              </label>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={paying}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-lg"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {paying ? 'Memproses...' : 'Bayar'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
