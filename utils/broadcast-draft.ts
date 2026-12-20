/**
 * The announcement being written, held in memory between compose and review
 * (no server draft in v1), and the prefill "ใช้ข้อความนี้เป็นต้นแบบ" hands over.
 */
import type {
  AudienceType,
  BroadcastDepartment,
  BroadcastPerson,
  BroadcastPreview,
} from '@/services/broadcastService';
import { INDIVIDUALS_MAX, DEPARTMENTS_MAX, TITLE_MAX, BODY_MAX, clampText, isLinkChoice } from '@/utils/broadcast-validate';

export type RepeatSetting = { enabled: boolean; everyHours: number; count: number };

export type BroadcastDraft = {
  title: string;
  body: string;
  /** A path from BROADCAST_LINK_CHOICES, or null for none. */
  link: string | null;
  audienceType: AudienceType;
  departments: BroadcastDepartment[];
  people: BroadcastPerson[];
  sendMode: 'now' | 'scheduled';
  scheduledAt: Date | null;
  repeat: RepeatSetting;
  /** The preview this draft was confirmed against; the review step sends its token back. */
  preview?: BroadcastPreview | null;
};

export const REPEAT_DEFAULT: RepeatSetting = { enabled: false, everyHours: 24, count: 1 };

export function blankDraft(): BroadcastDraft {
  return {
    title: '',
    body: '',
    link: null,
    // Never start on "everyone": a mass send is a choice, not a default.
    audienceType: 'department',
    departments: [],
    people: [],
    sendMode: 'now',
    scheduledAt: null,
    repeat: { ...REPEAT_DEFAULT },
    preview: null,
  };
}

let held: BroadcastDraft | null = null;

export function setHeldDraft(draft: BroadcastDraft) {
  held = draft;
}

export function getHeldDraft(): BroadcastDraft | null {
  return held;
}

export function clearHeldDraft() {
  held = null;
}

/**
 * Compose keeps the held draft only while the user is heading to review. Backing out
 * (or any unmount that is not a hand-off to review) must drop it, or the next
 * open of compose shows a stale draft. `forward()` marks the hand-off; `returned()`
 * (compose focused again, e.g. review -> back) cancels it; `leave()` is the unmount.
 */
export function createDraftLeaveGuard() {
  let forwarded = false;
  return {
    forward() {
      forwarded = true;
    },
    returned() {
      forwarded = false;
    },
    /** Clears the held draft unless the user went on to review. Returns whether it cleared. */
    leave(): boolean {
      if (forwarded) return false;
      clearHeldDraft();
      return true;
    },
  };
}

/**
 * The held draft for coming back to compose. A scheduled time that has already
 * passed (Next, wait, back) is dropped so a stale time is never silently reused.
 */
export function restoreHeldDraft(now: Date): BroadcastDraft | null {
  if (!held) return null;
  if (held.scheduledAt && held.scheduledAt.getTime() <= now.getTime()) return { ...held, scheduledAt: null };
  return held;
}

/** The query parameters compose accepts (ticket 012 sets them). All strings; lists are comma separated. */
export type PrefillParams = Partial<
  Record<'title' | 'body' | 'link' | 'audience_type' | 'dept_ids' | 'owners', string | string[] | undefined>
>;

function one(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/** Department ids are at most 20 characters on the server (DEPT_RE); staff ids (owners) up to 50. */
const DEPT_ID_PATTERN = /^[A-Za-z0-9_-]{1,20}$/;
const OWNER_ID_PATTERN = /^[A-Za-z0-9_-]{1,50}$/;

function list(value: string | string[] | undefined, max: number, pattern: RegExp): string[] {
  const seen = new Set<string>();
  for (const part of one(value).split(',')) {
    const id = part.trim();
    if (pattern.test(id)) seen.add(id);
  }
  return Array.from(seen).slice(0, max);
}

/** True when the route was opened with something to prefill. */
export function hasPrefill(params: PrefillParams): boolean {
  return Boolean(
    one(params.title) ||
      one(params.body) ||
      one(params.link) ||
      one(params.audience_type) ||
      one(params.dept_ids) ||
      one(params.owners),
  );
}

/**
 * A draft from the parameters. The time is never copied (a new message gets a
 * new time) and an unknown link or audience is dropped, not trusted.
 */
export function draftFromPrefill(params: PrefillParams): BroadcastDraft {
  const draft = blankDraft();
  draft.title = clampText(one(params.title), TITLE_MAX);
  draft.body = clampText(one(params.body), BODY_MAX);
  const link = one(params.link);
  draft.link = isLinkChoice(link) ? link : null;

  const type = one(params.audience_type);
  if (type === 'all_devices' || type === 'department' || type === 'individuals') draft.audienceType = type;

  // Names are filled in when the pickers load; until then the code stands in.
  draft.departments = list(params.dept_ids, DEPARTMENTS_MAX, DEPT_ID_PATTERN).map((id) => ({ dept_id: id, name: id, people: 0 }));
  draft.people = list(params.owners, INDIVIDUALS_MAX, OWNER_ID_PATTERN).map((owner) => ({
    owner,
    name: owner,
    dept_name: '',
    hasDevice: true,
  }));
  return draft;
}
