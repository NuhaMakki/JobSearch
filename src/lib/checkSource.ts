import { readSource } from "./adapters";
import { UnreachableError, UnreadableError, UnsupportedError } from "./http";
import { classifyTech } from "./filter/tech";
import { classifyLocation } from "./filter/location";
import { resolveAmbiguous } from "./filter/llm";
import { contentKey } from "./store/seen";
import type { CheckResult, Job, MatchedJob, Settings, Source, SourceStatus } from "./types";

/**
 * Read one source and work out which of its jobs matter.
 *
 * Both the hourly cron and the "add a link" validator call this, so what you see
 * when you paste a URL is exactly what will happen on the hour — the validator
 * cannot pass while the real run fails.
 */
export async function checkSource(source: Source, settings: Settings): Promise<CheckResult> {
  const checkedAt = new Date().toISOString();

  let adapter;
  let jobs: Job[];

  try {
    ({ adapter, jobs } = await readSource(source));
  } catch (err) {
    return { status: toFailure(err, checkedAt), jobs: [], matches: [] };
  }

  // Reached the page fine, but there was nothing in it we could read. That is a
  // different problem from being blocked, and it gets its own status.
  if (jobs.length === 0) {
    return {
      status: {
        kind: "unreadable",
        adapter,
        message: "Reached the page but found no job postings — the format may have changed",
        checkedAt,
      },
      jobs: [],
      matches: [],
    };
  }

  const matches = await selectMatches(jobs, settings);

  return {
    status: { kind: "ok", adapter, jobCount: jobs.length, matchCount: matches.length, checkedAt },
    jobs,
    matches,
  };
}

/** Tech filter, then location filter, then collapse repeats of the same role. */
async function selectMatches(jobs: Job[], settings: Settings): Promise<MatchedJob[]> {
  const tech: Job[] = [];
  const ambiguous: Job[] = [];

  for (const job of jobs) {
    const verdict = classifyTech(job, settings);
    if (verdict === "match") tech.push(job);
    else if (verdict === "ambiguous") ambiguous.push(job);
  }

  tech.push(...(await resolveAmbiguous(ambiguous)));

  const matches = tech.flatMap((job): MatchedJob[] => {
    const { verdict, note } = classifyLocation(job, settings);
    if (verdict === "drop") return [];
    return [{ job, location: verdict, locationNote: note }];
  });

  return collapseDuplicates(matches);
}

/**
 * One posting can come back several times from a single source — Workable's
 * search lists a job once per city, each with its own uuid. Keep one entry per
 * role, preferring the best-located copy so a job that shows up as both "Riyadh"
 * and "Jeddah" is remembered as the Jeddah one.
 */
function collapseDuplicates(matches: MatchedJob[]): MatchedJob[] {
  const best = new Map<string, MatchedJob>();

  for (const match of matches) {
    const key = contentKey(match.job);
    const incumbent = best.get(key);

    if (!incumbent || (incumbent.location === "secondary" && match.location === "primary")) {
      best.set(key, match);
    }
  }

  return [...best.values()];
}

function toFailure(err: unknown, checkedAt: string): SourceStatus {
  if (err instanceof UnreachableError) {
    return {
      kind: "unreachable",
      httpStatus: err.httpStatus,
      message: `Could not reach the page — ${err.message}`,
      checkedAt,
    };
  }
  if (err instanceof UnsupportedError) {
    return { kind: "unsupported", message: err.message, checkedAt };
  }
  if (err instanceof UnreadableError) {
    return {
      kind: "unreadable",
      adapter: "generic",
      message: `Reached the page but could not read it — ${err.message}`,
      checkedAt,
    };
  }
  return {
    kind: "unreachable",
    message: err instanceof Error ? err.message : String(err),
    checkedAt,
  };
}
