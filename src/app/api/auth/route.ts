import { checkPassword, grantSession, revokeSession } from "@/lib/auth";

export const runtime = "nodejs";

/** Log in with the admin password. */
export async function POST(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as { password?: string };

  if (!body.password || !checkPassword(body.password)) {
    return Response.json({ error: "Wrong password." }, { status: 401 });
  }

  await grantSession();
  return Response.json({ ok: true });
}

/** Log out. */
export async function DELETE(): Promise<Response> {
  await revokeSession();
  return Response.json({ ok: true });
}
