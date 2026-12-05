import 'server-only';

export const tipsHeading = 'Tip report';
export const closingHeading = 'Closing report';
export type CaptureMode = 'tips' | 'closing';

type ReportMessage = {
  message_id?: number;
  date?: number;
  chat?: { id?: number; type?: string };
  from?: { id?: number; is_bot?: boolean };
  reply_to_message?: { from?: { username?: string; is_bot?: boolean }; text?: string };
  text?: string;
};

export function reportInput(update: unknown, chatId: string) {
  const message = (update as { message?: ReportMessage } | null)?.message;
  if (!message?.chat || !['group', 'supergroup'].includes(message.chat.type || '') ||
      String(message.chat.id) !== chatId || !message.from || message.from.is_bot ||
      !Number.isSafeInteger(message.from.id) || !Number.isSafeInteger(message.message_id) ||
      !Number.isSafeInteger(message.date) || typeof message.text !== 'string') return null;
  const text = message.text.trim();
  const command = /^\/(tips|closing|report)(?:@thaiphoon_restaurant_bot)?(?:\s+(.*))?$/i.exec(text);
  const reply = message.reply_to_message;
  const replyText = reply?.from?.is_bot === true && reply.from.username?.toLowerCase() === 'thaiphoon_restaurant_bot' &&
    typeof reply.text === 'string' ? reply.text : '';
  const replyHeading = [tipsHeading, closingHeading].find(heading => replyText.startsWith(heading + '\n'));
  if (!command && !replyHeading) return null;
  const mode: CaptureMode = command ? command[1].toLowerCase() === 'tips' ? 'tips' : 'closing' :
    replyHeading === tipsHeading ? 'tips' : 'closing';
  return { mode, start: Boolean(command), text: command ? command[2] || '' : text,
    actor: String(message.from.id), messageId: message.message_id!, sentAt: message.date!,
    parentPrompt: replyHeading ? replyText.slice(replyHeading.length + 1) : '' };
}
