import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Database,
  Edit3,
  KeyRound,
  Loader2,
  Play,
  Plus,
  Power,
  RefreshCw,
  Router,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Users,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { subscribeRealtimeEvent } from '../services/realtimeClient';
import { buildAdminHeaders, parseApiJsonResponse, syncUsersToRadiusServer } from '../services/syncOrchestrator';
import type {
  ActiveModule,
  Customer,
  HotspotProfile,
  HotspotVoucher,
  MikrotikRouter,
  PppoeAccount,
  PppoeProfile,
  RadiusAcctSession,
  RadiusAuthLog,
  RadiusNasClientPublic,
  RadiusPublicConfig,
  RadiusSyncedUserSummary,
} from '../types';

interface RadiusViewProps {
  mikrotikRouters: MikrotikRouter[];
  pppoeProfiles: PppoeProfile[];
  pppoeAccounts: PppoeAccount[];
  customers: Customer[];
  hotspotProfiles: HotspotProfile[];
  hotspotVouchers: HotspotVoucher[];
  onNavigate?: (mod: ActiveModule) => void;
}

type RadiusTab = 'nas' | 'users' | 'sessions' | 'logs';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0m';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}j ${m}m`;
  if (m > 0) return `${m}m ${s}d`;
  return `${s}d`;
}

export const RadiusView: React.FC<RadiusViewProps> = ({
  mikrotikRouters,
  pppoeProfiles,
  pppoeAccounts,
  customers,
  hotspotProfiles,
  hotspotVouchers,
  onNavigate,
}) => {
  const [activeTab, setActiveTab] = useState<RadiusTab>('nas');
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<RadiusPublicConfig | null>(null);
  const [users, setUsers] = useState<RadiusSyncedUserSummary[]>([]);
  const [sessions, setSessions] = useState<RadiusAcctSession[]>([]);
  const [authLogs, setAuthLogs] = useState<RadiusAuthLog[]>([]);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const [togglingServer, setTogglingServer] = useState(false);
  const [syncingUsers, setSyncingUsers] = useState(false);

  // Filter states
  const [userSearch, setUserSearch] = useState('');
  const [userServiceFilter, setUserServiceFilter] = useState<'semua' | 'pppoe' | 'hotspot'>('semua');

  // Server & FreeRADIUS SQL settings modal
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [authPortInput, setAuthPortInput] = useState('1812');
  const [acctPortInput, setAcctPortInput] = useState('1813');
  const [coaPortInput, setCoaPortInput] = useState('3799');
  const [defaultRateInput, setDefaultRateInput] = useState('20M/20M');
  const [isolirProfileInput, setIsolirProfileInput] = useState('ISOLIR-POOL');
  const [isolirRateInput, setIsolirRateInput] = useState('64k/64k');
  const [isolirPoolInput, setIsolirPoolInput] = useState('pool-isolir');
  const [sqlEnabledInput, setSqlEnabledInput] = useState(false);
  const [sqlEngineInput, setSqlEngineInput] = useState<'mysql' | 'postgres'>('mysql');
  const [sqlHostInput, setSqlHostInput] = useState('127.0.0.1');
  const [sqlPortInput, setSqlPortInput] = useState('3306');
  const [sqlDatabaseInput, setSqlDatabaseInput] = useState('radius');
  const [sqlUserInput, setSqlUserInput] = useState('radius');
  const [sqlPasswordInput, setSqlPasswordInput] = useState('');

  // NAS Add/Edit Modal
  const [nasModalOpen, setNasModalOpen] = useState(false);
  const [editingNas, setEditingNas] = useState<RadiusNasClientPublic | null>(null);
  const [nasName, setNasName] = useState('');
  const [nasIp, setNasIp] = useState('');
  const [nasSecret, setNasSecret] = useState('');
  const [nasVendor, setNasVendor] = useState<'mikrotik' | 'other'>('mikrotik');
  const [nasRouterId, setNasRouterId] = useState('');
  const [nasCoaEnabled, setNasCoaEnabled] = useState(true);
  const [nasCoaPort, setNasCoaPort] = useState('3799');
  const [nasNotes, setNasNotes] = useState('');
  const [savingNas, setSavingNas] = useState(false);

  // Push MikroTik Modal
  const [pushModalOpen, setPushModalOpen] = useState(false);
  const [pushRouterId, setPushRouterId] = useState('');
  const [pushServerIp, setPushServerIp] = useState('');
  const [pushSecret, setPushSecret] = useState('');
  const [pushRouterPass, setPushRouterPass] = useState('');
  const [pushEnablePpp, setPushEnablePpp] = useState(true);
  const [pushEnableHotspot, setPushEnableHotspot] = useState(false);
  const [pushAutoNas, setPushAutoNas] = useState(true);
  const [pushBusy, setPushBusy] = useState(false);
  const [cliModalOpen, setCliModalOpen] = useState(false);

  // Test Auth State
  const [testUser, setTestUser] = useState('');
  const [testPass, setTestPass] = useState('');
  const [testNasIp, setTestNasIp] = useState('127.0.0.1');
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<{
    accepted: boolean;
    service: string;
    profile: string;
    rateLimit: string;
    framedPool: string;
    ipAddress: string;
    replyMessage: string;
  } | null>(null);

  // CoA Modal for active session
  const [coaTarget, setCoaTarget] = useState<RadiusAcctSession | null>(null);
  const [coaRateInput, setCoaRateInput] = useState('10M/10M');
  const [coaBusySessionId, setCoaBusySessionId] = useState<string | null>(null);

  const loadRadiusData = useCallback(async () => {
    try {
      const headers = await buildAdminHeaders();
      const [cfgResp, logsResp] = await Promise.all([
        fetch('/api/radius/config', { headers }),
        fetch('/api/radius/logs', { headers }),
      ]);
      const cfgJson = await parseApiJsonResponse<{
        ok?: boolean;
        config?: RadiusPublicConfig;
        error?: string;
      }>(cfgResp);
      const logsJson = await parseApiJsonResponse<{
        ok?: boolean;
        sessions?: RadiusAcctSession[];
        authLogs?: RadiusAuthLog[];
        users?: RadiusSyncedUserSummary[];
        error?: string;
      }>(logsResp);

      if (cfgJson.ok && cfgJson.config) {
        setConfig(cfgJson.config);
      }
      if (logsJson.ok) {
        setSessions(Array.isArray(logsJson.sessions) ? logsJson.sessions : []);
        setAuthLogs(Array.isArray(logsJson.authLogs) ? logsJson.authLogs : []);
        setUsers(Array.isArray(logsJson.users) ? logsJson.users : []);
      }
    } catch {
      // handled silently
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRadiusData();
    const unsub = subscribeRealtimeEvent<{
      config?: RadiusPublicConfig;
      sessions?: RadiusAcctSession[];
      authLogs?: RadiusAuthLog[];
      users?: RadiusSyncedUserSummary[];
    }>('radius:update', (payload) => {
      if (payload?.config) setConfig(payload.config);
      if (Array.isArray(payload?.sessions)) setSessions(payload.sessions);
      if (Array.isArray(payload?.authLogs)) setAuthLogs(payload.authLogs);
      if (Array.isArray(payload?.users)) setUsers(payload.users);
    });
    const timer = window.setInterval(() => {
      void loadRadiusData();
    }, 30000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, [loadRadiusData]);

  const openSettingsModal = () => {
    if (config) {
      setAuthPortInput(String(config.authPort));
      setAcctPortInput(String(config.acctPort));
      setCoaPortInput(String(config.coaPort));
      setDefaultRateInput(config.defaultRateLimit || '20M/20M');
      setIsolirProfileInput(config.isolirProfileName || 'ISOLIR-POOL');
      setIsolirRateInput(config.isolirRateLimit || '64k/64k');
      setIsolirPoolInput(config.isolirPool || 'pool-isolir');
      setSqlEnabledInput(config.freeRadiusSql.enabled);
      setSqlEngineInput(config.freeRadiusSql.engine);
      setSqlHostInput(config.freeRadiusSql.host || '127.0.0.1');
      setSqlPortInput(String(config.freeRadiusSql.port || 3306));
      setSqlDatabaseInput(config.freeRadiusSql.database || 'radius');
      setSqlUserInput(config.freeRadiusSql.userMasked ? '' : 'radius');
      setSqlPasswordInput('');
    }
    setSettingsModalOpen(true);
  };

  const handleToggleServer = async () => {
    if (!config) return;
    setTogglingServer(true);
    setFeedback(null);
    try {
      const headers = await buildAdminHeaders();
      const resp = await fetch('/api/radius/toggle', {
        method: 'POST',
        headers,
        body: JSON.stringify({ enabled: !config.enabled }),
      });
      const json = await parseApiJsonResponse<{
        ok?: boolean;
        config?: RadiusPublicConfig;
        message?: string;
        error?: string;
      }>(resp);
      if (json.config) setConfig(json.config);
      setFeedback({
        ok: Boolean(json.ok),
        message: json.message || json.error || 'Status server RADIUS diperbarui.',
      });
    } finally {
      setTogglingServer(false);
    }
  };

  const handleSyncUsers = async () => {
    setSyncingUsers(true);
    setFeedback(null);
    try {
      const res = await syncUsersToRadiusServer({
        pppoeProfiles,
        pppoeAccounts,
        customers,
        hotspotProfiles,
        hotspotVouchers,
      });
      setFeedback({ ok: res.ok, message: res.message });
      await loadRadiusData();
    } finally {
      setSyncingUsers(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setFeedback(null);
    try {
      const headers = await buildAdminHeaders();
      const resp = await fetch('/api/radius/config', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          authPort: Number(authPortInput),
          acctPort: Number(acctPortInput),
          coaPort: Number(coaPortInput),
          defaultRateLimit: defaultRateInput,
          isolirProfileName: isolirProfileInput,
          isolirRateLimit: isolirRateInput,
          isolirPool: isolirPoolInput,
          freeRadiusSql: {
            enabled: sqlEnabledInput,
            engine: sqlEngineInput,
            host: sqlHostInput,
            port: Number(sqlPortInput),
            database: sqlDatabaseInput,
            user: sqlUserInput,
            password: sqlPasswordInput,
          },
        }),
      });
      const json = await parseApiJsonResponse<{
        ok?: boolean;
        config?: RadiusPublicConfig;
        message?: string;
        error?: string;
      }>(resp);
      if (json.config) setConfig(json.config);
      if (json.ok) {
        setSettingsModalOpen(false);
      }
      setFeedback({
        ok: Boolean(json.ok),
        message: json.message || json.error || 'Pengaturan RADIUS disimpan.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const openAddNasModal = (nas?: RadiusNasClientPublic) => {
    if (nas) {
      setEditingNas(nas);
      setNasName(nas.name);
      setNasIp(nas.ipAddress);
      setNasSecret('');
      setNasVendor(nas.vendor);
      setNasRouterId(nas.mikrotikRouterId || '');
      setNasCoaEnabled(nas.coaEnabled);
      setNasCoaPort(String(nas.coaPort || 3799));
      setNasNotes(nas.notes || '');
    } else {
      setEditingNas(null);
      setNasName('');
      setNasIp('');
      setNasSecret('');
      setNasVendor('mikrotik');
      setNasRouterId('');
      setNasCoaEnabled(true);
      setNasCoaPort(String(config?.coaPort || 3799));
      setNasNotes('');
    }
    setNasModalOpen(true);
  };

  const handleSelectRouterForNas = (routerId: string) => {
    setNasRouterId(routerId);
    const router = mikrotikRouters.find((r) => r.id === routerId);
    if (router) {
      if (!nasName) setNasName(router.name);
      if (!nasIp) setNasIp(router.host);
    }
  };

  const handleSaveNas = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingNas(true);
    setFeedback(null);
    try {
      const headers = await buildAdminHeaders();
      const resp = await fetch('/api/radius/nas', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: editingNas?.id,
          name: nasName,
          ipAddress: nasIp,
          secret: nasSecret,
          vendor: nasVendor,
          mikrotikRouterId: nasRouterId || undefined,
          coaEnabled: nasCoaEnabled,
          coaPort: Number(nasCoaPort) || 3799,
          notes: nasNotes,
        }),
      });
      const json = await parseApiJsonResponse<{
        ok?: boolean;
        config?: RadiusPublicConfig;
        message?: string;
        error?: string;
      }>(resp);
      if (json.config) setConfig(json.config);
      if (json.ok) setNasModalOpen(false);
      setFeedback({
        ok: Boolean(json.ok),
        message: json.message || json.error || 'NAS berhasil disimpan.',
      });
    } finally {
      setSavingNas(false);
    }
  };

  const handleDeleteNas = async (id: string) => {
    setFeedback(null);
    const headers = await buildAdminHeaders();
    const resp = await fetch(`/api/radius/nas/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers,
    });
    const json = await parseApiJsonResponse<{
      ok?: boolean;
      config?: RadiusPublicConfig;
      message?: string;
      error?: string;
    }>(resp);
    if (json.config) setConfig(json.config);
    setFeedback({
      ok: Boolean(json.ok),
      message: json.message || json.error || 'NAS dihapus.',
    });
  };

  const openPushMikrotikModal = (nas?: RadiusNasClientPublic) => {
    const matchedRouter =
      mikrotikRouters.find(
        (r) =>
          (nas?.mikrotikRouterId && r.id === nas.mikrotikRouterId) ||
          (nas && r.host === nas.ipAddress)
      ) || mikrotikRouters[0];
    setPushRouterId(matchedRouter?.id || '');
    setPushServerIp(window.location.hostname || '');
    setPushSecret('');
    setPushRouterPass('');
    setPushEnablePpp(true);
    setPushEnableHotspot(false);
    setPushAutoNas(true);
    setPushModalOpen(true);
  };

  const handlePushToMikrotik = async (e: React.FormEvent) => {
    e.preventDefault();
    const router = mikrotikRouters.find((r) => r.id === pushRouterId);
    if (!router) {
      setFeedback({ ok: false, message: 'Pilih router MikroTik tujuan terlebih dahulu.' });
      return;
    }
    setPushBusy(true);
    setFeedback(null);
    try {
      const headers = await buildAdminHeaders();
      const resp = await fetch('/api/radius/mikrotik-push', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          routerId: router.id,
          routerName: router.name,
          host: router.host,
          port: router.apiPort,
          apiPort: router.apiPort,
          apiMode: router.apiMode,
          username: router.username,
          password: pushRouterPass || undefined,
          serverAddress: pushServerIp.trim(),
          secret: pushSecret.trim() || undefined,
          authPort: config?.authPort || 1812,
          acctPort: config?.acctPort || 1813,
          coaPort: config?.coaPort || 3799,
          enablePppAaa: pushEnablePpp,
          enableHotspotRadius: pushEnableHotspot,
          autoRegisterNas: pushAutoNas,
        }),
      });
      const json = await parseApiJsonResponse<{
        ok?: boolean;
        config?: RadiusPublicConfig;
        message?: string;
        error?: string;
      }>(resp);
      if (json.config) setConfig(json.config);
      if (json.ok) setPushModalOpen(false);
      setFeedback({
        ok: Boolean(json.ok),
        message: json.message || json.error || 'Konfigurasi RADIUS diterapkan ke MikroTik.',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleRunTestAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestBusy(true);
    setTestResult(null);
    try {
      const headers = await buildAdminHeaders();
      const resp = await fetch('/api/radius/test-auth', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          username: testUser,
          password: testPass,
          nasIp: testNasIp || '127.0.0.1',
        }),
      });
      const json = await parseApiJsonResponse<{
        ok?: boolean;
        accepted?: boolean;
        service?: string;
        profile?: string;
        rateLimit?: string;
        framedPool?: string;
        ipAddress?: string;
        replyMessage?: string;
        logs?: RadiusAuthLog[];
        error?: string;
      }>(resp);
      setTestResult({
        accepted: Boolean(json.accepted),
        service: json.service || 'unknown',
        profile: json.profile || '-',
        rateLimit: json.rateLimit || '-',
        framedPool: json.framedPool || '-',
        ipAddress: json.ipAddress || '-',
        replyMessage: json.replyMessage || json.error || 'Tidak ada balasan.',
      });
      if (Array.isArray(json.logs)) {
        setAuthLogs(json.logs);
      }
    } finally {
      setTestBusy(false);
    }
  };

  const handleSendCoa = async (
    session: RadiusAcctSession,
    action: 'disconnect' | 'coa_rate',
    rateLimit?: string
  ) => {
    setCoaBusySessionId(session.sessionId);
    setFeedback(null);
    try {
      const headers = await buildAdminHeaders();
      const resp = await fetch('/api/radius/coa', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          nasIp: session.nasIp,
          username: session.username,
          sessionId: session.sessionId,
          framedIp: session.framedIp,
          action,
          rateLimit,
        }),
      });
      const json = await parseApiJsonResponse<{
        ok?: boolean;
        message?: string;
        error?: string;
      }>(resp);
      setFeedback({
        ok: Boolean(json.ok),
        message: json.message || json.error || 'Perintah CoA selesai.',
      });
      if (json.ok) {
        setCoaTarget(null);
        await loadRadiusData();
      }
    } finally {
      setCoaBusySessionId(null);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (userServiceFilter !== 'semua' && u.service !== userServiceFilter) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        u.customerName.toLowerCase().includes(q) ||
        u.profile.toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, userServiceFilter]);

  const terminalSnippet = useMemo(() => {
    const serverAddr = pushServerIp.trim() || window.location.hostname || 'IP_SERVER_IQOMEDIA';
    const authP = config?.authPort || 1812;
    const acctP = config?.acctPort || 1813;
    const coaP = config?.coaPort || 3799;
    const sec = pushSecret.trim() || 'SECRET_RADIUS_ANDA';
    return `/radius add address=${serverAddr} secret="${sec}" service=ppp,hotspot authentication-port=${authP} accounting-port=${acctP} timeout=3000ms comment="IQO MEDIA RADIUS"
/radius incoming set accept=yes port=${coaP}
/ppp aaa set use-radius=yes accounting=yes`;
  }, [pushServerIp, pushSecret, config]);

  if (loading && !config) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 flex items-center justify-center gap-2 text-sm text-slate-600">
        <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
        Memuat konfigurasi server RADIUS...
      </div>
    );
  }

  const isRunning = Boolean(config?.runtime.authListening && config?.runtime.acctListening);

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            feedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span className="font-medium">{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 rounded hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {config?.runtime.lastError && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 px-4 py-3 rounded-xl text-xs flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
          <span>Peringatan Daemon UDP RADIUS: {config.runtime.lastError}</span>
        </div>
      )}

      {/* Top Status & Control Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border ${
                isRunning
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${isRunning ? 'bg-emerald-500' : 'bg-slate-400'}`}
              />
              {isRunning ? 'Server RADIUS Aktif (UDP Listening)' : 'Server RADIUS Nonaktif'}
            </span>
            <span className="text-xs font-mono text-slate-600 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-md">
              Auth :{config?.authPort || 1812} · Acct :{config?.acctPort || 1813} · CoA :
              {config?.coaPort || 3799}
            </span>
            {config?.freeRadiusSql.enabled && (
              <span className="inline-flex items-center gap-1 text-xs font-medium bg-sky-50 text-sky-700 border border-sky-200 px-2.5 py-1 rounded-md">
                <Database className="w-3.5 h-3.5" />
                FreeRADIUS {config.freeRadiusSql.engine.toUpperCase()} Sync
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={syncingUsers}
            onClick={() => void handleSyncUsers()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded-lg transition-colors disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingUsers ? 'animate-spin' : ''}`} />
            {syncingUsers ? 'Menyinkronkan...' : 'Sync User PPPoE & Hotspot'}
          </button>
          <button
            type="button"
            onClick={openSettingsModal}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
            Pengaturan Port & SQL
          </button>
          <button
            type="button"
            disabled={togglingServer}
            onClick={() => void handleToggleServer()}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors disabled:opacity-60 ${
              config?.enabled
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
          >
            {togglingServer ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Power className="w-3.5 h-3.5" />
            )}
            {config?.enabled ? 'Matikan Server RADIUS' : 'Aktifkan Server RADIUS'}
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Client NAS Terdaftar</span>
            <Router className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">
            {config?.nasClients.length || 0}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Router MikroTik / NAS diizinkan</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Akun Terdaftar di RADIUS</span>
            <Users className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">{users.length}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {users.filter((u) => u.service === 'pppoe').length} PPPoE ·{' '}
            {users.filter((u) => u.service === 'hotspot').length} Voucher
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Sesi Online (Accounting)</span>
            <Activity className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">{sessions.length}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Siap Disconnect / CoA 3799</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Status Isolir Otomatis</span>
            <ShieldCheck className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">
            {users.filter((u) => u.status === 'isolir').length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Rate: {config?.isolirRateLimit || '64k/64k'}
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'nas', label: 'Client NAS & Push MikroTik' },
            { id: 'users', label: `Direktori User (${users.length})` },
            { id: 'sessions', label: `Sesi Aktif CoA (${sessions.length})` },
            { id: 'logs', label: `Log & Uji Auth (${authLogs.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as RadiusTab)}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors ${
                activeTab === tab.id
                  ? 'bg-sky-600 text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'nas' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCliModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
            >
              <Terminal className="w-3.5 h-3.5" />
              Skrip Terminal MikroTik
            </button>
            <button
              type="button"
              onClick={() => openPushMikrotikModal()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-sky-700 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded-lg"
            >
              <Send className="w-3.5 h-3.5" />
              Push ke MikroTik
            </button>
            <button
              type="button"
              onClick={() => openAddNasModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Client NAS
            </button>
          </div>
        )}
      </div>

      {/* TAB 1: NAS CLIENTS */}
      {activeTab === 'nas' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {!config?.nasClients.length ? (
            <div className="p-10 text-center space-y-3">
              <Router className="w-9 h-9 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-800">
                Belum ada Client NAS RADIUS yang didaftarkan
              </div>
              <p className="text-xs text-slate-500">
                Tambahkan IP Router MikroTik (atau 0.0.0.0) lalu klik Push ke MikroTik.
              </p>
              <div className="flex justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => openAddNasModal()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg"
                >
                  + Tambah Client NAS
                </button>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('mikrotik')}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    Kelola Router MikroTik
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-3 px-4 font-semibold">Nama NAS / Router</th>
                    <th className="py-3 px-4 font-semibold">IP Address NAS</th>
                    <th className="py-3 px-4 font-semibold">Shared Secret</th>
                    <th className="py-3 px-4 font-semibold">CoA / Disconnect</th>
                    <th className="py-3 px-4 font-semibold">Catatan</th>
                    <th className="py-3 px-4 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {config.nasClients.map((nas) => (
                    <tr key={nas.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-medium text-slate-900">
                        <div>{nas.name}</div>
                        <div className="text-[11px] text-slate-400 uppercase">{nas.vendor}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-700">{nas.ipAddress}</td>
                      <td className="py-3 px-4 font-mono text-slate-600">
                        {nas.secretMasked || '******'}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium ${
                            nas.coaEnabled
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {nas.coaEnabled ? `Aktif (UDP ${nas.coaPort})` : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-500 max-w-[220px] truncate">
                        {nas.notes || '-'}
                      </td>
                      <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openPushMikrotikModal(nas)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded"
                        >
                          <Send className="w-3 h-3" />
                          Push MikroTik
                        </button>
                        <button
                          type="button"
                          onClick={() => openAddNasModal(nas)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                        >
                          <Edit3 className="w-3 h-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteNas(nas.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SYNCED USERS */}
      {activeTab === 'users' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Cari username, kode voucher, atau nama pelanggan..."
                className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <div className="flex items-center gap-2">
              {(['semua', 'pppoe', 'hotspot'] as const).map((svc) => (
                <button
                  key={svc}
                  type="button"
                  onClick={() => setUserServiceFilter(svc)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg capitalize ${
                    userServiceFilter === svc
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {svc}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-3 px-4 font-semibold">Username / Kode</th>
                  <th className="py-3 px-4 font-semibold">Layanan</th>
                  <th className="py-3 px-4 font-semibold">Pelanggan / Keterangan</th>
                  <th className="py-3 px-4 font-semibold">Profil</th>
                  <th className="py-3 px-4 font-semibold">Mikrotik-Rate-Limit</th>
                  <th className="py-3 px-4 font-semibold">Pool / IP</th>
                  <th className="py-3 px-4 font-semibold">Status RADIUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      Belum ada akun tersinkron. Klik tombol "Sync User PPPoE & Hotspot" di atas.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => (
                    <tr key={`${u.service}:${u.username}`} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">
                        {u.username}
                      </td>
                      <td className="py-2.5 px-4 uppercase font-medium text-slate-600">
                        {u.service}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{u.customerName}</td>
                      <td className="py-2.5 px-4 text-slate-600">{u.profile}</td>
                      <td className="py-2.5 px-4 font-mono text-sky-700">{u.rateLimit || '-'}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-500">
                        {u.ipAddress && u.ipAddress !== 'Dinamis'
                          ? u.ipAddress
                          : u.framedPool || 'Dinamis'}
                      </td>
                      <td className="py-2.5 px-4">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold ${
                            u.status === 'aktif'
                              ? 'bg-emerald-50 text-emerald-700'
                              : u.status === 'isolir'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {u.status === 'aktif'
                            ? 'Aktif (Accept)'
                            : u.status === 'isolir'
                              ? 'Isolir (Rate Limit)'
                              : 'Kadaluarsa (Reject)'}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: ACTIVE SESSIONS (ACCOUNTING + COA) */}
      {activeTab === 'sessions' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {sessions.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Activity className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-800">
                Belum ada sesi Accounting aktif
              </div>
              <p className="text-xs text-slate-500">
                Sesi PPPoE / Hotspot aktif melalui RADIUS akan muncul di sini.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-3 px-4 font-semibold">Username</th>
                    <th className="py-3 px-4 font-semibold">NAS IP</th>
                    <th className="py-3 px-4 font-semibold">Framed IP / MAC</th>
                    <th className="py-3 px-4 font-semibold">Rate Limit</th>
                    <th className="py-3 px-4 font-semibold">Durasi</th>
                    <th className="py-3 px-4 font-semibold">Traffic (Up / Down)</th>
                    <th className="py-3 px-4 font-semibold text-right">Kontrol CoA 3799</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sessions.map((s) => (
                    <tr key={s.sessionId} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                        {s.username}
                        <div className="text-[10px] font-normal text-slate-400">
                          ID: {s.sessionId}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-700">{s.nasIp}</td>
                      <td className="py-3 px-4 font-mono text-slate-600">
                        <div>{s.framedIp}</div>
                        <div className="text-[11px] text-slate-400">{s.callingStationId}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-sky-700">{s.rateLimit}</td>
                      <td className="py-3 px-4 text-slate-700">{formatDuration(s.sessionTimeSec)}</td>
                      <td className="py-3 px-4 font-mono text-slate-600">
                        {formatBytes(s.inputOctets)} / {formatBytes(s.outputOctets)}
                      </td>
                      <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setCoaTarget(s);
                            setCoaRateInput(s.rateLimit || '10M/10M');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded"
                        >
                          <Zap className="w-3 h-3" />
                          CoA Speed
                        </button>
                        <button
                          type="button"
                          disabled={coaBusySessionId === s.sessionId}
                          onClick={() => void handleSendCoa(s, 'disconnect')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded disabled:opacity-60"
                        >
                          <WifiOff className="w-3 h-3" />
                          Disconnect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: AUTH LOGS & TEST SIMULATOR */}
      {activeTab === 'logs' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleRunTestAuth}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <KeyRound className="w-4 h-4 text-sky-600" />
              Uji Autentikasi RADIUS
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Username PPPoE / Kode Voucher
                </label>
                <input
                  type="text"
                  required
                  value={testUser}
                  onChange={(e) => setTestUser(e.target.value)}
                  placeholder="mis. budi@iqomedia"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                <input
                  type="text"
                  value={testPass}
                  onChange={(e) => setTestPass(e.target.value)}
                  placeholder="Password PPPoE / Voucher"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  NAS IP (Opsional)
                </label>
                <input
                  type="text"
                  value={testNasIp}
                  onChange={(e) => setTestNasIp(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={testBusy}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-60"
            >
              {testBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              Uji Access-Request
            </button>

            {testResult && (
              <div
                className={`p-3 rounded-lg border text-xs space-y-1 ${
                  testResult.accepted
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-rose-50 border-rose-200 text-rose-950'
                }`}
              >
                <div className="font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {testResult.accepted ? 'Access-Accept' : 'Access-Reject'}
                </div>
                <div>Pesan: {testResult.replyMessage}</div>
                {testResult.accepted && (
                  <div className="font-mono text-[11px] pt-1 space-y-0.5">
                    <div>Mikrotik-Rate-Limit = {testResult.rateLimit}</div>
                    <div>Framed-Pool = {testResult.framedPool || '-'}</div>
                    <div>Framed-IP-Address = {testResult.ipAddress || 'Dinamis'}</div>
                  </div>
                )}
              </div>
            )}
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">
                Riwayat Access-Request RADIUS Terbaru
              </span>
              <button
                type="button"
                onClick={() => void loadRadiusData()}
                className="text-xs text-sky-700 hover:underline"
              >
                Muat Ulang
              </button>
            </div>
            <div className="overflow-x-auto max-h-[440px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 font-semibold">Waktu</th>
                    <th className="py-2.5 px-3 font-semibold">Username</th>
                    <th className="py-2.5 px-3 font-semibold">NAS / Metode</th>
                    <th className="py-2.5 px-3 font-semibold">Hasil</th>
                    <th className="py-2.5 px-3 font-semibold">Rate / Keterangan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {authLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        Belum ada log autentikasi masuk.
                      </td>
                    </tr>
                  ) : (
                    authLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                          {new Date(log.timestamp).toLocaleTimeString('id-ID')}
                        </td>
                        <td className="py-2 px-3 font-mono font-medium text-slate-900">
                          {log.username}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-600">
                          {log.nasIp} ({log.authType})
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              log.result === 'Accept'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {log.result}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          <span className="font-mono text-sky-700 mr-1.5">{log.rateLimit}</span>
                          <span>{log.replyMessage}</span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: SERVER PORT & FREERADIUS SQL SETTINGS */}
      {settingsModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Pengaturan Port UDP RADIUS, Isolir & FreeRADIUS SQL
              </h3>
              <button type="button" onClick={() => setSettingsModalOpen(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handleSaveSettings} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Port Auth (UDP)</label>
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={authPortInput}
                    onChange={(e) => setAuthPortInput(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Port Acct (UDP)</label>
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={acctPortInput}
                    onChange={(e) => setAcctPortInput(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Port CoA (UDP)</label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={coaPortInput}
                    onChange={(e) => setCoaPortInput(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Rate Limit Default
                  </label>
                  <input
                    type="text"
                    value={defaultRateInput}
                    onChange={(e) => setDefaultRateInput(e.target.value)}
                    placeholder="20M/20M"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Rate Limit Isolir Tagihan
                  </label>
                  <input
                    type="text"
                    value={isolirRateInput}
                    onChange={(e) => setIsolirRateInput(e.target.value)}
                    placeholder="64k/64k"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Nama Profil Isolir
                  </label>
                  <input
                    type="text"
                    value={isolirProfileInput}
                    onChange={(e) => setIsolirProfileInput(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Framed-Pool Isolir
                  </label>
                  <input
                    type="text"
                    value={isolirPoolInput}
                    onChange={(e) => setIsolirPoolInput(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="border-t border-slate-200 pt-4 space-y-3">
                <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sqlEnabledInput}
                    onChange={(e) => setSqlEnabledInput(e.target.checked)}
                    className="rounded border-slate-300 text-sky-600"
                  />
                  Sinkronkan juga ke database eksternal FreeRADIUS (tabel radcheck & radreply)
                </label>

                {sqlEnabledInput && (
                  <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Engine SQL</label>
                      <select
                        value={sqlEngineInput}
                        onChange={(e) => {
                          const next = e.target.value as 'mysql' | 'postgres';
                          setSqlEngineInput(next);
                          setSqlPortInput(next === 'postgres' ? '5432' : '3306');
                        }}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      >
                        <option value="mysql">MySQL / MariaDB</option>
                        <option value="postgres">PostgreSQL</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Host & Port</label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={sqlHostInput}
                          onChange={(e) => setSqlHostInput(e.target.value)}
                          placeholder="127.0.0.1"
                          className="flex-1 px-3 py-2 border border-slate-200 rounded-lg bg-white"
                        />
                        <input
                          type="number"
                          value={sqlPortInput}
                          onChange={(e) => setSqlPortInput(e.target.value)}
                          className="w-20 px-2 py-2 border border-slate-200 rounded-lg bg-white font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Nama Database</label>
                      <input
                        type="text"
                        value={sqlDatabaseInput}
                        onChange={(e) => setSqlDatabaseInput(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Username SQL {config?.freeRadiusSql.userMasked ? '(kosongkan jika tetap)' : ''}
                      </label>
                      <input
                        type="text"
                        value={sqlUserInput}
                        onChange={(e) => setSqlUserInput(e.target.value)}
                        placeholder={
                          config?.freeRadiusSql.userMasked
                            ? `Tersimpan (${config.freeRadiusSql.userMasked})`
                            : 'radius'
                        }
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block font-medium text-slate-700 mb-1">
                        Password SQL (kosongkan jika tidak mengubah)
                      </label>
                      <input
                        type="password"
                        value={sqlPasswordInput}
                        onChange={(e) => setSqlPasswordInput(e.target.value)}
                        placeholder={
                          config?.freeRadiusSql.hasPassword ? 'Tersimpan aman di server' : 'Password DB'
                        }
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSettingsModalOpen(false)}
                  className="px-4 py-2 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg font-medium"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-4 py-2 text-white bg-sky-600 hover:bg-sky-700 rounded-lg font-semibold disabled:opacity-60"
                >
                  {savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD/EDIT NAS */}
      {nasModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {editingNas ? 'Edit Client NAS RADIUS' : 'Tambah Client NAS RADIUS'}
              </h3>
              <button type="button" onClick={() => setNasModalOpen(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handleSaveNas} className="p-5 space-y-3 text-xs">
              {mikrotikRouters.length > 0 && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Tautkan Router MikroTik (Opsional)
                  </label>
                  <select
                    value={nasRouterId}
                    onChange={(e) => handleSelectRouterForNas(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">-- Input manual / semua NAS --</option>
                    {mikrotikRouters.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.host})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nama NAS *</label>
                <input
                  type="text"
                  required
                  value={nasName}
                  onChange={(e) => setNasName(e.target.value)}
                  placeholder="mis. CCR-Core-Utara"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  IP Address NAS / Router * (atau 0.0.0.0)
                </label>
                <input
                  type="text"
                  required
                  value={nasIp}
                  onChange={(e) => setNasIp(e.target.value)}
                  placeholder="10.10.1.1 atau 0.0.0.0"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Shared Secret {editingNas ? '(kosongkan jika tetap)' : '*'}
                </label>
                <input
                  type="password"
                  required={!editingNas}
                  value={nasSecret}
                  onChange={(e) => setNasSecret(e.target.value)}
                  placeholder={editingNas ? 'Secret tersimpan aman' : 'Minimal 6 karakter'}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Vendor</label>
                  <select
                    value={nasVendor}
                    onChange={(e) => setNasVendor(e.target.value as 'mikrotik' | 'other')}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="mikrotik">MikroTik RouterOS</option>
                    <option value="other">Lainnya (RFC Standard)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Port CoA Incoming</label>
                  <input
                    type="number"
                    value={nasCoaPort}
                    onChange={(e) => setNasCoaPort(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={nasCoaEnabled}
                  onChange={(e) => setNasCoaEnabled(e.target.checked)}
                />
                Aktifkan Disconnect & CoA (UDP {nasCoaPort || 3799})
              </label>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Catatan</label>
                <input
                  type="text"
                  value={nasNotes}
                  onChange={(e) => setNasNotes(e.target.value)}
                  placeholder="Opsional"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNasModalOpen(false)}
                  className="px-4 py-2 text-slate-700 bg-slate-100 rounded-lg font-medium"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingNas}
                  className="px-4 py-2 text-white bg-sky-600 hover:bg-sky-700 rounded-lg font-semibold disabled:opacity-60"
                >
                  {savingNas ? 'Menyimpan...' : 'Simpan NAS'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: PUSH KONFIGURASI RADIUS KE MIKROTIK */}
      {pushModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Terapkan Konfigurasi RADIUS ke MikroTik
              </h3>
              <button type="button" onClick={() => setPushModalOpen(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handlePushToMikrotik} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Router MikroTik Tujuan *
                </label>
                <select
                  required
                  value={pushRouterId}
                  onChange={(e) => setPushRouterId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">-- Pilih Router MikroTik --</option>
                  {mikrotikRouters.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.host}:{r.apiPort})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  IP Server RADIUS ini (yang bisa dihubungi MikroTik) *
                </label>
                <input
                  type="text"
                  required
                  value={pushServerIp}
                  onChange={(e) => setPushServerIp(e.target.value)}
                  placeholder="mis. 103.xx.xx.xx atau IP VPS/Lokal"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Shared Secret RADIUS *
                  </label>
                  <input
                    type="password"
                    value={pushSecret}
                    onChange={(e) => setPushSecret(e.target.value)}
                    placeholder="Secret untuk NAS (atau pakai yg tersimpan)"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Password API Router (jika belum tersimpan)
                  </label>
                  <input
                    type="password"
                    value={pushRouterPass}
                    onChange={(e) => setPushRouterPass(e.target.value)}
                    placeholder="Kosongkan jika sandi router sudah disimpan"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pushEnablePpp}
                    onChange={(e) => setPushEnablePpp(e.target.checked)}
                  />
                  Aktifkan RADIUS & Accounting pada PPPoE (/ppp aaa set use-radius=yes)
                </label>
                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pushEnableHotspot}
                    onChange={(e) => setPushEnableHotspot(e.target.checked)}
                  />
                  Aktifkan RADIUS pada profil Hotspot MikroTik
                </label>
                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pushAutoNas}
                    onChange={(e) => setPushAutoNas(e.target.checked)}
                  />
                  Daftarkan otomatis router ini ke Client NAS RADIUS
                </label>
              </div>

              <div className="bg-slate-900 text-slate-100 rounded-xl p-3 font-mono text-[11px] overflow-x-auto">
                <div className="text-slate-400 mb-1"># Perintah RouterOS yang diterapkan:</div>
                <pre className="whitespace-pre-wrap">{terminalSnippet}</pre>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPushModalOpen(false)}
                  className="px-4 py-2 text-slate-700 bg-slate-100 rounded-lg font-medium"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={pushBusy}
                  className="px-4 py-2 text-white bg-sky-600 hover:bg-sky-700 rounded-lg font-semibold disabled:opacity-60"
                >
                  {pushBusy ? 'Mengirim ke Router...' : 'Push Konfigurasi Sekarang'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: COA CHANGE RATE */}
      {coaTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-sm">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Ubah Speed Dinamis (CoA UDP 3799)
              </h3>
              <button type="button" onClick={() => setCoaTarget(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                Pelanggan: <span className="font-mono font-semibold">{coaTarget.username}</span> (
                {coaTarget.nasIp})
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Mikrotik-Rate-Limit Baru
                </label>
                <input
                  type="text"
                  value={coaRateInput}
                  onChange={(e) => setCoaRateInput(e.target.value)}
                  placeholder="mis. 10M/10M atau 64k/64k"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCoaTarget(null)}
                  className="px-4 py-2 bg-slate-100 text-slate-700 rounded-lg font-medium"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={coaBusySessionId === coaTarget.sessionId}
                  onClick={() => void handleSendCoa(coaTarget, 'coa_rate', coaRateInput)}
                  className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-lg font-semibold disabled:opacity-60"
                >
                  Kirim CoA-Request
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: MIKROTIK TERMINAL SCRIPT */}
      {cliModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Skrip Manual Terminal RouterOS MikroTik
              </h3>
              <button type="button" onClick={() => setCliModalOpen(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-600">
                Jika router tidak bisa diakses via API dari server cloud, jalankan perintah ini di
                New Terminal Winbox MikroTik Anda:
              </p>
              <pre className="bg-slate-900 text-emerald-300 p-4 rounded-xl font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                {terminalSnippet}
              </pre>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setCliModalOpen(false)}
                  className="px-4 py-2 bg-slate-900 text-white rounded-lg font-semibold"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
