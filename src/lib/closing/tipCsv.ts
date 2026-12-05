import { formatBusinessTimestamp } from '../../utils/dateUtils.ts';
import { tipCrewEntries, tipStaffKey, type CapturedTipReport } from './tipReportModel.ts';
import { tipWeekday } from './tipPeriods.ts';

type CsvCell = string | number;

function spreadsheetSafe(cell: CsvCell): string {
  if (typeof cell === 'number') return String(cell);
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(cell) ? "'" + cell : cell;
  return '"' + safe.replace(/"/g, '""') + '"';
}

function csv(rows: CsvCell[][]): string {
  return '\uFEFF' + rows.map(row => row.map(spreadsheetSafe).join(',')).join('\r\n') + '\r\n';
}

const usd = (cents: number | undefined): CsvCell => cents === undefined ? '' : cents / 100;

export function shiftTipsCsv(reports: CapturedTipReport[], timezone: string): string {
  const headers = ['Date', 'Weekday', 'Shift', 'FOH crew', 'Square tips (USD)', 'Service charges (USD)', 'Third-party tips (USD)', 'Total tips (USD)',
    'Tip pool (USD)', 'Kitchen percent', 'Kitchen share (USD)', 'FOH share (USD)', 'Telegram report submitted', 'Report saved', 'Closing counted (USD)', 'Split saved'];
  return csv([headers, ...reports.map(report => [
    report.date, tipWeekday(report.date), report.shift, report.crew.join(', '), usd(report.tipsCents), usd(report.serviceChargesCents),
    usd(report.thirdPartyCents), usd(report.tipsCents + report.thirdPartyCents), usd(report.split?.poolCents),
    report.split ? report.split.rules.kitchenBps / 100 : '', usd(report.split?.kitchenCents), usd(report.split?.frontCents),
    report.telegramAt ? formatBusinessTimestamp(report.telegramAt, timezone) : '', formatBusinessTimestamp(report.recordedAt, timezone),
    usd(report.closing?.countedCents), report.split ? formatBusinessTimestamp(report.split.savedAt, timezone) : '',
  ])]);
}

export function staffTipsCsv(reports: CapturedTipReport[], timezone: string, staff = ''): string {
  const headers = ['Date', 'Weekday', 'Shift', 'FOH staff', 'Saved share (USD)', 'Crew entry source', 'Crew recorded', 'Split saved'];
  const records = reports.flatMap(report => {
    const shares = new Map(report.split?.shares.map(share => [tipStaffKey(share.name), share.cents]));
    return tipCrewEntries(report).filter(entry => !staff || tipStaffKey(entry.name) === staff).map(entry => [
      report.date, tipWeekday(report.date), report.shift, entry.name, usd(shares.get(tipStaffKey(entry.name))),
      entry.source === 'report' ? 'Original report' : entry.source === 'admin' ? 'Admin' : 'Telegram',
      formatBusinessTimestamp(entry.addedAt, timezone),
      report.split ? formatBusinessTimestamp(report.split.savedAt, timezone) : '',
    ]);
  });
  return csv([headers, ...records]);
}
