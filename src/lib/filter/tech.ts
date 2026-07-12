import type { Job, Settings } from "../types";

export type TechVerdict = "match" | "no-match" | "ambiguous";

/**
 * Cheap, deterministic first pass over the title and department.
 *
 * Returns "ambiguous" rather than guessing when a posting has neither an
 * including nor an excluding keyword — those are the only ones that cost an LLM
 * call, which keeps the bill at effectively zero while still catching oddly
 * worded or Arabic-only titles.
 */
export function classifyTech(job: Job, settings: Settings): TechVerdict {
  // Title only. Matching the department too sounds helpful but is actively
  // harmful: a construction firm files "Mechanical Inspector" under a department
  // called Engineering, which made every trade on site look like a tech job.
  // Department is still passed to the LLM as context for the ambiguous cases.
  const haystack = [job.title, job.titleAr].filter(Boolean).join(" ").toLowerCase();

  const included = settings.techInclude.some((kw) => haystack.includes(kw.toLowerCase()));
  const excluded = settings.techExclude.some((kw) => haystack.includes(kw.toLowerCase()));

  // "Sales Engineer" and "Marketing Data Analyst" hit both lists. Treat any such
  // collision as genuinely uncertain instead of letting list order decide.
  if (included && excluded) return "ambiguous";
  if (included) return "match";
  if (excluded) return "no-match";
  return "ambiguous";
}
