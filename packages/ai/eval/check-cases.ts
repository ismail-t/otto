// Validates cases.jsonl and prints the label distribution.
import { fileURLToPath } from 'node:url';
import { loadCases } from './case';

const cases = loadCases(fileURLToPath(new URL('./cases.jsonl', import.meta.url)));
const count = (f: (c: (typeof cases)[number]) => string | null | undefined) => {
  const m = new Map<string, number>();
  for (const c of cases) {
    const k = f(c);
    if (k) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return Object.fromEntries([...m].sort());
};
const groups = count((c) => c.duplicateGroup);
console.log(
  JSON.stringify(
    {
      total: cases.length,
      screen: count((c) => c.expect.screen),
      type: count((c) => c.expect.type),
      severity: count((c) => c.expect.severity),
      language: count((c) => c.expect.language),
      duplicateGroups: Object.keys(groups).length,
      casesInDuplicateGroups: Object.values(groups).reduce((a, b) => a + b, 0),
      singletonGroups: Object.entries(groups)
        .filter(([, n]) => n < 2)
        .map(([g]) => g),
      relatedGroups: Object.keys(count((c) => c.relatedGroup)).length,
    },
    null,
    2,
  ),
);
