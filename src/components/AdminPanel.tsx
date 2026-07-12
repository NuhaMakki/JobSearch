"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

type Validation =
  | { ok: true; adapterLabel: string; jobCount: number; matchCount: number; sample: Sample[] }
  | { ok: false; kind: string; message: string };

type Sample = { title: string; company: string; where: string };

/** Login box, shown when there is no admin session. */
export function LoginBox() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);

    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });

    setBusy(false);
    if (res.ok) {
      setPassword("");
      router.refresh();
    } else {
      setError(((await res.json()) as { error?: string }).error ?? "Login failed.");
    }
  }

  return (
    <form onSubmit={submit} className="tools">
      <input
        type="password"
        value={password}
        placeholder="Admin password"
        onChange={(e) => setPassword(e.target.value)}
        style={{ width: 180 }}
      />
      <button className="primary" disabled={busy || !password}>
        {busy ? "…" : "Log in"}
      </button>
      {error && <span style={{ color: "var(--err)", fontSize: 13 }}>{error}</span>}
    </form>
  );
}

export function LogoutButton() {
  const router = useRouter();
  return (
    <button
      onClick={async () => {
        await fetch("/api/auth", { method: "DELETE" });
        router.refresh();
      }}
    >
      Log out
    </button>
  );
}

/** Trigger a run by hand instead of waiting for the next hourly tick. */
export function RunNowButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setResult(null);

    const res = await fetch("/api/cron/check");
    const body = (await res.json()) as {
      totalNew?: number;
      totalUndelivered?: number;
      error?: string;
    };

    setBusy(false);

    if (!res.ok) {
      setResult(body.error ?? "The run failed.");
    } else {
      const found = body.totalNew ?? 0;
      const stuck = body.totalUndelivered ?? 0;
      setResult(
        stuck > 0
          ? `${found} new — but ${stuck} could not be sent to Telegram. They are listed below and will be retried.`
          : found > 0
            ? `Done — ${found} new job(s) sent.`
            : "Done — nothing new.",
      );
    }

    router.refresh();
  }

  return (
    <>
      <button onClick={run} disabled={busy}>
        {busy ? "Checking…" : "Check now"}
      </button>
      {result && <span style={{ fontSize: 13, color: "var(--muted)" }}>{result}</span>}
    </>
  );
}

/**
 * Add a link.
 *
 * "Test" reads the URL through the same pipeline the hourly job uses and reports
 * what it found before anything is saved. Saving anyway is allowed on purpose: a
 * site that is briefly down shouldn't force you to retype the URL later — it gets
 * saved with a warning next to it instead.
 */
export function AddSourceForm() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [check, setCheck] = useState<Validation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"test" | "add" | null>(null);
  const [, startTransition] = useTransition();

  async function test() {
    setBusy("test");
    setError(null);
    setCheck(null);

    const res = await fetch("/api/sources/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });

    const body = await res.json();
    setBusy(null);

    if (!res.ok) setError((body as { error?: string }).error ?? "Could not test that link.");
    else setCheck(body as Validation);
  }

  async function add() {
    setBusy("add");
    setError(null);

    const res = await fetch("/api/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, name: name || undefined }),
    });

    const body = await res.json();
    setBusy(null);

    if (!res.ok) {
      setError((body as { error?: string }).error ?? "Could not add that link.");
      return;
    }

    setUrl("");
    setName("");
    setCheck(null);
    startTransition(() => router.refresh());
  }

  return (
    <div className="card">
      <div className="form-grid">
        <input
          value={url}
          placeholder="https://apply.workable.com/some-company/"
          onChange={(e) => {
            setUrl(e.target.value);
            setCheck(null);
          }}
        />
        <input
          value={name}
          placeholder="Name (optional)"
          onChange={(e) => setName(e.target.value)}
        />
        <button onClick={test} disabled={!url || busy !== null}>
          {busy === "test" ? "Testing…" : "Test"}
        </button>
        <button className="primary" onClick={add} disabled={!url || busy !== null}>
          {busy === "add" ? "Scanning…" : "Add"}
        </button>
      </div>

      {error && <div className="note bad">{error}</div>}

      {check?.ok === true && (
        <div className="note good">
          <strong>{check.adapterLabel}</strong> · {check.jobCount} jobs found ·{" "}
          <strong>{check.matchCount} match your filter</strong>
          {check.sample.length > 0 && (
            <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
              {check.sample.map((s, i) => (
                <li key={i}>
                  {s.title} — {s.company} ({s.where})
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {check?.ok === false && (
        <div className="note bad">
          <strong>{labelFor(check.kind)}</strong> — {check.message}
          <br />
          You can still add it; it will be saved with this warning and retried every hour.
        </div>
      )}

      <p className="sub" style={{ marginTop: 10 }}>
        Paste the normal careers-page link. Adding a source immediately scans everything it
        currently lists, so you get its whole backlog at once.
      </p>
    </div>
  );
}

export function DeleteSourceButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (!confirm(`Stop watching "${name}"?\n\nIts history is deleted too, so re-adding it later will re-announce everything it lists.`)) {
      return;
    }
    setBusy(true);
    await fetch(`/api/sources?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    setBusy(false);
    router.refresh();
  }

  return (
    <button className="danger" onClick={remove} disabled={busy} title="Remove this source">
      {busy ? "…" : "Delete"}
    </button>
  );
}

function labelFor(kind: string): string {
  switch (kind) {
    case "unreachable":
      return "🔴 Unreachable";
    case "unreadable":
      return "🟠 Unreadable";
    case "unsupported":
      return "🟣 Unsupported";
    default:
      return "⚠️ Problem";
  }
}
