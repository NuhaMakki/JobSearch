import { Redis } from "@upstash/redis";

let client: Redis | null = null;

/**
 * Upstash REST client. Created lazily so that `next build` and the probe script
 * don't blow up when Redis credentials aren't present.
 */
export function redis(): Redis {
  if (client) return client;

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    throw new Error(
      "Missing UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN. Copy .env.example to .env.local and fill them in.",
    );
  }

  client = new Redis({ url, token });
  return client;
}

export const keys = {
  sources: "sources",
  status: (id: string) => `src:${id}:status`,
  seen: (id: string) => `seen:${id}`,
  /** Cross-source memory, so one job announced by two boards is announced once. */
  seenGlobal: "seen:global",
  recentJobs: "jobs:recent",
  titleVerdict: (hash: string) => `title-verdict:${hash}`,
  settings: "settings:keywords",
  pageHash: (id: string) => `src:${id}:pagehash`,
};
