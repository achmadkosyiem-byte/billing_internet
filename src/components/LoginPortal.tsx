import React, { useState } from 'react';
import { ArrowLeft, KeyRound, Lock, LogIn, User } from 'lucide-react';
import type { Customer, WaSettings } from '../types';
import type { DbStatusSummary } from './DatabaseSetupWizard';
import {
  authenticateUnifiedLogin,
  getDefaultWaSettings,
  localRequestPortalPinReset,
  setServerDbAuth,
  syncFromServerSqlDb,
} from '../services/localStoreService';
import { addWaLog } from '../services/firestoreService';
import { getPortalLoginUrl, sendResetAccountWa } from '../utils/whatsapp';

interface LoginPortalProps {
  brandName?: string;
  dbStatus?: DbStatusSummary | null;
  customers?: Customer[];
  waSettings?: WaSettings;
  authError: string | null;
  onAdminLoginSuccess: (username: string, expiresAt?: number) => void;
  onCustomerLoginSuccess: (customer: Customer, expiresAt?: number) => void;
  onGoogleLogin: () => Promise<void>;
  onBackToWebsite?: () => void;
}

export const LoginPortal: React.FC<LoginPortalProps> = ({
  brandName = 'IQO MEDIA',
  dbStatus,
  customers,
  waSettings,
  authError,
  onAdminLoginSuccess,
  onCustomerLoginSuccess,
  onGoogleLogin,
  onBackToWebsite,
}) => {
  const [identifier, setIdentifier] = useState('');
  const [secret, setSecret] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showResetBox, setShowResetBox] = useState(false);
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setSubmitting(true);

    try {
      const sqlEngine =
        dbStatus?.engine === 'mysql' || dbStatus?.engine === 'postgres'
          ? dbStatus.engine
          : null;

      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, secret }),
      });

      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        fallbackLocal?: boolean;
        role?: 'admin' | 'pelanggan';
        username?: string;
        customer?: Customer;
        token?: string;
        expiresAt?: number;
        error?: string;
      };

      if (resp.ok && json.ok && json.token) {
        if (json.role === 'admin') {
          setServerDbAuth(json.token, 'admin', sqlEngine);
          if (sqlEngine) {
            await syncFromServerSqlDb();
          }
          onAdminLoginSuccess(json.username || identifier.trim(), json.expiresAt);
          return;
        }
        if (json.role === 'pelanggan' && json.customer) {
          setServerDbAuth(json.token, 'pelanggan', sqlEngine);
          if (sqlEngine) {
            await syncFromServerSqlDb();
          }
          onCustomerLoginSuccess(json.customer, json.expiresAt);
          return;
        }
      }

      if (json.fallbackLocal) {
        const result = authenticateUnifiedLogin(identifier, secret, customers);
        if (!result) {
          setLocalError(
            'Akun atau kata sandi tidak valid. Gunakan admin / admin untuk operator, atau ID Pelanggan (mis. PLG-1001) dengan PIN 123456.'
          );
          return;
        }
        if (result.role === 'admin') {
          onAdminLoginSuccess(result.username);
          return;
        }
        onCustomerLoginSuccess(result.customer);
        return;
      }

      setLocalError(json.error || 'Username/ID Pelanggan atau password tidak sesuai.');
    } catch {
      const result = authenticateUnifiedLogin(identifier, secret, customers);
      if (result) {
        if (result.role === 'admin') {
          onAdminLoginSuccess(result.username);
        } else {
          onCustomerLoginSuccess(result.customer);
        }
        return;
      }
      setLocalError('Tidak dapat terhubung ke server autentikasi.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestCustomerReset = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = resetIdentifier.trim();
    if (!cleanId) return;
    setResetBusy(true);
    setResetNotice(null);
    try {
      const resp = await fetch('/api/auth/customer-reset-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: cleanId,
          brandName,
          urlPortal: getPortalLoginUrl(),
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        fallbackLocal?: boolean;
        message?: string;
        error?: string;
      };

      if (resp.ok && json.ok && !json.fallbackLocal) {
        setResetNotice({
          ok: true,
          text:
            json.message ||
            'Jika ID atau nomor terdaftar, ID Pelanggan dan password portal baru telah dikirim ke WhatsApp Anda.',
        });
        setResetIdentifier('');
        return;
      }

      if (json.fallbackLocal) {
        const localRes = localRequestPortalPinReset(cleanId);
        if (localRes && localRes.customer.phone && localRes.customer.phone !== '-') {
          const defaultWa = getDefaultWaSettings();
          const waRes = await sendResetAccountWa({
            phone: localRes.customer.phone,
            template: waSettings?.tplResetAkun || defaultWa.tplResetAkun || '',
            customerName: localRes.customer.fullName,
            customerCode: localRes.customer.customerCode,
            portalPin: localRes.portalPin,
            pppoePassword: localRes.customer.hotspotPassword || '-',
            packageName: localRes.customer.packageName,
            brandName,
          });
          await addWaLog(localRes.customer.ownerId || 'admin', {
            recipient: waRes.recipient || localRes.customer.phone,
            templateType: 'reset-akun',
            message: waRes.message,
            channel: waRes.ok ? 'baileys-bot' : 'wa-web',
            status: waRes.ok ? 'terkirim' : 'gagal',
            detail: waRes.ok
              ? `Reset akun mandiri ${localRes.customer.customerCode}`
              : waRes.error || 'Bot WA belum terhubung',
          }).catch(() => {});
        }
        setResetNotice({
          ok: true,
          text: 'Jika ID atau nomor terdaftar dan Bot WA aktif, ID Pelanggan serta password portal baru telah dikirim ke WhatsApp Anda.',
        });
        setResetIdentifier('');
        return;
      }

      setResetNotice({
        ok: false,
        text: json.error || 'Gagal memproses permintaan reset akun.',
      });
    } catch {
      setResetNotice({
        ok: false,
        text: 'Tidak dapat memproses permintaan reset akun saat ini. Silakan hubungi admin/kasir.',
      });
    } finally {
      setResetBusy(false);
    }
  };

  const handleGoogleClick = async () => {
    setLocalError(null);
    setGoogleLoading(true);
    try {
      await onGoogleLogin();
    } finally {
      setGoogleLoading(false);
    }
  };

  const displayError = localError || authError;

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="max-w-md w-full space-y-4">
        {onBackToWebsite && (
          <button
            type="button"
            onClick={onBackToWebsite}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Kembali ke Website Depan
          </button>
        )}

        <div className="bg-white border border-slate-200 rounded-xl p-7 space-y-6">
          <div className="space-y-1.5">
            <div className="text-base font-bold tracking-tight text-sky-700">{brandName}</div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight text-balance">
              Masuk Sistem &amp; Portal Pelanggan
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Masukkan username admin atau ID Pelanggan / PPPoE Anda. Sistem akan mengarahkan hak akses secara otomatis.
            </p>
          </div>

          {displayError && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
              {displayError}
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Username / ID Pelanggan / PPPoE
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="admin atau PLG-1001"
                  autoComplete="username"
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Password / PIN
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder="Masukkan password atau PIN"
                  autoComplete="current-password"
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <LogIn className="w-4 h-4" />
              {submitting ? 'Memeriksa...' : 'Masuk'}
            </button>

            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => {
                  setShowResetBox((prev) => !prev);
                  setResetNotice(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 hover:text-sky-900"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Lupa Password / Minta Reset Akun Portal via WA
              </button>
            </div>

            {!dbStatus?.hasAdminCredential && (
              <div className="pt-1 text-xs text-slate-500 space-y-1 text-center">
                <div>
                  Admin: <span className="font-mono font-semibold text-slate-700">admin</span> ·{' '}
                  <span className="font-mono font-semibold text-slate-700">admin</span>
                </div>
                <div>
                  Pelanggan: <span className="font-mono font-semibold text-slate-700">PLG-1001</span> · PIN{' '}
                  <span className="font-mono font-semibold text-slate-700">123456</span>
                </div>
              </div>
            )}
          </form>

          {showResetBox && (
            <form
              onSubmit={(e) => void handleRequestCustomerReset(e)}
              className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3"
            >
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-slate-900">
                  Minta Reset Akun Portal Pelanggan
                </div>
                <p className="text-[11px] text-slate-500">
                  ID Pelanggan &amp; password portal baru akan dikirim ke nomor WhatsApp terdaftar.
                </p>
              </div>
              {resetNotice && (
                <div
                  className={`p-2.5 text-[11px] rounded-lg border ${
                    resetNotice.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {resetNotice.text}
                </div>
              )}
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={resetIdentifier}
                  onChange={(e) => setResetIdentifier(e.target.value)}
                  placeholder="ID Pelanggan / PPPoE / No. WA"
                  className="flex-1 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                />
                <button
                  type="submit"
                  disabled={resetBusy}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {resetBusy ? 'Mengirim...' : 'Reset & Kirim WA'}
                </button>
              </div>
            </form>
          )}

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-200" />
            <span className="shrink-0 mx-3 text-xs text-slate-400">atau sinkronisasi cloud</span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          <button
            type="button"
            disabled={googleLoading}
            onClick={() => void handleGoogleClick()}
            className="w-full px-4 py-2.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {googleLoading ? 'Menghubungkan Google...' : 'Masuk dengan Akun Google (Firebase Cloud)'}
          </button>
        </div>
      </div>
    </div>
  );
};
