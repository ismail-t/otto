import { createAi, createFakeCompletion, createFakeEmbeddings, createMemoryLedger } from '@otto/ai';
import type { FollowupRequest } from '@otto/types';
import { describe, expect, it } from 'vitest';
import { draftFollowups, draftReport } from '../src/followup';

const draft = (text: string): FollowupRequest => ({
  text,
  type: 'bug',
  evidence: {
    env: {
      url: 'https://app.example.test/billing?email=jo@example.com',
      viewport: { width: 1280, height: 800 },
      pixelRatio: 1,
      browser: 'Firefox',
    },
    console: [],
    network: [],
    trail: [],
  },
});

describe('draft follow-ups [P-07]', () => {
  it('redacts the draft again before it reaches a model', () => {
    const r = draftReport(draft('Broken, call 082 555 1234'), new Date('2026-12-22T10:00:00Z'));
    expect(r.text).not.toContain('555 1234');
    expect(r.url).not.toContain('jo@example.com');
    expect(r.reporterType).toBe('bug');
    expect(r.env?.browser).toBe('Firefox');
    expect(r.submittedAt).toBe('2026-12-22T10:00:00.000Z');
  });

  it('asks about vague drafts and not about clear ones', async () => {
    const ledger = createMemoryLedger();
    const fake = createFakeCompletion();
    const ai = createAi({
      completion: fake,
      embeddings: createFakeEmbeddings(),
      ledger,
      models: { main: 'main', fast: 'fast' },
    });
    const args = (text: string) => ({
      workspaceId: '00000000-0000-7000-8000-000000000001',
      draft: draft(text),
    });
    expect(await draftFollowups(ai, args("It's broken"))).toHaveLength(2);
    expect(
      await draftFollowups(
        ai,
        args('The invoice total ignores the discount code on the billing page'),
      ),
    ).toEqual([]);
    expect(ledger.calls.map((c) => c.task)).toEqual(['followup', 'followup']);
    expect(JSON.stringify(fake.requests)).not.toContain('jo@example.com');
  });
});
