import 'server-only';
import { FieldValue, type DocumentReference, type Transaction } from 'firebase-admin/firestore';
import { ReservationError } from '../reservations/http';
import { calculateTipSplit, readTipSplitRules, tipSplitRulesForCrew, type SavedTipSplit, type TipSplitRules } from './tipSplit';
import { getServerDatabase } from '../serverFirebase';
import { tipCrewEntries, tipReportAmounts, tipReportRevision, tipStaffKey, type CapturedTipReport, type TipAmounts, type TipCrewEntry, type TipShift } from './tipReportModel';

export const tipShifts = ['lunch', 'dinner'] as const;
export const maxBulkTipShifts = 62;

export function capturedTipRef(date: string, shift: TipShift) {
  return getServerDatabase().doc(`tipReports/${date}-${shift}`);
}

export async function tipReportsForDate(date: string): Promise<CapturedTipReport[]> {
  const reports = await Promise.all(tipShifts.map(shift => capturedTipRef(date, shift).get()));
  return reports.flatMap(doc => doc.exists ? [doc.data() as CapturedTipReport] : []);
}

export async function tipReportsForRange(start: string, end: string): Promise<CapturedTipReport[]> {
  const snapshot = await getServerDatabase().collection('tipReports')
    .where('date', '>=', start).where('date', '<=', end).orderBy('date').get();
  return snapshot.docs.map(doc => doc.data() as CapturedTipReport);
}

type TipReportEdit = { action: 'split'; rules: unknown } | { action: 'amounts'; amounts: TipAmounts } |
  { action: 'crew'; crew: string[]; clearIncompatible?: boolean } | { action: 'clear' };
type ShiftRevision = { date: string; shift: TipShift; revision: number };

function currentReport(data: FirebaseFirestore.DocumentData | undefined, expectedRevision: number): CapturedTipReport {
  const report = data as CapturedTipReport | undefined;
  if (!report) throw new ReservationError('Save this shift’s tip report first.', 404);
  if (tipReportRevision(report) !== expectedRevision) {
    throw new ReservationError('A selected shift changed. Refresh to review the latest amounts, crew, and split.', 409);
  }
  return report;
}

function splitRules(edit: TipReportEdit, report: CapturedTipReport): TipSplitRules | undefined {
  if (edit.action === 'clear') return undefined;
  if (edit.action === 'crew') return tipSplitRulesForCrew(report, edit.crew);
  if (edit.action === 'amounts') return report.split?.rules;
  const rules = readTipSplitRules(edit.rules, report.crew.length);
  if (rules.kitchenBps === 0) throw new Error('Enter a kitchen cut greater than 0%.');
  return rules;
}

function applyTipReportEdit(tx: Transaction, record: DocumentReference, report: CapturedTipReport, edit: TipReportEdit, actor: string): CapturedTipReport {
  if (edit.action === 'clear' && !report.split) return report;
  const previousAmounts = tipReportAmounts(report);
  const amounts = edit.action === 'amounts' ? edit.amounts : previousAmounts;
  const crew = edit.action === 'crew' ? edit.crew : report.crew;
  const nextRevision = tipReportRevision(report) + 1;
  const recordedAt = new Date().toISOString();
  const oldEntries = tipCrewEntries(report);
  const oldByName = new Map(oldEntries.map(entry => [tipStaffKey(entry.name), entry]));
  const crewEntries: TipCrewEntry[] = crew.map(name => {
    const old = oldByName.get(tipStaffKey(name));
    return old ? { ...old, name } : { name, addedAt: recordedAt, source: 'admin' };
  });
  let split: SavedTipSplit | undefined;
  try {
    const rules = splitRules(edit, report);
    if (rules) {
      const preview = calculateTipSplit({ ...amounts, crew }, rules);
      split = { ...preview, rules, revision: nextRevision, savedAt: recordedAt };
    }
  } catch (error) {
    if (edit.action !== 'crew' || !edit.clearIncompatible) {
      throw new ReservationError(error instanceof Error ? error.message : 'Could not calculate this split.');
    }
  }

  const { split: previousSplit, ...rest } = report;
  tx.update(record, {
    ...amounts, ledgerRevision: nextRevision, split: split ?? FieldValue.delete(),
    ...(edit.action === 'crew' ? { crew, crewEntries } : {}),
  });
  tx.create(record.collection('ledgerHistory').doc(String(nextRevision)), {
    action: edit.action, recordedAt, savedBy: actor,
    previous: { ...previousAmounts, crew: oldEntries, split: previousSplit ?? null },
    current: { ...amounts, crew: crewEntries, split: split ?? null },
  });
  return { ...rest, ...amounts, ...(edit.action === 'crew' ? { crew, crewEntries } : {}),
    ledgerRevision: nextRevision, ...(split ? { split } : {}) };
}

export async function reviseTipReport(date: string, shift: TipShift, expectedRevision: number, edit: TipReportEdit, actor: string) {
  const record = capturedTipRef(date, shift);
  return getServerDatabase().runTransaction(async tx => {
    const report = currentReport((await tx.get(record)).data(), expectedRevision);
    return applyTipReportEdit(tx, record, report, edit, actor);
  });
}

export async function splitTipReports(shifts: ShiftRevision[], rules: Omit<TipSplitRules, 'staffBps'>, actor: string) {
  const refs = shifts.map(({ date, shift }) => capturedTipRef(date, shift));
  return getServerDatabase().runTransaction(async tx => {
    const snapshots = await tx.getAll(...refs);
    const reports = snapshots.map((snapshot, index) => currentReport(snapshot.data(), shifts[index].revision));
    if (reports.some(report => report.split)) throw new ReservationError('Batch splitting only applies to shifts without a saved split.', 409);
    return reports.map((report, index) => applyTipReportEdit(tx, refs[index], report, {
      action: 'split', rules: { ...rules, staffBps: report.crew.map(() => null) },
    }, actor));
  });
}
