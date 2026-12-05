import 'server-only';
import type { Transaction } from 'firebase-admin/firestore';
import { getServerDatabase } from '../serverFirebase';
import { restaurantClock, validDate } from '../reservations/availability';
import { businessTimezone } from '../reservations/policy';
import { getWorkBoard } from '../work/repository';
import { capturedTipRef, tipReportsForDate, tipShifts } from './tipReportRepository';
import { drawerCountCents, drawerCountPrompt, drawerTargetCents, parseDrawerCount } from './cashDrawer';
import { formatTipMoney, parseTipMoney, tipCrewNames, tipReportRevision, type CapturedTipReport, type DrawerClosing, type ManualTipSource, type TipShift, type TipSource } from './tipReportModel';
import type { CaptureMode, reportInput } from './telegramReport';


type TipsInput = NonNullable<ReturnType<typeof reportInput>>;
type ManualDraft = Omit<ManualTipSource, 'tipsCents' | 'serviceChargesCents'> & Partial<Pick<ManualTipSource, 'tipsCents' | 'serviceChargesCents'>>;
type ShiftDraft = {
  source: ManualDraft;
  crew: string[];
  step: 'shift' | 'reuse-tips' | 'crew' | 'square-tips' | 'service-charges' | 'third-party' | 'drawer' | 'count' | 'save';
  thirdPartyCents?: number;
  crewConfirmedAt?: string;
  existingRecordedAt?: string;
  existingLedgerRevision?: number;
  drawerAtTarget?: boolean;
  drawerCount?: number[];
};
type Draft = ShiftDraft | { step: 'choose-shift'; date: string; choices: TipShift[] };
type LegacyDraft = Omit<ShiftDraft, 'step' | 'source'> & { step: ShiftDraft['step'] | 'amounts'; source: TipSource };
type Session = { mode?: CaptureMode; draft: Draft | LegacyDraft | null; prompt: string; messageId: number; expiresAt: number };

function isImportedDraft(draft: ShiftDraft | LegacyDraft): draft is LegacyDraft {
  return 'period' in draft.source;
}

function tipShift(input: string): TipShift | undefined {
  return input === 'lunch' || input === 'dinner' ? input : undefined;
}

function manualSource(date: string, shift: TipShift): ManualDraft {
  return { date, shift, entryMode: 'manual' };
}

function tipDetails({ source, crew, thirdPartyCents }: ShiftDraft): string {
  return `Crew: ${crew.join(', ')}\nSquare tips: ${formatTipMoney(source.tipsCents!)}\nService charges: ${formatTipMoney(source.serviceChargesCents!)}\nThird-party tips: ${formatTipMoney(thirdPartyCents!)}`;
}

function drawerDetails(draft: ShiftDraft): string {
  if (!draft.drawerCount) return '';
  const counted = drawerCountCents(draft.drawerCount);
  const difference = counted - drawerTargetCents;
  const result = difference === 0 ? 'at target' : `${formatTipMoney(Math.abs(difference))} ${difference < 0 ? 'short' : 'over'}`;
  const mismatch = (difference === 0) !== draft.drawerAtTarget ? ' The count differs from your first drawer answer.' : '';
  return `\nDrawer: ${formatTipMoney(counted)} counted · ${result}.${mismatch}`;
}

function prompt(draft: Draft): string {
  if (draft.step === 'choose-shift') return `${draft.date} · Which shift are you closing? Reply ${draft.choices.join(' or ')}.`;
  const { source, crew, step } = draft;
  switch (step) {
    case 'shift':
      return `Is this for ${source.shift} on ${source.date}? Reply y or n.`;
    case 'reuse-tips':
      return `Tips are already saved for this shift. Use these entries for closing?\n${tipDetails(draft)}\nReply y to continue or n to stop.`;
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
    case 'drawer':
      return 'Is the cash drawer at $200? Reply y or n.';
    case 'count':
      return drawerCountPrompt;
    case 'save':
      return `Save ${source.shift} · ${source.date}?\n${tipDetails(draft)}${drawerDetails(draft)}\nReply y to save to TableGo or n to discard.`;
  }
}

async function loadShiftDraft(tx: Transaction, date: string, shift: TipShift, mode: CaptureMode): Promise<ShiftDraft | null> {
  const [saved, roster] = await Promise.all([
    tx.get(capturedTipRef(date, shift)),
    tx.get(getServerDatabase().doc(`telegramShiftCrew/${date}`)),
  ]);
  const existing = saved.data() as CapturedTipReport | undefined;
  if (existing) {
    if (mode === 'tips' || existing.closing) return null;
    return {
      source: { ...manualSource(date, shift), tipsCents: existing.tipsCents, serviceChargesCents: existing.serviceChargesCents },
      crew: existing.crew, thirdPartyCents: existing.thirdPartyCents, existingRecordedAt: existing.recordedAt, existingLedgerRevision: tipReportRevision(existing), step: 'shift',
    };
  }
  const names: unknown = roster.data()?.[shift]?.names;
  const crew = Array.isArray(names) && names.every(name => typeof name === 'string') ? tipCrewNames(names.join(',')) || [] : [];
  return { source: manualSource(date, shift), crew, step: 'shift' };
}

function isComplete(report: CapturedTipReport, mode: CaptureMode): boolean {
  return mode === 'tips' || Boolean(report.closing);
}

export async function telegramTipsReply(input: TipsInput) {
  const db = getServerDatabase();
  const now = Date.now();
  if (input.sentAt < Math.floor(now / 1000) - 900) return null;
  const session = db.doc(`telegramTipsSessions/${input.actor}`);
  const expiresAt = now + 60 * 60 * 1000;
  const { mode } = input;
  const command = mode === 'closing' ? '/closing' : '/tips';
  const alreadySaved = mode === 'closing' ? 'Closing is already recorded for that shift in TableGo → Tip Reports.' :
    'That shift’s tips are already recorded in TableGo → Tip Reports.';

  if (input.start) {
    const [first, second, ...rest] = input.text.trim().toLowerCase().split(/\s+/);
    let shift = tipShift(first);
    const selectedDate = shift ? second : first;
    if (rest.length || (!shift && second) || (selectedDate && !validDate(selectedDate))) {
      return { text: `Use ${command} for today, ${command} dinner for a specific shift, or ${command} dinner YYYY-MM-DD for a past shift.`, prompt: false };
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
        return { text: `No shift is scheduled for ${date}. To record an unscheduled shift, use ${command} lunch ${date} or ${command} dinner ${date}.`, prompt: false };
      }
      choices = scheduled.filter(candidate => !reports.some(report => report.shift === candidate && isComplete(report, mode)));
      if (!choices.length) return { text: mode === 'closing' ? 'All scheduled shifts are already closed in TableGo → Tip Reports.' :
        'All scheduled shifts are already recorded in TableGo → Tip Reports.', prompt: false };
      if (choices.length === 1) shift = choices[0];
    }

    return db.runTransaction(async tx => {
      if (((await tx.get(session)).data()?.messageId || 0) >= input.messageId) return null;
      const draft: Draft | null = shift ? await loadShiftDraft(tx, date, shift, mode) : { step: 'choose-shift', date, choices };
      if (!draft) return { text: alreadySaved, prompt: false };
      const text = prompt(draft);
      tx.set(session, { mode, draft, prompt: text, messageId: input.messageId, expiresAt } satisfies Session);
      return { text, prompt: true };
    });
  }

  const answer = input.text.trim();
  const yes = /^(y|yes)$/i.test(answer), no = /^(n|no)$/i.test(answer);
  return db.runTransaction(async tx => {
    const previous = (await tx.get(session)).data() as Session | undefined;
    if ((previous?.messageId || 0) >= input.messageId) return null;
    const draft = previous?.draft;
    if (!draft || previous.expiresAt <= now || (previous.mode ?? 'tips') !== mode) {
      return { text: `Start a new report with ${command}.`, prompt: false };
    }
    if (previous.prompt !== input.parentPrompt) return { text: previous.prompt, prompt: true };
    const reply = (next: Draft | null, text: string) => {
      tx.set(session, { mode, draft: next, prompt: text, messageId: input.messageId, expiresAt } satisfies Session);
      return { text, prompt: Boolean(next) };
    };
    const go = (next: Draft) => reply(next, prompt(next));
    if (/^\/?cancel$/i.test(answer)) return reply(null, mode === 'closing' ? 'Closing report cancelled.' : 'Tip report cancelled.');
    if (draft.step === 'choose-shift') {
      const selected = tipShift(answer.toLowerCase());
      if (!selected || !draft.choices.includes(selected)) return go(draft);
      const next = await loadShiftDraft(tx, draft.date, selected, mode);
      return next ? go(next) : reply(null, alreadySaved);
    }

    if (isImportedDraft(draft)) {
      return go({ source: manualSource(draft.source.date, draft.source.shift), crew: draft.crew, step: 'shift' });
    }
    const { source } = draft;
    switch (draft.step) {
      case 'shift':
        if (no) return go({ step: 'choose-shift', date: source.date, choices: [...tipShifts] });
        return go(yes ? { ...draft, step: draft.existingRecordedAt ? 'reuse-tips' : 'crew' } : draft);
      case 'reuse-tips':
        if (no) return reply(null, 'Closing report discarded. Your saved tips are still in TableGo.');
        return go(yes ? { ...draft, step: 'drawer' } : draft);
      case 'crew': {
        const crew = yes ? draft.crew : no ? null : tipCrewNames(answer);
        return go(crew?.length ? { ...draft, crew, crewConfirmedAt: new Date(input.sentAt * 1000).toISOString(), step: 'square-tips' } : draft);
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
        return go(cents === null ? draft : { ...draft, thirdPartyCents: cents, step: mode === 'closing' ? 'drawer' : 'save' });
      }
      case 'drawer':
        return go(yes || no ? { ...draft, drawerAtTarget: yes, step: 'count' } : draft);
      case 'count': {
        const count = parseDrawerCount(answer);
        return go(count ? { ...draft, drawerCount: count, step: 'save' } : draft);
      }
      case 'save': {
        if (no) return reply(null, mode === 'closing' ? 'Closing report discarded.' : 'Tip report discarded.');
        if (!yes) return go(draft);
        const { crew, thirdPartyCents, drawerCount, drawerAtTarget } = draft;
        const { tipsCents, serviceChargesCents } = source;
        if (tipsCents === undefined || serviceChargesCents === undefined || thirdPartyCents === undefined ||
            (mode === 'closing' && (!drawerCount || drawerAtTarget === undefined))) {
          return reply(null, `The report is incomplete. Start again with ${command}.`);
        }
        const record = capturedTipRef(source.date, source.shift);
        const current = (await tx.get(record)).data() as CapturedTipReport | undefined;
        const recordedAt = new Date(now).toISOString();
        const closing: DrawerClosing | undefined = mode === 'closing' && drawerCount && drawerAtTarget !== undefined ?
          { atTarget: drawerAtTarget, countedCents: drawerCountCents(drawerCount), targetCents: drawerTargetCents, count: drawerCount, recordedAt } : undefined;
        if (current) {
          if (isComplete(current, mode)) return reply(null, alreadySaved);
          if (!closing || current.recordedAt !== draft.existingRecordedAt || tipReportRevision(current) !== (draft.existingLedgerRevision ?? 0)) {
            return reply(null, 'Tips were saved for this shift in another session. Start /closing again to review them.');
          }
          tx.update(record, { closing });
        } else {
          if (draft.existingRecordedAt) return reply(null, 'The saved tips changed. Start again with /closing.');
          const telegramAt = new Date(input.sentAt * 1000).toISOString();
          const crewEntries = crew.map(name => ({ name, addedAt: draft.crewConfirmedAt ?? telegramAt, source: 'telegram' }));
          tx.create(record, { ...source, tipsCents, serviceChargesCents, crew, crewEntries, thirdPartyCents, recordedAt, telegramAt, ...(closing ? { closing } : {}) });
        }
        const label = closing ? 'Closing report' : 'Tip report';
        return reply(null, `Saved ${source.shift} · ${source.date} to TableGo → Tip Reports. ${label} complete.`);
      }
    }
  });
}
