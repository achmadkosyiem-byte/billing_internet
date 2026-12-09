import React, { useEffect, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  Database,
  DatabaseBackup,
  Download,
  ExternalLink,
  GitBranch,
  GitCommit,
  RefreshCw,
  Save,
  Server,
  Terminal,
  Upload,
} from 'lucide-react';
import { restoreBackupSnapshot, updateSystemSettings } from '../services/firestoreService';
import { getServerAuthToken, type LocalDbState } from '../services/localStoreService';
import type { SystemUpdateConfig } from '../types';
import { DatabaseSetupWizard, type DbStatusSummary } from './DatabaseSetupWizard';

interface BackupUpdateViewProps {
  uid: string;
  systemSettings: SystemUpdateConfig;
  snapshotData: LocalDbState;
  dbStatus?: DbStatusSummary | null;
  onDbStatusChange?: (status: DbStatusSummary) => void;
  firebaseIdToken?: string | null;
}

interface SystemVersionInfo {
  appName: string;
  version: string;
  nodeVersion: string;
  port?: number;
  environment?: string;
  gitInitialized: boolean;
  updateMode?: 'git' | 'tarball';
  defaultRepo?: string;
  commitHash: string | null;
  branch: string | null;
  lastCommitMessage: string | null;
  lastCommitDate: string | null;
}

interface GithubCommitItem {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  date: string;
  htmlUrl: string;
}

interface GithubCheckResult {
  repo: string;
  branch: string;
  latestCommit: GithubCommitItem | null;
  recentCommits: GithubCommitItem[];
  latestRelease: {
    tagName: string;
    name: string;
    publishedAt: string;
    htmlUrl: string;
  } | null;
}

interface AaPanelInfo {
  port: number;
  environment: string;
  nodeVersion: string;
  appDir: string;
  distReady: boolean;
  envFileExists: boolean;
  waSessionExists: boolean;
  mapsKeyConfigured: boolean;
  firebaseProjectId: string;
  firebaseAuthDomain: string;
}

export const BackupUpdateView: React.FC<BackupUpdateViewProps> = ({
  uid,
  systemSettings,
  snapshotData,
  dbStatus,
  onDbStatusChange,
  firebaseIdToken,
}) => {
  const [activeTab, setActiveTab] = useState<'backup' | 'github' | 'aapanel' | 'database'>('backup');

  // Backup / Restore state
  const [restorePreview, setRestorePreview] = useState<{
    fileName: string;
    exportedAt?: string;
    data: Partial<LocalDbState>;
    summary: { label: string; count: number }[];
  } | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<{ ok: boolean; message: string } | null>(
    null
  );
  const [restoring, setRestoring] = useState(false);

  // GitHub Update state
  const DEFAULT_REPO = 'achmadkosyiem-byte/billing_internet';
  const [githubRepo, setGithubRepo] = useState(systemSettings.githubRepo || DEFAULT_REPO);
  const [githubBranch, setGithubBranch] = useState(systemSettings.githubBranch || 'main');
  const [autoCheckUpdate, setAutoCheckUpdate] = useState(systemSettings.autoCheckUpdate);
  const [savingConfig, setSavingConfig] = useState(false);

  const [versionInfo, setVersionInfo] = useState<SystemVersionInfo | null>(null);
  const [checkingGithub, setCheckingGithub] = useState(false);
  const [updatingGithub, setUpdatingGithub] = useState(false);
  const [githubResult, setGithubResult] = useState<GithubCheckResult | null>(null);
  const [githubMessage, setGithubMessage] = useState<{
    ok: boolean;
    message: string;
    archiveUrl?: string;
    canReload?: boolean;
  } | null>(null);

  // aaPanel Wizard state
  const [aaPanelInfo, setAaPanelInfo] = useState<AaPanelInfo | null>(null);
  const [aaDomain, setAaDomain] = useState('isp.domainanda.com');
  const [aaPort, setAaPort] = useState('3300');
  const [aaAppDir, setAaAppDir] = useState('/www/wwwroot/nusanet-ops');
  const [aaMapsKey, setAaMapsKey] = useState('');
  const [aaProcessMode, setAaProcessMode] = useState<'node-project' | 'pm2'>('node-project');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [healthTest, setHealthTest] = useState<{
    loading: boolean;
    ok?: boolean;
    message?: string;
  }>({ loading: false });

  useEffect(() => {
    setGithubRepo(systemSettings.githubRepo || DEFAULT_REPO);
    setGithubBranch(systemSettings.githubBranch || 'main');
    setAutoCheckUpdate(systemSettings.autoCheckUpdate);
  }, [systemSettings]);

  const fetchSystemVersion = async () => {
    try {
      const [verResp, aaResp] = await Promise.all([
        fetch('/api/system/version'),
        fetch('/api/system/aapanel-info'),
      ]);
      if (verResp.ok) {
        const data = (await verResp.json()) as SystemVersionInfo;
        setVersionInfo(data);
      }
      if (aaResp.ok) {
        const info = (await aaResp.json()) as AaPanelInfo;
        setAaPanelInfo(info);
        if (info.appDir && info.appDir.startsWith('/www/')) {
          setAaAppDir(info.appDir);
        }
      }
    } catch {
      // ignore fetch error
    }
  };

  useEffect(() => {
    void fetchSystemVersion();
  }, []);

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      // clipboard blocked
    }
  };

  const handleDownloadTextFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleTestHealth = async () => {
    setHealthTest({ loading: true });
    const started = performance.now();
    try {
      const resp = await fetch('/api/health');
      const latency = Math.round(performance.now() - started);
      if (!resp.ok) {
        setHealthTest({
          loading: false,
          ok: false,
          message: `Endpoint /api/health merespons HTTP ${resp.status}.`,
        });
        return;
      }
      const data = (await resp.json()) as {
        ok?: boolean;
        port?: number;
        environment?: string;
        waStatus?: string;
      };
      setHealthTest({
        loading: false,
        ok: Boolean(data.ok),
        message: `Server sehat (${latency} ms) · Port ${data.port ?? 3300} (${data.environment || 'production'}) · WA Bot: ${data.waStatus || 'disconnected'}.`,
      });
    } catch {
      setHealthTest({
        loading: false,
        ok: false,
        message: 'Gagal menjangkau /api/health. Pastikan server Node.js aktif.',
      });
    }
  };

  const collectionStats = [
    { label: 'Pelanggan', count: snapshotData.customers.length },
    { label: 'Perangkat ACS / ONT', count: snapshotData.devices.length },
    { label: 'Akun PPPoE', count: snapshotData.pppoeAccounts.length },
    { label: 'Profil PPPoE & Hotspot', count: snapshotData.pppoeProfiles.length + snapshotData.hotspotProfiles.length },
    { label: 'Voucher Hotspot', count: snapshotData.hotspotVouchers.length },
    { label: 'Inventaris Gudang', count: snapshotData.inventory.length },
    { label: 'Router MikroTik & Node Peta', count: snapshotData.mikrotikRouters.length + snapshotData.nodes.length },
    { label: 'Transaksi Keuangan & Tiket', count: snapshotData.transactions.length + snapshotData.tickets.length },
  ];

  const handleDownloadBackup = async () => {
    setBackupFeedback(null);
    const nowIso = new Date().toISOString();
    const payload = {
      app: 'NusaNet Ops',
      schemaVersion: 1,
      exportedAt: nowIso,
      data: snapshotData,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nusanet-backup-${nowIso.slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    await updateSystemSettings(uid, { lastBackupAt: nowIso });
    setBackupFeedback({
      ok: true,
      message: 'File backup lengkap (.json) berhasil diunduh ke komputer Anda.',
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupFeedback(null);

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}')) as {
          exportedAt?: string;
          data?: Partial<LocalDbState>;
        };
        const dataCandidate = (parsed.data || parsed) as Partial<LocalDbState>;
        if (!dataCandidate || typeof dataCandidate !== 'object') {
          setBackupFeedback({ ok: false, message: 'Format file backup tidak valid.' });
          return;
        }
        const summary = [
          { label: 'Pelanggan', count: Array.isArray(dataCandidate.customers) ? dataCandidate.customers.length : 0 },
          { label: 'Perangkat ACS', count: Array.isArray(dataCandidate.devices) ? dataCandidate.devices.length : 0 },
          { label: 'Akun PPPoE', count: Array.isArray(dataCandidate.pppoeAccounts) ? dataCandidate.pppoeAccounts.length : 0 },
          { label: 'Voucher Hotspot', count: Array.isArray(dataCandidate.hotspotVouchers) ? dataCandidate.hotspotVouchers.length : 0 },
          { label: 'Inventaris', count: Array.isArray(dataCandidate.inventory) ? dataCandidate.inventory.length : 0 },
          { label: 'Transaksi Keuangan', count: Array.isArray(dataCandidate.transactions) ? dataCandidate.transactions.length : 0 },
        ];
        const totalItems = summary.reduce((acc, s) => acc + s.count, 0);
        if (totalItems === 0 && !dataCandidate.websiteConfig) {
          setBackupFeedback({
            ok: false,
            message: 'File JSON tidak memuat data tabel RT-RW Net yang dikenali.',
          });
          return;
        }
        setRestorePreview({
          fileName: file.name,
          exportedAt: parsed.exportedAt,
          data: dataCandidate,
          summary,
        });
      } catch {
        setBackupFeedback({
          ok: false,
          message: 'Gagal membaca file JSON. Pastikan memilih file backup resmi.',
        });
      }
    };
    reader.readAsText(file);
  };

  const handleConfirmRestore = async () => {
    if (!restorePreview) return;
    setRestoring(true);
    setBackupFeedback(null);
    try {
      const counts = await restoreBackupSnapshot(uid, restorePreview.data);
      const total = Object.values(counts).reduce((a, b) => a + b, 0);
      setBackupFeedback({
        ok: true,
        message: `Restore selesai! ${total} rekaman data berhasil dipulihkan dari ${restorePreview.fileName}.`,
      });
      setRestorePreview(null);
    } catch (err) {
      setBackupFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Gagal memulihkan data backup.',
      });
    } finally {
      setRestoring(false);
    }
  };

  const normalizeRepoInput = (raw: string): string =>
    raw
      .trim()
      .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/^\/+|\/+$/g, '');

  const handleSaveGithubConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedRepo = normalizeRepoInput(githubRepo) || DEFAULT_REPO;
    const cleanedBranch = githubBranch.trim() || 'main';
    setGithubRepo(cleanedRepo);
    setGithubBranch(cleanedBranch);
    setSavingConfig(true);
    setGithubMessage(null);
    try {
      await updateSystemSettings(uid, {
        githubRepo: cleanedRepo,
        githubBranch: cleanedBranch,
        autoCheckUpdate,
      });
      setGithubMessage({ ok: true, message: 'Konfigurasi repositori GitHub disimpan.' });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCheckGithub = async () => {
    const cleanedRepo = normalizeRepoInput(githubRepo) || DEFAULT_REPO;
    const cleanedBranch = githubBranch.trim() || 'main';
    setGithubRepo(cleanedRepo);
    setCheckingGithub(true);
    setGithubMessage(null);
    try {
      const resp = await fetch('/api/system/github/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo: cleanedRepo,
          branch: cleanedBranch,
        }),
      });
      const json = (await resp.json()) as GithubCheckResult & { ok: boolean; error?: string };
      if (!resp.ok || !json.ok) {
        setGithubMessage({
          ok: false,
          message: json.error || 'Gagal memeriksa pembaruan dari GitHub.',
        });
        return;
      }
      setGithubResult(json);
      if (json.branch && json.branch !== cleanedBranch) {
        setGithubBranch(json.branch);
      }
      await updateSystemSettings(uid, {
        githubRepo: json.repo || cleanedRepo,
        githubBranch: json.branch || cleanedBranch,
        lastCheckedAt: new Date().toISOString(),
        lastKnownCommit: json.latestCommit?.shortSha || '',
      });
      setGithubMessage({
        ok: true,
        message: `Berhasil memeriksa repositori ${json.repo} (${json.branch}). Commit terbaru: ${json.latestCommit?.shortSha || '-'}.`,
      });
    } catch {
      setGithubMessage({ ok: false, message: 'Tidak dapat terhubung ke endpoint server GitHub updater.' });
    } finally {
      setCheckingGithub(false);
    }
  };

  const handleRunGithubUpdate = async () => {
    const cleanedRepo = normalizeRepoInput(githubRepo) || DEFAULT_REPO;
    const cleanedBranch = githubBranch.trim() || 'main';
    setGithubRepo(cleanedRepo);
    setUpdatingGithub(true);
    setGithubMessage(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const token = firebaseIdToken || getServerAuthToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const resp = await fetch('/api/system/github/update', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          repo: cleanedRepo,
          branch: cleanedBranch,
        }),
      });
      const json = (await resp.json()) as {
        ok: boolean;
        repo?: string;
        branch?: string;
        commitHash?: string;
        message?: string;
        error?: string;
        output?: string;
        archiveUrl?: string;
      };
      setGithubMessage({
        ok: json.ok,
        message: json.message || json.error || 'Proses pembaruan selesai.',
        archiveUrl: json.archiveUrl,
        canReload: json.ok,
      });
      if (json.ok) {
        if (json.branch && json.branch !== cleanedBranch) {
          setGithubBranch(json.branch);
        }
        await updateSystemSettings(uid, {
          githubRepo: json.repo || cleanedRepo,
          githubBranch: json.branch || cleanedBranch,
          lastCheckedAt: new Date().toISOString(),
          ...(json.commitHash ? { lastKnownCommit: json.commitHash } : {}),
        });
        await fetchSystemVersion();
      }
    } catch {
      setGithubMessage({ ok: false, message: 'Gagal menjalankan sinkronisasi pembaruan.' });
    } finally {
      setUpdatingGithub(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('backup')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'backup'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <DatabaseBackup className="w-3.5 h-3.5 text-sky-600" />
            Backup &amp; Restore Data
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('github')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'github'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5 text-sky-600" />
            Update Aplikasi via GitHub
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('aapanel')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'aapanel'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Server className="w-3.5 h-3.5 text-sky-600" />
            Deploy aaPanel (Port 3300)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('database')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'database'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Database className="w-3.5 h-3.5 text-sky-600" />
            Koneksi Database
          </button>
        </div>

        <div className="text-xs text-slate-500">
          Versi Aplikasi: <span className="font-mono font-semibold text-slate-800">v{versionInfo?.version || '1.0.0'}</span>
          {versionInfo?.commitHash ? ` · Commit ${versionInfo.commitHash}` : ''}
        </div>
      </div>

      {activeTab === 'backup' ? (
        <div className="space-y-6">
          {backupFeedback && (
            <div
              className={`px-4 py-3 text-xs rounded-lg border ${
                backupFeedback.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              {backupFeedback.message}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* Export Backup Panel */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Backup Database Lengkap</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Ekspor seluruh data pelanggan, ACS ONT, PPPoE, Voucher Hotspot, Inventaris, Peta ODP, hingga laporan keuangan ke file JSON.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                {collectionStats.map((st) => (
                  <div
                    key={st.label}
                    className="p-3 bg-slate-50 border border-slate-100 rounded-lg flex items-center justify-between gap-2"
                  >
                    <span className="text-slate-600 truncate">{st.label}</span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {st.count}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <div className="text-xs text-slate-500">
                  Backup terakhir:{' '}
                  <span className="font-medium text-slate-800">
                    {systemSettings.lastBackupAt
                      ? new Date(systemSettings.lastBackupAt).toLocaleString('id-ID')
                      : 'Belum pernah'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDownloadBackup()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  Download Backup (.json)
                </button>
              </div>
            </div>

            {/* Restore Backup Panel */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Restore dari File Backup</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Unggah file backup <span className="font-mono">.json</span> hasil ekspor NusaNet Ops untuk memulihkan database operasional Anda.
                </p>
              </div>

              <label className="block border-2 border-dashed border-slate-200 hover:border-sky-400 rounded-xl p-6 text-center cursor-pointer transition-colors bg-slate-50/50">
                <Upload className="w-7 h-7 text-slate-400 mx-auto mb-2" />
                <div className="text-xs font-semibold text-slate-700">
                  Klik untuk memilih file backup (.json)
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Data akan diperiksa terlebih dahulu sebelum diterapkan ke database
                </div>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>

              {restorePreview && (
                <div className="p-4 bg-sky-50/70 border border-sky-200 rounded-xl space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">{restorePreview.fileName}</span>
                    {restorePreview.exportedAt && (
                      <span className="text-slate-500">
                        {new Date(restorePreview.exportedAt).toLocaleString('id-ID')}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    {restorePreview.summary.map((s) => (
                      <div key={s.label} className="bg-white px-2.5 py-2 rounded-md border border-sky-100 flex justify-between">
                        <span className="text-slate-600">{s.label}</span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">{s.count}</span>
                      </div>
                    ))}
                  </div>

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setRestorePreview(null)}
                      className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={restoring}
                      onClick={() => void handleConfirmRestore()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {restoring ? 'Memulihkan...' : 'Terapkan Restore'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {githubMessage && (
            <div
              className={`px-4 py-3 text-xs rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
                githubMessage.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <span>{githubMessage.message}</span>
              <div className="flex flex-wrap items-center gap-2">
                {githubMessage.canReload && (
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-700 text-white rounded font-semibold hover:bg-emerald-800"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Muat Ulang Halaman
                  </button>
                )}
                {githubMessage.archiveUrl && (
                  <a
                    href={githubMessage.archiveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold underline"
                  >
                    Download Paket Update (.zip)
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
            {/* GitHub Repo Configuration */}
            <form
              onSubmit={(e) => void handleSaveGithubConfig(e)}
              className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Sumber Pembaruan GitHub
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tautkan repositori GitHub proyek Anda untuk memeriksa commit terbaru, rilis, dan melakukan sinkronisasi fast-forward.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Repositori GitHub (owner/repo)
                  </label>
                  <input
                    type="text"
                    value={githubRepo}
                    onChange={(e) => setGithubRepo(e.target.value)}
                    placeholder="achmadkosyiem-byte/billing_internet"
                    maxLength={120}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Branch</label>
                  <input
                    type="text"
                    value={githubBranch}
                    onChange={(e) => setGithubBranch(e.target.value)}
                    placeholder="main"
                    maxLength={64}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCheckUpdate}
                  onChange={(e) => setAutoCheckUpdate(e.target.checked)}
                  className="rounded border-slate-300 text-sky-600"
                />
                Periksa info pembaruan rilis GitHub secara berkala
              </label>

              <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingConfig ? 'Menyimpan...' : 'Simpan Repo'}
                </button>
                <button
                  type="button"
                  disabled={checkingGithub}
                  onClick={() => void handleCheckGithub()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingGithub ? 'animate-spin' : ''}`} />
                  {checkingGithub ? 'Memeriksa...' : 'Cek Update GitHub'}
                </button>
                <button
                  type="button"
                  disabled={updatingGithub}
                  onClick={() => void handleRunGithubUpdate()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg disabled:opacity-50 whitespace-nowrap"
                >
                  <GitCommit className="w-3.5 h-3.5" />
                  {updatingGithub ? 'Menarik Update...' : 'Update Sekarang'}
                </button>
              </div>
            </form>

            {/* Current Runtime Status */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 text-xs">
              <h3 className="text-sm font-semibold text-slate-900">Info Sistem Saat Ini</h3>
              <div className="space-y-2">
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Aplikasi</span>
                  <span className="font-semibold text-slate-900">
                    {versionInfo?.appName || 'NusaNet Ops'} v{versionInfo?.version || '1.0.0'}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Runtime Node.js</span>
                  <span className="font-mono text-slate-800">
                    {versionInfo?.nodeVersion || '-'}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Port Server Aktif</span>
                  <span className="font-mono text-slate-800">
                    {versionInfo?.port ?? 3300} ({versionInfo?.environment || 'production'})
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Metode Update</span>
                  <span className="font-semibold text-slate-800">
                    {versionInfo?.gitInitialized ? 'Git Pull (.git)' : 'Direct GitHub Sync (Tarball)'}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Commit Terakhir Diketahui</span>
                  <span className="font-mono text-slate-800">
                    {versionInfo?.commitHash || systemSettings.lastKnownCommit || '-'}
                  </span>
                </div>
                <div className="flex justify-between py-1.5">
                  <span className="text-slate-500">Cek Update Terakhir</span>
                  <span className="text-slate-700">
                    {systemSettings.lastCheckedAt
                      ? new Date(systemSettings.lastCheckedAt).toLocaleString('id-ID')
                      : 'Belum pernah'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* GitHub Commit History Result */}
          {githubResult && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Riwayat Commit Terbaru · {githubResult.repo} ({githubResult.branch})
                  </h3>
                  {githubResult.latestRelease && (
                    <div className="text-xs text-emerald-700 mt-0.5">
                      Rilis Terbaru: {githubResult.latestRelease.tagName} —{' '}
                      <a
                        href={githubResult.latestRelease.htmlUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline font-medium"
                      >
                        Lihat Rilis di GitHub
                      </a>
                    </div>
                  )}
                </div>
              </div>

              <div className="divide-y divide-slate-100">
                {githubResult.recentCommits.map((c) => (
                  <div key={c.sha} className="px-5 py-3.5 flex items-center justify-between gap-4 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{c.message}</div>
                      <div className="text-slate-500 mt-0.5">
                        {c.author} · {c.date ? new Date(c.date).toLocaleString('id-ID') : ''}
                      </div>
                    </div>
                    <a
                      href={c.htmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono font-semibold text-sky-700 hover:underline shrink-0"
                    >
                      {c.shortSha}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'aapanel' && (() => {
        const cleanDomain =
          aaDomain
            .trim()
            .replace(/^https?:\/\//i, '')
            .split('/')[0] || 'isp.domainanda.com';
        const portNum = /^\d+$/.test(aaPort.trim()) ? aaPort.trim() : '3300';
        const cleanDir = aaAppDir.trim() || '/www/wwwroot/nusanet-ops';
        const cleanMaps = aaMapsKey.trim();
        const repoSlug = githubRepo.trim();

        const deployArgs = [
          `--port=${portNum}`,
          `--domain=${cleanDomain}`,
          cleanMaps ? `--maps-key=${cleanMaps}` : '',
          aaProcessMode === 'pm2' ? '--pm2' : '--no-pm2',
        ]
          .filter(Boolean)
          .join(' ');

        const terminalInstallCmd = repoSlug
          ? `git clone -b ${githubBranch.trim() || 'main'} https://github.com/${repoSlug}.git ${cleanDir} && cd ${cleanDir} && bash deploy-aapanel.sh ${deployArgs}`
          : `cd ${cleanDir} && bash deploy-aapanel.sh ${deployArgs}`;

        const envFileContent = [
          `NODE_ENV="production"`,
          `PORT="${portNum}"`,
          `APP_URL="https://${cleanDomain}"`,
          `VITE_GOOGLE_MAPS_API_KEY="${cleanMaps}"`,
        ].join('\n');

        const nginxProxyConfig = `location / {
    proxy_pass http://127.0.0.1:${portNum};
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;
    proxy_buffering off;
}`;

        return (
          <div className="space-y-6">
            {/* Live Readiness & Healthcheck Bar */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Asisten Pemasangan Cepat aaPanel (Port {portNum})
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Buat perintah 1-baris, file <span className="font-mono">.env</span>, dan konfigurasi Reverse Proxy Nginx siap tempel sesuai VPS aaPanel Anda.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={healthTest.loading}
                  onClick={() => void handleTestHealth()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-50 whitespace-nowrap"
                >
                  <Activity className="w-3.5 h-3.5" />
                  {healthTest.loading ? 'Menguji...' : 'Uji /api/health'}
                </button>
              </div>

              {healthTest.message && (
                <div
                  className={`px-3.5 py-2.5 text-xs rounded-lg border ${
                    healthTest.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  {healthTest.message}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                <div className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                  <div className="text-[11px] text-slate-500">Node.js Server</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {aaPanelInfo?.nodeVersion || versionInfo?.nodeVersion || '-'}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                  <div className="text-[11px] text-slate-500">Port Berjalan</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {aaPanelInfo?.port ?? versionInfo?.port ?? 3300}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                  <div className="text-[11px] text-slate-500">Build Produksi (dist)</div>
                  <div className={`font-semibold mt-0.5 ${aaPanelInfo?.distReady ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {aaPanelInfo?.distReady ? 'Siap' : 'Belum Build'}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                  <div className="text-[11px] text-slate-500">File .env</div>
                  <div className={`font-semibold mt-0.5 ${aaPanelInfo?.envFileExists ? 'text-emerald-700' : 'text-slate-700'}`}>
                    {aaPanelInfo?.envFileExists ? 'Tersedia' : 'Auto saat install'}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                  <div className="text-[11px] text-slate-500">Sesi WA Bot</div>
                  <div className={`font-semibold mt-0.5 ${aaPanelInfo?.waSessionExists ? 'text-emerald-700' : 'text-slate-700'}`}>
                    {aaPanelInfo?.waSessionExists ? 'Folder Siap' : 'Auto dibuat'}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                  <div className="text-[11px] text-slate-500">Google Maps Key</div>
                  <div className={`font-semibold mt-0.5 ${aaPanelInfo?.mapsKeyConfigured ? 'text-emerald-700' : 'text-slate-700'}`}>
                    {aaPanelInfo?.mapsKeyConfigured ? 'Terpasang' : 'Opsional'}
                  </div>
                </div>
              </div>
            </div>

            {/* Parameter Form + Process Mode */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <h4 className="text-sm font-semibold text-slate-900">1. Parameter Server aaPanel</h4>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Domain / Subdomain Aplikasi
                  </label>
                  <input
                    type="text"
                    value={aaDomain}
                    onChange={(e) => setAaDomain(e.target.value)}
                    placeholder="isp.domainanda.com"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Port Produksi
                    </label>
                    <input
                      type="text"
                      value={aaPort}
                      onChange={(e) => setAaPort(e.target.value)}
                      placeholder="3300"
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Mode Jalankan
                    </label>
                    <select
                      value={aaProcessMode}
                      onChange={(e) =>
                        setAaProcessMode(e.target.value as 'node-project' | 'pm2')
                      }
                      className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="node-project">Node Project aaPanel</option>
                      <option value="pm2">PM2 Manager</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Folder Proyek di VPS
                  </label>
                  <input
                    type="text"
                    value={aaAppDir}
                    onChange={(e) => setAaAppDir(e.target.value)}
                    placeholder="/www/wwwroot/nusanet-ops"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Google Maps API Key (opsional)
                  </label>
                  <input
                    type="text"
                    value={aaMapsKey}
                    onChange={(e) => setAaMapsKey(e.target.value)}
                    placeholder="AIzaSy..."
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="p-3 bg-sky-50 border border-sky-200 rounded-lg text-[11px] text-sky-900 space-y-1">
                  <div className="font-semibold">Checklist Login Google &amp; Peta:</div>
                  <div>
                    Tambahkan <span className="font-mono font-semibold">{cleanDomain}</span> ke{' '}
                    <span className="font-medium">Firebase Console → Authentication → Authorized domains</span>
                    {aaPanelInfo?.firebaseProjectId ? ` (Project: ${aaPanelInfo.firebaseProjectId})` : ''}.
                  </div>
                </div>
              </div>

              {/* Right 2 columns: Terminal 1-line, aaPanel Form Guide, .env & Nginx */}
              <div className="lg:col-span-2 space-y-5">
                {/* Step 1: 1-line terminal command */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Terminal className="w-4 h-4 text-sky-600" />
                      <h4 className="text-sm font-semibold text-slate-900">
                        2. Jalankan 1 Perintah di Terminal aaPanel
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyText('cmd', terminalInstallCmd)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-sky-700 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded-lg"
                    >
                      {copiedKey === 'cmd' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'cmd' ? 'Tersalin' : 'Salin Perintah'}
                    </button>
                  </div>
                  <p className="text-xs text-slate-500">
                    Skrip otomatis mendeteksi Node.js aaPanel, membuat <span className="font-mono">.env</span>, memasang paket, mem-build aplikasi, memperbaiki izin user <span className="font-mono">www</span>, dan membuat <span className="font-mono">aapanel-nginx.conf</span>.
                  </p>
                  <pre className="p-3 bg-slate-900 text-slate-100 text-xs font-mono rounded-lg overflow-x-auto whitespace-pre-wrap break-all">
                    {terminalInstallCmd}
                  </pre>
                </div>

                {/* Step 2: aaPanel Form Values */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <h4 className="text-sm font-semibold text-slate-900">
                    3. Pengaturan di Panel aaPanel ({aaProcessMode === 'node-project' ? 'Website → Node Project → Add Node Project' : 'PM2 Manager & Reverse Proxy'})
                  </h4>
                  {aaProcessMode === 'node-project' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2">
                        <span className="text-slate-500">Project Path</span>
                        <span className="font-mono font-semibold text-slate-900 truncate">{cleanDir}</span>
                      </div>
                      <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2">
                        <span className="text-slate-500">Run opt</span>
                        <span className="font-mono font-semibold text-slate-900">start (npm run start)</span>
                      </div>
                      <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2">
                        <span className="text-slate-500">Port</span>
                        <span className="font-mono font-semibold text-slate-900">{portNum} (1 instance)</span>
                      </div>
                      <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2">
                        <span className="text-slate-500">Run User</span>
                        <span className="font-mono font-semibold text-slate-900">www</span>
                      </div>
                      <div className="sm:col-span-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2">
                        <span className="text-slate-500">Mapping Domain &amp; SSL</span>
                        <span className="font-mono font-semibold text-slate-900 truncate">
                          {cleanDomain} · SSL Let&apos;s Encrypt + Force HTTPS
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2 text-xs text-slate-600">
                      <p>
                        Opsi <span className="font-mono">--pm2</span> sudah menjalankan proses <span className="font-mono">nusanet-ops</span> via <span className="font-mono">ecosystem.config.cjs</span> (1 instance fork agar sesi QR WhatsApp aman).
                      </p>
                      <p>
                        Selanjutnya buat website <strong>PHP Static</strong> untuk domain <span className="font-mono font-semibold">{cleanDomain}</span> dan tempel blok Nginx di bawah pada <strong>Site Settings → Config</strong>.
                      </p>
                    </div>
                  )}
                </div>

                {/* Step 3 & 4: .env & Nginx Config */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-semibold text-slate-900">File .env</h4>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyText('env', envFileContent)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                        >
                          {copiedKey === 'env' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          {copiedKey === 'env' ? 'Tersalin' : 'Salin'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadTextFile('.env', `${envFileContent}\n`)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md"
                        >
                          <Download className="w-3 h-3" />
                          Unduh
                        </button>
                      </div>
                    </div>
                    <pre className="p-3 bg-slate-900 text-slate-100 text-[11px] font-mono rounded-lg overflow-x-auto">
                      {envFileContent}
                    </pre>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-semibold text-slate-900">Nginx Reverse Proxy</h4>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyText('nginx', nginxProxyConfig)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                        >
                          {copiedKey === 'nginx' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          {copiedKey === 'nginx' ? 'Tersalin' : 'Salin'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadTextFile('aapanel-nginx.conf', `${nginxProxyConfig}\n`)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md"
                        >
                          <Download className="w-3 h-3" />
                          Unduh
                        </button>
                      </div>
                    </div>
                    <pre className="p-3 bg-slate-900 text-slate-100 text-[11px] font-mono rounded-lg overflow-x-auto">
                      {nginxProxyConfig}
                    </pre>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {activeTab === 'database' && (
        <div className="space-y-5">
          {dbStatus && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                <div className="text-[11px] text-slate-500">Status Koneksi</div>
                <div className={`font-semibold mt-0.5 ${dbStatus.configured ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {dbStatus.configured ? 'Terhubung' : 'Mode Browser Lokal'}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                <div className="text-[11px] text-slate-500">Tipe Database</div>
                <div className="font-mono font-semibold text-slate-900 uppercase mt-0.5">
                  {dbStatus.engine || '-'}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                <div className="text-[11px] text-slate-500">Database / Project</div>
                <div className="font-mono font-semibold text-slate-900 truncate mt-0.5">
                  {dbStatus.databaseName || dbStatus.firebaseProjectId || '-'}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-100 rounded-lg">
                <div className="text-[11px] text-slate-500">Host &amp; Port</div>
                <div className="font-mono font-semibold text-slate-900 truncate mt-0.5">
                  {dbStatus.hostMasked ? `${dbStatus.hostMasked}:${dbStatus.port ?? ''}` : 'Cloud'}
                </div>
              </div>
            </div>
          )}

          <DatabaseSetupWizard
            embedded
            initialStatus={dbStatus}
            authBearerToken={firebaseIdToken}
            onCompleted={(res) => {
              onDbStatusChange?.(res.status);
            }}
          />
        </div>
      )}
    </div>
  );
};
