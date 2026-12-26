import 'dotenv/config';
import { Boom } from '@hapi/boom';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';
import { execFile } from 'child_process';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import pino from 'pino';
import QRCode from 'qrcode';
import { promisify } from 'util';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ADMIN_SESSION_TTL_MS,
  CUSTOMER_SESSION_TTL_MS,
  ensureSqlSchemaAndAdmin,
  getPublicDbStatus,
  hashPasswordScrypt,
  readAppStateFromSql,
  readSavedDbConfig,
  saveDbConfigFile,
  signAuthToken,
  testSqlConnection,
  validateSqlInput,
  verifyAuthToken,
  verifyServerAdminCredentials,
  writeAppStateToSql,
  type FirebaseClientConfigInput,
} from './server/dbManager';
import {
  DEFAULT_GITHUB_BRANCH,
  DEFAULT_GITHUB_REPO,
  readSavedUpdateState,
  resolveGithubBranchForRepo,
  saveUpdateState,
  syncRepoFromGithubTarball,
} from './server/githubUpdater';
import {
  fetchGenieAcsDeviceWifiStatus,
  fetchGenieAcsDevices,
  getPublicGenieAcsConfig,
  readGenieAcsConfig,
  saveGenieAcsConfig,
  sendGenieAcsTask,
  testGenieAcsConnection,
  validateGenieAcsNbiUrl,
} from './server/genieAcsClient';
import {
  deleteMikrotikHotspotProfile,
  deleteMikrotikHotspotUsers,
  deleteMikrotikProfile,
  deleteMikrotikSecret,
  hasMikrotikCredential,
  listSavedCredentialRouterIds,
  monitorMikrotikInterfaceTraffic,
  pullMikrotikActiveSnapshot,
  pullMikrotikInterfaces,
  pullMikrotikPools,
  pullMikrotikProfiles,
  pullMikrotikSecrets,
  pushMikrotikHotspotProfile,
  pushMikrotikHotspotUsers,
  pushMikrotikProfile,
  pushMikrotikRadiusConfig,
  pushMikrotikSecret,
  saveMikrotikCredential,
  testMikrotikRestApi,
  type HotspotUserSyncPayloadItem,
  type MikrotikConnectionInput,
} from './server/mikrotikClient';
import {
  buildRadiusDirectoryFromAppState,
  disconnectBlockedRadiusSessions,
  evaluateRadiusUserAuth,
  getPublicRadiusConfig,
  getPublicRadiusLogsAndSessions,
  initRadiusServerOnBoot,
  onRadiusChange,
  readRadiusConfig,
  sendRadiusDisconnectOrCoa,
  startRadiusServer,
  stopRadiusServer,
  syncUsersToFreeRadiusSql,
  updateRadiusDirectory,
  writeRadiusConfig,
  type RadiusNasClient,
} from './server/radiusServer';
import { generateInvoicePdfBuffer, type InvoicePdfInput } from './server/invoicePdf';

const execFileAsync = promisify(execFile);
const GITHUB_REPO_RE = /^[a-zA-Z0-9._-]{1,60}\/[a-zA-Z0-9._-]{1,80}$/;
const GITHUB_BRANCH_RE = /^[a-zA-Z0-9._/-]{1,64}$/;

function normalizeGithubRepoSlug(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
}

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const DEFAULT_PORT = IS_PRODUCTION ? 3300 : 3000;
const PORT = Number(process.env.PORT) || DEFAULT_PORT;
const AUTH_DIR = path.resolve(process.cwd(), '.wa_auth_session');
const MAPS_CONFIG_PATH = path.resolve(process.cwd(), '.nusanet-maps.json');

function readRuntimeMapsKey(): string {
  const envKey = (process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  if (envKey) return envKey;
  try {
    if (fs.existsSync(MAPS_CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(MAPS_CONFIG_PATH, 'utf8')) as { apiKey?: string };
      return (parsed.apiKey || '').trim();
    }
  } catch {
    // ignore malformed file
  }
  return '';
}

function saveRuntimeMapsKey(apiKey: string): void {
  const clean = apiKey.trim();
  fs.writeFileSync(MAPS_CONFIG_PATH, JSON.stringify({ apiKey: clean, updatedAt: new Date().toISOString() }, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  process.env.VITE_GOOGLE_MAPS_API_KEY = clean;
}

type WaBotStatus = 'disconnected' | 'connecting' | 'qr' | 'connected' | 'error';

interface WaBotState {
  status: WaBotStatus;
  qrDataUrl: string | null;
  phoneNumber: string | null;
  pushName: string | null;
  lastError: string | null;
  updatedAt: string;
}

let waSocket: WASocket | null = null;
let waConnecting = false;

let waState: WaBotState = {
  status: 'disconnected',
  qrDataUrl: null,
  phoneNumber: null,
  pushName: null,
  lastError: null,
  updatedAt: new Date().toISOString(),
};

let realtimeBroadcaster: (
  event: string,
  payload: Record<string, unknown>,
  targetScope?: 'all' | 'admin' | 'authenticated'
) => void = () => {};

function updateWaState(partial: Partial<WaBotState>) {
  waState = {
    ...waState,
    ...partial,
    updatedAt: new Date().toISOString(),
  };
  realtimeBroadcaster('wa:status', { waState }, 'admin');
}

function normalizeWaPhone(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8')) {
    digits = `62${digits}`;
  }
  return digits;
}

function isBlockedTargetHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  if (!h) return true;
  if (h === 'localhost' || h === '::1' || h.endsWith('.local')) return true;
  if (h.startsWith('127.') || h.startsWith('0.') || h.startsWith('169.254.')) return true;
  if (h.startsWith('[') || h.includes('metadata.google')) return true;
  return false;
}

function isValidHostFormat(host: string): boolean {
  return /^[a-zA-Z0-9.-]{3,120}$/.test(host.trim());
}

let waReconnectTimer: NodeJS.Timeout | null = null;
let waReconnectAttempts = 0;

// --- WhatsApp Anti-Spam / Anti-Banned Queue & Protection ---
const WA_ANTISPAM_CONFIG_PATH = path.resolve(process.cwd(), '.wa_antispam_config.json');
const WA_ANTISPAM_STATS_PATH = path.resolve(process.cwd(), '.wa_antispam_stats.json');

interface WaAntiSpamConfig {
  enabled: boolean;
  minDelaySec: number;
  maxDelaySec: number;
  batchSize: number;
  batchCooldownSec: number;
  dailyLimit: number;
  typingSimulation: boolean;
  dedupWindowMinutes: number;
}

interface WaAntiSpamPersistedStats {
  dateKey: string;
  sentToday: number;
  batchCount: number;
  dedupBlockedToday: number;
  limitBlockedToday: number;
  lastSentAt: string | null;
  lastError: string | null;
}

interface WaDeliveryResult {
  ok: boolean;
  statusCode?: number;
  error?: string;
  channel?: string;
  jid?: string;
  recipient?: string;
  withPdf?: boolean;
  queued?: boolean;
  queuePosition?: number;
  estimatedWaitSec?: number;
}

interface WaQueueItem {
  id: string;
  digits: string;
  message: string;
  dedupKey: string;
  pdfBuffer: Buffer | null;
  pdfFileName: string;
  enqueuedAt: number;
  resolve?: (res: WaDeliveryResult) => void;
}

const DEFAULT_WA_ANTISPAM_CONFIG: WaAntiSpamConfig = {
  enabled: true,
  minDelaySec: 5,
  maxDelaySec: 12,
  batchSize: 20,
  batchCooldownSec: 60,
  dailyLimit: 150,
  typingSimulation: true,
  dedupWindowMinutes: 5,
};

function getLocalDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeWaAntiSpamConfig(raw: Partial<WaAntiSpamConfig> | null | undefined): WaAntiSpamConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  const minDelaySec = clampInt(src.minDelaySec, DEFAULT_WA_ANTISPAM_CONFIG.minDelaySec, 1, 60);
  const maxDelaySec = Math.max(
    minDelaySec,
    clampInt(src.maxDelaySec, DEFAULT_WA_ANTISPAM_CONFIG.maxDelaySec, minDelaySec, 180)
  );
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_WA_ANTISPAM_CONFIG.enabled,
    minDelaySec,
    maxDelaySec,
    batchSize: clampInt(src.batchSize, DEFAULT_WA_ANTISPAM_CONFIG.batchSize, 5, 200),
    batchCooldownSec: clampInt(src.batchCooldownSec, DEFAULT_WA_ANTISPAM_CONFIG.batchCooldownSec, 0, 600),
    dailyLimit: clampInt(src.dailyLimit, DEFAULT_WA_ANTISPAM_CONFIG.dailyLimit, 10, 2000),
    typingSimulation:
      typeof src.typingSimulation === 'boolean'
        ? src.typingSimulation
        : DEFAULT_WA_ANTISPAM_CONFIG.typingSimulation,
    dedupWindowMinutes: clampInt(src.dedupWindowMinutes, DEFAULT_WA_ANTISPAM_CONFIG.dedupWindowMinutes, 0, 1440),
  };
}

function loadWaAntiSpamConfig(): WaAntiSpamConfig {
  try {
    if (fs.existsSync(WA_ANTISPAM_CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(WA_ANTISPAM_CONFIG_PATH, 'utf8')) as Partial<WaAntiSpamConfig>;
      return normalizeWaAntiSpamConfig(parsed);
    }
  } catch {
    // ignore malformed file
  }
  return { ...DEFAULT_WA_ANTISPAM_CONFIG };
}

function saveWaAntiSpamConfig(cfg: WaAntiSpamConfig): void {
  try {
    fs.writeFileSync(WA_ANTISPAM_CONFIG_PATH, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // ignore disk errors
  }
}

function createFreshDailyStats(dateKey = getLocalDateKey()): WaAntiSpamPersistedStats {
  return {
    dateKey,
    sentToday: 0,
    batchCount: 0,
    dedupBlockedToday: 0,
    limitBlockedToday: 0,
    lastSentAt: null,
    lastError: null,
  };
}

function loadWaAntiSpamStats(): WaAntiSpamPersistedStats {
  const today = getLocalDateKey();
  try {
    if (fs.existsSync(WA_ANTISPAM_STATS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(WA_ANTISPAM_STATS_PATH, 'utf8')) as Partial<WaAntiSpamPersistedStats>;
      if (parsed && parsed.dateKey === today) {
        return {
          dateKey: today,
          sentToday: clampInt(parsed.sentToday, 0, 0, 1_000_000),
          batchCount: clampInt(parsed.batchCount, 0, 0, 1_000_000),
          dedupBlockedToday: clampInt(parsed.dedupBlockedToday, 0, 0, 1_000_000),
          limitBlockedToday: clampInt(parsed.limitBlockedToday, 0, 0, 1_000_000),
          lastSentAt: typeof parsed.lastSentAt === 'string' ? parsed.lastSentAt : null,
          lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
        };
      }
    }
  } catch {
    // ignore malformed file
  }
  return createFreshDailyStats(today);
}

function saveWaAntiSpamStats(stats: WaAntiSpamPersistedStats): void {
  try {
    fs.writeFileSync(WA_ANTISPAM_STATS_PATH, JSON.stringify(stats, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // ignore disk errors
  }
}

let waAntiSpamConfig: WaAntiSpamConfig = loadWaAntiSpamConfig();
let waAntiSpamStats: WaAntiSpamPersistedStats = loadWaAntiSpamStats();
const waSendQueue: WaQueueItem[] = [];
const waDedupMap = new Map<string, number>();
let waQueueTimer: NodeJS.Timeout | null = null;
let waQueueProcessing = false;
let waNextAllowedSendAt = 0;
let waInBatchCooldown = false;

function refreshWaDailyStats(): void {
  const today = getLocalDateKey();
  if (waAntiSpamStats.dateKey !== today) {
    waAntiSpamStats = createFreshDailyStats(today);
    saveWaAntiSpamStats(waAntiSpamStats);
  }
}

function pruneWaDedupMap(): void {
  const windowMs = waAntiSpamConfig.dedupWindowMinutes * 60_000;
  if (windowMs <= 0) {
    waDedupMap.clear();
    return;
  }
  const cutoff = Date.now() - windowMs;
  for (const [key, ts] of waDedupMap.entries()) {
    if (ts < cutoff) waDedupMap.delete(key);
  }
}

function computeWaDedupKey(digits: string, message: string): string {
  const normalized = message.trim().replace(/\s+/g, ' ');
  const hash = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
  return `${digits}::${hash}`;
}

function randomIntInclusive(min: number, max: number): number {
  if (max <= min) return min;
  return min + Math.floor(Math.random() * (max - min + 1));
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getWaAntiSpamPublicState() {
  refreshWaDailyStats();
  const now = Date.now();
  const waitMs = Math.max(0, waNextAllowedSendAt - now);
  return {
    config: { ...waAntiSpamConfig },
    stats: {
      dateKey: waAntiSpamStats.dateKey,
      sentToday: waAntiSpamStats.sentToday,
      batchCount: waAntiSpamStats.batchCount,
      dedupBlockedToday: waAntiSpamStats.dedupBlockedToday,
      limitBlockedToday: waAntiSpamStats.limitBlockedToday,
      lastSentAt: waAntiSpamStats.lastSentAt,
      lastError: waAntiSpamStats.lastError,
      queueLength: waSendQueue.length,
      processing: waQueueProcessing,
      nextAllowedSendAt: waNextAllowedSendAt > now ? new Date(waNextAllowedSendAt).toISOString() : null,
      cooldownActive: waInBatchCooldown && waitMs > 0,
      waitSecondsRemaining: Math.ceil(waitMs / 1000),
    },
  };
}

function broadcastWaQueueState(): void {
  realtimeBroadcaster('wa:queue', getWaAntiSpamPublicState(), 'admin');
}

function checkWaAntiSpamGuard(digits: string, dedupKey: string): { ok: true } | { ok: false; statusCode: number; error: string } {
  refreshWaDailyStats();
  pruneWaDedupMap();
  if (!waAntiSpamConfig.enabled) {
    return { ok: true };
  }
  if (waAntiSpamStats.sentToday >= waAntiSpamConfig.dailyLimit) {
    waAntiSpamStats.limitBlockedToday += 1;
    saveWaAntiSpamStats(waAntiSpamStats);
    broadcastWaQueueState();
    return {
      ok: false,
      statusCode: 429,
      error: `Batas aman harian WhatsApp tercapai (${waAntiSpamStats.sentToday}/${waAntiSpamConfig.dailyLimit} pesan). Kiriman ditahan hingga besok atau naikkan batas di Pengaturan WA.`,
    };
  }
  if (waAntiSpamConfig.dedupWindowMinutes > 0) {
    const alreadySentAt = waDedupMap.get(dedupKey);
    const alreadyQueued = waSendQueue.some((item) => item.dedupKey === dedupKey);
    if (alreadySentAt || alreadyQueued) {
      waAntiSpamStats.dedupBlockedToday += 1;
      saveWaAntiSpamStats(waAntiSpamStats);
      broadcastWaQueueState();
      return {
        ok: false,
        statusCode: 409,
        error: `Pesan identik ke nomor +${digits} baru saja dikirim/diantrikan dalam ${waAntiSpamConfig.dedupWindowMinutes} menit terakhir (proteksi anti-duplikat).`,
      };
    }
  }
  return { ok: true };
}

async function executeWaQueueItem(item: WaQueueItem): Promise<WaDeliveryResult> {
  refreshWaDailyStats();
  if (!waSocket || waState.status !== 'connected') {
    const errMsg = 'Bot WhatsApp belum terhubung. Scan QR di menu Pengaturan WA atau gunakan WhatsApp Web.';
    waAntiSpamStats.lastError = errMsg;
    saveWaAntiSpamStats(waAntiSpamStats);
    return { ok: false, statusCode: 409, error: errMsg, recipient: item.digits };
  }
  if (waAntiSpamConfig.enabled && waAntiSpamStats.sentToday >= waAntiSpamConfig.dailyLimit) {
    waAntiSpamStats.limitBlockedToday += 1;
    const errMsg = `Batas aman harian WhatsApp tercapai (${waAntiSpamStats.sentToday}/${waAntiSpamConfig.dailyLimit} pesan).`;
    waAntiSpamStats.lastError = errMsg;
    saveWaAntiSpamStats(waAntiSpamStats);
    return { ok: false, statusCode: 429, error: errMsg, recipient: item.digits };
  }

  let jid = `${item.digits}@s.whatsapp.net`;
  try {
    try {
      const lookup = await waSocket.onWhatsApp(item.digits);
      const match = Array.isArray(lookup) ? lookup[0] : undefined;
      if (match && match.exists === false) {
        const errMsg = `Nomor +${item.digits} belum terdaftar di WhatsApp.`;
        waAntiSpamStats.lastError = errMsg;
        saveWaAntiSpamStats(waAntiSpamStats);
        return { ok: false, statusCode: 422, error: errMsg, recipient: item.digits };
      }
      if (match?.jid) {
        jid = match.jid;
      }
    } catch {
      // Fallback to standard JID if onWhatsApp lookup is unavailable
    }

    // Typing simulation before send so traffic looks human-like
    const shouldSimulateTyping = waAntiSpamConfig.enabled && waAntiSpamConfig.typingSimulation;
    if (shouldSimulateTyping) {
      try {
        await waSocket.sendPresenceUpdate('composing', jid);
      } catch {
        // Presence update failures must not block delivery
      }
      await sleepMs(randomIntInclusive(1200, 2800));
    }

    let sentWithPdf = false;
    if (item.pdfBuffer) {
      try {
        await waSocket.sendMessage(jid, {
          document: item.pdfBuffer,
          mimetype: 'application/pdf',
          fileName: item.pdfFileName,
          caption: item.message,
        });
        sentWithPdf = true;
      } catch {
        await waSocket.sendMessage(jid, { text: item.message });
      }
    } else {
      await waSocket.sendMessage(jid, { text: item.message });
    }

    if (shouldSimulateTyping) {
      try {
        await waSocket.sendPresenceUpdate('paused', jid);
      } catch {
        // ignore
      }
    }

    waAntiSpamStats.sentToday += 1;
    waAntiSpamStats.batchCount += 1;
    waAntiSpamStats.lastSentAt = new Date().toISOString();
    waAntiSpamStats.lastError = null;
    if (waAntiSpamConfig.dedupWindowMinutes > 0) {
      waDedupMap.set(item.dedupKey, Date.now());
    }

    if (waAntiSpamConfig.enabled) {
      if (waAntiSpamConfig.batchCooldownSec > 0 && waAntiSpamStats.batchCount >= waAntiSpamConfig.batchSize) {
        waAntiSpamStats.batchCount = 0;
        waInBatchCooldown = true;
        waNextAllowedSendAt = Date.now() + waAntiSpamConfig.batchCooldownSec * 1000;
      } else {
        waInBatchCooldown = false;
        const delaySec = randomIntInclusive(waAntiSpamConfig.minDelaySec, waAntiSpamConfig.maxDelaySec);
        waNextAllowedSendAt = Date.now() + delaySec * 1000;
      }
    } else {
      waInBatchCooldown = false;
      waNextAllowedSendAt = Date.now();
    }
    saveWaAntiSpamStats(waAntiSpamStats);

    return { ok: true, channel: 'baileys-bot', jid, recipient: item.digits, withPdf: sentWithPdf };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Gagal mengirim pesan melalui WhatsApp Bot.';
    waAntiSpamStats.lastError = errMsg;
    saveWaAntiSpamStats(waAntiSpamStats);
    return { ok: false, statusCode: 422, error: errMsg, recipient: item.digits };
  }
}

function scheduleWaQueuePump(delayMs: number): void {
  if (waQueueTimer) {
    clearTimeout(waQueueTimer);
    waQueueTimer = null;
  }
  const safeDelay = Math.max(0, Math.min(delayMs, 60_000));
  waQueueTimer = setTimeout(() => {
    waQueueTimer = null;
    void pumpWaQueue();
  }, safeDelay);
}

async function pumpWaQueue(): Promise<void> {
  if (waQueueProcessing) return;
  if (waSendQueue.length === 0) {
    broadcastWaQueueState();
    return;
  }

  const now = Date.now();
  const waitMs = waAntiSpamConfig.enabled ? waNextAllowedSendAt - now : 0;
  if (waitMs > 0) {
    broadcastWaQueueState();
    scheduleWaQueuePump(waitMs);
    return;
  }

  waQueueProcessing = true;
  const item = waSendQueue.shift()!;
  broadcastWaQueueState();

  let result: WaDeliveryResult;
  try {
    result = await executeWaQueueItem(item);
  } finally {
    waQueueProcessing = false;
  }

  if (item.resolve) {
    item.resolve(result);
  }

  if (waSendQueue.length > 0) {
    const nextWait = waAntiSpamConfig.enabled ? Math.max(250, waNextAllowedSendAt - Date.now()) : 50;
    scheduleWaQueuePump(nextWait);
  } else {
    broadcastWaQueueState();
  }
}

function enqueueWaProtectedSend(params: {
  digits: string;
  message: string;
  pdfBuffer?: Buffer | null;
  pdfFileName?: string;
  forceAsync?: boolean;
}): { accepted: false; statusCode: number; error: string } | { accepted: true; mode: 'await'; promise: Promise<WaDeliveryResult> } | { accepted: true; mode: 'queued'; queuePosition: number; estimatedWaitSec: number } {
  const dedupKey = computeWaDedupKey(params.digits, params.message);
  const guard = checkWaAntiSpamGuard(params.digits, dedupKey);
  if (!guard.ok) {
    return { accepted: false, statusCode: guard.statusCode, error: guard.error };
  }

  const now = Date.now();
  const currentWaitMs = waAntiSpamConfig.enabled ? Math.max(0, waNextAllowedSendAt - now) : 0;
  const avgDelaySec = waAntiSpamConfig.enabled
    ? (waAntiSpamConfig.minDelaySec + waAntiSpamConfig.maxDelaySec) / 2 + (waAntiSpamConfig.typingSimulation ? 2 : 0)
    : 0.5;
  const shouldAwaitSync =
    !params.forceAsync &&
    !waQueueProcessing &&
    waSendQueue.length === 0 &&
    currentWaitMs <= 18_000;

  const baseItem: WaQueueItem = {
    id: `wa_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    digits: params.digits,
    message: params.message,
    dedupKey,
    pdfBuffer: params.pdfBuffer || null,
    pdfFileName: params.pdfFileName || 'Faktur-Pembayaran.pdf',
    enqueuedAt: now,
  };

  if (shouldAwaitSync) {
    const promise = new Promise<WaDeliveryResult>((resolve) => {
      baseItem.resolve = resolve;
      waSendQueue.push(baseItem);
      void pumpWaQueue();
    });
    return { accepted: true, mode: 'await', promise };
  }

  waSendQueue.push(baseItem);
  const queuePosition = waSendQueue.length + (waQueueProcessing ? 1 : 0);
  const estimatedWaitSec = Math.max(
    1,
    Math.ceil(currentWaitMs / 1000 + Math.max(0, queuePosition - 1) * avgDelaySec)
  );
  broadcastWaQueueState();
  void pumpWaQueue();
  return { accepted: true, mode: 'queued', queuePosition, estimatedWaitSec };
}

async function startWaSocket(): Promise<void> {
  if (waConnecting) return;
  if (waReconnectTimer) {
    clearTimeout(waReconnectTimer);
    waReconnectTimer = null;
  }
  waConnecting = true;
  try {
    if (!fs.existsSync(AUTH_DIR)) {
      fs.mkdirSync(AUTH_DIR, { recursive: true });
    }
    updateWaState({ status: 'connecting', lastError: null });

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    if (waSocket) {
      try {
        waSocket.end(undefined);
      } catch {
        // ignore close errors
      }
      waSocket = null;
    }

    const sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      browser: ['IQO MEDIA', 'Chrome', '124.0.0'],
      connectTimeoutMs: 25000,
    });

    waSocket = sock;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        waReconnectAttempts = 0;
        try {
          const qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
          updateWaState({
            status: 'qr',
            qrDataUrl,
            lastError: null,
          });
        } catch (err) {
          updateWaState({
            status: 'error',
            lastError: err instanceof Error ? err.message : 'Gagal membuat gambar QR.',
          });
        }
      }

      if (connection === 'open') {
        waReconnectAttempts = 0;
        const rawId = sock.user?.id || '';
        const phone = rawId.split(':')[0]?.split('@')[0] || null;
        updateWaState({
          status: 'connected',
          qrDataUrl: null,
          phoneNumber: phone,
          pushName: sock.user?.name || 'IQO MEDIA WhatsApp Bot',
          lastError: null,
        });
      } else if (connection === 'close') {
        const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        const errMessage =
          lastDisconnect?.error instanceof Error
            ? lastDisconnect.error.message
            : 'Koneksi WhatsApp Web terputus.';

        if (loggedOut) {
          waReconnectAttempts = 0;
          waSocket = null;
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          updateWaState({
            status: 'disconnected',
            qrDataUrl: null,
            phoneNumber: null,
            pushName: null,
            lastError: 'Sesi WhatsApp telah keluar (logged out). Scan ulang QR untuk menghubungkan.',
          });
        } else if (waReconnectAttempts < 5 && fs.existsSync(path.join(AUTH_DIR, 'creds.json'))) {
          waReconnectAttempts += 1;
          const retryDelayMs = Math.min(15000, 2000 * waReconnectAttempts);
          updateWaState({
            status: 'connecting',
            lastError: errMessage,
          });
          if (waReconnectTimer) clearTimeout(waReconnectTimer);
          waReconnectTimer = setTimeout(() => {
            waReconnectTimer = null;
            void startWaSocket();
          }, retryDelayMs);
        } else {
          updateWaState({
            status: 'error',
            lastError: errMessage,
          });
        }
      }
    });
  } catch (err) {
    updateWaState({
      status: 'error',
      lastError: err instanceof Error ? err.message : 'Gagal menginisialisasi WhatsApp Web.',
    });
  } finally {
    waConnecting = false;
  }
}

async function testMikrotikTcp(host: string, port: number): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const start = Date.now();
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port, timeout: 3500 });
    let settled = false;
    const finish = (ok: boolean, message: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, latencyMs: Date.now() - start, message });
    };
    socket.on('connect', () => {
      finish(true, `Port RouterOS ${port} terbuka dan merespons (${Date.now() - start} ms).`);
    });
    socket.on('timeout', () => {
      finish(false, `Timeout setelah 3.5 detik saat menghubungi ${host}:${port}.`);
    });
    socket.on('error', (err) => {
      finish(false, `Gagal terhubung ke ${host}:${port} (${err.message}).`);
    });
  });
}

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/api/db/state', express.json({ limit: '5mb' }));
  app.use('/api/db/setup', express.json({ limit: '5mb' }));
  app.use('/api/db/customer-sync', express.json({ limit: '1mb' }));
  app.use(express.json({ limit: '256kb' }));

  const extractBearer = (req: express.Request): string | null => {
    const raw = req.headers.authorization;
    if (typeof raw !== 'string') return null;
    const match = raw.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : null;
  };

  const verifyFirebaseAdminIdToken = async (idToken: string): Promise<boolean> => {
    try {
      const fbPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      if (!fs.existsSync(fbPath)) return false;
      const fbCfg = JSON.parse(fs.readFileSync(fbPath, 'utf8')) as { apiKey?: string };
      if (!fbCfg.apiKey) return false;
      const resp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fbCfg.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
          signal: AbortSignal.timeout(5000),
        }
      );
      if (!resp.ok) return false;
      const json = (await resp.json()) as {
        users?: Array<{ email?: string; emailVerified?: boolean }>;
      };
      const user = json.users?.[0];
      return Boolean(user?.emailVerified && user.email?.toLowerCase() === 'achmadkosyiem@gmail.com');
    } catch {
      return false;
    }
  };

  const isAdminAuthorized = async (req: express.Request): Promise<boolean> => {
    const token = extractBearer(req);
    if (!token) return false;
    const payload = verifyAuthToken(token);
    if (payload && payload.role === 'admin') return true;
    return verifyFirebaseAdminIdToken(token);
  };

  // --- Healthcheck API (aaPanel / Nginx / PM2) ---
  app.get('/api/health', (_req, res) => {
    const distReady = fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));
    const dbStatus = getPublicDbStatus(IS_PRODUCTION);
    res.json({
      ok: true,
      service: 'iqomedia-ops',
      version: '1.0.1',
      port: PORT,
      environment: process.env.NODE_ENV || 'development',
      uptimeSeconds: Math.round(process.uptime()),
      waStatus: waState.status,
      distReady,
      dbConfigured: dbStatus.configured,
      dbEngine: dbStatus.engine,
      timestamp: new Date().toISOString(),
    });
  });

  // --- Database Setup, Auth & Sync API (aaPanel First-Run & SQL Mode) ---
  app.get('/api/db/status', (_req, res) => {
    res.json({
      ok: true,
      ...getPublicDbStatus(IS_PRODUCTION),
      port: PORT,
      environment: process.env.NODE_ENV || 'development',
      nodeVersion: process.version,
      appDir: process.cwd(),
    });
  });

  app.post('/api/db/test', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({
          ok: false,
          message: 'Database sudah terhubung. Login sebagai Admin untuk menguji ulang konfigurasi.',
        });
        return;
      }
    }

    const engine = req.body?.engine;
    if (engine === 'firebase') {
      const rawJson = typeof req.body?.firebaseConfigJson === 'string' ? req.body.firebaseConfigJson.trim() : '';
      if (!rawJson) {
        const defaultPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
        if (fs.existsSync(defaultPath)) {
          const parsed = JSON.parse(fs.readFileSync(defaultPath, 'utf8')) as { projectId?: string };
          res.json({
            ok: true,
            latencyMs: 1,
            message: `Konfigurasi Firebase bawaan siap digunakan (Project ID: ${parsed.projectId || '-'}).`,
          });
          return;
        }
        res.status(400).json({ ok: false, message: 'Tempel JSON konfigurasi Firebase Web Anda.' });
        return;
      }
      try {
        const parsed = JSON.parse(rawJson) as Partial<FirebaseClientConfigInput>;
        if (!parsed.apiKey || !parsed.projectId || !parsed.authDomain) {
          res.status(400).json({
            ok: false,
            message: 'JSON Firebase wajib memuat apiKey, projectId, dan authDomain.',
          });
          return;
        }
        res.json({
          ok: true,
          latencyMs: 1,
          message: `Konfigurasi Firebase valid (Project: ${parsed.projectId}).`,
        });
        return;
      } catch {
        res.status(400).json({ ok: false, message: 'Format JSON Firebase tidak valid.' });
        return;
      }
    }

    const validated = validateSqlInput((req.body || {}) as Record<string, unknown>);
    if (validated.ok === false) {
      res.status(400).json({ ok: false, latencyMs: 0, message: validated.error });
      return;
    }

    const result = await testSqlConnection(validated.config);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/db/setup', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({
          ok: false,
          error: 'Konfigurasi database sudah dikunci. Masuk sebagai Admin untuk mengubahnya.',
        });
        return;
      }
    }

    const engine = req.body?.engine;
    const adminUsername =
      typeof req.body?.adminUsername === 'string' && req.body.adminUsername.trim()
        ? req.body.adminUsername.trim().slice(0, 64)
        : 'admin';
    const adminPassword =
      typeof req.body?.adminPassword === 'string' ? req.body.adminPassword : '';

    if (!existingCfg && adminPassword.length > 0 && adminPassword.length < 4) {
      res.status(400).json({ ok: false, error: 'Password admin minimal 4 karakter.' });
      return;
    }

    if (engine === 'firebase') {
      let firebaseConfig: FirebaseClientConfigInput | undefined;
      const rawJson = typeof req.body?.firebaseConfigJson === 'string' ? req.body.firebaseConfigJson.trim() : '';
      if (rawJson) {
        try {
          const parsed = JSON.parse(rawJson) as Partial<FirebaseClientConfigInput>;
          if (!parsed.apiKey || !parsed.projectId || !parsed.authDomain) {
            res.status(400).json({
              ok: false,
              error: 'JSON Firebase wajib memuat apiKey, projectId, dan authDomain.',
            });
            return;
          }
          firebaseConfig = {
            apiKey: parsed.apiKey,
            authDomain: parsed.authDomain,
            projectId: parsed.projectId,
            storageBucket: parsed.storageBucket || '',
            messagingSenderId: parsed.messagingSenderId || '',
            appId: parsed.appId || '',
            firestoreDatabaseId: parsed.firestoreDatabaseId || '(default)',
          };
        } catch {
          res.status(400).json({ ok: false, error: 'Format JSON Firebase tidak valid.' });
          return;
        }
      }

      const effectiveHash = adminPassword
        ? hashPasswordScrypt(adminPassword)
        : existingCfg?.adminPasswordHash;

      saveDbConfigFile({
        engine: 'firebase',
        firebaseConfig,
        adminUsername,
        adminPasswordHash: effectiveHash,
        configuredAt: new Date().toISOString(),
      });

      const adminToken = signAuthToken({ role: 'admin', sub: adminUsername });
      res.json({
        ok: true,
        engine: 'firebase',
        existingDataFound: false,
        status: getPublicDbStatus(IS_PRODUCTION),
        adminToken,
        expiresAt: Date.now() + ADMIN_SESSION_TTL_MS,
        maxAgeDays: 1,
        message: 'Aplikasi berhasil dihubungkan dengan Firebase Firestore.',
      });
      return;
    }

    const validated = validateSqlInput((req.body || {}) as Record<string, unknown>);
    if (validated.ok === false) {
      res.status(400).json({ ok: false, error: validated.error });
      return;
    }

    const testResult = await testSqlConnection(validated.config);
    if (!testResult.ok) {
      res.status(400).json({ ok: false, error: testResult.message });
      return;
    }

    const seedState =
      req.body?.seedState && typeof req.body.seedState === 'object'
        ? (req.body.seedState as Record<string, unknown>)
        : null;

    try {
      const effectivePassword = adminPassword || (!existingCfg ? 'admin' : '');
      const initRes = await ensureSqlSchemaAndAdmin(
        validated.config,
        adminUsername,
        effectivePassword || undefined,
        seedState
      );

      saveDbConfigFile({
        ...validated.config,
        adminUsername,
        adminPasswordHash: initRes.adminPasswordHash || existingCfg?.adminPasswordHash,
        configuredAt: new Date().toISOString(),
      });

      const adminToken = signAuthToken({ role: 'admin', sub: adminUsername });
      emitRealtimeEventDb(req.header('x-realtime-client-id'), 'setup');
      res.json({
        ok: true,
        engine: validated.config.engine,
        existingDataFound: initRes.existingDataFound,
        status: getPublicDbStatus(IS_PRODUCTION),
        adminToken,
        expiresAt: Date.now() + ADMIN_SESSION_TTL_MS,
        maxAgeDays: 1,
        message: initRes.existingDataFound
          ? `Berhasil terhubung ke ${validated.config.engine.toUpperCase()} "${validated.config.database}" dan memuat data yang sudah ada.`
          : `Berhasil terhubung ke ${validated.config.engine.toUpperCase()} "${validated.config.database}" dan membuat tabel sistem.`,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal membuat tabel di database.',
      });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
    const secret = typeof req.body?.secret === 'string' ? req.body.secret : '';

    if (!identifier || !secret) {
      res.status(400).json({ ok: false, error: 'Username dan password wajib diisi.' });
      return;
    }

    const cfg = readSavedDbConfig();
    if (!cfg) {
      res.json({ ok: false, fallbackLocal: true });
      return;
    }

    const isAdminValid = await verifyServerAdminCredentials(identifier, secret);
    if (isAdminValid) {
      const token = signAuthToken({ role: 'admin', sub: identifier });
      res.json({
        ok: true,
        role: 'admin',
        username: identifier,
        token,
        expiresAt: Date.now() + ADMIN_SESSION_TTL_MS,
        maxAgeDays: 1,
      });
      return;
    }

    if (cfg.engine === 'mysql' || cfg.engine === 'postgres') {
      try {
        const { state } = await readAppStateFromSql();
        const customers = Array.isArray(state?.customers)
          ? (state.customers as Array<Record<string, unknown>>)
          : [];
        const norm = identifier.toLowerCase();
        const found = customers.find(
          (c) =>
            String(c.customerCode || '').trim().toLowerCase() === norm ||
            String(c.pppoeUser || '').trim().toLowerCase() === norm ||
            String(c.id || '').trim().toLowerCase() === norm
        );
        if (found) {
          const expectedPin = typeof found.portalPin === 'string' && found.portalPin ? found.portalPin : '123456';
          const phoneStr = typeof found.phone === 'string' ? found.phone : '';
          const digits = phoneStr.replace(/\D/g, '');
          const isSecretMatch =
            secret === expectedPin ||
            (phoneStr.length > 0 && secret === phoneStr) ||
            (digits.length >= 4 && secret === digits.slice(-4));
          if (isSecretMatch) {
            const cid = String(found.id || '');
            const token = signAuthToken({ role: 'pelanggan', sub: cid, customerId: cid });
            res.json({
              ok: true,
              role: 'pelanggan',
              customer: found,
              token,
              expiresAt: Date.now() + CUSTOMER_SESSION_TTL_MS,
              maxAgeDays: 30,
            });
            return;
          }
        }
      } catch {
        // ignore read errors
      }
    } else if (cfg.engine === 'firebase') {
      const adminUser = (cfg.adminUsername || 'admin').toLowerCase();
      if (identifier.toLowerCase() !== adminUser) {
        res.json({ ok: false, fallbackLocal: true });
        return;
      }
    }

    res.status(401).json({ ok: false, error: 'Username/ID Pelanggan atau password tidak sesuai.' });
  });

  app.post('/api/auth/customer-reset-request', async (req, res) => {
    const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
    const brandName =
      typeof req.body?.brandName === 'string' && req.body.brandName.trim()
        ? req.body.brandName.trim()
        : 'IQO MEDIA';
    const urlPortal = typeof req.body?.urlPortal === 'string' ? req.body.urlPortal.trim() : '';

    if (!identifier || identifier.length > 80) {
      res.status(400).json({ ok: false, error: 'Masukkan ID Pelanggan, username PPPoE, atau nomor WhatsApp.' });
      return;
    }

    const cfg = readSavedDbConfig();
    if (!cfg || (cfg.engine !== 'mysql' && cfg.engine !== 'postgres')) {
      res.json({ ok: true, fallbackLocal: true });
      return;
    }

    try {
      const { state } = await readAppStateFromSql();
      const customers = Array.isArray(state?.customers)
        ? (state.customers as Array<Record<string, unknown>>)
        : [];
      const norm = identifier.toLowerCase();
      const normDigits = identifier.replace(/\D/g, '');

      const foundIdx = customers.findIndex((c) => {
        const cPhone = String(c.phone || '').replace(/\D/g, '');
        return (
          String(c.customerCode || '').trim().toLowerCase() === norm ||
          String(c.pppoeUser || '').trim().toLowerCase() === norm ||
          String(c.hotspotUsername || '').trim().toLowerCase() === norm ||
          String(c.id || '').trim().toLowerCase() === norm ||
          (normDigits.length >= 8 &&
            (cPhone === normDigits ||
              (normDigits.startsWith('0') && cPhone === `62${normDigits.slice(1)}`) ||
              (cPhone.startsWith('0') && normDigits === `62${cPhone.slice(1)}`)))
        );
      });

      if (foundIdx === -1) {
        res.json({
          ok: true,
          botConnected: Boolean(waSocket && waState.status === 'connected'),
          message: 'Jika ID atau nomor terdaftar, ID Pelanggan & password portal baru akan dikirim ke WhatsApp.',
        });
        return;
      }

      const targetCustomer = customers[foundIdx];
      const nextPin = String(100000 + Math.floor(Math.random() * 900000));
      const updatedCustomer = {
        ...targetCustomer,
        portalPin: nextPin,
        updatedAt: new Date().toISOString(),
      };
      const nextCustomers = [...customers];
      nextCustomers[foundIdx] = updatedCustomer;

      const pppoeAccounts = Array.isArray(state?.pppoeAccounts)
        ? (state.pppoeAccounts as Array<Record<string, unknown>>)
        : [];
      const matchedPppoe = pppoeAccounts.find(
        (p) =>
          String(p.customerId || '') === String(targetCustomer.id || '') ||
          (targetCustomer.pppoeUser &&
            String(p.username || '').trim().toLowerCase() ===
              String(targetCustomer.pppoeUser || '').trim().toLowerCase())
      );
      const pppoePass =
        (matchedPppoe && typeof matchedPppoe.password === 'string' && matchedPppoe.password) ||
        (typeof targetCustomer.hotspotPassword === 'string' && targetCustomer.hotspotPassword) ||
        '-';

      const waCfg = (state?.waSettings && typeof state.waSettings === 'object'
        ? state.waSettings
        : {}) as Record<string, unknown>;
      const defaultResetTpl =
        'Halo *{{nama}}*, akun portal pelanggan *{{brand}}* Anda telah direset.\n\n*ID Pelanggan:* {{kode_pelanggan}}\n*Password Portal Baru:* {{password_portal}}\n*Password PPPoE/Hotspot:* {{password_pppoe}}\n\nLogin Portal: {{url_portal}}';
      const rawTpl =
        typeof waCfg.tplResetAkun === 'string' && waCfg.tplResetAkun.trim()
          ? waCfg.tplResetAkun
          : defaultResetTpl;

      const vars: Record<string, string> = {
        nama: String(targetCustomer.fullName || 'Pelanggan'),
        kode_pelanggan: String(targetCustomer.customerCode || '-'),
        password_portal: nextPin,
        password_pppoe: pppoePass,
        paket: String(targetCustomer.packageName || '-'),
        url_portal: urlPortal || '-',
        brand: brandName,
      };
      let renderedMsg = rawTpl;
      for (const [k, v] of Object.entries(vars)) {
        renderedMsg = renderedMsg.split(`{{${k}}}`).join(v);
      }

      const phoneRaw = String(targetCustomer.phone || '');
      const digits = normalizeWaPhone(phoneRaw);
      let waSentOk = false;
      let waDetail = 'Bot WA belum terhubung';
      if (digits.length >= 9 && waSocket && waState.status === 'connected') {
        const queuedRes = enqueueWaProtectedSend({
          digits,
          message: renderedMsg,
          forceAsync: false,
        });
        if (!queuedRes.accepted) {
          waDetail = queuedRes.error;
        } else if (queuedRes.mode === 'await') {
          const delivery = await queuedRes.promise;
          waSentOk = delivery.ok;
          waDetail = delivery.ok
            ? `Reset akun mandiri ${String(targetCustomer.customerCode || '')}`
            : delivery.error || 'Gagal kirim via Bot WA';
        } else {
          waSentOk = true;
          waDetail = `Masuk antrian anti-spam (#${queuedRes.queuePosition}, ~${queuedRes.estimatedWaitSec} dtk)`;
        }
      }

      const existingLogs = Array.isArray(state?.waLogs)
        ? (state.waLogs as Array<Record<string, unknown>>)
        : [];
      const newLog = {
        id: `wa_reset_${Date.now()}`,
        recipient: digits || phoneRaw || '-',
        templateType: 'reset-akun',
        message: renderedMsg,
        channel: waSentOk ? 'baileys-bot' : 'wa-web',
        status: waSentOk ? 'terkirim' : 'gagal',
        detail: waDetail,
        createdAt: new Date().toISOString(),
        ownerId: String(targetCustomer.ownerId || 'admin'),
      };

      await writeAppStateToSql({
        ...(state || {}),
        customers: nextCustomers,
        waLogs: [newLog, ...existingLogs].slice(0, 200),
      });
      emitRealtimeEventDb(req.header('x-realtime-client-id'), 'customer_reset');

      res.json({
        ok: true,
        botConnected: Boolean(waSocket && waState.status === 'connected'),
        message: waSentOk
          ? 'ID Pelanggan dan password portal baru telah dikirim ke WhatsApp terdaftar.'
          : 'Permintaan reset akun diproses. Jika pesan WhatsApp belum diterima, hubungi admin/kasir.',
      });
    } catch {
      res.status(500).json({ ok: false, error: 'Gagal memproses permintaan reset akun.' });
    }
  });

  app.get('/api/auth/session', (req, res) => {
    const payload = verifyAuthToken(extractBearer(req));
    if (!payload) {
      res.status(401).json({ ok: false, valid: false });
      return;
    }
    res.json({
      ok: true,
      valid: true,
      role: payload.role,
      sub: payload.sub,
      customerId: payload.customerId || null,
      expiresAt: payload.exp,
      maxAgeDays: payload.role === 'admin' ? 1 : 30,
    });
  });

  app.get('/api/db/state', async (req, res) => {
    const cfg = readSavedDbConfig();
    if (!cfg || (cfg.engine !== 'mysql' && cfg.engine !== 'postgres')) {
      res.json({ ok: true, engine: cfg?.engine || null, sqlActive: false, state: null });
      return;
    }

    try {
      const { state, updatedAt } = await readAppStateFromSql();
      if (!state) {
        res.json({ ok: true, engine: cfg.engine, sqlActive: true, scope: 'empty', state: null, updatedAt });
        return;
      }

      const tokenPayload = verifyAuthToken(extractBearer(req));
      if (tokenPayload?.role === 'admin') {
        res.json({ ok: true, engine: cfg.engine, sqlActive: true, scope: 'admin', state, updatedAt });
        return;
      }

      if (tokenPayload?.role === 'pelanggan' && tokenPayload.customerId) {
        const cid = tokenPayload.customerId;
        const filterByCustomer = (arr: unknown) =>
          Array.isArray(arr)
            ? arr.filter((item) => (item as { customerId?: string })?.customerId === cid)
            : [];
        res.json({
          ok: true,
          engine: cfg.engine,
          sqlActive: true,
          scope: 'pelanggan',
          updatedAt,
          state: {
            websiteConfig: state.websiteConfig,
            packages: state.packages,
            nodes: state.nodes,
            customers: Array.isArray(state.customers)
              ? state.customers.filter((c) => (c as { id?: string })?.id === cid)
              : [],
            pppoeAccounts: filterByCustomer(state.pppoeAccounts).map((acc) => ({
              ...(acc as Record<string, unknown>),
              password: '',
            })),
            devices: filterByCustomer(state.devices),
            transactions: filterByCustomer(state.transactions),
            tickets: filterByCustomer(state.tickets),
          },
        });
        return;
      }

      // Public website scope: never expose customer PII, transactions, or router secrets
      res.json({
        ok: true,
        engine: cfg.engine,
        sqlActive: true,
        scope: 'public',
        updatedAt,
        state: {
          websiteConfig: state.websiteConfig,
          packages: state.packages,
          nodes: state.nodes,
          hotspotProfiles: state.hotspotProfiles,
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal membaca data dari database.',
      });
    }
  });

  app.put('/api/db/state', async (req, res) => {
    const authorized = await isAdminAuthorized(req);
    if (!authorized) {
      res.status(401).json({ ok: false, error: 'Sesi admin diperlukan untuk menyimpan ke database.' });
      return;
    }

    const cfg = readSavedDbConfig();
    if (!cfg || (cfg.engine !== 'mysql' && cfg.engine !== 'postgres')) {
      res.status(400).json({ ok: false, error: 'Database SQL belum aktif.' });
      return;
    }

    const nextState = req.body?.state;
    if (!nextState || typeof nextState !== 'object' || Array.isArray(nextState)) {
      res.status(400).json({ ok: false, error: 'Payload state tidak valid.' });
      return;
    }

    try {
      await writeAppStateToSql(nextState as Record<string, unknown>);
      const updatedAt = new Date().toISOString();
      emitRealtimeEventDb(req.header('x-realtime-client-id'), 'state', updatedAt);
      res.json({ ok: true, updatedAt });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menyimpan state ke database.',
      });
    }
  });

  app.post('/api/db/customer-sync', async (req, res) => {
    const tokenPayload = verifyAuthToken(extractBearer(req));
    if (!tokenPayload || tokenPayload.role !== 'pelanggan' || !tokenPayload.customerId) {
      res.status(401).json({ ok: false, error: 'Sesi pelanggan tidak valid.' });
      return;
    }
    const cfg = readSavedDbConfig();
    if (!cfg || (cfg.engine !== 'mysql' && cfg.engine !== 'postgres')) {
      res.json({ ok: true, skipped: true });
      return;
    }
    const cid = tokenPayload.customerId;
    try {
      const { state } = await readAppStateFromSql();
      if (!state) {
        res.status(404).json({ ok: false, error: 'Data server belum tersedia.' });
        return;
      }
      const patch = (req.body || {}) as {
        devices?: Array<Record<string, unknown>>;
        transactions?: Array<Record<string, unknown>>;
        tickets?: Array<Record<string, unknown>>;
        customers?: Array<Record<string, unknown>>;
      };

      const mergeOwned = (existing: unknown, incoming: unknown, idField: string, ownerValue: string) => {
        const list = Array.isArray(existing) ? ([...existing] as Array<Record<string, unknown>>) : [];
        if (!Array.isArray(incoming)) return list;
        const allowedIncoming = incoming.filter((row) => String(row?.[idField] || '') === ownerValue);
        const others = list.filter((row) => String(row?.[idField] || '') !== ownerValue);
        return [...others, ...allowedIncoming];
      };

      const updated: Record<string, unknown> = {
        ...state,
        customers: mergeOwned(state.customers, patch.customers, 'id', cid),
        devices: mergeOwned(state.devices, patch.devices, 'customerId', cid),
        transactions: mergeOwned(state.transactions, patch.transactions, 'customerId', cid),
        tickets: mergeOwned(state.tickets, patch.tickets, 'customerId', cid),
      };
      await writeAppStateToSql(updated);
      emitRealtimeEventDb(req.header('x-realtime-client-id'), 'customer_sync');
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal sinkronisasi data pelanggan.',
      });
    }
  });

  // --- Healthcheck API (aaPanel / Nginx / PM2) ---
  // (Route already mounted above)

  // --- WhatsApp Bot API ---
  app.get('/api/wa/status', (_req, res) => {
    res.json(waState);
  });

  app.post('/api/wa/connect', async (_req, res) => {
    await startWaSocket();
    res.json(waState);
  });

  app.post('/api/wa/disconnect', async (_req, res) => {
    try {
      if (waSocket) {
        await waSocket.logout().catch(() => {});
        waSocket.end(undefined);
        waSocket = null;
      }
      if (fs.existsSync(AUTH_DIR)) {
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
      }
    } finally {
      updateWaState({
        status: 'disconnected',
        qrDataUrl: null,
        phoneNumber: null,
        pushName: null,
        lastError: null,
      });
    }
    res.json(waState);
  });

  app.post('/api/wa/send', async (req, res) => {
    const phoneRaw = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';

    if (!phoneRaw || !message || message.length > 2500) {
      res.status(400).json({ ok: false, error: 'Nomor tujuan dan isi pesan wajib diisi (maks. 2500 karakter).' });
      return;
    }

    const digits = normalizeWaPhone(phoneRaw);
    if (digits.length < 9 || digits.length > 16) {
      res.status(400).json({ ok: false, error: 'Format nomor WhatsApp tidak valid.' });
      return;
    }

    if (!waSocket || waState.status !== 'connected') {
      res.status(409).json({
        ok: false,
        error: 'Bot WhatsApp belum terhubung. Scan QR di menu Pengaturan WA atau gunakan WhatsApp Web.',
      });
      return;
    }

    const rawInv = req.body?.invoiceData;
    let pdfBuffer: Buffer | null = null;
    let pdfFileName = 'Faktur-Pembayaran.pdf';
    if (rawInv && typeof rawInv === 'object') {
      const invObj = rawInv as Record<string, unknown>;
      const invoiceNumber =
        typeof invObj.invoiceNumber === 'string' ? invObj.invoiceNumber.trim().slice(0, 36) : '';
      const customerName =
        typeof invObj.customerName === 'string' ? invObj.customerName.trim().slice(0, 64) : '';
      if (invoiceNumber && customerName) {
        const pdfPayload: InvoicePdfInput = {
          invoiceNumber,
          brandName: typeof invObj.brandName === 'string' ? invObj.brandName : undefined,
          officeAddress: typeof invObj.officeAddress === 'string' ? invObj.officeAddress : undefined,
          whatsappNumber: typeof invObj.whatsappNumber === 'string' ? invObj.whatsappNumber : undefined,
          customerName,
          customerCode: typeof invObj.customerCode === 'string' ? invObj.customerCode : undefined,
          customerPhone: typeof invObj.customerPhone === 'string' ? invObj.customerPhone : undefined,
          customerAddress: typeof invObj.customerAddress === 'string' ? invObj.customerAddress : undefined,
          packageName: typeof invObj.packageName === 'string' ? invObj.packageName : 'Paket Internet',
          description: typeof invObj.description === 'string' ? invObj.description : undefined,
          amount: Number(invObj.amount) || 0,
          paymentMethod: typeof invObj.paymentMethod === 'string' ? invObj.paymentMethod : 'Tunai',
          paidAtLabel: typeof invObj.paidAtLabel === 'string' ? invObj.paidAtLabel : undefined,
          periodLabel: typeof invObj.periodLabel === 'string' ? invObj.periodLabel : undefined,
          cashierName: typeof invObj.cashierName === 'string' ? invObj.cashierName : undefined,
          remainingBalance:
            typeof invObj.remainingBalance === 'number' && Number.isFinite(invObj.remainingBalance)
              ? invObj.remainingBalance
              : undefined,
          statusLabel: typeof invObj.statusLabel === 'string' ? invObj.statusLabel : 'LUNAS',
        };
        try {
          pdfBuffer = generateInvoicePdfBuffer(pdfPayload);
          const safeNo = invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '-');
          pdfFileName = `Faktur-${safeNo}.pdf`;
        } catch {
          pdfBuffer = null;
        }
      }
    }

    const dispatched = enqueueWaProtectedSend({
      digits,
      message,
      pdfBuffer,
      pdfFileName,
    });

    if (!dispatched.accepted) {
      res.status(dispatched.statusCode).json({
        ok: false,
        error: dispatched.error,
      });
      return;
    }

    if (dispatched.mode === 'queued') {
      res.json({
        ok: true,
        queued: true,
        queuePosition: dispatched.queuePosition,
        estimatedWaitSec: dispatched.estimatedWaitSec,
        channel: 'baileys-bot-queue',
        recipient: digits,
        withPdf: Boolean(pdfBuffer),
      });
      return;
    }

    const result = await dispatched.promise;
    if (result.ok) {
      res.json({
        ok: true,
        channel: result.channel || 'baileys-bot',
        jid: result.jid,
        recipient: result.recipient || digits,
        withPdf: Boolean(result.withPdf),
      });
      return;
    }
    res.status(result.statusCode || 422).json({
      ok: false,
      error: result.error || 'Gagal mengirim pesan melalui WhatsApp Bot.',
    });
  });

  app.get('/api/wa/antispam', (_req, res) => {
    res.json({ ok: true, ...getWaAntiSpamPublicState() });
  });

  app.post('/api/wa/antispam', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg && !(await isAdminAuthorized(req))) {
      res.status(401).json({ ok: false, error: 'Akses admin diperlukan untuk mengubah pengaturan anti-spam WA.' });
      return;
    }
    const nextConfig = normalizeWaAntiSpamConfig(req.body as Partial<WaAntiSpamConfig>);
    waAntiSpamConfig = nextConfig;
    saveWaAntiSpamConfig(nextConfig);
    if (!nextConfig.enabled) {
      waNextAllowedSendAt = 0;
      waInBatchCooldown = false;
      if (waSendQueue.length > 0) {
        void pumpWaQueue();
      }
    }
    broadcastWaQueueState();
    res.json({ ok: true, ...getWaAntiSpamPublicState() });
  });

  app.post('/api/wa/antispam/clear', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg && !(await isAdminAuthorized(req))) {
      res.status(401).json({ ok: false, error: 'Akses admin diperlukan untuk mengosongkan antrian WA.' });
      return;
    }
    const cleared = waSendQueue.splice(0, waSendQueue.length);
    for (const item of cleared) {
      if (item.resolve) {
        item.resolve({
          ok: false,
          statusCode: 499,
          error: 'Pengiriman dibatalkan karena antrian dikosongkan admin.',
          recipient: item.digits,
        });
      }
    }
    if (waQueueTimer) {
      clearTimeout(waQueueTimer);
      waQueueTimer = null;
    }
    broadcastWaQueueState();
    res.json({ ok: true, cleared: cleared.length, ...getWaAntiSpamPublicState() });
  });

  // --- MikroTik RouterOS Connectivity Probe API ---
  app.post('/api/mikrotik/test', async (req, res) => {
    const host = typeof req.body?.host === 'string' ? req.body.host.trim() : '';
    const port = Number(req.body?.port);
    const apiMode = req.body?.apiMode === 'rest-api' ? 'rest-api' : 'routeros-api';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!isValidHostFormat(host) || isBlockedTargetHost(host)) {
      res.status(400).json({
        ok: false,
        latencyMs: 0,
        message: 'Alamat IP / Host router tidak valid atau diblokir oleh kebijakan keamanan jaringan.',
      });
      return;
    }

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      res.status(400).json({ ok: false, latencyMs: 0, message: 'Port API harus antara 1 sampai 65535.' });
      return;
    }

    if (apiMode === 'rest-api') {
      const restResult = await testMikrotikRestApi({
        host,
        port,
        apiMode: 'rest-api',
        username,
        password,
      });
      res.json(restResult);
      return;
    }

    const tcpResult = await testMikrotikTcp(host, port);
    res.json(tcpResult);
  });

  // --- MikroTik Credentials & Live PPPoE Pull/Push API ---
  const parseMikrotikConnBody = (
    body: Record<string, unknown>
  ): { ok: true; conn: MikrotikConnectionInput } | { ok: false; error: string } => {
    const host = typeof body.host === 'string' ? body.host.trim() : '';
    const port = Number(body.port ?? body.apiPort);
    const apiMode = body.apiMode === 'rest-api' ? 'rest-api' : 'routeros-api';
    const username = typeof body.username === 'string' ? body.username.trim() : 'admin';
    const password = typeof body.password === 'string' ? body.password : undefined;
    const routerId = typeof body.routerId === 'string' ? body.routerId.trim().slice(0, 128) : undefined;

    if (!isValidHostFormat(host) || isBlockedTargetHost(host)) {
      return {
        ok: false,
        error: 'Alamat IP / Host MikroTik tidak valid atau diblokir oleh kebijakan keamanan jaringan.',
      };
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { ok: false, error: 'Port API MikroTik harus antara 1 sampai 65535.' };
    }
    return {
      ok: true,
      conn: { routerId, host, port, apiMode, username, password },
    };
  };

  app.get('/api/mikrotik/credentials', (_req, res) => {
    res.json({
      ok: true,
      savedRouterIds: listSavedCredentialRouterIds(),
    });
  });

  app.post('/api/mikrotik/credentials', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk menyimpan kredensial MikroTik.' });
        return;
      }
    }
    const routerId = typeof req.body?.routerId === 'string' ? req.body.routerId.trim() : '';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : 'admin';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!routerId || !password) {
      res.status(400).json({ ok: false, error: 'Router ID dan password API wajib diisi.' });
      return;
    }
    saveMikrotikCredential(routerId, username, password);
    res.json({ ok: true, routerId, message: 'Kredensial MikroTik disimpan aman di server untuk sinkronisasi otomatis.' });
  });

  app.post('/api/mikrotik/pull-pools', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk mengambil IP Pool MikroTik.', pools: [] });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error, pools: [] });
      return;
    }
    if (!parsed.conn.password && (!parsed.conn.routerId || !hasMikrotikCredential(parsed.conn.routerId))) {
      res.status(400).json({
        ok: false,
        pools: [],
        error: 'Password API MikroTik untuk router ini belum disimpan di server.',
      });
      return;
    }
    if (parsed.conn.routerId && parsed.conn.password && req.body?.saveCredentials) {
      saveMikrotikCredential(parsed.conn.routerId, parsed.conn.username, parsed.conn.password);
    }
    try {
      const pools = await pullMikrotikPools(parsed.conn);
      res.json({
        ok: true,
        pools,
        count: pools.length,
        message: `Ditemukan ${pools.length} IP Pool di MikroTik ${parsed.conn.host}.`,
      });
    } catch (err) {
      res.status(422).json({
        ok: false,
        pools: [],
        error: err instanceof Error ? err.message : 'Gagal menarik IP Pool dari MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/pull-profiles', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk menarik profil MikroTik.', profiles: [] });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error, profiles: [] });
      return;
    }
    if (parsed.conn.routerId && parsed.conn.password && req.body?.saveCredentials) {
      saveMikrotikCredential(parsed.conn.routerId, parsed.conn.username, parsed.conn.password);
    }
    try {
      const profiles = await pullMikrotikProfiles(parsed.conn);
      res.json({
        ok: true,
        profiles,
        count: profiles.length,
        message: `Berhasil menarik ${profiles.length} profil PPPoE dari MikroTik ${parsed.conn.host}.`,
      });
    } catch (err) {
      res.status(422).json({
        ok: false,
        profiles: [],
        error: err instanceof Error ? err.message : 'Gagal menarik profil PPPoE dari MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/pull-secrets', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk menarik secret PPPoE MikroTik.', secrets: [] });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error, secrets: [] });
      return;
    }
    if (parsed.conn.routerId && parsed.conn.password && req.body?.saveCredentials) {
      saveMikrotikCredential(parsed.conn.routerId, parsed.conn.username, parsed.conn.password);
    }
    try {
      const secrets = await pullMikrotikSecrets(parsed.conn);
      res.json({
        ok: true,
        secrets,
        count: secrets.length,
        message: `Berhasil menarik ${secrets.length} pelanggan PPPoE dari MikroTik ${parsed.conn.host}.`,
      });
    } catch (err) {
      res.status(422).json({
        ok: false,
        secrets: [],
        error: err instanceof Error ? err.message : 'Gagal menarik data pelanggan PPPoE dari MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/active-sessions', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk sinkronisasi status aktif MikroTik.' });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error, activeSessions: [], secretStates: [] });
      return;
    }
    try {
      const snapshot = await pullMikrotikActiveSnapshot(parsed.conn);
      realtimeBroadcaster(
        'mikrotik:status',
        {
          routerId: parsed.conn.routerId || null,
          host: parsed.conn.host,
          activeCount: snapshot.activeCount,
          activeSessions: snapshot.activeSessions,
          secretStates: snapshot.secretStates,
          activeHotspotUsers: snapshot.activeHotspotUsers || [],
        },
        'admin'
      );
      res.json({
        ok: true,
        ...snapshot,
        message: `${snapshot.activeCount} koneksi PPPoE aktif terdeteksi di MikroTik ${parsed.conn.host}.`,
      });
    } catch (err) {
      res.status(422).json({
        ok: false,
        activeSessions: [],
        secretStates: [],
        activeCount: 0,
        error: err instanceof Error ? err.message : 'Gagal memeriksa koneksi aktif di MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/interfaces', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk membaca interface MikroTik.', interfaces: [] });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error, interfaces: [] });
      return;
    }
    if (parsed.conn.routerId && parsed.conn.password && req.body?.saveCredentials) {
      saveMikrotikCredential(parsed.conn.routerId, parsed.conn.username, parsed.conn.password);
    }
    try {
      const interfaces = await pullMikrotikInterfaces(parsed.conn);
      res.json({ ok: true, interfaces });
    } catch (err) {
      res.status(422).json({
        ok: false,
        interfaces: [],
        error: err instanceof Error ? err.message : 'Gagal mengambil daftar interface MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/interface-traffic', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk memonitor trafik WAN MikroTik.' });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }
    const interfaceName = typeof req.body?.interfaceName === 'string' ? req.body.interfaceName.trim() : '';
    if (!interfaceName || interfaceName.length > 80) {
      res.status(400).json({ ok: false, error: 'Pilih interface (ether/WAN) terlebih dahulu.' });
      return;
    }
    try {
      const sample = await monitorMikrotikInterfaceTraffic(parsed.conn, interfaceName);
      res.json({ ok: true, ...sample });
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal membaca trafik interface MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/push-profile', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk menulis profil PPPoE ke MikroTik.' });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }
    if (!parsed.conn.password && (!parsed.conn.routerId || !hasMikrotikCredential(parsed.conn.routerId))) {
      res.status(400).json({
        ok: false,
        error:
          'Password API MikroTik untuk router ini belum disimpan di server. Isi Password API pada form atau simpan di menu MikroTik.',
      });
      return;
    }
    if (parsed.conn.routerId && parsed.conn.password && req.body?.saveCredentials) {
      saveMikrotikCredential(parsed.conn.routerId, parsed.conn.username, parsed.conn.password);
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) {
      res.status(400).json({ ok: false, error: 'Nama profil PPPoE wajib diisi.' });
      return;
    }
    try {
      if (req.body?.action === 'delete') {
        const result = await deleteMikrotikProfile(parsed.conn, name);
        realtimeBroadcaster('mikrotik:status', { routerId: parsed.conn.routerId || null, action: 'delete_profile', name }, 'admin');
        res.json(result);
        return;
      }
      const result = await pushMikrotikProfile(parsed.conn, {
        oldName: typeof req.body?.oldName === 'string' ? req.body.oldName.trim() : undefined,
        name,
        rateLimit: typeof req.body?.rateLimit === 'string' ? req.body.rateLimit : '',
        localAddress: typeof req.body?.localAddress === 'string' ? req.body.localAddress : '',
        remotePool: typeof req.body?.remotePool === 'string' ? req.body.remotePool : '',
        sharedUsers: Number(req.body?.sharedUsers) || 1,
      });
      realtimeBroadcaster('mikrotik:status', { routerId: parsed.conn.routerId || null, action: 'push_profile', name }, 'admin');
      res.json(result);
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal mengirim perubahan profil ke MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/push-secret', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk menulis secret PPPoE ke MikroTik.' });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }
    if (!parsed.conn.password && (!parsed.conn.routerId || !hasMikrotikCredential(parsed.conn.routerId))) {
      res.status(400).json({
        ok: false,
        error:
          'Password API MikroTik untuk router ini belum disimpan di server. Isi Password API pada form atau simpan di menu MikroTik.',
      });
      return;
    }
    if (parsed.conn.routerId && parsed.conn.password && req.body?.saveCredentials) {
      saveMikrotikCredential(parsed.conn.routerId, parsed.conn.username, parsed.conn.password);
    }
    const username = typeof req.body?.secretUsername === 'string' ? req.body.secretUsername.trim() : '';
    if (!username) {
      res.status(400).json({ ok: false, error: 'Username secret PPPoE wajib diisi.' });
      return;
    }
    try {
      if (req.body?.action === 'delete') {
        const result = await deleteMikrotikSecret(parsed.conn, username);
        realtimeBroadcaster('mikrotik:status', { routerId: parsed.conn.routerId || null, action: 'delete_secret', username }, 'admin');
        res.json(result);
        return;
      }
      const result = await pushMikrotikSecret(parsed.conn, {
        username,
        oldUsername: typeof req.body?.oldUsername === 'string' ? req.body.oldUsername.trim() : undefined,
        password: typeof req.body?.secretPassword === 'string' ? req.body.secretPassword : undefined,
        profile: typeof req.body?.profile === 'string' ? req.body.profile : undefined,
        rateLimit: typeof req.body?.rateLimit === 'string' ? req.body.rateLimit : undefined,
        remoteAddress:
          typeof req.body?.remoteAddress === 'string' ? req.body.remoteAddress.trim() : undefined,
        autoAssignFromPool: Boolean(req.body?.autoAssignFromPool),
        disabled: typeof req.body?.disabled === 'boolean' ? req.body.disabled : undefined,
        comment: typeof req.body?.comment === 'string' ? req.body.comment.slice(0, 120) : undefined,
        kickActive: Boolean(req.body?.kickActive),
      });
      realtimeBroadcaster('mikrotik:status', { routerId: parsed.conn.routerId || null, action: 'push_secret', username }, 'admin');
      res.json(result);
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal mengirim secret PPPoE ke MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/delete-profile', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk menghapus profil PPPoE di MikroTik.' });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }
    if (!parsed.conn.password && (!parsed.conn.routerId || !hasMikrotikCredential(parsed.conn.routerId))) {
      res.status(400).json({
        ok: false,
        error:
          'Password API MikroTik untuk router ini belum disimpan di server. Buka menu MikroTik, isi Password API lalu klik Simpan Sandi.',
      });
      return;
    }
    const profileName = typeof req.body?.profileName === 'string' ? req.body.profileName.trim() : '';
    if (!profileName) {
      res.status(400).json({ ok: false, error: 'Nama profil PPPoE yang akan dihapus wajib diisi.' });
      return;
    }
    try {
      const result = await deleteMikrotikProfile(parsed.conn, profileName);
      realtimeBroadcaster('mikrotik:status', { routerId: parsed.conn.routerId || null, action: 'delete_profile', name: profileName }, 'admin');
      res.json(result);
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menghapus profil PPPoE dari MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/delete-secret', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk menghapus secret PPPoE di MikroTik.' });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }
    if (!parsed.conn.password && (!parsed.conn.routerId || !hasMikrotikCredential(parsed.conn.routerId))) {
      res.status(400).json({
        ok: false,
        error:
          'Password API MikroTik untuk router ini belum disimpan di server. Buka menu MikroTik, isi Password API lalu klik Simpan Sandi.',
      });
      return;
    }
    const username = typeof req.body?.secretUsername === 'string' ? req.body.secretUsername.trim() : '';
    const extraNames = Array.isArray(req.body?.secretUsernames)
      ? req.body.secretUsernames
          .filter((item: unknown): item is string => typeof item === 'string')
          .map((item: string) => item.trim())
          .filter(Boolean)
      : [];
    const targetNames = Array.from(new Set([username, ...extraNames].filter(Boolean)));
    if (targetNames.length === 0) {
      res.status(400).json({ ok: false, error: 'Username secret PPPoE yang akan dihapus wajib diisi.' });
      return;
    }
    try {
      const result = await deleteMikrotikSecret(parsed.conn, targetNames);
      realtimeBroadcaster('mikrotik:status', { routerId: parsed.conn.routerId || null, action: 'delete_secret', usernames: targetNames }, 'admin');
      res.json(result);
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menghapus secret PPPoE dari MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/push-hotspot-profile', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk menulis profil Hotspot ke MikroTik.' });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }
    if (!parsed.conn.password && (!parsed.conn.routerId || !hasMikrotikCredential(parsed.conn.routerId))) {
      res.status(400).json({
        ok: false,
        error: 'Password API MikroTik belum disimpan untuk router ini.',
      });
      return;
    }
    if (req.body?.saveCredentials && parsed.conn.routerId && parsed.conn.password) {
      saveMikrotikCredential(parsed.conn.routerId, parsed.conn.username, parsed.conn.password);
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 2) {
      res.status(400).json({ ok: false, error: 'Nama profil Hotspot wajib diisi minimal 2 karakter.' });
      return;
    }
    try {
      const result = await pushMikrotikHotspotProfile(parsed.conn, {
        oldName: typeof req.body?.oldName === 'string' ? req.body.oldName : undefined,
        name,
        rateLimit: typeof req.body?.rateLimit === 'string' ? req.body.rateLimit : '5M/5M',
        sharedUsers: Number(req.body?.sharedUsers) || 1,
        durationLabel: typeof req.body?.durationLabel === 'string' ? req.body.durationLabel : undefined,
        validityLabel: typeof req.body?.validityLabel === 'string' ? req.body.validityLabel : undefined,
      });
      realtimeBroadcaster('mikrotik:status', { routerId: parsed.conn.routerId || null, action: 'push_hotspot_profile', name }, 'admin');
      res.json(result);
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menulis profil Hotspot ke MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/delete-hotspot-profile', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk menghapus profil Hotspot di MikroTik.' });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }
    if (!parsed.conn.password && (!parsed.conn.routerId || !hasMikrotikCredential(parsed.conn.routerId))) {
      res.status(400).json({
        ok: false,
        error: 'Password API MikroTik belum disimpan untuk router ini.',
      });
      return;
    }
    const profileName = typeof req.body?.profileName === 'string' ? req.body.profileName.trim() : '';
    if (!profileName) {
      res.status(400).json({ ok: false, error: 'Nama profil Hotspot yang akan dihapus wajib diisi.' });
      return;
    }
    try {
      const result = await deleteMikrotikHotspotProfile(parsed.conn, profileName);
      realtimeBroadcaster('mikrotik:status', { routerId: parsed.conn.routerId || null, action: 'delete_hotspot_profile', name: profileName }, 'admin');
      res.json(result);
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menghapus profil Hotspot dari MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/push-hotspot-users', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk menulis voucher Hotspot ke MikroTik.' });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }
    if (!parsed.conn.password && (!parsed.conn.routerId || !hasMikrotikCredential(parsed.conn.routerId))) {
      res.status(400).json({
        ok: false,
        error: 'Password API MikroTik belum disimpan untuk router ini.',
      });
      return;
    }
    if (req.body?.saveCredentials && parsed.conn.routerId && parsed.conn.password) {
      saveMikrotikCredential(parsed.conn.routerId, parsed.conn.username, parsed.conn.password);
    }
    const usersRaw = Array.isArray(req.body?.users) ? req.body.users : [];
    const users: HotspotUserSyncPayloadItem[] = usersRaw
      .filter((item: unknown): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .slice(0, 100)
      .map((item: Record<string, unknown>) => ({
        oldCode: typeof item.oldCode === 'string' ? item.oldCode : undefined,
        code: typeof item.code === 'string' ? item.code : '',
        password: typeof item.password === 'string' ? item.password : undefined,
        profileName: typeof item.profileName === 'string' ? item.profileName : 'default',
        durationLabel: typeof item.durationLabel === 'string' ? item.durationLabel : undefined,
        speedLimit: typeof item.speedLimit === 'string' ? item.speedLimit : undefined,
        status:
          item.status === 'terpakai' || item.status === 'kadaluarsa' ? item.status : 'tersedia',
        ...(typeof item.disabled === 'boolean' ? { disabled: item.disabled } : {}),
        comment: typeof item.comment === 'string' ? item.comment : undefined,
      }));
    if (users.length === 0) {
      res.status(400).json({ ok: false, error: 'Daftar voucher Hotspot wajib diisi.' });
      return;
    }
    try {
      const result = await pushMikrotikHotspotUsers(parsed.conn, users);
      realtimeBroadcaster('mikrotik:status', { routerId: parsed.conn.routerId || null, action: 'push_hotspot_users', count: users.length }, 'admin');
      res.json(result);
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menulis voucher Hotspot ke MikroTik.',
      });
    }
  });

  app.post('/api/mikrotik/delete-hotspot-user', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Login sebagai Admin untuk menghapus voucher Hotspot di MikroTik.' });
        return;
      }
    }
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }
    if (!parsed.conn.password && (!parsed.conn.routerId || !hasMikrotikCredential(parsed.conn.routerId))) {
      res.status(400).json({
        ok: false,
        error: 'Password API MikroTik belum disimpan untuk router ini.',
      });
      return;
    }
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const extraCodes = Array.isArray(req.body?.codes)
      ? req.body.codes.filter((item: unknown): item is string => typeof item === 'string').map((s: string) => s.trim())
      : [];
    const targetCodes = Array.from(new Set([code, ...extraCodes].filter(Boolean)));
    if (targetCodes.length === 0) {
      res.status(400).json({ ok: false, error: 'Kode voucher Hotspot yang akan dihapus wajib diisi.' });
      return;
    }
    try {
      const result = await deleteMikrotikHotspotUsers(parsed.conn, targetCodes);
      realtimeBroadcaster('mikrotik:status', { routerId: parsed.conn.routerId || null, action: 'delete_hotspot_user', codes: targetCodes }, 'admin');
      res.json(result);
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menghapus voucher Hotspot dari MikroTik.',
      });
    }
  });

  // --- GenieACS NBI TR-069 Integration API ---
  app.get('/api/genieacs/config', (_req, res) => {
    res.json({
      ok: true,
      config: getPublicGenieAcsConfig(),
    });
  });

  app.post('/api/genieacs/config', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({ ok: false, error: 'Masuk sebagai Admin untuk mengatur koneksi GenieACS.' });
        return;
      }
    }

    const rawUrl = typeof req.body?.nbiUrl === 'string' ? req.body.nbiUrl.trim() : '';
    if (rawUrl) {
      const valid = validateGenieAcsNbiUrl(rawUrl, isBlockedTargetHost);
      if (valid.ok === false) {
        res.status(400).json({ ok: false, error: valid.error });
        return;
      }
      const nextPatch: Record<string, unknown> = {
        nbiUrl: valid.normalizedUrl,
        username: typeof req.body?.username === 'string' ? req.body.username.trim() : '',
        autoSyncEnabled: Boolean(req.body?.autoSyncEnabled),
        syncIntervalSec: Number(req.body?.syncIntervalSec) || 120,
      };
      if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
        nextPatch.password = req.body.password;
      }
      saveGenieAcsConfig(nextPatch);
    } else {
      saveGenieAcsConfig({
        nbiUrl: '',
        username: '',
        password: '',
        autoSyncEnabled: false,
        lastStatus: 'belum_diatur',
        lastMessage: 'Server GenieACS NBI dinonaktifkan.',
      });
    }

    const publicGenieCfg = getPublicGenieAcsConfig();
    realtimeBroadcaster('genieacs:status', { config: publicGenieCfg, action: 'config' }, 'admin');
    res.json({
      ok: true,
      config: publicGenieCfg,
      message: 'Konfigurasi server GenieACS NBI berhasil disimpan.',
    });
  });

  app.post('/api/genieacs/test', async (req, res) => {
    const saved = readGenieAcsConfig();
    const rawUrl = typeof req.body?.nbiUrl === 'string' && req.body.nbiUrl.trim()
      ? req.body.nbiUrl.trim()
      : saved.nbiUrl;
    const valid = validateGenieAcsNbiUrl(rawUrl, isBlockedTargetHost);
    if (valid.ok === false) {
      res.status(400).json({ ok: false, latencyMs: 0, totalDevices: 0, message: valid.error });
      return;
    }

    const username =
      typeof req.body?.username === 'string' ? req.body.username.trim() : saved.username;
    const password =
      typeof req.body?.password === 'string' && req.body.password.length > 0
        ? req.body.password
        : saved.password;

    const probe = await testGenieAcsConnection({
      nbiUrl: valid.normalizedUrl,
      username,
      password,
    });

    if (rawUrl === saved.nbiUrl || req.body?.saveOnTest) {
      saveGenieAcsConfig({
        nbiUrl: valid.normalizedUrl,
        username,
        ...(typeof req.body?.password === 'string' && req.body.password.length > 0
          ? { password: req.body.password }
          : {}),
        lastStatus: probe.ok ? 'terhubung' : 'terputus',
        lastMessage: probe.message,
      });
    }

    const publicGenieCfg = getPublicGenieAcsConfig();
    realtimeBroadcaster('genieacs:status', { config: publicGenieCfg, action: 'test' }, 'admin');
    res.status(probe.ok ? 200 : 422).json({
      ...probe,
      config: publicGenieCfg,
    });
  });

  app.post('/api/genieacs/sync', async (req, res) => {
    const saved = readGenieAcsConfig();
    if (!saved.nbiUrl) {
      res.status(400).json({
        ok: false,
        devices: [],
        error: 'Server GenieACS NBI belum dikonfigurasi. Atur URL NBI (port 7557) terlebih dahulu.',
      });
      return;
    }
    const valid = validateGenieAcsNbiUrl(saved.nbiUrl, isBlockedTargetHost);
    if (valid.ok === false) {
      res.status(400).json({ ok: false, devices: [], error: valid.error });
      return;
    }
    try {
      const limit = Number(req.body?.limit) || 200;
      const devices = await fetchGenieAcsDevices(saved, limit);
      const nowIso = new Date().toISOString();
      saveGenieAcsConfig({
        lastSyncAt: nowIso,
        lastStatus: 'terhubung',
        lastMessage: `Tersinkron ${devices.length} perangkat ONT dari GenieACS.`,
      });
      const publicGenieCfg = getPublicGenieAcsConfig();
      realtimeBroadcaster('genieacs:status', { config: publicGenieCfg, action: 'sync', count: devices.length, syncedAt: nowIso }, 'admin');
      res.json({
        ok: true,
        devices,
        count: devices.length,
        syncedAt: nowIso,
        config: publicGenieCfg,
        message: `Berhasil menarik ${devices.length} perangkat ONT dari GenieACS NBI.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menarik perangkat dari GenieACS.';
      saveGenieAcsConfig({
        lastStatus: 'terputus',
        lastMessage: msg,
      });
      const publicGenieCfg = getPublicGenieAcsConfig();
      realtimeBroadcaster('genieacs:status', { config: publicGenieCfg, action: 'sync_error' }, 'admin');
      res.status(422).json({
        ok: false,
        devices: [],
        config: publicGenieCfg,
        error: msg,
      });
    }
  });

  app.post('/api/genieacs/task', async (req, res) => {
    const saved = readGenieAcsConfig();
    if (!saved.nbiUrl) {
      res.status(400).json({ ok: false, error: 'Server GenieACS NBI belum dikonfigurasi.' });
      return;
    }
    const valid = validateGenieAcsNbiUrl(saved.nbiUrl, isBlockedTargetHost);
    if (valid.ok === false) {
      res.status(400).json({ ok: false, error: valid.error });
      return;
    }
    const genieAcsId = typeof req.body?.genieAcsId === 'string' ? req.body.genieAcsId.trim() : '';
    const action = req.body?.action;
    if (!genieAcsId || !['reboot', 'refresh', 'setSsid', 'setPppoe'].includes(action)) {
      res.status(400).json({ ok: false, error: 'Parameter genieAcsId dan action tidak valid.' });
      return;
    }
    try {
      const result = await sendGenieAcsTask(saved, genieAcsId, action, {
        ssid: typeof req.body?.ssid === 'string' ? req.body.ssid : undefined,
        wifiPassword: typeof req.body?.wifiPassword === 'string' ? req.body.wifiPassword : undefined,
        pppoeUser: typeof req.body?.pppoeUser === 'string' ? req.body.pppoeUser : undefined,
        pppoePassword: typeof req.body?.pppoePassword === 'string' ? req.body.pppoePassword : undefined,
      });
      if (result.ok) {
        realtimeBroadcaster('genieacs:status', { action: 'task', taskAction: action, genieAcsId }, 'admin');
      }
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal mengirim perintah TR-069 ke GenieACS.',
      });
    }
  });

  // --- Customer Portal Wi-Fi & Live Device Status API ---
  const authorizePortalCaller = async (
    req: express.Request,
    customerIdHint?: string
  ): Promise<{ ok: true; role: 'admin' | 'pelanggan'; customerId?: string } | { ok: false; status: number; error: string }> => {
    const token = extractBearer(req);
    const cfg = readSavedDbConfig();
    if (token) {
      const payload = verifyAuthToken(token);
      if (payload?.role === 'admin') {
        return { ok: true, role: 'admin', customerId: customerIdHint };
      }
      if (payload?.role === 'pelanggan' && payload.customerId) {
        if (customerIdHint && customerIdHint !== payload.customerId) {
          return { ok: false, status: 403, error: 'Anda tidak memiliki akses ke perangkat pelanggan lain.' };
        }
        return { ok: true, role: 'pelanggan', customerId: payload.customerId };
      }
      const isFbAdmin = await verifyFirebaseAdminIdToken(token);
      if (isFbAdmin) {
        return { ok: true, role: 'admin', customerId: customerIdHint };
      }
    }
    if (cfg && (cfg.engine === 'mysql' || cfg.engine === 'postgres')) {
      return { ok: false, status: 401, error: 'Sesi login diperlukan untuk mengakses kontrol Wi-Fi ONT.' };
    }
    if (customerIdHint) {
      return { ok: true, role: 'pelanggan', customerId: customerIdHint };
    }
    return { ok: false, status: 401, error: 'Identitas pelanggan atau sesi admin diperlukan.' };
  };

  app.get('/api/portal/device-status', async (req, res) => {
    const deviceId = typeof req.query?.deviceId === 'string' ? req.query.deviceId.trim() : '';
    const genieAcsIdParam = typeof req.query?.genieAcsId === 'string' ? req.query.genieAcsId.trim() : '';
    const customerIdHint = typeof req.query?.customerId === 'string' ? req.query.customerId.trim() : undefined;

    const auth = await authorizePortalCaller(req, customerIdHint);
    if (auth.ok === false) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }

    let targetGenieId = genieAcsIdParam;
    const cfg = readSavedDbConfig();
    if (cfg && (cfg.engine === 'mysql' || cfg.engine === 'postgres')) {
      try {
        const { state } = await readAppStateFromSql();
        const devices = Array.isArray(state?.devices) ? (state.devices as Array<Record<string, unknown>>) : [];
        const matched = devices.find(
          (d) =>
            (deviceId && String(d.id || '') === deviceId) ||
            (auth.customerId && String(d.customerId || '') === auth.customerId)
        );
        if (auth.role === 'pelanggan' && matched && String(matched.customerId || '') !== auth.customerId) {
          res.status(403).json({ ok: false, error: 'Perangkat ini bukan milik akun Anda.' });
          return;
        }
        if (!targetGenieId && matched && typeof matched.genieAcsId === 'string') {
          targetGenieId = matched.genieAcsId;
        }
      } catch {
        // ignore read failure and continue with parameter if any
      }
    }

    const genieCfg = readGenieAcsConfig();
    if (!genieCfg.nbiUrl || !targetGenieId) {
      res.json({
        ok: true,
        source: 'local',
        liveStatus: null,
        message: !genieCfg.nbiUrl
          ? 'GenieACS NBI belum dikonfigurasi; menampilkan jumlah perangkat tersinkron terakhir.'
          : 'ONT belum memiliki ID GenieACS TR-069.',
      });
      return;
    }

    const valid = validateGenieAcsNbiUrl(genieCfg.nbiUrl, isBlockedTargetHost);
    if (valid.ok === false) {
      res.status(400).json({ ok: false, error: valid.error });
      return;
    }

    try {
      const liveStatus = await fetchGenieAcsDeviceWifiStatus(genieCfg, targetGenieId);
      res.json({
        ok: true,
        source: 'genieacs',
        liveStatus,
      });
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menarik jumlah perangkat Wi-Fi dari GenieACS.',
      });
    }
  });

  app.post('/api/portal/wifi', async (req, res) => {
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
    const genieAcsIdParam = typeof req.body?.genieAcsId === 'string' ? req.body.genieAcsId.trim() : '';
    const customerIdHint = typeof req.body?.customerId === 'string' ? req.body.customerId.trim() : undefined;
    const rawSsid = typeof req.body?.ssid === 'string' ? req.body.ssid.trim() : '';
    const rawPassword = typeof req.body?.wifiPassword === 'string' ? req.body.wifiPassword : '';

    const auth = await authorizePortalCaller(req, customerIdHint);
    if (auth.ok === false) {
      res.status(auth.status).json({ ok: false, error: auth.error });
      return;
    }

    if (!rawSsid && !rawPassword) {
      res.status(400).json({ ok: false, error: 'Masukkan nama SSID baru atau sandi Wi-Fi baru.' });
      return;
    }
    if (rawSsid && (rawSsid.length > 64 || /[\r\n\0]/.test(rawSsid))) {
      res.status(400).json({ ok: false, error: 'Nama SSID maksimal 64 karakter dan tidak boleh mengandung karakter kontrol.' });
      return;
    }
    if (rawPassword && (rawPassword.length < 8 || rawPassword.length > 63 || /[\r\n\0]/.test(rawPassword))) {
      res.status(400).json({ ok: false, error: 'Sandi Wi-Fi harus 8 sampai 63 karakter.' });
      return;
    }

    let effectiveGenieId = genieAcsIdParam;
    const cfg = readSavedDbConfig();
    if (cfg && (cfg.engine === 'mysql' || cfg.engine === 'postgres')) {
      try {
        const { state } = await readAppStateFromSql();
        if (state && Array.isArray(state.devices)) {
          const devices = state.devices as Array<Record<string, unknown>>;
          const idx = devices.findIndex(
            (d) =>
              (deviceId && String(d.id || '') === deviceId) ||
              (auth.customerId && String(d.customerId || '') === auth.customerId)
          );
          if (idx === -1) {
            res.status(404).json({ ok: false, error: 'Perangkat ONT pelanggan tidak ditemukan di server.' });
            return;
          }
          const dev = devices[idx];
          if (auth.role === 'pelanggan' && String(dev.customerId || '') !== auth.customerId) {
            res.status(403).json({ ok: false, error: 'Anda tidak memiliki akses untuk mengubah Wi-Fi ONT lain.' });
            return;
          }
          if (!effectiveGenieId && typeof dev.genieAcsId === 'string') {
            effectiveGenieId = dev.genieAcsId;
          }
          const nowIso = new Date().toISOString();
          const cmdSummary =
            rawSsid && rawPassword
              ? `Ubah SSID ke "${rawSsid}" & Sandi Wi-Fi via Portal`
              : rawSsid
              ? `Ubah SSID ke "${rawSsid}" via Portal`
              : 'Perbarui Sandi Wi-Fi WPA2 via Portal';
          devices[idx] = {
            ...dev,
            ...(rawSsid ? { ssid: rawSsid } : {}),
            lastCommand: cmdSummary,
            updatedAt: nowIso,
          };
          await writeAppStateToSql({ ...state, devices });
          emitRealtimeEventDb(req.header('x-realtime-client-id'), 'portal_wifi', nowIso);
        }
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Gagal memperbarui data Wi-Fi ONT di database.',
        });
        return;
      }
    }

    const genieCfg = readGenieAcsConfig();
    if (genieCfg.nbiUrl && effectiveGenieId) {
      const valid = validateGenieAcsNbiUrl(genieCfg.nbiUrl, isBlockedTargetHost);
      if (valid.ok === false) {
        res.status(400).json({ ok: false, error: valid.error });
        return;
      }
      try {
        const taskRes = await sendGenieAcsTask(genieCfg, effectiveGenieId, 'setSsid', {
          ssid: rawSsid || undefined,
          wifiPassword: rawPassword || undefined,
        });
        res.status(taskRes.ok ? 200 : 422).json({
          ok: taskRes.ok,
          genieAcsSynced: taskRes.ok,
          message: taskRes.ok
            ? `Pengaturan Wi-Fi${rawSsid ? ` (SSID: ${rawSsid})` : ''}${rawPassword ? ' & sandi baru' : ''} telah dikirim ke ONT melalui GenieACS TR-069.`
            : taskRes.message,
        });
        return;
      } catch (err) {
        res.status(422).json({
          ok: false,
          genieAcsSynced: false,
          error: err instanceof Error ? err.message : 'Gagal mengirim pengaturan Wi-Fi ke GenieACS.',
        });
        return;
      }
    }

    res.json({
      ok: true,
      genieAcsSynced: false,
      message: `Permintaan ubah ${rawSsid ? `SSID "${rawSsid}" ` : ''}${rawPassword ? 'sandi Wi-Fi ' : ''}disimpan. Sambungkan GenieACS NBI agar perintah terkirim otomatis ke ONT.`,
    });
  });

  // --- Built-in RADIUS Server, Accounting, CoA & FreeRADIUS SQL Integration API ---
  const requireAdminIfConfigured = async (req: express.Request, res: express.Response): Promise<boolean> => {
    if (!readSavedDbConfig()) return true;
    const authorized = await isAdminAuthorized(req);
    if (!authorized) {
      res.status(401).json({ ok: false, error: 'Login sebagai Admin diperlukan untuk mengakses fitur RADIUS.' });
      return false;
    }
    return true;
  };

  app.get('/api/radius/config', async (req, res) => {
    if (!(await requireAdminIfConfigured(req, res))) return;
    res.json({
      ok: true,
      config: getPublicRadiusConfig(),
    });
  });

  app.post('/api/radius/config', async (req, res) => {
    if (!(await requireAdminIfConfigured(req, res))) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const current = readRadiusConfig();

    const authPort = body.authPort !== undefined ? Number(body.authPort) : current.authPort;
    const acctPort = body.acctPort !== undefined ? Number(body.acctPort) : current.acctPort;
    const coaPort = body.coaPort !== undefined ? Number(body.coaPort) : current.coaPort;

    if (
      !Number.isInteger(authPort) ||
      authPort < 1024 ||
      authPort > 65535 ||
      !Number.isInteger(acctPort) ||
      acctPort < 1024 ||
      acctPort > 65535 ||
      authPort === acctPort
    ) {
      res.status(400).json({
        ok: false,
        error: 'Port Auth & Accounting RADIUS harus antara 1024–65535 dan tidak boleh sama.',
      });
      return;
    }
    if (!Number.isInteger(coaPort) || coaPort < 1 || coaPort > 65535) {
      res.status(400).json({ ok: false, error: 'Port CoA/Disconnect harus antara 1–65535.' });
      return;
    }

    const rawSql = (body.freeRadiusSql || {}) as Record<string, unknown>;
    const sqlEnabled =
      rawSql.enabled !== undefined ? Boolean(rawSql.enabled) : current.freeRadiusSql.enabled;
    const sqlEngine =
      rawSql.engine === 'postgres'
        ? 'postgres'
        : rawSql.engine === 'mysql'
          ? 'mysql'
          : current.freeRadiusSql.engine;
    const sqlHost =
      typeof rawSql.host === 'string' ? rawSql.host.trim().slice(0, 120) : current.freeRadiusSql.host;
    const sqlPort =
      rawSql.port !== undefined
        ? Number(rawSql.port)
        : current.freeRadiusSql.port || (sqlEngine === 'postgres' ? 5432 : 3306);
    const sqlDatabase =
      typeof rawSql.database === 'string'
        ? rawSql.database.trim().slice(0, 64)
        : current.freeRadiusSql.database;
    const sqlUser =
      typeof rawSql.user === 'string' && rawSql.user.trim().length > 0
        ? rawSql.user.trim().slice(0, 64)
        : current.freeRadiusSql.user;
    const sqlPassword =
      typeof rawSql.password === 'string' && rawSql.password.length > 0
        ? rawSql.password
        : current.freeRadiusSql.password;

    if (sqlEnabled) {
      if (!isValidHostFormat(sqlHost) || !sqlDatabase || !sqlUser) {
        res.status(400).json({
          ok: false,
          error: 'Host, database, dan username FreeRADIUS SQL wajib diisi saat mode SQL eksternal aktif.',
        });
        return;
      }
      if (!Number.isInteger(sqlPort) || sqlPort < 1 || sqlPort > 65535) {
        res.status(400).json({ ok: false, error: 'Port FreeRADIUS SQL harus antara 1–65535.' });
        return;
      }
    }

    const updated = writeRadiusConfig({
      authPort,
      acctPort,
      coaPort,
      defaultRateLimit:
        typeof body.defaultRateLimit === 'string' && body.defaultRateLimit.trim()
          ? body.defaultRateLimit.trim().slice(0, 64)
          : current.defaultRateLimit,
      isolirProfileName:
        typeof body.isolirProfileName === 'string' && body.isolirProfileName.trim()
          ? body.isolirProfileName.trim().slice(0, 64)
          : current.isolirProfileName,
      isolirRateLimit:
        typeof body.isolirRateLimit === 'string' && body.isolirRateLimit.trim()
          ? body.isolirRateLimit.trim().slice(0, 64)
          : current.isolirRateLimit,
      isolirPool:
        typeof body.isolirPool === 'string' && body.isolirPool.trim()
          ? body.isolirPool.trim().slice(0, 64)
          : current.isolirPool,
      freeRadiusSql: {
        ...current.freeRadiusSql,
        enabled: sqlEnabled,
        engine: sqlEngine,
        host: sqlHost,
        port: sqlPort,
        database: sqlDatabase,
        user: sqlUser,
        password: sqlPassword,
      },
    });

    let runtimeNote = 'Pengaturan RADIUS berhasil disimpan.';
    if (updated.enabled) {
      const startRes = await startRadiusServer();
      if (!startRes.ok) {
        writeRadiusConfig({ enabled: false });
        res.status(500).json({
          ok: false,
          error: startRes.message,
          config: getPublicRadiusConfig(),
        });
        return;
      }
      runtimeNote = `Pengaturan disimpan & ${startRes.message}`;
    }

    res.json({
      ok: true,
      config: getPublicRadiusConfig(),
      message: runtimeNote,
    });
  });

  app.post('/api/radius/toggle', async (req, res) => {
    if (!(await requireAdminIfConfigured(req, res))) return;
    const enable = Boolean(req.body?.enabled);

    if (!enable) {
      await stopRadiusServer();
      writeRadiusConfig({ enabled: false });
      res.json({
        ok: true,
        config: getPublicRadiusConfig(),
        message: 'Server UDP RADIUS berhasil dimatikan.',
      });
      return;
    }

    writeRadiusConfig({ enabled: true });
    const startRes = await startRadiusServer();
    if (!startRes.ok) {
      writeRadiusConfig({ enabled: false });
      res.status(500).json({
        ok: false,
        error: startRes.message,
        config: getPublicRadiusConfig(),
      });
      return;
    }

    res.json({
      ok: true,
      config: getPublicRadiusConfig(),
      message: startRes.message,
    });
  });

  app.post('/api/radius/nas', async (req, res) => {
    if (!(await requireAdminIfConfigured(req, res))) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 80) : `nas_${Date.now()}`;
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const ipAddress = typeof body.ipAddress === 'string' ? body.ipAddress.trim() : '';
    const secretInput = typeof body.secret === 'string' ? body.secret.trim() : '';
    const vendor = body.vendor === 'other' ? 'other' : 'mikrotik';
    const mikrotikRouterId =
      typeof body.mikrotikRouterId === 'string' ? body.mikrotikRouterId.trim().slice(0, 128) : undefined;
    const coaEnabled = body.coaEnabled !== undefined ? Boolean(body.coaEnabled) : true;
    const coaPort = body.coaPort !== undefined ? Number(body.coaPort) : 3799;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 200) : '';

    if (!name) {
      res.status(400).json({ ok: false, error: 'Nama Client NAS wajib diisi.' });
      return;
    }
    const isWildcard = ipAddress === '0.0.0.0';
    if (!isWildcard && (!isValidHostFormat(ipAddress) || isBlockedTargetHost(ipAddress))) {
      res.status(400).json({
        ok: false,
        error: 'IP Address Client NAS tidak valid atau diblokir kebijakan keamanan.',
      });
      return;
    }
    if (!Number.isInteger(coaPort) || coaPort < 1 || coaPort > 65535) {
      res.status(400).json({ ok: false, error: 'Port CoA NAS harus antara 1–65535.' });
      return;
    }

    const current = readRadiusConfig();
    const existingIdx = current.nasClients.findIndex((n) => n.id === id);
    const effectiveSecret =
      secretInput || (existingIdx >= 0 ? current.nasClients[existingIdx].secret : '');

    if (!effectiveSecret) {
      res.status(400).json({ ok: false, error: 'Shared Secret NAS wajib diisi.' });
      return;
    }

    const entry: RadiusNasClient = {
      id,
      name,
      ipAddress,
      secret: effectiveSecret,
      vendor,
      mikrotikRouterId,
      coaEnabled,
      coaPort,
      notes,
    };

    const nextNas = [...current.nasClients];
    if (existingIdx >= 0) {
      nextNas[existingIdx] = entry;
    } else {
      nextNas.push(entry);
    }

    writeRadiusConfig({ nasClients: nextNas });
    res.json({
      ok: true,
      config: getPublicRadiusConfig(),
      message: `Client NAS "${name}" (${ipAddress}) berhasil disimpan.`,
    });
  });

  app.delete('/api/radius/nas/:id', async (req, res) => {
    if (!(await requireAdminIfConfigured(req, res))) return;
    const nasId = (req.params.id || '').trim();
    const current = readRadiusConfig();
    const filtered = current.nasClients.filter((n) => n.id !== nasId);
    writeRadiusConfig({ nasClients: filtered });
    res.json({
      ok: true,
      config: getPublicRadiusConfig(),
      message: 'Client NAS dihapus dari RADIUS.',
    });
  });

  app.post('/api/radius/sync-users', async (req, res) => {
    if (!(await requireAdminIfConfigured(req, res))) return;
    const cfg = readRadiusConfig();
    const body = (req.body || {}) as Record<string, unknown>;

    const hasInlineState =
      Array.isArray(body.pppoeAccounts) ||
      Array.isArray(body.hotspotVouchers) ||
      Array.isArray(body.customers);

    let sourceState: Record<string, unknown> | null = hasInlineState ? body : null;
    if (!sourceState) {
      const dbCfg = readSavedDbConfig();
      if (dbCfg && (dbCfg.engine === 'mysql' || dbCfg.engine === 'postgres')) {
        const sqlRes = await readAppStateFromSql().catch(() => ({ state: null }));
        sourceState = sqlRes.state;
      }
    }

    if (!sourceState) {
      res.json({
        ok: true,
        syncedCount: cfg.cachedUsers.length,
        sqlSyncMessage: null,
        config: getPublicRadiusConfig(),
        message: 'Tidak ada perubahan direktori user RADIUS.',
      });
      return;
    }

    const users = buildRadiusDirectoryFromAppState(sourceState, cfg);
    const updatedCfg = updateRadiusDirectory(users);

    let sqlSyncResult: { ok: boolean; syncedCount: number; message: string } | null = null;
    if (updatedCfg.freeRadiusSql.enabled) {
      sqlSyncResult = await syncUsersToFreeRadiusSql(users, updatedCfg.freeRadiusSql);
    }

    const disconnectResult = await disconnectBlockedRadiusSessions(users).catch(() => ({
      disconnected: 0,
      attempted: 0,
    }));

    res.json({
      ok: true,
      syncedCount: users.length,
      sqlSyncResult,
      disconnectResult,
      config: getPublicRadiusConfig(),
      message: sqlSyncResult
        ? `${users.length} akun disinkronkan ke server RADIUS. ${sqlSyncResult.message}`
        : `${users.length} akun PPPoE & Voucher Hotspot disinkronkan ke direktori RADIUS.`,
    });
  });

  app.get('/api/radius/logs', async (req, res) => {
    if (!(await requireAdminIfConfigured(req, res))) return;
    res.json({
      ok: true,
      ...getPublicRadiusLogsAndSessions(),
    });
  });

  app.post('/api/radius/test-auth', async (req, res) => {
    if (!(await requireAdminIfConfigured(req, res))) return;
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const nasIp =
      typeof req.body?.nasIp === 'string' && req.body.nasIp.trim()
        ? req.body.nasIp.trim()
        : '127.0.0.1';

    if (!username) {
      res.status(400).json({ ok: false, error: 'Username atau kode voucher wajib diisi.' });
      return;
    }

    const evalRes = evaluateRadiusUserAuth({
      username,
      password,
      authType: 'TEST',
      nasIp,
    });

    res.json({
      ok: evalRes.accepted,
      accepted: evalRes.accepted,
      service: evalRes.user?.service || 'unknown',
      profile: evalRes.user?.profile || '-',
      rateLimit: evalRes.rateLimit,
      framedPool: evalRes.framedPool,
      ipAddress: evalRes.ipAddress,
      sessionTimeoutSec: evalRes.sessionTimeoutSec,
      replyMessage: evalRes.replyMessage,
      logs: getPublicRadiusLogsAndSessions().authLogs.slice(0, 20),
    });
  });

  app.post('/api/radius/coa', async (req, res) => {
    if (!(await requireAdminIfConfigured(req, res))) return;
    const nasIp = typeof req.body?.nasIp === 'string' ? req.body.nasIp.trim() : '';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : undefined;
    const framedIp = typeof req.body?.framedIp === 'string' ? req.body.framedIp.trim() : undefined;
    const action = req.body?.action === 'coa_rate' ? 'coa_rate' : 'disconnect';
    const rateLimit = typeof req.body?.rateLimit === 'string' ? req.body.rateLimit.trim() : undefined;
    const coaPort = req.body?.coaPort !== undefined ? Number(req.body.coaPort) : undefined;

    if (!nasIp || !isValidHostFormat(nasIp) || isBlockedTargetHost(nasIp)) {
      res.status(400).json({ ok: false, error: 'IP NAS tujuan CoA tidak valid atau diblokir.' });
      return;
    }
    if (!username) {
      res.status(400).json({ ok: false, error: 'Username sesi wajib diisi.' });
      return;
    }
    if (action === 'coa_rate' && !rateLimit) {
      res.status(400).json({ ok: false, error: 'Format rate limit baru wajib diisi (mis. 10M/10M).' });
      return;
    }

    const result = await sendRadiusDisconnectOrCoa({
      nasIp,
      coaPort,
      username,
      sessionId,
      framedIp,
      action,
      rateLimit,
    });
    res.status(result.ok ? 200 : 422).json(result);
  });

  app.post('/api/radius/mikrotik-push', async (req, res) => {
    if (!(await requireAdminIfConfigured(req, res))) return;
    const parsed = parseMikrotikConnBody((req.body || {}) as Record<string, unknown>);
    if (parsed.ok === false) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }

    const serverAddress =
      typeof req.body?.serverAddress === 'string' ? req.body.serverAddress.trim() : '';
    if (!serverAddress || !isValidHostFormat(serverAddress) || isBlockedTargetHost(serverAddress)) {
      res.status(400).json({
        ok: false,
        error: 'IP Address Server RADIUS (yang bisa dijangkau MikroTik) tidak valid.',
      });
      return;
    }

    const cfg = readRadiusConfig();
    const nasId = typeof req.body?.nasId === 'string' ? req.body.nasId.trim() : '';
    const matchedNas =
      cfg.nasClients.find((n) => n.id === nasId) ||
      cfg.nasClients.find(
        (n) =>
          n.ipAddress.trim() === parsed.conn.host.trim() ||
          (parsed.conn.routerId && n.mikrotikRouterId === parsed.conn.routerId)
      );

    const secretInput = typeof req.body?.secret === 'string' ? req.body.secret.trim() : '';
    const secret = secretInput || matchedNas?.secret || '';
    if (!secret) {
      res.status(400).json({
        ok: false,
        error: 'Shared Secret RADIUS wajib diisi atau pilih NAS yang sudah memiliki secret tersimpan.',
      });
      return;
    }

    const authPort = Number(req.body?.authPort) || cfg.authPort || 1812;
    const acctPort = Number(req.body?.acctPort) || cfg.acctPort || 1813;
    const coaPort = Number(req.body?.coaPort) || cfg.coaPort || 3799;
    const enablePppAaa = req.body?.enablePppAaa !== false;
    const enableHotspotRadius = Boolean(req.body?.enableHotspotRadius);

    if (req.body?.autoRegisterNas) {
      const nextNas = [...cfg.nasClients];
      const existingIdx = nextNas.findIndex(
        (n) =>
          n.id === matchedNas?.id ||
          n.ipAddress.trim() === parsed.conn.host.trim()
      );
      const nasEntry: RadiusNasClient = {
        id: existingIdx >= 0 ? nextNas[existingIdx].id : `nas_${Date.now()}`,
        name:
          (typeof req.body?.routerName === 'string' && req.body.routerName.trim()) ||
          matchedNas?.name ||
          `MikroTik ${parsed.conn.host}`,
        ipAddress: parsed.conn.host.trim(),
        secret,
        vendor: 'mikrotik',
        mikrotikRouterId: parsed.conn.routerId,
        coaEnabled: true,
        coaPort,
        notes: 'Ditambahkan otomatis saat Push Konfigurasi RADIUS ke MikroTik',
      };
      if (existingIdx >= 0) {
        nextNas[existingIdx] = nasEntry;
      } else {
        nextNas.push(nasEntry);
      }
      writeRadiusConfig({ nasClients: nextNas });
    }

    try {
      const pushRes = await pushMikrotikRadiusConfig(parsed.conn, {
        serverAddress,
        authPort,
        acctPort,
        coaPort,
        secret,
        enablePppAaa,
        enableHotspotRadius,
      });
      res.json({
        ...pushRes,
        config: getPublicRadiusConfig(),
      });
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal mengirim konfigurasi RADIUS ke MikroTik.',
      });
    }
  });

  // --- System Version & GitHub App Update API ---
  app.get('/api/system/version', async (_req, res) => {
    let appName = 'IQO MEDIA';
    let version = '1.0.1';
    try {
      const pkgRaw = fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8');
      const pkg = JSON.parse(pkgRaw) as { name?: string; version?: string };
      appName =
        !pkg.name || pkg.name === 'iqomedia-ops' || pkg.name === 'nusanet-ops'
          ? 'IQO MEDIA'
          : pkg.name;
      version = pkg.version || version;
    } catch {
      // fallback to defaults
    }

    const gitDir = path.resolve(process.cwd(), '.git');
    const gitInitialized = fs.existsSync(gitDir);
    let commitHash: string | null = null;
    let branch: string | null = null;
    let lastCommitMessage: string | null = null;
    let lastCommitDate: string | null = null;

    if (gitInitialized) {
      try {
        const [shaOut, branchOut, logOut] = await Promise.all([
          execFileAsync('git', ['rev-parse', '--short', 'HEAD'], { cwd: process.cwd(), timeout: 5000 }),
          execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: process.cwd(), timeout: 5000 }),
          execFileAsync('git', ['log', '-1', '--format=%s|%ci'], { cwd: process.cwd(), timeout: 5000 }),
        ]);
        commitHash = shaOut.stdout.trim() || null;
        branch = branchOut.stdout.trim() || null;
        const [msg, dt] = logOut.stdout.trim().split('|');
        lastCommitMessage = msg || null;
        lastCommitDate = dt || null;
      } catch {
        // git metadata unavailable
      }
    } else {
      const saved = readSavedUpdateState();
      if (saved) {
        commitHash = saved.commitHash;
        branch = saved.branch;
        lastCommitMessage = saved.lastCommitMessage || null;
        lastCommitDate = saved.lastCommitDate || null;
      }
    }

    res.json({
      ok: true,
      appName,
      version,
      nodeVersion: process.version,
      port: PORT,
      environment: process.env.NODE_ENV || 'development',
      gitInitialized,
      updateMode: gitInitialized ? 'git' : 'tarball',
      defaultRepo: DEFAULT_GITHUB_REPO,
      commitHash,
      branch,
      lastCommitMessage,
      lastCommitDate,
    });
  });

  app.get('/api/system/aapanel-info', (_req, res) => {
    let firebaseProjectId = '';
    let firebaseAuthDomain = '';
    try {
      const fbRaw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
      const fbJson = JSON.parse(fbRaw) as { projectId?: string; authDomain?: string };
      firebaseProjectId = fbJson.projectId || '';
      firebaseAuthDomain = fbJson.authDomain || '';
    } catch {
      // optional config
    }

    const distReady = fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));
    const envFileExists = fs.existsSync(path.resolve(process.cwd(), '.env'));
    const waSessionExists = fs.existsSync(AUTH_DIR);
    const mapsKeyConfigured = Boolean(readRuntimeMapsKey());

    res.json({
      ok: true,
      port: PORT,
      environment: process.env.NODE_ENV || 'development',
      nodeVersion: process.version,
      appDir: process.cwd(),
      distReady,
      envFileExists,
      waSessionExists,
      mapsKeyConfigured,
      firebaseProjectId,
      firebaseAuthDomain,
    });
  });

  app.get('/api/system/maps-config', (_req, res) => {
    const key = readRuntimeMapsKey();
    res.json({
      ok: true,
      configured: Boolean(key),
      apiKey: key,
    });
  });

  app.post('/api/system/maps-config', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({
          ok: false,
          error: 'Masuk sebagai Admin untuk mengubah Google Maps API Key.',
        });
        return;
      }
    }

    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    if (apiKey.length > 160 || /\s/.test(apiKey)) {
      res.status(400).json({ ok: false, error: 'Format Google Maps API Key tidak valid.' });
      return;
    }

    try {
      saveRuntimeMapsKey(apiKey);
      res.json({ ok: true, configured: Boolean(apiKey), apiKey });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi Maps.',
      });
    }
  });

  app.post('/api/system/github/check', async (req, res) => {
    const repo = normalizeGithubRepoSlug(req.body?.repo) || DEFAULT_GITHUB_REPO;
    let branch =
      typeof req.body?.branch === 'string' ? req.body.branch.trim() || DEFAULT_GITHUB_BRANCH : DEFAULT_GITHUB_BRANCH;

    if (!GITHUB_REPO_RE.test(repo)) {
      res.status(400).json({
        ok: false,
        error: 'Format repositori harus owner/nama-repo (contoh: achmadkosyiem-byte/billing_internet).',
      });
      return;
    }

    if (!GITHUB_BRANCH_RE.test(branch) || branch.includes('..') || branch.startsWith('-')) {
      res.status(400).json({ ok: false, error: 'Nama branch tidak valid.' });
      return;
    }

    try {
      let commitsResp = await fetch(
        `https://api.github.com/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=5`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'IQO-MEDIA-Updater',
          },
          signal: AbortSignal.timeout(8000),
        }
      );

      if (commitsResp.status === 404 || commitsResp.status === 422) {
        const { defaultBranch } = await resolveGithubBranchForRepo(repo, branch);
        if (defaultBranch && defaultBranch !== branch) {
          branch = defaultBranch;
          commitsResp = await fetch(
            `https://api.github.com/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=5`,
            {
              headers: {
                Accept: 'application/vnd.github+json',
                'User-Agent': 'IQO-MEDIA-Updater',
              },
              signal: AbortSignal.timeout(8000),
            }
          );
        }
      }

      if (!commitsResp.ok) {
        const errText =
          commitsResp.status === 404
            ? `Repositori "${repo}" atau branch "${branch}" tidak ditemukan (pastikan repo publik dan sudah memiliki commit).`
            : `GitHub API merespons HTTP ${commitsResp.status}.`;
        res.status(commitsResp.status === 404 ? 404 : 422).json({ ok: false, error: errText });
        return;
      }

      const commitsData = (await commitsResp.json()) as Array<{
        sha: string;
        html_url: string;
        commit: { message: string; author?: { name?: string; date?: string } };
      }>;

      const recentCommits = commitsData.slice(0, 5).map((c) => ({
        sha: c.sha,
        shortSha: c.sha.slice(0, 7),
        message: (c.commit?.message || '').split('\n')[0].slice(0, 140),
        author: c.commit?.author?.name || 'Kontributor',
        date: c.commit?.author?.date || '',
        htmlUrl: c.html_url,
      }));

      let latestRelease: { tagName: string; name: string; publishedAt: string; htmlUrl: string } | null = null;
      const relResp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'IQO-MEDIA-Updater',
        },
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);

      if (relResp && relResp.ok) {
        const relJson = (await relResp.json()) as {
          tag_name?: string;
          name?: string;
          published_at?: string;
          html_url?: string;
        };
        if (relJson.tag_name) {
          latestRelease = {
            tagName: relJson.tag_name,
            name: relJson.name || relJson.tag_name,
            publishedAt: relJson.published_at || '',
            htmlUrl: relJson.html_url || '',
          };
        }
      }

      res.json({
        ok: true,
        repo,
        branch,
        latestCommit: recentCommits[0] || null,
        recentCommits,
        latestRelease,
      });
    } catch (err) {
      res.status(422).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menghubungi GitHub API.',
      });
    }
  });

  app.post('/api/system/github/update', async (req, res) => {
    const existingCfg = readSavedDbConfig();
    if (existingCfg) {
      const authorized = await isAdminAuthorized(req);
      if (!authorized) {
        res.status(401).json({
          ok: false,
          error: 'Masuk sebagai Admin terlebih dahulu untuk menjalankan update aplikasi.',
        });
        return;
      }
    }

    const repo = normalizeGithubRepoSlug(req.body?.repo) || DEFAULT_GITHUB_REPO;
    const branch =
      typeof req.body?.branch === 'string' ? req.body.branch.trim() || DEFAULT_GITHUB_BRANCH : DEFAULT_GITHUB_BRANCH;

    if (!GITHUB_REPO_RE.test(repo)) {
      res.status(400).json({ ok: false, error: 'Format repositori harus owner/nama-repo.' });
      return;
    }

    if (!GITHUB_BRANCH_RE.test(branch) || branch.includes('..') || branch.startsWith('-')) {
      res.status(400).json({ ok: false, error: 'Nama branch tidak valid.' });
      return;
    }

    const gitDir = path.resolve(process.cwd(), '.git');
    if (!fs.existsSync(gitDir)) {
      try {
        const syncRes = await syncRepoFromGithubTarball({
          repo,
          branch,
          isProduction: IS_PRODUCTION,
        });
        const statusSummary =
          syncRes.updatedFilesCount > 0
            ? `${syncRes.updatedFilesCount} file diperbarui ke commit ${syncRes.commitHash} (${syncRes.branch}).`
            : `Semua file sudah sama dengan commit terbaru ${syncRes.commitHash} (${syncRes.branch}).`;
        const extraHint = syncRes.backendChanged && IS_PRODUCTION
          ? ' Terdapat pembaruan backend: klik Muat Ulang Halaman dan Restart Node Project di aaPanel.'
          : syncRes.rebuilt
          ? ' Build produksi selesai. Klik Muat Ulang Halaman untuk melihat tampilan terbaru.'
          : ' Klik Muat Ulang Halaman jika perubahan belum terlihat.';

        res.json({
          ok: true,
          gitInitialized: false,
          mode: 'tarball',
          repo: syncRes.repo,
          branch: syncRes.branch,
          commitHash: syncRes.commitHash,
          updatedFilesCount: syncRes.updatedFilesCount,
          rebuilt: syncRes.rebuilt,
          depsInstalled: syncRes.depsInstalled,
          backendChanged: syncRes.backendChanged,
          message: `${statusSummary}${extraHint}`,
        });
      } catch (err) {
        res.status(422).json({
          ok: false,
          gitInitialized: false,
          mode: 'tarball',
          archiveUrl: `https://github.com/${repo}/archive/refs/heads/${branch}.zip`,
          error:
            err instanceof Error
              ? err.message
              : 'Gagal mengunduh dan menerapkan pembaruan langsung dari GitHub.',
        });
      }
      return;
    }

    try {
      const repoUrl = `https://github.com/${repo}.git`;
      const pullOut = await execFileAsync('git', ['pull', '--ff-only', repoUrl, branch], {
        cwd: process.cwd(),
        timeout: 25000,
      });
      const pullOutput = pullOut.stdout.trim() || 'Aplikasi sudah berada pada versi terbaru.';
      let rebuilt = false;
      if (!pullOutput.toLowerCase().includes('already up to date')) {
        if (pullOutput.includes('package.json')) {
          await execFileAsync('npm', ['install', '--include=dev', '--no-audit', '--no-fund'], {
            cwd: process.cwd(),
            timeout: 120000,
          }).catch(() => null);
        }
        if (IS_PRODUCTION) {
          await execFileAsync('npm', ['run', 'build'], {
            cwd: process.cwd(),
            timeout: 120000,
          });
          rebuilt = true;
        }
      }
      const [shaOut, msgOut] = await Promise.all([
        execFileAsync('git', ['rev-parse', '--short', 'HEAD'], { cwd: process.cwd(), timeout: 5000 }),
        execFileAsync('git', ['log', '-1', '--format=%s|%ci'], { cwd: process.cwd(), timeout: 5000 }),
      ]);
      const commitHash = shaOut.stdout.trim();
      const [commitMsg, commitDt] = msgOut.stdout.trim().split('|');
      saveUpdateState({
        repo,
        branch,
        commitHash,
        lastCommitMessage: commitMsg || '',
        lastCommitDate: commitDt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        mode: 'git',
      });
      res.json({
        ok: true,
        gitInitialized: true,
        mode: 'git',
        repo,
        branch,
        rebuilt,
        commitHash,
        output: pullOutput,
        message: rebuilt
          ? 'Sinkronisasi GitHub dan build produksi selesai. Klik Muat Ulang Halaman atau Restart Node Project di aaPanel bila ada pembaruan backend.'
          : 'Sinkronisasi GitHub selesai. Klik Muat Ulang Halaman untuk memuat pembaruan.',
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        gitInitialized: true,
        mode: 'git',
        error: err instanceof Error ? err.message : 'Gagal menjalankan git pull --ff-only.',
      });
    }
  });

  // Pastikan semua route /api/* yang tidak dikenali selalu membalas JSON (bukan HTML <!DOCTYPE>)
  app.all('/api/*', (req, res) => {
    res.status(404).json({
      ok: false,
      error: `Endpoint API ${req.method} ${req.path} tidak ditemukan di server. Pastikan backend sudah diperbarui dan direstart.`,
    });
  });

  // --- Vite / Static Assets ---
  let autoBuildInProgress = false;
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    try {
      if (!fs.existsSync(AUTH_DIR)) {
        fs.mkdirSync(AUTH_DIR, { recursive: true });
      }
    } catch (err) {
      console.warn('Peringatan membuat folder .wa_auth_session:', err instanceof Error ? err.message : err);
    }

    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtml)) {
      autoBuildInProgress = true;
      console.log('dist/index.html belum ada — menjalankan build Vite di latar belakang agar port langsung siap...');
      void (async () => {
        try {
          const { build } = await import('vite');
          await build({ root: process.cwd() });
          console.log('Build produksi Vite otomatis selesai.');
        } catch (err) {
          console.error('Gagal melakukan Vite auto-build:', err);
        } finally {
          autoBuildInProgress = false;
        }
      })();
    }

    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      if (!fs.existsSync(indexHtml)) {
        if (autoBuildInProgress) {
          res
            .status(503)
            .setHeader('Retry-After', '3')
            .send(
              '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>Menyiapkan IQO MEDIA...</title></head><body style="font-family:sans-serif;padding:40px;text-align:center"><h2>Menyiapkan Build Produksi IQO MEDIA...</h2><p>Halaman akan dimuat ulang otomatis dalam beberapa detik.</p></body></html>'
            );
          return;
        }
        res.status(503).send('Build produksi belum tersedia. Jalankan "npm run build" lalu restart Node Project.');
        return;
      }
      res.sendFile(indexHtml);
    });
  }

  const httpModule = await import('http');
  const startListening = async () => {
    const maxAttempts = 10;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const candidate = httpModule.createServer(app);
      try {
        await new Promise<void>((resolve, reject) => {
          const onError = (err: NodeJS.ErrnoException) => {
            candidate.off('listening', onListening);
            try {
              candidate.close();
            } catch {
              // ignore
            }
            reject(err);
          };
          const onListening = () => {
            candidate.off('error', onError);
            resolve();
          };
          candidate.once('error', onError);
          candidate.once('listening', onListening);
          candidate.listen(PORT, '0.0.0.0');
        });
        console.log(`IQO MEDIA server listening on http://0.0.0.0:${PORT} (${process.env.NODE_ENV || 'development'})`);
        return candidate;
      } catch (err) {
        const nodeErr = err as NodeJS.ErrnoException;
        if (nodeErr.code === 'EADDRINUSE' && attempt < maxAttempts) {
          console.warn(
            `Port ${PORT} masih digunakan proses lama (percobaan ${attempt}/${maxAttempts}), menunggu 800ms untuk restart...`
          );
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        throw err;
      }
    }
    throw new Error(`Port ${PORT} masih sibuk setelah ${maxAttempts} percobaan.`);
  };

  interface WsClientMeta {
    role: 'admin' | 'pelanggan' | 'public';
    customerId?: string;
    clientId?: string;
    isAlive: boolean;
  }

  const wsClients = new Map<WebSocket, WsClientMeta>();
  const wss = new WebSocketServer({ noServer: true });

  const resolveWsScope = async (
    token: string | null | undefined,
    scopeHint?: string | null
  ): Promise<{ role: 'admin' | 'pelanggan' | 'public'; customerId?: string }> => {
    const cleanToken = typeof token === 'string' ? token.trim() : '';
    if (cleanToken) {
      const payload = verifyAuthToken(cleanToken);
      if (payload?.role === 'admin') {
        return { role: 'admin' };
      }
      if (payload?.role === 'pelanggan' && payload.customerId) {
        return { role: 'pelanggan', customerId: payload.customerId };
      }
      const isFbAdmin = await verifyFirebaseAdminIdToken(cleanToken);
      if (isFbAdmin) {
        return { role: 'admin' };
      }
    }
    const dbCfg = readSavedDbConfig();
    if (!dbCfg && scopeHint === 'admin') {
      return { role: 'admin' };
    }
    return { role: 'public' };
  };

  realtimeBroadcaster = (
    event: string,
    payload: Record<string, unknown>,
    targetScope: 'all' | 'admin' | 'authenticated' = 'all'
  ) => {
    const frame = JSON.stringify({
      event,
      ...payload,
      serverTime: new Date().toISOString(),
    });
    for (const [socket, meta] of wsClients.entries()) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      if (targetScope === 'admin' && meta.role !== 'admin') continue;
      if (targetScope === 'authenticated' && meta.role === 'public') continue;
      try {
        socket.send(frame);
      } catch {
        // ignore closed socket error
      }
    }
  };

  const emitRealtimeEventDb = (
    clientIdHeader: string | undefined,
    kind: string,
    updatedAt = new Date().toISOString()
  ) => {
    realtimeBroadcaster(
      'db:updated',
      {
        kind,
        updatedAt,
        clientId: clientIdHeader ? clientIdHeader.trim() : null,
      },
      'all'
    );
  };

  let radiusPushTimer: NodeJS.Timeout | null = null;
  let lastRadiusReason = 'update';
  const unsubRadiusEvents = onRadiusChange((reason) => {
    lastRadiusReason = reason;
    if (radiusPushTimer) return;
    radiusPushTimer = setTimeout(() => {
      radiusPushTimer = null;
      realtimeBroadcaster(
        'radius:update',
        {
          reason: lastRadiusReason,
          config: getPublicRadiusConfig(),
          ...getPublicRadiusLogsAndSessions(),
        },
        'admin'
      );
    }, 100);
  });

  const sendAdminSnapshots = (socket: WebSocket) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    const nowIso = new Date().toISOString();
    try {
      socket.send(JSON.stringify({ event: 'wa:status', waState, serverTime: nowIso }));
      socket.send(JSON.stringify({ event: 'wa:queue', ...getWaAntiSpamPublicState(), serverTime: nowIso }));
      socket.send(
        JSON.stringify({
          event: 'radius:update',
          reason: 'snapshot',
          config: getPublicRadiusConfig(),
          ...getPublicRadiusLogsAndSessions(),
          serverTime: nowIso,
        })
      );
    } catch {
      // ignore send errors
    }
  };

  wss.on('connection', (socket: WebSocket, initialMeta: WsClientMeta) => {
    wsClients.set(socket, initialMeta);
    try {
      socket.send(
        JSON.stringify({
          event: 'realtime:welcome',
          scope: initialMeta.role,
          serverTime: new Date().toISOString(),
        })
      );
    } catch {
      // ignore
    }
    if (initialMeta.role === 'admin') {
      sendAdminSnapshots(socket);
    }

    socket.on('pong', () => {
      const meta = wsClients.get(socket);
      if (meta) meta.isAlive = true;
    });

    socket.on('message', async (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString()) as {
          type?: string;
          token?: string | null;
          scope?: string | null;
          clientId?: string | null;
        };
        if (msg.type === 'ping') {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ event: 'pong', serverTime: new Date().toISOString() }));
          }
          return;
        }
        if (msg.type === 'auth') {
          const resolved = await resolveWsScope(msg.token, msg.scope);
          const prev = wsClients.get(socket);
          const nextMeta: WsClientMeta = {
            role: resolved.role,
            customerId: resolved.customerId,
            clientId: typeof msg.clientId === 'string' ? msg.clientId : prev?.clientId,
            isAlive: true,
          };
          wsClients.set(socket, nextMeta);
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(
              JSON.stringify({
                event: 'realtime:auth',
                scope: nextMeta.role,
                serverTime: new Date().toISOString(),
              })
            );
          }
          if (nextMeta.role === 'admin') {
            sendAdminSnapshots(socket);
          }
        }
      } catch {
        // ignore malformed frames
      }
    });

    socket.on('close', () => {
      wsClients.delete(socket);
    });
    socket.on('error', () => {
      wsClients.delete(socket);
    });
  });

  const wsHeartbeatTimer = setInterval(() => {
    for (const [socket, meta] of wsClients.entries()) {
      if (!meta.isAlive) {
        wsClients.delete(socket);
        try {
          socket.terminate();
        } catch {
          // ignore
        }
        continue;
      }
      meta.isAlive = false;
      try {
        socket.ping();
      } catch {
        // ignore
      }
    }
  }, 30000);

  const httpServer = await startListening();
  void initRadiusServerOnBoot();
  if (fs.existsSync(path.join(AUTH_DIR, 'creds.json'))) {
    void startWaSocket();
  }

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/ws/realtime') {
        return;
      }
      const tokenParam = url.searchParams.get('token');
      const scopeParam = url.searchParams.get('scope');
      const clientIdParam = url.searchParams.get('clientId') || undefined;
      void resolveWsScope(tokenParam, scopeParam).then((resolved) => {
        if (socket.destroyed) return;
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, {
            role: resolved.role,
            customerId: resolved.customerId,
            clientId: clientIdParam,
            isAlive: true,
          });
        });
      });
    } catch {
      if (!socket.destroyed) socket.destroy();
    }
  });

  httpServer.on('error', (err) => {
    console.error('HTTP Server error:', err);
  });

  let shuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down IQO MEDIA gracefully...`);
    clearInterval(wsHeartbeatTimer);
    if (radiusPushTimer) clearTimeout(radiusPushTimer);
    if (waQueueTimer) clearTimeout(waQueueTimer);
    while (waSendQueue.length > 0) {
      const pending = waSendQueue.shift();
      pending?.resolve?.({
        ok: false,
        statusCode: 503,
        error: 'Server sedang restart.',
        recipient: pending.digits,
      });
    }
    unsubRadiusEvents();
    realtimeBroadcaster = () => {};
    for (const socket of wsClients.keys()) {
      try {
        socket.close(1001, 'Server shutting down');
      } catch {
        // ignore
      }
    }
    wsClients.clear();
    try {
      wss.close();
    } catch {
      // ignore
    }
    void stopRadiusServer();
    if (waSocket) {
      try {
        waSocket.end(undefined);
      } catch {
        // ignore close errors
      }
      waSocket = null;
    }
    try {
      httpServer.closeIdleConnections?.();
      httpServer.closeAllConnections?.();
    } catch {
      // ignore if unsupported
    }
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => {
      process.exit(0);
    }, 1500).unref();
  };

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception in IQO MEDIA server:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection in IQO MEDIA server:', reason);
});

createServer().catch((err) => {
  console.error('Fatal error saat memulai server IQO MEDIA:', err);
  process.exit(1);
});
