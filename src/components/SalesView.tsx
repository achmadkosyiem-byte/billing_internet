import React, { useMemo, useState } from 'react';
import { ArrowRight, Plus, X } from 'lucide-react';
import type { InternetPackage, SalesLead, SalesStage } from '../types';
import { createSalesLead, updateSalesLeadStage } from '../services/firestoreService';
import { formatRupiah } from '../utils/format';

interface SalesViewProps {
  uid: string;
  salesRepDefault: string;
  salesLeads: SalesLead[];
  packages: InternetPackage[];
}

const STAGE_NEXT: Partial<Record<SalesStage, SalesStage>> = {
  prospek: 'survey',
  survey: 'instalasi',
  instalasi: 'aktif',
};

const STAGE_LABELS: Record<SalesStage, string> = {
  prospek: 'Prospek',
  survey: 'Survey ODP',
  instalasi: 'Instalasi Fiber',
  aktif: 'Aktif / Closing',
  batal: 'Batal',
};

export const SalesView: React.FC<SalesViewProps> = ({
  uid,
  salesRepDefault,
  salesLeads,
  packages,
}) => {
  const [stageFilter, setStageFilter] = useState<'all' | SalesStage>('all');
  const [showAdd, setShowAdd] = useState(false);
  const [prospectName, setProspectName] = useState('');
  const [area, setArea] = useState('RT 01 / RW 05');
  const [pkgId, setPkgId] = useState('');
  const [repName, setRepName] = useState(salesRepDefault);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const filtered = useMemo(() => {
    if (stageFilter === 'all') return salesLeads;
    return salesLeads.filter((l) => l.stage === stageFilter);
  }, [salesLeads, stageFilter]);

  const activeLeads = salesLeads.filter((l) => l.stage === 'aktif');
  const pipelineValue = salesLeads
    .filter((l) => l.stage !== 'batal')
    .reduce((acc, l) => acc + l.estimatedFee, 0);
  const earnedBonus = activeLeads.reduce((acc, l) => acc + l.commissionAmount, 0);

  const handleAddLead = async (e: React.FormEvent) => {
    e.preventDefault();
    const pkg = packages.find((p) => p.id === (pkgId || packages[0]?.id));
    if (!pkg || !prospectName.trim()) return;
    setBusy(true);
    try {
      await createSalesLead(uid, {
        prospectName: prospectName.trim(),
        area: area.trim() || 'RW 05',
        packageId: pkg.id,
        packageName: pkg.name,
        salesRepName: repName.trim() || salesRepDefault,
        stage: 'prospek',
        estimatedFee: pkg.monthlyPrice + pkg.installationFee,
        commissionAmount: pkg.salesBonus,
        lat: -6.2312 + (Math.random() - 0.5) * 0.004,
        lng: 106.8535 + (Math.random() - 0.5) * 0.004,
        notes: notes.trim() || 'Prospek pasang baru dari lapangan',
      });
      setShowAdd(false);
      setProspectName('');
      setNotes('');
    } finally {
      setBusy(false);
    }
  };

  const handleAdvance = async (lead: SalesLead) => {
    const next = STAGE_NEXT[lead.stage];
    if (!next) return;
    setBusy(true);
    try {
      await updateSalesLeadStage(lead.id, next, lead.notes);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Total Prospek PSB</div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums">
            {salesLeads.length}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            {activeLeads.length} closing aktif
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Nilai Pipeline Pemasangan</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatRupiah(pipelineValue)}
          </div>
          <div className="text-xs text-slate-500">Estimasi PSB + iuran perdana</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">Komisi Sales Tervalidasi</div>
          <div className="text-2xl font-semibold text-emerald-700 font-mono tabular-nums">
            {formatRupiah(earnedBonus)}
          </div>
          <div className="text-xs text-slate-500">Dari prospek berstatus aktif</div>
        </div>
      </div>

      {/* Filter & Add */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(['all', 'prospek', 'survey', 'instalasi', 'aktif'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStageFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                stageFilter === st
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'all' ? 'Semua Tahap' : STAGE_LABELS[st]}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            setPkgId(packages[0]?.id || '');
            setShowAdd(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Input Prospek Sales
        </button>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Calon Pelanggan</th>
                <th className="py-3 px-4">Paket &amp; Sales</th>
                <th className="py-3 px-4 text-right">Estimasi PSB</th>
                <th className="py-3 px-4 text-right">Komisi Sales</th>
                <th className="py-3 px-4">Tahapan</th>
                <th className="py-3 px-4 text-right">Tindak Lanjut</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.map((lead) => {
                const nextStage = STAGE_NEXT[lead.stage];
                return (
                  <tr key={lead.id} className="hover:bg-slate-50">
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-slate-900">{lead.prospectName}</div>
                      <div className="text-xs text-slate-500">
                        {lead.area} · {lead.notes}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-xs font-medium text-slate-900">{lead.packageName}</div>
                      <div className="text-xs text-slate-500">Sales: {lead.salesRepName}</div>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-800">
                      {formatRupiah(lead.estimatedFee)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                      {formatRupiah(lead.commissionAmount)}
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`text-xs font-semibold ${
                          lead.stage === 'aktif'
                            ? 'text-emerald-700'
                            : lead.stage === 'instalasi'
                            ? 'text-sky-700'
                            : lead.stage === 'batal'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {STAGE_LABELS[lead.stage]}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      {nextStage ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleAdvance(lead)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md whitespace-nowrap"
                        >
                          Lanjut: {STAGE_LABELS[nextStage]}
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">Selesai</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                    Belum ada prospek pada tahapan ini.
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
              <h3 className="text-base font-semibold text-slate-900">Input Prospek Pasang Baru</h3>
              <button type="button" onClick={() => setShowAdd(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleAddLead(e)} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nama Calon Pelanggan</label>
                <input
                  required
                  type="text"
                  value={prospectName}
                  onChange={(e) => setProspectName(e.target.value)}
                  placeholder="Contoh: Kedai Kopi Nusantara"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Area / RT-RW</label>
                  <input
                    type="text"
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Nama Sales</label>
                  <input
                    type="text"
                    value={repName}
                    onChange={(e) => setRepName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Paket Diminati</label>
                <select
                  value={pkgId}
                  onChange={(e) => setPkgId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatRupiah(p.monthlyPrice)}/bln (Bonus {formatRupiah(p.salesBonus)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Catatan Survey</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Jarak dari tiang ODP terdekat..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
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
                  disabled={busy || packages.length === 0}
                  className="px-4 py-2 text-xs font-medium text-white bg-sky-600 rounded-lg hover:bg-sky-700"
                >
                  {busy ? 'Menyimpan...' : 'Simpan Prospek'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
