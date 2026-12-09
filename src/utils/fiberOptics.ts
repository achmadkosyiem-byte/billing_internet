import type { Customer, NetworkNode } from '../types';

export interface LatLngPoint {
  lat: number;
  lng: number;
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
  { code: '1:99', label: 'Ratio 1:99 (Tap -20.5 dB / Thru -0.3 dB)', tapPct: 1, thruPct: 99, tapLossDb: 20.5, thruLossDb: 0.3 },
  { code: '2:98', label: 'Ratio 2:98 (Tap -17.5 dB / Thru -0.35 dB)', tapPct: 2, thruPct: 98, tapLossDb: 17.5, thruLossDb: 0.35 },
  { code: '5:95', label: 'Ratio 5:95 (Tap -13.5 dB / Thru -0.5 dB)', tapPct: 5, thruPct: 95, tapLossDb: 13.5, thruLossDb: 0.5 },
  { code: '10:90', label: 'Ratio 10:90 (Tap -10.5 dB / Thru -0.7 dB)', tapPct: 10, thruPct: 90, tapLossDb: 10.5, thruLossDb: 0.7 },
  { code: '15:85', label: 'Ratio 15:85 (Tap -8.6 dB / Thru -1.0 dB)', tapPct: 15, thruPct: 85, tapLossDb: 8.6, thruLossDb: 1.0 },
  { code: '20:80', label: 'Ratio 20:80 (Tap -7.3 dB / Thru -1.3 dB)', tapPct: 20, thruPct: 80, tapLossDb: 7.3, thruLossDb: 1.3 },
  { code: '25:75', label: 'Ratio 25:75 (Tap -6.3 dB / Thru -1.6 dB)', tapPct: 25, thruPct: 75, tapLossDb: 6.3, thruLossDb: 1.6 },
  { code: '30:70', label: 'Ratio 30:70 (Tap -5.5 dB / Thru -1.9 dB)', tapPct: 30, thruPct: 70, tapLossDb: 5.5, thruLossDb: 1.9 },
  { code: '40:60', label: 'Ratio 40:60 (Tap -4.3 dB / Thru -2.5 dB)', tapPct: 40, thruPct: 60, tapLossDb: 4.3, thruLossDb: 2.5 },
  { code: '50:50', label: 'Ratio 50:50 (Tap -3.4 dB / Thru -3.4 dB)', tapPct: 50, thruPct: 50, tapLossDb: 3.4, thruLossDb: 3.4 },
];

export const FIBER_ATTENUATION_DB_PER_KM = 0.35; // Standard G.652D @ 1310/1490nm
export const DEFAULT_SPLICE_LOSS_DB = 0.25; // Per connector/fusion splice

export function getPlcLossDb(spec?: string): number {
  if (!spec || spec === 'none') return 0;
  return PLC_SPLITTERS.find((s) => s.code === spec)?.lossDb ?? 0;
}

export function getRatioSpec(spec?: string): RatioSplitterSpec | undefined {
  if (!spec) return undefined;
  return RATIO_SPLITTERS.find((s) => s.code === spec);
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
        const lat = Number((item as { lat: unknown }).lat);
        const lng = Number((item as { lng: unknown }).lng);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          pts.push({ lat, lng });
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
  const compact = points.slice(0, 50).map((p) => [
    Number(p.lat.toFixed(6)),
    Number(p.lng.toFixed(6)),
  ]);
  const json = JSON.stringify(compact);
  if (json.length <= 2000) return json;
  // Trim if somehow approaching 2000 chars
  const trimmed = compact.slice(0, 35);
  return JSON.stringify(trimmed).slice(0, 2000);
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
  incomingDbm: number;
  dropPortDbm: number;
  thruPortDbm: number | null;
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
    const ratioLabel = `Ratio ${node.splitterSpec || '10:90'}`;
    if (node.secondaryPlcSpec && node.secondaryPlcSpec !== 'none') {
      return `${ratioLabel} + PLC ${node.secondaryPlcSpec}`;
    }
    return ratioLabel;
  }
  return 'Tanpa Splitter';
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

function getNodeOwnDropLoss(node: NetworkNode, branchOverride?: 'auto' | 'tap' | 'thru'): {
  dropLossDb: number;
  thruLossDb: number | null;
} {
  const mode = node.splitterMode || 'none';
  if (mode === 'plc') {
    const loss = getPlcLossDb(node.splitterSpec || '1:8');
    return { dropLossDb: loss, thruLossDb: null };
  }
  if (mode === 'ratio') {
    const spec = getRatioSpec(node.splitterSpec || '10:90');
    const tapLoss = spec?.tapLossDb ?? 10.5;
    const thruLoss = spec?.thruLossDb ?? 0.7;
    const secLoss =
      node.secondaryPlcSpec && node.secondaryPlcSpec !== 'none'
        ? getPlcLossDb(node.secondaryPlcSpec)
        : 0;
    if (branchOverride === 'thru') {
      return { dropLossDb: thruLoss, thruLossDb: thruLoss };
    }
    return { dropLossDb: tapLoss + secLoss, thruLossDb: thruLoss };
  }
  return { dropLossDb: 0, thruLossDb: null };
}

export function calculateNodeOpticalBudget(
  node: NetworkNode,
  nodeLookup: Record<string, NetworkNode>
): NodeOpticalEstimate {
  if (node.type === 'SERVER') {
    return {
      hasOpticalSource: false,
      oltTxPowerDbm: 0,
      incomingDbm: 0,
      dropPortDbm: 0,
      thruPortDbm: null,
      totalFiberMeters: 0,
      totalSplitterLossDb: 0,
      totalCableAndSpliceLossDb: 0,
      splitterSummary: 'Router MikroTik (Core)',
    };
  }

  const chain = getOpticalChain(node.id, nodeLookup);
  const root = chain[0];
  const oltTxPowerDbm =
    typeof root?.oltTxPowerDbm === 'number' && Number.isFinite(root.oltTxPowerDbm)
      ? root.oltTxPowerDbm
      : 7.0;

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

    let parentPassLoss = 0;
    if (parent.splitterMode === 'plc') {
      parentPassLoss = getPlcLossDb(parent.splitterSpec || '1:8');
    } else if (parent.splitterMode === 'ratio') {
      const ratioSpec = getRatioSpec(parent.splitterSpec || '10:90');
      const branch = child.parentPortBranch || 'auto';
      if (branch === 'tap') {
        parentPassLoss =
          (ratioSpec?.tapLossDb ?? 10.5) +
          (parent.secondaryPlcSpec && parent.secondaryPlcSpec !== 'none'
            ? getPlcLossDb(parent.secondaryPlcSpec)
            : 0);
      } else {
        // 'thru' or 'auto' cascades along the main feeder trunk
        parentPassLoss = ratioSpec?.thruLossDb ?? 0.7;
      }
    }

    totalCableAndSpliceLossDb += fiberLoss + spliceLoss;
    totalSplitterLossDb += parentPassLoss;
    currentDbm -= fiberLoss + spliceLoss + parentPassLoss;
  }

  const incomingDbm = Number(currentDbm.toFixed(2));
  const own = getNodeOwnDropLoss(node);
  const dropPortDbm = Number((incomingDbm - own.dropLossDb).toFixed(2));
  const thruPortDbm =
    own.thruLossDb !== null ? Number((incomingDbm - own.thruLossDb).toFixed(2)) : null;

  return {
    hasOpticalSource: chain.some((n) => n.type === 'OLT') || chain.length > 0,
    oltTxPowerDbm: Number(oltTxPowerDbm.toFixed(2)),
    incomingDbm,
    dropPortDbm,
    thruPortDbm,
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

  const odpOwn = getNodeOwnDropLoss(odp, customer.customerBranch || 'tap');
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
    odpSplitterSummary: odpBudget.splitterSummary,
  };
}
