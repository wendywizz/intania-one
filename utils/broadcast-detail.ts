/**
 * The campaign detail screen (ticket 012): what to poll, what "use as a template"
 * hands to compose, and how a cancel answer reads. Pure, so it can be tested without rendering.
 */
import { TEXT } from '@/constants/text';
import type { Campaign, CampaignStatus } from '@/services/broadcastService';
import { audienceLabel } from '@/utils/broadcast-format';
import type { PrefillParams } from '@/utils/broadcast-draft';
import { fill } from '@/utils/text-template';

/** While a campaign is going out its counts move, so the screen asks again this often. */
export const DETAIL_POLL_MS = 10_000;

export function shouldPoll(status: CampaignStatus | string): boolean {
  return status === 'sending';
}

/**
 * The compose prefill for "ใช้ข้อความนี้เป็นต้นแบบ": text, link and audience only.
 * Never the send time, the repeat setting or any idempotency key - a template is a new message.
 */
export function duplicateParams(campaign: Campaign): Partial<Record<keyof PrefillParams, string>> {
  const params: Partial<Record<keyof PrefillParams, string>> = {
    title: campaign.title,
    body: campaign.body,
    audience_type: campaign.audience_type,
  };
  if (campaign.link) params.link = campaign.link;
  const depts = (campaign.audience?.dept_ids ?? []).filter(Boolean);
  const owners = (campaign.audience?.owners ?? []).filter(Boolean);
  if (campaign.audience_type === 'department' && depts.length) params.dept_ids = depts.join(',');
  if (campaign.audience_type === 'individuals' && owners.length) params.owners = owners.join(',');
  return params;
}

/** "ตามหน่วยงาน · 2 กลุ่มงาน" / "เฉพาะบุคคล · 5 คน" / "ทุกคน". */
export function audienceSummary(campaign: Campaign): string {
  const type = audienceLabel(campaign.audience_type);
  if (campaign.audience_type === 'department') {
    const n = campaign.audience?.dept_ids?.length ?? 0;
    return n ? `${type} · ${fill(TEXT.BROADCAST_REVIEW_DEPTS, { n })}` : type;
  }
  if (campaign.audience_type === 'individuals') {
    const n = campaign.audience?.owners?.length ?? 0;
    return n ? `${type} · ${fill(TEXT.BROADCAST_REVIEW_PEOPLE, { n })}` : type;
  }
  return type;
}

/** "ถึง x จาก y อุปกรณ์" with the devices the server counted when it has them (else the estimate). */
export function deliveryLine(campaign: Campaign): string {
  const sent = campaign.sent_count ?? 0;
  const untouched = campaign.status === 'scheduled' || campaign.status === 'cancelled';
  if (untouched && !sent) return '';
  const total = campaign.total_devices || campaign.recipients || 0;
  return fill(TEXT.BROADCAST_RESULT, { sent, total });
}

/** 'all' when nothing is left to go out, 'partial' when a round had already started (SPEC 5.3). */
export function cancelOutcome(answer: Pick<Campaign, 'status'>): 'all' | 'partial' {
  return answer.status === 'cancelled' ? 'all' : 'partial';
}
