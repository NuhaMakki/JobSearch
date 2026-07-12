/**
 * Load the four starting sources into Redis.
 *
 *   npm run seed
 *
 * Safe to re-run: it skips links that are already there and never touches the
 * seen-history, so it will not cause anything to be re-announced.
 */
import "./env";
import { listSources, saveSource, saveStatus, makeSourceId } from "../src/lib/store/sources";
import type { Source } from "../src/lib/types";

const SEEDS: Array<{ name: string; url: string }> = [
  { name: "Ana Ninja", url: "https://apply.workable.com/ananinja/" },
  { name: "Salla", url: "https://jobs.salla.com/" },
  { name: "Spiders AI", url: "https://spiders.works/portal" },
  {
    name: "Workable — Jeddah",
    url: "https://jobs.workable.com/search?location=Jeddah%2C+Saudi+Arabia&day_range=30",
  },
];

async function main(): Promise<void> {
  const existing = await listSources();
  const ids = existing.map((s) => s.id);

  for (const seed of SEEDS) {
    if (existing.some((s) => s.url === seed.url)) {
      console.log(`· already present — ${seed.name}`);
      continue;
    }

    const source: Source = {
      id: makeSourceId(seed.name, ids),
      name: seed.name,
      url: seed.url,
      type: "auto",
      enabled: true,
      addedAt: new Date().toISOString(),
    };
    ids.push(source.id);

    await saveSource(source);
    await saveStatus(source.id, {
      status: { kind: "unverified", message: "Seeded — waiting for its first scan." },
      consecutiveFailures: 0,
    });

    console.log(`+ added ${seed.name}  (${source.id})`);
  }

  console.log("\nDone. Open the dashboard and press “Check now” to run the first scan.");
}

void main();
