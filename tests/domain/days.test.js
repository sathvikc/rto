import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_SETTINGS } from "../../src/js/domain/constants.js";
import {
  canToggleMatch,
  countsInAverage,
  isOpen,
  isVerified,
  isWorkDay,
  needsVerification,
  presenceOf,
  resolveDay,
  timesheetHours,
  unmatchDay,
  unverifyFuture,
} from "../../src/js/domain/days.js";
import { EMPTY_ENTRY } from "../../src/js/domain/days.js";
import { spanHours } from "../../src/js/domain/time.js";
import { office, plain } from "../helpers.js";

describe("spanHours", () => {
  test("overnight shifts wrap; equal times mean no duration", () => {
    assert.equal(spanHours("22:00", "06:00"), 8);
    assert.equal(spanHours("16:15", "16:15"), null);
    assert.equal(spanHours(null, "16:15"), null);
  });
});

describe("resolveDay", () => {
  test("unverified days use the predicted rounding", () => {
    const r = resolveDay(office("2026-11-16", "08:58", "16:20"), DEFAULT_SETTINGS);

    assert.equal(r.verified, false);
    assert.equal(r.work, 7.75);
  });

  test("verified days use the timesheet", () => {
    const day = { ...office("2026-11-16", "08:58", "16:20"), actual: { start: "08:45", end: "16:15", hours: null, pto: null } };
    const r = resolveDay(day, DEFAULT_SETTINGS);

    assert.equal(r.verified, true);
    assert.equal(r.work, 7.5);
  });

  test("an open punch has no work hours yet", () => {
    const day = office("2026-11-20", "09:00", null);

    assert.equal(isOpen(day), true);
    assert.equal(resolveDay(day, DEFAULT_SETTINGS).work, null);
  });
});

describe("presenceOf", () => {
  test("WFH 0, PTO and Holiday 1, Sick 1 unless 0 sick hours, blank office 0", () => {
    /** @param {import("../../src/js/domain/types.js").Day} d */
    const p = (d) => presenceOf(d, resolveDay(d, DEFAULT_SETTINGS));

    assert.equal(p(plain("2026-11-03", "wfh")), 0);
    assert.equal(p(plain("2026-11-04", "ooo")), 1);
    assert.equal(p(plain("2026-11-05", "sick")), 1);
    assert.equal(p({ ...plain("2026-11-05", "sick"), recorded: { start: null, end: null, hours: null, pto: null, sick: 0 } }), 0);
    assert.equal(p(plain("2026-11-26", "holiday")), 1);
    assert.equal(p(plain("2026-11-06", "office")), 0);
    assert.equal(p(office("2026-11-02", "09:00", "17:00")), 1);
  });
});

test("needsVerification: only logged office days that are not matched or open", () => {
  assert.equal(needsVerification(office("2026-11-02", "09:00", "17:00")), true);
  assert.equal(needsVerification(plain("2026-11-03", "wfh")), false);
  assert.equal(needsVerification(plain("2026-11-06", "office")), false);
  assert.equal(needsVerification(office("2026-11-20", "09:00", null)), false);
});

describe("verification", () => {
  test("WFH, OOO and Sick count as verified automatically", () => {
    for (const status of /** @type {const} */ (["wfh", "ooo", "sick"])) assert.equal(isVerified(plain("2026-11-03", status)), true);

    assert.equal(isVerified(office("2026-11-02", "09:00", "17:00")), false);
  });

  test("only finished office days can toggle Matches", () => {
    assert.equal(canToggleMatch(office("2026-11-02", "09:00", "17:00")), true);
    assert.equal(canToggleMatch(office("2026-11-02", "09:00", null)), false);
    assert.equal(canToggleMatch(plain("2026-11-03", "ooo")), false);
  });

  test("unmatching keeps your entry, or the timesheet numbers when there is no entry", () => {
    const sheet = { start: "08:45", end: "16:15", hours: 7.5, pto: null };
    const punched = { ...office("2026-11-02", "08:58", "16:20"), actual: sheet };
    const importedOnly = { ...plain("2026-02-02", "office"), actual: sheet };

    assert.deepEqual(unmatchDay(punched).recorded, punched.recorded);
    assert.equal(unmatchDay(punched).actual, null);
    assert.deepEqual(unmatchDay(importedOnly).recorded, sheet);
  });

  test("a future day cannot stay verified", () => {
    const planned = { ...plain("2026-11-24", "ooo"), actual: { start: null, end: null, hours: null, pto: 5 } };

    assert.deepEqual(unverifyFuture(planned, "2026-11-20").recorded?.pto, 5);
    assert.equal(unverifyFuture(planned, "2026-11-20").actual, null);
    assert.equal(unverifyFuture(planned, "2026-11-24"), planned);
  });
});

describe("hours off", () => {
  /**
   * @param {import("../../src/js/domain/types.js").DayStatus} status
   * @param {Partial<import("../../src/js/domain/types.js").Entry>} entry
   */
  const day = (status, entry) => ({ ...plain("2026-11-12", status), recorded: { ...EMPTY_ENTRY, ...entry } });

  test("a blank day-off kind is the rest of a full day", () => {
    assert.deepEqual(resolveDay(plain("2026-11-12", "sick"), DEFAULT_SETTINGS).kinds, { wfh: null, pto: null, sick: 8, pco: null });

    const r = resolveDay(day("sick", { start: "09:00", end: "12:00", pto: 2 }), DEFAULT_SETTINGS);

    assert.deepEqual([r.work, r.kinds.pto, r.kinds.sick, r.off, r.total], [3, 2, 3, 5, 8]);
  });

  test("office, sick and vacation mix in one day; entered hours are kept as is", () => {
    const r = resolveDay(day("office", { start: "09:00", end: "13:00", pto: 2, sick: 2 }), DEFAULT_SETTINGS);

    assert.deepEqual([r.work, r.kinds.pto, r.kinds.sick, r.kinds.pco, r.total], [4, 2, 2, null, 8]);
    assert.equal(resolveDay(day("ooo", { pto: 4 }), DEFAULT_SETTINGS).off, 4);
  });

  test("WFH hours add to a day with office time; a day only at home stays out", () => {
    const mixed = day("office", { start: "09:00", end: "13:00", wfh: 4 });
    const r = resolveDay(mixed, DEFAULT_SETTINGS);

    assert.deepEqual([r.work, r.kinds.wfh, r.total, presenceOf(mixed, r), countsInAverage(mixed, r)], [4, 4, 8, 1, true]);

    const home = plain("2026-11-12", "wfh");
    const h = resolveDay(home, DEFAULT_SETTINGS);

    assert.deepEqual([h.kinds.wfh, h.total, presenceOf(home, h), countsInAverage(home, h)], [8, null, 0, false]);

    const homeAndPto = day("wfh", { pto: 4 });
    const hp = resolveDay(homeAndPto, DEFAULT_SETTINGS);

    assert.deepEqual([hp.kinds.wfh, hp.kinds.pto, presenceOf(homeAndPto, hp)], [4, 4, 1]);
  });

  test("while the clock runs, the rest of the day isn't filled in", () => {
    assert.equal(resolveDay(day("sick", { start: "09:00" }), DEFAULT_SETTINGS).kinds.sick, null);
  });
});

describe("partial days off", () => {
  /** A Sick day worked 09:00-13:00 with 4 sick hours. */
  const partialSick = () => ({
    ...plain("2026-11-12", "sick"),
    recorded: { start: "09:00", end: "13:00", hours: null, pto: null, sick: 4 },
  });

  test("a leave day with clock times is a work day; a full day off is not", () => {
    assert.equal(isWorkDay(partialSick()), true);
    assert.equal(isWorkDay({ ...plain("2026-11-12", "ooo"), recorded: { start: null, end: null, hours: null, pto: 8 } }), false);
    assert.equal(isWorkDay(plain("2026-11-12", "wfh")), false);
    assert.equal(isWorkDay(office("2026-11-12", "09:00", "17:00")), true);
  });

  test("counts like an office day: present, in the average as work + hours off, needs verification", () => {
    const day = partialSick();
    const r = resolveDay(day, DEFAULT_SETTINGS);

    assert.equal(r.total, 8);
    assert.equal(presenceOf(day, r), 1);
    assert.equal(countsInAverage(day, r), true);
    assert.equal(isVerified(day), false);
    assert.equal(needsVerification(day), true);
    assert.equal(canToggleMatch(day), true);
  });

  test("a running clock on a Sick day stays open", () => {
    const day = { ...partialSick(), recorded: { start: "09:00", end: null, hours: null, pto: null, sick: 4 } };

    assert.equal(isOpen(day), true);
    assert.equal(resolveDay(day, DEFAULT_SETTINGS).open, true);
  });
});

test("timesheetHours: exact span beats a one-decimal display figure", () => {
  const e = (/** @type {string | null} */ start, /** @type {string | null} */ end, /** @type {number | null} */ hours) => ({
    start,
    end,
    hours,
    pto: null,
  });

  assert.equal(timesheetHours(e("08:45", "16:30", 7.8)), 7.75);
  assert.equal(timesheetHours(e("09:30", "18:45", 9.3)), 9.25);
  assert.equal(timesheetHours(e("08:45", "16:30", null)), 7.75);
  assert.equal(timesheetHours(e("08:45", "16:30", 7)), 7);
  assert.equal(timesheetHours(e(null, null, 8.5)), 8.5);
});
