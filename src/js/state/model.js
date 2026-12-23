/**
 * The derived model: every number the screen shows, computed in one place
 * from `data` and `ui`. Views read from `model` and redraw only what they
 * depend on.
 *
 * (Lume's computed().value is not tracked by effects, so derived values
 * live in a reactive store written by one effect instead.)
 */
/** @import { Day, MonthStat, PeriodStat } from "../domain/types.js" */
/** @import { Breakdown, Period } from "../domain/stats.js" */
import { batch, effect, state } from "lume-js";
import { addDays, groupKey } from "../domain/dates.js";
import { isOpen, isVerified, needsVerification } from "../domain/days.js";
import { isStaleShift, usualTimes } from "../domain/shift.js";
import {
  monthlyStats,
  neededAverage,
  periodIncludes,
  periodKeyOf,
  periodStats,
  weekdayBreakdown,
  workdaysLeftDates,
} from "../domain/stats.js";
import { timesheetCoverage } from "../domain/verification.js";
import { data, ui } from "./store.js";

/**
 * @typedef {object} Model
 * @property {MonthStat[]} stats            Oldest first.
 * @property {string[]} monthKeys           Newest first; always includes the current month.
 * @property {string} currentKey            Month containing today (Home).
 * @property {MonthStat | null} currentStat
 * @property {number} autoLeft              Workdays left this month (auto).
 * @property {string[]} autoLeftDates       ...and which dates those are.
 * @property {number} left                  ...or the manual override.
 * @property {number | null} needed         Average needed on each remaining day.
 * @property {Period} period               History's span.
 * @property {string} periodKey             The selected week (its Monday), month or year.
 * @property {string} currentPeriodKey      ...the one holding today.
 * @property {string} firstPeriodKey        ...the one holding the first logged day.
 * @property {string[]} yearKeys            Years with days, newest first; always includes this year.
 * @property {MonthStat[]} historyStats     Monthly stats for History's charts: all days, or verified only.
 * @property {PeriodStat | null} selStat    The selected period, in the History view.
 * @property {PeriodStat | null} selStatOther  ...the same period in the other view, for comparison.
 * @property {Breakdown | null} breakdown   Day types over the selected period's weekdays.
 * @property {string} coverage              Last date the latest timesheet covers.
 * @property {Day[]} toVerify               Oldest first.
 * @property {number} laterUnverified       Unverified days after the coverage date.
 * @property {string[]} missing             Weekdays with nothing logged, this month and last, up to yesterday. Newest first.
 * @property {Day | null} todayDay
 * @property {Day | null} openDay
 * @property {Day | null} todayHoliday     Today, when it's a company holiday.
 * @property {{ start: string, end: string } | null} usual  Typical clock-in/out.
 * @property {boolean} staleShift          An open shift looks like a forgotten clock-out.
 */

/** @type {Model} */
const initialModel = {
  stats: [],
  monthKeys: [],
  currentKey: "",
  currentStat: null,
  autoLeft: 0,
  autoLeftDates: [],
  left: 0,
  needed: null,
  period: "month",
  periodKey: "",
  currentPeriodKey: "",
  firstPeriodKey: "",
  yearKeys: [],
  historyStats: [],
  breakdown: null,
  selStat: null,
  selStatOther: null,
  coverage: "",
  toVerify: [],
  laterUnverified: 0,
  missing: [],
  todayDay: null,
  openDay: null,
  todayHoliday: null,
  usual: null,
  staleShift: false,
};

export const model = state(initialModel);

effect(() => {
  const { days, settings, loaded } = data;
  const { today, period, periodSel, verifiedOnly } = ui;

  if (!loaded) return;

  const coverage = timesheetCoverage(today, settings.releaseDay);

  const stats = monthlyStats(days, settings, today);

  // History's "Verified only" view mirrors the official dashboard: verified
  // days (WFH and full days off count as verified) up to the date the latest
  // timesheet covers, with presence counted only up to that date.
  const verifiedDays = days.filter((d) => d.date <= coverage && isVerified(d));
  const verifiedStats = monthlyStats(verifiedDays, settings, coverage);

  const historyStats = verifiedOnly ? verifiedStats : stats;
  const currentKey = groupKey(today, settings.grouping);
  const currentStat = stats.find((s) => s.key === currentKey) ?? null;
  const monthKeys = [...new Set([...stats.map((s) => s.key), currentKey])].sort().reverse();

  // History: one selected week, month or year drives the summary and the day list.
  const { grouping } = settings;
  const currentPeriodKey = periodKeyOf(period, today, grouping);
  const periodKey = periodSel ?? currentPeriodKey;
  const inPeriod = periodIncludes(period, periodKey, grouping);
  const allStat = periodStats(days, settings, today, inPeriod);
  const verifiedStat = periodStats(verifiedDays, settings, coverage, inPeriod);
  const firstDay = days.at(-1)?.date ?? today;
  const yearKeys = [...new Set([...stats.map((s) => s.key.slice(0, 4)), currentKey.slice(0, 4)])].sort().reverse();
  const autoLeftDates = workdaysLeftDates(currentKey, days, settings, today);
  const autoLeft = autoLeftDates.length;
  const override = settings.workdaysOverride;
  const left = override?.key === currentKey ? override.value : autoLeft;
  const unverified = days.filter((d) => d.date <= today && needsVerification(d));
  const todayDay = days.find((d) => d.date === today) ?? null;
  const toVerify = unverified.filter((d) => d.date <= coverage).reverse();

  // Gaps to fill in: this month and last, so old history doesn't nag.
  const [y, mo] = currentKey.split("-").map(Number);
  const prevKey = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;

  const recent = (/** @type {string} */ date) => {
    const key = groupKey(date, settings.grouping);

    return key === currentKey || key === prevKey;
  };

  const missing = weekdayBreakdown(days, settings, addDays(today, -1), recent).missing.reverse();

  batch(() => {
    Object.assign(model, {
      stats,
      monthKeys,
      currentKey,
      currentStat,
      autoLeft,
      autoLeftDates,
      left,
      needed: neededAverage(currentStat, left, settings.target),
      period,
      periodKey,
      currentPeriodKey,
      firstPeriodKey: periodKeyOf(period, firstDay, grouping),
      yearKeys,
      historyStats,
      selStat: verifiedOnly ? verifiedStat : allStat,
      selStatOther: verifiedOnly ? allStat : verifiedStat,
      breakdown: weekdayBreakdown(days, settings, verifiedOnly ? coverage : today, inPeriod),
      coverage,
      toVerify,
      laterUnverified: unverified.length - toVerify.length,
      missing,
      todayDay,
      openDay: days.find(isOpen) ?? null,
      todayHoliday: todayDay?.status === "holiday" ? todayDay : null,
      usual: usualTimes(days),
    });
  });
});

// Separate effect: it reads the ticking clock, and writing the same boolean
// back is a no-op, so dependents only re-render when it actually flips.
effect(() => {
  const now = new Date(ui.nowMs);

  model.staleShift = isStaleShift(model.openDay, ui.today, now.getHours() * 60 + now.getMinutes());
});
