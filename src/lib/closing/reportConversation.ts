export type ReportShift = 'lunch' | 'dinner';
export type MockSquareReport = {
  date: string;
  shift: ReportShift;
  period: string;
  netSalesCents: number;
  tipsCents: number;
  serviceChargesCents: number;
};

const denominations = [
  ['100', 10000], ['50', 5000], ['20', 2000], ['10', 1000], ['5', 500], ['2', 200], ['1', 100], ['1c', 100], ['.50', 50],
  ['.25', 25], ['.10', 10], ['.05', 5], ['.01', 1],
] as const;
const targetDrawerCents = 20000;
const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

export type ReportDraft = {
  report: MockSquareReport;
  crew: string[];
  step: 'report' | 'third-party' | 'drawer' | 'count' | 'crew' | 'save';
  thirdPartyCents?: number;
  drawerAtTarget?: boolean;
  count?: number[];
};

type DemoResult = {
  report: MockSquareReport;
  drawerCountCents: number;
  drawerAtTarget: boolean;
  count: number[];
  thirdPartyCents: number;
  shares: { name: string; cents: number }[];
  poolCents: number;
};

export type ReportReply = { text: string; draft?: ReportDraft; saved?: DemoResult };

function parseMoney(value: string): number | null {
  const match = /^\$?(\d{1,6})(?:\.(\d{1,2}))?$/.exec(value);
  return match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : null;
}

function parseCount(value: string): number[] | null {
  const counts = new Map<string, number>();
  for (const entry of value.split(/\s+/)) {
    const match = /^(\d+(?:\.\d{2})?|\.\d{2}|1c)=(\d{1,4})$/.exec(entry);
    if (!match) return null;
    const key = match[1].replace(/^0\./, '.');
    if (counts.has(key) || !denominations.some(([name]) => name === key)) return null;
    counts.set(key, Number(match[2]));
  }
  return denominations.map(([key]) => counts.get(key) ?? 0);
}

function crewNames(text: string): string[] | null {
  const names = text.split(',').map(name => name.trim().replace(/\s+/g, ' '));
  const pattern = new RegExp(String.raw`^[\p{L}\p{M}][\p{L}\p{M} .’'-]{0,39}$`, 'u');
  return names.length <= 12 && names.every(name => pattern.test(name)) &&
    new Set(names.map(name => name.toLowerCase())).size === names.length ? names : null;
}

function calculate(draft: ReportDraft): DemoResult {
  const thirdPartyCents = draft.thirdPartyCents!;
  const count = draft.count!;
  const drawerCountCents = count.reduce((sum, quantity, index) => sum + quantity * denominations[index][1], 0);
  const poolCents = draft.report.tipsCents + thirdPartyCents;
  const base = Math.floor(poolCents / draft.crew.length);
  const remaining = poolCents % draft.crew.length;
  return { report: draft.report, poolCents, drawerCountCents, drawerAtTarget: draft.drawerAtTarget!, count, thirdPartyCents,
    shares: draft.crew.map((name, index) => ({ name, cents: base + Number(index < remaining) })) };
}

function prompt(draft: ReportDraft): string {
  switch (draft.step) {
    case 'report': {
      const { report } = draft;
      return `Sample ${report.shift} report · ${report.date}\nSquare window: ${report.period} Pacific\nNet sales: ${money(report.netSalesCents)}\nSquare tips: ${money(report.tipsCents)}\nService charges: ${money(report.serviceChargesCents)}\n\nIs this the right report? Reply y or n.`;
    }
    case 'third-party': return 'How much in third-party tips did you confirm for this shift? Enter a dollar amount, or 0.';
    case 'drawer': return 'Is the cash drawer at $200? Reply y or n.';
    case 'count': return 'Enter the quantity of each bill and coin you counted. Use denomination=count, for example 100=1 20=4 5=3 1=4 .25=4. Denominations you leave out count as zero. You can use 100, 50, 20, 10, 5, 2, 1, 1c (dollar coin), .50, .25, .10, .05, or .01.';
    case 'crew': return draft.crew.length
      ? `Recorded crew: ${draft.crew.join(', ')}. Reply y to confirm or enter the full corrected crew, separated by commas.`
      : 'Who actually worked this shift? Enter the front-of-house names, separated by commas.';
    case 'save': {
      const demo = calculate(draft);
      const difference = demo.drawerCountCents - targetDrawerCents;
      const drawer = difference === 0 ? 'at target' : `${money(Math.abs(difference))} ${difference < 0 ? 'short' : 'over'}`;
      return [
        `Drawer: ${money(demo.drawerCountCents)} counted · ${drawer}`,
        (difference === 0) !== demo.drawerAtTarget ? 'The count disagrees with your first drawer answer. Review it before saving.' : '',
        `Square tips: ${money(demo.report.tipsCents)}`,
        `Third-party tips: ${money(demo.thirdPartyCents)}`,
        `Service charges shown separately: ${money(demo.report.serviceChargesCents)}`,
        `Example equal split of ${money(demo.poolCents)}:`,
        ...demo.shares.map(({ name, cents }) => `${name} · ${money(cents)}`),
        'Save this mock report? Reply y or n.',
      ].filter(Boolean).join('\n');
    }
  }
}

export function startReportMock(report: MockSquareReport, crew: string[]): ReportReply {
  const draft: ReportDraft = { report, crew, step: 'report' };
  return { text: prompt(draft), draft };
}

export function advanceReportMock(draft: ReportDraft, answer: string): ReportReply {
  const input = answer.trim();
  const yes = /^(y|yes)$/i.test(input);
  const no = /^(n|no)$/i.test(input);
  const retry = { text: prompt(draft), draft };
  if (/^(cancel|\/cancel)$/i.test(input)) return { text: 'Mock report cancelled.' };

  let next: ReportDraft;
  switch (draft.step) {
    case 'report':
      if (no) return { text: 'Report declined. Start /report again and choose the correct shift.' };
      if (!yes) return retry;
      next = { ...draft, step: 'third-party' };
      break;
    case 'third-party': {
      const cents = parseMoney(input);
      if (cents === null) return retry;
      next = { ...draft, thirdPartyCents: cents, step: 'drawer' };
      break;
    }
    case 'drawer':
      if (!yes && !no) return retry;
      next = { ...draft, drawerAtTarget: yes, step: 'count' };
      break;
    case 'count': {
      const count = parseCount(input);
      if (!count) return retry;
      next = { ...draft, count, step: 'crew' };
      break;
    }
    case 'crew': {
      const crew = yes ? draft.crew : no ? null : crewNames(input);
      if (!crew?.length) return retry;
      next = { ...draft, crew, step: 'save' };
      break;
    }
    case 'save':
      if (no) return { text: 'Mock report discarded.' };
      if (!yes) return retry;
      return { text: 'Mock report saved. No payout was recorded.', saved: calculate(draft) };
  }
  return { text: prompt(next), draft: next };
}
