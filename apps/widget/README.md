# @otto/widget

The embeddable feedback widget. The look is described in [docs/DESIGN.md](../../docs/DESIGN.md).

## Install (W-01)

One script tag, before `</body>` or in `<head>`:

```html
<script async src="https://OTTO_HOST/w/v1/loader.js" data-project="pk_live_…"></script>
```

Optional attributes:

- `data-release="1.4.2"`: your app version, sent with every report.
- `data-consent="false"`: capture nothing until `Otto.setConsent(true)`.
- `data-launcher="hidden"`: no floating button; open Otto from your own with `Otto.open()`.
- `data-api="https://…"`: the API origin, if it differs from where the script is served.

The site's origin must be in the project's allowed domains.

To call Otto before the script has loaded, add this stub first. Calls are queued and replayed:

```html
<script>
  window.Otto = window.Otto || { q: [] };
  ['init', 'identify', 'setContext', 'setConsent', 'track', 'open', 'close', 'on'].forEach(
    (m) => (Otto[m] = Otto[m] || ((...a) => Otto.q.push([m, a]))),
  );
</script>
```

## API (W-02)

```js
Otto.identify(
  { id: 'user_42', name: 'Ada Park', email: 'ada@example.com', signedUpAt: '2026-03-01T00:00:00Z' },
  { id: 'acct_7', name: 'Northwind', plan: 'scale', mrrCents: 120000, currency: 'USD' },
);
Otto.identify(null); // Signed out.
Otto.setContext({ workspace: 'emea', beta: true }); // Flat values, up to 50 keys.
Otto.open({ type: 'bug', text: 'Prefilled words' });
Otto.close();
const off = Otto.on('submitted', ({ id, ref }) => {}); // Also: open, close, error.
Otto.setConsent(true);
Otto.track('report_exported'); // Accepted now; drives proactive prompts from milestone 7.
```

Without the script tag, call `Otto.init({ projectKey, apiUrl, release, consent, launcher, theme, user, account })`. The npm entry (`import { Otto } from '@otto/widget'`) works the same way; React and Vue wrappers come in milestone 8.

## What it captures

Page address, browser details, the last 50 console errors and warnings, the last 20 failed or slow requests (method, URL with query values emptied, status, timing), the last 30 actions (clicks, route changes, form submits, scrolling to the bottom), an optional element the reporter points at, and a viewport screenshot when the panel opens.

Never: typed values, passwords, request or response bodies, or anything inside `[data-private]` or the project's privacy masks. Fields and private areas are blocked out of screenshots before the image is made.

## Files and budgets

`pnpm --filter @otto/widget build` writes `dist/` and fails if a budget is exceeded:

| File | Budget (gzipped) | Loads |
| --- | --- | --- |
| `loader.js` | < 5 KB | With the page |
| `ui.js` | < 30 KB | First open (prefetched on launcher hover or focus) |
| `chunks/dist-*.js` (screenshot) | none | When a screenshot is taken |

The dashboard serves these at `/w/v1/` with CORS (`ui.js` is a module loaded cross-origin).
