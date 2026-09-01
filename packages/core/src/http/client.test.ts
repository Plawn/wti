import { afterEach, describe, expect, test } from 'bun:test';
import { executeRequest } from './client';

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
const originalDocument = globalThis.document;

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.window = originalWindow;
  globalThis.document = originalDocument;
});

describe('executeRequest', () => {
  test('creates valid multipart form data and lets fetch add the boundary', async () => {
    let capturedBody: BodyInit | null | undefined;
    let capturedHeaders: Headers | undefined;
    globalThis.fetch = async (_url, init) => {
      capturedBody = init?.body;
      capturedHeaders = new Headers(init?.headers);
      return new Response('{}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    await executeRequest({
      method: 'POST',
      url: 'https://api.example.test/upload',
      headers: { 'Content-Type': 'multipart/form-data', 'X-Trace-Id': 'trace-1' },
      body: { name: 'Milo', tags: ['cat', 'pet'], metadata: { age: 2 } },
    });

    expect(capturedBody).toBeInstanceOf(FormData);
    expect(capturedHeaders?.get('Content-Type')).toBeNull();
    expect(capturedHeaders?.get('X-Trace-Id')).toBe('trace-1');
    const formData = capturedBody as FormData;
    expect(formData.get('name')).toBe('Milo');
    expect(formData.getAll('tags')).toEqual(['cat', 'pet']);
    expect(formData.get('metadata')).toBe('{"age":2}');
  });

  test('uses the browser cookie jar for same-origin cookie parameters', async () => {
    let capturedHeaders: Headers | undefined;
    let capturedCredentials: RequestCredentials | undefined;
    globalThis.window = { location: { origin: 'https://app.example.test' } } as Window &
      typeof globalThis;
    globalThis.document = { cookie: '' } as Document;
    globalThis.fetch = async (_url, init) => {
      capturedHeaders = new Headers(init?.headers);
      capturedCredentials = init?.credentials;
      return new Response('{}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    await executeRequest({
      method: 'GET',
      url: 'https://app.example.test/pets',
      headers: { Cookie: 'session=abc' },
    });

    expect(capturedHeaders?.get('Cookie')).toBeNull();
    expect(capturedCredentials).toBe('same-origin');
    expect(globalThis.document.cookie).toBe('session=abc; Path=/; SameSite=Lax');
  });

  test('rejects cross-origin cookie injection instead of silently dropping it', async () => {
    let fetchCalled = false;
    globalThis.window = { location: { origin: 'https://app.example.test' } } as Window &
      typeof globalThis;
    globalThis.document = { cookie: '' } as Document;
    globalThis.fetch = async () => {
      fetchCalled = true;
      return new Response('{}');
    };

    await expect(
      executeRequest({
        method: 'GET',
        url: 'https://api.example.test/pets',
        headers: { Cookie: 'session=abc' },
      }),
    ).rejects.toThrow('cross-origin API');
    expect(fetchCalled).toBe(false);
  });
});
