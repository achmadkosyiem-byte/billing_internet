import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  Home,
  KeyRound,
  Laptop,
  MessageSquarePlus,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Users,
  Wallet,
  Wifi,
  X,
} from 'lucide-react';
import type {
  AcsDevice,
  Customer,
  FinancialTransaction,
  PaymentMethod,
  PppoeAccount,
  SupportTicket,
  TicketCategory,
  WaSettings,
} from '../types';
import {
  addWaLog,
  createSupportTicket,
  requestCustomerPortalPinReset,
  settlePendingTransactionFromPortal,
  updateAcsDeviceCommand,
} from '../services/firestoreService';
import { getDefaultWaSettings } from '../services/localStoreService';
import { buildAdminHeaders, parseApiJsonResponse } from '../services/syncOrchestrator';
import {
  formatBytes,
  formatRupiah,
  formatTimestamp,
  formatUptime,
  getBillingPeriodInfo,
} from '../utils/format';
import {
  generatePortalPin,
  sendResetAccountWa,
  sendWaInvoiceWithPdf,
  type WaInvoiceAttachmentData,
} from '../utils/whatsapp';

interface ConnectedWifiHost {
  hostName: string;
  ipAddress: string;
  macAddress: string;
  interfaceType?: string;
}

interface LiveWifiStatus {
  wifiClients: number;
  ssid?: string;
  status?: 'online' | 'los';
  uptimeSeconds?: number;
  hosts: ConnectedWifiHost[];
}

interface CustomerPortalViewProps {
  uid: string;
  isAdmin: boolean;
  impersonating?: boolean;
  onExitImpersonate?: () => void;
  brandName?: string;
  officeAddress?: string;
  whatsappNumber?: string;
  waSettings?: WaSettings;
  customers: Customer[];
  pppoeAccounts?: PppoeAccount[];
  devices: AcsDevice[];
  transactions: FinancialTransaction[];
  tickets: SupportTicket[];
}

export const CustomerPortalView: React.FC<CustomerPortalViewProps> = ({
  uid,
  isAdmin,
  impersonating = false,
  onExitImpersonate,
  brandName = 'IQO MEDIA',
  officeAddress = 'Kantor Operasional RT-RW Net',
  whatsappNumber = '-',
  waSettings,
  customers,
  pppoeAccounts = [],
  devices,
  transactions,
  tickets,
}) => {
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [newSsid, setNewSsid] = useState('');
  const [newWifiPassword, setNewWifiPassword] = useState('');
  const [showWifiPassword, setShowWifiPassword] = useState(false);
  const [showHotspotPass, setShowHotspotPass] = useState(false);
  const [liveWifi, setLiveWifi] = useState<LiveWifiStatus | null>(null);
  const [refreshingWifi, setRefreshingWifi] = useState(false);

  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketCategory, setTicketCategory] = useState<TicketCategory>('Gangguan LOS');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('QRIS');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [printTx, setPrintTx] = useState<FinancialTransaction | null>(null);

  const activeCustomer = useMemo(() => {
    if (customers.length === 0) return null;
    return customers.find((c) => c.id === selectedCustomerId) || customers[0];
  }, [customers, selectedCustomerId]);

  const activeDevice = useMemo(() => {
    if (!activeCustomer) return null;
    return (
      devices.find(
        (d) => d.customerId === activeCustomer.id || d.pppoeUser === activeCustomer.pppoeUser
      ) || null
    );
  }, [devices, activeCustomer]);

  const activePppoe = useMemo(() => {
    if (!activeCustomer) return null;
    return (
      pppoeAccounts.find(
        (p) =>
          p.customerId === activeCustomer.id ||
          (activeCustomer.pppoeUser && p.username === activeCustomer.pppoeUser)
      ) || null
    );
  }, [pppoeAccounts, activeCustomer]);

  const activeContextRef = useRef({ activeCustomer, activeDevice });
  activeContextRef.current = { activeCustomer, activeDevice };
  const wifiRefreshInFlightRef = useRef(false);

  useEffect(() => {
    if (activeDevice) {
      setNewSsid(activeDevice.ssid);
    } else {
      setNewSsid('');
    }
    setNewWifiPassword('');
    setLiveWifi(null);
    // Only reset inputs when switching to a different device/customer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDevice?.id]);

  const refreshLiveWifiStatus = useCallback(async (silent = false) => {
    const { activeCustomer: cust, activeDevice: dev } = activeContextRef.current;
    if (!cust || !dev || wifiRefreshInFlightRef.current) return;
    wifiRefreshInFlightRef.current = true;
    if (!silent) setNotice(null);
    setRefreshingWifi(true);
    try {
      const headers = await buildAdminHeaders();
      const params = new URLSearchParams({
        deviceId: dev.id,
        customerId: cust.id,
      });
      if (dev.genieAcsId) {
        params.set('genieAcsId', dev.genieAcsId);
      }
      const resp = await fetch(`/api/portal/device-status?${params.toString()}`, {
        method: 'GET',
        headers,
      });
      const json = await parseApiJsonResponse<{
        ok?: boolean;
        source?: 'genieacs' | 'local';
        liveStatus?: LiveWifiStatus | null;
        message?: string;
        error?: string;
      }>(resp);
      if (!resp.ok || !json.ok) {
        if (!silent && json.error) {
          setNotice({ ok: false, text: json.error });
        }
        return;
      }
      if (json.liveStatus) {
        setLiveWifi(json.liveStatus);
        if (json.liveStatus.ssid) {
          setNewSsid(json.liveStatus.ssid);
        }
        await updateAcsDeviceCommand(dev.id, 'Sync Klien Wi-Fi Portal', {
          wifiClients: json.liveStatus.wifiClients,
          ...(json.liveStatus.ssid ? { ssid: json.liveStatus.ssid } : {}),
          ...(typeof json.liveStatus.uptimeSeconds === 'number'
            ? { uptimeSeconds: json.liveStatus.uptimeSeconds }
            : {}),
        });
        if (!silent) {
          setNotice({
            ok: true,
            text: `Status live diperbarui: ${json.liveStatus.wifiClients} perangkat terhubung ke Wi-Fi Anda.`,
          });
        }
      } else if (!silent && json.message) {
        setNotice({ ok: true, text: json.message });
      }
    } catch {
      if (!silent) {
        setNotice({ ok: false, text: 'Tidak dapat menyegarkan status Wi-Fi langsung.' });
      }
    } finally {
      wifiRefreshInFlightRef.current = false;
      setRefreshingWifi(false);
    }
  }, []);

  useEffect(() => {
    if (activeDevice?.genieAcsId) {
      void refreshLiveWifiStatus(true);
    }
  }, [activeDevice?.id, activeDevice?.genieAcsId, refreshLiveWifiStatus]);

  const displayedWifiClients = liveWifi?.wifiClients ?? activeDevice?.wifiClients ?? 0;
  const displayedHosts = liveWifi?.hosts || [];

  const billingPeriodUsage = useMemo(() => {
    const periodInfo = getBillingPeriodInfo(activeCustomer?.dueDay || 10);
    const samePeriod = activePppoe?.usagePeriodKey === periodInfo.periodKey;
    const rxBytes = samePeriod ? activePppoe?.periodUsageRxBytes || 0 : 0;
    const txBytes = samePeriod ? activePppoe?.periodUsageTxBytes || 0 : 0;
    return {
      periodLabel: periodInfo.periodLabel,
      rxBytes,
      txBytes,
      totalBytes: rxBytes + txBytes,
    };
  }, [activeCustomer?.dueDay, activePppoe]);

  const customerInvoices = useMemo(() => {
    if (!activeCustomer) return [];
    return transactions.filter(
      (t) => t.customerId === activeCustomer.id && t.type === 'pemasukan'
    );
  }, [transactions, activeCustomer]);

  const customerTickets = useMemo(() => {
    if (!activeCustomer) return [];
    return tickets.filter((tk) => tk.customerId === activeCustomer.id);
  }, [tickets, activeCustomer]);

  const handleSaveWifi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCustomer || !activeDevice) return;
    const cleanSsid = newSsid.trim();
    const cleanPass = newWifiPassword;

    if (!cleanSsid && !cleanPass) {
      setNotice({ ok: false, text: 'Masukkan nama Wi-Fi (SSID) atau sandi Wi-Fi baru.' });
      return;
    }
    if (cleanSsid.length > 64) {
      setNotice({ ok: false, text: 'Nama Wi-Fi (SSID) maksimal 64 karakter.' });
      return;
    }
    if (cleanPass && (cleanPass.length < 8 || cleanPass.length > 63)) {
      setNotice({ ok: false, text: 'Sandi Wi-Fi harus terdiri dari 8 sampai 63 karakter.' });
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      const headers = await buildAdminHeaders();
      const resp = await fetch('/api/portal/wifi', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          deviceId: activeDevice.id,
          genieAcsId: activeDevice.genieAcsId || undefined,
          customerId: activeCustomer.id,
          ssid: cleanSsid || undefined,
          wifiPassword: cleanPass || undefined,
        }),
      });
      const json = await parseApiJsonResponse<{
        ok?: boolean;
        genieAcsSynced?: boolean;
        message?: string;
        error?: string;
      }>(resp);

      if (!resp.ok || !json.ok) {
        setNotice({
          ok: false,
          text: json.error || 'Gagal memperbarui pengaturan Wi-Fi router.',
        });
        return;
      }

      await updateAcsDeviceCommand(
        activeDevice.id,
        cleanPass
          ? `Portal: Ubah SSID "${cleanSsid || activeDevice.ssid}" & Sandi Wi-Fi`
          : `Portal: Ubah SSID -> ${cleanSsid}`,
        cleanSsid ? { ssid: cleanSsid } : {}
      );

      setNewWifiPassword('');
      setNotice({
        ok: true,
        text:
          json.message ||
          `Pengaturan Wi-Fi${cleanSsid ? ` (${cleanSsid})` : ''}${
            cleanPass ? ' dan sandi Wi-Fi baru' : ''
          } berhasil disimpan.`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRestartRouter = async () => {
    if (!activeDevice) return;
    setBusy(true);
    setNotice(null);
    try {
      await updateAcsDeviceCommand(activeDevice.id, 'Restart Mandiri dari Portal', {
        uptimeSeconds: 5,
      });
      setNotice({
        ok: true,
        text: 'Perintah restart router telah dikirim. Koneksi kembali normal dalam 1-2 menit.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePayInvoice = async (tx: FinancialTransaction) => {
    if (
      payMethod === 'Saldo Pelanggan' &&
      activeCustomer &&
      (activeCustomer.balance || 0) < tx.amount
    ) {
      setNotice({
        ok: false,
        text: `Saldo Anda (${formatRupiah(activeCustomer.balance || 0)}) tidak mencukupi untuk membayar ${formatRupiah(tx.amount)}.`,
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await settlePendingTransactionFromPortal(tx.id, tx.customerId, payMethod);
      let waNote = '';
      if (activeCustomer?.phone && activeCustomer.phone !== '-') {
        const nextBalance =
          payMethod === 'Saldo Pelanggan'
            ? Math.max(0, (activeCustomer.balance || 0) - tx.amount)
            : activeCustomer.balance || 0;
        const periodLabel = new Intl.DateTimeFormat('id-ID', {
          month: 'long',
          year: 'numeric',
        }).format(new Date());
        const invData: WaInvoiceAttachmentData = {
          invoiceNumber: tx.invoiceNumber,
          brandName,
          officeAddress,
          whatsappNumber,
          customerName: activeCustomer.fullName,
          customerCode: activeCustomer.customerCode,
          customerPhone: activeCustomer.phone,
          customerAddress: `${activeCustomer.address}${activeCustomer.rtRw ? ` (${activeCustomer.rtRw})` : ''}`,
          packageName: activeCustomer.packageName,
          description: tx.description,
          amount: tx.amount,
          paymentMethod: payMethod,
          periodLabel,
          cashierName: 'Portal Pelanggan',
          remainingBalance: nextBalance,
          statusLabel: 'LUNAS',
        };
        const tpl = waSettings?.tplPembayaran || getDefaultWaSettings().tplPembayaran;
        const waRes = await sendWaInvoiceWithPdf({
          phone: activeCustomer.phone,
          template: tpl,
          invoiceData: invData,
        });
        await addWaLog(uid, {
          recipient: waRes.recipient || activeCustomer.phone,
          templateType: 'faktur-pembayaran',
          message: waRes.message,
          channel: waRes.ok ? 'baileys-bot' : 'wa-web',
          status: waRes.ok ? 'terkirim' : 'gagal',
          detail: `Portal ${tx.invoiceNumber}${waRes.withPdf ? ' (+PDF)' : ''}`,
        }).catch(() => {});
        if (waRes.ok) {
          waNote = ' Faktur pembayaran telah dikirim ke WhatsApp Anda.';
        }
      }
      setNotice({
        ok: true,
        text: `Invoice ${tx.invoiceNumber} berhasil dibayar via ${payMethod}.${waNote} Struk siap dicetak.`,
      });
      setPrintTx({ ...tx, status: 'lunas', paymentMethod: payMethod });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal memproses pembayaran invoice.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCustomer || !ticketSubject.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await createSupportTicket({
        uid,
        customer: activeCustomer,
        subject: ticketSubject.trim(),
        category: ticketCategory,
        priority: ticketCategory === 'Gangguan LOS' ? 'tinggi' : 'normal',
      });
      setTicketSubject('');
      setNotice({ ok: true, text: 'Laporan bantuan Anda telah dikirim ke tim NOC.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRequestPortalReset = async () => {
    if (!activeCustomer) return;
    setBusy(true);
    setNotice(null);
    try {
      const nextPin = generatePortalPin();
      const res = await requestCustomerPortalPinReset(activeCustomer, nextPin);
      let waText = 'Password portal baru sudah dibuat.';
      if (activeCustomer.phone && activeCustomer.phone !== '-') {
        const defaultWa = getDefaultWaSettings();
        const waRes = await sendResetAccountWa({
          phone: activeCustomer.phone,
          template: waSettings?.tplResetAkun || defaultWa.tplResetAkun || '',
          customerName: activeCustomer.fullName,
          customerCode: activeCustomer.customerCode,
          portalPin: res.portalPin,
          pppoePassword: activePppoe?.password || activeCustomer.hotspotPassword || '-',
          packageName: activeCustomer.packageName,
          brandName,
        });
        await addWaLog(uid, {
          recipient: waRes.recipient || activeCustomer.phone,
          templateType: 'reset-akun',
          message: waRes.message,
          channel: waRes.ok ? 'baileys-bot' : 'wa-web',
          status: waRes.ok ? 'terkirim' : 'gagal',
          detail: waRes.ok
            ? `Reset akun portal ${activeCustomer.customerCode}`
            : waRes.error || 'Bot WA belum terhubung',
        }).catch(() => {});
        waText = waRes.ok
          ? `ID Pelanggan (${activeCustomer.customerCode}) & password portal baru telah dikirim ke WhatsApp Anda.`
          : `Password portal baru (${res.portalPin}) disimpan. Bot WA belum terhubung, silakan catat PIN baru Anda atau hubungi admin.`;
      } else {
        waText = `Password portal baru (${res.portalPin}) disimpan untuk ID ${activeCustomer.customerCode}.`;
      }
      setNotice({ ok: true, text: waText });
    } catch {
      setNotice({ ok: false, text: 'Gagal mereset password portal. Coba lagi nanti.' });
    } finally {
      setBusy(false);
    }
  };

  if (!activeCustomer) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
        <h3 className="text-base font-semibold text-slate-900">Belum Ada Akun Pelanggan Terhubung</h3>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          {isAdmin
            ? 'Data pelanggan tidak ditemukan untuk sesi impersonasi ini.'
            : 'Akun Anda belum ditautkan ke ID pelanggan RT-RW Net. Hubungi admin atau kasir setempat.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Customer Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-mono font-semibold text-sky-700">{activeCustomer.customerCode}</span>
            <span>·</span>
            <span>{activeCustomer.rtRw}</span>
            {activeCustomer.mikrotikRouterName && (
              <>
                <span>·</span>
                <span className="font-mono text-indigo-700">
                  Router {activeCustomer.mikrotikRouterName}
                </span>
              </>
            )}
          </div>
          <h2 className="text-lg font-semibold text-slate-900 mt-0.5">
            Selamat Datang, {activeCustomer.fullName}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {activeCustomer.address} · Paket {activeCustomer.packageName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {impersonating && onExitImpersonate && (
            <button
              type="button"
              onClick={onExitImpersonate}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Kembali ke Admin
            </button>
          )}
          {isAdmin && !impersonating && customers.length > 1 && (
            <select
              value={activeCustomer.id}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="px-3 py-2 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  Pratinjau: {c.fullName} ({c.customerCode})
                </option>
              ))}
            </select>
          )}
          <div className="px-3 py-2 bg-sky-50 border border-sky-200 rounded-lg text-xs flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            <span>
              Saldo:{' '}
              <strong className="font-mono text-sky-900 tabular-nums">
                {formatRupiah(activeCustomer.balance || 0)}
              </strong>
              {(activeCustomer.autoRenewFromBalance ?? true) && (
                <span className="ml-1.5 text-[10px] font-semibold text-emerald-700">
                  · Auto-Perpanjang Aktif
                </span>
              )}
            </span>
          </div>
          <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs">
            Status Koneksi:{' '}
            <span
              className={`font-semibold uppercase ${
                activePppoe?.status === 'isolir' || activeCustomer.billingStatus === 'isolir'
                  ? 'text-red-700'
                  : activePppoe?.status === 'aktif' || activeCustomer.serviceType === 'hotspot_rumahan'
                  ? 'text-emerald-700'
                  : 'text-slate-600'
              }`}
            >
              {activePppoe?.status === 'isolir' || activeCustomer.billingStatus === 'isolir'
                ? 'Terisolir'
                : activeCustomer.serviceType === 'hotspot_rumahan'
                ? 'Hotspot Rumahan Aktif'
                : activePppoe?.status === 'aktif'
                ? 'Aktif (Online)'
                : 'Offline'}
            </span>
          </div>
          <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs">
            Status Tagihan:{' '}
            <span
              className={`font-semibold uppercase ${
                activeCustomer.billingStatus === 'lunas'
                  ? 'text-emerald-700'
                  : activeCustomer.billingStatus === 'belum_bayar'
                  ? 'text-amber-700'
                  : 'text-red-700'
              }`}
            >
              {activeCustomer.billingStatus.replace('_', ' ')}
            </span>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRequestPortalReset()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Reset Password Portal &amp; Kirim WA
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 border text-xs rounded-lg flex items-center justify-between gap-2 ${
            notice.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="opacity-60 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Wi-Fi & Connected Devices Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Router &amp; Wi-Fi Rumah</h3>
              <p className="text-xs text-slate-500">
                {activeDevice
                  ? `${activeDevice.manufacturer} ${activeDevice.model} · Uptime ${formatUptime(
                      liveWifi?.uptimeSeconds ?? activeDevice.uptimeSeconds
                    )}`
                  : 'Belum ada perangkat ONT tertaut'}
              </p>
            </div>
            {activeDevice && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={refreshingWifi}
                  onClick={() => void refreshLiveWifiStatus(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3 h-3 ${refreshingWifi ? 'animate-spin' : ''}`} />
                  Refresh Live
                </button>
                <span
                  className={`text-xs font-semibold uppercase ${
                    (liveWifi?.status || activeDevice.status) === 'online'
                      ? 'text-emerald-700'
                      : 'text-red-700'
                  }`}
                >
                  {liveWifi?.status || activeDevice.status}
                </span>
              </div>
            )}
          </div>

          {activeDevice ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-sky-50 border border-sky-100 rounded-lg">
                  <div className="text-sky-800 flex items-center gap-1 font-medium">
                    <Users className="w-3.5 h-3.5 text-sky-600" />
                    Perangkat Wi-Fi
                  </div>
                  <div className="text-base font-mono font-bold text-sky-950 mt-0.5 tabular-nums">
                    {displayedWifiClients} terhubung
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg">
                  <div className="text-slate-500">Sinyal Optik</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {activeDevice.rxPowerDbm.toFixed(1)} dBm
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg">
                  <div className="text-slate-500">Iuran / Bulan</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {formatRupiah(activeCustomer.monthlyFee)}
                  </div>
                </div>
                <div className="p-3 bg-indigo-50 border border-indigo-100 rounded-lg">
                  <div className="text-indigo-800 font-medium">Pemakaian 1 Periode</div>
                  <div className="font-mono font-bold text-indigo-950 mt-0.5 tabular-nums">
                    {formatBytes(billingPeriodUsage.totalBytes)}
                  </div>
                  <div className="text-[10px] font-mono text-indigo-700 mt-0.5 tabular-nums">
                    ↓ {formatBytes(billingPeriodUsage.rxBytes)} · ↑ {formatBytes(billingPeriodUsage.txBytes)}
                  </div>
                  <div className="text-[10px] text-indigo-600 mt-0.5">
                    {billingPeriodUsage.periodLabel}
                  </div>
                </div>
              </div>

              {displayedHosts.length > 0 && (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-700 flex items-center gap-1.5">
                    <Laptop className="w-3.5 h-3.5 text-sky-600" />
                    Daftar Perangkat Terhubung ({displayedHosts.length})
                  </div>
                  <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto text-xs">
                    {displayedHosts.map((h, i) => (
                      <div key={`${h.macAddress}_${i}`} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800 truncate">{h.hostName}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {h.macAddress || '-'}
                          </div>
                        </div>
                        <div className="text-right font-mono text-[11px] text-slate-600 shrink-0">
                          <div>{h.ipAddress || '-'}</div>
                          {h.interfaceType && <div className="text-slate-400">{h.interfaceType}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <form onSubmit={(e) => void handleSaveWifi(e)} className="space-y-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nama Wi-Fi (SSID)
                  </label>
                  <div className="relative">
                    <Wifi className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={newSsid}
                      onChange={(e) => setNewSsid(e.target.value)}
                      maxLength={64}
                      placeholder="Masukkan nama Wi-Fi"
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Sandi Wi-Fi Baru (Minimal 8 karakter)
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showWifiPassword ? 'text' : 'password'}
                      value={newWifiPassword}
                      onChange={(e) => setNewWifiPassword(e.target.value)}
                      maxLength={63}
                      placeholder="Kosongkan jika hanya mengganti nama SSID"
                      className="w-full pl-9 pr-10 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                    />
                    <button
                      type="button"
                      onClick={() => setShowWifiPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      aria-label="Tampilkan sandi Wi-Fi"
                    >
                      {showWifiPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Perubahan dikirim langsung ke modem/ONT melalui ACS TR-069.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Simpan Nama &amp; Sandi Wi-Fi
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRestartRouter()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restart Router Mandiri
                  </button>
                </div>
              </form>
            </>
          ) : (
            <div className="space-y-3 py-2">
              {activeCustomer.serviceType === 'hotspot_rumahan' && (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg space-y-2 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-amber-900">
                    <Home className="w-4 h-4 text-amber-700" />
                    Akun Wi-Fi Hotspot Rumahan
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <div className="text-[11px] text-amber-700">Username Login</div>
                      <div className="font-mono font-bold text-amber-950">
                        {activeCustomer.hotspotUsername || activeCustomer.pppoeUser || '-'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-amber-700">Password Wi-Fi Hotspot</div>
                      <div className="flex items-center gap-2 font-mono font-bold text-amber-950">
                        <span>
                          {showHotspotPass
                            ? activeCustomer.hotspotPassword || activeCustomer.hotspotUsername || '-'
                            : '••••••••'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowHotspotPass((prev) => !prev)}
                          className="text-amber-700 hover:text-amber-950"
                          aria-label="Tampilkan password hotspot"
                        >
                          {showHotspotPass ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-amber-700">Profil Paket</div>
                      <div className="font-medium text-amber-950">
                        {activeCustomer.hotspotProfileName || activeCustomer.packageName}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-amber-700">Jatuh Tempo Bulanan</div>
                      <div className="font-mono text-amber-950">Tanggal {activeCustomer.dueDay}</div>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 bg-slate-50 rounded-lg">
                  <div className="text-slate-500">Iuran / Bulan</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {formatRupiah(activeCustomer.monthlyFee)}
                  </div>
                </div>
                <div className="p-3 bg-indigo-50 border border-indigo-100 rounded-lg">
                  <div className="text-indigo-800 font-medium">Pemakaian 1 Periode</div>
                  <div className="font-mono font-bold text-indigo-950 mt-0.5 tabular-nums">
                    {formatBytes(billingPeriodUsage.totalBytes)}
                  </div>
                  <div className="text-[10px] font-mono text-indigo-700 mt-0.5 tabular-nums">
                    ↓ {formatBytes(billingPeriodUsage.rxBytes)} · ↑ {formatBytes(billingPeriodUsage.txBytes)}
                  </div>
                  <div className="text-[10px] text-indigo-600 mt-0.5">
                    {billingPeriodUsage.periodLabel}
                  </div>
                </div>
              </div>
              {activeCustomer.serviceType !== 'hotspot_rumahan' && (
                <p className="text-xs text-slate-500">Perangkat ONT belum terpasang.</p>
              )}
            </div>
          )}
        </div>

        {/* Billing & Self-Payment Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Tagihan &amp; Pembayaran</h3>
              <p className="text-xs text-slate-500">Jatuh tempo setiap tanggal {activeCustomer.dueDay}</p>
            </div>
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-700"
            >
              <option value="QRIS">Bayar via QRIS</option>
              <option value="Transfer Bank">Transfer Bank</option>
              <option value="Tunai">Tunai</option>
              <option value="Saldo Pelanggan">
                Saldo ({formatRupiah(activeCustomer.balance || 0)})
              </option>
            </select>
          </div>

          <div className="divide-y divide-slate-100">
            {customerInvoices.map((inv) => (
              <div key={inv.id} className="py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 truncate">
                    {inv.description}
                  </div>
                  <div className="text-xs text-slate-500 font-mono mt-0.5">
                    {inv.invoiceNumber} · {formatTimestamp(inv.createdAt)}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right">
                    <div className="text-sm font-mono font-semibold text-slate-900 tabular-nums">
                      {formatRupiah(inv.amount)}
                    </div>
                    <div
                      className={`text-xs font-medium uppercase ${
                        inv.status === 'lunas' ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {inv.status}
                    </div>
                  </div>
                  {inv.status === 'pending' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handlePayInvoice(inv)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      Bayar
                    </button>
                  ) : inv.status === 'lunas' ? (
                    <button
                      type="button"
                      onClick={() => setPrintTx(inv)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100 whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Cetak Struk
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
            {customerInvoices.length === 0 && (
              <div className="py-6 text-center text-sm text-slate-500">
                Belum ada riwayat tagihan untuk pelanggan ini.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Support Tickets */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900">Lapor Gangguan &amp; Tiket Bantuan</h3>
        <form onSubmit={(e) => void handleCreateTicket(e)} className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <select
            value={ticketCategory}
            onChange={(e) => setTicketCategory(e.target.value as TicketCategory)}
            className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
          >
            <option value="Gangguan LOS">Gangguan LOS / Putus</option>
            <option value="Lambat">Koneksi Lambat</option>
            <option value="Ganti Password WiFi">Ganti Password WiFi</option>
            <option value="Reset Akun">Minta Reset Akun Portal</option>
            <option value="Tagihan">Konfirmasi Tagihan</option>
          </select>
          <input
            type="text"
            required
            value={ticketSubject}
            onChange={(e) => setTicketSubject(e.target.value)}
            maxLength={160}
            placeholder="Jelaskan kendala atau permintaan Anda..."
            className="md:col-span-2 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
          >
            <MessageSquarePlus className="w-4 h-4" />
            Kirim Laporan
          </button>
        </form>

        <div className="divide-y divide-slate-100 pt-2">
          {customerTickets.map((tk) => (
            <div key={tk.id} className="py-3 flex items-center justify-between gap-4 text-sm">
              <div>
                <div className="font-medium text-slate-900">{tk.subject}</div>
                <div className="text-xs text-slate-500">
                  {tk.category} · Prioritas {tk.priority} · {formatTimestamp(tk.createdAt)}
                </div>
              </div>
              <span
                className={`text-xs font-semibold uppercase ${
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
          ))}
        </div>
      </div>

      {/* Customer Self-Print Payment Receipt Modal */}
      {printTx && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between print:hidden">
              <h3 className="text-base font-semibold text-slate-900">
                Struk Pembayaran Pelanggan
              </h3>
              <button
                type="button"
                onClick={() => setPrintTx(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 font-mono text-xs text-slate-800 bg-slate-50 p-5 rounded-lg border border-slate-200">
              <div className="text-center border-b border-dashed border-slate-300 pb-3">
                <div className="font-bold text-sm text-slate-900 uppercase">
                  {brandName} RT-RW NET
                </div>
                <div className="text-slate-500">Bukti Pembayaran Resmi Pelanggan</div>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">No. Invoice</span>
                <span className="font-semibold">{printTx.invoiceNumber}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Tanggal</span>
                <span>{formatTimestamp(printTx.createdAt)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">ID Pelanggan</span>
                <span>{activeCustomer.customerCode}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Nama</span>
                <span className="text-right">{activeCustomer.fullName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Paket</span>
                <span className="text-right">{activeCustomer.packageName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Keterangan</span>
                <span className="text-right">{printTx.category}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Metode Bayar</span>
                <span>{printTx.paymentMethod}</span>
              </div>
              <div className="flex justify-between border-t border-dashed border-slate-300 pt-2.5 text-sm font-bold text-slate-900">
                <span>TOTAL LUNAS</span>
                <span className="tabular-nums">{formatRupiah(printTx.amount)}</span>
              </div>
              <div className="flex items-center justify-center gap-1.5 text-emerald-700 pt-2">
                <CheckCircle2 className="w-4 h-4" />
                <span>PEMBAYARAN SAH · STATUS LUNAS</span>
              </div>
            </div>

            <div className="flex justify-end gap-2 print:hidden">
              <button
                type="button"
                onClick={() => setPrintTx(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Cetak / Simpan PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
