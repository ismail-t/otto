import { MAX_SCREENSHOT_BYTES } from '@otto/types';
import { FIELD_SELECTOR } from '../core/dom';

/** Fill for masked areas: a plain block, so nothing underneath can be recovered. */
export const MASK_FILL = '#C9D0CC';

function matching(root: Element, selector: string): Element[] {
  try {
    return [...(root.matches(selector) ? [root] : []), ...root.querySelectorAll(selector)];
  } catch {
    return [];
  }
}

/**
 * Runs on the screenshot's cloned DOM, before anything is drawn (C-01). Every
 * field (inputs, passwords, text areas, selects, editable areas) and every
 * private or project-masked element is replaced by an empty block of the same
 * size. Values, text and images inside never reach the image. The live page
 * is not touched.
 */
export function maskClone(root: Element, maskSelector: string): number {
  let masked = 0;
  for (const el of matching(root, `${FIELD_SELECTOR},${maskSelector}`)) {
    if (el === root) continue;
    const doc = el.ownerDocument;
    const block = doc.createElement('div');
    // The clone carries its computed styles inline (size, position, radius).
    for (const name of ['class', 'style']) {
      const value = el.getAttribute(name);
      if (value !== null) block.setAttribute(name, value);
    }
    const style = block.style;
    style.setProperty('background', MASK_FILL, 'important');
    style.setProperty('background-image', 'none', 'important');
    style.setProperty('color', 'transparent', 'important');
    style.setProperty('box-shadow', 'none', 'important');
    if (getDisplay(el) === 'inline') style.setProperty('display', 'inline-block', 'important');
    el.replaceWith(block);
    masked++;
  }
  return masked;
}

function getDisplay(el: Element): string | undefined {
  return (el as HTMLElement).style?.getPropertyValue('display') || undefined;
}

export interface ScreenshotOptions {
  host: Element;
  maskSelector: string;
}

/** C-01: the current viewport, masked, as a JPEG. Null if it fails or is too big. */
export async function takeScreenshot(options: ScreenshotOptions): Promise<Blob | null> {
  // Loaded only when a screenshot is taken (bundle budget).
  const { domToBlob } = await import('modern-screenshot');
  const blob = await domToBlob(document.documentElement, {
    width: innerWidth,
    height: innerHeight,
    scale: 1,
    type: 'image/jpeg',
    quality: 0.8,
    timeout: 3000,
    backgroundColor: '#FFFFFF',
    filter: (node) => node !== options.host,
    style: { transform: `translate(${-scrollX}px, ${-scrollY}px)` },
    onCloneNode: (clone) => {
      if (clone.nodeType === 1) maskClone(clone as Element, options.maskSelector);
    },
  });
  return blob && blob.size > 0 && blob.size <= MAX_SCREENSHOT_BYTES ? blob : null;
}
