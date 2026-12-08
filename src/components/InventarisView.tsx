import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  Boxes,
  Edit3,
  PackagePlus,
  Plus,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  adjustInventoryStock,
  deleteInventoryItem,
  recordManualExpenseOrIncome,
  saveInventoryItem,
} from '../services/firestoreService';
import type { InventoryCategory, InventoryCondition, InventoryItem } from '../types';
import { formatRupiah } from '../utils/format';

interface InventarisViewProps {
  uid: string;
  cashierName: string;
  inventory: InventoryItem[];
}

const CATEGORIES: InventoryCategory[] = [
  'ONT / Modem',
  'Kabel Fiber',
  'ODP / Splitter',
  'MikroTik / Switch',
  'Aksesoris FO',
  'Lainnya',
];

const CONDITIONS: { value: InventoryCondition; label: string }[] = [
  { value: 'baru', label: 'Baru' },
  { value: 'bekas_pakai', label: 'Bekas Layak' },
  { value: 'perbaikan', label: 'Perbaikan' },
  { value: 'habis', label: 'Habis' },
];

export const InventarisView: React.FC<InventarisViewProps> = ({
  uid,
  cashierName,
  inventory,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'semua' | InventoryCategory>('semua');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  // Add / Edit modal
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<InventoryCategory>('ONT / Modem');
  const [unit, setUnit] = useState('unit');
  const [stockQty, setStockQty] = useState(1);
  const [minStock, setMinStock] = useState(3);
  const [unitPrice, setUnitPrice] = useState(185000);
  const [location, setLocation] = useState('Gudang Utama NOC');
  const [serialOrBatch, setSerialOrBatch] = useState('');
  const [condition, setCondition] = useState<InventoryCondition>('baru');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Stock mutation modal
  const [adjustTarget, setAdjustTarget] = useState<InventoryItem | null>(null);
  const [adjustMode, setAdjustMode] = useState<'masuk' | 'keluar'>('keluar');
  const [adjustQty, setAdjustQty] = useState(1);
  const [adjustNote, setAdjustNote] = useState('');
  const [recordExpense, setRecordExpense] = useState(false);
  const [adjustBusy, setAdjustBusy] = useState(false);

  const stats = useMemo(() => {
    const totalSku = inventory.length;
    const totalUnits = inventory.reduce((acc, it) => acc + it.stockQty, 0);
    const totalValue = inventory.reduce((acc, it) => acc + it.stockQty * it.unitPrice, 0);
    const lowStock = inventory.filter((it) => it.stockQty <= it.minStock).length;
    return { totalSku, totalUnits, totalValue, lowStock };
  }, [inventory]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inventory.filter((it) => {
      if (categoryFilter !== 'semua' && it.category !== categoryFilter) return false;
      if (lowStockOnly && it.stockQty > it.minStock) return false;
      if (!q) return true;
      return (
        it.sku.toLowerCase().includes(q) ||
        it.name.toLowerCase().includes(q) ||
        it.location.toLowerCase().includes(q) ||
        it.serialOrBatch.toLowerCase().includes(q)
      );
    });
  }, [inventory, search, categoryFilter, lowStockOnly]);

  const openAddModal = () => {
    setEditingId(undefined);
    setSku(`INV-${String(Date.now()).slice(-4)}`);
    setName('');
    setCategory('ONT / Modem');
    setUnit('unit');
    setStockQty(5);
    setMinStock(3);
    setUnitPrice(185000);
    setLocation('Gudang Utama NOC');
    setSerialOrBatch(`BATCH-${new Date().toISOString().slice(2, 7).replace('-', '')}`);
    setCondition('baru');
    setNotes('');
    setShowModal(true);
  };

  const openEditModal = (it: InventoryItem) => {
    setEditingId(it.id);
    setSku(it.sku);
    setName(it.name);
    setCategory(it.category);
    setUnit(it.unit);
    setStockQty(it.stockQty);
    setMinStock(it.minStock);
    setUnitPrice(it.unitPrice);
    setLocation(it.location);
    setSerialOrBatch(it.serialOrBatch);
    setCondition(it.condition);
    setNotes(it.notes);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sku.trim() || !name.trim()) return;
    setSaving(true);
    try {
      await saveInventoryItem(
        uid,
        {
          sku: sku.trim(),
          name: name.trim(),
          category,
          unit: unit.trim() || 'unit',
          stockQty: Number(stockQty) || 0,
          minStock: Number(minStock) || 0,
          unitPrice: Number(unitPrice) || 0,
          location: location.trim() || 'Gudang Utama',
          serialOrBatch: serialOrBatch.trim() || '-',
          condition,
          notes: notes.trim(),
        },
        editingId
      );
      setShowModal(false);
    } finally {
      setSaving(false);
    }
  };

  const openAdjustModal = (it: InventoryItem) => {
    setAdjustTarget(it);
    setAdjustMode('keluar');
    setAdjustQty(1);
    setAdjustNote('');
    setRecordExpense(false);
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget || adjustQty <= 0) return;
    setAdjustBusy(true);
    try {
      const delta = adjustMode === 'masuk' ? adjustQty : -adjustQty;
      const defaultNote =
        adjustMode === 'masuk'
          ? `Restock +${adjustQty} ${adjustTarget.unit}`
          : `Dipakai lapangan -${adjustQty} ${adjustTarget.unit}`;
      await adjustInventoryStock(adjustTarget, delta, adjustNote.trim() || defaultNote);

      if (adjustMode === 'masuk' && recordExpense && adjustTarget.unitPrice > 0) {
        await recordManualExpenseOrIncome({
          uid,
          cashierName,
          type: 'pengeluaran',
          category: 'Belanja Inventaris',
          description: `Pembelian ${adjustQty} ${adjustTarget.unit} ${adjustTarget.name} (${adjustTarget.sku})`,
          amount: Math.round(adjustQty * adjustTarget.unitPrice),
          paymentMethod: 'Transfer Bank',
        });
      }
      setAdjustTarget(null);
    } finally {
      setAdjustBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Jenis Barang (SKU)</span>
            <Boxes className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {stats.totalSku}
          </div>
          <div className="mt-1 text-xs text-slate-500">Terdaftar di gudang</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Kuantitas Stok</span>
            <PackagePlus className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {stats.totalUnits}
          </div>
          <div className="mt-1 text-xs text-slate-500">Gabungan unit, meter &amp; pcs</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Nilai Aset Gudang</span>
            <Wallet className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono text-slate-900 tabular-nums">
            {formatRupiah(stats.totalValue)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Valuasi stok aktif</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Peringatan Stok Menipis</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <div
            className={`mt-2 text-2xl font-bold tabular-nums ${
              stats.lowStock > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {stats.lowStock}
          </div>
          <div className="mt-1 text-xs text-slate-500">Stok di bawah batas minimum</div>
        </div>
      </div>

      {/* Filter & Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari SKU, nama perangkat, lokasi..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'semua' | InventoryCategory)}
            className="px-3 py-2 text-xs font-medium border border-slate-200 rounded-lg bg-white text-slate-700"
          >
            <option value="semua">Semua Kategori</option>
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setLowStockOnly((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
              lowStockOnly
                ? 'bg-amber-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Stok Menipis ({stats.lowStock})
          </button>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Tambah Barang
        </button>
      </div>

      {/* Inventory Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">SKU &amp; Batch</th>
                <th className="py-3 px-4">Nama Perangkat / Material</th>
                <th className="py-3 px-4">Lokasi &amp; Kondisi</th>
                <th className="py-3 px-4 text-right">Stok</th>
                <th className="py-3 px-4 text-right">Harga Satuan</th>
                <th className="py-3 px-4 text-right">Total Nilai</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    Tidak ada data barang inventaris yang sesuai filter.
                  </td>
                </tr>
              ) : (
                filtered.map((it) => {
                  const isLow = it.stockQty <= it.minStock;
                  return (
                    <tr key={it.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-slate-900">{it.sku}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {it.serialOrBatch}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{it.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {it.category}
                          {it.notes ? ` · ${it.notes}` : ''}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="text-slate-800 font-medium">{it.location}</div>
                        <div className="text-[11px] text-slate-500 capitalize">
                          {it.condition.replace('_', ' ')}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right tabular-nums">
                        <div
                          className={`font-semibold ${
                            it.stockQty === 0
                              ? 'text-red-700'
                              : isLow
                                ? 'text-amber-700'
                                : 'text-slate-900'
                          }`}
                        >
                          {it.stockQty} {it.unit}
                        </div>
                        <div className="text-[11px] text-slate-400">Min: {it.minStock}</div>
                      </td>

                      <td className="py-3 px-4 text-right font-mono text-slate-700 tabular-nums">
                        {formatRupiah(it.unitPrice)}
                      </td>

                      <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatRupiah(it.stockQty * it.unitPrice)}
                      </td>

                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openAdjustModal(it)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md whitespace-nowrap"
                          >
                            <ArrowDownUp className="w-3.5 h-3.5" />
                            Mutasi
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(it)}
                            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-md"
                            aria-label="Edit barang"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteInventoryItem(it.id)}
                            className="p-1.5 text-red-700 hover:bg-red-50 rounded-md"
                            aria-label="Hapus barang"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Item Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editingId ? 'Edit Barang Inventaris' : 'Tambah Barang Inventaris'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kode SKU</label>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kategori</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as InventoryCategory)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nama Perangkat / Material
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: ONT ZTE F670L Dual Band"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Stok Saat Ini</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={stockQty}
                    onChange={(e) => setStockQty(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Satuan</label>
                  <input
                    type="text"
                    required
                    maxLength={24}
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="unit / meter / pcs"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Batas Min.</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={minStock}
                    onChange={(e) => setMinStock(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Harga Satuan (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kondisi</label>
                  <select
                    value={condition}
                    onChange={(e) => setCondition(e.target.value as InventoryCondition)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {CONDITIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Lokasi Penyimpanan
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    No. Batch / Serial
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={serialOrBatch}
                    onChange={(e) => setSerialOrBatch(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Catatan</label>
                <input
                  type="text"
                  maxLength={240}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Barang'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Mutation Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Mutasi Stok Gudang</h3>
                <p className="text-xs text-slate-500">
                  {adjustTarget.name} · Sisa {adjustTarget.stockQty} {adjustTarget.unit}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleAdjustSubmit(e)} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustMode('keluar')}
                  className={`py-2 px-3 text-xs font-semibold rounded-lg border ${
                    adjustMode === 'keluar'
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  Barang Keluar / PSB
                </button>
                <button
                  type="button"
                  onClick={() => setAdjustMode('masuk')}
                  className={`py-2 px-3 text-xs font-semibold rounded-lg border ${
                    adjustMode === 'masuk'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  Barang Masuk / Restock
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jumlah ({adjustTarget.unit})
                </label>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  required
                  value={adjustQty}
                  onChange={(e) => setAdjustQty(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Keterangan Mutasi
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={adjustNote}
                  onChange={(e) => setAdjustNote(e.target.value)}
                  placeholder={
                    adjustMode === 'keluar'
                      ? 'Contoh: Dipasang ke pelanggan PSB RT 02'
                      : 'Contoh: Belanja supplier bulan Desember'
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              {adjustMode === 'masuk' && adjustTarget.unitPrice > 0 && (
                <label className="flex items-start gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recordExpense}
                    onChange={(e) => setRecordExpense(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-sky-600"
                  />
                  <span>
                    Catat otomatis sebagai pengeluaran di Laporan Keuangan (
                    <span className="font-mono font-semibold">
                      {formatRupiah(adjustQty * adjustTarget.unitPrice)}
                    </span>
                    )
                  </span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdjustTarget(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={adjustBusy}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                >
                  {adjustBusy ? 'Memproses...' : 'Terapkan Mutasi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
