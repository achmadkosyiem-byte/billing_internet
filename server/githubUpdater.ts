import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import zlib from 'zlib';

const execFileAsync = promisify(execFile);

export const DEFAULT_GITHUB_REPO = 'achmadkosyiem-byte/billing_internet';
export const DEFAULT_GITHUB_BRANCH = 'main';
export const UPDATE_STATE_PATH = path.resolve(process.cwd(), '.nusanet-update.json');

export interface SavedUpdateState {
  repo: string;
  branch: string;
  commitHash: string;
  lastCommitMessage: string;
  lastCommitDate: string;
  updatedAt: string;
  mode: 'git' | 'tarball';
}

export interface ResolvedBranchResult {
  branch: string;
  defaultBranch: string;
}

const PROTECTED_EXACT_FILES = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  '.nusanet-db.json',
  '.nusanet-maps.json',
  '.nusanet-update.json',
  '.nusanet-mikrotik-creds.json',
  '.nusanet-genieacs.json',
  '.nusanet-session.json',
  '.nusanet-radius.json',
  '.iqomedia-db.json',
  '.iqomedia-maps.json',
  '.iqomedia-update.json',
  '.iqomedia-mikrotik-creds.json',
  '.iqomedia-genieacs.json',
  '.iqomedia-session.json',
  '.iqomedia-radius.json',
]);

const PROTECTED_DIR_PREFIXES = [
  '.git/',
  '.wa_auth_session/',
  'node_modules/',
  'dist/',
  '.aistudio/',
  '.gmp_cache/',
];

const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024; // 50 MB safety cap

export function readSavedUpdateState(): SavedUpdateState | null {
  try {
    if (!fs.existsSync(UPDATE_STATE_PATH)) return null;
    const raw = fs.readFileSync(UPDATE_STATE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SavedUpdateState>;
    if (!parsed.commitHash) return null;
    return {
      repo: parsed.repo || DEFAULT_GITHUB_REPO,
      branch: parsed.branch || DEFAULT_GITHUB_BRANCH,
      commitHash: parsed.commitHash,
      lastCommitMessage: parsed.lastCommitMessage || '',
      lastCommitDate: parsed.lastCommitDate || '',
      updatedAt: parsed.updatedAt || '',
      mode: parsed.mode === 'git' ? 'git' : 'tarball',
    };
  } catch {
    return null;
  }
}

export function saveUpdateState(state: SavedUpdateState): void {
  fs.writeFileSync(UPDATE_STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
}

function readNullTerminatedAscii(buf: Buffer, start: number, end: number): string {
  const slice = buf.subarray(start, end);
  const zeroIdx = slice.indexOf(0);
  return (zeroIdx === -1 ? slice : slice.subarray(0, zeroIdx)).toString('utf8');
}

function parseTarSize(buf: Buffer, start: number, end: number): number {
  const slice = buf.subarray(start, end);
  if (slice.length > 0 && (slice[0] & 0x80) !== 0) {
    let val = 0;
    for (let i = 1; i < slice.length; i += 1) {
      val = val * 256 + slice[i];
    }
    return val;
  }
  const str = slice
    .toString('ascii')
    .replace(/\0/g, '')
    .trim();
  if (!str) return 0;
  const parsed = parseInt(str, 8);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function parsePaxRecords(payload: Buffer): Record<string, string> {
  const result: Record<string, string> = {};
  const text = payload.toString('utf8');
  let offset = 0;
  while (offset < text.length) {
    const spaceIdx = text.indexOf(' ', offset);
    if (spaceIdx === -1) break;
    const lenStr = text.slice(offset, spaceIdx);
    const recLen = parseInt(lenStr, 10);
    if (!Number.isFinite(recLen) || recLen <= 0) break;
    const record = text.slice(spaceIdx + 1, offset + recLen);
    const eqIdx = record.indexOf('=');
    if (eqIdx !== -1) {
      const key = record.slice(0, eqIdx);
      const value = record.slice(eqIdx + 1).replace(/\n$/, '');
      result[key] = value;
    }
    offset += recLen;
  }
  return result;
}

interface TarEntry {
  rawPath: string;
  isDir: boolean;
  content: Buffer;
}

function parseTarBuffer(tarBuf: Buffer): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let nextPaxPath: string | null = null;
  let nextGnuLongName: string | null = null;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    offset += 512;

    const isZeroBlock = header.every((b) => b === 0);
    if (isZeroBlock) {
      break;
    }

    const name = readNullTerminatedAscii(header, 0, 100);
    const size = parseTarSize(header, 124, 136);
    const typeChar = header[156] === 0 ? '0' : String.fromCharCode(header[156]);
    const prefix = readNullTerminatedAscii(header, 345, 500);

    const paddedSize = Math.ceil(size / 512) * 512;
    if (offset + size > tarBuf.length) {
      throw new Error('Arsip tarball GitHub korup atau terpotong.');
    }
    const payload = tarBuf.subarray(offset, offset + size);
    offset += Math.min(paddedSize, tarBuf.length - offset);

    if (typeChar === 'g') {
      continue;
    }
    if (typeChar === 'x') {
      const pax = parsePaxRecords(payload);
      if (pax.path) {
        nextPaxPath = pax.path;
      }
      continue;
    }
    if (typeChar === 'L') {
      nextGnuLongName = payload.toString('utf8').replace(/\0+$/, '');
      continue;
    }

    const fullPath = nextPaxPath || nextGnuLongName || (prefix ? `${prefix}/${name}` : name);
    nextPaxPath = null;
    nextGnuLongName = null;

    if (typeChar === '5') {
      entries.push({ rawPath: fullPath, isDir: true, content: Buffer.alloc(0) });
    } else if (typeChar === '0') {
      entries.push({ rawPath: fullPath, isDir: false, content: Buffer.from(payload) });
    }
    // Ignore symlinks ('1', '2') and special device entries for security
  }

  return entries;
}

function sanitizeArchiveRelativePath(rawPath: string, rootDir: string): string | null {
  const normalizedSlashes = rawPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
  const parts = normalizedSlashes.split('/').filter(Boolean);
  // GitHub tarball puts all repo files under a top-level folder like owner-repo-sha/...
  if (parts.length < 2) return null;
  const relParts = parts.slice(1);
  if (relParts.some((seg) => seg === '..' || seg === '.' || seg.includes('\0') || seg.includes(':'))) {
    return null;
  }

  const relPosix = relParts.join('/');
  if (!relPosix) return null;

  if (
    PROTECTED_EXACT_FILES.has(relPosix) ||
    /^\.(nusanet|iqomedia)-[^/]+\.json$/.test(relPosix)
  )
    return null;
  if (PROTECTED_DIR_PREFIXES.some((prefix) => relPosix.startsWith(prefix) || `${relPosix}/` === prefix)) {
    return null;
  }
  if (relPosix === 'firebase-applet-config.json' && fs.existsSync(path.join(rootDir, 'firebase-applet-config.json'))) {
    return null;
  }

  const resolved = path.resolve(rootDir, ...relParts);
  const rootWithSep = rootDir.endsWith(path.sep) ? rootDir : `${rootDir}${path.sep}`;
  if (!resolved.startsWith(rootWithSep)) {
    return null;
  }

  return relPosix;
}

function readPackageDepsSignature(rootDir: string): string {
  try {
    const pkgPath = path.join(rootDir, 'package.json');
    if (!fs.existsSync(pkgPath)) return '';
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return JSON.stringify({
      dependencies: parsed.dependencies || {},
      devDependencies: parsed.devDependencies || {},
    });
  } catch {
    return '';
  }
}

export async function resolveGithubBranchForRepo(
  repo: string,
  requestedBranch: string
): Promise<ResolvedBranchResult> {
  const cleanBranch = requestedBranch.trim() || DEFAULT_GITHUB_BRANCH;
  const metaResp = await fetch(`https://api.github.com/repos/${repo}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'IQO-MEDIA-Updater',
    },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);

  let defaultBranch = DEFAULT_GITHUB_BRANCH;
  if (metaResp && metaResp.ok) {
    const metaJson = (await metaResp.json()) as { default_branch?: string };
    if (metaJson.default_branch) {
      defaultBranch = metaJson.default_branch;
    }
  }

  return {
    branch: cleanBranch,
    defaultBranch,
  };
}

export async function syncRepoFromGithubTarball(options: {
  repo: string;
  branch: string;
  isProduction: boolean;
}): Promise<{
  repo: string;
  branch: string;
  commitHash: string;
  lastCommitMessage: string;
  lastCommitDate: string;
  updatedFilesCount: number;
  depsInstalled: boolean;
  rebuilt: boolean;
  backendChanged: boolean;
}> {
  const { repo, isProduction } = options;
  let activeBranch = options.branch.trim() || DEFAULT_GITHUB_BRANCH;

  // 1. Fetch latest commit metadata (auto-fallback to repo default branch if requested branch 404s)
  let commitResp = await fetch(
    `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(activeBranch)}`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'IQO-MEDIA-Updater',
      },
      signal: AbortSignal.timeout(10000),
    }
  );

  if (commitResp.status === 404 || commitResp.status === 422) {
    const { defaultBranch } = await resolveGithubBranchForRepo(repo, activeBranch);
    if (defaultBranch && defaultBranch !== activeBranch) {
      activeBranch = defaultBranch;
      commitResp = await fetch(
        `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(activeBranch)}`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'IQO-MEDIA-Updater',
          },
          signal: AbortSignal.timeout(10000),
        }
      );
    }
  }

  if (!commitResp.ok) {
    if (commitResp.status === 404) {
      throw new Error(
        `Repositori "${repo}" atau branch "${activeBranch}" tidak ditemukan. Pastikan repositori sudah di-push dan berstatus Publik.`
      );
    }
    throw new Error(`Gagal memeriksa commit GitHub (HTTP ${commitResp.status}).`);
  }

  const commitJson = (await commitResp.json()) as {
    sha?: string;
    commit?: { message?: string; author?: { date?: string } };
  };
  const commitHash = (commitJson.sha || '').slice(0, 7) || 'latest';
  const lastCommitMessage = (commitJson.commit?.message || '').split('\n')[0].slice(0, 140);
  const lastCommitDate = commitJson.commit?.author?.date || new Date().toISOString();

  // 2. Download public tarball archive
  const archiveUrls = [
    `https://codeload.github.com/${repo}/tar.gz/refs/heads/${encodeURIComponent(activeBranch)}`,
    `https://api.github.com/repos/${repo}/tarball/${encodeURIComponent(activeBranch)}`,
  ];

  let gzipBuffer: Buffer | null = null;
  let lastStatus = 0;

  for (const url of archiveUrls) {
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'IQO-MEDIA-Updater',
      },
      signal: AbortSignal.timeout(45000),
    }).catch(() => null);

    if (resp && resp.ok) {
      const contentLen = Number(resp.headers.get('content-length') || '0');
      if (contentLen > MAX_ARCHIVE_BYTES) {
        throw new Error('Ukuran arsip repositori melebihi batas aman 50 MB.');
      }
      const arrBuf = await resp.arrayBuffer();
      if (arrBuf.byteLength > MAX_ARCHIVE_BYTES) {
        throw new Error('Ukuran arsip repositori melebihi batas aman 50 MB.');
      }
      gzipBuffer = Buffer.from(arrBuf);
      break;
    }
    if (resp) lastStatus = resp.status;
  }

  if (!gzipBuffer) {
    throw new Error(
      `Gagal mengunduh arsip update dari GitHub (${lastStatus ? `HTTP ${lastStatus}` : 'jaringan terputus'}).`
    );
  }

  // 3. Decompress & parse safely in memory
  const tarBuffer = zlib.gunzipSync(gzipBuffer);
  const entries = parseTarBuffer(tarBuffer);

  const rootDir = process.cwd();
  const prevDepsSig = readPackageDepsSignature(rootDir);
  let updatedFilesCount = 0;
  let backendChanged = false;

  for (const entry of entries) {
    const relPosix = sanitizeArchiveRelativePath(entry.rawPath, rootDir);
    if (!relPosix) continue;

    const absTarget = path.resolve(rootDir, ...relPosix.split('/'));
    if (entry.isDir) {
      fs.mkdirSync(absTarget, { recursive: true });
      continue;
    }

    fs.mkdirSync(path.dirname(absTarget), { recursive: true });

    let isIdentical = false;
    if (fs.existsSync(absTarget)) {
      try {
        const existing = fs.readFileSync(absTarget);
        if (existing.equals(entry.content)) {
          isIdentical = true;
        }
      } catch {
        // overwrite if unreadable
      }
    }

    if (!isIdentical) {
      fs.writeFileSync(absTarget, entry.content);
      updatedFilesCount += 1;
      if (
        relPosix === 'server.ts' ||
        relPosix.startsWith('server/') ||
        relPosix === 'package.json'
      ) {
        backendChanged = true;
      }
    }
  }

  // 4. Install dependencies if package.json dependencies changed
  let depsInstalled = false;
  const nextDepsSig = readPackageDepsSignature(rootDir);
  if (nextDepsSig && nextDepsSig !== prevDepsSig) {
    try {
      await execFileAsync('npm', ['install', '--no-audit', '--no-fund'], {
        cwd: rootDir,
        timeout: 120000,
      });
      depsInstalled = true;
    } catch {
      // Do not fail entire update if npm PATH differs under panel process; user can run npm install if needed
    }
  }

  // 5. Rebuild production static assets so browser reload picks up frontend updates immediately
  let rebuilt = false;
  const distExists = fs.existsSync(path.join(rootDir, 'dist', 'index.html'));
  if (isProduction || distExists) {
    try {
      const { build } = await import('vite');
      await build({ root: rootDir });
      rebuilt = true;
    } catch {
      await execFileAsync('npm', ['run', 'build'], {
        cwd: rootDir,
        timeout: 120000,
      });
      rebuilt = true;
    }
  }

  saveUpdateState({
    repo,
    branch: activeBranch,
    commitHash,
    lastCommitMessage,
    lastCommitDate,
    updatedAt: new Date().toISOString(),
    mode: 'tarball',
  });

  return {
    repo,
    branch: activeBranch,
    commitHash,
    lastCommitMessage,
    lastCommitDate,
    updatedFilesCount,
    depsInstalled,
    rebuilt,
    backendChanged,
  };
}
