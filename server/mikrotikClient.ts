import crypto from 'crypto';
import fs from 'fs';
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
      ((first & ~0xf0) << 24) +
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
    this.socket.setTimeout(7000);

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

  private readSentence(timeoutMs = 7000): Promise<string[]> {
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

  async waitConnect(timeoutMs = 6000): Promise<void> {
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

async function runRestApi<T>(
  conn: MikrotikConnectionInput,
  apiPath: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'GET',
  body?: Record<string, unknown>
): Promise<T> {
  const protocol = conn.port === 443 ? 'https' : 'http';
  const password = resolveMikrotikPassword(conn);
  const url = `${protocol}://${conn.host}:${conn.port}/rest${apiPath}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (conn.username) {
    headers.Authorization = `Basic ${Buffer.from(`${conn.username}:${password}`).toString('base64')}`;
  }
  if (body) {
    headers['Content-Type'] = 'application/json';
  }
  const resp = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new Error(
      `MikroTik REST API merespons HTTP ${resp.status}${detail ? `: ${detail.slice(0, 120)}` : ''}`
    );
  }
  if (resp.status === 204) return [] as unknown as T;
  const rawText = await resp.text();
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

export async function pullMikrotikProfiles(
  conn: MikrotikConnectionInput
): Promise<PulledMikrotikProfile[]> {
  let rows: Array<Record<string, string>> = [];
  if (conn.apiMode === 'rest-api') {
    rows = await runRestApi<Array<Record<string, string>>>(conn, '/ppp/profile', 'GET');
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
    [secretRows, activeRows] = await Promise.all([
      runRestApi<Array<Record<string, string>>>(conn, '/ppp/secret', 'GET'),
      runRestApi<Array<Record<string, string>>>(conn, '/ppp/active', 'GET').catch(() => []),
    ]);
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
        password: (r.password || '').trim() || 'nusanet123',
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

  if (conn.apiMode === 'rest-api') {
    [activeRows, secretRows] = await Promise.all([
      runRestApi<Array<Record<string, string>>>(conn, '/ppp/active', 'GET'),
      runRestApi<Array<Record<string, string>>>(conn, '/ppp/secret', 'GET').catch(() => []),
    ]);
  } else {
    const res = await runBinaryApi(conn, async (session) => {
      const actives = await session.command(['/ppp/active/print']);
      const secrets = await session.command(['/ppp/secret/print']).catch(() => []);
      return { actives, secrets };
    });
    activeRows = res.actives;
    secretRows = res.secrets;
  }

  const activeSessions: PulledMikrotikActiveSession[] = activeRows
    .map((act) => ({
      username: (act.name || '').trim(),
      address: (act.address || '').trim() || 'Dinamis',
      callerId: (act['caller-id'] || '').trim() || '00:00:00:00:00:00',
      uptime: (act.uptime || '').trim() || 'Aktif',
    }))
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

  return {
    activeSessions,
    secretStates,
    activeCount: activeSessions.length,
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
  const searchName = (payload.oldName || payload.name).trim();
  const cleanName = payload.name.trim();
  const cleanRate = (payload.rateLimit || '').trim();
  const cleanLocal = (payload.localAddress || '').trim();
  const cleanRemote = (payload.remotePool || '').trim();
  const onlyOneVal = payload.sharedUsers <= 1 ? 'yes' : 'no';

  if (conn.apiMode === 'rest-api') {
    const existing = await runRestApi<Array<Record<string, string>>>(conn, '/ppp/profile', 'GET');
    const matched = existing.find(
      (p) => (p.name || '').trim().toLowerCase() === searchName.toLowerCase()
    );

    const buildBody = (includeRemote: boolean): Record<string, string> => {
      const b: Record<string, string> = {
        name: cleanName,
        'only-one': onlyOneVal,
      };
      if (cleanRate && cleanRate.toLowerCase() !== 'unlimited') b['rate-limit'] = cleanRate;
      if (cleanLocal) b['local-address'] = cleanLocal;
      if (includeRemote && cleanRemote) b['remote-address'] = cleanRemote;
      return b;
    };

    const writeRest = async (includeRemote: boolean) => {
      const body = buildBody(includeRemote);
      if (matched?.['.id']) {
        await runRestApi(conn, `/ppp/profile/${encodeURIComponent(matched['.id'])}`, 'PATCH', body);
        return 'updated' as const;
      }
      try {
        await runRestApi(conn, '/ppp/profile', 'PUT', body);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('HTTP 405') || msg.includes('HTTP 404')) {
          await runRestApi(conn, '/ppp/profile/add', 'POST', body);
        } else {
          throw err;
        }
      }
      return 'created' as const;
    };

    try {
      const action = await writeRest(true);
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
      if (cleanRemote && (msg.includes('remote-address') || msg.includes('pool') || msg.includes('input does not match'))) {
        const action = await writeRest(false);
        return {
          ok: true,
          action,
          message: `Profil "${cleanName}" ${action === 'updated' ? 'diperbarui' : 'dibuat'} di MikroTik (tanpa remote-address karena pool "${cleanRemote}" belum ada di router).`,
        };
      }
      throw err;
    }
  }

  return runBinaryApi(conn, async (session) => {
    const existing = await session.command(['/ppp/profile/print']);
    const matched = existing.find(
      (p) => (p.name || '').trim().toLowerCase() === searchName.toLowerCase()
    );

    const buildArgs = (includeRemote: boolean): string[] => {
      const args = [`=name=${cleanName}`, `=only-one=${onlyOneVal}`];
      if (cleanRate && cleanRate.toLowerCase() !== 'unlimited') {
        args.push(`=rate-limit=${cleanRate}`);
      }
      if (cleanLocal) args.push(`=local-address=${cleanLocal}`);
      if (includeRemote && cleanRemote) args.push(`=remote-address=${cleanRemote}`);
      return args;
    };

    const writeBinary = async (includeRemote: boolean) => {
      const args = buildArgs(includeRemote);
      if (matched?.['.id']) {
        await session.command(['/ppp/profile/set', `=.id=${matched['.id']}`, ...args]);
        return 'updated' as const;
      }
      await session.command(['/ppp/profile/add', ...args]);
      return 'created' as const;
    };

    try {
      const action = await writeBinary(true);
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
      if (cleanRemote && (msg.includes('remote-address') || msg.includes('pool') || msg.includes('input does not match'))) {
        const action = await writeBinary(false);
        return {
          ok: true,
          action,
          message: `Profil "${cleanName}" ${action === 'updated' ? 'diperbarui' : 'dibuat'} di MikroTik (tanpa remote-address karena pool "${cleanRemote}" belum ada di router).`,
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
    const unit = m[2].toUpperCase();
    return `${m[1]}${unit}/${m[1]}${unit}`;
  }
  return '';
}

export async function pushMikrotikSecret(
  conn: MikrotikConnectionInput,
  payload: {
    username: string;
    oldUsername?: string;
    password?: string;
    profile?: string;
    rateLimit?: string;
    disabled?: boolean;
    comment?: string;
    kickActive?: boolean;
  }
): Promise<{ ok: boolean; action: 'created' | 'updated'; message: string }> {
  const uname = payload.username.trim();
  const prevUname = payload.oldUsername ? payload.oldUsername.trim() : '';
  const hasRename = Boolean(prevUname && prevUname !== uname);
  const targetProfile = (payload.profile || '').trim();

  if (conn.apiMode === 'rest-api') {
    if (targetProfile && targetProfile !== 'default' && targetProfile !== 'default-encryption') {
      const profiles = await runRestApi<Array<Record<string, string>>>(conn, '/ppp/profile', 'GET').catch(
        () => []
      );
      const hasProf = profiles.some(
        (p) => (p.name || '').trim().toLowerCase() === targetProfile.toLowerCase()
      );
      if (!hasProf) {
        const inferredRate = (payload.rateLimit || '').trim() || inferRateLimitFromProfileName(targetProfile);
        const profBody: Record<string, string> = {
          name: targetProfile,
          'only-one': 'yes',
        };
        if (inferredRate) profBody['rate-limit'] = inferredRate;
        await runRestApi(conn, '/ppp/profile', 'PUT', profBody).catch(() =>
          runRestApi(conn, '/ppp/profile/add', 'POST', profBody).catch(() => {})
        );
      }
    }

    const secrets = await runRestApi<Array<Record<string, string>>>(conn, '/ppp/secret', 'GET');
    const matchedNew = secrets.find((s) => (s.name || '').trim().toLowerCase() === uname.toLowerCase());
    const matchedOld = hasRename
      ? secrets.find((s) => (s.name || '').trim().toLowerCase() === prevUname.toLowerCase())
      : undefined;
    const targetToEdit = matchedNew || matchedOld;

    const body: Record<string, string> = { name: uname, service: 'pppoe' };
    if (payload.password) body.password = payload.password;
    if (targetProfile) body.profile = targetProfile;
    if (typeof payload.disabled === 'boolean') body.disabled = payload.disabled ? 'true' : 'false';
    if (payload.comment) body.comment = payload.comment;

    let action: 'created' | 'updated' = 'updated';
    if (targetToEdit?.['.id']) {
      await runRestApi(conn, `/ppp/secret/${encodeURIComponent(targetToEdit['.id'])}`, 'PATCH', body);
      if (matchedNew && matchedOld?.['.id'] && matchedOld['.id'] !== matchedNew['.id']) {
        await runRestApi(conn, `/ppp/secret/${encodeURIComponent(matchedOld['.id'])}`, 'DELETE').catch(() => {});
      }
    } else {
      const createBody = {
        ...body,
        password: payload.password || 'nusanet123',
        profile: targetProfile || 'default',
      };
      try {
        await runRestApi(conn, '/ppp/secret', 'PUT', createBody);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('HTTP 405') || msg.includes('HTTP 404')) {
          await runRestApi(conn, '/ppp/secret/add', 'POST', createBody);
        } else {
          throw err;
        }
      }
      action = 'created';
    }

    if (payload.kickActive || hasRename) {
      const actives = await runRestApi<Array<Record<string, string>>>(conn, '/ppp/active', 'GET').catch(
        () => []
      );
      const kickNames = new Set([uname.toLowerCase(), ...(hasRename ? [prevUname.toLowerCase()] : [])]);
      for (const act of actives) {
        if (act?.['.id'] && kickNames.has((act.name || '').trim().toLowerCase())) {
          await runRestApi(conn, `/ppp/active/${encodeURIComponent(act['.id'])}`, 'DELETE').catch(() => {});
        }
      }
    }
    return { ok: true, action, message: `Secret PPPoE "${uname}" tersinkron ke MikroTik.` };
  }

  return runBinaryApi(conn, async (session) => {
    if (targetProfile && targetProfile !== 'default' && targetProfile !== 'default-encryption') {
      const profiles = await session.command(['/ppp/profile/print']).catch(() => []);
      const hasProf = profiles.some(
        (p) => (p.name || '').trim().toLowerCase() === targetProfile.toLowerCase()
      );
      if (!hasProf) {
        const inferredRate = (payload.rateLimit || '').trim() || inferRateLimitFromProfileName(targetProfile);
        const profArgs = [`=name=${targetProfile}`, '=only-one=yes'];
        if (inferredRate) profArgs.push(`=rate-limit=${inferredRate}`);
        await session.command(['/ppp/profile/add', ...profArgs]).catch(() => {});
      }
    }

    const secrets = await session.command(['/ppp/secret/print']);
    const matchedNew = secrets.find((s) => (s.name || '').trim().toLowerCase() === uname.toLowerCase());
    const matchedOld = hasRename
      ? secrets.find((s) => (s.name || '').trim().toLowerCase() === prevUname.toLowerCase())
      : undefined;
    const targetToEdit = matchedNew || matchedOld;

    const args: string[] = [`=name=${uname}`];
    if (payload.password) args.push(`=password=${payload.password}`);
    if (targetProfile) args.push(`=profile=${targetProfile}`);
    if (typeof payload.disabled === 'boolean') args.push(`=disabled=${payload.disabled ? 'yes' : 'no'}`);
    if (payload.comment) args.push(`=comment=${payload.comment}`);

    let action: 'created' | 'updated' = 'updated';
    if (targetToEdit?.['.id']) {
      await session.command(['/ppp/secret/set', `=.id=${targetToEdit['.id']}`, ...args]);
      if (matchedNew && matchedOld?.['.id'] && matchedOld['.id'] !== matchedNew['.id']) {
        await session.command(['/ppp/secret/remove', `=.id=${matchedOld['.id']}`]).catch(() => {});
      }
    } else {
      await session.command([
        '/ppp/secret/add',
        `=name=${uname}`,
        '=service=pppoe',
        `=password=${payload.password || 'nusanet123'}`,
        `=profile=${targetProfile || 'default'}`,
        ...args.filter(
          (a) => !a.startsWith('=name=') && !a.startsWith('=password=') && !a.startsWith('=profile=')
        ),
      ]);
      action = 'created';
    }

    if (payload.kickActive || hasRename) {
      const actives = await session.command(['/ppp/active/print']).catch(() => []);
      const kickNames = new Set([uname.toLowerCase(), ...(hasRename ? [prevUname.toLowerCase()] : [])]);
      for (const act of actives) {
        if (act?.['.id'] && kickNames.has((act.name || '').trim().toLowerCase())) {
          await session.command(['/ppp/active/remove', `=.id=${act['.id']}`]).catch(() => {});
        }
      }
    }
    return { ok: true, action, message: `Secret PPPoE "${uname}" tersinkron ke MikroTik.` };
  });
}

export async function deleteMikrotikSecret(
  conn: MikrotikConnectionInput,
  username: string
): Promise<{ ok: boolean; deleted: boolean; kickedActive: number; message: string }> {
  const uname = username.trim();
  if (!uname) {
    return { ok: false, deleted: false, kickedActive: 0, message: 'Username secret PPPoE kosong.' };
  }
  const targetLower = uname.toLowerCase();

  if (conn.apiMode === 'rest-api') {
    const [secrets, actives] = await Promise.all([
      runRestApi<Array<Record<string, string>>>(conn, '/ppp/secret', 'GET'),
      runRestApi<Array<Record<string, string>>>(conn, '/ppp/active', 'GET').catch(() => []),
    ]);
    let deleted = false;
    for (const sec of secrets) {
      if (sec?.['.id'] && (sec.name || '').trim().toLowerCase() === targetLower) {
        await runRestApi(conn, `/ppp/secret/${encodeURIComponent(sec['.id'])}`, 'DELETE');
        deleted = true;
      }
    }
    let kickedActive = 0;
    for (const act of actives) {
      if (act?.['.id'] && (act.name || '').trim().toLowerCase() === targetLower) {
        await runRestApi(conn, `/ppp/active/${encodeURIComponent(act['.id'])}`, 'DELETE').catch(() => {});
        kickedActive += 1;
      }
    }
    return {
      ok: true,
      deleted,
      kickedActive,
      message: deleted
        ? `Secret "${uname}" berhasil dihapus dari MikroTik${kickedActive > 0 ? ` (${kickedActive} sesi aktif diputus)` : ''}.`
        : `Secret "${uname}" tidak ditemukan di MikroTik (sudah terhapus sebelumnya).`,
    };
  }

  return runBinaryApi(conn, async (session) => {
    const secrets = await session.command(['/ppp/secret/print']);
    let deleted = false;
    for (const sec of secrets) {
      if (sec?.['.id'] && (sec.name || '').trim().toLowerCase() === targetLower) {
        await session.command(['/ppp/secret/remove', `=.id=${sec['.id']}`]);
        deleted = true;
      }
    }
    const actives = await session.command(['/ppp/active/print']).catch(() => []);
    let kickedActive = 0;
    for (const act of actives) {
      if (act?.['.id'] && (act.name || '').trim().toLowerCase() === targetLower) {
        await session.command(['/ppp/active/remove', `=.id=${act['.id']}`]).catch(() => {});
        kickedActive += 1;
      }
    }
    return {
      ok: true,
      deleted,
      kickedActive,
      message: deleted
        ? `Secret "${uname}" berhasil dihapus dari MikroTik${kickedActive > 0 ? ` (${kickedActive} sesi aktif diputus)` : ''}.`
        : `Secret "${uname}" tidak ditemukan di MikroTik (sudah terhapus sebelumnya).`,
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
    const existing = await runRestApi<Array<Record<string, string>>>(conn, '/radius', 'GET');
    const matched = existing.find(
      (r) =>
        (r.address || '').trim() === serverAddress ||
        (r.comment || '').includes('NusaNet Ops RADIUS')
    );
    const body: Record<string, string> = {
      address: serverAddress,
      secret: payload.secret,
      service: services,
      'authentication-port': String(payload.authPort),
      'accounting-port': String(payload.acctPort),
      timeout: '3000ms',
      comment: 'NusaNet Ops RADIUS',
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
        (r.comment || '').includes('NusaNet Ops RADIUS')
    );

    const args = [
      `=address=${serverAddress}`,
      `=secret=${payload.secret}`,
      `=service=${services}`,
      `=authentication-port=${payload.authPort}`,
      `=accounting-port=${payload.acctPort}`,
      '=timeout=3000ms',
      '=comment=NusaNet Ops RADIUS',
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
