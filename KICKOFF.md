# Otto: starting the build with Claude Code

## 1. Set up the repo

1. Create an empty GitHub repo (for example `otto`) and clone it.
2. Copy these into the repo root:
   - `CLAUDE.md`
   - `.env.example`
   - `docs/PRD.md`
3. Check the **Decisions** at the top of `CLAUDE.md` (internal tool, no approval step, EU Frankfurt region). Create your database and storage in that region.
4. Copy `.env.example` to `.env.local` and fill in the values for milestone 1 (just `DATABASE_URL` to start). Add the others as each milestone needs them.
5. Commit and open Claude Code in the repo.

## 2. Accounts to create (Claude Code can't sign up for these)

| Service | What for | Needed by |
| --- | --- | --- |
| GitHub | The repo | Start |
| Neon or Supabase | Postgres with pgvector | Milestone 1 |
| Cloudflare R2 | Screenshots and files | Milestone 2 |
| Anthropic API | AI steps | Milestone 4 |
| Voyage (or OpenAI) | Embeddings for duplicate detection | Milestone 4 |
| Inngest | Background jobs | Milestone 4 |
| Better Auth or Clerk, plus a Google OAuth client | Dashboard sign-in | Milestone 5 |
| A test Linear workspace + an OAuth app in it | Linear integration without touching real backlogs | Milestone 6 |
| Resend, with a verified sending domain | Emails to reporters | Milestone 8 |

Never paste keys into the chat. Put them in `.env.local`.

## 3. First prompt

> Read CLAUDE.md and docs/PRD.md. For milestone 1, propose the repo structure, the Drizzle schema for the core entities, and the scripts you'll add. List any questions or gaps in the spec. Don't write code until I approve the plan.

## 4. Each milestone after that

> Start milestone N from CLAUDE.md. Propose a plan referencing requirement IDs, then wait for approval.

When it's done:

> Run the tests, then tell me what to check by hand and what's left for this milestone.

## 5. Things to give it along the way

- **Design direction for the widget** before milestone 3: a Figma link, brand tokens, or screenshots of the look you want.
- **A staging site** for real-world testing after milestone 3 (the AUX website is a good first host).
- **20 to 30 real-looking feedback examples** (good, vague, duplicate, spam) before milestone 4, to seed the AI eval set.
