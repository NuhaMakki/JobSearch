import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

/**
 * A single shared password gates every mutating action. The cookie holds an HMAC
 * of the password rather than the password itself, so a stolen cookie can't be
 * read back into the plaintext, and it is httpOnly so page scripts can't touch it.
 */

const COOKIE = "js_admin";
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

function adminPassword(): string {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) throw new Error("ADMIN_PASSWORD is not set");
  return pw;
}

function token(): string {
  return createHmac("sha256", adminPassword()).update("job-search-admin").digest("hex");
}

/** Constant-time compare, so the response time can't be used to guess the value. */
function matches(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function checkPassword(candidate: string): boolean {
  try {
    return matches(candidate, adminPassword());
  } catch {
    return false;
  }
}

export async function grantSession(): Promise<void> {
  (await cookies()).set(COOKIE, token(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function revokeSession(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

export async function isAdmin(): Promise<boolean> {
  try {
    const value = (await cookies()).get(COOKIE)?.value;
    return value ? matches(value, token()) : false;
  } catch {
    return false;
  }
}

/** Throws a 401-shaped error unless the caller is logged in. */
export async function requireAdmin(): Promise<Response | null> {
  if (await isAdmin()) return null;
  return Response.json({ error: "Not authorised. Log in first." }, { status: 401 });
}
