import 'server-only';
import { getServerDatabase } from '../serverFirebase';
import type { CapturedTipReport, TipShift } from './tipReportModel';

export const tipShifts = ['lunch', 'dinner'] as const;

export function capturedTipRef(date: string, shift: TipShift) {
  return getServerDatabase().doc(`tipReports/${date}-${shift}`);
}

export async function tipReportsForDate(date: string): Promise<CapturedTipReport[]> {
  const reports = await Promise.all(tipShifts.map(shift => capturedTipRef(date, shift).get()));
  return reports.flatMap(doc => doc.exists ? [doc.data() as CapturedTipReport] : []);
}
