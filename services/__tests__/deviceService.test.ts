/**
 * T007 — X-User-Token on register-device. The PSU SSO access token is sent only
 * for a real SSO session, refreshed when expired, never for a demo account, and
 * never lands in a log.
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-router', () => ({ router: { replace: jest.fn(), push: jest.fn() } }));
jest.mock('expo-web-browser', () => ({ maybeCompleteAuthSession: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'id', getRandomBytes: () => new Uint8Array(16) }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: async () => ({ status: 'granted', granted: true }),
  requestPermissionsAsync: async () => ({ status: 'granted', granted: true }),
  getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[abc]' }),
  getDevicePushTokenAsync: async () => ({ data: 'fcm-abc' }),
  setNotificationChannelAsync: async () => {},
  AndroidImportance: { MAX: 5 },
}));
jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { deviceName: 'T', expoConfig: { name: 'T', extra: {} }, executionEnvironment: 'standalone' } }));
jest.mock('@/services/usageTelemetry', () => ({ reportPermission: jest.fn() }));
jest.mock('@/services/appHeaders', () => ({
  INSTALL_ID_STORAGE_KEY: 'INSTALL_ID',
  loadInstallId: async () => 'install-1',
  appHeaders: () => ({}),
}));
jest.mock('@/constants/config', () => {
  const actual = jest.requireActual('@/constants/config');
  return { ...actual, ENV: { ...actual.ENV, deviceRegisterApiKey: 'svc-key' } };
});

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { AUTH } from '@/constants/auth';
import { TEXT } from '@/constants/text';
import { getUserTokenHeader, restoreSession } from '@/services/authService';
import { DeviceOwnerMismatchError, SessionExpiredError, registerLoggedInDevice, retryPendingUnregister, unregisterLoggedInDevice } from '@/services/deviceService';

const REAL_USER = { sub: 's1', staffId: '1234', email: 'a@psu.ac.th', name: 'A' };
const DEMO = { ...REAL_USER, isDemo: true };
const OLD = 'old-access-token-SECRET';
const NEW = 'new-access-token-SECRET';

type Call = { url: string; init?: RequestInit };
let calls: Call[];
let registerStatus = 200;
let registerBody: unknown = {};
let unregisterStatus = 200;
let unregisterBody: unknown = {};
// The SSO token endpoint: a normal grant by default, or a rejection / outage.
let tokenStatus = 200;
let tokenBody: unknown = { access_token: NEW, refresh_token: 'r2', expires_in: 3600 };
let tokenNetworkDown = false;

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    clone() {
      return this;
    },
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  calls = [];
  registerStatus = 200;
  registerBody = {};
  unregisterStatus = 200;
  unregisterBody = {};
  tokenStatus = 200;
  tokenBody = { access_token: NEW, refresh_token: 'r2', expires_in: 3600 };
  tokenNetworkDown = false;
  (Platform as { OS: string }).OS = 'android';
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.includes('unregister')) return jsonResponse(unregisterStatus, unregisterBody);
    if (url.includes('register-device')) return jsonResponse(registerStatus, registerBody);
    if (/token/i.test(url) && init?.method === 'POST') {
      if (tokenNetworkDown) throw new TypeError('Network request failed');
      return jsonResponse(tokenStatus, tokenBody);
    }
    if (/userinfo/i.test(url)) return jsonResponse(200, { sub: 's1', email: 'a@psu.ac.th' });
    return jsonResponse(200, { token_endpoint: 'https://sso.test/token', userinfo_endpoint: 'https://sso.test/userinfo' });
  }) as unknown as typeof fetch;
});

async function seed(opts: { token?: string; expiresAt?: number; refresh?: string; user?: object }) {
  await AsyncStorage.setItem(AUTH.storageKeys.user, JSON.stringify(opts.user ?? REAL_USER));
  if (opts.token) await AsyncStorage.setItem(AUTH.storageKeys.accessToken, opts.token);
  if (opts.expiresAt) await AsyncStorage.setItem(AUTH.storageKeys.accessTokenExpiresAt, String(opts.expiresAt));
  if (opts.refresh) await AsyncStorage.setItem(AUTH.storageKeys.refreshToken, opts.refresh);
}

const registerCall = () => calls.find((c) => c.url.includes('register-device'));
const headerOf = (c: Call | undefined, name: string) => {
  const h = c?.init?.headers as Record<string, string> | Headers | undefined;
  if (!h) return undefined;
  return typeof (h as Headers).get === 'function'
    ? ((h as Headers).get(name) ?? undefined)
    : (h as Record<string, string>)[name];
};

describe('getUserTokenHeader', () => {
  it('returns the stored token while it is still valid', async () => {
    await seed({ token: OLD, expiresAt: Date.now() + 3_600_000, refresh: 'r1' });
    expect(await getUserTokenHeader()).toEqual({ 'X-User-Token': OLD });
    expect(calls).toHaveLength(0);
  });

  it('refreshes an expired token and stores the new one', async () => {
    await seed({ token: OLD, expiresAt: Date.now() - 1000, refresh: 'r1' });
    expect(await getUserTokenHeader()).toEqual({ 'X-User-Token': NEW });
    expect(await AsyncStorage.getItem(AUTH.storageKeys.accessToken)).toBe(NEW);
  });

  it('refreshes once when the expiry is unknown (session saved before expiry was recorded)', async () => {
    await seed({ token: OLD, refresh: 'r1' });
    expect(await getUserTokenHeader()).toEqual({ 'X-User-Token': NEW });
    expect(await getUserTokenHeader()).toEqual({ 'X-User-Token': NEW });
    expect(calls.filter((c) => c.init?.method === 'POST')).toHaveLength(1);
  });

  it('shares one refresh between restoreSession and concurrent getUserTokenHeader calls', async () => {
    await seed({ token: OLD, expiresAt: Date.now() - 1000, refresh: 'r1' });
    const [user, a, b] = await Promise.all([restoreSession(), getUserTokenHeader(), getUserTokenHeader()]);
    expect(user).toBeTruthy();
    expect(a).toEqual({ 'X-User-Token': NEW });
    expect(b).toEqual({ 'X-User-Token': NEW });
    expect(calls.filter((c) => c.init?.method === 'POST')).toHaveLength(1);
  });

  // 025 review MED-3: only a session that truly cannot be renewed asks for a
  // new sign-in; an outage must stay a retryable, plain failure.
  it('rejects with SessionExpiredError when the token expired and there is no refresh token', async () => {
    await seed({ token: OLD, expiresAt: Date.now() - 1000 });
    await expect(getUserTokenHeader()).rejects.toBeInstanceOf(SessionExpiredError);
    expect(calls).toHaveLength(0);
  });

  it('rejects with SessionExpiredError when the SSO rejects the refresh token (invalid_grant)', async () => {
    await seed({ token: OLD, expiresAt: Date.now() - 1000, refresh: 'r1' });
    tokenStatus = 400;
    tokenBody = { error: 'invalid_grant', error_description: 'refresh token revoked' };
    const err = await getUserTokenHeader().catch((e) => e);
    expect(err).toBeInstanceOf(SessionExpiredError);
    expect(err.message).toBe(TEXT.SESSION_EXPIRED_RELOGIN);
    expect(String(err.message)).not.toContain('SECRET');
  });

  it('rejects with a plain, retryable error when the token endpoint is unreachable', async () => {
    await seed({ token: OLD, expiresAt: Date.now() - 1000, refresh: 'r1' });
    tokenNetworkDown = true;
    const err = await getUserTokenHeader().catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(SessionExpiredError);
    expect(String(err.message)).not.toContain('SECRET');
    // The stored session survives, so the next attempt can succeed.
    expect(await AsyncStorage.getItem(AUTH.storageKeys.refreshToken)).toBe('r1');
  });

  it('rejects with a plain error when the token endpoint answers 5xx', async () => {
    await seed({ token: OLD, expiresAt: Date.now() - 1000, refresh: 'r1' });
    tokenStatus = 503;
    tokenBody = { error: 'temporarily_unavailable' };
    const err = await getUserTokenHeader().catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(SessionExpiredError);
  });

  it('recovers on the next call once the token endpoint is back', async () => {
    await seed({ token: OLD, expiresAt: Date.now() - 1000, refresh: 'r1' });
    tokenNetworkDown = true;
    await expect(getUserTokenHeader()).rejects.toThrow();
    tokenNetworkDown = false;
    expect(await getUserTokenHeader()).toEqual({ 'X-User-Token': NEW });
  });

  it('returns {} with no token', async () => {
    await seed({});
    expect(await getUserTokenHeader()).toEqual({});
  });

  it('returns {} for a demo account even if a token is somehow stored', async () => {
    await seed({ token: OLD, expiresAt: Date.now() + 3_600_000, user: DEMO });
    expect(await getUserTokenHeader()).toEqual({});
  });
});

describe('registerLoggedInDevice', () => {
  const logSpies = () => [
    jest.spyOn(console, 'log').mockImplementation(() => {}),
    jest.spyOn(console, 'warn').mockImplementation(() => {}),
    jest.spyOn(console, 'error').mockImplementation(() => {}),
  ];

  it('sends X-User-Token for an SSO session and keeps it out of the body and logs', async () => {
    const spies = logSpies();
    await seed({ token: OLD, expiresAt: Date.now() + 3_600_000 });
    await registerLoggedInDevice(REAL_USER as never);
    const call = registerCall();
    expect(headerOf(call, 'X-User-Token')).toBe(OLD);
    expect(headerOf(call, 'Authorization')).toBe('Bearer svc-key');
    expect(String(call?.init?.body)).not.toContain(OLD);
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain('SECRET');
    jest.restoreAllMocks();
  });

  it('sends no X-User-Token for a demo account', async () => {
    await seed({ user: DEMO });
    await registerLoggedInDevice(DEMO as never).catch(() => {});
    const call = registerCall();
    if (call) expect(headerOf(call, 'X-User-Token')).toBeUndefined();
  });

  it('turns 401 code=session into SessionExpiredError with the shared text, without the token', async () => {
    await seed({ token: OLD, expiresAt: Date.now() + 3_600_000 });
    registerStatus = 401;
    registerBody = { code: 'session', message: 'x' };
    const err = await registerLoggedInDevice(REAL_USER as never).catch((e) => e);
    expect(err).toBeInstanceOf(SessionExpiredError);
    expect(err.message).toBe(TEXT.SESSION_EXPIRED_RELOGIN);
    expect(err.message).not.toContain('SECRET');
  });

  it('turns the real gateway 401 body (error.details.code BROADCAST_ERR_SESSION) into SessionExpiredError', async () => {
    await seed({ token: OLD, expiresAt: Date.now() + 3_600_000 });
    registerStatus = 401;
    registerBody = {
      data: null,
      error: { status: 401, name: 'UnauthorizedError', message: 'bad session', details: { code: 'BROADCAST_ERR_SESSION' } },
    };
    const err = await registerLoggedInDevice(REAL_USER as never).catch((e) => e);
    expect(err).toBeInstanceOf(SessionExpiredError);
  });

  it('does not treat an unrelated 401 as a session rejection', async () => {
    await seed({ token: OLD, expiresAt: Date.now() + 3_600_000 });
    registerStatus = 401;
    registerBody = { data: null, error: { status: 401, details: { code: 'OTHER' } } };
    const err = await registerLoggedInDevice(REAL_USER as never).catch((e) => e);
    expect(err).not.toBeInstanceOf(SessionExpiredError);
  });

  it('turns 403 DEVICE_ERR_OWNER into DeviceOwnerMismatchError', async () => {
    await seed({ token: OLD, expiresAt: Date.now() + 3_600_000 });
    registerStatus = 403;
    registerBody = { data: null, error: { status: 403, name: 'ForbiddenError', message: 'owner', details: { code: 'DEVICE_ERR_OWNER' } } };
    const err = await registerLoggedInDevice(REAL_USER as never).catch((e) => e);
    expect(err).toBeInstanceOf(DeviceOwnerMismatchError);
    expect(err.message).toBe(TEXT.DEVICE_OWNER_MISMATCH_RELOGIN);
  });

  it('keeps other 403 failures as ordinary errors', async () => {
    await seed({ token: OLD, expiresAt: Date.now() + 3_600_000 });
    registerStatus = 403;
    registerBody = { message: 'owner mismatch' };
    const err = await registerLoggedInDevice(REAL_USER as never).catch((e) => e);
    expect(err).not.toBeInstanceOf(SessionExpiredError);
    expect(err).not.toBeInstanceOf(DeviceOwnerMismatchError);
    expect(err.message).toContain('owner mismatch');
  });
});

describe('unregister', () => {
  const unregCalls = () => calls.filter((c) => c.url.includes('unregister'));
  const PENDING = 'PUSH_PENDING_UNREGISTER';

  it('sends X-User-Token on unregister when a session exists, never logging it', async () => {
    const spies = [
      jest.spyOn(console, 'log').mockImplementation(() => {}),
      jest.spyOn(console, 'warn').mockImplementation(() => {}),
      jest.spyOn(console, 'error').mockImplementation(() => {}),
    ];
    await seed({ token: OLD, expiresAt: Date.now() + 3_600_000 });
    await AsyncStorage.setItem('INSTALL_ID', 'dev-1');
    await unregisterLoggedInDevice();
    const c = unregCalls()[0];
    expect(c).toBeDefined();
    expect(headerOf(c, 'X-User-Token')).toBe(OLD);
    expect(String(c.init?.body)).not.toContain(OLD);
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain('SECRET');
    jest.restoreAllMocks();
  });

  it('drops the queued retry on a 401 session rejection while signed out', async () => {
    unregisterStatus = 401;
    unregisterBody = { data: null, error: { status: 401, details: { code: 'BROADCAST_ERR_SESSION' } } };
    await AsyncStorage.setItem(PENDING, 'dev-1');
    await retryPendingUnregister();
    expect(unregCalls()).toHaveLength(1);
    expect(headerOf(unregCalls()[0], 'X-User-Token')).toBeUndefined();
    expect(await AsyncStorage.getItem(PENDING)).toBeNull();
  });

  it('keeps the queued retry on a network-style failure', async () => {
    unregisterStatus = 500;
    await AsyncStorage.setItem(PENDING, 'dev-1');
    await retryPendingUnregister();
    expect(await AsyncStorage.getItem(PENDING)).toBe('dev-1');
  });
});
