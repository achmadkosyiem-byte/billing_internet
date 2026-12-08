import 'dotenv/config';
import { Boom } from '@hapi/boom';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';
import { execFile } from 'child_process';
import express from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import pino from 'pino';
import QRCode from 'qrcode';
import { promisify } from 'util';
import { createServer as createViteServer } from 'vite';

const execFileAsync = promisify(execFile);
const GITHUB_REPO_RE = /^[a-zA-Z0-9._-]{1,60}\/[a-zA-Z0-9._-]{1,80}$/;
const GITHUB_BRANCH_RE = /^[a-zA-Z0-9._/-]{1,64}$/;

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const DEFAULT_PORT = IS_PRODUCTION ? 3300 : 3000;
const PORT = Number(process.env.PORT) || DEFAULT_PORT;
const AUTH_DIR = path.resolve(process.cwd(), '.wa_auth_session');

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

function updateWaState(partial: Partial<WaBotState>) {
  waState = {
    ...waState,
    ...partial,
    updatedAt: new Date().toISOString(),
  };
}

function normalizeWaPhone(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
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

async function startWaSocket(): Promise<void> {
  if (waConnecting) return;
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
      browser: ['NusaNet Ops', 'Chrome', '124.0.0'],
      connectTimeoutMs: 25000,
    });

    waSocket = sock;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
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
        const rawId = sock.user?.id || '';
        const phone = rawId.split(':')[0]?.split('@')[0] || null;
        updateWaState({
          status: 'connected',
          qrDataUrl: null,
          phoneNumber: phone,
          pushName: sock.user?.name || 'NusaNet WhatsApp Bot',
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
          waSocket = null;
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          updateWaState({
            status: 'disconnected',
            qrDataUrl: null,
            phoneNumber: null,
            pushName: null,
            lastError: 'Sesi WhatsApp telah keluar (logged out). Scan ulang QR untuk menghubungkan.',
          });
        } else if (waState.status === 'connected') {
          updateWaState({
            status: 'connecting',
            lastError: errMessage,
          });
          setTimeout(() => {
            void startWaSocket();
          }, 2500);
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
  app.use(express.json({ limit: '256kb' }));

  // --- Healthcheck API (aaPanel / Nginx / PM2) ---
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'nusanet-ops',
      port: PORT,
      environment: process.env.NODE_ENV || 'development',
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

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

    if (!phoneRaw || !message || message.length > 1000) {
      res.status(400).json({ ok: false, error: 'Nomor tujuan dan isi pesan wajib diisi (maks. 1000 karakter).' });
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

    const jid = `${digits}@s.whatsapp.net`;
    try {
      await waSocket.sendMessage(jid, { text: message });
      res.json({ ok: true, channel: 'baileys-bot', jid, recipient: digits });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal mengirim pesan melalui WhatsApp Bot.',
      });
    }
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

    if (apiMode === 'rest-api' && (port === 443 || port === 80)) {
      const start = Date.now();
      const protocol = port === 443 ? 'https' : 'http';
      const targetUrl = `${protocol}://${host}:${port}/rest/system/identity`;
      try {
        const headers: Record<string, string> = {};
        if (username) {
          headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
        }
        const resp = await fetch(targetUrl, {
          headers,
          signal: AbortSignal.timeout(4000),
        });
        const latencyMs = Date.now() - start;
        if (resp.ok) {
          const data = (await resp.json().catch(() => null)) as { name?: string } | null;
          res.json({
            ok: true,
            latencyMs,
            identity: data?.name || host,
            message: `Terhubung ke MikroTik REST API (${data?.name || host}) dalam ${latencyMs} ms.`,
          });
          return;
        }
        res.json({
          ok: false,
          latencyMs,
          message: `Router merespons HTTP ${resp.status}. Periksa username, password, atau izin REST API.`,
        });
        return;
      } catch (err) {
        const latencyMs = Date.now() - start;
        res.json({
          ok: false,
          latencyMs,
          message: `Gagal menjangkau REST API ${host}:${port} (${err instanceof Error ? err.message : 'Timeout'}).`,
        });
        return;
      }
    }

    const tcpResult = await testMikrotikTcp(host, port);
    res.json(tcpResult);
  });

  // --- System Version & GitHub App Update API ---
  app.get('/api/system/version', async (_req, res) => {
    let appName = 'NusaNet Ops';
    let version = '1.0.0';
    try {
      const pkgRaw = fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8');
      const pkg = JSON.parse(pkgRaw) as { name?: string; version?: string };
      appName = pkg.name || appName;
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
    }

    res.json({
      ok: true,
      appName,
      version,
      nodeVersion: process.version,
      port: PORT,
      environment: process.env.NODE_ENV || 'development',
      gitInitialized,
      commitHash,
      branch,
      lastCommitMessage,
      lastCommitDate,
    });
  });

  app.post('/api/system/github/check', async (req, res) => {
    const repo = typeof req.body?.repo === 'string' ? req.body.repo.trim() : '';
    const branch = typeof req.body?.branch === 'string' ? req.body.branch.trim() || 'main' : 'main';

    if (!GITHUB_REPO_RE.test(repo)) {
      res.status(400).json({
        ok: false,
        error: 'Format repositori harus owner/nama-repo (contoh: achmadkosyiem/nusanet-ops).',
      });
      return;
    }

    if (!GITHUB_BRANCH_RE.test(branch) || branch.includes('..') || branch.startsWith('-')) {
      res.status(400).json({ ok: false, error: 'Nama branch tidak valid.' });
      return;
    }

    try {
      const commitsUrl = `https://api.github.com/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=5`;
      const commitsResp = await fetch(commitsUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'NusaNet-Ops-Updater',
        },
        signal: AbortSignal.timeout(8000),
      });

      if (!commitsResp.ok) {
        const errText =
          commitsResp.status === 404
            ? `Repositori "${repo}" atau branch "${branch}" tidak ditemukan (pastikan repo publik).`
            : `GitHub API merespons HTTP ${commitsResp.status}.`;
        res.status(commitsResp.status === 404 ? 404 : 502).json({ ok: false, error: errText });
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
          'User-Agent': 'NusaNet-Ops-Updater',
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
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menghubungi GitHub API.',
      });
    }
  });

  app.post('/api/system/github/update', async (req, res) => {
    const repo = typeof req.body?.repo === 'string' ? req.body.repo.trim() : '';
    const branch = typeof req.body?.branch === 'string' ? req.body.branch.trim() || 'main' : 'main';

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
      res.json({
        ok: false,
        gitInitialized: false,
        message: `Workspace saat ini berjalan dalam mode kontainer tanpa folder .git lokal. Gunakan paket rilis dari https://github.com/${repo}/archive/refs/heads/${branch}.zip untuk pembaruan server produksi.`,
        archiveUrl: `https://github.com/${repo}/archive/refs/heads/${branch}.zip`,
      });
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
      if (IS_PRODUCTION && !pullOutput.toLowerCase().includes('already up to date')) {
        await execFileAsync('npm', ['run', 'build'], {
          cwd: process.cwd(),
          timeout: 120000,
        });
        rebuilt = true;
      }
      const shaOut = await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], {
        cwd: process.cwd(),
        timeout: 5000,
      });
      res.json({
        ok: true,
        gitInitialized: true,
        rebuilt,
        commitHash: shaOut.stdout.trim(),
        output: pullOutput,
        message: rebuilt
          ? 'Sinkronisasi GitHub dan build produksi selesai. Restart Node Project di aaPanel jika ada pembaruan backend.'
          : 'Sinkronisasi GitHub selesai. Restart Node Project di aaPanel jika ada pembaruan modul backend.',
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        gitInitialized: true,
        error: err instanceof Error ? err.message : 'Gagal menjalankan git pull --ff-only.',
      });
    }
  });

  // --- Vite / Static Assets ---
  if (!IS_PRODUCTION) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtml)) {
      console.warn('Warning: dist/index.html not found. Run "npm run build" before starting production server.');
    }
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      if (!fs.existsSync(indexHtml)) {
        res.status(503).send('Build produksi belum tersedia. Jalankan "npm run build" lalu restart Node Project.');
        return;
      }
      res.sendFile(indexHtml);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NusaNet Ops server listening on http://0.0.0.0:${PORT} (${process.env.NODE_ENV || 'development'})`);
  });
}

void createServer();
