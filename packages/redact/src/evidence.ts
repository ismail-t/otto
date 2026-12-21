import type {
  Annotation,
  ConsoleEntry,
  ElementInfo,
  EnvInfo,
  NetworkEntry,
  TrailAction,
} from '@otto/types';
import { createRedactor, type RedactionCounts, type Redactor } from './index';

export interface RedactableSubmission {
  text: string;
  url: string;
  evidence: {
    element?: ElementInfo | undefined;
    env: EnvInfo;
    console: ConsoleEntry[];
    network: NetworkEntry[];
    trail: TrailAction[];
    annotations?: Annotation[];
  };
}

function trailAction(r: Redactor, a: TrailAction): TrailAction {
  switch (a.kind) {
    case 'click':
      return { ...a, selector: r.text(a.selector), ...(a.text ? { text: r.text(a.text) } : {}) };
    case 'route_change':
      return { ...a, to: r.url(a.to), ...(a.from ? { from: r.url(a.from) } : {}) };
    case 'form_submit':
      return { ...a, selector: r.text(a.selector) };
    case 'scroll_bottom':
      return { ...a, url: r.url(a.url) };
  }
}

function env(r: Redactor, e: EnvInfo): EnvInfo {
  return {
    ...e,
    url: r.url(e.url),
    ...(e.route ? { route: r.url(e.route) } : {}),
    ...(e.title ? { title: r.text(e.title) } : {}),
  };
}

function element(r: Redactor, el: ElementInfo): ElementInfo {
  return {
    ...el,
    selector: r.text(el.selector),
    ...(el.xpath ? { xpath: r.text(el.xpath) } : {}),
    ...(el.text ? { text: r.text(el.text) } : {}),
  };
}

/**
 * Redacts every free-text and URL field of a submission. Returns a new
 * object; the input is not modified.
 */
export function redactSubmission<T extends RedactableSubmission>(
  submission: T,
): { value: T; counts: RedactionCounts } {
  const r = createRedactor();
  const ev = submission.evidence;
  const value: T = {
    ...submission,
    text: r.text(submission.text),
    url: r.url(submission.url),
    evidence: {
      ...ev,
      env: env(r, ev.env),
      ...(ev.element ? { element: element(r, ev.element) } : {}),
      console: ev.console.map((c) => ({
        ...c,
        message: r.text(c.message),
        ...(c.stack ? { stack: r.text(c.stack) } : {}),
      })),
      network: ev.network.map((n) => ({ ...n, url: r.url(n.url) })),
      trail: ev.trail.map((a) => trailAction(r, a)),
      ...(ev.annotations
        ? {
            annotations: ev.annotations.map((a) =>
              a.kind === 'text' ? { ...a, text: r.text(a.text) } : a,
            ),
          }
        : {}),
    },
  };
  return { value, counts: { ...r.counts } };
}
