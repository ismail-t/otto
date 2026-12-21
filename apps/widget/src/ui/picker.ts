/**
 * "Point at it" (C-03). While picking, clicks on the page are caught before
 * the page sees them, so pointing at a button never presses it. Keyboard
 * users move between the page's interactive items with Tab and choose with
 * Enter (WCAG 2.1.1); Escape cancels.
 */

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"]),[contenteditable]:not([contenteditable="false"])';

const SWALLOWED = [
  'pointerdown',
  'pointerup',
  'mousedown',
  'mouseup',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
  'touchstart',
  'touchend',
] as const;

export interface PickerOptions {
  host: Element;
  onHover(el: Element | null): void;
  onPick(el: Element): void;
  onCancel(): void;
  onError(err: unknown): void;
}

function visible(el: Element): boolean {
  return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
}

export function focusableIn(doc: Document, host: Element): HTMLElement[] {
  return [...doc.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el !== host && !host.contains(el) && visible(el),
  );
}

export function startPicking(doc: Document, options: PickerOptions): () => void {
  const win = doc.defaultView ?? window;
  const { host } = options;
  const own = (target: EventTarget | null) => target === host;
  let done = false;

  const wrap =
    <E extends Event>(fn: (event: E) => void) =>
    (event: E) => {
      try {
        fn(event);
      } catch (err) {
        options.onError(err);
      }
    };

  const swallow = wrap((event: Event) => {
    if (own(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'click' && event.target instanceof win.Element) finish(event.target);
  });

  const hover = wrap((event: Event) => {
    const target = event.target;
    options.onHover(own(target) || !(target instanceof win.Element) ? null : target);
  });

  const keydown = wrap((event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      stop();
      options.onCancel();
      return;
    }
    const active = doc.activeElement;
    if (event.key === 'Tab') {
      const items = focusableIn(doc, host);
      if (items.length === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const index = active instanceof win.HTMLElement ? items.indexOf(active) : -1;
      const next = event.shiftKey
        ? items[index <= 0 ? items.length - 1 : index - 1]
        : items[(index + 1) % items.length];
      next?.focus();
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && active && !own(active)) {
      if (active === doc.body || active === doc.documentElement) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      finish(active);
    }
  });

  const focusin = wrap((event: FocusEvent) => {
    if (!own(event.target) && event.target instanceof win.Element) options.onHover(event.target);
  });

  const listen = { capture: true } as const;
  for (const type of SWALLOWED) win.addEventListener(type, swallow, listen);
  win.addEventListener('pointerover', hover, listen);
  win.addEventListener('keydown', keydown, listen);
  win.addEventListener('focusin', focusin, listen);

  function stop() {
    if (done) return;
    done = true;
    for (const type of SWALLOWED) win.removeEventListener(type, swallow, listen);
    win.removeEventListener('pointerover', hover, listen);
    win.removeEventListener('keydown', keydown, listen);
    win.removeEventListener('focusin', focusin, listen);
    options.onHover(null);
  }

  function finish(el: Element) {
    stop();
    options.onPick(el);
  }

  return stop;
}
