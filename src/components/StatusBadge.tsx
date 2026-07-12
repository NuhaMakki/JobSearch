import { ADAPTER_LABELS } from "@/lib/adapters";
import type { SourceStatus } from "@/lib/types";

/**
 * Each failure mode gets its own badge and its own words. "I couldn't reach it",
 * "I reached it but the format changed", and "I don't know how to read this at
 * all" are three different problems with three different fixes, so the dashboard
 * never collapses them into a generic error.
 */
export function StatusBadge({ status }: { status: SourceStatus }) {
  switch (status.kind) {
    case "ok":
      return (
        <span className="badge ok" title={`Checked ${status.checkedAt}`}>
          ✅ {status.jobCount} jobs · {status.matchCount} match
        </span>
      );
    case "unreachable":
      return <span className="badge unreachable">🔴 Unreachable</span>;
    case "unreadable":
      return <span className="badge unreadable">🟠 Unreadable</span>;
    case "unsupported":
      return <span className="badge unsupported">🟣 Unsupported</span>;
    case "unverified":
      return <span className="badge unverified">⚠️ Unverified</span>;
  }
}

export function statusDetail(status: SourceStatus): string | null {
  switch (status.kind) {
    case "ok":
      return `${ADAPTER_LABELS[status.adapter]} · checked ${formatTime(status.checkedAt)}`;
    case "unreachable":
    case "unreadable":
    case "unsupported":
      return `${status.message} · last tried ${formatTime(status.checkedAt)}`;
    case "unverified":
      return status.message;
  }
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}
