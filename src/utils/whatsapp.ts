export interface WaApiStatus {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected' | 'error';
  qrDataUrl: string | null;
  phoneNumber: string | null;
  pushName: string | null;
  lastError: string | null;
  updatedAt: string;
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

export function buildWaWebUrl(phone: string, message: string): string {
  const digits = normalizePhoneForWa(phone);
  return `https://wa.me/${encodeURIComponent(digits)}?text=${encodeURIComponent(message)}`;
}

export async function sendViaWaBot(
  phone: string,
  message: string
): Promise<{ ok: boolean; error?: string; recipient?: string }> {
  const res = await fetch('/api/wa/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, message }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    recipient?: string;
  };
  return {
    ok: Boolean(res.ok && data.ok),
    error: data.error,
    recipient: data.recipient,
  };
}
