import { createHash, timingSafeEqual } from 'node:crypto';
import { privateJson } from '@/lib/reservations/http';
import { telegramCaptureMode } from '@/lib/notify/telegram';
import { staffCommand, staffCommandReply } from '@/lib/notify/staffCommands';

export const maxDuration = 30;

export async function POST(request: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const supplied = request.headers.get('x-telegram-bot-api-secret-token') || '';
  const hash = (value: string) => createHash('sha256').update(value).digest();
  if (!secret || secret.length < 32 || supplied.length > 256 || !timingSafeEqual(hash(secret), hash(supplied))) {
    return privateJson({ ok: false }, 401);
  }

  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  if (!chatId || telegramCaptureMode()) return privateJson({ ok: true });

  let update: unknown;
  try { update = await request.json(); } catch { return privateJson({ ok: false }, 400); }
  const command = staffCommand(update, chatId);
  if (!command) return privateJson({ ok: true });

  try {
    const text = await staffCommandReply(command);
    // Telegram dispatches this reply itself, so the handler does not need a second network call.
    return privateJson({ method: 'sendMessage', chat_id: chatId, text, parse_mode: 'HTML',
      link_preview_options: { is_disabled: true }, protect_content: true });
  } catch {
    console.error('Unable to load a Telegram staff command.');
    return privateJson({ ok: false }, 503);
  }
}
