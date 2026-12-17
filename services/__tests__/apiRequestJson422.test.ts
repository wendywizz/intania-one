/**
 * Ticket 018 (after 015): what a person sees when the gateway refuses.
 *
 * scooba answers a site refusal with HTTP 422
 * `{ success:false, message:'<Thai text>', error:{ message } }`. requestJson used
 * to turn every !ok into "เซิร์ฟเวอร์ขัดข้อง", so the approver never read the
 * real reason. Only `fetch` is faked; requestJson and the services are real.
 */
import { MODULE_DISABLED } from '@/constants/module-status';
import { TEXT } from '@/constants/text';
import { requestJson } from '@/services/api';
import { removeTimestamp, submitForgetApprove } from '@/services/timestampService';

type Reply = { status: number; body?: unknown; raw?: string };
let fetchMock: jest.Mock;

function reply({ status, body, raw }: Reply) {
  const text = raw ?? (body === undefined ? '' : JSON.stringify(body));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => text,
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

const APPROVE = {
  forget_id: '32470',
  approve_id: '9',
  status: '1' as const,
  reason: 'รับรอง',
  intime: '',
  outtime: '',
};

describe('requestJson refusals', () => {
  it('shows the Thai sentence the gateway sent with a 422 approve-submit', async () => {
    fetchMock.mockResolvedValueOnce(
      reply({
        status: 422,
        body: {
          success: false,
          message: 'คำขอนี้ถูกพิจารณาไปแล้ว',
          error: { message: 'คำขอนี้ถูกพิจารณาไปแล้ว' },
        },
      }),
    );

    await expect(submitForgetApprove(APPROVE)).rejects.toThrow('คำขอนี้ถูกพิจารณาไปแล้ว');
  });

  it('shows the Thai wording of a 422 on forgot-timestamp delete too', async () => {
    fetchMock.mockResolvedValueOnce(
      reply({ status: 422, body: { success: false, message: 'ลบไม่ได้ รายการผ่านการอนุมัติแล้ว' } }),
    );

    await expect(removeTimestamp('7001')).rejects.toThrow('ลบไม่ได้ รายการผ่านการอนุมัติแล้ว');
  });

  it('falls back to error.message when the envelope has no top-level message', async () => {
    fetchMock.mockResolvedValueOnce(
      reply({ status: 422, body: { success: false, error: { message: 'ไม่พบคำขอลืมลงเวลา' } } }),
    );

    await expect(requestJson('https://x.test/api/timestamp')).rejects.toThrow('ไม่พบคำขอลืมลงเวลา');
  });

  it('keeps the generic server message for a 4xx whose wording is not Thai', async () => {
    fetchMock.mockResolvedValueOnce(
      reply({ status: 400, body: { error: 'Missing required parameters: staff_id and type' } }),
    );

    await expect(requestJson('https://x.test/api/absence/init')).rejects.toThrow(TEXT.SERVICE_ERROR_SERVER);
  });

  it('keeps the generic server message for a 5xx, even when its body carries Thai text', async () => {
    // A 500 is a fault, not a refusal: the person must not be told to fix
    // something they did not do.
    fetchMock.mockResolvedValueOnce(
      reply({ status: 500, body: { error: { message: 'ข้อผิดพลาดภายใน' } } }),
    );

    await expect(requestJson('https://x.test/api/timestamp')).rejects.toThrow(TEXT.SERVICE_ERROR_SERVER);
  });

  it('keeps the generic server message for an HTML 502 from a proxy', async () => {
    fetchMock.mockResolvedValueOnce(reply({ status: 502, raw: '<html>Bad gateway</html>' }));

    await expect(requestJson('https://x.test/api/timestamp')).rejects.toThrow(TEXT.SERVICE_ERROR_SERVER);
  });

  it('keeps the module-disabled marker on a 503 envelope', async () => {
    fetchMock.mockResolvedValueOnce(
      reply({ status: 503, body: { error: { name: 'ModuleDisabled', message: 'ปิดปรับปรุง' } } }),
    );

    await expect(requestJson('https://x.test/api/absence')).rejects.toThrow(`${MODULE_DISABLED} ปิดปรับปรุง`);
  });

  it('reports a dead network as "cannot connect", not as a server fault', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));

    await expect(submitForgetApprove(APPROVE)).rejects.toThrow(TEXT.SERVICE_ERROR_CANNOT_CONNECT);
  });
});
