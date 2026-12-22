import type { Database } from '../client';
import * as t from '../schema';
import * as d from './data';

export { ids as seedIds, SEED_PUBLIC_KEYS } from './data';

/**
 * Inserts the seed data. Safe to run again: rows that already exist (by any
 * unique key) are left alone.
 */
export async function seed(db: Database, options: { region?: string } = {}): Promise<void> {
  const region = options.region ?? process.env.DATA_REGION ?? 'eu-central-1';

  await db.transaction(async (tx) => {
    await tx
      .insert(t.workspaces)
      .values(d.workspaces.map((w) => ({ ...w, region })))
      .onConflictDoNothing();
    await tx.insert(t.users).values(d.users).onConflictDoNothing();
    await tx.insert(t.members).values(d.members).onConflictDoNothing();
    await tx.insert(t.projects).values(d.projects).onConflictDoNothing();
    await tx.insert(t.hostAccounts).values(d.hostAccounts).onConflictDoNothing();
    await tx.insert(t.reporters).values(d.reporters).onConflictDoNothing();
    await tx.insert(t.promptRules).values(d.promptRules).onConflictDoNothing();
    await tx.insert(t.promptEvents).values(d.promptEvents).onConflictDoNothing();
    await tx.insert(t.frictionSignals).values(d.frictionSignals).onConflictDoNothing();
    await tx.insert(t.linearIssues).values(d.linearIssues).onConflictDoNothing();

    const subs = d.seedSubmissions;
    await tx
      .insert(t.submissions)
      .values(
        subs.map((s) => ({
          id: d.submissionId(s.n),
          workspaceId: d.ids.aux,
          projectId: d.ids.auxWebsite,
          reporterId: s.reporter ? d.reporterId(s.reporter) : null,
          ref: d.submissionRef(s.n),
          clientId: `seed_client_${s.n}`,
          type: s.type,
          typeSource: s.type ? (s.typeSource ?? 'user') : null,
          text: s.text,
          language: 'en',
          status: s.status,
          source: s.source,
          promptEventId: s.promptEvent ? d.promptEventId(s.promptEvent) : null,
          url: `http://localhost:5173${s.path}`,
          followups:
            s.status === 'needs_info'
              ? [
                  {
                    question: 'What were you trying to do on this page?',
                    askedAt: d.at(s.hours).toISOString(),
                  },
                ]
              : [],
          priority: s.priority ?? null,
          screenReason: s.screenReason ?? null,
          processedAt: s.ai || s.screenReason ? d.at(s.hours + 0.01) : null,
          createdAt: d.at(s.hours),
          updatedAt: d.at(s.hours),
        })),
      )
      .onConflictDoNothing();

    await tx
      .insert(t.evidence)
      .values(
        subs.map((s) => ({
          submissionId: d.submissionId(s.n),
          workspaceId: d.ids.aux,
          screenshotKey: `seed/screenshots/${d.submissionRef(s.n)}.png`,
          env: d.seedEnv(s.path),
          console: s.console ?? [],
          network: s.network ?? [],
          trail: s.trail ?? [],
        })),
      )
      .onConflictDoNothing();

    const withAi = subs.filter((s) => s.ai);
    await tx
      .insert(t.aiResults)
      .values(
        withAi.map((s) => {
          const ai = s.ai!;
          return {
            id: d.aiResultId(s.n),
            workspaceId: d.ids.aux,
            submissionId: d.submissionId(s.n),
            model: 'seed',
            promptVersion: 'seed-1',
            title: ai.title,
            summary: ai.summary,
            reproSteps: ai.reproSteps ?? [],
            expected: ai.expected ?? null,
            actual: ai.actual ?? null,
            type: s.type,
            severity: ai.severity,
            area: ai.area,
            sentiment: 'negative' as const,
            language: 'en',
            actionability: ai.actionability,
            missingInfo: ai.missingInfo ?? [],
          };
        }),
      )
      .onConflictDoNothing();

    const linked = subs.filter((s) => s.linear);
    await tx
      .insert(t.linearLinks)
      .values(
        linked.map((s) => {
          const issue = d.linearIssues[s.linear!.issue - 1]!;
          return {
            id: d.linearLinkId(s.n),
            workspaceId: d.ids.aux,
            submissionId: d.submissionId(s.n),
            linearIssueId: issue.linearIssueId,
            linearIdentifier: issue.identifier,
            kind: s.linear!.kind,
            customerNeedId: `lin_need_seed_${s.n}`,
            state: issue.stateType,
            syncedAt: d.at(s.hours + 0.02),
          };
        }),
      )
      .onConflictDoNothing();

    await tx
      .insert(t.submissionEvents)
      .values([
        {
          id: d.eventId(1),
          workspaceId: d.ids.aux,
          submissionId: d.submissionId(1),
          actorType: 'system' as const,
          kind: 'linear_linked',
          data: { identifier: 'AUX-101', kind: 'created' },
          createdAt: d.at(3.02),
        },
        {
          id: d.eventId(2),
          workspaceId: d.ids.aux,
          submissionId: d.submissionId(1),
          actorType: 'linear' as const,
          kind: 'status_changed',
          data: { from: 'started', to: 'completed' },
          createdAt: d.at(48),
        },
        {
          id: d.eventId(3),
          workspaceId: d.ids.aux,
          submissionId: d.submissionId(8),
          actorType: 'system' as const,
          kind: 'screened_out',
          data: { reason: 'spam' },
          createdAt: d.at(12.01),
        },
      ])
      .onConflictDoNothing();

    await tx
      .insert(t.notifications)
      .values([
        {
          id: d.notificationId(1),
          workspaceId: d.ids.aux,
          reporterId: d.reporterId(1),
          submissionId: d.submissionId(1),
          channel: 'in_app' as const,
          kind: 'receipt' as const,
          status: 'seen' as const,
          sentAt: d.at(3),
        },
        {
          id: d.notificationId(2),
          workspaceId: d.ids.aux,
          reporterId: d.reporterId(1),
          submissionId: d.submissionId(1),
          channel: 'email' as const,
          kind: 'resolved' as const,
          status: 'sent' as const,
          providerMessageId: 'seed_resend_0001',
          sentAt: d.at(48.1),
        },
        {
          id: d.notificationId(3),
          workspaceId: d.ids.aux,
          reporterId: d.reporterId(2),
          submissionId: d.submissionId(2),
          channel: 'in_app' as const,
          kind: 'resolved' as const,
          status: 'pending' as const,
        },
      ])
      .onConflictDoNothing();
  });
}
