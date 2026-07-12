# Job Search Agent

Watches job boards every hour and sends you a Telegram message when a **new** tech role
appears in Jeddah, Makkah, or remote. It never tells you about the same job twice, and it
tells you loudly when a source breaks.

Runs on Vercel's free tier. Total cost: **$0/month.**

---

## How it decides what to send you

1. **Read each source.** Every board is read through its JSON API, not by scraping HTML.
2. **Is it tech?** Keyword rules over the job title (English and Arabic). Titles the rules
   can't call — `Activities Coordinator`, an Arabic-only title, `Sales Engineer` — go to the
   LLM, and the verdict is cached forever, so any given title is paid for at most once.
3. **Is the location right?** Remote / Jeddah / Makkah are sent normally. Anywhere else in
   Saudi Arabia is still sent but tagged ⚠️ so you can triage it. Everything else is dropped.
4. **Have I seen it?** Checked against both this source's history and a cross-source history,
   so a job listed on Salla's own board *and* in Workable's search only reaches you once.
5. **Send, then remember.** Jobs are marked as seen only after Telegram accepts them — if a
   send fails, they stay unseen and are retried next hour rather than being lost.

## Sources

Managed from the dashboard, no redeploy. Paste a normal careers-page URL and the right
reader is detected automatically:

| Site | How it's read |
|---|---|
| `apply.workable.com/<company>/` | Workable's board API |
| Any page embedding a Workable widget (e.g. Salla) | The embed id is found in the page, then the same board API |
| `jobs.workable.com/search?…` | Workable's search API, paginated with `pageToken` |
| `spiders.works/portal` | Its `/api/portal` JSON |
| Elevatus portals (e.g. `careers.fakeeh.care`) | Company uuid is read from the page, then Elevatus's core API |
| Anything else | RSS/JSON if present, otherwise read as HTML by the LLM |

**A note on Wuzzuf and Bayt:** don't add them. Both sit behind a Cloudflare managed challenge
that blocks all programmatic access, and Bayt's `robots.txt` explicitly disallows its job
listing pages. The clean way to get them is to set up their own email job alerts and read
that inbox — a separate feature, not scraping.

---

## Setup

### 1. Services (all free)

- **Upstash Redis** — [console.upstash.com](https://console.upstash.com) → create a Redis DB →
  copy the **REST URL** and **REST token**.
- **Telegram bot** — message [@BotFather](https://t.me/BotFather), send `/newbot`, copy the token.
  Then send your new bot any message and open
  `https://api.telegram.org/bot<TOKEN>/getUpdates` to find your chat id.
- **OpenAI** *(optional)* — only used for ambiguous titles and unknown sites. Everything works
  without it; the filter is just slightly narrower.

### 2. Configure

```bash
cp .env.example .env.local   # then fill it in
npm install
```

### 3. Try it before committing to anything

```bash
npm run probe        # reads all four sources, prints what matches, sends nothing
```

### 4. Load the starting sources

```bash
npm run seed
npm run dev          # open http://localhost:3000, log in, press "Check now"
```

The first run announces every matching job currently listed. After that you only hear about
new ones.

### 5. Deploy

```bash
vercel
```

Set the same environment variables in the Vercel project settings.

### 6. Schedule it — this part is not optional

**Vercel's Hobby plan caps cron jobs at once per day.** An hourly cron expression is rejected
at deploy time, which is why there is no `vercel.json` cron here. Use a free external
scheduler instead:

1. Sign up at [cron-job.org](https://cron-job.org).
2. Create a job hitting `https://<your-app>.vercel.app/api/cron/check?key=<CRON_SECRET>`
3. Schedule: every hour.

That's it. (Vercel Pro would allow a native hourly cron, but it costs $20/mo and buys nothing
else here.)

---

## Running it

- **Dashboard** — source list with a live status badge each, and everything found recently.
- **Add a link** — pasting a URL tests it immediately and shows what it found *before* saving:
  *"Workable board · 41 jobs · 6 match your filter."* Adding it then scans its whole current
  backlog at once, so you don't wait an hour to find out it works.
- **Check now** — runs a pass by hand.
- **Dry run** — `GET /api/cron/check?key=…&dry=1` reports what it *would* do, sending nothing.

### When a source breaks

Each failure is a different problem, so each gets its own badge and its own message:

| Badge | Meaning |
|---|---|
| ✅ **OK** | Read fine |
| 🔴 **Unreachable** | Network error, timeout, or a non-200 (e.g. `HTTP 403`) |
| 🟠 **Unreadable** | The page loaded, but no jobs could be read from it — the format probably changed |
| 🟣 **Unsupported** | No adapter matched and no job list could be found |
| ⚠️ **Unverified** | Saved, but never yet read successfully |

A broken link is still saved, with its warning next to it, rather than rejected — a site that
happens to be down when you add it shouldn't make you retype the URL. Telegram gets an alert
on the first failure, then only every 6th consecutive one (so a site that's down for a week
doesn't produce 168 messages), plus a 🟢 when it recovers.

## Commands

| | |
|---|---|
| `npm run dev` | Run locally |
| `npm run probe` | Read the sources, print matches, send nothing |
| `npm run probe -- <url>` | Test one link |
| `npm run seed` | Load the four starting sources |
| `npm run typecheck` | Type-check |
