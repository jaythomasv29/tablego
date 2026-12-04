import dotenv from 'dotenv';

dotenv.config({ path: ['.env.local', '.env'], quiet: true });
const token = process.env.TELEGRAM_BOT_TOKEN?.trim();

async function main() {
  if (!token) {
    console.error('Set TELEGRAM_BOT_TOKEN in .env.local or your shell.');
    process.exitCode = 1;
    return;
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getUpdates`, {
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    if (!response.ok) {
      console.error(`Telegram getUpdates failed (HTTP ${response.status}). Check the token and whether this bot uses a webhook or another poller.`);
      process.exitCode = 1;
      return;
    }
    const { ok, result } = await response.json();
    if (!ok || !Array.isArray(result)) throw new Error('Unexpected response');
    const chats = new Map();
    for (const update of result) {
      const chat = update.message?.chat ?? update.my_chat_member?.chat ?? update.channel_post?.chat;
      if (chat) chats.set(chat.id, chat);
    }
    for (const chat of chats.values()) console.log(`${chat.id} (${chat.type}: ${chat.title ?? chat.username ?? chat.first_name ?? 'unnamed'})`);
    if (!chats.size) console.log('No chats found. Send /start to the bot, or /start@YourBotUsername in the group, then rerun.');
  } catch {
    console.error('Could not read Telegram updates.');
    process.exitCode = 1;
  }
}

await main();
