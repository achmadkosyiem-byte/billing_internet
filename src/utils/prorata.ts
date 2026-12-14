export type ProrataBasis = 'calendar' | 'fixed30';

export interface ProrataCalculationResult {
  valid: boolean;
  activeDays: number;
  totalCycleDays: number;
  dailyRate: number;
  rawAmount: number;
  amount: number;
  periodText: string;
  summary: string;
}

export function getDaysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

export function toIsoDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseIsoDateLocal(isoDate: string): Date | null {
  const m = (isoDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const month0 = Number(m[2]) - 1;
  const day = Number(m[3]);
  const dt = new Date(y, month0, day);
  if (dt.getFullYear() !== y || dt.getMonth() !== month0 || dt.getDate() !== day) {
    return null;
  }
  return dt;
}

export function parseFirestoreOrLocalDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const dt = new Date(value);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  if (typeof value === 'string') {
    const isoOnly = parseIsoDateLocal(value);
    if (isoOnly) return isoOnly;
    const dt = new Date(value);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  if (typeof value === 'object') {
    const obj = value as { toDate?: () => Date; seconds?: number };
    if (typeof obj.toDate === 'function') {
      const dt = obj.toDate();
      return dt instanceof Date && !Number.isNaN(dt.getTime()) ? dt : null;
    }
    if (typeof obj.seconds === 'number') {
      const dt = new Date(obj.seconds * 1000);
      return Number.isNaN(dt.getTime()) ? null : dt;
    }
  }
  return null;
}

export function formatShortIdDateRange(start: Date, end: Date): string {
  const monthFmt = new Intl.DateTimeFormat('id-ID', { month: 'short' });
  const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
  if (sameMonth) {
    return `${start.getDate()}–${end.getDate()} ${monthFmt.format(end)} ${end.getFullYear()}`;
  }
  const fullFmt = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return `${fullFmt.format(start)} – ${fullFmt.format(end)}`;
}

export function calculateProrataAmount(params: {
  monthlyFee: number;
  startDate: string;
  endDate: string;
  basis?: ProrataBasis;
  roundToHundred?: boolean;
}): ProrataCalculationResult {
  const basis = params.basis || 'calendar';
  const fee = Math.max(0, Number(params.monthlyFee) || 0);
  const start = parseIsoDateLocal(params.startDate);
  const end = parseIsoDateLocal(params.endDate);

  if (!start || !end || end.getTime() < start.getTime()) {
    return {
      valid: false,
      activeDays: 0,
      totalCycleDays: basis === 'fixed30' ? 30 : 30,
      dailyRate: 0,
      rawAmount: 0,
      amount: fee,
      periodText: '-',
      summary: 'Tanggal mulai harus lebih awal atau sama dengan tanggal akhir.',
    };
  }

  const msPerDay = 24 * 60 * 60 * 1000;
  const activeDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / msPerDay) + 1);
  const totalCycleDays =
    basis === 'fixed30' ? 30 : getDaysInMonth(start.getFullYear(), start.getMonth());
  const dailyRate = totalCycleDays > 0 ? fee / totalCycleDays : 0;
  const rawAmount = dailyRate * activeDays;
  const rounded =
    params.roundToHundred === false ? Math.round(rawAmount) : Math.round(rawAmount / 100) * 100;
  const amount = fee > 0 ? Math.max(1000, rounded) : 0;
  const periodText = formatShortIdDateRange(start, end);

  return {
    valid: true,
    activeDays,
    totalCycleDays,
    dailyRate,
    rawAmount,
    amount,
    periodText,
    summary: `Prorata ${activeDays}/${totalCycleDays} hr (${periodText})`,
  };
}
