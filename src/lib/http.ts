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

/**
 * Node's fetch reports every network problem as the same useless "fetch failed",
 * hiding the actual cause on `err.cause.code`. Dig it out and say something the
 * reader can act on — these three are the ones that actually happen.
 */
function describeNetworkError(err: unknown): string {
  if (err instanceof Error && err.name === "AbortError") {
    return `Timed out after ${TIMEOUT_MS / 1000}s`;
  }

  const code = (err as { cause?: { code?: string } })?.cause?.code;

  switch (code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "The domain could not be resolved (DNS)";
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
      return (
        "The HTTPS certificate could not be verified. This is usually antivirus " +
        "HTTPS scanning on the local machine, which Node does not trust — it does " +
        "not happen on the deployed app"
      );
    case "ECONNREFUSED":
      return "The server refused the connection";
    case "ECONNRESET":
      return "The server closed the connection";
    default:
      return code ?? (err instanceof Error ? err.message : String(err));
  }
}

async function request(url: string, accept: string, headers?: Record<string, string>): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(url, {
      headers: { ...BROWSER_HEADERS, Accept: accept, ...headers },
      signal: controller.signal,
      redirect: "follow",
      cache: "no-store",
    });
  } catch (err) {
    throw new UnreachableError(describeNetworkError(err));
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    throw new UnreachableError(`HTTP ${res.status} ${res.statusText}`.trim(), res.status);
  }
  return res;
}

export async function fetchJson<T>(url: string, headers?: Record<string, string>): Promise<T> {
  const res = await request(url, "application/json", headers);
  try {
    return (await res.json()) as T;
  } catch {
    // A 200 that isn't JSON means the endpoint changed shape, not that it's down.
    throw new UnreadableError("Expected JSON but the response could not be parsed");
  }
}

export async function fetchText(url: string, headers?: Record<string, string>): Promise<string> {
  const res = await request(
    url,
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    headers,
  );
  return res.text();
}
