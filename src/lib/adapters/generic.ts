import { createHash } from "node:crypto";
import OpenAI from "openai";
import { fetchText, UnreadableError, UnsupportedError } from "../http";
import { redis, keys } from "../store/redis";
import type { Job } from "../types";

/**
 * Fallback for sites with no purpose-built adapter. Tries the cheap structured
 * routes first (raw JSON, then RSS/Atom) and only falls back to the LLM for
 * plain HTML.
 *
 * The LLM path is gated on a hash of the page text: if the page hasn't changed
 * since the last run, the previous extraction is reused and no tokens are spent.
 * That is what keeps the running cost at roughly zero.
 */

const MODEL = process.env.OPENAI_MODEL || "gpt-5.4-nano";
const MAX_CHARS = 12_000;

type CachedExtraction = { hash: string; jobs: Job[] };

export async function fetchGeneric(sourceId: string, url: string): Promise<Job[]> {
  const body = await fetchText(url);
  const head = body.trimStart().slice(0, 200).toLowerCase();

  if (head.startsWith("{") || head.startsWith("[")) {
    return fromJson(sourceId, url, body);
  }
  if (head.includes("<rss") || head.includes("<feed")) {
    return fromFeed(sourceId, body);
  }
  return fromHtmlWithLlm(sourceId, url, body);
}

/* ---------- JSON ---------- */

function fromJson(sourceId: string, url: string, body: string): Job[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new UnreadableError("Response looked like JSON but could not be parsed");
  }

  const list = findJobArray(parsed);
  if (!list) throw new UnreadableError("Found JSON, but no array of job-like objects in it");

  const jobs = list.flatMap((raw): Job[] => {
    const o = raw as Record<string, unknown>;
    const title = str(o.title ?? o.name ?? o.position ?? o.jobTitle);
    if (!title) return [];
    const id = str(o.id ?? o.shortcode ?? o.slug ?? o.jobId) ?? title;
    return [
      {
        sourceId,
        externalId: id,
        title,
        company: str(o.company) ?? str((o.company as Record<string, unknown>)?.title) ?? hostOf(url),
        city: str(o.city ?? o.location),
        country: str(o.country),
        remote: o.remote === true || o.telecommuting === true,
        url: str(o.url ?? o.link ?? o.applyUrl) ?? url,
        department: str(o.department ?? o.dept),
        employmentType: str(o.employmentType ?? o.type),
        postedAt: str(o.publishedAt ?? o.published_on ?? o.createdAt ?? o.created),
      },
    ];
  });

  if (jobs.length === 0) throw new UnreadableError("JSON contained no readable job entries");
  return jobs;
}

/** Depth-first hunt for the first array whose objects look like postings. */
function findJobArray(node: unknown, depth = 0): unknown[] | null {
  if (depth > 5 || node === null || typeof node !== "object") return null;

  if (Array.isArray(node)) {
    const looksRight = node.some(
      (item) =>
        item !== null &&
        typeof item === "object" &&
        ["title", "name", "position", "jobTitle"].some((k) => k in (item as object)),
    );
    return looksRight ? node : null;
  }

  for (const value of Object.values(node as Record<string, unknown>)) {
    const found = findJobArray(value, depth + 1);
    if (found) return found;
  }
  return null;
}

/* ---------- RSS / Atom ---------- */

function fromFeed(sourceId: string, xml: string): Job[] {
  const items = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) ?? [];

  const jobs = items.flatMap((item): Job[] => {
    const title = decodeXml(tag(item, "title"));
    if (!title) return [];
    const link = tag(item, "link") || attr(item, "link", "href") || "";
    return [
      {
        sourceId,
        externalId: tag(item, "guid") || tag(item, "id") || link || title,
        title,
        company: decodeXml(tag(item, "author") || tag(item, "dc:creator")) || "Unknown",
        remote: /\bremote\b/i.test(item),
        url: link,
        postedAt: tag(item, "pubDate") || tag(item, "updated") || undefined,
      },
    ];
  });

  if (jobs.length === 0) throw new UnreadableError("Feed contained no items");
  return jobs;
}

const tag = (xml: string, name: string): string =>
  xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"))?.[1]?.trim() ?? "";

const attr = (xml: string, name: string, a: string): string =>
  xml.match(new RegExp(`<${name}[^>]*\\b${a}="([^"]+)"`, "i"))?.[1] ?? "";

const decodeXml = (s: string): string =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();

/* ---------- HTML via LLM ---------- */

async function fromHtmlWithLlm(sourceId: string, url: string, html: string): Promise<Job[]> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new UnsupportedError(
      "No built-in adapter matched this site, and OPENAI_API_KEY is not set to read it as HTML",
    );
  }

  const text = stripHtml(html);
  if (text.length < 50) {
    throw new UnreadableError("Page had almost no text — it is probably rendered by JavaScript");
  }

  const hash = createHash("sha256").update(text).digest("hex");

  // Unchanged page? Reuse the last extraction and spend nothing.
  const cached = await readCache(sourceId);
  if (cached?.hash === hash) {
    return cached.jobs.map((j) => ({ ...j, sourceId }));
  }

  const client = new OpenAI({ apiKey });
  const completion = await client.chat.completions.create({
    model: MODEL,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "Extract job postings from the page text. Reply with JSON: " +
          '{"jobs":[{"title","company","city","country","remote","url","department","employmentType"}]}. ' +
          "url must be absolute; if a posting has no link, use the page URL. remote is a boolean. " +
          "Omit unknown fields. If the page lists no jobs, return an empty array.",
      },
      { role: "user", content: `Page URL: ${url}\n\n${text.slice(0, MAX_CHARS)}` },
    ],
  });

  const raw = completion.choices[0]?.message?.content;
  if (!raw) throw new UnreadableError("The model returned nothing for this page");

  let parsed: { jobs?: Array<Record<string, unknown>> };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new UnreadableError("The model did not return valid JSON for this page");
  }

  const jobs = (parsed.jobs ?? []).flatMap((o): Job[] => {
    const title = str(o.title);
    if (!title) return [];
    const jobUrl = str(o.url) ?? url;
    return [
      {
        sourceId,
        // These pages give us no stable id, so identity is the title+company+link.
        externalId: "",
        title,
        company: str(o.company) ?? hostOf(url),
        city: str(o.city),
        country: str(o.country),
        remote: o.remote === true,
        url: jobUrl,
        department: str(o.department),
        employmentType: str(o.employmentType),
      },
    ];
  });

  if (jobs.length === 0) {
    throw new UnreadableError("Read the page, but found no job postings in it");
  }

  await writeCache(sourceId, { hash, jobs });
  return jobs;
}

function stripHtml(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function readCache(sourceId: string): Promise<CachedExtraction | null> {
  try {
    return (await redis().get<CachedExtraction>(keys.pageHash(sourceId))) ?? null;
  } catch {
    return null; // No Redis (e.g. the probe script) — just pay for the extraction.
  }
}

async function writeCache(sourceId: string, value: CachedExtraction): Promise<void> {
  try {
    await redis().set(keys.pageHash(sourceId), value);
  } catch {
    /* best effort */
  }
}

/* ---------- helpers ---------- */

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Unknown";
  }
}
