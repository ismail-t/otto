import {
  type ConsoleEntry,
  type EnvInfo,
  FEEDBACK_TYPES,
  type FeedbackType,
  FOLLOWUP_LIMITS,
  type FollowupAsk,
  type KnownIssueAnswer,
  type KnownIssueMatch,
  type NetworkEntry,
  type SubmissionReceipt,
  type TrailAction,
} from '@otto/types';
import type { TargetedEvent, TargetedKeyboardEvent } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Buffers, Core, Identity, OpenOptions, PromptToast } from '../core/types';
import { ApiFailure, checkDraft, submit, uploadScreenshot } from './api';
import { describeElement, type Pinned } from './element';
import { collectEnv } from './env';
import { ago, remember, sentBy } from './history';
import { AlertIcon, CloseIcon, Mark, PinnedIcon, TargetIcon } from './icons';
import { startPicking } from './picker';
import { placeNear } from './place';
import { takeScreenshot } from './screenshot';
import { createStrings, joinList, plural, type StringKey, type Strings } from './strings';
import { ACCENT, PALETTE } from './theme';

export interface Bridge {
  open(options?: OpenOptions): void;
  close(): void;
  toggle(): void;
  prompt(toast: PromptToast): boolean;
}

/** How long an unanswered prompt stays before it quietly goes (counts as ignored). */
const TOAST_MS = 20_000;
const TOAST_WIDTH = 300;
/** The confirmation closes itself after this, unless the person is using the panel. */
const SENT_MS = 6000;

type Step = 'compose' | 'picking' | 'sending' | 'sent';

/** Whose list "Your feedback" shows: the signed-in user, else this browser. */
const whoFor = (id: Identity) => (id.user ? `user:${id.user.id}` : `anon:${id.anonymousId}`);
type Shot = { status: 'taking' } | { status: 'ready'; blob: Blob; url: string } | null;

const FOCUSABLE = 'button,input,textarea,[href],[tabindex]:not([tabindex="-1"])';

function newClientId(): string {
  try {
    return `c_${crypto.randomUUID()}`;
  } catch {
    return `c_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }
}

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

function path(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

const trim = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

interface Evidence extends Buffers {
  env: EnvInfo;
}

/** The plain-language list behind "See exactly what is sent". */
function detailLines(t: Strings, ev: Evidence, pinned: Pinned | null, shot: boolean): string[] {
  const lines = [`${t('detail_page')}: ${path(ev.env.url)}`];
  const more = (list: unknown[], shown: number) =>
    list.length > shown ? [t('more', { n: list.length - shown })] : [];
  ev.console.slice(-3).forEach((c: ConsoleEntry) => {
    lines.push(`${t('detail_error')}: ${trim(c.message, 120)}`);
  });
  lines.push(...more(ev.console, 3));
  ev.network.slice(-3).forEach((n: NetworkEntry) => {
    lines.push(
      `${t('detail_request')}: ${n.method} ${trim(path(n.url), 60)} · ${n.status || 'failed'} · ${n.durationMs} ms`,
    );
  });
  lines.push(...more(ev.network, 3));
  const clicks = ev.trail
    .filter((a): a is Extract<TrailAction, { kind: 'click' }> => a.kind === 'click')
    .map((a) => a.text ?? a.selector);
  if (clicks.length) {
    const shown = clicks.slice(-3).map((c) => trim(c, 30));
    const rest = clicks.length > 3 ? `, ${t('more', { n: clicks.length - 3 })}` : '';
    lines.push(`${t('detail_clicked')}: ${shown.join(', ')}${rest}`);
  }
  if (pinned)
    lines.push(`${t('detail_pointed')}: ${pinned.label} (${trim(pinned.info.selector, 60)})`);
  if (shot) lines.push(t('detail_screenshot'));
  const { browser, browserVersion, os, viewport } = ev.env;
  const browserLine = [
    browser && `${browser} ${browserVersion ?? ''}`.trim(),
    os,
    `${viewport.width}×${viewport.height}`,
  ]
    .filter(Boolean)
    .join(', ');
  lines.push(`${t('detail_browser')}: ${browserLine}`);
  return lines;
}

export function App({ core, bridge }: { core: Core; bridge: Bridge }) {
  const t = useMemo(() => createStrings(), []);
  const mobile = useMedia('(max-width: 639px)');
  const accent = ACCENT;
  const p = PALETTE;
  const launcherShown = core.launcher() !== null;

  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('compose');
  const [type, setType] = useState<FeedbackType | undefined>();
  const [text, setText] = useState('');
  const [shot, setShot] = useState<Shot>(null);
  const [pinned, setPinned] = useState<Pinned | null>(null);
  /** The pinned element itself: the panel sits next to it, like a comment on the page. */
  const anchor = useRef<Element | null>(null);
  const outline = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ rect: DOMRect; label: string } | null>(null);
  const [details, setDetails] = useState(false);
  const [error, setError] = useState<StringKey | null>(null);
  const [invalid, setInvalid] = useState<{ text?: boolean }>({});
  const [receipt, setReceipt] = useState<SubmissionReceipt | null>(null);
  /** "Your feedback": the list of what they sent from this device. */
  const [listing, setListing] = useState(false);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  /** P-07: one question from the AI, shown once before sending. */
  const [ask, setAsk] = useState<FollowupAsk | null>(null);
  const [answer, setAnswer] = useState('');
  /** An open issue that looks like the same problem: "Others reported this too". */
  const [match, setMatch] = useState<KnownIssueMatch | null>(null);
  const known = useRef<KnownIssueAnswer | null>(null);
  /** The question, kept while they answer the match first. */
  const later = useRef<FollowupAsk | null>(null);
  /** P-03: the proactive prompt on screen, and where to put it. */
  const [toast, setToast] = useState<{ prompt: PromptToast; rect: DOMRect | null } | null>(null);
  /** Set when the panel was opened from a prompt: the feedback answers it. */
  const fromPrompt = useRef<string | null>(null);
  const asked = useRef(false);
  const firstAnswer = useRef<HTMLButtonElement | HTMLTextAreaElement>(null);
  const matchYes = useRef<HTMLButtonElement>(null);

  const clientId = useRef(newClientId());
  const returnTo = useRef<HTMLElement | null>(null);
  const stopPicking = useRef<(() => void) | null>(null);
  const shotRun = useRef(0);
  const panel = useRef<HTMLElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const pointButton = useRef<HTMLButtonElement>(null);
  const unpinButton = useRef<HTMLButtonElement>(null);
  const sentHeading = useRef<HTMLHeadingElement>(null);
  const pickCancel = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<
    'text' | 'unpin' | 'point' | 'sent' | 'cancel' | 'followup' | 'match' | 'list' | null
  >(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  /** Set once the person uses the keyboard on the confirmation, so it stays until they close it. */
  const engaged = useRef(false);

  const act =
    <A extends unknown[]>(where: string, fn: (...args: A) => void) =>
    (...args: A) => {
      try {
        fn(...args);
      } catch (err) {
        core.report(where, err);
      }
    };

  const clearShot = () => {
    shotRun.current++;
    setShot((current) => {
      if (current?.status === 'ready') URL.revokeObjectURL(current.url);
      return null;
    });
  };

  const captureShot = () => {
    if (!core.consent() || !core.config.screenshots) return;
    const run = ++shotRun.current;
    setShot({ status: 'taking' });
    // After the panel has painted, so opening never waits on the screenshot.
    setTimeout(() => {
      takeScreenshot({ host: core.host, maskSelector: core.maskSelector }).then(
        (blob) => {
          if (run !== shotRun.current) return;
          setShot(blob ? { status: 'ready', blob, url: URL.createObjectURL(blob) } : null);
        },
        (err: unknown) => {
          if (run === shotRun.current) setShot(null);
          core.report('ui.screenshot', err);
        },
      );
    }, 60);
  };

  const openPanel = (options?: OpenOptions, prompt?: PromptToast) => {
    setToast(null);
    if (prompt) {
      fromPrompt.current = prompt.eventId;
      const el = prompt.element;
      if (el?.isConnected) {
        anchor.current = el;
        setPinned(describeElement(el, core.selector, core.maskSelector, t('privateElement')));
      }
    }
    if (options?.type && FEEDBACK_TYPES.includes(options.type)) setType(options.type);
    if (typeof options?.text === 'string') setText(options.text.slice(0, 5000));
    if (open) {
      focusNext.current = 'text';
      return;
    }
    const active = document.activeElement;
    returnTo.current =
      active instanceof HTMLElement && active !== document.body && active !== core.host
        ? active
        : null;
    if (step === 'sent') reset();
    setEvidence({ ...core.snapshot(), env: collectEnv(core.release) });
    setOpen(true);
    setStep('compose');
    focusNext.current = 'text';
    core.setOpen(true);
    core.emit('open');
    captureShot();
  };

  const closePanel = () => {
    if (!open) return;
    stopPicking.current?.();
    stopPicking.current = null;
    setOpen(false);
    setListing(false);
    if (step === 'picking') setStep('compose');
    // A draft is kept only if they wrote something: closing an empty one starts
    // fresh next time, without the element they pointed at.
    if (step === 'sent' || !text.trim()) reset();
    clearShot();
    core.setOpen(false);
    core.emit('close');
    const target = returnTo.current?.isConnected ? returnTo.current : core.launcher();
    target?.focus();
  };

  function reset() {
    setType(undefined);
    setText('');
    setPinned(null);
    anchor.current = null;
    setDetails(false);
    setError(null);
    setInvalid({});
    setReceipt(null);
    setAsk(null);
    setAnswer('');
    setMatch(null);
    known.current = null;
    later.current = null;
    asked.current = false;
    fromPrompt.current = null;
    clientId.current = newClientId();
  }

  // The loader's API calls land here.
  bridge.open = act('ui.open', (options?: OpenOptions) => openPanel(options));
  bridge.prompt = (prompt) => {
    if (open) return false;
    const el = prompt.element;
    setToast({ prompt, rect: el?.isConnected ? el.getBoundingClientRect() : null });
    return true;
  };
  bridge.close = act('ui.close', closePanel);
  bridge.toggle = act('ui.toggle', () => (open ? closePanel() : openPanel()));

  useLayoutEffect(() => {
    const which = focusNext.current;
    if (!which) return;
    focusNext.current = null;
    const el = {
      text: textArea.current,
      unpin: unpinButton.current,
      point: pointButton.current,
      sent: sentHeading.current,
      cancel: pickCancel.current,
      followup: firstAnswer.current,
      match: matchYes.current,
      list: listHeading.current,
    }[which];
    if (el) {
      el.focus();
      if (el === textArea.current) {
        const end = textArea.current.value.length;
        textArea.current.setSelectionRange(end, end);
      }
    }
  });

  const startPick = act('ui.pick', () => {
    setStep('picking');
    focusNext.current = 'cancel';
    stopPicking.current = startPicking(document, {
      host: core.host,
      onHover: (el) => {
        if (!el) return setHover(null);
        const d = describeElement(el, core.selector, core.maskSelector, t('privateElement'));
        setHover({ rect: el.getBoundingClientRect(), label: d.label });
      },
      onPick: act('ui.pick.done', (el: Element) => {
        stopPicking.current = null;
        anchor.current = el;
        setPinned(describeElement(el, core.selector, core.maskSelector, t('privateElement')));
        setStep('compose');
        focusNext.current = 'unpin';
      }),
      onCancel: () => {
        stopPicking.current = null;
        setStep('compose');
        focusNext.current = 'point';
      },
      onError: (err) => core.report('ui.picker', err),
    });
  });

  const cancelPick = act('ui.pick.cancel', () => {
    stopPicking.current?.();
    stopPicking.current = null;
    setStep('compose');
    focusNext.current = 'point';
  });

  useEffect(() => () => stopPicking.current?.(), []);

  // The confirmation closes itself, unless the pointer is over the panel or the
  // person has used the keyboard in it since; then it waits for them to close it.
  const closeLater = useRef(closePanel);
  closeLater.current = closePanel;
  useEffect(() => {
    if (!open || step !== 'sent') return;
    engaged.current = false;
    const timer = setTimeout(() => {
      if (!engaged.current && !panel.current?.matches(':hover')) closeLater.current();
    }, SENT_MS);
    return () => clearTimeout(timer);
  }, [open, step]);

  const mine = useMemo(
    () => (open ? sentBy(core.projectKey, whoFor(core.identity())) : []),
    // Read again when the panel opens and after each send.
    [open, receipt, core],
  );

  const showList = act('ui.list', () => {
    engaged.current = true;
    setListing(true);
    focusNext.current = 'list';
  });
  const hideList = act('ui.list.back', () => {
    setListing(false);
    focusNext.current = step === 'sent' ? 'sent' : 'text';
  });

  // Next to the pinned element on desktop; in its corner otherwise. Styles are
  // set directly, so following the element on scroll never re-renders.
  const showPanelNow = open && step !== 'picking';
  const near = showPanelNow && !mobile && pinned !== null && !listing;
  const position = () => {
    const box = panel.current;
    const mark = outline.current;
    const el = anchor.current;
    const r = near && el?.isConnected ? el.getBoundingClientRect() : null;
    const spot =
      box && r
        ? placeNear(
            r,
            { width: box.offsetWidth, height: box.offsetHeight },
            { width: innerWidth, height: innerHeight },
          )
        : null;
    if (box) {
      Object.assign(
        box.style,
        spot
          ? { top: `${spot.top}px`, left: `${spot.left}px`, right: 'auto', bottom: 'auto' }
          : { top: '', left: '', right: '', bottom: '' },
      );
    }
    if (mark) {
      mark.style.display = r ? '' : 'none';
      if (r) {
        Object.assign(mark.style, {
          left: `${r.left - 3}px`,
          top: `${r.top - 3}px`,
          width: `${r.width + 6}px`,
          height: `${r.height + 6}px`,
        });
      }
    }
  };
  const positionLater = useRef(position);
  positionLater.current = position;
  useLayoutEffect(() => position());
  useEffect(() => {
    if (!near) return;
    let frame = 0;
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        try {
          positionLater.current();
        } catch (err) {
          core.report('ui.place', err);
        }
      });
    };
    // Capture, so scrolling inside any container is seen too.
    addEventListener('scroll', follow, { capture: true, passive: true });
    addEventListener('resize', follow, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener('scroll', follow, { capture: true });
      removeEventListener('resize', follow);
    };
  }, [near, core]);

  // An unanswered prompt goes away by itself; no outcome means "ignored".
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const endToast = (outcome: 'dismissed' | 'muted') =>
    act(`ui.prompt.${outcome}`, () => {
      toast?.prompt.done(outcome);
      setToast(null);
    });

  const tellUs = act('ui.prompt.open', () => {
    if (toast) openPanel(undefined, toast.prompt);
  });

  /** Next to the element when there is one, else above the launcher. */
  const toastPlace = (): Record<string, string> => {
    const r = toast?.rect;
    if (mobile || !r) return {};
    const left = Math.min(Math.max(r.left, 16), innerWidth - TOAST_WIDTH - 16);
    return r.bottom + 180 < innerHeight
      ? { left: `${left}px`, top: `${r.bottom + 10}px` }
      : { left: `${left}px`, bottom: `${Math.max(innerHeight - r.top + 10, 16)}px` };
  };

  /** `reply` answers the follow-up: a tapped choice, or '' to skip it. */
  const send = async (reply?: string) => {
    if (step === 'sending') return;
    const body = text.trim();
    setInvalid({ text: !body });
    if (!body) return textArea.current?.focus();
    if (!evidence) return;

    setError(null);
    setStep('sending');

    // P-07 and "Others reported this too": one check, only before the first send.
    if (core.config.followups && !asked.current) {
      asked.current = true;
      const check = await checkDraft(core, {
        text: body,
        ...(type ? { type } : {}),
        evidence: {
          env: evidence.env,
          console: evidence.console,
          network: evidence.network,
          trail: evidence.trail,
          ...(pinned ? { element: pinned.info } : {}),
        },
      });
      if (check.match || check.ask) {
        later.current = check.ask;
        if (check.match) setMatch(check.match);
        else setAsk(check.ask);
        setStep('compose');
        focusNext.current = check.match ? 'match' : 'followup';
        return;
      }
    }

    const said = (reply ?? answer).trim();
    const followups = ask
      ? [said ? { question: ask.question, answer: said } : { question: ask.question }]
      : [];
    try {
      let screenshotKey: string | undefined;
      if (shot?.status === 'ready') {
        // A failed upload never blocks the report itself.
        screenshotKey = await uploadScreenshot(core, shot.blob).catch(() => undefined);
      }
      const id = core.identity();
      const result = await submit(core, {
        clientId: clientId.current,
        ...(type ? { type } : {}),
        text: body,
        source: fromPrompt.current ? 'friction' : 'manual',
        ...(fromPrompt.current ? { promptEventId: fromPrompt.current } : {}),
        ...(id.user ? { user: id.user } : { anonymousId: id.anonymousId }),
        ...(id.account ? { account: id.account } : {}),
        evidence: {
          env: evidence.env,
          console: evidence.console,
          network: evidence.network,
          trail: evidence.trail,
          ...(pinned ? { element: pinned.info } : {}),
          ...(id.context ? { context: id.context } : {}),
        },
        ...(screenshotKey ? { screenshotKey } : {}),
        ...(followups.length ? { followups } : {}),
        ...(known.current ? { knownIssue: known.current } : {}),
      });
      setReceipt(result);
      remember(core.projectKey, { ref: result.ref, text: body, at: Date.now(), who: whoFor(id) });
      setStep('sent');
      clearShot();
      focusNext.current = 'sent';
      core.emit('submitted', { id: result.id, ref: result.ref });
    } catch (err) {
      setStep('compose');
      if (err instanceof ApiFailure) {
        const key: Record<ApiFailure['kind'], StringKey> = {
          offline: 'errorOffline',
          rate_limited: 'errorRateLimited',
          rejected: 'errorRejected',
          server: 'errorServer',
        };
        setError(key[err.kind]);
        if (err.kind === 'rejected') core.report('ui.submit', err);
      } else {
        setError('errorRejected');
        core.report('ui.submit', err);
      }
      core.emit('error', { code: err instanceof ApiFailure ? err.kind : 'unknown' });
    }
  };

  const onSubmit = (event: TargetedEvent<HTMLFormElement>) => {
    event.preventDefault();
    send().catch((err: unknown) => core.report('ui.submit', err));
  };

  const reply = (value: string) =>
    act('ui.followup.reply', () => {
      send(value).catch((err: unknown) => core.report('ui.submit', err));
    });

  /** "Yes, that's it" joins the issue and sends; "No" goes on to the question, if any. */
  const answerMatch = (same: boolean) =>
    act('ui.match', () => {
      if (!match) return;
      known.current = { id: match.id, same };
      setMatch(null);
      if (!same && later.current) {
        setAsk(later.current);
        focusNext.current = 'followup';
        return;
      }
      send('').catch((err: unknown) => core.report('ui.submit', err));
    });

  const backToCompose = act('ui.followup.back', () => {
    setAsk(null);
    setAnswer('');
    setMatch(null);
    known.current = null;
    setError(null);
    focusNext.current = 'text';
  });

  // W-07: keep Tab inside the dialog; Escape closes it.
  const onPanelKey = act('ui.keys', (event: TargetedKeyboardEvent<HTMLElement>) => {
    engaged.current = true;
    if (event.key === 'Escape') {
      event.preventDefault();
      closePanel();
      return;
    }
    if (event.key !== 'Tab' || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => !el.hasAttribute('disabled'),
    );
    const first = items[0];
    const last = items.at(-1);
    const active = core.root.activeElement;
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first?.focus();
    }
  });

  const vars = {
    '--o-panel': p.panel,
    '--o-fg': p.fg,
    '--o-muted': p.muted,
    '--o-line': p.line,
    '--o-tint': p.tint,
    '--o-field': p.field,
    '--o-field-line': p.fieldLine,
    '--o-err-bg': p.errBg,
    '--o-err-line': p.errLine,
    '--o-err-fg': p.errFg,
    '--o-accent': accent.accent,
    '--o-on-accent': accent.onAccent,
    '--o-accent-text': accent.accentText,
    '--o-ring': accent.ring,
  } as Record<string, string>;

  const consent = core.consent();
  const ev = evidence;
  const items: string[] = [t(consent ? 'item_page' : 'item_browser')];
  if (consent && ev) {
    const errors = ev.console.filter((c) => c.level === 'error').length;
    if (errors)
      items.push(t('item_console', { n: errors, errors: plural(errors, 'error', 'errors') }));
    if (ev.network.length) {
      const n = ev.network.length;
      items.push(t('item_network', { n, requests: plural(n, 'request', 'requests') }));
    }
    const clicks = ev.trail.filter((a) => a.kind === 'click').length;
    if (clicks) items.push(clicks === 1 ? t('item_trail_one') : t('item_trail', { n: clicks }));
  }
  if (pinned) items.push(t('item_element'));
  if (!consent) items.unshift(t('item_page'));

  const errorBox = error && (
    <div
      role="alert"
      class="flex gap-2.5 rounded-lg border border-err-line bg-err-bg px-3 py-2.5 text-sm text-err-fg"
    >
      <AlertIcon />
      <span>{t(error)}</span>
    </div>
  );

  const sendButton = (
    <button
      type="submit"
      aria-disabled={step === 'sending' || undefined}
      class={`rounded-lg bg-accent px-4 font-strong text-on-accent hover:bg-[color-mix(in_srgb,var(--o-accent)_86%,black)] ${
        mobile ? 'min-h-12 text-[16px]' : 'min-h-11'
      } ${step === 'sending' ? 'opacity-70' : ''}`}
    >
      {step === 'sending' ? t('sending') : error ? t('retry') : t('send')}
    </button>
  );

  const backLink = (
    <button
      type="button"
      onClick={backToCompose}
      class="min-h-9 self-start rounded-md px-1 text-sm text-muted underline underline-offset-[3px] hover:text-fg"
    >
      {t('followupBack')}
    </button>
  );

  const side = core.config.branding.launcher?.position === 'bottom-left' ? 'left-6' : 'right-6';
  const showPanel = open && step !== 'picking';

  return (
    <div class="otto" style={vars}>
      <div role="status" class="o-sr">
        {toast ? `${toast.prompt.question} ${t('promptHint')}` : ''}
      </div>
      {toast && !showPanel && (
        <section
          aria-label={t('promptLabel')}
          onKeyDown={act('ui.prompt.keys', (event: TargetedKeyboardEvent<HTMLElement>) => {
            if (event.key === 'Escape') endToast('dismissed')();
          })}
          style={toastPlace()}
          class={`o-panel fixed z-[2147483002] flex flex-col gap-3 rounded-xl bg-panel p-4 text-fg ${
            mobile
              ? 'inset-x-3 bottom-3'
              : toast.rect
                ? 'w-[300px]'
                : `${side} w-[300px] ${launcherShown ? 'bottom-[76px]' : 'bottom-6'}`
          }`}
        >
          <div class="flex items-start gap-2.5">
            <p class="min-w-0 flex-1 font-strong">{toast.prompt.question}</p>
            <button
              type="button"
              onClick={endToast('dismissed')}
              aria-label={t('promptNotNow')}
              class={`-mt-1 -mr-1.5 grid shrink-0 place-items-center rounded-md text-muted hover:bg-tint ${mobile ? 'size-11' : 'size-8'}`}
            >
              <CloseIcon size={14} />
            </button>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={tellUs}
              class={`rounded-lg bg-accent px-3.5 font-strong text-on-accent hover:bg-[color-mix(in_srgb,var(--o-accent)_86%,black)] ${mobile ? 'min-h-11' : 'min-h-9'}`}
            >
              {t('promptTellUs')}
            </button>
            <button
              type="button"
              onClick={endToast('dismissed')}
              class={`rounded-lg border border-field-line px-3 hover:bg-tint ${mobile ? 'min-h-11' : 'min-h-9'}`}
            >
              {t('promptNotNow')}
            </button>
            <button
              type="button"
              onClick={endToast('muted')}
              class={`ml-auto rounded-md px-1 text-sm text-muted underline underline-offset-[3px] hover:text-fg ${mobile ? 'min-h-11' : 'min-h-9'}`}
            >
              {t('promptMute')}
            </button>
          </div>
        </section>
      )}
      {showPanel && mobile && (
        <div
          class="fixed inset-0 z-[2147483001] bg-[rgba(13,26,22,0.42)]"
          aria-hidden="true"
          onClick={act('ui.backdrop', closePanel)}
        />
      )}

      {near && (
        <div
          ref={outline}
          aria-hidden="true"
          class="pointer-events-none fixed z-[2147483001] rounded-sm border-2 border-accent"
        />
      )}
      {showPanel && (
        <section
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={t('dialogLabel')}
          onKeyDown={onPanelKey}
          class={`o-panel fixed z-[2147483002] flex flex-col overflow-hidden bg-panel text-fg ${
            mobile
              ? 'inset-x-0 bottom-0 max-h-[92vh] rounded-t-[18px]'
              : `${side} w-[368px] max-h-[calc(100vh-112px)] rounded-xl ${launcherShown ? 'bottom-[76px]' : 'bottom-6'}`
          }`}
        >
          <header class="flex shrink-0 items-center gap-2.5 border-b border-line bg-panel py-2.5 pr-2.5 pl-4 text-fg">
            <Mark />
            <span class="flex-1" />
            {mine.length > 0 && !listing && (
              <button
                type="button"
                onClick={showList}
                class={`rounded-md px-2 text-sm text-muted hover:bg-tint hover:text-fg ${mobile ? 'min-h-11' : 'min-h-8'}`}
              >
                {t('yourFeedback')}
              </button>
            )}
            <button
              type="button"
              onClick={act('ui.close', closePanel)}
              aria-label={t('close')}
              class={`grid place-items-center rounded-md text-muted hover:bg-tint hover:text-fg ${mobile ? 'size-11' : 'size-8'}`}
            >
              <CloseIcon size={mobile ? 18 : 16} />
            </button>
          </header>

          <div class="min-h-0 overflow-y-auto">
            {listing ? (
              <div class="flex flex-col gap-3 px-4 pt-4 pb-4">
                <div>
                  <h2 ref={listHeading} tabIndex={-1} class="text-lg font-strong outline-none">
                    {t('yourFeedback')}
                  </h2>
                  <p class="mt-0.5 text-sm text-muted">{t('yourFeedbackHint')}</p>
                </div>
                <ul class="flex flex-col divide-y divide-line">
                  {mine.map((item) => (
                    <li key={item.ref} class="py-2.5 first:pt-0">
                      <p class="line-clamp-3 break-words whitespace-pre-line">{item.text}</p>
                      <p class="mt-1 text-xs text-muted tabular-nums">
                        {item.ref} · {ago(item.at)}
                      </p>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={hideList}
                  class="self-start rounded-md px-1 text-sm text-fg underline underline-offset-[3px] min-h-9"
                >
                  {t('back')}
                </button>
              </div>
            ) : step === 'sent' && receipt ? (
              <div class="px-4 pt-5 pb-5">
                <h2 ref={sentHeading} tabIndex={-1} class="text-lg font-strong outline-none">
                  {t('sentTitle')}
                </h2>
                <p class="mt-1 text-muted">
                  {t('sentNext')} {t('sentRef')}{' '}
                  <strong class="font-strong tracking-[0.02em] text-fg tabular-nums">
                    {receipt.ref}
                  </strong>
                  .
                </p>
              </div>
            ) : match ? (
              <div class="flex flex-col gap-3.5 p-4">
                <div>
                  <h2 class="text-lg font-strong">{t('matchTitle')}</h2>
                  <p class="mt-2 rounded-lg border border-line bg-tint px-3 py-2.5 font-semibold">
                    {match.title}
                  </p>
                  <p class="mt-2 text-sm text-muted">{t('matchHint')}</p>
                </div>
                {errorBox}
                <div class="flex flex-col gap-2">
                  <button
                    type="button"
                    ref={matchYes}
                    onClick={answerMatch(true)}
                    aria-disabled={step === 'sending' || undefined}
                    class={`rounded-lg bg-accent px-4 font-strong text-on-accent hover:bg-[color-mix(in_srgb,var(--o-accent)_86%,black)] ${mobile ? 'min-h-12 text-[16px]' : 'min-h-11'} ${step === 'sending' ? 'opacity-70' : ''}`}
                  >
                    {step === 'sending' ? t('sending') : t('matchYes')}
                  </button>
                  <button
                    type="button"
                    onClick={answerMatch(false)}
                    aria-disabled={step === 'sending' || undefined}
                    class={`rounded-lg border border-field-line px-4 font-semibold hover:bg-tint ${mobile ? 'min-h-12 text-[16px]' : 'min-h-11'}`}
                  >
                    {t('matchNo')}
                  </button>
                </div>
                {backLink}
              </div>
            ) : ask ? (
              <form class="flex flex-col gap-3.5 p-4" noValidate onSubmit={onSubmit}>
                <div>
                  <h2 class="text-lg font-strong">{t('followupTitle')}</h2>
                  <p class="mt-1 font-semibold" id="otto-ask">
                    {ask.question}
                  </p>
                </div>
                {ask.choices.length ? (
                  <ul class="flex flex-col gap-2" aria-labelledby="otto-ask">
                    {ask.choices.map((choice, i) => (
                      <li key={choice}>
                        <button
                          type="button"
                          ref={i === 0 ? (firstAnswer as never) : undefined}
                          onClick={reply(choice)}
                          aria-disabled={step === 'sending' || undefined}
                          class={`w-full rounded-lg border border-field-line px-3 text-left font-semibold hover:bg-tint ${mobile ? 'min-h-12 text-[16px]' : 'min-h-11'}`}
                        >
                          {choice}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div class="flex flex-col gap-1">
                  <label
                    for="otto-answer"
                    class={ask.choices.length ? 'text-sm text-muted' : 'o-sr'}
                  >
                    {ask.choices.length ? t('followupOwnWords') : ask.question}
                  </label>
                  <textarea
                    id="otto-answer"
                    ref={ask.choices.length ? undefined : (firstAnswer as never)}
                    rows={2}
                    maxLength={FOLLOWUP_LIMITS.answerMaxLength}
                    value={answer}
                    onInput={(e) => setAnswer(e.currentTarget.value)}
                    class={`o-field w-full resize-y rounded-lg border border-field-line bg-field px-3 py-2 ${
                      mobile ? 'text-[16px]' : ''
                    }`}
                  />
                </div>
                {errorBox}
                {sendButton}
                <div class="-mt-1 flex flex-wrap justify-between gap-2 text-sm">
                  {backLink}
                  <button
                    type="button"
                    onClick={reply('')}
                    aria-disabled={step === 'sending' || undefined}
                    class="min-h-9 rounded-md px-1 text-fg underline underline-offset-[3px]"
                  >
                    {t('followupSkip')}
                  </button>
                </div>
              </form>
            ) : (
              <form class="flex flex-col gap-3.5 p-4" noValidate onSubmit={onSubmit}>
                <textarea
                  id="otto-text"
                  ref={textArea}
                  rows={4}
                  maxLength={5000}
                  value={text}
                  placeholder={t('question')}
                  aria-label={t('question')}
                  onInput={(e) => setText(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    // Ctrl or Cmd + Enter sends.
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      send().catch((err: unknown) => core.report('ui.submit', err));
                    }
                  }}
                  aria-invalid={invalid.text || undefined}
                  aria-describedby={invalid.text ? 'otto-text-error' : undefined}
                  class={`o-field min-h-[92px] w-full resize-y rounded-lg border bg-field px-3 py-2.5 ${
                    invalid.text ? 'border-err-fg' : 'border-field-line'
                  } ${mobile ? 'text-[16px]' : ''}`}
                />
                {invalid.text && (
                  <p id="otto-text-error" class="-mt-2 text-sm text-err-fg">
                    {t('textRequired')}
                  </p>
                )}

                <div class="flex flex-wrap gap-2">
                  {shot?.status === 'taking' && (
                    <div class="flex h-11 items-center rounded-lg border border-line px-3 text-sm text-muted">
                      {t('screenshotTaking')}
                    </div>
                  )}
                  {shot?.status === 'ready' && (
                    <div class="flex items-center gap-2 rounded-lg border border-line p-1">
                      <img
                        src={shot.url}
                        alt={t('screenshotAlt')}
                        class="h-9 w-14 rounded-sm border border-line bg-tint object-contain"
                      />
                      <span class="text-sm">{t('screenshot')}</span>
                      <button
                        type="button"
                        onClick={act('ui.shot.remove', clearShot)}
                        aria-label={t('removeScreenshot')}
                        class="grid size-8 place-items-center rounded-sm text-muted hover:bg-tint"
                      >
                        <CloseIcon size={14} />
                      </button>
                    </div>
                  )}
                  {pinned ? (
                    <div class="flex items-center gap-2 rounded-lg border border-accent bg-[color-mix(in_srgb,var(--o-accent)_9%,transparent)] py-1 pr-1 pl-2.5 text-accent-text">
                      <PinnedIcon />
                      <span class="text-sm font-strong">{pinned.label}</span>
                      <button
                        ref={unpinButton}
                        type="button"
                        onClick={act('ui.unpin', () => {
                          setPinned(null);
                          anchor.current = null;
                          focusNext.current = 'point';
                        })}
                        aria-label={t('removePinned')}
                        class="grid size-8 place-items-center rounded-sm hover:bg-tint"
                      >
                        <CloseIcon size={14} />
                      </button>
                    </div>
                  ) : (
                    <button
                      ref={pointButton}
                      type="button"
                      onClick={startPick}
                      aria-label={t('pointAtIt')}
                      title={t('pointAtIt')}
                      class="grid size-11 place-items-center rounded-lg border border-dashed border-field-line text-muted hover:bg-tint hover:text-fg"
                    >
                      <TargetIcon />
                    </button>
                  )}
                </div>

                <div class="text-sm text-muted">
                  <p>
                    {t('alsoSends', { items: joinList([...new Set(items)]) })}{' '}
                    <button
                      type="button"
                      aria-expanded={details}
                      aria-controls="otto-details"
                      onClick={act('ui.details', () => setDetails(!details))}
                      class="text-fg underline underline-offset-[3px]"
                    >
                      {details ? t('hideDetails') : t('seeDetails')}
                    </button>
                  </p>
                  {details && <p class="mt-1.5">{t('never')}</p>}
                  {details && ev && (
                    <ul
                      id="otto-details"
                      class="mt-2 flex flex-col gap-1 rounded-lg bg-tint px-3 py-2.5 text-xs break-words tabular-nums"
                    >
                      {detailLines(
                        t,
                        consent ? ev : { ...ev, console: [], network: [], trail: [] },
                        pinned,
                        shot?.status === 'ready',
                      ).map((line, i) => (
                        // Lines can repeat (the same error twice), so key by position.
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  )}
                </div>

                {errorBox}
                {sendButton}
              </form>
            )}
          </div>
        </section>
      )}

      {open && step === 'picking' && (
        <>
          {hover && (
            <div
              aria-hidden="true"
              class="pointer-events-none fixed z-[2147483002] rounded-sm border-2 border-accent"
              style={{
                left: `${hover.rect.left - 3}px`,
                top: `${hover.rect.top - 3}px`,
                width: `${hover.rect.width + 6}px`,
                height: `${hover.rect.height + 6}px`,
              }}
            >
              <span
                class={`absolute right-0 ${hover.rect.top < 32 ? 'top-full mt-1.5' : 'bottom-full mb-1.5'} rounded-sm bg-accent px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-on-accent`}
              >
                {hover.label}
              </span>
            </div>
          )}
          <div class="o-pickbar fixed inset-x-0 bottom-7 z-[2147483002] mx-auto flex w-fit max-w-[calc(100vw-32px)] items-center gap-3.5 rounded-xl border border-line bg-panel py-2.5 pr-2.5 pl-4 text-fg">
            <TargetIcon />
            <div role="status" class="text-sm">
              <p>{t('pickHint')}</p>
              <p class="text-muted">{t('pickKeys')}</p>
            </div>
            <button
              ref={pickCancel}
              type="button"
              onClick={cancelPick}
              class="shrink-0 rounded-md border border-field-line px-2.5 py-1.5 text-sm hover:bg-tint"
            >
              {t('cancel')} <span class="text-muted">Esc</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
