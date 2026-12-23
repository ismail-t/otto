import { describe, expect, it } from 'vitest';
import { createFakeCompletion, createFakeEmbeddings, fakeVector } from '../src/fake';
import { createMemoryLedger } from '../src/ledger';
import { computePriority } from '../src/priority';
import { loggableReport, renderReport } from '../src/report';
import { createAi } from '../src/runner';
import {
  type Candidate,
  DEFAULT_THRESHOLDS,
  decideDuplicate,
  type JudgedCandidate,
  judgeCandidates,
  thresholdsFrom,
} from '../src/tasks/dedupe';
import { screen, screenByRules } from '../src/tasks/screen';
import {
  checkSteps,
  normalizeUnderstanding,
  shortenTitle,
  type UnderstandOutput,
  understand,
} from '../src/tasks/understand';
import { ctx, report } from './fixtures';

function aiWith(fake = createFakeCompletion()) {
  const ledger = createMemoryLedger();
  return {
    ai: createAi({
      completion: fake,
      embeddings: createFakeEmbeddings(),
      ledger,
      models: { main: 'main', fast: 'fast' },
    }),
    fake,
    ledger,
  };
}

describe('renderReport', () => {
  it('numbers trail actions so steps can cite them, with times relative to sending', () => {
    const text = renderReport(report());
    expect(text).toContain('[0] went to /reports, 30s before sending');
    expect(text).toContain('[2] clicked "Export CSV" (button#export), 10s before sending');
    expect(text).toContain('POST /api/export → 500 (120 ms)');
    expect(text).toContain(
      '<pinned_element>button button#export with text "Export CSV"</pinned_element>',
    );
  });

  it('never puts screenshot bytes in the call log', () => {
    const logged = loggableReport(
      report({ screenshot: { mediaType: 'image/png', base64: 'AAAA' } }),
    );
    expect(logged.screenshot).toBe(true);
    expect(JSON.stringify(logged)).not.toContain('AAAA');
  });
});

describe('screen', () => {
  it('drops empty and repeated-character reports without a model call', () => {
    expect(screenByRules('  ...?! ')).toMatchObject({ verdict: 'empty' });
    expect(screenByRules('aaaaaaaa')).toMatchObject({ verdict: 'gibberish' });
    expect(screenByRules('broken')).toBeUndefined();
    expect(screenByRules('壊れた')).toBeUndefined();
  });

  it('asks the fast model, without the screenshot', async () => {
    const { ai, fake } = aiWith();
    const result = await screen(
      ai,
      ctx,
      report({ screenshot: { mediaType: 'image/png', base64: 'AAAA' } }),
    );
    expect(result).toEqual({ verdict: 'ok', by: 'model' });
    expect(fake.requests[0]).toMatchObject({ model: 'fast', effort: 'low' });
    expect(fake.requests[0]!.content.every((b) => b.type === 'text')).toBe(true);
  });

  it('passes the report when the model cannot answer (fails open)', async () => {
    const { ai, ledger } = aiWith(
      createFakeCompletion({ screen: () => ({ verdict: 'nonsense' }) }),
    );
    expect(await screen(ai, ctx, report())).toEqual({ verdict: 'ok', by: 'fallback' });
    expect(ledger.calls.map((c) => c.outcome)).toEqual(['invalid_output', 'invalid_output']);
  });
});

describe('checkSteps', () => {
  const text = 'I filtered by “Acme” and then pressed Export. Nothing happened.';

  it('keeps steps citing a real trail index or an exact quote', () => {
    const { steps, dropped } = checkSteps(
      [
        { text: 'Open the reports page', trailIndex: 0, quote: null },
        { text: 'Filter by Acme', trailIndex: null, quote: 'I filtered by "Acme"' },
        { text: 'Press Export', trailIndex: null, quote: '  pressed   export ' },
      ],
      { text, trailLength: 1 },
    );
    expect(dropped).toBe(0);
    expect(steps.map((s) => s.source)).toEqual([
      { kind: 'trail', index: 0 },
      { kind: 'report', quote: 'I filtered by "Acme"' },
      { kind: 'report', quote: 'pressed export' },
    ]);
  });

  it('drops invented steps: unknown trail index, or a quote not in the report', () => {
    const { steps, dropped } = checkSteps(
      [
        { text: 'Open settings', trailIndex: 7, quote: null },
        { text: 'Log out and in again', trailIndex: null, quote: 'logged out and back in' },
        { text: 'No citation', trailIndex: null, quote: null },
        { text: 'Negative', trailIndex: -1, quote: null },
      ],
      { text, trailLength: 3 },
    );
    expect(steps).toEqual([]);
    expect(dropped).toBe(4);
  });
});

describe('normalizeUnderstanding', () => {
  const out: UnderstandOutput = {
    type: 'bug',
    area: ' CSV  export ',
    sentiment: 'negative',
    language: 'en',
    translation: 'Export does nothing',
    severity: 'medium',
    severityReasons: 'Workaround exists.',
    title: 'Export to CSV does nothing on filtered reports.',
    summary: 'Export fails.',
    publicTitle: 'Export does nothing on filtered reports',
    steps: [{ text: 'Click export', trailIndex: 2, quote: null }],
    expected: '  ',
    actual: 'Nothing happens',
    actionability: 1.4,
    missingInfo: ['a', 'b', 'c', 'd'],
  };

  it('cleans the output: title, translation, ranges and blanks', () => {
    const u = normalizeUnderstanding(out, report(), 'en');
    expect(u.title).toBe('Export to CSV does nothing on filtered reports');
    expect(u.area).toBe('CSV export');
    expect(u.translation).toBeNull(); // already in the target language
    expect(u.expected).toBeNull();
    expect(u.actionability).toBe(1);
    expect(u.missingInfo).toHaveLength(3);
    expect(u.steps).toEqual([{ text: 'Click export', source: { kind: 'trail', index: 2 } }]);
  });

  it('keeps the translation for a report in another language', () => {
    const u = normalizeUnderstanding({ ...out, language: 'af' }, report(), 'en-ZA');
    expect(u.translation).toBe('Export does nothing');
    expect(
      normalizeUnderstanding({ ...out, language: 'not a code!' }, report(), 'en').language,
    ).toBeNull();
  });

  it('shortens long titles at a word boundary', () => {
    const long =
      'The quarterly revenue report export to CSV fails with a server error when filters are applied to it';
    const t = shortenTitle(long);
    expect(t.length).toBeLessThanOrEqual(80);
    expect(t.endsWith('…')).toBe(true);
    expect(t).not.toMatch(/\s…$/);
  });
});

describe('understand', () => {
  it('sends the screenshot and the target language to the main model', async () => {
    const { ai, fake, ledger } = aiWith();
    const result = await understand(
      ai,
      ctx,
      report({ screenshot: { mediaType: 'image/jpeg', base64: 'QUJD' } }),
      'en',
    );
    expect(result.ok).toBe(true);
    const req = fake.requests[0]!;
    expect(req.model).toBe('main');
    expect(req.content[0]).toEqual({ type: 'image', mediaType: 'image/jpeg', base64: 'QUJD' });
    expect(req.content[1]).toMatchObject({ type: 'text' });
    expect((req.content[1] as { text: string }).text).toContain(
      '<target_language>en</target_language>',
    );
    expect(JSON.stringify(ledger.calls[0]!.input)).not.toContain('QUJD');
  });
});

describe('decideDuplicate', () => {
  const c = (
    similarity: number,
    verdict: JudgedCandidate['verdict'],
    kind: Candidate['kind'] = 'submission',
  ): JudgedCandidate => ({
    kind,
    id: `${kind}-${similarity}`,
    title: 't',
    summary: 's',
    similarity,
    verdict,
  });

  it('merges only at or above the merge threshold with a "same" verdict', () => {
    expect(decideDuplicate([c(0.93, 'same')], DEFAULT_THRESHOLDS).decision).toBe('merge');
    expect(decideDuplicate([c(0.93, 'related')], DEFAULT_THRESHOLDS).decision).toBe(
      'possible_duplicate',
    );
    expect(decideDuplicate([c(0.85, 'same')], DEFAULT_THRESHOLDS).decision).toBe(
      'possible_duplicate',
    );
    expect(decideDuplicate([c(0.93, null)], DEFAULT_THRESHOLDS).decision).toBe(
      'possible_duplicate',
    );
  });

  it('treats a "different" verdict and low similarity as new', () => {
    expect(decideDuplicate([c(0.8, 'different')], DEFAULT_THRESHOLDS).decision).toBe('new');
    expect(decideDuplicate([c(0.6, 'same')], DEFAULT_THRESHOLDS).decision).toBe('new');
    expect(decideDuplicate([], DEFAULT_THRESHOLDS).decision).toBe('new');
  });

  it('prefers the Linear issue at equal similarity', () => {
    const r = decideDuplicate(
      [c(0.95, 'same'), c(0.95, 'same', 'linear_issue')],
      DEFAULT_THRESHOLDS,
    );
    expect(r.match?.kind).toBe('linear_issue');
  });

  it('reads thresholds from workspace settings', () => {
    expect(thresholdsFrom({ dedupe: { mergeThreshold: 0.95 } })).toEqual({
      merge: 0.95,
      related: 0.75,
    });
  });
});

describe('judgeCandidates', () => {
  const cand = (id: string, similarity: number): Candidate => ({
    kind: 'submission',
    id,
    title: `title ${id}`,
    summary: 'summary',
    similarity,
  });

  it('makes no call when nothing is close', async () => {
    const { ai, fake } = aiWith();
    const judged = await judgeCandidates(
      ai,
      ctx,
      { title: 't', summary: 's' },
      [cand('a', 0.5)],
      DEFAULT_THRESHOLDS,
    );
    expect(fake.requests).toHaveLength(0);
    expect(judged[0]!.verdict).toBeNull();
  });

  it('maps verdicts back by key and ignores ids the model made up', async () => {
    const fake = createFakeCompletion({
      judge: () => ({
        candidates: [
          { id: 'c1', verdict: 'same', reason: 'r' },
          { id: 'c9', verdict: 'same', reason: 'made up' },
        ],
      }),
    });
    const { ai } = aiWith(fake);
    const judged = await judgeCandidates(
      ai,
      ctx,
      { title: 't', summary: 's' },
      [cand('a', 0.95), cand('b', 0.8), cand('c', 0.4)],
      DEFAULT_THRESHOLDS,
    );
    expect(judged.map((j) => j.verdict)).toEqual(['same', null, null]);
    const text = (fake.requests[0]!.content[0] as { text: string }).text;
    expect(text).toContain('<candidate id="c2"');
    expect(text).not.toContain('title c'); // below the related threshold, not sent
  });
});

describe('computePriority', () => {
  it('maps severity to Linear priority', () => {
    expect(computePriority({ severity: 'critical', reportCount: 1, mrrMinor: null })).toBe(1);
    expect(computePriority({ severity: 'low', reportCount: 1, mrrMinor: null })).toBe(4);
    expect(computePriority({ severity: null, reportCount: 9, mrrMinor: 9e9 })).toBe(0);
  });

  it('raises one level for many reports or a high-value account, never above urgent', () => {
    expect(computePriority({ severity: 'medium', reportCount: 5, mrrMinor: null })).toBe(2);
    expect(computePriority({ severity: 'medium', reportCount: 1, mrrMinor: 100_000 })).toBe(2);
    expect(computePriority({ severity: 'high', reportCount: 50, mrrMinor: 1e9 })).toBe(1);
    expect(computePriority({ severity: 'critical', reportCount: 50, mrrMinor: null })).toBe(1);
    expect(
      computePriority(
        { severity: 'low', reportCount: 3, mrrMinor: null },
        { priority: { manyReports: 3 } },
      ),
    ).toBe(3);
  });
});

describe('fakeVector', () => {
  it('makes similar texts close and unrelated texts far', () => {
    const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);
    const a = fakeVector('Export to CSV fails on filtered reports');
    const b = fakeVector('CSV export failing for filtered report');
    const c = fakeVector('Add dark mode to settings');
    expect(dot(a, b)).toBeGreaterThan(0.7);
    expect(dot(a, c)).toBeLessThan(0.2);
  });
});
