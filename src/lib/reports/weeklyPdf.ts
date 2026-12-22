import type { RestaurantIdentity } from '../restaurant/config.ts';
import { TABLEGO_SERVICES, formatDay, formatPeriod, formatPhone, percent, usd, type WeeklyStatement } from './weeklySummary.ts';

// Minimal PDF 1.4 writer: US Letter, built-in Helvetica (WinAnsi), vector shapes only.
// No dependency, so it runs the same in serverless functions and the preview script.

type Font = 'R' | 'B';
type RGB = [number, number, number];
const W = 612, H = 792, M = 48;
const INK: RGB = [0.086, 0.094, 0.114], MUTED: RGB = [0.42, 0.44, 0.475], LINE: RGB = [0.906, 0.898, 0.878];
const ACCENT: RGB = [0.059, 0.361, 0.302], ACCENT_SOFT: RGB = [0.91, 0.945, 0.933], WHITE: RGB = [1, 1, 1], MINT: RGB = [0.498, 0.82, 0.725];

// Adobe AFM advance widths for ASCII 32–126.
const REGULAR = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
const WIN_ANSI: Record<string, number> = { '–': 0x96, '—': 0x97, '·': 0xb7, '×': 0xd7, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '…': 0x85 };
const SPECIAL_WIDTH: Record<number, number> = { 0x96: 556, 0x97: 1000, 0xb7: 278, 0xd7: 584, 0x95: 350, 0x85: 1000 };

function encode(text: string): number[] {
  return Array.from(text).map(char => WIN_ANSI[char] ?? (char.charCodeAt(0) <= 0xff ? char.charCodeAt(0) : 0x3f));
}
export function textWidth(text: string, size: number, font: Font = 'R'): number {
  const table = font === 'B' ? BOLD : REGULAR;
  return encode(text).reduce((sum, code) => sum + (code >= 32 && code <= 126 ? table[code - 32] : SPECIAL_WIDTH[code] ?? 556), 0) * size / 1000;
}
const pdfString = (text: string) => `(${encode(text).map(code => {
  const char = String.fromCharCode(code);
  return char === '(' || char === ')' || char === '\\' ? `\\${char}` : char;
}).join('')})`;
const n = (value: number) => (Math.round(value * 100) / 100).toString();
const color = ([r, g, b]: RGB) => `${n(r)} ${n(g)} ${n(b)}`;

class Page {
  ops: string[] = [];
  rect(x: number, y: number, w: number, h: number, fill: RGB) { this.ops.push(`${color(fill)} rg ${n(x)} ${n(H - y - h)} ${n(w)} ${n(h)} re f`); }
  line(x1: number, y: number, x2: number, stroke: RGB = LINE, width = 0.75) {
    this.ops.push(`${color(stroke)} RG ${n(width)} w ${n(x1)} ${n(H - y)} m ${n(x2)} ${n(H - y)} l S`);
  }
  text(value: string, x: number, y: number, options: { size?: number; font?: Font; fill?: RGB; align?: 'left' | 'right' | 'center'; maxWidth?: number } = {}) {
    const size = options.size ?? 10, font = options.font ?? 'R';
    let content = value;
    if (options.maxWidth) while (content.length > 1 && textWidth(content, size, font) > options.maxWidth) content = `${content.slice(0, -2)}…`;
    const width = textWidth(content, size, font);
    const left = options.align === 'right' ? x - width : options.align === 'center' ? x - width / 2 : x;
    this.ops.push(`BT /F${font} ${n(size)} Tf ${color(options.fill ?? INK)} rg ${n(left)} ${n(H - y)} Td ${pdfString(content)} Tj ET`);
  }
  /** Word-wrapped text; returns the y below the last line. */
  paragraph(value: string, x: number, y: number, width: number, options: { size?: number; fill?: RGB; leading?: number } = {}) {
    const size = options.size ?? 9, leading = options.leading ?? size * 1.45;
    let current = '';
    for (const word of value.split(/\s+/)) {
      const next = current ? `${current} ${word}` : word;
      if (current && textWidth(next, size) > width) { this.text(current, x, y, { size, fill: options.fill }); y += leading; current = word; } else current = next;
    }
    if (current) { this.text(current, x, y, { size, fill: options.fill }); y += leading; }
    return y;
  }
}

function serialize(pages: Page[], title: string): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body); // returns the 1-based object number
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(''); // Pages placeholder
  const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids: number[] = [];
  for (const page of pages) {
    const stream = page.ops.join('\n');
    const content = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /FR ${regular} 0 R /FB ${bold} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map(id => `${id} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const info = add(`<< /Title ${pdfString(title)} /Producer (TableGo) /Creator (TableGo Statements) >>`);
  let output = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = objects.map((body, index) => {
    const offset = Buffer.byteLength(output, 'latin1');
    output += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(output, 'latin1');
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(output, 'latin1');
}

export function weeklyStatementFilename(statement: WeeklyStatement): string {
  return `TableGo-Statement-${statement.statementNumber}.pdf`;
}

export function renderWeeklyStatementPdf(statement: WeeklyStatement, restaurant: RestaurantIdentity): Buffer {
  const { totals, rates } = statement;
  const longDate = (date: string) => formatDay(date, { month: 'long', day: 'numeric', year: 'numeric' });
  const pages: Page[] = [];
  const right = W - M;
  const cols = { date: M, time: M + 78, guest: M + 140, phone: M + 316, party: M + 405, total: right };

  const newPage = () => { const page = new Page(); pages.push(page); return page; };
  const tableHeader = (page: Page, y: number) => {
    page.rect(M, y, W - 2 * M, 22, [0.965, 0.957, 0.937]);
    const head = { size: 8, font: 'B' as Font, fill: MUTED };
    page.text('DATE', cols.date + 8, y + 14, head);
    page.text('TIME', cols.time, y + 14, head);
    page.text('GUEST', cols.guest, y + 14, head);
    page.text('PHONE', cols.phone, y + 14, head);
    page.text('PARTY', cols.party, y + 14, { ...head, align: 'center' });
    page.text('EST. REVENUE', cols.total - 8, y + 14, { ...head, align: 'right' });
    return y + 22;
  };

  // ---- Page 1 header -------------------------------------------------------
  let page = newPage();
  page.rect(0, 0, W, 76, INK);
  page.text('Table', M, 46, { size: 22, font: 'B', fill: WHITE });
  page.text('Go', M + textWidth('Table', 22, 'B'), 46, { size: 22, font: 'B', fill: MINT });
  page.text('WEEKLY RESERVATION STATEMENT', right, 36, { size: 9, font: 'B', fill: [0.73, 0.74, 0.76], align: 'right' });
  page.text(statement.statementNumber, right, 52, { size: 11, font: 'B', fill: WHITE, align: 'right' });

  page.text('BILLED TO', M, 110, { size: 8, font: 'B', fill: MUTED });
  page.text(restaurant.name, M, 126, { size: 12, font: 'B' });
  page.text(restaurant.address, M, 141, { size: 10, fill: MUTED });
  page.text(`${restaurant.phoneLabel} · ${restaurant.email}`, M, 155, { size: 10, fill: MUTED });

  const meta: [string, string][] = [
    ['Service period', formatPeriod(statement.weekStart, statement.weekEnd)],
    ['Issued', longDate(statement.issuedOn)],
    ['Payment due', longDate(statement.dueOn)],
  ];
  meta.forEach(([label, value], index) => {
    page.text(label, right - 150, 112 + index * 18, { size: 9, fill: MUTED, align: 'right' });
    page.text(value, right, 112 + index * 18, { size: 10, font: 'B', align: 'right' });
  });

  // ---- KPI tiles -------------------------------------------------------------
  const tileW = (W - 2 * M - 3 * 10) / 4;
  const tiles: [string, string, string, boolean][] = [
    ['RESERVATIONS', String(totals.reservations), `${statement.excluded.cancelled} cancelled${statement.excluded.noShow ? `, ${statement.excluded.noShow} no-show` : ''} (not in totals)`, false],
    ['GUESTS', String(totals.guests), `${totals.averagePartySize.toFixed(1)} avg. party size`, false],
    ['EST. REVENUE', usd(totals.totalCents), 'incl. tax & gratuity', false],
    ['TABLEGO FEE*', usd(totals.commissionCents), `${percent(rates.commissionBps)} of pre-tax sales`, true],
  ];
  tiles.forEach(([label, value, note, accent], index) => {
    const x = M + index * (tileW + 10), y = 178;
    page.rect(x, y, tileW, 62, accent ? ACCENT_SOFT : [0.976, 0.972, 0.961]);
    page.text(label, x + 10, y + 17, { size: 7.5, font: 'B', fill: accent ? ACCENT : MUTED });
    page.text(value, x + 10, y + 39, { size: 16, font: 'B', fill: accent ? ACCENT : INK });
    page.text(note, x + 10, y + 53, { size: 7.5, fill: accent ? ACCENT : MUTED, maxWidth: tileW - 16 });
  });

  // ---- Reservation detail ----------------------------------------------------
  page.text('Reservation detail', M, 270, { size: 12, font: 'B' });
  let y = tableHeader(page, 280);
  const ROW = 19, BOTTOM = H - 70;
  let lastDate = '';
  statement.lines.forEach((line, index) => {
    if (y + ROW > BOTTOM) { page = newPage(); page.text(`${statement.statementNumber} · Reservation detail (continued)`, M, 52, { size: 10, font: 'B', fill: MUTED }); y = tableHeader(page, 64); lastDate = ''; }
    if (index % 2 === 1) page.rect(M, y, W - 2 * M, ROW, [0.988, 0.986, 0.98]);
    const baseline = y + 13;
    if (line.date !== lastDate) page.text(formatDay(line.date, { weekday: 'short', month: 'short', day: 'numeric' }), cols.date + 8, baseline, { size: 9, font: 'B' });
    lastDate = line.date;
    page.text(line.time, cols.time, baseline, { size: 9, fill: MUTED });
    page.text(line.name, cols.guest, baseline, { size: 9, maxWidth: cols.phone - cols.guest - 10 });
    page.text(formatPhone(line.phone), cols.phone, baseline, { size: 9, fill: MUTED });
    page.text(String(line.guests), cols.party, baseline, { size: 9, align: 'center' });
    page.text(usd(line.totalCents), cols.total - 8, baseline, { size: 9, align: 'right' });
    page.line(M, y + ROW, right);
    y += ROW;
  });
  if (!statement.lines.length) { page.text('No reservations were seated during this period.', M + 8, y + 16, { size: 9, fill: MUTED }); y += 26; }

  // ---- Totals + commission (kept together) ---------------------------------
  const SUMMARY = 430;
  if (y + SUMMARY > BOTTOM) { page = newPage(); y = 52; }
  y += 18;
  const labelX = M + 250;
  const totalLine = (label: string, value: string, strong = false) => {
    if (strong) page.line(labelX, y - 4, right, INK, 1);
    page.text(label, labelX, y + 9, { size: strong ? 10.5 : 9.5, font: strong ? 'B' : 'R', fill: strong ? INK : MUTED });
    page.text(value, right - 8, y + 9, { size: strong ? 10.5 : 9.5, font: strong ? 'B' : 'R', align: 'right' });
    y += strong ? 22 : 17;
  };
  totalLine(`Food & beverage (${totals.guests} × ${usd(rates.averageCheckCents)})`, usd(totals.subtotalCents));
  totalLine(`Sales tax (${percent(rates.salesTaxBps)}, ${rates.taxJurisdiction})`, usd(totals.taxCents));
  totalLine(`Gratuity (${percent(rates.gratuityBps)})`, usd(totals.gratuityCents));
  y += 4;
  totalLine('Estimated guest spend', usd(totals.totalCents), true);

  y += 8;
  page.rect(M, y, W - 2 * M, 104, ACCENT_SOFT);
  page.text('TABLEGO SERVICE FEE*', M + 16, y + 20, { size: 8, font: 'B', fill: ACCENT });
  const feeRows: [string, string][] = [
    ['Estimated food & beverage sales', usd(totals.subtotalCents)],
    ['Commission rate', percent(rates.commissionBps)],
    ['Effective cost per seated guest', usd(totals.commissionPerGuestCents)],
  ];
  feeRows.forEach(([label, value], index) => {
    page.text(label, M + 16, y + 38 + index * 14, { size: 9.5, fill: index === 2 ? MUTED : INK });
    page.text(value, right - 16, y + 38 + index * 14, { size: 9.5, fill: index === 2 ? MUTED : INK, align: 'right' });
  });
  page.line(M + 16, y + 78, right - 16, [0.78, 0.867, 0.839], 0.75);
  page.text('Amount due', M + 16, y + 94, { size: 11, font: 'B', fill: ACCENT });
  page.text(usd(totals.commissionCents), right - 16, y + 95, { size: 15, font: 'B', fill: ACCENT, align: 'right' });
  y += 116;

  // What the commission includes: two columns of services.
  const colW = (W - 2 * M - 48) / 2, rowH = 34;
  const panelH = 46 + Math.ceil(TABLEGO_SERVICES.length / 2) * rowH;
  page.rect(M, y, W - 2 * M, panelH, [0.976, 0.972, 0.961]);
  page.text(`WHAT YOUR ${percent(rates.commissionBps)} INCLUDES`, M + 16, y + 20, { size: 8, font: 'B' });
  page.text('One platform for your front of house, back of house and marketing.', M + 16, y + 33, { size: 8.5, fill: MUTED });
  TABLEGO_SERVICES.forEach((service, index) => {
    const x = M + 16 + (index % 2) * (colW + 16), top = y + 50 + Math.floor(index / 2) * rowH;
    page.text('•', x, top + 2, { size: 10, font: 'B', fill: ACCENT });
    page.text(service.title, x + 10, top + 2, { size: 9, font: 'B' });
    page.text(service.detail, x + 10, top + 14, { size: 7.5, fill: MUTED, maxWidth: colW - 12 });
  });
  y += panelH + 18;

  const footnoteEnd = page.paragraph(`Payment due ${longDate(statement.dueOn)} (net ${rates.paymentTermsDays}). Commission applies to pre-tax food & beverage sales only; tax and gratuity are excluded. ` +
    `Revenue estimates assume an average check of ${usd(rates.averageCheckCents)} per guest, ${percent(rates.salesTaxBps)} sales tax and an ${percent(rates.gratuityBps)} gratuity. Cancelled and no-show reservations are excluded.`,
  M, y, W - 2 * M, { size: 8, fill: MUTED });
  page.text('*Fees have been waived.', M, footnoteEnd + 4, { size: 7.5, fill: MUTED });

  // ---- Footers -----------------------------------------------------------------
  pages.forEach((p, index) => {
    p.line(M, H - 40, right);
    p.text(`TableGo · Statement ${statement.statementNumber} · ${restaurant.name}`, M, H - 26, { size: 8, fill: MUTED });
    p.text(`Page ${index + 1} of ${pages.length}`, right, H - 26, { size: 8, fill: MUTED, align: 'right' });
  });

  return serialize(pages, `TableGo Statement ${statement.statementNumber}`);
}
