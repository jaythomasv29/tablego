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
