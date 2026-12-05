import type { WorkShift } from '../work/model.ts';
import type { SavedTipSplit } from './tipSplit.ts';
import type { parseSquareSalesReport } from './squareReport.ts';

export type TipShift = WorkShift['shift'];
export type SquareTipReport = ReturnType<typeof parseSquareSalesReport>;
export type TipSource = SquareTipReport & {
  date: string;
  shift: TipShift;
  version: string;
};

export type ManualTipSource = Pick<TipSource, 'date' | 'shift' | 'tipsCents' | 'serviceChargesCents'> & { entryMode: 'manual' };

export type DrawerClosing = {
  atTarget: boolean;
  countedCents: number;
  targetCents: number;
  count: number[];
  recordedAt: string;
};

export type TipCrewEntry = { name: string; addedAt: string; source: 'telegram' | 'admin' | 'report' };

export type CapturedTipReport = (TipSource | ManualTipSource) & {
  crew: string[];
  crewEntries?: TipCrewEntry[];
  telegramAt?: string;
  thirdPartyCents: number;
  recordedAt: string;
  closing?: DrawerClosing;
  split?: SavedTipSplit;
  ledgerRevision?: number;
};

export type TipAmounts = Pick<CapturedTipReport, 'tipsCents' | 'serviceChargesCents' | 'thirdPartyCents'>;

export const tipStaffKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function tipCrewEntries(report: CapturedTipReport): TipCrewEntry[] {
  const entries = new Map(report.crewEntries?.map(entry => [tipStaffKey(entry.name), entry]));
  return report.crew.map(name => entries.get(tipStaffKey(name)) ?? { name, addedAt: report.recordedAt, source: 'report' });
}

export function tipReportRevision(report: CapturedTipReport): number {
  return report.ledgerRevision ?? report.split?.revision ?? 0;
}

export function tipReportAmounts({ tipsCents, serviceChargesCents, thirdPartyCents }: TipAmounts): TipAmounts {
  return { tipsCents, serviceChargesCents, thirdPartyCents };
}

const tipCurrency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const formatTipMoney = (cents: number) => tipCurrency.format(cents / 100);

export function tipCrewNames(input: string): string[] | null {
  const names = input.split(',').map(name => name.trim().replace(/\s+/g, ' '));
  const pattern = new RegExp(String.raw`^[\p{L}\p{M}][\p{L}\p{M} .’'-]{0,39}$`, 'u');
  return names.length <= 12 && names.every(name => pattern.test(name)) &&
    new Set(names.map(tipStaffKey)).size === names.length ? names : null;
}

export function parseTipMoney(input: string): number | null {
  const amount = /^\$?(\d{1,6})(?:\.(\d{1,2}))?$/.exec(input);
  return amount ? Number(amount[1]) * 100 + Number((amount[2] || '').padEnd(2, '0')) : null;
}
