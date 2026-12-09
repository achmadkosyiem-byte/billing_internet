import type { VoucherCharType, VoucherSettings } from '../types';

const CHARSETS: Record<VoucherCharType, string> = {
  alnum_upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
  alpha_upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  alpha_lower: 'abcdefghjkmnpqrstuvwxyz',
  numeric: '0123456789',
  alnum_mixed: 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789',
};

export function randomSegment(length: number, charType: VoucherCharType): string {
  const safeLen = Math.max(4, Math.min(16, Math.round(length)));
  const pool = CHARSETS[charType] || CHARSETS.alnum_upper;
  let out = '';
  for (let i = 0; i < safeLen; i++) {
    out += pool.charAt(Math.floor(Math.random() * pool.length));
  }
  return out;
}

export function extractProfileShortCode(profileName: string): string {
  const tokens = profileName
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return 'HS';
  if (tokens.length === 1) return tokens[0].slice(0, 4);
  return tokens
    .map((t) => (/^\d+$/.test(t) ? t.slice(0, 2) : t.charAt(0)))
    .join('')
    .slice(0, 4);
}

export function generateVoucherCredential(
  settings: Pick<
    VoucherSettings,
    'prefix' | 'separator' | 'codeLength' | 'charType' | 'userMode' | 'includeProfileCode'
  >,
  profileName: string
): { code: string; password?: string } {
  const parts: string[] = [];
  const cleanPrefix = settings.prefix.trim().slice(0, 16);
  if (cleanPrefix) {
    parts.push(cleanPrefix);
  }
  if (settings.includeProfileCode) {
    parts.push(extractProfileShortCode(profileName));
  }
  parts.push(randomSegment(settings.codeLength, settings.charType));

  const code = parts.join(settings.separator).slice(0, 40);
  if (settings.userMode === 'up') {
    const pwdLen = Math.max(4, Math.min(10, settings.codeLength));
    const password = randomSegment(pwdLen, settings.charType).slice(0, 32);
    return { code, password };
  }
  return { code };
}
