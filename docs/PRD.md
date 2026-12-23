# Otto: requirements

Dec 21, 2026 · @Ismail Tofey

## Overview

Otto is an embeddable feedback layer for SaaS products and websites. It captures what users say and what they were doing at that moment. AI turns each submission into a clean, deduplicated, prioritised Linear issue, and the user hears back when it ships.

The name Otto says it works automatically, and as a palindrome it reads the same both ways, like feedback that comes back to the user. For now Otto is an internal AUX tool, not a product for sale, and reports go straight to Linear with no approval step. This doc is the build spec for Claude Code: requirements carry IDs and priorities so they can be turned into tasks directly.

### The problem

- Feedback widgets produce noise: vague one-liners, duplicates, and no reproduction context.
- Product teams copy feedback into Linear by hand, so most of it never arrives, and none of it links back to the user who asked.
- Passive widgets only hear from people motivated enough to click. The quiet majority who hit friction and leave say nothing.

### What “smart and proactive” means here

1. **Smart capture.** Every submission carries a screenshot, the clicked element, console errors, failed network calls, recent user actions, and app-defined user and account context. The user writes one sentence; the tool supplies the rest.
2. **Smart follow-up.** If a submission is too thin to act on, the AI asks up to two short follow-up questions in the widget, while the user is still there.
3. **Smart triage.** The AI classifies, scores severity, writes a reproducible issue, and checks it against existing Linear issues. Duplicates become a +1 Customer Request on the existing issue, not a new ticket.
4. **Proactive asking.** The SDK watches for friction signals (rage clicks, repeated errors, dead ends, abandoned flows) and opens a short, contextual prompt at that moment. It also asks after key moments the team defines, such as finishing onboarding or using a new feature.
5. **Proactive closing of the loop.** When a linked Linear issue moves to Done, the users who asked are told, in-app or by email.

### Reference products

| Product | What it does well | Gap we fill |
| --- | --- | --- |
| [Feedbaq](https://feedbaq.to/) | AI-run studies with voice, video and screen-recorded answers; AI follow-up questions (up to three); theme tagging; triggered by page, event or your own button; Linear, Slack and MCP integrations; $99/month | Survey-first, not bug-first. No element pinpointing, screenshots or annotation; no dedupe into existing Linear issues |
| [crrt](https://crrt.ai/#how-it-works) | Point at an element, comment, and get a screenshot, selector and viewport attached; approve, then hand off to a coding agent over MCP or open a GitHub, Linear or Jira issue | Built for internal reviewers, not end users. No proactive behaviour, no AI triage or dedupe, no closing the loop with users |

Our position: crrt-grade context capture for end users, Feedbaq-grade AI conversation, and a Linear integration deep enough that the backlog stays clean on its own.

## Goals, non-goals and success metrics

The product succeeds when a team can install it in under 10 minutes and their Linear backlog fills with issues an engineer can act on without asking the reporter anything.

### Goals

- Turn every piece of feedback into an actionable, context-rich Linear issue or Customer Request, with no manual copying.
- Raise the volume of useful feedback by asking at the right moment, without annoying users.
- Keep the Linear backlog clean: duplicates merge, noise is filtered, priority reflects how many users and how much revenue are affected.
- Close the loop with every user who gave feedback.
- Be light enough to embed in any production site: small, fast, privacy-safe by default.

### Non-goals (for v1)

- Full analytics or session replay product. We keep a short action trail, and at most a short replay of the moments before feedback (C-10), never whole sessions.
- Long-form research studies, interviews or panels (Feedbaq’s territory).
- Public roadmap or voting board (possible v2).
- Integrations other than Linear and Slack (Jira and GitHub Issues later).
- Autonomous code fixes. We can hand context to coding agents over MCP, but we never ship changes ourselves.

### Success metrics

| Metric | Target at MVP | How measured |
| --- | --- | --- |
| Time from install to first issue in Linear | < 10 min | Onboarding funnel events |
| Submissions an engineer can act on without contacting the reporter | ≥ 80% | Sample review plus “needs more info” label rate in Linear |
| Duplicate detection precision | ≥ 90% | Merges later split by a human |
| Proactive prompt response rate | ≥ 8% | Responses ÷ prompts shown |
| Proactive prompt dismiss-and-mute rate | < 2% | “Don’t ask again” ÷ prompts shown |
| Widget script size | < 30 KB gzipped (initial load) | Bundle report in CI |
| Effect on host page | < 50 ms main-thread time on load | Browser test in CI: a bare page with and without Otto, CPU slowed 4× (`host-performance.spec.ts`) |

## Users and personas

Four people touch the product; the end user and the triager matter most, because one creates the signal and the other decides whether it was worth it.

| Persona | Who they are | What they need | Where they interact |
| --- | --- | --- | --- |
| End user (reporter) | A customer using the host SaaS product or website. Not technical, short on time | Report a problem or idea in under 30 seconds, without an account; feel heard | Widget, proactive prompts |
| Product triager | PM, designer or support lead who owns the backlog | Fewer, better issues; duplicates merged; clear severity; who is affected and how much revenue they carry | Dashboard inbox, Linear, Slack |
| Engineer | Picks up the Linear issue | Repro steps, environment, console and network errors, the exact element; no back-and-forth | Linear issue body and attachments; optionally a coding agent over MCP |
| Workspace admin | Installs and configures the tool | Quick install, Linear OAuth, privacy controls, trigger rules | Dashboard settings, install snippet, SDK |

Internal reviewers (designers and QA on staging) are a secondary audience. The same widget serves them through a “team mode” that unlocks element pinning and annotation by default.

## Core user flows

One flow carries every submission from the user’s first click to an issue in Linear.

```mermaid
flowchart TD
  A[User reports or answers a prompt] --> B[Widget captures screenshot, element, errors, trail]
  B --> C{Actionable?}
  C -- no --> D[AI asks up to 2 follow-up questions]
  D -- answers re-checked --> C
  C -- yes --> E[AI redacts and drafts the issue]
  E --> F{Duplicate of an open issue?}
  F -- match --> G[Customer Request on existing Linear issue]
  F -- new --> H[Otto sets priority, team and labels]
  H --> I[New issue in Linear Triage]
```

Vague reports loop back through AI follow-up questions; duplicates become a Customer Request on the existing issue instead of a new ticket.

Two supporting flows:

1. **Install.** Admin signs up, creates a project, copies the snippet (or installs the npm package), adds allowed domains, connects Linear and picks a team. A test submission from the onboarding screen lands in Linear before setup is marked complete.
2. **Proactive prompt.** The SDK detects friction (say, 3 rapid clicks on a disabled Save button plus a failed API call), checks fatigue rules, and shows a small toast near the button. One tap opens the widget with the element, errors and trail already attached.

## Functional requirements

The MVP is 38 “Must” requirements across eight areas; each row has an ID Claude Code can reference in commits and tasks. Priorities are a first pass, so change any dropdown.

### Widget and SDK (W)

| ID | Requirement | Priority |
| --- | --- | --- |
| W-01 | One-line install: `<script async src="…/widget.js" data-project="pk_…">`. Loads after the host page is interactive | Must (MVP) |
| W-02 | npm package (`@otto/widget`) with a framework-neutral core plus React and Vue wrappers. API: `init()`, `identify(user, account)`, `setContext(obj)`, `track(event, props)`, `open(opts)`, `close()`, `on(event, cb)` | Must (MVP) |
| W-03 | Launcher: floating Otto button (position configurable), or hidden so the host opens the widget from its own button via `open()` | Must (MVP) |
| W-04 | Renders inside Shadow DOM so host CSS and widget CSS never leak into each other | Must (MVP) |
| W-05 | ~~Theming per project~~ Dropped 2026-12-23: the widget always looks like Otto (Otto's colours and words, light only, the host's font) | — |
| W-06 | Feedback types: Bug, Idea, Question, Praise. The AI infers the type; the widget has no type buttons (2026-12-23), but the host can pass one to `open()` | Must (MVP) |
| W-07 | WCAG 2.2 AA: keyboard operable, screen-reader labels, focus trap and return, respects reduced motion | Must (MVP) |
| W-08 | Responsive on mobile web (bottom sheet under 640 px). Native iOS and Android SDKs are out of scope for MVP | Must (MVP) |
| W-09 | Works without sign-in. Anonymous by default; `identify()` links a user when the host provides one. No email field (2026-12-23). People can see what they sent from this browser under "Your feedback" | Must (MVP) |
| W-10 | Chrome extension for team mode: review any site (staging, localhost) with no install | Could (v2) |

### Capture (C)

| ID | Requirement | Priority |
| --- | --- | --- |
| C-01 | Screenshot of the current viewport, taken in the browser, with masked elements blurred before the image leaves the page | Must (MVP) |
| C-02 | Annotate the screenshot: arrow, box, freehand, text, and a blur tool for redaction | Should (v1) |
| C-03 | Element pinning: “point at it” mode attaches the clicked element’s CSS selector (XPath fallback), visible text, bounding box, and React or Vue component name when detectable | Must (MVP) |
| C-04 | Environment: URL and route, page title, browser, OS, viewport, pixel ratio, locale, timezone, app version or release (from `init` config) | Must (MVP) |
| C-05 | Console: last 50 errors and warnings, plus unhandled exceptions and promise rejections with stack traces | Must (MVP) |
| C-06 | Network: last 20 failed or slow (> 3 s) requests with method, URL (query values scrubbed), status and duration. No request or response bodies by default | Must (MVP) |
| C-07 | Action trail: last 30 user actions (clicks with selector and text, route changes, form submits, scroll to bottom). Typed values are never recorded | Must (MVP) |
| C-08 | User and account context from `identify()`: ID, name, email, plan, MRR, company, signup date, plus custom traits | Must (MVP) |
| C-09 | Voice note up to 60 s, transcribed server-side | Should (v1) |
| C-10 | Replay of the last ~30 s before the feedback, attached automatically with nothing to click. Records how the page changed (DOM events, for example with rrweb), not pixels, so typed values, password fields and `data-private` areas are masked as in screenshots. The team plays it from a dashboard link in the Linear issue. Lazy-loaded outside the 5 KB loader. Build only if pilots show issues stuck on "can't reproduce" despite the screenshot and trail. Replaces user-recorded screen video, which was rejected on 2026-12-23: video shows typed text and private areas, needs the browser's share dialog, doesn't work on phones, and gives the AI nothing it can use | Could (v2) |
| C-11 | File attachments: images and PDF, up to 10 MB each, 3 per submission | Should (v1) |
| C-12 | Offline queue: unsent submissions persist in IndexedDB and retry with backoff | Should (v1) |

### Proactive prompts (P)

| ID | Requirement | Priority |
| --- | --- | --- |
| P-01 | Friction detection, core: rage clicks (3+ clicks on one element within 1 s), repeated JS errors, and API calls failing right after a user action | Must (MVP) |
| P-02 | Friction detection, extended: dead clicks (no DOM or route change), form abandonment after validation errors, back-and-forth navigation loops, long idle on a step | Should (v1) |
| P-03 | Friction micro-prompt: a small, non-modal toast near the problem (“Something not working here?”). One tap opens the widget with the signal, element and errors already attached | Must (MVP) |
| P-04 | Moment-based prompts: a rule fires a one-question prompt (CSAT, NPS, CES, thumbs, or open text) after a `track()` event, such as finishing onboarding or using a new feature for the third time | Should (v1) |
| P-05 | Rule engine: target by URL pattern, event, user or account trait, segment, sample rate and delay; preview a rule against the last 7 days of events | Must (MVP) |
| P-06 | Fatigue guardrails: at most 1 proactive prompt per session and 1 per user per 7 days (configurable); a “don’t ask me again” option on every prompt; 30-day cool-down after a dismiss; never on URLs on a blocklist (checkout and payment by default). Rage clicks are the exception: they are asked about every time, because the person is stuck right now; only “don’t ask me again” and the blocklist stop them (2026-12-23) | Must (MVP) |
| P-07 | AI follow-up: if a submission scores below the actionability threshold, the widget asks one short, specific question before sending, with 2 or 3 answers to tap and room to type their own. The question must rest on what the person said or did (no invented names or numbers). The person can skip it (one question with tap answers since 2026-12-23; was up to 2 typed questions) | Must (MVP) |
| P-08 | Known-issue suggestions: when the person presses Send, show the best matching open issue from the same project (“Looks like others reported this too”), described by a short neutral line the AI writes (never the Linear title, names or numbers). “Yes, that’s it” adds the feedback to that issue as a Customer Request, with no follow-up question; “No, it’s different” goes on as usual, and the pipeline never merges into that issue. Only issues Otto sent or merged feedback into, never completed or canceled ones. Checked in the same call as P-07 (built 2026-12-23; was “while they type, up to 3”) | Must (MVP) |
| P-09 | Release check-in: after a linked issue ships, ask the users who reported it whether it works for them now | Could (v2) |

### AI processing (A)

Detailed in the AI pipeline section.

| ID | Requirement | Priority |
| --- | --- | --- |
| A-01 | Classify each submission: type, product area, sentiment, language | Must (MVP) |
| A-02 | Draft a structured issue: title, one-line summary, steps to reproduce (from the action trail), expected vs actual, environment, evidence links | Must (MVP) |
| A-03 | Score severity and map it to Linear priority, weighting by users affected and account value | Must (MVP) |
| A-04 | Detect duplicates against open submissions and open Linear issues; merge instead of creating new issues | Must (MVP) |
| A-05 | Detect and redact PII (emails, phone numbers, card numbers, ID numbers, tokens) in text, console and network data before storage | Must (MVP) |
| A-06 | Filter spam, abuse and empty submissions | Must (MVP) |
| A-07 | Cluster submissions into themes and send a weekly digest of rising themes | Should (v1) |
| A-08 | Translate non-English feedback into the workspace language, keeping the original | Should (v1) |

### Linear integration (L)

Detailed in the Linear integration section.

| ID | Requirement | Priority |
| --- | --- | --- |
| L-01 | Connect a Linear workspace through OAuth and choose default team(s) | Must (MVP) |
| L-02 | Create issues in the team’s Triage, with labels, priority, screenshot and evidence | Must (MVP) |
| L-03 | Attach duplicates as Customer Requests on the existing issue | Must (MVP) |
| L-04 | Two-way sync: Linear status, assignee and comments flow back by webhook | Must (MVP) |
| L-05 | Map host accounts to Linear Customers (with revenue and tier) | Should (v1) |
| L-06 | Routing rules: product area or URL pattern sets team, project, labels and assignee | Should (v1) |

### Dashboard (D)

| ID | Requirement | Priority |
| --- | --- | --- |
| D-01 | Inbox of all submissions with AI summary, type, severity, account, and status (New, Needs info, Sent to Linear, Merged, Ignored); filter, search, bulk actions | Must (MVP) |
| D-02 | Submission detail: screenshot with annotations, pinned element, console, network, action trail, user and account context, AI draft, Linear link, edit history | Must (MVP) |
| D-03 | Auto-send: every report that passes AI screening goes straight to Linear, with no approval step. A setting to require approval can be added later | Must (MVP) |
| D-04 | Settings: install snippet, allowed domains, Linear connection, prompt rules, privacy masks, button position, data retention | Must (MVP) |
| D-05 | Insights: volume over time, top themes, most-affected accounts, prompt response rates, time to resolution | Should (v1) |
| D-06 | Workspaces, members and roles (Owner, Admin, Member) with sign-in by email link or Google | Must (MVP) |
| D-07 | ~~Reply to a reporter from the dashboard by email~~ Dropped 2026-12-23: Otto never writes back to reporters | — |

### Notifications (N)

| ID | Requirement | Priority |
| --- | --- | --- |
| N-01 | Slack: post high-severity submissions as they arrive, plus a daily digest | Should (v1) |
| N-02 | ~~Tell reporters when a linked Linear issue is completed~~ Dropped 2026-12-23: Otto never writes back to reporters | — |
| N-03 | Confirm receipt in the widget, with a short reference and what happens next | Must (MVP) |

### Developer and agent access (M)

| ID | Requirement | Priority |
| --- | --- | --- |
| M-01 | REST API for submissions plus outbound webhooks (`submission.created`, `submission.updated`) | Should (v1) |
| M-02 | MCP server so coding agents (Claude Code, Cursor) can pull a submission’s full context from a Linear issue link | Could (v2) |

## Linear integration spec

Linear is the system of record: every actionable submission ends up as either a new issue in Triage or a Customer Request on an existing issue, and Linear’s status drives what the reporter is told.

### Connection

- OAuth 2.0 app (actor = app, so issues show as created by the product, with the reporter named in the body). Scopes: `read`, `write`, `issues:create`, `comments:create`.
- On connect, the admin picks default team(s) and whether new issues land in Triage (recommended) or a chosen state.
- Use the official `@linear/sdk` against the GraphQL API at `api.linear.app/graphql`. Respect rate limits with a queue and retry with backoff.
- Store tokens encrypted at rest; support disconnect and token refresh.

### Creating an issue (new problem)

| Linear field | Source |
| --- | --- |
| Title | AI title, ≤ 80 characters, imperative and specific (“Export to CSV fails on filtered reports”) |
| Description (markdown) | AI summary, steps to reproduce, expected vs actual, environment table, top console error, the reporter’s original words quoted, link to the full submission |
| Team, project | Routing rules (L-06), else the default team |
| Priority | Severity score mapped: Critical → Urgent, High → High, Medium → Medium, Low → Low |
| Labels | Type (Bug, Idea, Question), product area, `source:feedback`, `proactive` when it came from a prompt |
| Attachments | Screenshot (uploaded via file upload), plus a link attachment back to the submission in our dashboard (so Linear shows a rich card) |
| Customer Request | One Customer Request per reporter, linked to the Linear Customer for their account (created if missing), with their words as the request body |

### Merging a duplicate (known problem)

- When the AI matches an open Linear issue above the merge threshold, it does not create an issue. It adds a Customer Request to that issue with the new reporter’s words and a link to the submission, using Linear’s [Customer Request API](https://linear.app/developers/managing-customers) (`customerNeedCreate`).
- New evidence that adds something (a different browser, a new error) is also posted as a comment on the issue.
- Between the merge and suggest thresholds, Otto still creates a new issue, labels it `possible-duplicate` and links it as related to the closest match, so the team can merge it in Linear with one click.
- The number of Customer Requests becomes the issue’s demand signal, which Linear already uses to sort by customer impact.

### Two-way sync

- Subscribe to Linear webhooks for `Issue`, `Comment`, `CustomerNeed` and `Attachment`; verify the signature on every delivery.
- Issue state changes update every linked submission. Reporters are never told (N-02 dropped).
- If someone in Linear marks our issue as a duplicate of another, move all linked submissions and Customer Requests to the canonical issue.
- Nightly reconciliation job catches missed webhooks.

### Customers

- `identify(user, account)` maps the host’s account to a Linear Customer by external ID; plan, MRR and tier are synced as customer attributes so Linear can sort issues by revenue affected.
- Anonymous reporters are attached as Customer Requests without a Customer.

## AI pipeline spec

Each submission runs through six stages in a background job, finishing in under 20 s at p95 so the triager sees a ready-to-send draft almost immediately; only the follow-up step runs live in the widget.

### Stages

1. **Redact.** Deterministic PII scrub (regex plus a library such as Microsoft Presidio) on text, console, network URLs and the action trail. Runs before anything is stored or sent to a model. Screenshots were already masked in the browser (C-01).
2. **Screen.** Drop spam, abuse and empty submissions (A-06). Cheap model or rules.
3. **Understand.** One structured-output LLM call (JSON schema) returns: type, product area, sentiment, language, actionability score 0–1, missing information, severity with reasons, and a draft issue (title, summary, repro steps, expected vs actual). Input: the user’s words, transcribed voice, screenshot (vision), pinned element, console, network and action trail.
4. **Follow up (live).** If actionability < 0.6 and the user is still in the widget, generate up to 2 questions aimed at the missing information (“Which report were you exporting?”). Answers re-run stage 3.
5. **Deduplicate.** Embed the title plus summary; vector search against open submissions and synced open Linear issues in the same workspace. Top 5 candidates go to an LLM judge that answers same problem, related, or different. Similarity ≥ 0.90 and judge “same” → auto-merge; 0.75 to 0.90 → new issue labelled possible-duplicate and linked as related to the closest match; below → new.
6. **Prioritise and route.** Severity combined with users affected (count of merged reports) and account value (MRR) gives a priority. Routing rules pick team, project and labels. Then it goes straight to Linear (D-03).

### Severity rubric

| Level | Definition | Linear priority |
| --- | --- | --- |
| Critical | Data loss, security problem, payments broken, or a core flow blocked for many users | Urgent |
| High | Core flow blocked for one user or account, or a major feature broken with no workaround | High |
| Medium | Feature broken but a workaround exists, or a confusing flow that slows users down | Medium |
| Low | Cosmetic issue, copy, minor polish, or a nice-to-have idea | Low |

### Proactive trigger logic

- Friction signals are detected in the browser with simple, explainable rules (P-01, P-02). No model runs in the browser.
- Each signal has a score; a prompt shows only if the score passes a threshold and the fatigue guardrails (P-06) allow it.
- Signals are also logged (even when no prompt shows), so the dashboard can show “friction hotspots” by page and element: a cheap, useful insight before any feedback is written.

### Guardrails

- Models never see unredacted PII; prompts and outputs are logged with the redacted input for debugging.
- Model output is schema-validated; on failure, retry once, then fall back to the raw submission with a “needs triage” label.
- The AI never invents repro steps: steps must cite actions in the trail or words in the report.
- No customer data is used to train models. Use providers with zero data retention.
- Per-workspace monthly token budget with alerts; cache embeddings.
- Evaluation set of 200 labelled submissions in CI to track classification accuracy and duplicate precision when prompts or models change.

Suggested models: Claude Sonnet for stage 3 and the duplicate judge, Claude Haiku for screening and follow-up questions, any good embedding model (for example Voyage or OpenAI `text-embedding-3-small`) with pgvector.

## Non-functional requirements

The widget runs on other people’s production sites, so performance, privacy and security limits are hard requirements, enforced in CI where possible.

| Area | Requirement |
| --- | --- |
| Bundle size | Loader < 5 KB gzipped; full widget < 30 KB gzipped, lazy-loaded on first open or first prompt; screenshot and annotation code loaded only when used |
| Host performance | < 50 ms main-thread time on load; listeners passive; ring buffers for console, network and trail capped in memory; no layout shift |
| Resilience | The widget never throws into the host page; all errors are caught and reported to our own error tracking; the host works if our API is down |
| API latency | Submission accepted < 300 ms p95; AI draft ready < 20 s p95 |
| Availability | 99.9% for the ingest API; ingest stays up if AI providers or Linear are down (queue and retry) |
| Privacy by default | Inputs, password fields and any element with `data-private` are masked in screenshots and never captured in the trail; request bodies off; query values scrubbed |
| Consent | `init({ consent: false })` mode captures nothing until the host grants consent (and no proactive prompts until then). Prompts are otherwise always on (decided 2026-12-23) |
| Compliance | Designed for GDPR and South Africa’s POPIA: data processing agreement, data export and deletion per reporter, configurable retention (default 12 months), EU data region option |
| Security | Public project key only allows submit; domain allowlist checked by origin; rate limits per IP and per project; signed upload URLs; tokens encrypted at rest; row-level tenant isolation; webhook signatures verified |
| Accessibility | Widget and dashboard meet WCAG 2.2 AA |
| Browser support | Last 2 versions of Chrome, Edge, Firefox and Safari, including iOS Safari and Android Chrome |
| Localisation | Widget strings in English at launch; i18n-ready with locale files |
| Observability | Structured logs, traces across ingest → AI → Linear, per-workspace usage metering |

## Architecture and data model

A TypeScript monorepo with four deployables (widget, ingest API, worker, dashboard) on one Postgres database keeps the build simple enough for Claude Code to own end to end.

```mermaid
flowchart LR
  W[Widget SDK on host site] -- submit --> API[Ingest API: key, origin, rate limits]
  API -- signed upload URLs --> R2[(File storage R2)]
  API --> DB[(Postgres + pgvector)]
  DASH[Dashboard for triagers] <--> DB
  DB -- queued jobs --> WK[Worker: durable jobs]
  WK -- AI calls --> AI[AI models: Claude, embeddings]
  WK -- create, merge --> LIN[Linear]
  LIN -- webhooks --> API
```

The worker is the only part that calls AI models and creates or merges Linear issues; Linear’s webhooks come back through the ingest API, so status changes reach the dashboard without polling.

### Suggested stack

| Layer | Choice | Why |
| --- | --- | --- |
| Monorepo | pnpm workspaces + Turborepo | Shared types between widget, API and dashboard |
| Widget | Preact + Vite library build, Shadow DOM, `html-to-image` or `modern-screenshot` for capture | Small bundle, React-like code |
| Dashboard | Next.js (App Router) + Tailwind + shadcn/ui | Fast to build, easy to theme with an AUX design system later |
| API | Next.js route handlers or Hono on the edge for ingest | One public endpoint, low latency |
| Database | Postgres (Neon or Supabase) with pgvector, Drizzle ORM | One store for data and embeddings |
| Jobs | Inngest or Trigger.dev | Durable AI and Linear steps with retries |
| File storage | S3-compatible (Cloudflare R2) with signed URLs | Cheap screenshots and replays |
| Auth | Better Auth or Clerk (email link, Google) | Workspaces and roles out of the box |
| AI | Anthropic API (Sonnet, Haiku), an embedding model, Whisper-class transcription | See AI pipeline |
| Email | Resend | Dashboard sign-in links (never to reporters) |
| Testing | Vitest, Playwright (widget on a sample host app), eval set for AI |  |

### Core entities

| Entity | Key fields |
| --- | --- |
| Workspace | id, name, plan, region, retention\_days, review\_mode, ai\_budget |
| Project | id, workspace\_id, public\_key, allowed\_domains\[\], branding, privacy\_masks |
| Member | id, workspace\_id, user\_id, role |
| Reporter | id, project\_id, external\_id, email, name, traits (jsonb), account\_id |
| Account | id, project\_id, external\_id, name, plan, mrr, linear\_customer\_id |
| Submission | id, project\_id, reporter\_id, type, text, original\_text, language, status, source (manual, friction, moment), url, created\_at |
| Evidence | submission\_id, screenshot\_url, annotations (jsonb), element (jsonb), console (jsonb), network (jsonb), trail (jsonb), env (jsonb), voice\_url, transcript |
| AiResult | submission\_id, model, title, summary, repro\_steps, severity, area, sentiment, actionability, embedding (vector), raw (jsonb) |
| Cluster | id, project\_id, theme, linear\_issue\_id, submission\_count, last\_seen\_at |
| LinearLink | submission\_id, linear\_issue\_id, linear\_identifier, customer\_need\_id, state, synced\_at |
| PromptRule | id, project\_id, kind (friction, moment), conditions (jsonb), question, sample\_rate, active |
| PromptEvent | id, rule\_id, reporter\_id, shown\_at, outcome (answered, dismissed, muted) |
| FrictionSignal | id, project\_id, kind, url, selector, count, last\_seen\_at |
| Notification | id, reporter\_id, submission\_id, channel, kind, sent\_at |

## Roadmap

Ship in three phases, each gated by real use: the MVP proves the capture-to-Linear loop, v1 adds the proactive and insight features, and v2 widens reach. Durations are suggestions for a Claude Code-assisted build.

| Phase | Timing (suggested) | Scope | Gate to next phase |
| --- | --- | --- | --- |
| MVP: the loop | Weeks 1 to 6 | Widget and context capture; AI drafts and dedupe; Linear issues and Customer Requests; core friction prompts | Live on AUX's own site for two weeks with success metrics on track |
| v1: proactive | Weeks 7 to 12 | Annotation and voice notes; moment-based prompts; routing, Slack, insights | Three pilot products in production |
| v2: reach | After pilots | Chrome extension; short replay before feedback (C-10), if pilots need it; MCP server for coding agents; native SDKs; Jira and GitHub |  |

The first gate is running on AUX’s own site for two weeks with the success metrics on track; the second is three pilot products using it in production.

## Open questions

- [ ] Domain and trademark check for Otto: several software products already use the name.
- [ ] Which Linear plan do target customers have? Customer Requests and Customers need to be enabled in the workspace.
- [ ] Pricing model: per seat, per submission volume, or per tracked user?
- [ ] Data region: EU (Frankfurt) recommended for launch. Confirm it, and sign each vendor’s data processing agreement.
- [ ] Should end users see a public status for their reports (a lightweight “my feedback” page)?
- [ ] First pilot sites: AUX’s own website, and which client products?

## Claude Code build brief

This section is written to be pasted into the repo’s `CLAUDE.md`, so each session starts with the same rules.

**Build order (one milestone per pull request):**

1. Monorepo scaffold, shared `types` package, Postgres schema and migrations for the core entities, seed data.
2. Ingest API: `POST /v1/submissions` with public-key and origin checks, signed upload URLs, rate limiting.
3. Widget core: loader, Shadow DOM shell, launcher, form, `init`/`identify`/`open`, context capture (C-01, C-03 to C-08) with ring buffers and masking. A sample host app (`apps/playground`) for Playwright tests.
4. Worker: redact → screen → understand → deduplicate → prioritise, with the eval set wired into CI.
5. Dashboard: auth, workspace and project setup, install snippet, inbox and submission detail.
6. Linear: OAuth, issue creation with attachments, Customer Requests, webhooks, reconciliation job.
7. Live AI follow-up in the widget (P-07), then friction detection and micro-prompts with guardrails (P-01, P-03, P-05, P-06).
8. Hardening: bundle budget, Lighthouse, accessibility audit. (Reporter notifications, N-02, dropped 2026-12-23.)

**Rules for every session:**

- Reference requirement IDs (for example `C-05`) in commit messages and PR titles.
- The widget must never throw into the host page; wrap every entry point.
- Never capture typed input values or request bodies; add a test whenever capture code changes.
- Fail CI if the widget bundle exceeds its size budget.
- All AI calls go through one `ai` package with schema-validated output, logging and a token budget.
- All Linear calls go through one `linear` package using `@linear/sdk`, with a rate-limited queue.
- Write a Playwright test for each user flow in this doc before calling a milestone done.

## Sources

- [Feedbaq](https://feedbaq.to/)
- [crrt: how it works](https://crrt.ai/#how-it-works)
- [Linear: Managing customers (Customer Request API)](https://linear.app/developers/managing-customers)
- [Linear: Webhooks](https://linear.app/developers/webhooks)
