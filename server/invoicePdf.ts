export interface InvoicePdfInput {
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

function toAsciiSafe(raw: string | undefined | null, maxLen = 96): string {
  if (!raw) return '-';
  const cleaned = String(raw)
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || '-').slice(0, maxLen);
}

function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function formatRupiahAscii(amount: number): string {
  const safe = Math.max(0, Math.round(Number(amount) || 0));
  const formatted = safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `Rp ${formatted}`;
}

function wrapLine(text: string, maxChars: number): string[] {
  const clean = toAsciiSafe(text, 240);
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word.slice(0, maxChars);
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word.slice(0, maxChars);
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

/**
 * Generates a compact, standard 1-page A4 PDF invoice ("Faktur Pembayaran")
 * using pure Type1 Helvetica fonts with exact byte-offset xref table.
 */
export function generateInvoicePdfBuffer(input: InvoicePdfInput): Buffer {
  const brand = toAsciiSafe(input.brandName || 'IQO MEDIA', 48).toUpperCase();
  const officeAddr = toAsciiSafe(input.officeAddress || 'Layanan Internet & RT-RW Net', 78);
  const waAdmin = toAsciiSafe(input.whatsappNumber || '-', 32);
  const invNo = toAsciiSafe(input.invoiceNumber, 36);
  const statusLabel = toAsciiSafe(input.statusLabel || 'LUNAS', 20).toUpperCase();
  const custName = toAsciiSafe(input.customerName, 54);
  const custCode = toAsciiSafe(input.customerCode || '-', 24);
  const custPhone = toAsciiSafe(input.customerPhone || '-', 24);
  const custAddr = wrapLine(input.customerAddress || '-', 48);
  const pkgName = toAsciiSafe(input.packageName || 'Paket Internet', 54);
  const descLines = wrapLine(input.description || `Pembayaran layanan ${pkgName}`, 52);
  const amountStr = formatRupiahAscii(input.amount);
  const methodStr = toAsciiSafe(input.paymentMethod || 'Tunai', 32);
  const paidDateStr = toAsciiSafe(
    input.paidAtLabel ||
      new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date()),
    36
  );
  const periodStr = toAsciiSafe(input.periodLabel || 'Periode Berjalan', 36);
  const cashierStr = toAsciiSafe(input.cashierName || 'Admin', 36);
  const hasBalance =
    typeof input.remainingBalance === 'number' && Number.isFinite(input.remainingBalance);
  const balanceStr = hasBalance ? formatRupiahAscii(input.remainingBalance || 0) : '';

  const cmds: string[] = [];

  const drawText = (
    x: number,
    y: number,
    text: string,
    options?: { font?: 'F1' | 'F2'; size?: number; rgb?: [number, number, number] }
  ) => {
    const font = options?.font || 'F1';
    const size = options?.size || 10;
    const [r, g, b] = options?.rgb || [0.1, 0.14, 0.2];
    cmds.push(`BT /${font} ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${x} ${y} Tm (${escapePdfText(text)}) Tj ET`);
  };

  const drawRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    fillRgb?: [number, number, number],
    strokeRgb?: [number, number, number]
  ) => {
    if (fillRgb) {
      cmds.push(`${fillRgb[0]} ${fillRgb[1]} ${fillRgb[2]} rg`);
    }
    if (strokeRgb) {
      cmds.push(`${strokeRgb[0]} ${strokeRgb[1]} ${strokeRgb[2]} RG 0.8 w`);
    }
    cmds.push(`${x} ${y} ${w} ${h} re ${fillRgb && strokeRgb ? 'B' : fillRgb ? 'f' : 'S'}`);
  };

  const drawLine = (x1: number, y1: number, x2: number, y2: number, rgb: [number, number, number] = [0.85, 0.88, 0.92]) => {
    cmds.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} RG 0.8 w ${x1} ${y1} m ${x2} ${y2} l S`);
  };

  // A4: 595 x 842 pt
  // Top brand header bar
  drawRect(40, 725, 515, 76, [0.04, 0.36, 0.56]);
  drawText(56, 773, brand, { font: 'F2', size: 18, rgb: [1, 1, 1] });
  drawText(56, 754, officeAddr, { font: 'F1', size: 9, rgb: [0.88, 0.95, 1] });
  drawText(56, 739, `WhatsApp Layanan: ${waAdmin}`, { font: 'F1', size: 9, rgb: [0.88, 0.95, 1] });

  drawText(395, 774, 'FAKTUR PEMBAYARAN', { font: 'F2', size: 12, rgb: [1, 1, 1] });
  drawText(395, 756, `No: ${invNo}`, { font: 'F2', size: 10, rgb: [0.95, 0.98, 1] });

  // Status badge box inside header
  const badgeColor: [number, number, number] =
    statusLabel === 'LUNAS' ? [0.06, 0.58, 0.38] : [0.82, 0.52, 0.08];
  drawRect(395, 733, 142, 17, badgeColor);
  drawText(405, 738, `STATUS: ${statusLabel}`, { font: 'F2', size: 9, rgb: [1, 1, 1] });

  // Customer & Payment Info Cards
  drawRect(40, 585, 250, 120, [0.97, 0.98, 0.99], [0.85, 0.89, 0.94]);
  drawText(54, 686, 'DITAGIHKAN KEPADA', { font: 'F2', size: 8, rgb: [0.38, 0.45, 0.54] });
  drawText(54, 668, custName, { font: 'F2', size: 11, rgb: [0.08, 0.12, 0.18] });
  drawText(54, 652, `ID Pelanggan : ${custCode}`, { font: 'F1', size: 9, rgb: [0.25, 0.32, 0.4] });
  drawText(54, 637, `WhatsApp     : ${custPhone}`, { font: 'F1', size: 9, rgb: [0.25, 0.32, 0.4] });
  custAddr.forEach((line, idx) => {
    drawText(54, 621 - idx * 13, idx === 0 ? `Alamat       : ${line}` : `               ${line}`, {
      font: 'F1',
      size: 8.5,
      rgb: [0.3, 0.36, 0.45],
    });
  });

  drawRect(305, 585, 250, 120, [0.97, 0.98, 0.99], [0.85, 0.89, 0.94]);
  drawText(319, 686, 'DETAIL TRANSAKSI', { font: 'F2', size: 8, rgb: [0.38, 0.45, 0.54] });
  drawText(319, 667, `Tanggal Bayar : ${paidDateStr}`, { font: 'F1', size: 9, rgb: [0.15, 0.2, 0.28] });
  drawText(319, 650, `Periode       : ${periodStr}`, { font: 'F1', size: 9, rgb: [0.15, 0.2, 0.28] });
  drawText(319, 633, `Metode Bayar  : ${methodStr}`, { font: 'F2', size: 9, rgb: [0.06, 0.42, 0.3] });
  drawText(319, 616, `Petugas/Kasir : ${cashierStr}`, { font: 'F1', size: 9, rgb: [0.15, 0.2, 0.28] });
  if (hasBalance) {
    drawText(319, 599, `Sisa Saldo    : ${balanceStr}`, { font: 'F2', size: 9, rgb: [0.04, 0.36, 0.56] });
  }

  // Table header
  drawRect(40, 535, 515, 26, [0.93, 0.96, 0.98], [0.82, 0.87, 0.92]);
  drawText(54, 544, 'LAYANAN & KETERANGAN', { font: 'F2', size: 9, rgb: [0.22, 0.29, 0.38] });
  drawText(455, 544, 'NOMINAL', { font: 'F2', size: 9, rgb: [0.22, 0.29, 0.38] });

  // Table row
  drawRect(40, 445, 515, 90, [1, 1, 1], [0.85, 0.89, 0.94]);
  drawText(54, 514, pkgName, { font: 'F2', size: 11, rgb: [0.08, 0.12, 0.18] });
  descLines.forEach((line, idx) => {
    drawText(54, 495 - idx * 14, line, { font: 'F1', size: 9.5, rgb: [0.3, 0.36, 0.45] });
  });
  drawText(435, 504, amountStr, { font: 'F2', size: 11, rgb: [0.08, 0.12, 0.18] });

  // Total summary box
  drawRect(40, 395, 515, 42, [0.94, 0.98, 0.96], [0.68, 0.86, 0.78]);
  drawText(54, 412, 'TOTAL PEMBAYARAN DITERIMA', { font: 'F2', size: 10.5, rgb: [0.05, 0.38, 0.24] });
  drawText(420, 411, amountStr, { font: 'F2', size: 13, rgb: [0.05, 0.38, 0.24] });

  // Footer notice
  drawLine(40, 355, 555, 355);
  drawText(40, 336, 'Faktur ini diterbitkan secara resmi dan sah sebagai bukti pembayaran layanan internet.', {
    font: 'F1',
    size: 9,
    rgb: [0.36, 0.43, 0.52],
  });
  drawText(40, 320, `Terima kasih atas kepercayaan Anda menggunakan layanan ${brand}.`, {
    font: 'F1',
    size: 9,
    rgb: [0.36, 0.43, 0.52],
  });

  const streamBody = cmds.join('\n');
  const streamLen = Buffer.byteLength(streamBody, 'utf8');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
  ];

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n', 'utf8')];
  const offsets: number[] = [0];
  let currentOffset = chunks[0].length;

  for (const objStr of objects) {
    offsets.push(currentOffset);
    const buf = Buffer.from(objStr, 'utf8');
    chunks.push(buf);
    currentOffset += buf.length;
  }

  const xrefOffset = currentOffset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n'];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join('') + trailer, 'utf8'));

  return Buffer.concat(chunks);
}
