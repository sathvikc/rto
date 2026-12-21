/** @import { Day, DayStatus, Entry, HoursOff, OffKind, Resolved, Settings } from "./types.js" */
import { LEAVE_STATUSES } from "./constants.js";
import { roundTime } from "./rounding.js";
import { isTime, spanHours } from "./time.js";

/** The timesheet shows hours to one decimal (7.75 as 7.8). */
const DISPLAY_ROUNDING = 0.051;

/**
 * Timesheet hours. With both times, the span between them is exact, and a
 * stored figure that's only the one-decimal display of it (7.8 for 7.75)
 * yields to it, as the dashboard averages exact hours. A figure further off
 * is kept as entered.
 * @param {Entry} a
 * @returns {number | null}
 */
export function timesheetHours(a) {
  const span = spanHours(a.start, a.end);

  if (span === null) return a.hours;
  if (a.hours === null || Math.abs(a.hours - span) <= DISPLAY_ROUNDING) return span;

  return a.hours;
}

/**
 * Some of the day was worked: an Office day, or a PTO / Sick / PCO day with
 * clock times or hours (a partial day off). Such days are checked against
 * the timesheet like any office day.
 * @param {Day} day
 */
export function isWorkDay(day) {
  if (day.status === "office") return true;
  if (!LEAVE_STATUSES.includes(day.status)) return false;

  /** @param {Entry | null} e */
  const worked = (e) => !!e && (isTime(e.start) || e.hours !== null);

  return worked(day.recorded) || worked(day.actual);
}

/** @type {Readonly<Entry>} */
export const EMPTY_ENTRY = Object.freeze({ start: null, end: null, hours: null, pto: null, sick: null, pco: null });

/** @type {readonly OffKind[]} */
export const OFF_KINDS = Object.freeze(["pto", "sick", "pco"]);

/**
 * The kind of hours off a day type stands for: PTO, Sick or PCO. null for the rest.
 * @param {DayStatus} status
 * @returns {OffKind | null}
 */
export const offKindOf = (status) => (status === "ooo" ? "pto" : status === "sick" ? "sick" : status === "pco" ? "pco" : null);

/**
 * An entry's hours off, by kind, as entered.
 * @param {Entry | null | undefined} e
 * @returns {HoursOff}
 */
export const hoursOff = (e) => ({ pto: e?.pto ?? null, sick: e?.sick ?? null, pco: e?.pco ?? null });

/**
 * Sum of hours off; null when none is entered.
 * @param {HoursOff} leave
 */
export function totalOff(leave) {
  const values = OFF_KINDS.map((k) => leave[k]).filter((v) => v !== null);

  return values.length ? values.reduce((a, b) => a + b, 0) : null;
}

/**
 * What the timesheet should show for your entry under the rounding rules.
 * @param {Entry | null} entry
 * @param {Settings} settings
 * @returns {Entry | null}
 */
export function predictEntry(entry, settings) {
  if (!entry) return null;

  if (isTime(entry.start) && isTime(entry.end)) {
    const start = roundTime(entry.start, settings.roundIn);
    const end = roundTime(entry.end, settings.roundOut);

    return { ...entry, start, end, hours: spanHours(start, end) };
  }

  return { ...entry };
}

/**
 * Clocked in with no clock-out yet.
 * @param {Day} day
 */
export function isOpen(day) {
  const r = day.recorded;

  return !!r && isTime(r.start) && !r.end && r.hours === null;
}

/**
 * Numbers a day contributes. The timesheet (actual) wins when present;
 * otherwise your entry with the rounding rules applied.
 * @param {Day} day
 * @param {Settings} settings
 * @returns {Resolved}
 */
export function resolveDay(day, settings) {
  const verified = isVerified(day);

  /** @type {Entry} */
  let entry;

  if (day.actual) {
    const a = day.actual;

    entry = { ...a, hours: timesheetHours(a) };
  } else {
    entry = predictEntry(day.recorded, settings) ?? EMPTY_ENTRY;
  }

  const open = !verified && isOpen(day);
  const work = open ? null : entry.hours;
  // Hours off are yours to enter; the timesheet confirms the work. A day that
  // only has timesheet numbers (imported) takes them from there.
  const leave = hoursOff(day.recorded ?? day.actual);
  const kind = offKindOf(day.status);

  // A PTO / Sick / PCO day with its hours left blank is off for the rest of a
  // full (target) day: 8h on a day off, 4h after 4h worked. Not while the
  // clock is running: the rest isn't known yet.
  if (kind && leave[kind] === null && !open) {
    const others = OFF_KINDS.reduce((sum, k) => sum + (k === kind ? 0 : (leave[k] ?? 0)), 0);

    leave[kind] = Math.max(0, settings.target - (work ?? 0) - others);
  }

  const off = totalOff(leave);
  const total = work === null && off === null ? null : (work ?? 0) + (off ?? 0);

  return { verified, open, entry, work, leave, off, total };
}

/**
 * Average hours count non-WFH days with work hours (work + PTO, like the
 * timesheet's "hours with PTO"). PTO-only, WFH, Holiday and blank days are left out.
 * @param {Day} day
 * @param {Resolved} r
 */
export const countsInAverage = (day, r) => day.status !== "wfh" && day.status !== "holiday" && r.work !== null;

/**
 * Matches the official dashboard: WFH = 0. PTO, PCO and Holiday = 1. Sick = 1
 * with sick hours: blank means a full day, and only an explicit 0 makes it
 * absent (no timesheet row). Office = 1 when the day has hours, hours off
 * or an open punch, else 0.
 * @param {Day} day
 * @param {Resolved} r
 * @returns {0 | 1}
 */
export function presenceOf(day, r) {
  if (day.status === "wfh") return 0;
  if (day.status === "ooo" || day.status === "pco" || day.status === "holiday") return 1;

  return r.work !== null || (r.off ?? 0) > 0 || r.open ? 1 : 0;
}

/**
 * Confirmed against the timesheet. Days with no work (WFH, full days off,
 * holidays) need no check: they count as verified automatically.
 * @param {Day} day
 */
export const isVerified = (day) => day.actual !== null || !isWorkDay(day);

/**
 * Only days with work can be matched or un-matched against the timesheet.
 * @param {Day} day
 */
export const canToggleMatch = (day) => isWorkDay(day) && !isOpen(day) && (day.recorded !== null || day.actual !== null);

/**
 * A logged office day that has not been confirmed against the timesheet.
 * @param {Day} day
 */
export function needsVerification(day) {
  if (isVerified(day) || isOpen(day)) return false;

  return day.recorded !== null;
}

/**
 * Undo a match: the day goes back to your own entry. A day that only ever
 * had timesheet numbers (e.g. imported) keeps them as its entry.
 * @param {Day} day
 * @returns {Day}
 */
export function unmatchDay(day) {
  if (!day.actual) return day;

  return { ...day, recorded: day.recorded ?? day.actual, actual: null };
}

/**
 * A day after today cannot have been confirmed by a timesheet. Earlier
 * versions allowed it; keep its numbers as a planned entry instead.
 * @param {Day} day
 * @param {string} today
 * @returns {Day}
 */
export const unverifyFuture = (day, today) => (day.date > today ? unmatchDay(day) : day);

/**
 * A record with nothing logged: no times, hours or PTO in either entry.
 * @param {Day} day
 */
export function isBlankDay(day) {
  /** @param {Entry | null} e */
  const empty = (e) => !e || (!e.start && !e.end && e.hours === null && totalOff(hoursOff(e)) === null);

  return day.status === "office" && empty(day.recorded) && empty(day.actual);
}
