import React, { useEffect, useMemo, useState } from 'react';
import type { Customer, NetworkNode, NodeType } from '../types';
import {
  calculateNodeOpticalBudget,
  formatSplitterSummary,
  getOdpPortAvailability,
  normalizePonLabel,
} from '../utils/fiberOptics';

interface CascadingOdpSelectorProps {
  nodes: NetworkNode[];
  customers: Customer[];
  selectedOdpId: string;
  onSelectOdp: (odpId: string) => void;
  excludeCustomerId?: string;
  allowedTypes?: NodeType[];
  label?: string;
  emptyOptionLabel?: string;
  required?: boolean;
  compact?: boolean;
}

const NO_OLT_KEY = '__NO_OLT__';
const NO_PON_KEY = '__NO_PON__';

interface EnrichedTargetNode {
  node: NetworkNode;
  oltId: string;
  oltCode: string;
  oltName: string;
  ponKey: string;
  ponDisplay: string;
  dropDbm: number;
}

export const CascadingOdpSelector: React.FC<CascadingOdpSelectorProps> = ({
  nodes,
  customers,
  selectedOdpId,
  onSelectOdp,
  excludeCustomerId,
  allowedTypes = ['ODP'],
  label = 'Pilih ODP Tujuan (OLT → Port PON → ODP)',
  emptyOptionLabel = '— Belum / Tidak Terhubung ke ODP —',
  required = false,
  compact = false,
}) => {
  const nodeLookup = useMemo(() => {
    const map: Record<string, NetworkNode> = {};
    for (const n of nodes) map[n.id] = n;
    return map;
  }, [nodes]);

  const oltNodes = useMemo(
    () =>
      nodes
        .filter((n) => n.type === 'OLT')
        .slice()
        .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
    [nodes]
  );

  const enrichedTargets = useMemo<EnrichedTargetNode[]>(() => {
    const allowedSet = new Set<NodeType>(allowedTypes);
    return nodes
      .filter((n) => allowedSet.has(n.type))
      .map((n) => {
        const budget = calculateNodeOpticalBudget(n, nodeLookup);
        const oltId =
          budget.oltSourceNodeId && nodeLookup[budget.oltSourceNodeId]
            ? budget.oltSourceNodeId
            : NO_OLT_KEY;
        const oltNode = oltId !== NO_OLT_KEY ? nodeLookup[oltId] : undefined;
        const normPon = normalizePonLabel(budget.oltSourcePort);
        const ponKey = oltId === NO_OLT_KEY ? NO_PON_KEY : normPon || NO_PON_KEY;
        return {
          node: n,
          oltId,
          oltCode: oltNode?.code || budget.oltSourceCode || 'Non-OLT',
          oltName: oltNode?.name || '',
          ponKey,
          ponDisplay: normPon || 'PON Belum Diatur',
          dropDbm: budget.dropPortDbm,
        };
      })
      .sort((a, b) => a.node.code.localeCompare(b.node.code, undefined, { numeric: true }));
  }, [nodes, nodeLookup, allowedTypes]);

  const currentTarget = useMemo(
    () => enrichedTargets.find((t) => t.node.id === selectedOdpId) || null,
    [enrichedTargets, selectedOdpId]
  );

  const [selectedOltId, setSelectedOltId] = useState<string>(() => {
    if (currentTarget) return currentTarget.oltId;
    if (oltNodes.length === 1) return oltNodes[0].id;
    return '';
  });

  const [selectedPonKey, setSelectedPonKey] = useState<string>(() => {
    if (currentTarget) return currentTarget.ponKey;
    return '';
  });

  // Sync OLT & PON selection cleanly whenever external selectedOdpId changes (e.g. map click or form open)
  useEffect(() => {
    if (currentTarget) {
      setSelectedOltId(currentTarget.oltId);
      setSelectedPonKey(currentTarget.ponKey);
      return;
    }
    if (!selectedOdpId) {
      setSelectedOltId((prev) => {
        if (prev && (prev === NO_OLT_KEY || oltNodes.some((o) => o.id === prev))) return prev;
        return oltNodes.length === 1 ? oltNodes[0].id : '';
      });
    }
  }, [currentTarget, selectedOdpId, oltNodes]);

  const orphanTargetsCount = useMemo(
    () => enrichedTargets.filter((t) => t.oltId === NO_OLT_KEY).length,
    [enrichedTargets]
  );

  const oltCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of enrichedTargets) {
      map.set(t.oltId, (map.get(t.oltId) || 0) + 1);
    }
    return map;
  }, [enrichedTargets]);

  const ponOptions = useMemo(() => {
    if (!selectedOltId || selectedOltId === NO_OLT_KEY) return [];
    const oltNode = nodeLookup[selectedOltId];
    const underOlt = enrichedTargets.filter((t) => t.oltId === selectedOltId);
    const byPon = new Map<string, number>();
    for (const t of underOlt) {
      byPon.set(t.ponKey, (byPon.get(t.ponKey) || 0) + 1);
    }

    const opts: Array<{ key: string; label: string; count: number }> = [];
    const seen = new Set<string>();
    const maxPorts = Math.max(1, Math.min(64, oltNode?.capacityPorts || 8));

    // Include configured OLT PON 1..N plus any custom PON labels actually used
    for (let i = 1; i <= maxPorts; i += 1) {
      const pon = `PON ${i}`;
      seen.add(pon);
      const count = byPon.get(pon) || 0;
      opts.push({
        key: pon,
        label: `${pon} (${count} ODP)`,
        count,
      });
    }

    for (const [k, count] of byPon.entries()) {
      if (k === NO_PON_KEY || seen.has(k)) continue;
      seen.add(k);
      opts.push({
        key: k,
        label: `${k} (${count} ODP)`,
        count,
      });
    }

    const noPonCount = byPon.get(NO_PON_KEY) || 0;
    if (noPonCount > 0) {
      opts.push({
        key: NO_PON_KEY,
        label: `Port PON Belum Diatur (${noPonCount} ODP)`,
        count: noPonCount,
      });
    }
    return opts;
  }, [selectedOltId, nodeLookup, enrichedTargets]);

  // If only 1 PON option actually has ODPs under the chosen OLT and none is chosen yet, keep user choice clear or auto-pick if needed
  const filteredOdps = useMemo(() => {
    if (!selectedOltId) {
      // No OLT registered at all -> show all ODPs directly so form stays usable
      return oltNodes.length === 0 ? enrichedTargets : [];
    }
    if (selectedOltId === NO_OLT_KEY) {
      return enrichedTargets.filter((t) => t.oltId === NO_OLT_KEY);
    }
    if (!selectedPonKey) return [];
    return enrichedTargets.filter(
      (t) => t.oltId === selectedOltId && t.ponKey === selectedPonKey
    );
  }, [selectedOltId, selectedPonKey, enrichedTargets, oltNodes.length]);

  const handleOltChange = (nextOltId: string) => {
    setSelectedOltId(nextOltId);
    setSelectedPonKey('');
    if (!nextOltId) {
      if (selectedOdpId) onSelectOdp('');
      return;
    }
    if (nextOltId === NO_OLT_KEY) {
      const orphans = enrichedTargets.filter((t) => t.oltId === NO_OLT_KEY);
      if (selectedOdpId && !orphans.some((t) => t.node.id === selectedOdpId)) {
        onSelectOdp('');
      }
      return;
    }
    // Check if current ODP belongs to this OLT; if not, clear it so admin picks PON -> ODP cleanly
    if (selectedOdpId) {
      const cur = enrichedTargets.find((t) => t.node.id === selectedOdpId);
      if (!cur || cur.oltId !== nextOltId) {
        onSelectOdp('');
      } else {
        setSelectedPonKey(cur.ponKey);
      }
    }
  };

  const handlePonChange = (nextPon: string) => {
    setSelectedPonKey(nextPon);
    if (!nextPon) {
      if (selectedOdpId) onSelectOdp('');
      return;
    }
    const matching = enrichedTargets.filter(
      (t) => t.oltId === selectedOltId && t.ponKey === nextPon
    );
    if (selectedOdpId && !matching.some((t) => t.node.id === selectedOdpId)) {
      onSelectOdp('');
    }
  };

  const selectCls = compact
    ? 'w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-800'
    : 'w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-800';

  if (oltNodes.length === 0) {
    return (
      <div className="space-y-1.5">
        <label className="block text-xs font-medium text-slate-700">{label}</label>
        <select
          required={required}
          value={selectedOdpId}
          onChange={(e) => onSelectOdp(e.target.value)}
          className={selectCls}
        >
          <option value="">{emptyOptionLabel}</option>
          {enrichedTargets.map((t) => {
            const avail = getOdpPortAvailability(t.node, customers, excludeCustomerId);
            return (
              <option key={t.node.id} value={t.node.id}>
                [{t.node.type}] {t.node.code} — {t.node.name} (Tersedia {avail.availableCount}/
                {avail.totalPorts} port)
              </option>
            );
          })}
        </select>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="block text-xs font-medium text-slate-700">{label}</label>
        {selectedOdpId && !required && (
          <button
            type="button"
            onClick={() => {
              onSelectOdp('');
            }}
            className="text-[11px] font-medium text-slate-500 hover:text-red-600"
          >
            Putus / Kosongkan ODP
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {/* Step 1: OLT */}
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">1. Pilih OLT</label>
          <select
            value={selectedOltId}
            onChange={(e) => handleOltChange(e.target.value)}
            className={selectCls}
          >
            <option value="">— Pilih OLT —</option>
            {oltNodes.map((olt) => (
              <option key={olt.id} value={olt.id}>
                {olt.code} — {olt.name} ({oltCountMap.get(olt.id) || 0} ODP)
              </option>
            ))}
            {orphanTargetsCount > 0 && (
              <option value={NO_OLT_KEY}>
                Tanpa OLT / Lainnya ({orphanTargetsCount})
              </option>
            )}
          </select>
        </div>

        {/* Step 2: Port PON */}
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">
            2. Pilih Port PON
          </label>
          <select
            value={selectedOltId === NO_OLT_KEY ? NO_PON_KEY : selectedPonKey}
            disabled={!selectedOltId || selectedOltId === NO_OLT_KEY}
            onChange={(e) => handlePonChange(e.target.value)}
            className={`${selectCls} disabled:bg-slate-100 disabled:text-slate-400`}
          >
            {selectedOltId === NO_OLT_KEY ? (
              <option value={NO_PON_KEY}>— Langsung Pilih Node —</option>
            ) : !selectedOltId ? (
              <option value="">— Pilih OLT dulu —</option>
            ) : (
              <>
                <option value="">— Pilih Port PON —</option>
                {ponOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </>
            )}
          </select>
        </div>

        {/* Step 3: ODP under selected OLT -> PON */}
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">
            3. Pilih ODP ({filteredOdps.length})
          </label>
          <select
            required={required}
            value={selectedOdpId}
            disabled={
              !selectedOltId ||
              (selectedOltId !== NO_OLT_KEY && !selectedPonKey)
            }
            onChange={(e) => onSelectOdp(e.target.value)}
            className={`${selectCls} disabled:bg-slate-100 disabled:text-slate-400`}
          >
            {!selectedOltId ? (
              <option value="">— Pilih OLT &amp; PON dulu —</option>
            ) : selectedOltId !== NO_OLT_KEY && !selectedPonKey ? (
              <option value="">— Pilih Port PON dulu —</option>
            ) : filteredOdps.length === 0 ? (
              <option value="">— Tidak ada ODP di {selectedPonKey} —</option>
            ) : (
              <>
                <option value="">{emptyOptionLabel}</option>
                {filteredOdps.map((t) => {
                  const avail = getOdpPortAvailability(t.node, customers, excludeCustomerId);
                  return (
                    <option key={t.node.id} value={t.node.id}>
                      {t.node.type !== 'ODP' ? `[${t.node.type}] ` : ''}
                      {t.node.code} — {t.node.name} ({avail.availableCount}/{avail.totalPorts} port · {formatSplitterSummary(t.node)})
                    </option>
                  );
                })}
              </>
            )}
          </select>
        </div>
      </div>
    </div>
  );
};
