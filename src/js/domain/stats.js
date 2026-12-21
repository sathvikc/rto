/** @import { Day, HoursKind, MonthStat, Settings } from "./types.js" */
import { addDays, groupKey, isWeekday, startOfWeekSunday } from "./dates.js";
import { HOURS_KINDS, countsInAverage, isOpen, kindOf, presenceOf, resolveDay } from "./days.js";

/** Longest a tracking month can run past its calendar month's 1st, days. */
const GROUP_SCAN_DAYS = 40;

/**
 * Monthly average and presence, recalculated from the daily records.
 *
 * Presence % = present days / Mon-Fri weekdays of the weeks that have at
 * least one non-holiday record in the month, up to today. Like the
 * official dashboard, a company holiday is an eligible day and counts as
 * present. A weekday with no record inside a logged week counts as
 * absent; a week with no records at all is not counted. Days after today
 * are left out. Only day records are read, so
 * settings can't change a past month's numbers.
 *
 * @param {Day[]} days
 * @param {Settings} settings
 * @param {string} today
 * @returns {MonthStat[]} oldest first
 */
export function monthlyStats(days, settings, today) {
  const currentKey = groupKey(today, settings.grouping);

  /** @type {Map<string, Day[]>} */
  const groups = new Map();

  // Numbers run through today: planned future days don't count yet.
  for (const day of days) {
    if (day.date > today) continue;

    const key = groupKey(day.date, settings.grouping);
    const list = groups.get(key);

    if (list) list.push(day);
    else groups.set(key, [day]);
  }

  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, rows]) => {
      let total = 0;
      let counted = 0;
      let unverified = 0;
      let unverifiedAvg = 0;
      const resolved = new Map(rows.map((day) => [day.date, { day, r: resolveDay(day, settings) }]));

      for (const { day, r } of resolved.values()) {
        const inAverage = countsInAverage(day, r);

        if (inAverage && r.total !== null) {
          total += r.total;
          counted++;
        }

        if (!r.verified && !r.open && day.date <= today && (inAverage || day.status !== "office" || r.off !== null)) {
          unverified++;

          if (inAverage) unverifiedAvg++;
        }
      }

      const b = weekdayBreakdown(rows, settings, today, (date) => groupKey(date, settings.grouping) === key);

      return {
        key,
        total,
        counted,
        avg: counted ? total / counted : null,
        present: b.present,
        denom: b.workdays,
        wfh: b.wfh,
        presencePct: b.workdays ? Math.min(100, Math.round((b.present / b.workdays) * 100)) : null,
        unverified,
        unverifiedAvg,
        partial: key === currentKey,
      };
    });
}

/**
 * @typedef {object} Breakdown
 * @property {number} workdays  Weekdays counted (the presence denominator).
 * @property {number} present
 * @property {number} office    Days with office time (or an open punch), whatever else they had.
 * @property {number} wfh
 * @property {number} ooo
 * @property {number} pco
 * @property {number} sick
 * @property {number} holiday
 * @property {Record<HoursKind, { days: number, hours: number }>} kinds
 *   WFH and hours off by kind, and the days that had any (a PTO day counts as a PTO day even at 0h).
 * @property {string[]} missing Weekdays with nothing logged (no record, or a blank Office day), oldest first.
 */

/**
 * What each weekday was, over the Mon-Fri days of the weeks that have at
 * least one non-holiday record, up to `today`, that pass `inRange`. These
 * are the days presence is counted over: a missing day counts as absent.
 * A week with nothing logged is skipped, like the official dashboard.
 *
 * @param {Day[]} days
 * @param {Settings} settings
 * @param {string} today
 * @param {(date: string) => boolean} [inRange]
 * @returns {Breakdown}
 */
export function weekdayBreakdown(days, settings, today, inRange = () => true) {
  const byDate = new Map(days.map((d) => [d.date, d]));

  const weeks = [
    ...new Set(days.filter((d) => d.date <= today && d.status !== "holiday" && inRange(d.date)).map((d) => startOfWeekSunday(d.date))),
  ].sort();

  /** @type {Breakdown} */
  const b = {
    workdays: 0,
    present: 0,
    office: 0,
    wfh: 0,
    ooo: 0,
    pco: 0,
    sick: 0,
    holiday: 0,
    kinds: { wfh: { days: 0, hours: 0 }, pto: { days: 0, hours: 0 }, sick: { days: 0, hours: 0 }, pco: { days: 0, hours: 0 } },
    missing: [],
  };

  for (const sunday of weeks) {
    for (let i = 1; i <= 5; i++) {
      const date = addDays(sunday, i);

      if (date > today || !inRange(date)) continue;

      b.workdays++;

      const day = byDate.get(date);

      if (!day) {
        b.missing.push(date);
        continue;
      }

      const r = resolveDay(day, settings);
      const present = presenceOf(day, r);

      b.present += present;

      for (const kind of HOURS_KINDS) {
        const hours = r.kinds[kind] ?? 0;

        if (hours > 0 || kindOf(day.status) === kind) {
          b.kinds[kind].days++;
          b.kinds[kind].hours += hours;
        }
      }

      // An office day is any day you went in, whatever else it had.
      if (r.work !== null || r.open) b.office++;

      if (day.status !== "office") b[day.status]++;
      else if (!present) b.missing.push(date);
    }
  }

  return b;
}

/**
 * Office days left in a month that can still move the average: Mon-Fri,
 * from today on, in the month (a tracking month runs into the next
 * calendar month), not already a Holiday/WFH/PTO/Sick day, and not today
 * when today is already logged.
 *
 * @param {string} monthKey
 * @param {Day[]} days
 * @param {Settings} settings
 * @param {string} today
 * @returns {string[]} the dates, in order
 */
export function workdaysLeftDates(monthKey, days, settings, today) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const first = `${monthKey}-01`;
  const last = addDays(first, GROUP_SCAN_DAYS);

  /** @type {string[]} */
  const dates = [];

  for (let date = today > first ? today : first; date <= last; date = addDays(date, 1)) {
    if (groupKey(date, settings.grouping) !== monthKey || !isWeekday(date)) continue;

    const day = byDate.get(date);

    if (day && day.status !== "office") continue;
    if (date === today && day && !isOpen(day) && (day.recorded || day.actual)) continue;

    dates.push(date);
  }

  return dates;
}

/**
 * How many of {@link workdaysLeftDates} there are.
 * @param {string} monthKey
 * @param {Day[]} days
 * @param {Settings} settings
 * @param {string} today
 */
export const workdaysLeft = (monthKey, days, settings, today) => workdaysLeftDates(monthKey, days, settings, today).length;

/**
 * Average needed on each remaining day to finish the month at `target`.
 * @param {Pick<MonthStat, "total" | "counted"> | null} stat
 * @param {number} left
 * @param {number} target
 * @returns {number | null}
 */
export function neededAverage(stat, left, target) {
  if (left <= 0) return null;

  const total = stat?.total ?? 0;
  const counted = stat?.counted ?? 0;

  return Math.max(0, (target * (counted + left) - total) / left);
}

/**
 * Totals across several months (the "by year" chart).
 * @param {MonthStat[]} stats
 */
export function combineStats(stats) {
  const sum = stats.reduce(
    (a, s) => ({
      total: a.total + s.total,
      counted: a.counted + s.counted,
      present: a.present + s.present,
      denom: a.denom + s.denom,
      partial: a.partial || s.partial,
    }),
    { total: 0, counted: 0, present: 0, denom: 0, partial: false },
  );

  return {
    ...sum,
    avg: sum.counted ? sum.total / sum.counted : null,
    presencePct: sum.denom ? Math.min(100, Math.round((sum.present / sum.denom) * 100)) : null,
  };
}
