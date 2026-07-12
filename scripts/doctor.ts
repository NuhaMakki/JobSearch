/**
 * Check the setup before you rely on it.
 *
 *   npm run doctor
 *
 * Verifies every credential end to end: writes to Redis and reads it back, and
 * sends a real Telegram message. If this passes, `npm run seed` will work.
 */
import "./env";
import { redis } from "../src/lib/store/redis";
import { callTelegram } from "../src/lib/notify/telegramTransport";

const ok = (m: string) => console.log(`\x1b[32m  ok\x1b[0m  ${m}`);
const bad = (m: string) => console.log(`\x1b[31mFAIL\x1b[0m  ${m}`);
const warn = (m: string) => console.log(`\x1b[33mwarn\x1b[0m  ${m}`);

let failures = 0;

function required(name: string): string | null {
  const value = process.env[name];
  if (!value) {
    bad(`${name} is not set (check .env.local)`);
    failures++;
    return null;
  }
  ok(`${name} is set`);
  return value;
}

async function checkRedis(): Promise<void> {
  if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) return;
  try {
    const probe = `doctor:${Date.now()}`;
    await redis().set(probe, "hello", { ex: 30 });
    const back = await redis().get<string>(probe);
    await redis().del(probe);

    if (back === "hello") ok("Redis: wrote a key and read it back");
    else {
      bad(`Redis: wrote "hello" but read back ${JSON.stringify(back)}`);
      failures++;
    }
  } catch (err) {
    bad(`Redis: ${err instanceof Error ? err.message : String(err)}`);
    failures++;
  }
}

/** Ask Telegram which chats have messaged this bot, so the id doesn't have to be hunted by hand. */
async function suggestChatId(): Promise<void> {
  try {
    const res = await callTelegram("getUpdates", {});
    const body = JSON.parse(res.body) as {
      ok?: boolean;
      result?: Array<{ message?: { chat?: { id?: number; first_name?: string; username?: string } } }>;
    };

    const chats = new Map<number, string>();
    for (const update of body.result ?? []) {
      const chat = update.message?.chat;
      if (chat?.id) chats.set(chat.id, chat.username ?? chat.first_name ?? "you");
    }

    if (chats.size === 0) {
      warn("  No one has messaged the bot yet. Open the chat with your bot in Telegram,");
      warn("  send it any message (e.g. \"hi\"), then run `npm run doctor` again.");
      return;
    }

    for (const [id, who] of chats) {
      warn(`  Found a chat with ${who}. Put this in .env.local:`);
      console.log(`\n      TELEGRAM_CHAT_ID=${id}\n`);
    }
  } catch {
    warn("  Could not fetch updates from Telegram to look up the chat id.");
  }
}

async function checkTelegram(): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token) return;

  // Confirm the token itself is valid before blaming the chat id.
  try {
    const me = await callTelegram("getMe", {});
    const body = JSON.parse(me.body) as { ok?: boolean; result?: { username?: string } };
    if (!body.ok) {
      bad("Telegram: the bot token is not valid. Re-copy it from @BotFather.");
      failures++;
      return;
    }
    ok(`Telegram: token is valid (@${body.result?.username})`);
  } catch (err) {
    bad(`Telegram: could not reach the API — ${err instanceof Error ? err.message : err}`);
    failures++;
    return;
  }

  if (!chatId) {
    await suggestChatId();
    return;
  }

  try {
    const res = await callTelegram("sendMessage", {
      chat_id: chatId,
      text: "✅ Job Search Agent is wired up correctly. This is a test message.",
    });

    if (res.status >= 200 && res.status < 300) {
      ok("Telegram: test message sent — check your phone");
      return;
    }

    const detail = (JSON.parse(res.body) as { description?: string }).description;
    bad(`Telegram: could not send to chat ${chatId} — ${detail ?? res.status}`);
    if (detail?.includes("chat not found")) {
      warn("  TELEGRAM_CHAT_ID looks wrong. Message your bot, then run `npm run doctor` again.");
    }
    failures++;
  } catch (err) {
    bad(`Telegram: ${err instanceof Error ? err.message : String(err)}`);
    failures++;
  }
}

async function main(): Promise<void> {
  console.log("\nChecking configuration...\n");

  required("UPSTASH_REDIS_REST_URL");
  required("UPSTASH_REDIS_REST_TOKEN");
  required("TELEGRAM_BOT_TOKEN");
  required("TELEGRAM_CHAT_ID");
  required("ADMIN_PASSWORD");
  required("CRON_SECRET");

  if (process.env.OPENAI_API_KEY) ok("OPENAI_API_KEY is set (ambiguous titles will be classified)");
  else warn("OPENAI_API_KEY is not set — optional, but the tech filter will be a bit narrower");

  console.log("");
  await checkRedis();
  await checkTelegram();

  console.log(
    failures === 0
      ? "\n\x1b[32mAll good.\x1b[0m Next: npm run seed, then npm run dev\n"
      : `\n\x1b[31m${failures} problem(s) above.\x1b[0m Fix them in .env.local and run this again.\n`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

void main();
