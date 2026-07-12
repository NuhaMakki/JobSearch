/**
 * Read one source through the real pipeline and print what came back.
 * Sends nothing, marks nothing as seen.
 *
 *   npm run probe -- https://jobs.salla.com/
 *   npm run probe                              # the four default sources
 *
 * The LLM tie-break only runs if OPENAI_API_KEY is set; without it, ambiguous
 * titles are simply reported as such.
 */
import "./env";
import { checkSource } from "../src/lib/checkSource";
import { ADAPTER_LABELS } from "../src/lib/adapters";
import { DEFAULT_SETTINGS } from "../src/lib/store/sources";
import { contentKey } from "../src/lib/store/seen";
import type { Source } from "../src/lib/types";

const DEFAULTS = [
  "https://apply.workable.com/ananinja/",
  "https://jobs.salla.com/",
  "https://spiders.works/portal",
  "https://jobs.workable.com/search?location=Jeddah%2C+Saudi+Arabia&day_range=30",
];

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;

async function probe(url: string, seenAcrossSources: Set<string>): Promise<boolean> {
  const source: Source = {
    id: `probe-${new URL(url).hostname}`,
    name: url,
    url,
    type: "auto",
    enabled: true,
    addedAt: new Date().toISOString(),
  };

  console.log(`\n${bold(url)}`);

  const started = Date.now();
  const { status, jobs, matches } = await checkSource(source, DEFAULT_SETTINGS);
  const ms = Date.now() - started;

  if (status.kind !== "ok") {
    const colour =
      status.kind === "unreachable" ? 31 : status.kind === "unreadable" ? 33 : 35;
    console.log(`  \x1b[${colour}m${status.kind.toUpperCase()}\x1b[0m  ${"message" in status ? status.message : ""}`);
    return false;
  }

  console.log(
    `  \x1b[32mOK\x1b[0m  ${ADAPTER_LABELS[status.adapter]} · ${jobs.length} jobs · ${matches.length} match · ${ms}ms`,
  );

  for (const match of matches) {
    const { job } = match;
    const where = job.remote ? "Remote" : (match.locationNote ?? job.city ?? "—");
    const flag = match.location === "secondary" ? " \x1b[33m[secondary]\x1b[0m" : "";

    // Would another source already have told us about this exact role?
    const key = contentKey(job);
    const repeat = seenAcrossSources.has(key) ? dim(" (already seen via another source)") : "";
    seenAcrossSources.add(key);

    console.log(`      \x1b[32m>\x1b[0m ${job.title}  ${dim(`[${job.company} — ${where}]`)}${flag}${repeat}`);
  }

  return true;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const urls = args.length > 0 ? args : DEFAULTS;

  if (!process.env.OPENAI_API_KEY) {
    console.log(dim("OPENAI_API_KEY is not set — ambiguous titles are being skipped, not classified."));
  }

  const seenAcrossSources = new Set<string>();
  const results: boolean[] = [];
  for (const url of urls) results.push(await probe(url, seenAcrossSources));

  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} sources readable · ${seenAcrossSources.size} distinct roles\n`);
  process.exit(ok === results.length ? 0 : 1);
}

void main();
