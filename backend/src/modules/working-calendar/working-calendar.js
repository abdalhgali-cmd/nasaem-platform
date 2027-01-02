// The agency's working calendar: which days count towards a processing
// target ("72 ساعة عمل") and which days an appointment may be booked on.
// Pure rules; the administrator's settings are in working-calendar.settings.js.
//
// How working hours are counted: every working day counts as 24 hours, and a
// weekly or official holiday counts as none — the clock stops at 00:00
// (Khartoum) of the holiday and resumes at 00:00 of the next working day. So
// 72 working hours are three working days. This is a target, never a promise.
import { KHARTOUM_TIME_ZONE, parseDateOnly, todayInKhartoum } from "../egypt-clearance/egypt-approval-rules.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Africa/Khartoum is UTC+2 all year.
const OFFSET = 2 * HOUR;
// A calendar with (almost) no working day must not loop forever.
const MAX_DAYS = 1100;

export const DEFAULT_CALENDAR = Object.freeze({
  timeZone: KHARTOUM_TIME_ZONE,
  // 0 = Sunday … 6 = Saturday. Friday and Saturday (owner brief 2026-12-22).
  weeklyHolidays: [5, 6],
  // [{ date: "YYYY-MM-DD", name }]
  holidays: [],
});

const dayStart = (dateString) => Date.parse(`${dateString}T00:00:00Z`) - OFFSET;
const dateOf = (ms) => new Date(ms + OFFSET).toISOString().slice(0, 10);

export function addDays(dateString, days) {
  return new Date(Date.parse(`${dateString}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

export function holidayOn(dateString, calendar = DEFAULT_CALENDAR) {
  const parsed = parseDateOnly(dateString);
  if (!parsed) return null;
  const official = (calendar.holidays || []).find((h) => h.date === dateString);
  if (official) return { type: "OFFICIAL", name: official.name || "عطلة رسمية" };
  if ((calendar.weeklyHolidays || []).includes(parsed.utc.getUTCDay())) return { type: "WEEKLY", name: "عطلة أسبوعية" };
  return null;
}

export const isWorkingDay = (dateString, calendar = DEFAULT_CALENDAR) => Boolean(parseDateOnly(dateString)) && !holidayOn(dateString, calendar);

/** The first working day on or after `dateString`; null when there is none. */
export function nextWorkingDay(dateString, calendar = DEFAULT_CALENDAR) {
  let date = dateString;
  for (let i = 0; i < MAX_DAYS; i += 1) {
    if (isWorkingDay(date, calendar)) return date;
    date = addDays(date, 1);
  }
  return null;
}

/** When `hours` working hours after `start` are over. */
export function addWorkingHours(start, hours, calendar = DEFAULT_CALENDAR) {
  let at = new Date(start).getTime();
  let left = hours * HOUR;
  if (!Number.isFinite(at) || !Number.isFinite(left) || left < 0) return null;
  for (let i = 0; i < MAX_DAYS; i += 1) {
    const date = dateOf(at);
    const end = dayStart(date) + DAY;
    if (isWorkingDay(date, calendar)) {
      if (left <= end - at) return new Date(at + left);
      left -= end - at;
    }
    at = end;
  }
  return null;
}

/** Working hours between two moments (0 when `to` is not after `from`). */
export function workingHoursBetween(from, to, calendar = DEFAULT_CALENDAR) {
  let at = new Date(from).getTime();
  const until = new Date(to).getTime();
  if (!(until > at)) return 0;
  let total = 0;
  for (let i = 0; i < MAX_DAYS && at < until; i += 1) {
    const date = dateOf(at);
    const end = Math.min(dayStart(date) + DAY, until);
    if (isWorkingDay(date, calendar)) total += end - at;
    at = end;
  }
  return total / HOUR;
}

/**
 * Where a target stands: ON_TIME, DUE_SOON (the last quarter of it, at most a
 * working day) or OVERDUE. Shown to staff as a warning.
 */
export function targetState({ startedAt, dueAt, now = new Date(), calendar = DEFAULT_CALENDAR }) {
  if (!dueAt) return null;
  const left = workingHoursBetween(now, dueAt, calendar);
  if (new Date(now) >= new Date(dueAt)) return { state: "OVERDUE", hoursLeft: 0 };
  const total = startedAt ? workingHoursBetween(startedAt, dueAt, calendar) : 24;
  return { state: left <= Math.min(24, total / 4) ? "DUE_SOON" : "ON_TIME", hoursLeft: Math.round(left * 10) / 10 };
}

/**
 * Appointment dates to offer: the preferred weekdays first (e.g. Sunday and
 * Monday), then any other working day, within the next `days` days.
 */
export function suggestWorkingDates({ from = todayInKhartoum(), preferredWeekdays = [], count = 4, days = 28 } = {}, calendar = DEFAULT_CALENDAR) {
  const working = Array.from({ length: days }, (_, i) => addDays(from, i)).filter((date) => isWorkingDay(date, calendar));
  const preferred = working.filter((date) => preferredWeekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()));
  return [...preferred, ...working.filter((date) => !preferred.includes(date))].slice(0, count);
}
