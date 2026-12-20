import { TEXT } from '@/constants/text';
import type { Campaign } from '@/services/broadcastService';
import { audienceLabel, cardTime, mergePages, resultLine, statusChip } from '@/utils/broadcast-format';

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 1,
    title: 't',
    body: 'b',
    link: null,
    status: 'sent',
    status_reason: null,
    send_mode: 'now',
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

describe('broadcast-format', () => {
  it('audienceLabel names the three audiences', () => {
    expect(audienceLabel('all_devices')).toBe(TEXT.BROADCAST_AUDIENCE_ALL);
    expect(audienceLabel('department')).toBe(TEXT.BROADCAST_AUDIENCE_DEPARTMENT);
    expect(audienceLabel('individuals')).toBe(TEXT.BROADCAST_AUDIENCE_INDIVIDUALS);
    expect(audienceLabel('???')).toBe('');
  });

  it('statusChip: one label and tone per status', () => {
    expect(statusChip('scheduled')).toEqual({ label: TEXT.BROADCAST_STATUS_SCHEDULED, tone: 'warning' });
    expect(statusChip('sent').tone).toBe('success');
    expect(statusChip('failed').tone).toBe('danger');
    expect(statusChip('cancelled')).toEqual({ label: 'ยกเลิกแล้ว', tone: 'neutral' });
    expect(statusChip('weird')).toEqual({ label: 'weird', tone: 'neutral' });
  });

  it('resultLine: "ถึง x จาก y อุปกรณ์" once something went out, empty before', () => {
    expect(resultLine(campaign())).toBe('ถึง 118 จาก 120 อุปกรณ์');
    expect(resultLine(campaign({ status: 'scheduled', sent_count: 0 }))).toBe('');
    expect(resultLine(campaign({ status: 'cancelled', sent_count: 0 }))).toBe('');
    expect(resultLine(campaign({ status: 'sending', sent_count: 40 }))).toBe('ถึง 40 จาก 120 อุปกรณ์');
  });

  it('cardTime: waiting tab shows the next waiting round, history the latest round that left', () => {
    const c = campaign({
      occurrences: [
        { seq: 1, scheduled_at: 'A', status: 'sent', sent_count: 1 },
        { seq: 2, scheduled_at: 'B', status: 'sent', sent_count: 1 },
        { seq: 3, scheduled_at: 'C', status: 'scheduled', sent_count: 0 },
      ],
    });
    expect(cardTime(c, 'scheduled')).toBe('C');
    expect(cardTime(c, 'sent')).toBe('B');
    expect(cardTime(campaign(), 'sent')).toBe('2026-12-20T03:00:00.000Z');
  });

  it('mergePages appends only ids not already listed', () => {
    const merged = mergePages([campaign({ id: 3 }), campaign({ id: 2 })], [campaign({ id: 2 }), campaign({ id: 1 })]);
    expect(merged.map((c) => c.id)).toEqual([3, 2, 1]);
  });
});
