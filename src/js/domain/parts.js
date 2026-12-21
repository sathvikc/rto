/**
 * A day as parts: the time in the office, and hours by kind (WFH, PTO,
 * Sick, PCO), or a whole-day Holiday. The form adds, edits and removes
 * one part at a time; the day keeps one record.
 */
/** @import { Day, DayStatus, Entry, HoursKind } from "./types.js" */
import { EMPTY_ENTRY, HOURS_KINDS, hoursBy, kindOf } from "./days.js";

/**
 * @typedef {object} DayPart
 * @property {DayStatus} status   "office" for the time worked.
 * @property {string | null} [start]
 * @property {string | null} [end]
 * @property {number | null} [hours]  Office hours without times, or the kind's hours.
 * @property {boolean} [rest]     Hours left blank: the rest of a full day.
 */

/** @type {Readonly<Record<HoursKind, DayStatus>>} */
const STATUS_OF = { wfh: "wfh", pto: "ooo", sick: "sick", pco: "pco" };

/** @param {DayStatus} status */
export const isWholeDay = (status) => status === "holiday";

/** @param {Entry | null | undefined} e */
const hasWork = (e) => !!e && (!!e.start || !!e.end || e.hours !== null);

/**
 * The entry a day's work comes from: your own, else the timesheet's (an imported day).
 * @param {Day} day
 */
const workEntry = (day) => (hasWork(day.recorded) ? day.recorded : hasWork(day.actual) ? day.actual : null);

/**
 * The kind whose hours are blank and fill the rest of the day, if any.
 * @param {Day} day
 * @returns {HoursKind | null}
 */
function restKind(day) {
  const kind = kindOf(day.status);

  return kind && hoursBy(day.recorded ?? day.actual)[kind] === null ? kind : null;
}

/**
 * The parts of a day, work first.
 * @param {Day | null} day
 * @returns {DayPart[]}
 */
export function dayParts(day) {
  if (!day) return [];
  if (isWholeDay(day.status)) return [{ status: day.status }];

  /** @type {DayPart[]} */
  const parts = [];
  const work = workEntry(day);

  if (work) parts.push({ status: "office", start: work.start, end: work.end, hours: work.start ? null : work.hours });

  const hours = hoursBy(day.recorded ?? day.actual);
  const rest = restKind(day);

  for (const kind of HOURS_KINDS) {
    if (hours[kind] !== null || kind === rest) parts.push({ status: STATUS_OF[kind], hours: hours[kind], rest: kind === rest });
  }

  return parts;
}

/**
 * The day type that follows from its parts: a blank (rest of day) kind,
 * else Office when there's office time, else the largest kind of hours.
 * @param {Entry | null} recorded
 * @param {Entry | null} actual
 * @param {HoursKind | null} rest
 * @returns {DayStatus}
 */
function statusFor(recorded, actual, rest) {
  if (rest) return STATUS_OF[rest];
  if (hasWork(recorded) || hasWork(actual)) return "office";

  const off = hoursBy(recorded);
  const largest = HOURS_KINDS.filter((k) => (off[k] ?? 0) > 0).sort((a, b) => (off[b] ?? 0) - (off[a] ?? 0))[0];

  return largest ? STATUS_OF[largest] : "office";
}

/** @param {Entry} e */
const isEmpty = (e) => !hasWork(e) && HOURS_KINDS.every((k) => (e[k] ?? null) === null);

/**
 * Set one part of a day, keeping the others. A Holiday replaces everything;
 * any other part replaces a Holiday.
 * @param {Day | null} day  null = a new day
 * @param {string} date
 * @param {DayPart} part     For WFH and hours off, `hours: null` means the rest of the day.
 * @returns {{ day: Day } | { error: string }}
 */
export function withPart(day, date, part) {
  const base = day && !isWholeDay(day.status) ? day : null;
  const note = day?.status === "holiday" ? null : (day?.note ?? null);

  if (isWholeDay(part.status)) return { day: { date, status: part.status, recorded: null, actual: null, note } };

  /** @type {Entry} */
  let recorded = { ...EMPTY_ENTRY, ...(base?.recorded ?? {}) };
  let rest = base ? restKind(base) : null;

  if (part.status === "office") {
    recorded = { ...recorded, start: part.start ?? null, end: part.end ?? null, hours: part.start ? null : (part.hours ?? null) };
  } else {
    const kind = /** @type {HoursKind} */ (kindOf(part.status));
    const hours = part.hours ?? null;

    if (hours === null && rest && rest !== kind) {
      return { error: `${statusName(rest)} already fills the rest of the day. Enter the ${statusName(kind)} hours.` };
    }

    recorded = { ...recorded, [kind]: hours };
    rest = hours === null ? kind : rest === kind ? null : rest;
  }

  const actual = base?.actual ?? null;

  return { day: { date, status: statusFor(recorded, actual, rest), recorded, actual, note } };
}

/**
 * Remove one part. null when nothing is left (the day can be deleted).
 * @param {Day} day
 * @param {DayStatus} status
 * @returns {Day | null}
 */
export function withoutPart(day, status) {
  if (isWholeDay(day.status)) return null;

  /** @type {Entry} */
  let recorded = { ...EMPTY_ENTRY, ...(day.recorded ?? {}) };
  let actual = day.actual;
  let rest = restKind(day);

  if (status === "office") {
    recorded = { ...recorded, start: null, end: null, hours: null };
    actual = null; // The timesheet confirmed the work that's gone.
  } else {
    const kind = /** @type {HoursKind} */ (kindOf(status));

    recorded = { ...recorded, [kind]: null };

    if (rest === kind) rest = null;
  }

  if (isEmpty(recorded) && !hasWork(actual) && !rest) return null;

  return { ...day, status: statusFor(recorded, actual, rest), recorded: isEmpty(recorded) ? null : recorded, actual };
}

/** @param {HoursKind} kind */
const statusName = (kind) => (kind === "wfh" ? "WFH" : kind === "pto" ? "PTO" : kind === "sick" ? "Sick" : "PCO");
