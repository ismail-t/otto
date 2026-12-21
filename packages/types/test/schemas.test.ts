import { describe, expect, it } from 'vitest';
import { CAPTURE_LIMITS, FEEDBACK_TYPES, SEVERITIES, SEVERITY_TO_LINEAR_PRIORITY } from '../src';
import {
  evidenceSchema,
  reproStepSchema,
  type SubmissionPayloadInput,
  submissionPayloadSchema,
  trailActionSchema,
} from '../src/schemas';

const at = '2026-12-21T10:00:00.000Z';

function validPayload(): SubmissionPayloadInput {
  return {
    clientId: 'c_01J9ZK3Q7M',
    text: 'Export to CSV does nothing on filtered reports',
    evidence: {
      env: {
        url: 'https://app.example.com/reports?filter=x',
        viewport: { width: 1440, height: 900 },
        pixelRatio: 2,
      },
      element: {
        selector: 'button[data-testid="export"]',
        tagName: 'BUTTON',
        text: 'Export',
        boundingBox: { x: 10, y: 20, width: 80, height: 32 },
      },
      console: [{ level: 'error', message: 'TypeError: x is undefined', at }],
      network: [{ method: 'POST', url: '/api/export?filter=', status: 500, durationMs: 120, at }],
      trail: [
        { kind: 'route_change', to: '/reports', at },
        { kind: 'click', selector: 'button[data-testid="export"]', text: 'Export', at },
      ],
    },
  };
}

describe('submissionPayloadSchema', () => {
  it('accepts a valid payload and applies defaults', () => {
    const parsed = submissionPayloadSchema.parse(validPayload());
    expect(parsed.source).toBe('manual');
    expect(parsed.evidence.annotations).toEqual([]);
  });

  it('rejects empty text', () => {
    const payload = { ...validPayload(), text: '   ' };
    expect(submissionPayloadSchema.safeParse(payload).success).toBe(false);
  });

  it('rejects unknown top-level keys', () => {
    const payload = { ...validPayload(), password: 'hunter2' };
    expect(submissionPayloadSchema.safeParse(payload).success).toBe(false);
  });

  it('accepts every feedback type and rejects others', () => {
    for (const type of FEEDBACK_TYPES) {
      expect(submissionPayloadSchema.safeParse({ ...validPayload(), type }).success).toBe(true);
    }
    expect(submissionPayloadSchema.safeParse({ ...validPayload(), type: 'rant' }).success).toBe(
      false,
    );
  });
});

describe('privacy: capture shapes reject sensitive data', () => {
  it('rejects a typed input value in the trail', () => {
    const result = trailActionSchema.safeParse({
      kind: 'click',
      selector: 'input#email',
      value: 'jane@example.com',
      at,
    });
    expect(result.success).toBe(false);
  });

  it('has no input or change action kind', () => {
    expect(trailActionSchema.safeParse({ kind: 'input', selector: 'input', at }).success).toBe(
      false,
    );
  });

  it('rejects request and response bodies on network entries', () => {
    const base = validPayload().evidence;
    for (const extra of [{ requestBody: '{}' }, { responseBody: '{}' }, { body: 'x' }]) {
      const result = evidenceSchema.safeParse({
        ...base,
        network: [{ method: 'POST', url: '/api', status: 500, durationMs: 10, at, ...extra }],
      });
      expect(result.success).toBe(false);
    }
  });

  it('rejects an input value on the pinned element', () => {
    const base = validPayload().evidence;
    const result = evidenceSchema.safeParse({
      ...base,
      element: { ...base.element, value: 'secret' },
    });
    expect(result.success).toBe(false);
  });
});

describe('capture limits', () => {
  const base = validPayload().evidence;

  it(`caps console at ${CAPTURE_LIMITS.consoleEntries} entries [C-05]`, () => {
    const entry = { level: 'error' as const, message: 'x', at };
    const ok = Array.from({ length: CAPTURE_LIMITS.consoleEntries }, () => entry);
    expect(evidenceSchema.safeParse({ ...base, console: ok }).success).toBe(true);
    expect(evidenceSchema.safeParse({ ...base, console: [...ok, entry] }).success).toBe(false);
  });

  it(`caps network at ${CAPTURE_LIMITS.networkEntries} entries [C-06]`, () => {
    const entry = { method: 'GET', url: '/a', status: 500, durationMs: 1, at };
    const over = Array.from({ length: CAPTURE_LIMITS.networkEntries + 1 }, () => entry);
    expect(evidenceSchema.safeParse({ ...base, network: over }).success).toBe(false);
  });

  it(`caps the trail at ${CAPTURE_LIMITS.trailActions} actions [C-07]`, () => {
    const entry = { kind: 'click' as const, selector: 'a', at };
    const over = Array.from({ length: CAPTURE_LIMITS.trailActions + 1 }, () => entry);
    expect(evidenceSchema.safeParse({ ...base, trail: over }).success).toBe(false);
  });
});

describe('reproStepSchema', () => {
  it('requires every step to cite the trail or the report', () => {
    expect(reproStepSchema.safeParse({ text: 'Open reports' }).success).toBe(false);
    expect(
      reproStepSchema.safeParse({ text: 'Open reports', source: { kind: 'trail', index: 0 } })
        .success,
    ).toBe(true);
    expect(
      reproStepSchema.safeParse({
        text: 'Click export',
        source: { kind: 'report', quote: 'Export to CSV does nothing' },
      }).success,
    ).toBe(true);
  });
});

describe('severity mapping', () => {
  it('maps every severity to a Linear priority', () => {
    expect(SEVERITIES.map((s) => SEVERITY_TO_LINEAR_PRIORITY[s])).toEqual([1, 2, 3, 4]);
  });
});
