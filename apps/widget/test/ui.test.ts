import { afterEach, describe, expect, it } from 'vitest';
import { cssSelector } from '../src/core/dom';
import { componentNameOf, describeElement, xpathOf } from '../src/ui/element';
import { parseUserAgent } from '../src/ui/env';
import { shadowSafe } from '../src/ui/index';
import { MASK_FILL, maskClone } from '../src/ui/screenshot';
import { createStrings, joinList } from '../src/ui/strings';
import { accentTokens, contrast, INK, PALETTE } from '../src/ui/theme';

const MASK = '[data-private],.billing-details';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('screenshot masking (C-01)', () => {
  it('replaces fields and private elements with empty blocks before drawing', () => {
    const page = document.createElement('div');
    page.innerHTML = `
      <p>Visible heading</p>
      <input value="jane@example.com" class="field" style="width: 200px">
      <input type="password" value="hunter2">
      <textarea>draft reply to Bob</textarea>
      <select><option selected>Platinum plan</option></select>
      <div contenteditable>typed in editor</div>
      <div data-private><img src="avatar.png" alt="Jane"><span>Card 4242</span></div>
      <section class="billing-details"><span>IBAN GB82</span></section>
      <img data-private src="id-card.png">`;
    // Mirror what the screenshot library copies: typed values as attributes.
    for (const input of page.querySelectorAll('input')) input.setAttribute('value', input.value);

    const masked = maskClone(page, MASK);
    const html = page.innerHTML;
    expect(masked).toBe(8);
    expect(html).toContain('Visible heading');
    expect(html).not.toMatch(
      /jane@example|hunter2|draft reply|Platinum|typed in|4242|GB82|avatar|id-card/,
    );
    expect(page.querySelectorAll('input,textarea,select,img')).toHaveLength(0);
    const block = page.querySelector('.field') as HTMLElement;
    expect(block.style.getPropertyValue('width')).toBe('200px');
    expect(block.style.getPropertyValue('background').toLowerCase()).toContain(
      MASK_FILL.toLowerCase(),
    );
  });
});

describe('element pinning (C-03)', () => {
  it('describes an element without reading field values', () => {
    document.body.innerHTML = `
      <main><button id="export">Export CSV</button>
      <input id="name" value="Jane Doe" aria-label="Full name">
      <div data-private id="card"><b>Card 4242</b></div></main>`;
    const button = describeElement(
      document.getElementById('export')!,
      cssSelector,
      MASK,
      'Private element',
    );
    expect(button.label).toBe('Export CSV button');
    expect(button.info).toMatchObject({
      selector: '#export',
      tagName: 'button',
      text: 'Export CSV',
    });
    expect(button.info.xpath).toBe('//*[@id="export"]');

    const field = describeElement(
      document.getElementById('name')!,
      cssSelector,
      MASK,
      'Private element',
    );
    expect(JSON.stringify(field)).not.toContain('Jane Doe');
    expect(field.label).toBe('Full name field');

    const card = describeElement(
      document.querySelector('b')!,
      cssSelector,
      MASK,
      'Private element',
    );
    expect(card.label).toBe('Private element');
    expect(card.info.text).toBeUndefined();
    expect(JSON.stringify(card)).not.toContain('4242');
  });

  it('builds an XPath when there is no id', () => {
    document.body.innerHTML = '<div><p>a</p><p><span>b</span></p></div>';
    expect(xpathOf(document.querySelector('span')!)).toBe('/html[1]/body[1]/div[1]/p[2]/span[1]');
  });

  it('finds React and Vue component names, ignoring minified ones', () => {
    document.body.innerHTML =
      '<button id="r">r</button><button id="m">m</button><button id="v">v</button>';
    function ExportButton() {}
    const r = document.getElementById('r') as unknown as Record<string, unknown>;
    r.__reactFiber$abc = { type: 'button', return: { type: ExportButton, return: null } };
    const m = document.getElementById('m') as unknown as Record<string, unknown>;
    m.__reactFiber$abc = { type: function a() {}, return: null };
    const v = document.getElementById('v') as unknown as Record<string, unknown>;
    v.__vueParentComponent = { type: { __name: 'ReportToolbar' } };
    expect(componentNameOf(document.getElementById('r')!)).toBe('ExportButton');
    expect(componentNameOf(document.getElementById('m')!)).toBeUndefined();
    expect(componentNameOf(document.getElementById('v')!)).toBe('ReportToolbar');
  });
});

describe('environment (C-04)', () => {
  it.each([
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
      { browser: 'Chrome', browserVersion: '143', os: 'macOS' },
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
      { browser: 'Edge', browserVersion: '143', os: 'Windows' },
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
      { browser: 'Safari', browserVersion: '18', os: 'iOS' },
    ],
    [
      'Mozilla/5.0 (X11; Linux x86_64; rv:134.0) Gecko/20100101 Firefox/134.0',
      { browser: 'Firefox', browserVersion: '134', os: 'Linux' },
    ],
  ])('reads %s', (ua, expected) => {
    expect(parseUserAgent(ua)).toEqual(expected);
  });
});

describe('palette and brand colour (W-07: WCAG 2.2 AA)', () => {
  for (const mode of ['light', 'dark'] as const) {
    const p = PALETTE[mode];
    it(`${mode}: text is at least 4.5:1 and field borders at least 3:1`, () => {
      for (const bg of [p.panel, p.tint]) {
        expect(contrast(p.fg, bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p.muted, bg)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(p.fieldLine, p.panel)).toBeGreaterThanOrEqual(3);
      expect(contrast(p.fieldLine, p.field)).toBeGreaterThanOrEqual(3);
      expect(contrast(p.errFg, p.errBg)).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('header text on ink is readable', () => {
    expect(contrast('#EDF3F0', INK)).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#A3B6AE', INK)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['#17785A', '#2B59C3', '#C2410C', '#7C3AED', '#FACC15', '#FFFFFF', '#000000', '#0EA5E9'])(
    'fits brand colour %s safely in both modes',
    (brand) => {
      for (const mode of ['light', 'dark'] as const) {
        const t = accentTokens(brand, mode);
        const panel = PALETTE[mode].panel;
        expect(contrast(t.onAccent, t.accent)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(t.accentText, panel)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(t.ring, panel)).toBeGreaterThanOrEqual(3);
      }
    },
  );

  it('falls back to Otto green for invalid colours', () => {
    expect(accentTokens('red; background: url(x)', 'light').accent).toBe('#17785A');
    expect(accentTokens('#abc', 'light').accent).toBe('#AABBCC');
  });
});

describe('strings (W-05)', () => {
  it('fills holes and accepts overrides', () => {
    const t = createStrings({ send: 'Envoyer à {project}' });
    expect(t('send', { project: 'Northwind' })).toBe('Envoyer à Northwind');
    expect(t('dialogLabel', { project: 'Northwind' })).toBe('Send feedback to Northwind');
    expect(joinList(['a', 'b', 'c'])).toBe('a, b and c');
  });
});

describe('shadowSafe', () => {
  it('turns @property initial values into plain defaults', () => {
    const css =
      '@property --tw-border-style { syntax: "*"; inherits: false; initial-value: solid; }';
    expect(shadowSafe(css)).toContain('--tw-border-style:solid');
  });
});
