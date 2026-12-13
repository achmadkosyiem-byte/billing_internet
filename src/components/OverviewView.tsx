import React from 'react';
import {
  ArrowRight,
  Database,
  MapPin,
  Network,
  Receipt,
  RefreshCw,
  Router,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  Wifi,
} from 'lucide-react';
import type { FullAutoSyncResult } from '../services/syncOrchestrator';
import type {
  ActiveModule,
  AcsDevice,
  Customer,
  FinancialTransaction,
  HotspotVoucher,
  InventoryItem,
  MikrotikRouter,
  MitraPartner,
  NetworkNode,
  PppoeAccount,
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
  pppoeAccounts?: PppoeAccount[];
  hotspotVouchers?: HotspotVoucher[];
  mikrotikRouters?: MikrotikRouter[];
  inventory?: InventoryItem[];
  seeding: boolean;
  onSeedData: () => Promise<void>;
  onNavigate: (mod: ActiveModule) => void;
  onRunFullAutoSync?: () => Promise<void>;
  autoSyncBusy?: boolean;
  autoSyncResult?: FullAutoSyncResult | null;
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
  pppoeAccounts = [],
  hotspotVouchers = [],
  mikrotikRouters = [],
  inventory = [],
  seeding,
  onSeedData,
  onNavigate,
  onRunFullAutoSync,
  autoSyncBusy = false,
  autoSyncResult = null,
}) => {
  const onlineDevices = devices.filter((d) => d.status === 'online').length;
  const losDevices = devices.filter((d) => d.status !== 'online').length;
  const activePppoe = pppoeAccounts.filter((p) => p.status === 'aktif').length;
  const offlinePppoe = pppoeAccounts.filter((p) => p.status === 'offline').length;
  const isolatedPppoe = pppoeAccounts.filter((p) => p.status === 'isolir').length;
  const activeCustomersCount = customers.filter((c) => {
    const acc = pppoeAccounts.find(
      (a) => a.customerId === c.id || (c.pppoeUser && a.username === c.pppoeUser)
    );
    return acc?.status === 'aktif';
  }).length;
  const offlineCustomersCount = customers.filter((c) => {
    const acc = pppoeAccounts.find(
      (a) => a.customerId === c.id || (c.pppoeUser && a.username === c.pppoeUser)
    );
    return !acc || acc.status === 'offline';
  }).length;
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

      {/* Sinkronisasi Otomatis Lintas Menu (MikroTik · GenieACS · OLT) */}
      {isAdmin && onRunFullAutoSync && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-sm font-semibold text-slate-900">
              Sinkronisasi Terpadu MikroTik · RADIUS · GenieACS TR-069 · Topologi OLT/ODP
            </div>
            <p className="text-xs text-slate-600">
              Tarik profil &amp; pelanggan PPPoE dari MikroTik terdaftar, sinkronkan akun ke server RADIUS,
              perbarui telemetri ONT dari GenieACS NBI, dan hitung ulang port OLT-ODC-ODP dalam satu klik.
            </p>
            {autoSyncResult && (
              <div className="text-[11px] font-medium text-emerald-700 pt-0.5">
                Terakhir disinkron: {autoSyncResult.mikrotikRoutersSynced} Router MikroTik ·{' '}
                {autoSyncResult.profilesImported} Profil · {autoSyncResult.secretsImported} PPPoE ·{' '}
                {autoSyncResult.genieAcsDevicesSynced} ONT GenieACS ·{' '}
                {autoSyncResult.topologyNodesUpdated} Node Topologi ·{' '}
                {autoSyncResult.radiusUsersSynced} User RADIUS.
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('acs')}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
            >
              Atur GenieACS
            </button>
            <button
              type="button"
              onClick={() => onNavigate('mikrotik')}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
            >
              Atur MikroTik
            </button>
            <button
              type="button"
              onClick={() => onNavigate('radius')}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
            >
              Atur RADIUS
            </button>
            <button
              type="button"
              disabled={autoSyncBusy}
              onClick={() => void onRunFullAutoSync()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${autoSyncBusy ? 'animate-spin' : ''}`} />
              {autoSyncBusy ? 'Menyinkronkan...' : 'Sinkron Otomatis Semua'}
            </button>
          </div>
        </div>
      )}

      {/* 4-column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Pelanggan Aktif (MikroTik)</span>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums">
            {activeCustomersCount}{' '}
            <span className="text-sm font-normal text-slate-500">/ {customers.length}</span>
          </div>
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
            <span className="text-emerald-700 font-medium">{activePppoe} online MikroTik</span>
            <span aria-hidden="true">·</span>
            <span>{offlineCustomersCount || offlinePppoe} offline</span>
            <span aria-hidden="true">·</span>
            <span className={unpaidCount > 0 || isolatedPppoe > 0 ? 'text-amber-700 font-medium' : 'text-slate-500'}>
              {unpaidCount} belum lunas
              {isolatedPppoe > 0 ? ` (${isolatedPppoe} isolir)` : ''}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>ONT ACS · MikroTik · ODP</span>
            <Router className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums">
            {onlineDevices} / {devices.length} ONT
          </div>
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
            <span className={losDevices > 0 ? 'text-red-700 font-medium' : 'text-emerald-700 font-medium'}>
              {losDevices} LOS
            </span>
            <span aria-hidden="true">·</span>
            <span>{connectedRouters}/{mikrotikRouters.length} MikroTik</span>
            <span aria-hidden="true">·</span>
            <span>ODP {usedOdpPorts}/{totalOdpPorts} port</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Keuangan &amp; Voucher Hotspot</span>
            <Wallet className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums font-mono">
            {formatRupiah(paidIncome)}
          </div>
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
            <span>Kas bersih: {formatRupiah(netCash)}</span>
            <span aria-hidden="true">·</span>
            <span>{availableVouchers} voucher siap ({usedVouchers} terpakai)</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Mitra · Sales PSB · Inventaris</span>
            <TrendingUp className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums">
            {partners.length} Mitra · {activeLeads} Prospek
          </div>
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
            <span>{openTickets} tiket aktif</span>
            {lowStockItems > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700 font-medium">{lowStockItems} stok menipis</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Quick Module Launchers */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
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
            Pantau redaman optik dBm, ganti SSID Wi-Fi jarak jauh, reboot ONT, dan sinkron isolir ke PPPoE &amp; Tagihan.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('maps')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-sky-300 transition-colors group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-semibold text-slate-900">Peta Topologi &amp; ODP ({nodes.length})</span>
            <MapPin className="w-4 h-4 text-slate-400 group-hover:text-sky-600 transition-colors" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Visualisasi lokasi Server, OLT, ODC, ODP, jalur fiber optik, redaman splitter, dan sebaran pelanggan aktif.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('kasir')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-sky-300 transition-colors group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-semibold text-slate-900">Kasir &amp; Auto-Buka Isolir</span>
            <Receipt className="w-4 h-4 text-slate-400 group-hover:text-sky-600 transition-colors" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Bayar iuran tunai/QRIS/transfer, otomatis buka isolir PPPoE &amp; ONT, hitung komisi mitra, dan kirim struk WA.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('pppoe')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-sky-300 transition-colors group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-semibold text-slate-900">PPPoE &amp; MikroTik ({activePppoe} online)</span>
            <Network className="w-4 h-4 text-slate-400 group-hover:text-sky-600 transition-colors" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Tambah pelanggan PPPoE langsung terhubung ke ODP, peta lokasi, profil bandwidth, dan perangkat ACS ONT.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('hotspot')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-sky-300 transition-colors group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-semibold text-slate-900">Hotspot Voucher ({availableVouchers} siap)</span>
            <Wifi className="w-4 h-4 text-slate-400 group-hover:text-sky-600 transition-colors" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Generate batch voucher Wi-Fi, cetak massal, jual eceran langsung masuk kas keuangan, dan kirim via WhatsApp.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('sales')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-sky-300 transition-colors group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-semibold text-slate-900">Sales PSB &amp; Konversi ({activeLeads} aktif)</span>
            <TrendingUp className="w-4 h-4 text-slate-400 group-hover:text-sky-600 transition-colors" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Catat prospek di peta, lalu konversi langsung menjadi Pelanggan + PPPoE + ONT + Port ODP + Komisi Sales.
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
