import type { Href } from 'expo-router';

import type { PushNotificationHistoryItem } from '@/services/notificationService';

/**
 * Where a notification goes when it is tapped.
 *
 * The gateway sends an event *key* as `data.type` and nothing else about
 * routing (scooba-service `src/api/push/utils/events.js`) — deliberately, because
 * the same event is also delivered to the web applications, and a route is a
 * client's business. So the mapping belongs here: one table, so adding an event
 * is one line rather than a hunt through the notification screen.
 *
 * Every route is a module's **list** screen, never a record. A push carries the
 * upstream's own job id, not a route parameter the detail screens accept, and
 * the list is where the work is actually done anyway.
 *
 * Sending someone to a route belonging to a role they do not hold is safe and
 * intentional: both role-gated modules redirect an out-of-role path to that
 * person's own default tab (`app/repair-computer/(tabs)/_layout.tsx`,
 * `app/notice-repair/(tabs)/_layout.tsx`). That is what resolves the events
 * whose `type` is shared by two audiences — a job submitted, told to the
 * foreman and to the person who reported it — without the app having to know
 * which side of it this device is on.
 */
const ROUTE_BY_TYPE: Readonly<Record<string, string>> = {
  // ── Broadcast (ส่งประกาศ) ──────────────────────────────────────────────────
  // A user-written announcement with no link of its own opens the in-app
  // notification list (the server-side inbox is v2).
  broadcast: '/notification',
  // Told to the sender when a scheduled broadcast was cancelled for going out too late.
  broadcast_cancelled_late: '/notification',

  // ── Meeting ────────────────────────────────────────────────────────────────
  // The gateway's cron, an hour before it starts, so today's list is the answer.
  meeting_reminder: '/meeting',

  // ── Examinar ───────────────────────────────────────────────────────────────
  // The gateway's cron, ahead of an exam duty. Like the meeting reminder, the
  // list is the answer.
  examinar_reminder: '/examinar',

  // ── Absence ────────────────────────────────────────────────────────────────
  ABSENCE_new_request: '/absence/approve-leave',
  ABSENCE_response: '/absence/my-leave',
  ABSENCE_rejected: '/absence/my-leave',

  // ── Meeting Room ───────────────────────────────────────────────────────────
  // Raised by room/leader_order.php itself at the moment the dept leader
  // decides — see the plan this pair was built from. Both land on the merged
  // current list (services/roomBookingAggregator.ts): approved and rejected
  // are still status < 90, so the request is still "current", not "history".
  meeting_room_approved: '/booking-room',
  meeting_room_rejected: '/booking-room',
  // The faculty's decision and a staff cancellation land on the same list.
  // meeting_room_new_request (a request waiting on a leader) has no route on
  // purpose: approving is done on the website only.
  meeting_room_faculty_approved: '/booking-room',
  meeting_room_faculty_rejected: '/booking-room',
  meeting_room_cancelled: '/booking-room',

  // ── Timestamp (forgot to clock in/out) ─────────────────────────────────────
  forget_timestamp_new_request: '/timestamp/approve',
  // A decided request has left the pending tab; the history is where it is now.
  forget_timestamp_approve_result: '/timestamp/history',
  forget_timestamp_rejected: '/timestamp/history',
  // The gateway's morning cron: a stamp missing from yesterday. The form is
  // where it gets fixed.
  forget_timestamp_reminder: '/timestamp/forgot-timestamp',
  // The gateway's 09:35 cron, to lecturers who have not stamped yet today.
  lect_timestamp_reminder: '/timestamp/stamp',

  // ── Repair Computer ────────────────────────────────────────────────────────
  repair_computer_new_job: '/repair-computer/foreman-new-job',
  repair_computer_job_forwarded: '/repair-computer/foreman-new-job',
  repair_computer_job_assigned: '/repair-computer/worker-new-job',
  repair_computer_job_unassigned: '/repair-computer/worker-current-job',
  repair_computer_supply_approved: '/repair-computer/worker-current-job',
  repair_computer_supply_rejected: '/repair-computer/worker-current-job',
  // Told to the person who reported the fault.
  repair_computer_job_accepted: '/repair-computer/current-job',
  repair_computer_job_rejected: '/repair-computer/current-job',
  repair_computer_result_reported: '/repair-computer/current-job',
  // Told to the foreman side: progress on a job they are managing.
  repair_computer_supply_requested: '/repair-computer/manage-job',
  repair_computer_worker_response: '/repair-computer/manage-job',
  repair_computer_operate_progress: '/repair-computer/manage-job',
  repair_computer_supply_result: '/repair-computer/manage-job',
  // No longer sent (merged into job_submitted 2026-09-22); kept so the ones
  // already in users' history still open.
  repair_computer_sent_to_foreman: '/repair-computer/manage-job',
  repair_computer_operate_update: '/repair-computer/manage-job',
  repair_computer_job_submitted: '/repair-computer/manage-job',
  repair_computer_manage_update: '/repair-computer/manage-job',
  repair_computer_job_closed: '/repair-computer/manage-job',

  // ── Notice Repair (สาธารณูปการ) ────────────────────────────────────────────
  // Raised by the notice-repair website, not by the gateway — same `type`
  // values either way.
  notice_repair_new_job: '/notice-repair/approve-pending',
  notice_repair_examined: '/notice-repair/header-review',
  // The informer's evaluation, the last step of a job - the header's
  // assessment list is where it shows.
  notice_repair_evaluated: '/notice-repair/header-assessment',
  // Everything else on this module is progress reported to the informer, whose
  // live jobs are the one list that holds all of it.
  notice_repair_approved: '/notice-repair/informer-current',
  notice_repair_not_agreed: '/notice-repair/informer-current',
  notice_repair_accepted: '/notice-repair/informer-current',
  notice_repair_category_changed: '/notice-repair/informer-current',
  notice_repair_assigned: '/notice-repair/informer-current',
  notice_repair_estimated: '/notice-repair/informer-current',
  notice_repair_supply_requested: '/notice-repair/informer-current',
  notice_repair_supply_ready: '/notice-repair/informer-current',
  notice_repair_finished: '/notice-repair/informer-current',
  notice_repair_cannot_repair: '/notice-repair/informer-current',
  notice_repair_not_repair_update: '/notice-repair/informer-current',

  // ── Computer-lab OT (เวรห้องคอมพิวเตอร์) ────────────────────────────────────
  // The gateway's 4 cron sweeps only — no client sends any of these.
  comp_ot_after_hours_reminder: '/comp-ot',
  comp_ot_lunch_reminder: '/comp-ot',
  comp_ot_holiday_reminder_day_before: '/comp-ot',
  comp_ot_holiday_reminder_hour_before: '/comp-ot',
  // แลกเวร / ขายเวร: an offer and an answer to one both land on the requests
  // tab — that is where the offer is answered and where the result shows.
  comp_ot_swap_offered: '/comp-ot/swaps',
  comp_ot_swap_answered: '/comp-ot/swaps',
};

/**
 * Routes a push `data.url` may name besides the ones the type table already
 * reaches.
 */
const ALLOWED_EXTRA_ROUTES: readonly string[] = ['/notification', '/news'];

/**
 * The only paths a push `data.url` may open: every route in the type table plus
 * the extras above.
 *
 * Exported so scooba-service can copy it for its own check of a broadcast's
 * link (scooba-service ticket 008). KEEP THE TWO LISTS IN SYNC: a route added
 * here must be added there, or a link the server refuses is one the app would
 * have opened (and the reverse is one the app silently ignores).
 */
export const NOTIFICATION_URL_ALLOW_LIST: readonly string[] = Array.from(
  new Set([...Object.values(ROUTE_BY_TYPE), ...ALLOWED_EXTRA_ROUTES]),
);

/** Lower-case letters, digits, `-` and `/` only: no scheme, `//`-host, `..`, `?` or `#`. */
const SAFE_URL_PATTERN = /^\/[a-z0-9\-/]+$/;

/**
 * Whether a `data.url` may be opened: a safe path whose first segment, or whole
 * path, is on the allow-list. Anything else (an external link, a scheme, a route
 * this app does not know) is ignored by the caller.
 */
export function isAllowedNotificationUrl(url: string): boolean {
  if (!SAFE_URL_PATTERN.test(url) || url.includes('//')) return false;
  // `/a/b/` and `/a/b` are the same route; the trailing slash is not a segment.
  const path = url.length > 1 ? url.replace(/\/+$/, '') : url;
  const firstSegment = `/${path.split('/')[1]}`;
  return NOTIFICATION_URL_ALLOW_LIST.includes(path) || NOTIFICATION_URL_ALLOW_LIST.includes(firstSegment);
}

function textValue(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The screen a notification should open, or `null` when it is an announcement
 * with nothing to act on.
 *
 * `data.url` wins over the table when it is on the allow-list: it is how a
 * caller sends the app to a specific screen, and it is already a route. A url
 * that is not allow-listed is ignored, not trusted, and the type table decides.
 * Push content can be user-written (broadcast), so the app only opens routes it
 * knows.
 */
export function getNotificationRoute(item: PushNotificationHistoryItem): Href | null {
  const url = textValue(item.data?.url);
  if (url && isAllowedNotificationUrl(url)) return url as Href;

  const route = ROUTE_BY_TYPE[textValue(item.data?.type)];
  return route ? (route as Href) : null;
}

/**
 * How recently a notification tap may have navigated and still count.
 *
 * The app lock only re-locks after 60s away, so anything older than this window
 * cannot be the tap that brought the app forward — by then the user has been
 * away longer than the mark has lived.
 */
const NAVIGATION_MARK_WINDOW_MS = 60_000;

let navigatedAt = 0;

/** Record that a tapped notification has just navigated somewhere. */
export function markNotificationNavigation() {
  navigatedAt = Date.now();
}

/**
 * Whether a notification tap is what put the app on its current screen, clearing
 * the mark either way.
 *
 * `BiometricGate` asks before its return-lock resets the app to home. That reset
 * exists because whatever was open after a long absence is stale — but a push the
 * user has just tapped is the opposite of stale, and resetting would throw away
 * the screen they asked for between the tap and the unlock.
 *
 * A window rather than a plain flag: with no app lock configured nothing ever
 * consumes the mark, and a leftover one would swallow a legitimate reset hours
 * later.
 */
export function consumeNotificationNavigation(): boolean {
  const isRecent = navigatedAt > 0 && Date.now() - navigatedAt < NAVIGATION_MARK_WINDOW_MS;
  navigatedAt = 0;
  return isRecent;
}
