/**
 * WTI Web Component
 *
 * Usage in vanilla HTML:
 * ```html
 * <link rel="stylesheet" href="wti-element.css">
 * <script src="wti-element.iife.js"></script>
 * <wti-element spec-url="https://petstore.swagger.io/v2/swagger.json"></wti-element>
 * ```
 *
 * Attributes:
 * - spec-url: URL to the OpenAPI spec or gRPC endpoint
 * - spec-type: "openapi" (default) or "grpc"
 * - theme: "light" (default) or "dark"
 * - locale: "en" (default) or "fr"
 */

declare const __WTI_VERSION__: string;

export const VERSION = __WTI_VERSION__;

import './styles.css';
import { render } from '@solidjs/web';
import type { SpecInput } from '@wti/core';
import { type Locale, type Theme, WTI } from '@wti/ui';
import { createSignal } from 'solid-js';

interface WTIElementProps {
  'spec-url': string;
  'spec-type': 'openapi' | 'grpc';
  theme: Theme;
  locale: Locale;
}

const OBSERVED_ATTRIBUTES = ['spec-url', 'spec-type', 'theme', 'locale'];

function readAttributes(el: HTMLElement): WTIElementProps {
  return {
    'spec-url': el.getAttribute('spec-url') ?? '',
    'spec-type': el.getAttribute('spec-type') === 'grpc' ? 'grpc' : 'openapi',
    theme: el.getAttribute('theme') === 'dark' ? 'dark' : 'light',
    locale: el.getAttribute('locale') === 'fr' ? 'fr' : 'en',
  };
}

function toSpecInput(url: string, type: WTIElementProps['spec-type']): SpecInput | undefined {
  if (!url) {
    return undefined;
  }
  return type === 'grpc' ? { type: 'grpc', endpoint: url } : { type: 'openapi', url };
}

/**
 * Native custom element rendering WTI without Shadow DOM, so external CSS
 * (wti-element.css) can style the component.
 */
class WTIElement extends HTMLElement {
  static get observedAttributes(): string[] {
    return OBSERVED_ATTRIBUTES;
  }

  private dispose: (() => void) | undefined;
  private update: ((props: WTIElementProps) => void) | undefined;

  connectedCallback(): void {
    if (this.dispose) {
      return;
    }
    // Signals are seeded from the attributes so the first render sees them
    // (Solid 2 reads only reflect writes after a flush).
    const initial = readAttributes(this);
    const [specUrl, setSpecUrl] = createSignal(initial['spec-url']);
    const [specType, setSpecType] = createSignal(initial['spec-type']);
    const [theme, setTheme] = createSignal<Theme>(initial.theme);
    const [locale, setLocale] = createSignal<Locale>(initial.locale);

    this.update = (props) => {
      setSpecUrl(props['spec-url']);
      setSpecType(props['spec-type']);
      setTheme(props.theme);
      setLocale(props.locale);
    };

    this.dispose = render(
      () => <WTI spec={toSpecInput(specUrl(), specType())} theme={theme()} locale={locale()} />,
      this,
    );
  }

  disconnectedCallback(): void {
    this.dispose?.();
    this.dispose = undefined;
    this.update = undefined;
  }

  attributeChangedCallback(_name: string, oldValue: string | null, value: string | null): void {
    if (oldValue !== value) {
      this.update?.(readAttributes(this));
    }
  }
}

if (!customElements.get('wti-element')) {
  customElements.define('wti-element', WTIElement);
}

// Type declaration for global usage
declare global {
  interface HTMLElementTagNameMap {
    'wti-element': HTMLElement & WTIElementProps;
  }
}

// Export for programmatic usage
export type { WTIElementProps };
export { WTI, type Theme, type Locale } from '@wti/ui';
