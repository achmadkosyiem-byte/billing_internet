import fs from 'fs';
import path from 'path';

const GENIEACS_CONFIG_PATH = path.resolve(process.cwd(), '.nusanet-genieacs.json');

export interface GenieAcsStoredConfig {
  nbiUrl: string;
  username: string;
  password: string;
  autoSyncEnabled: boolean;
  syncIntervalSec: number;
  lastSyncAt: string;
  lastStatus: 'terhubung' | 'terputus' | 'belum_diatur';
  lastMessage: string;
  updatedAt: string;
}

export interface GenieAcsPublicConfig {
  configured: boolean;
  nbiUrl: string;
  username: string;
  hasPassword: boolean;
  autoSyncEnabled: boolean;
  syncIntervalSec: number;
  lastSyncAt: string;
  lastStatus: 'terhubung' | 'terputus' | 'belum_diatur';
  lastMessage: string;
}

export interface GenieAcsParsedDevice {
  genieAcsId: string;
  serialNumber: string;
  manufacturer: string;
  model: string;
  pppoeUser: string;
  ipAddress: string;
  macAddress: string;
  rxPowerDbm: number;
  txPowerDbm: number;
  temperatureC: number;
  uptimeSeconds: number;
  ssid: string;
  wifiClients: number;
  firmwareVersion: string;
  status: 'online' | 'los' | 'offline';
  lastInform: string;
}

const DEFAULT_CONFIG: GenieAcsStoredConfig = {
  nbiUrl: '',
  username: '',
  password: '',
  autoSyncEnabled: false,
  syncIntervalSec: 120,
  lastSyncAt: '',
  lastStatus: 'belum_diatur',
  lastMessage: 'Server GenieACS NBI belum dikonfigurasi.',
  updatedAt: '',
};

export function readGenieAcsConfig(): GenieAcsStoredConfig {
  try {
    if (fs.existsSync(GENIEACS_CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(GENIEACS_CONFIG_PATH, 'utf8')) as Partial<GenieAcsStoredConfig>;
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
      };
    }
  } catch {
    // ignore malformed file
  }
  return { ...DEFAULT_CONFIG };
}

export function saveGenieAcsConfig(partial: Partial<GenieAcsStoredConfig>): GenieAcsStoredConfig {
  const current = readGenieAcsConfig();
  const next: GenieAcsStoredConfig = {
    ...current,
    ...partial,
    nbiUrl:
      partial.nbiUrl !== undefined
        ? partial.nbiUrl.trim().replace(/\/+$/, '').slice(0, 200)
        : current.nbiUrl,
    username:
      partial.username !== undefined ? partial.username.trim().slice(0, 80) : current.username,
    password:
      partial.password !== undefined ? partial.password.slice(0, 160) : current.password,
    syncIntervalSec:
      partial.syncIntervalSec !== undefined
        ? Math.max(30, Math.min(3600, Math.round(partial.syncIntervalSec)))
        : current.syncIntervalSec,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(GENIEACS_CONFIG_PATH, JSON.stringify(next, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  return next;
}

export function getPublicGenieAcsConfig(): GenieAcsPublicConfig {
  const cfg = readGenieAcsConfig();
  return {
    configured: Boolean(cfg.nbiUrl),
    nbiUrl: cfg.nbiUrl,
    username: cfg.username,
    hasPassword: Boolean(cfg.password),
    autoSyncEnabled: cfg.autoSyncEnabled,
    syncIntervalSec: cfg.syncIntervalSec,
    lastSyncAt: cfg.lastSyncAt,
    lastStatus: cfg.nbiUrl ? cfg.lastStatus : 'belum_diatur',
    lastMessage: cfg.lastMessage,
  };
}

export function validateGenieAcsNbiUrl(
  rawUrl: string,
  isBlockedHost: (host: string) => boolean
): { ok: true; normalizedUrl: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, error: 'URL Server GenieACS NBI wajib diisi (contoh: http://103.x.x.x:7557).' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Format URL GenieACS tidak valid. Gunakan awalan http:// atau https://' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Hanya protokol http:// atau https:// yang diizinkan untuk GenieACS.' };
  }
  if (isBlockedHost(parsed.hostname)) {
    return { ok: false, error: 'Host GenieACS diblokir oleh kebijakan keamanan jaringan.' };
  }
  return { ok: true, normalizedUrl: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') };
}

function buildAuthHeaders(cfg: Pick<GenieAcsStoredConfig, 'username' | 'password'>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (cfg.username) {
    headers.Authorization = `Basic ${Buffer.from(`${cfg.username}:${cfg.password || ''}`).toString('base64')}`;
  }
  return headers;
}

// Helper to extract nested GenieACS TR-069 value (`_value` or direct scalar)
function readPathValue(obj: unknown, dotPath: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  const segments = dotPath.split('.');
  let cursor: unknown = obj;
  for (const seg of segments) {
    if (!cursor || typeof cursor !== 'object') return undefined;
    cursor = (cursor as Record<string, unknown>)[seg];
  }
  if (cursor && typeof cursor === 'object' && '_value' in (cursor as Record<string, unknown>)) {
    return (cursor as Record<string, unknown>)._value;
  }
  return cursor;
}

function pickFirstString(obj: unknown, paths: string[], fallback = ''): string {
  for (const p of paths) {
    const val = readPathValue(obj, p);
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return fallback;
}

function pickFirstNumber(obj: unknown, paths: string[], fallback: number): number {
  for (const p of paths) {
    const val = readPathValue(obj, p);
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim()) {
      const cleaned = val.replace(/[^0-9.-]/g, '');
      const num = Number(cleaned);
      if (Number.isFinite(num)) return num;
    }
  }
  return fallback;
}

function normalizeOpticalPower(raw: number, fallback: number): number {
  if (!Number.isFinite(raw)) return fallback;
  // Some ZTE/Huawei ONTs report 0.0001 mW or 0.1 dBm units (e.g. -2150 or 21500)
  let val = raw;
  if (val > 50 || val < -100) {
    if (Math.abs(val) >= 100 && Math.abs(val) <= 5000) {
      val = val / 100;
    } else if (val > 0) {
      // uW -> dBm approximation: 10 * log10(mW)
      const mw = val / 10000;
      if (mw > 0) val = 10 * Math.log10(mw);
    }
  }
  if (val > 10 || val < -60) return fallback;
  return Number(val.toFixed(1));
}

function parseGenieAcsDevice(raw: Record<string, unknown>): GenieAcsParsedDevice | null {
  const genieAcsId = typeof raw._id === 'string' ? raw._id.trim() : '';
  if (!genieAcsId) return null;

  const serialNumber = pickFirstString(
    raw,
    [
      '_deviceId._SerialNumber',
      'InternetGatewayDevice.DeviceInfo.SerialNumber',
      'Device.DeviceInfo.SerialNumber',
    ],
    genieAcsId.split('-').pop() || genieAcsId
  ).slice(0, 64);

  const manufacturer = pickFirstString(
    raw,
    [
      '_deviceId._Manufacturer',
      'InternetGatewayDevice.DeviceInfo.Manufacturer',
      'Device.DeviceInfo.Manufacturer',
    ],
    'ONT TR-069'
  ).slice(0, 64);

  const model = pickFirstString(
    raw,
    [
      '_deviceId._ProductClass',
      'InternetGatewayDevice.DeviceInfo.ModelName',
      'Device.DeviceInfo.ModelName',
    ],
    'GPON-ONT'
  ).slice(0, 64);

  const pppoeUser = pickFirstString(
    raw,
    [
      'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Username',
      'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.2.WANPPPConnection.1.Username',
      'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.2.Username',
      'Device.PPP.Interface.1.Username',
      'VirtualParameters.pppoeUsername',
    ],
    ''
  ).slice(0, 64);

  const ipAddress = pickFirstString(
    raw,
    [
      'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ExternalIPAddress',
      'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.2.WANPPPConnection.1.ExternalIPAddress',
      'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ExternalIPAddress',
      'Device.IP.Interface.1.IPv4Address.1.IPAddress',
      'VirtualParameters.pppoeIP',
    ],
    '0.0.0.0'
  ).slice(0, 45);

  const macAddress = pickFirstString(
    raw,
    [
      'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.MACAddress',
      'InternetGatewayDevice.LANDevice.1.LANEthernetInterfaceConfig.1.MACAddress',
      'Device.Ethernet.Interface.1.MACAddress',
    ],
    '00:00:00:00:00:00'
  ).slice(0, 32);

  const rawRx = pickFirstNumber(
    raw,
    [
      'VirtualParameters.RXPower',
      'VirtualParameters.rxPower',
      'InternetGatewayDevice.WANDevice.1.X_GponInterafceConfig.RXPower',
      'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_GponInterfaceConfig.RXPower',
      'InternetGatewayDevice.WANDevice.1.X_HW_OpticalInfo.RxPower',
      'InternetGatewayDevice.WANDevice.1.X_CT-COM_GponInterfaceConfig.RXPower',
      'Device.Optical.Interface.1.OpticalSignalLevel',
    ],
    -20.0
  );

  const rawTx = pickFirstNumber(
    raw,
    [
      'VirtualParameters.TXPower',
      'InternetGatewayDevice.WANDevice.1.X_GponInterafceConfig.TXPower',
      'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_GponInterfaceConfig.TXPower',
      'InternetGatewayDevice.WANDevice.1.X_HW_OpticalInfo.TxPower',
      'Device.Optical.Interface.1.TransmitOpticalLevel',
    ],
    2.1
  );

  const rxPowerDbm = normalizeOpticalPower(rawRx, -20.0);
  const txPowerDbm = Math.max(-20, Math.min(20, Number(rawTx.toFixed(1))));

  const rawTemp = pickFirstNumber(
    raw,
    [
      'VirtualParameters.Temperature',
      'InternetGatewayDevice.WANDevice.1.X_GponInterafceConfig.TransceiverTemperature',
      'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_GponInterfaceConfig.TransceiverTemperature',
      'InternetGatewayDevice.WANDevice.1.X_HW_OpticalInfo.Temperature',
    ],
    42
  );
  const temperatureC = Math.max(0, Math.min(120, Math.round(rawTemp > 150 ? rawTemp / 256 : rawTemp)));

  const uptimeSeconds = Math.max(
    0,
    Math.round(
      pickFirstNumber(
        raw,
        [
          'InternetGatewayDevice.DeviceInfo.UpTime',
          'Device.DeviceInfo.UpTime',
          'VirtualParameters.uptime',
        ],
        0
      )
    )
  );

  const ssid = pickFirstString(
    raw,
    [
      'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID',
      'Device.WiFi.SSID.1.SSID',
      'VirtualParameters.SSID',
    ],
    `WiFi-${serialNumber.slice(-4)}`
  ).slice(0, 64);

  const wifiClients = Math.max(
    0,
    Math.min(
      256,
      Math.round(
        pickFirstNumber(
          raw,
          [
            'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.TotalAssociations',
            'InternetGatewayDevice.LANDevice.1.Hosts.HostNumberOfEntries',
            'Device.WiFi.AccessPoint.1.AssociatedDeviceNumberOfEntries',
          ],
          0
        )
      )
    )
  );

  const firmwareVersion = pickFirstString(
    raw,
    [
      'InternetGatewayDevice.DeviceInfo.SoftwareVersion',
      'Device.DeviceInfo.SoftwareVersion',
    ],
    'TR-069'
  ).slice(0, 48);

  const lastInform = typeof raw._lastInform === 'string' ? raw._lastInform : '';
  const lastInformMs = lastInform ? Date.parse(lastInform) : NaN;
  const isRecentlySeen = Number.isFinite(lastInformMs)
    ? Date.now() - lastInformMs < 15 * 60 * 1000
    : true;

  const status: 'online' | 'los' | 'offline' =
    rxPowerDbm <= -35 ? 'los' : isRecentlySeen ? 'online' : 'offline';

  return {
    genieAcsId,
    serialNumber,
    manufacturer,
    model,
    pppoeUser,
    ipAddress,
    macAddress,
    rxPowerDbm,
    txPowerDbm,
    temperatureC,
    uptimeSeconds,
    ssid,
    wifiClients,
    firmwareVersion,
    status,
    lastInform,
  };
}

export async function testGenieAcsConnection(
  cfg: Pick<GenieAcsStoredConfig, 'nbiUrl' | 'username' | 'password'>
): Promise<{ ok: boolean; latencyMs: number; totalDevices: number; message: string }> {
  const start = Date.now();
  try {
    const resp = await fetch(`${cfg.nbiUrl}/devices?limit=1&projection=_id`, {
      method: 'GET',
      headers: buildAuthHeaders(cfg),
      signal: AbortSignal.timeout(6000),
    });
    const latencyMs = Date.now() - start;
    if (!resp.ok) {
      return {
        ok: false,
        latencyMs,
        totalDevices: 0,
        message: `GenieACS NBI merespons HTTP ${resp.status}. Periksa URL port 7557 atau kredensial.`,
      };
    }
    const totalHeader = Number(resp.headers.get('total') || resp.headers.get('x-total-count') || 0);
    const list = (await resp.json().catch(() => [])) as unknown[];
    const totalDevices = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : list.length;
    return {
      ok: true,
      latencyMs,
      totalDevices,
      message: `Terhubung ke GenieACS NBI (${totalDevices} perangkat CPE/ONT terdeteksi, ${latencyMs} ms).`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      totalDevices: 0,
      message: `Gagal menjangkau GenieACS NBI (${err instanceof Error ? err.message : 'Timeout'}).`,
    };
  }
}

export async function fetchGenieAcsDevices(
  cfg: Pick<GenieAcsStoredConfig, 'nbiUrl' | 'username' | 'password'>,
  limit = 200
): Promise<GenieAcsParsedDevice[]> {
  const resp = await fetch(`${cfg.nbiUrl}/devices?limit=${Math.max(1, Math.min(500, limit))}`, {
    method: 'GET',
    headers: buildAuthHeaders(cfg),
    signal: AbortSignal.timeout(10000),
  });
  if (!resp.ok) {
    throw new Error(`GenieACS NBI mengembalikan HTTP ${resp.status} saat menarik daftar perangkat.`);
  }
  const rawList = (await resp.json()) as Array<Record<string, unknown>>;
  if (!Array.isArray(rawList)) return [];
  const parsed: GenieAcsParsedDevice[] = [];
  for (const item of rawList) {
    const dev = parseGenieAcsDevice(item);
    if (dev) parsed.push(dev);
  }
  return parsed;
}

export interface GenieAcsConnectedHost {
  hostName: string;
  ipAddress: string;
  macAddress: string;
  interfaceType: string;
  active: boolean;
}

export interface GenieAcsWifiStatus {
  genieAcsId: string;
  serialNumber: string;
  ssid: string;
  wifiClients: number;
  uptimeSeconds: number;
  status: 'online' | 'los' | 'offline';
  lastInform: string;
  hosts: GenieAcsConnectedHost[];
}

function extractConnectedHosts(raw: Record<string, unknown>): GenieAcsConnectedHost[] {
  const lan = raw.InternetGatewayDevice as Record<string, unknown> | undefined;
  const lanDev1 = (lan?.LANDevice as Record<string, unknown> | undefined)?.['1'] as
    | Record<string, unknown>
    | undefined;
  const hostsRoot = (lanDev1?.Hosts as Record<string, unknown> | undefined)?.Host as
    | Record<string, unknown>
    | undefined;
  if (!hostsRoot || typeof hostsRoot !== 'object') return [];

  const list: GenieAcsConnectedHost[] = [];
  for (const [key, entry] of Object.entries(hostsRoot)) {
    if (key.startsWith('_') || !entry || typeof entry !== 'object') continue;
    const activeRaw = readPathValue(entry, 'Active');
    const isActive =
      activeRaw === undefined ||
      activeRaw === true ||
      activeRaw === 1 ||
      String(activeRaw).toLowerCase() === 'true';
    if (!isActive) continue;

    const hostName = pickFirstString(entry, ['HostName'], 'Perangkat Wi-Fi').slice(0, 64);
    const ipAddress = pickFirstString(entry, ['IPAddress'], '-').slice(0, 45);
    const macAddress = pickFirstString(entry, ['MACAddress'], '-').slice(0, 32);
    const interfaceType = pickFirstString(
      entry,
      ['InterfaceType', 'Layer2Interface'],
      'WLAN / LAN'
    ).slice(0, 48);

    list.push({
      hostName,
      ipAddress,
      macAddress,
      interfaceType,
      active: isActive,
    });
  }
  return list.slice(0, 32);
}

export async function fetchGenieAcsDeviceWifiStatus(
  cfg: Pick<GenieAcsStoredConfig, 'nbiUrl' | 'username' | 'password'>,
  genieAcsId: string
): Promise<GenieAcsWifiStatus | null> {
  const safeId = genieAcsId.trim();
  if (!safeId || safeId.length > 160 || /[\r\n/?#]/.test(safeId)) {
    throw new Error('ID perangkat GenieACS tidak valid.');
  }
  const resp = await fetch(`${cfg.nbiUrl}/devices/${encodeURIComponent(safeId)}`, {
    method: 'GET',
    headers: buildAuthHeaders(cfg),
    signal: AbortSignal.timeout(8000),
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`GenieACS NBI mengembalikan HTTP ${resp.status} saat membaca status ONT.`);
  }
  const raw = (await resp.json()) as Record<string, unknown>;
  const parsed = parseGenieAcsDevice(raw);
  if (!parsed) return null;
  const hosts = extractConnectedHosts(raw);
  const wifiCount = parsed.wifiClients > 0 ? parsed.wifiClients : hosts.length;
  return {
    genieAcsId: parsed.genieAcsId,
    serialNumber: parsed.serialNumber,
    ssid: parsed.ssid,
    wifiClients: wifiCount,
    uptimeSeconds: parsed.uptimeSeconds,
    status: parsed.status,
    lastInform: parsed.lastInform,
    hosts,
  };
}

export async function sendGenieAcsTask(
  cfg: Pick<GenieAcsStoredConfig, 'nbiUrl' | 'username' | 'password'>,
  genieAcsId: string,
  action: 'reboot' | 'refresh' | 'setSsid' | 'setPppoe',
  params?: { ssid?: string; wifiPassword?: string; pppoeUser?: string; pppoePassword?: string }
): Promise<{ ok: boolean; status: number; message: string }> {
  const safeId = genieAcsId.trim();
  if (!safeId || safeId.length > 160 || /[\r\n/?#]/.test(safeId)) {
    throw new Error('ID perangkat GenieACS tidak valid.');
  }

  let body: Record<string, unknown>;
  if (action === 'reboot') {
    body = { name: 'reboot' };
  } else if (action === 'refresh') {
    body = { name: 'refreshObject', objectName: 'InternetGatewayDevice' };
  } else if (action === 'setSsid') {
    const pvs: Array<[string, string, string]> = [];
    const cleanSsid = params?.ssid?.trim();
    const cleanPwd = params?.wifiPassword;
    if (cleanSsid) {
      pvs.push(['InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID', cleanSsid.slice(0, 64), 'xsd:string']);
    }
    if (cleanPwd !== undefined && cleanPwd.length > 0) {
      if (cleanPwd.length < 8) {
        throw new Error('Sandi Wi-Fi minimal 8 karakter.');
      }
      pvs.push([
        'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.PreSharedKey.1.PreSharedKey',
        cleanPwd.slice(0, 63),
        'xsd:string',
      ]);
      pvs.push([
        'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.KeyPassphrase',
        cleanPwd.slice(0, 63),
        'xsd:string',
      ]);
    }
    if (pvs.length === 0) {
      throw new Error('Nama SSID atau sandi Wi-Fi baru harus diisi.');
    }
    body = { name: 'setParameterValues', parameterValues: pvs };
  } else {
    const pvs: Array<[string, string, string]> = [];
    if (params?.pppoeUser) {
      pvs.push([
        'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Username',
        params.pppoeUser.slice(0, 64),
        'xsd:string',
      ]);
    }
    if (params?.pppoePassword) {
      pvs.push([
        'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Password',
        params.pppoePassword.slice(0, 64),
        'xsd:string',
      ]);
    }
    if (pvs.length === 0) {
      throw new Error('Username atau password PPPoE baru harus diisi.');
    }
    body = { name: 'setParameterValues', parameterValues: pvs };
  }

  const headers = {
    ...buildAuthHeaders(cfg),
    'Content-Type': 'application/json',
  };
  const resp = await fetch(
    `${cfg.nbiUrl}/devices/${encodeURIComponent(safeId)}/tasks?connection_request`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    }
  );
  if (resp.ok || resp.status === 202) {
    return {
      ok: true,
      status: resp.status,
      message:
        resp.status === 202
          ? `Perintah ${action} masuk antrean GenieACS (akan dieksekusi saat inform ONT berikutnya).`
          : `Perintah ${action} berhasil dieksekusi langsung ke ONT melalui GenieACS.`,
    };
  }
  const errTxt = await resp.text().catch(() => '');
  return {
    ok: false,
    status: resp.status,
    message: `GenieACS menolak task (HTTP ${resp.status}${errTxt ? `: ${errTxt.slice(0, 100)}` : ''}).`,
  };
}
