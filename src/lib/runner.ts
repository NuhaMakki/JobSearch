import { checkSource } from "./checkSource";
import { recordAndAlert } from "./notify/alerts";
import { announceJobs, isConfigured } from "./notify/telegram";
import { filterUnseen, markSeen, isFirstScan, recordFound } from "./store/seen";
import { getSettings, listSources } from "./store/sources";
import type { Source } from "./types";

const CONCURRENCY = 5;

export type SourceOutcome = {
  id: string;
  name: string;
  status: string;
  message?: string;
  jobCount: number;
  matchCount: number;
  newCount: number;
  announced: number;
};

export type RunSummary = {
  ranAt: string;
  dryRun: boolean;
  sources: SourceOutcome[];
  totalNew: number;
  /** New jobs that Telegram would not accept. They stay unseen and are retried. */
  totalUndelivered: number;
};

/**
 * One pass over every enabled source.
 *
 * Sources are independent: one that is down or has changed format is reported and
 * skipped, and never blocks the others.
 */
export async function runCheck(options: { dryRun?: boolean; only?: Source[] } = {}): Promise<RunSummary> {
  const dryRun = options.dryRun ?? false;
  const settings = await getSettings();
  const sources = (options.only ?? (await listSources())).filter((s) => s.enabled);

  const outcomes: SourceOutcome[] = [];

  for (let i = 0; i < sources.length; i += CONCURRENCY) {
    const slice = sources.slice(i, i + CONCURRENCY);
    const settled = await Promise.allSettled(
      slice.map((source) => runOne(source, settings, dryRun)),
    );

    settled.forEach((result, j) => {
      if (result.status === "fulfilled") {
        outcomes.push(result.value);
      } else {
        const source = slice[j];
        console.error(`Source "${source.name}" threw:`, result.reason);
        outcomes.push({
          id: source.id,
          name: source.name,
          status: "error",
          message: String(result.reason),
          jobCount: 0,
          matchCount: 0,
          newCount: 0,
          announced: 0,
        });
      }
    });
  }

  return {
    ranAt: new Date().toISOString(),
    dryRun,
    sources: outcomes,
    totalNew: outcomes.reduce((sum, o) => sum + o.newCount, 0),
    totalUndelivered: outcomes.reduce((sum, o) => sum + (o.newCount - o.announced), 0),
  };
}

async function runOne(
  source: Source,
  settings: Awaited<ReturnType<typeof getSettings>>,
  dryRun: boolean,
): Promise<SourceOutcome> {
  const result = await checkSource(source, settings);

  const base = {
    id: source.id,
    name: source.name,
    status: result.status.kind,
    jobCount: result.jobs.length,
    matchCount: result.matches.length,
  };

  if (result.status.kind !== "ok") {
    if (!dryRun) await recordAndAlert(source, result.status);
    return {
      ...base,
      message: "message" in result.status ? result.status.message : undefined,
      newCount: 0,
      announced: 0,
    };
  }

  if (dryRun) {
    const preview = await filterUnseen(source.id, result.matches);
    return { ...base, newCount: preview.length, announced: 0 };
  }

  await recordAndAlert(source, result.status);

  // Everything that matched goes on the dashboard straight away, whether or not it
  // can be delivered. A notification that fails must never mean a job you can't
  // see anywhere.
  await recordFound(result.matches);

  // A source with no seen-history announces everything it currently lists. That is
  // what makes a newly added link report its whole backlog rather than only
  // postings created after it was added.
  const firstScan = await isFirstScan(source.id);
  const unseen = await filterUnseen(source.id, result.matches);

  if (unseen.length === 0) {
    return { ...base, newCount: 0, announced: 0 };
  }

  if (!isConfigured()) {
    return {
      ...base,
      newCount: unseen.length,
      announced: 0,
      message: "Telegram is not configured, so nothing was sent.",
    };
  }

  const delivered = await announceJobs(source.name, unseen, firstScan);

  // Mark seen only what actually went out, so a Telegram failure means a retry
  // next run rather than a job that is never mentioned again.
  await markSeen(source.id, delivered);

  const undelivered = unseen.length - delivered.length;

  return {
    ...base,
    newCount: unseen.length,
    announced: delivered.length,
    message:
      undelivered > 0
        ? `Could not send ${undelivered} job(s) to Telegram — they stay unseen and will be retried.`
        : undefined,
  };
}
