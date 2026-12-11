import React, { useState } from 'react';
import { Banknote, Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { MitraPartner, PartnerType } from '../types';
import {
  createPartner,
  deletePartner,
  updatePartner,
  withdrawPartnerCommission,
} from '../services/firestoreService';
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
  const [showModal, setShowModal] = useState(false);
  const [editingPartner, setEditingPartner] = useState<MitraPartner | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [area, setArea] = useState('');
  const [type, setType] = useState<PartnerType>('Reseller');
  const [sharePct, setSharePct] = useState(12);
  const [activeCustomers, setActiveCustomers] = useState(0);
  const [walletBalance, setWalletBalance] = useState(0);
  const [status, setStatus] = useState<'aktif' | 'nonaktif'>('aktif');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const totalCustomers = partners.reduce((acc, p) => acc + p.activeCustomers, 0);
  const totalWallet = partners.reduce((acc, p) => acc + p.walletBalance, 0);
  const totalEarned = partners.reduce((acc, p) => acc + p.totalCommissionEarned, 0);

  const openCreateModal = () => {
    setEditingPartner(null);
    setCode('');
    setName('');
    setArea('');
    setType('Reseller');
    setSharePct(12);
    setActiveCustomers(0);
    setWalletBalance(0);
    setStatus('aktif');
    setShowModal(true);
  };

  const openEditModal = (partner: MitraPartner) => {
    setEditingPartner(partner);
    setCode(partner.code);
    setName(partner.name);
    setArea(partner.area);
    setType(partner.type);
    setSharePct(partner.revenueSharePct);
    setActiveCustomers(partner.activeCustomers);
    setWalletBalance(partner.walletBalance);
    setStatus(partner.status);
    setConfirmDeleteId(null);
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setEditingPartner(null);
  };

  const handleSavePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = code.trim().toUpperCase();
    const cleanName = name.trim();
    if (cleanCode.length < 2 || cleanName.length < 2) return;
    setBusy(true);
    setNotice(null);
    try {
      if (editingPartner) {
        await updatePartner(editingPartner.id, {
          code: cleanCode,
          name: cleanName,
          area: area.trim() || 'Area RW 05',
          type,
          revenueSharePct: Math.min(100, Math.max(0, Number(sharePct) || 0)),
          activeCustomers: Math.max(0, Math.round(Number(activeCustomers) || 0)),
          walletBalance: Math.max(0, Math.round(Number(walletBalance) || 0)),
          status,
        });
        setNotice(`Data mitra ${cleanName} (${cleanCode}) berhasil diperbarui.`);
      } else {
        await createPartner(uid, {
          code: cleanCode,
          name: cleanName,
          area: area.trim() || 'Area RW 05',
          type,
          activeCustomers: 0,
          revenueSharePct: Math.min(100, Math.max(0, Number(sharePct) || 0)),
          walletBalance: 0,
          totalCommissionEarned: 0,
          status: 'aktif',
        });
        setNotice(`Mitra baru ${cleanName} (${cleanCode}) berhasil didaftarkan.`);
      }
      closeModal();
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePartner = async (partner: MitraPartner) => {
    setBusy(true);
    setNotice(null);
    try {
      await deletePartner(partner.id);
      setConfirmDeleteId(null);
      setNotice(`Mitra ${partner.name} (${partner.code}) berhasil dihapus.`);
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
              onClick={openCreateModal}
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
                    {isAdmin ? (
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {p.walletBalance > 0 && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleWithdraw(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md whitespace-nowrap disabled:opacity-50"
                          >
                            <Banknote className="w-3.5 h-3.5" />
                            Cairkan
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openEditModal(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap disabled:opacity-50"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        {confirmDeleteId === p.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDeletePartner(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Ya, Hapus
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmDeleteId(null)}
                              className="inline-flex items-center px-2 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmDeleteId(p.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-md whitespace-nowrap disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Hapus
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">Hanya Admin</span>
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

      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editingPartner ? `Edit Mitra · ${editingPartner.code}` : 'Daftarkan Mitra Baru'}
              </h3>
              <button type="button" onClick={closeModal} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSavePartner(e)} className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kode Mitra</label>
                  <input
                    required
                    minLength={2}
                    maxLength={32}
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="MTR-04"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono text-xs uppercase"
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
                  minLength={2}
                  maxLength={120}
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
                    maxLength={80}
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
                    min={0}
                    max={100}
                    value={sharePct}
                    onChange={(e) => setSharePct(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              </div>
              {editingPartner && (
                <div className="grid grid-cols-3 gap-3 pt-1 border-t border-slate-100">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Pelanggan</label>
                    <input
                      type="number"
                      min={0}
                      value={activeCustomers}
                      onChange={(e) => setActiveCustomers(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg tabular-nums text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Saldo (Rp)</label>
                    <input
                      type="number"
                      min={0}
                      value={walletBalance}
                      onChange={(e) => setWalletBalance(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg tabular-nums text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as 'aktif' | 'nonaktif')}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs"
                    >
                      <option value="aktif">Aktif</option>
                      <option value="nonaktif">Nonaktif</option>
                    </select>
                  </div>
                </div>
              )}
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                >
                  {busy ? 'Menyimpan...' : editingPartner ? 'Simpan Perubahan' : 'Simpan Mitra'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
