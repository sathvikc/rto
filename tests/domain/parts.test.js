import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_SETTINGS } from "../../src/js/domain/constants.js";
import { resolveDay } from "../../src/js/domain/days.js";
import { dayParts, withPart, withoutPart } from "../../src/js/domain/parts.js";
import { office, plain } from "../helpers.js";

/** @import { Day } from "../../src/js/domain/types.js" */

const DATE = "2026-11-12";

/**
 * @param {Day | null} day
 * @param {import("../../src/js/domain/parts.js").DayPart} part
 * @returns {Day}
 */
function add(day, part) {
  const out = withPart(day, DATE, part);

  if ("error" in out) throw new Error(out.error);

  return out.day;
}

/** @param {Day | null} day */
const summary = (day) => dayParts(day).map((p) => `${p.status}:${p.rest ? "rest" : (p.hours ?? `${p.start}-${p.end}`)}`);

describe("day parts", () => {
  test("parts add up on one day: office, then sick, then PTO", () => {
    let day = add(null, { status: "office", start: "09:00", end: "13:00" });

    day = add(day, { status: "sick", hours: 2 });
    day = add(day, { status: "ooo", hours: 2 });

    assert.deepEqual(summary(day), ["office:09:00-13:00", "ooo:2", "sick:2"]);
    assert.equal(day.status, "office");
    assert.equal(resolveDay(day, DEFAULT_SETTINGS).total, 8);
  });

  test("blank hours off fill the rest of the day, and set the day's type", () => {
    const day = add(add(null, { status: "office", start: "09:00", end: "12:00" }), { status: "sick", hours: null });

    assert.deepEqual(summary(day), ["office:09:00-12:00", "sick:rest"]);
    assert.equal(day.status, "sick");
    assert.deepEqual([resolveDay(day, DEFAULT_SETTINGS).leave.sick, resolveDay(day, DEFAULT_SETTINGS).total], [5, 8]);
  });

  test("only one kind can be the rest of the day", () => {
    const day = add(null, { status: "sick", hours: null });

    assert.match(/** @type {{ error: string }} */ (withPart(day, DATE, { status: "ooo", hours: null })).error, /Sick already fills/);
    assert.deepEqual(summary(add(day, { status: "ooo", hours: 3 })), ["ooo:3", "sick:rest"]);
  });

  test("editing a part replaces only that part", () => {
    let day = add(office(DATE, "09:00", "13:00"), { status: "ooo", hours: 4 });

    day = add(day, { status: "office", start: "08:30", end: "12:30" });

    assert.deepEqual(summary(day), ["office:08:30-12:30", "ooo:4"]);
  });

  test("a whole-day type replaces the parts; a part replaces a whole-day type", () => {
    const wfh = add(add(office(DATE, "09:00", "13:00"), { status: "sick", hours: 4 }), { status: "wfh" });

    assert.deepEqual(summary(wfh), ["wfh:undefined-undefined"]);
    assert.deepEqual(summary(add(wfh, { status: "ooo", hours: null })), ["ooo:rest"]);
  });

  test("removing parts: the type follows what's left, and the last part removes the day", () => {
    const day = add(add(office(DATE, "09:00", "13:00"), { status: "sick", hours: null }), { status: "ooo", hours: 1 });
    const noSick = /** @type {Day} */ (withoutPart(day, "sick"));

    assert.deepEqual(summary(noSick), ["office:09:00-13:00", "ooo:1"]);
    assert.equal(noSick.status, "office");

    const ptoOnly = /** @type {Day} */ (withoutPart(noSick, "office"));

    assert.deepEqual([summary(ptoOnly), ptoOnly.status], [["ooo:1"], "ooo"]);
    assert.equal(withoutPart(ptoOnly, "ooo"), null);
    assert.equal(withoutPart(plain(DATE, "wfh"), "wfh"), null);
  });

  test("older single-type days read as parts", () => {
    assert.deepEqual(summary(plain(DATE, "sick")), ["sick:rest"]);

    assert.deepEqual(summary({ ...office(DATE, "09:00", "13:00"), recorded: { start: "09:00", end: "13:00", hours: null, pto: 4 } }), [
      "office:09:00-13:00",
      "ooo:4",
    ]);

    assert.deepEqual(summary(plain(DATE, "office")), []);
  });
});
