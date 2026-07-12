/** The source could not be reached at all: DNS, TLS, timeout, or a non-2xx response. */
export class UnreachableError extends Error {
  httpStatus?: number;
  constructor(message: string, httpStatus?: number) {
    super(message);
    this.name = "UnreachableError";
    this.httpStatus = httpStatus;
  }
}

/** The page loaded, but we could not find a job list in it. */
export class UnreadableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnreadableError";
  }
}

/** We have no idea how to read this site. */
export class UnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedError";
  }
}

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9,ar;q=0.8",
};

const TIMEOUT_MS = 20_000;

async function request(url: string, accept: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(url, {
      headers: { ...BROWSER_HEADERS, Accept: accept },
      signal: controller.signal,
      redirect: "follow",
      cache: "no-store",
    });
  } catch (err) {
    const reason =
      err instanceof Error && err.name === "AbortError"
        ? `Timed out after ${TIMEOUT_MS / 1000}s`
        : err instanceof Error
          ? err.message
          : String(err);
    throw new UnreachableError(reason);
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    throw new UnreachableError(`HTTP ${res.status} ${res.statusText}`.trim(), res.status);
  }
  return res;
}

export async function fetchJson<T>(url: string): Promise<T> {
  const res = await request(url, "application/json");
  try {
    return (await res.json()) as T;
  } catch {
    // A 200 that isn't JSON means the endpoint changed shape, not that it's down.
    throw new UnreadableError("Expected JSON but the response could not be parsed");
  }
}

export async function fetchText(url: string): Promise<string> {
  const res = await request(url, "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
  return res.text();
}
