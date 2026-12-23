import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_SETTINGS } from "../../src/js/domain/constants.js";
import { isVerified } from "../../src/js/domain/days.js";
import {
  combineStats,
  monthlyStats,
  neededAverage,
  periodAnchor,
  periodIncludes,
  periodKeyOf,
  periodStats,
  stepPeriod,
  weekdayBreakdown,
  workdaysLeft,
  workdaysLeftDates,
} from "../../src/js/domain/stats.js";
import { office, plain } from "../helpers.js";

const settings = DEFAULT_SETTINGS;

describe("monthlyStats", () => {
  test("presence counts weekdays in logged weeks; WFH 0, PTO 1, Sick 1 unless 0 sick hours", () => {
    const days = [
      office("2026-11-02", "09:00", "17:00"),
      plain("2026-11-03", "wfh"),
      plain("2026-11-04", "ooo"),
      { ...plain("2026-11-05", "sick"), recorded: { start: null, end: null, hours: null, pto: null, sick: 0 } },
      plain("2026-11-06", "office"),
    ];

    const [st] = monthlyStats(days, settings, "2026-11-06");

    assert.deepEqual([st.denom, st.present, st.presencePct, st.counted, st.wfh], [5, 2, 40, 1, 1]);
  });

  test("runs through today: planned future days are left out", () => {
    const days = [office("2026-11-02", "09:00", "17:00"), office("2026-11-04", "09:00", "11:00"), office("2026-12-07", "09:00", "11:00")];
    const stats = monthlyStats(days, settings, "2026-11-03");

    assert.deepEqual(
      stats.map((s) => [s.key, s.counted, s.avg]),
      [["2026-11", 1, 8]],
    );
  });

  test("Holiday days count as present but stay out of the average", () => {
    const days = [
      ...["2026-11-23", "2026-11-24", "2026-11-25"].map((d) => office(d, "09:00", "17:00")),
      plain("2026-11-26", "holiday"),
      plain("2026-11-27", "holiday"),
    ];

    const [st] = monthlyStats(days, settings, "2026-11-27");

    assert.deepEqual([st.denom, st.present, st.presencePct, st.counted], [5, 5, 100, 3]);
  });

  test("a week with only a holiday logged is not counted", () => {
    const days = [office("2026-11-02", "09:00", "17:00"), plain("2026-11-26", "holiday")];

    const [st] = monthlyStats(days, settings, "2026-11-27");

    assert.deepEqual([st.denom, st.present], [5, 1]);
  });

  test("past months read only day records, so settings can't rewrite them", () => {
    const days = [office("2026-10-05", "09:00", "17:00"), plain("2026-10-06", "holiday")];
    const before = monthlyStats(days, settings, "2026-11-20");
    const after = monthlyStats(days, { ...settings, target: 9, roundOut: { mode: "up" } }, "2026-11-20");

    assert.deepEqual(after, before);
  });

  test("tracking month puts a straddling week in the earlier month", () => {
    const days = [office("2026-12-01", "09:00", "17:00")];

    assert.equal(monthlyStats(days, settings, "2026-12-01")[0].key, "2026-11");
    assert.equal(monthlyStats(days, { ...settings, grouping: "calendar" }, "2026-12-01")[0].key, "2026-12");
  });

  test("only office days count as unverified; WFH/OOO/Sick/Holiday are verified automatically", () => {
    const days = [
      office("2026-11-02", "09:00", "17:00"),
      plain("2026-11-03", "wfh"),
      plain("2026-11-04", "ooo"),
      plain("2026-11-05", "holiday"),
    ];

    const [st] = monthlyStats(days, settings, "2026-11-06");

    assert.deepEqual([st.unverified, st.unverifiedAvg], [1, 1]);
  });
});

describe("workdaysLeft", () => {
  const days = [
    office("2026-11-25", "09:00", "17:00"),
    plain("2026-11-26", "holiday"),
    plain("2026-11-27", "holiday"),
    plain("2026-12-02", "ooo"),
  ];

  test("skips Holiday days, planned leave and a finished today; runs into December for the tracking month", () => {
    // Nov 30, Dec 1, Dec 3, Dec 4
    assert.equal(workdaysLeft("2026-11", days, settings, "2026-11-25"), 4);
  });

  test("lists the dates, including the next month's days of a straddling week", () => {
    const holidaysOnly = days.filter((d) => d.status === "holiday");

    assert.deepEqual(workdaysLeftDates("2026-11", holidaysOnly, settings, "2026-11-20"), [
      "2026-11-20",
      "2026-11-23",
      "2026-11-24",
      "2026-11-25",
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
    ]);
  });

  test("calendar month stops at the month end; past months have none", () => {
    assert.equal(workdaysLeft("2026-11", days, { ...settings, grouping: "calendar" }, "2026-11-25"), 1);
    assert.equal(workdaysLeft("2026-10", days, settings, "2026-11-25"), 0);
  });
});

test("neededAverage", () => {
  assert.equal(neededAverage({ total: 72, counted: 10 }, 5, 8), 9.6);
  assert.equal(neededAverage({ total: 72, counted: 10 }, 0, 8), null);
  assert.equal(neededAverage({ total: 200, counted: 10 }, 5, 8), 0);
});

test("combineStats sums months", () => {
  const [a] = monthlyStats([office("2026-11-02", "09:00", "17:00")], settings, "2026-11-06");
  const c = combineStats([a, a]);

  assert.deepEqual([c.counted, c.avg], [2, 8]);
});

test("dashboard view: verified days up to the timesheet coverage, presence counted to that date", () => {
  const sheet = { start: "09:00", end: "17:00", hours: 8, pto: null };

  const days = [
    { ...office("2026-11-16", "09:00", "17:00"), actual: sheet },
    { ...office("2026-11-17", "09:00", "17:00"), actual: sheet },
    office("2026-11-18", "09:00", "17:00"), // unverified, within coverage
    office("2026-11-23", "09:00", "17:00"), // after coverage
  ];

  const coverage = "2026-11-20";

  const [st] = monthlyStats(
    days.filter((d) => d.date <= coverage && isVerified(d)),
    settings,
    coverage,
  );

  // Week of Nov 15 only: Mon-Fri = 5 weekdays, 2 verified present.
  assert.deepEqual([st.counted, st.present, st.denom, st.presencePct], [2, 2, 5, 40]);
});

describe("weekdayBreakdown", () => {
  const pto = (
    /** @type {string} */ date,
    /** @type {import("../../src/js/domain/types.js").DayStatus} */ status,
    /** @type {number} */ hours,
  ) => ({
    ...plain(date, status),
    recorded: { start: null, end: null, hours: null, pto: hours },
  });

  test("counts each day type and lists the gaps in logged weeks", () => {
    const days = [
      office("2026-11-02", "09:00", "17:00"),
      plain("2026-11-03", "wfh"),
      pto("2026-11-04", "ooo", 8),
      plain("2026-11-06", "office"),
      plain("2026-11-09", "pco"),
      plain("2026-11-10", "sick"),
      plain("2026-11-11", "holiday"),
      { ...office("2026-11-12", "09:00", "13:00"), recorded: { start: "09:00", end: "13:00", hours: null, pto: 4 } },
      { ...plain("2026-11-13", "sick"), recorded: { start: "09:00", end: "12:00", hours: null, pto: null, sick: 5 } },
    ];

    const b = weekdayBreakdown(days, settings, "2026-11-13");

    assert.deepEqual(
      [b.workdays, b.present, b.office, b.wfh, b.ooo, b.pco, b.sick, b.holiday],
      // Blank Sick and PCO days are full days off. The partial Sick day counts
      // as Sick and, having office time, as an office day too.
      [10, 7, 3, 1, 1, 1, 2, 1],
    );

    // Each kind of hours off with its days. Blank PCO = 8h; the partial Sick
    // day has 5h sick, the blank Sick day 8h.
    assert.deepEqual(b.kinds, {
      wfh: { days: 1, hours: 8 },
      pto: { days: 2, hours: 12 },
      sick: { days: 2, hours: 13 },
      pco: { days: 1, hours: 8 },
    });

    assert.deepEqual(b.missing, ["2026-11-05", "2026-11-06"]);
  });

  test("respects the range and skips weeks with nothing logged", () => {
    const days = [office("2026-11-02", "09:00", "17:00"), office("2026-11-16", "09:00", "17:00")];

    const b = weekdayBreakdown(days, settings, "2026-11-20", (d) => d >= "2026-11-03" && d <= "2026-11-20");

    assert.deepEqual([b.workdays, b.office, b.missing.length], [5, 1, 4]);
  });
});

describe("periods", () => {
  test("keys: a week's Monday, the tracking month, its year", () => {
    assert.equal(periodKeyOf("week", "2026-12-03", "tracking"), "2026-11-30");
    assert.equal(periodKeyOf("month", "2026-12-03", "tracking"), "2026-11");
    assert.equal(periodKeyOf("year", "2027-01-01", "tracking"), "2026");
    assert.equal(periodKeyOf("year", "2027-01-01", "calendar"), "2027");
  });

  test("stepPeriod moves across month and year ends", () => {
    assert.equal(stepPeriod("month", "2026-12", 1), "2027-01");
    assert.equal(stepPeriod("month", "2026-01", -1), "2025-12");
    assert.equal(stepPeriod("week", "2026-11-30", 1), "2026-12-07");
    assert.equal(stepPeriod("year", "2026", -1), "2025");
  });

  test("periodAnchor keeps today when inside, else a date inside the period", () => {
    assert.equal(periodAnchor("month", "2026-12", "2026-12-14", "tracking"), "2026-12-14");
    assert.equal(periodKeyOf("month", periodAnchor("month", "2026-11", "2026-12-14", "tracking"), "tracking"), "2026-11");
    assert.equal(periodKeyOf("week", periodAnchor("week", "2026-11-30", "2026-12-14", "tracking"), "tracking"), "2026-11-30");
  });

  test("periodStats over a week matches the same days' month numbers", () => {
    const days = [office("2026-11-02", "09:00", "17:00"), office("2026-11-03", "09:00", "16:00"), plain("2026-11-04", "wfh")];
    const st = periodStats(days, settings, "2026-11-06", periodIncludes("week", "2026-11-02", "tracking"));

    assert.deepEqual([st.counted, st.avg, st.present, st.denom, st.wfh], [2, 7.5, 2, 5, 1]);
  });
});
