import { TEXT } from '@/constants/text';
import type { Campaign } from '@/services/broadcastService';
import {
  DETAIL_POLL_MS,
  audienceSummary,
  cancelOutcome,
  deliveryLine,
  duplicateParams,
  shouldPoll,
} from '@/utils/broadcast-detail';
import { draftFromPrefill, hasPrefill } from '@/utils/broadcast-draft';

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 7,
    title: 'ปิดระบบ',
    body: 'คืนนี้ปิดระบบ 22:00',
    link: null,
    status: 'sent',
    status_reason: null,
    send_mode: 'scheduled',
    audience_type: 'all_devices',
    scheduled_at: '2026-12-20T03:00:00.000Z',
    created_at: '2026-12-20T02:00:00.000Z',
    recipients: 120,
    sent_count: 118,
    can_cancel: false,
    occurrences: [],
    ...over,
  };
}

describe('broadcast-detail', () => {
  it('polls every 10 s, and only while it is sending', () => {
    expect(DETAIL_POLL_MS).toBe(10_000);
    expect(shouldPoll('sending')).toBe(true);
    for (const s of ['scheduled', 'sent', 'cancelled', 'failed']) expect(shouldPoll(s)).toBe(false);
  });

  describe('duplicateParams', () => {
    it('hands over text, link and a department audience as comma lists', () => {
      const params = duplicateParams(
        campaign({ audience_type: 'department', link: '/meeting', audience: { dept_ids: ['D1', 'D2'] } }),
      );
      expect(params).toEqual({
        title: 'ปิดระบบ',
        body: 'คืนนี้ปิดระบบ 22:00',
        audience_type: 'department',
        link: '/meeting',
        dept_ids: 'D1,D2',
      });
    });

    it('hands over individuals as owners', () => {
      const params = duplicateParams(campaign({ audience_type: 'individuals', audience: { owners: ['1001', '1002'] } }));
      expect(params.owners).toBe('1001,1002');
      expect(params.dept_ids).toBeUndefined();
    });

    it('never carries the send time, the repeat setting or a key; no link key when there is none', () => {
      const params = duplicateParams(
        campaign({ scheduled_at: '2027-01-01T00:00:00Z', occurrences: [{ seq: 0, scheduled_at: 'x', status: 'sent', sent_count: 1 }] }),
      );
      expect(Object.keys(params).sort()).toEqual(['audience_type', 'body', 'title']);
      expect(JSON.stringify(params)).not.toMatch(/2027|idempotency|scheduled|repeat/i);
    });

    it('round-trips through compose: the draft has the audience and no time', () => {
      const draft = draftFromPrefill(
        duplicateParams(
          campaign({ audience_type: 'department', link: '/meeting', audience: { dept_ids: ['D1', 'D2'] }, scheduled_at: '2027-01-01T00:00:00Z' }),
        ),
      );
      expect(hasPrefill(duplicateParams(campaign()))).toBe(true);
      expect(draft.title).toBe('ปิดระบบ');
      expect(draft.audienceType).toBe('department');
      expect(draft.departments.map((d) => d.dept_id)).toEqual(['D1', 'D2']);
      expect(draft.sendMode).toBe('now');
      expect(draft.scheduledAt).toBeNull();
      expect(draft.preview).toBeNull();
    });
  });

  it('audienceSummary counts groups and people from the ids', () => {
    expect(audienceSummary(campaign())).toBe(TEXT.BROADCAST_AUDIENCE_ALL);
    expect(audienceSummary(campaign({ audience_type: 'department', audience: { dept_ids: ['a', 'b'] } }))).toContain('2');
    expect(audienceSummary(campaign({ audience_type: 'individuals', audience: { owners: ['a'] } }))).toContain('1');
    expect(audienceSummary(campaign({ audience_type: 'department' }))).toBe(TEXT.BROADCAST_AUDIENCE_DEPARTMENT);
  });

  it('deliveryLine: "ถึง x จาก y อุปกรณ์", empty before anything went out', () => {
    expect(deliveryLine(campaign({ sent_count: 118, total_devices: 125 }))).toBe('ถึง 118 จาก 125 อุปกรณ์');
    expect(deliveryLine(campaign({ sent_count: 118, total_devices: 0 }))).toBe('ถึง 118 จาก 120 อุปกรณ์');
    expect(deliveryLine(campaign({ status: 'scheduled', sent_count: 0 }))).toBe('');
    expect(deliveryLine(campaign({ status: 'cancelled', sent_count: 0 }))).toBe('');
    expect(deliveryLine(campaign({ status: 'sending', sent_count: 3 }))).toBe('ถึง 3 จาก 120 อุปกรณ์');
  });

  it('cancelOutcome: cancelled = all, anything else (a round already went out) = partial', () => {
    expect(cancelOutcome({ status: 'cancelled' })).toBe('all');
    expect(cancelOutcome({ status: 'sent' })).toBe('partial');
    expect(cancelOutcome({ status: 'sending' })).toBe('partial');
  });
});
