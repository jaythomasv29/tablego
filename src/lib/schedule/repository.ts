import 'server-only';
import { ReservationError } from '../reservations/http';
import { getServerDatabase } from '../serverFirebase';
import { starterWorkCrew } from '../work/crew';
import { readWeeklySchedule, scheduleName, type ScheduleWeek, type WeeklySchedule } from './model';

const schedulePath = 'workSettings/frontSchedule';

// FRONT entries from the restaurant's October 25, 2026 weekly schedule.
const starterWeek: ScheduleWeek = {
  mon: { lunch: ['Miguel S.', 'Carlos P.'], dinner: ['Nutthee D.', 'Aijan U.', 'Oumsub G.'] },
  tue: { lunch: ['Miguel S.', 'Nutthee D.'], dinner: ['Miguel S.', 'Nutthee D.', 'Oumsub G.'] },
  wed: { lunch: ['Miguel S.', 'Wilder P.'], dinner: ['Miguel S.', 'Liya D.', 'Wilder P.'] },
  thu: { lunch: ['Miguel S.', 'Aijan U.'], dinner: ['Miguel S.', 'Aijan U.', 'Wilder P.'] },
  fri: { lunch: ['Miguel S.', 'Wilder P.'], dinner: ['Miguel S.', 'Maya A.', 'Nutthee D.', 'Aijan U.', 'Liya D.'] },
  sat: { lunch: null, dinner: ['Miguel S.', 'Maya A.', 'Nutthee D.', 'Liya D.', 'James V.'] },
  sun: { lunch: null, dinner: ['Maya A.', 'Nutthee D.', 'Oumsub G.', 'Carlos P.'] },
};
const starterSchedule: WeeklySchedule = {
  version: 0, updatedAt: '2026-10-25', week: starterWeek,
  staff: Array.from(new Set(Object.values(starterWeek).flatMap(({ lunch, dinner }) => [...(lunch ?? []), ...(dinner ?? [])]))),
};

export async function savedWeeklySchedule(): Promise<WeeklySchedule | null> {
  const snapshot = await getServerDatabase().doc(schedulePath).get();
  return snapshot.exists ? snapshot.data() as WeeklySchedule : null;
}

export async function getWeeklySchedule() {
  const db = getServerDatabase();
  const [saved, work] = await Promise.all([savedWeeklySchedule(), db.doc('workSettings/current').get()]);
  const configured = work.data()?.crew;
  const crew = Array.isArray(configured) ? configured : starterWorkCrew();
  const suggestedStaff = crew.flatMap(member => {
    const name = scheduleName(member?.name);
    return name && (member?.role === 'front' || member?.role === 'both') ? [name] : [];
  });
  return { schedule: saved ?? starterSchedule, suggestedStaff };
}

export async function saveWeeklySchedule(value: unknown, actor: string): Promise<WeeklySchedule> {
  let draft;
  try { draft = readWeeklySchedule(value); }
  catch (error) { throw new ReservationError((error as Error).message); }

  const db = getServerDatabase();
  const ref = db.doc(schedulePath);
  return db.runTransaction(async tx => {
    const saved = (await tx.get(ref)).data() as WeeklySchedule | undefined;
    const current = saved ?? starterSchedule;
    if (current.version !== draft.version) throw new ReservationError('The schedule changed on another device. Reload the latest schedule before saving.', 409);
    const next = { ...draft, version: draft.version + 1, updatedAt: new Date().toISOString() };
    tx.set(ref, next);
    tx.create(ref.collection('revisions').doc(String(next.version)), { ...next, savedBy: actor });
    return next;
  });
}
