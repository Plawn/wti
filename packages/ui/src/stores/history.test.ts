import { describe, expect, test } from 'bun:test';
import type { AuthConfig } from '@wti/core';
import { sanitizeHistoryEntry } from './history';

const bearerAuth: AuthConfig = {
  type: 'bearer',
  token: 'top-secret',
};

const entry = {
  operationId: 'createPet',
  operationPath: '/pets',
  operationMethod: 'POST',
  request: {
    method: 'POST' as const,
    url: 'https://api.example.test/pets',
    headers: {
      Authorization: 'Bearer top-secret',
      'X-Trace-Id': 'trace-1',
    },
    body: { name: 'Milo' },
  },
  requestValues: {
    headers: { Authorization: 'Bearer top-secret' },
    cookies: { session: 'cookie-secret' },
    body: { name: 'Milo' },
  },
  response: {
    status: 201,
    statusText: 'Created',
    headers: { 'Set-Cookie': 'session=secret' },
    body: { id: 1 },
    bodyText: '{"id":1}',
    timing: { startTime: 0, endTime: 1, duration: 1 },
  },
};

describe('sanitizeHistoryEntry', () => {
  test('redacts credentials and omits bodies by default', () => {
    const sanitized = sanitizeHistoryEntry(entry, bearerAuth);

    expect(sanitized.request.headers?.Authorization).toBe('[REDACTED]');
    expect(sanitized.request.headers?.['X-Trace-Id']).toBe('trace-1');
    expect(sanitized.request.body).toBeUndefined();
    expect(sanitized.requestValues?.body).toBeUndefined();
    expect(sanitized.requestValues?.cookies?.session).toBe('[REDACTED]');
    expect(sanitized.response?.headers['Set-Cookie']).toBe('[REDACTED]');
    expect(sanitized.response?.body).toBeUndefined();
    expect(sanitized.response?.bodyText).toBe('');
  });

  test('keeps bodies only when full retention is explicit', () => {
    const sanitized = sanitizeHistoryEntry(entry, bearerAuth, 'full');

    expect(sanitized.request.body).toEqual({ name: 'Milo' });
    expect(sanitized.response?.body).toEqual({ id: 1 });
    expect(sanitized.request.headers?.Authorization).toBe('[REDACTED]');
  });
});
