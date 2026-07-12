import { requireAdmin } from "@/lib/auth";
import { checkSource } from "@/lib/checkSource";
import { ADAPTER_LABELS } from "@/lib/adapters";
import { getSettings } from "@/lib/store/sources";
import type { Source } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Read a URL right now and report what we found, before it is saved.
 *
 * This runs the very same checkSource() the hourly job runs, so "it validated"
 * and "it will work on the hour" cannot disagree.
 */
export async function POST(request: Request): Promise<Response> {
  const denied = await requireAdmin();
  if (denied) return denied;

  const body = (await request.json().catch(() => ({}))) as { url?: string };
  const url = body.url?.trim();
  if (!url) return Response.json({ error: "A url is required." }, { status: 400 });

  const probe: Source = {
    id: "__validate__",
    name: "validation",
    url,
    type: "auto",
    enabled: true,
    addedAt: new Date().toISOString(),
  };

  const settings = await getSettings();
  const { status, jobs, matches } = await checkSource(probe, settings);

  if (status.kind === "ok") {
    return Response.json({
      ok: true,
      adapter: status.adapter,
      adapterLabel: ADAPTER_LABELS[status.adapter],
      jobCount: jobs.length,
      matchCount: matches.length,
      sample: matches.slice(0, 5).map((m) => ({
        title: m.job.title,
        company: m.job.company,
        where: m.job.remote ? "Remote" : (m.locationNote ?? m.job.city ?? "—"),
      })),
    });
  }

  return Response.json({
    ok: false,
    kind: status.kind,
    message: "message" in status ? status.message : "Could not read this source.",
  });
}
