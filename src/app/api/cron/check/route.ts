import { runCheck } from "@/lib/runner";
import { isAdmin } from "@/lib/auth";

export const runtime = "nodejs";
// Hobby allows up to 300s. The four JSON sources take well under 10s, but this
// leaves room for a slow site without the whole run being killed.
export const maxDuration = 300;

/**
 * The hourly worker.
 *
 * Vercel's Hobby plan caps cron jobs at once per day — an hourly expression is
 * rejected at deploy time — so this is triggered by an external scheduler
 * (cron-job.org), which is free and can run every minute.
 *
 *   GET /api/cron/check?key=<CRON_SECRET>
 *   GET /api/cron/check            with  Authorization: Bearer <CRON_SECRET>
 *
 * Add &dry=1 to see what would happen without sending anything or recording it.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);

  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ error: "CRON_SECRET is not set on the server." }, { status: 500 });
  }

  const provided =
    url.searchParams.get("key") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    "";

  // A logged-in admin can also trigger a run from the dashboard.
  if (provided !== secret && !(await isAdmin())) {
    return Response.json({ error: "Not authorised." }, { status: 401 });
  }

  const dryRun = url.searchParams.get("dry") === "1";

  try {
    const summary = await runCheck({ dryRun });
    return Response.json(summary);
  } catch (err) {
    console.error("Run failed:", err);
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
