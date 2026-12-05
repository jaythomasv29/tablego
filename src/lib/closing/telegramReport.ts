import 'server-only';
import { getServerDatabase } from '../serverFirebase';
import { businessTimezone } from '../reservations/policy';
import { restaurantClock, validDate } from '../reservations/availability';
import { advanceReportMock, startReportMock, type ReportDraft } from './reportConversation';

export const reportHeading = 'Closing report · MOCK';

type ReportMessage = {
  message_id?: number;
  date?: number;
  chat?: { id?: number; type?: string };
  from?: { id?: number; is_bot?: boolean };
  reply_to_message?: { from?: { username?: string; is_bot?: boolean }; text?: string };
  text?: string;
};

export function reportInput(update: unknown, chatId: string, commandName: 'report' | 'tips' = 'report', heading = reportHeading) {
  const message = (update as { message?: ReportMessage } | null)?.message;
  if (!message?.chat || !['group', 'supergroup'].includes(message.chat.type || '') ||
      String(message.chat.id) !== chatId || !message.from || message.from.is_bot ||
      !Number.isSafeInteger(message.from.id) || !Number.isSafeInteger(message.message_id) ||
      !Number.isSafeInteger(message.date) || typeof message.text !== 'string') return null;
  const text = message.text.trim();
  const command = new RegExp(String.raw`^/${commandName}(?:@thaiphoon_restaurant_bot)?(?:\s+(.*))?$`, 'i').exec(text);
  const reply = message.reply_to_message;
  const addressedReply = reply?.from?.is_bot === true && reply.from.username?.toLowerCase() === 'thaiphoon_restaurant_bot' &&
    typeof reply.text === 'string' && reply.text.startsWith(heading + '\n');
  if (!command && !addressedReply) return null;
  return { start: Boolean(command), text: command ? command[1] || '' : text,
    actor: String(message.from.id), messageId: message.message_id!, sentAt: message.date!,
    parentPrompt: addressedReply ? reply.text!.slice(heading.length + 1) : '' };
}

type ReportInput = NonNullable<ReturnType<typeof reportInput>>;

export async function telegramReportReply(input: ReportInput) {
  const db = getServerDatabase();
  const session = db.doc(`telegramReportMockSessions/${input.actor}`);
  const now = Date.now();
  if (input.sentAt < Math.floor(now / 1000) - 900) return null;
  const expiresAt = now + 60 * 60 * 1000;

  if (input.start) {
    const match = /^(lunch|dinner)(?: (\d{4}-\d{2}-\d{2}))?$/i.exec(input.text);
    if (!match || (match[2] && !validDate(match[2]))) {
      return { text: 'Start with /report lunch or /report dinner. For an earlier shift, add its date, for example /report dinner 2026-12-04. This uses fictional sales and tip amounts.', prompt: false };
    }
    const timezone = businessTimezone((await db.doc('settings/general').get()).data());
    const date = match[2] || restaurantClock(timezone, new Date(input.sentAt * 1000)).date;
    const shift = match[1].toLowerCase() as 'lunch' | 'dinner';
    const roster = (await db.doc(`telegramShiftCrew/${date}`).get()).data()?.[shift]?.names;
    const crew: string[] = Array.isArray(roster) ? roster.filter((name: unknown): name is string => typeof name === 'string').slice(0, 12) : [];
    const result = startReportMock({ date, shift, period: shift === 'lunch' ? '11:00 AM – 2:30 PM' : '2:30 PM – 9:00 PM',
      netSalesCents: shift === 'lunch' ? 80000 : 150000, tipsCents: shift === 'lunch' ? 7500 : 12001, serviceChargesCents: 3000 }, crew);
    return db.runTransaction(async tx => {
      if (((await tx.get(session)).data()?.messageId || 0) >= input.messageId) return null;
      tx.set(session, { draft: result.draft, prompt: result.text, messageId: input.messageId, expiresAt });
      return { text: result.text, prompt: true };
    });
  }

  return db.runTransaction(async tx => {
    const previous = (await tx.get(session)).data();
    if ((previous?.messageId || 0) >= input.messageId) return null;
    if (!previous?.draft || previous.expiresAt <= now) {
      return { text: 'There’s no active report for you. Use /report lunch or /report dinner to start.', prompt: false };
    }
    if (previous.prompt !== input.parentPrompt) {
      return { text: 'Please reply to my newest report question.', prompt: false };
    }
    const result = advanceReportMock(previous.draft as ReportDraft, input.text);
    tx.set(session, { draft: result.draft || null, prompt: result.draft ? result.text : '', messageId: input.messageId, expiresAt });
    if (result.saved) {
      tx.create(db.doc(`telegramReportMocks/${input.actor}-${input.messageId}`), { ...result.saved, recordedAt: new Date(), mode: 'mock' });
    }
    return { text: result.text, prompt: Boolean(result.draft) };
  });
}
