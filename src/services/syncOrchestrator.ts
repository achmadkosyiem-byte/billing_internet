import { auth } from '../firebase';
import { getServerAuthToken } from './localStoreService';
import { getRealtimeClientId } from './realtimeClient';
import {
  applyMikrotikActiveSnapshot,
  autoIsolateOverdueCustomers,
  importPppoeProfilesFromMikrotik,
  importPppoeSecretsFromMikrotik,
  reconcileTopologyNodes,
  syncDevicesFromGenieAcs,
} from './firestoreService';
import type {
  AcsDevice,
  Customer,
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

  const headers = await buildAdminHeaders();
  const savedRouterIds = new Set(await fetchSavedMikrotikRouterIds());
  const readyRouters = ctx.mikrotikRouters.filter((r) => savedRouterIds.has(r.id));

  if (readyRouters.length === 0) {
    notes.push('Belum ada router MikroTik dengan kredensial tersimpan di server.');
    return { routersChecked, activeConnections, updatedAccounts, notes };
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

  return { routersChecked, activeConnections, updatedAccounts, notes };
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
  isolatedCount: number;
  mikrotikSynced: number;
  names: string[];
  errors: string[];
}

export async function runAutoIsolateOverdueCustomers(ctx: {
  customers: Customer[];
  pppoeAccounts: PppoeAccount[];
  devices: AcsDevice[];
  pppoeProfiles: PppoeProfile[];
  mikrotikRouters: MikrotikRouter[];
  waSettings?: WaSettings;
  brandName?: string;
}): Promise<AutoIsolirResult> {
  const res = await autoIsolateOverdueCustomers({
    customers: ctx.customers,
    pppoeAccounts: ctx.pppoeAccounts,
    devices: ctx.devices,
  });
  if (res.isolatedCount === 0) {
    return { isolatedCount: 0, mikrotikSynced: 0, names: [], errors: [] };
  }

  let mikrotikSynced = 0;
  const errors: string[] = [];
  const names = res.targets.map((t) => t.customer.fullName);

  for (const target of res.targets) {
    if (target.pppoeUser) {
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
      const msg = ctx.waSettings.tplIsolir
        .replace(/\{\{nama\}\}/g, target.customer.fullName)
        .replace(/\{\{kode_pelanggan\}\}/g, target.customer.customerCode)
        .replace(/\{\{paket\}\}/g, target.customer.packageName)
        .replace(/\{\{tagihan\}\}/g, formatRupiah(target.customer.monthlyFee))
        .replace(/\{\{invoice\}\}/g, `TAG-${target.customer.customerCode}`)
        .replace(/\{\{jatuh_tempo\}\}/g, `Tanggal ${target.customer.dueDay}`)
        .replace(/\{\{brand\}\}/g, ctx.brandName || 'IQO MEDIA');
      void fetch('/api/wa/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: target.customer.phone, message: msg }),
      }).catch(() => {});
    }
  }

  const isolatedIds = new Set(res.targets.map((t) => t.customer.id));
  const isolatedUsers = new Set(
    res.targets.map((t) => t.pppoeUser.trim().toLowerCase()).filter(Boolean)
  );
  const nextCustomers = ctx.customers.map((c) =>
    isolatedIds.has(c.id) ? { ...c, billingStatus: 'isolir' as const } : c
  );
  const nextAccounts = ctx.pppoeAccounts.map((a) =>
    isolatedIds.has(a.customerId) || isolatedUsers.has(a.username.trim().toLowerCase())
      ? { ...a, status: 'isolir' as const, profile: 'ISOLIR-POOL' }
      : a
  );
  void syncUsersToRadiusServer({
    pppoeProfiles: ctx.pppoeProfiles,
    pppoeAccounts: nextAccounts,
    customers: nextCustomers,
  }).catch(() => {});

  return {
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

