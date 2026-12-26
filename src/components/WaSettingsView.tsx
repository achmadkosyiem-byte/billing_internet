import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  MessageSquare,
  Power,
  QrCode,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { addWaLog, updateWaSettings } from '../services/firestoreService';
import { getDefaultWaSettings } from '../services/localStoreService';
import { subscribeRealtimeEvent } from '../services/realtimeClient';
import { buildAdminHeaders } from '../services/syncOrchestrator';
import type { WaMessageLog, WaSettings, WaTemplateKey } from '../types';
import { formatTimestamp } from '../utils/format';
import {
  buildWaWebUrl,
  getPortalLoginUrl,
  renderWaTemplate,
  sendViaWaBot,
  type WaAntiSpamConfig,
  type WaAntiSpamStats,
  type WaApiStatus,
} from '../utils/whatsapp';

interface WaSettingsViewProps {
  uid: string;
  brandName: string;
  waSettings: WaSettings;
  waLogs: WaMessageLog[];
}

const TEMPLATE_LABELS: { key: WaTemplateKey; field: keyof WaSettings; label: string; hint: string }[] = [
  {
    key: 'pelanggan_baru',
    field: 'tplPelangganBaru',
    label: 'Sambutan Pelanggan Baru (ID & Password Portal)',
    hint: 'Variabel: {{nama}}, {{kode_pelanggan}}, {{password_portal}}, {{password_pppoe}}, {{paket}}, {{url_portal}}, {{brand}}',
  },
  {
    key: 'reset_akun',
    field: 'tplResetAkun',
    label: 'Reset Akun & Password Portal Pelanggan',
    hint: 'Variabel: {{nama}}, {{kode_pelanggan}}, {{password_portal}}, {{password_pppoe}}, {{url_portal}}, {{brand}}',
  },
  {
    key: 'topup_saldo',
    field: 'tplTopUpSaldo',
    label: 'Isi Ulang Saldo Berhasil (Top-Up Saldo)',
    hint: 'Variabel: {{nama}}, {{kode_pelanggan}}, {{nominal}}, {{sisa_saldo}}, {{metode}}, {{invoice}}, {{faktur}}, {{brand}}',
  },
  {
    key: 'gangguan',
    field: 'tplGangguan',
    label: 'Pemberitahuan Gangguan Jaringan',
    hint: 'Variabel: {{nama}}, {{area}}, {{kendala}}, {{brand}}',
  },
  {
    key: 'voucher',
    field: 'tplVoucher',
    label: 'Pembelian & Pengiriman Voucher Hotspot',
    hint: 'Variabel: {{kode_voucher}}, {{profil}}, {{durasi}}, {{kecepatan}}, {{harga}}, {{brand}}',
  },
  {
    key: 'invoice',
    field: 'tplInvoice',
    label: 'Pengingat Tagihan & Invoice Bulanan',
    hint: 'Variabel: {{nama}}, {{kode_pelanggan}}, {{paket}}, {{tagihan}}, {{invoice}}, {{jatuh_tempo}}, {{brand}}',
  },
  {
    key: 'pembayaran',
    field: 'tplPembayaran',
    label: 'Konfirmasi Pembayaran & Faktur Lunas',
    hint: 'Variabel: {{nama}}, {{invoice}}, {{tagihan}}, {{metode}}, {{faktur}}, {{brand}}',
  },
  {
    key: 'perpanjangan',
    field: 'tplPerpanjangan',
    label: 'Perpanjangan Otomatis Saldo Pelanggan',
    hint: 'Variabel: {{nama}}, {{kode_pelanggan}}, {{paket}}, {{tagihan}}, {{sisa_saldo}}, {{periode}}, {{invoice}}, {{faktur}}, {{brand}}',
  },
  {
    key: 'isolir',
    field: 'tplIsolir',
    label: 'Peringatan Isolir / Tunggakan',
    hint: 'Variabel: {{nama}}, {{kode_pelanggan}}, {{tagihan}}, {{brand}}',
  },
];

export const WaSettingsView: React.FC<WaSettingsViewProps> = ({
  uid,
  brandName,
  waSettings,
  waLogs,
}) => {
  const [waBot, setWaBot] = useState<WaApiStatus>({
    status: 'disconnected',
    qrDataUrl: null,
    phoneNumber: null,
    pushName: null,
    lastError: null,
    updatedAt: '',
  });
  const [connecting, setConnecting] = useState(false);

  // Template draft state
  const [draft, setDraft] = useState<WaSettings>(waSettings);
  const [isDirtyDraft, setIsDirtyDraft] = useState(false);
  const [savingTpl, setSavingTpl] = useState(false);
  const [tplNotice, setTplNotice] = useState<string | null>(null);
  const waSettingsRef = useRef(waSettings);
  waSettingsRef.current = waSettings;

  // Test WA state
  const [testPhone, setTestPhone] = useState('0812-8841-2201');
  const [testTemplateKey, setTestTemplateKey] = useState<WaTemplateKey>('invoice');
  const [testMessage, setTestMessage] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    fallbackUrl?: string;
  } | null>(null);

  // Anti-spam / anti-banned state
  const [antiSpamCfg, setAntiSpamCfg] = useState<WaAntiSpamConfig>({
    enabled: true,
    minDelaySec: 5,
    maxDelaySec: 12,
    batchSize: 20,
    batchCooldownSec: 60,
    dailyLimit: 150,
    typingSimulation: true,
    dedupWindowMinutes: 5,
  });
  const [antiSpamStats, setAntiSpamStats] = useState<WaAntiSpamStats>({
    dateKey: '',
    sentToday: 0,
    batchCount: 0,
    dedupBlockedToday: 0,
    limitBlockedToday: 0,
    lastSentAt: null,
    lastError: null,
    queueLength: 0,
    processing: false,
    nextAllowedSendAt: null,
    cooldownActive: false,
    waitSecondsRemaining: 0,
  });
  const [antiSpamDirty, setAntiSpamDirty] = useState(false);
  const [savingAntiSpam, setSavingAntiSpam] = useState(false);
  const [clearingQueue, setClearingQueue] = useState(false);
  const [antiSpamNotice, setAntiSpamNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [waitCountdown, setWaitCountdown] = useState(0);

  useEffect(() => {
    if (!isDirtyDraft) {
      setDraft(waSettings);
    }
  }, [waSettings, isDirtyDraft]);

  const applyWaStatus = useCallback(
    (data: WaApiStatus) => {
      setWaBot(data);
      const currentSettings = waSettingsRef.current;
      if (data.status === 'connected' && data.phoneNumber && data.phoneNumber !== currentSettings.botNumber) {
        void updateWaSettings(uid, {
          ...currentSettings,
          botNumber: data.phoneNumber,
        });
      }
    },
    [uid]
  );

  const fetchWaStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/wa/status');
      if (res.ok) {
        const data = (await res.json()) as WaApiStatus;
        applyWaStatus(data);
      }
    } catch {
      // Ignore network errors during initial status check
    }
  }, [applyWaStatus]);

  const applyAntiSpamPayload = useCallback(
    (payload: { config?: WaAntiSpamConfig; stats?: WaAntiSpamStats }, syncConfig = true) => {
      if (payload.config && syncConfig) {
        setAntiSpamCfg(payload.config);
      }
      if (payload.stats) {
        setAntiSpamStats(payload.stats);
        setWaitCountdown(payload.stats.waitSecondsRemaining || 0);
      }
    },
    []
  );

  const fetchAntiSpamStatus = useCallback(
    async (syncConfig = true) => {
      try {
        const res = await fetch('/api/wa/antispam');
        if (res.ok) {
          const data = (await res.json()) as {
            ok?: boolean;
            config?: WaAntiSpamConfig;
            stats?: WaAntiSpamStats;
          };
          applyAntiSpamPayload(data, syncConfig && !antiSpamDirty);
        }
      } catch {
        // Ignore network errors during initial status check
      }
    },
    [antiSpamDirty, applyAntiSpamPayload]
  );

  useEffect(() => {
    void fetchWaStatus();
    void fetchAntiSpamStatus(true);
    const unsubStatus = subscribeRealtimeEvent<{ waState?: WaApiStatus }>('wa:status', (payload) => {
      if (payload?.waState) {
        applyWaStatus(payload.waState);
      }
    });
    const unsubQueue = subscribeRealtimeEvent<{
      config?: WaAntiSpamConfig;
      stats?: WaAntiSpamStats;
    }>('wa:queue', (payload) => {
      if (payload?.stats || payload?.config) {
        applyAntiSpamPayload(payload, !antiSpamDirty);
      }
    });
    return () => {
      unsubStatus();
      unsubQueue();
    };
  }, [antiSpamDirty, applyAntiSpamPayload, applyWaStatus, fetchAntiSpamStatus, fetchWaStatus]);

  // Smooth local countdown when waiting between sends or in batch cooldown
  const isWaitingQueue = waitCountdown > 0;
  useEffect(() => {
    if (!isWaitingQueue) return;
    const timer = window.setInterval(() => {
      setWaitCountdown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isWaitingQueue]);

  // Fallback poll while pairing in case WS reconnects
  useEffect(() => {
    if (waBot.status !== 'connecting' && waBot.status !== 'qr') return;
    const timer = window.setInterval(() => {
      void fetchWaStatus();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [waBot.status, fetchWaStatus]);

  // Populate test message preview when selecting a template
  useEffect(() => {
    const defaultWa = getDefaultWaSettings();
    const templateMap: Record<WaTemplateKey, string> = {
      pelanggan_baru: draft.tplPelangganBaru || defaultWa.tplPelangganBaru || '',
      reset_akun: draft.tplResetAkun || defaultWa.tplResetAkun || '',
      topup_saldo: draft.tplTopUpSaldo || defaultWa.tplTopUpSaldo || '',
      gangguan: draft.tplGangguan || defaultWa.tplGangguan,
      voucher: draft.tplVoucher || defaultWa.tplVoucher,
      invoice: draft.tplInvoice || defaultWa.tplInvoice,
      pembayaran: draft.tplPembayaran || defaultWa.tplPembayaran,
      perpanjangan: draft.tplPerpanjangan || defaultWa.tplPerpanjangan || '',
      isolir: draft.tplIsolir || defaultWa.tplIsolir,
    };
    const rawTpl = templateMap[testTemplateKey] || '';

    const sampleFaktur = [
      `*FAKTUR PEMBAYARAN — ${brandName.toUpperCase()}*`,
      'No. Faktur   : INV-2612-1001',
      'Pelanggan    : Budi Santoso (PLG-1001)',
      `Paket        : ${testTemplateKey === 'topup_saldo' ? 'Top-up Saldo Pelanggan' : 'Keluarga Lancar 50 Mbps'}`,
      `Total Bayar  : *${testTemplateKey === 'topup_saldo' ? 'Rp 100.000' : 'Rp 245.000'}*`,
      'Status       : *LUNAS*',
    ].join('\n');

    setTestMessage(
      renderWaTemplate(rawTpl, {
        nama: 'Budi Santoso',
        kode_pelanggan: 'PLG-1001',
        password_portal: '482910',
        password_pppoe: 'iqomedia123',
        url_portal: getPortalLoginUrl() || 'https://portal.iqomedia.id',
        paket: 'Keluarga Lancar 50 Mbps',
        tagihan: 'Rp 245.000',
        nominal: 'Rp 100.000',
        sisa_saldo: testTemplateKey === 'topup_saldo' ? 'Rp 155.000' : 'Rp 55.000',
        periode: 'Desember 2026',
        invoice: 'INV-2612-1001',
        jatuh_tempo: '10',
        metode: testTemplateKey === 'perpanjangan' ? 'Saldo Pelanggan' : 'QRIS',
        area: 'RT 01 / RW 05',
        kendala: 'Perbaikan kabel fiber feeder',
        kode_voucher: 'IQO-1H-7714',
        profil: 'Harian 24 Jam',
        durasi: '24 Jam',
        kecepatan: '10M/10M',
        harga: 'Rp 7.000',
        faktur: sampleFaktur,
        brand: brandName,
      })
    );
  }, [testTemplateKey, draft, brandName]);

  const handleConnectQr = async () => {
    setConnecting(true);
    try {
      const res = await fetch('/api/wa/connect', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as WaApiStatus;
        setWaBot(data);
      }
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setConnecting(true);
    try {
      const res = await fetch('/api/wa/disconnect', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as WaApiStatus;
        setWaBot(data);
        await updateWaSettings(uid, { ...draft, botNumber: 'Belum terhubung' });
      }
    } finally {
      setConnecting(false);
    }
  };

  const handleSaveTemplates = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTpl(true);
    setTplNotice(null);
    try {
      const defaultWa = getDefaultWaSettings();
      await updateWaSettings(uid, {
        botNumber: waBot.phoneNumber || draft.botNumber,
        autoSendInvoice: draft.autoSendInvoice,
        reminderDaysBeforeDue: Math.max(
          0,
          Math.min(30, Math.round(draft.reminderDaysBeforeDue ?? 3))
        ),
        autoSendVoucher: draft.autoSendVoucher,
        autoSendOutage: draft.autoSendOutage,
        tplGangguan: draft.tplGangguan,
        tplVoucher: draft.tplVoucher,
        tplInvoice: draft.tplInvoice,
        tplPembayaran: draft.tplPembayaran,
        tplPerpanjangan: draft.tplPerpanjangan || defaultWa.tplPerpanjangan || '',
        tplPelangganBaru: draft.tplPelangganBaru || defaultWa.tplPelangganBaru || '',
        tplResetAkun: draft.tplResetAkun || defaultWa.tplResetAkun || '',
        tplTopUpSaldo: draft.tplTopUpSaldo || defaultWa.tplTopUpSaldo || '',
        tplIsolir: draft.tplIsolir,
      });
      setIsDirtyDraft(false);
      setTplNotice('Template dan pengaturan notifikasi WhatsApp berhasil disimpan.');
    } finally {
      setSavingTpl(false);
    }
  };

  const handleSaveAntiSpam = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAntiSpam(true);
    setAntiSpamNotice(null);
    try {
      const headers = await buildAdminHeaders();
      const res = await fetch('/api/wa/antispam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(antiSpamCfg),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        config?: WaAntiSpamConfig;
        stats?: WaAntiSpamStats;
      };
      if (res.ok && data.ok) {
        applyAntiSpamPayload(data, true);
        setAntiSpamDirty(false);
        setAntiSpamNotice({ ok: true, text: 'Pengaturan perlindungan anti-banned & antrian WA berhasil disimpan.' });
      } else {
        setAntiSpamNotice({ ok: false, text: data.error || 'Gagal menyimpan pengaturan anti-banned WA.' });
      }
    } catch {
      setAntiSpamNotice({ ok: false, text: 'Tidak dapat menghubungi server untuk menyimpan pengaturan.' });
    } finally {
      setSavingAntiSpam(false);
    }
  };

  const handleClearQueue = async () => {
    setClearingQueue(true);
    setAntiSpamNotice(null);
    try {
      const headers = await buildAdminHeaders();
      const res = await fetch('/api/wa/antispam/clear', {
        method: 'POST',
        headers: { ...headers },
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        cleared?: number;
        error?: string;
        config?: WaAntiSpamConfig;
        stats?: WaAntiSpamStats;
      };
      if (res.ok && data.ok) {
        applyAntiSpamPayload(data, false);
        setAntiSpamNotice({
          ok: true,
          text: `${data.cleared || 0} pesan menunggu dalam antrian telah dikosongkan.`,
        });
      } else {
        setAntiSpamNotice({ ok: false, text: data.error || 'Gagal mengosongkan antrian.' });
      }
    } catch {
      setAntiSpamNotice({ ok: false, text: 'Tidak dapat menghubungi server untuk mengosongkan antrian.' });
    } finally {
      setClearingQueue(false);
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingTest(true);
    setTestResult(null);
    try {
      const res = await sendViaWaBot(testPhone, testMessage);
      if (res.ok) {
        const queuedInfo = res.queued
          ? ` (Antrian #${res.queuePosition || 1}, estimasi ~${res.estimatedWaitSec || 5} dtk)`
          : '';
        await addWaLog(uid, {
          recipient: res.recipient || testPhone,
          templateType: `Tes (${testTemplateKey})`,
          message: testMessage,
          channel: 'baileys-bot',
          status: 'terkirim',
          detail: res.queued
            ? `Masuk antrian anti-spam WhatsApp Bot${queuedInfo}`
            : 'Pesan tes terkirim via WhatsApp Bot QR',
        });
        setTestResult({
          ok: true,
          message: res.queued
            ? `Pesan uji berhasil masuk antrian aman ke ${res.recipient || testPhone}${queuedInfo}.`
            : `Pesan uji berhasil dikirim ke ${res.recipient || testPhone} melalui WhatsApp Bot.`,
        });
        void fetchAntiSpamStatus(false);
      } else {
        const fallbackUrl = buildWaWebUrl(testPhone, testMessage);
        await addWaLog(uid, {
          recipient: testPhone,
          templateType: `Tes (${testTemplateKey})`,
          message: testMessage,
          channel: 'wa-web',
          status: 'gagal',
          detail: res.error || 'Bot WhatsApp belum terhubung',
        });
        setTestResult({
          ok: false,
          message:
            res.error ||
            'Bot belum tertaut. Anda dapat scan QR terlebih dahulu atau kirim langsung via WhatsApp Web.',
          fallbackUrl,
        });
      }
    } finally {
      setSendingTest(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* WhatsApp Web QR Pairing Panel */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <QrCode className="w-5 h-5 text-sky-600" />
              <h2 className="text-base font-semibold text-slate-900">
                WhatsApp Bot (Scan QR)
              </h2>
            </div>
            <span
              className={`text-xs font-semibold ${
                waBot.status === 'connected'
                  ? 'text-emerald-700'
                  : waBot.status === 'qr' || waBot.status === 'connecting'
                    ? 'text-amber-700'
                    : 'text-slate-500'
              }`}
            >
              {waBot.status === 'connected'
                ? 'Terhubung'
                : waBot.status === 'qr'
                  ? 'Siap Scan QR'
                  : waBot.status === 'connecting'
                    ? 'Menghubungkan...'
                    : 'Terputus'}
            </span>
          </div>

          {waBot.status === 'connected' ? (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-3">
              <div className="flex items-center gap-2.5 text-emerald-900">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <div>
                  <div className="text-sm font-semibold">Bot WhatsApp Aktif &amp; Siap Mengirim</div>
                  <div className="text-xs text-emerald-700 font-mono mt-0.5">
                    +{waBot.phoneNumber || waSettings.botNumber} · {waBot.pushName || 'WhatsApp Web'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={connecting}
                onClick={() => void handleDisconnect()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 whitespace-nowrap"
              >
                <Power className="w-3.5 h-3.5" />
                Putuskan Sesi WhatsApp
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="aspect-square max-w-[260px] mx-auto bg-slate-50 border border-dashed border-slate-300 rounded-xl flex flex-col items-center justify-center p-4 text-center">
                {waBot.qrDataUrl ? (
                  <img
                    src={waBot.qrDataUrl}
                    alt="QR Code WhatsApp Web"
                    className="w-full h-full object-contain rounded-lg"
                  />
                ) : (
                  <div className="space-y-2">
                    <Smartphone className="w-10 h-10 text-slate-400 mx-auto" />
                    <div className="text-xs text-slate-600">
                      {waBot.status === 'connecting'
                        ? 'Meminta kode QR dari server WhatsApp Web...'
                        : 'Klik tombol di bawah untuk memunculkan QR Code WhatsApp Bot.'}
                    </div>
                  </div>
                )}
              </div>

              {waBot.lastError && (
                <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-lg">
                  {waBot.lastError}
                </div>
              )}

              <ol className="text-xs text-slate-600 space-y-1 list-decimal list-inside">
                <li>Buka WhatsApp di ponsel admin / kasir</li>
                <li>Pilih menu Perangkat Tertaut (Linked Devices)</li>
                <li>Ketuk Tautkan Perangkat lalu arahkan kamera ke QR di atas</li>
              </ol>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={connecting}
                  onClick={() => void handleConnectQr()}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${connecting ? 'animate-spin' : ''}`} />
                  {waBot.qrDataUrl ? 'Muat Ulang QR' : 'Tampilkan QR WhatsApp'}
                </button>
                <button
                  type="button"
                  onClick={() => void fetchWaStatus()}
                  className="px-3 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                >
                  Cek Status
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Test WhatsApp Delivery Panel */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-sky-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Tes Pengiriman WhatsApp
            </h2>
          </div>

          {testResult && (
            <div
              className={`p-3.5 rounded-lg border text-xs space-y-2 ${
                testResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <div>{testResult.message}</div>
              {testResult.fallbackUrl && (
                <a
                  href={testResult.fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-semibold text-sky-700 hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Kirim Manual via WhatsApp Web (wa.me)
                </a>
              )}
            </div>
          )}

          <form onSubmit={(e) => void handleSendTest(e)} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nomor WhatsApp Tujuan Tes
                </label>
                <input
                  type="text"
                  required
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="0812-xxxx-xxxx"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilih Template Uji
                </label>
                <select
                  value={testTemplateKey}
                  onChange={(e) => setTestTemplateKey(e.target.value as WaTemplateKey)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {TEMPLATE_LABELS.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Pratinjau Isi Pesan Tes
              </label>
              <textarea
                rows={4}
                required
                value={testMessage}
                onChange={(e) => setTestMessage(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="submit"
                disabled={sendingTest}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                {sendingTest ? 'Mengirim Pesan Tes...' : 'Tes Kirim via WhatsApp Bot'}
              </button>
              <a
                href={buildWaWebUrl(testPhone, testMessage)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Buka di WhatsApp Web
              </a>
            </div>
          </form>
        </div>
      </div>

      {/* Anti-Banned & Safe Queue Panel */}
      <form
        onSubmit={(e) => void handleSaveAntiSpam(e)}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Perlindungan Anti-Banned &amp; Antrian Pengiriman Aman
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Menjaga seluruh pesan otomatis (tagihan, H-10, sambutan, reset akun, kasir) lewat satu antrian acak agar nomor bot tidak dianggap spam.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void fetchAntiSpamStatus(false)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Segarkan
            </button>
            {antiSpamStats.queueLength > 0 && (
              <button
                type="button"
                disabled={clearingQueue}
                onClick={() => void handleClearQueue()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {clearingQueue ? 'Mengosongkan...' : `Kosongkan Antrian (${antiSpamStats.queueLength})`}
              </button>
            )}
            <button
              type="submit"
              disabled={savingAntiSpam}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {savingAntiSpam ? 'Menyimpan...' : 'Simpan Pengaturan Anti-Spam'}
            </button>
          </div>
        </div>

        {antiSpamNotice && (
          <div
            className={`p-3 rounded-lg border text-xs ${
              antiSpamNotice.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {antiSpamNotice.text}
          </div>
        )}

        {/* Live Status Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
            <div className="text-[11px] font-medium text-slate-500">Terkirim Hari Ini</div>
            <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {antiSpamStats.sentToday}
              <span className="text-xs font-medium text-slate-500"> / {antiSpamCfg.dailyLimit}</span>
            </div>
            <div className="w-full h-1.5 bg-slate-200 rounded-full mt-2 overflow-hidden">
              <div
                className={`h-full transition-all ${
                  antiSpamStats.sentToday >= antiSpamCfg.dailyLimit
                    ? 'bg-red-500'
                    : antiSpamStats.sentToday >= antiSpamCfg.dailyLimit * 0.8
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                }`}
                style={{
                  width: `${Math.min(100, Math.round((antiSpamStats.sentToday / Math.max(1, antiSpamCfg.dailyLimit)) * 100))}%`,
                }}
              />
            </div>
          </div>

          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
            <div className="text-[11px] font-medium text-slate-500">Antrian Aktif</div>
            <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {antiSpamStats.queueLength}
              <span className="text-xs font-medium text-slate-500"> pesan</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              {antiSpamStats.processing
                ? 'Sedang mengirim pesan...'
                : antiSpamStats.queueLength > 0
                  ? 'Menunggu giliran aman'
                  : 'Antrian kosong'}
            </div>
          </div>

          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
            <div className="text-[11px] font-medium text-slate-500 flex items-center gap-1">
              <Clock className="w-3 h-3" /> Status Jeda / Cooldown
            </div>
            <div
              className={`text-sm font-bold mt-1 ${
                waitCountdown > 0
                  ? antiSpamStats.cooldownActive
                    ? 'text-amber-700'
                    : 'text-sky-700'
                  : 'text-emerald-700'
              }`}
            >
              {waitCountdown > 0
                ? antiSpamStats.cooldownActive
                  ? `Istirahat Batch (${waitCountdown} dtk)`
                  : `Jeda Acak (${waitCountdown} dtk)`
                : 'Siap Mengirim'}
            </div>
            <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
              Batch berjalan: {antiSpamStats.batchCount}/{antiSpamCfg.batchSize}
            </div>
          </div>

          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
            <div className="text-[11px] font-medium text-slate-500">Dicegah Otomatis</div>
            <div className="text-xs font-semibold text-slate-800 mt-1 tabular-nums">
              Duplikat: {antiSpamStats.dedupBlockedToday} · Limit: {antiSpamStats.limitBlockedToday}
            </div>
            <div className="text-[11px] text-slate-500 mt-1 truncate">
              {antiSpamStats.lastSentAt
                ? `Terakhir: ${new Intl.DateTimeFormat('id-ID', {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  }).format(new Date(antiSpamStats.lastSentAt))}`
                : 'Belum ada kiriman hari ini'}
            </div>
          </div>
        </div>

        {antiSpamStats.lastError && (
          <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs">
            Catatan terakhir antrian WA: {antiSpamStats.lastError}
          </div>
        )}

        {/* Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={antiSpamCfg.enabled}
              onChange={(e) => {
                setAntiSpamDirty(true);
                setAntiSpamCfg({ ...antiSpamCfg, enabled: e.target.checked });
              }}
              className="rounded border-slate-300 text-emerald-600 mt-0.5"
            />
            <div>
              <div className="font-semibold text-slate-800">Aktifkan Perlindungan Anti-Spam</div>
              <div className="text-[11px] text-slate-500">
                Wajib aktif agar pesan tidak dikirim bersamaan dalam jumlah besar.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={antiSpamCfg.typingSimulation}
              onChange={(e) => {
                setAntiSpamDirty(true);
                setAntiSpamCfg({ ...antiSpamCfg, typingSimulation: e.target.checked });
              }}
              className="rounded border-slate-300 text-emerald-600 mt-0.5"
            />
            <div>
              <div className="font-semibold text-slate-800">Simulasi &ldquo;Sedang Mengetik...&rdquo;</div>
              <div className="text-[11px] text-slate-500">
                Menampilkan status mengetik 1–3 detik sebelum pesan terkirim agar tampak alami.
              </div>
            </div>
          </label>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <label className="block space-y-1">
            <span className="block text-[11px] font-medium text-slate-700">Jeda Min (dtk)</span>
            <input
              type="number"
              min={1}
              max={60}
              value={antiSpamCfg.minDelaySec}
              onChange={(e) => {
                setAntiSpamDirty(true);
                const val = Math.max(1, Math.min(60, Number(e.target.value) || 1));
                setAntiSpamCfg({
                  ...antiSpamCfg,
                  minDelaySec: val,
                  maxDelaySec: Math.max(val, antiSpamCfg.maxDelaySec),
                });
              }}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg tabular-nums"
            />
          </label>

          <label className="block space-y-1">
            <span className="block text-[11px] font-medium text-slate-700">Jeda Maks (dtk)</span>
            <input
              type="number"
              min={antiSpamCfg.minDelaySec}
              max={180}
              value={antiSpamCfg.maxDelaySec}
              onChange={(e) => {
                setAntiSpamDirty(true);
                const val = Math.max(antiSpamCfg.minDelaySec, Math.min(180, Number(e.target.value) || antiSpamCfg.minDelaySec));
                setAntiSpamCfg({ ...antiSpamCfg, maxDelaySec: val });
              }}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg tabular-nums"
            />
          </label>

          <label className="block space-y-1">
            <span className="block text-[11px] font-medium text-slate-700">Ukuran Batch</span>
            <input
              type="number"
              min={5}
              max={200}
              value={antiSpamCfg.batchSize}
              onChange={(e) => {
                setAntiSpamDirty(true);
                setAntiSpamCfg({
                  ...antiSpamCfg,
                  batchSize: Math.max(5, Math.min(200, Number(e.target.value) || 20)),
                });
              }}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg tabular-nums"
            />
          </label>

          <label className="block space-y-1">
            <span className="block text-[11px] font-medium text-slate-700">Cooldown Batch (dtk)</span>
            <input
              type="number"
              min={0}
              max={600}
              value={antiSpamCfg.batchCooldownSec}
              onChange={(e) => {
                setAntiSpamDirty(true);
                setAntiSpamCfg({
                  ...antiSpamCfg,
                  batchCooldownSec: Math.max(0, Math.min(600, Number(e.target.value) || 0)),
                });
              }}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg tabular-nums"
            />
          </label>

          <label className="block space-y-1">
            <span className="block text-[11px] font-medium text-slate-700">Batas Harian</span>
            <input
              type="number"
              min={10}
              max={2000}
              value={antiSpamCfg.dailyLimit}
              onChange={(e) => {
                setAntiSpamDirty(true);
                setAntiSpamCfg({
                  ...antiSpamCfg,
                  dailyLimit: Math.max(10, Math.min(2000, Number(e.target.value) || 10)),
                });
              }}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg tabular-nums"
            />
          </label>

          <label className="block space-y-1">
            <span className="block text-[11px] font-medium text-slate-700">Anti-Duplikat (mnt)</span>
            <input
              type="number"
              min={0}
              max={1440}
              value={antiSpamCfg.dedupWindowMinutes}
              onChange={(e) => {
                setAntiSpamDirty(true);
                setAntiSpamCfg({
                  ...antiSpamCfg,
                  dedupWindowMinutes: Math.max(0, Math.min(1440, Number(e.target.value) || 0)),
                });
              }}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg tabular-nums"
            />
          </label>
        </div>
      </form>

      {/* Template Settings Form */}
      <form
        onSubmit={(e) => void handleSaveTemplates(e)}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <h2 className="text-base font-semibold text-slate-900">
            Template Notifikasi WhatsApp
          </h2>
          <button
            type="submit"
            disabled={savingTpl}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            {savingTpl ? 'Menyimpan...' : 'Simpan Semua Template'}
          </button>
        </div>

        {tplNotice && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-lg">
            {tplNotice}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={draft.autoSendInvoice}
              onChange={(e) => {
                setIsDirtyDraft(true);
                setDraft({ ...draft, autoSendInvoice: e.target.checked });
              }}
              className="rounded border-slate-300 text-sky-600"
            />
            <span className="font-medium text-slate-800">Kirim Otomatis Tagihan Invoice</span>
          </label>
          <div className="p-3 rounded-lg border border-slate-200 text-xs flex items-center justify-between gap-2">
            <div>
              <div className="font-medium text-slate-800">Pengingat Jatuh Tempo</div>
              <div className="text-[11px] text-slate-500">Kurang berapa hari (H-X)</div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-slate-500 font-mono">H-</span>
              <input
                type="number"
                min={0}
                max={30}
                value={draft.reminderDaysBeforeDue ?? 3}
                onChange={(e) => {
                  setIsDirtyDraft(true);
                  setDraft({
                    ...draft,
                    reminderDaysBeforeDue: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                  });
                }}
                className="w-16 px-2 py-1 text-xs font-mono text-center border border-slate-200 rounded-md tabular-nums"
              />
              <span className="text-slate-500">hr</span>
            </div>
          </div>
          <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={draft.autoSendVoucher}
              onChange={(e) => {
                setIsDirtyDraft(true);
                setDraft({ ...draft, autoSendVoucher: e.target.checked });
              }}
              className="rounded border-slate-300 text-sky-600"
            />
            <span className="font-medium text-slate-800">Kirim Otomatis Pembelian Voucher</span>
          </label>
          <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={draft.autoSendOutage}
              onChange={(e) => {
                setIsDirtyDraft(true);
                setDraft({ ...draft, autoSendOutage: e.target.checked });
              }}
              className="rounded border-slate-300 text-sky-600"
            />
            <span className="font-medium text-slate-800">Siaran Pemberitahuan Gangguan</span>
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {TEMPLATE_LABELS.map((item) => (
            <div key={item.key} className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-900">{item.label}</label>
              <textarea
                rows={4}
                required
                maxLength={1000}
                value={String(draft[item.field] ?? getDefaultWaSettings()[item.field] ?? '')}
                onChange={(e) => {
                  setIsDirtyDraft(true);
                  setDraft({ ...draft, [item.field]: e.target.value });
                }}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
              />
              <div className="text-[11px] text-slate-500">{item.hint}</div>
            </div>
          ))}
        </div>
      </form>

      {/* Recent WhatsApp Logs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
          Riwayat Pengiriman WhatsApp Terakhir
        </div>
        <div className="divide-y divide-slate-100">
          {waLogs.slice(0, 8).map((log) => (
            <div key={log.id} className="px-5 py-3 flex items-start justify-between gap-4 text-xs">
              <div className="min-w-0 space-y-0.5">
                <div className="font-semibold text-slate-900">
                  {log.recipient} · {log.templateType}
                </div>
                <div className="text-slate-600 truncate">{log.message}</div>
                <div className="text-slate-400">
                  {log.detail} · {formatTimestamp(log.createdAt)}
                </div>
              </div>
              <span
                className={`font-semibold capitalize shrink-0 ${
                  log.status === 'terkirim' ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {log.status}
              </span>
            </div>
          ))}
          {waLogs.length === 0 && (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              Belum ada aktivitas pengiriman pesan WhatsApp tercatat.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
