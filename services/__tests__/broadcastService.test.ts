/**
 * Ticket 009 - ส่งประกาศ client against the scooba /api/broadcast contract.
 * Only `fetch` and the sign-in token are faked; broadcastService + api.ts are real.
 */
import { TEXT } from '@/constants/text';
import {
  BroadcastError,
  broadcastErrorKind,
  cancelCampaign,
  clearBroadcastMe,
  createCampaign,
  getBroadcastMe,
  listCampaigns,
  peekBroadcastMe,
  refreshBroadcastMe,
  sendTestBroadcast,
} from '@/services/broadcastService';
import { getUserTokenHeader } from '@/services/authService';

jest.mock('@/constants/config', () => ({
  ...jest.requireActual('@/constants/config'),
  ENV: { ...jest.requireActual('@/constants/config').ENV, scoobaApiKey: 'test-key' },
}));

jest.mock('@/services/authService', () => ({
  getUserTokenHeader: jest.fn(async () => ({ 'X-User-Token': 'tok-SECRET' })),
}));

// Signing has its own tests (broadcastSigning.test.ts); here it is off so the
// request counts below stay about the broadcast contract.
jest.mock('@/services/broadcastSigning', () => ({
  signingHeaders: async () => ({}),
  clearBroadcastSession: async () => undefined,
}));

let fetchMock: jest.Mock;

function answer(status: number, body: unknown) {
  fetchMock.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => (body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)),
  });
}

function sentAt(index = 0) {
  const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit];
  const parsed = new URL(url);
  return {
    path: parsed.pathname,
    query: Object.fromEntries(parsed.searchParams.entries()),
    method: (init?.method ?? 'GET').toUpperCase(),
    headers: (init?.headers ?? {}) as Record<string, string>,
  };
}

const ME = { canBroadcast: true, canSendAll: false, moduleActive: true, dailyLimit: 5, usedToday: 1, hmacRequired: false };

beforeEach(() => {
  fetchMock = jest.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  (getUserTokenHeader as jest.Mock).mockResolvedValue({ 'X-User-Token': 'tok-SECRET' });
  clearBroadcastMe();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('requests', () => {
  it('getBroadcastMe: GET /api/broadcast/me with X-User-Token and the bearer key, no Idempotency-Key', async () => {
    answer(200, ME);

    await expect(getBroadcastMe()).resolves.toEqual(ME);

    const sent = sentAt();
    expect(sent).toMatchObject({ path: '/api/broadcast/me', method: 'GET' });
    expect(sent.headers['X-User-Token']).toBe('tok-SECRET');
    expect(sent.headers.Authorization).toBe('Bearer test-key');
    expect(sent.headers['Idempotency-Key']).toBeUndefined();
  });

  it('listCampaigns: sends tab, then the cursor the server handed back', async () => {
    answer(200, { items: [{ id: 9 }], nextCursor: '9' });
    answer(200, { items: [{ id: 3 }], nextCursor: null });

    const first = await listCampaigns('scheduled');
    const second = await listCampaigns('scheduled', first.nextCursor);

    expect(sentAt(0)).toMatchObject({ path: '/api/broadcast/campaigns', query: { tab: 'scheduled' } });
    expect(sentAt(0).query.cursor).toBeUndefined();
    expect(sentAt(1).query).toEqual({ tab: 'scheduled', cursor: '9' });
    expect(sentAt(1).headers['X-User-Token']).toBe('tok-SECRET');
    expect(second).toEqual({ items: [{ id: 3 }], nextCursor: null });
  });

  it('listCampaigns: a body without items becomes an empty page', async () => {
    answer(200, {});
    await expect(listCampaigns('sent')).resolves.toEqual({ items: [], nextCursor: null });
  });

  it('cancelCampaign: POST carries an Idempotency-Key, a fresh one per call', async () => {
    answer(200, { id: 4, status: 'cancelled' });
    answer(200, { id: 4, status: 'cancelled' });

    await cancelCampaign(4);
    await cancelCampaign(4);

    expect(sentAt(0)).toMatchObject({ path: '/api/broadcast/campaigns/4/cancel', method: 'POST' });
    expect(sentAt(0).headers['X-User-Token']).toBe('tok-SECRET');
    const k0 = sentAt(0).headers['Idempotency-Key'];
    const k1 = sentAt(1).headers['Idempotency-Key'];
    expect(k0).toBeTruthy();
    expect(k0).not.toBe(k1);
  });
});

describe('failures map by status to the SPEC wording', () => {
  async function failWith(status: number, body?: unknown): Promise<BroadcastError> {
    answer(status, body);
    const error = await listCampaigns('sent').catch((e) => e);
    expect(error).toBeInstanceOf(BroadcastError);
    return error as BroadcastError;
  }

  it('401 -> sign in again', async () => {
    const e = await failWith(401, { error: 'x' });
    expect(e.message).toBe(TEXT.SESSION_EXPIRED_RELOGIN);
    expect(e.kind).toBe('session');
  });

  it('403 -> no permission, whatever the body says', async () => {
    const e = await failWith(403, { error: { message: 'เซิร์ฟเวอร์ขัดข้อง' } });
    expect(e.message).toBe(TEXT.BROADCAST_ERROR_FORBIDDEN);
    expect(e.kind).toBe('forbidden');
  });

  it('429 -> too many requests', async () => {
    const e = await failWith(429);
    expect(e.message).toBe(TEXT.BROADCAST_ERROR_RATE_LIMITED);
    expect(e.kind).toBe('rate_limited');
  });

  it('503 ModuleDisabled -> module switched off', async () => {
    const e = await failWith(503, { error: { name: 'ModuleDisabled', message: 'x' } });
    expect(e.message).toBe(TEXT.BROADCAST_ERROR_DISABLED);
    expect(e.kind).toBe('disabled');
  });

  it('other 5xx (and a bare 503) -> generic server error', async () => {
    expect((await failWith(500, { error: { message: 'ไม่ควรโชว์' } })).message).toBe(TEXT.BROADCAST_ERROR_SERVER);
    expect((await failWith(503)).kind).toBe('server');
  });

  it('503 without error.name (e.g. a gateway page) is not "module off", on the list path too', async () => {
    const e = await failWith(503, { error: { message: 'Service Unavailable' } });
    expect(e.kind).toBe('server');
    expect(e.message).toBe(TEXT.BROADCAST_ERROR_SERVER);
    expect((await failWith(503, { message: 'ปิดปรับปรุง' })).kind).toBe('server');
  });

  it('a business 4xx shows its Thai sentence (string, message or error.message)', async () => {
    const sentence = 'ข้อความนี้ใกล้ถึงเวลาส่งหรือเริ่มส่งแล้ว ยกเลิกไม่ได้';
    expect((await failWith(409, { error: sentence })).message).toBe(sentence);
    expect((await failWith(409, { message: sentence })).message).toBe(sentence);
    expect((await failWith(409, { error: { message: sentence } })).message).toBe(sentence);
  });

  it('a non-Thai 4xx falls back to the generic text', async () => {
    const e = await failWith(400, { error: 'CURSOR invalid' });
    expect(e.kind).toBe('server');
    expect(e.message).toBe(TEXT.BROADCAST_ERROR_SERVER);
  });

  it('broadcastErrorKind reads the kind of a BroadcastError only', () => {
    expect(broadcastErrorKind(new BroadcastError('forbidden', 'x', 403))).toBe('forbidden');
    expect(broadcastErrorKind(new Error('x'))).toBeNull();
  });
});

describe('/me cache', () => {
  it('remembers the answer per person and never calls the network when peeking', async () => {
    answer(200, ME);
    expect(peekBroadcastMe('0042764')).toBeNull();

    await expect(refreshBroadcastMe('0042764')).resolves.toEqual(ME);

    expect(peekBroadcastMe('0042764')).toEqual(ME);
    expect(peekBroadcastMe('0000001')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a failed refresh resolves null and drops the old answer, so the card hides quietly', async () => {
    answer(200, ME);
    await refreshBroadcastMe('0042764');
    answer(500, undefined);

    await expect(refreshBroadcastMe('0042764')).resolves.toBeNull();
    expect(peekBroadcastMe('0042764')).toBeNull();
  });

  it('no staff id -> no call', async () => {
    await expect(refreshBroadcastMe('')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('create and test (ticket 011)', () => {
  const REQUEST = {
    title: 'T',
    body: 'B',
    audience_type: 'all_devices' as const,
    audience: {},
    send_mode: 'now' as const,
  };
  const CREATED = { id: 9, status: 'scheduled', send_mode: 'now', scheduled_at: 'x', undo_seconds: 60, undo_until: 'y', rounds: [], recipients: 5 };

  it('createCampaign posts the request with the token and typed count under the key it was given', async () => {
    answer(201, CREATED);

    await expect(createCampaign(REQUEST, { confirmToken: 'tok', typedCount: 5 }, 'key-1')).resolves.toMatchObject({ id: 9 });

    const sent = sentAt();
    expect(sent).toMatchObject({ path: '/api/broadcast/campaigns', method: 'POST' });
    expect(sent.headers['Idempotency-Key']).toBe('key-1');
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body).toMatchObject({ ...REQUEST, confirm_token: 'tok', typed_count: 5 });
    expect(body.confirm_sensitive).toBeUndefined();
  });

  it('a retry after a failed attempt carries the same Idempotency-Key', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Network request failed'));
    answer(201, CREATED);

    await expect(createCampaign(REQUEST, { confirmToken: 'tok' }, 'key-1')).rejects.toThrow();
    await createCampaign(REQUEST, { confirmToken: 'tok' }, 'key-1');

    expect(sentAt(0).headers['Idempotency-Key']).toBe('key-1');
    expect(sentAt(1).headers['Idempotency-Key']).toBe('key-1');
  });

  it('a 400 keeps the server sentence so the screen can show it', async () => {
    answer(400, { error: 'จำนวนผู้รับที่ยืนยันไม่ตรงกับปัจจุบัน กรุณาตรวจสอบอีกครั้ง' });

    await expect(createCampaign(REQUEST, { confirmToken: 'tok', typedCount: 4 }, 'key-1')).rejects.toMatchObject({
      status: 400,
      message: 'จำนวนผู้รับที่ยืนยันไม่ตรงกับปัจจุบัน กรุณาตรวจสอบอีกครั้ง',
    });
  });

  it('sendTestBroadcast posts title/body to /test and resolves the device count', async () => {
    answer(202, { devices: 2 });

    await expect(sendTestBroadcast({ title: 'T', body: 'B' })).resolves.toEqual({ devices: 2 });

    const sent = sentAt();
    expect(sent).toMatchObject({ path: '/api/broadcast/test', method: 'POST' });
    expect(JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)).toEqual({ title: 'T', body: 'B' });
  });
});
