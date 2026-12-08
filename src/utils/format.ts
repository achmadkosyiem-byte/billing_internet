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
