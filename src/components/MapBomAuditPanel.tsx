import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Cable,
  CheckCircle2,
  Crosshair,
  Download,
  Info,
  ShieldAlert,
  ZapOff,
} from 'lucide-react';
import type { AcsDevice, Customer, MikrotikRouter, NetworkNode } from '../types';
import {
  CABLE_ROLE_LABELS,
  computeOutageImpact,
  computeTopologyBomAndAudit,
  getCoreColorHex,
  type AuditSeverity,
  type OutageImpactSummary,
  type TopologyAuditIssue,
} from '../utils/fiberOptics';

interface MapBomAuditPanelProps {
  mode: 'bom' | 'audit';
  nodes: NetworkNode[];
  customers: Customer[];
  mikrotikRouters: MikrotikRouter[];
  devices: AcsDevice[];
  activeOutageSim: OutageImpactSummary | null;
  onSimulateOutage: (nodeId: string, ponPort?: string) => void;
  onClearOutageSim: () => void;
  onFocusIssue: (issue: TopologyAuditIssue) => void;
  onFixIssue: (issue: TopologyAuditIssue) => void;
}

export const MapBomAuditPanel: React.FC<MapBomAuditPanelProps> = ({
  mode,
  nodes,
  customers,
  mikrotikRouters,
  devices,
  activeOutageSim,
  onSimulateOutage,
  onClearOutageSim,
  onFocusIssue,
  onFixIssue,
}) => {
  const [severityFilter, setSeverityFilter] = useState<'ALL' | AuditSeverity>('ALL');
  const [simNodeId, setSimNodeId] = useState<string>(
    () => nodes.find((n) => n.type === 'OLT')?.id || nodes[0]?.id || ''
  );
  const [simPonPort, setSimPonPort] = useState<string>('ALL_PON');

  const { bom, issues } = useMemo(
    () => computeTopologyBomAndAudit(nodes, customers, mikrotikRouters, devices),
    [nodes, customers, mikrotikRouters, devices]
  );

  const selectedSimNode = useMemo(
    () => nodes.find((n) => n.id === simNodeId),
    [nodes, simNodeId]
  );

  const previewImpact = useMemo(() => {
    if (!simNodeId) return null;
    return computeOutageImpact(
      simNodeId,
      nodes,
      customers,
      selectedSimNode?.type === 'OLT' && simPonPort !== 'ALL_PON' ? simPonPort : undefined
    );
  }, [simNodeId, nodes, customers, selectedSimNode?.type, simPonPort]);

  const filteredIssues = useMemo(() => {
    if (severityFilter === 'ALL') return issues;
    return issues.filter((i) => i.severity === severityFilter);
  }, [issues, severityFilter]);

  const handleExportBomCsv = () => {
    const header = [
      'Segmen',
      'Dari',
      'Ke',
      'Port/PON',
      'Fungsi Kabel',
      'Kode Kabel',
      'Core',
      'Warna Tube',
      'Metode',
      'Rute (m)',
      'Slack (m)',
      'Total (m)',
      'Joint Closure',
    ];
    const rows = bom.segments.map((seg) => [
      seg.kind === 'node' ? 'Infrastruktur' : 'Drop Pelanggan',
      seg.fromCode,
      seg.toCode,
      seg.portLabel || '-',
      CABLE_ROLE_LABELS[seg.role] || seg.role,
      seg.cableCode || '-',
      seg.cores,
      seg.tubeColor || '-',
      seg.installType,
      String(seg.routeMeters),
      String(seg.slackMeters),
      String(seg.totalMeters),
      String(seg.closureCount),
    ]);
    const csv = [header, ...rows]
      .map((line) => line.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bom-jaringan-iqomedia-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (mode === 'bom') {
    const plcEntries = Object.entries(bom.plcCounts);
    return (
      <div className="space-y-4">
        {/* Top BOM Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
          <div className="p-3 bg-sky-50/70 border border-sky-200 rounded-lg">
            <div className="text-[11px] font-medium text-sky-800">Backbone &amp; Feeder</div>
            <div className="text-base font-bold text-sky-950 font-mono tabular-nums mt-0.5">
              {(bom.backboneMeters + bom.feederMeters).toLocaleString('id-ID')} m
            </div>
            <div className="text-[10px] text-sky-700 font-mono">
              BB {bom.backboneMeters}m · FD {bom.feederMeters}m
            </div>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="text-[11px] font-medium text-slate-600">Distribusi &amp; MC</div>
            <div className="text-base font-bold text-slate-900 font-mono tabular-nums mt-0.5">
              {(bom.distribusiMeters + bom.mcLinkMeters).toLocaleString('id-ID')} m
            </div>
            <div className="text-[10px] text-slate-500 font-mono">
              Dist {bom.distribusiMeters}m · MC {bom.mcLinkMeters}m
            </div>
          </div>
          <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-lg">
            <div className="text-[11px] font-medium text-emerald-800">Dropcore Pelanggan</div>
            <div className="text-base font-bold text-emerald-950 font-mono tabular-nums mt-0.5">
              {bom.dropcoreMeters.toLocaleString('id-ID')} m
            </div>
            <div className="text-[10px] text-emerald-700">
              Estimasi ~{bom.dropcoreRolls1Km} haspel/roll (1 km)
            </div>
          </div>
          <div className="p-3 bg-amber-50/60 border border-amber-200 rounded-lg">
            <div className="text-[11px] font-medium text-amber-800">Total FO + Slack</div>
            <div className="text-base font-bold text-amber-950 font-mono tabular-nums mt-0.5">
              {bom.totalAllFiberMeters.toLocaleString('id-ID')} m
            </div>
            <div className="text-[10px] text-amber-700 font-mono">
              Cadangan Slack: {bom.totalSlackMeters} m
            </div>
          </div>
          <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-lg">
            <div className="text-[11px] font-medium text-indigo-800">Joint Closure &amp; Splitter</div>
            <div className="text-base font-bold text-indigo-950 font-mono tabular-nums mt-0.5">
              {bom.totalJointClosures} JC · {bom.ratioSplitterCount} Ratio
            </div>
            <div className="text-[10px] text-indigo-700 truncate">
              {plcEntries.length > 0
                ? plcEntries.map(([k, v]) => `PLC ${k} (${v})`).join(', ')
                : 'Belum ada PLC tercatat'}
            </div>
          </div>
          <div className="p-3 bg-white border border-slate-200 rounded-lg flex flex-col justify-between">
            <div className="text-[11px] font-medium text-slate-600">Rekap CSV</div>
            <button
              type="button"
              onClick={handleExportBomCsv}
              disabled={bom.segments.length === 0}
              className="mt-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-800 disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              Export BOM
            </button>
          </div>
        </div>

        {/* Breakdown by Core Capacity */}
        {bom.metersByCoreSpec.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
            <span className="font-semibold text-slate-700 flex items-center gap-1.5 mr-1">
              <Cable className="w-3.5 h-3.5 text-sky-600" />
              Kebutuhan per Tipe Core:
            </span>
            {bom.metersByCoreSpec.map((item) => (
              <span
                key={item.coreSpec}
                className="px-2.5 py-1 bg-white border border-slate-200 rounded-md font-mono text-[11px] text-slate-800"
              >
                <strong>{item.coreSpec}</strong>: {item.meters.toLocaleString('id-ID')} m ({item.segments} segmen)
              </span>
            ))}
          </div>
        )}

        {/* Segment Schedule Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2.5 px-3 font-medium">Segmen Jalur</th>
                <th className="py-2.5 px-3 font-medium">Fungsi &amp; Kode Kabel</th>
                <th className="py-2.5 px-3 font-medium">Core &amp; Warna Tube</th>
                <th className="py-2.5 px-3 font-medium">Metode</th>
                <th className="py-2.5 px-3 font-medium text-right">Rute</th>
                <th className="py-2.5 px-3 font-medium text-right">Slack</th>
                <th className="py-2.5 px-3 font-medium text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bom.segments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    Belum ada segmen kabel terhubung. Hubungkan OLT → ODP atau Pelanggan → ODP untuk menghitung BOM otomatis.
                  </td>
                </tr>
              ) : (
                bom.segments.map((seg) => (
                  <tr key={seg.id} className="hover:bg-slate-50/70">
                    <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                      {seg.fromCode} → {seg.toCode}
                      {seg.portLabel ? (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                          {seg.portLabel}
                        </span>
                      ) : null}
                      {seg.closureCount > 0 && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-violet-50 text-violet-800 border border-violet-200">
                          {seg.closureCount} JC
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3">
                      <div className="text-slate-800">{CABLE_ROLE_LABELS[seg.role]}</div>
                      {seg.cableCode && (
                        <div className="font-mono text-[11px] text-slate-500">{seg.cableCode}</div>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px]">
                      <div className="inline-flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-slate-300 inline-block"
                          style={{ backgroundColor: getCoreColorHex(seg.tubeColor) }}
                        />
                        <span>{seg.cores}</span>
                        {seg.tubeColor ? (
                          <span className="text-slate-500">({seg.tubeColor})</span>
                        ) : null}
                      </div>
                    </td>
                    <td className="py-2 px-3 text-slate-600">{seg.installType}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                      {seg.routeMeters} m
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                      +{seg.slackMeters} m
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {seg.totalMeters} m
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // mode === 'audit'
  const critCount = issues.filter((i) => i.severity === 'critical').length;
  const warnCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  return (
    <div className="space-y-4">
      {/* Outage Simulator Box */}
      <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
              <ZapOff className="w-4 h-4 text-red-600" />
              Simulasi Dampak Gangguan / Kabel Putus (Single-Point-of-Failure)
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Pilih node atau port PON OLT untuk melihat berapa banyak node turunan dan pelanggan yang akan terdampak jika kabel/perangkat putus.
            </p>
          </div>
          {activeOutageSim && (
            <button
              type="button"
              onClick={onClearOutageSim}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 self-start"
            >
              Matikan Highlight Simulasi
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end text-xs">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Titik Gangguan (OLT / ODC / ODP / MC / Server)
            </label>
            <select
              value={simNodeId}
              onChange={(e) => {
                setSimNodeId(e.target.value);
                setSimPonPort('ALL_PON');
              }}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
            >
              <option value="">-- Pilih Node --</option>
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  [{n.type}] {n.code} — {n.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Port PON Spesifik (Jika Pilih OLT)
            </label>
            <select
              value={simPonPort}
              disabled={selectedSimNode?.type !== 'OLT'}
              onChange={(e) => setSimPonPort(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono disabled:bg-slate-100 disabled:text-slate-400"
            >
              <option value="ALL_PON">Seluruh Perangkat OLT</option>
              {selectedSimNode?.type === 'OLT' &&
                Array.from(
                  { length: Math.max(1, Math.min(32, selectedSimNode.capacityPorts || 8)) },
                  (_, idx) => `PON ${idx + 1}`
                ).map((p) => (
                  <option key={p} value={p}>
                    {p} saja
                  </option>
                ))}
            </select>
          </div>

          <button
            type="button"
            disabled={!previewImpact}
            onClick={() => {
              if (!simNodeId) return;
              onSimulateOutage(
                simNodeId,
                selectedSimNode?.type === 'OLT' && simPonPort !== 'ALL_PON' ? simPonPort : undefined
              );
            }}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-red-600 text-white font-semibold rounded-lg hover:bg-red-700 disabled:opacity-40"
          >
            <ZapOff className="w-3.5 h-3.5" />
            Highlight Dampak di Peta
          </button>
        </div>

        {previewImpact && (
          <div className="bg-white border border-red-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              Jika <strong>{previewImpact.sourceLabel}</strong> putus: terdampak{' '}
              <strong className="font-mono text-red-700">{previewImpact.impactedNodes.length} node</strong> dan{' '}
              <strong className="font-mono text-red-700">{previewImpact.impactedCustomers.length} pelanggan</strong>.
            </div>
            {previewImpact.impactedCustomers.length > 0 && (
              <div className="text-[11px] font-mono text-slate-600 truncate max-w-md">
                {previewImpact.impactedCustomers
                  .slice(0, 5)
                  .map((c) => c.fullName)
                  .join(', ')}
                {previewImpact.impactedCustomers.length > 5
                  ? ` +${previewImpact.impactedCustomers.length - 5} lainnya`
                  : ''}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Audit Issue Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              { key: 'ALL', label: `Semua (${issues.length})` },
              { key: 'critical', label: `Kritis (${critCount})` },
              { key: 'warning', label: `Peringatan (${warnCount})` },
              { key: 'info', label: `Info (${infoCount})` },
            ] as const
          ).map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setSeverityFilter(f.key)}
              className={`px-3 py-1.5 rounded-lg border font-medium transition-colors ${
                severityFilter === f.key
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Audit Issue List */}
      {filteredIssues.length === 0 ? (
        <div className="p-6 text-center border border-emerald-200 bg-emerald-50/50 rounded-xl text-xs text-emerald-800 flex flex-col items-center gap-1.5">
          <CheckCircle2 className="w-5 h-5 text-emerald-600" />
          <div className="font-semibold">Tidak ada temuan masalah pada filter ini.</div>
          <div className="text-emerald-700">Rantai topologi, port PON, dan anggaran redaman terlihat rapi.</div>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredIssues.map((issue) => (
            <div
              key={issue.id}
              className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
                issue.severity === 'critical'
                  ? 'bg-red-50/60 border-red-200'
                  : issue.severity === 'warning'
                  ? 'bg-amber-50/60 border-amber-200'
                  : 'bg-sky-50/50 border-sky-200'
              }`}
            >
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {issue.severity === 'critical' ? (
                    <ShieldAlert className="w-3.5 h-3.5 text-red-600 shrink-0" />
                  ) : issue.severity === 'warning' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  ) : (
                    <Info className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                  )}
                  <span className="font-mono text-[10px] uppercase tracking-wider font-semibold text-slate-600">
                    {issue.category}
                  </span>
                  <span className="font-semibold text-slate-900">{issue.title}</span>
                </div>
                <p className="text-slate-600 pl-5">{issue.detail}</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0 pl-5 sm:pl-0">
                {typeof issue.focusLat === 'number' && typeof issue.focusLng === 'number' && (
                  <button
                    type="button"
                    onClick={() => onFocusIssue(issue)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-slate-200 text-sky-700 rounded-lg font-medium hover:bg-sky-50"
                  >
                    <Crosshair className="w-3 h-3" />
                    Fokus Peta
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onFixIssue(issue)}
                  className="px-2.5 py-1.5 bg-slate-900 text-white rounded-lg font-medium hover:bg-slate-800"
                >
                  Perbaiki
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
