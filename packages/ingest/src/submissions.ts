import {
  type Database,
  evidence,
  generateRef,
  hostAccounts,
  inWorkspace,
  PG_FOREIGN_KEY_VIOLATION,
  PG_UNIQUE_VIOLATION,
  pgErrorInfo,
  promptEvents,
  reporters,
  submissionEvents,
  submissions,
} from '@otto/db';
import type { RedactionCounts } from '@otto/redact';
import type { SubmissionReceipt } from '@otto/types';
import type { SubmissionPayload } from '@otto/types/schemas';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { IngestError } from './errors';
import type { ProjectInfo } from './projects';

export interface NewSubmission {
  project: ProjectInfo;
  /** Already validated and redacted. */
  payload: SubmissionPayload;
  redactions: RedactionCounts;
}

export interface CreateResult {
  receipt: SubmissionReceipt;
  /** False when `clientId` matched an earlier submission (a retry). */
  created: boolean;
}

const MAX_REF_ATTEMPTS = 5;

/** Drops undefined values, so an upsert never overwrites a known value with nothing. */
function defined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/**
 * Stores a submission with its evidence, reporter and account in one
 * transaction. Idempotent on (project, clientId).
 */
export async function createSubmission(
  db: Database,
  input: NewSubmission,
  now: Date,
): Promise<CreateResult> {
  for (let attempt = 0; attempt < MAX_REF_ATTEMPTS; attempt++) {
    try {
      return await insertSubmission(db, input, now);
    } catch (err) {
      const pg = pgErrorInfo(err);
      if (
        pg?.code === PG_UNIQUE_VIOLATION &&
        pg.constraint === 'submissions_project_client_unique'
      ) {
        const existing = await findByClientId(db, input.project, input.payload.clientId);
        if (existing) return { receipt: existing, created: false };
      }
      if (
        pg?.code === PG_UNIQUE_VIOLATION &&
        pg.constraint === 'submissions_workspace_ref_unique'
      ) {
        continue; // rare ref collision: try another
      }
      if (
        pg?.code === PG_FOREIGN_KEY_VIOLATION &&
        pg.constraint === 'submissions_prompt_event_fk'
      ) {
        throw new IngestError(
          400,
          'invalid_prompt_event',
          'promptEventId does not match a prompt shown in this workspace.',
        );
      }
      throw err;
    }
  }
  throw new Error('Could not allocate a unique submission reference.');
}

async function findByClientId(
  db: Database,
  project: ProjectInfo,
  clientId: string,
): Promise<SubmissionReceipt | undefined> {
  const [row] = await db
    .select({ id: submissions.id, ref: submissions.ref, status: submissions.status })
    .from(submissions)
    .where(
      and(
        eq(submissions.workspaceId, project.workspaceId),
        eq(submissions.projectId, project.id),
        eq(submissions.clientId, clientId),
      ),
    )
    .limit(1);
  return row;
}

async function insertSubmission(
  db: Database,
  input: NewSubmission,
  now: Date,
): Promise<CreateResult> {
  const { project, payload: p } = input;
  const scope = { workspaceId: project.workspaceId, projectId: project.id };

  return db.transaction(async (tx) => {
    // Host account (C-08)
    let hostAccountId: string | undefined;
    if (p.account) {
      const fields = defined({
        name: p.account.name,
        plan: p.account.plan,
        mrrCents: p.account.mrrCents,
        currency: p.account.currency,
        traits: p.account.traits,
      });
      const [account] = await tx
        .insert(hostAccounts)
        .values({ ...scope, externalId: p.account.id, ...fields })
        .onConflictDoUpdate({
          target: [hostAccounts.projectId, hostAccounts.externalId],
          set: { ...fields, updatedAt: now },
        })
        .returning({ id: hostAccounts.id });
      hostAccountId = account?.id;
    }

    // Reporter (W-09): identified by identify(), else anonymous.
    let reporterId: string | undefined;
    const identity = p.user
      ? ({ externalId: p.user.id } as const)
      : p.anonymousId
        ? ({ anonymousId: p.anonymousId } as const)
        : p.email
          ? ({ anonymousId: `srv_${uuidv7()}` } as const)
          : undefined;
    if (identity) {
      const fields = defined({
        email: p.user?.email ?? p.email,
        name: p.user?.name,
        traits: p.user?.traits,
        signedUpAt: p.user?.signedUpAt ? new Date(p.user.signedUpAt) : undefined,
        hostAccountId,
      });
      const target =
        'externalId' in identity
          ? [reporters.projectId, reporters.externalId]
          : [reporters.projectId, reporters.anonymousId];
      const [reporter] = await tx
        .insert(reporters)
        .values({ ...scope, ...identity, ...fields, lastSeenAt: now })
        .onConflictDoUpdate({ target, set: { ...fields, lastSeenAt: now, updatedAt: now } })
        .returning({ id: reporters.id });
      reporterId = reporter?.id;
    }

    const id = uuidv7();
    const ref = generateRef();
    await tx.insert(submissions).values({
      id,
      ...scope,
      reporterId,
      ref,
      clientId: p.clientId,
      type: p.type,
      typeSource: p.type ? 'user' : undefined,
      text: p.text,
      status: 'new',
      source: p.source,
      promptEventId: p.promptEventId,
      url: p.evidence.env.url,
      followups: p.followups,
      knownIssueId: p.knownIssue?.id,
      knownIssueSame: p.knownIssue?.same,
      createdAt: now,
      updatedAt: now,
    });

    await tx.insert(evidence).values({
      submissionId: id,
      workspaceId: project.workspaceId,
      screenshotKey: p.screenshotKey,
      annotations: p.evidence.annotations,
      element: p.evidence.element,
      console: p.evidence.console,
      network: p.evidence.network,
      trail: p.evidence.trail,
      env: p.evidence.env,
      context: p.evidence.context,
    });

    if (p.promptEventId) {
      // P-06: feedback sent from a prompt answers it.
      await tx
        .update(promptEvents)
        .set({ outcome: 'answered', outcomeAt: now, updatedAt: now })
        .where(
          inWorkspace(promptEvents, project.workspaceId, eq(promptEvents.id, p.promptEventId)),
        );
    }

    await tx.insert(submissionEvents).values({
      workspaceId: project.workspaceId,
      submissionId: id,
      actorType: 'system',
      kind: 'created',
      data: {
        source: p.source,
        redactions: input.redactions,
        screenshot: Boolean(p.screenshotKey),
      },
      createdAt: now,
    });

    return { receipt: { id, ref, status: 'new' }, created: true };
  });
}
