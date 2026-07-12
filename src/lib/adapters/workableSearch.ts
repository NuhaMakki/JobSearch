import { fetchJson, UnreadableError } from "../http";
import type { Job } from "../types";

/**
 * Workable's cross-company job search (jobs.workable.com/search?...).
 *
 * Pagination is cursor-based and undocumented: `page` and `offset` are silently
 * ignored (they return page 1 forever) and `limit` returns HTTP 400. The only
 * parameter that works is `pageToken`, fed from the previous response's
 * `nextPageToken`.
 */

type WorkableSearch = {
  totalSize?: number;
  nextPageToken?: string | null;
  jobs?: Array<{
    id?: string;
    title?: string;
    company?: { title?: string };
    location?: { city?: string; country?: string };
    workplace?: string;
    employmentType?: string;
    department?: string;
    url?: string;
    created?: string;
    updated?: string;
  }>;
};

const MAX_PAGES = 25;

/** Turn the human search URL into the API URL, carrying the user's filters across. */
export function apiUrl(pageUrl: string): string {
  const src = new URL(pageUrl);
  const api = new URL("https://jobs.workable.com/api/v1/jobs");
  for (const [k, v] of src.searchParams) {
    // UI-only param: which card is expanded. Irrelevant to the query.
    if (k === "selectedJobId") continue;
    api.searchParams.set(k, v);
  }
  return api.toString();
}

export async function fetchWorkableSearch(sourceId: string, pageUrl: string): Promise<Job[]> {
  const base = apiUrl(pageUrl);
  const jobs: Job[] = [];
  const seenIds = new Set<string>();
  const seenTokens = new Set<string>();

  let token: string | null | undefined;

  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(base);
    if (token) url.searchParams.set("pageToken", token);

    const data = await fetchJson<WorkableSearch>(url.toString());
    if (!data || !Array.isArray(data.jobs)) {
      throw new UnreadableError("Workable search returned no jobs array");
    }

    for (const j of data.jobs) {
      const id = j.id?.trim();
      const title = j.title?.trim();
      if (!id || !title || seenIds.has(id)) continue;
      seenIds.add(id);

      jobs.push({
        sourceId,
        externalId: id,
        title,
        company: j.company?.title?.trim() || "Unknown",
        city: j.location?.city?.trim() || undefined,
        country: j.location?.country?.trim() || undefined,
        remote: j.workplace === "remote",
        url: j.url || `https://jobs.workable.com/view/${id}`,
        department: j.department?.trim() || undefined,
        employmentType: j.employmentType?.trim() || undefined,
        postedAt: j.created || j.updated || undefined,
      });
    }

    token = data.nextPageToken;
    // Stop on: no more pages, an empty page, or a token that repeats (guards
    // against the API handing us a cursor that never advances).
    if (!token || data.jobs.length === 0 || seenTokens.has(token)) break;
    seenTokens.add(token);
  }

  return jobs;
}
