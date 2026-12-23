import { EMBEDDING_DIMENSIONS } from '@otto/db';
import type { AiTask, TrailAction } from '@otto/types';
import {
  AiInvalidOutputError,
  type CompleteRequest,
  type CompleteResult,
  type CompletionProvider,
  type EmbeddingProvider,
} from './provider';
import type { ReportInput } from './report';
import type { FollowupOutput } from './tasks/followup';
import type { ScreenOutput } from './tasks/screen';
import type { UnderstandOutput } from './tasks/understand';

/**
 * Deterministic stand-ins for tests and for local dev without API keys. They
 * make plausible output from the structured input, never call a network and
 * never cost anything. Not used for evals.
 */

type Responder = (request: CompleteRequest<unknown>) => unknown;

const firstSentence = (text: string) =>
  (text.split(/(?<=[.!?])\s|\n/)[0] ?? text).trim().slice(0, 120) || 'Feedback';

function fakeScreen(request: CompleteRequest<unknown>): ScreenOutput {
  const { text } = request.input as Pick<ReportInput, 'text'>;
  return /^\s*(\[smoke test\]|test(ing)?\b)/i.test(text)
    ? { verdict: 'test', reason: 'Looks like a test of the widget.' }
    : { verdict: 'ok', reason: 'Looks like product feedback.' };
}

function fakeUnderstand(request: CompleteRequest<unknown>): UnderstandOutput {
  const { report } = request.input as { report: ReportInput };
  const errors = report.console.length + report.network.length;
  const type = report.reporterType ?? (report.text.includes('?') ? 'question' : 'bug');
  const sentence = firstSentence(report.text);
  const area = new URL(report.url, 'https://x.invalid').pathname.split('/').filter(Boolean)[0];
  return {
    type,
    area: area ? area.charAt(0).toUpperCase() + area.slice(1) : 'General',
    sentiment: type === 'praise' ? 'positive' : errors ? 'negative' : 'neutral',
    language: 'en',
    translation: null,
    severity: type === 'bug' ? (errors ? 'high' : 'medium') : 'low',
    severityReasons: errors ? 'Errors were captured with the report.' : 'No errors were captured.',
    title: sentence,
    summary: sentence,
    // Words only, so the fake never shows anything that looks personal.
    publicTitle:
      sentence
        .replace(/[^\p{L}\s'-]/gu, '')
        .replace(/\s+/g, ' ')
        .trim() || null,
    steps: [
      ...report.trail.slice(-5).map((_, i, all) => ({
        text: `Repeat action ${report.trail.length - all.length + i + 1}`,
        trailIndex: report.trail.length - all.length + i,
        quote: null,
      })),
      { text: 'See what the reporter describes', trailIndex: null, quote: sentence },
    ],
    expected: null,
    actual: null,
    actionability: report.trail.length || errors ? 0.8 : 0.4,
    missingInfo: errors ? [] : ['what the reporter expected to happen'],
  };
}

/**
 * Short feedback with no errors captured counts as vague, so local dev and
 * tests can see the question: "It's broken" asks, a full sentence does not.
 * The question uses the last click, the way the real model is told to.
 */
function fakeFollowup(request: CompleteRequest<unknown>): FollowupOutput {
  const report = request.input as Pick<ReportInput, 'text' | 'console' | 'network' | 'trail'>;
  const words = report.text.trim().split(/\s+/).filter(Boolean).length;
  const errors = report.console.length + report.network.length;
  if (words >= 8 || errors) return { actionability: 0.8, question: null, choices: [] };
  const last = [...(report.trail ?? [])]
    .reverse()
    .find((a): a is Extract<TrailAction, { kind: 'click' }> => a.kind === 'click' && !!a.text);
  return {
    actionability: 0.3,
    question: last?.text
      ? `You clicked "${last.text}". What happened next?`
      : 'What were you trying to do?',
    choices: last?.text ? ['Nothing happened', 'An error showed', 'Something else'] : [],
  };
}

function fakeJudge(request: CompleteRequest<unknown>) {
  const { candidates } = request.input as { candidates: { key: string; similarity: number }[] };
  return {
    candidates: candidates.map((c) => ({
      id: c.key,
      verdict: c.similarity >= 0.9 ? 'same' : c.similarity >= 0.75 ? 'related' : 'different',
      reason: 'Decided by similarity in the fake provider.',
    })),
  };
}

const DEFAULTS: Partial<Record<AiTask, Responder>> = {
  screen: fakeScreen,
  understand: fakeUnderstand,
  judge: fakeJudge,
  followup: fakeFollowup,
};

export function createFakeCompletion(
  overrides: Partial<Record<AiTask, Responder>> = {},
): CompletionProvider & { requests: CompleteRequest<unknown>[] } {
  const requests: CompleteRequest<unknown>[] = [];
  return {
    name: 'fake',
    requests,
    async complete<T>(request: CompleteRequest<T>): Promise<CompleteResult<T>> {
      requests.push(request as CompleteRequest<unknown>);
      const respond = overrides[request.task] ?? DEFAULTS[request.task];
      if (!respond) throw new Error(`No fake responder for ${request.task}`);
      // Validate like the real provider does, so tests catch schema drift.
      const parsed = request.schema.safeParse(respond(request as CompleteRequest<unknown>));
      if (!parsed.success) throw new AiInvalidOutputError('schema');
      const output = parsed.data;
      return { output, model: `fake-${request.model}`, tokensIn: 100, tokensOut: 50 };
    },
  };
}

function hash(word: string): number {
  let h = 2166136261;
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 16777619);
  return h >>> 0;
}

const STOP = new Set([
  'the',
  'and',
  'for',
  'with',
  'when',
  'that',
  'this',
  'from',
  'are',
  'not',
  'but',
]);

/**
 * Bag-of-words vectors: texts that share words come out similar, so duplicate
 * detection behaves sensibly in tests and local dev.
 */
export function fakeVector(text: string): number[] {
  const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const words = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  for (const w of words) {
    if (STOP.has(w)) continue;
    const stem = w.replace(/(ing|ed|es|s)$/, '');
    const i = hash(stem) % EMBEDDING_DIMENSIONS;
    v[i] = (v[i] ?? 0) + 1;
  }
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

export function createFakeEmbeddings(): EmbeddingProvider {
  return {
    name: 'fake',
    model: 'fake-embed',
    async embed(texts) {
      return { vectors: texts.map(fakeVector), model: 'fake-embed', tokens: texts.length * 20 };
    },
  };
}
