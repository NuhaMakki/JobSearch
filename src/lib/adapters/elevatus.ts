import { fetchJson, fetchText, UnreadableError } from "../http";
import type { Job } from "../types";

/**
 * Careers portals built on Elevatus (careers.fakeeh.care and friends).
 *
 * The portal itself is a client-rendered Next.js app that ships no jobs in its
 * HTML — but its __NEXT_DATA__ carries the tenant's company uuid, and the jobs
 * come from Elevatus's core API, which needs that uuid in an `Accept-Company`
 * header (without it the API answers 406).
 */

const API_BASE = "https://dammam-core-api.elevatus.io/api/v1/jobs";
const PAGE_SIZE_GUARD = 20; // pages, not jobs — a runaway loop guard

export type ElevatusJob = {
  uuid?: string;
  title?: string;
  uri?: string;
  url?: string;
  /** Arrays, not strings: a posting can carry several, e.g. ["Nursing"]. */
  job_type?: string[] | string | null;
  category?: string[] | string | null;
  posted_at?: string;
  location?: ElevatusLocation;
};

/** Elevatus returns these as arrays. Flatten to a display string. */
function textOf(value: string[] | string | null | undefined): string | undefined {
  const parts = (Array.isArray(value) ? value : [value])
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim())
    .filter((v) => v.toLowerCase() !== "no category");

  return parts.length > 0 ? parts.join(", ") : undefined;
}

type ElevatusResponse = {
  results?: {
    total?: number;
    page?: number;
    jobs?: ElevatusJob[];
  };
};

/** Pull the tenant's company uuid out of the portal page. */
export async function findCompanyUuid(pageUrl: string): Promise<string | null> {
  const html = await fetchText(pageUrl);
  return companyUuidFrom(html);
}

export function companyUuidFrom(html: string): string | null {
  return (
    html.match(/"company_uuid"\s*:\s*\{\s*"id"\s*:\s*"([0-9a-f-]{36})"/i)?.[1] ??
    null
  );
}

export function looksLikeElevatus(html: string): boolean {
  return /elevatus/i.test(html) && companyUuidFrom(html) !== null;
}

export async function fetchElevatus(
  sourceId: string,
  pageUrl: string,
  companyUuid: string,
): Promise<Job[]> {
  const headers = {
    "Accept-Company": companyUuid,
    "Accept-Language": "en",
  };

  const company = new URL(pageUrl).hostname.replace(/^(careers|www)\./, "");
  const jobs: Job[] = [];
  const seen = new Set<string>();

  // The `page` query parameter is 0-based even though the response reports pages
  // 1-based. Starting at 1 silently skips the first 30 jobs.
  for (let page = 0; page < PAGE_SIZE_GUARD; page++) {
    const data = await fetchJson<ElevatusResponse>(`${API_BASE}?page=${page}`, headers);

    const batch = data.results?.jobs;
    if (!Array.isArray(batch)) {
      throw new UnreadableError("Elevatus API returned no jobs array");
    }
    if (batch.length === 0) break;

    for (const j of batch) {
      const job = toJob(sourceId, pageUrl, company, j);
      if (!job || seen.has(job.externalId)) continue;
      seen.add(job.externalId);
      jobs.push(job);
    }
  }

  return jobs;
}

/** Map one raw Elevatus posting. Exported so it can be tested against real payloads. */
export function toJob(
  sourceId: string,
  pageUrl: string,
  company: string,
  j: ElevatusJob,
): Job | null {
  const uuid = j.uuid?.trim();
  const title = j.title?.trim();
  if (!uuid || !title) return null;

  return {
    sourceId,
    externalId: uuid,
    title,
    company,
    ...describeLocation(j.location),
    remote: false,
    url: j.url || (j.uri ? `${pageUrl.replace(/\/$/, "")}/${j.uri}` : pageUrl),
    department: textOf(j.category),
    employmentType: textOf(j.job_type),
    postedAt: j.posted_at || undefined,
  };
}

/**
 * Elevatus splits the place across two fields and they disagree.
 *
 * `location.name.en` is the real one ("Jeddah", "Makkah", "DSFMC Nuzha - Jeddah"),
 * while `location.city` sometimes holds a *district* instead — "Al Yasmin", which
 * is in Riyadh. Trusting `city` alone would file Riyadh jobs as though they were
 * somewhere else entirely, so keep both and let the location filter decide on the
 * best of them.
 */
type ElevatusLocation = {
  name?: { en?: string; ar?: string };
  city?: string | null;
  country?: string | null;
} | null | undefined;

function describeLocation(location: ElevatusLocation): Pick<Job, "city" | "country" | "locations"> {
  const country = location?.country?.trim() || undefined;
  const named = location?.name?.en?.trim() || undefined;
  const city = location?.city?.trim() || undefined;

  const places = [named, city].filter((v): v is string => Boolean(v));

  return {
    city: named ?? city,
    country,
    locations: places.length > 0 ? places.map((p) => ({ city: p, country })) : undefined,
  };
}
