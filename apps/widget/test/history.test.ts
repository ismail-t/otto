import { afterEach, describe, expect, it } from 'vitest';
import { ago, remember, sentBy, TEXT_MAX } from '../src/ui/history';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-23T12:00:00Z');

afterEach(() => localStorage.clear());

describe('"Your feedback" list', () => {
  it("keeps each person's own feedback, newest first", () => {
    remember('pk_a', { ref: 'OT-1', text: 'first', at: NOW - 2 * DAY, who: 'anon:x' });
    remember('pk_a', { ref: 'OT-2', text: 'second', at: NOW - DAY, who: 'anon:x' });
    remember('pk_a', { ref: 'OT-3', text: 'someone else', at: NOW, who: 'user:9' });
    remember('pk_b', { ref: 'OT-4', text: 'other project', at: NOW, who: 'anon:x' });
    expect(sentBy('pk_a', 'anon:x', NOW).map((i) => i.ref)).toEqual(['OT-2', 'OT-1']);
    expect(sentBy('pk_a', 'user:9', NOW).map((i) => i.ref)).toEqual(['OT-3']);
  });

  it('keeps at most 20 items for 180 days, and shortens long text', () => {
    for (let n = 0; n < 25; n++) {
      remember('pk', { ref: `OT-${n}`, text: 'x'.repeat(900), at: NOW - (25 - n), who: 'w' });
    }
    const list = sentBy('pk', 'w', NOW);
    expect(list).toHaveLength(20);
    expect(list[0]?.ref).toBe('OT-24');
    expect(list[0]?.text).toHaveLength(TEXT_MAX);
    expect(sentBy('pk', 'w', NOW + 181 * DAY)).toEqual([]);
  });

  it('never throws when storage is broken', () => {
    localStorage.setItem('otto.sent.pk', '{not json');
    expect(sentBy('pk', 'w', NOW)).toEqual([]);
    remember('pk', { ref: 'OT-1', text: 'ok', at: NOW, who: 'w' });
    expect(sentBy('pk', 'w', NOW)).toHaveLength(1);
  });

  it('says when, in words', () => {
    expect(ago(NOW - 10_000, NOW)).toBe('just now');
    expect(ago(NOW - 5 * 60_000, NOW)).toBe('5 minutes ago');
    expect(ago(NOW - DAY, NOW)).toBe('yesterday');
    expect(ago(NOW - 15 * DAY, NOW)).toBe('2 weeks ago');
  });
});
