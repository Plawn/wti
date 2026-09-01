import { describe, expect, test } from 'bun:test';
import type { AuthStoreState } from './auth';
import { getPersistedAuthState } from './auth';

describe('getPersistedAuthState', () => {
  test('persists only public OpenID client metadata', () => {
    const state: AuthStoreState = {
      configs: {
        bearer: { type: 'bearer', token: 'secret' },
        basic: { type: 'basic', username: 'admin', password: 'secret' },
        companyLogin: {
          type: 'openid',
          issuerUrl: 'https://issuer.example.test',
          clientId: 'public-client',
          clientSecret: 'secret',
          scopes: ['openid'],
          accessToken: 'access-token',
          refreshToken: 'refresh-token',
          idToken: 'id-token',
        },
      },
      activeScheme: 'companyLogin',
    };

    expect(getPersistedAuthState(state)).toEqual({
      configs: {
        companyLogin: {
          type: 'openid',
          issuerUrl: 'https://issuer.example.test',
          clientId: 'public-client',
          scopes: ['openid'],
        },
      },
      activeScheme: null,
    });
  });
});
