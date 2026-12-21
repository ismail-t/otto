import { afterEach, describe, expect, it } from 'vitest';
import { buildMaskSelector, cssSelector, labelOf, scrubUrl } from '../src/core/dom';

const MASK = '[data-private]';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('cssSelector', () => {
  it('prefers a stable id, then a test id', () => {
    document.body.innerHTML = `
      <div id="toolbar"><span><button>One</button></span></div>
      <section><div data-testid="export"><b>x</b></div></section>`;
    expect(cssSelector(document.querySelector('button')!)).toBe('#toolbar > span > button');
    expect(cssSelector(document.querySelector('b')!)).toBe('[data-testid="export"] > b');
  });

  it('skips generated ids and numbers repeated siblings', () => {
    document.body.innerHTML = '<ul id=":r1a:"><li>a</li><li>b</li></ul>';
    expect(cssSelector(document.querySelectorAll('li')[1]!)).toBe('body > ul > li:nth-of-type(2)');
  });
});

describe('labelOf', () => {
  it('reads visible text and aria-label', () => {
    document.body.innerHTML =
      '<button id="a"> Export   CSV </button><button id="b" aria-label="Close dialog">×</button>';
    expect(labelOf(document.getElementById('a')!, MASK)).toBe('Export CSV');
    expect(labelOf(document.getElementById('b')!, MASK)).toBe('Close dialog');
  });

  it('never returns what someone typed', () => {
    document.body.innerHTML = `
      <input id="email" value="jane@example.com">
      <input id="pw" type="password" value="hunter2">
      <textarea id="ta">secret notes</textarea>
      <div id="ce" contenteditable>typed draft</div>
      <label id="wrap">Name <input value="Jane Doe"></label>`;
    for (const id of ['email', 'pw', 'ta', 'ce', 'wrap']) {
      expect(labelOf(document.getElementById(id)!, MASK)).toBeUndefined();
    }
  });

  it('returns nothing for private content, or containers of it', () => {
    document.body.innerHTML = `
      <div data-private><button id="in">Card 4242</button></div>
      <button id="holder">Pay <span data-private>4242</span></button>
      <button id="aria" data-private aria-label="Card ending 4242">x</button>`;
    for (const id of ['in', 'holder', 'aria']) {
      expect(labelOf(document.getElementById(id)!, MASK)).toBeUndefined();
    }
  });
});

describe('scrubUrl', () => {
  it('keeps query keys and empties their values', () => {
    expect(scrubUrl('https://app.test/reports?region=EMEA&token=abc&region=x#top')).toBe(
      'https://app.test/reports?region=&token=#top',
    );
  });

  it('drops fragments that carry values and credentials', () => {
    expect(scrubUrl('https://user:pw@app.test/cb#access_token=xyz')).toBe('https://app.test/cb');
  });

  it('resolves relative URLs and reduces other schemes to their name', () => {
    expect(scrubUrl('/api/x?id=7', 'https://app.test/page')).toBe('https://app.test/api/x?id=');
    expect(scrubUrl('data:text/plain,hello')).toBe('data:');
  });
});

describe('buildMaskSelector', () => {
  it('always includes data-private and drops invalid project selectors', () => {
    expect(buildMaskSelector(['.billing', '[[nope', '#card'])).toBe(
      '[data-private],.billing,#card',
    );
  });
});
