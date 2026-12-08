import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  DatabaseBackup,
  Download,
  ExternalLink,
  GitBranch,
  GitCommit,
  RefreshCw,
  Save,
  Upload,
} from 'lucide-react';
import { restoreBackupSnapshot, updateSystemSettings } from '../services/firestoreService';
import type { LocalDbState } from '../services/localStoreService';
import type { SystemUpdateConfig } from '../types';

interface BackupUpdateViewProps {
  uid: string;
  systemSettings: SystemUpdateConfig;
  snapshotData: LocalDbState;
}

interface SystemVersionInfo {
  appName: string;
  version: string;
  nodeVersion: string;
  port?: number;
  environment?: string;
  gitInitialized: boolean;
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

export const BackupUpdateView: React.FC<BackupUpdateViewProps> = ({
  uid,
  systemSettings,
  snapshotData,
}) => {
  const [activeTab, setActiveTab] = useState<'backup' | 'github'>('backup');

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
  const [githubRepo, setGithubRepo] = useState(systemSettings.githubRepo || '');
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
  } | null>(null);

  useEffect(() => {
    setGithubRepo(systemSettings.githubRepo || '');
    setGithubBranch(systemSettings.githubBranch || 'main');
    setAutoCheckUpdate(systemSettings.autoCheckUpdate);
  }, [systemSettings]);

  const fetchSystemVersion = async () => {
    try {
      const resp = await fetch('/api/system/version');
      if (resp.ok) {
        const data = (await resp.json()) as SystemVersionInfo;
        setVersionInfo(data);
      }
    } catch {
      // ignore fetch error
    }
  };

  useEffect(() => {
    void fetchSystemVersion();
  }, []);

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

  const handleSaveGithubConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setGithubMessage(null);
    try {
      await updateSystemSettings(uid, {
        githubRepo: githubRepo.trim(),
        githubBranch: githubBranch.trim() || 'main',
        autoCheckUpdate,
      });
      setGithubMessage({ ok: true, message: 'Konfigurasi repositori GitHub disimpan.' });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCheckGithub = async () => {
    if (!githubRepo.trim()) {
      setGithubMessage({ ok: false, message: 'Masukkan nama repositori (contoh: user/repo) terlebih dahulu.' });
      return;
    }
    setCheckingGithub(true);
    setGithubMessage(null);
    try {
      const resp = await fetch('/api/system/github/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo: githubRepo.trim(),
          branch: githubBranch.trim() || 'main',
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
      await updateSystemSettings(uid, {
        githubRepo: githubRepo.trim(),
        githubBranch: githubBranch.trim() || 'main',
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
    if (!githubRepo.trim()) {
      setGithubMessage({ ok: false, message: 'Masukkan repositori GitHub terlebih dahulu.' });
      return;
    }
    setUpdatingGithub(true);
    setGithubMessage(null);
    try {
      const resp = await fetch('/api/system/github/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo: githubRepo.trim(),
          branch: githubBranch.trim() || 'main',
        }),
      });
      const json = (await resp.json()) as {
        ok: boolean;
        message?: string;
        error?: string;
        output?: string;
        archiveUrl?: string;
      };
      setGithubMessage({
        ok: json.ok,
        message: json.message || json.error || 'Proses pembaruan selesai.',
        archiveUrl: json.archiveUrl,
      });
      if (json.ok) {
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
                    placeholder="contoh: achmadkosyiem/nusanet-ops"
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
                  <span className="text-slate-500">Mode Git Lokal</span>
                  <span className="font-semibold text-slate-800">
                    {versionInfo?.gitInitialized ? 'Aktif (.git)' : 'Kontainer / Non-Git'}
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
    </div>
  );
};
