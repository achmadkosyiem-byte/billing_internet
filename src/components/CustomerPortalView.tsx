import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  MessageSquarePlus,
  Printer,
  RotateCcw,
  Wifi,
  X,
} from 'lucide-react';
import type {
  AcsDevice,
  Customer,
  FinancialTransaction,
  PaymentMethod,
  SupportTicket,
  TicketCategory,
} from '../types';
import {
  createSupportTicket,
  settlePendingTransactionFromPortal,
  updateAcsDeviceCommand,
} from '../services/firestoreService';
import { formatRupiah, formatTimestamp, formatUptime } from '../utils/format';

interface CustomerPortalViewProps {
  uid: string;
  isAdmin: boolean;
  brandName?: string;
  customers: Customer[];
  devices: AcsDevice[];
  transactions: FinancialTransaction[];
  tickets: SupportTicket[];
}

export const CustomerPortalView: React.FC<CustomerPortalViewProps> = ({
  uid,
  isAdmin,
  brandName = 'NusaNet Fiber',
  customers,
  devices,
  transactions,
  tickets,
}) => {
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [newSsid, setNewSsid] = useState('');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketCategory, setTicketCategory] = useState<TicketCategory>('Gangguan LOS');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('QRIS');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [printTx, setPrintTx] = useState<FinancialTransaction | null>(null);

  const activeCustomer = useMemo(() => {
    if (customers.length === 0) return null;
    return customers.find((c) => c.id === selectedCustomerId) || customers[0];
  }, [customers, selectedCustomerId]);

  const activeDevice = useMemo(() => {
    if (!activeCustomer) return null;
    return devices.find((d) => d.customerId === activeCustomer.id) || null;
  }, [devices, activeCustomer]);

  useEffect(() => {
    if (activeDevice) {
      setNewSsid(activeDevice.ssid);
    }
  }, [activeDevice]);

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
    if (!activeDevice || !newSsid.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await updateAcsDeviceCommand(activeDevice.id, `Portal Pelanggan ubah SSID -> ${newSsid.trim()}`, {
        ssid: newSsid.trim(),
      });
      setNotice(`Nama Wi-Fi berhasil diubah menjadi "${newSsid.trim()}".`);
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
      setNotice('Perintah restart router telah dikirim. Koneksi kembali normal dalam 1-2 menit.');
    } finally {
      setBusy(false);
    }
  };

  const handlePayInvoice = async (tx: FinancialTransaction) => {
    setBusy(true);
    setNotice(null);
    try {
      await settlePendingTransactionFromPortal(tx.id, tx.customerId, payMethod);
      setNotice(`Invoice ${tx.invoiceNumber} berhasil dibayar via ${payMethod}. Struk siap dicetak.`);
      setPrintTx({ ...tx, status: 'lunas', paymentMethod: payMethod });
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
      setNotice('Laporan bantuan Anda telah dikirim ke tim NOC.');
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
            ? 'Muat data awal dari Ringkasan atau tambahkan pelanggan baru di modul ACS untuk melihat pratinjau Portal Pelanggan.'
            : 'Akun Google Anda belum ditautkan ke ID pelanggan RT-RW Net. Hubungi admin atau kasir setempat.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Selector for Admin Preview */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="text-xs text-slate-500">
            {activeCustomer.customerCode} · {activeCustomer.rtRw}
          </div>
          <h2 className="text-lg font-semibold text-slate-900 mt-0.5">
            Selamat Datang, {activeCustomer.fullName}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {activeCustomer.address} · Paket {activeCustomer.packageName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isAdmin && customers.length > 1 && (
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
        </div>
      </div>

      {notice && (
        <div className="px-4 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-lg">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Wi-Fi & Router Control Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Router &amp; Wi-Fi Rumah</h3>
              <p className="text-xs text-slate-500">
                {activeDevice
                  ? `${activeDevice.manufacturer} ${activeDevice.model} · Uptime ${formatUptime(activeDevice.uptimeSeconds)}`
                  : 'Belum ada perangkat ONT tertaut'}
              </p>
            </div>
            {activeDevice && (
              <span
                className={`text-xs font-semibold uppercase ${
                  activeDevice.status === 'online' ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {activeDevice.status}
              </span>
            )}
          </div>

          {activeDevice ? (
            <>
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="p-3 bg-slate-50 rounded-lg">
                  <div className="text-slate-500">Sinyal Optik</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {activeDevice.rxPowerDbm.toFixed(1)} dBm
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg">
                  <div className="text-slate-500">Perangkat Aktif</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {activeDevice.wifiClients} unit
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-lg">
                  <div className="text-slate-500">Iuran / Bulan</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {formatRupiah(activeCustomer.monthlyFee)}
                  </div>
                </div>
              </div>

              <form onSubmit={(e) => void handleSaveWifi(e)} className="space-y-2 pt-2">
                <label className="block text-xs font-medium text-slate-700">
                  Nama Wi-Fi (SSID)
                </label>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Wifi className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={newSsid}
                      onChange={(e) => setNewSsid(e.target.value)}
                      maxLength={64}
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    Ubah SSID
                  </button>
                </div>
              </form>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRestartRouter()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restart Router Mandiri
              </button>
            </>
          ) : (
            <p className="text-sm text-slate-500 py-4">Perangkat ONT belum terpasang.</p>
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
