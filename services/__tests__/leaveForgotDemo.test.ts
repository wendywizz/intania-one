/**
 * Ticket 018 — demo mode (App Review account) answers every leave and
 * forgot-timestamp service. The real services run against the real demo
 * `fetch`; nothing leaves the process.
 *
 * A path with no fixture falls back to an empty success envelope and is
 * recorded in `globalThis.__demoUnhandled` (dev builds). Reading that list is
 * how a service with no fixture is told apart from one the fixtures cover.
 */
import { installDemoFetch, uninstallDemoFetch } from '@/services/demo/demoApi';
import {
  addData,
  approvingHistoryData,
  approveSaveData,
  approvingWaitingData,
  getData,
  historyData,
  initabsenceData,
  removeData,
  statsData,
  updateData,
  waitingData,
} from '@/services/absenceService';
import {
  getForgetApproveDetail,
  getForgetApprovalWaiting,
  getForgetApprovedHistory,
  getForgetRecordDetail,
  getTimestampCalendar,
  getTimestampData,
  getTimestampHistoryData,
  getTimestampInitData,
  getTimestampViewData,
  removeTimestamp,
  submitForgetApprove,
  submitTimestamp,
} from '@/services/timestampService';

type Globals = { __demoUnhandled?: string[] };

beforeEach(() => {
  (globalThis as Globals).__demoUnhandled = [];
  installDemoFetch();
});

afterEach(() => {
  uninstallDemoFetch();
});

const unhandled = () => (globalThis as Globals).__demoUnhandled ?? [];

describe('demo leave (การลา)', () => {
  it('answers the leave form, the waiting request, the history and the statistics from fixtures', async () => {
    const [init, waiting, history, stats, approving, approvingHistory] = await Promise.all([
      initabsenceData('0999901', '4'),
      waitingData('0999901'),
      historyData('0999901'),
      statsData('0999901'),
      approvingWaitingData('0999901'),
      approvingHistoryData('0999901'),
    ]);

    expect((init as { approverList?: unknown[] }).approverList?.length).toBeGreaterThan(0);
    expect(waiting.remainResult).toMatchObject({ id: '5003', status: '0' });
    expect(history.data.length).toBeGreaterThan(0);
    expect(stats).toMatchObject({ absenceLimitDays: expect.any(Number) });
    // The demo account is not an approver: no approval tab.
    expect(approving).toEqual({ data: [], show: false });
    expect(approvingHistory.data).toEqual([]);
    expect(unhandled()).toEqual([]);
  });

  it('serves one request by id and answers add / edit / delete as saved', async () => {
    const row = await getData('5003', '4');
    expect(row).toMatchObject({ id: '5003' });

    await expect(addData({ staff_id: '0999901' }, '4')).resolves.toMatchObject({ message: 'บันทึกข้อมูลเรียบร้อย' });
    await expect(updateData('5003', { staff_id: '0999901' }, '4')).resolves.toMatchObject({ message: 'บันทึกข้อมูลเรียบร้อย' });
    await expect(removeData('5003', '4')).resolves.toMatchObject({ message: 'บันทึกข้อมูลเรียบร้อย' });
    expect(unhandled()).toEqual([]);
  });
});

describe('demo forgot-timestamp (ลืมลงเวลา)', () => {
  it('answers the list, calendar, history, view and init from fixtures', async () => {
    const [list, calendar, history, view, init, waiting, approved, detail] = await Promise.all([
      getTimestampData('0999901', 2026),
      getTimestampCalendar('0999901', 2026, 12),
      getTimestampHistoryData('0999901', 2026),
      getTimestampViewData('7001'),
      getTimestampInitData('0999901', '2026-12-09', 'in'),
      getForgetApprovalWaiting('0999901'),
      getForgetApprovedHistory('0999901'),
      getForgetRecordDetail('7001'),
    ]);

    expect(list.data.length).toBeGreaterThan(0);
    expect(calendar.days.length).toBe(31);
    expect(history.data.length).toBeGreaterThan(0);
    expect(view.data).toMatchObject({ forgetId: '7001' });
    expect(init.data).toMatchObject({ type: 'in' });
    // Not an approver: no approval tab and nothing decided.
    expect(waiting).toMatchObject({ show: false, data: [] });
    expect(approved).toEqual([]);
    expect(detail).toMatchObject({ forgetId: '7001', status: '1' });
    expect(unhandled()).toEqual([]);
  });

  it('answers submit and delete as saved', async () => {
    await expect(
      submitTimestamp({
        staff_id: '0999901',
        timestamp: '2026-12-09',
        type: 'in',
        approver_position: '1',
        reason: 'x',
        in_time: '08:20',
        out_time: '',
      }),
    ).resolves.toMatchObject({ message: 'บันทึกข้อมูลเรียบร้อย' });
    await expect(removeTimestamp('7001')).resolves.toMatchObject({ message: 'บันทึกข้อมูลเรียบร้อย' });
    expect(unhandled()).toEqual([]);
  });
});

describe('demo approver endpoints', () => {
  it('have no fixture: the demo account is never an approver, so they fall back to a harmless empty success', async () => {
    // Documents the gap (and proves the unhandled-path recorder works). The
    // approval tabs stay hidden because /waiting answers show:false, so no
    // demo screen reaches these.
    await expect(getForgetApproveDetail('7001')).resolves.toBeDefined();
    await expect(
      submitForgetApprove({ forget_id: '7001', approve_id: '1', status: '1', reason: 'x', intime: '', outtime: '' }),
    ).resolves.toMatchObject({ message: expect.any(String) });
    await expect(approveSaveData('enc', '1', 'x')).resolves.toMatchObject({ message: expect.any(String) });

    expect(unhandled().sort()).toEqual([
      'POST /api/absence/approve-save',
      'PUT /api/timestamp/approve-submit',
      'GET /api/timestamp/approve-view',
    ].sort());
  });
});
