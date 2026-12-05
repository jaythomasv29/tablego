import { tipStaffKey, type CapturedTipReport } from './tipReportModel.ts';

const whole = 10_000;

export type TipSplitRules = {
  kitchenBps: number;
  staffBps: (number | null)[];
  includeThirdParty: boolean;
  includeServiceCharges: boolean;
};

export type TipSplitPreview = {
  poolCents: number;
  kitchenCents: number;
  frontCents: number;
  shares: { name: string; cents: number }[];
};

export type SavedTipSplit = TipSplitPreview & { rules: TipSplitRules; revision: number; savedAt: string };

export function readTipSplitRules(value: unknown, crewSize: number): TipSplitRules {
  const rules = value as Partial<TipSplitRules> | null;
  const validBps = (amount: unknown): amount is number => typeof amount === 'number' && Number.isInteger(amount) && amount >= 0 && amount <= whole;
  if (!rules || !validBps(rules.kitchenBps) || typeof rules.includeThirdParty !== 'boolean' || typeof rules.includeServiceCharges !== 'boolean' ||
      !Array.isArray(rules.staffBps) || rules.staffBps.length !== crewSize ||
      !rules.staffBps.every(amount => amount === null || validBps(amount))) {
    throw new Error('Enter percentages between 0 and 100 for this shift’s crew.');
  }
  return {
    kitchenBps: rules.kitchenBps,
    staffBps: rules.staffBps,
    includeThirdParty: rules.includeThirdParty,
    includeServiceCharges: rules.includeServiceCharges,
  };
}

export function parseSplitPercent(input: string): number | null {
  const value = input.trim().replace(/^\./, '0.');
  const match = /^(\d{1,3})(?:\.(\d{0,2}))?$/.exec(value);
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  return bps <= whole ? bps : null;
}

type TipPool = Pick<CapturedTipReport, 'crew' | 'tipsCents' | 'thirdPartyCents' | 'serviceChargesCents'>;

export function calculateTipSplit(report: TipPool, rules: TipSplitRules): TipSplitPreview {
  if (!report.crew.length) throw new Error('Record who worked this shift before splitting tips.');
  const { kitchenBps, staffBps, includeServiceCharges, includeThirdParty } = readTipSplitRules(rules, report.crew.length);
  const poolCents = report.tipsCents + (includeServiceCharges ? report.serviceChargesCents : 0) + (includeThirdParty ? report.thirdPartyCents : 0);
  if (!Number.isSafeInteger(poolCents) || poolCents < 0) throw new Error('The selected amounts do not form a valid tip pool.');

  const assignedBps = staffBps.reduce<number>((sum, bps) => sum + (bps ?? 0), 0);
  if (assignedBps > whole) throw new Error('Staff percentages total over 100%.');
  const autoCount = staffBps.filter(bps => bps === null).length;
  const kitchenCents = Math.round(poolCents * kitchenBps / whole);
  const frontCents = poolCents - kitchenCents;
  if (frontCents > 0 && autoCount === 0 && assignedBps < whole) {
    throw new Error('Enter 100% across staff, or leave someone on Auto to share what remains.');
  }

  const scale = autoCount || 1;
  const denominator = whole * scale;
  if (!Number.isSafeInteger(poolCents * denominator)) throw new Error('The tip pool is too large to split precisely.');
  const amounts = staffBps.map(bps => {
    const numerator = frontCents * (bps === null ? whole - assignedBps : bps * scale);
    const remainder = numerator % denominator;
    return { cents: (numerator - remainder) / denominator, remainder };
  });
  // Assign leftover cents to the largest exact fractional shares, in crew order on ties.
  const centsLeft = frontCents - amounts.reduce((sum, amount) => sum + amount.cents, 0);
  const order = amounts.map((amount, index) => ({ index, remainder: amount.remainder }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of order.slice(0, centsLeft)) amounts[index].cents++;
  return { poolCents, kitchenCents, frontCents, shares: report.crew.map((name, index) => ({ name, cents: amounts[index].cents })) };
}

export function tipSplitRulesForCrew(report: CapturedTipReport, crew: string[]): TipSplitRules | undefined {
  if (!report.split) return undefined;
  const { rules } = report.split;
  const staff = new Map(report.crew.map((name, index) => [tipStaffKey(name), rules.staffBps[index]]));
  return { ...rules, staffBps: crew.map(name => staff.get(tipStaffKey(name)) ?? null) };
}
