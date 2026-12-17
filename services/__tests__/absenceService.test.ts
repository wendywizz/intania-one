/**
 * Ticket 018 — การลา (absence) services against the scooba contract.
 *
 * Only `fetch` (and the file reader) is faked; api.ts requestJson and
 * absenceService are the real code. Expected URLs / bodies are written out by
 * hand from the gateway routes (scooba-service routes/absence.js, ticket 016).
 */
import { TEXT } from '@/constants/text';
import { getUserTokenHeader } from '@/services/authService';
import { SessionExpiredError } from '@/services/sessionExpiredError';
import {
  addData,
  addabsenceData,
  approvingHistoryData,
  approvingWaitingData,
  approveSaveData,
  getData,
  getabsenceData,
  historyData,
  historyabsenceData,
  initabsenceData,
  peekApprovingWaiting,
  removeData,
  statsData,
  updateData,
  updateabsenceData,
  uploadMedFile,
  waitingData,
  waitingabsenceData,
} from '@/services/absenceService';

jest.mock('expo-file-system/legacy', () => ({
  EncodingType: { Base64: 'base64' },
  readAsStringAsync: jest.fn(async () => 'QkFTRTY0'),
}));

// The sign-in token is the real authService's job (tested in deviceService.test.ts);
// here only that uploadMedFile asks for it and puts it on the wire.
jest.mock('@/services/authService', () => ({
  getUserTokenHeader: jest.fn(async () => ({ 'X-User-Token': 'tok-SECRET' })),
}));

let fetchMock: jest.Mock;

function answer(status: number, body: unknown) {
  fetchMock.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => (typeof body === 'string' ? body : body === undefined ? '' : JSON.stringify(body)),
  });
}

function sentAt(index = 0) {
  const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit];
  const parsed = new URL(url);
  return {
    path: parsed.pathname,
    query: Object.fromEntries(parsed.searchParams.entries()),
    method: (init?.method ?? 'GET').toUpperCase(),
    body: init?.body as unknown,
    headers: (init?.headers ?? {}) as Record<string, string>,
  };
}

beforeEach(() => {
  fetchMock = jest.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  (getUserTokenHeader as jest.Mock).mockResolvedValue({ 'X-User-Token': 'tok-SECRET' });
});

afterEach(() => {
  jest.restoreAllMocks();
});

const ROW = { id: '5003', absentType: '4' };

describe('reads', () => {
  it('initabsenceData: GET /api/absence/init with staff_id + type, returns the form data', async () => {
    answer(200, { success: true, data: { deptId: '9001', approverList: [] } });

    const data = await initabsenceData('0042764', '4');

    expect(sentAt()).toMatchObject({
      path: '/api/absence/init',
      method: 'GET',
      query: { staff_id: '0042764', type: '4' },
    });
    expect(data).toEqual({ deptId: '9001', approverList: [] });
  });

  it('initabsenceData: success with data:null (a request is already pending) shows the server wording', async () => {
    answer(200, { success: true, data: null, message: 'มีรายการรออนุมัติอยู่' });

    await expect(initabsenceData('0042764', '4')).rejects.toThrow('มีรายการรออนุมัติอยู่');
  });

  it('initabsenceData: success with data:null and no wording shows the app text', async () => {
    answer(200, { success: true, data: null });

    await expect(initabsenceData('0042764', '4')).rejects.toThrow(TEXT.ABSENCE_INIT_LOAD_ERROR_MESSAGE);
  });

  it('getData: GET /api/absence?id=&type=; alias getabsenceData is the same function', async () => {
    answer(200, { success: true, data: ROW });

    expect(await getData('5003', '4')).toEqual(ROW);
    expect(sentAt()).toMatchObject({ path: '/api/absence', method: 'GET', query: { id: '5003', type: '4' } });
    expect(getabsenceData).toBe(getData);
  });

  it('waitingData: GET /waiting; missing remain/cancel become null', async () => {
    answer(200, { success: true, remain: ROW });

    expect(await waitingData('0042764')).toEqual({ remainResult: ROW, cancelResult: null });
    expect(sentAt()).toMatchObject({ path: '/api/absence/waiting', query: { staff_id: '0042764' } });
    expect(waitingabsenceData).toBe(waitingData);
  });

  it('historyData: GET /history with staff_id, start, length (defaults 0 / 10)', async () => {
    answer(200, { success: true, data: [ROW], total_count: 42, message: 'ok' });

    const result = await historyData('0042764');

    expect(sentAt()).toMatchObject({
      path: '/api/absence/history',
      query: { staff_id: '0042764', start: '0', length: '10' },
    });
    expect(result).toEqual({ data: [ROW], totalCount: 42, message: '' });
  });

  it('historyData: totalCount falls back to the rows returned; historyabsenceData passes start/length through', async () => {
    answer(200, { success: true, data: [ROW, ROW] });

    const result = await historyabsenceData('0042764', 20, 5);

    expect(sentAt().query).toEqual({ staff_id: '0042764', start: '20', length: '5' });
    expect(result.totalCount).toBe(2);
  });

  it('statsData: GET /stats with the Thai budget year as both bgyear and year', async () => {
    // Budget year flips on 1 October: Oct-Dec belong to the next year.
    jest.useFakeTimers({ now: new Date(2026, 11, 17) });
    answer(200, { success: true, data: { absenceUsedDays: 3 } });

    const data = await statsData('0042764');
    jest.useRealTimers();

    expect(sentAt()).toMatchObject({
      path: '/api/absence/stats',
      query: { staff_id: '0042764', bgyear: '2570', year: '2570' },
    });
    expect(data).toEqual({ absenceUsedDays: 3 });
  });

  it('statsData: before October the budget year is the calendar year', async () => {
    jest.useFakeTimers({ now: new Date(2026, 8, 30) });
    answer(200, { success: true, data: {} });

    await statsData('0042764');
    jest.useRealTimers();

    expect(sentAt().query).toMatchObject({ bgyear: '2569', year: '2569' });
  });

  it('approvingWaitingData: GET /approving; show is true for an approver or any waiting row; cached for peek', async () => {
    expect(peekApprovingWaiting('0000340')).toBeNull();
    answer(200, { success: true, data: [ROW], show: false });

    const result = await approvingWaitingData('0000340');

    expect(sentAt()).toMatchObject({ path: '/api/absence/approving', query: { staff_id: '0000340' } });
    expect(result).toEqual({ data: [ROW], show: true });
    expect(peekApprovingWaiting('0000340')).toEqual(result);
    expect(peekApprovingWaiting('other')).toBeNull();
  });

  it('approvingWaitingData: an approver with nothing waiting still shows the tab', async () => {
    answer(200, { success: true, data: [], show: true });

    expect(await approvingWaitingData('0000340')).toEqual({ data: [], show: true });
  });

  it('approvingHistoryData: GET /approving-history with staff_id, start, length', async () => {
    answer(200, { success: true, data: [ROW], total_count: 7 });

    const result = await approvingHistoryData('0000340', { start: 10, length: 5 });

    expect(sentAt()).toMatchObject({
      path: '/api/absence/approving-history',
      query: { staff_id: '0000340', start: '10', length: '5' },
    });
    expect(result.totalCount).toBe(7);
  });
});

describe('writes', () => {
  it('addData: POST /api/absence as JSON with the form and the type (no file -> file_upload omitted)', async () => {
    answer(200, { success: true, data: { id: '1' }, message: 'Insert absence success' });

    const result = await addData({ staff_id: '0042764', date_start: '2026-12-20' }, '4');

    const req = sentAt();
    expect(req.path).toBe('/api/absence');
    expect(req.method).toBe('POST');
    expect(JSON.parse(req.body as string)).toEqual({
      staff_id: '0042764',
      date_start: '2026-12-20',
      type: '4',
    });
    expect(result).toEqual({ data: { id: '1' }, message: '' });
    expect(addabsenceData).toBe(addData);
  });

  it('addData with a medical file: uploads the base64 image first, then posts the leave naming the same file', async () => {
    answer(200, { success: true, data: {}, message: '' });
    answer(200, { success: true, data: { id: '2' }, message: 'บันทึกเรียบร้อย' });

    await addData({ staff_id: '0042764' }, '1', { fileUpload: { uri: 'file:///x/med.PNG', name: 'med.PNG' } });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const upload = sentAt(0);
    expect(upload).toMatchObject({ path: '/api/absence', method: 'POST' });
    const form = upload.body as FormData;
    const fileName = String(form.get('file_name'));
    expect(fileName).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_0042764\.png$/);
    expect(form.get('type')).toBe('1');
    expect(form.get('image')).toBe('QkFTRTY0');

    const leave = JSON.parse(sentAt(1).body as string);
    expect(leave).toMatchObject({ staff_id: '0042764', type: '1', file_upload: fileName });
  });

  it('updateData: PUT /api/absence with id and type; file_upload only when a new file was chosen', async () => {
    answer(200, { success: true, data: {}, message: 'แก้ไขเรียบร้อย' });

    const result = await updateData('5003', { staff_id: '0042764', reason: 'x' }, '4');

    const req = sentAt();
    expect(req.path).toBe('/api/absence');
    expect(req.method).toBe('PUT');
    const body = JSON.parse(req.body as string);
    expect(body).toEqual({ staff_id: '0042764', reason: 'x', id: '5003', type: '4' });
    expect(body).not.toHaveProperty('file_upload');
    expect(result.message).toBe('แก้ไขเรียบร้อย');
    expect(updateabsenceData).toBe(updateData);
  });

  it('updateData with a new medical file: the upload step names the type, as the add flow does', async () => {
    // The upload goes to POST /api/absence, which refuses a request without
    // `type` (400 "Missing required parameter: type").
    answer(200, { success: true, data: {}, message: '' });
    answer(200, { success: true, data: {}, message: '' });

    await updateData('5003', { staff_id: '0042764', old_file_upload: 'old.jpg' }, '1', {
      fileUpload: { uri: 'file:///x/new.jpg', name: 'new.jpg' },
    });

    const form = sentAt(0).body as FormData;
    expect(form.get('type')).toBe('1');
    expect(form.get('old_file_name')).toBe('old.jpg');
    const put = JSON.parse(sentAt(1).body as string);
    expect(put).toMatchObject({ id: '5003', type: '1', file_upload: String(form.get('file_name')) });
  });

  it('removeData: DELETE with id and type in the query AND in a urlencoded body', async () => {
    answer(200, { success: true, data: {}, message: 'ลบเรียบร้อย' });

    const result = await removeData('5003', '4');

    const req = sentAt();
    expect(req).toMatchObject({ path: '/api/absence', method: 'DELETE', query: { id: '5003', type: '4' } });
    expect(req.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(req.body as string))).toEqual({ id: '5003', type: '4' });
    expect(result.message).toBe('ลบเรียบร้อย');
  });

  it('approveSaveData: POST /approve-save as JSON; request_staff_id only when known', async () => {
    answer(200, { success: true, data: {}, message: 'อนุมัติเรียบร้อย' });
    await approveSaveData('enc123', '1', 'อนุมัติ', '0042764');

    expect(sentAt()).toMatchObject({ path: '/api/absence/approve-save', method: 'POST' });
    expect(JSON.parse(sentAt().body as string)).toEqual({
      detail: 'enc123',
      status: '1',
      reason: 'อนุมัติ',
      request_staff_id: '0042764',
    });

    fetchMock.mockClear();
    answer(200, { success: true, data: {} });
    await approveSaveData('enc123', '2', 'ไม่อนุมัติ');
    expect(JSON.parse(sentAt().body as string)).toEqual({ detail: 'enc123', status: '2', reason: 'ไม่อนุมัติ' });
  });
});

describe('uploadMedFile', () => {
  const file = { uri: 'file:///x/med.jpg', name: 'med.jpg' };

  it('a 5xx with a non-JSON body shows "เซิร์ฟเวอร์ขัดข้อง", not a JSON parse error', async () => {
    answer(502, '<html>Bad gateway</html>');

    await expect(uploadMedFile('https://x.test/api/absence', file)).rejects.toThrow(TEXT.SERVICE_ERROR_SERVER);
  });

  it('a 5xx with a JSON error envelope shows "เซิร์ฟเวอร์ขัดข้อง"', async () => {
    answer(500, { error: { message: 'Internal Server Error' } });

    await expect(uploadMedFile('https://x.test/api/absence', file)).rejects.toThrow(TEXT.SERVICE_ERROR_SERVER);
  });

  it('a 422 shows the Thai wording the site gave', async () => {
    answer(422, { success: false, message: 'ไฟล์แนบไม่ถูกต้อง' });

    await expect(uploadMedFile('https://x.test/api/absence', file)).rejects.toThrow('ไฟล์แนบไม่ถูกต้อง');
  });

  it('sends the sign-in token (X-User-Token) so the gateway can bind the file to the caller (ticket 023)', async () => {
    answer(200, { success: true, message: 'ok', data: {} });

    await uploadMedFile('https://x.test/api/absence', file);

    expect(sentAt().headers['X-User-Token']).toBe('tok-SECRET');
  });

  it('sends no token header when there is none (demo / signed out) and still posts', async () => {
    (getUserTokenHeader as jest.Mock).mockResolvedValue({});
    answer(200, { success: true, message: 'ok', data: {} });

    await uploadMedFile('https://x.test/api/absence', file);

    expect(sentAt().headers['X-User-Token']).toBeUndefined();
  });

  it('a session that cannot be renewed surfaces as SessionExpiredError, before any upload is sent', async () => {
    (getUserTokenHeader as jest.Mock).mockRejectedValueOnce(new SessionExpiredError());

    const err = await uploadMedFile('https://x.test/api/absence', file).catch((e) => e);

    expect(err).toBeInstanceOf(SessionExpiredError);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('a 401 with no token sent (demo account) is a plain error, never a sign-out request (025 review MED-2)', async () => {
    (getUserTokenHeader as jest.Mock).mockResolvedValue({});
    answer(401, { error: { message: 'token missing', code: 'session' } });

    const err = await uploadMedFile('https://x.test/api/absence', file).catch((e) => e);

    expect(err).not.toBeInstanceOf(SessionExpiredError);
    expect(err.message).toBe(TEXT.SESSION_EXPIRED_RELOGIN);
  });

  it('a 401 even though a token was sent stays a plain error (no automatic sign-out)', async () => {
    answer(401, { error: { message: 'token rejected', code: 'session' } });

    const err = await uploadMedFile('https://x.test/api/absence', file).catch((e) => e);

    expect(err).not.toBeInstanceOf(SessionExpiredError);
    expect(err.message).toBe(TEXT.SESSION_EXPIRED_RELOGIN);
  });

  it('a 401 asks the person to sign in again', async () => {
    answer(401, { error: { message: 'token expired', code: 'session' } });

    await expect(uploadMedFile('https://x.test/api/absence', file)).rejects.toThrow(TEXT.SESSION_EXPIRED_RELOGIN);
  });

  it('a 403 says the file does not belong to the signed-in account', async () => {
    answer(403, { error: { message: 'forbidden' } });

    await expect(uploadMedFile('https://x.test/api/absence', file)).rejects.toThrow(TEXT.ABSENCE_UPLOAD_NOT_OWNER);
  });

  it('an empty body is a failed process', async () => {
    answer(200, undefined);

    await expect(uploadMedFile('https://x.test/api/absence', file)).rejects.toThrow(TEXT.SERVICE_ERROR_PROCESS_FAILED);
  });
});

describe('failures', () => {
  it('a 422 refusal on a leave submit shows the site wording', async () => {
    answer(422, { success: false, message: 'วันลาซ้ำกับรายการที่มีอยู่', error: { message: 'วันลาซ้ำกับรายการที่มีอยู่' } });

    await expect(addData({ staff_id: '0042764' }, '4')).rejects.toThrow('วันลาซ้ำกับรายการที่มีอยู่');
  });

  it('a 422 refusal on approve-save shows the site wording', async () => {
    answer(422, { success: false, message: 'รายการนี้ถูกพิจารณาแล้ว' });

    await expect(approveSaveData('enc', '1', 'x')).rejects.toThrow('รายการนี้ถูกพิจารณาแล้ว');
  });

  it('a 400 with English wording shows "เซิร์ฟเวอร์ขัดข้อง"', async () => {
    answer(400, { error: 'Missing required parameters: staff_id and type' });

    await expect(initabsenceData('', '4')).rejects.toThrow(TEXT.SERVICE_ERROR_SERVER);
  });

  it('a 500 shows "เซิร์ฟเวอร์ขัดข้อง"', async () => {
    answer(500, { error: { message: 'Internal Server Error' } });

    await expect(historyData('0042764')).rejects.toThrow(TEXT.SERVICE_ERROR_SERVER);
  });

  it('a 200 with success:false shows the server wording', async () => {
    answer(200, { success: false, message: 'ไม่พบข้อมูลการลา' });

    await expect(getData('1', '4')).rejects.toThrow('ไม่พบข้อมูลการลา');
  });

  it('a lost network shows "cannot connect"', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));

    await expect(removeData('1', '4')).rejects.toThrow(TEXT.SERVICE_ERROR_CANNOT_CONNECT);
  });
});
