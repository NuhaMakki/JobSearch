import { fetchText, UnsupportedError } from "../http";
import type { AdapterKind, Job, Source } from "../types";
import { fetchWorkableBoard } from "./workableBoard";
import { fetchWorkableSearch } from "./workableSearch";
import { fetchSpiders } from "./spiders";
import { fetchElevatus, companyUuidFrom, looksLikeElevatus } from "./elevatus";
import { fetchOracle, isOracleCareers } from "./oracle";
import { fetchGeneric } from "./generic";

export const ADAPTER_LABELS: Record<AdapterKind, string> = {
  "workable-board": "Workable board",
  "workable-search": "Workable search",
  spiders: "Spiders portal",
  elevatus: "Elevatus portal",
  oracle: "Oracle Recruiting",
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

  // --- Hosts we can recognise without downloading anything ---

  if (host === "apply.workable.com") {
    const account = url.pathname.split("/").filter(Boolean)[0];
    if (account) {
      return { adapter: "workable-board", jobs: await fetchWorkableBoard(source.id, account) };
    }
  }

  if (host === "jobs.workable.com" && url.pathname.startsWith("/search")) {
    return { adapter: "workable-search", jobs: await fetchWorkableSearch(source.id, source.url) };
  }

  if (host === "spiders.works") {
    return { adapter: "spiders", jobs: await fetchSpiders(source.id) };
  }

  // Oracle Recruiting Cloud career sites. The site code lives in the URL, so this
  // needs no page download. Oracle never names the employer in its payload, so the
  // source's own name is used as the company.
  if (isOracleCareers(url)) {
    return { adapter: "oracle", jobs: await fetchOracle(source.id, source.url, source.name) };
  }

  // --- Otherwise, read the page once and work out what powers it ---

  const html = await fetchText(source.url);

  // A careers page that embeds someone else's board. Salla's page renders nothing
  // itself but calls whr_embed(470206), and that numeric id works as a Workable
  // account handle.
  const workableAccount = embeddedWorkableAccount(html);
  if (workableAccount) {
    return { adapter: "workable-board", jobs: await fetchWorkableBoard(source.id, workableAccount) };
  }

  // Elevatus-powered portals (e.g. careers.fakeeh.care) hide the tenant id in
  // their __NEXT_DATA__ and serve the jobs from a separate API.
  if (looksLikeElevatus(html)) {
    const uuid = companyUuidFrom(html);
    if (uuid) {
      return { adapter: "elevatus", jobs: await fetchElevatus(source.id, source.url, uuid) };
    }
  }

  return { adapter: "generic", jobs: await fetchGeneric(source.id, source.url) };
}

async function run(kind: AdapterKind, source: Source, url: URL, host: string): Promise<Job[]> {
  switch (kind) {
    case "workable-board": {
      const account =
        (host === "apply.workable.com" ? url.pathname.split("/").filter(Boolean)[0] : null) ??
        embeddedWorkableAccount(await fetchText(source.url));
      if (!account) {
        throw new UnsupportedError("Could not work out which Workable account this page uses");
      }
      return fetchWorkableBoard(source.id, account);
    }
    case "workable-search":
      return fetchWorkableSearch(source.id, source.url);
    case "spiders":
      return fetchSpiders(source.id);
    case "elevatus": {
      const uuid = companyUuidFrom(await fetchText(source.url));
      if (!uuid) throw new UnsupportedError("Could not find an Elevatus company id on this page");
      return fetchElevatus(source.id, source.url, uuid);
    }
    case "oracle":
      return fetchOracle(source.id, source.url, source.name);
    case "generic":
      return fetchGeneric(source.id, source.url);
  }
}

/** A Workable account id/slug, if the page embeds a Workable board. */
function embeddedWorkableAccount(html: string): string | null {
  return (
    html.match(/whr_embed\s*\(\s*(\d+)/i)?.[1] ??
    html.match(/apply\.workable\.com\/([a-z0-9][a-z0-9-]*)\//i)?.[1] ??
    null
  );
}
