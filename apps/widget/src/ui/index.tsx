import { Component, type ComponentChildren, render } from 'preact';
import type { Core, UiController } from '../core/types';
import { App, type Bridge } from './App';
import css from './styles.css?inline';

/**
 * Tailwind registers some variables with `@property`, which has no effect
 * inside a shadow root. Give those variables their initial values directly,
 * in the lowest layer, so utilities like `border` still work.
 */
export function shadowSafe(source: string): string {
  const defaults: string[] = [];
  for (const match of source.matchAll(/@property\s+(--[\w-]+)\s*\{([^}]*)\}/g)) {
    const initial = /initial-value:\s*([^;]+)/.exec(match[2] ?? '');
    if (initial?.[1]) defaults.push(`${match[1]}:${initial[1].trim()}`);
  }
  if (!defaults.length) return source;
  return `${source}\n@layer theme{.otto,.otto *,.otto ::before,.otto ::after{${defaults.join(';')}}}`;
}

class Boundary extends Component<{ core: Core; children: ComponentChildren }, { failed: boolean }> {
  override state = { failed: false };
  override componentDidCatch(err: unknown) {
    this.props.core.report('ui.render', err);
    this.setState({ failed: true });
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function mount(core: Core): UiController {
  const doc = core.root.ownerDocument;
  const style = doc.createElement('style');
  style.textContent = shadowSafe(css);
  const container = doc.createElement('div');
  core.root.append(style, container);

  const bridge: Bridge = { open() {}, close() {}, toggle() {}, prompt: () => false };
  render(
    <Boundary core={core}>
      <App core={core} bridge={bridge} />
    </Boundary>,
    container,
  );

  const call = (where: string, fn: () => void) => {
    try {
      fn();
    } catch (err) {
      core.report(where, err);
    }
  };
  return {
    open: (options) => call('ui.open', () => bridge.open(options)),
    close: () => call('ui.close', () => bridge.close()),
    toggle: () => call('ui.toggle', () => bridge.toggle()),
    prompt: (toast) => {
      try {
        return bridge.prompt(toast);
      } catch (err) {
        core.report('ui.prompt', err);
        return false;
      }
    },
  };
}
