import React, { useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Database,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  PlugZap,
  Server,
  ShieldCheck,
} from 'lucide-react';
import {
  getLocalDb,
  getServerAuthToken,
  setServerDbAuth,
  syncFromServerSqlDb,
} from '../services/localStoreService';

export interface DbStatusSummary {
  configured: boolean;
  needsInitialSetup: boolean;
  engine: 'mysql' | 'postgres' | 'firebase' | null;
  hostMasked: string | null;
  port: number | null;
  databaseName: string | null;
  userMasked: string | null;
  firebaseProjectId: string | null;
  configuredAt: string | null;
  hasAdminCredential: boolean;
  appDir?: string;
  nodeVersion?: string;
}

interface DatabaseSetupWizardProps {
  initialStatus?: DbStatusSummary | null;
  embedded?: boolean;
  authBearerToken?: string | null;
  onCompleted: (result: {
    engine: 'mysql' | 'postgres' | 'firebase';
    adminToken?: string;
    adminUsername: string;
    status: DbStatusSummary;
  }) => void;
}

export const DatabaseSetupWizard: React.FC<DatabaseSetupWizardProps> = ({
  initialStatus,
  embedded = false,
  authBearerToken,
  onCompleted,
}) => {
  const [engine, setEngine] = useState<'mysql' | 'postgres' | 'firebase'>(
    initialStatus?.engine || 'mysql'
  );
  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState(initialStatus?.engine === 'postgres' ? '5432' : '3306');
  const [database, setDatabase] = useState(initialStatus?.databaseName || '');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [ssl, setSsl] = useState(false);

  const [firebaseMode, setFirebaseMode] = useState<'bundled' | 'custom'>('bundled');
  const [firebaseJson, setFirebaseJson] = useState('');

  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);

  const [testing, setTesting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const handleEngineSwitch = (next: 'mysql' | 'postgres' | 'firebase') => {
    setEngine(next);
    setFeedback(null);
    if (next === 'mysql' && (port === '5432' || !port)) {
      setPort('3306');
    } else if (next === 'postgres' && (port === '3306' || !port)) {
      setPort('5432');
    }
  };

  const buildAuthHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = authBearerToken || getServerAuthToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const payload =
        engine === 'firebase'
          ? {
              engine: 'firebase',
              firebaseConfigJson: firebaseMode === 'custom' ? firebaseJson : '',
            }
          : {
              engine,
              host: host.trim() || '127.0.0.1',
              port: Number(port) || (engine === 'mysql' ? 3306 : 5432),
              database: database.trim(),
              user: user.trim(),
              password,
              ssl,
            };

      const resp = await fetch('/api/db/test', {
        method: 'POST',
        headers: buildAuthHeaders(),
        body: JSON.stringify(payload),
      });
      const json = (await resp.json()) as { ok?: boolean; message?: string };
      setFeedback({
        ok: Boolean(resp.ok && json.ok),
        message: json.message || (resp.ok ? 'Koneksi berhasil.' : 'Gagal menguji koneksi.'),
      });
    } catch {
      setFeedback({
        ok: false,
        message: 'Tidak dapat menghubungi server backend untuk menguji koneksi database.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);

    try {
      const cleanAdminUser = adminUsername.trim() || 'admin';
      const payload =
        engine === 'firebase'
          ? {
              engine: 'firebase',
              firebaseConfigJson: firebaseMode === 'custom' ? firebaseJson : '',
              adminUsername: cleanAdminUser,
              adminPassword,
            }
          : {
              engine,
              host: host.trim() || '127.0.0.1',
              port: Number(port) || (engine === 'mysql' ? 3306 : 5432),
              database: database.trim(),
              user: user.trim(),
              password,
              ssl,
              adminUsername: cleanAdminUser,
              adminPassword,
              seedState: getLocalDb(),
            };

      const resp = await fetch('/api/db/setup', {
        method: 'POST',
        headers: buildAuthHeaders(),
        body: JSON.stringify(payload),
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        engine?: 'mysql' | 'postgres' | 'firebase';
        adminToken?: string;
        status?: DbStatusSummary;
        message?: string;
        error?: string;
      };

      if (!resp.ok || !json.ok || !json.engine) {
        setFeedback({
          ok: false,
          message: json.error || json.message || 'Gagal menghubungkan database.',
        });
        return;
      }

      if (json.engine === 'mysql' || json.engine === 'postgres') {
        setServerDbAuth(json.adminToken || null, 'admin', json.engine);
        await syncFromServerSqlDb();
      } else {
        setServerDbAuth(json.adminToken || null, 'admin', null);
      }

      setFeedback({
        ok: true,
        message: json.message || 'Database berhasil terhubung.',
      });

      onCompleted({
        engine: json.engine,
        adminToken: json.adminToken,
        adminUsername: cleanAdminUser,
        status: json.status || {
          configured: true,
          needsInitialSetup: false,
          engine: json.engine,
          hostMasked: engine === 'firebase' ? null : host.trim(),
          port: engine === 'firebase' ? null : Number(port),
          databaseName: engine === 'firebase' ? null : database.trim(),
          userMasked: null,
          firebaseProjectId: initialStatus?.firebaseProjectId || null,
          configuredAt: new Date().toISOString(),
          hasAdminCredential: true,
        },
      });
    } catch {
      setFeedback({
        ok: false,
        message: 'Terjadi gangguan jaringan saat menyimpan konfigurasi database.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const cardContent = (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
      <div className="px-6 py-5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">
              {embedded ? 'Pengaturan Koneksi Database' : 'Hubungkan Database NusaNet Ops'}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Masukkan detail database yang sudah Anda buat di aaPanel (MySQL / PostgreSQL) atau pilih Firebase Cloud.
            </p>
          </div>
        </div>
        {initialStatus?.nodeVersion && (
          <div className="text-[11px] font-mono text-slate-500 bg-white border border-slate-200 px-2.5 py-1 rounded-md">
            Node {initialStatus.nodeVersion}
          </div>
        )}
      </div>

      <form onSubmit={(e) => void handleConnectSubmit(e)} className="p-6 space-y-6">
        {/* Engine Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => handleEngineSwitch('mysql')}
            className={`p-3.5 rounded-xl border text-left transition-colors ${
              engine === 'mysql'
                ? 'border-sky-600 bg-sky-50/70 ring-1 ring-sky-600'
                : 'border-slate-200 hover:border-slate-300 bg-white'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">MySQL / MariaDB</span>
              <Server className={`w-4 h-4 ${engine === 'mysql' ? 'text-sky-600' : 'text-slate-400'}`} />
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Database bawaan aaPanel (Port 3306)</div>
          </button>

          <button
            type="button"
            onClick={() => handleEngineSwitch('postgres')}
            className={`p-3.5 rounded-xl border text-left transition-colors ${
              engine === 'postgres'
                ? 'border-sky-600 bg-sky-50/70 ring-1 ring-sky-600'
                : 'border-slate-200 hover:border-slate-300 bg-white'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">PostgreSQL</span>
              <Database className={`w-4 h-4 ${engine === 'postgres' ? 'text-sky-600' : 'text-slate-400'}`} />
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Database PostgreSQL aaPanel (Port 5432)</div>
          </button>

          <button
            type="button"
            onClick={() => handleEngineSwitch('firebase')}
            className={`p-3.5 rounded-xl border text-left transition-colors ${
              engine === 'firebase'
                ? 'border-sky-600 bg-sky-50/70 ring-1 ring-sky-600'
                : 'border-slate-200 hover:border-slate-300 bg-white'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">Firebase Firestore</span>
              <Cloud className={`w-4 h-4 ${engine === 'firebase' ? 'text-sky-600' : 'text-slate-400'}`} />
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Sinkronisasi Cloud &amp; Login Google</div>
          </button>
        </div>

        {feedback && (
          <div
            className={`px-4 py-3 text-xs rounded-xl border flex items-start gap-2.5 ${
              feedback.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <CheckCircle2 className={`w-4 h-4 shrink-0 mt-0.5 ${feedback.ok ? 'text-emerald-600' : 'text-red-600'}`} />
            <span>{feedback.message}</span>
          </div>
        )}

        {engine === 'firebase' ? (
          <div className="space-y-4 p-4 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800">
                <input
                  type="radio"
                  name="fbMode"
                  checked={firebaseMode === 'bundled'}
                  onChange={() => setFirebaseMode('bundled')}
                  className="text-sky-600"
                />
                Gunakan Proyek Firebase Terpasang
                {initialStatus?.firebaseProjectId ? ` (${initialStatus.firebaseProjectId})` : ''}
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800">
                <input
                  type="radio"
                  name="fbMode"
                  checked={firebaseMode === 'custom'}
                  onChange={() => setFirebaseMode('custom')}
                  className="text-sky-600"
                />
                Tempel JSON Firebase Sendiri
              </label>
            </div>

            {firebaseMode === 'custom' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Firebase Web Config JSON
                </label>
                <textarea
                  rows={5}
                  value={firebaseJson}
                  onChange={(e) => setFirebaseJson(e.target.value)}
                  placeholder='{"apiKey": "...", "authDomain": "...", "projectId": "..."}'
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                />
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="px-3.5 py-2.5 bg-sky-50 border border-sky-200 rounded-lg text-xs text-sky-900">
              Di aaPanel, buka menu <strong>Databases</strong> lalu salin <strong>Database Name</strong>, <strong>Username</strong>, dan <strong>Password</strong> yang sudah Anda buat. Tabel aplikasi akan dibuat otomatis.
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Host Database
                </label>
                <input
                  type="text"
                  required
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="127.0.0.1"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Port</label>
                <input
                  type="number"
                  required
                  min={1}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nama Database
                </label>
                <input
                  type="text"
                  required
                  value={database}
                  onChange={(e) => setDatabase(e.target.value)}
                  placeholder="nusanet_db"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Username Database
                </label>
                <input
                  type="text"
                  required
                  value={user}
                  onChange={(e) => setUser(e.target.value)}
                  placeholder="nusanet_user"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Password Database
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password DB aaPanel"
                    className="w-full pl-3 pr-9 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    aria-label="Tampilkan password database"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={ssl}
                onChange={(e) => setSsl(e.target.checked)}
                className="rounded border-slate-300 text-sky-600"
              />
              Aktifkan SSL/TLS (centang jika memakai server database eksternal)
            </label>
          </div>
        )}

        {/* Initial / Admin Credential Section */}
        <div className="pt-4 border-t border-slate-200 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-sky-600" />
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              {initialStatus?.configured ? 'Perbarui Password Admin (Opsional)' : 'Buat Akun Admin Operator'}
            </h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Username Admin
              </label>
              <input
                type="text"
                required
                value={adminUsername}
                onChange={(e) => setAdminUsername(e.target.value)}
                placeholder="admin"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Password Admin {initialStatus?.configured ? '(kosongkan jika tetap)' : '(min. 4 karakter)'}
              </label>
              <div className="relative">
                <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type={showAdminPassword ? 'text' : 'password'}
                  required={!initialStatus?.configured}
                  minLength={!initialStatus?.configured ? 4 : undefined}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder={initialStatus?.configured ? 'Biarkan kosong jika tidak diubah' : 'Buat password login admin'}
                  className="w-full pl-8 pr-9 py-2 text-sm border border-slate-200 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => setShowAdminPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label="Tampilkan password admin"
                >
                  {showAdminPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-100">
          <button
            type="button"
            disabled={testing || submitting}
            onClick={() => void handleTestConnection()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-50"
          >
            {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4 text-sky-600" />}
            {testing ? 'Menguji Koneksi...' : 'Uji Koneksi'}
          </button>

          <button
            type="submit"
            disabled={submitting || testing}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-50"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />}
            {submitting ? 'Menghubungkan...' : 'Hubungkan & Simpan Database'}
          </button>
        </div>
      </form>
    </div>
  );

  if (embedded) {
    return cardContent;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-2xl w-full space-y-4">
        <div className="text-center space-y-1">
          <div className="text-sm font-bold text-sky-700 tracking-tight">NusaNet Ops</div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Setup Awal Server &amp; Koneksi Database
          </h1>
          <p className="text-xs text-slate-500">
            Langkah terakhir sebelum aplikasi siap digunakan di aaPanel Anda.
          </p>
        </div>
        {cardContent}
      </div>
    </div>
  );
};
