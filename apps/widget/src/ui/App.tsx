import {
  type ConsoleEntry,
  type EnvInfo,
  FEEDBACK_TYPES,
  type FeedbackType,
  FOLLOWUP_LIMITS,
  type NetworkEntry,
  type SubmissionReceipt,
  type TrailAction,
} from '@otto/types';
import type { TargetedEvent, TargetedKeyboardEvent } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Buffers, Core, OpenOptions, PromptToast } from '../core/types';
import { ApiFailure, askFollowups, submit, uploadScreenshot } from './api';
import { describeElement, type Pinned } from './element';
import { collectEnv } from './env';
import { AlertIcon, CloseIcon, Mark, PinnedIcon, TargetIcon } from './icons';
import { startPicking } from './picker';
import { takeScreenshot } from './screenshot';
import { createStrings, joinList, plural, type StringKey, type Strings } from './strings';
import { accentTokens, PALETTE, resolveMode } from './theme';

export interface Bridge {
  open(options?: OpenOptions): void;
  close(): void;
  toggle(): void;
  prompt(toast: PromptToast): boolean;
}

/** How long an unanswered prompt stays before it quietly goes (counts as ignored). */
const TOAST_MS = 20_000;
const TOAST_WIDTH = 300;

type Step = 'compose' | 'picking' | 'sending' | 'sent';
type Shot = { status: 'taking' } | { status: 'ready'; blob: Blob; url: string } | null;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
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
  const t = useMemo(() => createStrings(core.config.branding.strings), [core]);
  const project = core.config.projectName;
  const prefersDark = useMedia('(prefers-color-scheme: dark)');
  const mobile = useMedia('(max-width: 639px)');
  const mode = resolveMode(core.config.branding.theme, prefersDark);
  const accent = accentTokens(core.config.branding.brandColor, mode);
  const p = PALETTE[mode];
  const launcherShown = core.launcher() !== null;

  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('compose');
  const [type, setType] = useState<FeedbackType | undefined>();
  const [text, setText] = useState('');
  const [email, setEmail] = useState('');
  const [shot, setShot] = useState<Shot>(null);
  const [pinned, setPinned] = useState<Pinned | null>(null);
  const [hover, setHover] = useState<{ rect: DOMRect; label: string } | null>(null);
  const [details, setDetails] = useState(false);
  const [error, setError] = useState<StringKey | null>(null);
  const [invalid, setInvalid] = useState<{ text?: boolean; email?: boolean }>({});
  const [receipt, setReceipt] = useState<SubmissionReceipt | null>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  /** P-07: questions from the AI, shown once before sending. */
  const [questions, setQuestions] = useState<string[]>([]);
  /** P-03: the proactive prompt on screen, and where to put it. */
  const [toast, setToast] = useState<{ prompt: PromptToast; rect: DOMRect | null } | null>(null);
  /** Set when the panel was opened from a prompt: the feedback answers it. */
  const fromPrompt = useRef<string | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
  const asked = useRef(false);
  const firstAnswer = useRef<HTMLTextAreaElement>(null);

  const clientId = useRef(newClientId());
  const returnTo = useRef<HTMLElement | null>(null);
  const stopPicking = useRef<(() => void) | null>(null);
  const shotRun = useRef(0);
  const panel = useRef<HTMLElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const pointButton = useRef<HTMLButtonElement>(null);
  const unpinButton = useRef<HTMLButtonElement>(null);
  const sentHeading = useRef<HTMLHeadingElement>(null);
  const pickCancel = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<'text' | 'unpin' | 'point' | 'sent' | 'cancel' | 'followup' | null>(
    null,
  );

  const identity = core.identity();
  const identified = Boolean(identity.user);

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
    if (step === 'picking') setStep('compose');
    if (step === 'sent') reset();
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
    setDetails(false);
    setError(null);
    setInvalid({});
    setReceipt(null);
    setQuestions([]);
    setAnswers([]);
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

  const send = async (skip = false) => {
    if (step === 'sending') return;
    const body = text.trim();
    const mail = email.trim();
    const problems = { text: !body, email: !identified && mail !== '' && !EMAIL.test(mail) };
    setInvalid(problems);
    if (problems.text) return textArea.current?.focus();
    if (problems.email) return emailInput.current?.focus();
    if (!evidence) return;

    setError(null);
    setStep('sending');

    // P-07: one round of questions, only when the AI finds the feedback vague.
    if (core.config.followups && !asked.current) {
      asked.current = true;
      const asks = await askFollowups(core, {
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
      if (asks.length) {
        setQuestions(asks);
        setAnswers(asks.map(() => ''));
        setStep('compose');
        focusNext.current = 'followup';
        return;
      }
    }

    const followups = questions.map((question, i) => {
      const answer = skip ? '' : (answers[i] ?? '').trim();
      return answer ? { question, answer } : { question };
    });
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
        ...(!id.user && mail ? { email: mail } : {}),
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
      });
      setReceipt(result);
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

  const skipFollowups = act('ui.followup.skip', () => {
    send(true).catch((err: unknown) => core.report('ui.submit', err));
  });

  const backToCompose = act('ui.followup.back', () => {
    setQuestions([]);
    setAnswers([]);
    setError(null);
    focusNext.current = 'text';
  });

  // W-07: keep Tab inside the dialog; Escape closes it.
  const onPanelKey = act('ui.keys', (event: TargetedKeyboardEvent<HTMLElement>) => {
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
      {step === 'sending'
        ? t('sending')
        : error
          ? t('retry')
          : project
            ? t('send', { project })
            : t('sendFallback')}
    </button>
  );

  const side = core.config.branding.launcher?.position === 'bottom-left' ? 'left-6' : 'right-6';
  const showPanel = open && step !== 'picking';

  return (
    <div class="otto" data-theme={mode} style={vars}>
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

      {showPanel && (
        <section
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={project ? t('dialogLabel', { project }) : t('dialogFallback')}
          onKeyDown={onPanelKey}
          class={`o-panel fixed z-[2147483002] flex flex-col overflow-hidden bg-panel text-fg ${
            mobile
              ? 'inset-x-0 bottom-0 max-h-[92vh] rounded-t-[18px]'
              : `${side} w-[368px] max-h-[calc(100vh-112px)] rounded-xl ${launcherShown ? 'bottom-[76px]' : 'bottom-6'}`
          }`}
        >
          <header class="flex shrink-0 items-center gap-2.5 bg-ink py-2.5 pr-2.5 pl-4 text-on-ink">
            <Mark />
            <span class="min-w-0 flex-1 truncate text-sm text-on-ink-muted">
              {project ? t('headerFor', { project }) : ''}
            </span>
            <button
              type="button"
              onClick={act('ui.close', closePanel)}
              aria-label={t('close')}
              class={`grid place-items-center rounded-md text-on-ink hover:bg-white/10 ${mobile ? 'size-11' : 'size-8'}`}
            >
              <CloseIcon size={mobile ? 18 : 16} />
            </button>
          </header>

          <div class="min-h-0 overflow-y-auto">
            {step === 'sent' && receipt ? (
              <div class="flex flex-col gap-3.5 px-4 pt-5 pb-4">
                <div>
                  <h2 ref={sentHeading} tabIndex={-1} class="text-lg font-strong outline-none">
                    {t('sentTitle')}
                  </h2>
                  <p class="mt-1 text-muted">
                    {t('sentRef')}{' '}
                    <strong class="font-strong tracking-[0.02em] text-fg tabular-nums">
                      {receipt.ref}
                    </strong>
                  </p>
                </div>
                <Loop t={t} />
                <p class="text-center text-sm text-muted">
                  {(identity.user?.email ?? email.trim()) ? t('sentEmail') : t('sentNoEmail')}
                </p>
                <button
                  type="button"
                  onClick={act('ui.done', closePanel)}
                  class="rounded-lg border border-field-line py-2.5 font-semibold hover:bg-tint"
                >
                  {t('done')}
                </button>
              </div>
            ) : questions.length ? (
              <form class="flex flex-col gap-3.5 p-4" noValidate onSubmit={onSubmit}>
                <div>
                  <h2 class="text-lg font-strong">{t('followupTitle')}</h2>
                  <p class="mt-1 text-sm text-muted">{t('followupHint')}</p>
                </div>
                {questions.map((question, i) => (
                  <div key={question} class="flex flex-col gap-1">
                    <label for={`otto-followup-${i}`} class="font-semibold">
                      {question}
                    </label>
                    <textarea
                      id={`otto-followup-${i}`}
                      ref={i === 0 ? firstAnswer : undefined}
                      rows={2}
                      maxLength={FOLLOWUP_LIMITS.answerMaxLength}
                      value={answers[i] ?? ''}
                      onInput={(e) => {
                        const value = e.currentTarget.value;
                        setAnswers((all) => all.map((a, j) => (j === i ? value : a)));
                      }}
                      class={`o-field w-full resize-y rounded-lg border border-field-line bg-field px-3 py-2 ${
                        mobile ? 'text-[16px]' : ''
                      }`}
                    />
                  </div>
                ))}
                {errorBox}
                {sendButton}
                <div class="-mt-1 flex flex-wrap justify-between gap-2 text-sm">
                  <button
                    type="button"
                    onClick={backToCompose}
                    class="min-h-9 rounded-md px-1 text-muted underline underline-offset-[3px] hover:text-fg"
                  >
                    {t('followupBack')}
                  </button>
                  <button
                    type="button"
                    onClick={skipFollowups}
                    aria-disabled={step === 'sending' || undefined}
                    class="min-h-9 rounded-md px-1 text-fg underline underline-offset-[3px]"
                  >
                    {t('followupSkip')}
                  </button>
                </div>
              </form>
            ) : (
              <form class="flex flex-col gap-3.5 p-4" noValidate onSubmit={onSubmit}>
                <label for="otto-text" class="text-lg font-strong">
                  {t('question')}
                </label>
                <fieldset class="-mt-1 flex min-w-0 flex-wrap gap-1.5">
                  <legend class="o-sr">{t('typeGroup')}</legend>
                  {FEEDBACK_TYPES.map((id) => {
                    const on = type === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={on}
                        onClick={act('ui.type', () => setType(on ? undefined : id))}
                        class={`rounded-full border px-3 text-sm ${mobile ? 'min-h-9' : 'min-h-7'} ${
                          on
                            ? 'border-accent bg-[color-mix(in_srgb,var(--o-accent)_12%,transparent)] font-strong text-accent-text'
                            : 'border-field-line hover:bg-tint'
                        }`}
                      >
                        {t(`type_${id}`)}
                      </button>
                    );
                  })}
                </fieldset>
                <textarea
                  id="otto-text"
                  ref={textArea}
                  rows={4}
                  maxLength={5000}
                  value={text}
                  onInput={(e) => setText(e.currentTarget.value)}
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
                      class="flex h-11 items-center gap-2 rounded-lg border border-dashed border-field-line px-3 text-sm hover:bg-tint"
                    >
                      <TargetIcon />
                      {t('pointAtIt')}
                    </button>
                  )}
                </div>

                <div class="rounded-lg bg-tint px-3 py-2.5 text-sm text-muted">
                  <p class="text-fg">{t('alsoSends', { items: joinList([...new Set(items)]) })}</p>
                  <p class="mt-1">{t('never')}</p>
                  <button
                    type="button"
                    aria-expanded={details}
                    aria-controls="otto-details"
                    onClick={act('ui.details', () => setDetails(!details))}
                    class="mt-1.5 text-fg underline underline-offset-[3px]"
                  >
                    {details ? t('hideDetails') : t('seeDetails')}
                  </button>
                  {details && ev && (
                    <ul
                      id="otto-details"
                      class="mt-2 flex flex-col gap-1 text-xs break-words tabular-nums"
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

                {!identified && (
                  <div class="flex flex-col gap-1">
                    <label for="otto-email" class="text-sm font-semibold">
                      {t('email')} <span class="font-normal text-muted">{t('optional')}</span>
                    </label>
                    <input
                      id="otto-email"
                      ref={emailInput}
                      type="email"
                      autoComplete="email"
                      value={email}
                      onInput={(e) => setEmail(e.currentTarget.value)}
                      aria-invalid={invalid.email || undefined}
                      aria-describedby="otto-email-hint"
                      class={`o-field w-full rounded-lg border bg-field px-3 py-2 ${
                        invalid.email ? 'border-err-fg' : 'border-field-line'
                      } ${mobile ? 'text-[16px]' : ''}`}
                    />
                    <span
                      id="otto-email-hint"
                      class={`text-xs ${invalid.email ? 'text-err-fg' : 'text-muted'}`}
                    >
                      {invalid.email ? t('emailInvalid') : t('emailHint')}
                    </span>
                  </div>
                )}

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
          <div class="o-pickbar fixed inset-x-0 bottom-7 z-[2147483002] mx-auto flex w-fit max-w-[calc(100vw-32px)] items-center gap-3.5 rounded-xl bg-ink py-2.5 pr-2.5 pl-4 text-on-ink">
            <TargetIcon />
            <div role="status" class="text-sm">
              <p>{t('pickHint')}</p>
              <p class="text-on-ink-muted">{t('pickKeys')}</p>
            </div>
            <button
              ref={pickCancel}
              type="button"
              onClick={cancelPick}
              class="shrink-0 rounded-md border border-ink-line px-2.5 py-1.5 text-sm"
            >
              {t('cancel')} <span class="text-on-ink-muted">Esc</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The signature: where the report goes next. Sent is lit; the accent line
 * sets off towards Linear, and the dashed path shows it coming back to you.
 */
function Loop({ t }: { t: Strings }) {
  const stages: StringKey[] = ['stage_sent', 'stage_linear', 'stage_fixed', 'stage_back'];
  return (
    <div class="pt-3.5 pb-1.5">
      <ol class="mb-1.5 grid grid-cols-4 text-center text-xs">
        {stages.map((key, i) => (
          <li
            key={key}
            aria-current={i === 0 ? 'step' : undefined}
            class={i === 0 ? 'font-strong text-accent-text' : 'text-muted'}
          >
            {t(key)}
          </li>
        ))}
      </ol>
      <svg viewBox="0 0 336 52" fill="none" aria-hidden="true" class="h-auto w-full">
        <path d="M42 10H294" stroke="var(--o-line)" stroke-width="2" />
        <path
          d="M294 10c24 0 24 34 0 34H42c-24 0-24-34 0-34"
          stroke="var(--o-field-line)"
          stroke-width="1.5"
          stroke-dasharray="3 4"
        />
        <path
          class="o-loop-run"
          d="M42 10H84"
          stroke="var(--o-accent)"
          stroke-width="2.5"
          stroke-linecap="round"
        />
        <circle class="o-loop-node" cx="42" cy="10" r="6" fill="var(--o-accent)" />
        {[126, 210, 294].map((cx) => (
          <circle
            key={cx}
            cx={cx}
            cy="10"
            r="5"
            fill="var(--o-panel)"
            stroke="var(--o-field-line)"
            stroke-width="2"
          />
        ))}
      </svg>
    </div>
  );
}
