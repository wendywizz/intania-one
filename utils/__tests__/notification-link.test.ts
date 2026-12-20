/**
 * Where a tapped notification goes — the confirmed seam is
 * `getNotificationRoute()`, the one table both the tray tap
 * (hooks/use-notification-deep-link.ts) and the in-app notification list read.
 *
 * Expected routes are the decisions agreed for each notification, not values
 * read back out of the table.
 */
import type { PushNotificationHistoryItem } from '@/services/notificationService';
import { NOTIFICATION_URL_ALLOW_LIST, getNotificationRoute } from '@/utils/notification-link';

function tapped(type: string, extra: Record<string, unknown> = {}): PushNotificationHistoryItem {
  return {
    id: `push-${type}`,
    title: 'title',
    body: 'body',
    receivedAt: '2026-09-22T08:00:00.000Z',
    status: 'read',
    data: { type, ...extra },
  };
}

describe('getNotificationRoute', () => {
  it('opens the forgot-to-stamp form from the morning missing-stamp reminder', () => {
    expect(getNotificationRoute(tapped('forget_timestamp_reminder'))).toBe('/timestamp/forgot-timestamp');
  });

  it("opens the stamp screen from the 09:35 lecturer's not-yet-stamped reminder", () => {
    expect(getNotificationRoute(tapped('lect_timestamp_reminder'))).toBe('/timestamp/stamp');
  });

  it('opens the exam-duty list from the reminder before an exam duty', () => {
    expect(getNotificationRoute(tapped('examinar_reminder'))).toBe('/examinar');
  });

  it('opens the requests tab of the duty roster from an exchange/sale offer or its answer', () => {
    expect(getNotificationRoute(tapped('comp_ot_swap_offered'))).toBe('/comp-ot/swaps');
    expect(getNotificationRoute(tapped('comp_ot_swap_answered'))).toBe('/comp-ot/swaps');
  });

  it('opens nothing for the day-before-a-holiday announcement', () => {
    expect(getNotificationRoute(tapped('holiday_reminder'))).toBeNull();
  });
});

/** Every push type that routed before the allow-list, and where it went. */
const EXISTING_ROUTES: [string, string][] = [
  ['meeting_reminder', '/meeting'],
  ['examinar_reminder', '/examinar'],
  ['ABSENCE_new_request', '/absence/approve-leave'],
  ['ABSENCE_response', '/absence/my-leave'],
  ['ABSENCE_rejected', '/absence/my-leave'],
  ['meeting_room_approved', '/booking-room'],
  ['meeting_room_rejected', '/booking-room'],
  ['meeting_room_faculty_approved', '/booking-room'],
  ['meeting_room_faculty_rejected', '/booking-room'],
  ['meeting_room_cancelled', '/booking-room'],
  ['forget_timestamp_new_request', '/timestamp/approve'],
  ['forget_timestamp_approve_result', '/timestamp/history'],
  ['forget_timestamp_rejected', '/timestamp/history'],
  ['forget_timestamp_reminder', '/timestamp/forgot-timestamp'],
  ['lect_timestamp_reminder', '/timestamp/stamp'],
  ['repair_computer_new_job', '/repair-computer/foreman-new-job'],
  ['repair_computer_job_forwarded', '/repair-computer/foreman-new-job'],
  ['repair_computer_job_assigned', '/repair-computer/worker-new-job'],
  ['repair_computer_job_unassigned', '/repair-computer/worker-current-job'],
  ['repair_computer_supply_approved', '/repair-computer/worker-current-job'],
  ['repair_computer_supply_rejected', '/repair-computer/worker-current-job'],
  ['repair_computer_job_accepted', '/repair-computer/current-job'],
  ['repair_computer_job_rejected', '/repair-computer/current-job'],
  ['repair_computer_result_reported', '/repair-computer/current-job'],
  ['repair_computer_supply_requested', '/repair-computer/manage-job'],
  ['repair_computer_worker_response', '/repair-computer/manage-job'],
  ['repair_computer_operate_progress', '/repair-computer/manage-job'],
  ['repair_computer_supply_result', '/repair-computer/manage-job'],
  ['repair_computer_sent_to_foreman', '/repair-computer/manage-job'],
  ['repair_computer_operate_update', '/repair-computer/manage-job'],
  ['repair_computer_job_submitted', '/repair-computer/manage-job'],
  ['repair_computer_manage_update', '/repair-computer/manage-job'],
  ['repair_computer_job_closed', '/repair-computer/manage-job'],
  ['notice_repair_new_job', '/notice-repair/approve-pending'],
  ['notice_repair_examined', '/notice-repair/header-review'],
  ['notice_repair_evaluated', '/notice-repair/header-assessment'],
  ['notice_repair_approved', '/notice-repair/informer-current'],
  ['notice_repair_not_agreed', '/notice-repair/informer-current'],
  ['notice_repair_accepted', '/notice-repair/informer-current'],
  ['notice_repair_category_changed', '/notice-repair/informer-current'],
  ['notice_repair_assigned', '/notice-repair/informer-current'],
  ['notice_repair_estimated', '/notice-repair/informer-current'],
  ['notice_repair_supply_requested', '/notice-repair/informer-current'],
  ['notice_repair_supply_ready', '/notice-repair/informer-current'],
  ['notice_repair_finished', '/notice-repair/informer-current'],
  ['notice_repair_cannot_repair', '/notice-repair/informer-current'],
  ['notice_repair_not_repair_update', '/notice-repair/informer-current'],
  ['comp_ot_after_hours_reminder', '/comp-ot'],
  ['comp_ot_lunch_reminder', '/comp-ot'],
  ['comp_ot_holiday_reminder_day_before', '/comp-ot'],
  ['comp_ot_holiday_reminder_hour_before', '/comp-ot'],
  ['comp_ot_swap_offered', '/comp-ot/swaps'],
  ['comp_ot_swap_answered', '/comp-ot/swaps'],
];

describe('getNotificationRoute: types without a url', () => {
  it.each(EXISTING_ROUTES)('%s still opens %s', (type, route) => {
    expect(getNotificationRoute(tapped(type))).toBe(route);
  });

  it('opens the in-app notification list for a broadcast with no link', () => {
    expect(getNotificationRoute(tapped('broadcast'))).toBe('/notification');
  });

  it('opens nothing for an unknown type', () => {
    expect(getNotificationRoute(tapped('no_such_type'))).toBeNull();
  });
});

describe('getNotificationRoute: data.url allow-list', () => {
  const GOOD_URLS: [string, string][] = [
    ['an extra route', '/notification'],
    ['another extra route', '/news'],
    ['a route from the type table', '/meeting'],
    ['a whole nested path from the type table', '/repair-computer/current-job'],
    ['a deeper path under a first segment on the list', '/meeting/today'],
    ['a deeper path under an extra route', '/news/some-article-1'],
  ];

  it.each(GOOD_URLS)('opens %s (%s)', (_label, url) => {
    expect(getNotificationRoute(tapped('broadcast', { url }))).toBe(url);
  });

  it('lets a good url win over the type table', () => {
    expect(getNotificationRoute(tapped('meeting_reminder', { url: '/news' }))).toBe('/news');
  });

  it('opens a good url on a push whose type has no route', () => {
    expect(getNotificationRoute(tapped('holiday_reminder', { url: '/news' }))).toBe('/news');
  });

  const BAD_URLS: [string, string][] = [
    ['an https link', 'https://evil'],
    ['an http link', 'http://evil.example/path'],
    ['a protocol-relative link', '//evil'],
    ['an android intent', 'intent://scan/#Intent;scheme=zxing;end'],
    ['a custom scheme', 'myapp://login'],
    ['a javascript url', 'javascript:alert(1)'],
    ['a path with ..', '/a/../b'],
    ['a known route with ..', '/meeting/../admin'],
    ['a path with a query', '/x?y'],
    ['a known route with a query', '/news?next=https://evil'],
    ['a known route with a fragment', '/news#top'],
    ['a relative path', 'news'],
    ['a bare slash', '/'],
    ['an unknown route', '/admin'],
    ['an unknown first segment, known sub-route name', '/evil/current-job'],
    ['a first segment that is only a prefix of a known route', '/absence'],
    ['an upper-case route', '/News'],
    ['a path with a backslash', '/news\\evil'],
    ['a path with a space', '/news /x'],
    ['a path with an encoded dot', '/news/%2e%2e/admin'],
    ['a path with a double slash', '/news//evil'],
  ];

  it.each(BAD_URLS)('ignores %s (%s) and falls back to the type table', (_label, url) => {
    expect(getNotificationRoute(tapped('broadcast', { url }))).toBe('/notification');
    expect(getNotificationRoute(tapped('meeting_reminder', { url }))).toBe('/meeting');
    expect(getNotificationRoute(tapped('holiday_reminder', { url }))).toBeNull();
  });

  it('ignores a url that is not a string', () => {
    expect(getNotificationRoute(tapped('broadcast', { url: 42 }))).toBe('/notification');
    expect(getNotificationRoute(tapped('broadcast', { url: null }))).toBe('/notification');
  });
});

describe('NOTIFICATION_URL_ALLOW_LIST', () => {
  it('holds the extra routes and the type-table routes, each once', () => {
    expect(NOTIFICATION_URL_ALLOW_LIST).toEqual(expect.arrayContaining(['/notification', '/news', '/meeting', '/comp-ot/swaps']));
    expect(new Set(NOTIFICATION_URL_ALLOW_LIST).size).toBe(NOTIFICATION_URL_ALLOW_LIST.length);
  });

  it('only holds routes that pass its own url pattern', () => {
    expect(NOTIFICATION_URL_ALLOW_LIST.every((route) => /^\/[a-z0-9\-/]+$/.test(route))).toBe(true);
  });
});

/**
 * The gateway's side of the contract, read from the sibling checkout when there
 * is one: every `type` scooba-service can put on a push must open a screen, or
 * be an announcement on purpose. Catches the next event added to events.js
 * without a line in utils/notification-link.ts - how four of them went
 * unrouted before.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const fs = require('fs') as typeof import('fs');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const path = require('path') as typeof import('path');

const GATEWAY_EVENTS = path.resolve(__dirname, '../../../scooba-service/src/api/push/utils/events.js');
// Nothing in the app to act on: a holiday, and a room request waiting on a
// leader, who approves it on the website.
const ANNOUNCEMENTS = ['holiday_reminder', 'meeting_room_new_request'];

(fs.existsSync(GATEWAY_EVENTS) ? describe : describe.skip)('every notification the gateway can send', () => {
  it('opens a screen, unless it is an announcement', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { EVENTS } = require(GATEWAY_EVENTS) as { EVENTS: Record<string, { type: string }> };
    const types = [...new Set(Object.values(EVENTS).map((event) => event.type))];

    const unrouted = types.filter((type) => !ANNOUNCEMENTS.includes(type) && getNotificationRoute(tapped(type)) === null);

    expect(unrouted).toEqual([]);
  });
});
