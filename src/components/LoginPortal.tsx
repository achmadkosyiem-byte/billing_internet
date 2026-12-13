import React, { useState } from 'react';
import { ArrowLeft, Lock, LogIn, User } from 'lucide-react';
import type { Customer } from '../types';
import type { DbStatusSummary } from './DatabaseSetupWizard';
import {
  authenticateUnifiedLogin,
  setServerDbAuth,
  syncFromServerSqlDb,
} from '../services/localStoreService';

interface LoginPortalProps {
  brandName?: string;
  dbStatus?: DbStatusSummary | null;
  customers?: Customer[];
  authError: string | null;
  onAdminLoginSuccess: (username: string, expiresAt?: number) => void;
  onCustomerLoginSuccess: (customer: Customer, expiresAt?: number) => void;
  onGoogleLogin: () => Promise<void>;
  onBackToWebsite?: () => void;
}

export const LoginPortal: React.FC<LoginPortalProps> = ({
  brandName = 'NusaNet Ops',
  dbStatus,
  customers,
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
