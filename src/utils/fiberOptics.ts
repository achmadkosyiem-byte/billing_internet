import type { Customer, NetworkNode, PortBranchType } from '../types';

export interface LatLngPoint {
  lat: number;
  lng: number;
  isClosure?: boolean;
  closureCode?: string;
  closureCores?: string;
}

export function normalizePonLabel(raw?: string | null): string {
  const cleaned = (raw || '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const m = cleaned.match(/^PON\s*([0-9]+(?:\s*\/\s*[0-9]+)?)$/);
  if (m) return `PON ${m[1].replace(/\s+/g, '')}`;
  return cleaned;
}

export interface PlcSplitterSpec {
  code: string;
  label: string;
  lossDb: number;
  ports: number;
}

export interface RatioSplitterSpec {
  code: string;
  label: string;
  tapPct: number;
  thruPct: number;
  tapLossDb: number;
  thruLossDb: number;
}

export const PLC_SPLITTERS: PlcSplitterSpec[] = [
  { code: '1:2', label: 'Pasif PLC 1:2 (~3.5 dB)', lossDb: 3.5, ports: 2 },
  { code: '1:4', label: 'Pasif PLC 1:4 (~7.2 dB)', lossDb: 7.2, ports: 4 },
  { code: '1:8', label: 'Pasif PLC 1:8 (~10.5 dB)', lossDb: 10.5, ports: 8 },
  { code: '1:16', label: 'Pasif PLC 1:16 (~13.8 dB)', lossDb: 13.8, ports: 16 },
  { code: '1:32', label: 'Pasif PLC 1:32 (~17.2 dB)', lossDb: 17.2, ports: 32 },
  { code: '1:64', label: 'Pasif PLC 1:64 (~20.5 dB)', lossDb: 20.5, ports: 64 },
];

export const RATIO_SPLITTERS: RatioSplitterSpec[] = [
  { code: '1:99', label: 'Ratio 1:99 (Tap -20.5 dB / Thru -0.30 dB)', tapPct: 1, thruPct: 99, tapLossDb: 20.5, thruLossDb: 0.3 },
  { code: '2:98', label: 'Ratio 2:98 (Tap -17.5 dB / Thru -0.35 dB)', tapPct: 2, thruPct: 98, tapLossDb: 17.5, thruLossDb: 0.35 },
  { code: '3:97', label: 'Ratio 3:97 (Tap -15.8 dB / Thru -0.40 dB)', tapPct: 3, thruPct: 97, tapLossDb: 15.8, thruLossDb: 0.4 },
  { code: '4:96', label: 'Ratio 4:96 (Tap -14.5 dB / Thru -0.45 dB)', tapPct: 4, thruPct: 96, tapLossDb: 14.5, thruLossDb: 0.45 },
  { code: '5:95', label: 'Ratio 5:95 (Tap -13.5 dB / Thru -0.50 dB)', tapPct: 5, thruPct: 95, tapLossDb: 13.5, thruLossDb: 0.5 },
  { code: '6:94', label: 'Ratio 6:94 (Tap -12.7 dB / Thru -0.55 dB)', tapPct: 6, thruPct: 94, tapLossDb: 12.7, thruLossDb: 0.55 },
  { code: '7:93', label: 'Ratio 7:93 (Tap -12.0 dB / Thru -0.60 dB)', tapPct: 7, thruPct: 93, tapLossDb: 12.0, thruLossDb: 0.6 },
  { code: '8:92', label: 'Ratio 8:92 (Tap -11.4 dB / Thru -0.65 dB)', tapPct: 8, thruPct: 92, tapLossDb: 11.4, thruLossDb: 0.65 },
  { code: '9:91', label: 'Ratio 9:91 (Tap -10.9 dB / Thru -0.70 dB)', tapPct: 9, thruPct: 91, tapLossDb: 10.9, thruLossDb: 0.7 },
  { code: '10:90', label: 'Ratio 10:90 (Tap -10.5 dB / Thru -0.75 dB)', tapPct: 10, thruPct: 90, tapLossDb: 10.5, thruLossDb: 0.75 },
  { code: '12:88', label: 'Ratio 12:88 (Tap -9.7 dB / Thru -0.85 dB)', tapPct: 12, thruPct: 88, tapLossDb: 9.7, thruLossDb: 0.85 },
  { code: '15:85', label: 'Ratio 15:85 (Tap -8.6 dB / Thru -1.00 dB)', tapPct: 15, thruPct: 85, tapLossDb: 8.6, thruLossDb: 1.0 },
  { code: '20:80', label: 'Ratio 20:80 (Tap -7.3 dB / Thru -1.30 dB)', tapPct: 20, thruPct: 80, tapLossDb: 7.3, thruLossDb: 1.3 },
  { code: '25:75', label: 'Ratio 25:75 (Tap -6.3 dB / Thru -1.60 dB)', tapPct: 25, thruPct: 75, tapLossDb: 6.3, thruLossDb: 1.6 },
  { code: '30:70', label: 'Ratio 30:70 (Tap -5.5 dB / Thru -1.90 dB)', tapPct: 30, thruPct: 70, tapLossDb: 5.5, thruLossDb: 1.9 },
  { code: '35:65', label: 'Ratio 35:65 (Tap -4.9 dB / Thru -2.20 dB)', tapPct: 35, thruPct: 65, tapLossDb: 4.9, thruLossDb: 2.2 },
  { code: '40:60', label: 'Ratio 40:60 (Tap -4.3 dB / Thru -2.50 dB)', tapPct: 40, thruPct: 60, tapLossDb: 4.3, thruLossDb: 2.5 },
  { code: '45:55', label: 'Ratio 45:55 (Tap -3.8 dB / Thru -2.90 dB)', tapPct: 45, thruPct: 55, tapLossDb: 3.8, thruLossDb: 2.9 },
  { code: '50:50', label: 'Ratio 50:50 (Tap -3.4 dB / Thru -3.40 dB)', tapPct: 50, thruPct: 50, tapLossDb: 3.4, thruLossDb: 3.4 },
];

export const FIBER_ATTENUATION_DB_PER_KM = 0.35; // Standard G.652D @ 1310/1490nm
export const DEFAULT_SPLICE_LOSS_DB = 0.25; // Per connector/fusion splice
export const INTERNAL_DUAL_RATIO_SPLICE_DB = 0.15; // Internal fusion splice between Ratio #1 -> Ratio #2 inside 1 ODP

export function getPlcLossDb(spec?: string): number {
  if (!spec || spec === 'none') return 0;
  return PLC_SPLITTERS.find((s) => s.code === spec)?.lossDb ?? 0;
}

export function getRatioSpec(spec?: string): RatioSplitterSpec | undefined {
  if (!spec) return undefined;
  return RATIO_SPLITTERS.find((s) => s.code === spec);
}

export function parseOltPonPowers(raw?: string): Record<string, number> {
  if (!raw || typeof raw !== 'string') return {};
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const key = k.trim().toUpperCase();
      const num = Number(v);
      if (key && Number.isFinite(num) && num >= -10 && num <= 20) {
        out[key] = Number(num.toFixed(1));
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeOltPonPowers(map: Record<string, number>): string {
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(map)) {
    const key = k.trim().toUpperCase();
    const num = Number(v);
    if (key && Number.isFinite(num) && num >= -10 && num <= 20) {
      clean[key] = Number(num.toFixed(1));
    }
  }
  const keys = Object.keys(clean);
  if (keys.length === 0) return '';
  const json = JSON.stringify(clean);
  return json.length <= 1000 ? json : json.slice(0, 1000);
}

export function getOltPonTxDbm(oltNode?: NetworkNode | null, ponPortLabel?: string | null): number {
  const defaultTx =
    typeof oltNode?.oltTxPowerDbm === 'number' && Number.isFinite(oltNode.oltTxPowerDbm)
      ? oltNode.oltTxPowerDbm
      : 7.0;
  if (!oltNode || !ponPortLabel) return defaultTx;
  const ponMap = parseOltPonPowers(oltNode.oltPonPowers);
  const key = ponPortLabel.trim().toUpperCase();
  if (key in ponMap) return ponMap[key];
  return defaultTx;
}

export function parseCableWaypoints(raw?: string): LatLngPoint[] {
  if (!raw || typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(parsed)) return [];
    const pts: LatLngPoint[] = [];
    for (const item of parsed) {
      if (pts.length >= 50) break;
      if (Array.isArray(item) && item.length >= 2) {
        const lat = Number(item[0]);
        const lng = Number(item[1]);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          pts.push({ lat, lng });
        }
      } else if (item && typeof item === 'object' && 'lat' in item && 'lng' in item) {
        const obj = item as {
          lat: unknown;
          lng: unknown;
          jc?: unknown;
          isClosure?: unknown;
          code?: unknown;
          closureCode?: unknown;
          core?: unknown;
          closureCores?: unknown;
        };
        const lat = Number(obj.lat);
        const lng = Number(obj.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          const isClosure = Boolean(obj.isClosure || obj.jc);
          const rawCode = typeof obj.closureCode === 'string' ? obj.closureCode : typeof obj.code === 'string' ? obj.code : '';
          const rawCores = typeof obj.closureCores === 'string' ? obj.closureCores : typeof obj.core === 'string' ? obj.core : '';
          pts.push({
            lat,
            lng,
            ...(isClosure ? { isClosure: true } : {}),
            ...(isClosure && rawCode.trim() ? { closureCode: rawCode.trim().slice(0, 32) } : {}),
            ...(isClosure && rawCores.trim() ? { closureCores: rawCores.trim().slice(0, 24) } : {}),
          });
        }
      }
    }
    return pts;
  } catch {
    return [];
  }
}

export function serializeCableWaypoints(points: LatLngPoint[]): string {
  if (!points.length) return '';
  const compact = points.slice(0, 50).map((p) => {
    const lat = Number(p.lat.toFixed(6));
    const lng = Number(p.lng.toFixed(6));
    if (p.isClosure) {
      return {
        lat,
        lng,
        jc: 1,
        ...(p.closureCode?.trim() ? { code: p.closureCode.trim().slice(0, 32) } : {}),
        ...(p.closureCores?.trim() ? { core: p.closureCores.trim().slice(0, 24) } : {}),
      };
    }
    return [lat, lng];
  });
  const json = JSON.stringify(compact);
  if (json.length <= 2000) return json;
  const trimmed = compact.slice(0, 35);
  return JSON.stringify(trimmed).slice(0, 2000);
}

export function countJointClosures(waypoints: LatLngPoint[]): number {
  return waypoints.filter((w) => Boolean(w.isClosure)).length;
}

export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function calculatePathLengthMeters(
  start: LatLngPoint,
  waypoints: LatLngPoint[],
  end: LatLngPoint
): number {
  const full = [start, ...waypoints, end];
  let total = 0;
  for (let i = 0; i < full.length - 1; i += 1) {
    total += haversineMeters(full[i], full[i + 1]);
  }
  return Math.round(total);
}

export type OpticalSignalGrade = 'ideal' | 'normal' | 'warning' | 'critical';

export function getOpticalSignalGrade(rxDbm: number): {
  grade: OpticalSignalGrade;
  label: string;
  badgeClass: string;
} {
  if (rxDbm > -8) {
    return {
      grade: 'warning',
      label: 'Terlalu Kuat (> -8 dBm)',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  if (rxDbm >= -22) {
    return {
      grade: 'ideal',
      label: 'Sangat Baik',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }
  if (rxDbm >= -25.5) {
    return {
      grade: 'normal',
      label: 'Normal / Aman',
      badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
    };
  }
  if (rxDbm >= -27.9) {
    return {
      grade: 'warning',
      label: 'Waspada Redaman',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  return {
    grade: 'critical',
    label: 'Kritis / Potensi LOS',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
  };
}

export interface NodeOpticalEstimate {
  hasOpticalSource: boolean;
  oltTxPowerDbm: number;
  oltSourceNodeId: string | null;
  oltSourceCode: string | null;
  oltSourcePort: string | null;
  incomingDbm: number;
  dropPortDbm: number;
  thruPortDbm: number | null;
  branch1Label: string | null;
  branch1Dbm: number | null;
  branch2Label: string | null;
  branch2Dbm: number | null;
  totalFiberMeters: number;
  totalSplitterLossDb: number;
  totalCableAndSpliceLossDb: number;
  splitterSummary: string;
}

export function formatSplitterSummary(node: NetworkNode): string {
  const mode = node.splitterMode || 'none';
  if (mode === 'plc') {
    return `Pasif PLC ${node.splitterSpec || '1:8'}`;
  }
  if (mode === 'ratio') {
    const dir = node.branch1Label ? ` (${node.branch1Label})` : '';
    const ratioLabel = `Ratio ${node.splitterSpec || '10:90'}${dir}`;
    if (node.secondaryPlcSpec && node.secondaryPlcSpec !== 'none') {
      return `${ratioLabel} + PLC ${node.secondaryPlcSpec}`;
    }
    return ratioLabel;
  }
  if (mode === 'dual_ratio') {
    const r1 = node.splitterSpec || '50:50';
    const r2 = node.secondaryRatioSpec || '20:80';
    const d1 = node.branch1Label ? ` ${node.branch1Label}` : ' Jalur 1';
    const d2 = node.branch2Label ? ` ${node.branch2Label}` : ' Jalur 2';
    const base = `2× Ratio: ${r1} (${d1.trim()}) + ${r2} (${d2.trim()})`;
    if (node.secondaryPlcSpec && node.secondaryPlcSpec !== 'none') {
      return `${base} + PLC ${node.secondaryPlcSpec}`;
    }
    return base;
  }
  return 'Tanpa Splitter';
}

export function formatBranchBadge(parent: NetworkNode, branch?: PortBranchType): string {
  const b = branch || 'auto';
  if (parent.splitterMode === 'dual_ratio') {
    const d1 = parent.branch1Label || 'Jalur 1';
    const d2 = parent.branch2Label || 'Jalur 2';
    if (b === 'ratio1_tap' || b === 'tap') return `Ratio 1 · ${d1}`;
    if (b === 'ratio1_thru') return `Ratio 1 Thru`;
    if (b === 'ratio2_tap') return `Ratio 2 Tap (Drop)`;
    return `Ratio 2 · ${d2}`;
  }
  if (parent.splitterMode === 'ratio') {
    if (b === 'tap' || b === 'ratio1_tap') return 'Tap';
    return parent.branch1Label ? `Thru · ${parent.branch1Label}` : 'Thru';
  }
  return '';
}

function getOpticalChain(
  targetNodeId: string,
  nodeLookup: Record<string, NetworkNode>
): NetworkNode[] {
  const chain: NetworkNode[] = [];
  const visited: Record<string, boolean> = {};
  let cursor: NetworkNode | undefined = nodeLookup[targetNodeId];
  while (cursor && !visited[cursor.id]) {
    visited[cursor.id] = true;
    chain.unshift(cursor);
    cursor = cursor.parentNodeId ? nodeLookup[cursor.parentNodeId] : undefined;
  }
  // Drop non-optical electrical SERVER nodes from optical PON budget start if followed by OLT
  const oltIndex = chain.findIndex((n) => n.type === 'OLT');
  if (oltIndex > 0) {
    return chain.slice(oltIndex);
  }
  return chain;
}

function resolveOltSourceFromChain(chain: NetworkNode[]): {
  oltSourceNodeId: string | null;
  oltSourceCode: string | null;
  oltSourcePort: string | null;
} {
  const oltIndex = chain.findIndex((n) => n.type === 'OLT');
  if (oltIndex === -1) {
    return { oltSourceNodeId: null, oltSourceCode: null, oltSourcePort: null };
  }
  const oltNode = chain[oltIndex];
  const directChildAfterOlt = chain[oltIndex + 1];
  const port = directChildAfterOlt?.uplinkPortLabel?.trim() || null;
  return {
    oltSourceNodeId: oltNode.id,
    oltSourceCode: oltNode.code,
    oltSourcePort: port,
  };
}

function getParentPassThroughLoss(parent: NetworkNode, childBranch?: PortBranchType): number {
  const mode = parent.splitterMode || 'none';
  const branch = childBranch || 'auto';
  if (mode === 'plc') {
    return getPlcLossDb(parent.splitterSpec || '1:8');
  }
  if (mode === 'ratio') {
    const ratioSpec = getRatioSpec(parent.splitterSpec || '10:90');
    const secPlc =
      parent.secondaryPlcSpec && parent.secondaryPlcSpec !== 'none'
        ? getPlcLossDb(parent.secondaryPlcSpec)
        : 0;
    if (branch === 'tap' || branch === 'ratio1_tap') {
      return (ratioSpec?.tapLossDb ?? 10.5) + secPlc;
    }
    return ratioSpec?.thruLossDb ?? 0.75;
  }
  if (mode === 'dual_ratio') {
    const r1 = getRatioSpec(parent.splitterSpec || '50:50');
    const r2 = getRatioSpec(parent.secondaryRatioSpec || '20:80');
    const r1Tap = r1?.tapLossDb ?? 3.4;
    const r1Thru = r1?.thruLossDb ?? 3.4;
    const r2Tap = r2?.tapLossDb ?? 7.3;
    const r2Thru = r2?.thruLossDb ?? 1.3;
    const secPlc =
      parent.secondaryPlcSpec && parent.secondaryPlcSpec !== 'none'
        ? getPlcLossDb(parent.secondaryPlcSpec)
        : 0;

    if (branch === 'ratio1_tap' || branch === 'tap') {
      return r1Tap;
    }
    if (branch === 'ratio1_thru') {
      return r1Thru;
    }
    if (branch === 'ratio2_tap') {
      return r1Thru + INTERNAL_DUAL_RATIO_SPLICE_DB + r2Tap + secPlc;
    }
    // 'ratio2_thru', 'thru', or 'auto' cascades along Ratio #2 main thru leg (Jalur 2)
    return r1Thru + INTERNAL_DUAL_RATIO_SPLICE_DB + r2Thru;
  }
  return 0;
}

function getNodeOwnDropLoss(node: NetworkNode, branchOverride?: PortBranchType): {
  dropLossDb: number;
  thruLossDb: number | null;
  branch1LossDb: number | null;
  branch2LossDb: number | null;
} {
  const mode = node.splitterMode || 'none';
  if (mode === 'plc') {
    const loss = getPlcLossDb(node.splitterSpec || '1:8');
    return { dropLossDb: loss, thruLossDb: null, branch1LossDb: null, branch2LossDb: null };
  }
  if (mode === 'ratio') {
    const spec = getRatioSpec(node.splitterSpec || '10:90');
    const tapLoss = spec?.tapLossDb ?? 10.5;
    const thruLoss = spec?.thruLossDb ?? 0.75;
    const secLoss =
      node.secondaryPlcSpec && node.secondaryPlcSpec !== 'none'
        ? getPlcLossDb(node.secondaryPlcSpec)
        : 0;
    if (branchOverride === 'thru' || branchOverride === 'ratio1_thru') {
      return {
        dropLossDb: thruLoss,
        thruLossDb: thruLoss,
        branch1LossDb: thruLoss,
        branch2LossDb: null,
      };
    }
    return {
      dropLossDb: tapLoss + secLoss,
      thruLossDb: thruLoss,
      branch1LossDb: thruLoss,
      branch2LossDb: null,
    };
  }
  if (mode === 'dual_ratio') {
    const r1 = getRatioSpec(node.splitterSpec || '50:50');
    const r2 = getRatioSpec(node.secondaryRatioSpec || '20:80');
    const r1Tap = r1?.tapLossDb ?? 3.4;
    const r1Thru = r1?.thruLossDb ?? 3.4;
    const r2Tap = r2?.tapLossDb ?? 7.3;
    const r2Thru = r2?.thruLossDb ?? 1.3;
    const secLoss =
      node.secondaryPlcSpec && node.secondaryPlcSpec !== 'none'
        ? getPlcLossDb(node.secondaryPlcSpec)
        : 0;

    const branch1LossDb = r1Tap;
    const branch2LossDb = r1Thru + INTERNAL_DUAL_RATIO_SPLICE_DB + r2Thru;
    const localDropLossDb = r1Thru + INTERNAL_DUAL_RATIO_SPLICE_DB + r2Tap + secLoss;

    if (branchOverride === 'ratio1_tap') {
      return { dropLossDb: branch1LossDb, thruLossDb: branch2LossDb, branch1LossDb, branch2LossDb };
    }
    if (branchOverride === 'ratio1_thru') {
      return { dropLossDb: r1Thru, thruLossDb: branch2LossDb, branch1LossDb, branch2LossDb };
    }
    if (branchOverride === 'ratio2_thru' || branchOverride === 'thru') {
      return { dropLossDb: branch2LossDb, thruLossDb: branch2LossDb, branch1LossDb, branch2LossDb };
    }
    return {
      dropLossDb: localDropLossDb,
      thruLossDb: branch2LossDb,
      branch1LossDb,
      branch2LossDb,
    };
  }
  return { dropLossDb: 0, thruLossDb: null, branch1LossDb: null, branch2LossDb: null };
}

export function calculateNodeOpticalBudget(
  node: NetworkNode,
  nodeLookup: Record<string, NetworkNode>
): NodeOpticalEstimate {
  if (node.type === 'SERVER') {
    return {
      hasOpticalSource: false,
      oltTxPowerDbm: 0,
      oltSourceNodeId: null,
      oltSourceCode: null,
      oltSourcePort: null,
      incomingDbm: 0,
      dropPortDbm: 0,
      thruPortDbm: null,
      branch1Label: null,
      branch1Dbm: null,
      branch2Label: null,
      branch2Dbm: null,
      totalFiberMeters: 0,
      totalSplitterLossDb: 0,
      totalCableAndSpliceLossDb: 0,
      splitterSummary: 'Router MikroTik (Core)',
    };
  }

  const chain = getOpticalChain(node.id, nodeLookup);
  const root = chain[0];
  const oltSource = resolveOltSourceFromChain(chain);
  const oltTxPowerDbm = getOltPonTxDbm(root, oltSource.oltSourcePort);

  let currentDbm = oltTxPowerDbm;
  let totalFiberMeters = 0;
  let totalSplitterLossDb = 0;
  let totalCableAndSpliceLossDb = 0;

  for (let i = 0; i < chain.length - 1; i += 1) {
    const parent = chain[i];
    const child = chain[i + 1];
    const waypoints = parseCableWaypoints(child.cableWaypoints);
    const hopMeters = calculatePathLengthMeters(
      { lat: parent.lat, lng: parent.lng },
      waypoints,
      { lat: child.lat, lng: child.lng }
    );
    totalFiberMeters += hopMeters;
    const fiberLoss = (hopMeters / 1000) * FIBER_ATTENUATION_DB_PER_KM;
    const spliceCount = typeof child.spliceCount === 'number' ? child.spliceCount : 2;
    const spliceLoss = spliceCount * DEFAULT_SPLICE_LOSS_DB;

    const parentPassLoss = getParentPassThroughLoss(parent, child.parentPortBranch);

    totalCableAndSpliceLossDb += fiberLoss + spliceLoss;
    totalSplitterLossDb += parentPassLoss;
    currentDbm -= fiberLoss + spliceLoss + parentPassLoss;
  }

  const incomingDbm = Number(currentDbm.toFixed(2));
  const own = getNodeOwnDropLoss(node);
  const dropPortDbm = Number((incomingDbm - own.dropLossDb).toFixed(2));
  const thruPortDbm =
    own.thruLossDb !== null ? Number((incomingDbm - own.thruLossDb).toFixed(2)) : null;
  const branch1Dbm =
    own.branch1LossDb !== null ? Number((incomingDbm - own.branch1LossDb).toFixed(2)) : null;
  const branch2Dbm =
    own.branch2LossDb !== null ? Number((incomingDbm - own.branch2LossDb).toFixed(2)) : null;

  const branch1Label =
    node.splitterMode === 'dual_ratio'
      ? node.branch1Label || 'Jalur 1 (Ratio #1)'
      : node.splitterMode === 'ratio'
      ? node.branch1Label || 'Jalur Thru'
      : null;
  const branch2Label =
    node.splitterMode === 'dual_ratio' ? node.branch2Label || 'Jalur 2 (Ratio #2)' : null;

  return {
    hasOpticalSource: chain.some((n) => n.type === 'OLT') || chain.length > 0,
    oltTxPowerDbm: Number(oltTxPowerDbm.toFixed(2)),
    oltSourceNodeId: oltSource.oltSourceNodeId,
    oltSourceCode: oltSource.oltSourceCode,
    oltSourcePort: oltSource.oltSourcePort,
    incomingDbm,
    dropPortDbm,
    thruPortDbm,
    branch1Label,
    branch1Dbm,
    branch2Label,
    branch2Dbm,
    totalFiberMeters,
    totalSplitterLossDb: Number((totalSplitterLossDb + own.dropLossDb).toFixed(2)),
    totalCableAndSpliceLossDb: Number(totalCableAndSpliceLossDb.toFixed(2)),
    splitterSummary: formatSplitterSummary(node),
  };
}

export interface CustomerOpticalEstimate {
  linked: boolean;
  estimatedRxDbm: number;
  dropLengthMeters: number;
  totalFiberMeters: number;
  totalLossDb: number;
  oltTxPowerDbm: number;
  oltSourceCode: string | null;
  oltSourcePort: string | null;
  odpSplitterSummary: string;
}

export function calculateCustomerOpticalBudget(
  customer: Customer,
  nodeLookup: Record<string, NetworkNode>
): CustomerOpticalEstimate {
  const odp = customer.odpId ? nodeLookup[customer.odpId] : undefined;
  if (!odp) {
    return {
      linked: false,
      estimatedRxDbm: -40,
      dropLengthMeters: 0,
      totalFiberMeters: 0,
      totalLossDb: 0,
      oltTxPowerDbm: 7,
      oltSourceCode: null,
      oltSourcePort: null,
      odpSplitterSummary: 'Belum Terhubung',
    };
  }

  const odpBudget = calculateNodeOpticalBudget(odp, nodeLookup);
  const dropWaypoints = parseCableWaypoints(customer.cableWaypoints);
  const dropLengthMeters = calculatePathLengthMeters(
    { lat: odp.lat, lng: odp.lng },
    dropWaypoints,
    { lat: customer.lat, lng: customer.lng }
  );
  const dropFiberLoss = (dropLengthMeters / 1000) * FIBER_ATTENUATION_DB_PER_KM;
  const dropConnectorsLoss = 2 * DEFAULT_SPLICE_LOSS_DB; // Fast connector ODP + Rosette ONT

  const defaultBranch: PortBranchType =
    odp.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap';
  const odpOwn = getNodeOwnDropLoss(odp, customer.customerBranch || defaultBranch);
  const rxAtOnt = Number(
    (odpBudget.incomingDbm - odpOwn.dropLossDb - dropFiberLoss - dropConnectorsLoss).toFixed(2)
  );
  const totalFiberMeters = odpBudget.totalFiberMeters + dropLengthMeters;
  const totalLossDb = Number((odpBudget.oltTxPowerDbm - rxAtOnt).toFixed(2));

  return {
    linked: true,
    estimatedRxDbm: rxAtOnt,
    dropLengthMeters,
    totalFiberMeters,
    totalLossDb,
    oltTxPowerDbm: odpBudget.oltTxPowerDbm,
    oltSourceCode: odpBudget.oltSourceCode,
    oltSourcePort: odpBudget.oltSourcePort,
    odpSplitterSummary: odpBudget.splitterSummary,
  };
}

export interface OdpPortSlotInfo {
  portNumber: number;
  status: 'available' | 'occupied';
  customerId?: string;
  customerName?: string;
  pppoeUser?: string;
  customerBranch?: PortBranchType;
}

export interface OdpPortAvailabilitySummary {
  totalPorts: number;
  usedCount: number;
  availableCount: number;
  slots: OdpPortSlotInfo[];
}

function parsePlcCapacityFromSpec(spec?: string): number {
  if (!spec || spec === 'none') return 0;
  const m = spec.match(/1\s*:\s*(\d+)/);
  if (!m) return 0;
  const val = Number(m[1]);
  return Number.isFinite(val) && val > 0 ? val : 0;
}

export function getEffectiveOdpCapacity(node?: NetworkNode | null): number {
  if (!node) return 8;
  const explicitCap =
    typeof node.capacityPorts === 'number' && Number.isFinite(node.capacityPorts) && node.capacityPorts > 0
      ? Math.round(node.capacityPorts)
      : 0;
  if (explicitCap > 0) return Math.min(1024, explicitCap);

  const plcFromPrimary = node.splitterMode === 'plc' ? parsePlcCapacityFromSpec(node.splitterSpec) : 0;
  const plcFromSecondary = parsePlcCapacityFromSpec(node.secondaryPlcSpec);
  if (plcFromSecondary > 0) return plcFromSecondary;
  if (plcFromPrimary > 0) return plcFromPrimary;
  if (node.splitterMode === 'ratio' || node.splitterMode === 'dual_ratio') return 4;
  return 8;
}

export function getOdpPortAvailability(
  odpNode: NetworkNode,
  customers: Customer[],
  excludeCustomerId?: string
): OdpPortAvailabilitySummary {
  const linked = customers.filter(
    (c) => c.odpId === odpNode.id && (!excludeCustomerId || c.id !== excludeCustomerId)
  );
  const configuredPorts = getEffectiveOdpCapacity(odpNode);
  const highestAssigned = linked.reduce((max, c) => {
    const p = typeof c.odpPortNumber === 'number' ? Math.round(c.odpPortNumber) : 0;
    return p > max ? p : max;
  }, 0);
  const totalPorts = Math.max(configuredPorts, highestAssigned, linked.length, 1);

  const slotMap = new Map<number, OdpPortSlotInfo>();
  const legacyQueue: Customer[] = [];

  for (const cust of linked) {
    const p =
      typeof cust.odpPortNumber === 'number' && Number.isFinite(cust.odpPortNumber)
        ? Math.round(cust.odpPortNumber)
        : 0;
    if (p >= 1 && p <= totalPorts && !slotMap.has(p)) {
      slotMap.set(p, {
        portNumber: p,
        status: 'occupied',
        customerId: cust.id,
        customerName: cust.fullName,
        pppoeUser: cust.pppoeUser,
        customerBranch: cust.customerBranch,
      });
    } else {
      legacyQueue.push(cust);
    }
  }

  let cursor = 1;
  for (const cust of legacyQueue) {
    while (cursor <= totalPorts && slotMap.has(cursor)) {
      cursor += 1;
    }
    if (cursor <= totalPorts) {
      slotMap.set(cursor, {
        portNumber: cursor,
        status: 'occupied',
        customerId: cust.id,
        customerName: cust.fullName,
        pppoeUser: cust.pppoeUser,
        customerBranch: cust.customerBranch,
      });
      cursor += 1;
    }
  }

  const slots: OdpPortSlotInfo[] = [];
  for (let p = 1; p <= totalPorts; p += 1) {
    const occ = slotMap.get(p);
    if (occ) {
      slots.push(occ);
    } else {
      slots.push({ portNumber: p, status: 'available' });
    }
  }

  const usedCount = slots.filter((s) => s.status === 'occupied').length;
  return {
    totalPorts,
    usedCount,
    availableCount: Math.max(0, totalPorts - usedCount),
    slots,
  };
}

export function pickFirstAvailableOdpPort(
  odpNode?: NetworkNode | null,
  customers: Customer[] = [],
  excludeCustomerId?: string
): number | undefined {
  if (!odpNode) return undefined;
  const summary = getOdpPortAvailability(odpNode, customers, excludeCustomerId);
  const freeSlot = summary.slots.find((s) => s.status === 'available');
  return freeSlot?.portNumber;
}

