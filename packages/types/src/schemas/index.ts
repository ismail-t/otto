/**
 * Zod schemas that mirror the types in `@otto/types`.
 *
 * Every object schema is strict: unknown keys are rejected, so a widget bug
 * cannot smuggle typed values or request bodies past the API.
 */
import { z } from 'zod';
import {
  type Annotation,
  type AttachmentRef,
  CAPTURE_LIMITS,
  type ConsoleEntry,
  type ElementInfo,
  type EnvInfo,
  FEEDBACK_TYPES,
  FOLLOWUP_LIMITS,
  type Followup,
  type FollowupRequest,
  FRICTION_KINDS,
  type IdentifyAccount,
  type IdentifyUser,
  MAX_SCREENSHOT_BYTES,
  type NetworkEntry,
  PROMPT_LIMITS,
  type PromptOutcomeReport,
  type PromptRequest,
  type ReproStep,
  SIGNAL_ERROR_MAX,
  type SignalBatch,
  SUBMISSION_SOURCES,
  type TrailAction,
  UPLOAD_CONTENT_TYPES,
  type WidgetErrorReport,
} from '../index';

const isoDate = z.iso.datetime({ offset: true });
const point = z.tuple([z.number(), z.number()]);

export const boundingBoxSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});

export const elementInfoSchema = z.strictObject({
  selector: z.string().min(1).max(1000),
  xpath: z.string().max(1000).optional(),
  text: z.string().max(CAPTURE_LIMITS.elementTextMaxLength).optional(),
  tagName: z.string().min(1).max(50),
  boundingBox: boundingBoxSchema,
  componentName: z.string().max(200).optional(),
}) satisfies z.ZodType<ElementInfo>;

export const envInfoSchema = z.strictObject({
  url: z.url(),
  route: z.string().max(2000).optional(),
  title: z.string().max(500).optional(),
  browser: z.string().max(100).optional(),
  browserVersion: z.string().max(50).optional(),
  os: z.string().max(100).optional(),
  viewport: z.strictObject({ width: z.number().int(), height: z.number().int() }),
  pixelRatio: z.number().positive(),
  locale: z.string().max(35).optional(),
  timezone: z.string().max(100).optional(),
  appVersion: z.string().max(100).optional(),
}) satisfies z.ZodType<EnvInfo>;

export const consoleEntrySchema = z.strictObject({
  level: z.enum(['error', 'warn']),
  message: z.string().max(2000),
  stack: z.string().max(CAPTURE_LIMITS.stackMaxLength).optional(),
  unhandled: z.boolean().optional(),
  at: isoDate,
}) satisfies z.ZodType<ConsoleEntry>;

export const networkEntrySchema = z.strictObject({
  method: z.string().min(1).max(10),
  url: z.string().max(2000),
  status: z.number().int().min(0).max(599),
  durationMs: z.number().nonnegative(),
  at: isoDate,
}) satisfies z.ZodType<NetworkEntry>;

export const trailActionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('click'),
    selector: z.string().max(1000),
    text: z.string().max(CAPTURE_LIMITS.elementTextMaxLength).optional(),
    at: isoDate,
  }),
  z.strictObject({
    kind: z.literal('route_change'),
    from: z.string().max(2000).optional(),
    to: z.string().max(2000),
    at: isoDate,
  }),
  z.strictObject({ kind: z.literal('form_submit'), selector: z.string().max(1000), at: isoDate }),
  z.strictObject({ kind: z.literal('scroll_bottom'), url: z.string().max(2000), at: isoDate }),
]) satisfies z.ZodType<TrailAction>;

const color = z.string().max(20).optional();
export const annotationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('arrow'), from: point, to: point, color }),
  z.strictObject({ kind: z.literal('box'), box: boundingBoxSchema, color }),
  z.strictObject({ kind: z.literal('freehand'), points: z.array(point).max(2000), color }),
  z.strictObject({ kind: z.literal('text'), at: point, text: z.string().max(500), color }),
  z.strictObject({ kind: z.literal('blur'), box: boundingBoxSchema }),
]) satisfies z.ZodType<Annotation>;

export const attachmentRefSchema = z.strictObject({
  key: z.string().min(1).max(500),
  contentType: z.string().max(100),
  sizeBytes: z.number().int().nonnegative(),
  name: z.string().max(255).optional(),
}) satisfies z.ZodType<AttachmentRef>;

const traitsSchema = z.record(
  z.string().max(100),
  z.union([z.string().max(1000), z.number(), z.boolean(), z.null()]),
);

export const identifyUserSchema = z.strictObject({
  id: z.string().min(1).max(255),
  name: z.string().max(255).optional(),
  email: z.email().optional(),
  signedUpAt: isoDate.optional(),
  traits: traitsSchema.optional(),
}) satisfies z.ZodType<IdentifyUser>;

export const identifyAccountSchema = z.strictObject({
  id: z.string().min(1).max(255),
  name: z.string().max(255).optional(),
  plan: z.string().max(100).optional(),
  mrrCents: z.number().int().nonnegative().optional(),
  currency: z.string().length(3).optional(),
  traits: traitsSchema.optional(),
}) satisfies z.ZodType<IdentifyAccount>;

export const reproStepSchema = z.strictObject({
  text: z.string().min(1).max(500),
  source: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('trail'), index: z.number().int().nonnegative() }),
    z.strictObject({ kind: z.literal('report'), quote: z.string().min(1).max(500) }),
  ]),
}) satisfies z.ZodType<ReproStep>;

/** Host-supplied context from `setContext()` (C-04): flat key/value pairs. */
export const contextSchema = traitsSchema.refine(
  (value) => Object.keys(value).length <= CAPTURE_LIMITS.contextKeys,
  { message: `At most ${CAPTURE_LIMITS.contextKeys} context keys.` },
);

export const evidenceSchema = z.strictObject({
  element: elementInfoSchema.optional(),
  env: envInfoSchema,
  console: z.array(consoleEntrySchema).max(CAPTURE_LIMITS.consoleEntries).default([]),
  network: z.array(networkEntrySchema).max(CAPTURE_LIMITS.networkEntries).default([]),
  trail: z.array(trailActionSchema).max(CAPTURE_LIMITS.trailActions).default([]),
  annotations: z.array(annotationSchema).max(100).default([]),
  context: contextSchema.optional(),
});

export const followupSchema = z.strictObject({
  question: z.string().trim().min(1).max(FOLLOWUP_LIMITS.questionMaxLength),
  answer: z.string().trim().max(FOLLOWUP_LIMITS.answerMaxLength).optional(),
}) satisfies z.ZodType<Followup, unknown>;

/**
 * What the widget sends to `POST /v1/submissions`. The project is identified
 * by its public key in the `x-otto-key` header, not in the body.
 */
export const submissionPayloadSchema = z.strictObject({
  /** Generated by the widget; makes retries idempotent. */
  clientId: z.string().min(8).max(64),
  type: z.enum(FEEDBACK_TYPES).optional(),
  text: z.string().trim().min(1).max(CAPTURE_LIMITS.textMaxLength),
  /** Optional email for anonymous reporters (W-09). */
  email: z.email().optional(),
  source: z.enum(SUBMISSION_SOURCES).default('manual'),
  promptEventId: z.uuid().optional(),
  anonymousId: z.string().min(8).max(64).optional(),
  user: identifyUserSchema.optional(),
  account: identifyAccountSchema.optional(),
  evidence: evidenceSchema,
  /** Object key from `POST /v1/uploads`, after the widget has uploaded the screenshot. */
  screenshotKey: z.string().min(1).max(300).optional(),
  /** P-07: questions the AI asked before sending, with the answers. */
  followups: z.array(followupSchema).max(FOLLOWUP_LIMITS.questions).default([]),
  /** The person's answer to "Others reported this too", when they were asked. */
  knownIssue: z.strictObject({ id: z.uuid(), same: z.boolean() }).optional(),
});

/** Body of `POST /v1/followups`. */
export const followupRequestSchema = z.strictObject({
  text: z.string().trim().min(1).max(CAPTURE_LIMITS.textMaxLength),
  type: z.enum(FEEDBACK_TYPES).optional(),
  evidence: z.strictObject({
    env: envInfoSchema,
    console: z.array(consoleEntrySchema).max(CAPTURE_LIMITS.consoleEntries).default([]),
    network: z.array(networkEntrySchema).max(CAPTURE_LIMITS.networkEntries).default([]),
    trail: z.array(trailActionSchema).max(CAPTURE_LIMITS.trailActions).default([]),
    element: elementInfoSchema.optional(),
  }),
}) satisfies z.ZodType<FollowupRequest, unknown>;

/** Body of `POST /v1/uploads`. */
export const uploadRequestSchema = z.strictObject({
  contentType: z.enum(UPLOAD_CONTENT_TYPES),
  contentLength: z.number().int().positive().max(MAX_SCREENSHOT_BYTES),
});
export type UploadRequest = z.infer<typeof uploadRequestSchema>;

/** Body of `POST /v1/widget-errors`. */
export const widgetErrorReportSchema = z.strictObject({
  where: z.string().min(1).max(100),
  name: z.string().max(100),
  message: z.string().max(500),
  stack: z.string().max(CAPTURE_LIMITS.stackMaxLength).optional(),
  version: z.string().max(50),
}) satisfies z.ZodType<WidgetErrorReport>;

export type SubmissionPayload = z.infer<typeof submissionPayloadSchema>;
export type SubmissionPayloadInput = z.input<typeof submissionPayloadSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;

const signalUrl = z.string().min(1).max(2000);

/** Body of `POST /v1/signals` (P-01 hotspots). */
export const signalBatchSchema = z.strictObject({
  signals: z
    .array(
      z.strictObject({
        kind: z.enum(FRICTION_KINDS),
        url: signalUrl,
        selector: z.string().max(500).optional(),
        error: z.string().max(SIGNAL_ERROR_MAX).optional(),
      }),
    )
    .min(1)
    .max(PROMPT_LIMITS.signalsPerBatch),
}) satisfies z.ZodType<SignalBatch, unknown>;

/** Body of `POST /v1/prompts` (P-06). */
export const promptRequestSchema = z.strictObject({
  /** A rule's id, or `default` for the built-in rule. */
  ruleId: z.union([z.uuid(), z.literal('default')]),
  kind: z.enum(FRICTION_KINDS),
  url: signalUrl,
  anonymousId: z.string().min(8).max(64),
  userId: z.string().min(1).max(200).optional(),
}) satisfies z.ZodType<PromptRequest, unknown>;

/** Body of `POST /v1/prompts/{eventId}/outcome`. */
export const promptOutcomeSchema = z.strictObject({
  anonymousId: z.string().min(8).max(64),
  outcome: z.enum(['dismissed', 'muted']),
}) satisfies z.ZodType<PromptOutcomeReport, unknown>;
