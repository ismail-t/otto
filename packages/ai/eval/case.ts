import { readFileSync } from 'node:fs';
import { FEEDBACK_TYPES, SCREEN_REASONS, SEVERITIES } from '@otto/types';
import { z } from 'zod';

/**
 * One labelled report in the eval set (`cases.jsonl`, one JSON object per
 * line). The reports are synthetic: written to look like real feedback, with
 * no real people's data. Labels follow the severity rubric in docs/PRD.md.
 */
export const evalCaseSchema = z
  .object({
    /** Unique, such as `bug-014` or `spam-003`. */
    id: z.string().regex(/^[a-z]+-\d{3}$/),
    text: z.string(),
    reporterType: z.enum(FEEDBACK_TYPES).nullable(),
    url: z.string().url(),
    pageTitle: z.string().optional(),
    element: z
      .object({ selector: z.string(), text: z.string().optional(), tagName: z.string() })
      .optional(),
    /** Recent actions, oldest first. `secondsAgo` is time before sending. */
    trail: z
      .array(
        z.discriminatedUnion('kind', [
          z.object({
            kind: z.literal('click'),
            selector: z.string(),
            text: z.string().optional(),
            secondsAgo: z.number(),
          }),
          z.object({
            kind: z.literal('route_change'),
            from: z.string().optional(),
            to: z.string(),
            secondsAgo: z.number(),
          }),
          z.object({
            kind: z.literal('form_submit'),
            selector: z.string(),
            secondsAgo: z.number(),
          }),
          z.object({ kind: z.literal('scroll_bottom'), url: z.string(), secondsAgo: z.number() }),
        ]),
      )
      .default([]),
    console: z
      .array(
        z.object({
          level: z.enum(['error', 'warn']),
          message: z.string(),
          stack: z.string().optional(),
        }),
      )
      .default([]),
    network: z
      .array(
        z.object({
          method: z.string(),
          url: z.string(),
          status: z.number().int(),
          durationMs: z.number(),
        }),
      )
      .default([]),
    account: z.object({ plan: z.string() }).optional(),
    expect: z.object({
      /** `ok`, or why screening should drop it. */
      screen: z.enum(['ok', ...SCREEN_REASONS]),
      /** Required when screen is ok. */
      type: z.enum(FEEDBACK_TYPES).optional(),
      severity: z.enum(SEVERITIES).optional(),
      /** BCP 47 primary language, such as en, af, de. */
      language: z.string().optional(),
    }),
    /**
     * Reports with the same group describe the same underlying problem and
     * should merge. Null when the report is unique.
     */
    duplicateGroup: z.string().nullable().default(null),
    /**
     * Reports with the same related group are about the same area but a
     * different problem: they must not merge (near misses).
     */
    relatedGroup: z.string().nullable().default(null),
  })
  .superRefine((c, ctx) => {
    if (c.expect.screen === 'ok' && (!c.expect.type || !c.expect.severity || !c.expect.language)) {
      ctx.addIssue({ code: 'custom', message: 'ok cases need type, severity and language' });
    }
  });

export type EvalCase = z.infer<typeof evalCaseSchema>;

export function loadCases(path: string): EvalCase[] {
  const lines = readFileSync(path, 'utf8')
    .split('\n')
    .filter((l) => l.trim());
  const cases = lines.map((line, i) => {
    const parsed = evalCaseSchema.safeParse(JSON.parse(line));
    if (!parsed.success) {
      throw new Error(
        `cases.jsonl line ${i + 1}: ${parsed.error.issues.map((x) => `${x.path.join('.')} ${x.message}`).join('; ')}`,
      );
    }
    return parsed.data;
  });
  const ids = new Set<string>();
  for (const c of cases) {
    if (ids.has(c.id)) throw new Error(`Duplicate eval case id ${c.id}`);
    ids.add(c.id);
  }
  return cases;
}
