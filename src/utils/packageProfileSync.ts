import type { InternetPackage, PppoeProfile, PulledMikrotikProfileItem } from '../types';
import { formatRupiah } from './format';

export interface UnifiedPlanOption {
  profileName: string;
  rateLimit: string;
  speedMbps: number;
  monthlyPrice: number;
  packageId: string;
  packageName: string;
  pkg: InternetPackage;
  label: string;
}

export function parseSpeedMbps(rateLimit: string): number {
  const m = (rateLimit || '').match(/(\d+(?:\.\d+)?)\s*([MmKk])/);
  if (!m) return 20;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return 20;
  return m[2].toLowerCase() === 'k'
    ? Math.max(1, Math.round(val / 1000))
    : Math.max(1, Math.round(val));
}

export function isProfileSyncedPackageId(packageId: string): boolean {
  return packageId.startsWith('pkg_prof_') || packageId.startsWith('pkg_mk_');
}

export function filterActivePackages(
  packages: InternetPackage[],
  pppoeProfiles: PppoeProfile[]
): InternetPackage[] {
  const activeProfileNames = new Set(
    pppoeProfiles
      .filter((pf) => !pf.name.trim().toUpperCase().includes('ISOLIR'))
      .map((pf) => pf.name.trim().toLowerCase())
      .filter(Boolean)
  );
  return packages.filter((pk) => {
    if (!isProfileSyncedPackageId(pk.id)) {
      return true;
    }
    return activeProfileNames.has(pk.name.trim().toLowerCase());
  });
}

export function filterProfilesForRouter(
  pppoeProfiles: PppoeProfile[],
  routerId?: string,
  routerName?: string,
  liveRouterProfiles?: PulledMikrotikProfileItem[]
): PppoeProfile[] {
  const nonIsolir = pppoeProfiles.filter(
    (pf) => !pf.name.trim().toUpperCase().includes('ISOLIR')
  );
  if (!routerId) {
    return nonIsolir;
  }

  const normalizedRouterName = (routerName || '').trim().toLowerCase();
  const savedForRouter = nonIsolir.filter((pf) => {
    if (pf.mikrotikRouterId) return pf.mikrotikRouterId === routerId;
    if (normalizedRouterName && pf.mikrotikRouterName) {
      return pf.mikrotikRouterName.trim().toLowerCase() === normalizedRouterName;
    }
    return false;
  });

  if (liveRouterProfiles && liveRouterProfiles.length > 0) {
    const customLive = liveRouterProfiles.filter((item) => {
      const lower = item.name.trim().toLowerCase();
      return (
        lower &&
        !lower.includes('isolir') &&
        lower !== 'default' &&
        lower !== 'default-encryption'
      );
    });
    const sourceLive = customLive.length > 0 ? customLive : liveRouterProfiles;
    const byKey = new Map<string, PppoeProfile>();

    for (const item of sourceLive) {
      const cleanName = item.name.trim();
      const key = cleanName.toLowerCase();
      if (!key || key.includes('isolir')) continue;
      const savedMatch =
        savedForRouter.find((pf) => pf.name.trim().toLowerCase() === key) ||
        nonIsolir.find(
          (pf) => pf.name.trim().toLowerCase() === key && !pf.mikrotikRouterId
        );
      byKey.set(key, {
        id: savedMatch?.id || `live_prof_${routerId}_${key}`,
        name: savedMatch?.name || cleanName,
        rateLimit: item.rateLimit || savedMatch?.rateLimit || '20M/20M',
        localAddress: item.localAddress || savedMatch?.localAddress || '',
        remotePool: item.remotePool || savedMatch?.remotePool || '',
        sharedUsers: item.sharedUsers || savedMatch?.sharedUsers || 1,
        monthlyPrice: savedMatch?.monthlyPrice ?? 150000,
        mikrotikRouterId: routerId,
        mikrotikRouterName: routerName || savedMatch?.mikrotikRouterName || '',
        ownerId: savedMatch?.ownerId || 'admin',
      });
    }

    for (const pf of savedForRouter) {
      const key = pf.name.trim().toLowerCase();
      if (key && !byKey.has(key)) {
        byKey.set(key, pf);
      }
    }

    return Array.from(byKey.values());
  }

  return savedForRouter;
}

export function buildUnifiedPlanOptions(
  pppoeProfiles: PppoeProfile[],
  packages: InternetPackage[],
  options?: { strictRouterFilter?: boolean }
): UnifiedPlanOption[] {
  const validPackages = filterActivePackages(packages, pppoeProfiles);
  const nonIsolir = pppoeProfiles.filter(
    (pf) => !pf.name.trim().toUpperCase().includes('ISOLIR')
  );

  if (nonIsolir.length > 0) {
    return nonIsolir.map((pf) => {
      const pfLower = pf.name.trim().toLowerCase();
      const speedMbps = parseSpeedMbps(pf.rateLimit);
      const matchedPkg =
        validPackages.find((pk) => pk.name.trim().toLowerCase() === pfLower) ||
        validPackages.find((pk) => pk.speedMbps === speedMbps);

      const monthlyPrice =
        pf.monthlyPrice > 0 ? pf.monthlyPrice : matchedPkg?.monthlyPrice ?? 150000;
      const slug = pfLower.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'pppoe';
      const pkg: InternetPackage = matchedPkg
        ? {
            ...matchedPkg,
            name: pf.name,
            speedMbps,
            monthlyPrice,
          }
        : {
            id: `pkg_prof_${slug}`,
            name: pf.name,
            speedMbps,
            monthlyPrice,
            installationFee: 150000,
            mitraCommissionPct: 10,
            salesBonus: 35000,
            active: true,
            ownerId: pf.ownerId || 'admin',
          };

      return {
        profileName: pf.name,
        rateLimit: pf.rateLimit || `${speedMbps}M/${speedMbps}M`,
        speedMbps,
        monthlyPrice,
        packageId: pkg.id,
        packageName: pf.name,
        pkg,
        label: `${pf.name} (${pf.rateLimit || `${speedMbps} Mbps`}) — ${formatRupiah(monthlyPrice)}/bln`,
      };
    });
  }

  if (options?.strictRouterFilter) {
    return [];
  }

  return validPackages.map((pk) => {
    const guessedProfile = `${pk.speedMbps}M-Home`;
    return {
      profileName: guessedProfile,
      rateLimit: `${pk.speedMbps}M/${pk.speedMbps}M`,
      speedMbps: pk.speedMbps,
      monthlyPrice: pk.monthlyPrice,
      packageId: pk.id,
      packageName: pk.name,
      pkg: pk,
      label: `${pk.name} (${pk.speedMbps} Mbps) — ${formatRupiah(pk.monthlyPrice)}/bln`,
    };
  });
}

export function findUnifiedPlanOption(
  options: UnifiedPlanOption[],
  hint?: { profileName?: string; packageId?: string; packageName?: string }
): UnifiedPlanOption | undefined {
  if (options.length === 0) return undefined;
  const profLower = (hint?.profileName || '').trim().toLowerCase();
  const pkgNameLower = (hint?.packageName || '').trim().toLowerCase();
  if (profLower && !profLower.includes('isolir')) {
    const byProf = options.find((o) => o.profileName.trim().toLowerCase() === profLower);
    if (byProf) return byProf;
  }
  if (hint?.packageId) {
    const byId = options.find((o) => o.packageId === hint.packageId);
    if (byId) return byId;
  }
  if (pkgNameLower) {
    const byPkgName = options.find(
      (o) =>
        o.packageName.trim().toLowerCase() === pkgNameLower ||
        o.profileName.trim().toLowerCase() === pkgNameLower
    );
    if (byPkgName) return byPkgName;
  }
  return options[0];
}
