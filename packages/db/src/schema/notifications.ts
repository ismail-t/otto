import { NOTIFICATION_CHANNELS, NOTIFICATION_KINDS, NOTIFICATION_STATUSES } from '@otto/types';
import { index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { oneOf, primaryId, sameWorkspaceFk, timestamps, tstz } from './_helpers';
import { reporters } from './reporters';
import { submissions } from './submissions';
import { workspaceRef } from './tenancy';

/** Messages to reporters: receipts (N-03), resolutions (N-02), questions from Linear. */
export const notifications = pgTable(
  'notifications',
  {
    id: primaryId(),
    workspaceId: workspaceRef(),
    reporterId: uuid('reporter_id').notNull(),
    submissionId: uuid('submission_id'),
    channel: text('channel', { enum: NOTIFICATION_CHANNELS }).notNull(),
    kind: text('kind', { enum: NOTIFICATION_KINDS }).notNull(),
    status: text('status', { enum: NOTIFICATION_STATUSES }).notNull().default('pending'),
    providerMessageId: text('provider_message_id'),
    error: text('error'),
    sentAt: tstz('sent_at'),
    ...timestamps(),
  },
  (t) => [
    sameWorkspaceFk('notifications_reporter_fk', t.workspaceId, t.reporterId, reporters).onDelete(
      'cascade',
    ),
    sameWorkspaceFk(
      'notifications_submission_fk',
      t.workspaceId,
      t.submissionId,
      submissions,
    ).onDelete('cascade'),
    oneOf('notifications_channel_check', t.channel, NOTIFICATION_CHANNELS),
    oneOf('notifications_kind_check', t.kind, NOTIFICATION_KINDS),
    oneOf('notifications_status_check', t.status, NOTIFICATION_STATUSES),
    index('notifications_reporter_status_idx').on(t.reporterId, t.status),
  ],
);
