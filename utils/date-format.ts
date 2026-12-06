import moment from 'moment';
import 'moment/locale/th';

import { displayYear, isThai, timeSuffix } from '@/i18n/locale';
import { getLanguage } from '@/i18n/language';

// The moment locale is global and owned by LanguageProvider (it follows the language
// the person picked), so nothing here pins it - `import 'moment/locale/th'` only
// registers the Thai month and day names.

const PARSE_FORMATS = [
  moment.ISO_8601,
  'YYYY-MM-DD HH:mm:ss',
  'YYYY-MM-DD HH:mm',
  'YYYY-MM-DD',
  'DD/MM/YYYY HH:mm:ss',
  'DD/MM/YYYY HH:mm',
  'DD/MM/YYYY',
  'DD-MM-YYYY HH:mm:ss',
  'DD-MM-YYYY HH:mm',
  'DD-MM-YYYY',
];

export function parseDateTime(value: string) {
  const trimmedValue = value.trim();

  if (!trimmedValue) {
    return null;
  }

  // Phoenix API returns Buddhist Era years (e.g. 2569 = CE 2026). Convert to CE
  // before parsing, wherever the year sits: first (2569-09-22) or after the day
  // and month (22/09/2569). Missing the second form printed the year as 3112.
  const toCe = (y: string) => {
    const n = parseInt(y, 10);
    return n > 2400 ? String(n - 543) : y;
  };
  const normalized = trimmedValue
    .replace(/^(\d{4})/, (_, y) => toCe(y))
    .replace(/^(\d{1,2}[/-]\d{1,2}[/-])(\d{4})/, (_, dayMonth, y) => dayMonth + toCe(y));

  const parsedDate = moment(normalized, PARSE_FORMATS, true);
  return parsedDate.isValid() ? parsedDate : null;
}

/** The year as the current language prints it: Buddhist Era in Thai, Gregorian in English. */
function beYear(m: moment.Moment) {
  return displayYear(m.year());
}

/**
 * Label for a bare year: Buddhist Era in Thai, Gregorian in English. Values already
 * past 2400 are treated as B.E. whichever way they arrive — some endpoints hand back
 * the Thai year while others echo the C.E. one we sent them, and the two ranges
 * cannot overlap for any year we display.
 */
export function toDisplayYear(value: string | number): string {
  const n = typeof value === 'number' ? value : parseInt(String(value).trim(), 10);
  if (!Number.isFinite(n)) return String(value ?? '');
  const gregorian = n > 2400 ? n - 543 : n;
  return String(displayYear(gregorian));
}

function dateStr(m: moment.Moment) {
  return `${m.format('DD MMMM')} ${beYear(m)}`;
}

function dateTimeStr(m: moment.Moment) {
  return `${m.format('DD MMMM')} ${beYear(m)} - ${m.format('HH:mm')}`;
}

export function formatDateTime(value: string) {
  const m = parseDateTime(value);
  if (!m) return value;
  return dateTimeStr(m);
}

/** Date with the time when the value carries one ('YYYY-MM-DD HH:mm:ss'), else the date alone. */
export function formatDateWithOptionalTime(value: string) {
  if (!value.trim()) return '';
  return /\d{1,2}:\d{2}/.test(value) ? formatDateTime(value) : formatFullDate(value);
}

export function formatNewsDate(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return value;

  // News feeds (RSS) send RFC-2822 dates carrying a timezone, e.g.
  // "Tue, 27 Jun 2023 10:45:00 GMT". parseDateTime's strict formats reject
  // those, so parse the absolute instant here and re-express it in Thai time
  // (UTC+7) — that drops the "GMT" label and shows the local Thai clock.
  let m = parseDateTime(trimmed);
  if (!m) {
    const rfc = moment(trimmed, moment.RFC_2822, true);
    const parsed = rfc.isValid() ? rfc : moment(new Date(trimmed));
    if (!parsed.isValid()) return value;
    m = parsed.utcOffset(420); // Asia/Bangkok (no DST)
  }

  const hasTime = /\d{1,2}:\d{2}/.test(trimmed);
  const base = m.locale('en').format('D MMM YYYY');
  return hasTime ? `${base} - ${m.format('HH:mm')}` : base;
}

// News datetime in the app language, e.g. "27 มีนาคม 2569 - 11:20 น." or
// "27 March 2026 - 11:20" — same RFC-2822/timezone handling as formatNewsDate.
export function formatNewsDateTime(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return value;

  let m = parseDateTime(trimmed);
  if (!m) {
    const rfc = moment(trimmed, moment.RFC_2822, true);
    const parsed = rfc.isValid() ? rfc : moment(new Date(trimmed));
    if (!parsed.isValid()) return value;
    m = parsed.utcOffset(420); // Asia/Bangkok (no DST)
  }

  m.locale(getLanguage());
  const hasTime = /\d{1,2}:\d{2}/.test(trimmed);
  const base = `${m.format('D MMMM')} ${beYear(m)}`;
  return hasTime ? `${base} - ${m.format('HH:mm')}${timeSuffix()}` : base;
}

export function formatDateOnly(value: string) {
  const m = parseDateTime(value);
  if (!m) return value.split(/[T ]/)[0] || value;
  return dateStr(m);
}

export function formatFullDate(value: string) {
  const m = parseDateTime(value);
  if (!m) return value.split(/[T ]/)[0] || value;
  return dateStr(m);
}

/** The weekday on its own, in the app language — 'จันทร์', 'Monday'. */
export function formatWeekday(value: string) {
  const m = parseDateTime(value);
  return m ? m.format('dddd') : '';
}

/** '24 มิ.ย. 69' / '24 Jun 26' — for lists of many dates, where the full form is too long. */
export function formatShortDate(value: string) {
  const m = parseDateTime(value);
  if (!m) return value.split(/[T ]/)[0] || value;
  return `${m.format('D MMM')} ${String(beYear(m)).slice(-2)}`;
}

export function formatDateRange(startDate: string, endDate: string) {
  if (!startDate && !endDate) return '';
  if (!startDate || !endDate) return formatDateOnly(startDate || endDate);

  const s = parseDateTime(startDate);
  const e = parseDateTime(endDate);

  if (!s || !e) {
    const fs = formatDateOnly(startDate);
    const fe = formatDateOnly(endDate);
    return fs === fe ? fs : `${fs} - ${fe}`;
  }

  if (s.isSame(e, 'day')) {
    return dateStr(s);
  }

  if (s.isSame(e, 'month')) {
    return `${s.format('DD')} - ${e.format('DD')} ${e.format('MMMM')} ${beYear(e)}`;
  }

  if (s.isSame(e, 'year')) {
    return `${s.format('DD MMMM')} - ${e.format('DD MMMM')} ${beYear(e)}`;
  }

  return `${dateStr(s)} - ${dateStr(e)}`;
}

export function formatDateAndTime(dateValue: string, timeValue: string) {
  const value = [dateValue, timeValue].filter(Boolean).join(' ');
  return value ? formatDateTime(value) : '';
}

export function formatMeetingDetailDate(value: string): string {
  const m = parseDateTime(value);
  if (!m) return value;
  const hasTime = /\d{1,2}:\d{2}/.test(value.trim());
  const dayName = m.format('dddd');
  const datePart = isThai()
    ? `${dayName.startsWith('วัน') ? dayName : `วัน${dayName}`}ที่ ${m.format('D MMMM')} พ.ศ. ${beYear(m)}`
    : `${dayName}, ${m.format('D MMMM')} ${beYear(m)}`;
  const timePart = hasTime ? ` • ${m.format('HH:mm')}${timeSuffix()}` : '';
  return `${datePart}${timePart}`;
}

// Whole days between the given date and today, both taken at start of day.
// Positive means the date is in the past. Null when the value can't be parsed.
export function daysSince(value: string) {
  const m = parseDateTime(value);
  if (!m) return null;
  return moment().startOf('day').diff(m.startOf('day'), 'days');
}

export function formatTimeOnly(value: string): string {
  if (!value || !/\d{1,2}:\d{2}/.test(value)) return '';
  const m = parseDateTime(value);
  if (m) return m.format('HH:mm');
  const match = value.match(/(\d{1,2}:\d{2})/);
  return match ? match[1].padStart(5, '0') : '';
}
