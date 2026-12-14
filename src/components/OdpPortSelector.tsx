import React, { useMemo } from 'react';
import { CheckCircle2, Lock } from 'lucide-react';
import type { Customer, NetworkNode } from '../types';
import { formatSplitterSummary, getOdpPortAvailability } from '../utils/fiberOptics';

interface OdpPortSelectorProps {
  odpNode: NetworkNode;
  customers: Customer[];
  selectedPort?: number;
  onSelectPort: (portNumber?: number) => void;
  excludeCustomerId?: string;
  compact?: boolean;
}

export const OdpPortSelector: React.FC<OdpPortSelectorProps> = ({
  odpNode,
  customers,
  selectedPort,
  onSelectPort,
  excludeCustomerId,
  compact = false,
}) => {
  const availability = useMemo(
    () => getOdpPortAvailability(odpNode, customers, excludeCustomerId),
    [odpNode, customers, excludeCustomerId]
  );

  const availablePorts = useMemo(
    () => availability.slots.filter((s) => s.status === 'available'),
    [availability.slots]
  );

  const isSelectedOccupied = useMemo(() => {
    if (!selectedPort) return false;
    const match = availability.slots.find((s) => s.portNumber === selectedPort);
    return match?.status === 'occupied';
  }, [availability.slots, selectedPort]);

  return (
    <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-800">
            Pemilihan Port {odpNode.type} {odpNode.code}
          </div>
          <div className="text-[11px] text-slate-500">
            {formatSplitterSummary(odpNode)} · Kapasitas {availability.totalPorts} port
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] font-mono">
          <span
            className={`px-2 py-0.5 rounded font-semibold ${
              availability.availableCount > 0
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-red-50 text-red-700 border border-red-200'
            }`}
          >
            Tersedia: {availability.availableCount} / {availability.totalPorts} port
          </span>
          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600">
            Terpakai: {availability.usedCount}
          </span>
        </div>
      </div>

      {/* Dropdown pilihan cepat port tersedia */}
      <div>
        <label className="block text-[11px] font-medium text-slate-600 mb-1">
          Daftar Port Tersedia pada {odpNode.code}
        </label>
        <select
          value={selectedPort ? String(selectedPort) : ''}
          onChange={(e) => {
            const val = Number(e.target.value);
            onSelectPort(Number.isFinite(val) && val >= 1 ? val : undefined);
          }}
          className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-sky-500/30"
        >
          <option value="">
            {availablePorts.length > 0
              ? `— Otomatis pilih port tersedia (#${availablePorts[0].portNumber}) —`
              : '— Semua port terpakai (penuh) —'}
          </option>
          {availability.slots.map((slot) => (
            <option
              key={slot.portNumber}
              value={slot.portNumber}
              disabled={slot.status === 'occupied'}
            >
              Port #{slot.portNumber} —{' '}
              {slot.status === 'available'
                ? 'Tersedia (Kosong)'
                : `Terpakai (${slot.customerName || slot.pppoeUser || 'Pelanggan'})`}
            </option>
          ))}
        </select>
      </div>

      {/* Visual grid port sesuai pengaturan kapasitas ODP */}
      <div
        className={`grid gap-1.5 ${
          compact ? 'grid-cols-4 sm:grid-cols-6' : 'grid-cols-4 sm:grid-cols-8'
        }`}
      >
        {availability.slots.map((slot) => {
          const isOccupied = slot.status === 'occupied';
          const isSelected = selectedPort === slot.portNumber;
          return (
            <button
              key={slot.portNumber}
              type="button"
              disabled={isOccupied}
              onClick={() => onSelectPort(slot.portNumber)}
              title={
                isOccupied
                  ? `Port #${slot.portNumber} terpakai oleh ${slot.customerName || '-'}`
                  : `Pilih Port #${slot.portNumber} (Tersedia)`
              }
              className={`px-2 py-1.5 rounded-lg border text-left transition-all ${
                isOccupied
                  ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                  : isSelected
                    ? 'bg-sky-600 border-sky-600 text-white shadow-xs'
                    : 'bg-emerald-50/70 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-[11px] font-mono font-semibold">
                <span>P{slot.portNumber}</span>
                {isOccupied ? (
                  <Lock className="w-3 h-3 shrink-0" />
                ) : isSelected ? (
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                ) : null}
              </div>
              <div className="text-[10px] truncate mt-0.5">
                {isOccupied ? slot.customerName || 'Terpakai' : isSelected ? 'Dipilih' : 'Kosong'}
              </div>
            </button>
          );
        })}
      </div>

      {availability.availableCount === 0 && !isSelectedOccupied && (
        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
          Semua {availability.totalPorts} port pada {odpNode.code} sedang terpakai. Anda dapat menambah kapasitas port di pengaturan node ODP atau memilih ODP terdekat lainnya.
        </p>
      )}
    </div>
  );
};
