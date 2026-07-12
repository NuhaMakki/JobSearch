import { isAdmin } from "@/lib/auth";
import { listSources, getStatuses } from "@/lib/store/sources";
import { listRecent, type RecentJob } from "@/lib/store/seen";
import { StatusBadge, statusDetail } from "@/components/StatusBadge";
import {
  AddSourceForm,
  DeleteSourceButton,
  LoginBox,
  LogoutButton,
  RunNowButton,
} from "@/components/AdminPanel";
import type { Source, StatusRecord } from "@/lib/types";

// Everything on this page comes from Redis, so it must never be cached.
export const dynamic = "force-dynamic";

export default async function Home() {
  const admin = await isAdmin();

  let sources: Source[] = [];
  let statuses: Record<string, StatusRecord> = {};
  let recent: RecentJob[] = [];
  let storeError: string | null = null;

  try {
    sources = await listSources();
    statuses = await getStatuses(sources.map((s) => s.id));
    recent = await listRecent(50);
  } catch (err) {
    storeError = err instanceof Error ? err.message : String(err);
  }

  return (
    <>
      <header className="top">
        <div>
          <h1>Job Search Agent</h1>
          <p className="sub">
            Checks every hour · new tech roles in Jeddah, Makkah or remote · alerts on Telegram
          </p>
        </div>
        <div className="tools">{admin ? <><RunNowButton /><LogoutButton /></> : <LoginBox />}</div>
      </header>

      {storeError && (
        <div className="note bad">
          <strong>Cannot reach Redis.</strong> {storeError}
        </div>
      )}

      <h2>Sources</h2>
      {admin && <AddSourceForm />}

      {sources.length === 0 && !storeError && (
        <p className="empty">
          No sources yet.{" "}
          {admin ? "Paste a careers-page link above to start." : "Log in to add one."}
        </p>
      )}

      {sources.map((source) => {
        const record = statuses[source.id];
        const status = record?.status ?? { kind: "unverified" as const, message: "Not checked yet." };
        const detail = statusDetail(status);

        return (
          <div className="card" key={source.id}>
            <div className="row">
              <div style={{ minWidth: 0 }}>
                <span className="name">{source.name}</span>
                <a className="url" href={source.url} target="_blank" rel="noreferrer">
                  {source.url}
                </a>
              </div>
              <div className="tools">
                <StatusBadge status={status} />
                {admin && <DeleteSourceButton id={source.id} name={source.name} />}
              </div>
            </div>
            {detail && <div className="status-msg">{detail}</div>}
          </div>
        );
      })}

      <h2>Recently found ({recent.length})</h2>
      {recent.length === 0 ? (
        <p className="empty">Nothing yet. New postings will show up here as they are announced.</p>
      ) : (
        <div className="card">
          {recent.map((entry) => {
            const { job } = entry;
            const where = job.remote ? "🌍 Remote" : (entry.locationNote ?? job.city ?? "—");
            return (
              <div className="job" key={`${job.sourceId}-${job.externalId}-${job.title}`}>
                <div style={{ minWidth: 0 }}>
                  <a href={job.url} target="_blank" rel="noreferrer">
                    {job.title}
                  </a>
                  {entry.location === "secondary" && " ⚠️"}
                  <div className="meta">
                    {job.company} · {where}
                  </div>
                </div>
                <div className="meta" style={{ whiteSpace: "nowrap" }}>
                  {new Date(entry.firstSeenAt).toLocaleDateString()}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
