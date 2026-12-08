import React from 'react';
import {
  ArrowRight,
  Database,
  MapPin,
  Receipt,
  Router,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  ActiveModule,
  AcsDevice,
  Customer,
  FinancialTransaction,
  MitraPartner,
  NetworkNode,
  SalesLead,
  SupportTicket,
} from '../types';
import { formatRupiah, formatTimestamp } from '../utils/format';

interface OverviewViewProps {
  isAdmin: boolean;
  isLoadingData: boolean;
  customers: Customer[];
  devices: AcsDevice[];
  nodes: NetworkNode[];
  partners: MitraPartner[];
  salesLeads: SalesLead[];
  transactions: FinancialTransaction[];
  tickets: SupportTicket[];
  seeding: boolean;
  onSeedData: () => Promise<void>;
  onNavigate: (mod: ActiveModule) => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  isAdmin,
  isLoadingData,
  customers,
  devices,
  nodes,
  partners,
  salesLeads,
  transactions,
  tickets,
  seeding,
  onSeedData,
  onNavigate,
}) => {
  const onlineDevices = devices.filter((d) => d.status === 'online').length;
  const losDevices = devices.filter((d) => d.status !== 'online').length;
  const paidIncome = transactions
    .filter((t) => t.type === 'pemasukan' && t.status === 'lunas')
    .reduce((acc, t) => acc + t.amount, 0);
  const totalExpense = transactions
    .filter((t) => t.type === 'pengeluaran' && t.status === 'lunas')
    .reduce((acc, t) => acc + t.amount, 0);
  const netCash = paidIncome - totalExpense;
  const unpaidCount = customers.filter((c) => c.billingStatus !== 'lunas').length;
  const openTickets = tickets.filter((t) => t.status !== 'selesai').length;

  const isEmptyWorkspace =
    !isLoadingData &&
    customers.length === 0 &&
    devices.length === 0 &&
    nodes.length === 0 &&
    transactions.length === 0;

  return (
    <div className="space-y-6">
      {isEmptyWorkspace && isAdmin && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              Mulai Operasional RT-RW Net Anda
            </h2>
            <p className="text-sm text-slate-600 max-w-2xl">
              Database masih kosong. Muat data awal berisi paket internet, node OLT/ODP pada peta,
              perangkat ONT ACS, pelanggan, mitra, prospek sales, dan jurnal kasir untuk mencoba
              seluruh modul secara langsung.
            </p>
          </div>
          <button
            type="button"
            disabled={seeding}
            onClick={() => void onSeedData()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <Database className="w-4 h-4" />
            {seeding ? 'Memuat Data...' : 'Muat Data Awal RT-RW Net'}
          </button>
        </div>
      )}

      {/* 4-column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Pelanggan</span>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums">
            {customers.length}
          </div>
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <span className={unpaidCount > 0 ? 'text-amber-700 font-medium' : 'text-emerald-700 font-medium'}>
              {unpaidCount} belum lunas / isolir
            </span>
            <span aria-hidden="true">·</span>
            <span>{nodes.length} node jaringan</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Perangkat ACS / ONT</span>
            <Router className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums">
            {onlineDevices} / {devices.length}
          </div>
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <span className="text-emerald-700 font-medium">{onlineDevices} online</span>
            <span aria-hidden="true">·</span>
            <span className={losDevices > 0 ? 'text-red-700 font-medium' : 'text-slate-500'}>
              {losDevices} LOS / offline
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Pemasukan Terkonfirmasi</span>
            <Wallet className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums font-mono">
            {formatRupiah(paidIncome)}
          </div>
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <span>Kas bersih: {formatRupiah(netCash)}</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Mitra &amp; Pipeline Sales</span>
            <TrendingUp className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums">
            {partners.length} Mitra · {salesLeads.length} Prospek
          </div>
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <span>{openTickets} tiket gangguan aktif</span>
          </div>
        </div>
      </div>

      {/* Quick Module Launchers */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('acs')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-sky-300 transition-colors group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-semibold text-slate-900">Kontrol ACS TR-069</span>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-sky-600 transition-colors" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Pantau redaman optik dBm, ganti SSID Wi-Fi jarak jauh, reboot ONT, dan kelola status PPPoE.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('maps')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-sky-300 transition-colors group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-semibold text-slate-900">Peta Topologi &amp; ODP</span>
            <MapPin className="w-4 h-4 text-slate-400 group-hover:text-sky-600 transition-colors" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Visualisasi lokasi OLT, ODC, ODP, jalur fiber optik, radius cakupan, dan titik prospek pelanggan.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('kasir')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-sky-300 transition-colors group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-semibold text-slate-900">Kasir &amp; Keuangan Live</span>
            <Receipt className="w-4 h-4 text-slate-400 group-hover:text-sky-600 transition-colors" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Proses pembayaran iuran tunai/QRIS/transfer dan pantau laba rugi real-time secara langsung.
          </p>
        </button>
      </div>

      {/* Live Streams: Recent Transactions & Open Tickets */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Transaksi Kasir Terbaru</h3>
            <button
              type="button"
              onClick={() => onNavigate('keuangan')}
              className="text-xs font-medium text-sky-700 hover:underline whitespace-nowrap shrink-0"
            >
              Lihat Laporan
            </button>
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
                Belum ada transaksi tercatat.
              </div>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Tiket &amp; Gangguan Pelanggan</h3>
            <button
              type="button"
              onClick={() => onNavigate('wa_settings')}
              className="text-xs font-medium text-sky-700 hover:underline whitespace-nowrap shrink-0"
            >
              Notifikasi WA
            </button>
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
                Tidak ada tiket gangguan terbuka.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
