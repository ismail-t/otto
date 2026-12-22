import type { ReportInput } from '../src/report';

export const WS = '00000000-0000-7000-8000-000000000001';
export const ctx = { workspaceId: WS, submissionId: null };

export function report(overrides: Partial<ReportInput> = {}): ReportInput {
  return {
    text: 'Export to CSV does nothing when the report is filtered. I clicked it three times.',
    reporterType: null,
    source: 'manual',
    url: 'https://app.northwind.test/reports?filter=[redacted]',
    pageTitle: 'Reports',
    submittedAt: '2026-12-21T10:00:30.000Z',
    element: { selector: 'button#export', text: 'Export CSV', tagName: 'BUTTON' },
    env: {
      browser: 'Chrome',
      browserVersion: '156',
      os: 'macOS',
      viewport: { width: 1440, height: 900 },
    },
    console: [
      {
        level: 'error',
        message: 'TypeError: rows is undefined',
        stack: 'at exportRows (app.js:10:5)',
      },
    ],
    network: [{ method: 'POST', url: '/api/export', status: 500, durationMs: 120 }],
    trail: [
      { kind: 'route_change', to: '/reports', at: '2026-12-21T10:00:00.000Z' },
      { kind: 'click', selector: 'button#filter', text: 'Filter', at: '2026-12-21T10:00:10.000Z' },
      {
        kind: 'click',
        selector: 'button#export',
        text: 'Export CSV',
        at: '2026-12-21T10:00:20.000Z',
      },
    ],
    ...overrides,
  };
}
