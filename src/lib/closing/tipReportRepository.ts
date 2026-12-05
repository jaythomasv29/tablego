import 'server-only';
import { createHash } from 'node:crypto';
import { ReservationError } from '../reservations/http';
import { getServerDatabase } from '../serverFirebase';
import { getWorkBoard } from '../work/repository';
import { parseSquareSalesReport } from './squareReport';
import { recognizeSquareShift, squareBusinessDate, type CapturedTipReport, type TipShift, type TipSource } from './tipReportModel';

export const tipShifts = ['lunch', 'dinner'] as const;

export function squareSourceRef(date: string, shift: TipShift) {
  return getServerDatabase().doc(`squareTipSources/${date}-${shift}`);
}

export function capturedTipRef(date: string, shift: TipShift) {
  return getServerDatabase().doc(`tipReports/${date}-${shift}`);
}

export async function tipReportsForDate(date: string) {
  const [sources, reports] = await Promise.all([
    Promise.all(tipShifts.map(shift => squareSourceRef(date, shift).get())),
    Promise.all(tipShifts.map(shift => capturedTipRef(date, shift).get())),
  ]);
  return {
    sources: sources.flatMap(doc => doc.exists ? [doc.data() as TipSource] : []),
    reports: reports.flatMap(doc => doc.exists ? [doc.data() as CapturedTipReport] : []),
  };
}

export async function importSquareTipReport(text: unknown) {
  if (typeof text !== 'string' || !text.trim() || text.length > 40_000) throw new ReservationError('Paste the Square report text, including the sales window and totals.');
  let parsed;
  try { parsed = parseSquareSalesReport(text); }
  catch { throw new ReservationError('The Square report could not be read. Include the report time, sales window, and complete SALES section.'); }
  const date = squareBusinessDate(parsed.period.startDate);
  if (!date || date !== squareBusinessDate(parsed.period.endDate)) throw new ReservationError('Import a Square report that covers one restaurant date.');
  const { day, today } = await getWorkBoard(date);
  if (date > today) throw new ReservationError('A closing report cannot be for a future date.');
  const shift = recognizeSquareShift(parsed, day.shifts);
  if (!shift) throw new ReservationError('This report does not match one lunch or dinner shift. Use the individual shift report from Square.');
  const version = createHash('sha256').update(JSON.stringify(parsed)).digest('hex');
  const source: TipSource = { ...parsed, date, shift, version };
  const ref = squareSourceRef(date, shift);
  await getServerDatabase().runTransaction(async tx => {
    const saved = await tx.get(capturedTipRef(date, shift));
    if (saved.exists) {
      if (saved.data()?.version !== version) throw new ReservationError('A tip report is already saved for this shift.', 409);
      return;
    }
    tx.set(ref, source);
  });
  return source;
}
