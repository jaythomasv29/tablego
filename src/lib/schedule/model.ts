import { tipCrewNames, tipStaffKey, type TipShift } from '../closing/tipReportModel.ts';

export const scheduleDays = [
  ['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'],
  ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday'],
] as const;
export const scheduleShifts = ['lunch', 'dinner'] as const;
export type ScheduleDay = typeof scheduleDays[number][0];
export type ScheduleWeek = Record<ScheduleDay, Record<TipShift, string[] | null>>;
export type WeeklySchedule = { staff: string[]; week: ScheduleWeek; version: number; updatedAt: string };
export const scheduleShiftLimit = 12;

export function scheduleName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const names = tipCrewNames(value);
  return names?.length === 1 ? names[0] : null;
}

export function readWeeklySchedule(value: unknown): Omit<WeeklySchedule, 'updatedAt'> {
  const input = value as Partial<WeeklySchedule> | null;
  if (!input || typeof input.version !== 'number' || !Number.isSafeInteger(input.version) || input.version < 0 ||
      !Array.isArray(input.staff) || input.staff.length > 100 || !input.week || typeof input.week !== 'object') {
    throw new Error('Enter a valid weekly schedule.');
  }
  const staff = input.staff.map(name => {
    const valid = scheduleName(name);
    if (!valid) throw new Error('Enter a valid name for each staff member.');
    return valid;
  });
  const roster = new Map(staff.map(name => [tipStaffKey(name), name]));
  if (roster.size !== staff.length) throw new Error('Each staff member can appear only once.');
  const week = {} as ScheduleWeek;
  for (const [day, label] of scheduleDays) {
    const periods = {} as ScheduleWeek[ScheduleDay];
    for (const shift of scheduleShifts) {
      const crew = input.week[day]?.[shift];
      if (crew === null) {
        periods[shift] = null;
        continue;
      }
      if (!Array.isArray(crew) || crew.length > scheduleShiftLimit) {
        throw new Error(`Choose up to ${scheduleShiftLimit} staff for ${label} ${shift}.`);
      }
      const unique = new Set<string>();
      periods[shift] = crew.map(name => {
        const valid = scheduleName(name);
        const member = valid && roster.get(tipStaffKey(valid));
        if (!member || unique.has(member)) throw new Error(`Choose distinct staff from the roster for ${label} ${shift}.`);
        unique.add(member);
        return member;
      });
    }
    week[day] = periods;
  }
  return { version: input.version, staff, week };
}
