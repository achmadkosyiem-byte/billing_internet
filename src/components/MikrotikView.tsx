import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  KeyRound,
  MapPin,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { deleteMikrotikRouter, saveMikrotikRouter } from '../services/firestoreService';
import {
  fetchMikrotikIpPools,
  fetchSavedMikrotikRouterIds,
  getCachedRouterIpPools,
  saveRouterCredentialToServer,
} from '../services/syncOrchestrator';
import type {
  ActiveModule,
  HotspotVoucher,
  MikrotikApiMode,
  MikrotikRouter,
  NetworkNode,
  PppoeAccount,
  PppoeProfile,
} from '../types';

interface MikrotikViewProps {
  uid: string;
  routers: MikrotikRouter[];
  pppoeAccounts: PppoeAccount[];
  vouchers: HotspotVoucher[];
  nodes?: NetworkNode[];
  pppoeProfiles?: PppoeProfile[];
  onNavigate?: (mod: ActiveModule) => void;
}

export const MikrotikView: React.FC<MikrotikViewProps> = ({
  uid,
  routers,
  pppoeAccounts,
  vouchers,
  nodes = [],
  pppoeProfiles = [],
  onNavigate,
}) => {
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const [apiMode, setApiMode] = useState<MikrotikApiMode>('routeros-api');
  const [apiPort, setApiPort] = useState(8728);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [routerOsVersion, setRouterOsVersion] = useState<'v7' | 'v6'>('v7');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [testPasswords, setTestPasswords] = useState<Record<string, string>>({});
  const [savedCredIds, setSavedCredIds] = useState<string[]>([]);
  const [poolCounts, setPoolCounts] = useState<Record<string, number>>({});
  const [probeBanner, setProbeBanner] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    void fetchSavedMikrotikRouterIds().then(setSavedCredIds);
  }, []);

  useEffect(() => {
    const counts: Record<string, number> = {};
    routers.forEach((r) => {
      counts[r.id] = getCachedRouterIpPools(r.id).length;
    });
    setPoolCounts(counts);
  }, [routers]);

  const activePppoeCount = pppoeAccounts.filter((p) => p.status === 'aktif').length;
  const activeHotspotCount = vouchers.filter((v) => v.status === 'terpakai').length;

  const openAddModal = () => {
    setEditingId(undefined);
    setName('');
    setHost('');
    setApiMode('routeros-api');
    setApiPort(8728);
    setUsername('noc_iqomedia');
    setPassword('');
    setRouterOsVersion('v7');
    setNotes('');
    setShowModal(true);
  };

  const openEditModal = (router: MikrotikRouter) => {
    setEditingId(router.id);
    setName(router.name);
    setHost(router.host);
    setApiMode(router.apiMode);
    setApiPort(router.apiPort);
    setUsername(router.username);
    setPassword('');
    setRouterOsVersion(router.routerOsVersion);
    setNotes(router.notes);
    setShowModal(true);
  };

  const handleSaveRouter = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setProbeBanner(null);
    try {
      const existing = routers.find((r) => r.id === editingId);
      const savedRouterId = await saveMikrotikRouter(
        uid,
        {
          name: name.trim(),
          host: host.trim(),
          apiPort: Number(apiPort) || 8728,
          apiMode,
          username: username.trim() || 'admin',
          routerOsVersion,
          status: existing?.status || 'terputus',
          lastLatencyMs: existing?.lastLatencyMs || 0,
          identity: existing?.identity || name.trim(),
          activePppoe: activePppoeCount,
          activeHotspot: activeHotspotCount,
          notes: notes.trim(),
        },
        editingId,
        nodes
      );
      if (password.trim()) {
        setTestPasswords((prev) => ({
          ...prev,
          [savedRouterId]: password,
          [host.trim()]: password,
        }));
        const credRes = await saveRouterCredentialToServer(
          savedRouterId,
          username.trim() || 'admin',
          password
        );
        if (credRes.ok) {
          setSavedCredIds((prev) =>
            prev.includes(savedRouterId) ? prev : [...prev, savedRouterId]
          );
          void fetchMikrotikIpPools(
            {
              id: savedRouterId,
              name: name.trim(),
              host: host.trim(),
              apiPort: Number(apiPort) || 8728,
              apiMode,
              username: username.trim() || 'admin',
              routerOsVersion,
              status: existing?.status || 'terputus',
              lastLatencyMs: existing?.lastLatencyMs || 0,
              identity: existing?.identity || name.trim(),
              activePppoe: activePppoeCount,
              activeHotspot: activeHotspotCount,
              notes: notes.trim(),
              ownerId: uid,
            },
            { password }
          ).then((poolRes) => {
            if (poolRes.ok) {
              setPoolCounts((prev) => ({ ...prev, [savedRouterId]: poolRes.pools.length }));
            }
          });
          setProbeBanner({
            ok: true,
            message: `Router "${name.trim()}" & password API berhasil disimpan di server untuk sinkronisasi otomatis.`,
          });
        } else {
          setProbeBanner({
            ok: false,
            message: `Router disimpan, tetapi password API gagal tersimpan: ${credRes.message}`,
          });
        }
      }
      setShowModal(false);
    } finally {
      setSaving(false);
    }
  };

  const handleSavePasswordOnly = async (router: MikrotikRouter) => {
    const pw = (testPasswords[router.id] || '').trim();
    if (!pw) return;
    const res = await saveRouterCredentialToServer(router.id, router.username, pw);
    if (res.ok) {
      setSavedCredIds((prev) => (prev.includes(router.id) ? prev : [...prev, router.id]));
      setTestPasswords((prev) => ({ ...prev, [router.id]: '' }));
      const poolRes = await fetchMikrotikIpPools(router, { password: pw });
      if (poolRes.ok) {
        setPoolCounts((prev) => ({ ...prev, [router.id]: poolRes.pools.length }));
        setProbeBanner({
          ok: true,
          message: `${res.message} · ${poolRes.pools.length} IP Pool berhasil diambil dari ${router.name}.`,
        });
        return;
      }
    }
    setProbeBanner({ ok: res.ok, message: res.message });
  };

  const handleTestConnection = async (router: MikrotikRouter) => {
    setTestingId(router.id);
    setProbeBanner(null);
    try {
      const enteredPass = testPasswords[router.id] || testPasswords[router.host] || '';
      if (enteredPass) {
        const credRes = await saveRouterCredentialToServer(router.id, router.username, enteredPass);
        if (credRes.ok) {
          setSavedCredIds((prev) => (prev.includes(router.id) ? prev : [...prev, router.id]));
        }
      }
      const resp = await fetch('/api/mikrotik/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: router.host,
          port: router.apiPort,
          apiMode: router.apiMode,
          username: router.username,
          password: enteredPass,
        }),
      });
      const result = (await resp.json()) as {
        ok: boolean;
        latencyMs: number;
        identity?: string;
        message: string;
      };
      await saveMikrotikRouter(
        uid,
        {
          name: router.name,
          host: router.host,
          apiPort: router.apiPort,
          apiMode: router.apiMode,
          username: router.username,
          routerOsVersion: router.routerOsVersion,
          status: result.ok ? 'terhubung' : 'terputus',
          lastLatencyMs: result.latencyMs || 0,
          identity: result.identity || router.identity,
          activePppoe: activePppoeCount,
          activeHotspot: activeHotspotCount,
          notes: router.notes,
        },
        router.id,
        nodes
      );
      let poolNote = '';
      if (result.ok && (enteredPass || savedCredIds.includes(router.id))) {
        const poolRes = await fetchMikrotikIpPools(router, {
          password: enteredPass || undefined,
          saveCredentials: Boolean(enteredPass),
        });
        if (poolRes.ok) {
          setPoolCounts((prev) => ({ ...prev, [router.id]: poolRes.pools.length }));
          poolNote = ` · ${poolRes.pools.length} IP Pool tersinkron`;
        }
      }
      setProbeBanner({ ok: result.ok, message: `${result.message}${poolNote}` });
    } catch (err) {
      setProbeBanner({
        ok: false,
        message: err instanceof Error ? err.message : 'Gagal menghubungi endpoint uji MikroTik.',
      });
    } finally {
      setTestingId(null);
    }
  };

  const connectedCount = routers.filter((r) => r.status === 'terhubung').length;

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Router Terdaftar</span>
            <Server className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {routers.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">NAS / RouterOS Gateway</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Status Terhubung</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">
            {connectedCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {routers.length - connectedCount} belum terhubung
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Sesi PPPoE Tersinkron</span>
            <Activity className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {activePppoeCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">Pelanggan PPPoE aktif</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Voucher Hotspot Aktif</span>
            <Cpu className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {activeHotspotCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">Sesi Hotspot tercatat</div>
        </div>
      </div>

      {probeBanner && (
        <div
          className={`p-3.5 rounded-lg border text-xs ${
            probeBanner.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          {probeBanner.message}
        </div>
      )}

      {/* Action Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="text-xs text-slate-600">
            Hubungkan router MikroTik melalui IP Publik, VPN WireGuard/L2TP, atau DDNS menggunakan RouterOS API (port 8728) maupun REST API RouterOS v7 (port 443/80).
          </div>
          {onNavigate && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('pppoe')}
                className="px-2.5 py-1 text-[11px] font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded-md hover:bg-sky-100"
              >
                Kelola PPPoE ({pppoeAccounts.length} akun · {pppoeProfiles.length} profil)
              </button>
              <button
                type="button"
                onClick={() => onNavigate('hotspot')}
                className="px-2.5 py-1 text-[11px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100"
              >
                Kelola Hotspot ({vouchers.length} voucher)
              </button>
              <button
                type="button"
                onClick={() => onNavigate('maps')}
                className="px-2.5 py-1 text-[11px] font-medium text-violet-700 bg-violet-50 border border-violet-200 rounded-md hover:bg-violet-100"
              >
                Peta Topologi ({nodes.filter((n) => n.type === 'SERVER').length} Server)
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Tambah Router MikroTik
        </button>
      </div>

      {/* Router List */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {routers.map((router) => {
          const isTesting = testingId === router.id;
          const linkedServerNode = nodes.find(
            (n) => n.type === 'SERVER' && n.mikrotikRouterId === router.id
          );
          return (
            <div
              key={router.id}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center flex-wrap gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">{router.name}</h3>
                    <span className="text-xs font-mono text-slate-500">
                      ROS {router.routerOsVersion}
                    </span>
                    {savedCredIds.includes(router.id) && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded">
                        <KeyRound className="w-2.5 h-2.5" />
                        Auto-Sync Siap
                      </span>
                    )}
                    {linkedServerNode && (
                      <button
                        type="button"
                        onClick={() => onNavigate?.('maps')}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-violet-700 bg-violet-50 border border-violet-200 rounded hover:bg-violet-100"
                      >
                        <MapPin className="w-3 h-3" />
                        Peta: {linkedServerNode.code}
                      </button>
                    )}
                  </div>
                  <div className="text-xs font-mono text-slate-500 mt-0.5">
                    {router.host}:{router.apiPort} ·{' '}
                    {router.apiMode === 'rest-api' ? 'REST API' : 'RouterOS API'}
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1 text-xs font-semibold capitalize ${
                    router.status === 'terhubung' ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {router.status === 'terhubung' ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <WifiOff className="w-3.5 h-3.5" />
                  )}
                  {router.status}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 p-3 rounded-lg">
                <div>
                  <div className="text-slate-500">Identity</div>
                  <div className="font-semibold text-slate-900 truncate mt-0.5">
                    {router.identity}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Username API</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {router.username}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">IP Pool</div>
                  <div className="font-mono font-semibold text-sky-700 mt-0.5 tabular-nums">
                    {(poolCounts[router.id] ?? 0) > 0
                      ? `${poolCounts[router.id]} pool`
                      : `${pppoeProfiles.filter((pf) => pf.mikrotikRouterId === router.id).length} profil`}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Latensi</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {router.lastLatencyMs > 0 ? `${router.lastLatencyMs} ms` : '—'}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Password API Server {savedCredIds.includes(router.id) ? '(tersimpan aman di server — isi untuk ganti)' : '(simpan di server agar PPPoE/Isolir sinkron otomatis)'}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={testPasswords[router.id] || ''}
                    onChange={(e) =>
                      setTestPasswords((prev) => ({ ...prev, [router.id]: e.target.value }))
                    }
                    placeholder={
                      savedCredIds.includes(router.id)
                        ? '•••••••• (tersimpan aman di server)'
                        : 'Masukkan password API MikroTik...'
                    }
                    className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                  />
                  <button
                    type="button"
                    disabled={!(testPasswords[router.id] || '').trim()}
                    onClick={() => void handleSavePasswordOnly(router)}
                    className="px-2.5 py-1.5 text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-40 rounded-lg whitespace-nowrap"
                  >
                    Simpan Sandi
                  </button>
                </div>
              </div>

              {router.notes && <p className="text-xs text-slate-500">{router.notes}</p>}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isTesting}
                    onClick={() => void handleTestConnection(router)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isTesting ? 'animate-spin' : ''}`} />
                    {isTesting ? 'Menguji Port...' : 'Tes & Hubungkan'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(router)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                  >
                    Ubah
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void deleteMikrotikRouter(router.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-red-700 hover:bg-red-50 rounded-lg whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus
                </button>
              </div>
            </div>
          );
        })}

        {routers.length === 0 && (
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
            Belum ada router MikroTik terhubung. Klik &ldquo;Tambah Router MikroTik&rdquo; untuk mendaftarkan gateway PPPoE dan Hotspot Anda.
          </div>
        )}
      </div>

      {/* Add/Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editingId ? 'Ubah Koneksi MikroTik' : 'Tambah Router MikroTik'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveRouter(e)} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nama Router / Lokasi
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: MikroTik CCR Core RW 05"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    IP Publik / Host VPN / DDNS
                  </label>
                  <input
                    type="text"
                    required
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="103.145.22.10 atau vpn.iqomedia.id"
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
                    value={apiPort}
                    onChange={(e) => setApiPort(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Mode API</label>
                  <select
                    value={apiMode}
                    onChange={(e) => {
                      const mode = e.target.value as MikrotikApiMode;
                      setApiMode(mode);
                      setApiPort(mode === 'rest-api' ? 443 : 8728);
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="routeros-api">RouterOS API (8728)</option>
                    <option value="rest-api">REST API v7 (443/80)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Versi RouterOS
                  </label>
                  <select
                    value={routerOsVersion}
                    onChange={(e) => setRouterOsVersion(e.target.value as 'v7' | 'v6')}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="v7">RouterOS v7</option>
                    <option value="v6">RouterOS v6</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Username API
                  </label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Password API Router
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={editingId ? 'Kosongkan jika tetap' : 'Isi untuk sinkron otomatis'}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Catatan</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Contoh: Tunnel WireGuard ke NOC"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Router'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
