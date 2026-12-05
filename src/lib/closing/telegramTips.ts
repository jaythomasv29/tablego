import 'server-only';
import type { Transaction } from 'firebase-admin/firestore';
import { getServerDatabase } from '../serverFirebase';
import { restaurantClock, validDate } from '../reservations/availability';
import { businessTimezone } from '../reservations/policy';
import { getWorkBoard } from '../work/repository';
import { capturedTipRef, tipReportsForDate, tipShifts } from './tipReportRepository';
import { formatTipMoney, parseTipMoney, tipCrewNames, type ManualTipSource, type TipShift, type TipSource } from './tipReportModel';
import type { reportInput } from './telegramReport';

export const tipsHeading = 'Tip report';

type TipsInput = NonNullable<ReturnType<typeof reportInput>>;
type ManualDraft = Omit<ManualTipSource, 'tipsCents' | 'serviceChargesCents'> & Partial<Pick<ManualTipSource, 'tipsCents' | 'serviceChargesCents'>>;
type ShiftDraft = {
  source: ManualDraft;
  crew: string[];
  step: 'shift' | 'crew' | 'square-tips' | 'service-charges' | 'third-party' | 'save';
  thirdPartyCents?: number;
};
type Draft = ShiftDraft | { step: 'choose-shift'; date: string; choices: TipShift[] };
type LegacyDraft = Omit<ShiftDraft, 'step' | 'source'> & { step: ShiftDraft['step'] | 'amounts'; source: TipSource };
type Session = { draft: Draft | LegacyDraft | null; prompt: string; messageId: number; expiresAt: number };

function isImportedDraft(draft: ShiftDraft | LegacyDraft): draft is LegacyDraft {
  return 'period' in draft.source;
}

function tipShift(input: string): TipShift | undefined {
  return input === 'lunch' || input === 'dinner' ? input : undefined;
}

function manualSource(date: string, shift: TipShift): ManualDraft {
  return { date, shift, entryMode: 'manual' };
}

function prompt(draft: Draft): string {
  if (draft.step === 'choose-shift') return `${draft.date} · Which shift are you closing? Reply ${draft.choices.join(' or ')}.`;
  const { source, crew, step } = draft;
  switch (step) {
    case 'shift':
      return `Is this for ${source.shift} on ${source.date}? Reply y or n.`;
    case 'crew':
      return crew.length
        ? `Confirmed front-of-house crew from /crew: ${crew.join(', ')}. Reply y to use this crew, or enter the full crew separated by commas.`
        : 'Who worked front of house? Enter the full crew, separated by commas.';
    case 'square-tips':
      return 'How much did Square show for tips on this shift? Enter a dollar amount or 0.';
    case 'service-charges':
      return 'How much did Square show for service charges? Enter a dollar amount or 0.';
    case 'third-party':
      return 'Enter the third-party tips for this shift. Enter 0 if there were none.';
    case 'save':
      return `Save ${source.shift} · ${source.date}?\nCrew: ${crew.join(', ')}\nSquare tips: ${formatTipMoney(source.tipsCents!)}\nService charges: ${formatTipMoney(source.serviceChargesCents!)}\nThird-party tips: ${formatTipMoney(draft.thirdPartyCents!)}\nReply y to save to TableGo or n to discard.`;
  }
}

async function loadShiftDraft(tx: Transaction, date: string, shift: TipShift): Promise<ShiftDraft | null> {
  const [saved, roster] = await Promise.all([
    tx.get(capturedTipRef(date, shift)),
    tx.get(getServerDatabase().doc(`telegramShiftCrew/${date}`)),
  ]);
  if (saved.exists) return null;
  const names: unknown = roster.data()?.[shift]?.names;
  const crew = Array.isArray(names) && names.every(name => typeof name === 'string') ? tipCrewNames(names.join(',')) || [] : [];
  return { source: manualSource(date, shift), crew, step: 'shift' };
}

const alreadySaved = 'That shift is already recorded in TableGo → Tip Reports.';

export async function telegramTipsReply(input: TipsInput) {
  const db = getServerDatabase();
  const now = Date.now();
  if (input.sentAt < Math.floor(now / 1000) - 900) return null;
  const session = db.doc(`telegramTipsSessions/${input.actor}`);
  const expiresAt = now + 60 * 60 * 1000;

  if (input.start) {
    const [first, second, ...rest] = input.text.trim().toLowerCase().split(/\s+/);
    let shift = tipShift(first);
    const selectedDate = shift ? second : first;
    if (rest.length || (!shift && second) || (selectedDate && !validDate(selectedDate))) {
      return { text: 'Use /tips for today, /tips dinner for a specific shift, or /tips dinner YYYY-MM-DD for a past shift.', prompt: false };
    }
    const timezone = businessTimezone((await db.doc('settings/general').get()).data());
    const today = restaurantClock(timezone, new Date(input.sentAt * 1000)).date;
    const date = selectedDate || today;
    if (date > today) return { text: 'A closing report cannot be for a future date.', prompt: false };

    let choices: TipShift[] = [];
    if (!shift) {
      const [{ day }, reports] = await Promise.all([getWorkBoard(date), tipReportsForDate(date)]);
      const scheduled = tipShifts.filter(candidate => day.shifts.some(period => period.shift === candidate));
      if (!scheduled.length) {
        return { text: `No shift is scheduled for ${date}. To record an unscheduled shift, use /tips lunch ${date} or /tips dinner ${date}.`, prompt: false };
      }
      choices = scheduled.filter(candidate => !reports.some(report => report.shift === candidate));
      if (!choices.length) return { text: 'All scheduled shifts are already recorded in TableGo → Tip Reports.', prompt: false };
      if (choices.length === 1) shift = choices[0];
    }

    return db.runTransaction(async tx => {
      if (((await tx.get(session)).data()?.messageId || 0) >= input.messageId) return null;
      const draft: Draft | null = shift ? await loadShiftDraft(tx, date, shift) : { step: 'choose-shift', date, choices };
      if (!draft) return { text: alreadySaved, prompt: false };
      const text = prompt(draft);
      tx.set(session, { draft, prompt: text, messageId: input.messageId, expiresAt } satisfies Session);
      return { text, prompt: true };
    });
  }

  const answer = input.text.trim();
  const yes = /^(y|yes)$/i.test(answer), no = /^(n|no)$/i.test(answer);
  return db.runTransaction(async tx => {
    const previous = (await tx.get(session)).data() as Session | undefined;
    if ((previous?.messageId || 0) >= input.messageId) return null;
    const draft = previous?.draft;
    if (!draft || previous.expiresAt <= now) return { text: 'Start a new tip report with /tips.', prompt: false };
    if (previous.prompt !== input.parentPrompt) return { text: previous.prompt, prompt: true };
    const reply = (next: Draft | null, text: string) => {
      tx.set(session, { draft: next, prompt: text, messageId: input.messageId, expiresAt } satisfies Session);
      return { text, prompt: Boolean(next) };
    };
    const go = (next: Draft) => reply(next, prompt(next));
    if (/^\/?cancel$/i.test(answer)) return reply(null, 'Tip report cancelled.');
    if (draft.step === 'choose-shift') {
      const selected = tipShift(answer.toLowerCase());
      if (!selected || !draft.choices.includes(selected)) return go(draft);
      const next = await loadShiftDraft(tx, draft.date, selected);
      return next ? go(next) : reply(null, alreadySaved);
    }

    if (isImportedDraft(draft)) {
      return go({ source: manualSource(draft.source.date, draft.source.shift), crew: draft.crew, step: 'shift' });
    }
    const { source } = draft;
    switch (draft.step) {
      case 'shift':
        if (no) return go({ step: 'choose-shift', date: source.date, choices: [...tipShifts] });
        return go(yes ? { ...draft, step: 'crew' } : draft);
      case 'crew': {
        const crew = yes ? draft.crew : no ? null : tipCrewNames(answer);
        return go(crew?.length ? { ...draft, crew, step: 'square-tips' } : draft);
      }
      case 'square-tips':
      case 'service-charges': {
        const cents = parseTipMoney(answer);
        if (cents === null) return go(draft);
        return go(draft.step === 'square-tips'
          ? { ...draft, source: { ...source, tipsCents: cents }, step: 'service-charges' }
          : { ...draft, source: { ...source, serviceChargesCents: cents }, step: 'third-party' });
      }
      case 'third-party': {
        const cents = parseTipMoney(answer);
        return go(cents === null ? draft : { ...draft, thirdPartyCents: cents, step: 'save' });
      }
      case 'save': {
        if (no) return reply(null, 'Tip report discarded.');
        if (!yes) return go(draft);
        const { crew, thirdPartyCents } = draft;
        const { tipsCents, serviceChargesCents } = source;
        if (tipsCents === undefined || serviceChargesCents === undefined || thirdPartyCents === undefined) {
          return reply(null, 'The amounts are incomplete. Start again with /tips.');
        }
        const record = capturedTipRef(source.date, source.shift);
        if ((await tx.get(record)).exists) return reply(null, alreadySaved);
        tx.create(record, { ...source, tipsCents, serviceChargesCents, crew, thirdPartyCents, recordedAt: new Date(now).toISOString() });
        return reply(null, `Saved ${source.shift} · ${source.date} to TableGo → Tip Reports.`);
      }
    }
  });
}
