import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { Pool } from 'pg';

export type DbEngine = 'mysql' | 'postgres' | 'firebase';

export interface FirebaseClientConfigInput {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  firestoreDatabaseId?: string;
}

export interface SqlDbConfigInput {
  engine: 'mysql' | 'postgres';
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl?: boolean;
}

export interface SavedDbConfig {
  engine: DbEngine;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  ssl?: boolean;
  firebaseConfig?: FirebaseClientConfigInput;
  adminUsername?: string;
  adminPasswordHash?: string;
  configuredAt: string;
}

export interface PublicDbStatus {
  configured: boolean;
  needsInitialSetup: boolean;
  engine: DbEngine | null;
  hostMasked: string | null;
  port: number | null;
  databaseName: string | null;
  userMasked: string | null;
  firebaseProjectId: string | null;
  configuredAt: string | null;
  hasAdminCredential: boolean;
}

export interface AuthTokenPayload {
  role: 'admin' | 'pelanggan';
  sub: string;
  customerId?: string;
  exp: number;
}

const DB_CONFIG_PATH = path.resolve(process.cwd(), '.nusanet-db.json');
const SESSION_SECRET_PATH = path.resolve(process.cwd(), '.nusanet-session.json');

function resolveSessionHmacSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  try {
    if (fs.existsSync(SESSION_SECRET_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SESSION_SECRET_PATH, 'utf8')) as { secret?: string };
      if (parsed.secret && parsed.secret.length >= 32) {
        return parsed.secret;
      }
    }
  } catch {
    // regenerate below if corrupted
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(SESSION_SECRET_PATH, JSON.stringify({ secret: generated }, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // fallback to in-memory secret if filesystem is read-only
  }
  return generated;
}

const RUNTIME_HMAC_SECRET = resolveSessionHmacSecret();

let cachedPoolKey = '';
let mysqlPool: mysql.Pool | null = null;
let pgPool: Pool | null = null;

function maskValue(val: string | undefined): string | null {
  if (!val) return null;
  if (val.length <= 3) return '***';
  return `${val.slice(0, 2)}***${val.slice(-1)}`;
}

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export const ADMIN_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 1 hari untuk admin
export const CUSTOMER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 hari untuk pelanggan

export function getRoleSessionTtlMs(role: 'admin' | 'pelanggan'): number {
  return role === 'admin' ? ADMIN_SESSION_TTL_MS : CUSTOMER_SESSION_TTL_MS;
}

export function signAuthToken(
  payload: Omit<AuthTokenPayload, 'exp'>,
  ttlMs?: number
): string {
  const effectiveTtl = ttlMs ?? getRoleSessionTtlMs(payload.role);
  const full: AuthTokenPayload = {
    ...payload,
    exp: Date.now() + effectiveTtl,
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', RUNTIME_HMAC_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAuthToken(token: string | undefined | null): AuthTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', RUNTIME_HMAC_SECRET)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthTokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    if (parsed.role !== 'admin' && parsed.role !== 'pelanggan') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function readEnvDbConfig(): SavedDbConfig | null {
  const engineRaw = (process.env.DB_ENGINE || '').trim().toLowerCase();
  if (!engineRaw) return null;
  if (engineRaw === 'mysql' || engineRaw === 'postgres') {
    const host = (process.env.DB_HOST || '127.0.0.1').trim();
    const port = Number(process.env.DB_PORT) || (engineRaw === 'mysql' ? 3306 : 5432);
    const database = (process.env.DB_NAME || '').trim();
    const user = (process.env.DB_USER || '').trim();
    const password = process.env.DB_PASSWORD || '';
    if (!database || !user) return null;
    return {
      engine: engineRaw,
      host,
      port,
      database,
      user,
      password,
      ssl: process.env.DB_SSL === 'true',
      configuredAt: 'env',
    };
  }
  if (engineRaw === 'firebase') {
    return {
      engine: 'firebase',
      configuredAt: 'env',
    };
  }
  return null;
}

export function readSavedDbConfig(): SavedDbConfig | null {
  const envCfg = readEnvDbConfig();
  if (envCfg) return envCfg;

  if (!fs.existsSync(DB_CONFIG_PATH)) return null;
  try {
    const raw = fs.readFileSync(DB_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as SavedDbConfig;
    if (!parsed || !['mysql', 'postgres', 'firebase'].includes(parsed.engine)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveDbConfigFile(cfg: SavedDbConfig): void {
  fs.writeFileSync(DB_CONFIG_PATH, JSON.stringify(cfg, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  try {
    fs.chmodSync(DB_CONFIG_PATH, 0o600);
  } catch {
    // ignore chmod on unsupported platforms
  }
  resetDbPools();
}

export function resetDbPools(): void {
  cachedPoolKey = '';
  if (mysqlPool) {
    void mysqlPool.end().catch(() => {});
    mysqlPool = null;
  }
  if (pgPool) {
    void pgPool.end().catch(() => {});
    pgPool = null;
  }
}

export function getPublicDbStatus(isProduction: boolean): PublicDbStatus {
  const cfg = readSavedDbConfig();
  let defaultProjectId: string | null = null;
  try {
    const fbPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(fbPath)) {
      const fb = JSON.parse(fs.readFileSync(fbPath, 'utf8')) as { projectId?: string };
      defaultProjectId = fb.projectId || null;
    }
  } catch {
    // ignore
  }

  if (!cfg) {
    return {
      configured: false,
      needsInitialSetup: isProduction,
      engine: null,
      hostMasked: null,
      port: null,
      databaseName: null,
      userMasked: null,
      firebaseProjectId: defaultProjectId,
      configuredAt: null,
      hasAdminCredential: Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim()),
    };
  }

  return {
    configured: true,
    needsInitialSetup: false,
    engine: cfg.engine,
    hostMasked: cfg.host ? cfg.host : null,
    port: cfg.port ?? null,
    databaseName: cfg.database ?? null,
    userMasked: maskValue(cfg.user),
    firebaseProjectId: cfg.firebaseConfig?.projectId || defaultProjectId,
    configuredAt: cfg.configuredAt,
    hasAdminCredential: Boolean(
      cfg.adminPasswordHash || (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim())
    ),
  };
}

export function validateSqlInput(raw: Record<string, unknown>): {
  ok: true;
  config: SqlDbConfigInput;
} | {
  ok: false;
  error: string;
} {
  const engine = raw.engine === 'postgres' ? 'postgres' : raw.engine === 'mysql' ? 'mysql' : null;
  if (!engine) {
    return { ok: false, error: 'Tipe database harus mysql atau postgres.' };
  }
  const host = typeof raw.host === 'string' ? raw.host.trim() : '';
  const port = Number(raw.port) || (engine === 'mysql' ? 3306 : 5432);
  const database = typeof raw.database === 'string' ? raw.database.trim() : '';
  const user = typeof raw.user === 'string' ? raw.user.trim() : '';
  const password = typeof raw.password === 'string' ? raw.password : '';
  const ssl = Boolean(raw.ssl);

  if (!host || !/^[a-zA-Z0-9._:-]{1,120}$/.test(host)) {
    return { ok: false, error: 'Host database tidak valid (contoh: 127.0.0.1 atau localhost).' };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Port database harus antara 1 sampai 65535.' };
  }
  if (!database || database.length > 128) {
    return { ok: false, error: 'Nama database wajib diisi (maks. 128 karakter).' };
  }
  if (!user || user.length > 128) {
    return { ok: false, error: 'Username database wajib diisi (maks. 128 karakter).' };
  }
  if (password.length > 256) {
    return { ok: false, error: 'Password database terlalu panjang.' };
  }

  return {
    ok: true,
    config: { engine, host, port, database, user, password, ssl },
  };
}

export async function testSqlConnection(cfg: SqlDbConfigInput): Promise<{
  ok: boolean;
  latencyMs: number;
  version?: string;
  hasExistingState?: boolean;
  message: string;
}> {
  const started = Date.now();
  if (cfg.engine === 'mysql') {
    let conn: mysql.Connection | null = null;
    try {
      conn = await mysql.createConnection({
        host: cfg.host,
        port: cfg.port,
        user: cfg.user,
        password: cfg.password,
        database: cfg.database,
        connectTimeout: 6000,
        ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
      });
      const [verRows] = await conn.query('SELECT VERSION() AS ver');
      const ver = Array.isArray(verRows) && verRows[0] ? String((verRows[0] as { ver?: string }).ver || '') : '';
      let hasExistingState = false;
      try {
        const [tblRows] = await conn.query("SHOW TABLES LIKE 'nusanet_app_state'");
        if (Array.isArray(tblRows) && tblRows.length > 0) {
          const [stateRows] = await conn.query('SELECT id FROM nusanet_app_state WHERE id = ? LIMIT 1', ['main']);
          hasExistingState = Array.isArray(stateRows) && stateRows.length > 0;
        }
      } catch {
        hasExistingState = false;
      }
      const latencyMs = Date.now() - started;
      return {
        ok: true,
        latencyMs,
        version: ver,
        hasExistingState,
        message: `Terhubung ke MySQL/MariaDB "${cfg.database}" (${ver || 'OK'}, ${latencyMs} ms).${hasExistingState ? ' Data NusaNet Ops ditemukan di database ini.' : ''}`,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: `Gagal terhubung ke MySQL (${cfg.host}:${cfg.port}): ${err instanceof Error ? err.message : 'Koneksi ditolak'}`,
      };
    } finally {
      if (conn) {
        await conn.end().catch(() => {});
      }
    }
  }

  const pool = new Pool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    connectionTimeoutMillis: 6000,
    max: 2,
    ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
  });
  try {
    const res = await pool.query('SELECT version() AS ver');
    const ver = (res.rows[0]?.ver as string | undefined)?.split(' ').slice(0, 2).join(' ') || 'PostgreSQL';
    let hasExistingState = false;
    try {
      const check = await pool.query("SELECT to_regclass('public.nusanet_app_state') AS tbl");
      if (check.rows[0]?.tbl) {
        const rowCheck = await pool.query('SELECT id FROM nusanet_app_state WHERE id = $1 LIMIT 1', ['main']);
        hasExistingState = rowCheck.rows.length > 0;
      }
    } catch {
      hasExistingState = false;
    }
    const latencyMs = Date.now() - started;
    return {
      ok: true,
      latencyMs,
      version: ver,
      hasExistingState,
      message: `Terhubung ke ${ver} "${cfg.database}" (${latencyMs} ms).${hasExistingState ? ' Data NusaNet Ops ditemukan di database ini.' : ''}`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: `Gagal terhubung ke PostgreSQL (${cfg.host}:${cfg.port}): ${err instanceof Error ? err.message : 'Koneksi ditolak'}`,
    };
  } finally {
    await pool.end().catch(() => {});
  }
}

async function getMysqlPool(cfg: SavedDbConfig): Promise<mysql.Pool> {
  const key = `mysql:${cfg.host}:${cfg.port}:${cfg.database}:${cfg.user}`;
  if (mysqlPool && cachedPoolKey === key) return mysqlPool;
  resetDbPools();
  cachedPoolKey = key;
  mysqlPool = mysql.createPool({
    host: cfg.host || '127.0.0.1',
    port: cfg.port || 3306,
    user: cfg.user || '',
    password: cfg.password || '',
    database: cfg.database || '',
    waitForConnections: true,
    connectionLimit: 5,
    ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
  });
  return mysqlPool;
}

async function getPgPool(cfg: SavedDbConfig): Promise<Pool> {
  const key = `pg:${cfg.host}:${cfg.port}:${cfg.database}:${cfg.user}`;
  if (pgPool && cachedPoolKey === key) return pgPool;
  resetDbPools();
  cachedPoolKey = key;
  pgPool = new Pool({
    host: cfg.host || '127.0.0.1',
    port: cfg.port || 5432,
    user: cfg.user || '',
    password: cfg.password || '',
    database: cfg.database || '',
    max: 5,
    ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
  });
  return pgPool;
}

export async function ensureSqlSchemaAndAdmin(
  sqlCfg: SqlDbConfigInput,
  adminUsername?: string,
  adminPassword?: string,
  seedState?: Record<string, unknown> | null
): Promise<{ existingDataFound: boolean; adminPasswordHash?: string }> {
  const hashed = adminPassword ? hashPasswordScrypt(adminPassword) : undefined;
  const cleanAdmin = (adminUsername || 'admin').trim() || 'admin';

  if (sqlCfg.engine === 'mysql') {
    const conn = await mysql.createConnection({
      host: sqlCfg.host,
      port: sqlCfg.port,
      user: sqlCfg.user,
      password: sqlCfg.password,
      database: sqlCfg.database,
      connectTimeout: 8000,
      ssl: sqlCfg.ssl ? { rejectUnauthorized: false } : undefined,
    });
    try {
      await conn.query(`
        CREATE TABLE IF NOT EXISTS nusanet_app_state (
          id VARCHAR(64) PRIMARY KEY,
          payload LONGTEXT NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await conn.query(`
        CREATE TABLE IF NOT EXISTS nusanet_admin_users (
          username VARCHAR(64) PRIMARY KEY,
          password_hash VARCHAR(255) NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      if (hashed) {
        await conn.execute(
          `INSERT INTO nusanet_admin_users (username, password_hash) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash)`,
          [cleanAdmin, hashed]
        );
      }

      const [existing] = await conn.execute('SELECT id FROM nusanet_app_state WHERE id = ? LIMIT 1', ['main']);
      const existingDataFound = Array.isArray(existing) && existing.length > 0;
      if (!existingDataFound && seedState) {
        await conn.execute(
          'INSERT INTO nusanet_app_state (id, payload) VALUES (?, ?)',
          ['main', JSON.stringify(seedState)]
        );
      }

      return { existingDataFound, adminPasswordHash: hashed };
    } finally {
      await conn.end().catch(() => {});
    }
  }

  const pool = new Pool({
    host: sqlCfg.host,
    port: sqlCfg.port,
    user: sqlCfg.user,
    password: sqlCfg.password,
    database: sqlCfg.database,
    connectionTimeoutMillis: 8000,
    max: 2,
    ssl: sqlCfg.ssl ? { rejectUnauthorized: false } : undefined,
  });
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS nusanet_app_state (
        id VARCHAR(64) PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS nusanet_admin_users (
        username VARCHAR(64) PRIMARY KEY,
        password_hash VARCHAR(255) NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    if (hashed) {
      await pool.query(
        `INSERT INTO nusanet_admin_users (username, password_hash) VALUES ($1, $2)
         ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, updated_at = NOW()`,
        [cleanAdmin, hashed]
      );
    }

    const existing = await pool.query('SELECT id FROM nusanet_app_state WHERE id = $1 LIMIT 1', ['main']);
    const existingDataFound = existing.rows.length > 0;
    if (!existingDataFound && seedState) {
      await pool.query(
        'INSERT INTO nusanet_app_state (id, payload) VALUES ($1, $2)',
        ['main', JSON.stringify(seedState)]
      );
    }
    return { existingDataFound, adminPasswordHash: hashed };
  } finally {
    await pool.end().catch(() => {});
  }
}

export async function readAppStateFromSql(): Promise<{
  state: Record<string, unknown> | null;
  updatedAt: string | null;
}> {
  const cfg = readSavedDbConfig();
  if (!cfg || (cfg.engine !== 'mysql' && cfg.engine !== 'postgres')) {
    return { state: null, updatedAt: null };
  }

  if (cfg.engine === 'mysql') {
    const pool = await getMysqlPool(cfg);
    const [rows] = await pool.execute(
      'SELECT payload, updated_at FROM nusanet_app_state WHERE id = ? LIMIT 1',
      ['main']
    );
    if (!Array.isArray(rows) || rows.length === 0) {
      return { state: null, updatedAt: null };
    }
    const row = rows[0] as { payload?: string; updated_at?: Date | string };
    const parsed = row.payload ? (JSON.parse(row.payload) as Record<string, unknown>) : null;
    return {
      state: parsed,
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  }

  const pool = await getPgPool(cfg);
  const res = await pool.query(
    'SELECT payload, updated_at FROM nusanet_app_state WHERE id = $1 LIMIT 1',
    ['main']
  );
  if (res.rows.length === 0) {
    return { state: null, updatedAt: null };
  }
  const row = res.rows[0] as { payload?: string; updated_at?: Date | string };
  const parsed = row.payload ? (JSON.parse(row.payload) as Record<string, unknown>) : null;
  return {
    state: parsed,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

export async function writeAppStateToSql(state: Record<string, unknown>): Promise<void> {
  const cfg = readSavedDbConfig();
  if (!cfg || (cfg.engine !== 'mysql' && cfg.engine !== 'postgres')) {
    throw new Error('Database SQL belum terhubung.');
  }

  const serialized = JSON.stringify(state);
  if (cfg.engine === 'mysql') {
    const pool = await getMysqlPool(cfg);
    await pool.execute(
      `INSERT INTO nusanet_app_state (id, payload) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE payload = VALUES(payload)`,
      ['main', serialized]
    );
    return;
  }

  const pool = await getPgPool(cfg);
  await pool.query(
    `INSERT INTO nusanet_app_state (id, payload) VALUES ($1, $2)
     ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
    ['main', serialized]
  );
}

export async function verifyServerAdminCredentials(username: string, password: string): Promise<boolean> {
  const cleanUser = username.trim().toLowerCase();
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    const a = Buffer.from(password);
    const b = Buffer.from(envPass);
    if (cleanUser === 'admin' && a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
    return false;
  }

  const cfg = readSavedDbConfig();
  if (!cfg) {
    return false;
  }

  if (cfg.engine === 'mysql') {
    try {
      const pool = await getMysqlPool(cfg);
      const [rows] = await pool.execute(
        'SELECT password_hash FROM nusanet_admin_users WHERE LOWER(username) = ? LIMIT 1',
        [cleanUser]
      );
      if (Array.isArray(rows) && rows.length > 0) {
        const hash = String((rows[0] as { password_hash?: string }).password_hash || '');
        if (verifyPasswordScrypt(password, hash)) return true;
      }
    } catch {
      // fall through to config hash
    }
  } else if (cfg.engine === 'postgres') {
    try {
      const pool = await getPgPool(cfg);
      const res = await pool.query(
        'SELECT password_hash FROM nusanet_admin_users WHERE LOWER(username) = $1 LIMIT 1',
        [cleanUser]
      );
      if (res.rows.length > 0) {
        const hash = String((res.rows[0] as { password_hash?: string }).password_hash || '');
        if (verifyPasswordScrypt(password, hash)) return true;
      }
    } catch {
      // fall through to config hash
    }
  }

  if (cfg.adminPasswordHash) {
    const expectedUser = (cfg.adminUsername || 'admin').trim().toLowerCase();
    return cleanUser === expectedUser && verifyPasswordScrypt(password, cfg.adminPasswordHash);
  }

  return false;
}
