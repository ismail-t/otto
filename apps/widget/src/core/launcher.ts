/**
 * The shadow host and the launcher button. Both live in the loader, so the
 * button shows without loading the UI; the panel arrives on first open.
 */

/** Light only (no dark mode): a white pill with Otto's text colour. */
const FG = '#16201C';

/** The "otto" wordmark: two rings and two hand-drawn t's. */
export const MARK_PATH =
  '<circle cx="7" cy="10" r="5.2"/><path d="M16.5 3v9.5a2.5 2.5 0 0 0 2.5 2.5M13.5 7h6"/><path d="M25.5 3v9.5a2.5 2.5 0 0 1-2.5 2.5M28.5 7h-6"/><circle cx="35" cy="10" r="5.2"/>';

// `all: initial !important` on the host: inside a shadow root, important
// declarations beat the page's, so host CSS such as `* { font-size: 20px
// !important }` cannot reach in. Only the font family is inherited, on purpose.
const CSS = `:host{all:initial!important;font-family:inherit!important}
.l{position:fixed;z-index:2147483000;bottom:24px;right:24px;display:flex;align-items:center;gap:8px;height:40px;padding:0 16px 0 14px;border:1px solid #D5DCD8;border-radius:99px;background:#fff;color:${FG};font-weight:600;font-size:14px;line-height:1;font-family:inherit;cursor:pointer;box-shadow:0 6px 16px #0a16121f,0 1px 3px #0a161214}
.l:hover{background:#F2F5F3}
.l:focus-visible{outline:0;box-shadow:0 0 0 2px #fff,0 0 0 4px ${FG}}
.l[data-pos=left]{right:auto;left:24px}
.l svg{fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round}
.l i{width:1px;height:14px;background:#D5DCD8}
@media (max-width:639px){.l{bottom:16px;right:16px}.l[data-pos=left]{left:16px}}
@media print{.l{display:none}}`;

export interface Shell {
  host: HTMLElement;
  root: ShadowRoot;
}

export function createShell(doc: Document): Shell {
  const host = doc.createElement('otto-widget');
  const root = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = CSS;
  root.append(style);
  doc.body.append(host);
  return { host, root };
}

export function createLauncher(
  root: ShadowRoot,
  options: { label: string; position: 'bottom-right' | 'bottom-left' },
): HTMLButtonElement {
  const button = root.ownerDocument.createElement('button');
  button.type = 'button';
  button.className = 'l';
  button.dataset.pos = options.position === 'bottom-left' ? 'left' : 'right';
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-haspopup', 'dialog');
  button.innerHTML = `<svg width="30" height="13" viewBox="0 0 42 18" aria-hidden="true">${MARK_PATH}</svg><i></i><span></span>`;
  // textContent, not innerHTML: the label comes from project settings.
  (button.lastElementChild as HTMLElement).textContent = options.label;
  root.append(button);
  return button;
}
