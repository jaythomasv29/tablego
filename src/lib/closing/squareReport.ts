export const squareReportSender = 'noreply@messaging.squareup.com';

export function isSquareClosingReport(from: string, subject: string): boolean {
  const address = /<([^<>]+)>\s*$/.exec(from)?.[1] ?? from;
  return address.trim().toLowerCase() === squareReportSender && /^Square Sales Report:/i.test(subject.trim());
}

const date = '[A-Z][a-z]{2} \\d{1,2}, \\d{4}';
const time = '\\d{1,2}:\\d{2} (?:AM|PM)';
const periodPattern = new RegExp(`^(${date}) (${time})\\s*[-–—]\\s*(?:(${date}) )?(${time})$`);
const amount = '(\\(?-?\\$[\\d,]+\\.\\d{2}\\)?)';

function amountCents(body: string, label: string): number {
  const matches = Array.from(body.matchAll(new RegExp(`^${label}\\s+${amount}$`, 'gm')));
  if (matches.length !== 1) throw new Error(`Expected exactly one ${label} row in the Square sales section`);
  const value = matches[0][1];
  const [whole, fraction] = value.replace(/[^\d.]/g, '').split('.');
  const cents = Number(whole) * 100 + Number(fraction);
  if (!Number.isSafeInteger(cents)) throw new Error(`Invalid ${label} amount`);
  return value.startsWith('(') || value.startsWith('-') ? -cents : cents;
}

export function parseSquareSalesReport(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const report = lines.find(line => line.startsWith('Reported on '));
  const timezone = report && /\b(PST|PDT)$/.exec(report)?.[1];
  const period = lines.map(line => periodPattern.exec(line)).find(Boolean);
  const start = lines.indexOf('SALES');
  const end = lines.findIndex((line, index) => index > start && /^Total\s+\$?/.test(line));
  if (!timezone || !period || start < 0 || end < 0) throw new Error('Square report period or sales section is missing');

  const sales = lines.slice(start + 1, end + 1).join('\n');
  return {
    period: { startDate: period[1], startTime: period[2], endDate: period[3] || period[1], endTime: period[4], timezone },
    grossSalesCents: amountCents(sales, 'Gross Sales'),
    netSalesCents: amountCents(sales, 'Net Sales'),
    tipsCents: amountCents(sales, 'Tips'),
    serviceChargesCents: amountCents(sales, 'Service Charges'),
  };
}
