import { auth } from '../firebase';
import { getDefaultWaSettings, getServerAuthToken } from './localStoreService';
import { getRealtimeClientId } from './realtimeClient';
import {
  addWaLog,
  applyMikrotikActiveSnapshot,
  autoIsolateOverdueCustomers,
  generateMonthlyInvoicesBatch,
  importPppoeProfilesFromMikrotik,
  importPppoeSecretsFromMikrotik,
  reconcileTopologyNodes,
  syncDevicesFromGenieAcs,
} from './firestoreService';
import type {
  AcsDevice,
  Customer,
  FinancialTransaction,
  GenieAcsDevicePayload,
  GenieAcsPublicConfig,
  HotspotProfile,
  HotspotVoucher,
  InternetPackage,
  MikrotikRouter,
  NetworkNode,
  PppoeAccount,
  PppoeProfile,
  PulledMikrotikActiveSnapshotPayload,
  PulledMikrotikPoolItem,
  PulledMikrotikProfileItem,
  PulledMikrotikSecretItem,
  WaSettings,
} from '../types';
import { formatRupiah } from '../utils/format';
import { getDaysInMonth, parseFirestoreOrLocalDate } from '../utils/prorata';
import {
  renderAutoRenewWaMessage,
  sendPendingInvoiceWa,
  sendViaWaBot,
  type WaInvoiceAttachmentData,
} from '../utils/whatsapp';

export async function buildAdminHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Realtime-Client-Id': getRealtimeClientId(),
  };
  const sqlToken = getServerAuthToken();
  if (sqlToken) {
    headers.Authorization = `Bearer ${sqlToken}`;
    return headers;
  }
  try {
    const fbToken = await auth.currentUser?.getIdToken();
    if (fbToken) {
      headers.Authorization = `Bearer ${fbToken}`;
    }
  } catch {
    // ignore token lookup error
  }
  return headers;
}

export async function parseApiJsonResponse<T extends { ok?: boolean; error?: string }>(
  resp: Response
): Promise<T> {
  const raw = await resp.text();
  if (!raw.trim()) {
    return {
      ok: false,
      error: `Server mengembalikan respons kosong (HTTP ${resp.status}).`,
    } as T;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    if (raw.trim().startsWith('<')) {
      if (resp.status === 404) {
        return {
          ok: false,
          error:
            'Endpoint API terbaru belum aktif di server backend (HTTP 404). Jika menggunakan VPS/aaPanel setelah update GitHub, silakan klik Restart Node Project lalu coba lagi.',
        } as T;
      }
      return {
        ok: false,
        error: `Server mengembalikan halaman HTML (HTTP ${resp.status}) bukan JSON. Pastikan layanan backend aktif & sudah direstart.`,
      } as T;
    }
    return {
      ok: false,
      error: `Respons server tidak valid (HTTP ${resp.status}): ${raw.slice(0, 120)}`,
    } as T;
  }
}

export async function fetchSavedMikrotikRouterIds(): Promise<string[]> {
  try {
    const resp = await fetch('/api/mikrotik/credentials');
    const json = await parseApiJsonResponse<{ ok?: boolean; savedRouterIds?: string[]; error?: string }>(resp);
    return json.ok && Array.isArray(json.savedRouterIds) ? json.savedRouterIds : [];
  } catch {
    return [];
  }
}

export async function saveRouterCredentialToServer(
  routerId: string,
  username: string,
  password: string
): Promise<{ ok: boolean; message: string }> {
  try {
    const headers = await buildAdminHeaders();
    const resp = await fetch('/api/mikrotik/credentials', {
      method: 'POST',
      headers,
      body: JSON.stringify({ routerId, username, password }),
    });
    const json = await parseApiJsonResponse<{ ok?: boolean; message?: string; error?: string }>(resp);
    return {
      ok: Boolean(json.ok),
      message: json.message || json.error || 'Gagal menyimpan kredensial MikroTik.',
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Gagal menghubungi server aplikasi.',
    };
  }
}

export async function fetchGenieAcsPublicConfig(): Promise<GenieAcsPublicConfig | null> {
  try {
    const resp = await fetch('/api/genieacs/config');
    const json = await parseApiJsonResponse<{ ok?: boolean; config?: GenieAcsPublicConfig; error?: string }>(resp);
    return json.ok && json.config ? json.config : null;
  } catch {
    return null;
  }
}

export interface RouterPushSummary {
  attempted: number;
  succeeded: number;
  deleted?: number;
  assignedIp?: string;
  errors: string[];
}

const ROUTER_POOLS_CACHE_KEY = 'iqomedia_mikrotik_pools_v1';
const LEGACY_ROUTER_POOLS_CACHE_KEY = 'nusanet_mikrotik_pools_v1';

function readAllCachedRouterPools(): Record<string, PulledMikrotikPoolItem[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw =
      window.localStorage.getItem(ROUTER_POOLS_CACHE_KEY) ||
      window.localStorage.getItem(LEGACY_ROUTER_POOLS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PulledMikrotikPoolItem[]>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getCachedRouterIpPools(routerId: string): PulledMikrotikPoolItem[] {
  const all = readAllCachedRouterPools();
  if (!routerId) {
    const seen = new Map<string, PulledMikrotikPoolItem>();
    Object.values(all).forEach((list) => {
      if (!Array.isArray(list)) return;
      list.forEach((pool) => {
        const key = pool.name.trim().toLowerCase();
        if (key && !seen.has(key)) seen.set(key, pool);
      });
    });
    return Array.from(seen.values());
  }
  const list = all[routerId];
  return Array.isArray(list) ? list : [];
}

export function setCachedRouterIpPools(routerId: string, pools: PulledMikrotikPoolItem[]): void {
  if (typeof window === 'undefined' || !routerId) return;
  try {
    const all = readAllCachedRouterPools();
    all[routerId] = pools;
    window.localStorage.setItem(ROUTER_POOLS_CACHE_KEY, JSON.stringify(all));
  } catch {
    // ignore storage quota error
  }
}

export function getKnownPoolsForRouter(
  routerId: string,
  pppoeProfiles: PppoeProfile[],
  livePools: PulledMikrotikPoolItem[] = []
): PulledMikrotikPoolItem[] {
  const seen = new Map<string, PulledMikrotikPoolItem>();
  const addPool = (pool: PulledMikrotikPoolItem) => {
    const cleanName = pool.name.trim();
    const key = cleanName.toLowerCase();
    if (!key) return;
    const prev = seen.get(key);
    if (!prev) {
      seen.set(key, { ...pool, name: cleanName });
    } else if (!prev.ranges && pool.ranges) {
      seen.set(key, { ...prev, ranges: pool.ranges, nextPool: pool.nextPool || prev.nextPool });
    }
  };

  livePools.forEach(addPool);
  getCachedRouterIpPools(routerId).forEach(addPool);

  pppoeProfiles.forEach((pf) => {
    if (!pf.remotePool || !pf.remotePool.trim()) return;
    if (routerId && pf.mikrotikRouterId && pf.mikrotikRouterId !== routerId) return;
    if (routerId && !pf.mikrotikRouterId) return;
    addPool({
      id: `prof_${pf.remotePool.trim()}`,
      name: pf.remotePool.trim(),
      ranges: '',
      nextPool: '',
    });
  });

  if (seen.size === 0 && routerId) {
    pppoeProfiles.forEach((pf) => {
      if (!pf.remotePool || !pf.remotePool.trim() || pf.mikrotikRouterId) return;
      addPool({
        id: `prof_${pf.remotePool.trim()}`,
        name: pf.remotePool.trim(),
        ranges: '',
        nextPool: '',
      });
    });
  }

  return Array.from(seen.values());
}

export async function fetchMikrotikIpPools(
  router: MikrotikRouter,
  options?: { password?: string; saveCredentials?: boolean }
): Promise<{ ok: boolean; pools: PulledMikrotikPoolItem[]; error?: string }> {
  try {
    const headers = await buildAdminHeaders();
    const resp = await fetch('/api/mikrotik/pull-pools', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        routerId: router.id,
        host: router.host,
        port: router.apiPort,
        apiPort: router.apiPort,
        apiMode: router.apiMode,
        username: router.username,
        ...(options?.password ? { password: options.password } : {}),
        ...(options?.saveCredentials ? { saveCredentials: true } : {}),
      }),
    });
    const json = await parseApiJsonResponse<{
      ok?: boolean;
      pools?: PulledMikrotikPoolItem[];
      error?: string;
    }>(resp);
    const pools = Array.isArray(json.pools) ? json.pools : [];
    if (json.ok) {
      setCachedRouterIpPools(router.id, pools);
    }
    return {
      ok: Boolean(json.ok),
      pools,
      error: json.error,
    };
  } catch (err) {
    return {
      ok: false,
      pools: [],
      error: err instanceof Error ? err.message : 'Gagal menarik IP Pool dari MikroTik.',
    };
  }
}

const ROUTER_PROFILES_CACHE_KEY = 'iqomedia_mikrotik_router_profiles_v1';
const LEGACY_ROUTER_PROFILES_CACHE_KEY = 'nusanet_mikrotik_router_profiles_v1';

function readAllCachedRouterProfiles(): Record<string, PulledMikrotikProfileItem[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw =
      window.localStorage.getItem(ROUTER_PROFILES_CACHE_KEY) ||
      window.localStorage.getItem(LEGACY_ROUTER_PROFILES_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PulledMikrotikProfileItem[]>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getCachedRouterProfiles(routerId?: string): PulledMikrotikProfileItem[] {
  if (!routerId) return [];
  const all = readAllCachedRouterProfiles();
  const list = all[routerId];
  return Array.isArray(list) ? list : [];
}

export function setCachedRouterProfiles(
  routerId: string,
  profiles: PulledMikrotikProfileItem[]
): void {
  if (typeof window === 'undefined' || !routerId) return;
  try {
    const all = readAllCachedRouterProfiles();
    all[routerId] = profiles;
    window.localStorage.setItem(ROUTER_PROFILES_CACHE_KEY, JSON.stringify(all));
  } catch {
    // ignore storage quota error
  }
}

export async function fetchMikrotikProfilesForRouter(
  router: MikrotikRouter,
  options?: { password?: string; saveCredentials?: boolean }
): Promise<{ ok: boolean; profiles: PulledMikrotikProfileItem[]; error?: string }> {
  try {
    const headers = await buildAdminHeaders();
    const resp = await fetch('/api/mikrotik/pull-profiles', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        routerId: router.id,
        host: router.host,
        port: router.apiPort,
        apiPort: router.apiPort,
        apiMode: router.apiMode,
        username: router.username,
        ...(options?.password ? { password: options.password } : {}),
        ...(options?.saveCredentials ? { saveCredentials: true } : {}),
      }),
    });
    const json = await parseApiJsonResponse<{
      ok?: boolean;
      profiles?: PulledMikrotikProfileItem[];
      error?: string;
    }>(resp);
    const profiles = Array.isArray(json.profiles) ? json.profiles : [];
    if (json.ok) {
      setCachedRouterProfiles(router.id, profiles);
    }
    return {
      ok: Boolean(json.ok),
      profiles,
      error: json.error,
    };
  } catch (err) {
    return {
      ok: false,
      profiles: [],
      error: err instanceof Error ? err.message : 'Gagal menarik profil PPPoE dari MikroTik.',
    };
  }
}

export async function pushProfileChangeToRouters(
  routers: MikrotikRouter[],
  payload: {
    targetRouterId?: string;
    password?: string;
    saveCredentials?: boolean;
    oldName?: string;
    name: string;
    rateLimit: string;
    localAddress: string;
    remotePool: string;
    sharedUsers: number;
  }
): Promise<RouterPushSummary> {
  if (routers.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      errors: ['Belum ada router MikroTik yang terdaftar di menu MikroTik.'],
    };
  }
  const savedIds = new Set(await fetchSavedMikrotikRouterIds());
  const targetId = payload.targetRouterId?.trim();
  const explicitRouter = targetId ? routers.find((r) => r.id === targetId) : undefined;
  const eligible = explicitRouter
    ? [explicitRouter]
    : routers.filter((r) => savedIds.has(r.id) || r.status === 'terhubung');
  if (eligible.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      errors: [
        'Belum ada router MikroTik dengan sandi API tersimpan. Pilih router MikroTik dan masukkan Password API pada form atau simpan di menu MikroTik.',
      ],
    };
  }

  let succeeded = 0;
  const errors: string[] = [];
  const headers = await buildAdminHeaders();

  await Promise.all(
    eligible.map(async (router) => {
      try {
        const resp = await fetch('/api/mikrotik/push-profile', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            routerId: router.id,
            host: router.host,
            port: router.apiPort,
            apiPort: router.apiPort,
            apiMode: router.apiMode,
            username: router.username,
            ...(explicitRouter && payload.password ? { password: payload.password } : {}),
            ...(explicitRouter && payload.saveCredentials ? { saveCredentials: true } : {}),
            oldName: payload.oldName,
            name: payload.name,
            rateLimit: payload.rateLimit,
            localAddress: payload.localAddress,
            remotePool: payload.remotePool,
            sharedUsers: payload.sharedUsers,
          }),
        });
        const json = await parseApiJsonResponse<{ ok?: boolean; error?: string }>(resp);
        if (json.ok) {
          succeeded += 1;
        } else if (json.error) {
          errors.push(`${router.name}: ${json.error}`);
        }
      } catch (err) {
        errors.push(`${router.name}: ${err instanceof Error ? err.message : 'gagal koneksi'}`);
      }
    })
  );

  return { attempted: eligible.length, succeeded, errors };
}

export async function pushSecretChangeToRouters(
  routers: MikrotikRouter[],
  payload: {
    username: string;
    oldUsername?: string;
    targetRouterId?: string;
    routerPassword?: string;
    saveCredentials?: boolean;
    password?: string;
    profile?: string;
    rateLimit?: string;
    remoteAddress?: string;
    autoAssignFromPool?: boolean;
    disabled?: boolean;
    comment?: string;
    kickActive?: boolean;
  }
): Promise<RouterPushSummary> {
  if (routers.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      errors: ['Belum ada router MikroTik yang terdaftar di menu MikroTik.'],
    };
  }
  const savedIds = new Set(await fetchSavedMikrotikRouterIds());
  const targetId = payload.targetRouterId?.trim();
  const explicitRouter = targetId ? routers.find((r) => r.id === targetId) : undefined;
  const eligible = explicitRouter
    ? [explicitRouter]
    : routers.filter((r) => savedIds.has(r.id) || r.status === 'terhubung');
  if (eligible.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      errors: [
        'Belum ada router MikroTik dengan sandi API tersimpan. Pilih router MikroTik dan masukkan Password API pada form atau simpan di menu MikroTik.',
      ],
    };
  }

  let succeeded = 0;
  let assignedIp: string | undefined;
  const errors: string[] = [];
  const headers = await buildAdminHeaders();

  await Promise.all(
    eligible.map(async (router) => {
      try {
        const resp = await fetch('/api/mikrotik/push-secret', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            routerId: router.id,
            host: router.host,
            port: router.apiPort,
            apiPort: router.apiPort,
            apiMode: router.apiMode,
            username: router.username,
            ...(explicitRouter && payload.routerPassword ? { password: payload.routerPassword } : {}),
            ...(explicitRouter && payload.saveCredentials ? { saveCredentials: true } : {}),
            secretUsername: payload.username,
            oldUsername: payload.oldUsername,
            secretPassword: payload.password,
            profile: payload.profile,
            rateLimit: payload.rateLimit,
            ...(payload.remoteAddress ? { remoteAddress: payload.remoteAddress } : {}),
            ...(payload.autoAssignFromPool ? { autoAssignFromPool: true } : {}),
            disabled: payload.disabled,
            comment: payload.comment,
            kickActive: payload.kickActive,
          }),
        });
        const json = await parseApiJsonResponse<{ ok?: boolean; assignedIp?: string; error?: string }>(resp);
        if (json.ok) {
          succeeded += 1;
          if (json.assignedIp && !assignedIp) {
            assignedIp = json.assignedIp;
          }
        } else if (json.error) {
          errors.push(`${router.name}: ${json.error}`);
        }
      } catch (err) {
        errors.push(`${router.name}: ${err instanceof Error ? err.message : 'gagal koneksi'}`);
      }
    })
  );

  return { attempted: eligible.length, succeeded, ...(assignedIp ? { assignedIp } : {}), errors };
}

export async function deleteProfileFromRouters(
  routers: MikrotikRouter[],
  payload: {
    profileName: string;
    targetRouterId?: string;
  }
): Promise<RouterPushSummary> {
  const cleanName = payload.profileName.trim();
  if (!cleanName) {
    return { attempted: 0, succeeded: 0, deleted: 0, errors: [] };
  }
  const savedIds = new Set(await fetchSavedMikrotikRouterIds());
  const targetId = payload.targetRouterId?.trim();
  const explicitRouter = targetId ? routers.find((r) => r.id === targetId) : undefined;
  const eligible = explicitRouter
    ? [explicitRouter]
    : routers.filter((r) => savedIds.has(r.id) || r.status === 'terhubung');
  if (eligible.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      deleted: 0,
      errors:
        routers.length > 0
          ? [
              'Belum ada router MikroTik dengan sandi API tersimpan di server. Buka menu MikroTik lalu klik Simpan Sandi.',
            ]
          : [],
    };
  }

  let succeeded = 0;
  let deletedCount = 0;
  const errors: string[] = [];
  const headers = await buildAdminHeaders();

  await Promise.all(
    eligible.map(async (router) => {
      try {
        const bodyPayload = {
          routerId: router.id,
          host: router.host,
          port: router.apiPort,
          apiPort: router.apiPort,
          apiMode: router.apiMode,
          username: router.username,
          profileName: cleanName,
        };
        let resp = await fetch('/api/mikrotik/delete-profile', {
          method: 'POST',
          headers,
          body: JSON.stringify(bodyPayload),
        });
        let json = await parseApiJsonResponse<{ ok?: boolean; deleted?: boolean; error?: string }>(resp);
        if (resp.status === 404) {
          resp = await fetch('/api/mikrotik/push-profile', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              ...bodyPayload,
              action: 'delete',
              name: cleanName,
            }),
          });
          const fallbackJson = await parseApiJsonResponse<{ ok?: boolean; deleted?: boolean; error?: string }>(resp);
          if (resp.ok && fallbackJson.ok) {
            json = fallbackJson;
          }
        }
        if (json.ok) {
          succeeded += 1;
          if (json.deleted) deletedCount += 1;
        } else if (json.error) {
          errors.push(`${router.name}: ${json.error}`);
        }
      } catch (err) {
        errors.push(`${router.name}: ${err instanceof Error ? err.message : 'gagal koneksi'}`);
      }
    })
  );

  return { attempted: eligible.length, succeeded, deleted: deletedCount, errors };
}

export async function deleteSecretFromRouters(
  routers: MikrotikRouter[],
  payload: {
    username: string;
    additionalUsernames?: string[];
    targetRouterId?: string;
  }
): Promise<RouterPushSummary> {
  const uniqueNames = Array.from(
    new Set(
      [payload.username, ...(payload.additionalUsernames || [])]
        .map((u) => (u || '').trim())
        .filter(Boolean)
    )
  );
  if (uniqueNames.length === 0) {
    return { attempted: 0, succeeded: 0, deleted: 0, errors: [] };
  }
  const cleanUser = uniqueNames[0];
  const savedIds = new Set(await fetchSavedMikrotikRouterIds());
  const targetId = payload.targetRouterId?.trim();
  const explicitRouter = targetId ? routers.find((r) => r.id === targetId) : undefined;
  const primaryList = explicitRouter
    ? [explicitRouter]
    : routers.filter((r) => savedIds.has(r.id) || r.status === 'terhubung');

  if (primaryList.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      deleted: 0,
      errors:
        routers.length > 0
          ? [
              'Belum ada router MikroTik dengan sandi API tersimpan di server. Buka menu MikroTik lalu klik Simpan Sandi.',
            ]
          : [],
    };
  }

  let attempted = 0;
  let succeeded = 0;
  let deletedCount = 0;
  const errors: string[] = [];
  const headers = await buildAdminHeaders();

  const tryRouter = async (router: MikrotikRouter): Promise<boolean> => {
    attempted += 1;
    try {
      const bodyPayload = {
        routerId: router.id,
        host: router.host,
        port: router.apiPort,
        apiPort: router.apiPort,
        apiMode: router.apiMode,
        username: router.username,
        secretUsername: cleanUser,
        secretUsernames: uniqueNames,
      };
      let resp = await fetch('/api/mikrotik/delete-secret', {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
      });
      let json = await parseApiJsonResponse<{ ok?: boolean; deleted?: boolean; error?: string }>(resp);
      if (resp.status === 404) {
        resp = await fetch('/api/mikrotik/push-secret', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ...bodyPayload,
            action: 'delete',
          }),
        });
        const fallbackJson = await parseApiJsonResponse<{ ok?: boolean; deleted?: boolean; error?: string }>(resp);
        if (resp.ok && fallbackJson.ok) {
          json = fallbackJson;
        }
      }
      if (json.ok) {
        succeeded += 1;
        if (json.deleted) {
          deletedCount += 1;
          return true;
        }
        return false;
      }
      if (json.error) {
        errors.push(`${router.name}: ${json.error}`);
      }
    } catch (err) {
      errors.push(`${router.name}: ${err instanceof Error ? err.message : 'gagal koneksi'}`);
    }
    return false;
  };

  await Promise.all(primaryList.map((r) => tryRouter(r)));

  // If explicit router did not have the secret (e.g. customer moved router or stale ID), check other saved routers
  if (explicitRouter && deletedCount === 0) {
    const fallbackRouters = routers.filter(
      (r) => r.id !== explicitRouter.id && savedIds.has(r.id)
    );
    if (fallbackRouters.length > 0) {
      await Promise.all(fallbackRouters.map((r) => tryRouter(r)));
    }
  }

  return { attempted, succeeded, deleted: deletedCount, errors };
}

export async function runGenieAcsRemoteTask(
  device: AcsDevice,
  action: 'reboot' | 'refresh' | 'setSsid' | 'setPppoe',
  params?: {
    ssid?: string;
    wifiPassword?: string;
    pppoeUser?: string;
    pppoePassword?: string;
  }
): Promise<{ executed: boolean; ok: boolean; message: string }> {
  if (!device.genieAcsId) {
    return {
      executed: false,
      ok: true,
      message: 'Perangkat belum tertaut ke ID GenieACS (diperbarui di database aplikasi).',
    };
  }
  try {
    const headers = await buildAdminHeaders();
    const resp = await fetch('/api/genieacs/task', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        genieAcsId: device.genieAcsId,
        action,
        ...(params || {}),
      }),
    });
    const json = await parseApiJsonResponse<{ ok?: boolean; message?: string; error?: string }>(resp);
    return {
      executed: true,
      ok: Boolean(json.ok),
      message: json.message || json.error || 'Perintah dikirim ke GenieACS.',
    };
  } catch (err) {
    return {
      executed: true,
      ok: false,
      message: err instanceof Error ? err.message : 'Gagal menghubungi server GenieACS.',
    };
  }
}

export async function syncUsersToRadiusServer(payload: {
  pppoeProfiles: PppoeProfile[];
  pppoeAccounts: PppoeAccount[];
  customers: Customer[];
  hotspotProfiles?: HotspotProfile[];
  hotspotVouchers?: HotspotVoucher[];
}): Promise<{ ok: boolean; syncedCount: number; message: string }> {
  try {
    const headers = await buildAdminHeaders();
    const resp = await fetch('/api/radius/sync-users', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        pppoeProfiles: payload.pppoeProfiles,
        pppoeAccounts: payload.pppoeAccounts,
        customers: payload.customers,
        hotspotProfiles: payload.hotspotProfiles || [],
        hotspotVouchers: payload.hotspotVouchers || [],
      }),
    });
    const json = await parseApiJsonResponse<{
      ok?: boolean;
      syncedCount?: number;
      message?: string;
      error?: string;
    }>(resp);
    return {
      ok: Boolean(json.ok),
      syncedCount: Number(json.syncedCount) || 0,
      message: json.message || json.error || 'Direktori RADIUS diperbarui.',
    };
  } catch (err) {
    return {
      ok: false,
      syncedCount: 0,
      message: err instanceof Error ? err.message : 'Gagal menyinkronkan user ke RADIUS.',
    };
  }
}

export interface ActiveMikrotikSyncResult {
  routersChecked: number;
  activeConnections: number;
  updatedAccounts: number;
  activeHotspotUsers: string[];
  notes: string[];
}

export async function syncCustomerActiveStatusFromMikrotik(ctx: {
  mikrotikRouters: MikrotikRouter[];
  pppoeAccounts: PppoeAccount[];
  customers?: Customer[];
  updateUptimeOnlyChanges?: boolean;
}): Promise<ActiveMikrotikSyncResult> {
  const notes: string[] = [];
  let routersChecked = 0;
  let activeConnections = 0;
  let updatedAccounts = 0;
  const hotspotUserSet = new Set<string>();

  const headers = await buildAdminHeaders();
  const savedRouterIds = new Set(await fetchSavedMikrotikRouterIds());
  const readyRouters = ctx.mikrotikRouters.filter((r) => savedRouterIds.has(r.id));

  if (readyRouters.length === 0) {
    notes.push('Belum ada router MikroTik dengan kredensial tersimpan di server.');
    return { routersChecked, activeConnections, updatedAccounts, activeHotspotUsers: [], notes };
  }

  for (const router of readyRouters) {
    try {
      const resp = await fetch('/api/mikrotik/active-sessions', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          routerId: router.id,
          host: router.host,
          port: router.apiPort,
          apiPort: router.apiPort,
          apiMode: router.apiMode,
          username: router.username,
        }),
      });
      const json = await parseApiJsonResponse<
        PulledMikrotikActiveSnapshotPayload & { ok?: boolean; error?: string }
      >(resp);
      if (json.ok && Array.isArray(json.activeSessions)) {
        if (Array.isArray(json.activeHotspotUsers)) {
          for (const hsUser of json.activeHotspotUsers) {
            const clean = String(hsUser || '').trim().toLowerCase();
            if (clean) hotspotUserSet.add(clean);
          }
        }
        const applied = await applyMikrotikActiveSnapshot(router.id, router.name, json, {
          existingAccounts: ctx.pppoeAccounts,
          existingCustomers: ctx.customers,
          existingRouterActiveCount: router.activePppoe,
          totalReadyRouters: readyRouters.length,
          updateUptimeOnlyChanges: ctx.updateUptimeOnlyChanges,
        });
        routersChecked += 1;
        activeConnections += applied.activeConnections;
        updatedAccounts += applied.updatedAccounts;
      } else if (json.error) {
        notes.push(`${router.name}: ${json.error}`);
      }
    } catch {
      notes.push(`Router ${router.name} tidak dapat dijangkau saat memeriksa koneksi aktif.`);
    }
  }

  return {
    routersChecked,
    activeConnections,
    updatedAccounts,
    activeHotspotUsers: Array.from(hotspotUserSet),
    notes,
  };
}

export interface FullAutoSyncResult {
  mikrotikRoutersSynced: number;
  profilesImported: number;
  secretsImported: number;
  genieAcsDevicesSynced: number;
  topologyNodesUpdated: number;
  radiusUsersSynced: number;
  notes: string[];
}

export async function runFullAutoSync(
  uid: string,
  ctx: {
    mikrotikRouters: MikrotikRouter[];
    pppoeProfiles: PppoeProfile[];
    pppoeAccounts: PppoeAccount[];
    customers: Customer[];
    devices: AcsDevice[];
    packages: InternetPackage[];
    nodes: NetworkNode[];
    hotspotProfiles?: HotspotProfile[];
    hotspotVouchers?: HotspotVoucher[];
  }
): Promise<FullAutoSyncResult> {
  const notes: string[] = [];
  let mikrotikRoutersSynced = 0;
  let profilesImported = 0;
  let secretsImported = 0;
  let genieAcsDevicesSynced = 0;

  const headers = await buildAdminHeaders();
  const savedRouterIds = new Set(await fetchSavedMikrotikRouterIds());
  const readyRouters = ctx.mikrotikRouters.filter((r) => savedRouterIds.has(r.id));

  let latestProfiles = ctx.pppoeProfiles;
  let latestAccounts = ctx.pppoeAccounts;
  let latestCustomers = ctx.customers;

  // 1. Pull profiles & PPPoE secrets from MikroTik routers that have saved credentials
  for (const router of readyRouters) {
    let routerOk = false;
    try {
      const poolRes = await fetchMikrotikIpPools(router);
      if (poolRes.ok) {
        routerOk = true;
      }
    } catch {
      // handled in summary
    }

    try {
      const profResp = await fetch('/api/mikrotik/pull-profiles', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          routerId: router.id,
          host: router.host,
          port: router.apiPort,
          apiPort: router.apiPort,
          apiMode: router.apiMode,
          username: router.username,
        }),
      });
      const profJson = await parseApiJsonResponse<{
        ok?: boolean;
        profiles?: PulledMikrotikProfileItem[];
        error?: string;
      }>(profResp);
      if (profJson.ok && Array.isArray(profJson.profiles)) {
        const res = await importPppoeProfilesFromMikrotik(
          uid,
          profJson.profiles,
          latestProfiles,
          ctx.packages,
          true,
          { id: router.id, name: router.name },
          {
            removeMissingForRouter: true,
            allRouterProfileNames: profJson.profiles.map((p) => p.name),
            totalRoutersCount: ctx.mikrotikRouters.length,
          }
        );
        profilesImported += res.created + res.updated + res.removed;
        routerOk = true;
      }
    } catch {
      // handled in summary
    }

    try {
      const secResp = await fetch('/api/mikrotik/pull-secrets', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          routerId: router.id,
          host: router.host,
          port: router.apiPort,
          apiPort: router.apiPort,
          apiMode: router.apiMode,
          username: router.username,
        }),
      });
      const secJson = await parseApiJsonResponse<{
        ok?: boolean;
        secrets?: PulledMikrotikSecretItem[];
        error?: string;
      }>(secResp);
      if (secJson.ok && Array.isArray(secJson.secrets) && secJson.secrets.length > 0) {
        const res = await importPppoeSecretsFromMikrotik(uid, secJson.secrets, {
          existingAccounts: latestAccounts,
          existingCustomers: latestCustomers,
          profiles: latestProfiles,
          packages: ctx.packages,
          nodes: ctx.nodes,
          routerId: router.id,
          routerName: router.name,
        });
        secretsImported += res.createdAccounts + res.updatedAccounts;
        routerOk = true;
      }
    } catch {
      // handled in summary
    }

    if (routerOk) {
      mikrotikRoutersSynced += 1;
    } else {
      notes.push(`MikroTik ${router.name} tidak dapat dijangkau saat sinkronisasi.`);
    }
  }

  if (readyRouters.length === 0) {
    notes.push('Belum ada router MikroTik dengan sandi tersimpan di server (atur di menu MikroTik / PPPoE).');
  }

  // 2. Sync devices from GenieACS NBI if configured
  const gacsCfg = await fetchGenieAcsPublicConfig();
  if (gacsCfg?.configured) {
    try {
      const syncResp = await fetch('/api/genieacs/sync', {
        method: 'POST',
        headers,
        body: JSON.stringify({ limit: 250 }),
      });
      const syncJson = await parseApiJsonResponse<{
        ok?: boolean;
        devices?: GenieAcsDevicePayload[];
        error?: string;
      }>(syncResp);
      if (syncJson.ok && Array.isArray(syncJson.devices)) {
        const res = await syncDevicesFromGenieAcs(
          uid,
          syncJson.devices,
          ctx.devices,
          latestCustomers,
          latestAccounts
        );
        genieAcsDevicesSynced = res.created + res.updated;
      } else if (syncJson.error) {
        notes.push(`GenieACS: ${syncJson.error}`);
      }
    } catch {
      notes.push('Server GenieACS NBI tidak dapat dijangkau saat ini.');
    }
  } else {
    notes.push('Server GenieACS NBI belum dikonfigurasi (atur di menu ACS TR-069).');
  }

  // 3. Reconcile OLT/ODC/ODP ports & SERVER statuses
  const topoRes = await reconcileTopologyNodes(ctx.nodes, latestCustomers, ctx.mikrotikRouters);

  // 4. Sync PPPoE & Hotspot directory ke Server RADIUS (dan FreeRADIUS SQL jika aktif)
  const radiusSync = await syncUsersToRadiusServer({
    pppoeProfiles: latestProfiles,
    pppoeAccounts: latestAccounts,
    customers: latestCustomers,
    hotspotProfiles: ctx.hotspotProfiles,
    hotspotVouchers: ctx.hotspotVouchers,
  });
  if (!radiusSync.ok) {
    notes.push(`RADIUS: ${radiusSync.message}`);
  }

  return {
    mikrotikRoutersSynced,
    profilesImported,
    secretsImported,
    genieAcsDevicesSynced,
    topologyNodesUpdated: topoRes.updatedNodes,
    radiusUsersSynced: radiusSync.syncedCount,
    notes,
  };
}

export interface AutoIsolirResult {
  renewedCount: number;
  renewedNames: string[];
  isolatedCount: number;
  mikrotikSynced: number;
  names: string[];
  errors: string[];
}

export async function runAutoIsolateOverdueCustomers(ctx: {
  uid?: string;
  customers: Customer[];
  pppoeAccounts: PppoeAccount[];
  devices: AcsDevice[];
  pppoeProfiles: PppoeProfile[];
  transactions?: FinancialTransaction[];
  mikrotikRouters: MikrotikRouter[];
  waSettings?: WaSettings;
  brandName?: string;
  officeAddress?: string;
  whatsappNumber?: string;
}): Promise<AutoIsolirResult> {
  const res = await autoIsolateOverdueCustomers({
    customers: ctx.customers,
    pppoeAccounts: ctx.pppoeAccounts,
    devices: ctx.devices,
    pppoeProfiles: ctx.pppoeProfiles,
    transactions: ctx.transactions,
  });
  if (res.isolatedCount === 0 && res.renewedCount === 0) {
    return {
      renewedCount: 0,
      renewedNames: [],
      isolatedCount: 0,
      mikrotikSynced: 0,
      names: [],
      errors: [],
    };
  }

  let mikrotikSynced = 0;
  const errors: string[] = [];
  const names = res.targets.map((t) => t.customer.fullName);
  const renewedNames = res.renewedTargets.map((t) => t.customer.fullName);
  const logUid = ctx.uid || auth.currentUser?.uid || 'local_admin';
  const defaultWa = getDefaultWaSettings();

  // 1. Restore network services & send WhatsApp notification + PDF invoice for auto-renewed customers
  for (const renewed of res.renewedTargets) {
    if (renewed.customer.serviceType === 'hotspot_rumahan' && renewed.customer.hotspotUsername) {
      const mkHs = await pushHotspotVouchersToRouters(ctx.mikrotikRouters, {
        targetRouterId: renewed.mikrotikRouterId,
        users: [
          {
            code: renewed.customer.hotspotUsername,
            password: renewed.customer.hotspotPassword || renewed.customer.hotspotUsername,
            profileName:
              renewed.customer.hotspotProfileName || renewed.customer.packageName || 'default',
            durationLabel: '',
            disabled: false,
            comment: `Hotspot Rumahan · ${renewed.customer.customerCode} · Lunas Saldo`,
          },
        ],
      });
      if (mkHs.succeeded > 0) mikrotikSynced += 1;
      else if (mkHs.errors.length > 0) {
        errors.push(`${renewed.customer.fullName}: ${mkHs.errors[0]}`);
      }
    } else if (renewed.pppoeUser) {
      const mkPush = await pushSecretChangeToRouters(ctx.mikrotikRouters, {
        targetRouterId: renewed.mikrotikRouterId,
        username: renewed.pppoeUser,
        profile: renewed.restoredProfile,
        disabled: false,
        kickActive: true,
      });
      if (mkPush.succeeded > 0) mikrotikSynced += 1;
      else if (mkPush.errors.length > 0) {
        errors.push(`${renewed.customer.fullName}: ${mkPush.errors[0]}`);
      }
    }

    if (renewed.customer.phone) {
      const tpl = ctx.waSettings?.tplPerpanjangan || defaultWa.tplPerpanjangan || '';
      const invoiceData: WaInvoiceAttachmentData = {
        invoiceNumber: renewed.invoiceNumber,
        brandName: ctx.brandName || 'IQO MEDIA',
        officeAddress: ctx.officeAddress,
        whatsappNumber: ctx.whatsappNumber,
        customerName: renewed.customer.fullName,
        customerCode: renewed.customer.customerCode,
        customerPhone: renewed.customer.phone,
        customerAddress: `${renewed.customer.address}${renewed.customer.rtRw ? ` (${renewed.customer.rtRw})` : ''}`,
        packageName: renewed.customer.packageName,
        description: `Perpanjangan Otomatis Saldo (${renewed.periodLabel}) - ${renewed.customer.packageName}`,
        amount: renewed.amount,
        paymentMethod: 'Saldo Pelanggan',
        periodLabel: renewed.periodLabel,
        cashierName: 'Auto-Saldo',
        remainingBalance: renewed.newBalance,
        statusLabel: 'LUNAS',
      };
      const msg = renderAutoRenewWaMessage(tpl, invoiceData);
      try {
        const waRes = await sendViaWaBot(renewed.customer.phone, msg, invoiceData);
        await addWaLog(logUid, {
          recipient: waRes.recipient || renewed.customer.phone,
          templateType: 'perpanjangan-saldo',
          message: msg,
          channel: waRes.ok ? 'baileys-bot' : 'wa-web',
          status: waRes.ok ? 'terkirim' : 'gagal',
          detail: waRes.ok
            ? `Auto-renew ${renewed.invoiceNumber}${waRes.withPdf ? ' (+PDF)' : ''}`
            : waRes.error || 'Bot WA belum terhubung',
        }).catch(() => {});
      } catch {
        // continue other customers
      }
    }
  }

  // 2. Isolate overdue unpaid customers
  for (const target of res.targets) {
    if (target.customer.serviceType === 'hotspot_rumahan' && target.customer.hotspotUsername) {
      const mkHs = await pushHotspotVouchersToRouters(ctx.mikrotikRouters, {
        targetRouterId: target.mikrotikRouterId,
        users: [
          {
            code: target.customer.hotspotUsername,
            password: target.customer.hotspotPassword || target.customer.hotspotUsername,
            profileName:
              target.customer.hotspotProfileName || target.customer.packageName || 'default',
            durationLabel: '',
            disabled: true,
            comment: `Isolir Jatuh Tempo · ${target.customer.customerCode}`,
          },
        ],
      });
      if (mkHs.succeeded > 0) mikrotikSynced += 1;
      else if (mkHs.errors.length > 0) {
        errors.push(`${target.customer.fullName}: ${mkHs.errors[0]}`);
      }
    } else if (target.pppoeUser) {
      const mkPush = await pushSecretChangeToRouters(ctx.mikrotikRouters, {
        targetRouterId: target.mikrotikRouterId,
        username: target.pppoeUser,
        profile: 'ISOLIR-POOL',
        rateLimit: '64k/64k',
        disabled: true,
        kickActive: true,
      });
      if (mkPush.succeeded > 0) {
        mikrotikSynced += 1;
      } else if (mkPush.errors.length > 0) {
        errors.push(`${target.customer.fullName}: ${mkPush.errors[0]}`);
      }
    }

    if (ctx.waSettings?.autoSendInvoice && target.customer.phone) {
      const msg = (ctx.waSettings.tplIsolir || defaultWa.tplIsolir)
        .replace(/\{\{nama\}\}/g, target.customer.fullName)
        .replace(/\{\{kode_pelanggan\}\}/g, target.customer.customerCode)
        .replace(/\{\{paket\}\}/g, target.customer.packageName)
        .replace(/\{\{tagihan\}\}/g, formatRupiah(target.customer.monthlyFee))
        .replace(/\{\{invoice\}\}/g, `TAG-${target.customer.customerCode}`)
        .replace(/\{\{jatuh_tempo\}\}/g, `Tanggal ${target.customer.dueDay}`)
        .replace(/\{\{brand\}\}/g, ctx.brandName || 'IQO MEDIA');
      void sendViaWaBot(target.customer.phone, msg).catch(() => {});
    }
  }

  const renewedMap = new Map(res.renewedTargets.map((t) => [t.customer.id, t]));
  const isolatedIds = new Set(res.targets.map((t) => t.customer.id));
  const isolatedUsers = new Set(
    res.targets.map((t) => t.pppoeUser.trim().toLowerCase()).filter(Boolean)
  );
  const renewedUsers = new Set(
    res.renewedTargets.map((t) => t.pppoeUser.trim().toLowerCase()).filter(Boolean)
  );

  const nextCustomers = ctx.customers.map((c) => {
    const ren = renewedMap.get(c.id);
    if (ren) {
      return {
        ...c,
        billingStatus: 'lunas' as const,
        balance: ren.newBalance,
        lastAutoRenewPeriodKey: ren.customer.lastAutoRenewPeriodKey,
      };
    }
    return isolatedIds.has(c.id) ? { ...c, billingStatus: 'isolir' as const } : c;
  });
  const nextAccounts = ctx.pppoeAccounts.map((a) => {
    const matchRenew = renewedMap.has(a.customerId) || renewedUsers.has(a.username.trim().toLowerCase());
    if (matchRenew && (a.status === 'isolir' || a.profile.toUpperCase().includes('ISOLIR'))) {
      const ren = renewedMap.get(a.customerId);
      return {
        ...a,
        status: 'offline' as const,
        profile: ren?.restoredProfile || a.profile,
      };
    }
    return isolatedIds.has(a.customerId) || isolatedUsers.has(a.username.trim().toLowerCase())
      ? { ...a, status: 'isolir' as const, profile: 'ISOLIR-POOL' }
      : a;
  });
  void syncUsersToRadiusServer({
    pppoeProfiles: ctx.pppoeProfiles,
    pppoeAccounts: nextAccounts,
    customers: nextCustomers,
  }).catch(() => {});

  return {
    renewedCount: res.renewedCount,
    renewedNames,
    isolatedCount: res.isolatedCount,
    mikrotikSynced,
    names,
    errors,
  };
}

export async function pushHotspotProfileToRouters(
  routers: MikrotikRouter[],
  payload: {
    oldName?: string;
    name: string;
    rateLimit: string;
    sharedUsers: number;
    durationLabel?: string;
    validityLabel?: string;
    targetRouterId?: string;
    password?: string;
    saveCredentials?: boolean;
  }
): Promise<RouterPushSummary> {
  if (routers.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      errors: ['Belum ada router MikroTik yang terdaftar di menu MikroTik.'],
    };
  }
  const savedIds = new Set(await fetchSavedMikrotikRouterIds());
  const targetId = payload.targetRouterId?.trim();
  const explicitRouter = targetId ? routers.find((r) => r.id === targetId) : undefined;
  const eligible = explicitRouter
    ? [explicitRouter]
    : routers.filter((r) => savedIds.has(r.id) || r.status === 'terhubung');
  if (eligible.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      errors: [
        'Belum ada router MikroTik dengan sandi API tersimpan. Pilih router MikroTik dan masukkan Password API pada form atau simpan di menu MikroTik.',
      ],
    };
  }

  let succeeded = 0;
  const errors: string[] = [];
  const headers = await buildAdminHeaders();

  await Promise.all(
    eligible.map(async (router) => {
      try {
        const resp = await fetch('/api/mikrotik/push-hotspot-profile', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            routerId: router.id,
            host: router.host,
            port: router.apiPort,
            apiPort: router.apiPort,
            apiMode: router.apiMode,
            username: router.username,
            ...(explicitRouter && payload.password ? { password: payload.password } : {}),
            ...(explicitRouter && payload.saveCredentials ? { saveCredentials: true } : {}),
            oldName: payload.oldName,
            name: payload.name,
            rateLimit: payload.rateLimit,
            sharedUsers: payload.sharedUsers,
            durationLabel: payload.durationLabel,
            validityLabel: payload.validityLabel,
          }),
        });
        const json = await parseApiJsonResponse<{ ok?: boolean; error?: string }>(resp);
        if (json.ok) {
          succeeded += 1;
        } else if (json.error) {
          errors.push(`${router.name}: ${json.error}`);
        }
      } catch (err) {
        errors.push(`${router.name}: ${err instanceof Error ? err.message : 'gagal koneksi'}`);
      }
    })
  );

  return { attempted: eligible.length, succeeded, errors };
}

export async function deleteHotspotProfileFromRouters(
  routers: MikrotikRouter[],
  payload: {
    profileName: string;
    targetRouterId?: string;
  }
): Promise<RouterPushSummary> {
  const cleanName = payload.profileName.trim();
  if (!cleanName) {
    return { attempted: 0, succeeded: 0, deleted: 0, errors: [] };
  }
  const savedIds = new Set(await fetchSavedMikrotikRouterIds());
  const targetId = payload.targetRouterId?.trim();
  const explicitRouter = targetId ? routers.find((r) => r.id === targetId) : undefined;
  const eligible = explicitRouter
    ? [explicitRouter]
    : routers.filter((r) => savedIds.has(r.id) || r.status === 'terhubung');
  if (eligible.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      deleted: 0,
      errors:
        routers.length > 0
          ? ['Belum ada router MikroTik dengan sandi API tersimpan di server. Buka menu MikroTik lalu klik Simpan Sandi.']
          : [],
    };
  }

  let succeeded = 0;
  let deletedCount = 0;
  const errors: string[] = [];
  const headers = await buildAdminHeaders();

  await Promise.all(
    eligible.map(async (router) => {
      try {
        const resp = await fetch('/api/mikrotik/delete-hotspot-profile', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            routerId: router.id,
            host: router.host,
            port: router.apiPort,
            apiPort: router.apiPort,
            apiMode: router.apiMode,
            username: router.username,
            profileName: cleanName,
          }),
        });
        const json = await parseApiJsonResponse<{ ok?: boolean; deleted?: boolean; error?: string }>(resp);
        if (json.ok) {
          succeeded += 1;
          if (json.deleted) deletedCount += 1;
        } else if (json.error) {
          errors.push(`${router.name}: ${json.error}`);
        }
      } catch (err) {
        errors.push(`${router.name}: ${err instanceof Error ? err.message : 'gagal koneksi'}`);
      }
    })
  );

  return { attempted: eligible.length, succeeded, deleted: deletedCount, errors };
}

export async function pushHotspotVouchersToRouters(
  routers: MikrotikRouter[],
  payload: {
    targetRouterId?: string;
    routerPassword?: string;
    saveCredentials?: boolean;
    users: Array<{
      oldCode?: string;
      code: string;
      password?: string;
      profileName: string;
      durationLabel?: string;
      speedLimit?: string;
      status?: 'tersedia' | 'terpakai' | 'kadaluarsa';
      disabled?: boolean;
      comment?: string;
    }>;
  }
): Promise<RouterPushSummary> {
  if (routers.length === 0 || payload.users.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      errors: routers.length === 0 ? ['Belum ada router MikroTik yang terdaftar.'] : [],
    };
  }
  const savedIds = new Set(await fetchSavedMikrotikRouterIds());
  const targetId = payload.targetRouterId?.trim();
  const explicitRouter = targetId ? routers.find((r) => r.id === targetId) : undefined;
  const eligible = explicitRouter
    ? [explicitRouter]
    : routers.filter((r) => savedIds.has(r.id) || r.status === 'terhubung');
  if (eligible.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      errors: [
        'Belum ada router MikroTik dengan sandi API tersimpan. Pilih router MikroTik dan masukkan Password API.',
      ],
    };
  }

  let succeeded = 0;
  const errors: string[] = [];
  const headers = await buildAdminHeaders();

  await Promise.all(
    eligible.map(async (router) => {
      try {
        const resp = await fetch('/api/mikrotik/push-hotspot-users', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            routerId: router.id,
            host: router.host,
            port: router.apiPort,
            apiPort: router.apiPort,
            apiMode: router.apiMode,
            username: router.username,
            ...(explicitRouter && payload.routerPassword ? { password: payload.routerPassword } : {}),
            ...(explicitRouter && payload.saveCredentials ? { saveCredentials: true } : {}),
            users: payload.users,
          }),
        });
        const json = await parseApiJsonResponse<{ ok?: boolean; error?: string }>(resp);
        if (json.ok) {
          succeeded += 1;
        } else if (json.error) {
          errors.push(`${router.name}: ${json.error}`);
        }
      } catch (err) {
        errors.push(`${router.name}: ${err instanceof Error ? err.message : 'gagal koneksi'}`);
      }
    })
  );

  return { attempted: eligible.length, succeeded, errors };
}

export async function deleteHotspotVoucherFromRouters(
  routers: MikrotikRouter[],
  payload: {
    code: string;
    targetRouterId?: string;
  }
): Promise<RouterPushSummary> {
  const cleanCode = payload.code.trim();
  if (!cleanCode) {
    return { attempted: 0, succeeded: 0, deleted: 0, errors: [] };
  }
  const savedIds = new Set(await fetchSavedMikrotikRouterIds());
  const targetId = payload.targetRouterId?.trim();
  const explicitRouter = targetId ? routers.find((r) => r.id === targetId) : undefined;
  const eligible = explicitRouter
    ? [explicitRouter]
    : routers.filter((r) => savedIds.has(r.id) || r.status === 'terhubung');
  if (eligible.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      deleted: 0,
      errors:
        routers.length > 0
          ? ['Belum ada router MikroTik dengan sandi API tersimpan di server. Buka menu MikroTik lalu klik Simpan Sandi.']
          : [],
    };
  }

  let succeeded = 0;
  let deletedCount = 0;
  const errors: string[] = [];
  const headers = await buildAdminHeaders();

  await Promise.all(
    eligible.map(async (router) => {
      try {
        const resp = await fetch('/api/mikrotik/delete-hotspot-user', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            routerId: router.id,
            host: router.host,
            port: router.apiPort,
            apiPort: router.apiPort,
            apiMode: router.apiMode,
            username: router.username,
            code: cleanCode,
          }),
        });
        const json = await parseApiJsonResponse<{ ok?: boolean; deleted?: boolean; error?: string }>(resp);
        if (json.ok) {
          succeeded += 1;
          if (json.deleted) deletedCount += 1;
        } else if (json.error) {
          errors.push(`${router.name}: ${json.error}`);
        }
      } catch (err) {
        errors.push(`${router.name}: ${err instanceof Error ? err.message : 'gagal koneksi'}`);
      }
    })
  );

  return { attempted: eligible.length, succeeded, deleted: deletedCount, errors };
}

export async function syncHotspotRumahanCustomerToMikrotik(
  routers: MikrotikRouter[],
  payload: {
    action: 'upsert' | 'delete';
    targetRouterId?: string;
    routerPassword?: string;
    saveCredentials?: boolean;
    username: string;
    oldUsername?: string;
    password?: string;
    profileName?: string;
    disabled?: boolean;
    comment?: string;
  }
): Promise<RouterPushSummary> {
  if (payload.action === 'delete') {
    return deleteHotspotVoucherFromRouters(routers, {
      code: payload.username,
      targetRouterId: payload.targetRouterId,
    });
  }
  return pushHotspotVouchersToRouters(routers, {
    targetRouterId: payload.targetRouterId,
    routerPassword: payload.routerPassword,
    saveCredentials: payload.saveCredentials,
    users: [
      {
        oldCode:
          payload.oldUsername && payload.oldUsername !== payload.username
            ? payload.oldUsername
            : undefined,
        code: payload.username,
        password: payload.password || payload.username,
        profileName: payload.profileName || 'default',
        durationLabel: '',
        disabled: Boolean(payload.disabled),
        comment: payload.comment || 'Hotspot Rumahan',
      },
    ],
  });
}

export interface MikrotikInterfaceItem {
  name: string;
  defaultName: string;
  type: string;
  running: boolean;
  disabled: boolean;
  comment: string;
  macAddress: string;
  rxBytes: number;
  txBytes: number;
}

export interface MikrotikInterfaceTrafficResult {
  ok: boolean;
  interfaceName?: string;
  rxBps?: number;
  txBps?: number;
  rxMbps?: number;
  txMbps?: number;
  rxPacketsPerSec?: number;
  txPacketsPerSec?: number;
  rxBytesTotal?: number;
  txBytesTotal?: number;
  running?: boolean;
  mode?: 'monitor' | 'counter';
  timestamp?: string;
  error?: string;
}

export async function fetchMikrotikInterfaces(
  router: MikrotikRouter,
  options?: { password?: string; saveCredentials?: boolean }
): Promise<{ ok: boolean; interfaces: MikrotikInterfaceItem[]; error?: string }> {
  try {
    const headers = await buildAdminHeaders();
    const resp = await fetch('/api/mikrotik/interfaces', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        routerId: router.id,
        host: router.host,
        port: router.apiPort,
        apiPort: router.apiPort,
        apiMode: router.apiMode,
        username: router.username,
        ...(options?.password ? { password: options.password } : {}),
        ...(options?.saveCredentials ? { saveCredentials: true } : {}),
      }),
    });
    const json = await parseApiJsonResponse<{
      ok?: boolean;
      interfaces?: MikrotikInterfaceItem[];
      error?: string;
    }>(resp);
    if (json.ok) {
      return { ok: true, interfaces: Array.isArray(json.interfaces) ? json.interfaces : [] };
    }
    return { ok: false, interfaces: [], error: json.error || 'Gagal mengambil daftar interface.' };
  } catch (err) {
    return {
      ok: false,
      interfaces: [],
      error: err instanceof Error ? err.message : 'Gagal menghubungi server.',
    };
  }
}

export async function fetchMikrotikInterfaceTraffic(
  router: MikrotikRouter,
  interfaceName: string
): Promise<MikrotikInterfaceTrafficResult> {
  try {
    const headers = await buildAdminHeaders();
    const resp = await fetch('/api/mikrotik/interface-traffic', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        routerId: router.id,
        host: router.host,
        port: router.apiPort,
        apiPort: router.apiPort,
        apiMode: router.apiMode,
        username: router.username,
        interfaceName,
      }),
    });
    const json = await parseApiJsonResponse<MikrotikInterfaceTrafficResult>(resp);
    return json;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal membaca trafik WAN.',
    };
  }
}

const ID_MONTH_NAMES = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export interface AutoGenerateInvoicesResult {
  generatedCount: number;
  waSentOk: number;
  waFailed: number;
  names: string[];
  periodLabels: string[];
}

export function getCustomersDueWithinLeadDays(
  customers: Customer[],
  transactions: FinancialTransaction[],
  leadDays = 10,
  refDate = new Date()
): Array<{
  customer: Customer;
  targetYear: number;
  targetMonth: number;
  periodKey: string;
  periodLabel: string;
  daysUntilDue: number;
}> {
  const y = refDate.getFullYear();
  const m = refDate.getMonth();
  const todayStart = new Date(y, m, refDate.getDate()).getTime();
  const msPerDay = 24 * 60 * 60 * 1000;
  const ny = m === 11 ? y + 1 : y;
  const nm = m === 11 ? 0 : m + 1;

  const result: Array<{
    customer: Customer;
    targetYear: number;
    targetMonth: number;
    periodKey: string;
    periodLabel: string;
    daysUntilDue: number;
  }> = [];

  for (const c of customers) {
    if (c.monthlyFee <= 0) continue;
    const created = parseFirestoreOrLocalDate(c.createdAt);
    if (
      created &&
      created.getFullYear() === y &&
      created.getMonth() === m &&
      created.getDate() === refDate.getDate()
    ) {
      continue;
    }

    const rawDue = Math.max(1, Math.min(31, Number(c.dueDay) || 10));
    const currentDueDay = Math.min(rawDue, getDaysInMonth(y, m));
    const currentDueDate = new Date(y, m, currentDueDay);
    const diffCurrent = Math.round((currentDueDate.getTime() - todayStart) / msPerDay);

    const nextDueDay = Math.min(rawDue, getDaysInMonth(ny, nm));
    const nextDueDate = new Date(ny, nm, nextDueDay);
    const diffNext = Math.round((nextDueDate.getTime() - todayStart) / msPerDay);

    let targetYear = y;
    let targetMonth = m;
    let daysUntilDue = diffCurrent;

    if (diffCurrent >= 0 && diffCurrent <= leadDays) {
      targetYear = y;
      targetMonth = m;
      daysUntilDue = diffCurrent;
    } else if (diffNext >= 0 && diffNext <= leadDays) {
      targetYear = ny;
      targetMonth = nm;
      daysUntilDue = diffNext;
    } else {
      continue;
    }

    const periodKey = `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}`;
    const periodLabel = `${ID_MONTH_NAMES[targetMonth]} ${targetYear}`;
    if (c.lastAutoRenewPeriodKey === periodKey) continue;

    const alreadyBilled = transactions.some((tx) => {
      if (tx.customerId !== c.id || tx.category !== 'Tagihan Bulanan' || tx.status === 'batal') {
        return false;
      }
      if (tx.status === 'pending') return true;
      const descLower = (tx.description || '').toLowerCase();
      if (descLower.includes(periodLabel.toLowerCase())) return true;
      const txDate = parseFirestoreOrLocalDate(tx.createdAt);
      if (
        txDate &&
        txDate.getFullYear() === targetYear &&
        txDate.getMonth() === targetMonth
      ) {
        return true;
      }
      return false;
    });
    if (alreadyBilled) continue;

    result.push({
      customer: c,
      targetYear,
      targetMonth,
      periodKey,
      periodLabel,
      daysUntilDue,
    });
  }

  return result;
}

export async function runAutoGenerateUpcomingInvoices(ctx: {
  uid: string;
  cashierName?: string;
  customers: Customer[];
  transactions: FinancialTransaction[];
  waSettings?: WaSettings;
  brandName?: string;
  officeAddress?: string;
  whatsappNumber?: string;
  leadDays?: number;
}): Promise<AutoGenerateInvoicesResult> {
  const leadDays = ctx.leadDays ?? 10;
  const eligible = getCustomersDueWithinLeadDays(ctx.customers, ctx.transactions, leadDays);
  if (eligible.length === 0) {
    return { generatedCount: 0, waSentOk: 0, waFailed: 0, names: [], periodLabels: [] };
  }

  const groups = new Map<
    string,
    { targetYear: number; targetMonth: number; periodLabel: string; customerIds: string[] }
  >();
  for (const item of eligible) {
    const existing = groups.get(item.periodKey);
    if (existing) {
      existing.customerIds.push(item.customer.id);
    } else {
      groups.set(item.periodKey, {
        targetYear: item.targetYear,
        targetMonth: item.targetMonth,
        periodLabel: item.periodLabel,
        customerIds: [item.customer.id],
      });
    }
  }

  const customerMap = new Map(ctx.customers.map((c) => [c.id, c]));
  const defaultWa = getDefaultWaSettings();
  const invoiceTpl = ctx.waSettings?.tplInvoice || defaultWa.tplInvoice || '';
  const shouldSendWa = ctx.waSettings?.autoSendInvoice ?? true;

  let generatedCount = 0;
  let waSentOk = 0;
  let waFailed = 0;
  const names: string[] = [];
  const periodLabels: string[] = [];

  for (const grp of groups.values()) {
    const created = await generateMonthlyInvoicesBatch({
      uid: ctx.uid,
      cashierName: ctx.cashierName || `Auto H-${leadDays}`,
      customers: ctx.customers,
      existingTransactions: ctx.transactions,
      periodLabel: grp.periodLabel,
      resetPaidToUnpaid: true,
      customerIds: grp.customerIds,
      prorataNewCustomers: true,
      prorataBasis: 'calendar',
      targetYear: grp.targetYear,
      targetMonth: grp.targetMonth,
    });
    if (created.length > 0) {
      periodLabels.push(grp.periodLabel);
    }
    generatedCount += created.length;
    for (const inv of created) {
      const customer = customerMap.get(inv.customerId);
      if (!customer) continue;
      names.push(customer.fullName);
      if (shouldSendWa && customer.phone && customer.phone !== '-') {
        const waRes = await sendPendingInvoiceWa({
          phone: customer.phone,
          template: invoiceTpl,
          dueDateLabel: `Tanggal ${customer.dueDay || 10}`,
          invoiceData: {
            invoiceNumber: inv.invoiceNumber,
            brandName: ctx.brandName || 'IQO MEDIA',
            officeAddress: ctx.officeAddress,
            whatsappNumber: ctx.whatsappNumber,
            customerName: customer.fullName,
            customerCode: customer.customerCode,
            customerPhone: customer.phone,
            customerAddress: `${customer.address}${customer.rtRw ? ` (${customer.rtRw})` : ''}`,
            packageName: customer.packageName,
            description: inv.description,
            amount: inv.amount,
            paymentMethod: 'QRIS / Transfer',
            periodLabel: inv.periodLabel,
            cashierName: ctx.cashierName || `Auto H-${leadDays}`,
            remainingBalance: customer.balance || 0,
            statusLabel: 'BELUM BAYAR',
          },
        });
        await addWaLog(ctx.uid, {
          recipient: waRes.recipient || customer.phone,
          templateType: `auto-tagihan-H${leadDays}`,
          message: waRes.message,
          channel: waRes.ok ? 'baileys-bot' : 'wa-web',
          status: waRes.ok ? 'terkirim' : 'gagal',
          detail: waRes.ok
            ? `Auto H-${leadDays} ${inv.invoiceNumber}${waRes.withPdf ? ' (+PDF)' : ''}`
            : waRes.error || 'Bot WA belum terhubung',
        }).catch(() => {});
        if (waRes.ok) waSentOk += 1;
        else waFailed += 1;
      }
    }
  }

  return { generatedCount, waSentOk, waFailed, names, periodLabels };
}


