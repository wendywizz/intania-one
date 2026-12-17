/**
 * Ticket 018 — ลืมลงเวลา (forgot-timestamp) services against the scooba contract.
 *
 * Only `fetch` is faked; api.ts requestJson and timestampService are the real
 * code. Expected URLs / bodies are written out by hand from the gateway routes
 * (scooba-service routes/timestamp.js, tickets 015/017).
 */
import { TEXT } from '@/constants/text';
import {
  getForgetApprovalWaiting,
  getForgetApprovedHistory,
  getForgetApproveDetail,
  getForgetRecordDetail,
  getTimestampCalendar,
  getTimestampData,
  getTimestampHistoryData,
  getTimestampInitData,
  getTimestampViewData,
  peekForgetApprovalWaiting,
  removeTimestamp,
  submitForgetApprove,
  submitTimestamp,
} from '@/services/timestampService';

let fetchMock: jest.Mock;

function answer(status: number, body: unknown) {
  fetchMock.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  });
}

/** The single request the last service call made. */
function sent() {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  const parsed = new URL(url);
  return {
    path: parsed.pathname,
    query: Object.fromEntries(parsed.searchParams.entries()),
    method: (init?.method ?? 'GET').toUpperCase(),
    body: init?.body as string | undefined,
    headers: (init?.headers ?? {}) as Record<string, string>,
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

describe('reads', () => {
  it('getTimestampData: GET /api/timestamp with staff_id + current_year, unwraps data.item and the cycle dates', async () => {
    answer(200, {
      success: true,
      data: { date_start: '2026-11-21', date_end: '2026-12-20', item: [{ id: '1' }, { id: '2' }] },
      message: 'ok',
    });

    const result = await getTimestampData('0042764', 2026);

    expect(sent()).toMatchObject({
      path: '/api/timestamp',
      method: 'GET',
      query: { staff_id: '0042764', current_year: '2026' },
    });
    expect(result.data).toEqual([{ id: '1' }, { id: '2' }]);
    expect(result.cycleStart).toBe('2026-11-21');
    expect(result.cycleEnd).toBe('2026-12-20');
    // English upstream wording is blanked so the screen shows its own Thai.
    expect(result.message).toBe('');
  });

  it('getTimestampData: a single item object becomes a one-row list, nothing becomes an empty list', async () => {
    answer(200, { success: true, data: { item: { id: '9' } } });
    expect((await getTimestampData('1', 2026)).data).toEqual([{ id: '9' }]);

    fetchMock.mockClear();
    answer(200, { success: true, data: null });
    expect((await getTimestampData('1', 2026)).data).toEqual([]);
  });

  it('getTimestampCalendar: GET /calendar with year + month, falls back to the asked month when data is empty', async () => {
    answer(200, { success: true, data: null });

    const result = await getTimestampCalendar('0042764', 2026, 12);

    expect(sent()).toMatchObject({
      path: '/api/timestamp/calendar',
      method: 'GET',
      query: { staff_id: '0042764', year: '2026', month: '12' },
    });
    expect(result).toEqual({ year: 2026, month: 12, days: [] });
  });

  it('getTimestampHistoryData: GET /history with current_year, rows pass through', async () => {
    answer(200, { success: true, data: [{ forget_id: '7001' }], message: 'บันทึกแล้ว' });

    const result = await getTimestampHistoryData('0042764', 2026);

    expect(sent()).toMatchObject({
      path: '/api/timestamp/history',
      query: { staff_id: '0042764', current_year: '2026' },
    });
    expect(result.data).toEqual([{ forget_id: '7001' }]);
    expect(result.message).toBe('บันทึกแล้ว');
  });

  it('getTimestampViewData: GET /view?id=<forgetId>, first row of a list is the record', async () => {
    answer(200, { success: true, data: [{ forget_id: '7001', reason: 'x' }] });

    const result = await getTimestampViewData('7001');

    expect(sent()).toMatchObject({ path: '/api/timestamp/view', query: { id: '7001' } });
    expect(result.data).toEqual({ forget_id: '7001', reason: 'x' });
  });

  it('getTimestampInitData: GET /init with staff_id, timestamp, type', async () => {
    answer(200, { success: true, data: { item: { in_time: '08:20' } } });

    const result = await getTimestampInitData('0042764', '2026-12-09', 'in');

    expect(sent()).toMatchObject({
      path: '/api/timestamp/init',
      query: { staff_id: '0042764', timestamp: '2026-12-09', type: 'in' },
    });
    expect(result.data).toEqual({ in_time: '08:20' });
  });

  it('getForgetApprovedHistory: GET /approved?staff_id=, a non-list answer is an empty list', async () => {
    answer(200, { success: true, data: [{ id: '5' }] });
    expect(await getForgetApprovedHistory('0000340')).toEqual([{ id: '5' }]);
    expect(sent()).toMatchObject({ path: '/api/timestamp/approved', query: { staff_id: '0000340' } });

    fetchMock.mockClear();
    answer(200, { success: true, data: null });
    expect(await getForgetApprovedHistory('0000340')).toEqual([]);
  });

  it('getForgetRecordDetail: GET /detail?forget_id=, null data is an empty record', async () => {
    answer(200, { success: true, data: null });

    expect(await getForgetRecordDetail('7001')).toEqual({});
    expect(sent()).toMatchObject({ path: '/api/timestamp/detail', query: { forget_id: '7001' } });
  });

  it('getForgetApproveDetail: GET /approve-view?forget_id=', async () => {
    answer(200, { success: true, data: { forgetId: '7001', approveId: '9' } });

    expect(await getForgetApproveDetail('7001')).toEqual({ forgetId: '7001', approveId: '9' });
    expect(sent()).toMatchObject({ path: '/api/timestamp/approve-view', query: { forget_id: '7001' } });
  });

  it('getForgetApprovalWaiting: GET /waiting; only show === true reveals the approval tab; the answer is kept for peek', async () => {
    expect(peekForgetApprovalWaiting('0000340')).toBeNull();
    answer(200, { success: true, show: true, data: [{ id: '1' }], message: '' });

    const result = await getForgetApprovalWaiting('0000340');

    expect(sent()).toMatchObject({ path: '/api/timestamp/waiting', query: { staff_id: '0000340' } });
    expect(result).toEqual({ show: true, data: [{ id: '1' }], message: '' });
    expect(peekForgetApprovalWaiting('0000340')).toEqual(result);
    expect(peekForgetApprovalWaiting('someone-else')).toBeNull();

    fetchMock.mockClear();
    answer(200, { success: true, show: 'yes', data: 'bad' });
    expect(await getForgetApprovalWaiting('0000340')).toMatchObject({ show: false, data: [] });
  });
});

describe('writes', () => {
  const FORM = {
    staff_id: '0042764',
    timestamp: '2026-12-09',
    type: 'in',
    approver_position: '12',
    reason: 'สแกนไม่ติด',
    in_time: '08:20',
    out_time: '',
  };

  it('submitTimestamp: POST /api/timestamp as a urlencoded form of the fields', async () => {
    answer(200, { success: true, data: { id: '1' }, message: 'Insert timestamp forget data success' });

    const result = await submitTimestamp(FORM);

    const req = sent();
    expect(req.path).toBe('/api/timestamp');
    expect(req.method).toBe('POST');
    expect(req.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(req.body))).toEqual(FORM);
    expect(result.data).toEqual({ id: '1' });
    expect(result.message).toBe('');
  });

  it('submitTimestamp: PUT for an edit, carrying the id', async () => {
    answer(200, { success: true, data: {}, message: 'แก้ไขเรียบร้อย' });

    const result = await submitTimestamp({ ...FORM, id: '7001' }, 'PUT');

    const req = sent();
    expect(req.method).toBe('PUT');
    expect(new URLSearchParams(req.body).get('id')).toBe('7001');
    expect(result.message).toBe('แก้ไขเรียบร้อย');
  });

  it('removeTimestamp: DELETE /api/timestamp with id and forget_id (the gateway reads either)', async () => {
    answer(200, { success: true, data: {}, message: '' });

    await removeTimestamp('7001');

    const req = sent();
    expect(req.path).toBe('/api/timestamp');
    expect(req.method).toBe('DELETE');
    expect(Object.fromEntries(new URLSearchParams(req.body))).toEqual({ id: '7001', forget_id: '7001' });
  });

  it('submitForgetApprove: PUT /approve-submit as JSON with the decision', async () => {
    answer(200, { success: true, data: {}, message: 'ok' });

    await submitForgetApprove({
      forget_id: '32470',
      approve_id: '9',
      status: '1',
      reason: 'รับรอง',
      intime: '08:20',
      outtime: '16:40',
      request_staff_id: '0042764',
    });

    const req = sent();
    expect(req.path).toBe('/api/timestamp/approve-submit');
    expect(req.method).toBe('PUT');
    expect(JSON.parse(req.body as string)).toEqual({
      forget_id: '32470',
      approve_id: '9',
      status: '1',
      reason: 'รับรอง',
      intime: '08:20',
      outtime: '16:40',
      request_staff_id: '0042764',
    });
  });

  it('submitForgetApprove: an empty intime/outtime goes out as null, never as "" or 00:00:00 (ticket 014)', async () => {
    // The screen passes '' for a request with no arrival / departure time. The
    // site must be told "no time", not "midnight".
    answer(200, { success: true, data: {}, message: 'ok' });

    await submitForgetApprove({
      forget_id: '32470',
      approve_id: '9',
      status: '1',
      reason: 'รับรอง',
      intime: '',
      outtime: '',
    });

    const body = JSON.parse(sent().body as string);
    expect(body.intime).toBeNull();
    expect(body.outtime).toBeNull();
    expect(JSON.stringify(body)).not.toContain('00:00:00');
  });

  it('submitForgetApprove: only the missing side becomes null', async () => {
    answer(200, { success: true, data: {}, message: 'ok' });

    await submitForgetApprove({
      forget_id: '1',
      approve_id: '2',
      status: '2',
      reason: 'ไม่รับรอง',
      intime: '08:20',
      outtime: '',
    });

    const body = JSON.parse(sent().body as string);
    expect(body.intime).toBe('08:20');
    expect(body.outtime).toBeNull();
  });
});

describe('failures', () => {
  it('a 200 with success:false shows the server wording', async () => {
    answer(200, { success: false, message: 'ไม่พบข้อมูล' });

    await expect(getTimestampViewData('1')).rejects.toThrow('ไม่พบข้อมูล');
  });

  it('a 200 with success:false and no wording falls back to the generic process-failed text', async () => {
    answer(200, { success: false });

    await expect(removeTimestamp('1')).rejects.toThrow(TEXT.SERVICE_ERROR_PROCESS_FAILED);
  });

  it('a 500 shows "เซิร์ฟเวอร์ขัดข้อง", whichever service asked', async () => {
    answer(500, { error: { message: 'Internal Server Error' } });

    await expect(submitTimestamp({
      staff_id: '1', timestamp: '2026-12-09', type: 'in', approver_position: '1', reason: 'x', in_time: '', out_time: '',
    })).rejects.toThrow(TEXT.SERVICE_ERROR_SERVER);
  });

  it('a lost network shows "cannot connect" without retrying a write', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));

    await expect(removeTimestamp('1')).rejects.toThrow(TEXT.SERVICE_ERROR_CANNOT_CONNECT);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a read retries once when the pooled socket was dead', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
    answer(200, { success: true, data: [] });

    await expect(getForgetApprovedHistory('1')).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
