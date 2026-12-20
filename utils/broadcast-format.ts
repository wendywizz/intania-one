/**
 * What a campaign card says. Pure functions over the /api/broadcast/campaigns
 * item, so the wording can be tested without rendering anything.
 */
import moment from 'moment';

import { TEXT } from '@/constants/text';
import type { AudienceType, Campaign, CampaignTab } from '@/services/broadcastService';
import { formatDateTime } from '@/utils/date-format';
import { fill } from '@/utils/text-template';

export type ChipTone = 'success' | 'warning' | 'danger' | 'neutral';

export function audienceLabel(type: AudienceType | string): string {
  if (type === 'all_devices') return TEXT.BROADCAST_AUDIENCE_ALL;
  if (type === 'department') return TEXT.BROADCAST_AUDIENCE_DEPARTMENT;
  if (type === 'individuals') return TEXT.BROADCAST_AUDIENCE_INDIVIDUALS;
  return '';
}

export function statusChip(status: string): { label: string; tone: ChipTone } {
  switch (status) {
    case 'scheduled':
      return { label: TEXT.BROADCAST_STATUS_SCHEDULED, tone: 'warning' };
    case 'sending':
      return { label: TEXT.BROADCAST_STATUS_SENDING, tone: 'warning' };
    case 'sent':
      return { label: TEXT.BROADCAST_STATUS_SENT, tone: 'success' };
    case 'cancelled':
      return { label: TEXT.BROADCAST_STATUS_CANCELLED, tone: 'neutral' };
    case 'failed':
      return { label: TEXT.BROADCAST_STATUS_FAILED, tone: 'danger' };
    default:
      return { label: status, tone: 'neutral' };
  }
}

/** The time a card shows: the next round still waiting (รอประกาศ) or the latest round that left (ประวัติ). */
export function cardTime(campaign: Campaign, tab: CampaignTab): string {
  const rounds = campaign.occurrences ?? [];
  const pick =
    tab === 'scheduled'
      ? rounds.find((o) => o.status === 'scheduled')
      : [...rounds].reverse().find((o) => o.status !== 'scheduled');
  return pick?.scheduled_at || campaign.scheduled_at;
}

/** ISO instant -> "DD MMMM BBBB - HH:mm" in the phone's clock (Thai time for Thai users). */
export function timeLabel(iso: string): string {
  const m = moment(iso);
  return m.isValid() ? formatDateTime(m.format('YYYY-MM-DD HH:mm')) : '';
}

/** "ถึง x จาก y อุปกรณ์" - only once something has actually gone out. */
export function resultLine(campaign: Pick<Campaign, 'status' | 'sent_count' | 'recipients'>): string {
  if (campaign.status === 'scheduled' && !campaign.sent_count) return '';
  if (campaign.status === 'cancelled' && !campaign.sent_count) return '';
  return fill(TEXT.BROADCAST_RESULT, { sent: campaign.sent_count ?? 0, total: campaign.recipients ?? 0 });
}

export function mergePages(existing: Campaign[], incoming: Campaign[]): Campaign[] {
  const seen = new Set(existing.map((c) => c.id));
  return [...existing, ...incoming.filter((c) => !seen.has(c.id))];
}
