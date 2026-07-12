import { createHash } from "node:crypto";
import { redis, keys } from "./redis";
import type { Job, MatchedJob } from "../types";

/**
 * Stable identity for a posting. Uses the source's own id where one exists, so a
 * job that is edited (title tweak, description change) is still recognised as the
 * same job and never re-announced.
 */
export function fingerprint(job: Job): string {
  const basis = job.externalId
    ? `${job.sourceId}|${job.externalId}`
    : `${job.sourceId}|${job.title}|${job.company}|${job.city ?? ""}|${job.url}`;
  return createHash("sha256").update(basis).digest("hex").slice(0, 32);
}

/**
 * Identity of the *role itself*, independent of which board it came from.
 *
 * Boards give the same posting different ids in different places: Workable's
 * search indexes one job once per city, with a separate uuid and URL each time,
 * and a job on Salla's own board turns up again in Workable's search. Ids alone
 * therefore can't spot a repeat — company + title can.
 */
export function contentKey(job: Job): string {
  const norm = (s: string): string =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  return createHash("sha256")
    .update(`${norm(job.company)}|${norm(job.title)}`)
    .digest("hex")
    .slice(0, 32);
}

/**
 * Jobs we have never announced — checked against both this source's history and
 * the cross-source history, so a role already seen via another board stays quiet.
 */
export async function filterUnseen(sourceId: string, jobs: MatchedJob[]): Promise<MatchedJob[]> {
  if (jobs.length === 0) return [];

  const r = redis();
  const [bySource, byContent] = await Promise.all([
    r.smismember(keys.seen(sourceId), jobs.map((m) => fingerprint(m.job))),
    r.smismember(keys.seenGlobal, jobs.map((m) => contentKey(m.job))),
  ]);

  return jobs.filter((_, i) => bySource[i] === 0 && byContent[i] === 0);
}

/**
 * Mark jobs as announced, in both the per-source and the cross-source history.
 *
 * Called only AFTER a successful notification, so a Telegram failure leaves them
 * unseen and they are retried on the next run rather than being silently lost.
 */
export async function markSeen(sourceId: string, jobs: MatchedJob[]): Promise<void> {
  if (jobs.length === 0) return;

  const r = redis();
  const [fp, ...fps] = jobs.map((m) => fingerprint(m.job));
  const [ck, ...cks] = jobs.map((m) => contentKey(m.job));

  await Promise.all([
    r.sadd(keys.seen(sourceId), fp, ...fps),
    r.sadd(keys.seenGlobal, ck, ...cks),
  ]);
}

/** True when this source has never been scanned — its first run announces everything. */
export async function isFirstScan(sourceId: string): Promise<boolean> {
  return (await redis().scard(keys.seen(sourceId))) === 0;
}

export type RecentJob = MatchedJob & { firstSeenAt: string };

/**
 * Record everything a scan matched, for the dashboard.
 *
 * This is deliberately separate from "announced": if Telegram is unreachable, the
 * jobs must still be visible somewhere, otherwise a failed notification means a
 * job you can never see. Written with NX so the score keeps the moment the job was
 * *first* found and re-scans can't create duplicates.
 */
export async function recordFound(matches: MatchedJob[]): Promise<void> {
  if (matches.length === 0) return;

  const now = Date.now();
  const entries = matches.map((m) => ({
    score: now,
    // No timestamp inside the member: it has to be byte-identical across runs for
    // NX to recognise the job as already present.
    member: JSON.stringify({
      job: m.job,
      location: m.location,
      locationNote: m.locationNote,
    }),
  }));

  const r = redis();
  const [first, ...rest] = entries;
  await r.zadd(keys.recentJobs, { nx: true }, first, ...rest);
  // Keep the dashboard list bounded.
  await r.zremrangebyrank(keys.recentJobs, 0, -501);
}

export async function listRecent(limit = 100): Promise<RecentJob[]> {
  const raw = await redis().zrange<Array<string | MatchedJob | number>>(
    keys.recentJobs,
    -limit,
    -1,
    { withScores: true },
  );

  const out: RecentJob[] = [];
  for (let i = 0; i < raw.length; i += 2) {
    const member = raw[i];
    const score = Number(raw[i + 1]);
    const match = (typeof member === "string" ? JSON.parse(member) : member) as MatchedJob;
    out.push({ ...match, firstSeenAt: new Date(score).toISOString() });
  }

  return out.reverse();
}
