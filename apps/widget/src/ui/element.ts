import type { ElementInfo } from '@otto/types';
import { isMasked, labelOf } from '../core/dom';

/** XPath fallback for the selector (C-03). */
export function xpathOf(el: Element): string {
  const parts: string[] = [];
  let node: Element | null = el;
  while (node && parts.length < 12) {
    if (node.id && /^[A-Za-z][\w-]*$/.test(node.id)) {
      parts.unshift(`//*[@id="${node.id}"]`);
      return parts.join('/').slice(0, 1000);
    }
    const tag = node.localName;
    let index = 1;
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.localName === tag) index++;
    }
    parts.unshift(`${tag}[${index}]`);
    node = node.parentElement;
  }
  return `/${parts.join('/')}`.slice(0, 1000);
}

type FiberLike = { type?: unknown; return?: FiberLike | null };
type Named = {
  displayName?: unknown;
  name?: unknown;
  __name?: unknown;
  render?: Named;
  type?: Named;
};

/** Minified names ("a", "Xe") are noise; keep names a person would recognise. */
function readable(name: unknown): string | undefined {
  return typeof name === 'string' && /^[A-Z][\w$]{2,}/.test(name) ? name.slice(0, 200) : undefined;
}

function nameOf(type: unknown): string | undefined {
  if (!type || (typeof type !== 'function' && typeof type !== 'object')) return undefined;
  const t = type as Named;
  return (
    readable(t.displayName) ??
    readable(t.name) ??
    readable(t.__name) ??
    (t.render ? nameOf(t.render) : undefined) ??
    (t.type ? nameOf(t.type) : undefined)
  );
}

/** React or Vue component that rendered the element, when detectable (C-03). */
export function componentNameOf(el: Element): string | undefined {
  let node: Element | null = el;
  for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
    const record = node as unknown as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')) {
        let fiber = record[key] as FiberLike | null | undefined;
        for (let i = 0; fiber && i < 40; i++, fiber = fiber.return) {
          const name = typeof fiber.type === 'string' ? undefined : nameOf(fiber.type);
          if (name) return name;
        }
      }
    }
    const vue3 = record.__vueParentComponent as { type?: unknown } | undefined;
    const vueName = nameOf(vue3?.type);
    if (vueName) return vueName;
    const vue2 = record.__vue__ as { $options?: { name?: unknown } } | undefined;
    const vue2Name = readable(vue2?.$options?.name);
    if (vue2Name) return vue2Name;
  }
  return undefined;
}

function kindOf(el: Element): string {
  const tag = el.localName;
  const role = el.getAttribute('role');
  if (tag === 'a' || role === 'link') return 'link';
  if (tag === 'button' || role === 'button') return 'button';
  if (tag === 'input' && /^(button|submit|reset)$/.test((el as HTMLInputElement).type)) {
    return 'button';
  }
  if (/^(input|textarea|select)$/.test(tag)) return 'field';
  if (tag === 'img' || tag === 'picture') return 'image';
  if (tag === 'svg') return 'icon';
  if (/^h[1-6]$/.test(tag)) return 'heading';
  if (tag === 'td' || tag === 'th') return 'table cell';
  if (tag === 'tr') return 'table row';
  return 'element';
}

export interface Pinned {
  info: ElementInfo;
  /** Short name shown in the panel, e.g. "Export CSV button". */
  label: string;
  private: boolean;
}

export function describeElement(
  el: Element,
  selector: (el: Element) => string,
  maskSelector: string,
  privateLabel: string,
): Pinned {
  const hidden = isMasked(el, maskSelector);
  const text = hidden ? undefined : labelOf(el, maskSelector);
  const rect = el.getBoundingClientRect();
  const componentName = componentNameOf(el);
  const info: ElementInfo = {
    selector: selector(el),
    xpath: xpathOf(el),
    tagName: el.localName.slice(0, 50),
    boundingBox: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.max(0, Math.round(rect.width)),
      height: Math.max(0, Math.round(rect.height)),
    },
    ...(text ? { text } : {}),
    ...(componentName ? { componentName } : {}),
  };
  const kind = kindOf(el);
  const short = text && text.length > 32 ? `${text.slice(0, 31)}…` : text;
  const label = hidden
    ? privateLabel
    : short
      ? `${short} ${kind}`
      : kind[0]?.toUpperCase() + kind.slice(1);
  return { info, label, private: hidden };
}
