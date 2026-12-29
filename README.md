# About ISC Board

## About Me

I'm Arvin Mesgari, an IS educator, researcher, and tech enthusiast who's
been reading AISWORLD for years. My research sits at the intersection of
online communities, sensemaking, and technology affordances, which is
more or less what this project turned into.

Like a lot of you, I love the AISWORLD list but also drown in it.
Duplicates everywhere, and the good stuff gets buried fast. I kept craving
an easier way to browse the content I actually care about. Then AI
happened, and I figured I'd take a stab at it. It became a passion project
and a fun excuse to see AI-assisted web dev in action.

This board is the result: a tagged, de-duplicated view of the list with
just the bare bones of each post, plus links back to the original archive.
It's not meant to replace or compete with the mailing list. My hope is
that it makes the content easier to access and brings the list a broader
audience of academics and practitioners.

If you have feedback or ideas, send them my way through the website.

## What it does

ISC Board is a read-only, unofficial companion to the AISWORLD mailing
list. AISWORLD is high-volume and hard to skim by email — this project
pulls the public feed, cleans it up, and presents it as a filterable
board so you can jump straight to the calls for papers, conferences, jobs,
or funding posts you care about.

It does not host the mailing list, send email, or let anyone post — it
only reads and re-presents what AISWORLD already publishes publicly.

## How the pipeline works

**1. Fetching.** A script (`scripts/fetch-feed.mjs`) pulls the AISWORLD
public RSS feed on a daily schedule (via a GitHub Action cron job) and
rebuilds `public/data.json`, which the site reads. A second script
(`scripts/render-feed.mjs`, chained after it in `npm run fetch`) then
pre-renders that data into `public/index.html` itself, between `<!--SSR_*-->`
comment markers — so crawlers and scrapers that don't run JavaScript still
see real post content on first load, not just the empty containers the
client-side JS fills in afterward. The client JS still fully re-renders
over this on every real page load (needed for filtering/Ask), so visitors
never see a difference.

**2. Tagging.** Each post gets three kinds of tags: Type (what the post is
for, e.g. "Job Posting"), Topic (what it is about, e.g. "Cybersecurity &
Privacy") and Event (the conference it concerns, e.g. "AMCIS"). A small AI
model picks Types and Topics from the fixed lists in `config/categories.json`
and `config/topics.json`, and names the event; an event name is kept only if
it appears in the post (`scripts/ai-tags.mjs`). In the same step the AI writes
a clearer title and the short summary that opens when a card is clicked. A
title or summary that states a number the post doesn't contain is dropped, and
a post without a summary keeps its original title. Every call for papers starts
with "CFP:". The original subject stays in `public/data.json`, because reposts
are matched by it.

Each post is sent to the AI once. The answer is stored in
`data/ai-results.json` and reused on every later run. Changes to the tag lists
or AI settings apply to new posts only; reset that file to `{}` to redo every
post. The AI needs
two repository secrets, `AI_API_KEY` (a Cloudflare Workers AI token) and
`AI_ACCOUNT_ID` (the Cloudflare account ID); the vendor and model are set in
`config/ai.json`.

If the AI is unavailable or has no key, the keyword rules in the same two
config files tag the post instead, its card opens to the original text, and
the AI tries again on the next run. A
post that matches no Type is "General Discussion."

**3. Filtering.** The three tag groups are independent facets: picking tags
within a group is an OR (any match), across groups is an AND (must satisfy
each group you've filtered on).

**4. De-duplication.** AISWORLD threads are often reposted verbatim over
several weeks. The subject line is normalized (stripping "Re:"/"Fwd:" and
punctuation) into a dedup key; posts sharing a key are merged into a
single card, with every occurrence's date kept (shown as "posted 3×") and
the link pointing at the most recent occurrence.

**5. Retention.** Threads whose most recent post is older than 90 days
are dropped from `data.json` to keep the board current (`RETENTION_DAYS`
in `scripts/fetch-feed.mjs`).

To tune this, edit the files in `config/` (tags and AI) or the constants at
the top of `fetch-feed.mjs` (retention, dedup); there is no rebuild step
beyond the daily cron. A pull request that changes tagging gets a "Preview
AI results" check, whose summary page shows a sample of posts with their new
summaries and tags.

## Feedback

Use the "Send feedback" link on the site, or the contact form in the
footer — both go straight to me.

## Ask (AI search)

The board has an AI search box: a visitor types a question, the browser
does a cheap keyword pre-filter over the current posts, sends only the
handful of relevant ones to a small proxy, and the proxy asks a language
model to draft an answer that links **only** to those posts. This keeps
cost and latency flat no matter how big the board grows — the model never
sees the whole dataset, just the slice that matches the query. It's a
multi-turn conversation: visitors can ask follow-up questions and the
prior turns (plus the accumulated posts) stay in context.

The proxy is a Cloudflare Worker (`worker/search-worker.js`) — needed
because a static GitHub Pages site can't safely call the model itself.
The Worker uses **GLM-4.7-Flash, hosted on Cloudflare Workers AI**, through
an AI binding named `AI`, so there is no API key. Cloudflare's free plan
includes a daily allowance; once it runs out, Ask says so until the next
day (00:00 UTC). OpenAI, Gemini, Claude, and Muse Spark alternatives are
documented in the worker file. Merging a change to the Worker doesn't deploy
it: paste the file into the Worker in the Cloudflare dashboard.

Because each answer uses up that allowance, it only answers requests whose
`Origin` matches the `ALLOWED_ORIGINS` list at the top of
`worker/search-worker.js` — update that list if the site ever moves
domains. It also supports an optional Workers KV binding
(`RATE_LIMIT_KV`) that caps requests per visitor IP; without that binding
the Worker still runs, just without the extra rate limit.

## Setup & deploy

- `public/` — the site itself; the only folder your host needs to serve.
- `scripts/fetch-feed.mjs` — pulls the feed, tags, dedupes, and rewrites `public/data.json`. Runs server-side via the included GitHub Action (`.github/workflows/update.yml`, daily cron).
- `worker/search-worker.js` — optional Cloudflare Worker for the AI search box (see "Ask" above).
- Deploy `public/` to GitHub Pages (or any static host); the Action commits fresh data and redeploys automatically.
- Local test: `npm install && npm run fetch && npx serve public`.
