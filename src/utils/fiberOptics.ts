import type { AcsDevice, Customer, MikrotikRouter, NetworkNode, PortBranchType } from '../types';

export interface LatLngPoint {
  lat: number;
  lng: number;
  isClosure?: boolean;
  closureCode?: string;
  closureCores?: string;
  closureType?: string;
}

export type CableRole =
  | 'uplink_mikrotik'
  | 'backbone'
  | 'feeder'
  | 'distribusi'
  | 'mc_link'
  | 'dropcore';

export type CableInstallType = 'Udara' | 'Tanam' | 'Indoor';

export interface CableSegmentMeta {
  role?: CableRole;
  cableCode?: string;
  cores?: string;
  tubeColor?: string;
  installType?: CableInstallType;
  slackMeters?: number;
  attenuationPerKm?: number;
  mcModel?: string;
  mcWavelength?: string;
  mcTxDbm?: number;
  mcPowerSource?: string;
  mcRegenerate?: boolean;
}

export interface CoreColorOption {
  name: string;
  index: number;
  hex: string;
}

export const TIA598_CORE_COLORS: CoreColorOption[] = [
  { name: 'Biru', index: 1, hex: '#2563eb' },
  { name: 'Oranye', index: 2, hex: '#ea580c' },
  { name: 'Hijau', index: 3, hex: '#16a34a' },
  { name: 'Coklat', index: 4, hex: '#92400e' },
  { name: 'Abu-abu', index: 5, hex: '#64748b' },
  { name: 'Putih', index: 6, hex: '#cbd5e1' },
  { name: 'Merah', index: 7, hex: '#dc2626' },
  { name: 'Hitam', index: 8, hex: '#0f172a' },
  { name: 'Kuning', index: 9, hex: '#eab308' },
  { name: 'Ungu', index: 10, hex: '#7c3aed' },
  { name: 'Pink', index: 11, hex: '#ec4899' },
  { name: 'Toska', index: 12, hex: '#06b6d4' },
];

export const CABLE_CORE_OPTIONS = [
  '1 Core (Dropcore)',
  '2 Core',
  '4 Core',
  '6 Core',
  '12 Core',
  '24 Core',
  '48 Core',
  '96 Core',
  'UTP Cat6',
];

export const MC_MODEL_OPTIONS = [
  'HTB-3100 A/B (100M BiDi)',
  'HTB-GS-03 A/B (Gigabit BiDi)',
  'SFP Media Converter 1.25G',
  'Switch FO Managed 4/8 SFP',
  'Converter UTP-FO Industrial',
];

export const MC_WAVELENGTH_OPTIONS = [
  'Side A (TX 1310 / RX 1550nm)',
  'Side B (TX 1550 / RX 1310nm)',
  'Dual Core 1310nm',
  'CWDM / BiDi 1.25G',
];

export const CABLE_ROLE_LABELS: Record<CableRole, string> = {
  uplink_mikrotik: 'Uplink MikroTik → OLT (SFP/LAN)',
  backbone: 'Kabel Backbone FO',
  feeder: 'Kabel Feeder (OLT → ODC/ODP)',
  distribusi: 'Kabel Distribusi (ODC/ODP Estafet)',
  mc_link: 'Jalur Media Converter (P2P FO)',
  dropcore: 'Kabel Dropcore Pelanggan',
};

export function getCoreColorHex(colorName?: string): string {
  if (!colorName) return '#0284c7';
  const norm = colorName.trim().toLowerCase();
  const found = TIA598_CORE_COLORS.find((c) => c.name.toLowerCase() === norm);
  return found?.hex ?? '#0284c7';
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

function parseRawPointsArray(arr: unknown[]): LatLngPoint[] {
  const pts: LatLngPoint[] = [];
  for (const item of arr) {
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
        jt?: unknown;
        closureType?: unknown;
      };
      const lat = Number(obj.lat);
      const lng = Number(obj.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        const isClosure = Boolean(obj.isClosure || obj.jc);
        const rawCode = typeof obj.closureCode === 'string' ? obj.closureCode : typeof obj.code === 'string' ? obj.code : '';
        const rawCores = typeof obj.closureCores === 'string' ? obj.closureCores : typeof obj.core === 'string' ? obj.core : '';
        const rawType = typeof obj.closureType === 'string' ? obj.closureType : typeof obj.jt === 'string' ? obj.jt : '';
        pts.push({
          lat,
          lng,
          ...(isClosure ? { isClosure: true } : {}),
          ...(isClosure && rawCode.trim() ? { closureCode: rawCode.trim().slice(0, 32) } : {}),
          ...(isClosure && rawCores.trim() ? { closureCores: rawCores.trim().slice(0, 24) } : {}),
          ...(isClosure && rawType.trim() ? { closureType: rawType.trim().slice(0, 24) } : {}),
        });
      }
    }
  }
  return pts;
}

export function parseCableWaypoints(raw?: string): LatLngPoint[] {
  if (!raw || typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      return parseRawPointsArray(parsed);
    }
    if (parsed && typeof parsed === 'object' && 'pts' in parsed && Array.isArray((parsed as { pts: unknown[] }).pts)) {
      return parseRawPointsArray((parsed as { pts: unknown[] }).pts);
    }
    return [];
  } catch {
    return [];
  }
}

export function parseCableMeta(raw?: string): CableSegmentMeta {
  if (!raw || typeof raw !== 'string') return {};
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('[')) return {};
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const m = (parsed as { meta?: Record<string, unknown> }).meta;
    if (!m || typeof m !== 'object') return {};

    const validRoles: CableRole[] = [
      'uplink_mikrotik',
      'backbone',
      'feeder',
      'distribusi',
      'mc_link',
      'dropcore',
    ];
    const roleRaw = typeof m.role === 'string' && validRoles.includes(m.role as CableRole)
      ? (m.role as CableRole)
      : undefined;
    const instRaw =
      m.inst === 'Udara' || m.inst === 'Tanam' || m.inst === 'Indoor'
        ? (m.inst as CableInstallType)
        : undefined;
    const slack = Number(m.slk);
    const atten = Number(m.att);
    const mcTx = Number(m.mcTx);

    return {
      ...(roleRaw ? { role: roleRaw } : {}),
      ...(typeof m.cc === 'string' && m.cc.trim() ? { cableCode: m.cc.trim().slice(0, 36) } : {}),
      ...(typeof m.cores === 'string' && m.cores.trim() ? { cores: m.cores.trim().slice(0, 24) } : {}),
      ...(typeof m.tc === 'string' && m.tc.trim() ? { tubeColor: m.tc.trim().slice(0, 24) } : {}),
      ...(instRaw ? { installType: instRaw } : {}),
      ...(Number.isFinite(slack) && slack >= 0 && slack <= 1000 ? { slackMeters: Math.round(slack) } : {}),
      ...(Number.isFinite(atten) && atten >= 0.1 && atten <= 2.0 ? { attenuationPerKm: Number(atten.toFixed(2)) } : {}),
      ...(typeof m.mcT === 'string' && m.mcT.trim() ? { mcModel: m.mcT.trim().slice(0, 48) } : {}),
      ...(typeof m.mcW === 'string' && m.mcW.trim() ? { mcWavelength: m.mcW.trim().slice(0, 40) } : {}),
      ...(Number.isFinite(mcTx) && mcTx >= -20 && mcTx <= 15 ? { mcTxDbm: Number(mcTx.toFixed(1)) } : {}),
      ...(typeof m.mcPwr === 'string' && m.mcPwr.trim() ? { mcPowerSource: m.mcPwr.trim().slice(0, 36) } : {}),
      ...(m.mcReg ? { mcRegenerate: true } : {}),
    };
  } catch {
    return {};
  }
}

function hasCableMetaContent(meta?: CableSegmentMeta): boolean {
  if (!meta) return false;
  return Boolean(
    meta.role ||
      meta.cableCode?.trim() ||
      meta.cores?.trim() ||
      meta.tubeColor?.trim() ||
      meta.installType ||
      (typeof meta.slackMeters === 'number' && meta.slackMeters > 0) ||
      (typeof meta.attenuationPerKm === 'number' && meta.attenuationPerKm !== FIBER_ATTENUATION_DB_PER_KM) ||
      meta.mcModel?.trim() ||
      meta.mcWavelength?.trim() ||
      typeof meta.mcTxDbm === 'number' ||
      meta.mcPowerSource?.trim() ||
      meta.mcRegenerate
  );
}

function compactWaypointsArray(points: LatLngPoint[]) {
  return points.slice(0, 50).map((p) => {
    const lat = Number(p.lat.toFixed(6));
    const lng = Number(p.lng.toFixed(6));
    if (p.isClosure) {
      return {
        lat,
        lng,
        jc: 1,
        ...(p.closureCode?.trim() ? { code: p.closureCode.trim().slice(0, 32) } : {}),
        ...(p.closureCores?.trim() ? { core: p.closureCores.trim().slice(0, 24) } : {}),
        ...(p.closureType?.trim() ? { jt: p.closureType.trim().slice(0, 24) } : {}),
      };
    }
    return [lat, lng];
  });
}

export function serializeCableData(points: LatLngPoint[], meta?: CableSegmentMeta): string {
  const cleanPts = compactWaypointsArray(points);
  if (!hasCableMetaContent(meta)) {
    if (!cleanPts.length) return '';
    const json = JSON.stringify(cleanPts);
    if (json.length <= 2000) return json;
    return JSON.stringify(cleanPts.slice(0, 35)).slice(0, 2000);
  }

  const m: Record<string, unknown> = {};
  if (meta?.role) m.role = meta.role;
  if (meta?.cableCode?.trim()) m.cc = meta.cableCode.trim().slice(0, 36);
  if (meta?.cores?.trim()) m.cores = meta.cores.trim().slice(0, 24);
  if (meta?.tubeColor?.trim()) m.tc = meta.tubeColor.trim().slice(0, 24);
  if (meta?.installType) m.inst = meta.installType;
  if (typeof meta?.slackMeters === 'number' && meta.slackMeters > 0) {
    m.slk = Math.min(1000, Math.round(meta.slackMeters));
  }
  if (
    typeof meta?.attenuationPerKm === 'number' &&
    Number.isFinite(meta.attenuationPerKm) &&
    meta.attenuationPerKm > 0
  ) {
    m.att = Number(meta.attenuationPerKm.toFixed(2));
  }
  if (meta?.mcModel?.trim()) m.mcT = meta.mcModel.trim().slice(0, 48);
  if (meta?.mcWavelength?.trim()) m.mcW = meta.mcWavelength.trim().slice(0, 40);
  if (typeof meta?.mcTxDbm === 'number' && Number.isFinite(meta.mcTxDbm)) {
    m.mcTx = Number(meta.mcTxDbm.toFixed(1));
  }
  if (meta?.mcPowerSource?.trim()) m.mcPwr = meta.mcPowerSource.trim().slice(0, 36);
  if (meta?.mcRegenerate) m.mcReg = 1;

  for (let limitCount = cleanPts.length; limitCount >= 0; limitCount -= 5) {
    const candidate = JSON.stringify({
      pts: cleanPts.slice(0, limitCount),
      meta: m,
    });
    if (candidate.length <= 2000) return candidate;
  }
  return JSON.stringify({ pts: [], meta: m }).slice(0, 2000);
}

export function serializeCableWaypoints(points: LatLngPoint[], existingRawForMeta?: string): string {
  const existingMeta = existingRawForMeta ? parseCableMeta(existingRawForMeta) : {};
  return serializeCableData(points, existingMeta);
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
  signalMode: 'pon' | 'mc_p2p' | 'electrical';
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
  const meta = parseCableMeta(node.cableWaypoints);
  if (node.type === 'MC' && (!node.splitterMode || node.splitterMode === 'none')) {
    return meta.mcModel ? meta.mcModel : 'Media Converter P2P';
  }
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
  // If chain contains an active MC regenerator after SERVER or an OLT, slice accordingly
  const oltIndex = chain.findIndex((n) => n.type === 'OLT');
  if (oltIndex > 0) {
    return chain.slice(oltIndex);
  }
  // If started at SERVER (MikroTik electrical) followed by MC/ODP/ODC, keep SERVER as physical start
  // unless we only want optical hops downstream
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
      signalMode: 'electrical',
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
  const hasOlt = chain.some((n) => n.type === 'OLT');
  const rootMeta = root ? parseCableMeta(root.cableWaypoints) : {};
  const isMcRoot = !hasOlt && (root?.type === 'MC' || root?.type === 'SERVER' || chain.some((n) => n.type === 'MC'));
  const firstMc = chain.find((n) => n.type === 'MC');
  const firstMcMeta = firstMc ? parseCableMeta(firstMc.cableWaypoints) : {};

  let oltTxPowerDbm = hasOlt
    ? getOltPonTxDbm(root, oltSource.oltSourcePort)
    : isMcRoot
    ? typeof firstMcMeta.mcTxDbm === 'number'
      ? firstMcMeta.mcTxDbm
      : typeof rootMeta.mcTxDbm === 'number'
      ? rootMeta.mcTxDbm
      : -3.0
    : 7.0;

  let currentDbm = oltTxPowerDbm;
  let totalFiberMeters = 0;
  let totalSplitterLossDb = 0;
  let totalCableAndSpliceLossDb = 0;

  for (let i = 0; i < chain.length - 1; i += 1) {
    const parent = chain[i];
    const child = chain[i + 1];
    const childMeta = parseCableMeta(child.cableWaypoints);
    const waypoints = parseCableWaypoints(child.cableWaypoints);
    const slackMeters = childMeta.slackMeters || 0;
    const rawMeters = calculatePathLengthMeters(
      { lat: parent.lat, lng: parent.lng },
      waypoints,
      { lat: child.lat, lng: child.lng }
    );
    const hopMeters = rawMeters + slackMeters;
    totalFiberMeters += hopMeters;

    const attenRate =
      typeof childMeta.attenuationPerKm === 'number' && childMeta.attenuationPerKm > 0
        ? childMeta.attenuationPerKm
        : FIBER_ATTENUATION_DB_PER_KM;
    const fiberLoss = (hopMeters / 1000) * attenRate;
    const spliceCount = typeof child.spliceCount === 'number' ? child.spliceCount : 2;
    const spliceLoss = spliceCount * DEFAULT_SPLICE_LOSS_DB;

    // If an active MC regenerates from electrical SERVER / previous active MC:
    if (parent.type === 'SERVER' && child.type === 'MC') {
      const mcTx = typeof childMeta.mcTxDbm === 'number' ? childMeta.mcTxDbm : -3.0;
      oltTxPowerDbm = mcTx;
      currentDbm = mcTx - fiberLoss - spliceLoss;
      totalCableAndSpliceLossDb += fiberLoss + spliceLoss;
      continue;
    }

    if (parent.type === 'MC' && childMeta.mcRegenerate) {
      const mcTx = typeof childMeta.mcTxDbm === 'number' ? childMeta.mcTxDbm : -3.0;
      currentDbm = mcTx - fiberLoss - spliceLoss;
      totalCableAndSpliceLossDb += fiberLoss + spliceLoss;
      continue;
    }

    const parentPassLoss = getParentPassThroughLoss(parent, child.parentPortBranch);
    totalCableAndSpliceLossDb += fiberLoss + spliceLoss;
    totalSplitterLossDb += parentPassLoss;
    currentDbm -= fiberLoss + spliceLoss + parentPassLoss;
  }

  // If this node itself is a standalone MC (no parent or direct SERVER) with no optical hops yet
  if (chain.length === 1 && node.type === 'MC') {
    const mcMeta = parseCableMeta(node.cableWaypoints);
    const tx = typeof mcMeta.mcTxDbm === 'number' ? mcMeta.mcTxDbm : -3.0;
    currentDbm = tx;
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
    hasOpticalSource: chain.some((n) => n.type === 'OLT' || n.type === 'MC') || chain.length > 0,
    signalMode: hasOlt ? 'pon' : isMcRoot ? 'mc_p2p' : 'pon',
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
  signalMode: 'pon' | 'mc_p2p';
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
      signalMode: 'pon',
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
  const dropMeta = parseCableMeta(customer.cableWaypoints);
  const rawDropMeters = calculatePathLengthMeters(
    { lat: odp.lat, lng: odp.lng },
    dropWaypoints,
    { lat: customer.lat, lng: customer.lng }
  );
  const dropLengthMeters = rawDropMeters + (dropMeta.slackMeters || 0);
  const attenRate =
    typeof dropMeta.attenuationPerKm === 'number' && dropMeta.attenuationPerKm > 0
      ? dropMeta.attenuationPerKm
      : FIBER_ATTENUATION_DB_PER_KM;
  const dropFiberLoss = (dropLengthMeters / 1000) * attenRate;
  const dropConnectorsLoss = 2 * DEFAULT_SPLICE_LOSS_DB; // Fast connector ODP + Rosette ONT/MC

  const defaultBranch: PortBranchType =
    odp.splitterMode === 'dual_ratio' ? 'ratio2_tap' : 'tap';
  const odpOwn = getNodeOwnDropLoss(odp, customer.customerBranch || defaultBranch);
  const baseDbm = odp.type === 'MC' && odpBudget.signalMode === 'mc_p2p' ? odpBudget.dropPortDbm : odpBudget.incomingDbm - odpOwn.dropLossDb;
  const rxAtOnt = Number((baseDbm - dropFiberLoss - dropConnectorsLoss).toFixed(2));
  const totalFiberMeters = odpBudget.totalFiberMeters + dropLengthMeters;
  const totalLossDb = Number((odpBudget.oltTxPowerDbm - rxAtOnt).toFixed(2));

  return {
    linked: true,
    signalMode: odpBudget.signalMode === 'mc_p2p' ? 'mc_p2p' : 'pon',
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

// --- End-to-End Trace, BOM, Audit & Outage Simulation Utilities ---

export interface TraceHopDetail {
  id: string;
  kind: 'node' | 'customer';
  nodeType?: NetworkNode['type'];
  code: string;
  name: string;
  portLabel?: string;
  cableRole?: CableRole;
  cableCode?: string;
  cores?: string;
  tubeColor?: string;
  installType?: CableInstallType;
  lengthMeters: number;
  slackMeters: number;
  closureCount: number;
  closureCodes: string[];
  splitterText?: string;
  powerDbmLabel: string;
  rawPowerDbm?: number;
}

export interface FullChainTraceResult {
  targetLabel: string;
  nodeIds: string[];
  customerId?: string;
  hops: TraceHopDetail[];
  totalFiberMeters: number;
  totalClosures: number;
  oltSourceCode?: string | null;
  oltSourcePort?: string | null;
  finalRxDbm?: number;
}

export function buildFullChainTrace(
  target: { kind: 'node'; nodeId: string } | { kind: 'customer'; customer: Customer },
  nodeLookup: Record<string, NetworkNode>
): FullChainTraceResult | null {
  const startNodeId = target.kind === 'node' ? target.nodeId : target.customer.odpId;
  const chain: NetworkNode[] = [];
  if (startNodeId) {
    const visited: Record<string, boolean> = {};
    let cursor: NetworkNode | undefined = nodeLookup[startNodeId];
    while (cursor && !visited[cursor.id]) {
      visited[cursor.id] = true;
      chain.unshift(cursor);
      cursor = cursor.parentNodeId ? nodeLookup[cursor.parentNodeId] : undefined;
    }
  }
  if (chain.length === 0 && target.kind === 'node') return null;

  const hops: TraceHopDetail[] = [];
  let totalFiberMeters = 0;
  let totalClosures = 0;

  for (let i = 0; i < chain.length; i += 1) {
    const node = chain[i];
    const parent = i > 0 ? chain[i - 1] : undefined;
    const optics = calculateNodeOpticalBudget(node, nodeLookup);
    const meta = parseCableMeta(node.cableWaypoints);
    const wps = parseCableWaypoints(node.cableWaypoints);
    const jcs = wps.filter((w) => Boolean(w.isClosure));
    const jcCodes = jcs.map((w, idx) => w.closureCode || `JC-${idx + 1}`);
    const segMeters = parent
      ? calculatePathLengthMeters(
          { lat: parent.lat, lng: parent.lng },
          wps,
          { lat: node.lat, lng: node.lng }
        )
      : 0;
    const slackMeters = parent ? meta.slackMeters || 0 : 0;
    totalFiberMeters += segMeters + slackMeters;
    totalClosures += jcs.length;

    let powerDbmLabel = 'Core IP / MikroTik';
    if (node.type === 'OLT') {
      const nextChild = chain[i + 1];
      const ponPort = nextChild?.uplinkPortLabel?.trim() || 'PON 1';
      const tx = getOltPonTxDbm(node, ponPort);
      powerDbmLabel = `TX ${ponPort}: ${tx >= 0 ? `+${tx}` : tx} dBm`;
    } else if (node.type !== 'SERVER') {
      powerDbmLabel = `Masuk ${optics.incomingDbm} dBm · Drop ${optics.dropPortDbm} dBm`;
    }

    hops.push({
      id: node.id,
      kind: 'node',
      nodeType: node.type,
      code: node.code,
      name: node.name,
      portLabel: node.uplinkPortLabel,
      cableRole: meta.role,
      cableCode: meta.cableCode,
      cores: meta.cores,
      tubeColor: meta.tubeColor,
      installType: meta.installType,
      lengthMeters: segMeters,
      slackMeters,
      closureCount: jcs.length,
      closureCodes: jcCodes,
      splitterText: node.type !== 'SERVER' && node.type !== 'OLT' ? optics.splitterSummary : undefined,
      powerDbmLabel,
      rawPowerDbm: node.type === 'SERVER' ? undefined : optics.dropPortDbm,
    });
  }

  let finalRxDbm: number | undefined;
  let oltSourceCode: string | null = null;
  let oltSourcePort: string | null = null;

  if (chain.length > 0) {
    const lastOpt = calculateNodeOpticalBudget(chain[chain.length - 1], nodeLookup);
    oltSourceCode = lastOpt.oltSourceCode;
    oltSourcePort = lastOpt.oltSourcePort;
    finalRxDbm = lastOpt.dropPortDbm;
  }

  if (target.kind === 'customer') {
    const cust = target.customer;
    const odp = cust.odpId ? nodeLookup[cust.odpId] : undefined;
    const cOpt = calculateCustomerOpticalBudget(cust, nodeLookup);
    const wps = parseCableWaypoints(cust.cableWaypoints);
    const meta = parseCableMeta(cust.cableWaypoints);
    const rawMeters = odp
      ? calculatePathLengthMeters(
          { lat: odp.lat, lng: odp.lng },
          wps,
          { lat: cust.lat, lng: cust.lng }
        )
      : 0;
    const slackMeters = meta.slackMeters || 0;
    totalFiberMeters += rawMeters + slackMeters;
    finalRxDbm = cOpt.linked ? cOpt.estimatedRxDbm : undefined;
    oltSourceCode = cOpt.oltSourceCode;
    oltSourcePort = cOpt.oltSourcePort;

    hops.push({
      id: cust.id,
      kind: 'customer',
      code: cust.customerCode,
      name: cust.fullName,
      portLabel: cust.odpPortNumber ? `Port #${cust.odpPortNumber}` : undefined,
      cableRole: 'dropcore',
      cableCode: meta.cableCode,
      cores: meta.cores || '1 Core (Dropcore)',
      tubeColor: meta.tubeColor,
      installType: meta.installType || 'Udara',
      lengthMeters: rawMeters,
      slackMeters,
      closureCount: 0,
      closureCodes: [],
      powerDbmLabel: cOpt.linked ? `Est. RX ONT: ${cOpt.estimatedRxDbm} dBm` : 'Belum terhubung ODP',
      rawPowerDbm: cOpt.linked ? cOpt.estimatedRxDbm : undefined,
    });
  }

  const lastHop = hops[hops.length - 1];
  return {
    targetLabel: `${lastHop?.code || ''} · ${lastHop?.name || ''}`,
    nodeIds: chain.map((n) => n.id),
    customerId: target.kind === 'customer' ? target.customer.id : undefined,
    hops,
    totalFiberMeters,
    totalClosures,
    oltSourceCode,
    oltSourcePort,
    finalRxDbm,
  };
}

export interface TopologyCableSegmentSummary {
  id: string;
  kind: 'node' | 'customer';
  fromCode: string;
  toCode: string;
  portLabel?: string;
  role: CableRole;
  cableCode?: string;
  cores: string;
  tubeColor?: string;
  installType: CableInstallType;
  routeMeters: number;
  slackMeters: number;
  totalMeters: number;
  closureCount: number;
}

export interface TopologyBomSummary {
  backboneMeters: number;
  feederMeters: number;
  distribusiMeters: number;
  mcLinkMeters: number;
  dropcoreMeters: number;
  totalSlackMeters: number;
  totalAllFiberMeters: number;
  dropcoreRolls1Km: number;
  metersByCoreSpec: Array<{ coreSpec: string; meters: number; segments: number }>;
  nodeCounts: Record<NetworkNode['type'], number>;
  totalJointClosures: number;
  plcCounts: Record<string, number>;
  ratioSplitterCount: number;
  linkedCustomersCount: number;
  segments: TopologyCableSegmentSummary[];
}

export type AuditSeverity = 'critical' | 'warning' | 'info';

export interface TopologyAuditIssue {
  id: string;
  severity: AuditSeverity;
  category: string;
  title: string;
  detail: string;
  focusLat?: number;
  focusLng?: number;
  targetKind?: 'node' | 'customer' | 'router';
  targetId?: string;
}

export function computeTopologyBomAndAudit(
  nodes: NetworkNode[],
  customers: Customer[],
  mikrotikRouters: MikrotikRouter[],
  devices: AcsDevice[] = []
): { bom: TopologyBomSummary; issues: TopologyAuditIssue[] } {
  const nodeLookup: Record<string, NetworkNode> = {};
  for (const n of nodes) nodeLookup[n.id] = n;

  const nodeCounts: Record<NetworkNode['type'], number> = {
    SERVER: 0,
    OLT: 0,
    ODC: 0,
    ODP: 0,
    MC: 0,
    AP: 0,
  };
  const plcCounts: Record<string, number> = {};
  const coreMetersMap = new Map<string, { meters: number; segments: number }>();
  const segments: TopologyCableSegmentSummary[] = [];

  let backboneMeters = 0;
  let feederMeters = 0;
  let distribusiMeters = 0;
  let mcLinkMeters = 0;
  let dropcoreMeters = 0;
  let totalSlackMeters = 0;
  let totalJointClosures = 0;
  let ratioSplitterCount = 0;

  const addCoreLength = (coreSpec: string, meters: number) => {
    const prev = coreMetersMap.get(coreSpec) || { meters: 0, segments: 0 };
    coreMetersMap.set(coreSpec, {
      meters: prev.meters + meters,
      segments: prev.segments + 1,
    });
  };

  for (const n of nodes) {
    nodeCounts[n.type] = (nodeCounts[n.type] || 0) + 1;
    if (n.splitterMode === 'plc' && n.splitterSpec) {
      plcCounts[n.splitterSpec] = (plcCounts[n.splitterSpec] || 0) + 1;
    } else if (n.splitterMode === 'ratio' || n.splitterMode === 'dual_ratio') {
      ratioSplitterCount += n.splitterMode === 'dual_ratio' ? 2 : 1;
      if (n.secondaryPlcSpec && n.secondaryPlcSpec !== 'none') {
        plcCounts[n.secondaryPlcSpec] = (plcCounts[n.secondaryPlcSpec] || 0) + 1;
      }
    }

    if (n.parentNodeId && nodeLookup[n.parentNodeId]) {
      const parent = nodeLookup[n.parentNodeId];
      const wps = parseCableWaypoints(n.cableWaypoints);
      const meta = parseCableMeta(n.cableWaypoints);
      const routeMeters = calculatePathLengthMeters(
        { lat: parent.lat, lng: parent.lng },
        wps,
        { lat: n.lat, lng: n.lng }
      );
      const slackMeters = meta.slackMeters || 0;
      const totalMeters = routeMeters + slackMeters;
      const jcCount = countJointClosures(wps);

      const defaultRole: CableRole =
        n.type === 'OLT' && parent.type === 'SERVER'
          ? 'uplink_mikrotik'
          : n.type === 'MC' || parent.type === 'MC'
          ? 'mc_link'
          : parent.type === 'OLT' && n.type === 'ODC'
          ? 'backbone'
          : parent.type === 'OLT'
          ? 'feeder'
          : 'distribusi';
      const role = meta.role || defaultRole;
      const cores =
        meta.cores ||
        (role === 'backbone'
          ? '24 Core'
          : role === 'feeder'
          ? '12 Core'
          : role === 'mc_link'
          ? '2 Core'
          : role === 'uplink_mikrotik'
          ? 'Patchcord SFP/UTP'
          : '4 Core');
      const installType = meta.installType || (role === 'uplink_mikrotik' ? 'Indoor' : 'Udara');

      totalSlackMeters += slackMeters;
      totalJointClosures += jcCount;

      if (role === 'backbone') backboneMeters += totalMeters;
      else if (role === 'feeder') feederMeters += totalMeters;
      else if (role === 'mc_link') mcLinkMeters += totalMeters;
      else if (role === 'distribusi') distribusiMeters += totalMeters;

      addCoreLength(cores, totalMeters);
      segments.push({
        id: `node:${n.id}`,
        kind: 'node',
        fromCode: parent.code,
        toCode: n.code,
        portLabel: n.uplinkPortLabel,
        role,
        cableCode: meta.cableCode,
        cores,
        tubeColor: meta.tubeColor,
        installType,
        routeMeters,
        slackMeters,
        totalMeters,
        closureCount: jcCount,
      });
    }
  }

  let linkedCustomersCount = 0;
  for (const cust of customers) {
    if (!cust.odpId || !nodeLookup[cust.odpId]) continue;
    linkedCustomersCount += 1;
    const odp = nodeLookup[cust.odpId];
    const wps = parseCableWaypoints(cust.cableWaypoints);
    const meta = parseCableMeta(cust.cableWaypoints);
    const routeMeters = calculatePathLengthMeters(
      { lat: odp.lat, lng: odp.lng },
      wps,
      { lat: cust.lat, lng: cust.lng }
    );
    const slackMeters = meta.slackMeters || 0;
    const totalMeters = routeMeters + slackMeters;
    const cores = meta.cores || '1 Core (Dropcore)';

    dropcoreMeters += totalMeters;
    totalSlackMeters += slackMeters;
    addCoreLength(cores, totalMeters);

    segments.push({
      id: `cust:${cust.id}`,
      kind: 'customer',
      fromCode: odp.code,
      toCode: cust.customerCode,
      portLabel: cust.odpPortNumber ? `Port #${cust.odpPortNumber}` : undefined,
      role: 'dropcore',
      cableCode: meta.cableCode,
      cores,
      tubeColor: meta.tubeColor,
      installType: meta.installType || 'Udara',
      routeMeters,
      slackMeters,
      totalMeters,
      closureCount: 0,
    });
  }

  const totalAllFiberMeters =
    backboneMeters + feederMeters + distribusiMeters + mcLinkMeters + dropcoreMeters;

  const metersByCoreSpec = Array.from(coreMetersMap.entries())
    .map(([coreSpec, val]) => ({ coreSpec, meters: val.meters, segments: val.segments }))
    .sort((a, b) => b.meters - a.meters);

  // --- Audit Issues ---
  const issues: TopologyAuditIssue[] = [];
  const mappedRouters = new Set(
    nodes.filter((n) => n.type === 'SERVER' && n.mikrotikRouterId).map((n) => n.mikrotikRouterId as string)
  );
  for (const router of mikrotikRouters) {
    if (!mappedRouters.has(router.id)) {
      issues.push({
        id: `router-unmapped-${router.id}`,
        severity: 'info',
        category: 'MikroTik',
        title: `Router ${router.name} belum ada di Map`,
        detail: `Tambahkan node SERVER agar rantai MikroTik → OLT → ODP terhubung lengkap.`,
        targetKind: 'router',
        targetId: router.id,
      });
    }
  }

  for (const n of nodes) {
    if (n.type !== 'SERVER' && !n.parentNodeId) {
      issues.push({
        id: `node-orphan-${n.id}`,
        severity: 'warning',
        category: 'Uplink Putus',
        title: `${n.type} ${n.code} belum punya Uplink`,
        detail: `${n.name} belum dihubungkan ke MikroTik / OLT / ODC / ODP parent.`,
        focusLat: n.lat,
        focusLng: n.lng,
        targetKind: 'node',
        targetId: n.id,
      });
    }

    if (n.parentNodeId && nodeLookup[n.parentNodeId]?.type === 'OLT' && !n.uplinkPortLabel?.trim()) {
      issues.push({
        id: `node-nopon-${n.id}`,
        severity: 'warning',
        category: 'Port PON',
        title: `${n.code} terhubung ke OLT tanpa label Port PON`,
        detail: `Pilih PON 1..N pada node ini agar pemetaan per-PON dan daya TX OLT akurat.`,
        focusLat: n.lat,
        focusLng: n.lng,
        targetKind: 'node',
        targetId: n.id,
      });
    }

    if (n.type === 'ODP' || n.type === 'MC') {
      const avail = getOdpPortAvailability(n, customers);
      if (avail.availableCount === 0 && avail.totalPorts > 0) {
        issues.push({
          id: `odp-full-${n.id}`,
          severity: 'warning',
          category: 'Kapasitas Port',
          title: `Port ${n.type} ${n.code} sudah penuh (${avail.usedCount}/${avail.totalPorts})`,
          detail: `Siapkan ODP/MC estafet baru atau ekspansi port untuk calon pelanggan area ${n.area}.`,
          focusLat: n.lat,
          focusLng: n.lng,
          targetKind: 'node',
          targetId: n.id,
        });
      }
    }

    if (n.type !== 'SERVER' && n.type !== 'OLT') {
      const opt = calculateNodeOpticalBudget(n, nodeLookup);
      if (opt.dropPortDbm < -27.9) {
        issues.push({
          id: `node-rx-crit-${n.id}`,
          severity: 'critical',
          category: 'Redaman Kritis',
          title: `Redaman ${n.code} terlalu rendah (${opt.dropPortDbm} dBm)`,
          detail: `Potensi LOS di pelanggan. Periksa splitter (${opt.splitterSummary}), sambungan, atau upgrade SFP OLT.`,
          focusLat: n.lat,
          focusLng: n.lng,
          targetKind: 'node',
          targetId: n.id,
        });
      } else if (opt.dropPortDbm > -8 && opt.signalMode === 'pon') {
        issues.push({
          id: `node-rx-hot-${n.id}`,
          severity: 'warning',
          category: 'Sinyal Terlalu Kuat',
          title: `Output ${n.code} terlalu tinggi (${opt.dropPortDbm} dBm)`,
          detail: `Dapat membuat ONT jenuh/hang (> -8 dBm). Tambahkan splitter atau attenuator.`,
          focusLat: n.lat,
          focusLng: n.lng,
          targetKind: 'node',
          targetId: n.id,
        });
      }
    }
  }

  for (const c of customers) {
    if (!c.odpId || !nodeLookup[c.odpId]) {
      issues.push({
        id: `cust-unlinked-${c.id}`,
        severity: 'warning',
        category: 'Pelanggan',
        title: `${c.customerCode} (${c.fullName}) belum terhubung ODP/MC`,
        detail: `Hubungkan ke ODP/MC agar kabel dropcore & redaman ONT terpantau di map.`,
        focusLat: c.lat,
        focusLng: c.lng,
        targetKind: 'customer',
        targetId: c.id,
      });
      continue;
    }
    const cOpt = calculateCustomerOpticalBudget(c, nodeLookup);
    if (cOpt.linked && cOpt.estimatedRxDbm < -27.9) {
      issues.push({
        id: `cust-rx-crit-${c.id}`,
        severity: 'critical',
        category: 'Redaman Pelanggan',
        title: `Est. RX ${c.customerCode} (${c.fullName}) kritis: ${cOpt.estimatedRxDbm} dBm`,
        detail: `Dropcore ${cOpt.dropLengthMeters}m. Cek ODP ${nodeLookup[c.odpId]?.code} atau konduksi kabel.`,
        focusLat: c.lat,
        focusLng: c.lng,
        targetKind: 'customer',
        targetId: c.id,
      });
    }
    const dev = devices.find(
      (d) => d.customerId === c.id || (c.pppoeUser && d.pppoeUser.toLowerCase() === c.pppoeUser.toLowerCase())
    );
    if (dev && dev.status === 'los') {
      issues.push({
        id: `cust-acs-los-${c.id}`,
        severity: 'critical',
        category: 'ONT LOS (ACS)',
        title: `ONT ${c.customerCode} (${c.fullName}) berstatus LOS`,
        detail: `Perangkat ${dev.serialNumber} (${dev.model}) terdeteksi LOS di ACS.`,
        focusLat: c.lat,
        focusLng: c.lng,
        targetKind: 'customer',
        targetId: c.id,
      });
    }
  }

  return {
    bom: {
      backboneMeters,
      feederMeters,
      distribusiMeters,
      mcLinkMeters,
      dropcoreMeters,
      totalSlackMeters,
      totalAllFiberMeters,
      dropcoreRolls1Km: dropcoreMeters > 0 ? Math.ceil(dropcoreMeters / 1000) : 0,
      metersByCoreSpec,
      nodeCounts,
      totalJointClosures,
      plcCounts,
      ratioSplitterCount,
      linkedCustomersCount,
      segments,
    },
    issues,
  };
}

export interface OutageImpactSummary {
  sourceLabel: string;
  impactedNodeIds: string[];
  impactedNodes: NetworkNode[];
  impactedCustomerIds: string[];
  impactedCustomers: Customer[];
}

export function computeOutageImpact(
  rootNodeId: string,
  nodes: NetworkNode[],
  customers: Customer[],
  onlyPonPort?: string
): OutageImpactSummary | null {
  const nodeLookup: Record<string, NetworkNode> = {};
  for (const n of nodes) nodeLookup[n.id] = n;
  const root = nodeLookup[rootNodeId];
  if (!root) return null;

  const visited = new Set<string>();
  const queue: string[] = [];

  if (onlyPonPort && root.type === 'OLT') {
    const normPon = normalizePonLabel(onlyPonPort);
    for (const child of nodes) {
      if (child.parentNodeId === root.id && normalizePonLabel(child.uplinkPortLabel) === normPon) {
        visited.add(child.id);
        queue.push(child.id);
      }
    }
  } else {
    visited.add(root.id);
    queue.push(root.id);
  }

  while (queue.length > 0) {
    const cur = queue.shift() as string;
    for (const n of nodes) {
      if (n.parentNodeId === cur && !visited.has(n.id)) {
        visited.add(n.id);
        queue.push(n.id);
      }
    }
  }

  const impactedNodes = nodes.filter((n) => visited.has(n.id));
  const impactedCustomers = customers.filter((c) => Boolean(c.odpId && visited.has(c.odpId)));

  return {
    sourceLabel: onlyPonPort ? `${root.code} · ${onlyPonPort}` : `${root.code} (${root.type})`,
    impactedNodeIds: impactedNodes.map((n) => n.id),
    impactedNodes,
    impactedCustomerIds: impactedCustomers.map((c) => c.id),
    impactedCustomers,
  };
}
