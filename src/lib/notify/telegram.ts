import { callTelegram } from "./telegramTransport";
import type { MatchedJob } from "../types";

/**
 * Telegram sender. Batches jobs into few messages, paces them, and respects
 * Telegram's own back-off when it rate-limits us.
 */

const JOBS_PER_MESSAGE = 8;
const PACE_MS = 1200;
const MAX_FIRST_SCAN = 60;

export function isConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Sends one message. Retries once on HTTP 429, honouring Telegram's retry_after. */
export async function sendMessage(html: string): Promise<void> {
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!chatId) throw new Error("TELEGRAM_CHAT_ID is not set");

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await callTelegram("sendMessage", {
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });

    if (res.status >= 200 && res.status < 300) return;

    if (res.status === 429) {
      const parsed = safeJson<{ parameters?: { retry_after?: number } }>(res.body);
      await sleep((parsed?.parameters?.retry_after ?? 3) * 1000);
      continue;
    }

    const detail = safeJson<{ description?: string }>(res.body)?.description ?? res.body.slice(0, 200);
    throw new Error(`Telegram responded ${res.status}: ${detail}`);
  }

  throw new Error("Telegram kept rate-limiting us");
}

function safeJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function renderJob(match: MatchedJob): string {
  const { job } = match;

  const place = match.locationNote ?? job.city ?? job.country ?? "—";
  const where = job.remote ? "🌍 Remote" : `📍 ${escapeHtml(place)}`;
  // Anything outside Jeddah/Makkah/remote still gets sent, but flagged so it can
  // be triaged at a glance rather than silently dropped.
  const flag = match.location === "secondary" ? " ⚠️" : "";

  const meta = [job.department, job.employmentType]
    .filter((v): v is string => Boolean(v))
    .map(escapeHtml)
    .join(" · ");

  return [
    `🆕 <b>${escapeHtml(job.title)}</b>${flag}`,
    `🏢 ${escapeHtml(job.company)} · ${where}`,
    meta ? `🗂 ${meta}` : null,
    `🔗 <a href="${encodeURI(job.url)}">Apply</a>`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Announce new jobs for one source.
 *
 * Returns only the jobs that were actually delivered. If Telegram fails partway,
 * the undelivered ones are left out, so the caller never marks them seen and they
 * are retried on the next run instead of being lost.
 */
export async function announceJobs(
  sourceName: string,
  matches: MatchedJob[],
  firstScan: boolean,
): Promise<MatchedJob[]> {
  if (matches.length === 0) return [];

  // A brand-new source hands over its whole backlog at once. Cap the flood.
  const capped = firstScan ? matches.slice(0, MAX_FIRST_SCAN) : matches;
  const overflow = firstScan ? matches.slice(MAX_FIRST_SCAN) : [];
  const delivered: MatchedJob[] = [];

  try {
    if (firstScan) {
      const extra =
        overflow.length > 0
          ? `\nShowing the first ${MAX_FIRST_SCAN}; the other ${overflow.length} are on the dashboard.`
          : "";
      await sendMessage(
        `📋 <b>First scan of ${escapeHtml(sourceName)}</b>\n${matches.length} matching job(s).${extra}`,
      );
      await sleep(PACE_MS);
    }

    for (let i = 0; i < capped.length; i += JOBS_PER_MESSAGE) {
      const batch = capped.slice(i, i + JOBS_PER_MESSAGE);
      await sendMessage(batch.map(renderJob).join("\n\n"));
      delivered.push(...batch);
      if (i + JOBS_PER_MESSAGE < capped.length) await sleep(PACE_MS);
    }
  } catch (err) {
    console.error(`Telegram delivery for "${sourceName}" stopped early:`, err);
    return delivered; // Undelivered jobs stay unseen and come back next run.
  }

  // The overflow was deliberately never sent, but it must still be marked seen —
  // otherwise every future run would rediscover it as "new".
  return [...delivered, ...overflow];
}
