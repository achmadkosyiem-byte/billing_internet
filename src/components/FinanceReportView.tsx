import React, { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import type { Customer, FinancialTransaction } from '../types';
import { formatRupiah, formatTimestamp } from '../utils/format';

interface FinanceReportViewProps {
  transactions: FinancialTransaction[];
  customers: Customer[];
}

export const FinanceReportView: React.FC<FinanceReportViewProps> = ({
  transactions,
  customers,
}) => {
  const [filterType, setFilterType] = useState<'all' | 'pemasukan' | 'pengeluaran'>('all');
  const [search, setSearch] = useState('');

  const summary = useMemo(() => {
    let income = 0;
    let expense = 0;
    let pendingAmount = 0;

    const byMethod: Record<string, number> = {
      Tunai: 0,
      QRIS: 0,
      'Transfer Bank': 0,
    };

    const byCategory: Record<string, { type: 'pemasukan' | 'pengeluaran'; total: number }> = {};

    for (const tx of transactions) {
      if (tx.status === 'batal') continue;
      if (tx.status === 'pending') {
        pendingAmount += tx.amount;
        continue;
      }
      if (tx.type === 'pemasukan') {
        income += tx.amount;
        byMethod[tx.paymentMethod] = (byMethod[tx.paymentMethod] || 0) + tx.amount;
      } else {
        expense += tx.amount;
      }

      if (!byCategory[tx.category]) {
        byCategory[tx.category] = { type: tx.type, total: 0 };
      }
      byCategory[tx.category].total += tx.amount;
    }

    const overdueCustomersTotal = customers
      .filter((c) => c.billingStatus !== 'lunas')
      .reduce((acc, c) => acc + c.monthlyFee, 0);

    const netProfit = income - expense;
    const marginPct = income > 0 ? Math.round((netProfit / income) * 100) : 0;

    return {
      income,
      expense,
      netProfit,
      marginPct,
      pendingAmount: Math.max(pendingAmount, overdueCustomersTotal),
      byMethod,
      categories: Object.entries(byCategory).sort((a, b) => b[1].total - a[1].total),
    };
  }, [transactions, customers]);

  const filteredTx = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((t) => {
      if (filterType !== 'all' && t.type !== filterType) return false;
      if (!q) return true;
      return (
        t.invoiceNumber.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
      );
    });
  }, [transactions, filterType, search]);

  const handleExportCsv = () => {
    const header = ['Invoice', 'Tipe', 'Kategori', 'Keterangan', 'Metode', 'Status', 'Nominal', 'Kasir'];
    const rows = filteredTx.map((t) => [
      t.invoiceNumber,
      t.type,
      t.category,
      `"${t.description.replace(/"/g, '""')}"`,
      t.paymentMethod,
      t.status,
      String(t.amount),
      `"${t.cashierName}"`,
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `laporan-keuangan-iqomedia-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const maxMethodVal = Math.max(1, ...Object.values(summary.byMethod));

  return (
    <div className="space-y-6">
      {/* Real-time P&L KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Total Pendapatan (Lunas)</div>
          <div className="text-2xl font-semibold text-emerald-700 font-mono tabular-nums">
            {formatRupiah(summary.income)}
          </div>
          <div className="text-xs text-slate-500">Sinkron real-time dari Kasir &amp; Portal</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Total Biaya Operasional</div>
          <div className="text-2xl font-semibold text-red-700 font-mono tabular-nums">
            {formatRupiah(summary.expense)}
          </div>
          <div className="text-xs text-slate-500">Upstream, fiber, dan pencairan mitra</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Laba Bersih Real-Time</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatRupiah(summary.netProfit)}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">Margin bersih: {summary.marginPct}%</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Piutang / Tagihan Tertunggak</div>
          <div className="text-2xl font-semibold text-amber-700 font-mono tabular-nums">
            {formatRupiah(summary.pendingAmount)}
          </div>
          <div className="text-xs text-slate-500">Menunggu pelunasan pelanggan</div>
        </div>
      </div>

      {/* Breakdown Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">Pendapatan per Metode Pembayaran</h3>
          <div className="space-y-3">
            {Object.entries(summary.byMethod).map(([method, val]) => {
              const pct = Math.round((val / maxMethodVal) * 100);
              return (
                <div key={method} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-700">{method}</span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {formatRupiah(val)}
                    </span>
                  </div>
                  <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-sky-600 rounded-full transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">Rekap per Pos Kategori</h3>
          <div className="divide-y divide-slate-100">
            {summary.categories.map(([cat, info]) => (
              <div key={cat} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-medium text-slate-800">{cat}</span>
                  <span className="text-slate-400 ml-2 capitalize">({info.type})</span>
                </div>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    info.type === 'pemasukan' ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {info.type === 'pemasukan' ? '+' : '-'} {formatRupiah(info.total)}
                </span>
              </div>
            ))}
            {summary.categories.length === 0 && (
              <div className="py-6 text-center text-xs text-slate-500">
                Belum ada pos keuangan tercatat.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Full Ledger Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['all', 'pemasukan', 'pengeluaran'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setFilterType(t)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors capitalize whitespace-nowrap ${
                    filterType === t
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t === 'all' ? 'Semua Jurnal' : t}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari invoice atau keterangan..."
                className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg w-60"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            Unduh CSV Laporan
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Invoice &amp; Waktu</th>
                <th className="py-3 px-4">Kategori</th>
                <th className="py-3 px-4">Keterangan</th>
                <th className="py-3 px-4">Metode</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Nominal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredTx.map((tx) => (
                <tr key={tx.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4">
                    <div className="font-mono text-xs font-semibold text-slate-900">
                      {tx.invoiceNumber}
                    </div>
                    <div className="text-xs text-slate-500">{formatTimestamp(tx.createdAt)}</div>
                  </td>
                  <td className="py-3 px-4 text-xs font-medium text-slate-700">{tx.category}</td>
                  <td className="py-3 px-4 text-slate-800">{tx.description}</td>
                  <td className="py-3 px-4 text-xs text-slate-600">{tx.paymentMethod}</td>
                  <td className="py-3 px-4">
                    <span
                      className={`text-xs font-semibold uppercase ${
                        tx.status === 'lunas'
                          ? 'text-emerald-700'
                          : tx.status === 'pending'
                          ? 'text-amber-700'
                          : 'text-red-700'
                      }`}
                    >
                      {tx.status}
                    </span>
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono font-semibold tabular-nums ${
                      tx.type === 'pemasukan' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {tx.type === 'pemasukan' ? '+' : '-'} {formatRupiah(tx.amount)}
                  </td>
                </tr>
              ))}
              {filteredTx.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                    Belum ada catatan keuangan yang cocok.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
