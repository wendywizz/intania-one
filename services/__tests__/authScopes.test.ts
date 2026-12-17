/**
 * Ticket 025 - the SSO (Authentik) only issues a refresh token when the client
 * asks for `offline_access`. Without it the access token cannot be renewed and
 * every call that needs X-User-Token fails once it expires (first seen on the
 * medical-certificate upload).
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-router', () => ({ router: { replace: jest.fn(), push: jest.fn() } }));
jest.mock('expo-web-browser', () => ({ maybeCompleteAuthSession: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'id', getRandomBytes: () => new Uint8Array(16) }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { name: 'T', extra: {} }, executionEnvironment: 'standalone' } }));

import { AUTH } from '@/constants/auth';
import { createAuthorizeUrl } from '@/services/authService';

describe('SSO scopes (ticket 025)', () => {
  it('AUTH.scopes asks for offline_access, keeping the scopes the app already uses', () => {
    expect(AUTH.scopes).toEqual(expect.arrayContaining(['openid', 'profile', 'email', 'psu_profile', 'offline_access']));
  });

  it('the authorize URL carries offline_access in its scope parameter', async () => {
    globalThis.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ authorization_endpoint: 'https://sso.test/authorize', token_endpoint: 'https://sso.test/token' }),
      clone() {
        return this;
      },
    })) as unknown as typeof fetch;

    const url = new URL(await createAuthorizeUrl());

    expect(url.searchParams.get('scope')?.split(' ')).toContain('offline_access');
  });
});
