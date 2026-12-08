import React, { useState } from 'react';
import { Banknote, Plus, X } from 'lucide-react';
import type { MitraPartner, PartnerType } from '../types';
import { createPartner, withdrawPartnerCommission } from '../services/firestoreService';
import { formatRupiah } from '../utils/format';

interface MitraViewProps {
  uid: string;
  isAdmin: boolean;
  cashierName: string;
  partners: MitraPartner[];
}

export const MitraView: React.FC<MitraViewProps> = ({
  uid,
  isAdmin,
  cashierName,
  partners,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [area, setArea] = useState('');
  const [type, setType] = useState<PartnerType>('Reseller');
  const [sharePct, setSharePct] = useState(12);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const totalCustomers = partners.reduce((acc, p) => acc + p.activeCustomers, 0);
  const totalWallet = partners.reduce((acc, p) => acc + p.walletBalance, 0);
  const totalEarned = partners.reduce((acc, p) => acc + p.totalCommissionEarned, 0);

  const handleAddPartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    setBusy(true);
    try {
      await createPartner(uid, {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        area: area.trim() || 'Area RW 05',
        type,
        activeCustomers: 0,
        revenueSharePct: Number(sharePct),
        walletBalance: 0,
        totalCommissionEarned: 0,
        status: 'aktif',
      });
      setShowAdd(false);
      setCode('');
      setName('');
      setArea('');
      setNotice('Mitra baru berhasil didaftarkan.');
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async (partner: MitraPartner) => {
    if (partner.walletBalance <= 0) return;
    setBusy(true);
    setNotice(null);
    try {
      await withdrawPartnerCommission(uid, cashierName, partner, partner.walletBalance);
      setNotice(
        `Komisi ${formatRupiah(partner.walletBalance)} untuk ${partner.name} telah dicairkan dan dicatat ke pengeluaran kas.`
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Total Mitra &amp; Kolektor</div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums">
            {partners.length}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            Mengelola {totalCustomers} pelanggan aktif
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Saldo Komisi Siap Cair</div>
          <div className="text-2xl font-semibold text-amber-700 font-mono tabular-nums">
            {formatRupiah(totalWallet)}
          </div>
          <div className="text-xs text-slate-500">Kewajiban bagi hasil berjalan</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Akumulasi Komisi Mitra</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatRupiah(totalEarned)}
          </div>
          <div className="text-xs text-slate-500">Total sepanjang operasional</div>
        </div>
      </div>

      {notice && (
        <div className="px-4 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-lg flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Daftar Mitra RT-RW Net</h3>
            <p className="text-xs text-slate-500">
              Reseller bandwidth, kolektor iuran RT, dan teknisi lapangan area
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowAdd(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Tambah Mitra
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Kode &amp; Nama Mitra</th>
                <th className="py-3 px-4">Kategori &amp; Area</th>
                <th className="py-3 px-4 text-right">Pelanggan</th>
                <th className="py-3 px-4 text-right">Bagi Hasil</th>
                <th className="py-3 px-4 text-right">Saldo Dompet</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {partners.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="py-3.5 px-4">
                    <div className="font-medium text-slate-900">{p.name}</div>
                    <div className="font-mono text-xs text-slate-500">{p.code}</div>
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="text-xs font-medium text-slate-800">{p.type}</div>
                    <div className="text-xs text-slate-500">{p.area}</div>
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-800">
                    {p.activeCustomers}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-800">
                    {p.revenueSharePct}%
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {formatRupiah(p.walletBalance)}
                  </td>
                  <td className="py-3.5 px-4">
                    <span
                      className={`text-xs font-semibold uppercase ${
                        p.status === 'aktif' ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {p.status}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    {isAdmin && p.walletBalance > 0 ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleWithdraw(p)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md whitespace-nowrap"
                      >
                        <Banknote className="w-3.5 h-3.5" />
                        Cairkan Komisi
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400">Terselesaikan</span>
                    )}
                  </td>
                </tr>
              ))}
              {partners.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                    Belum ada mitra terdaftar.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Daftarkan Mitra Baru</h3>
              <button type="button" onClick={() => setShowAdd(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleAddPartner(e)} className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kode Mitra</label>
                  <input
                    required
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="MTR-04"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kategori</label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as PartnerType)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                  >
                    <option value="Reseller">Reseller</option>
                    <option value="Kolektor">Kolektor</option>
                    <option value="Teknisi Area">Teknisi Area</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nama Mitra / Usaha</label>
                <input
                  required
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Toko Pulsa Maju"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Wilayah Tugas</label>
                  <input
                    type="text"
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    placeholder="RT 04 / RW 05"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Bagi Hasil (%)</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={sharePct}
                    onChange={(e) => setSharePct(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700"
                >
                  {busy ? 'Menyimpan...' : 'Simpan Mitra'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
