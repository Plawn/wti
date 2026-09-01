import { describe, expect, test } from 'bun:test';
import type { Operation } from '../types';
import { buildRequestConfig, getDefaultValues } from './builder';

const operation: Operation = {
  id: 'getSession',
  method: 'GET',
  path: '/session',
  tags: [],
  parameters: [
    {
      name: 'locale',
      in: 'cookie',
      required: false,
      schema: { type: 'string', default: 'fr' },
    },
  ],
  responses: [],
};

describe('cookie parameters', () => {
  test('extracts cookie defaults', () => {
    expect(getDefaultValues(operation).cookies).toEqual({ locale: 'fr' });
  });

  test('serializes cookies into the request config', () => {
    const request = buildRequestConfig(
      operation,
      { cookies: { locale: 'fr FR', empty: '' } },
      { server: { url: 'https://api.example.test' } },
    );

    expect(request.headers?.Cookie).toBe('locale=fr%20FR');
  });
});
