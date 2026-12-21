/** Elements whose content people type. Their values are never read. */
export const FIELD_SELECTOR =
  'input,textarea,select,[contenteditable]:not([contenteditable="false"])';

/** Elements a click is "on", for the trail and for labels. */
const ACTIONABLE =
  'a,button,summary,label,input,select,textarea,[role=button],[role=link],[role=tab],[role=menuitem],[role=option]';

/** CAPTURE_LIMITS.elementTextMaxLength, inlined: the loader keeps only what it uses. */
const TEXT_MAX = 200;

export const now = (): string => new Date().toISOString();

export function push<T>(list: T[], item: T, max: number): void {
  list.push(item);
  if (list.length > max) list.splice(0, list.length - max);
}

const SAFE_ID = /^[A-Za-z][\w-]{0,63}$/;
/** Ids that frameworks generate change between renders, so they make poor selectors. */
const GENERATED_ID = /\d{3,}|^(?:radix|headlessui|mui|react-aria|:r)/i;

/**
 * A readable CSS selector for an element: the nearest stable id or test id,
 * then tag names with `:nth-of-type` where needed. Capped at five levels.
 */
export function cssSelector(el: Element): string {
  const parts: string[] = [];
  let node: Element | null = el;
  while (node && parts.length < 5) {
    const id = node.id;
    if (id && SAFE_ID.test(id) && !GENERATED_ID.test(id)) {
      parts.unshift(`#${id}`);
      break;
    }
    const testId = node.getAttribute('data-testid') ?? node.getAttribute('data-test');
    if (testId && testId.length < 64 && !/["\\]/.test(testId)) {
      parts.unshift(`[data-testid="${testId}"]`);
      break;
    }
    const tag = node.localName;
    if (tag === 'html' || tag === 'body') {
      parts.unshift(tag);
      break;
    }
    let part = tag;
    const parent: Element | null = node.parentElement;
    if (parent) {
      let index = 0;
      let count = 0;
      for (const child of parent.children) {
        if (child.localName === tag) {
          count++;
          if (child === node) index = count;
        }
      }
      if (count > 1) part += `:nth-of-type(${index})`;
    }
    parts.unshift(part);
    node = parent;
  }
  return parts.join(' > ').slice(0, 1000);
}

export function actionable(el: Element): Element {
  return el.closest(ACTIONABLE) ?? el;
}

export function isField(el: Element): boolean {
  return el.matches(FIELD_SELECTOR);
}

/** True when the element is private, or inside something private. */
export function isMasked(el: Element, maskSelector: string): boolean {
  try {
    return el.closest(maskSelector) !== null;
  } catch {
    return true;
  }
}

/**
 * Visible label for an element: its aria-label, or its text when short.
 * Never the value of a field, and nothing when it holds private content.
 */
export function labelOf(el: Element, maskSelector: string): string | undefined {
  if (isMasked(el, maskSelector)) return undefined;
  const aria = el.getAttribute('aria-label');
  if (aria) return aria.trim().slice(0, TEXT_MAX) || undefined;
  if (isField(el)) return undefined;
  try {
    if (el.querySelector(`${maskSelector},${FIELD_SELECTOR}`)) return undefined;
  } catch {
    return undefined;
  }
  const raw = el.textContent;
  if (!raw || raw.length > 1000) return undefined;
  return raw.replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX) || undefined;
}

/** Keeps the query keys but empties their values, and drops fragments that carry values. */
export function scrubUrl(raw: string, base?: string): string {
  try {
    const url = new URL(raw, base ?? location.href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return url.protocol;
    const keys = [...new Set(url.searchParams.keys())];
    url.search = keys.length ? `?${keys.map((k) => `${encodeURIComponent(k)}=`).join('&')}` : '';
    if (/[=&]/.test(url.hash)) url.hash = '';
    url.username = '';
    url.password = '';
    return url.href.slice(0, 2000);
  } catch {
    return '';
  }
}

/** Builds one selector list from the built-in mask and the project's, dropping invalid ones. */
export function buildMaskSelector(projectMasks: readonly string[]): string {
  const valid = ['[data-private]'];
  for (const s of projectMasks) {
    try {
      document.querySelector(s);
      valid.push(s);
    } catch {
      // An invalid selector from settings must not break capture.
    }
  }
  return valid.join(',');
}
