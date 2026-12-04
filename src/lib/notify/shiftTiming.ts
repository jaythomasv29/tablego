import { restaurantClock } from '../reservations/availability';
import type { WorkDay } from '../work/model';

export const shiftReminderMinutes = 30;

export function dueShiftReminders(days: Pick<WorkDay, 'date' | 'shifts'>[], timezone: string, now: Date) {
  // Compare restaurant wall-clock times over the next 30 actual minutes.
  // This handles midnight and changes in the UTC offset.
  const upcoming = new Map<string, number>();
  const currentMinute = Math.floor(now.getTime() / 60_000) * 60_000;
  for (let offset = 1; offset <= shiftReminderMinutes; offset++) {
    const clock = restaurantClock(timezone, new Date(currentMinute + offset * 60_000));
    const key = `${clock.date}:${clock.minutes}`;
    if (!upcoming.has(key)) upcoming.set(key, offset);
  }
  return days.flatMap(day => day.shifts.flatMap(shift => {
    const minutesUntil = upcoming.get(`${day.date}:${shift.open}`);
    return minutesUntil === undefined ? [] : [{ date: day.date, shift, minutesUntil }];
  }));
}
