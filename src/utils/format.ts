import type { Timestamp } from 'firebase/firestore';

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}h ${hours}j`;
  if (hours > 0) return `${hours}j ${mins}m`;
  return `${mins}m`;
}

export function formatTimestamp(ts?: Timestamp | null): string {
  if (!ts) return 'Baru saja';
  try {
    const d = ts.toDate();
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return 'Baru saja';
  }
}

export function getOpticalQuality(rxDbm: number): {
  label: string;
  toneClass: string;
} {
  if (rxDbm <= -35) {
    return { label: 'LOS / Putus', toneClass: 'text-red-700' };
  }
  if (rxDbm < -27) {
    return { label: 'Redaman Tinggi', toneClass: 'text-amber-700' };
  }
  return { label: 'Optimal', toneClass: 'text-emerald-700' };
}

export function generateInvoiceCode(): string {
  const now = new Date();
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `INV-${y}${m}${d}-${rand}`;
}

export function formatBytes(bytes?: number): string {
  const val = typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (val < 1024) return `${Math.round(val)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let num = val / 1024;
  let idx = 0;
  while (num >= 1024 && idx < units.length - 1) {
    num /= 1024;
    idx += 1;
  }
  const decimals = num >= 100 ? 0 : num >= 10 ? 1 : 2;
  return `${num.toFixed(decimals)} ${units[idx]}`;
}

const SHORT_MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

function clampDayInMonth(year: number, monthIndex: number, targetDay: number): Date {
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  const day = Math.max(1, Math.min(lastDay, Math.round(targetDay || 10)));
  return new Date(year, monthIndex, day, 0, 0, 0, 0);
}

export function getBillingPeriodInfo(
  dueDay: number,
  refDate = new Date()
): {
  periodKey: string;
  periodLabel: string;
  startDate: Date;
  endDate: Date;
} {
  const safeDueDay = Math.max(1, Math.min(31, Math.round(dueDay || 10)));
  const year = refDate.getFullYear();
  const month = refDate.getMonth();
  const currentBoundary = clampDayInMonth(year, month, safeDueDay);

  let startDate: Date;
  let nextBoundary: Date;
  if (refDate.getTime() >= currentBoundary.getTime()) {
    startDate = currentBoundary;
    nextBoundary = clampDayInMonth(year, month + 1, safeDueDay);
  } else {
    startDate = clampDayInMonth(year, month - 1, safeDueDay);
    nextBoundary = currentBoundary;
  }

  const endDate = new Date(nextBoundary.getTime() - 86400000);
  const startMonth = String(startDate.getMonth() + 1).padStart(2, '0');
  const periodKey = `${startDate.getFullYear()}-${startMonth}`;
  const fmt = (d: Date) =>
    `${d.getDate()} ${SHORT_MONTHS_ID[d.getMonth()]} ${d.getFullYear()}`;
  const periodLabel = `${fmt(startDate)} - ${fmt(endDate)}`;

  return { periodKey, periodLabel, startDate, endDate };
}
