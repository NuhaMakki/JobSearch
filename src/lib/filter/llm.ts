import { createHash } from "node:crypto";
import OpenAI from "openai";
import { redis, keys } from "../store/redis";
import type { Job } from "../types";

/**
 * Tie-breaker for postings the keyword rules can't call ("Activities Coordinator",
 * Arabic-only titles, "Sales Engineer"-style collisions).
 *
 * Two things keep this from costing anything real: verdicts are cached in Redis
 * forever against a hash of the title, so any given title is paid for at most
 * once; and the whole batch goes out in one request rather than one per job.
 */

const MODEL = process.env.OPENAI_MODEL || "gpt-5.4-nano";
const BATCH_SIZE = 40;

const cacheKey = (job: Job): string =>
  createHash("sha256")
    .update(`${job.title}|${job.department ?? ""}`.toLowerCase())
    .digest("hex")
    .slice(0, 24);

/**
 * Decide which of these ambiguous jobs are tech roles.
 * Returns the subset that are. Without an API key, none are — the keyword lists
 * are the whole filter, which is safe but slightly narrower.
 */
export async function resolveAmbiguous(jobs: Job[]): Promise<Job[]> {
  if (jobs.length === 0) return [];

  const verdicts = new Map<string, boolean>();
  const unknown: Job[] = [];

  // 1. Anything we have already judged.
  const cached = await readCache(jobs.map(cacheKey));
  jobs.forEach((job, i) => {
    const hit = cached[i];
    if (typeof hit === "boolean") verdicts.set(cacheKey(job), hit);
    else unknown.push(job);
  });

  // 2. Ask the model about the rest, if we can.
  const apiKey = process.env.OPENAI_API_KEY;
  if (unknown.length > 0 && apiKey) {
    const client = new OpenAI({ apiKey });

    for (let i = 0; i < unknown.length; i += BATCH_SIZE) {
      const batch = unknown.slice(i, i + BATCH_SIZE);
      try {
        const decided = await classifyBatch(client, batch);
        for (const [job, isTech] of decided) {
          verdicts.set(cacheKey(job), isTech);
          await writeCache(cacheKey(job), isTech);
        }
      } catch {
        // A model hiccup must not sink the whole run: fall back to "not tech" for
        // this batch and leave it uncached so it is retried next time.
        for (const job of batch) verdicts.set(cacheKey(job), false);
      }
    }
  }

  return jobs.filter((job) => verdicts.get(cacheKey(job)) === true);
}

async function classifyBatch(client: OpenAI, batch: Job[]): Promise<Array<[Job, boolean]>> {
  const listing = batch
    .map((j, i) => `${i}. ${j.title}${j.department ? ` (dept: ${j.department})` : ""}`)
    .join("\n");

  const completion = await client.chat.completions.create({
    model: MODEL,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You label job titles. A title is tech if the role is software engineering, " +
          "web/mobile/full-stack development, data, analytics, AI/ML, DevOps/SRE/cloud/infrastructure, " +
          "QA/test automation, or a technical architecture role. Titles may be in English or Arabic. " +
          "Sales, marketing, finance, HR, logistics, support and non-technical design are NOT tech. " +
          'Reply with JSON: {"results":[{"i":<number>,"tech":<boolean>}]} covering every numbered title.',
      },
      { role: "user", content: listing },
    ],
  });

  const raw = completion.choices[0]?.message?.content;
  if (!raw) throw new Error("empty response");

  const parsed = JSON.parse(raw) as { results?: Array<{ i?: number; tech?: boolean }> };

  const out: Array<[Job, boolean]> = batch.map((job) => [job, false]);
  for (const r of parsed.results ?? []) {
    if (typeof r.i === "number" && r.i >= 0 && r.i < batch.length) {
      out[r.i] = [batch[r.i], r.tech === true];
    }
  }
  return out;
}

async function readCache(hashes: string[]): Promise<Array<boolean | null>> {
  try {
    return await redis().mget<Array<boolean | null>>(...hashes.map(keys.titleVerdict));
  } catch {
    return hashes.map(() => null); // No Redis (probe script) — just ask the model.
  }
}

async function writeCache(hash: string, isTech: boolean): Promise<void> {
  try {
    await redis().set(keys.titleVerdict(hash), isTech);
  } catch {
    /* best effort */
  }
}
