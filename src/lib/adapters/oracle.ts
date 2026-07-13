import { fetchJson, UnreadableError, UnsupportedError } from "../http";
import type { Job } from "../types";

/**
 * Oracle Recruiting Cloud career sites — the ones that look like
 *   https://<tenant>.fa.<dc>.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs
 *
 * The page is an Angular app with no jobs in its HTML, but the same data comes
 * from Oracle's public HCM REST endpoint. The `expand` parameter is not optional:
 * without it the API answers with an error rather than a job list.
 */

const PAGE_SIZE = 200;
const MAX_PAGES = 25;

type OracleResponse = {
  items?: Array<{
    TotalJobsCount?: number;
    requisitionList?: OracleJob[];
  }>;
};

export type OracleJob = {
  Id?: string | number;
  Title?: string;
  PrimaryLocation?: string;
  PrimaryLocationCountry?: string;
  secondaryLocations?: Array<{ Name?: string; LocationName?: string }> | null;
  WorkplaceType?: string;
  JobFamily?: string;
  JobFunction?: string;
  JobSchedule?: string;
  ContractType?: string;
  PostedDate?: string;
};

/** Pull the tenant host and site code (CX_1001) out of the careers URL. */
export function parseSite(pageUrl: string): { origin: string; site: string } {
  const url = new URL(pageUrl);
  const site = url.pathname.match(/\/sites\/([^/]+)/i)?.[1];
  if (!site) {
    throw new UnsupportedError(
      "This Oracle careers URL has no /sites/<code>/ segment, so the job site can't be identified",
    );
  }
  return { origin: url.origin, site };
}

export function isOracleCareers(url: URL): boolean {
  return (
    url.hostname.toLowerCase().endsWith("oraclecloud.com") &&
    /\/hcmUI\/CandidateExperience\//i.test(url.pathname)
  );
}

export async function fetchOracle(
  sourceId: string,
  pageUrl: string,
  company: string,
): Promise<Job[]> {
  const { origin, site } = parseSite(pageUrl);

  const jobs: Job[] = [];
  const seen = new Set<string>();

  for (let page = 0; page < MAX_PAGES; page++) {
    const offset = page * PAGE_SIZE;
    const api =
      `${origin}/hcmRestApi/resources/latest/recruitingCEJobRequisitions` +
      `?onlyData=true&expand=requisitionList.secondaryLocations` +
      `&finder=findReqs;siteNumber=${encodeURIComponent(site)},` +
      `limit=${PAGE_SIZE},offset=${offset},sortBy=POSTING_DATES_DESC`;

    const data = await fetchJson<OracleResponse>(api);
    const batch = data.items?.[0]?.requisitionList;

    if (!Array.isArray(batch)) {
      throw new UnreadableError("Oracle API returned no requisition list");
    }
    if (batch.length === 0) break;

    for (const raw of batch) {
      const job = toJob(sourceId, origin, site, company, raw);
      if (!job || seen.has(job.externalId)) continue;
      seen.add(job.externalId);
      jobs.push(job);
    }

    if (batch.length < PAGE_SIZE) break;
  }

  return jobs;
}

/** Map one requisition. Exported so it can be tested against a real payload. */
export function toJob(
  sourceId: string,
  origin: string,
  site: string,
  company: string,
  raw: OracleJob,
): Job | null {
  const id = raw.Id === undefined || raw.Id === null ? "" : String(raw.Id).trim();
  const title = raw.Title?.trim();
  if (!id || !title) return null;

  const places = [
    raw.PrimaryLocation,
    ...(raw.secondaryLocations ?? []).map((l) => l?.Name ?? l?.LocationName),
  ].filter((v): v is string => Boolean(v && v.trim()));

  const locations = places.map(splitPlace);
  const primary = locations[0];

  return {
    sourceId,
    externalId: id,
    title,
    company,
    city: primary?.city,
    country: primary?.country,
    locations: locations.length > 0 ? locations : undefined,
    remote: /remote/i.test(raw.WorkplaceType ?? ""),
    url: `${origin}/hcmUI/CandidateExperience/en/sites/${site}/job/${id}`,
    department: raw.JobFamily?.trim() || raw.JobFunction?.trim() || undefined,
    employmentType: raw.JobSchedule?.trim() || raw.ContractType?.trim() || undefined,
    postedAt: raw.PostedDate || undefined,
  };
}

/**
 * Oracle gives one string: "Jeddah, Saudi Arabia", or sometimes just
 * "Saudi Arabia" with no city at all.
 */
function splitPlace(place: string): { city?: string; country?: string } {
  const parts = place
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return {};
  if (parts.length === 1) return { country: parts[0] };

  return { city: parts[0], country: parts[parts.length - 1] };
}
