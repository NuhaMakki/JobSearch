/** A job posting, normalised across every source. */
export type Job = {
  sourceId: string;
  /** Stable per-source identifier: Workable shortcode, Spiders cuid, Workable-search uuid. */
  externalId: string;
  title: string;
  titleAr?: string;
  company: string;
  city?: string;
  country?: string;
  /**
   * Every location the posting is open in. Boards routinely list one job across
   * several cities; collapsing them into a single Job with all its locations is
   * what stops the same posting being announced once per city — and stops a role
   * that is open in both Riyadh and Jeddah from being filed under Riyadh.
   */
  locations?: Array<{ city?: string; country?: string }>;
  remote: boolean;
  url: string;
  department?: string;
  employmentType?: string;
  postedAt?: string;
};

/** Which parser reads a source. */
export type AdapterKind =
  | "workable-board"
  | "workable-search"
  | "spiders"
  | "elevatus"
  | "oracle"
  | "generic";

export type Source = {
  id: string;
  name: string;
  /** The human URL the user pasted. Adapters derive the API URL from this. */
  url: string;
  /** "auto" re-detects on every run; anything else pins a specific adapter. */
  type: AdapterKind | "auto";
  enabled: boolean;
  addedAt: string;
};

/**
 * Why a source is or isn't working. Each kind renders as a distinct badge and a
 * distinct Telegram alert, so "I couldn't reach it" is never confused with
 * "I reached it but the format changed".
 */
export type SourceStatus =
  | { kind: "ok"; adapter: AdapterKind; jobCount: number; matchCount: number; checkedAt: string }
  | { kind: "unreachable"; httpStatus?: number; message: string; checkedAt: string }
  | { kind: "unreadable"; adapter: AdapterKind; message: string; checkedAt: string }
  | { kind: "unsupported"; message: string; checkedAt: string }
  | { kind: "unverified"; message: string };

export type StatusRecord = {
  status: SourceStatus;
  /** Drives alert throttling: alert on the 1st failure, then every 6th. */
  consecutiveFailures: number;
};

/** Where a job sits relative to the location filter. */
export type LocationVerdict = "primary" | "secondary" | "drop";

export type MatchedJob = {
  job: Job;
  location: LocationVerdict;
  /** Set when the location filter down-ranked it, e.g. "Riyadh". */
  locationNote?: string;
};

/** Result of reading one source. Shared by the cron job and the add-link validator. */
export type CheckResult = {
  status: SourceStatus;
  jobs: Job[];
  matches: MatchedJob[];
};

export type Settings = {
  techInclude: string[];
  techExclude: string[];
  /** Where you actually want to work. These are announced normally. */
  primaryCities: string[];
  /**
   * Other cities in the allowed country. Announced but flagged.
   * Needed because some boards give a city and no country at all — a Riyadh job
   * with country: null would otherwise be dropped as if it were abroad.
   */
  secondaryCities: string[];
  allowedCountries: string[];
};
