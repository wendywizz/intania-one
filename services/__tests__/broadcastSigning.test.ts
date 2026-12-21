/**
 * Ticket 013 - HMAC signing of the broadcast writes.
 *
 * The vectors in VECTORS were produced by scooba-service's own
 * `src/utils/signed-request.js` canonicalString() + node's createHmac, so a pass
 * here means the app builds the same canonical string and signature as the server.
 * expo-crypto's native digest is replaced by node's sha256 (same function).
 */
import { cancelCampaign, clearBroadcastMe, createCampaign, sendTestBroadcast } from '@/services/broadcastService';
import {
  __resetBroadcastSigningForTests,
  canonicalString,
  clearBroadcastSession,
  hmacSha256,
  signRequest,
  signingHeaders,
} from '@/services/broadcastSigning';
import { reportError } from '@/services/errorReporting';

jest.mock('expo-crypto', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const nodeCrypto = require('crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digest: async (_algorithm: string, data: Uint8Array) =>
      new Uint8Array(nodeCrypto.createHash('sha256').update(data).digest()),
    randomUUID: () => nodeCrypto.randomUUID(),
  };
});

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => (mockStore.has(k) ? mockStore.get(k)! : null)),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));

jest.mock('@/services/errorReporting', () => ({ reportError: jest.fn() }));
jest.mock('@/services/appHeaders', () => ({
  ...jest.requireActual('@/services/appHeaders'),
  appHeaders: () => ({}),
  loadInstallId: async () => 'install-abc-123',
  getInstallId: () => 'install-abc-123',
  randomId: jest.fn(() => 'idem-generated'),
}));
jest.mock('@/services/authService', () => ({
  getUserTokenHeader: jest.fn(async () => ({ 'X-User-Token': 'tok-SECRET' })),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const nodeCrypto = require('crypto');
const createHash = nodeCrypto.createHash as (a: string) => { update(d: unknown): { digest(f?: string): any } };
const createHmac = nodeCrypto.createHmac as (a: string, k: unknown) => { update(d: unknown): { digest(f?: string): any } };
const randomBytes = nodeCrypto.randomBytes as (n: number) => Uint8Array;
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

const KEY = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
const CH = 'abcdef0123456789abcdef0123456789';

const VECTORS = [
  {
    url: 'http://h/api/broadcast/test',
    body: '{"title":"T","body":"B"}',
    canonical:
      'POST\n/api/broadcast/test\n\nabcdef0123456789abcdef0123456789\nb09faa629f49abdee127f113d7282e9b576c318e59fa51041f435a13c1ea6f2b',
    sig: '8443a8d0f36f38a9145753ed38221440827b9e84ee1b2a3573858b23ce2f839a',
  },
  {
    url: 'https://x.example/api/broadcast/campaigns/12/cancel',
    body: '{}',
    canonical:
      'POST\n/api/broadcast/campaigns/12/cancel\n\nabcdef0123456789abcdef0123456789\n44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
    sig: 'af0245771d80c181d35941bd6f93816e4dc10cf185e1fd452824fb4b8165e81f',
  },
  {
    // Thai + emoji (astral char) + !'()* in the body
    url: 'https://x.example/api/broadcast/campaigns',
    body: JSON.stringify({ title: 'ประกาศ ทดสอบ 🎉', body: "it's (ok)!*" }),
    canonical:
      'POST\n/api/broadcast/campaigns\n\nabcdef0123456789abcdef0123456789\nb4d7c1aa23b8d6a0c3ec6c927bdb445345459d064fd647ee2be0d38825ace1c9',
    sig: '110c397902e3dd4757cd77c1c7c328caba5fafe7b4f82479f9632ff37abcf9a6',
  },
  {
    // empty body, unsorted query, !'()* and '+' in the query
    url: 'https://x.example/api/broadcast/test?b=2&a=%21%27()*&a=1&sp=a+b',
    body: '',
    canonical:
      'POST\n/api/broadcast/test\na=%21%27%28%29%2A&a=1&b=2&sp=a%20b\nabcdef0123456789abcdef0123456789\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    sig: 'cd1649c195b97873dda3bb86cb78f09097877156c0753efc1528660f26ef2c4d',
  },
];

describe('canonical string + signature match signed-request.js', () => {
  it.each(VECTORS.map((v, i) => [i, v] as const))('vector %i', async (_i, v) => {
    expect(await canonicalString('post', v.url, CH, v.body)).toBe(v.canonical);
    expect(await signRequest(KEY, 'POST', v.url, CH, v.body)).toBe(v.sig);
  });

  it('hmacSha256 equals node createHmac for short, block-size and over-block keys', async () => {
    for (const keyLen of [1, 32, 63, 64, 65, 131]) {
      const key = randomBytes(keyLen);
      const msg = randomBytes(keyLen * 3 + 7);
      const expected = createHmac('sha256', key).update(msg).digest('hex');
      const got = await hmacSha256(key, msg);
      expect(hex(got)).toBe(expected);
    }
    // sanity of the stand-in digest itself
    expect(createHash('sha256').update('').digest('hex')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });
});

let fetchMock: jest.Mock;
let challengeCount: number;
let sessionCalls: number;

function res(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  };
}

/** A tiny fake server: /session, /challenge, and the three signed writes. */
function installServer(opts: { sessionStatus?: number; writeStatuses?: number[]; expiresInMs?: number } = {}) {
  const writes = [...(opts.writeStatuses ?? [])];
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith('/api/broadcast/session')) {
      sessionCalls++;
      if (opts.sessionStatus && opts.sessionStatus !== 200) return res(opts.sessionStatus, { error: 'x' });
      return res(200, {
        session_key: KEY,
        expires_at: new Date(Date.now() + (opts.expiresInMs ?? 12 * 3600 * 1000)).toISOString(),
        algorithm: 'HMAC-SHA256',
        app_id: 'scooba-broadcast',
      });
    }
    if (url.endsWith('/api/broadcast/challenge')) {
      challengeCount++;
      return res(200, { challenge: `c${String(challengeCount).padStart(2, '0')}${'ab'.repeat(15)}`, expires_in: 60 });
    }
    const status = writes.length ? writes.shift()! : 200;
    return res(status, status < 300 ? { id: 1, devices: 1 } : { error: { message: 'x' } });
  });
}

const writeCalls = () =>
  fetchMock.mock.calls.filter(([u]) => !/\/(session|challenge)$/.test(u as string)) as [string, RequestInit][];

beforeEach(() => {
  fetchMock = jest.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  challengeCount = 0;
  sessionCalls = 0;
  mockStore.clear();
  __resetBroadcastSigningForTests();
  (reportError as jest.Mock).mockClear();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe('signingHeaders', () => {
  it('fetches a key once (with X-Install-Id), keeps it in SecureStore, and asks a new challenge every time', async () => {
    installServer();
    const url = 'https://apis.example/api/broadcast/test';
    const a = await signingHeaders('POST', url, '{"a":1}');
    const b = await signingHeaders('POST', url, '{"a":1}');

    expect(sessionCalls).toBe(1);
    expect(challengeCount).toBe(2);
    expect(a['X-App-Id']).toBe('scooba-broadcast');
    expect(a['X-Challenge']).not.toBe(b['X-Challenge']);
    expect(a['X-Signature']).toBe(await signRequest(KEY, 'POST', url, a['X-Challenge'], '{"a":1}'));

    const sessionCall = fetchMock.mock.calls.find(([u]) => (u as string).endsWith('/session'))!;
    expect((sessionCall[1] as RequestInit).headers).toMatchObject({ 'X-Install-Id': 'install-abc-123' });
    expect([...mockStore.keys()]).toEqual(['BROADCAST_SESSION_KEY']);
  });

  it('reuses a stored key after a restart, and renews one that is (nearly) expired', async () => {
    installServer();
    await signingHeaders('POST', 'https://a.example/api/broadcast/test', '');
    expect(sessionCalls).toBe(1);

    __resetBroadcastSigningForTests(); // "app restarted": memory gone, SecureStore stays
    await signingHeaders('POST', 'https://a.example/api/broadcast/test', '');
    expect(sessionCalls).toBe(1);

    // the stored copy is for another install -> not used
    mockStore.set('BROADCAST_SESSION_KEY', JSON.stringify({ key: KEY, expiresAt: Date.now() + 3600e3, installId: 'other' }));
    __resetBroadcastSigningForTests();
    await signingHeaders('POST', 'https://a.example/api/broadcast/test', '');
    expect(sessionCalls).toBe(2);

    // within the renew margin -> renewed
    mockStore.set('BROADCAST_SESSION_KEY', JSON.stringify({ key: KEY, expiresAt: Date.now() + 60e3, installId: 'install-abc-123' }));
    __resetBroadcastSigningForTests();
    await signingHeaders('POST', 'https://a.example/api/broadcast/test', '');
    expect(sessionCalls).toBe(3);
  });

  it('clearBroadcastSession (and clearBroadcastMe, i.e. sign-out) forgets the key', async () => {
    installServer();
    await signingHeaders('POST', 'https://a.example/api/broadcast/test', '');
    expect(mockStore.size).toBe(1);

    clearBroadcastMe();
    await signingHeaders('POST', 'https://a.example/api/broadcast/test', '');
    expect(sessionCalls).toBe(2); // asked again for the next person

    await clearBroadcastSession();
    expect(mockStore.size).toBe(0);
  });

  it('fails open: no key / bad challenge -> {} and a report that carries no key material', async () => {
    installServer({ sessionStatus: 503 });
    expect(await signingHeaders('POST', 'https://a.example/api/broadcast/test', '{}')).toEqual({});
    expect(reportError).toHaveBeenCalledTimes(1);
    const reported = String((reportError as jest.Mock).mock.calls[0][0]);
    expect(reported).toContain('session key');
    expect(reported).not.toContain(KEY);

    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) =>
      (url as string).endsWith('/session')
        ? res(200, { session_key: KEY, expires_at: new Date(Date.now() + 3600e3).toISOString() })
        : res(500, {}),
    );
    __resetBroadcastSigningForTests();
    mockStore.clear();
    expect(await signingHeaders('POST', 'https://a.example/api/broadcast/test', '{}')).toEqual({});
  });
});

describe('wired into broadcastService (create / cancel / test only)', () => {
  it('signs createCampaign, cancelCampaign and sendTestBroadcast; the Idempotency-Key is the caller\'s', async () => {
    installServer();
    await createCampaign({ title: 'T' } as never, { confirmToken: 'ct' } as never, 'idem-1');
    await cancelCampaign(7);
    await sendTestBroadcast({ title: 'T', body: 'B' }, 'idem-t');

    const writes = writeCalls();
    expect(writes.map(([u]) => new URL(u).pathname)).toEqual([
      '/api/broadcast/campaigns',
      '/api/broadcast/campaigns/7/cancel',
      '/api/broadcast/test',
    ]);
    for (const [url, init] of writes) {
      const h = init.headers as Record<string, string>;
      expect(h['X-App-Id']).toBe('scooba-broadcast');
      expect(h['X-User-Token']).toBe('tok-SECRET');
      expect(h['X-Signature']).toBe(
        await signRequest(KEY, 'POST', url, h['X-Challenge'], init.body as string),
      );
    }
    expect((writes[0][1].headers as Record<string, string>)['Idempotency-Key']).toBe('idem-1');
    expect((writes[2][1].headers as Record<string, string>)['Idempotency-Key']).toBe('idem-t');
  });

  it('on 401 forgets the key, fetches a NEW key + challenge and replays with the SAME Idempotency-Key', async () => {
    installServer({ writeStatuses: [401, 200] });
    await sendTestBroadcast({ title: 'T', body: 'B' }, 'idem-keep');

    const writes = writeCalls();
    expect(writes).toHaveLength(2);
    const [h1, h2] = writes.map(([, i]) => i.headers as Record<string, string>);
    expect(h1['Idempotency-Key']).toBe('idem-keep');
    expect(h2['Idempotency-Key']).toBe('idem-keep');
    expect(h1['X-Challenge']).not.toBe(h2['X-Challenge']);
    expect(sessionCalls).toBe(2);
    expect(writes[0][1].body).toBe(writes[1][1].body);
  });

  it('a second 401 is shown as a session error (no endless retry)', async () => {
    installServer({ writeStatuses: [401, 401] });
    await expect(sendTestBroadcast({ title: 'T', body: 'B' }, 'k')).rejects.toMatchObject({ kind: 'session' });
    expect(writeCalls()).toHaveLength(2);
  });

  it('still sends (unsigned) when signing is impossible, and does not retry a 401 it never signed', async () => {
    installServer({ sessionStatus: 503, writeStatuses: [401] });
    await expect(sendTestBroadcast({ title: 'T', body: 'B' }, 'k')).rejects.toMatchObject({ kind: 'session' });
    const writes = writeCalls();
    expect(writes).toHaveLength(1);
    expect((writes[0][1].headers as Record<string, string>)['X-Signature']).toBeUndefined();
  });
});
