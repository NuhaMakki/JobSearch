import { fetchText, UnsupportedError } from "../http";
import type { AdapterKind, Job, Source } from "../types";
import { fetchWorkableBoard } from "./workableBoard";
import { fetchWorkableSearch } from "./workableSearch";
import { fetchSpiders } from "./spiders";
import { fetchGeneric } from "./generic";

export const ADAPTER_LABELS: Record<AdapterKind, string> = {
  "workable-board": "Workable board",
  "workable-search": "Workable search",
  spiders: "Spiders portal",
  generic: "Generic reader",
};

/**
 * Work out how to read a source and read it, so the user only ever pastes the
 * normal human URL of a careers page — never an API endpoint.
 */
export async function readSource(source: Source): Promise<{ adapter: AdapterKind; jobs: Job[] }> {
  let url: URL;
  try {
    url = new URL(source.url);
  } catch {
    throw new UnsupportedError(`"${source.url}" is not a valid URL`);
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");

  // An explicitly pinned adapter wins over detection.
  if (source.type !== "auto") {
    return { adapter: source.type, jobs: await run(source.type, source, url, host) };
  }

  // apply.workable.com/<account>/
  if (host === "apply.workable.com") {
    const account = url.pathname.split("/").filter(Boolean)[0];
    if (account) {
      return { adapter: "workable-board", jobs: await fetchWorkableBoard(source.id, account) };
    }
  }

  // jobs.workable.com/search?...
  if (host === "jobs.workable.com" && url.pathname.startsWith("/search")) {
    return { adapter: "workable-search", jobs: await fetchWorkableSearch(source.id, source.url) };
  }

  if (host === "spiders.works") {
    return { adapter: "spiders", jobs: await fetchSpiders(source.id) };
  }

  // A careers page that embeds someone else's board. Salla's page, for example,
  // renders nothing itself but calls whr_embed(470206) — and that numeric id is a
  // valid Workable account handle.
  const embedded = await findEmbeddedWorkableAccount(source.url);
  if (embedded) {
    return { adapter: "workable-board", jobs: await fetchWorkableBoard(source.id, embedded) };
  }

  return { adapter: "generic", jobs: await fetchGeneric(source.id, source.url) };
}

async function run(kind: AdapterKind, source: Source, url: URL, host: string): Promise<Job[]> {
  switch (kind) {
    case "workable-board": {
      const account =
        (host === "apply.workable.com" ? url.pathname.split("/").filter(Boolean)[0] : null) ??
        (await findEmbeddedWorkableAccount(source.url));
      if (!account) {
        throw new UnsupportedError("Could not work out which Workable account this page uses");
      }
      return fetchWorkableBoard(source.id, account);
    }
    case "workable-search":
      return fetchWorkableSearch(source.id, source.url);
    case "spiders":
      return fetchSpiders(source.id);
    case "generic":
      return fetchGeneric(source.id, source.url);
  }
}

/** Returns a Workable account id/slug if the page embeds a Workable board. */
async function findEmbeddedWorkableAccount(pageUrl: string): Promise<string | null> {
  let html: string;
  try {
    html = await fetchText(pageUrl);
  } catch {
    return null; // Let the caller's own fetch report the real failure.
  }

  return (
    html.match(/whr_embed\s*\(\s*(\d+)/i)?.[1] ??
    html.match(/apply\.workable\.com\/([a-z0-9][a-z0-9-]*)\//i)?.[1] ??
    null
  );
}
