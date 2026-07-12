import type { Job, Settings } from "../types";

export type TechVerdict = "match" | "no-match" | "ambiguous";

const cache = new Map<string, RegExp>();

/**
 * Match a keyword as a whole word, not as a substring.
 *
 * Plain `includes()` is a trap here: "cto" appears inside "dire(cto)r" and
 * "instru(cto)r", so an Operation Director and a Life Support Instructor both
 * came back as tech jobs. Short keywords — cto, sre, dba, nlp, php — are landmines
 * without boundaries.
 *
 * Boundaries are only applied on the sides where the keyword actually ends in a
 * letter or digit, so ".net" still matches inside "ASP.NET Developer".
 */
function keywordRegex(keyword: string): RegExp {
  const cached = cache.get(keyword);
  if (cached) return cached;

  const word = keyword.trim();
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const open = /^[\p{L}\p{N}]/u.test(word) ? "(?<![\\p{L}\\p{N}])" : "";
  const close = /[\p{L}\p{N}]$/u.test(word) ? "(?![\\p{L}\\p{N}])" : "";

  const regex = new RegExp(`${open}${escaped}${close}`, "iu");
  cache.set(keyword, regex);
  return regex;
}

export function hasKeyword(haystack: string, keyword: string): boolean {
  return keywordRegex(keyword).test(haystack);
}

/**
 * Cheap, deterministic first pass over the job title.
 *
 * Returns "ambiguous" rather than guessing when a title has neither an including
 * nor an excluding keyword — those are the only ones that cost an LLM call, which
 * keeps the bill at effectively zero while still catching oddly worded or
 * Arabic-only titles.
 */
export function classifyTech(job: Job, settings: Settings): TechVerdict {
  // Title only. Matching the department too sounds helpful but is actively
  // harmful: a hospital files "Operation Director" under a department called
  // Administration, and a construction firm files "Mechanical Inspector" under
  // one called Engineering. Department is still given to the LLM as context.
  const haystack = [job.title, job.titleAr].filter(Boolean).join(" ");

  const included = settings.techInclude.some((kw) => hasKeyword(haystack, kw));
  const excluded = settings.techExclude.some((kw) => hasKeyword(haystack, kw));

  // "Sales Engineer" and "Marketing Data Analyst" hit both lists. Treat any such
  // collision as genuinely uncertain instead of letting list order decide.
  if (included && excluded) return "ambiguous";
  if (included) return "match";
  if (excluded) return "no-match";
  return "ambiguous";
}
