export function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    value = value * 256 + num;
  }
  return value >>> 0;
}

export function intToIpv4(num: number): string {
  const n = num >>> 0;
  return [
    (n >>> 24) & 255,
    (n >>> 16) & 255,
    (n >>> 8) & 255,
    n & 255,
  ].join('.');
}

interface IpRangeBounds {
  start: number;
  end: number;
}

function parseSingleRangeToken(token: string): IpRangeBounds | null {
  const clean = token.trim();
  if (!clean || clean.includes(':')) return null;

  if (clean.includes('-')) {
    const [rawStart, rawEnd] = clean.split('-');
    const startInt = parseIpv4ToInt(rawStart || '');
    const endInt = parseIpv4ToInt(rawEnd || '');
    if (startInt === null || endInt === null) return null;
    return startInt <= endInt
      ? { start: startInt, end: endInt }
      : { start: endInt, end: startInt };
  }

  if (clean.includes('/')) {
    const [rawIp, rawPrefix] = clean.split('/');
    const baseInt = parseIpv4ToInt(rawIp || '');
    const prefix = Number(rawPrefix);
    if (baseInt === null || !Number.isInteger(prefix) || prefix < 8 || prefix > 32) {
      return null;
    }
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    const net = (baseInt & mask) >>> 0;
    const hostBits = 32 - prefix;
    const total = Math.pow(2, hostBits);
    const bcast = (net + total - 1) >>> 0;
    if (prefix <= 30) {
      return { start: (net + 1) >>> 0, end: (bcast - 1) >>> 0 };
    }
    return { start: net, end: bcast };
  }

  const single = parseIpv4ToInt(clean);
  if (single === null) return null;
  return { start: single, end: single };
}

export function parsePoolRangesText(rangesText: string): IpRangeBounds[] {
  if (!rangesText || !rangesText.trim()) return [];
  return rangesText
    .split(/[\s,;]+/)
    .map(parseSingleRangeToken)
    .filter((item): item is IpRangeBounds => item !== null);
}

export function allocateFreeIpFromRanges(
  rangesText: string,
  usedIps: string[],
  localAddress?: string
): string | null {
  const boundsList = parsePoolRangesText(rangesText);
  if (boundsList.length === 0) return null;

  const usedSet = new Set<string>();
  for (const raw of usedIps) {
    const trimmed = (raw || '').trim();
    if (parseIpv4ToInt(trimmed) !== null) {
      usedSet.add(trimmed);
    }
  }
  const cleanLocal = (localAddress || '').trim();
  if (cleanLocal && parseIpv4ToInt(cleanLocal) !== null) {
    usedSet.add(cleanLocal);
  }

  let scanned = 0;
  const maxScan = 65536;
  for (const bounds of boundsList) {
    for (let cur = bounds.start; cur <= bounds.end; cur++) {
      if (scanned >= maxScan) return null;
      scanned += 1;
      const lastOctet = cur & 255;
      if (bounds.end > bounds.start && (lastOctet === 0 || lastOctet === 255)) {
        continue;
      }
      const candidate = intToIpv4(cur);
      if (!usedSet.has(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

export function derivePoolSubnetFallback(
  localAddress: string,
  usedIps: string[]
): string | null {
  const baseInt = parseIpv4ToInt(localAddress || '');
  if (baseInt === null) return null;
  const netPrefix = (baseInt & 0xffffff00) >>> 0;
  const start = (netPrefix + 2) >>> 0;
  const end = (netPrefix + 254) >>> 0;
  return allocateFreeIpFromRanges(`${intToIpv4(start)}-${intToIpv4(end)}`, usedIps, localAddress);
}
