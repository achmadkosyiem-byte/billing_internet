export interface WaApiStatus {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected' | 'error';
  qrDataUrl: string | null;
  phoneNumber: string | null;
  pushName: string | null;
  lastError: string | null;
  updatedAt: string;
}

export interface WaAntiSpamConfig {
  enabled: boolean;
  minDelaySec: number;
  maxDelaySec: number;
  batchSize: number;
  batchCooldownSec: number;
  dailyLimit: number;
  typingSimulation: boolean;
  dedupWindowMinutes: number;
}

export interface WaAntiSpamStats {
  dateKey: string;
  sentToday: number;
  batchCount: number;
  dedupBlockedToday: number;
  limitBlockedToday: number;
  lastSentAt: string | null;
  lastError: string | null;
  queueLength: number;
  processing: boolean;
  nextAllowedSendAt: string | null;
  cooldownActive: boolean;
  waitSecondsRemaining: number;
}

export interface WaInvoiceAttachmentData {
  invoiceNumber: string;
  brandName?: string;
  officeAddress?: string;
  whatsappNumber?: string;
  customerName: string;
  customerCode?: string;
  customerPhone?: string;
  customerAddress?: string;
  packageName: string;
  description?: string;
  amount: number;
  paymentMethod: string;
  paidAtLabel?: string;
  periodLabel?: string;
  cashierName?: string;
  remainingBalance?: number;
  statusLabel?: string;
}

export function normalizePhoneForWa(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8')) {
    digits = `62${digits}`;
  }
  return digits;
}

export function renderWaTemplate(
  template: string,
  variables: Record<string, string>
): string {
  let output = template;
  for (const [key, val] of Object.entries(variables)) {
    output = output.split(`{{${key}}}`).join(val);
  }
  return output;
}

function formatRupiahPlain(amount: number): string {
  const safe = Math.max(0, Math.round(Number(amount) || 0));
  return `Rp ${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export function buildPaymentInvoiceBlock(inv: WaInvoiceAttachmentData): string {
  const paidDate =
    inv.paidAtLabel ||
    new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());

  const lines = [
    `*FAKTUR PEMBAYARAN — ${(inv.brandName || 'IQO MEDIA').toUpperCase()}*`,
    `No. Faktur   : ${inv.invoiceNumber}`,
    `Tanggal      : ${paidDate}`,
    `Pelanggan    : ${inv.customerName}${inv.customerCode ? ` (${inv.customerCode})` : ''}`,
    `Paket        : ${inv.packageName}`,
    ...(inv.periodLabel ? [`Periode      : ${inv.periodLabel}`] : []),
    `Metode Bayar : ${inv.paymentMethod}`,
    `Total Bayar  : *${formatRupiahPlain(inv.amount)}*`,
    `Status       : *${(inv.statusLabel || 'LUNAS').toUpperCase()}*`,
    ...(typeof inv.remainingBalance === 'number' && Number.isFinite(inv.remainingBalance)
      ? [`Sisa Saldo   : ${formatRupiahPlain(inv.remainingBalance)}`]
      : []),
  ];
  return lines.join('\n');
}

export function renderPaymentInvoiceWaMessage(
  template: string,
  inv: WaInvoiceAttachmentData,
  extraVars: Record<string, string> = {}
): string {
  const fakturBlock = buildPaymentInvoiceBlock(inv);
  const vars: Record<string, string> = {
    nama: inv.customerName,
    kode_pelanggan: inv.customerCode || '-',
    paket: inv.packageName,
    invoice: inv.invoiceNumber,
    tagihan: formatRupiahPlain(inv.amount),
    nominal: formatRupiahPlain(inv.amount),
    metode: inv.paymentMethod,
    periode: inv.periodLabel || 'Periode Berjalan',
    sisa_saldo:
      typeof inv.remainingBalance === 'number' && Number.isFinite(inv.remainingBalance)
        ? formatRupiahPlain(inv.remainingBalance)
        : 'Rp 0',
    brand: inv.brandName || 'IQO MEDIA',
    faktur: fakturBlock,
    ...extraVars,
  };
  const hasFakturPlaceholder = template.includes('{{faktur}}');
  const rendered = renderWaTemplate(template, vars).trim();
  if (hasFakturPlaceholder) return rendered;
  return `${rendered}\n\n${fakturBlock}`;
}

export function renderAutoRenewWaMessage(
  template: string,
  inv: WaInvoiceAttachmentData,
  extraVars: Record<string, string> = {}
): string {
  return renderPaymentInvoiceWaMessage(template, inv, extraVars);
}

export function generatePortalPin(): string {
  return String(100000 + Math.floor(Math.random() * 900000));
}

export function getPortalLoginUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return '';
}

export function buildWaWebUrl(phone: string, message: string): string {
  const digits = normalizePhoneForWa(phone);
  return `https://wa.me/${encodeURIComponent(digits)}?text=${encodeURIComponent(message)}`;
}

export async function sendViaWaBot(
  phone: string,
  message: string,
  invoiceData?: WaInvoiceAttachmentData
): Promise<{
  ok: boolean;
  error?: string;
  recipient?: string;
  withPdf?: boolean;
  queued?: boolean;
  queuePosition?: number;
  estimatedWaitSec?: number;
}> {
  const res = await fetch('/api/wa/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      phone,
      message,
      ...(invoiceData ? { invoiceData } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    recipient?: string;
    withPdf?: boolean;
    queued?: boolean;
    queuePosition?: number;
    estimatedWaitSec?: number;
  };
  return {
    ok: Boolean(res.ok && data.ok),
    error: data.error,
    recipient: data.recipient,
    withPdf: Boolean(data.withPdf),
    queued: Boolean(data.queued),
    queuePosition: data.queuePosition,
    estimatedWaitSec: data.estimatedWaitSec,
  };
}

export async function sendWaInvoiceWithPdf(params: {
  phone: string;
  template: string;
  invoiceData: WaInvoiceAttachmentData;
  extraVars?: Record<string, string>;
}): Promise<{
  ok: boolean;
  message: string;
  recipient?: string;
  withPdf?: boolean;
  error?: string;
  fallbackUrl: string;
}> {
  const message = renderPaymentInvoiceWaMessage(
    params.template,
    params.invoiceData,
    params.extraVars
  );
  const fallbackUrl = buildWaWebUrl(params.phone, message);
  try {
    const res = await sendViaWaBot(params.phone, message, params.invoiceData);
    return {
      ok: res.ok,
      message,
      recipient: res.recipient,
      withPdf: res.withPdf,
      error: res.error,
      fallbackUrl,
    };
  } catch (err) {
    return {
      ok: false,
      message,
      error: err instanceof Error ? err.message : 'Gagal mengirim WhatsApp.',
      fallbackUrl,
    };
  }
}

export const FALLBACK_WELCOME_TEMPLATE =
  'Selamat datang di *{{brand}}*, {{nama}}!\n\nAkun layanan & Portal Pelanggan Anda telah aktif:\n• Paket: {{paket}}\n• ID Pelanggan: *{{kode_pelanggan}}*\n• Password Portal: *{{password_portal}}*\n• Password PPPoE/Hotspot: {{password_pppoe}}\n• URL Portal: {{url_portal}}\n\nGunakan ID Pelanggan & Password di atas untuk cek tagihan, ubah Wi-Fi, dan lapor gangguan.';

export const FALLBACK_RESET_TEMPLATE =
  'Halo {{nama}}, permintaan reset akun Portal Pelanggan *{{brand}}* berhasil diproses.\n\nBerikut kredensial terbaru Anda:\n• ID Pelanggan: *{{kode_pelanggan}}*\n• Password Portal Baru: *{{password_portal}}*\n• Password PPPoE/Wi-Fi: {{password_pppoe}}\n• URL Portal: {{url_portal}}\n\nHarap simpan data ini dengan aman.';

export const FALLBACK_INVOICE_TEMPLATE =
  'Halo {{nama}} ({{kode_pelanggan}}), tagihan internet {{paket}} periode {{periode}} sebesar *{{tagihan}}* (No. {{invoice}}) jatuh tempo tanggal {{jatuh_tempo}}. Terima kasih — {{brand}}.';

export async function sendPendingInvoiceWa(params: {
  phone: string;
  template: string;
  invoiceData: WaInvoiceAttachmentData;
  dueDateLabel: string;
  extraVars?: Record<string, string>;
}): Promise<{
  ok: boolean;
  message: string;
  recipient?: string;
  withPdf?: boolean;
  error?: string;
  fallbackUrl: string;
}> {
  const tpl = params.template?.trim() ? params.template : FALLBACK_INVOICE_TEMPLATE;
  const normalizedInvoice: WaInvoiceAttachmentData = {
    ...params.invoiceData,
    statusLabel: params.invoiceData.statusLabel || 'BELUM BAYAR',
  };
  const message = renderWaTemplate(tpl, {
    nama: normalizedInvoice.customerName,
    kode_pelanggan: normalizedInvoice.customerCode || '-',
    paket: normalizedInvoice.packageName,
    invoice: normalizedInvoice.invoiceNumber,
    tagihan: formatRupiahPlain(normalizedInvoice.amount),
    nominal: formatRupiahPlain(normalizedInvoice.amount),
    metode: normalizedInvoice.paymentMethod || 'QRIS / Transfer',
    periode: normalizedInvoice.periodLabel || 'Periode Berjalan',
    jatuh_tempo: params.dueDateLabel,
    brand: normalizedInvoice.brandName || 'IQO MEDIA',
    faktur: buildPaymentInvoiceBlock(normalizedInvoice),
    ...params.extraVars,
  }).trim();
  const fallbackUrl = buildWaWebUrl(params.phone, message);
  try {
    const res = await sendViaWaBot(params.phone, message, normalizedInvoice);
    return {
      ok: res.ok,
      message,
      recipient: res.recipient,
      withPdf: res.withPdf,
      error: res.error,
      fallbackUrl,
    };
  } catch (err) {
    return {
      ok: false,
      message,
      error: err instanceof Error ? err.message : 'Gagal mengirim WhatsApp.',
      fallbackUrl,
    };
  }
}

export async function sendWelcomeCustomerWa(params: {
  phone: string;
  template: string;
  customerName: string;
  customerCode: string;
  portalPin: string;
  pppoePassword?: string;
  packageName: string;
  brandName?: string;
  portalUrl?: string;
}): Promise<{
  ok: boolean;
  message: string;
  recipient?: string;
  error?: string;
  fallbackUrl: string;
}> {
  const effectiveTpl = params.template?.trim() ? params.template : FALLBACK_WELCOME_TEMPLATE;
  const message = renderWaTemplate(effectiveTpl, {
    nama: params.customerName,
    kode_pelanggan: params.customerCode,
    password_portal: params.portalPin,
    password_pppoe: params.pppoePassword || '-',
    paket: params.packageName,
    url_portal: params.portalUrl || getPortalLoginUrl() || '-',
    brand: params.brandName || 'IQO MEDIA',
  }).trim();
  const fallbackUrl = buildWaWebUrl(params.phone, message);
  try {
    const res = await sendViaWaBot(params.phone, message);
    return {
      ok: res.ok,
      message,
      recipient: res.recipient,
      error: res.error,
      fallbackUrl,
    };
  } catch (err) {
    return {
      ok: false,
      message,
      error: err instanceof Error ? err.message : 'Gagal mengirim WhatsApp.',
      fallbackUrl,
    };
  }
}

export async function sendResetAccountWa(params: {
  phone: string;
  template: string;
  customerName: string;
  customerCode: string;
  portalPin: string;
  pppoePassword?: string;
  packageName?: string;
  brandName?: string;
  portalUrl?: string;
}): Promise<{
  ok: boolean;
  message: string;
  recipient?: string;
  error?: string;
  fallbackUrl: string;
}> {
  const effectiveTpl = params.template?.trim() ? params.template : FALLBACK_RESET_TEMPLATE;
  const message = renderWaTemplate(effectiveTpl, {
    nama: params.customerName,
    kode_pelanggan: params.customerCode,
    password_portal: params.portalPin,
    password_pppoe: params.pppoePassword || '-',
    paket: params.packageName || '-',
    url_portal: params.portalUrl || getPortalLoginUrl() || '-',
    brand: params.brandName || 'IQO MEDIA',
  }).trim();
  const fallbackUrl = buildWaWebUrl(params.phone, message);
  try {
    const res = await sendViaWaBot(params.phone, message);
    return {
      ok: res.ok,
      message,
      recipient: res.recipient,
      error: res.error,
      fallbackUrl,
    };
  } catch (err) {
    return {
      ok: false,
      message,
      error: err instanceof Error ? err.message : 'Gagal mengirim WhatsApp.',
      fallbackUrl,
    };
  }
}
