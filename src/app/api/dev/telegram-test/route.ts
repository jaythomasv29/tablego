import { requireAdmin } from '@/lib/auth/admin';
import { sendTelegramSamples } from '@/lib/notify/samples';
import { privateJson } from '@/lib/reservations/http';

export async function POST(request: Request) {
  if (process.env.NODE_ENV !== 'development' || process.env.VERCEL === '1') {
    return privateJson({ error: 'Not found' }, 404);
  }
  const denied = await requireAdmin(request);
  if (denied) return denied;
  if (!process.env.TELEGRAM_BOT_TOKEN?.trim() || !process.env.TELEGRAM_ADMIN_CHAT_ID?.trim()) {
    return privateJson({ error: 'Configure both Telegram environment variables first.' }, 503);
  }

  const delivered = await sendTelegramSamples();
  return privateJson({ delivered }, Object.values(delivered).every(Boolean) ? 200 : 502);
}
