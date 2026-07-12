import { fetchJson, UnreadableError } from "../http";
import type { Job } from "../types";

/**
 * Company boards hosted by Workable. Covers both a direct
 * apply.workable.com/<account>/ link and any site that embeds the Workable
 * widget (Salla's careers page calls whr_embed(470206), and the numeric id works
 * as an account handle here just like the slug does).
 */

type WorkableWidget = {
  name?: string;
  jobs?: Array<{
    title?: string;
    shortcode?: string;
    employment_type?: string;
    telecommuting?: boolean;
    department?: string;
    url?: string;
    shortlink?: string;
    published_on?: string;
    created_at?: string;
    country?: string;
    city?: string;
  }>;
};

export function apiUrl(account: string): string {
  return `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(account)}`;
}

export async function fetchWorkableBoard(sourceId: string, account: string): Promise<Job[]> {
  const data = await fetchJson<WorkableWidget>(apiUrl(account));

  if (!data || !Array.isArray(data.jobs)) {
    throw new UnreadableError("Workable board returned no jobs array");
  }

  const company = data.name?.trim() || account;

  // This API emits one row per (posting x city): a job open in four cities comes
  // back four times under the same shortcode. Collapse on the shortcode and keep
  // every city, so the posting is announced once and still gets credit for each
  // location it is open in.
  const byShortcode = new Map<string, Job>();

  for (const j of data.jobs) {
    const title = j.title?.trim();
    const externalId = j.shortcode?.trim();
    if (!title || !externalId) continue;

    const city = j.city?.trim() || undefined;
    const country = j.country?.trim() || undefined;

    const existing = byShortcode.get(externalId);
    if (existing) {
      const known = existing.locations ?? [];
      if (!known.some((l) => l.city === city && l.country === country)) {
        known.push({ city, country });
        existing.locations = known;
      }
      // A posting counts as remote if any of its rows says so.
      existing.remote ||= j.telecommuting === true;
      continue;
    }

    byShortcode.set(externalId, {
      sourceId,
      externalId,
      title,
      company,
      city,
      country,
      locations: [{ city, country }],
      remote: j.telecommuting === true,
      url: j.shortlink || j.url || `https://apply.workable.com/j/${externalId}`,
      department: j.department?.trim() || undefined,
      employmentType: j.employment_type?.trim() || undefined,
      postedAt: j.published_on || j.created_at || undefined,
    });
  }

  return [...byShortcode.values()];
}
