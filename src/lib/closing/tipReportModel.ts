import { timeMinutes, validDate } from '../reservations/availability.ts';
import type { WorkShift } from '../work/model.ts';
import type { parseSquareSalesReport } from './squareReport.ts';

export type TipShift = WorkShift['shift'];
export type SquareTipReport = ReturnType<typeof parseSquareSalesReport>;
export type TipSource = SquareTipReport & {
  date: string;
  shift: TipShift;
  version: string;
};

export type ManualTipSource = Pick<TipSource, 'date' | 'shift' | 'tipsCents' | 'serviceChargesCents'> & { entryMode: 'manual' };

export type CapturedTipReport = (TipSource | ManualTipSource) & {
  crew: string[];
  thirdPartyCents: number;
  recordedAt: string;
};

export function squareBusinessDate(date: string): string | null {
  const instant = new Date(`${date} 12:00:00 GMT`);
  if (!Number.isFinite(instant.getTime())) return null;
  const iso = instant.toISOString().slice(0, 10);
  if (!validDate(iso)) return null;
  const expected = instant.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return expected === date.replace(/\b0(\d),/g, '$1,') ? iso : null;
}

export function recognizeSquareShift(report: SquareTipReport, shifts: Pick<WorkShift, 'shift' | 'open' | 'close'>[]): TipShift | null {
  const { startDate, endDate, startTime, endTime } = report.period;
  const start = timeMinutes(startTime), end = timeMinutes(endTime);
  if (startDate !== endDate || start === null || end === null || start >= end) return null;
  const coverage = { lunch: 0, dinner: 0 };
  for (const shift of shifts) {
    coverage[shift.shift] += Math.max(0, Math.min(end, shift.close) - Math.max(start, shift.open));
  }
  // POS reports can start a few minutes before the previous shift closes.
  // A report spanning substantial parts of both shifts is ambiguous.
  const matched = coverage.lunch > coverage.dinner ? 'lunch' : 'dinner';
  const other = matched === 'lunch' ? 'dinner' : 'lunch';
  return coverage[matched] > 0 && coverage[other] <= 15 ? matched : null;
}

export const formatTipMoney = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

export function tipCrewNames(input: string): string[] | null {
  const names = input.split(',').map(name => name.trim().replace(/\s+/g, ' '));
  const pattern = new RegExp(String.raw`^[\p{L}\p{M}][\p{L}\p{M} .’'-]{0,39}$`, 'u');
  return names.length <= 12 && names.every(name => pattern.test(name)) &&
    new Set(names.map(name => name.toLowerCase())).size === names.length ? names : null;
}

export function parseTipMoney(input: string): number | null {
  const amount = /^\$?(\d{1,6})(?:\.(\d{1,2}))?$/.exec(input);
  return amount ? Number(amount[1]) * 100 + Number((amount[2] || '').padEnd(2, '0')) : null;
}
