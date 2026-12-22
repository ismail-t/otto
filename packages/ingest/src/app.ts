import type { Database } from '@otto/db';
import { redactText } from '@otto/redact';
import { redactSubmission } from '@otto/redact/evidence';
import { type Storage, StorageNotConfiguredError } from '@otto/storage';
import {
  type FollowupRequest,
  type FollowupResponse,
  PUBLIC_KEY_HEADER,
  type SubmissionReceipt,
  type UploadContentType,
  type UploadTicket,
  type WidgetConfig,
  type WidgetPrompts,
} from '@otto/types';
import {
  followupRequestSchema,
  promptOutcomeSchema,
  promptRequestSchema,
  signalBatchSchema,
  submissionPayloadSchema,
  uploadRequestSchema,
  widgetErrorReportSchema,
} from '@otto/types/schemas';
import { sql } from 'drizzle-orm';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { uuidv7 } from 'uuidv7';
import type { z } from 'zod';
import type { IngestConfig } from './config';
import { consoleLogger, errorFields, IngestError, type Logger } from './errors';
import { clientIp, hashIp } from './ip';
import { isOriginAllowed } from './origin';
import { createProjectResolver, type ProjectInfo } from './projects';
import { decidePrompt, recordOutcome, recordSignals } from './prompts';
import type { RateLimiter, RateLimitRule } from './rate-limit';
import { createSubmission } from './submissions';

export interface SubmissionCreatedEvent {
  submissionId: string;
  workspaceId: string;
  projectId: string;
}

export interface IngestDeps {
  db: Database;
  storage: Storage;
  limiter: RateLimiter;
  config: IngestConfig;
  logger?: Logger;
  now?: () => Date;
  /**
   * Called after a new submission is stored. Milestone 4 sends the Inngest
   * event that starts the AI pipeline from here. Errors are logged, never
   * returned to the widget: the submission is already safe in the database.
   */
  onSubmissionCreated?: (event: SubmissionCreatedEvent) => Promise<void> | void;
  /**
   * P-07: questions to ask before a draft is sent. Gets the draft already
   * redacted; must redact again before any model call. Without it, the
   * widget never asks.
   */
  followup?: (args: FollowupArgs) => Promise<string[]>;
}

export interface FollowupArgs {
  workspaceId: string;
  projectId: string;
  /** Redacted. */
  draft: FollowupRequest;
}

/** P-03, P-05, P-06: what the widget needs for prompts, or nothing when they are off. */
export function prompts(project: ProjectInfo): WidgetPrompts | undefined {
  const s = project.promptSettings;
  if (!s.enabled || !project.promptRules.length) return undefined;
  return {
    rules: project.promptRules,
    maxPerSession: s.maxPerSession,
    maxPerUserDays: s.maxPerUserDays,
    dismissCooldownDays: s.dismissCooldownDays,
    urlBlocklist: s.urlBlocklist,
  };
}

/** P-07 is on unless the project turned it off. */
export const followupsEnabled = (project: Pick<ProjectInfo, 'promptSettings'>) =>
  project.promptSettings?.followups !== false;

type Env = { Variables: { project: ProjectInfo; ipHash: string; startedAt: number } };

const EXTENSIONS: Record<UploadContentType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

/** Upload keys are server-generated: `{workspace}/{project}/uploads/{uuid}.{ext}`. */
export function isProjectUploadKey(key: string, project: ProjectInfo): boolean {
  const prefix = `${project.workspaceId}/${project.id}/uploads/`;
  if (!key.startsWith(prefix)) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|webp)$/.test(
    key.slice(prefix.length),
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function zodFields(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues.slice(0, 20)) {
    const path = issue.path.map(String).join('.') || '(root)';
    fields[path] ??= issue.message;
  }
  return fields;
}

function respond(c: Context<Env>, err: IngestError, headers: Record<string, string> = {}) {
  for (const [name, value] of Object.entries(headers)) c.header(name, value);
  return c.json(err.toBody(), err.status);
}

async function readJson(c: Context<Env>): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new IngestError(400, 'invalid_json', 'Request body must be valid JSON.');
  }
}

export function createIngestApp(deps: IngestDeps) {
  const { db, storage, limiter, config } = deps;
  const logger = deps.logger ?? consoleLogger;
  const now = deps.now ?? (() => new Date());
  const projects = createProjectResolver(db, config.projectCacheTtlMs);

  const app = new Hono<Env>();

  // CORS. Preflights are answered for any origin, because the project (and so
  // its allowlist) is only known from the key on the real request. The real
  // request enforces the allowlist. No cookies are used, so no credentials.
  app.use('/v1/*', async (c, next) => {
    const origin = c.req.header('origin');
    if (c.req.method === 'OPTIONS') {
      const headers = new Headers({
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': `content-type, ${PUBLIC_KEY_HEADER}`,
        'access-control-max-age': '7200',
        vary: 'Origin',
      });
      if (origin) headers.set('access-control-allow-origin', origin);
      return new Response(null, { status: 204, headers });
    }
    c.set('startedAt', performance.now());
    await next();
    if (origin) {
      c.res.headers.set('access-control-allow-origin', origin);
      c.res.headers.set('access-control-expose-headers', 'retry-after, server-timing');
      c.res.headers.append('vary', 'Origin');
    }
    c.res.headers.set(
      'server-timing',
      `total;dur=${(performance.now() - c.get('startedAt')).toFixed(1)}`,
    );
  });

  // Most routes take the key in a header. The two the widget calls without a
  // JSON body (config on page load, error beacons) take it as `?key=`, so the
  // browser sends a simple request with no CORS preflight.
  const requireProject =
    (opts: { queryKey?: boolean } = {}): MiddlewareHandler<Env> =>
    async (c, next) => {
      const key =
        c.req.header(PUBLIC_KEY_HEADER) ?? (opts.queryKey ? c.req.query('key') : undefined);
      if (!key) {
        return respond(
          c,
          new IngestError(
            401,
            'missing_key',
            `Send the project's public key in the ${PUBLIC_KEY_HEADER} header.`,
          ),
        );
      }
      const project = await projects.resolve(key);
      if (!project)
        return respond(c, new IngestError(401, 'invalid_key', 'Unknown or archived project key.'));
      if (!isOriginAllowed(c.req.header('origin'), project.allowedDomains)) {
        return respond(
          c,
          new IngestError(
            403,
            'origin_not_allowed',
            "This site is not in the project's allowed domains.",
          ),
        );
      }
      c.set('project', project);
      c.set(
        'ipHash',
        hashIp(clientIp(c.req.raw.headers, config.trustProxyHeaders), config.ipHashSecret, now()),
      );
      await next();
    };

  const rateLimit =
    (rules: (c: Context<Env>) => RateLimitRule[]): MiddlewareHandler<Env> =>
    async (c, next) => {
      const result = await limiter.check(rules(c));
      if (!result.allowed) {
        logger.warn('rate_limited', {
          projectId: c.get('project').id,
          rule: result.limitedBy?.split(':')[0],
        });
        return respond(
          c,
          new IngestError(429, 'rate_limited', 'Too many requests. Try again shortly.'),
          {
            'retry-after': String(result.retryAfterSeconds),
          },
        );
      }
      await next();
    };

  const limitBody = (maxSize: number) =>
    bodyLimit({
      maxSize,
      onError: (c) =>
        c.json(
          new IngestError(
            413,
            'payload_too_large',
            `Request body exceeds ${maxSize} bytes.`,
          ).toBody(),
          413,
        ),
    });

  app.get('/v1/health', async (c) => {
    try {
      await db.execute(sql`select 1`);
      return c.json({ ok: true, db: 'ok' });
    } catch (err) {
      logger.error('health_db_failed', errorFields(err));
      return c.json({ ok: false, db: 'unavailable' }, 503);
    }
  });

  // What the widget needs to render: branding, masks, screenshot setting.
  // Public data only. Browsers and CDNs may cache it for a minute, so a
  // settings change reaches pages within about a minute.
  app.get('/v1/config', requireProject({ queryKey: true }), (c) => {
    const project = c.get('project');
    const { displayName, brandColor, theme, launcher, strings } = project.branding;
    const promptConfig = prompts(project);
    const config: WidgetConfig = {
      branding: { brandColor, theme, launcher, strings },
      maskSelectors: project.privacyMasks.selectors ?? [],
      screenshots: project.privacyMasks.screenshots !== false,
      projectName: displayName?.trim() || project.name,
      followups: Boolean(deps.followup) && followupsEnabled(project),
      ...(promptConfig ? { prompts: promptConfig } : {}),
    };
    c.header('cache-control', 'public, max-age=60');
    c.header('vary', 'Origin');
    return c.json(config);
  });

  // The widget's own errors. Logged (redacted) and dropped; never stored.
  app.post(
    '/v1/widget-errors',
    limitBody(8 * 1024),
    requireProject({ queryKey: true }),
    rateLimit((c) => [
      { key: `ip:widget-error:${c.get('ipHash')}`, limit: config.widgetErrorIpRateLimitPerMinute },
    ]),
    async (c) => {
      let body: unknown;
      try {
        body = JSON.parse(await c.req.text());
      } catch {
        throw new IngestError(400, 'invalid_json', 'Request body must be valid JSON.');
      }
      const parsed = widgetErrorReportSchema.safeParse(body);
      if (!parsed.success) {
        throw new IngestError(
          400,
          'invalid_payload',
          'Invalid error report.',
          zodFields(parsed.error),
        );
      }
      const report = parsed.data;
      logger.error('widget_error', {
        projectId: c.get('project').id,
        where: report.where,
        error: report.name,
        detail: redactText(report.message),
        stack: report.stack ? redactText(report.stack).slice(0, 1000) : undefined,
        version: report.version,
      });
      return c.body(null, 204);
    },
  );

  // C-01: presigned upload URL for a screenshot.
  app.post(
    '/v1/uploads',
    limitBody(4 * 1024),
    requireProject(),
    rateLimit((c) => [
      { key: `ip:upload:${c.get('ipHash')}`, limit: config.uploadIpRateLimitPerMinute },
    ]),
    async (c) => {
      const parsed = uploadRequestSchema.safeParse(await readJson(c));
      if (!parsed.success) {
        throw new IngestError(
          400,
          'invalid_payload',
          'Invalid upload request.',
          zodFields(parsed.error),
        );
      }
      const project = c.get('project');
      const ext = EXTENSIONS[parsed.data.contentType];
      const key = `${project.workspaceId}/${project.id}/uploads/${uuidv7()}.${ext}`;
      try {
        const signed = await storage.presignPut(key, {
          contentType: parsed.data.contentType,
          contentLength: parsed.data.contentLength,
          expiresInSeconds: 600,
        });
        const ticket: UploadTicket = {
          key,
          url: signed.url,
          method: 'PUT',
          headers: signed.headers,
          expiresAt: signed.expiresAt.toISOString(),
        };
        return c.json(ticket, 201);
      } catch (err) {
        if (err instanceof StorageNotConfiguredError) {
          logger.error('storage_not_configured');
          throw new IngestError(
            503,
            'storage_unavailable',
            'Screenshot uploads are unavailable. Submit without one.',
          );
        }
        throw err;
      }
    },
  );

  // P-07: before sending, ask whether the draft needs follow-up questions.
  // Never fails the widget: any problem, or a slow model, means no questions.
  app.post(
    '/v1/followups',
    limitBody(config.maxBodyBytes),
    requireProject(),
    rateLimit((c) => [
      { key: `ip:followup:${c.get('ipHash')}`, limit: config.followupIpRateLimitPerMinute },
      {
        key: `project:followup:${c.get('project').id}`,
        limit: config.followupProjectRateLimitPerMinute,
      },
    ]),
    async (c) => {
      const parsed = followupRequestSchema.safeParse(await readJson(c));
      if (!parsed.success) {
        throw new IngestError(
          400,
          'invalid_payload',
          'Invalid follow-up request.',
          zodFields(parsed.error),
        );
      }
      const project = c.get('project');
      const none: FollowupResponse = { questions: [] };
      if (!deps.followup || !followupsEnabled(project)) return c.json(none);

      const draft = parsed.data;
      const { value } = redactSubmission({
        text: draft.text,
        url: draft.evidence.env.url,
        evidence: { ...draft.evidence, annotations: [] },
      });
      const redacted: FollowupRequest = {
        text: value.text,
        ...(draft.type ? { type: draft.type } : {}),
        evidence: {
          env: value.evidence.env,
          console: value.evidence.console,
          network: value.evidence.network,
          trail: value.evidence.trail,
          ...(value.evidence.element ? { element: value.evidence.element } : {}),
        },
      };

      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const questions = await Promise.race([
          deps.followup({
            workspaceId: project.workspaceId,
            projectId: project.id,
            draft: redacted,
          }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('followup_timeout')),
              config.followupTimeoutMs,
            );
          }),
        ]);
        logger.info('followup_checked', { projectId: project.id, questions: questions.length });
        return c.json({ questions } satisfies FollowupResponse);
      } catch (err) {
        logger.warn('followup_failed', { projectId: project.id, ...errorFields(err) });
        return c.json(none);
      } finally {
        clearTimeout(timer);
      }
    },
  );

  // P-01: friction seen on a page, for the hotspots view. Sent as a simple
  // request (key in the query, text body) so it works from `sendBeacon`.
  app.post(
    '/v1/signals',
    limitBody(16 * 1024),
    requireProject({ queryKey: true }),
    rateLimit((c) => [
      { key: `ip:signals:${c.get('ipHash')}`, limit: config.promptIpRateLimitPerMinute },
    ]),
    async (c) => {
      let body: unknown;
      try {
        body = JSON.parse(await c.req.text());
      } catch {
        throw new IngestError(400, 'invalid_json', 'Request body must be valid JSON.');
      }
      const parsed = signalBatchSchema.safeParse(body);
      if (!parsed.success) {
        throw new IngestError(400, 'invalid_payload', 'Invalid signals.', zodFields(parsed.error));
      }
      const project = c.get('project');
      const recorded = await recordSignals(db, project, parsed.data, now());
      logger.info('signals_recorded', { projectId: project.id, count: recorded });
      return c.body(null, 204);
    },
  );

  // P-06: may the widget show a prompt now? Records the prompt when it may.
  app.post(
    '/v1/prompts',
    limitBody(8 * 1024),
    requireProject(),
    rateLimit((c) => [
      { key: `ip:prompts:${c.get('ipHash')}`, limit: config.promptIpRateLimitPerMinute },
    ]),
    async (c) => {
      const parsed = promptRequestSchema.safeParse(await readJson(c));
      if (!parsed.success) {
        throw new IngestError(
          400,
          'invalid_payload',
          'Invalid prompt request.',
          zodFields(parsed.error),
        );
      }
      const project = c.get('project');
      const decision = await decidePrompt(db, project, parsed.data, now());
      logger.info('prompt_decided', {
        projectId: project.id,
        show: decision.show,
        ...(decision.show ? {} : { reason: decision.reason }),
      });
      return c.json(decision);
    },
  );

  app.post(
    '/v1/prompts/:eventId/outcome',
    limitBody(4 * 1024),
    requireProject(),
    rateLimit((c) => [
      { key: `ip:prompts:${c.get('ipHash')}`, limit: config.promptIpRateLimitPerMinute },
    ]),
    async (c) => {
      const eventId = c.req.param('eventId');
      const parsed = promptOutcomeSchema.safeParse(await readJson(c));
      if (!parsed.success || !UUID.test(eventId)) {
        throw new IngestError(400, 'invalid_payload', 'Invalid prompt outcome.');
      }
      const saved = await recordOutcome(db, c.get('project'), eventId, parsed.data, now());
      if (!saved) throw new IngestError(404, 'not_found', 'No such prompt for this visitor.');
      return c.body(null, 204);
    },
  );

  app.post(
    '/v1/submissions',
    limitBody(config.maxBodyBytes),
    requireProject(),
    rateLimit((c) => [
      { key: `ip:submit:${c.get('ipHash')}`, limit: config.ipRateLimitPerMinute },
      { key: `project:${c.get('project').id}`, limit: config.projectRateLimitPerMinute },
    ]),
    async (c) => {
      const project = c.get('project');
      const parsed = submissionPayloadSchema.safeParse(await readJson(c));
      if (!parsed.success) {
        throw new IngestError(
          400,
          'invalid_payload',
          'Invalid submission.',
          zodFields(parsed.error),
        );
      }
      const payload = parsed.data;
      if (payload.screenshotKey && !isProjectUploadKey(payload.screenshotKey, project)) {
        throw new IngestError(
          400,
          'invalid_screenshot_key',
          'screenshotKey was not issued for this project.',
        );
      }

      // A-05: redact before anything is stored.
      const { value, counts } = redactSubmission({
        text: payload.text,
        url: payload.evidence.env.url,
        evidence: payload.evidence,
      });
      const redacted = {
        ...payload,
        text: value.text,
        evidence: { ...payload.evidence, ...value.evidence },
        // P-07 answers are the reporter's words too.
        followups: payload.followups.map((f) => ({
          question: f.question,
          ...(f.answer ? { answer: redactText(f.answer) } : {}),
        })),
      };

      const { receipt, created } = await createSubmission(
        db,
        { project, payload: redacted, redactions: counts },
        now(),
      );

      if (created) {
        logger.info('submission_created', {
          submissionId: receipt.id,
          projectId: project.id,
          source: payload.source,
          redactions: counts,
        });
        try {
          await deps.onSubmissionCreated?.({
            submissionId: receipt.id,
            workspaceId: project.workspaceId,
            projectId: project.id,
          });
        } catch (err) {
          logger.error('on_submission_created_failed', {
            submissionId: receipt.id,
            ...errorFields(err),
          });
        }
      }
      return c.json(receipt satisfies SubmissionReceipt, created ? 201 : 200);
    },
  );

  app.notFound((c) => c.json(new IngestError(404, 'not_found', 'Not found.').toBody(), 404));

  app.onError((err, c) => {
    if (err instanceof IngestError) return c.json(err.toBody(), err.status);
    logger.error('unhandled_error', { path: c.req.path, ...errorFields(err) });
    return c.json(new IngestError(500, 'internal_error', 'Something went wrong.').toBody(), 500);
  });

  return app;
}

export type IngestApp = ReturnType<typeof createIngestApp>;
