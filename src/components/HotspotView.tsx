import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  ExternalLink,
  Gauge,
  MessageSquare,
  Plus,
  Printer,
  Search,
  Send,
  ShoppingBag,
  Ticket,
  Trash2,
  X,
} from 'lucide-react';
import {
  addWaLog,
  createHotspotProfile,
  deleteHotspotProfile,
  generateHotspotBatch,
  sellHotspotVoucher,
} from '../services/firestoreService';
import type {
  FinancialTransaction,
  HotspotProfile,
  HotspotSubTab,
  HotspotVoucher,
  PaymentMethod,
  VoucherStatus,
  WaSettings,
} from '../types';
import { formatRupiah } from '../utils/format';
import { buildWaWebUrl, renderWaTemplate, sendViaWaBot } from '../utils/whatsapp';

interface HotspotViewProps {
  uid: string;
  cashierName: string;
  brandName: string;
  activeSubTab: HotspotSubTab;
  onSubTabChange: (tab: HotspotSubTab) => void;
  hotspotProfiles: HotspotProfile[];
  vouchers: HotspotVoucher[];
  transactions: FinancialTransaction[];
  waSettings: WaSettings;
}

export const HotspotView: React.FC<HotspotViewProps> = ({
  uid,
  cashierName,
  brandName,
  activeSubTab,
  onSubTabChange,
  hotspotProfiles,
  vouchers,
  transactions,
  waSettings,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'semua' | VoucherStatus>('semua');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Tunai');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);

  // Batch generator state
  const [selectedProfileId, setSelectedProfileId] = useState(hotspotProfiles[0]?.id || '');
  const [quantity, setQuantity] = useState(5);
  const [soldBy, setSoldBy] = useState('Loket Utama');
  const [generating, setGenerating] = useState(false);

  // Hotspot profile form state
  const [hpName, setHpName] = useState('');
  const [hpDuration, setHpDuration] = useState('6 Jam');
  const [hpSpeed, setHpSpeed] = useState('10M/10M');
  const [hpShared, setHpShared] = useState(1);
  const [hpPrice, setHpPrice] = useState(5000);
  const [hpValidity, setHpValidity] = useState('1 Hari');
  const [savingProfile, setSavingProfile] = useState(false);

  // Kirim WA Voucher state
  const [waVoucherId, setWaVoucherId] = useState(vouchers[0]?.id || '');
  const [waPhone, setWaPhone] = useState('0812-8841-2201');
  const [waMessage, setWaMessage] = useState('');
  const [sendingWa, setSendingWa] = useState(false);
  const [waStatusNote, setWaStatusNote] = useState<{
    ok: boolean;
    message: string;
    fallbackUrl?: string;
  } | null>(null);

  useEffect(() => {
    if (!selectedProfileId && hotspotProfiles.length > 0) {
      setSelectedProfileId(hotspotProfiles[0].id);
    }
  }, [hotspotProfiles, selectedProfileId]);

  useEffect(() => {
    if (!waVoucherId && vouchers.length > 0) {
      setWaVoucherId(vouchers[0].id);
    }
  }, [vouchers, waVoucherId]);

  const selectedWaVoucher = useMemo(
    () => vouchers.find((v) => v.id === waVoucherId) || vouchers[0] || null,
    [vouchers, waVoucherId]
  );

  useEffect(() => {
    if (!selectedWaVoucher) return;
    setWaMessage(
      renderWaTemplate(waSettings.tplVoucher, {
        kode_voucher: selectedWaVoucher.code,
        profil: selectedWaVoucher.profileName,
        durasi: selectedWaVoucher.durationLabel,
        kecepatan: selectedWaVoucher.speedLimit,
        harga: formatRupiah(selectedWaVoucher.price),
        brand: brandName,
      })
    );
  }, [selectedWaVoucher, waSettings.tplVoucher, brandName]);

  const stats = useMemo(() => {
    const tersedia = vouchers.filter((v) => v.status === 'tersedia').length;
    const terpakai = vouchers.filter((v) => v.status === 'terpakai').length;
    const voucherIncome = transactions
      .filter((t) => t.type === 'pemasukan' && t.category === 'Voucher' && t.status === 'lunas')
      .reduce((acc, t) => acc + t.amount, 0);
    const stockValue = vouchers
      .filter((v) => v.status === 'tersedia')
      .reduce((acc, v) => acc + v.price, 0);
    return { tersedia, terpakai, voucherIncome, stockValue };
  }, [vouchers, transactions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vouchers.filter((v) => {
      const matchStatus = statusFilter === 'semua' || v.status === statusFilter;
      const matchSearch =
        !q ||
        v.code.toLowerCase().includes(q) ||
        v.profileName.toLowerCase().includes(q) ||
        v.soldBy.toLowerCase().includes(q);
      return matchStatus && matchSearch;
    });
  }, [vouchers, search, statusFilter]);

  const handleSellVoucher = async (voucher: HotspotVoucher) => {
    setBusyId(voucher.id);
    setNotice(null);
    try {
      await sellHotspotVoucher(uid, voucher, cashierName, paymentMethod);
      setNotice(
        `Voucher ${voucher.code} (${voucher.profileName}) terjual via ${paymentMethod} dan tercatat di Laporan Keuangan.`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleGenerateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setNotice(null);
    const profile =
      hotspotProfiles.find((p) => p.id === selectedProfileId) ||
      hotspotProfiles[0] || {
        name: 'Paket 3 Jam',
        durationLabel: '3 Jam',
        speedLimit: '5M/5M',
        price: 3000,
      };
    try {
      const created = await generateHotspotBatch(uid, {
        count: quantity,
        profileName: profile.name,
        durationLabel: profile.durationLabel,
        speedLimit: profile.speedLimit,
        price: profile.price,
        soldBy: soldBy.trim() || 'Loket Utama',
      });
      setShowBatchModal(false);
      setNotice(
        `Berhasil membuat ${created.length} voucher hotspot baru untuk profil ${profile.name}.`
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleCreateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hpName.trim()) return;
    setSavingProfile(true);
    try {
      await createHotspotProfile(uid, {
        name: hpName.trim(),
        durationLabel: hpDuration.trim() || '3 Jam',
        speedLimit: hpSpeed.trim() || '5M/5M',
        sharedUsers: Number(hpShared) || 1,
        price: Number(hpPrice) || 0,
        validityLabel: hpValidity.trim() || '1 Hari',
      });
      setHpName('');
      setShowProfileModal(false);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSendVoucherWa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waPhone.trim() || !waMessage.trim()) return;
    setSendingWa(true);
    setWaStatusNote(null);
    try {
      const res = await sendViaWaBot(waPhone, waMessage);
      if (res.ok) {
        await addWaLog(uid, {
          recipient: res.recipient || waPhone,
          templateType: 'Kirim Voucher Hotspot',
          message: waMessage,
          channel: 'baileys-bot',
          status: 'terkirim',
          detail: `Kode ${selectedWaVoucher?.code || ''} dikirim via Bot WA`,
        });
        setWaStatusNote({
          ok: true,
          message: `Voucher ${selectedWaVoucher?.code || ''} berhasil dikirim ke ${res.recipient || waPhone} via Bot WhatsApp.`,
        });
      } else {
        const fallbackUrl = buildWaWebUrl(waPhone, waMessage);
        await addWaLog(uid, {
          recipient: waPhone,
          templateType: 'Kirim Voucher Hotspot',
          message: waMessage,
          channel: 'wa-web',
          status: 'gagal',
          detail: res.error || 'Bot WhatsApp belum terhubung',
        });
        setWaStatusNote({
          ok: false,
          message:
            res.error ||
            'Bot WhatsApp belum terhubung. Scan QR di menu Pengaturan WA atau kirim lewat WhatsApp Web.',
          fallbackUrl,
        });
      }
    } finally {
      setSendingWa(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Submenu Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => onSubTabChange('profil')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeSubTab === 'profil'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Gauge className="w-3.5 h-3.5 text-sky-600" />
            Profil Hotspot
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange('voucher')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeSubTab === 'voucher'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Ticket className="w-3.5 h-3.5 text-sky-600" />
            Voucher Hotspot
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange('kirim_wa')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeSubTab === 'kirim_wa'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 text-sky-600" />
            Kirim WA
          </button>
        </div>

        <div className="text-xs text-slate-500 tabular-nums">
          {hotspotProfiles.length} Profil Hotspot · {stats.tersedia} Voucher Siap Jual
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Stok Voucher Tersedia</span>
            <Ticket className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {stats.tersedia}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Nilai stok {formatRupiah(stats.stockValue)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Voucher Terjual / Terpakai</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">
            {stats.terpakai}
          </div>
          <div className="mt-1 text-xs text-slate-500">Total kode aktif terjual</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Omzet Voucher Tercatat</span>
            <Coins className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatRupiah(stats.voucherIncome)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Masuk ke kas real-time</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 mb-1.5">Metode Bayar Penjualan Cepat</div>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
            className="w-full px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg bg-slate-50"
          >
            <option value="Tunai">Tunai Loket</option>
            <option value="QRIS">QRIS Instan</option>
            <option value="Transfer Bank">Transfer Bank</option>
          </select>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-lg">
          {notice}
        </div>
      )}

      {/* SUBTAB 1: PROFIL HOTSPOT */}
      {activeSubTab === 'profil' && (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              Kelola paket profil Hotspot (durasi pemakaian, limit kecepatan, masa aktif, dan tarif jual) yang dipakai saat generate voucher.
            </div>
            <button
              type="button"
              onClick={() => setShowProfileModal(true)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Tambah Profil Hotspot
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Nama Profil</th>
                    <th className="py-3 px-4">Durasi Sesi</th>
                    <th className="py-3 px-4">Limit Kecepatan</th>
                    <th className="py-3 px-4">Shared Device</th>
                    <th className="py-3 px-4">Masa Berlaku</th>
                    <th className="py-3 px-4">Harga Jual</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {hotspotProfiles.map((hp) => (
                    <tr key={hp.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-900">{hp.name}</td>
                      <td className="py-3 px-4 text-slate-700">{hp.durationLabel}</td>
                      <td className="py-3 px-4 font-mono text-sky-700 font-semibold">
                        {hp.speedLimit}
                      </td>
                      <td className="py-3 px-4 tabular-nums text-slate-700">
                        {hp.sharedUsers} perangkat
                      </td>
                      <td className="py-3 px-4 text-slate-600">{hp.validityLabel}</td>
                      <td className="py-3 px-4 font-semibold text-slate-900 tabular-nums">
                        {formatRupiah(hp.price)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void deleteHotspotProfile(hp.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-red-700 hover:bg-red-50 rounded-md whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Hapus
                        </button>
                      </td>
                    </tr>
                  ))}
                  {hotspotProfiles.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        Belum ada profil hotspot terdaftar.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* SUBTAB 2: VOUCHER HOTSPOT */}
      {activeSubTab === 'voucher' && (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari kode voucher, paket, atau mitra..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                />
              </div>

              <div className="flex items-center gap-1.5">
                {(['semua', 'tersedia', 'terpakai'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg capitalize transition-colors whitespace-nowrap ${
                      statusFilter === st
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Cetak Voucher
              </button>
              <button
                type="button"
                onClick={() => setShowBatchModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Generate Batch Voucher
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Kode Voucher</th>
                    <th className="py-3 px-4">Paket &amp; Durasi</th>
                    <th className="py-3 px-4">Limit Kecepatan</th>
                    <th className="py-3 px-4">Harga</th>
                    <th className="py-3 px-4">Loket / Mitra</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        Belum ada voucher hotspot untuk filter ini.
                      </td>
                    </tr>
                  ) : (
                    filtered.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono font-bold text-slate-900">{v.code}</td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{v.profileName}</div>
                          <div className="text-slate-500">Masa aktif {v.durationLabel}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-700">{v.speedLimit}</td>
                        <td className="py-3 px-4 font-semibold text-slate-900 tabular-nums">
                          {formatRupiah(v.price)}
                        </td>
                        <td className="py-3 px-4 text-slate-600">{v.soldBy}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`font-semibold capitalize ${
                              v.status === 'tersedia' ? 'text-sky-700' : 'text-emerald-700'
                            }`}
                          >
                            {v.status === 'tersedia' ? 'Tersedia' : 'Terjual'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            {v.status === 'tersedia' && (
                              <button
                                type="button"
                                disabled={busyId === v.id}
                                onClick={() => void handleSellVoucher(v)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-md disabled:opacity-50 whitespace-nowrap"
                              >
                                <ShoppingBag className="w-3.5 h-3.5" />
                                {busyId === v.id ? 'Memproses...' : 'Jual'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setWaVoucherId(v.id);
                                onSubTabChange('kirim_wa');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              Kirim WA
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* SUBTAB 3: KIRIM WA VOUCHER */}
      {activeSubTab === 'kirim_wa' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Kirim Kode Voucher Hotspot via WhatsApp
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Menggunakan template pembelian voucher dari Pengaturan WA. Terkirim otomatis jika Bot QR terhubung.
            </p>
          </div>

          {waStatusNote && (
            <div
              className={`p-3.5 rounded-lg border text-xs space-y-2 ${
                waStatusNote.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <div>{waStatusNote.message}</div>
              {waStatusNote.fallbackUrl && (
                <a
                  href={waStatusNote.fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-semibold text-sky-700 hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Kirim Lewat WhatsApp Web (wa.me)
                </a>
              )}
            </div>
          )}

          <form onSubmit={(e) => void handleSendVoucherWa(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilih Kode Voucher
                </label>
                <select
                  value={waVoucherId}
                  onChange={(e) => setWaVoucherId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white font-mono"
                >
                  {vouchers.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.code} — {v.profileName} ({formatRupiah(v.price)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nomor WhatsApp Pembeli
                </label>
                <input
                  type="text"
                  required
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  placeholder="0812-xxxx-xxxx"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Pesan WhatsApp (Sesuai Template Pengaturan WA)
              </label>
              <textarea
                rows={5}
                required
                value={waMessage}
                onChange={(e) => setWaMessage(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="submit"
                disabled={sendingWa || vouchers.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                {sendingWa ? 'Mengirim...' : 'Kirim Voucher via Bot WA'}
              </button>
              <a
                href={buildWaWebUrl(waPhone, waMessage)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Kirim via WhatsApp Web
              </a>
            </div>
          </form>
        </div>
      )}

      {/* Generate Batch Modal */}
      {showBatchModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Generate Batch Voucher Hotspot
              </h3>
              <button
                type="button"
                onClick={() => setShowBatchModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleGenerateBatch(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilih Profil Hotspot
                </label>
                <select
                  value={selectedProfileId}
                  onChange={(e) => setSelectedProfileId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {hotspotProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.speedLimit} · {formatRupiah(p.price)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Jumlah Voucher (1–20)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    required
                    value={quantity}
                    onChange={(e) => setQuantity(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Loket / Mitra Penjual
                  </label>
                  <input
                    type="text"
                    required
                    value={soldBy}
                    onChange={(e) => setSoldBy(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowBatchModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={generating}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {generating ? 'Membuat Kode...' : `Generate ${quantity} Voucher`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Hotspot Profile Modal */}
      {showProfileModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Tambah Profil Hotspot</h3>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateProfile(e)} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nama Paket Hotspot
                  </label>
                  <input
                    type="text"
                    required
                    value={hpName}
                    onChange={(e) => setHpName(e.target.value)}
                    placeholder="Paket 6 Jam"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Durasi Sesi
                  </label>
                  <input
                    type="text"
                    required
                    value={hpDuration}
                    onChange={(e) => setHpDuration(e.target.value)}
                    placeholder="6 Jam"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Limit Kecepatan
                  </label>
                  <input
                    type="text"
                    required
                    value={hpSpeed}
                    onChange={(e) => setHpSpeed(e.target.value)}
                    placeholder="10M/10M"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Masa Berlaku
                  </label>
                  <input
                    type="text"
                    required
                    value={hpValidity}
                    onChange={(e) => setHpValidity(e.target.value)}
                    placeholder="1 Hari"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Shared Device
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    required
                    value={hpShared}
                    onChange={(e) => setHpShared(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Harga Jual (Rp)
                  </label>
                  <input
                    type="number"
                    min={500}
                    required
                    value={hpPrice}
                    onChange={(e) => setHpPrice(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowProfileModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {savingProfile ? 'Menyimpan...' : 'Simpan Profil'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
