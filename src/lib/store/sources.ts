import { redis, keys } from "./redis";
import type { Source, SourceStatus, StatusRecord, Settings } from "../types";

/**
 * Keyword lists, matched against the job TITLE only.
 *
 * These are deliberately precise rather than broad. A bare "engineer" or
 * "architect" matches Electrical Engineer, Facility Engineer and Architectural
 * Designer — Saudi boards are full of construction roles — so the include list
 * only holds terms that are unambiguously software/data/infra. Anything that
 * matches neither list is "ambiguous" and goes to the LLM, which is the safety
 * net: precision here, recall there.
 */
export const DEFAULT_SETTINGS: Settings = {
  techInclude: [
    // Software
    "software", "developer", "programmer", "development engineer",
    "frontend", "front-end", "front end", "backend", "back-end", "back end",
    "full-stack", "fullstack", "full stack", "web developer", "mobile developer",
    "android", "ios ", "ios developer", "flutter", "react", "angular", "vue",
    "node.js", "nodejs", "python", "java developer", ".net", "php", "laravel",
    "golang", "ruby on rails", "embedded software", "firmware",
    "software architect", "solutions architect", "technical architect",
    "tech lead", "technical lead", "cto",
    // Data / AI
    "data engineer", "data scientist", "data science", "data analyst",
    "analytics", "business intelligence", "machine learning", "ml engineer",
    "mlops", "ai engineer", "deep learning", "nlp", "computer vision",
    "generative ai", "gen ai", "data platform",
    // Infra / DevOps / Security / IT
    "devops", "sre", "site reliability", "platform engineer", "cloud engineer",
    "kubernetes", "infrastructure engineer", "cybersecurity", "cyber security",
    "security engineer", "information security", "database administrator", "dba",
    "network engineer", "system engineer", "systems engineer", "sysadmin",
    "system administrator", "systems administrator", "it specialist", "it support",
    "it manager", "it infrastructure", "helpdesk", "help desk",
    // QA (software, not construction QA/QC)
    "qa engineer", "sdet", "test automation", "software tester",
    // Arabic
    "مطور", "مبرمج", "مهندس برمجيات", "برمجة", "تطوير البرمجيات",
    "مهندس بيانات", "عالم بيانات", "ذكاء اصطناعي", "تعلم الآلة", "أمن سيبراني",
  ],
  techExclude: [
    // Other engineering disciplines — the big source of false positives here.
    "mechanical", "electrical", "civil", "structural", "architectural",
    "hvac", "facility", "facilities", "industrial engineering", "chemical",
    "petroleum", "planning engineer", "site engineer", "project engineer",
    "inspector", "qa/qc", "quality control", "surveyor", "draftsman",
    // Non-technical roles
    "sales", "account manager", "accountant", "accounting", "finance",
    "marketing", "recruiter", "human resources", "procurement", "legal",
    "driver", "chef", "cook", "nurse", "teacher", "receptionist", "cashier",
    "warehouse", "logistics", "barista", "waiter", "security guard", "cleaner",
    "safety officer", "hse",
    // Design is not development
    "interior designer", "graphic designer", "product designer",
    "ux designer", "ui designer", "fashion",
    "مبيعات", "محاسب", "سائق", "طباخ", "ممرض", "تسويق", "مندوب",
  ],
  primaryCities: ["jeddah", "jiddah", "makkah", "mecca", "mekkah", "جدة", "مكة"],
  secondaryCities: [
    "riyadh", "dammam", "khobar", "dhahran", "jubail", "yanbu", "taif", "abha",
    "tabuk", "madina", "madinah", "medina", "neom", "qassim", "buraidah",
    "hail", "najran", "jazan", "khamis", "al ahsa", "hofuf",
    "الرياض", "الدمام", "الخبر", "المدينة", "الطائف",
  ],
  allowedCountries: ["saudi arabia", "ksa", "السعودية"],
};

export async function getSettings(): Promise<Settings> {
  const raw = await redis().get<Settings>(keys.settings);
  return raw ? { ...DEFAULT_SETTINGS, ...raw } : DEFAULT_SETTINGS;
}

export async function saveSettings(s: Settings): Promise<void> {
  await redis().set(keys.settings, s);
}

export async function listSources(): Promise<Source[]> {
  const all = await redis().hgetall<Record<string, Source>>(keys.sources);
  if (!all) return [];
  return Object.values(all).sort((a, b) => a.addedAt.localeCompare(b.addedAt));
}

export async function getSource(id: string): Promise<Source | null> {
  const s = await redis().hget<Source>(keys.sources, id);
  return s ?? null;
}

export async function saveSource(source: Source): Promise<void> {
  await redis().hset(keys.sources, { [source.id]: source });
}

/** Deletes the source, its status, and its seen-set. Re-adding it later re-scans from scratch. */
export async function deleteSource(id: string): Promise<void> {
  const r = redis();
  await r.hdel(keys.sources, id);
  await r.del(keys.status(id), keys.seen(id), keys.pageHash(id));
}

export async function getStatus(id: string): Promise<StatusRecord | null> {
  return (await redis().get<StatusRecord>(keys.status(id))) ?? null;
}

export async function getStatuses(ids: string[]): Promise<Record<string, StatusRecord>> {
  if (ids.length === 0) return {};
  const records = await Promise.all(ids.map((id) => getStatus(id)));
  const out: Record<string, StatusRecord> = {};
  ids.forEach((id, i) => {
    const rec = records[i];
    if (rec) out[id] = rec;
  });
  return out;
}

export async function saveStatus(id: string, record: StatusRecord): Promise<void> {
  await redis().set(keys.status(id), record);
}

export function isFailure(status: SourceStatus): boolean {
  return status.kind !== "ok";
}

/** Slugify a name into a source id, keeping it unique against what's already stored. */
export function makeSourceId(name: string, existing: string[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 32) || "source";

  if (!existing.includes(base)) return base;
  let n = 2;
  while (existing.includes(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}
