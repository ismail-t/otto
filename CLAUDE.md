# Otto

Otto is an embeddable, proactive user-feedback widget for SaaS products and websites. It captures what users say plus what they were doing, uses AI to turn each report into a clean, deduplicated Linear issue (or a Customer Request on an existing one). It always looks like Otto, on every site, and never writes back to the person who sent feedback.

**The full spec is `docs/PRD.md`. Read it before starting any milestone.** Requirement IDs (W-01, C-05, L-03 …) come from there.

## Decisions

- **Not for sale yet.** Otto is an internal AUX tool for now. Build no billing, plans, pricing pages or public sign-up. Keep the `workspace_id` data model anyway (AUX will run Otto on several client products), so selling it later is not a rewrite.
- **No approval step.** Every report that passes AI screening goes straight to Linear (D-03). Possible duplicates (similarity 0.75 to 0.90) still become new issues, labelled `possible-duplicate` and linked as related to the closest match. The dashboard inbox is for viewing, searching and settings, not approving.
- **No messages to the person who sent feedback.** Otto never tells them when it's fixed (N-02 dropped), never emails them, and the widget has no email field. The confirmation in the widget (N-03) stays.
- **Data region: EU (Frankfurt), pending confirmation.** Use `eu-central-1` (or the provider's Frankfurt region) for Postgres, and the EU jurisdiction for R2. Never hard-code a region: read it from env so it can move later.

## Stack

- pnpm workspaces + Turborepo, TypeScript everywhere (strict)
- `apps/widget`: Preact + Vite library build, Shadow DOM
- `apps/dashboard`: Next.js App Router, Tailwind, shadcn/ui (also hosts the API routes)
- `apps/worker`: Inngest (or Trigger.dev) functions
- `apps/playground`: sample host app for Playwright tests
- `packages/db`: Postgres + pgvector, Drizzle ORM, migrations
- `packages/types`: shared types and zod schemas (widget ↔ API ↔ worker)
- `packages/ai`: every model call goes through here
- `packages/linear`: every Linear call goes through here (`@linear/sdk`)
- Storage: Cloudflare R2 (S3 API) with signed URLs · Email: Resend · Auth: Better Auth or Clerk

## Build order (one milestone per pull request)

1. Monorepo scaffold, `types`, Postgres schema and migrations for the core entities, seed data.
2. Ingest API: `POST /v1/submissions` with public-key and origin checks, signed upload URLs, rate limiting.
3. Widget core: loader, Shadow DOM shell, launcher, form, `init` / `identify` / `open`, context capture (C-01, C-03 to C-08) with ring buffers and masking. Playground app + Playwright tests.
4. Worker: redact → screen → understand → deduplicate → prioritise, with the AI eval set wired into CI.
5. Dashboard: auth (AUX team only), workspace and project setup, install snippet, inbox, submission detail.
6. Linear: OAuth, issue creation with attachments, Customer Requests, webhooks, reconciliation job.
7. Live AI follow-up in the widget (P-07), then friction detection and micro-prompts with guardrails (P-01, P-03, P-05, P-06).
8. Hardening: bundle budget, Lighthouse, accessibility audit. (Reporter notifications, N-02, were dropped on 2026-12-23.)

Start each milestone by proposing a short plan and listing questions. Wait for approval before writing code. End each milestone with tests passing and a short summary of what to check by hand.

## Rules

- Reference requirement IDs in commit messages and PR titles (for example `feat(widget): console capture [C-05]`).
- The widget must never throw into the host page. Wrap every entry point and listener; report our own errors to our own logging.
- Never capture typed input values, password fields, elements marked `data-private`, or request/response bodies. Add or update a test whenever capture code changes.
- Widget budgets, enforced in CI: loader < 5 KB gzipped, full widget < 30 KB gzipped (lazy-loaded), friction watcher < 4 KB gzipped (lazy, prompts on only), < 50 ms main-thread time on load.
- All AI calls go through `packages/ai`: schema-validated output (zod), one retry then fall back, logged with redacted input, per-workspace token budget. Models never see unredacted PII.
- The AI must not invent reproduction steps: steps must cite actions from the trail or words from the report.
- All Linear calls go through `packages/linear`, behind a rate-limited queue with retries. Verify every webhook signature.
- Every table carries `workspace_id`; every query is scoped to it.
- Secrets live in `.env.local` (never committed). Keep `.env.example` up to date when adding a variable.
- Write a Playwright test for each user flow in `docs/PRD.md` before calling a milestone done.
- Accessibility: widget and dashboard meet WCAG 2.2 AA.

## Commands

Node 24 (`nvm use`), pnpm 10. Run from the repo root.

- `pnpm check`: lint, typecheck and test, the same as CI
- `pnpm lint` / `pnpm format`: Biome (lint fails on warnings)
- `pnpm typecheck`, `pnpm test`: through Turborepo
- `pnpm db:generate`: write a SQL migration after changing `packages/db/src/schema`. Commit it; CI fails if the schema and migrations disagree
- `pnpm db:migrate`, `pnpm db:seed`: apply migrations and load seed data (uses `DATABASE_URL_DIRECT`, else `DATABASE_URL`)
- `pnpm db:reset`: drop, migrate, seed. Refuses a non-local database unless `OTTO_ALLOW_DB_RESET=1`
- `pnpm db:studio`: Drizzle Studio
- `pnpm dev`: dashboard and ingest API on http://localhost:3000 (`/v1/*`)
- `pnpm smoke:ingest`: real HTTP checks against a running server (`SMOKE_URL` to point elsewhere). Writes rows marked `[smoke test]`
- `pnpm --filter @otto/widget build`: build the widget and enforce the bundle budgets (fails if over)
- `pnpm e2e`: build the widget, then run Playwright against `apps/playground` with an in-memory API, and against the dashboard on an in-memory Postgres (`apps/dashboard/e2e/db-server.ts`), with fake AI, a fake Linear (`e2e/linear-server.ts`) and local files (no Neon, no R2, no Linear, no cost). Widget specs run in Chromium, Firefox and WebKit (desktop and phone; WebKit is skipped on macOS 14 or older, CI runs it). `host-performance.spec.ts` fails if Otto adds 50 ms or more of main-thread time (CPU slowed 4×), shifts the layout, or adds a blocking scroll listener. First time: `pnpm --filter @otto/playground exec playwright install chromium firefox webkit`
- `pnpm dev` dashboard sign-in: enter an `AUTH_ALLOWED_EMAIL_DOMAINS` address; until Resend (M8), the sign-in link is printed in the dashboard's terminal
- `pnpm dev` also starts the playground on http://localhost:5173, a sample host app loading the widget from the dashboard on :3000
- `pnpm dev` also starts the Inngest dev server (http://localhost:8288), which runs the AI pipeline served at `/api/inngest`. Needs `INNGEST_DEV=1`
- `pnpm eval` (also a manual GitHub Action, never automatic): run the 200 labelled reports in `packages/ai/eval/cases.jsonl` through the real models and fail below the quality bars (costs a few dollars; needs `ANTHROPIC_API_KEY` and `EMBEDDINGS_API_KEY`). `pnpm eval -- --fake` checks the harness for free

Database tests run on PGlite (in-process Postgres with pgvector), so they need no database or Docker.

## Conventions

- Internal packages export TypeScript source directly (no build step). Apps compile them.
- Widget code imports `@otto/types` only, never `@otto/types/schemas` (zod would blow the bundle budget).
- Query workspace-scoped tables with `inWorkspace(table, workspaceId, ...)` from `@otto/db`. Child tables reference parents through `(workspace_id, parent_id)` foreign keys; keep that pattern for new tables (a test enforces it).
- Enum-like columns are `text` with a CHECK constraint built from the constants in `@otto/types`. Add values there, then `pnpm db:generate`.
- Store storage object keys, never signed URLs.
- Approved tables without `workspace_id`: `workspaces`, `users`, the Better Auth tables (`auth_sessions`, `auth_accounts`, `auth_verifications`) and `rate_limits`. Any other exception needs approval.
- Dashboard access: every signed-in user with an allowed email domain sees every workspace (no per-workspace roles yet). Pages and server actions start with `requireUser()`; data code lives in `apps/dashboard/src/server` and takes `(db, workspaceId, ...)`, unit-tested on PGlite.
- Without R2, development stores files on disk (`@otto/storage/local`), served with signed URLs at `/api/files`. Never in production.
- Ingest API code lives in `packages/ingest` (Hono), mounted by `apps/dashboard/src/app/v1/[[...route]]/route.ts`. Test it with `app.request()`, not a server.
- PII redaction lives in `packages/redact`. Ingest redacts before storing; the worker must redact again before any model call.
- The worker (`apps/worker`) never sends the reporter's name, email or traits to a model, only the account's plan. Inngest event data and step results hold IDs, scores and codes only (Inngest stores them outside the EU).
- Without API keys, `packages/ai` uses deterministic fake providers, so tests and local dev cost nothing. Model inputs and outputs are logged, redacted, in the `ai_calls` table, which is also the token budget ledger.
- Never log submission content or raw IPs. Log IDs, counts and error codes.
- Widget: `src/core` is the loader (capture, launcher, API; every byte counts against 5 KB); `src/ui` is the lazy panel (Preact + Tailwind compiled into the shadow root). Wrap every entry point and listener with `guard()` or the UI's `act()`.
- Widget sizes are in px, never rem: the host's root font size must not change the widget. The look and tokens are in `docs/DESIGN.md`. The widget always looks like Otto: no project name, colour, logo or wording in it. A project only sets the button's position or hides it (`branding.launcher`).
- The dashboard serves the widget at `/w/v1/` from a git-ignored copy (`apps/dashboard/scripts/copy-widget.ts`, run by its `dev` and `build`).
- Linear: `packages/linear` holds OAuth, the GraphQL calls (`LinearApi`, wrapped by `retrying()`), webhook checks and the issue text. Tests use its fake Linear (`@otto/linear/testing`), never the real API. The worker's `apps/worker/src/linear.ts` sends reports and syncs issues; Inngest gives the per-workspace queue (concurrency 1, throttled).
- Every Linear object Otto creates gets an ID from `linearIdFor(kind, submissionId)`, so a retried send never makes a second issue, comment or customer request.
- Linear tokens are encrypted (`encryptSecret`, `ENCRYPTION_KEY`) and never leave the server. Issue text never includes the reporter's email. Linear issue text is redacted before it is embedded.
- Only reports created after a workspace connected Linear are sent automatically; older ones have a "Send to Linear" button. Merges become Customer Requests, or comments when the Linear plan has none (`linear_connections.customer_requests`).
- Proactive prompts and AI follow-up questions are always on, with no setting to turn them off (user decision). A project without active rules uses `DEFAULT_PROMPT_RULE` (its events store a null `rule_id`); the limits are the defaults in `PromptSettings`. The watcher (`apps/widget/src/watch`) loads 3 s after the page, when `/v1/config` has `prompts` (always, unless the API is unreachable); it detects P-01 signals from the loader's buffers plus its own click listener, never imports the panel, and asks the UI to show the toast through `core.ui()`. Rage clicks (`ALWAYS_ASK_KIND`) skip the frequency limits and are asked about every time; only "Don't ask again" and the page blocklist stop them. Limits are checked in the browser and again by `POST /v1/prompts`, which records the `prompt_events` row; the server's check is the one that counts.
- On Send, `POST /v1/followups` asks the worker's `checkDraft` for both the P-07 question (one, with tap choices) and the best open-issue match (P-08). Matches use only open issues with an Otto link in the same project, shown by `ai_results.public_title` (an AI-written neutral line, checked by `publicLine`), never the Linear title. The answer is stored on the submission (`known_issue_id`, `known_issue_same`): `same` merges into that issue without a judge call; `false` keeps the pipeline from merging into it.
- Friction signals are stored per day as host and path with ID-like segments replaced (`hotspotUrl`); never store queries. Repeated errors keep their message, redacted, with long numbers and IDs replaced (`signalError`).
- Friction goes to Linear, not a dashboard page: once a day `apps/worker/src/friction.ts` turns every page and element (or error message) over `FRICTION_ISSUES.threshold` in the last week into a Linear issue labelled `friction`, comments at most weekly while it continues, and opens a new linked issue if it comes back after closing. `friction_issues` maps each hotspot to its issue. Only days since Linear was connected count.
- Dashboard background work goes through `getRuntime().jobs` (Inngest events). `OTTO_RUN_JOBS_INLINE=1` runs it inside the request, for e2e only.
- Queries the e2e database answers over its socket must not return `vector` columns (the socket stalls); select the columns you need.
