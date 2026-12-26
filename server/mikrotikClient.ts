import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import path from 'path';

const CREDS_PATH = path.resolve(process.cwd(), '.nusanet-mikrotik-creds.json');

export interface MikrotikConnectionInput {
  routerId?: string;
  host: string;
  port: number;
  apiMode: 'routeros-api' | 'rest-api';
  username: string;
  password?: string;
}

export interface PulledMikrotikProfile {
  routerProfileId: string;
  name: string;
  rateLimit: string;
  localAddress: string;
  remotePool: string;
  sharedUsers: number;
  comment: string;
}

export interface PulledMikrotikPool {
  id: string;
  name: string;
  ranges: string;
  nextPool: string;
}

export interface PulledMikrotikSecret {
  routerSecretId: string;
  username: string;
  password: string;
  profile: string;
  service: string;
  disabled: boolean;
  callerId: string;
  ipAddress: string;
  uptime: string;
  comment: string;
  status: 'aktif' | 'isolir' | 'offline';
}

export interface PulledMikrotikActiveSession {
  username: string;
  address: string;
  callerId: string;
  uptime: string;
  rxBytes?: number;
  txBytes?: number;
}

export interface PulledMikrotikSecretState {
  username: string;
  profile: string;
  disabled: boolean;
  isIsolir: boolean;
}

export interface PulledMikrotikActiveSnapshot {
  activeSessions: PulledMikrotikActiveSession[];
  secretStates: PulledMikrotikSecretState[];
  activeCount: number;
  activeHotspotUsers?: string[];
}

interface StoredCredMap {
  [routerId: string]: {
    username: string;
    password: string;
    updatedAt: string;
  };
}

function readStoredCreds(): StoredCredMap {
  try {
    if (fs.existsSync(CREDS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CREDS_PATH, 'utf8')) as StoredCredMap;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore corrupted creds file
  }
  return {};
}

export function saveMikrotikCredential(routerId: string, username: string, password: string): void {
  const cleanId = routerId.trim().slice(0, 128);
  if (!cleanId) return;
  const creds = readStoredCreds();
  creds[cleanId] = {
    username: username.trim().slice(0, 64),
    password: password.slice(0, 128),
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(CREDS_PATH, JSON.stringify(creds, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export function hasMikrotikCredential(routerId: string): boolean {
  const creds = readStoredCreds();
  return Boolean(creds[routerId]?.password);
}

export function listSavedCredentialRouterIds(): string[] {
  const creds = readStoredCreds();
  return Object.keys(creds).filter((k) => Boolean(creds[k]?.password));
}

export function resolveMikrotikPassword(conn: MikrotikConnectionInput): string {
  if (typeof conn.password === 'string' && conn.password.length > 0) {
    return conn.password;
  }
  if (conn.routerId) {
    const creds = readStoredCreds();
    return creds[conn.routerId]?.password || '';
  }
  return '';
}

// --- Native RouterOS Binary API Client (Port 8728) ---
function encodeLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  if (len < 0x4000) {
    const val = len | 0x8000;
    return Buffer.from([(val >> 8) & 0xff, val & 0xff]);
  }
  if (len < 0x200000) {
    const val = len | 0xc00000;
    return Buffer.from([(val >> 16) & 0xff, (val >> 8) & 0xff, val & 0xff]);
  }
  if (len < 0x10000000) {
    const val = len | 0xe0000000;
    return Buffer.from([(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff]);
  }
  const buf = Buffer.alloc(5);
  buf[0] = 0xf0;
  buf.writeUInt32BE(len, 1);
  return buf;
}

function encodeSentence(words: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const w of words) {
    const wb = Buffer.from(w, 'utf8');
    parts.push(encodeLength(wb.length), wb);
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

function tryReadWord(buf: Buffer, offset: number): { word: string; nextOffset: number } | null {
  if (offset >= buf.length) return null;
  const first = buf[offset];
  let len = 0;
  let headerBytes = 1;

  if ((first & 0x80) === 0x00) {
    len = first;
    headerBytes = 1;
  } else if ((first & 0xc0) === 0x80) {
    if (offset + 2 > buf.length) return null;
    len = ((first & ~0xc0) << 8) + buf[offset + 1];
    headerBytes = 2;
  } else if ((first & 0xe0) === 0xc0) {
    if (offset + 3 > buf.length) return null;
    len = ((first & ~0xe0) << 16) + (buf[offset + 1] << 8) + buf[offset + 2];
    headerBytes = 3;
  } else if ((first & 0xf0) === 0xe0) {
    if (offset + 4 > buf.length) return null;
    len =
      (first & ~0xf0) * 16777216 +
      (buf[offset + 1] << 16) +
      (buf[offset + 2] << 8) +
      buf[offset + 3];
    headerBytes = 4;
  } else {
    if (offset + 5 > buf.length) return null;
    len = buf.readUInt32BE(offset + 1);
    headerBytes = 5;
  }

  if (offset + headerBytes + len > buf.length) return null;
  const word = buf.subarray(offset + headerBytes, offset + headerBytes + len).toString('utf8');
  return { word, nextOffset: offset + headerBytes + len };
}

class RouterOsApiSession {
  private socket: net.Socket;
  private buffer: Buffer = Buffer.alloc(0);
  private pendingSentences: string[][] = [];
  private currentSentence: string[] = [];
  private waiters: Array<{
    resolve: (sentence: string[]) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];
  private closedError: Error | null = null;

  constructor(host: string, port: number) {
    this.socket = net.createConnection({ host, port });
    this.socket.setTimeout(15000);

    this.socket.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.parseBuffer();
    });

    this.socket.on('timeout', () => {
      const timeoutErr = new Error(
        `Tidak dapat terhubung ke MikroTik ${host}:${port} (timeout). Pastikan IP dapat dijangkau dari server dan port API aktif.`
      );
      this.failAll(timeoutErr);
      this.socket.destroy(timeoutErr);
    });

    this.socket.on('error', (err) => {
      this.failAll(err);
    });

    this.socket.on('close', () => {
      this.failAll(new Error(`Koneksi RouterOS API ke ${host}:${port} ditutup oleh router.`));
    });
  }

  private failAll(err: Error) {
    if (!this.closedError) this.closedError = err;
    while (this.waiters.length > 0) {
      const w = this.waiters.shift()!;
      clearTimeout(w.timer);
      w.reject(err);
    }
  }

  private parseBuffer() {
    let offset = 0;
    while (true) {
      const parsed = tryReadWord(this.buffer, offset);
      if (!parsed) break;
      offset = parsed.nextOffset;
      if (parsed.word === '') {
        const sentence = this.currentSentence;
        this.currentSentence = [];
        if (sentence.length > 0) {
          const waiter = this.waiters.shift();
          if (waiter) {
            clearTimeout(waiter.timer);
            waiter.resolve(sentence);
          } else {
            this.pendingSentences.push(sentence);
          }
        }
      } else {
        this.currentSentence.push(parsed.word);
      }
    }
    if (offset > 0) {
      this.buffer = this.buffer.subarray(offset);
    }
  }

  private readSentence(timeoutMs = 15000): Promise<string[]> {
    if (this.pendingSentences.length > 0) {
      return Promise.resolve(this.pendingSentences.shift()!);
    }
    if (this.closedError) {
      return Promise.reject(this.closedError);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === resolve);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error('Router MikroTik tidak merespons tepat waktu.'));
      }, timeoutMs);
      this.waiters.push({ resolve, reject, timer });
    });
  }

  async waitConnect(timeoutMs = 10000): Promise<void> {
    if (this.closedError) throw this.closedError;
    if (!this.socket.connecting) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        const err = new Error(
          'Timeout koneksi TCP ke MikroTik. Pastikan IP router dapat dijangkau dari server aplikasi dan layanan IP -> Services -> api aktif.'
        );
        this.failAll(err);
        this.socket.destroy(err);
        reject(err);
      }, timeoutMs);
      const onConnect = () => {
        cleanup();
        resolve();
      };
      const onErr = (err: Error) => {
        cleanup();
        reject(err);
      };
      const onClose = () => {
        cleanup();
        reject(this.closedError || new Error('Koneksi ke MikroTik ditutup sebelum berhasil terhubung.'));
      };
      const cleanup = () => {
        clearTimeout(timer);
        this.socket.off('connect', onConnect);
        this.socket.off('error', onErr);
        this.socket.off('close', onClose);
      };
      this.socket.once('connect', onConnect);
      this.socket.once('error', onErr);
      this.socket.once('close', onClose);
    });
  }

  async command(words: string[]): Promise<Array<Record<string, string>>> {
    this.socket.write(encodeSentence(words));
    const rows: Array<Record<string, string>> = [];
    while (true) {
      const sentence = await this.readSentence();
      const type = sentence[0];
      const attrs: Record<string, string> = {};
      for (let i = 1; i < sentence.length; i += 1) {
        const part = sentence[i];
        if (part.startsWith('=')) {
          const eqIdx = part.indexOf('=', 1);
          if (eqIdx > 1) {
            attrs[part.slice(1, eqIdx)] = part.slice(eqIdx + 1);
          }
        }
      }
      if (type === '!re') {
        rows.push(attrs);
      } else if (type === '!done') {
        if (Object.keys(attrs).length > 0) rows.push(attrs);
        return rows;
      } else if (type === '!trap' || type === '!fatal') {
        throw new Error(attrs.message || 'Perintah ditolak oleh MikroTik RouterOS.');
      }
    }
  }

  async login(username: string, password: string): Promise<void> {
    const res = await this.command(['/login', `=name=${username}`, `=password=${password}`]);
    const ret = res[0]?.ret;
    if (ret) {
      // Legacy RouterOS < 6.43 challenge-response login
      const challenge = Buffer.from(ret, 'hex');
      const md5 = crypto
        .createHash('md5')
        .update(Buffer.concat([Buffer.from([0]), Buffer.from(password, 'utf8'), challenge]))
        .digest('hex');
      await this.command(['/login', `=name=${username}`, `=response=00${md5}`]);
    }
  }

  close() {
    try {
      this.socket.destroy();
    } catch {
      // ignore
    }
  }
}

async function runBinaryApi<T>(
  conn: MikrotikConnectionInput,
  fn: (session: RouterOsApiSession) => Promise<T>
): Promise<T> {
  const password = resolveMikrotikPassword(conn);
  const session = new RouterOsApiSession(conn.host, conn.port);
  try {
    await session.waitConnect();
    await session.login(conn.username || 'admin', password);
    return await fn(session);
  } finally {
    session.close();
  }
}

function sanitizeApiValue(raw: string): string {
  return raw.replace(/[\r\n\0]+/g, ' ').trim();
}

export function normalizeMikrotikRateLimit(raw: string): string {
  const cleaned = sanitizeApiValue(raw || '');
  if (!cleaned || cleaned === '-' || cleaned.toLowerCase() === 'unlimited') {
    return '';
  }
  const compact = cleaned
    .replace(/mbps/gi, 'M')
    .replace(/kbps/gi, 'k')
    .replace(/gbps/gi, 'G')
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s+/g, '');
  if (/^\d+(?:\.\d+)?[kKmMgG]?$/.test(compact)) {
    return `${compact}/${compact}`;
  }
  return compact;
}

function sendHttpRestOnce(
  protocol: 'http' | 'https',
  conn: MikrotikConnectionInput,
  apiPath: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  headers: Record<string, string>,
  bodyText?: string,
  timeoutMs = 8000
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const client = protocol === 'https' ? https : http;
    const reqHeaders: Record<string, string> = { ...headers };
    if (bodyText !== undefined) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(bodyText));
    }
    const req = client.request(
      {
        hostname: conn.host,
        port: conn.port,
        path: `/rest${apiPath}`,
        method,
        headers: reqHeaders,
        timeout: timeoutMs,
        ...(protocol === 'https' ? { rejectUnauthorized: false } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(
        new Error(
          `Timeout saat menghubungi MikroTik REST API ${conn.host}:${conn.port}. Pastikan port REST aktif dan dapat dijangkau.`
        )
      );
    });
    req.on('error', (err) => reject(err));
    if (bodyText !== undefined) {
      req.write(bodyText);
    }
    req.end();
  });
}

function formatRestErrorDetail(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as { message?: string; detail?: string; error?: number };
    const parts = [parsed.message, parsed.detail].filter((x) => typeof x === 'string' && x.trim().length > 0);
    if (parts.length > 0) return parts.join(' - ');
  } catch {
    // plain text
  }
  return trimmed.slice(0, 160);
}

async function runRestApi<T>(
  conn: MikrotikConnectionInput,
  apiPath: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'GET',
  body?: Record<string, unknown>,
  timeoutMs = 8000
): Promise<T> {
  const password = resolveMikrotikPassword(conn);
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (conn.username) {
    headers.Authorization = `Basic ${Buffer.from(`${conn.username}:${password}`).toString('base64')}`;
  }
  const bodyText = body ? JSON.stringify(body) : undefined;
  if (bodyText !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const primaryProto: 'http' | 'https' = conn.port === 80 || conn.port === 8080 ? 'http' : 'https';
  let resp: { status: number; body: string };
  try {
    resp = await sendHttpRestOnce(primaryProto, conn, apiPath, method, headers, bodyText, timeoutMs);
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    const isTlsMismatch =
      primaryProto === 'https' &&
      conn.port !== 443 &&
      (msg.includes('wrong version') ||
        msg.includes('eproto') ||
        msg.includes('ssl') ||
        msg.includes('socket hang up'));
    if (isTlsMismatch) {
      resp = await sendHttpRestOnce('http', conn, apiPath, method, headers, bodyText, timeoutMs);
    } else {
      throw err;
    }
  }

  if (resp.status < 200 || resp.status >= 300) {
    const detail = formatRestErrorDetail(resp.body);
    throw new Error(
      `MikroTik REST API merespons HTTP ${resp.status}${detail ? `: ${detail}` : ''}`
    );
  }
  if (resp.status === 204 || !resp.body.trim()) return [] as unknown as T;
  const rawText = resp.body;
  try {
    return JSON.parse(rawText) as T;
  } catch {
    if (rawText.trim().startsWith('<')) {
      throw new Error(
        `Router ${conn.host}:${conn.port} membalas halaman HTML (WebFig), bukan JSON REST API. Pastikan RouterOS v7 REST aktif atau ganti Mode API ke RouterOS API (port 8728).`
      );
    }
    throw new Error(`Respons REST API MikroTik tidak valid: ${rawText.slice(0, 120)}`);
  }
}

export async function testMikrotikRestApi(
  conn: MikrotikConnectionInput
): Promise<{ ok: boolean; latencyMs: number; identity?: string; message: string }> {
  const start = Date.now();
  try {
    const data = await runRestApi<{ name?: string }>(conn, '/system/identity', 'GET', undefined, 4500);
    const latencyMs = Date.now() - start;
    const identity = data?.name || conn.host;
    return {
      ok: true,
      latencyMs,
      identity,
      message: `Terhubung ke MikroTik REST API (${identity}) dalam ${latencyMs} ms.`,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    return {
      ok: false,
      latencyMs,
      message:
        err instanceof Error
          ? err.message
          : `Gagal menjangkau REST API ${conn.host}:${conn.port}.`,
    };
  }
}

function normalizeProfileRow(row: Record<string, string>): PulledMikrotikProfile {
  const name = (row.name || '').trim();
  const rateLimit = (row['rate-limit'] || '').trim() || 'Unlimited';
  const localAddress = (row['local-address'] || '').trim() || '10.10.24.1';
  const remotePool = (row['remote-address'] || '').trim() || 'pool-pppoe';
  const onlyOne = (row['only-one'] || '').toLowerCase();
  return {
    routerProfileId: row['.id'] || name,
    name,
    rateLimit,
    localAddress,
    remotePool,
    sharedUsers: onlyOne === 'yes' || onlyOne === 'true' ? 1 : 2,
    comment: (row.comment || '').trim(),
  };
}

function normalizePoolRangeValue(raw: unknown): string {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => String(item ?? '').trim())
      .filter(Boolean)
      .join(', ');
  }
  if (raw === null || raw === undefined) return '';
  return String(raw).trim();
}

function normalizeRestRows(raw: unknown): Array<Record<string, string>> {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Object.keys(raw as Record<string, unknown>).length > 0
      ? [raw]
      : [];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const normalized: Record<string, string> = {};
      for (const [key, value] of Object.entries(item)) {
        if (Array.isArray(value)) {
          normalized[key] = value
            .map((v) => String(v ?? '').trim())
            .filter(Boolean)
            .join(', ');
        } else if (value === null || value === undefined) {
          normalized[key] = '';
        } else {
          normalized[key] = String(value);
        }
      }
      return normalized;
    });
}

function isIpLiteralLike(value: string): boolean {
  const clean = value.trim();
  if (!clean) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?(-\d{1,3}(\.\d{1,3}){3})?$/.test(clean)) return true;
  if (clean.includes(':')) return true;
  return false;
}

export async function pullMikrotikPools(
  conn: MikrotikConnectionInput
): Promise<PulledMikrotikPool[]> {
  let rows: Array<Record<string, unknown>> = [];
  let ipv6Rows: Array<Record<string, unknown>> = [];
  let pppProfileRows: Array<Record<string, unknown>> = [];
  let dhcpRows: Array<Record<string, unknown>> = [];

  if (conn.apiMode === 'rest-api') {
    const [poolRaw, ipv6Raw, profRaw, dhcpRaw] = await Promise.all([
      runRestApi<unknown>(conn, '/ip/pool', 'GET', undefined, 15000),
      runRestApi<unknown>(conn, '/ipv6/pool', 'GET', undefined, 10000).catch(() => []),
      runRestApi<unknown>(conn, '/ppp/profile', 'GET', undefined, 10000).catch(() => []),
      runRestApi<unknown>(conn, '/ip/dhcp-server', 'GET', undefined, 10000).catch(() => []),
    ]);
    rows = normalizeRestRows(poolRaw);
    ipv6Rows = normalizeRestRows(ipv6Raw);
    pppProfileRows = normalizeRestRows(profRaw);
    dhcpRows = normalizeRestRows(dhcpRaw);
  } else {
    const res = await runBinaryApi(conn, async (session) => {
      const pools = await session.command(['/ip/pool/print']);
      const v6 = await session.command(['/ipv6/pool/print']).catch(() => []);
      const profs = await session.command(['/ppp/profile/print']).catch(() => []);
      const dhcps = await session.command(['/ip/dhcp-server/print']).catch(() => []);
      return { pools, v6, profs, dhcps };
    });
    rows = res.pools;
    ipv6Rows = res.v6;
    pppProfileRows = res.profs;
    dhcpRows = res.dhcps;
  }

  const seen = new Map<string, PulledMikrotikPool>();
  const upsert = (item: PulledMikrotikPool) => {
    const cleanName = item.name.trim();
    if (!cleanName) return;
    const key = cleanName.toLowerCase();
    const prev = seen.get(key);
    if (!prev) {
      seen.set(key, { ...item, name: cleanName });
    } else if (!prev.ranges && item.ranges) {
      seen.set(key, {
        ...prev,
        ranges: item.ranges,
        nextPool: prev.nextPool || item.nextPool,
      });
    }
  };

  for (const r of rows) {
    const name = String(r.name ?? '').trim();
    if (!name) continue;
    upsert({
      id: String(r['.id'] ?? name).trim() || name,
      name,
      ranges: normalizePoolRangeValue(r.ranges),
      nextPool: String(r['next-pool'] ?? '').trim(),
    });
  }

  for (const r of ipv6Rows) {
    const name = String(r.name ?? '').trim();
    if (!name) continue;
    const prefix = String(r.prefix ?? '').trim();
    const prefixLen = String(r['prefix-length'] ?? '').trim();
    upsert({
      id: `v6_${String(r['.id'] ?? name).trim() || name}`,
      name,
      ranges: prefix ? `${prefix}${prefixLen ? ` /${prefixLen}` : ''}` : 'IPv6 Pool',
      nextPool: '',
    });
  }

  for (const r of pppProfileRows) {
    const remote = String(r['remote-address'] ?? '').trim();
    if (!remote || remote === 'none' || isIpLiteralLike(remote)) continue;
    upsert({
      id: `ppp_${remote}`,
      name: remote,
      ranges: 'Terpakai di Profil PPPoE',
      nextPool: '',
    });
  }

  for (const r of dhcpRows) {
    const poolName = String(r['address-pool'] ?? '').trim();
    if (!poolName || poolName === 'static-only' || poolName === 'none') continue;
    upsert({
      id: `dhcp_${poolName}`,
      name: poolName,
      ranges: 'Terpakai di DHCP Server',
      nextPool: '',
    });
  }

  return Array.from(seen.values());
}

export async function pullMikrotikProfiles(
  conn: MikrotikConnectionInput
): Promise<PulledMikrotikProfile[]> {
  let rows: Array<Record<string, string>> = [];
  if (conn.apiMode === 'rest-api') {
    const raw = await runRestApi<unknown>(conn, '/ppp/profile', 'GET');
    rows = normalizeRestRows(raw);
  } else {
    rows = await runBinaryApi(conn, (session) => session.command(['/ppp/profile/print']));
  }
  return rows
    .map(normalizeProfileRow)
    .filter((p) => p.name.length >= 2 && p.name !== 'default' && p.name !== 'default-encryption');
}

export async function pullMikrotikSecrets(
  conn: MikrotikConnectionInput
): Promise<PulledMikrotikSecret[]> {
  let secretRows: Array<Record<string, string>> = [];
  let activeRows: Array<Record<string, string>> = [];

  if (conn.apiMode === 'rest-api') {
    const [rawSecrets, rawActives] = await Promise.all([
      runRestApi<unknown>(conn, '/ppp/secret', 'GET'),
      runRestApi<unknown>(conn, '/ppp/active', 'GET').catch(() => []),
    ]);
    secretRows = normalizeRestRows(rawSecrets);
    activeRows = normalizeRestRows(rawActives);
  } else {
    const res = await runBinaryApi(conn, async (session) => {
      const secrets = await session.command(['/ppp/secret/print']);
      const actives = await session.command(['/ppp/active/print']).catch(() => []);
      return { secrets, actives };
    });
    secretRows = res.secrets;
    activeRows = res.actives;
  }

  const activeByName: Record<string, Record<string, string>> = {};
  for (const act of activeRows) {
    const key = (act.name || '').trim().toLowerCase();
    if (key) activeByName[key] = act;
  }

  return secretRows
    .filter((r) => (r.name || '').trim().length >= 2)
    .map((r) => {
      const username = (r.name || '').trim();
      const active = activeByName[username.toLowerCase()];
      const disabled = String(r.disabled || 'false').toLowerCase() === 'true' || r.disabled === 'yes';
      const profile = (r.profile || 'default').trim();
      const isIsolir =
        disabled || profile.toUpperCase().includes('ISOLIR') || profile.toUpperCase().includes('EXPIRED');
      const status: 'aktif' | 'isolir' | 'offline' = isIsolir
        ? 'isolir'
        : active
        ? 'aktif'
        : 'offline';

      return {
        routerSecretId: r['.id'] || username,
        username,
        password: (r.password || '').trim() || 'iqomedia123',
        profile,
        service: (r.service || 'pppoe').trim(),
        disabled,
        callerId: (active?.['caller-id'] || r['caller-id'] || '').trim() || '00:00:00:00:00:00',
        ipAddress: (active?.address || r['remote-address'] || '').trim() || 'Dinamis',
        uptime: (active?.uptime || '').trim() || (status === 'aktif' ? 'Aktif' : '0m'),
        comment: (r.comment || '').trim(),
        status,
      };
    });
}

export async function pullMikrotikActiveSnapshot(
  conn: MikrotikConnectionInput
): Promise<PulledMikrotikActiveSnapshot> {
  let activeRows: Array<Record<string, string>> = [];
  let secretRows: Array<Record<string, string>> = [];
  let interfaceRows: Array<Record<string, string>> = [];
  let hotspotActiveRows: Array<Record<string, string>> = [];

  if (conn.apiMode === 'rest-api') {
    const [rawActives, rawSecrets, rawInterfaces, rawHotspotActives] = await Promise.all([
      runRestApi<unknown>(conn, '/ppp/active', 'GET'),
      runRestApi<unknown>(conn, '/ppp/secret', 'GET').catch(() => []),
      runRestApi<unknown>(conn, '/interface', 'GET').catch(() => []),
      runRestApi<unknown>(conn, '/ip/hotspot/active', 'GET').catch(() => []),
    ]);
    activeRows = normalizeRestRows(rawActives);
    secretRows = normalizeRestRows(rawSecrets);
    interfaceRows = normalizeRestRows(rawInterfaces).filter((r) => {
      const t = (r.type || '').trim().toLowerCase();
      const n = (r.name || '').trim().toLowerCase();
      return t === 'pppoe-in' || n.startsWith('<pppoe-') || n.startsWith('pppoe-');
    });
    hotspotActiveRows = normalizeRestRows(rawHotspotActives);
  } else {
    const res = await runBinaryApi(conn, async (session) => {
      const actives = await session.command(['/ppp/active/print']);
      const secrets = await session.command(['/ppp/secret/print']).catch(() => []);
      const interfaces = await session
        .command(['/interface/print', '?type=pppoe-in'])
        .catch(() => []);
      const hotspotActives = await session
        .command(['/ip/hotspot/active/print'])
        .catch(() => []);
      return { actives, secrets, interfaces, hotspotActives };
    });
    activeRows = res.actives;
    secretRows = res.secrets;
    interfaceRows = res.interfaces;
    hotspotActiveRows = res.hotspotActives;
  }

  const ifaceTrafficByUser = new Map<string, { rxBytes: number; txBytes: number }>();
  for (const iface of interfaceRows) {
    const rawName = (iface.name || '').trim();
    if (!rawName) continue;
    let uname = rawName;
    if (uname.startsWith('<') && uname.endsWith('>')) {
      uname = uname.slice(1, -1).trim();
    }
    if (uname.toLowerCase().startsWith('pppoe-')) {
      uname = uname.slice(6).trim();
    }
    const key = uname.toLowerCase();
    if (!key) continue;
    // Dari sisi router MikroTik: tx-byte = dikirim ke pelanggan (Download/rxBytes), rx-byte = diterima dari pelanggan (Upload/txBytes)
    const txByte = Number(iface['tx-byte']);
    const rxByte = Number(iface['rx-byte']);
    const customerRx = Number.isFinite(txByte) && txByte >= 0 ? Math.round(txByte) : 0;
    const customerTx = Number.isFinite(rxByte) && rxByte >= 0 ? Math.round(rxByte) : 0;
    const prev = ifaceTrafficByUser.get(key);
    if (prev) {
      ifaceTrafficByUser.set(key, {
        rxBytes: prev.rxBytes + customerRx,
        txBytes: prev.txBytes + customerTx,
      });
    } else {
      ifaceTrafficByUser.set(key, { rxBytes: customerRx, txBytes: customerTx });
    }
  }

  const activeSessions: PulledMikrotikActiveSession[] = activeRows
    .map((act) => {
      const username = (act.name || '').trim();
      const ifaceTraffic = ifaceTrafficByUser.get(username.toLowerCase());
      return {
        username,
        address: (act.address || '').trim() || 'Dinamis',
        callerId: (act['caller-id'] || '').trim() || '00:00:00:00:00:00',
        uptime: (act.uptime || '').trim() || 'Aktif',
        ...(ifaceTraffic
          ? { rxBytes: ifaceTraffic.rxBytes, txBytes: ifaceTraffic.txBytes }
          : {}),
      };
    })
    .filter((s) => s.username.length >= 2);

  const secretStates: PulledMikrotikSecretState[] = secretRows
    .map((r) => {
      const username = (r.name || '').trim();
      const profile = (r.profile || 'default').trim();
      const disabled = String(r.disabled || 'false').toLowerCase() === 'true' || r.disabled === 'yes';
      const isIsolir =
        disabled || profile.toUpperCase().includes('ISOLIR') || profile.toUpperCase().includes('EXPIRED');
      return { username, profile, disabled, isIsolir };
    })
    .filter((s) => s.username.length >= 2);

  const activeHotspotUsers = Array.from(
    new Set(
      hotspotActiveRows
        .map((r) => (r.user || r.name || '').trim())
        .filter((u) => u.length >= 2)
    )
  );

  return {
    activeSessions,
    secretStates,
    activeCount: activeSessions.length,
    activeHotspotUsers,
  };
}

export async function pushMikrotikProfile(
  conn: MikrotikConnectionInput,
  payload: {
    oldName?: string;
    name: string;
    rateLimit: string;
    localAddress: string;
    remotePool: string;
    sharedUsers: number;
  }
): Promise<{ ok: boolean; action: 'created' | 'updated'; message: string }> {
  const prevName = sanitizeApiValue(payload.oldName || '');
  const cleanName = sanitizeApiValue(payload.name);
  const cleanRate = normalizeMikrotikRateLimit(payload.rateLimit);
  const cleanLocal = sanitizeApiValue(payload.localAddress || '');
  const cleanRemote = sanitizeApiValue(payload.remotePool || '');
  const onlyOneVal = payload.sharedUsers <= 1 ? 'yes' : 'no';

  if (conn.apiMode === 'rest-api') {
    const existing = normalizeRestRows(await runRestApi<unknown>(conn, '/ppp/profile', 'GET'));
    const matched =
      existing.find((p) => (p.name || '').trim().toLowerCase() === cleanName.toLowerCase()) ||
      (prevName
        ? existing.find((p) => (p.name || '').trim().toLowerCase() === prevName.toLowerCase())
        : undefined);

    const buildBody = (opts: { includeRemote: boolean; includeLocal: boolean; includeRate: boolean }): Record<string, string> => {
      const b: Record<string, string> = {
        name: cleanName,
        'only-one': onlyOneVal,
      };
      if (opts.includeRate && cleanRate) b['rate-limit'] = cleanRate;
      if (opts.includeLocal && cleanLocal) b['local-address'] = cleanLocal;
      if (opts.includeRemote && cleanRemote) b['remote-address'] = cleanRemote;
      return b;
    };

    const writeRest = async (opts: { includeRemote: boolean; includeLocal: boolean; includeRate: boolean }) => {
      const body = buildBody(opts);
      if (matched?.['.id']) {
        await runRestApi(conn, `/ppp/profile/${encodeURIComponent(matched['.id'])}`, 'PATCH', body);
        return 'updated' as const;
      }
      try {
        await runRestApi(conn, '/ppp/profile', 'PUT', body);
        return 'created' as const;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        const lower = msg.toLowerCase();
        if (lower.includes('already have')) {
          const refreshed = await runRestApi<Array<Record<string, string>>>(conn, '/ppp/profile', 'GET');
          const dupe = refreshed.find((p) => (p.name || '').trim().toLowerCase() === cleanName.toLowerCase());
          if (dupe?.['.id']) {
            await runRestApi(conn, `/ppp/profile/${encodeURIComponent(dupe['.id'])}`, 'PATCH', body);
            return 'updated' as const;
          }
        }
        if (msg.includes('HTTP 405') || msg.includes('HTTP 404')) {
          await runRestApi(conn, '/ppp/profile/add', 'POST', body);
          return 'created' as const;
        }
        throw err;
      }
    };

    try {
      const action = await writeRest({ includeRemote: true, includeLocal: true, includeRate: true });
      return {
        ok: true,
        action,
        message:
          action === 'updated'
            ? `Profil "${cleanName}" diperbarui di MikroTik.`
            : `Profil "${cleanName}" dibuat di MikroTik.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const droppedNotes: string[] = [];
      const dropRemote = Boolean(
        cleanRemote && (msg.includes('remote-address') || msg.includes('pool') || msg.includes('input does not match') || msg.includes('no such item'))
      );
      const dropLocal = Boolean(cleanLocal && msg.includes('local-address'));
      const dropRate = Boolean(cleanRate && msg.includes('rate-limit'));
      if (dropRemote || dropLocal || dropRate) {
        if (dropRemote) droppedNotes.push(`pool "${cleanRemote}" tidak ditemukan di router`);
        if (dropLocal) droppedNotes.push(`local-address "${cleanLocal}" tidak valid`);
        if (dropRate) droppedNotes.push(`format rate-limit "${cleanRate}" dilewati`);
        const action = await writeRest({
          includeRemote: !dropRemote,
          includeLocal: !dropLocal,
          includeRate: !dropRate,
        });
        return {
          ok: true,
          action,
          message: `Profil "${cleanName}" ${action === 'updated' ? 'diperbarui' : 'dibuat'} di MikroTik (${droppedNotes.join(', ')}).`,
        };
      }
      throw err;
    }
  }

  return runBinaryApi(conn, async (session) => {
    const existing = await session.command(['/ppp/profile/print']);
    const matched =
      existing.find((p) => (p.name || '').trim().toLowerCase() === cleanName.toLowerCase()) ||
      (prevName
        ? existing.find((p) => (p.name || '').trim().toLowerCase() === prevName.toLowerCase())
        : undefined);

    const buildArgs = (opts: { includeRemote: boolean; includeLocal: boolean; includeRate: boolean }): string[] => {
      const args = [`=name=${cleanName}`, `=only-one=${onlyOneVal}`];
      if (opts.includeRate && cleanRate) args.push(`=rate-limit=${cleanRate}`);
      if (opts.includeLocal && cleanLocal) args.push(`=local-address=${cleanLocal}`);
      if (opts.includeRemote && cleanRemote) args.push(`=remote-address=${cleanRemote}`);
      return args;
    };

    const writeBinary = async (opts: { includeRemote: boolean; includeLocal: boolean; includeRate: boolean }) => {
      const args = buildArgs(opts);
      if (matched?.['.id']) {
        await session.command(['/ppp/profile/set', `=.id=${matched['.id']}`, ...args]);
        return 'updated' as const;
      }
      try {
        await session.command(['/ppp/profile/add', ...args]);
        return 'created' as const;
      } catch (err) {
        const lower = err instanceof Error ? err.message.toLowerCase() : '';
        if (lower.includes('already have')) {
          const refreshed = await session.command(['/ppp/profile/print']);
          const dupe = refreshed.find((p) => (p.name || '').trim().toLowerCase() === cleanName.toLowerCase());
          if (dupe?.['.id']) {
            await session.command(['/ppp/profile/set', `=.id=${dupe['.id']}`, ...args]);
            return 'updated' as const;
          }
        }
        throw err;
      }
    };

    try {
      const action = await writeBinary({ includeRemote: true, includeLocal: true, includeRate: true });
      return {
        ok: true,
        action,
        message:
          action === 'updated'
            ? `Profil "${cleanName}" diperbarui di MikroTik.`
            : `Profil "${cleanName}" dibuat di MikroTik.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const droppedNotes: string[] = [];
      const dropRemote = Boolean(
        cleanRemote && (msg.includes('remote-address') || msg.includes('pool') || msg.includes('input does not match') || msg.includes('no such item'))
      );
      const dropLocal = Boolean(cleanLocal && msg.includes('local-address'));
      const dropRate = Boolean(cleanRate && msg.includes('rate-limit'));
      if (dropRemote || dropLocal || dropRate) {
        if (dropRemote) droppedNotes.push(`pool "${cleanRemote}" tidak ditemukan di router`);
        if (dropLocal) droppedNotes.push(`local-address "${cleanLocal}" tidak valid`);
        if (dropRate) droppedNotes.push(`format rate-limit "${cleanRate}" dilewati`);
        const action = await writeBinary({
          includeRemote: !dropRemote,
          includeLocal: !dropLocal,
          includeRate: !dropRate,
        });
        return {
          ok: true,
          action,
          message: `Profil "${cleanName}" ${action === 'updated' ? 'diperbarui' : 'dibuat'} di MikroTik (${droppedNotes.join(', ')}).`,
        };
      }
      throw err;
    }
  });
}

function inferRateLimitFromProfileName(profileName: string): string {
  const upper = profileName.toUpperCase();
  if (upper.includes('ISOLIR')) return '64k/64k';
  const m = profileName.match(/(\d+(?:\.\d+)?)\s*([MmKk])/);
  if (m) {
    const unit = m[2].toUpperCase() === 'K' ? 'k' : 'M';
    return `${m[1]}${unit}/${m[1]}${unit}`;
  }
  return '';
}

function parseIpv4ToIntServer(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    value = value * 256 + num;
  }
  return value >>> 0;
}

function intToIpv4Server(num: number): string {
  const n = num >>> 0;
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

function parseRangeTokenServer(token: string): { start: number; end: number } | null {
  const clean = token.trim();
  if (!clean || clean.includes(':')) return null;
  if (clean.includes('-')) {
    const [rawStart, rawEnd] = clean.split('-');
    const s = parseIpv4ToIntServer(rawStart || '');
    const e = parseIpv4ToIntServer(rawEnd || '');
    if (s === null || e === null) return null;
    return s <= e ? { start: s, end: e } : { start: e, end: s };
  }
  if (clean.includes('/')) {
    const [rawIp, rawPrefix] = clean.split('/');
    const base = parseIpv4ToIntServer(rawIp || '');
    const prefix = Number(rawPrefix);
    if (base === null || !Number.isInteger(prefix) || prefix < 8 || prefix > 32) return null;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    const net = (base & mask) >>> 0;
    const total = Math.pow(2, 32 - prefix);
    const bcast = (net + total - 1) >>> 0;
    return prefix <= 30
      ? { start: (net + 1) >>> 0, end: (bcast - 1) >>> 0 }
      : { start: net, end: bcast };
  }
  const single = parseIpv4ToIntServer(clean);
  return single === null ? null : { start: single, end: single };
}

function allocateFreeIpFromPoolChain(
  profileRemoteRef: string,
  poolRows: Array<Record<string, unknown>>,
  usedIps: string[],
  localAddress?: string
): string | null {
  const ref = profileRemoteRef.trim();
  if (!ref || ref === 'none') return null;

  const usedSet = new Set<string>();
  for (const raw of usedIps) {
    const t = (raw || '').trim();
    if (parseIpv4ToIntServer(t) !== null) usedSet.add(t);
  }
  if (localAddress && parseIpv4ToIntServer(localAddress.trim()) !== null) {
    usedSet.add(localAddress.trim());
  }

  const scanRanges = (rangesStr: string): string | null => {
    const boundsList = rangesStr
      .split(/[\s,;]+/)
      .map(parseRangeTokenServer)
      .filter((b): b is { start: number; end: number } => b !== null);
    let scanned = 0;
    for (const b of boundsList) {
      for (let cur = b.start; cur <= b.end; cur++) {
        if (scanned >= 65536) return null;
        scanned += 1;
        const lastOctet = cur & 255;
        if (b.end > b.start && (lastOctet === 0 || lastOctet === 255)) continue;
        const candidate = intToIpv4Server(cur);
        if (!usedSet.has(candidate)) return candidate;
      }
    }
    return null;
  };

  if (isIpLiteralLike(ref)) {
    return scanRanges(ref);
  }

  const poolMap = new Map<string, Record<string, unknown>>();
  for (const p of poolRows) {
    const pName = String(p.name ?? '').trim().toLowerCase();
    if (pName) poolMap.set(pName, p);
  }

  let curName = ref.toLowerCase();
  const visited = new Set<string>();
  for (let hop = 0; hop < 4 && curName && !visited.has(curName); hop++) {
    visited.add(curName);
    const pool = poolMap.get(curName);
    if (!pool) break;
    const rangeStr = normalizePoolRangeValue(pool.ranges);
    if (rangeStr) {
      const picked = scanRanges(rangeStr);
      if (picked) return picked;
    }
    curName = String(pool['next-pool'] ?? '').trim().toLowerCase();
  }

  return null;
}

export async function pushMikrotikSecret(
  conn: MikrotikConnectionInput,
  payload: {
    username: string;
    oldUsername?: string;
    password?: string;
    profile?: string;
    rateLimit?: string;
    remoteAddress?: string;
    autoAssignFromPool?: boolean;
    disabled?: boolean;
    comment?: string;
    kickActive?: boolean;
  }
): Promise<{
  ok: boolean;
  action: 'created' | 'updated';
  assignedIp?: string;
  kickedActive?: number;
  message: string;
}> {
  const uname = sanitizeApiValue(payload.username);
  const prevUname = payload.oldUsername ? sanitizeApiValue(payload.oldUsername) : '';
  const hasRename = Boolean(prevUname && prevUname.toLowerCase() !== uname.toLowerCase());
  const targetProfile = sanitizeApiValue(payload.profile || '');
  const cleanSecretPassword = typeof payload.password === 'string' ? sanitizeApiValue(payload.password) : '';
  const cleanRemote = typeof payload.remoteAddress === 'string' ? sanitizeApiValue(payload.remoteAddress) : '';
  const cleanComment = typeof payload.comment === 'string' ? sanitizeApiValue(payload.comment) : '';

  if (conn.apiMode === 'rest-api') {
    const profiles = normalizeRestRows(
      await runRestApi<unknown>(conn, '/ppp/profile', 'GET').catch(() => [])
    ).map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? '')]))
    );

    if (targetProfile && targetProfile !== 'default' && targetProfile !== 'default-encryption') {
      const hasProf = profiles.some(
        (p) => (p.name || '').trim().toLowerCase() === targetProfile.toLowerCase()
      );
      if (!hasProf) {
        const inferredRate =
          normalizeMikrotikRateLimit(payload.rateLimit || '') ||
          inferRateLimitFromProfileName(targetProfile);
        const profBody: Record<string, string> = {
          name: targetProfile,
          'only-one': 'yes',
        };
        if (inferredRate) profBody['rate-limit'] = inferredRate;
        const createProfRest = async (b: Record<string, string>) => {
          try {
            await runRestApi(conn, '/ppp/profile', 'PUT', b);
          } catch (err) {
            const msg = err instanceof Error ? err.message : '';
            if (msg.includes('HTTP 405') || msg.includes('HTTP 404')) {
              await runRestApi(conn, '/ppp/profile/add', 'POST', b);
            } else {
              throw err;
            }
          }
        };
        await createProfRest(profBody).catch(async () => {
          await createProfRest({ name: targetProfile, 'only-one': 'yes' }).catch(() => {});
        });
      }
    }

    const [secretsRaw, activesRaw] = await Promise.all([
      runRestApi<unknown>(conn, '/ppp/secret', 'GET'),
      runRestApi<unknown>(conn, '/ppp/active', 'GET').catch(() => []),
    ]);
    const secrets = normalizeRestRows(secretsRaw).map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? '')]))
    );
    const actives = normalizeRestRows(activesRaw).map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? '')]))
    );

    const matchedNew = secrets.find((s) => (s.name || '').trim().toLowerCase() === uname.toLowerCase());
    const matchedOld = hasRename
      ? secrets.find((s) => (s.name || '').trim().toLowerCase() === prevUname.toLowerCase())
      : undefined;
    const targetToEdit = matchedNew || matchedOld;

    let resolvedRemote = cleanRemote;
    if (!resolvedRemote && payload.autoAssignFromPool) {
      const existingIp = (targetToEdit?.['remote-address'] || '').trim();
      if (existingIp && parseIpv4ToIntServer(existingIp) !== null) {
        resolvedRemote = existingIp;
      } else {
        const profNameToMatch = (targetProfile || targetToEdit?.profile || 'default').toLowerCase();
        const matchedProf = profiles.find((p) => (p.name || '').trim().toLowerCase() === profNameToMatch);
        const poolRef = (matchedProf?.['remote-address'] || '').trim();
        if (poolRef) {
          const poolsRaw = await runRestApi<unknown>(conn, '/ip/pool', 'GET').catch(() => []);
          const poolRows = normalizeRestRows(poolsRaw);
          const usedIps = [
            ...secrets.map((s) => s['remote-address'] || ''),
            ...actives.map((a) => a.address || ''),
          ];
          const allocated = allocateFreeIpFromPoolChain(
            poolRef,
            poolRows,
            usedIps,
            matchedProf?.['local-address']
          );
          if (allocated) {
            resolvedRemote = allocated;
          }
        }
      }
    }

    const body: Record<string, string> = { name: uname, service: 'pppoe' };
    if (cleanSecretPassword) body.password = cleanSecretPassword;
    if (targetProfile) body.profile = targetProfile;
    if (resolvedRemote) body['remote-address'] = resolvedRemote;
    if (typeof payload.disabled === 'boolean') body.disabled = payload.disabled ? 'true' : 'false';
    if (cleanComment) body.comment = cleanComment;

    let action: 'created' | 'updated' = 'updated';
    if (targetToEdit?.['.id']) {
      await runRestApi(conn, `/ppp/secret/${encodeURIComponent(targetToEdit['.id'])}`, 'PATCH', body);
      if (matchedNew && matchedOld?.['.id'] && matchedOld['.id'] !== matchedNew['.id']) {
        await runRestApi(conn, `/ppp/secret/${encodeURIComponent(matchedOld['.id'])}`, 'DELETE').catch(() => {});
      }
    } else {
      const createBody = {
        ...body,
        password: cleanSecretPassword || 'iqomedia123',
        profile: targetProfile || 'default',
      };
      try {
        await runRestApi(conn, '/ppp/secret', 'PUT', createBody);
        action = 'created';
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        const lower = msg.toLowerCase();
        if (lower.includes('already have')) {
          const refreshed = normalizeRestRows(await runRestApi<unknown>(conn, '/ppp/secret', 'GET')).map(
            (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? '')]))
          );
          const dupe = refreshed.find((s) => (s.name || '').trim().toLowerCase() === uname.toLowerCase());
          if (dupe?.['.id']) {
            await runRestApi(conn, `/ppp/secret/${encodeURIComponent(dupe['.id'])}`, 'PATCH', body);
            action = 'updated';
          } else {
            throw err;
          }
        } else if (msg.includes('HTTP 405') || msg.includes('HTTP 404')) {
          await runRestApi(conn, '/ppp/secret/add', 'POST', createBody);
          action = 'created';
        } else {
          throw err;
        }
      }
    }

    let kickedActive = 0;
    if (payload.disabled || payload.kickActive || hasRename) {
      const kickNames = new Set([uname.toLowerCase(), ...(hasRename ? [prevUname.toLowerCase()] : [])]);
      const matchesKickInterface = (ifaceName: string): boolean => {
        let normalized = ifaceName.trim();
        if (normalized.startsWith('<') && normalized.endsWith('>')) {
          normalized = normalized.slice(1, -1).trim();
        }
        if (normalized.toLowerCase().startsWith('pppoe-')) {
          normalized = normalized.slice(6).trim();
        }
        return kickNames.has(normalized.toLowerCase());
      };

      const kickFreshRestActives = async () => {
        const freshActivesRaw = await runRestApi<unknown>(conn, '/ppp/active', 'GET').catch(() => []);
        const freshActives = normalizeRestRows(freshActivesRaw);
        for (const act of freshActives) {
          const id = String(act?.['.id'] ?? '').trim();
          if (id && kickNames.has(String(act.name ?? '').trim().toLowerCase())) {
            try {
              await runRestApi(conn, `/ppp/active/${encodeURIComponent(id)}`, 'DELETE');
              kickedActive += 1;
            } catch {
              await runRestApi(conn, '/ppp/active/remove', 'POST', { '.id': id })
                .then(() => {
                  kickedActive += 1;
                })
                .catch(() => {});
            }
          }
        }
      };

      await kickFreshRestActives();

      const ifacesRaw = await runRestApi<unknown>(conn, '/interface', 'GET').catch(() => []);
      for (const iface of normalizeRestRows(ifacesRaw)) {
        const id = String(iface?.['.id'] ?? '').trim();
        const t = String(iface?.type ?? '').trim().toLowerCase();
        const n = String(iface?.name ?? '').trim();
        if (id && (t === 'pppoe-in' || n.toLowerCase().includes('pppoe-')) && matchesKickInterface(n)) {
          await runRestApi(conn, `/interface/${encodeURIComponent(id)}`, 'DELETE').catch(() => {});
        }
      }

      if (payload.disabled) {
        await new Promise((r) => setTimeout(r, 300));
        await kickFreshRestActives();
      }
    }
    return {
      ok: true,
      action,
      ...(resolvedRemote ? { assignedIp: resolvedRemote } : {}),
      kickedActive,
      message: `Secret PPPoE "${uname}" tersinkron ke MikroTik${resolvedRemote ? ` (IP ${resolvedRemote})` : ''}${
        kickedActive > 0 ? ` · ${kickedActive} sesi aktif diputus` : ''
      }.`,
    };
  }

  return runBinaryApi(conn, async (session) => {
    const profiles = await session.command(['/ppp/profile/print']).catch(() => []);
    if (targetProfile && targetProfile !== 'default' && targetProfile !== 'default-encryption') {
      const hasProf = profiles.some(
        (p) => (p.name || '').trim().toLowerCase() === targetProfile.toLowerCase()
      );
      if (!hasProf) {
        const inferredRate =
          normalizeMikrotikRateLimit(payload.rateLimit || '') ||
          inferRateLimitFromProfileName(targetProfile);
        const profArgs = [`=name=${targetProfile}`, '=only-one=yes'];
        if (inferredRate) profArgs.push(`=rate-limit=${inferredRate}`);
        await session.command(['/ppp/profile/add', ...profArgs]).catch(async () => {
          await session.command(['/ppp/profile/add', `=name=${targetProfile}`, '=only-one=yes']).catch(() => {});
        });
      }
    }

    const secrets = await session.command(['/ppp/secret/print']);
    const actives = await session.command(['/ppp/active/print']).catch(() => []);
    const matchedNew = secrets.find((s) => (s.name || '').trim().toLowerCase() === uname.toLowerCase());
    const matchedOld = hasRename
      ? secrets.find((s) => (s.name || '').trim().toLowerCase() === prevUname.toLowerCase())
      : undefined;
    const targetToEdit = matchedNew || matchedOld;

    let resolvedRemote = cleanRemote;
    if (!resolvedRemote && payload.autoAssignFromPool) {
      const existingIp = (targetToEdit?.['remote-address'] || '').trim();
      if (existingIp && parseIpv4ToIntServer(existingIp) !== null) {
        resolvedRemote = existingIp;
      } else {
        const profNameToMatch = (targetProfile || targetToEdit?.profile || 'default').toLowerCase();
        const matchedProf = profiles.find((p) => (p.name || '').trim().toLowerCase() === profNameToMatch);
        const poolRef = (matchedProf?.['remote-address'] || '').trim();
        if (poolRef) {
          const poolRows = await session.command(['/ip/pool/print']).catch(() => []);
          const usedIps = [
            ...secrets.map((s) => s['remote-address'] || ''),
            ...actives.map((a) => a.address || ''),
          ];
          const allocated = allocateFreeIpFromPoolChain(
            poolRef,
            poolRows,
            usedIps,
            matchedProf?.['local-address']
          );
          if (allocated) {
            resolvedRemote = allocated;
          }
        }
      }
    }

    const args: string[] = [`=name=${uname}`, '=service=pppoe'];
    if (cleanSecretPassword) args.push(`=password=${cleanSecretPassword}`);
    if (targetProfile) args.push(`=profile=${targetProfile}`);
    if (resolvedRemote) args.push(`=remote-address=${resolvedRemote}`);
    if (typeof payload.disabled === 'boolean') args.push(`=disabled=${payload.disabled ? 'yes' : 'no'}`);
    if (cleanComment) args.push(`=comment=${cleanComment}`);

    let action: 'created' | 'updated' = 'updated';
    if (targetToEdit?.['.id']) {
      await session.command(['/ppp/secret/set', `=.id=${targetToEdit['.id']}`, ...args]);
      if (matchedNew && matchedOld?.['.id'] && matchedOld['.id'] !== matchedNew['.id']) {
        await session.command(['/ppp/secret/remove', `=.id=${matchedOld['.id']}`]).catch(() => {});
      }
    } else {
      const addArgs = [
        `=name=${uname}`,
        '=service=pppoe',
        `=password=${cleanSecretPassword || 'iqomedia123'}`,
        `=profile=${targetProfile || 'default'}`,
        ...args.filter(
          (a) =>
            !a.startsWith('=name=') &&
            !a.startsWith('=service=') &&
            !a.startsWith('=password=') &&
            !a.startsWith('=profile=')
        ),
      ];
      try {
        await session.command(['/ppp/secret/add', ...addArgs]);
        action = 'created';
      } catch (err) {
        const lower = err instanceof Error ? err.message.toLowerCase() : '';
        if (lower.includes('already have')) {
          const refreshed = await session.command(['/ppp/secret/print']);
          const dupe = refreshed.find((s) => (s.name || '').trim().toLowerCase() === uname.toLowerCase());
          if (dupe?.['.id']) {
            await session.command(['/ppp/secret/set', `=.id=${dupe['.id']}`, ...args]);
            action = 'updated';
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
    }

    let kickedActive = 0;
    if (payload.disabled || payload.kickActive || hasRename) {
      const kickNames = new Set([uname.toLowerCase(), ...(hasRename ? [prevUname.toLowerCase()] : [])]);
      const matchesKickInterface = (ifaceName: string): boolean => {
        let normalized = ifaceName.trim();
        if (normalized.startsWith('<') && normalized.endsWith('>')) {
          normalized = normalized.slice(1, -1).trim();
        }
        if (normalized.toLowerCase().startsWith('pppoe-')) {
          normalized = normalized.slice(6).trim();
        }
        return kickNames.has(normalized.toLowerCase());
      };

      const kickFreshBinaryActives = async () => {
        const freshActives = await session.command(['/ppp/active/print']).catch(() => []);
        for (const act of freshActives) {
          const id = (act?.['.id'] || '').trim();
          if (id && kickNames.has((act.name || '').trim().toLowerCase())) {
            try {
              await session.command(['/ppp/active/remove', `=.id=${id}`]);
              kickedActive += 1;
            } catch {
              await session
                .command(['/ppp/active/remove', `=numbers=${id}`])
                .then(() => {
                  kickedActive += 1;
                })
                .catch(() => {});
            }
          }
        }
      };

      await kickFreshBinaryActives();

      const ifaces = await session.command(['/interface/print', '?type=pppoe-in']).catch(() => []);
      for (const iface of ifaces) {
        const id = (iface?.['.id'] || '').trim();
        const n = (iface?.name || '').trim();
        if (id && matchesKickInterface(n)) {
          await session.command(['/interface/remove', `=.id=${id}`]).catch(() => {});
        }
      }

      if (payload.disabled) {
        await new Promise((r) => setTimeout(r, 300));
        await kickFreshBinaryActives();
      }
    }
    return {
      ok: true,
      action,
      ...(resolvedRemote ? { assignedIp: resolvedRemote } : {}),
      kickedActive,
      message: `Secret PPPoE "${uname}" tersinkron ke MikroTik${resolvedRemote ? ` (IP ${resolvedRemote})` : ''}${
        kickedActive > 0 ? ` · ${kickedActive} sesi aktif diputus` : ''
      }.`,
    };
  });
}

export async function deleteMikrotikProfile(
  conn: MikrotikConnectionInput,
  profileName: string
): Promise<{ ok: boolean; deleted: boolean; message: string }> {
  const cleanName = sanitizeApiValue(profileName);
  if (!cleanName) {
    return { ok: false, deleted: false, message: 'Nama profil PPPoE kosong.' };
  }
  const targetLower = cleanName.toLowerCase();
  if (targetLower === 'default' || targetLower === 'default-encryption') {
    return {
      ok: true,
      deleted: false,
      message: `Profil bawaan MikroTik "${cleanName}" tidak dapat dihapus.`,
    };
  }

  if (conn.apiMode === 'rest-api') {
    const rawProfiles = await runRestApi<unknown>(conn, '/ppp/profile', 'GET');
    const profiles = normalizeRestRows(rawProfiles);
    let deleted = false;
    for (const prof of profiles) {
      const id = String(prof['.id'] ?? '').trim();
      const name = String(prof.name ?? '').trim().toLowerCase();
      if (id && name === targetLower) {
        await runRestApi(conn, `/ppp/profile/${encodeURIComponent(id)}`, 'DELETE');
        deleted = true;
      }
    }
    return {
      ok: true,
      deleted,
      message: deleted
        ? `Profil PPPoE "${cleanName}" berhasil dihapus dari MikroTik.`
        : `Profil PPPoE "${cleanName}" tidak ditemukan di MikroTik (sudah terhapus sebelumnya).`,
    };
  }

  return runBinaryApi(conn, async (session) => {
    const profiles = await session.command(['/ppp/profile/print']);
    let deleted = false;
    for (const prof of profiles) {
      const id = (prof['.id'] || '').trim();
      const name = (prof.name || '').trim().toLowerCase();
      if (id && name === targetLower) {
        try {
          await session.command(['/ppp/profile/remove', `=.id=${id}`]);
        } catch {
          await session.command(['/ppp/profile/remove', `=numbers=${id}`]);
        }
        deleted = true;
      }
    }
    return {
      ok: true,
      deleted,
      message: deleted
        ? `Profil PPPoE "${cleanName}" berhasil dihapus dari MikroTik.`
        : `Profil PPPoE "${cleanName}" tidak ditemukan di MikroTik (sudah terhapus sebelumnya).`,
    };
  });
}

export async function deleteMikrotikSecret(
  conn: MikrotikConnectionInput,
  usernameOrList: string | string[]
): Promise<{ ok: boolean; deleted: boolean; kickedActive: number; message: string }> {
  const rawList = Array.isArray(usernameOrList) ? usernameOrList : [usernameOrList];
  const uniqueNames = Array.from(
    new Set(rawList.map((u) => sanitizeApiValue(String(u || ''))).filter(Boolean))
  );
  if (uniqueNames.length === 0) {
    return { ok: false, deleted: false, kickedActive: 0, message: 'Username secret PPPoE kosong.' };
  }
  const targetSet = new Set(uniqueNames.map((u) => u.toLowerCase()));
  const displayLabel = uniqueNames[0];

  if (conn.apiMode === 'rest-api') {
    const [rawSecrets, rawActives] = await Promise.all([
      runRestApi<unknown>(conn, '/ppp/secret', 'GET'),
      runRestApi<unknown>(conn, '/ppp/active', 'GET').catch(() => []),
    ]);
    const secrets = normalizeRestRows(rawSecrets);
    const actives = normalizeRestRows(rawActives);
    let deleted = false;
    for (const sec of secrets) {
      const id = String(sec?.['.id'] ?? '').trim();
      if (id && targetSet.has(String(sec.name ?? '').trim().toLowerCase())) {
        await runRestApi(conn, `/ppp/secret/${encodeURIComponent(id)}`, 'DELETE');
        deleted = true;
      }
    }
    let kickedActive = 0;
    for (const act of actives) {
      const id = String(act?.['.id'] ?? '').trim();
      if (id && targetSet.has(String(act.name ?? '').trim().toLowerCase())) {
        await runRestApi(conn, `/ppp/active/${encodeURIComponent(id)}`, 'DELETE').catch(() => {});
        kickedActive += 1;
      }
    }
    return {
      ok: true,
      deleted,
      kickedActive,
      message: deleted
        ? `Secret "${displayLabel}" berhasil dihapus dari MikroTik${kickedActive > 0 ? ` (${kickedActive} sesi aktif diputus)` : ''}.`
        : `Secret "${displayLabel}" tidak ditemukan di MikroTik (sudah terhapus sebelumnya).`,
    };
  }

  return runBinaryApi(conn, async (session) => {
    const secrets = await session.command(['/ppp/secret/print']);
    let deleted = false;
    for (const sec of secrets) {
      const id = (sec?.['.id'] || '').trim();
      if (id && targetSet.has((sec.name || '').trim().toLowerCase())) {
        try {
          await session.command(['/ppp/secret/remove', `=.id=${id}`]);
        } catch {
          await session.command(['/ppp/secret/remove', `=numbers=${id}`]);
        }
        deleted = true;
      }
    }
    const actives = await session.command(['/ppp/active/print']).catch(() => []);
    let kickedActive = 0;
    for (const act of actives) {
      const id = (act?.['.id'] || '').trim();
      if (id && targetSet.has((act.name || '').trim().toLowerCase())) {
        await session.command(['/ppp/active/remove', `=.id=${id}`]).catch(async () => {
          await session.command(['/ppp/active/remove', `=numbers=${id}`]).catch(() => {});
        });
        kickedActive += 1;
      }
    }
    return {
      ok: true,
      deleted,
      kickedActive,
      message: deleted
        ? `Secret "${displayLabel}" berhasil dihapus dari MikroTik${kickedActive > 0 ? ` (${kickedActive} sesi aktif diputus)` : ''}.`
        : `Secret "${displayLabel}" tidak ditemukan di MikroTik (sudah terhapus sebelumnya).`,
    };
  });
}

export async function pushMikrotikRadiusConfig(
  conn: MikrotikConnectionInput,
  payload: {
    serverAddress: string;
    authPort: number;
    acctPort: number;
    coaPort: number;
    secret: string;
    enablePppAaa: boolean;
    enableHotspotRadius: boolean;
  }
): Promise<{ ok: boolean; action: 'created' | 'updated'; message: string }> {
  const serverAddress = payload.serverAddress.trim();
  const services = [
    payload.enablePppAaa ? 'ppp' : '',
    payload.enableHotspotRadius ? 'hotspot' : '',
  ]
    .filter(Boolean)
    .join(',') || 'ppp,hotspot';

  if (conn.apiMode === 'rest-api') {
    const existing = normalizeRestRows(await runRestApi<unknown>(conn, '/radius', 'GET'));
    const matched = existing.find(
      (r) =>
        (r.address || '').trim() === serverAddress ||
        (r.comment || '').includes('IQO MEDIA RADIUS') ||
        (r.comment || '').includes('NusaNet Ops RADIUS')
    );
    const body: Record<string, string> = {
      address: serverAddress,
      secret: payload.secret,
      service: services,
      'authentication-port': String(payload.authPort),
      'accounting-port': String(payload.acctPort),
      timeout: '3000ms',
      comment: 'IQO MEDIA RADIUS',
    };

    let action: 'created' | 'updated' = 'updated';
    if (matched?.['.id']) {
      await runRestApi(conn, `/radius/${encodeURIComponent(matched['.id'])}`, 'PATCH', body);
    } else {
      await runRestApi(conn, '/radius', 'PUT', body);
      action = 'created';
    }

    await runRestApi(conn, '/radius/incoming/set', 'POST', {
      accept: 'yes',
      port: String(payload.coaPort),
    }).catch(() => {});

    if (payload.enablePppAaa) {
      await runRestApi(conn, '/ppp/aaa/set', 'POST', {
        'use-radius': 'yes',
        accounting: 'yes',
      }).catch(() => {});
    }

    if (payload.enableHotspotRadius) {
      const hsProfiles = await runRestApi<Array<Record<string, string>>>(
        conn,
        '/ip/hotspot/profile',
        'GET'
      ).catch(() => []);
      for (const hp of hsProfiles) {
        if (hp['.id'] && hp.name !== 'default') {
          await runRestApi(conn, `/ip/hotspot/profile/${encodeURIComponent(hp['.id'])}`, 'PATCH', {
            'use-radius': 'true',
          }).catch(() => {});
        }
      }
    }

    return {
      ok: true,
      action,
      message: `Konfigurasi RADIUS (${serverAddress}:${payload.authPort}) & Incoming CoA (${payload.coaPort}) berhasil diterapkan ke MikroTik.`,
    };
  }

  return runBinaryApi(conn, async (session) => {
    const existing = await session.command(['/radius/print']);
    const matched = existing.find(
      (r) =>
        (r.address || '').trim() === serverAddress ||
        (r.comment || '').includes('IQO MEDIA RADIUS') ||
        (r.comment || '').includes('NusaNet Ops RADIUS')
    );

    const args = [
      `=address=${serverAddress}`,
      `=secret=${payload.secret}`,
      `=service=${services}`,
      `=authentication-port=${payload.authPort}`,
      `=accounting-port=${payload.acctPort}`,
      '=timeout=3000ms',
      '=comment=IQO MEDIA RADIUS',
    ];

    let action: 'created' | 'updated' = 'updated';
    if (matched?.['.id']) {
      await session.command(['/radius/set', `=.id=${matched['.id']}`, ...args]);
    } else {
      await session.command(['/radius/add', ...args]);
      action = 'created';
    }

    await session
      .command(['/radius/incoming/set', '=accept=yes', `=port=${payload.coaPort}`])
      .catch(() => {});

    if (payload.enablePppAaa) {
      await session
        .command(['/ppp/aaa/set', '=use-radius=yes', '=accounting=yes'])
        .catch(() => {});
    }

    if (payload.enableHotspotRadius) {
      const hsProfiles = await session.command(['/ip/hotspot/profile/print']).catch(() => []);
      for (const hp of hsProfiles) {
        if (hp['.id'] && hp.name !== 'default') {
          await session
            .command(['/ip/hotspot/profile/set', `=.id=${hp['.id']}`, '=use-radius=yes'])
            .catch(() => {});
        }
      }
    }

    return {
      ok: true,
      action,
      message: `Konfigurasi RADIUS (${serverAddress}:${payload.authPort}) & Incoming CoA (${payload.coaPort}) berhasil diterapkan ke MikroTik.`,
    };
  });
}

export function parseHotspotDurationToRouterOs(label?: string): string {
  const raw = sanitizeApiValue(label || '').toLowerCase();
  if (!raw || raw.includes('unlimited') || raw === '-') return '';
  if (/^\d+[wdhms]$/.test(raw) || /^\d+d\s+\d{2}:\d{2}:\d{2}$/.test(raw)) {
    return raw.replace(/\s+/g, '');
  }
  const numMatch = raw.match(/(\d+(?:[.,]\d+)?)/);
  const num = numMatch ? Math.max(1, Math.round(Number(numMatch[1].replace(',', '.')))) : 0;
  if (!num) return '';
  if (raw.includes('menit') || raw.includes('min') || raw.endsWith('m')) {
    return `${num}m`;
  }
  if (raw.includes('jam') || raw.includes('hour') || raw.endsWith('h')) {
    return `${num}h`;
  }
  if (raw.includes('minggu') || raw.includes('week') || raw.endsWith('w')) {
    return `${num}w`;
  }
  if (raw.includes('bulan') || raw.includes('month')) {
    return `${num * 30}d`;
  }
  if (raw.includes('hari') || raw.includes('day') || raw.endsWith('d')) {
    return `${num}d`;
  }
  return '';
}

export async function pushMikrotikHotspotProfile(
  conn: MikrotikConnectionInput,
  payload: {
    oldName?: string;
    name: string;
    rateLimit: string;
    sharedUsers: number;
    durationLabel?: string;
    validityLabel?: string;
  }
): Promise<{ ok: boolean; action: 'created' | 'updated'; message: string }> {
  const prevName = sanitizeApiValue(payload.oldName || '');
  const cleanName = sanitizeApiValue(payload.name);
  const cleanRate = normalizeMikrotikRateLimit(payload.rateLimit);
  const sharedUsersStr = String(Math.max(1, Math.min(100, Math.round(payload.sharedUsers || 1))));
  const sessionTimeout = parseHotspotDurationToRouterOs(payload.durationLabel || payload.validityLabel);

  if (conn.apiMode === 'rest-api') {
    const rawExisting = await runRestApi<unknown>(conn, '/ip/hotspot/user/profile', 'GET');
    const existing = normalizeRestRows(rawExisting);
    const matched =
      existing.find((p) => (p.name || '').trim().toLowerCase() === cleanName.toLowerCase()) ||
      (prevName
        ? existing.find((p) => (p.name || '').trim().toLowerCase() === prevName.toLowerCase())
        : undefined);

    const buildBody = (opts: { includeRate: boolean; includeTimeout: boolean }) => {
      const body: Record<string, string> = {
        name: cleanName,
        'shared-users': sharedUsersStr,
      };
      if (opts.includeRate && cleanRate) body['rate-limit'] = cleanRate;
      if (opts.includeTimeout && sessionTimeout) body['session-timeout'] = sessionTimeout;
      return body;
    };

    const writeRest = async (opts: { includeRate: boolean; includeTimeout: boolean }) => {
      const body = buildBody(opts);
      if (matched?.['.id']) {
        await runRestApi(conn, `/ip/hotspot/user/profile/${encodeURIComponent(matched['.id'])}`, 'PATCH', body);
        return 'updated' as const;
      }
      try {
        await runRestApi(conn, '/ip/hotspot/user/profile', 'PUT', body);
        return 'created' as const;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('already have')) {
          const refreshed = normalizeRestRows(await runRestApi<unknown>(conn, '/ip/hotspot/user/profile', 'GET'));
          const dupe = refreshed.find((p) => (p.name || '').trim().toLowerCase() === cleanName.toLowerCase());
          if (dupe?.['.id']) {
            await runRestApi(conn, `/ip/hotspot/user/profile/${encodeURIComponent(dupe['.id'])}`, 'PATCH', body);
            return 'updated' as const;
          }
        }
        if (msg.includes('HTTP 405') || msg.includes('HTTP 404')) {
          await runRestApi(conn, '/ip/hotspot/user/profile/add', 'POST', body);
          return 'created' as const;
        }
        throw err;
      }
    };

    try {
      const action = await writeRest({ includeRate: true, includeTimeout: true });
      return {
        ok: true,
        action,
        message: `Profil Hotspot "${cleanName}" berhasil ${action === 'updated' ? 'diperbarui' : 'ditulis'} di MikroTik.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const dropRate = Boolean(cleanRate && msg.includes('rate-limit'));
      const dropTimeout = Boolean(sessionTimeout && msg.includes('session-timeout'));
      if (dropRate || dropTimeout) {
        const action = await writeRest({ includeRate: !dropRate, includeTimeout: !dropTimeout });
        return {
          ok: true,
          action,
          message: `Profil Hotspot "${cleanName}" ${action === 'updated' ? 'diperbarui' : 'dibuat'} di MikroTik.`,
        };
      }
      throw err;
    }
  }

  return runBinaryApi(conn, async (session) => {
    const existing = await session.command(['/ip/hotspot/user/profile/print']);
    const matched =
      existing.find((p) => (p.name || '').trim().toLowerCase() === cleanName.toLowerCase()) ||
      (prevName
        ? existing.find((p) => (p.name || '').trim().toLowerCase() === prevName.toLowerCase())
        : undefined);

    const buildArgs = (opts: { includeRate: boolean; includeTimeout: boolean }): string[] => {
      const args = [`=name=${cleanName}`, `=shared-users=${sharedUsersStr}`];
      if (opts.includeRate && cleanRate) args.push(`=rate-limit=${cleanRate}`);
      if (opts.includeTimeout && sessionTimeout) args.push(`=session-timeout=${sessionTimeout}`);
      return args;
    };

    const writeBinary = async (opts: { includeRate: boolean; includeTimeout: boolean }) => {
      const args = buildArgs(opts);
      if (matched?.['.id']) {
        await session.command(['/ip/hotspot/user/profile/set', `=.id=${matched['.id']}`, ...args]);
        return 'updated' as const;
      }
      await session.command(['/ip/hotspot/user/profile/add', ...args]);
      return 'created' as const;
    };

    try {
      const action = await writeBinary({ includeRate: true, includeTimeout: true });
      return {
        ok: true,
        action,
        message: `Profil Hotspot "${cleanName}" berhasil ${action === 'updated' ? 'diperbarui' : 'ditulis'} di MikroTik.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const dropRate = Boolean(cleanRate && msg.includes('rate-limit'));
      const dropTimeout = Boolean(sessionTimeout && msg.includes('session-timeout'));
      if (dropRate || dropTimeout) {
        const action = await writeBinary({ includeRate: !dropRate, includeTimeout: !dropTimeout });
        return {
          ok: true,
          action,
          message: `Profil Hotspot "${cleanName}" ${action === 'updated' ? 'diperbarui' : 'dibuat'} di MikroTik.`,
        };
      }
      throw err;
    }
  });
}

export async function deleteMikrotikHotspotProfile(
  conn: MikrotikConnectionInput,
  profileName: string
): Promise<{ ok: boolean; deleted: boolean; message: string }> {
  const cleanName = sanitizeApiValue(profileName);
  if (!cleanName || cleanName.toLowerCase() === 'default') {
    return { ok: true, deleted: false, message: 'Profil default Hotspot MikroTik tidak dihapus.' };
  }

  if (conn.apiMode === 'rest-api') {
    const existing = normalizeRestRows(await runRestApi<unknown>(conn, '/ip/hotspot/user/profile', 'GET'));
    let deleted = false;
    for (const row of existing) {
      const id = String(row?.['.id'] ?? '').trim();
      if (id && String(row.name ?? '').trim().toLowerCase() === cleanName.toLowerCase()) {
        await runRestApi(conn, `/ip/hotspot/user/profile/${encodeURIComponent(id)}`, 'DELETE');
        deleted = true;
      }
    }
    return {
      ok: true,
      deleted,
      message: deleted
        ? `Profil Hotspot "${cleanName}" berhasil dihapus dari MikroTik.`
        : `Profil Hotspot "${cleanName}" tidak ditemukan di MikroTik.`,
    };
  }

  return runBinaryApi(conn, async (session) => {
    const existing = await session.command(['/ip/hotspot/user/profile/print']);
    let deleted = false;
    for (const row of existing) {
      const id = (row?.['.id'] || '').trim();
      if (id && (row.name || '').trim().toLowerCase() === cleanName.toLowerCase()) {
        try {
          await session.command(['/ip/hotspot/user/profile/remove', `=.id=${id}`]);
        } catch {
          await session.command(['/ip/hotspot/user/profile/remove', `=numbers=${id}`]);
        }
        deleted = true;
      }
    }
    return {
      ok: true,
      deleted,
      message: deleted
        ? `Profil Hotspot "${cleanName}" berhasil dihapus dari MikroTik.`
        : `Profil Hotspot "${cleanName}" tidak ditemukan di MikroTik.`,
    };
  });
}

export interface HotspotUserSyncPayloadItem {
  oldCode?: string;
  code: string;
  password?: string;
  profileName: string;
  durationLabel?: string;
  speedLimit?: string;
  status?: 'tersedia' | 'terpakai' | 'kadaluarsa';
  disabled?: boolean;
  comment?: string;
}

export async function pushMikrotikHotspotUsers(
  conn: MikrotikConnectionInput,
  users: HotspotUserSyncPayloadItem[]
): Promise<{
  ok: boolean;
  created: number;
  updated: number;
  total: number;
  message: string;
}> {
  const cleanedUsers = users
    .map((u) => ({
      oldCode: sanitizeApiValue(u.oldCode || ''),
      code: sanitizeApiValue(u.code || ''),
      password: sanitizeApiValue(u.password || u.code || ''),
      profileName: sanitizeApiValue(u.profileName || 'default') || 'default',
      limitUptime: parseHotspotDurationToRouterOs(u.durationLabel),
      speedLimit: sanitizeApiValue(u.speedLimit || ''),
      disabled: typeof u.disabled === 'boolean' ? u.disabled : u.status === 'kadaluarsa',
      comment: sanitizeApiValue(u.comment || 'IQO MEDIA Voucher').slice(0, 120),
    }))
    .filter((u) => u.code.length >= 2);

  if (cleanedUsers.length === 0) {
    return { ok: true, created: 0, updated: 0, total: 0, message: 'Tidak ada voucher untuk dikirim.' };
  }

  let created = 0;
  let updated = 0;

  if (conn.apiMode === 'rest-api') {
    const [rawProfiles, rawUsers] = await Promise.all([
      runRestApi<unknown>(conn, '/ip/hotspot/user/profile', 'GET').catch(() => []),
      runRestApi<unknown>(conn, '/ip/hotspot/user', 'GET'),
    ]);
    const existingProfiles = new Set(
      normalizeRestRows(rawProfiles)
        .map((p) => (p.name || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const existingUsers = normalizeRestRows(rawUsers);
    const kickTargets = new Set<string>();
    let hasDisabledPush = false;

    for (const item of cleanedUsers) {
      if (item.profileName.toLowerCase() !== 'default' && !existingProfiles.has(item.profileName.toLowerCase())) {
        await pushMikrotikHotspotProfile(conn, {
          name: item.profileName,
          rateLimit: item.speedLimit || '5M/5M',
          sharedUsers: 1,
          durationLabel: item.limitUptime,
        }).catch(() => {});
        existingProfiles.add(item.profileName.toLowerCase());
      }

      const matched =
        existingUsers.find((r) => (r.name || '').trim().toLowerCase() === item.code.toLowerCase()) ||
        (item.oldCode
          ? existingUsers.find((r) => (r.name || '').trim().toLowerCase() === item.oldCode.toLowerCase())
          : undefined);

      const body: Record<string, string> = {
        name: item.code,
        password: item.password,
        profile: item.profileName,
        disabled: item.disabled ? 'true' : 'false',
        comment: item.comment,
      };
      if (item.limitUptime) body['limit-uptime'] = item.limitUptime;

      if (matched?.['.id']) {
        await runRestApi(conn, `/ip/hotspot/user/${encodeURIComponent(matched['.id'])}`, 'PATCH', body);
        updated += 1;
      } else {
        try {
          await runRestApi(conn, '/ip/hotspot/user', 'PUT', body);
          created += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (msg.includes('HTTP 405') || msg.includes('HTTP 404')) {
            await runRestApi(conn, '/ip/hotspot/user/add', 'POST', body);
            created += 1;
          } else {
            throw err;
          }
        }
      }

      if (item.disabled || (item.oldCode && item.oldCode.toLowerCase() !== item.code.toLowerCase())) {
        if (item.disabled) hasDisabledPush = true;
        kickTargets.add(item.code.toLowerCase());
        if (item.oldCode) kickTargets.add(item.oldCode.toLowerCase());
      }
    }

    if (kickTargets.size > 0) {
      const kickedAddresses = new Set<string>();
      const kickedMacs = new Set<string>();

      const kickFreshHotspotRest = async () => {
        const [rawActives, rawCookies] = await Promise.all([
          runRestApi<unknown>(conn, '/ip/hotspot/active', 'GET').catch(() => []),
          runRestApi<unknown>(conn, '/ip/hotspot/cookie', 'GET').catch(() => []),
        ]);
        for (const act of normalizeRestRows(rawActives)) {
          const id = String(act?.['.id'] ?? '').trim();
          const uname = String(act?.user ?? act?.name ?? '').trim().toLowerCase();
          if (id && kickTargets.has(uname)) {
            const addr = String(act?.address ?? '').trim();
            const mac = String(act?.['mac-address'] ?? '').trim().toLowerCase();
            if (addr) kickedAddresses.add(addr);
            if (mac) kickedMacs.add(mac);
            try {
              await runRestApi(conn, `/ip/hotspot/active/${encodeURIComponent(id)}`, 'DELETE');
            } catch {
              await runRestApi(conn, '/ip/hotspot/active/remove', 'POST', { '.id': id }).catch(() => {});
            }
          }
        }
        for (const ck of normalizeRestRows(rawCookies)) {
          const id = String(ck?.['.id'] ?? '').trim();
          const uname = String(ck?.user ?? ck?.name ?? '').trim().toLowerCase();
          const mac = String(ck?.['mac-address'] ?? '').trim().toLowerCase();
          if (id && (kickTargets.has(uname) || (mac && kickedMacs.has(mac)))) {
            try {
              await runRestApi(conn, `/ip/hotspot/cookie/${encodeURIComponent(id)}`, 'DELETE');
            } catch {
              await runRestApi(conn, '/ip/hotspot/cookie/remove', 'POST', { '.id': id }).catch(() => {});
            }
          }
        }
      };

      await kickFreshHotspotRest();

      if (kickedAddresses.size > 0 || kickedMacs.size > 0) {
        const rawHosts = await runRestApi<unknown>(conn, '/ip/hotspot/host', 'GET').catch(() => []);
        for (const hostRow of normalizeRestRows(rawHosts)) {
          const id = String(hostRow?.['.id'] ?? '').trim();
          const addr = String(hostRow?.address ?? '').trim();
          const mac = String(hostRow?.['mac-address'] ?? '').trim().toLowerCase();
          const authorized = String(hostRow?.authorized ?? '').trim().toLowerCase() === 'true';
          if (id && authorized && ((addr && kickedAddresses.has(addr)) || (mac && kickedMacs.has(mac)))) {
            await runRestApi(conn, `/ip/hotspot/host/${encodeURIComponent(id)}`, 'DELETE').catch(() => {});
          }
        }
      }

      if (hasDisabledPush) {
        await new Promise((r) => setTimeout(r, 250));
        await kickFreshHotspotRest();
      }
    }

    return {
      ok: true,
      created,
      updated,
      total: created + updated,
      message: `${created + updated} voucher Hotspot tersinkron ke MikroTik (${created} baru, ${updated} diperbarui).`,
    };
  }

  return runBinaryApi(conn, async (session) => {
    const [existingProfilesRows, existingUsers] = await Promise.all([
      session.command(['/ip/hotspot/user/profile/print']).catch(() => []),
      session.command(['/ip/hotspot/user/print']),
    ]);

    const existingProfiles = new Set(
      existingProfilesRows.map((p) => (p.name || '').trim().toLowerCase()).filter(Boolean)
    );
    const kickTargets = new Set<string>();
    let hasDisabledPush = false;

    for (const item of cleanedUsers) {
      if (item.profileName.toLowerCase() !== 'default' && !existingProfiles.has(item.profileName.toLowerCase())) {
        const profArgs = [`=name=${item.profileName}`, '=shared-users=1'];
        const cleanRate = normalizeMikrotikRateLimit(item.speedLimit || '');
        if (cleanRate) profArgs.push(`=rate-limit=${cleanRate}`);
        if (item.limitUptime) profArgs.push(`=session-timeout=${item.limitUptime}`);
        await session.command(['/ip/hotspot/user/profile/add', ...profArgs]).catch(() => {});
        existingProfiles.add(item.profileName.toLowerCase());
      }

      const matched =
        existingUsers.find((r) => (r.name || '').trim().toLowerCase() === item.code.toLowerCase()) ||
        (item.oldCode
          ? existingUsers.find((r) => (r.name || '').trim().toLowerCase() === item.oldCode.toLowerCase())
          : undefined);

      const args = [
        `=name=${item.code}`,
        `=password=${item.password}`,
        `=profile=${item.profileName}`,
        `=disabled=${item.disabled ? 'yes' : 'no'}`,
        `=comment=${item.comment}`,
      ];
      if (item.limitUptime) args.push(`=limit-uptime=${item.limitUptime}`);

      if (matched?.['.id']) {
        await session.command(['/ip/hotspot/user/set', `=.id=${matched['.id']}`, ...args]);
        updated += 1;
      } else {
        await session.command(['/ip/hotspot/user/add', ...args]);
        created += 1;
      }

      if (item.disabled || (item.oldCode && item.oldCode.toLowerCase() !== item.code.toLowerCase())) {
        if (item.disabled) hasDisabledPush = true;
        kickTargets.add(item.code.toLowerCase());
        if (item.oldCode) kickTargets.add(item.oldCode.toLowerCase());
      }
    }

    if (kickTargets.size > 0) {
      const kickedAddresses = new Set<string>();
      const kickedMacs = new Set<string>();

      const kickFreshHotspotBinary = async () => {
        const [activeRows, cookieRows] = await Promise.all([
          session.command(['/ip/hotspot/active/print']).catch(() => []),
          session.command(['/ip/hotspot/cookie/print']).catch(() => []),
        ]);
        for (const act of activeRows) {
          const id = (act?.['.id'] || '').trim();
          const uname = (act?.user || act?.name || '').trim().toLowerCase();
          if (id && kickTargets.has(uname)) {
            const addr = (act?.address || '').trim();
            const mac = (act?.['mac-address'] || '').trim().toLowerCase();
            if (addr) kickedAddresses.add(addr);
            if (mac) kickedMacs.add(mac);
            await session.command(['/ip/hotspot/active/remove', `=.id=${id}`]).catch(async () => {
              await session.command(['/ip/hotspot/active/remove', `=numbers=${id}`]).catch(() => {});
            });
          }
        }
        for (const ck of cookieRows) {
          const id = (ck?.['.id'] || '').trim();
          const uname = (ck?.user || ck?.name || '').trim().toLowerCase();
          const mac = (ck?.['mac-address'] || '').trim().toLowerCase();
          if (id && (kickTargets.has(uname) || (mac && kickedMacs.has(mac)))) {
            await session.command(['/ip/hotspot/cookie/remove', `=.id=${id}`]).catch(async () => {
              await session.command(['/ip/hotspot/cookie/remove', `=numbers=${id}`]).catch(() => {});
            });
          }
        }
      };

      await kickFreshHotspotBinary();

      if (kickedAddresses.size > 0 || kickedMacs.size > 0) {
        const hostRows = await session.command(['/ip/hotspot/host/print']).catch(() => []);
        for (const hostRow of hostRows) {
          const id = (hostRow?.['.id'] || '').trim();
          const addr = (hostRow?.address || '').trim();
          const mac = (hostRow?.['mac-address'] || '').trim().toLowerCase();
          const authorized =
            String(hostRow?.authorized || '').trim().toLowerCase() === 'true' ||
            String(hostRow?.authorized || '').trim().toLowerCase() === 'yes';
          if (id && authorized && ((addr && kickedAddresses.has(addr)) || (mac && kickedMacs.has(mac)))) {
            await session.command(['/ip/hotspot/host/remove', `=.id=${id}`]).catch(() => {});
          }
        }
      }

      if (hasDisabledPush) {
        await new Promise((r) => setTimeout(r, 250));
        await kickFreshHotspotBinary();
      }
    }

    return {
      ok: true,
      created,
      updated,
      total: created + updated,
      message: `${created + updated} voucher Hotspot tersinkron ke MikroTik (${created} baru, ${updated} diperbarui).`,
    };
  });
}

export async function deleteMikrotikHotspotUsers(
  conn: MikrotikConnectionInput,
  codes: string | string[]
): Promise<{ ok: boolean; deleted: boolean; kickedActive: number; message: string }> {
  const codeList = Array.from(
    new Set(
      (Array.isArray(codes) ? codes : [codes])
        .map((c) => sanitizeApiValue(c || ''))
        .filter(Boolean)
    )
  );
  if (codeList.length === 0) {
    return { ok: true, deleted: false, kickedActive: 0, message: 'Kode voucher kosong.' };
  }
  const targetSet = new Set(codeList.map((c) => c.toLowerCase()));
  const displayLabel = codeList[0];

  if (conn.apiMode === 'rest-api') {
    const [rawUsers, rawActives] = await Promise.all([
      runRestApi<unknown>(conn, '/ip/hotspot/user', 'GET'),
      runRestApi<unknown>(conn, '/ip/hotspot/active', 'GET').catch(() => []),
    ]);
    const users = normalizeRestRows(rawUsers);
    const actives = normalizeRestRows(rawActives);

    let deleted = false;
    for (const u of users) {
      const id = String(u?.['.id'] ?? '').trim();
      if (id && targetSet.has(String(u.name ?? '').trim().toLowerCase())) {
        await runRestApi(conn, `/ip/hotspot/user/${encodeURIComponent(id)}`, 'DELETE');
        deleted = true;
      }
    }
    let kickedActive = 0;
    for (const act of actives) {
      const id = String(act?.['.id'] ?? '').trim();
      const uname = String(act?.user ?? act?.name ?? '').trim().toLowerCase();
      if (id && targetSet.has(uname)) {
        await runRestApi(conn, `/ip/hotspot/active/${encodeURIComponent(id)}`, 'DELETE').catch(() => {});
        kickedActive += 1;
      }
    }
    return {
      ok: true,
      deleted,
      kickedActive,
      message: deleted
        ? `Voucher Hotspot "${displayLabel}" dihapus dari MikroTik${kickedActive > 0 ? ` (${kickedActive} sesi diputus)` : ''}.`
        : `Voucher Hotspot "${displayLabel}" tidak ditemukan di MikroTik.`,
    };
  }

  return runBinaryApi(conn, async (session) => {
    const users = await session.command(['/ip/hotspot/user/print']);
    let deleted = false;
    for (const u of users) {
      const id = (u?.['.id'] || '').trim();
      if (id && targetSet.has((u.name || '').trim().toLowerCase())) {
        try {
          await session.command(['/ip/hotspot/user/remove', `=.id=${id}`]);
        } catch {
          await session.command(['/ip/hotspot/user/remove', `=numbers=${id}`]);
        }
        deleted = true;
      }
    }
    const actives = await session.command(['/ip/hotspot/active/print']).catch(() => []);
    let kickedActive = 0;
    for (const act of actives) {
      const id = (act?.['.id'] || '').trim();
      const uname = (act?.user || act?.name || '').trim().toLowerCase();
      if (id && targetSet.has(uname)) {
        await session.command(['/ip/hotspot/active/remove', `=.id=${id}`]).catch(async () => {
          await session.command(['/ip/hotspot/active/remove', `=numbers=${id}`]).catch(() => {});
        });
        kickedActive += 1;
      }
    }
    return {
      ok: true,
      deleted,
      kickedActive,
      message: deleted
        ? `Voucher Hotspot "${displayLabel}" dihapus dari MikroTik${kickedActive > 0 ? ` (${kickedActive} sesi diputus)` : ''}.`
        : `Voucher Hotspot "${displayLabel}" tidak ditemukan di MikroTik.`,
    };
  });
}

export interface PulledMikrotikInterface {
  name: string;
  defaultName: string;
  type: string;
  running: boolean;
  disabled: boolean;
  comment: string;
  macAddress: string;
  rxBytes: number;
  txBytes: number;
}

export interface MikrotikInterfaceTrafficSample {
  interfaceName: string;
  rxBps: number;
  txBps: number;
  rxMbps: number;
  txMbps: number;
  rxPacketsPerSec: number;
  txPacketsPerSec: number;
  rxBytesTotal: number;
  txBytesTotal: number;
  running: boolean;
  mode: 'monitor' | 'counter';
  timestamp: string;
}

function getInterfaceSortRank(item: PulledMikrotikInterface): number {
  const t = item.type.toLowerCase();
  const n = item.name.toLowerCase();
  if (t === 'ether' || n.startsWith('ether') || n.startsWith('eth')) return 1;
  if (n.startsWith('sfp')) return 2;
  if (t === 'pppoe-out' || n.startsWith('pppoe-out') || n.includes('wan')) return 3;
  if (t === 'vlan' || n.startsWith('vlan')) return 4;
  if (t === 'bridge' || n.startsWith('bridge')) return 5;
  if (t === 'wlan' || t === 'wifi' || n.startsWith('wlan') || n.startsWith('wifi')) return 6;
  return 9;
}

export async function pullMikrotikInterfaces(
  conn: MikrotikConnectionInput
): Promise<PulledMikrotikInterface[]> {
  let rows: Array<Record<string, string>> = [];
  if (conn.apiMode === 'rest-api') {
    const raw = await runRestApi<unknown>(conn, '/interface', 'GET', undefined, 5000);
    rows = normalizeRestRows(raw);
  } else {
    rows = await runBinaryApi(conn, async (session) => session.command(['/interface/print']));
  }

  return rows
    .filter((r) => {
      const name = (r.name || '').trim();
      const type = (r.type || '').trim().toLowerCase();
      if (!name) return false;
      // Exclude dynamic per-customer PPPoE tunnels so the WAN/ETH selector stays focused
      if (type === 'pppoe-in' || name.startsWith('<pppoe-')) return false;
      return true;
    })
    .map((r) => {
      const runningRaw = String(r.running ?? '').toLowerCase();
      const disabledRaw = String(r.disabled ?? '').toLowerCase();
      const rxBytes = Number(r['rx-byte']);
      const txBytes = Number(r['tx-byte']);
      return {
        name: (r.name || '').trim(),
        defaultName: (r['default-name'] || '').trim(),
        type: (r.type || '').trim() || 'other',
        running: runningRaw === 'true' || runningRaw === 'yes',
        disabled: disabledRaw === 'true' || disabledRaw === 'yes',
        comment: (r.comment || '').trim(),
        macAddress: (r['mac-address'] || '').trim(),
        rxBytes: Number.isFinite(rxBytes) && rxBytes >= 0 ? Math.round(rxBytes) : 0,
        txBytes: Number.isFinite(txBytes) && txBytes >= 0 ? Math.round(txBytes) : 0,
      };
    })
    .sort((a, b) => {
      const rankDiff = getInterfaceSortRank(a) - getInterfaceSortRank(b);
      if (rankDiff !== 0) return rankDiff;
      return a.name.localeCompare(b.name, 'id', { numeric: true });
    });
}

function parseMikrotikRateNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, value);
  if (typeof value !== 'string') return 0;
  const cleaned = value.trim();
  const num = Number(cleaned);
  if (Number.isFinite(num)) return Math.max(0, num);
  return 0;
}

export async function monitorMikrotikInterfaceTraffic(
  conn: MikrotikConnectionInput,
  interfaceName: string
): Promise<MikrotikInterfaceTrafficSample> {
  const safeName = interfaceName.trim();
  if (!safeName || safeName.length > 80 || /[\r\n]/.test(safeName)) {
    throw new Error('Nama interface MikroTik tidak valid.');
  }

  let rxBps = 0;
  let txBps = 0;
  let rxPacketsPerSec = 0;
  let txPacketsPerSec = 0;
  let rxBytesTotal = 0;
  let txBytesTotal = 0;
  let running = true;
  let mode: 'monitor' | 'counter' = 'monitor';

  if (conn.apiMode === 'rest-api') {
    let monitored = false;
    try {
      const rawMon = await runRestApi<unknown>(
        conn,
        '/interface/monitor-traffic',
        'POST',
        { interface: safeName, once: 'true' },
        4500
      );
      const monRows = normalizeRestRows(rawMon);
      const row = monRows[0];
      if (row) {
        rxBps = parseMikrotikRateNumber(row['rx-bits-per-second']);
        txBps = parseMikrotikRateNumber(row['tx-bits-per-second']);
        rxPacketsPerSec = parseMikrotikRateNumber(row['rx-packets-per-second']);
        txPacketsPerSec = parseMikrotikRateNumber(row['tx-packets-per-second']);
        if (row.running !== undefined) {
          const runStr = String(row.running).toLowerCase();
          running = runStr === 'true' || runStr === 'yes';
        }
        monitored = true;
      }
    } catch {
      monitored = false;
    }

    if (!monitored) {
      mode = 'counter';
    }
    // Always fetch counters as well if fallback is needed or to track total bytes
    if (!monitored) {
      const rawIface = await runRestApi<unknown>(conn, '/interface', 'GET', undefined, 4500);
      const matched = normalizeRestRows(rawIface).find(
        (r) => (r.name || '').trim().toLowerCase() === safeName.toLowerCase()
      );
      if (!matched) {
        throw new Error(`Interface "${safeName}" tidak ditemukan di MikroTik ${conn.host}.`);
      }
      rxBytesTotal = parseMikrotikRateNumber(matched['rx-byte']);
      txBytesTotal = parseMikrotikRateNumber(matched['tx-byte']);
      const runStr = String(matched.running ?? '').toLowerCase();
      running = runStr === 'true' || runStr === 'yes';
    }
  } else {
    const result = await runBinaryApi(conn, async (session) => {
      try {
        const monRows = await session.command([
          '/interface/monitor-traffic',
          `=interface=${safeName}`,
          '=once=',
        ]);
        const row = monRows[0];
        if (row) {
          return {
            mode: 'monitor' as const,
            rxBps: parseMikrotikRateNumber(row['rx-bits-per-second']),
            txBps: parseMikrotikRateNumber(row['tx-bits-per-second']),
            rxPacketsPerSec: parseMikrotikRateNumber(row['rx-packets-per-second']),
            txPacketsPerSec: parseMikrotikRateNumber(row['tx-packets-per-second']),
            rxBytesTotal: 0,
            txBytesTotal: 0,
            running:
              row.running === undefined
                ? true
                : String(row.running).toLowerCase() === 'true' ||
                  String(row.running).toLowerCase() === 'yes',
          };
        }
      } catch {
        // Fallback to interface byte counters below
      }
      const rows = await session.command(['/interface/print', `?name=${safeName}`]);
      const matched = rows[0];
      if (!matched) {
        throw new Error(`Interface "${safeName}" tidak ditemukan di MikroTik ${conn.host}.`);
      }
      const runStr = String(matched.running ?? '').toLowerCase();
      return {
        mode: 'counter' as const,
        rxBps: 0,
        txBps: 0,
        rxPacketsPerSec: 0,
        txPacketsPerSec: 0,
        rxBytesTotal: parseMikrotikRateNumber(matched['rx-byte']),
        txBytesTotal: parseMikrotikRateNumber(matched['tx-byte']),
        running: runStr === 'true' || runStr === 'yes',
      };
    });

    mode = result.mode;
    rxBps = result.rxBps;
    txBps = result.txBps;
    rxPacketsPerSec = result.rxPacketsPerSec;
    txPacketsPerSec = result.txPacketsPerSec;
    rxBytesTotal = result.rxBytesTotal;
    txBytesTotal = result.txBytesTotal;
    running = result.running;
  }

  return {
    interfaceName: safeName,
    rxBps,
    txBps,
    rxMbps: Number((rxBps / 1_000_000).toFixed(2)),
    txMbps: Number((txBps / 1_000_000).toFixed(2)),
    rxPacketsPerSec: Math.round(rxPacketsPerSec),
    txPacketsPerSec: Math.round(txPacketsPerSec),
    rxBytesTotal: Math.round(rxBytesTotal),
    txBytesTotal: Math.round(txBytesTotal),
    running,
    mode,
    timestamp: new Date().toISOString(),
  };
}

