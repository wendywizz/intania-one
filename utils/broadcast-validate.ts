/**
 * ส่งประกาศ compose: the rules the screen can check before it asks the server.
 * Pure (no React, no network) so every limit has a test. The server checks all
 * of it again (SPEC 5.1, scooba-service config/broadcast.js); this only saves
 * the sender a round trip and says it in the app's own words.
 */
import { TEXT } from '@/constants/text';
import type { Dictionary } from '@/i18n/dictionary';
import type { CampaignRequest } from '@/services/broadcastService';
import type { BroadcastDraft } from '@/utils/broadcast-draft';
import { NOTIFICATION_URL_ALLOW_LIST } from '@/utils/notification-link';
import { fill } from '@/utils/text-template';

// Mirrors scooba-service config/broadcast.js (SPEC 3). Change both together.
export const TITLE_MAX = 60;
export const BODY_MAX = 240;
export const SCHEDULE_MIN_MINUTES = 5;
export const SCHEDULE_MAX_DAYS = 30;
export const UNDO_SECONDS = 60;
export const INDIVIDUALS_MAX = 200;
export const DEPARTMENTS_MAX = 50;
export const REPEAT_MAX = 2;
export const REPEAT_HOURS_MIN = 1;
export const REPEAT_HOURS_MAX = 72;
/** Quiet hours, Asia/Bangkok, for sends to everyone or to work groups. */
export const QUIET_START_HOUR = 21;
export const QUIET_END_HOUR = 7;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const BANGKOK_OFFSET_MINUTES = 7 * 60;

/** Length the way the server counts it: by character, not by UTF-16 unit. */
export function textLength(value: string): number {
  return Array.from(value).length;
}

/** `value` cut to `max` characters, so a counter can stop input at its limit. */
export function clampText(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join('');
}

/** Minutes since midnight in Bangkok, whatever zone the phone is set to. */
export function bangkokMinutes(date: Date): number {
  const utcMinutes = Math.floor(date.getTime() / MINUTE_MS);
  return (((utcMinutes + BANGKOK_OFFSET_MINUTES) % 1440) + 1440) % 1440;
}

/** Whether `date` falls in 21:00-07:00 Bangkok time. */
export function isQuietHour(date: Date): boolean {
  const minutes = bangkokMinutes(date);
  return minutes >= QUIET_START_HOUR * 60 || minutes < QUIET_END_HOUR * 60;
}

/** Quiet hours bind sends to everyone and to work groups, not to chosen people. */
export function quietHoursApply(audienceType: BroadcastDraft['audienceType']): boolean {
  return audienceType !== 'individuals';
}

/** When each round goes out: the first, then any repeats. `null` while the time is not chosen. */
export function roundTimes(draft: Pick<BroadcastDraft, 'sendMode' | 'scheduledAt' | 'repeat'>, now: Date): Date[] | null {
  let first: Date;
  if (draft.sendMode === 'now') {
    first = new Date(now.getTime() + UNDO_SECONDS * 1000);
  } else if (draft.scheduledAt) {
    first = draft.scheduledAt;
  } else {
    return null;
  }
  const rounds = [first];
  if (draft.repeat.enabled) {
    for (let i = 1; i <= draft.repeat.count; i += 1) {
      rounds.push(new Date(first.getTime() + i * draft.repeat.everyHours * 60 * MINUTE_MS));
    }
  }
  return rounds;
}

export type ScheduleIssueCode = 'missing' | 'past' | 'far' | 'quiet';
export type ScheduleIssue = { code: ScheduleIssueCode; round: number; message: string };

/**
 * The first reason the chosen time cannot be sent, in the SPEC 9 words. A
 * problem in a later round names the round ("รอบที่ 2: ...").
 */
export function scheduleIssue(
  draft: Pick<BroadcastDraft, 'sendMode' | 'scheduledAt' | 'repeat' | 'audienceType'>,
  now: Date,
): ScheduleIssue | null {
  const rounds = roundTimes(draft, now);
  if (!rounds) return { code: 'missing', round: 0, message: TEXT.BROADCAST_ERR_SCHEDULE_MISSING };

  const min = now.getTime() + SCHEDULE_MIN_MINUTES * MINUTE_MS;
  const max = now.getTime() + SCHEDULE_MAX_DAYS * DAY_MS;
  const named = (round: number, text: string) =>
    round === 0 ? text : fill(TEXT.BROADCAST_ROUND_PREFIX, { round: round + 1 }) + text;

  for (let round = 0; round < rounds.length; round += 1) {
    const at = rounds[round];
    // "Send now" is always now + 60 s, so only a scheduled first round is held to the 5 minute floor.
    if (round === 0 && draft.sendMode === 'scheduled' && at.getTime() < min) {
      return { code: 'past', round, message: fill(TEXT.BROADCAST_ERR_SCHEDULE_PAST, { n: SCHEDULE_MIN_MINUTES }) };
    }
    if (at.getTime() > max) {
      return { code: 'far', round, message: named(round, fill(TEXT.BROADCAST_ERR_SCHEDULE_FAR, { n: SCHEDULE_MAX_DAYS })) };
    }
    if (quietHoursApply(draft.audienceType) && isQuietHour(at)) {
      return {
        code: 'quiet',
        round,
        message: named(
          round,
          fill(TEXT.BROADCAST_ERR_QUIET_HOURS, {
            start: `${QUIET_START_HOUR}:00`,
            end: `0${QUIET_END_HOUR}:00`,
          }),
        ),
      };
    }
  }
  return null;
}

// ---- link choices: the same allow-list the server holds (SPEC 3, D11) ----

/**
 * Pages a broadcast may open. The server's list is the app's allow-list minus
 * the two inbox routes: a broadcast with no link already opens the inbox, so
 * offering it as a "link" would only be a second way to say nothing.
 */
export const BROADCAST_LINK_CHOICES: readonly string[] = NOTIFICATION_URL_ALLOW_LIST.filter(
  (path) => path !== '/notification' && path !== '/news',
);

export function isLinkChoice(link: unknown): link is string {
  return typeof link === 'string' && BROADCAST_LINK_CHOICES.includes(link);
}

const LINK_LABEL_KEYS: Readonly<Record<string, keyof Dictionary>> = {
  '/meeting': 'BROADCAST_LINK_MEETING',
  '/examinar': 'BROADCAST_LINK_EXAMINAR',
  '/absence/approve-leave': 'BROADCAST_LINK_ABSENCE_APPROVE',
  '/absence/my-leave': 'BROADCAST_LINK_ABSENCE_MINE',
  '/booking-room': 'BROADCAST_LINK_BOOKING_ROOM',
  '/timestamp/approve': 'BROADCAST_LINK_TIMESTAMP_APPROVE',
  '/timestamp/history': 'BROADCAST_LINK_TIMESTAMP_HISTORY',
  '/timestamp/forgot-timestamp': 'BROADCAST_LINK_TIMESTAMP_FORGOT',
  '/timestamp/stamp': 'BROADCAST_LINK_TIMESTAMP_STAMP',
  '/repair-computer/foreman-new-job': 'BROADCAST_LINK_REPAIR_FOREMAN_NEW',
  '/repair-computer/worker-new-job': 'BROADCAST_LINK_REPAIR_WORKER_NEW',
  '/repair-computer/worker-current-job': 'BROADCAST_LINK_REPAIR_WORKER_CURRENT',
  '/repair-computer/current-job': 'BROADCAST_LINK_REPAIR_MINE',
  '/repair-computer/manage-job': 'BROADCAST_LINK_REPAIR_MANAGE',
  '/notice-repair/approve-pending': 'BROADCAST_LINK_NOTICE_APPROVE',
  '/notice-repair/header-review': 'BROADCAST_LINK_NOTICE_REVIEW',
  '/notice-repair/header-assessment': 'BROADCAST_LINK_NOTICE_ASSESS',
  '/notice-repair/informer-current': 'BROADCAST_LINK_NOTICE_MINE',
  '/comp-ot': 'BROADCAST_LINK_COMP_OT',
  '/comp-ot/swaps': 'BROADCAST_LINK_COMP_OT_SWAPS',
};

/** What a person calls the page a link opens; the raw path only if it is unknown. */
export function linkLabel(path: string): string {
  const key = LINK_LABEL_KEYS[path];
  return key ? (TEXT[key] as string) : path;
}

/** Every path that has a label - the test checks it matches the choices exactly. */
export function linkLabelPaths(): string[] {
  return Object.keys(LINK_LABEL_KEYS);
}

// ---- the form as a whole ----

export type FormIssueCode =
  | 'title'
  | 'body'
  | 'audience_all'
  | 'audience_department'
  | 'audience_individuals'
  | 'audience_too_many'
  | 'schedule';

/** Why "ถัดไป" is disabled, or null when the form can go to the preview. */
export function formIssue(draft: BroadcastDraft, now: Date, canSendAll: boolean | null): FormIssueCode | null {
  if (!draft.title.trim() || textLength(draft.title) > TITLE_MAX) return 'title';
  if (!draft.body.trim() || textLength(draft.body) > BODY_MAX) return 'body';
  if (draft.audienceType === 'all_devices' && canSendAll === false) return 'audience_all';
  if (draft.audienceType === 'department') {
    if (draft.departments.length === 0) return 'audience_department';
    if (draft.departments.length > DEPARTMENTS_MAX) return 'audience_too_many';
  }
  if (draft.audienceType === 'individuals') {
    if (draft.people.length === 0) return 'audience_individuals';
    if (draft.people.length > INDIVIDUALS_MAX) return 'audience_too_many';
  }
  if (scheduleIssue(draft, now)) return 'schedule';
  return null;
}

/**
 * The body /preview and /campaigns both take. The server hashes it into the
 * confirm_token, so the review step must send exactly what the preview saw.
 */
export function buildCampaignRequest(draft: BroadcastDraft): CampaignRequest {
  const request: CampaignRequest = {
    title: draft.title.trim(),
    body: draft.body.trim(),
    audience_type: draft.audienceType,
    audience:
      draft.audienceType === 'department'
        ? { dept_ids: draft.departments.map((d) => d.dept_id) }
        : draft.audienceType === 'individuals'
          ? { owners: draft.people.map((p) => p.owner) }
          : {},
    send_mode: draft.sendMode,
  };
  if (draft.link && isLinkChoice(draft.link)) request.link = draft.link;
  if (draft.sendMode === 'scheduled' && draft.scheduledAt) request.scheduled_at = draft.scheduledAt.toISOString();
  if (draft.repeat.enabled) {
    request.repeat = { mode: 'interval', every_hours: draft.repeat.everyHours, count: draft.repeat.count };
  }
  return request;
}
