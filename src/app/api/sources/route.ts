import { requireAdmin } from "@/lib/auth";
import { runCheck } from "@/lib/runner";
import {
  deleteSource,
  getStatuses,
  listSources,
  makeSourceId,
  saveSource,
  saveStatus,
} from "@/lib/store/sources";
import type { AdapterKind, Source } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 120;

const ADAPTERS: Array<AdapterKind | "auto"> = [
  "auto",
  "workable-board",
  "workable-search",
  "spiders",
  "generic",
];

export async function GET(): Promise<Response> {
  const sources = await listSources();
  const statuses = await getStatuses(sources.map((s) => s.id));
  return Response.json({ sources, statuses });
}

/**
 * Add a source.
 *
 * A link that can't be read is still saved — with a status that says exactly why —
 * rather than being rejected, so a site that happens to be down right now doesn't
 * force the URL to be retyped later. The dashboard shows the warning beside it.
 */
export async function POST(request: Request): Promise<Response> {
  const denied = await requireAdmin();
  if (denied) return denied;

  const body = (await request.json().catch(() => ({}))) as {
    url?: string;
    name?: string;
    type?: string;
  };

  const url = body.url?.trim();
  if (!url) return Response.json({ error: "A url is required." }, { status: 400 });

  try {
    new URL(url);
  } catch {
    return Response.json({ error: `"${url}" is not a valid URL.` }, { status: 400 });
  }

  const type = (ADAPTERS as string[]).includes(body.type ?? "")
    ? (body.type as AdapterKind | "auto")
    : "auto";

  const existing = await listSources();
  if (existing.some((s) => s.url === url)) {
    return Response.json({ error: "That link is already being watched." }, { status: 409 });
  }

  const name = body.name?.trim() || hostLabel(url);

  const source: Source = {
    id: makeSourceId(name, existing.map((s) => s.id)),
    name,
    url,
    type,
    enabled: true,
    addedAt: new Date().toISOString(),
  };

  await saveSource(source);
  await saveStatus(source.id, {
    status: { kind: "unverified", message: "Added — waiting for its first scan." },
    consecutiveFailures: 0,
  });

  // Scan it immediately, so its whole current backlog arrives now rather than
  // whenever the next hourly tick happens to land.
  const summary = await runCheck({ only: [source] });

  return Response.json({ source, summary }, { status: 201 });
}

/** Remove a source, along with its status and its seen-history. */
export async function DELETE(request: Request): Promise<Response> {
  const denied = await requireAdmin();
  if (denied) return denied;

  const id = new URL(request.url).searchParams.get("id");
  if (!id) return Response.json({ error: "An id is required." }, { status: 400 });

  await deleteSource(id);
  return Response.json({ ok: true });
}

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "New source";
  }
}
