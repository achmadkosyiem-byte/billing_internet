import React, { useMemo, useState } from 'react';
import { CheckCircle2, Printer, Receipt, Search } from 'lucide-react';
import type { Customer, FinancialTransaction, PaymentMethod } from '../types';
import {
  recordKasirPayment,
  recordManualExpenseOrIncome,
} from '../services/firestoreService';
import { formatRupiah, formatTimestamp } from '../utils/format';

interface KasirViewProps {
  uid: string;
  cashierName: string;
  customers: Customer[];
  transactions: FinancialTransaction[];
}

export const KasirView: React.FC<KasirViewProps> = ({
  uid,
  cashierName,
  customers,
  transactions,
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
  const [receipt, setReceipt] = useState<{
    invoiceNumber: string;
    customerName: string;
    customerCode: string;
    packageName: string;
    amount: number;
    method: PaymentMethod;
    cashier: string;
    time: string;
  } | null>(null);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        c.pppoeUser.toLowerCase().includes(q)
      );
    });
  }, [customers, search]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const handleSelectCustomer = (c: Customer) => {
    setSelectedCustomerId(c.id);
    setCustomAmount(String(c.monthlyFee));
  };

  const handleProcessPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    const amount = Number(customAmount) || selectedCustomer.monthlyFee;
    setBusy(true);
    try {
      const invoiceNumber = await recordKasirPayment({
        uid,
        cashierName,
        customer: selectedCustomer,
        paymentMethod: payMethod,
        amount,
        category: payCategory,
        description: `${payCategory} - ${selectedCustomer.fullName} (${selectedCustomer.packageName})`,
      });
      setReceipt({
        invoiceNumber,
        customerName: selectedCustomer.fullName,
        customerCode: selectedCustomer.customerCode,
        packageName: selectedCustomer.packageName,
        amount,
        method: payMethod,
        cashier: cashierName,
        time: new Intl.DateTimeFormat('id-ID', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date()),
      });
    } finally {
      setBusy(false);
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
                  placeholder="Cari nama atau kode PLG..."
                  className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg w-60 focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                />
              </div>
            </div>

            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto border border-slate-200 rounded-lg">
              {filteredCustomers.map((c) => {
                const isSelected = c.id === selectedCustomerId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleSelectCustomer(c)}
                    className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                      isSelected ? 'bg-sky-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="text-sm font-medium text-slate-900">{c.fullName}</div>
                      <div className="text-xs text-slate-500 font-mono">
                        {c.customerCode} · {c.packageName}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-mono font-semibold text-slate-900 tabular-nums">
                        {formatRupiah(c.monthlyFee)}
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
                  {busy ? 'Memproses...' : 'Bayar & Terbitkan Struk Real-Time'}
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
              <div className="space-y-3 font-mono text-xs text-slate-800 bg-slate-50 p-4 rounded-lg border border-slate-200">
                <div className="text-center border-b border-dashed border-slate-300 pb-3">
                  <div className="font-bold text-sm text-slate-900">NUSANET OPS RT-RW NET</div>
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
            ) : (
              <div className="py-12 text-center text-xs text-slate-500">
                Pilih pelanggan dan proses pembayaran untuk menerbitkan struk otomatis ke laporan keuangan.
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
