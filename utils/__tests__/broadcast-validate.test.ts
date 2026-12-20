import {
  BODY_MAX,
  BROADCAST_LINK_CHOICES,
  INDIVIDUALS_MAX,
  TITLE_MAX,
  bangkokMinutes,
  buildCampaignRequest,
  clampText,
  formIssue,
  isLinkChoice,
  isQuietHour,
  linkLabel,
  linkLabelPaths,
  roundTimes,
  scheduleIssue,
  textLength,
} from '../broadcast-validate';
import {
  blankDraft,
  clearHeldDraft,
  createDraftLeaveGuard,
  draftFromPrefill,
  getHeldDraft,
  hasPrefill,
  restoreHeldDraft,
  setHeldDraft,
  type BroadcastDraft,
} from '../broadcast-draft';

// 2026-12-21 10:00 Bangkok = 03:00 UTC.
const NOW = new Date('2026-12-21T03:00:00Z');
const at = (iso: string) => new Date(iso);
const bkk = (hhmm: string, day = '2026-12-22') => new Date(`${day}T${hhmm}:00+07:00`);

function draft(over: Partial<BroadcastDraft> = {}): BroadcastDraft {
  return {
    ...blankDraft(),
    title: 'หัวข้อ',
    body: 'ข้อความ',
    audienceType: 'department',
    departments: [{ dept_id: 'D1', name: 'งานหนึ่ง', people: 3 }],
    ...over,
  };
}

describe('text length', () => {
  it('counts characters, not UTF-16 units', () => {
    expect(textLength('กขค')).toBe(3);
    expect(textLength('a😀b')).toBe(3);
  });
  it('clampText stops at the limit and keeps short text', () => {
    expect(clampText('abc', 5)).toBe('abc');
    expect(clampText('abcdef', 3)).toBe('abc');
    expect(clampText('a😀bc', 2)).toBe('a😀');
    expect(textLength(clampText('ก'.repeat(300), BODY_MAX))).toBe(BODY_MAX);
  });
});

describe('quiet hours (Bangkok 21:00-07:00)', () => {
  it('reads Bangkok time whatever the phone zone', () => {
    expect(bangkokMinutes(at('2026-12-21T03:00:00Z'))).toBe(10 * 60);
    expect(bangkokMinutes(at('2026-12-21T17:30:00Z'))).toBe(30); // 00:30 next day
  });
  it('edges', () => {
    expect(isQuietHour(bkk('20:59'))).toBe(false);
    expect(isQuietHour(bkk('21:00'))).toBe(true);
    expect(isQuietHour(bkk('23:59'))).toBe(true);
    expect(isQuietHour(bkk('00:00'))).toBe(true);
    expect(isQuietHour(bkk('06:59'))).toBe(true);
    expect(isQuietHour(bkk('07:00'))).toBe(false);
    expect(isQuietHour(bkk('12:00'))).toBe(false);
  });
});

describe('scheduleIssue', () => {
  const scheduled = (when: Date | null, over: Partial<BroadcastDraft> = {}) =>
    draft({ sendMode: 'scheduled', scheduledAt: when, ...over });

  it('send now is always fine (now + 60 s), even at night for an individual send', () => {
    expect(scheduleIssue(draft(), NOW)).toBeNull();
  });
  it('a scheduled send needs a time', () => {
    expect(scheduleIssue(scheduled(null), NOW)?.code).toBe('missing');
  });
  it('window: under 5 minutes is refused, 5 minutes is the first allowed', () => {
    expect(scheduleIssue(scheduled(new Date(NOW.getTime() + 4 * 60_000)), NOW)?.code).toBe('past');
    expect(scheduleIssue(scheduled(new Date(NOW.getTime() + 5 * 60_000)), NOW)).toBeNull();
    expect(scheduleIssue(scheduled(new Date(NOW.getTime() - 60_000)), NOW)?.code).toBe('past');
  });
  it('window: 30 days ahead is the last allowed', () => {
    const day = 24 * 3600_000;
    expect(scheduleIssue(scheduled(new Date(NOW.getTime() + 30 * day)), NOW)).toBeNull();
    expect(scheduleIssue(scheduled(new Date(NOW.getTime() + 30 * day + 60_000)), NOW)?.code).toBe('far');
  });
  it('quiet hours bind all and department sends, not individuals', () => {
    const night = bkk('22:00');
    expect(scheduleIssue(scheduled(night), NOW)?.code).toBe('quiet');
    expect(scheduleIssue(scheduled(night, { audienceType: 'all_devices' }), NOW)?.code).toBe('quiet');
    expect(scheduleIssue(scheduled(night, { audienceType: 'individuals' }), NOW)).toBeNull();
    expect(scheduleIssue(scheduled(bkk('09:00')), NOW)).toBeNull();
  });
  it('the message uses the SPEC words with the numbers filled in', () => {
    expect(scheduleIssue(scheduled(bkk('22:00')), NOW)?.message).toContain('21:00');
    expect(scheduleIssue(scheduled(bkk('22:00')), NOW)?.message).toContain('07:00');
    expect(scheduleIssue(scheduled(new Date(NOW.getTime() + 60_000)), NOW)?.message).toContain('5');
  });
  it('every repeat round is checked and named', () => {
    // 18:00 + 24 h x2 stays in the day; 18:00 + 4 h lands at 22:00 (quiet).
    const repeat = { enabled: true, everyHours: 4, count: 1 };
    const issue = scheduleIssue(scheduled(bkk('18:00'), { repeat }), NOW);
    expect(issue?.code).toBe('quiet');
    expect(issue?.round).toBe(1);
    expect(issue?.message).toContain('2');
    const ok = { enabled: true, everyHours: 24, count: 2 };
    expect(scheduleIssue(scheduled(bkk('09:00'), { repeat: ok }), NOW)).toBeNull();
  });
  it('a repeat that runs past 30 days is refused', () => {
    const first = new Date(NOW.getTime() + 29 * 24 * 3600_000 + 12 * 3600_000);
    const issue = scheduleIssue(
      scheduled(first, { audienceType: 'individuals', repeat: { enabled: true, everyHours: 48, count: 1 } }),
      NOW,
    );
    expect(issue?.code).toBe('far');
    expect(issue?.round).toBe(1);
  });
});

describe('roundTimes', () => {
  it('now is confirmation + 60 s; repeats step by the interval', () => {
    const rounds = roundTimes({ sendMode: 'now', scheduledAt: null, repeat: { enabled: true, everyHours: 24, count: 2 } }, NOW);
    expect(rounds).toHaveLength(3);
    expect(rounds?.[0].getTime()).toBe(NOW.getTime() + 60_000);
    expect(rounds![2].getTime() - rounds![1].getTime()).toBe(24 * 3600_000);
  });
});

describe('formIssue', () => {
  it('a good form passes', () => {
    expect(formIssue(draft(), NOW, true)).toBeNull();
  });
  it('title and body: required, trimmed, capped', () => {
    expect(formIssue(draft({ title: '   ' }), NOW, true)).toBe('title');
    expect(formIssue(draft({ title: 'ก'.repeat(TITLE_MAX + 1) }), NOW, true)).toBe('title');
    expect(formIssue(draft({ title: 'ก'.repeat(TITLE_MAX) }), NOW, true)).toBeNull();
    expect(formIssue(draft({ body: '' }), NOW, true)).toBe('body');
    expect(formIssue(draft({ body: 'ก'.repeat(BODY_MAX + 1) }), NOW, true)).toBe('body');
  });
  it('audience: each type needs its recipients', () => {
    expect(formIssue(draft({ departments: [] }), NOW, true)).toBe('audience_department');
    expect(formIssue(draft({ audienceType: 'individuals', people: [] }), NOW, true)).toBe('audience_individuals');
    const person = { owner: 'u1', name: 'n', dept_name: 'd', hasDevice: true };
    expect(formIssue(draft({ audienceType: 'individuals', people: [person] }), NOW, true)).toBeNull();
    const many = Array.from({ length: INDIVIDUALS_MAX + 1 }, (_, i) => ({ ...person, owner: `u${i}` }));
    expect(formIssue(draft({ audienceType: 'individuals', people: many }), NOW, true)).toBe('audience_too_many');
  });
  it('everyone is blocked only when /me says canSendAll=false', () => {
    const all = draft({ audienceType: 'all_devices' });
    expect(formIssue(all, NOW, false)).toBe('audience_all');
    expect(formIssue(all, NOW, true)).toBeNull();
    expect(formIssue(all, NOW, null)).toBeNull();
  });
  it('a bad schedule disables Next', () => {
    expect(formIssue(draft({ sendMode: 'scheduled' }), NOW, true)).toBe('schedule');
  });
});

describe('links', () => {
  it('offers only allow-listed pages, never the inbox routes', () => {
    expect(BROADCAST_LINK_CHOICES.length).toBeGreaterThan(0);
    expect(isLinkChoice('/meeting')).toBe(true);
    expect(isLinkChoice('/notification')).toBe(false);
    expect(isLinkChoice('https://evil.example')).toBe(false);
    expect(isLinkChoice(null)).toBe(false);
  });
  it('every choice has a label and every label is a choice', () => {
    expect([...BROADCAST_LINK_CHOICES].sort()).toEqual(linkLabelPaths().sort());
    for (const path of BROADCAST_LINK_CHOICES) expect(linkLabel(path)).not.toBe(path);
  });
});

describe('buildCampaignRequest', () => {
  it('department send now', () => {
    expect(buildCampaignRequest(draft({ title: ' t ', body: ' b ' }))).toEqual({
      title: 't',
      body: 'b',
      audience_type: 'department',
      audience: { dept_ids: ['D1'] },
      send_mode: 'now',
    });
  });
  it('everyone has an empty audience; individuals send owners', () => {
    expect(buildCampaignRequest(draft({ audienceType: 'all_devices' })).audience).toEqual({});
    const person = { owner: 'u1', name: 'n', dept_name: 'd', hasDevice: false };
    expect(buildCampaignRequest(draft({ audienceType: 'individuals', people: [person] })).audience).toEqual({
      owners: ['u1'],
    });
  });
  it('scheduled carries an ISO time, a valid link and the repeat block', () => {
    const when = bkk('09:00');
    const req = buildCampaignRequest(
      draft({
        sendMode: 'scheduled',
        scheduledAt: when,
        link: '/meeting',
        repeat: { enabled: true, everyHours: 24, count: 2 },
      }),
    );
    expect(req.scheduled_at).toBe(when.toISOString());
    expect(req.link).toBe('/meeting');
    expect(req.repeat).toEqual({ mode: 'interval', every_hours: 24, count: 2 });
  });
  it('drops a link that is not allow-listed and a time on a send-now', () => {
    const req = buildCampaignRequest(draft({ link: 'https://x.test', scheduledAt: bkk('09:00') }));
    expect(req.link).toBeUndefined();
    expect(req.scheduled_at).toBeUndefined();
  });
});

describe('draftFromPrefill (ticket 012)', () => {
  it('copies text, link and audience, never a time', () => {
    const d = draftFromPrefill({ title: 'T', body: 'B', link: '/meeting', audience_type: 'department', dept_ids: 'D1,D2,D1' });
    expect(d.title).toBe('T');
    expect(d.link).toBe('/meeting');
    expect(d.departments.map((x) => x.dept_id)).toEqual(['D1', 'D2']);
    expect(d.sendMode).toBe('now');
    expect(d.scheduledAt).toBeNull();
  });
  it('distrusts what it is given', () => {
    const d = draftFromPrefill({
      title: 'ก'.repeat(500),
      link: 'https://evil.example',
      audience_type: 'nonsense',
      owners: "ok1,bad id,';drop",
    });
    expect(textLength(d.title)).toBe(TITLE_MAX);
    expect(d.link).toBeNull();
    expect(d.audienceType).toBe('department');
    expect(d.people.map((p) => p.owner)).toEqual(['ok1']);
  });
});

describe('prefill ids and held draft (ticket 010 review)', () => {
  it('department ids are held to 20 characters, owners to 50', () => {
    const long20 = 'D'.repeat(20);
    const long21 = 'D'.repeat(21);
    const d = draftFromPrefill({ dept_ids: `${long20},${long21},ok`, owners: `${long21},${'o'.repeat(51)}` });
    expect(d.departments.map((x) => x.dept_id)).toEqual([long20, 'ok']);
    expect(d.people.map((p) => p.owner)).toEqual([long21]);
  });
  it('hasPrefill also sees dept_ids and owners', () => {
    expect(hasPrefill({})).toBe(false);
    expect(hasPrefill({ dept_ids: 'D1' })).toBe(true);
    expect(hasPrefill({ owners: 'u1' })).toBe(true);
  });
  it('a sent draft is cleared, and a past scheduled time is not restored', () => {
    const now = new Date('2026-12-21T10:00:00Z');
    setHeldDraft({ ...blankDraft(), sendMode: 'scheduled', scheduledAt: new Date('2026-12-21T09:00:00Z') });
    expect(restoreHeldDraft(now)?.scheduledAt).toBeNull();
    const future = new Date('2026-12-21T12:00:00Z');
    setHeldDraft({ ...blankDraft(), sendMode: 'scheduled', scheduledAt: future });
    expect(restoreHeldDraft(now)?.scheduledAt).toEqual(future);
    clearHeldDraft();
    expect(getHeldDraft()).toBeNull();
    expect(restoreHeldDraft(now)).toBeNull();
  });
});

describe('compose draft leave guard', () => {
  afterEach(() => clearHeldDraft());

  it('drops the held draft when compose is left without going to review', () => {
    setHeldDraft(blankDraft());
    const guard = createDraftLeaveGuard();
    expect(guard.leave()).toBe(true);
    expect(getHeldDraft()).toBeNull();
  });

  it('keeps the held draft while review is on top of compose', () => {
    setHeldDraft(blankDraft());
    const guard = createDraftLeaveGuard();
    guard.forward();
    expect(guard.leave()).toBe(false);
    expect(getHeldDraft()).not.toBeNull();
  });

  it('review -> back to compose cancels the hand-off, so a later back clears it', () => {
    setHeldDraft(blankDraft());
    const guard = createDraftLeaveGuard();
    guard.forward();
    guard.returned();
    expect(guard.leave()).toBe(true);
    expect(getHeldDraft()).toBeNull();
  });
});
