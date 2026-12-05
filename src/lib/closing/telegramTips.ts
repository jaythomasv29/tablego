import 'server-only';
import { getServerDatabase } from '../serverFirebase';
import { restaurantClock, validDate } from '../reservations/availability';
import { businessTimezone } from '../reservations/policy';
import { capturedTipRef, squareSourceRef, tipReportsForDate } from './tipReportRepository';
import { formatTipMoney, parseTipMoney, tipCrewNames, type TipSource } from './tipReportModel';
import type { reportInput } from './telegramReport';

export const tipsHeading = 'Tip report';

type TipsInput = NonNullable<ReturnType<typeof reportInput>>;
type Draft = {
  source: TipSource;
  crew: string[];
  step: 'shift' | 'crew' | 'amounts' | 'third-party' | 'save';
  thirdPartyCents?: number;
};
type Session = { draft: Draft | null; prompt: string; messageId: number; expiresAt: number };

function prompt(draft: Draft): string {
  const { source, crew, step } = draft;
  switch (step) {
    case 'shift':
      return `Recognized ${source.shift} · ${source.date}\nSquare window: ${source.period.startTime} – ${source.period.endTime} ${source.period.timezone}\nIs this the correct shift? Reply y or n.`;
    case 'crew':
      return crew.length
        ? `Confirmed front-of-house crew from /crew: ${crew.join(', ')}. Reply y to use this crew, or enter the corrected full list separated by commas.`
        : 'Who worked front of house? Enter the full crew, separated by commas.';
    case 'amounts':
      return `Square tips: ${formatTipMoney(source.tipsCents)}\nService charges: ${formatTipMoney(source.serviceChargesCents)}\nAre both amounts correct? Reply y or n.`;
    case 'third-party':
      return 'Enter the confirmed third-party tip amount for this shift. Enter 0 if there were none.';
    case 'save':
      return `Save ${source.shift} · ${source.date}?\nCrew: ${crew.join(', ')}\nSquare tips: ${formatTipMoney(source.tipsCents)}\nService charges: ${formatTipMoney(source.serviceChargesCents)}\nThird-party tips: ${formatTipMoney(draft.thirdPartyCents!)}\nKitchen pot and crew allocations are pending split rules.\nReply y to save to TableGo or n to discard.`;
  }
}

export async function telegramTipsReply(input: TipsInput) {
  const db = getServerDatabase();
  const now = Date.now();
  if (input.sentAt < Math.floor(now / 1000) - 900) return null;
  const session = db.doc(`telegramTipsSessions/${input.actor}`);
  const expiresAt = now + 60 * 60 * 1000;

  if (input.start) {
    const [first, second, ...rest] = input.text.trim().toLowerCase().split(/\s+/);
    const shift = first === 'lunch' || first === 'dinner' ? first : undefined;
    const selectedDate = shift ? second : first;
    if (rest.length || (!shift && second) || (selectedDate && !validDate(selectedDate))) {
      return { text: 'Use /tips for today, /tips dinner for a specific shift, or /tips dinner YYYY-MM-DD for a past shift.', prompt: false };
    }
    const timezone = businessTimezone((await db.doc('settings/general').get()).data());
    const today = restaurantClock(timezone, new Date(input.sentAt * 1000)).date;
    const date = selectedDate || today;
    if (date > today) return { text: 'A closing report cannot be for a future date.', prompt: false };
    const { sources, reports } = await tipReportsForDate(date);
    const matching = sources.filter(source => !shift || source.shift === shift);
    const available = matching.filter(source => !reports.some(report => report.shift === source.shift));
    if (available.length > 1) {
      return { text: `Both shifts have a Square report for ${date}. Send /tips lunch ${date} or /tips dinner ${date}.`, prompt: false };
    }
    if (!available.length) {
      return { text: matching.length ? 'That shift is already recorded in TableGo → Tip Reports.' :
        `No Square shift report is available for ${date}${shift ? ` (${shift})` : ''}. Import the report in TableGo → Tip Reports, then try again.`, prompt: false };
    }

    const source = available[0];
    const roster = (await db.doc(`telegramShiftCrew/${date}`).get()).data()?.[source.shift]?.names;
    const crew = Array.isArray(roster) && roster.every(name => typeof name === 'string') ? tipCrewNames(roster.join(',')) || [] : [];
    const draft: Draft = { source, crew, step: 'shift' };
    const text = prompt(draft);
    return db.runTransaction(async tx => {
      if (((await tx.get(session)).data()?.messageId || 0) >= input.messageId) return null;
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
    if (!draft || previous.expiresAt <= now) return { text: 'Start a new capture with /tips.', prompt: false };
    if (previous.prompt !== input.parentPrompt) return { text: 'Please reply to the newest tip report question.', prompt: false };
    const reply = (next: Draft | null, text: string) => {
      tx.set(session, { draft: next, prompt: text, messageId: input.messageId, expiresAt } satisfies Session);
      return { text, prompt: Boolean(next) };
    };
    const go = (next: Draft) => reply(next, prompt(next));
    if (/^\/?cancel$/i.test(answer)) return reply(null, 'Tip report cancelled.');
    switch (draft.step) {
      case 'shift':
        if (no) return reply(null, 'Shift declined. Start again with /tips lunch or /tips dinner.');
        return go(yes ? { ...draft, step: 'crew' } : draft);
      case 'crew': {
        const crew = yes ? draft.crew : no ? null : tipCrewNames(answer);
        return go(crew?.length ? { ...draft, crew, step: 'amounts' } : draft);
      }
      case 'amounts':
        if (no) return reply(null, 'Amounts declined. Import the corrected Square report in TableGo → Tip Reports.');
        return go(yes ? { ...draft, step: 'third-party' } : draft);
      case 'third-party': {
        const cents = parseTipMoney(answer);
        return go(cents === null ? draft : { ...draft, thirdPartyCents: cents, step: 'save' });
      }
      case 'save': {
        if (no) return reply(null, 'Tip report discarded.');
        if (!yes) return go(draft);
        const { source, crew, thirdPartyCents } = draft;
        const record = capturedTipRef(source.date, source.shift);
        const [current, saved] = await Promise.all([tx.get(squareSourceRef(source.date, source.shift)), tx.get(record)]);
        if (saved.exists) return reply(null, 'That shift is already recorded in TableGo → Tip Reports.');
        if (current.data()?.version !== source.version) return reply(null, 'The Square report changed. Start again with /tips to confirm the new amounts.');
        tx.create(record, { ...source, crew, thirdPartyCents, recordedAt: new Date(now).toISOString() });
        return reply(null, `Saved ${source.shift} · ${source.date} to TableGo → Tip Reports. Split rules are pending.`);
      }
    }
  });
}
