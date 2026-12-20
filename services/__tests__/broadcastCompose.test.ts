/**
 * Ticket 010 - the compose-side calls: departments, people search, preview.
 * Only `fetch` and the sign-in token are faked; broadcastService + api.ts are real.
 */
import { BroadcastError, getDepartments, previewCampaign, searchPeople } from '@/services/broadcastService';

jest.mock('@/services/authService', () => ({
  getUserTokenHeader: jest.fn(async () => ({ 'X-User-Token': 'tok-SECRET' })),
}));

let fetchMock: jest.Mock;

function answer(status: number, body: unknown) {
  fetchMock.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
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
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
  };
}

beforeEach(() => {
  fetchMock = jest.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('getDepartments', () => {
  it('GET /api/broadcast/departments with the user token', async () => {
    answer(200, [{ dept_id: 'D1', name: 'งานหนึ่ง', people: 4 }]);
    await expect(getDepartments()).resolves.toEqual([{ dept_id: 'D1', name: 'งานหนึ่ง', people: 4 }]);
    const req = sentAt();
    expect(req.path).toBe('/api/broadcast/departments');
    expect(req.method).toBe('GET');
    expect(req.headers['X-User-Token']).toBe('tok-SECRET');
  });
  it('an unexpected body is an empty list, not a crash', async () => {
    answer(200, { nope: true });
    await expect(getDepartments()).resolves.toEqual([]);
  });
});

describe('searchPeople', () => {
  it('GET /people?q= with the query encoded', async () => {
    answer(200, [{ owner: 'u1', name: 'สมชาย ใจดี', dept_name: 'งาน', hasDevice: false }]);
    const people = await searchPeople('สม ชาย&x=1');
    expect(people[0].hasDevice).toBe(false);
    const req = sentAt();
    expect(req.path).toBe('/api/broadcast/people');
    expect(req.query).toEqual({ q: 'สม ชาย&x=1' });
  });
  it('maps a 403 to the forbidden wording by status', async () => {
    answer(403, { error: { message: 'anything' } });
    await expect(searchPeople('สม')).rejects.toMatchObject({ kind: 'forbidden' });
  });
});

describe('previewCampaign', () => {
  const request = {
    title: 't',
    body: 'b',
    audience_type: 'department' as const,
    audience: { dept_ids: ['D1'] },
    send_mode: 'now' as const,
  };

  it('POSTs the request as JSON and keeps the confirm token', async () => {
    answer(200, {
      recipients: 12,
      devices: 15,
      noDevice: 2,
      requiresTypedCount: false,
      rounds: [{ seq: 0, scheduled_at: '2026-12-21T03:01:00.000Z' }],
      confirm_token: 'tok',
      confirm_expires_at: '2026-12-21T03:10:00.000Z',
      warnings: [{ code: 'NO_DEVICE', n: 2, message: 'x' }],
    });
    const preview = await previewCampaign(request);
    expect(preview.recipients).toBe(12);
    expect(preview.noDevice).toBe(2);
    expect(preview.confirm_token).toBe('tok');
    expect(preview.warnings).toHaveLength(1);
    const req = sentAt();
    expect(req.path).toBe('/api/broadcast/preview');
    expect(req.method).toBe('POST');
    expect(req.body).toEqual(request);
  });

  it('fills missing fields with safe zeros', async () => {
    answer(200, {});
    await expect(previewCampaign(request)).resolves.toMatchObject({
      recipients: 0,
      devices: 0,
      requiresTypedCount: false,
      rounds: [],
      warnings: [],
    });
  });

  it('a server refusal keeps its text; a 429 is rate limited', async () => {
    answer(400, { error: { message: 'เลือกเวลาในอนาคต' } });
    await expect(previewCampaign(request)).rejects.toBeInstanceOf(BroadcastError);
    answer(429, undefined);
    await expect(previewCampaign(request)).rejects.toMatchObject({ kind: 'rate_limited' });
  });
});
