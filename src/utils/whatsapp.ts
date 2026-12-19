export interface WaApiStatus {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected' | 'error';
  qrDataUrl: string | null;
  phoneNumber: string | null;
  pushName: string | null;
  lastError: string | null;
  updatedAt: string;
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
): Promise<{ ok: boolean; error?: string; recipient?: string; withPdf?: boolean }> {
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
  };
  return {
    ok: Boolean(res.ok && data.ok),
    error: data.error,
    recipient: data.recipient,
    withPdf: Boolean(data.withPdf),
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
  const message = renderWaTemplate(params.template, {
    nama: params.customerName,
    kode_pelanggan: params.customerCode,
    password_portal: params.portalPin,
    password_pppoe: params.pppoePassword || '-',
    paket: params.packageName,
    url_portal: params.portalUrl || getPortalLoginUrl() || '-',
    brand: params.brandName || 'IQO MEDIA',
  });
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
  const message = renderWaTemplate(params.template, {
    nama: params.customerName,
    kode_pelanggan: params.customerCode,
    password_portal: params.portalPin,
    password_pppoe: params.pppoePassword || '-',
    paket: params.packageName || '-',
    url_portal: params.portalUrl || getPortalLoginUrl() || '-',
    brand: params.brandName || 'IQO MEDIA',
  });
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
