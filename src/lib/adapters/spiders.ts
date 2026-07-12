import { fetchJson, UnreadableError } from "../http";
import type { Job } from "../types";

/**
 * Spiders AI's internal hiring portal. The page itself is a client-rendered
 * Next.js app that ships an empty shell, but it hydrates from /api/portal, which
 * serves the whole job list as JSON.
 */

type SpidersPortal = {
  jobs?: Array<{
    id?: string;
    titleEn?: string;
    titleAr?: string;
    dept?: string;
    type?: string;
    city?: string;
    remote?: boolean;
    createdAt?: string;
  }>;
};

export const API_URL = "https://spiders.works/api/portal";

export async function fetchSpiders(sourceId: string): Promise<Job[]> {
  const data = await fetchJson<SpidersPortal>(API_URL);

  if (!data || !Array.isArray(data.jobs)) {
    throw new UnreadableError("Spiders portal returned no jobs array");
  }

  return data.jobs.flatMap((j): Job[] => {
    const externalId = j.id?.trim();
    // Postings can be Arabic-only, so fall back to the Arabic title rather than
    // dropping the job.
    const title = j.titleEn?.trim() || j.titleAr?.trim();
    if (!externalId || !title) return [];

    return [
      {
        sourceId,
        externalId,
        title,
        titleAr: j.titleAr?.trim() || undefined,
        company: "Spiders AI",
        city: j.city?.trim() || undefined,
        country: "Saudi Arabia",
        remote: j.remote === true,
        url: "https://spiders.works/portal#jobs",
        department: j.dept?.trim() || undefined,
        employmentType: j.type?.trim() || undefined,
        postedAt: j.createdAt || undefined,
      },
    ];
  });
}
