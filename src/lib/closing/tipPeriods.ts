import type { AvailabilityPolicy } from '../reservations/availability.ts';
import { workShiftsForDate, type WorkShift } from '../work/model.ts';
import { tipStaffKey, type CapturedTipReport, type TipShift } from './tipReportModel.ts';

export type TipDateRange = { start: string; end: string };
export type TipShiftSchedule = Pick<AvailabilityPolicy, 'businessHours' | 'specialDates'> & {
  savedDays: Record<string, WorkShift[]>;
};

const dayMs = 86_400_000;
export const tipWeekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export { tipStaffKey } from './tipReportModel.ts';

function dayInstant(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

export function shiftTipDate(date: string, days: number): string {
  return new Date(dayInstant(date).getTime() + days * dayMs).toISOString().slice(0, 10);
}

export function payPeriodFor(date: string, half?: 'first' | 'second'): TipDateRange {
  const day = dayInstant(date);
  const month = date.slice(0, 7);
  const selected = half ?? (day.getUTCDate() <= 15 ? 'first' : 'second');
  if (selected === 'first') return { start: `${month}-01`, end: `${month}-15` };
  day.setUTCDate(1);
  day.setUTCMonth(day.getUTCMonth() + 1);
  day.setUTCDate(0);
  return { start: `${month}-16`, end: day.toISOString().slice(0, 10) };
}

export function tipWeekday(date: string): typeof tipWeekdays[number] {
  return tipWeekdays[dayInstant(date).getUTCDay()];
}

export function tipDayCount(range: TipDateRange): number {
  return Math.max(0, Math.round((dayInstant(range.end).getTime() - dayInstant(range.start).getTime()) / dayMs) + 1);
}

export function tipDates(range: TipDateRange, offset = 0, limit = 31): string[] {
  return Array.from({ length: Math.max(0, Math.min(limit, tipDayCount(range) - offset)) }, (_, index) =>
    shiftTipDate(range.start, offset + index));
}

export function tipReportIsMissing(date: string, shift: TipShift, schedule: TipShiftSchedule, today: string, nowMinutes: number): boolean {
  if (date > today) return false;
  const shifts = schedule.savedDays[date] ?? workShiftsForDate(date, schedule);
  const close = Math.max(-1, ...shifts.filter(period => period.shift === shift).map(period => period.close));
  return close >= 0 && (date < today || nowMinutes >= close);
}

export function filterTipReports(reports: CapturedTipReport[], staff: string, weekday: string): CapturedTipReport[] {
  return reports.filter(report => (!weekday || tipWeekday(report.date) === weekday) &&
    (!staff || report.crew.some(name => tipStaffKey(name) === staff)));
}

export function sumTipReports(reports: CapturedTipReport[]) {
  return reports.reduce((totals, report) => ({
    tipsCents: totals.tipsCents + report.tipsCents,
    serviceChargesCents: totals.serviceChargesCents + report.serviceChargesCents,
    thirdPartyCents: totals.thirdPartyCents + report.thirdPartyCents,
  }), { tipsCents: 0, serviceChargesCents: 0, thirdPartyCents: 0 });
}
