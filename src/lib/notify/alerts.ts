import { sendMessage, isConfigured } from "./telegram";
import { getStatus, saveStatus, isFailure } from "../store/sources";
import type { Source, SourceStatus, StatusRecord } from "../types";

/**
 * Turns a source's latest status into an alert — but only when the alert is worth
 * sending.
 *
 * A source that has been dead for a week should not produce 168 identical
 * messages, so we speak up on the first failure, then stay quiet and repeat only
 * every 6th consecutive failure. Recovery is always announced.
 */

const REPEAT_EVERY = 6;

const describe = (source: Source, status: SourceStatus): string | null => {
  switch (status.kind) {
    case "unreachable":
      return `🔴 <b>${source.name}</b> — could not reach the page.\n${status.message}`;
    case "unreadable":
      return `🟠 <b>${source.name}</b> — reached the page but couldn't read any jobs.\n${status.message}`;
    case "unsupported":
      return `🟣 <b>${source.name}</b> — don't know how to read this site.\n${status.message}`;
    case "unverified":
    case "ok":
      return null;
  }
};

/**
 * Persist the new status and alert if the source just broke, is still broken and
 * due for a reminder, or has just come back.
 */
export async function recordAndAlert(source: Source, status: SourceStatus): Promise<void> {
  const previous = await getStatus(source.id);
  const wasFailing = previous ? isFailure(previous.status) : false;
  const nowFailing = isFailure(status);

  const consecutiveFailures = nowFailing ? (previous?.consecutiveFailures ?? 0) + 1 : 0;
  const record: StatusRecord = { status, consecutiveFailures };
  await saveStatus(source.id, record);

  if (!isConfigured()) return;

  try {
    if (nowFailing) {
      const isFirstFailure = consecutiveFailures === 1;
      const isReminderDue = consecutiveFailures % REPEAT_EVERY === 0;
      if (!isFirstFailure && !isReminderDue) return;

      const body = describe(source, status);
      if (!body) return;

      const suffix = isFirstFailure
        ? ""
        : `\n\n<i>Still failing after ${consecutiveFailures} checks.</i>`;
      await sendMessage(body + suffix);
      return;
    }

    if (wasFailing && status.kind === "ok") {
      await sendMessage(`🟢 <b>${source.name}</b> is back — ${status.jobCount} job(s) found.`);
    }
  } catch (err) {
    // An alert we couldn't deliver must never take down the run that produced it.
    console.error(`Could not send alert for "${source.name}":`, err);
  }
}
