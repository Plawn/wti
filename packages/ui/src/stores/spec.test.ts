import { afterEach, describe, expect, test } from 'bun:test';
import type { ApiSpec } from '@wti/core';
import { createSpecStore } from './spec';

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.window = originalWindow;
});

function makeSpec(title: string): ApiSpec {
  return {
    type: 'openapi',
    info: { title, version: '1.0.0' },
    servers: [{ url: 'https://api.example.test' }],
    tags: [],
    operations: [
      {
        id: `${title}-operation`,
        method: 'GET',
        path: `/${title}`,
        tags: [],
        parameters: [],
        responses: [],
      },
    ],
    schemas: {},
    securitySchemes: {},
  };
}

function makeOpenApiDocument(title: string): object {
  return {
    openapi: '3.1.0',
    info: { title, version: '1.0.0' },
    paths: {},
  };
}

describe('createSpecStore', () => {
  test('resets state that belongs to the previous specification', () => {
    const store = createSpecStore();
    const oldSpec = makeSpec('old');
    store.actions.setSpec(oldSpec);
    globalThis.window = {
      location: { pathname: '/', search: '' },
      history: { replaceState: () => undefined },
    } as unknown as Window & typeof globalThis;
    store.actions.selectOperation(oldSpec.operations[0]);
    store.actions.setSearchQuery('old query');

    store.actions.setSpec(makeSpec('new'));

    expect(store.state.spec?.info.title).toBe('new');
    expect(store.state.selectedOperation).toBeNull();
    expect(store.state.searchQuery).toBe('');
    expect(store.state.grpcMetadata).toBeNull();
  });

  test('ignores a stale load that finishes after a newer one', async () => {
    let resolveSlow: (() => void) | undefined;
    const slowGate = new Promise<void>((resolve) => {
      resolveSlow = resolve;
    });
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('slow')) {
        await slowGate;
      }
      const title = url.includes('slow') ? 'slow' : 'fast';
      return new Response(JSON.stringify(makeOpenApiDocument(title)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const store = createSpecStore();
    const slow = store.actions.loadSpec({ type: 'openapi', url: 'https://example.test/slow' });
    const fast = store.actions.loadSpec({ type: 'openapi', url: 'https://example.test/fast' });
    await fast;
    resolveSlow?.();
    await slow;

    expect(store.state.spec?.info.title).toBe('fast');
  });
});
