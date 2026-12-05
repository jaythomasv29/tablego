import { adminSession, requireAdmin } from '@/lib/auth/admin';
import { FieldPath } from 'firebase-admin/firestore';
import { payPeriodFor, type TipShiftSchedule } from '@/lib/closing/tipPeriods';
import { maxBulkTipShifts, reviseTipReport, splitTipReports, tipReportsForRange } from '@/lib/closing/tipReportRepository';
import { tipCrewNames, tipStaffKey } from '@/lib/closing/tipReportModel';
import { starterWorkCrew } from '@/lib/work/crew';
import { defaultWorkHours, type WorkShift } from '@/lib/work/model';
import { restaurantClock, validDate } from '@/lib/reservations/availability';
import { privateJson, ReservationError, reservationError } from '@/lib/reservations/http';
import { businessTimezone } from '@/lib/reservations/policy';
import { getServerDatabase } from '@/lib/serverFirebase';

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const db = getServerDatabase();
    const settings = await db.doc('settings/general').get();
    const timezone = businessTimezone(settings.data());
    const { date: today, minutes: nowMinutes } = restaurantClock(timezone);
    const params = new URL(request.url).searchParams;
    const date = params.get('date');
    const start = params.get('start'), end = params.get('end');
    const range = start !== null || end !== null ? { start, end } :
      date !== null ? { start: date, end: date } : payPeriodFor(today);
    if (!validDate(range.start) || !validDate(range.end) || range.start > range.end) {
      throw new ReservationError('Choose a valid start and end date.');
    }
    const scheduleEnd = range.end < today ? range.end : today;
    const [reports, workSettings, restaurantHours, closures, savedDays] = await Promise.all([
      tipReportsForRange(range.start, range.end),
      db.doc('workSettings/current').get(),
      db.doc('settings/businessHours').get(),
      db.collection('specialDates').select('date', 'closureType').get(),
      range.start <= scheduleEnd ? db.collection('workDays').where(FieldPath.documentId(), '>=', range.start)
        .where(FieldPath.documentId(), '<=', scheduleEnd).select('shifts').get() : null,
    ]);
    const work = workSettings.data();
    const configured = work?.crew;
    const workCrew = Array.isArray(configured) ? configured : starterWorkCrew();
    const frontNames = workCrew.filter(member => member && (member.role === 'front' || member.role === 'both') && typeof member.name === 'string')
      .map(member => member.name);
    const crew = Array.from(new Map<string, string>([...frontNames, ...reports.flatMap(report => report.crew)].map(name => [tipStaffKey(name), name])).values());
    const schedule: TipShiftSchedule = {
      businessHours: (work?.hoursSource === 'restaurant' ? restaurantHours.data() : work?.hours) ?? defaultWorkHours(),
      specialDates: closures.docs.map(doc => doc.data() as TipShiftSchedule['specialDates'][number]),
      savedDays: Object.fromEntries(savedDays?.docs.flatMap(doc => {
        const shifts = doc.data().shifts;
        return Array.isArray(shifts) ? [[doc.id, shifts as WorkShift[]]] : [];
      }) ?? []),
    };
    return privateJson({ range, today, nowMinutes, timezone, schedule, reports, crew, ...(date !== null ? { date } : {}) });
  } catch (error) {
    return reservationError(error);
  }
}

export async function PUT(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const session = await adminSession(request);
    if (!session) throw new ReservationError('Staff sign-in required.', 401);
    const { date, shift, revision, action, rules, amounts, crew, clearIncompatible } = (await request.json()) ?? {};
    if (!validDate(date) || (shift !== 'lunch' && shift !== 'dinner') || !Number.isSafeInteger(revision) || revision < 0) {
      throw new ReservationError('Choose a valid shift and reload the tip report.');
    }
    if (action === 'crew') {
      const names = Array.isArray(crew) && crew.every(name => typeof name === 'string' && !name.includes(',')) ? tipCrewNames(crew.join(',')) : null;
      if (!names) throw new ReservationError('Enter distinct names for the front-of-house staff who worked this shift.');
      const report = await reviseTipReport(date, shift, revision, { action, crew: names, clearIncompatible: clearIncompatible === true }, session.id);
      return privateJson({ report });
    }
    if (action === 'clear') return privateJson({ report: await reviseTipReport(date, shift, revision, { action }, session.id) });
    if (action === 'amounts') {
      const { tipsCents, serviceChargesCents, thirdPartyCents } = amounts ?? {};
      if (![tipsCents, serviceChargesCents, thirdPartyCents].every(cents => Number.isSafeInteger(cents) && cents >= 0 && cents <= 99_999_999)) {
        throw new ReservationError('Enter a valid amount for each category.');
      }
      const report = await reviseTipReport(date, shift, revision, { action, amounts: { tipsCents, serviceChargesCents, thirdPartyCents } }, session.id);
      return privateJson({ report });
    }
    if (action !== 'split') throw new ReservationError('Choose how to update this shift.');
    return privateJson({ report: await reviseTipReport(date, shift, revision, { action, rules }, session.id) });
  } catch (error) {
    return reservationError(error);
  }
}

export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const session = await adminSession(request);
    if (!session) throw new ReservationError('Staff sign-in required.', 401);
    const { shifts, rules } = (await request.json()) ?? {};
    if (!Array.isArray(shifts) || !shifts.length || shifts.length > maxBulkTipShifts || shifts.some(row => !row ||
      !validDate(row.date) || (row.shift !== 'lunch' && row.shift !== 'dinner') || !Number.isSafeInteger(row.revision) || row.revision < 0) ||
      new Set(shifts.map(row => `${row.date}-${row.shift}`)).size !== shifts.length) {
      throw new ReservationError('Select distinct shifts from one page.');
    }
    if (!rules || !Number.isInteger(rules.kitchenBps) || rules.kitchenBps <= 0 || rules.kitchenBps > 10_000 ||
        typeof rules.includeThirdParty !== 'boolean' || typeof rules.includeServiceCharges !== 'boolean') {
      throw new ReservationError('Choose a positive kitchen cut and the tip pool sources.');
    }
    return privateJson({ reports: await splitTipReports(shifts, rules, session.id) });
  } catch (error) {
    return reservationError(error);
  }
}
