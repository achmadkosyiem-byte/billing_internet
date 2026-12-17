import crypto from 'crypto';
import dgram from 'dgram';
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { Pool } from 'pg';
import { readAppStateFromSql, readSavedDbConfig } from './dbManager';

const RADIUS_CONFIG_PATH = path.resolve(process.cwd(), '.nusanet-radius.json');

// RFC 2865 / 2866 / 5176 Packet Codes
const CODE_ACCESS_REQUEST = 1;
const CODE_ACCESS_ACCEPT = 2;
const CODE_ACCESS_REJECT = 3;
const CODE_ACCOUNTING_REQUEST = 4;
const CODE_ACCOUNTING_RESPONSE = 5;
const CODE_DISCONNECT_REQUEST = 40;
const CODE_DISCONNECT_ACK = 41;
const CODE_DISCONNECT_NAK = 42;
const CODE_COA_REQUEST = 43;
const CODE_COA_ACK = 44;
const CODE_COA_NAK = 45;

// RFC Attributes
const ATTR_USER_NAME = 1;
const ATTR_USER_PASSWORD = 2;
const ATTR_CHAP_PASSWORD = 3;
const ATTR_NAS_IP_ADDRESS = 4;
const ATTR_FRAMED_IP_ADDRESS = 8;
const ATTR_REPLY_MESSAGE = 18;
const ATTR_VENDOR_SPECIFIC = 26;
const ATTR_SESSION_TIMEOUT = 27;
const ATTR_CALLING_STATION_ID = 31;
const ATTR_ACCT_STATUS_TYPE = 40;
const ATTR_ACCT_INPUT_OCTETS = 42;
const ATTR_ACCT_OUTPUT_OCTETS = 43;
const ATTR_ACCT_SESSION_ID = 44;
const ATTR_ACCT_SESSION_TIME = 46;
const ATTR_CHAP_CHALLENGE = 60;
const ATTR_FRAMED_POOL = 88;

const VENDOR_MIKROTIK = 14988;
const MIKROTIK_RATE_LIMIT_VSA = 8;

export interface RadiusNasClient {
  id: string;
  name: string;
  ipAddress: string;
  secret: string;
  vendor: 'mikrotik' | 'other';
  mikrotikRouterId?: string;
  coaEnabled: boolean;
  coaPort: number;
  notes?: string;
}

export interface RadiusSyncedUser {
  username: string;
  password: string;
  service: 'pppoe' | 'hotspot';
  profile: string;
  rateLimit: string;
  framedPool: string;
  ipAddress: string;
  status: 'aktif' | 'isolir' | 'kadaluarsa';
  customerName: string;
  sessionTimeoutSec?: number;
}

export interface RadiusAcctSession {
  sessionId: string;
  username: string;
  nasIp: string;
  framedIp: string;
  callingStationId: string;
  service: 'pppoe' | 'hotspot';
  startedAt: string;
  lastUpdateAt: string;
  sessionTimeSec: number;
  inputOctets: number;
  outputOctets: number;
  rateLimit: string;
}

export interface RadiusAuthLog {
  id: string;
  timestamp: string;
  username: string;
  nasIp: string;
  authType: 'PAP' | 'CHAP' | 'TEST';
  result: 'Accept' | 'Reject';
  service: 'pppoe' | 'hotspot' | 'unknown';
  rateLimit: string;
  replyMessage: string;
}

export interface FreeRadiusSqlConfig {
  enabled: boolean;
  engine: 'mysql' | 'postgres';
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  syncedAt: string;
}

export interface SavedRadiusConfig {
  enabled: boolean;
  authPort: number;
  acctPort: number;
  coaPort: number;
  defaultRateLimit: string;
  isolirProfileName: string;
  isolirRateLimit: string;
  isolirPool: string;
  nasClients: RadiusNasClient[];
  freeRadiusSql: FreeRadiusSqlConfig;
  cachedUsers: RadiusSyncedUser[];
  lastUsersSyncAt: string;
}

const DEFAULT_CONFIG: SavedRadiusConfig = {
  enabled: false,
  authPort: 1812,
  acctPort: 1813,
  coaPort: 3799,
  defaultRateLimit: '20M/20M',
  isolirProfileName: 'ISOLIR-POOL',
  isolirRateLimit: '64k/64k',
  isolirPool: 'pool-isolir',
  nasClients: [],
  freeRadiusSql: {
    enabled: false,
    engine: 'mysql',
    host: '127.0.0.1',
    port: 3306,
    database: 'radius',
    user: 'radius',
    password: '',
    syncedAt: '',
  },
  cachedUsers: [],
  lastUsersSyncAt: '',
};

let authSocket: dgram.Socket | null = null;
let acctSocket: dgram.Socket | null = null;
let runtimeState = {
  authListening: false,
  acctListening: false,
  lastError: null as string | null,
  startedAt: null as string | null,
};

const activeSessions = new Map<string, RadiusAcctSession>();
const authLogs: RadiusAuthLog[] = [];

export type RadiusChangeListener = (reason: string) => void;
const radiusListeners = new Set<RadiusChangeListener>();

export function onRadiusChange(listener: RadiusChangeListener): () => void {
  radiusListeners.add(listener);
  return () => {
    radiusListeners.delete(listener);
  };
}

function emitRadiusChange(reason: string): void {
  for (const listener of radiusListeners) {
    try {
      listener(reason);
    } catch {
      // ignore listener errors
    }
  }
}

function maskSecret(val: string | undefined): string {
  if (!val) return '';
  if (val.length <= 3) return '***';
  return `${val.slice(0, 2)}***${val.slice(-1)}`;
}

export function readRadiusConfig(): SavedRadiusConfig {
  try {
    if (fs.existsSync(RADIUS_CONFIG_PATH)) {
      const raw = JSON.parse(fs.readFileSync(RADIUS_CONFIG_PATH, 'utf8')) as Partial<SavedRadiusConfig>;
      return {
        ...DEFAULT_CONFIG,
        ...raw,
        authPort: Number(raw.authPort) || 1812,
        acctPort: Number(raw.acctPort) || 1813,
        coaPort: Number(raw.coaPort) || 3799,
        nasClients: Array.isArray(raw.nasClients) ? raw.nasClients : [],
        cachedUsers: Array.isArray(raw.cachedUsers) ? raw.cachedUsers : [],
        freeRadiusSql: {
          ...DEFAULT_CONFIG.freeRadiusSql,
          ...(raw.freeRadiusSql || {}),
        },
      };
    }
  } catch {
    // fallback to defaults
  }
  return { ...DEFAULT_CONFIG };
}

export function writeRadiusConfig(partial: Partial<SavedRadiusConfig>): SavedRadiusConfig {
  const current = readRadiusConfig();
  const next: SavedRadiusConfig = {
    ...current,
    ...partial,
    freeRadiusSql: partial.freeRadiusSql
      ? { ...current.freeRadiusSql, ...partial.freeRadiusSql }
      : current.freeRadiusSql,
  };
  fs.writeFileSync(RADIUS_CONFIG_PATH, JSON.stringify(next, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  try {
    fs.chmodSync(RADIUS_CONFIG_PATH, 0o600);
  } catch {
    // ignore chmod failures on unsupported filesystems
  }
  emitRadiusChange('config');
  return next;
}

export function getPublicRadiusConfig() {
  const cfg = readRadiusConfig();
  return {
    enabled: cfg.enabled,
    authPort: cfg.authPort,
    acctPort: cfg.acctPort,
    coaPort: cfg.coaPort,
    defaultRateLimit: cfg.defaultRateLimit,
    isolirProfileName: cfg.isolirProfileName,
    isolirRateLimit: cfg.isolirRateLimit,
    isolirPool: cfg.isolirPool,
    nasClients: cfg.nasClients.map((n) => ({
      id: n.id,
      name: n.name,
      ipAddress: n.ipAddress,
      hasSecret: Boolean(n.secret),
      secretMasked: maskSecret(n.secret),
      vendor: n.vendor,
      mikrotikRouterId: n.mikrotikRouterId,
      coaEnabled: n.coaEnabled,
      coaPort: n.coaPort || 3799,
      notes: n.notes || '',
    })),
    freeRadiusSql: {
      enabled: cfg.freeRadiusSql.enabled,
      engine: cfg.freeRadiusSql.engine,
      host: cfg.freeRadiusSql.host,
      port: cfg.freeRadiusSql.port,
      database: cfg.freeRadiusSql.database,
      userMasked: maskSecret(cfg.freeRadiusSql.user) || '',
      hasPassword: Boolean(cfg.freeRadiusSql.password),
      syncedAt: cfg.freeRadiusSql.syncedAt || '',
    },
    runtime: { ...runtimeState },
    syncedUsersCount: cfg.cachedUsers.length,
    lastUsersSyncAt: cfg.lastUsersSyncAt,
  };
}

export function getPublicRadiusLogsAndSessions() {
  const cfg = readRadiusConfig();
  return {
    sessions: Array.from(activeSessions.values()).sort((a, b) =>
      b.lastUpdateAt.localeCompare(a.lastUpdateAt)
    ),
    authLogs: [...authLogs],
    users: cfg.cachedUsers.map((u) => ({
      username: u.username,
      service: u.service,
      profile: u.profile,
      rateLimit: u.rateLimit,
      framedPool: u.framedPool,
      ipAddress: u.ipAddress,
      status: u.status,
      customerName: u.customerName,
      sessionTimeoutSec: u.sessionTimeoutSec,
    })),
  };
}

function appendAuthLog(entry: Omit<RadiusAuthLog, 'id' | 'timestamp'>) {
  authLogs.unshift({
    ...entry,
    id: `radlog_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toISOString(),
  });
  if (authLogs.length > 100) {
    authLogs.length = 100;
  }
  emitRadiusChange('auth_log');
}

// --- Duration & Rate Helpers ---
function parseDurationToSeconds(label: string | undefined): number | undefined {
  if (!label) return undefined;
  const s = label.trim().toLowerCase();
  const numMatch = s.match(/(\d+)/);
  if (!numMatch) return undefined;
  const val = Number(numMatch[1]);
  if (!Number.isFinite(val) || val <= 0) return undefined;
  if (s.includes('jam') || s.includes('hour') || s.endsWith('h')) return val * 3600;
  if (s.includes('hari') || s.includes('day') || s.endsWith('d')) return val * 86400;
  if (s.includes('menit') || s.includes('min') || s.endsWith('m')) return val * 60;
  if (s.includes('minggu') || s.includes('week')) return val * 7 * 86400;
  if (s.includes('bulan') || s.includes('month')) return val * 30 * 86400;
  return undefined;
}

export function buildRadiusDirectoryFromAppState(
  state: Record<string, unknown>,
  cfg: SavedRadiusConfig
): RadiusSyncedUser[] {
  const pppoeProfiles = Array.isArray(state.pppoeProfiles)
    ? (state.pppoeProfiles as Array<Record<string, unknown>>)
    : [];
  const pppoeAccounts = Array.isArray(state.pppoeAccounts)
    ? (state.pppoeAccounts as Array<Record<string, unknown>>)
    : [];
  const customers = Array.isArray(state.customers)
    ? (state.customers as Array<Record<string, unknown>>)
    : [];
  const hotspotProfiles = Array.isArray(state.hotspotProfiles)
    ? (state.hotspotProfiles as Array<Record<string, unknown>>)
    : [];
  const hotspotVouchers = Array.isArray(state.hotspotVouchers)
    ? (state.hotspotVouchers as Array<Record<string, unknown>>)
    : [];

  const profileByName = new Map<string, Record<string, unknown>>();
  for (const p of pppoeProfiles) {
    const k = String(p.name || '').trim().toLowerCase();
    if (k) profileByName.set(k, p);
  }

  const custById = new Map<string, Record<string, unknown>>();
  const custByUser = new Map<string, Record<string, unknown>>();
  for (const c of customers) {
    if (c.id) custById.set(String(c.id), c);
    if (c.pppoeUser) custByUser.set(String(c.pppoeUser).trim().toLowerCase(), c);
  }

  const hsProfileByName = new Map<string, Record<string, unknown>>();
  for (const hp of hotspotProfiles) {
    const k = String(hp.name || '').trim().toLowerCase();
    if (k) hsProfileByName.set(k, hp);
  }

  const users: RadiusSyncedUser[] = [];
  const seen = new Set<string>();

  for (const acc of pppoeAccounts) {
    const username = String(acc.username || '').trim();
    const password = String(acc.password || '');
    if (!username || !password) continue;
    const key = `pppoe:${username.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const profileName = String(acc.profile || 'default').trim();
    const prof = profileByName.get(profileName.toLowerCase());
    const linkedCust =
      custById.get(String(acc.customerId || '')) || custByUser.get(username.toLowerCase());
    const accStatus = String(acc.status || 'aktif');
    const custBilling = String(linkedCust?.billingStatus || '');
    const isIsolir =
      accStatus === 'isolir' ||
      custBilling === 'isolir' ||
      profileName.toUpperCase().includes('ISOLIR');

    users.push({
      username,
      password,
      service: 'pppoe',
      profile: isIsolir ? cfg.isolirProfileName || 'ISOLIR-POOL' : profileName,
      rateLimit: isIsolir
        ? cfg.isolirRateLimit || '64k/64k'
        : String(prof?.rateLimit || cfg.defaultRateLimit || '20M/20M'),
      framedPool: isIsolir
        ? cfg.isolirPool || 'pool-isolir'
        : String(prof?.remotePool || 'pool-pppoe-home'),
      ipAddress: String(acc.ipAddress || 'Dinamis'),
      status: isIsolir ? 'isolir' : 'aktif',
      customerName: String(linkedCust?.fullName || acc.customerName || username),
    });
  }

  for (const v of hotspotVouchers) {
    const code = String(v.code || '').trim();
    if (!code) continue;
    const key = `hotspot:${code.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const password = String(v.password || v.code || '').trim();
    const profileName = String(v.profileName || 'Hotspot').trim();
    const hsProf = hsProfileByName.get(profileName.toLowerCase());
    const vStatus = String(v.status || 'tersedia');
    const durationSec = parseDurationToSeconds(
      String(v.durationLabel || hsProf?.durationLabel || '')
    );

    users.push({
      username: code,
      password,
      service: 'hotspot',
      profile: profileName,
      rateLimit: String(v.speedLimit || hsProf?.speedLimit || cfg.defaultRateLimit || '10M/10M'),
      framedPool: '',
      ipAddress: 'Dinamis',
      status: vStatus === 'kadaluarsa' ? 'kadaluarsa' : 'aktif',
      customerName: `Voucher ${profileName} (${v.soldBy || 'Loket'})`,
      sessionTimeoutSec: durationSec,
    });
  }

  for (const cust of customers) {
    if (String(cust.serviceType || '') !== 'hotspot_rumahan') continue;
    const hsUser = String(cust.hotspotUsername || '').trim();
    const hsPass = String(cust.hotspotPassword || '').trim();
    if (!hsUser || !hsPass) continue;
    const key = `hotspot:${hsUser.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const profileName = String(cust.hotspotProfileName || cust.packageName || 'Hotspot Rumahan').trim();
    const hsProf = hsProfileByName.get(profileName.toLowerCase());
    const isIsolir = String(cust.billingStatus || '') === 'isolir';

    users.push({
      username: hsUser,
      password: hsPass,
      service: 'hotspot',
      profile: isIsolir ? cfg.isolirProfileName || 'ISOLIR-POOL' : profileName,
      rateLimit: isIsolir
        ? cfg.isolirRateLimit || '64k/64k'
        : String(hsProf?.speedLimit || cfg.defaultRateLimit || '10M/10M'),
      framedPool: '',
      ipAddress: 'Dinamis',
      status: isIsolir ? 'isolir' : 'aktif',
      customerName: `${String(cust.fullName || hsUser)} (Hotspot Rumahan)`,
    });
  }

  return users;
}

export function updateRadiusDirectory(users: RadiusSyncedUser[]): SavedRadiusConfig {
  return writeRadiusConfig({
    cachedUsers: users,
    lastUsersSyncAt: new Date().toISOString(),
  });
}

export async function refreshRadiusDirectoryFromSqlIfActive(): Promise<number> {
  const dbCfg = readSavedDbConfig();
  if (!dbCfg || (dbCfg.engine !== 'mysql' && dbCfg.engine !== 'postgres')) {
    return readRadiusConfig().cachedUsers.length;
  }
  try {
    const { state } = await readAppStateFromSql();
    if (!state) return readRadiusConfig().cachedUsers.length;
    const cfg = readRadiusConfig();
    const users = buildRadiusDirectoryFromAppState(state, cfg);
    updateRadiusDirectory(users);
    return users.length;
  } catch {
    return readRadiusConfig().cachedUsers.length;
  }
}

export async function syncUsersToFreeRadiusSql(
  users: RadiusSyncedUser[],
  sqlCfg: FreeRadiusSqlConfig
): Promise<{ ok: boolean; syncedCount: number; message: string }> {
  if (!sqlCfg.enabled) {
    return { ok: true, syncedCount: 0, message: 'FreeRADIUS SQL eksternal tidak aktif.' };
  }
  if (!sqlCfg.host || !sqlCfg.database || !sqlCfg.user) {
    return { ok: false, syncedCount: 0, message: 'Konfigurasi host/database/user FreeRADIUS SQL belum lengkap.' };
  }

  if (sqlCfg.engine === 'mysql') {
    let conn: mysql.Connection | null = null;
    try {
      conn = await mysql.createConnection({
        host: sqlCfg.host,
        port: Number(sqlCfg.port) || 3306,
        user: sqlCfg.user,
        password: sqlCfg.password || '',
        database: sqlCfg.database,
        connectTimeout: 6000,
      });

      await conn.query(`
        CREATE TABLE IF NOT EXISTS radcheck (
          id INT AUTO_INCREMENT PRIMARY KEY,
          username VARCHAR(64) NOT NULL DEFAULT '',
          attribute VARCHAR(64) NOT NULL DEFAULT '',
          op CHAR(2) NOT NULL DEFAULT ':=',
          value VARCHAR(253) NOT NULL DEFAULT '',
          KEY username (username(32))
        )
      `);
      await conn.query(`
        CREATE TABLE IF NOT EXISTS radreply (
          id INT AUTO_INCREMENT PRIMARY KEY,
          username VARCHAR(64) NOT NULL DEFAULT '',
          attribute VARCHAR(64) NOT NULL DEFAULT '',
          op CHAR(2) NOT NULL DEFAULT '=',
          value VARCHAR(253) NOT NULL DEFAULT '',
          KEY username (username(32))
        )
      `);

      for (const u of users) {
        await conn.execute('DELETE FROM radcheck WHERE username = ?', [u.username]);
        await conn.execute('DELETE FROM radreply WHERE username = ?', [u.username]);
        if (u.status === 'kadaluarsa') continue;
        if (u.status === 'isolir') {
          await conn.execute(
            'INSERT INTO radcheck (username, attribute, op, value) VALUES (?, ?, ?, ?)',
            [u.username, 'Auth-Type', ':=', 'Reject']
          );
          await conn.execute(
            'INSERT INTO radreply (username, attribute, op, value) VALUES (?, ?, ?, ?)',
            [u.username, 'Reply-Message', '=', 'Akun terisolir karena tunggakan tagihan.']
          );
          continue;
        }
        await conn.execute(
          'INSERT INTO radcheck (username, attribute, op, value) VALUES (?, ?, ?, ?)',
          [u.username, 'Cleartext-Password', ':=', u.password]
        );
        if (u.rateLimit) {
          await conn.execute(
            'INSERT INTO radreply (username, attribute, op, value) VALUES (?, ?, ?, ?)',
            [u.username, 'Mikrotik-Rate-Limit', '=', u.rateLimit]
          );
        }
        if (u.framedPool) {
          await conn.execute(
            'INSERT INTO radreply (username, attribute, op, value) VALUES (?, ?, ?, ?)',
            [u.username, 'Framed-Pool', '=', u.framedPool]
          );
        }
        if (u.sessionTimeoutSec && u.sessionTimeoutSec > 0) {
          await conn.execute(
            'INSERT INTO radreply (username, attribute, op, value) VALUES (?, ?, ?, ?)',
            [u.username, 'Session-Timeout', '=', String(u.sessionTimeoutSec)]
          );
        }
      }

      writeRadiusConfig({
        freeRadiusSql: { ...sqlCfg, syncedAt: new Date().toISOString() },
      });
      return {
        ok: true,
        syncedCount: users.length,
        message: `Berhasil menyinkronkan ${users.length} user ke tabel radcheck/radreply MySQL (${sqlCfg.database}).`,
      };
    } catch (err) {
      return {
        ok: false,
        syncedCount: 0,
        message: `Gagal sinkronisasi FreeRADIUS MySQL: ${err instanceof Error ? err.message : 'Koneksi ditolak'}`,
      };
    } finally {
      if (conn) await conn.end().catch(() => {});
    }
  }

  const pool = new Pool({
    host: sqlCfg.host,
    port: Number(sqlCfg.port) || 5432,
    user: sqlCfg.user,
    password: sqlCfg.password || '',
    database: sqlCfg.database,
    connectionTimeoutMillis: 6000,
    max: 2,
  });
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS radcheck (
        id SERIAL PRIMARY KEY,
        username VARCHAR(64) NOT NULL DEFAULT '',
        attribute VARCHAR(64) NOT NULL DEFAULT '',
        op CHAR(2) NOT NULL DEFAULT ':=',
        value VARCHAR(253) NOT NULL DEFAULT ''
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS radreply (
        id SERIAL PRIMARY KEY,
        username VARCHAR(64) NOT NULL DEFAULT '',
        attribute VARCHAR(64) NOT NULL DEFAULT '',
        op CHAR(2) NOT NULL DEFAULT '=',
        value VARCHAR(253) NOT NULL DEFAULT ''
      )
    `);

    for (const u of users) {
      await pool.query('DELETE FROM radcheck WHERE username = $1', [u.username]);
      await pool.query('DELETE FROM radreply WHERE username = $1', [u.username]);
      if (u.status === 'kadaluarsa') continue;
      if (u.status === 'isolir') {
        await pool.query(
          'INSERT INTO radcheck (username, attribute, op, value) VALUES ($1, $2, $3, $4)',
          [u.username, 'Auth-Type', ':=', 'Reject']
        );
        await pool.query(
          'INSERT INTO radreply (username, attribute, op, value) VALUES ($1, $2, $3, $4)',
          [u.username, 'Reply-Message', '=', 'Akun terisolir karena tunggakan tagihan.']
        );
        continue;
      }
      await pool.query(
        'INSERT INTO radcheck (username, attribute, op, value) VALUES ($1, $2, $3, $4)',
        [u.username, 'Cleartext-Password', ':=', u.password]
      );
      if (u.rateLimit) {
        await pool.query(
          'INSERT INTO radreply (username, attribute, op, value) VALUES ($1, $2, $3, $4)',
          [u.username, 'Mikrotik-Rate-Limit', '=', u.rateLimit]
        );
      }
      if (u.framedPool) {
        await pool.query(
          'INSERT INTO radreply (username, attribute, op, value) VALUES ($1, $2, $3, $4)',
          [u.username, 'Framed-Pool', '=', u.framedPool]
        );
      }
      if (u.sessionTimeoutSec && u.sessionTimeoutSec > 0) {
        await pool.query(
          'INSERT INTO radreply (username, attribute, op, value) VALUES ($1, $2, $3, $4)',
          [u.username, 'Session-Timeout', '=', String(u.sessionTimeoutSec)]
        );
      }
    }

    writeRadiusConfig({
      freeRadiusSql: { ...sqlCfg, syncedAt: new Date().toISOString() },
    });
    return {
      ok: true,
      syncedCount: users.length,
      message: `Berhasil menyinkronkan ${users.length} user ke tabel radcheck/radreply PostgreSQL (${sqlCfg.database}).`,
    };
  } catch (err) {
    return {
      ok: false,
      syncedCount: 0,
      message: `Gagal sinkronisasi FreeRADIUS PostgreSQL: ${err instanceof Error ? err.message : 'Koneksi ditolak'}`,
    };
  } finally {
    await pool.end().catch(() => {});
  }
}

// --- RFC 2865 Packet Parser & Encoder ---
interface ParsedRadiusAttr {
  type: number;
  value: Buffer;
}

interface ParsedRadiusPacket {
  code: number;
  identifier: number;
  length: number;
  authenticator: Buffer;
  attributes: ParsedRadiusAttr[];
}

function parseRadiusPacket(buf: Buffer): ParsedRadiusPacket | null {
  if (buf.length < 20) return null;
  const code = buf[0];
  const identifier = buf[1];
  const length = buf.readUInt16BE(2);
  if (length < 20 || length > buf.length) return null;
  const authenticator = buf.subarray(4, 20);
  const attributes: ParsedRadiusAttr[] = [];

  let offset = 20;
  while (offset + 2 <= length) {
    const type = buf[offset];
    const attrLen = buf[offset + 1];
    if (attrLen < 2 || offset + attrLen > length) break;
    attributes.push({
      type,
      value: buf.subarray(offset + 2, offset + attrLen),
    });
    offset += attrLen;
  }

  return { code, identifier, length, authenticator, attributes };
}

function encodeAttr(type: number, value: Buffer): Buffer {
  const len = Math.min(255, 2 + value.length);
  const header = Buffer.from([type, len]);
  return Buffer.concat([header, value.subarray(0, len - 2)]);
}

function encodeMikrotikVsa(vendorType: number, textValue: string): Buffer {
  const valBuf = Buffer.from(textValue, 'utf8');
  const vendorIdBuf = Buffer.alloc(4);
  vendorIdBuf.writeUInt32BE(VENDOR_MIKROTIK, 0);
  const subAttr = Buffer.concat([Buffer.from([vendorType, 2 + valBuf.length]), valBuf]);
  return encodeAttr(ATTR_VENDOR_SPECIFIC, Buffer.concat([vendorIdBuf, subAttr]));
}

function encodeUInt32Attr(type: number, val: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(Math.max(0, Math.floor(val)), 0);
  return encodeAttr(type, buf);
}

function encodeIpAttr(type: number, ip: string): Buffer | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((p) => Number(p));
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return null;
  return encodeAttr(type, Buffer.from(octets));
}

function decodeIp(buf: Buffer | undefined): string {
  if (!buf || buf.length !== 4) return '';
  return `${buf[0]}.${buf[1]}.${buf[2]}.${buf[3]}`;
}

function decodeUInt32(buf: Buffer | undefined): number {
  if (!buf || buf.length !== 4) return 0;
  return buf.readUInt32BE(0);
}

function decryptPapPassword(encrypted: Buffer, secret: string, reqAuth: Buffer): string {
  if (encrypted.length === 0 || encrypted.length % 16 !== 0) return '';
  const secretBuf = Buffer.from(secret, 'utf8');
  const out = Buffer.alloc(encrypted.length);
  let prevBlock = reqAuth;

  for (let i = 0; i < encrypted.length; i += 16) {
    const digest = crypto.createHash('md5').update(Buffer.concat([secretBuf, prevBlock])).digest();
    const block = encrypted.subarray(i, i + 16);
    for (let j = 0; j < 16; j += 1) {
      out[i + j] = block[j] ^ digest[j];
    }
    prevBlock = block;
  }

  const firstZero = out.indexOf(0);
  return (firstZero === -1 ? out : out.subarray(0, firstZero)).toString('utf8');
}

function verifyChapPassword(
  chapAttr: Buffer,
  chapChallenge: Buffer,
  expectedPassword: string
): boolean {
  if (chapAttr.length !== 17) return false;
  const ident = chapAttr.subarray(0, 1);
  const peerResponse = chapAttr.subarray(1, 17);
  const expectedDigest = crypto
    .createHash('md5')
    .update(Buffer.concat([ident, Buffer.from(expectedPassword, 'utf8'), chapChallenge]))
    .digest();
  return crypto.timingSafeEqual(peerResponse, expectedDigest);
}

function buildRadiusResponsePacket(
  code: number,
  identifier: number,
  reqAuthenticator: Buffer,
  secret: string,
  attrs: Buffer[]
): Buffer {
  const attrsBuf = Buffer.concat(attrs);
  const totalLen = 20 + attrsBuf.length;
  const header = Buffer.alloc(20);
  header[0] = code;
  header[1] = identifier;
  header.writeUInt16BE(totalLen, 2);
  reqAuthenticator.copy(header, 4);

  const secretBuf = Buffer.from(secret, 'utf8');
  const respAuth = crypto
    .createHash('md5')
    .update(Buffer.concat([header, attrsBuf, secretBuf]))
    .digest();
  respAuth.copy(header, 4);

  return Buffer.concat([header, attrsBuf]);
}

function buildCoaRequestPacket(
  code: number,
  identifier: number,
  secret: string,
  attrs: Buffer[]
): Buffer {
  const attrsBuf = Buffer.concat(attrs);
  const totalLen = 20 + attrsBuf.length;
  const packet = Buffer.alloc(totalLen);
  packet[0] = code;
  packet[1] = identifier;
  packet.writeUInt16BE(totalLen, 2);
  // Request Authenticator = 16 zero bytes during MD5 computation per RFC 5176
  attrsBuf.copy(packet, 20);
  const authDigest = crypto
    .createHash('md5')
    .update(Buffer.concat([packet, Buffer.from(secret, 'utf8')]))
    .digest();
  authDigest.copy(packet, 4);
  return packet;
}

function findNasClientForSource(remoteIp: string, cfg: SavedRadiusConfig): RadiusNasClient | null {
  const cleanRemote = remoteIp.replace(/^::ffff:/, '').trim();
  const matched = cfg.nasClients.find((n) => n.ipAddress.trim() === cleanRemote);
  if (matched) return matched;
  // Also allow matching any NAS with wildcard 0.0.0.0 if explicitly configured
  return cfg.nasClients.find((n) => n.ipAddress.trim() === '0.0.0.0') || null;
}

export function evaluateRadiusUserAuth(params: {
  username: string;
  password?: string;
  chapPassword?: Buffer;
  chapChallenge?: Buffer;
  authType: 'PAP' | 'CHAP' | 'TEST';
  nasIp: string;
}): {
  accepted: boolean;
  user: RadiusSyncedUser | null;
  rateLimit: string;
  framedPool: string;
  ipAddress: string;
  sessionTimeoutSec?: number;
  replyMessage: string;
} {
  const cfg = readRadiusConfig();
  const cleanUser = params.username.trim();
  const matched = cfg.cachedUsers.find(
    (u) => u.username.toLowerCase() === cleanUser.toLowerCase()
  );

  if (!matched) {
    const msg = `Akun "${cleanUser}" tidak terdaftar di direktori RADIUS.`;
    appendAuthLog({
      username: cleanUser || '(kosong)',
      nasIp: params.nasIp,
      authType: params.authType,
      result: 'Reject',
      service: 'unknown',
      rateLimit: '-',
      replyMessage: msg,
    });
    return {
      accepted: false,
      user: null,
      rateLimit: '',
      framedPool: '',
      ipAddress: '',
      replyMessage: msg,
    };
  }

  if (matched.status === 'kadaluarsa' || matched.status === 'isolir') {
    const msg =
      matched.status === 'isolir'
        ? 'Akun terisolir karena tunggakan tagihan. Koneksi dinonaktifkan sementara.'
        : 'Voucher Hotspot sudah kadaluarsa.';
    appendAuthLog({
      username: matched.username,
      nasIp: params.nasIp,
      authType: params.authType,
      result: 'Reject',
      service: matched.service,
      rateLimit: matched.rateLimit,
      replyMessage: msg,
    });
    return {
      accepted: false,
      user: matched,
      rateLimit: matched.rateLimit,
      framedPool: '',
      ipAddress: '',
      replyMessage: msg,
    };
  }

  let passwordOk = false;
  if (params.authType === 'CHAP' && params.chapPassword && params.chapChallenge) {
    passwordOk = verifyChapPassword(params.chapPassword, params.chapChallenge, matched.password);
  } else if (typeof params.password === 'string') {
    const a = Buffer.from(params.password, 'utf8');
    const b = Buffer.from(matched.password, 'utf8');
    passwordOk = a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  if (!passwordOk) {
    const msg = 'Password atau kode voucher tidak cocok.';
    appendAuthLog({
      username: matched.username,
      nasIp: params.nasIp,
      authType: params.authType,
      result: 'Reject',
      service: matched.service,
      rateLimit: matched.rateLimit,
      replyMessage: msg,
    });
    return {
      accepted: false,
      user: matched,
      rateLimit: matched.rateLimit,
      framedPool: '',
      ipAddress: '',
      replyMessage: msg,
    };
  }

  const effectiveRate = matched.rateLimit || cfg.defaultRateLimit;
  const effectivePool = matched.framedPool;
  const replyMsg = `Selamat datang ${matched.customerName} (${matched.profile})`;

  appendAuthLog({
    username: matched.username,
    nasIp: params.nasIp,
    authType: params.authType,
    result: 'Accept',
    service: matched.service,
    rateLimit: effectiveRate,
    replyMessage: replyMsg,
  });

  return {
    accepted: true,
    user: matched,
    rateLimit: effectiveRate,
    framedPool: effectivePool,
    ipAddress: matched.ipAddress,
    sessionTimeoutSec: matched.sessionTimeoutSec,
    replyMessage: replyMsg,
  };
}

function handleAuthPacket(msg: Buffer, rinfo: dgram.RemoteInfo) {
  const pkt = parseRadiusPacket(msg);
  if (!pkt || pkt.code !== CODE_ACCESS_REQUEST) return;

  const cfg = readRadiusConfig();
  const nas = findNasClientForSource(rinfo.address, cfg);
  if (!nas) {
    const userAttr = pkt.attributes.find((a) => a.type === ATTR_USER_NAME);
    appendAuthLog({
      username: userAttr ? userAttr.value.toString('utf8') : '(unknown)',
      nasIp: rinfo.address,
      authType: 'PAP',
      result: 'Reject',
      service: 'unknown',
      rateLimit: '-',
      replyMessage: `NAS ${rinfo.address} belum terdaftar di daftar Client NAS RADIUS.`,
    });
    return;
  }

  const getAttr = (type: number) => pkt.attributes.find((a) => a.type === type)?.value;
  const username = (getAttr(ATTR_USER_NAME)?.toString('utf8') || '').trim();
  const nasIp = decodeIp(getAttr(ATTR_NAS_IP_ADDRESS)) || rinfo.address;
  const papRaw = getAttr(ATTR_USER_PASSWORD);
  const chapRaw = getAttr(ATTR_CHAP_PASSWORD);
  const chapChallenge = getAttr(ATTR_CHAP_CHALLENGE) || pkt.authenticator;

  let authType: 'PAP' | 'CHAP' = 'PAP';
  let plainPass: string | undefined;
  if (chapRaw) {
    authType = 'CHAP';
  } else if (papRaw) {
    plainPass = decryptPapPassword(papRaw, nas.secret, pkt.authenticator);
  }

  const evalRes = evaluateRadiusUserAuth({
    username,
    password: plainPass,
    chapPassword: chapRaw,
    chapChallenge,
    authType,
    nasIp,
  });

  const respAttrs: Buffer[] = [
    encodeAttr(ATTR_REPLY_MESSAGE, Buffer.from(evalRes.replyMessage, 'utf8')),
  ];

  if (evalRes.accepted) {
    if (evalRes.rateLimit) {
      respAttrs.push(encodeMikrotikVsa(MIKROTIK_RATE_LIMIT_VSA, evalRes.rateLimit));
    }
    if (evalRes.framedPool) {
      respAttrs.push(encodeAttr(ATTR_FRAMED_POOL, Buffer.from(evalRes.framedPool, 'utf8')));
    }
    if (evalRes.ipAddress && evalRes.ipAddress !== 'Dinamis' && evalRes.ipAddress !== '0.0.0.0') {
      const ipAttr = encodeIpAttr(ATTR_FRAMED_IP_ADDRESS, evalRes.ipAddress);
      if (ipAttr) respAttrs.push(ipAttr);
    }
    if (evalRes.sessionTimeoutSec && evalRes.sessionTimeoutSec > 0) {
      respAttrs.push(encodeUInt32Attr(ATTR_SESSION_TIMEOUT, evalRes.sessionTimeoutSec));
    }
  }

  const respCode = evalRes.accepted ? CODE_ACCESS_ACCEPT : CODE_ACCESS_REJECT;
  const respPkt = buildRadiusResponsePacket(
    respCode,
    pkt.identifier,
    pkt.authenticator,
    nas.secret,
    respAttrs
  );
  authSocket?.send(respPkt, rinfo.port, rinfo.address);
}

function handleAcctPacket(msg: Buffer, rinfo: dgram.RemoteInfo) {
  const pkt = parseRadiusPacket(msg);
  if (!pkt || pkt.code !== CODE_ACCOUNTING_REQUEST) return;

  const cfg = readRadiusConfig();
  const nas = findNasClientForSource(rinfo.address, cfg);
  if (!nas) return;

  // Verify Accounting Request Authenticator: MD5(Code+ID+Len+16*0+Attrs+Secret)
  const verifyBuf = Buffer.from(msg.subarray(0, pkt.length));
  verifyBuf.fill(0, 4, 20);
  const expectedAuth = crypto
    .createHash('md5')
    .update(Buffer.concat([verifyBuf, Buffer.from(nas.secret, 'utf8')]))
    .digest();
  if (!crypto.timingSafeEqual(pkt.authenticator, expectedAuth)) {
    return;
  }

  const getAttr = (type: number) => pkt.attributes.find((a) => a.type === type)?.value;
  const statusType = decodeUInt32(getAttr(ATTR_ACCT_STATUS_TYPE));
  const username = (getAttr(ATTR_USER_NAME)?.toString('utf8') || '').trim();
  const sessionId =
    (getAttr(ATTR_ACCT_SESSION_ID)?.toString('utf8') || '').trim() ||
    `${username}_${rinfo.address}`;
  const nasIp = decodeIp(getAttr(ATTR_NAS_IP_ADDRESS)) || rinfo.address;
  const framedIp = decodeIp(getAttr(ATTR_FRAMED_IP_ADDRESS)) || 'Dinamis';
  const callingStation = (getAttr(ATTR_CALLING_STATION_ID)?.toString('utf8') || '').trim() || '-';
  const sessionTimeSec = decodeUInt32(getAttr(ATTR_ACCT_SESSION_TIME));
  const inputOctets = decodeUInt32(getAttr(ATTR_ACCT_INPUT_OCTETS));
  const outputOctets = decodeUInt32(getAttr(ATTR_ACCT_OUTPUT_OCTETS));

  const matchedUser = cfg.cachedUsers.find(
    (u) => u.username.toLowerCase() === username.toLowerCase()
  );

  if (statusType === 2) {
    // Accounting-Stop
    activeSessions.delete(sessionId);
    emitRadiusChange('acct_stop');
  } else if (statusType === 1 || statusType === 3) {
    // Accounting-Start (1) or Interim-Update (3)
    const prev = activeSessions.get(sessionId);
    const nowIso = new Date().toISOString();
    activeSessions.set(sessionId, {
      sessionId,
      username: username || prev?.username || '-',
      nasIp,
      framedIp: framedIp || prev?.framedIp || 'Dinamis',
      callingStationId: callingStation || prev?.callingStationId || '-',
      service: matchedUser?.service || prev?.service || 'pppoe',
      startedAt: prev?.startedAt || nowIso,
      lastUpdateAt: nowIso,
      sessionTimeSec,
      inputOctets,
      outputOctets,
      rateLimit: matchedUser?.rateLimit || prev?.rateLimit || cfg.defaultRateLimit,
    });
    emitRadiusChange(statusType === 1 ? 'acct_start' : 'acct_interim');
  }

  const respPkt = buildRadiusResponsePacket(
    CODE_ACCOUNTING_RESPONSE,
    pkt.identifier,
    pkt.authenticator,
    nas.secret,
    []
  );
  acctSocket?.send(respPkt, rinfo.port, rinfo.address);
}

export async function startRadiusServer(): Promise<{
  ok: boolean;
  message: string;
  runtime: typeof runtimeState;
}> {
  await stopRadiusServer();
  const cfg = readRadiusConfig();
  runtimeState.lastError = null;

  const bindUdp = (
    port: number,
    onMessage: (msg: Buffer, rinfo: dgram.RemoteInfo) => void,
    label: string
  ): Promise<dgram.Socket> =>
    new Promise((resolve, reject) => {
      const sock = dgram.createSocket('udp4');
      sock.on('message', onMessage);
      sock.once('error', (err: NodeJS.ErrnoException) => {
        try {
          sock.close();
        } catch {
          // ignore
        }
        const detail =
          err.code === 'EADDRINUSE'
            ? `Port UDP ${port} (${label}) sedang digunakan proses lain.`
            : err.code === 'EACCES'
              ? `Tidak memiliki izin bind port UDP ${port} (${label}). Gunakan port >= 1024 atau jalankan sebagai layanan yang diizinkan.`
              : `Gagal membuka port UDP ${port} (${label}): ${err.message}`;
        reject(new Error(detail));
      });
      sock.bind(port, '0.0.0.0', () => {
        sock.removeAllListeners('error');
        sock.on('error', (err) => {
          runtimeState.lastError = err.message;
        });
        resolve(sock);
      });
    });

  try {
    authSocket = await bindUdp(cfg.authPort, handleAuthPacket, 'RADIUS Auth');
    runtimeState.authListening = true;
    acctSocket = await bindUdp(cfg.acctPort, handleAcctPacket, 'RADIUS Acct');
    runtimeState.acctListening = true;
    runtimeState.startedAt = new Date().toISOString();
    emitRadiusChange('runtime_start');
    return {
      ok: true,
      message: `Server RADIUS aktif mendengarkan UDP Auth :${cfg.authPort} & Acct :${cfg.acctPort}.`,
      runtime: { ...runtimeState },
    };
  } catch (err) {
    await stopRadiusServer();
    const errMsg = err instanceof Error ? err.message : 'Gagal menjalankan server UDP RADIUS.';
    runtimeState.lastError = errMsg;
    emitRadiusChange('runtime_error');
    return {
      ok: false,
      message: errMsg,
      runtime: { ...runtimeState },
    };
  }
}

export async function stopRadiusServer(): Promise<void> {
  const wasListening = runtimeState.authListening || runtimeState.acctListening;
  const closeSock = (sock: dgram.Socket | null) =>
    new Promise<void>((resolve) => {
      if (!sock) {
        resolve();
        return;
      }
      try {
        sock.close(() => resolve());
      } catch {
        resolve();
      }
    });

  await Promise.all([closeSock(authSocket), closeSock(acctSocket)]);
  authSocket = null;
  acctSocket = null;
  runtimeState.authListening = false;
  runtimeState.acctListening = false;
  if (wasListening) {
    emitRadiusChange('runtime_stop');
  }
}

export async function initRadiusServerOnBoot(): Promise<void> {
  const cfg = readRadiusConfig();
  await refreshRadiusDirectoryFromSqlIfActive();
  if (cfg.enabled) {
    const res = await startRadiusServer();
    if (!res.ok) {
      console.warn('Peringatan auto-start RADIUS server:', res.message);
    } else {
      console.log(res.message);
    }
  }
}

export async function sendRadiusDisconnectOrCoa(params: {
  nasIp: string;
  coaPort?: number;
  secret?: string;
  username: string;
  sessionId?: string;
  framedIp?: string;
  action: 'disconnect' | 'coa_rate';
  rateLimit?: string;
}): Promise<{ ok: boolean; code: number; message: string }> {
  const cfg = readRadiusConfig();
  const nas = cfg.nasClients.find((n) => n.ipAddress.trim() === params.nasIp.trim());
  const secret = params.secret || nas?.secret || '';
  const port = Number(params.coaPort || nas?.coaPort || cfg.coaPort || 3799);

  if (!secret) {
    return {
      ok: false,
      code: 0,
      message: `Shared Secret untuk NAS ${params.nasIp} belum tersedia.`,
    };
  }

  const attrs: Buffer[] = [encodeAttr(ATTR_USER_NAME, Buffer.from(params.username.trim(), 'utf8'))];
  if (params.sessionId) {
    attrs.push(encodeAttr(ATTR_ACCT_SESSION_ID, Buffer.from(params.sessionId.trim(), 'utf8')));
  }
  if (params.framedIp && params.framedIp !== 'Dinamis' && params.framedIp !== '0.0.0.0') {
    const ipAttr = encodeIpAttr(ATTR_FRAMED_IP_ADDRESS, params.framedIp);
    if (ipAttr) attrs.push(ipAttr);
  }
  if (params.action === 'coa_rate' && params.rateLimit) {
    attrs.push(encodeMikrotikVsa(MIKROTIK_RATE_LIMIT_VSA, params.rateLimit.trim()));
  }

  const reqCode = params.action === 'coa_rate' ? CODE_COA_REQUEST : CODE_DISCONNECT_REQUEST;
  const identifier = Math.floor(Math.random() * 255);
  const packet = buildCoaRequestPacket(reqCode, identifier, secret, attrs);

  return new Promise((resolve) => {
    const client = dgram.createSocket('udp4');
    let settled = false;
    const done = (result: { ok: boolean; code: number; message: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        client.close();
      } catch {
        // ignore
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      done({
        ok: false,
        code: 0,
        message: `Timeout CoA/Disconnect ke ${params.nasIp}:${port}. Pastikan /radius incoming accept=yes aktif di MikroTik.`,
      });
    }, 3500);

    client.on('error', (err) => {
      done({
        ok: false,
        code: 0,
        message: `Gagal mengirim paket UDP CoA ke ${params.nasIp}:${port} (${err.message}).`,
      });
    });

    client.on('message', (resp) => {
      const parsed = parseRadiusPacket(resp);
      if (!parsed) return;
      if (parsed.code === CODE_DISCONNECT_ACK || parsed.code === CODE_COA_ACK) {
        if (params.action === 'disconnect' && params.sessionId) {
          activeSessions.delete(params.sessionId);
          emitRadiusChange('coa_disconnect');
        } else if (params.action === 'coa_rate' && params.sessionId && params.rateLimit) {
          const cur = activeSessions.get(params.sessionId);
          if (cur) {
            cur.rateLimit = params.rateLimit;
            cur.lastUpdateAt = new Date().toISOString();
          }
          emitRadiusChange('coa_rate');
        }
        done({
          ok: true,
          code: parsed.code,
          message:
            params.action === 'disconnect'
              ? `Sesi ${params.username} berhasil diputus (Disconnect-ACK dari ${params.nasIp}).`
              : `Rate limit ${params.username} diubah menjadi ${params.rateLimit} (CoA-ACK).`,
        });
      } else if (parsed.code === CODE_DISCONNECT_NAK || parsed.code === CODE_COA_NAK) {
        const replyMsg =
          parsed.attributes.find((a) => a.type === ATTR_REPLY_MESSAGE)?.value.toString('utf8') ||
          'Ditolak oleh NAS (NAK).';
        done({
          ok: false,
          code: parsed.code,
          message: `NAS ${params.nasIp} menolak permintaan CoA/Disconnect: ${replyMsg}`,
        });
      }
    });

    client.send(packet, port, params.nasIp.trim());
  });
}

export async function disconnectBlockedRadiusSessions(
  users: RadiusSyncedUser[]
): Promise<{ disconnected: number; attempted: number }> {
  const blockedUsers = new Set(
    users
      .filter((u) => u.status === 'isolir' || u.status === 'kadaluarsa')
      .map((u) => u.username.trim().toLowerCase())
      .filter(Boolean)
  );
  if (blockedUsers.size === 0 || activeSessions.size === 0) {
    return { disconnected: 0, attempted: 0 };
  }
  const targets = Array.from(activeSessions.values()).filter((s) =>
    blockedUsers.has(s.username.trim().toLowerCase())
  );
  if (targets.length === 0) {
    return { disconnected: 0, attempted: 0 };
  }
  const results = await Promise.all(
    targets.map((sess) =>
      sendRadiusDisconnectOrCoa({
        nasIp: sess.nasIp,
        username: sess.username,
        sessionId: sess.sessionId,
        framedIp: sess.framedIp,
        action: 'disconnect',
      }).catch(() => ({ ok: false, code: 0, message: '' }))
    )
  );
  const disconnected = results.filter((r) => r.ok).length;
  return { disconnected, attempted: targets.length };
}
