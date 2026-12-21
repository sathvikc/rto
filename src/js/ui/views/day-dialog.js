/**
 * Day sheet: a day is built from parts (time worked, PTO / Sick / PCO
 * hours, or one whole-day WFH or Holiday). Pick a type to add that part or
 * change it; the day's parts are listed above, each removable. And the
 * delete confirmation.
 */
import { bindDom, effect, state } from "lume-js";
import { createCleanupGroup } from "lume-js/addons";
import { boolAttr, show } from "lume-js/handlers";
import { STATUSES, STATUS_LABEL } from "../../domain/constants.js";
import { addDays, isDateKey, isWeekday } from "../../domain/dates.js";
import { EMPTY_ENTRY, HOURS_KINDS, isOpen, kindOf, predictEntry, resolveDay } from "../../domain/days.js";
import { dayParts, isWholeDay, withPart, withoutPart } from "../../domain/parts.js";
import { round2, spanHours } from "../../domain/time.js";
import { formatDay, formatHours, formatTime } from "../../lib/format.js";
import { model } from "../../state/model.js";
import { data, deleteDay, findDay, predictedTimesheet, saveDay, toast, ui } from "../../state/store.js";
import { registerActions } from "../actions.js";
import { closeDialogs, openDialog } from "../dialogs.js";
import { actionButton } from "../components/button.js";
import { segmentButtons } from "../components/segmented.js";
import { byId, html, render } from "../dom.js";

/** @import { Day, DayStatus, Entry, HoursKind } from "../../domain/types.js" */
/** @import { DayPart } from "../../domain/parts.js" */

/** @type {Readonly<Record<DayStatus, string>>} */
const STATUS_HINT = {
  office: "Your clock times. Counts toward presence and your average (work + hours off).",
  wfh: "Hours from home. A day only at home: presence 0, not in your average. Next to office time, they add to the day.",
  ooo: "Vacation or out of office: counts as present. Add it next to your work time for a partial day.",
  pco: "Paid caregiver leave: counts as present. Add it next to your work time for a partial day.",
  sick: "Counts as present. 0 hours = absent, like the timesheet. Add it next to your work time for a partial day.",
  holiday: "Company holiday: counts as present, left out of your average. Replaces the day's other parts.",
};

const STATUS_OPTIONS = STATUSES.map((s) => /** @type {const} */ ([s, STATUS_LABEL[s]]));

/** Form keys holding each kind's hours off. */
const OFF_FIELD = /** @type {const} */ ({ wfh: "rWfh", pto: "rPto", sick: "rSick", pco: "rPco" });

/** Thrown for a message to show under the form. */
class FormError extends Error {}

/**
 * Parse a number field: "" -> null, invalid -> FormError.
 * @param {string} value
 * @param {string} label
 */
function hoursField(value, label) {
  const text = value.trim();

  if (!text) return null;

  const n = Number(text);

  if (!Number.isFinite(n) || n < 0 || n > 24) throw new FormError(`${label} must be a number from 0 to 24.`);

  return n;
}

/**
 * A typed number, or null when blank or not a number (for live previews).
 * @param {string} value
 */
const num = (value) => (value.trim() && Number.isFinite(Number(value)) ? Number(value) : null);

/** @param {number | null | undefined} n */
const numText = (n) => (n === null || n === undefined ? "" : String(n));

/**
 * One part as a line: "Office 9:00 AM → 1:00 PM", "Sick · rest of the day (4h)".
 * @param {DayPart} part
 * @param {Day} day
 */
function partText(part, day) {
  const label = STATUS_LABEL[part.status];

  if (part.status === "office") {
    return part.start
      ? `${label} ${formatTime(part.start)} → ${part.end ? formatTime(part.end) : "…"}`
      : `${label} ${formatHours(part.hours)}`;
  }

  if (part.status === "holiday") return day.note ? `${label} · ${day.note}` : label;

  if (part.rest) {
    const kind = /** @type {HoursKind} */ (kindOf(part.status));
    const hours = resolveDay(day, data.settings).kinds[kind];

    return `${label} · rest of the day${hours === null ? "" : ` (${formatHours(hours)})`}`;
  }

  return `${label} ${formatHours(part.hours)}`;
}

export function mountDayDialog() {
  const group = createCleanupGroup();
  const dialog = byId("day-dialog", HTMLDialogElement);
  const formEl = byId("day-form", HTMLFormElement);
  const statusEl = byId("f-status");
  const partsEl = byId("f-parts");
  const dateChips = byId("f-date-chips");
  const deleteDialog = byId("delete-dialog", HTMLDialogElement);
  const deleteText = byId("delete-text");

  /** @type {Record<HoursKind, HTMLInputElement>} */
  const offInputs = {
    wfh: byId("f-rwfh", HTMLInputElement),
    pto: byId("f-rpto", HTMLInputElement),
    sick: byId("f-rsick", HTMLInputElement),
    pco: byId("f-rpco", HTMLInputElement),
  };

  const form = state({
    title: "",
    saveLabel: "Save",
    date: "",

    /** The part being added or changed. */
    status: /** @type {DayStatus} */ ("office"),
    rStart: "",
    rEnd: "",
    rHours: "",
    rPto: "",
    rSick: "",
    rPco: "",
    rWfh: "",
    verified: false,
    aStart: "",
    aEnd: "",
    aHours: "",
    note: "",
    error: "",
    // Derived, for data-show / data-disabled bindings:
    hasParts: false,
    isOffice: true,
    isPto: false,
    isSick: false,
    isPco: false,
    isWfh: false,
    isHoliday: false,
    showMore: true,
    showNote: true,
    statusHint: "",
    offNote: "",
    hoursLocked: false,
    canFill: false,
    preview: "",
    usualLabel: "",
    canVerify: true,
    moreLabel: "",
    moreOpen: false,
  });

  group.add(
    effect(() => {
      const { status, date, rStart, rEnd, rHours } = form;
      const { settings } = data;
      const day = isDateKey(date) ? (data.days.find((d) => d.date === date) ?? null) : null;
      const parts = dayParts(day);
      const has = parts.some((p) => p.status === status);

      render(statusEl, segmentButtons(STATUS_OPTIONS, status, "day-status"));

      render(
        dateChips,
        segmentButtons(
          [
            [ui.today, "Today"],
            [addDays(ui.today, -1), "Yesterday"],
          ],
          date,
          "day-date",
        ),
      );

      render(
        partsEl,
        html`${
          day &&
          html`<p class="eyebrow">This day</p>
            <ul class="parts">
              ${parts.map(
                (p) =>
                  html`<li class="cluster cluster--between parts__item${p.status === status ? " parts__item--active" : ""}">
                    ${actionButton(partText(p, day), "day-status", { className: "link-btn parts__text", value: p.status, pressed: p.status === status })}
                    ${actionButton("×", "remove-part", { className: "icon-btn icon-btn--small", value: p.status, label: `Remove ${STATUS_LABEL[p.status]}` })}
                  </li>`,
              )}
            </ul>`
        }`,
      );

      const office = status === "office";
      const kind = kindOf(status);

      Object.assign(form, {
        title: day ? formatDay(date, { year: false }) : "Add a day",
        saveLabel: has ? "Save" : day ? "Add to day" : "Save day",
        hasParts: parts.length > 0,
        isOffice: office,
        isPto: status === "ooo",
        isSick: status === "sick",
        isPco: status === "pco",
        isWfh: status === "wfh",
        isHoliday: status === "holiday",
        showMore: status !== "holiday",
        showNote: status !== "holiday",
        statusHint: STATUS_HINT[status],
      });

      // Blank hours off are the rest of a full day: show that figure.
      if (kind) {
        const running = Boolean(rStart && !rEnd);

        const worked =
          rStart && rEnd ? (predictEntry({ ...EMPTY_ENTRY, start: rStart, end: rEnd }, settings)?.hours ?? 0) : (num(rHours) ?? 0);

        const others = HOURS_KINDS.reduce((sum, k) => sum + (k === kind ? 0 : (num(form[OFF_FIELD[k]]) ?? 0)), 0);
        const rest = round2(Math.max(0, settings.target - worked - others));

        offInputs[kind].placeholder = running ? "rest" : String(rest);

        form.offNote = running
          ? "Leave blank for the rest of the day, filled in when you clock out."
          : `Leave blank for the rest of the day: ${formatHours(rest)}.`;
      } else {
        form.offNote = "";
      }

      // A timesheet can only confirm a day that has happened.
      form.canVerify = office && date <= ui.today;

      form.moreLabel = office
        ? form.canVerify
          ? "More: timesheet, hours without times, note"
          : "More: hours without times, note"
        : "More: note";

      form.hoursLocked = Boolean(rStart && rEnd);
      form.canFill = Boolean((rStart && rEnd) || rHours.trim());

      form.usualLabel =
        office && model.usual && !rStart && !rEnd ? `Usual: ${formatTime(model.usual.start)} – ${formatTime(model.usual.end)}` : "";

      if (office && rStart && rEnd) {
        const p = predictEntry({ ...EMPTY_ENTRY, start: rStart, end: rEnd }, settings);

        form.preview =
          p?.hours == null
            ? "Clock out must differ from clock in."
            : `Predicted timesheet: ${formatTime(p.start)} → ${formatTime(p.end)} · ${formatHours(p.hours)}`;
      } else if (office && rStart) {
        form.preview = "No clock-out yet: the day stays in progress.";
      } else {
        form.preview = "";
      }
    }),
  );

  /**
   * Load a date into the form: its parts' values, and the part to show.
   * @param {string} date
   * @param {DayStatus} [status]  Part to select (default: the day's first part, or Office).
   */
  function load(date, status) {
    const day = findDay(date);
    const parts = dayParts(day);
    const work = parts.find((p) => p.status === "office");
    const off = Object.fromEntries(parts.filter((p) => kindOf(p.status)).map((p) => [kindOf(p.status), p.hours]));
    const a = day?.actual;

    Object.assign(form, {
      date,
      status: status ?? parts[0]?.status ?? "office",
      rStart: work?.start ?? "",
      rEnd: work?.end ?? "",
      rHours: numText(work?.hours),
      rPto: numText(off.pto),
      rSick: numText(off.sick),
      rPco: numText(off.pco),
      rWfh: numText(off.wfh),
      verified: Boolean(a),
      aStart: a?.start ?? "",
      aEnd: a?.end ?? "",
      aHours: numText(a?.hours),
      note: day?.note ?? "",
      error: "",
      moreOpen: Boolean(a || (day?.note && day.status !== "holiday") || (work && work.hours !== null)),
    });
  }

  /**
   * @param {string | null} date  null = a new day, on today or the latest unlogged weekday.
   */
  function open(date) {
    load(date ?? firstUnlogged());
    openDialog(dialog);
  }

  /**
   * A new day defaults to today, or else the latest weekday with nothing
   * logged, so it never lands on a day that's already filled in.
   */
  function firstUnlogged() {
    if (!findDay(ui.today)) return ui.today;

    for (let i = 1; i <= 31; i++) {
      const date = addDays(ui.today, -i);

      if (isWeekday(date) && !findDay(date)) return date;
    }

    return addDays(ui.today, -1);
  }

  /**
   * The timesheet's numbers for the work part.
   * @returns {Entry | null}
   */
  function readTimesheet() {
    const f = form;

    if (!f.verified || f.date > ui.today) return null;
    if (f.aEnd && !f.aStart) throw new FormError("Timesheet: add the in time, or clear the out time.");

    const span = spanHours(f.aStart || null, f.aEnd || null);
    const hours = hoursField(f.aHours, "Timesheet hours") ?? (span === null ? null : round2(span));

    if (hours === null) throw new FormError("Timesheet: enter in and out times or hours, or turn off Verified.");

    return { ...EMPTY_ENTRY, start: f.aStart || null, end: f.aEnd || null, hours };
  }

  /** @returns {DayPart} */
  function readPart() {
    const f = form;

    if (f.status === "office") {
      if (f.rEnd && !f.rStart) throw new FormError("Add a clock-in time, or clear clock-out.");
      if (f.rStart && f.rStart === f.rEnd) throw new FormError("Clock out must differ from clock in.");

      const hours = hoursField(f.rHours, "Hours");

      if (!f.rStart && hours === null) throw new FormError("Enter a clock-in time, or hours in More.");

      return { status: "office", start: f.rStart || null, end: f.rEnd || null, hours: f.rStart ? null : hours };
    }

    const kind = kindOf(f.status);

    if (kind) return { status: f.status, hours: hoursField(f[OFF_FIELD[kind]], `${STATUS_LABEL[f.status]} hours`) };

    return { status: f.status };
  }

  /**
   * Ask before a whole-day type replaces other parts, or a part replaces one.
   * @param {Day | null} before
   */
  function confirmReplace(before) {
    if (!before) return true;

    const status = form.status;
    const others = dayParts(before).filter((p) => p.status !== status);

    if (!others.length || (!isWholeDay(status) && !isWholeDay(before.status))) return true;

    const what = others.map((p) => partText(p, before)).join(", ");
    const clock = isOpen(before) ? " and stops the clock" : "";

    return window.confirm(`${STATUS_LABEL[status]} replaces ${what}${clock}. Continue?`);
  }

  function save() {
    try {
      const date = form.date;

      if (!isDateKey(date)) throw new FormError("Pick a date.");

      const part = readPart();

      if (part.start && !part.end) {
        const other = data.days.find((d) => isOpen(d) && d.date !== date);

        if (other) throw new FormError(`You are still clocked in on ${formatDay(other.date, { year: false })}. Clock out there first.`);
      }

      const before = findDay(date);

      if (!confirmReplace(before)) return;

      const result = withPart(before, date, part);

      if ("error" in result) throw new FormError(result.error);

      /** @type {Day} */
      const day = { ...result.day, note: form.note };

      // The timesheet section belongs to the work part.
      if (part.status === "office") day.actual = readTimesheet();

      // Keep a holiday's real date.
      if (day.status === "holiday" && before?.observedFrom) day.observedFrom = before.observedFrom;

      saveDay(day);
      toast(`${STATUS_LABEL[part.status]} saved for ${formatDay(date, { year: false })}`);
      closeDialogs();
    } catch (error) {
      if (!(error instanceof FormError)) throw error;

      form.error = error.message;
    }
  }

  /** @param {DayStatus} status */
  function removePart(status) {
    const before = findDay(form.date);

    if (!before) return;

    const next = withoutPart(before, status);

    if (next) saveDay(next);
    else deleteDay(before.date);

    toast(`${STATUS_LABEL[status]} removed`);
    load(form.date, form.status);
  }

  /** @param {SubmitEvent} event */
  const onSubmit = (event) => {
    event.preventDefault();
    save();
  };

  /** @param {string} date */
  const pickDate = (date) => (isDateKey(date) ? load(date) : (form.date = date));

  // Some iOS pickers fire only "change"; mirror bound inputs on change too.

  /** @param {Event} event */
  const onChange = (event) => {
    const el = event.target;

    if (el instanceof HTMLInputElement && el.id === "f-date") {
      pickDate(el.value);

      return;
    }

    if (el instanceof HTMLInputElement && el.type !== "checkbox" && el.dataset.bind && el.dataset.bind in form) {
      /** @type {Record<string, unknown>} */ (form)[el.dataset.bind] = el.value;
    }
  };

  formEl.addEventListener("submit", onSubmit);
  formEl.addEventListener("change", onChange);

  group.add(() => {
    formEl.removeEventListener("submit", onSubmit);
    formEl.removeEventListener("change", onChange);
  });

  /** @type {string | null} */
  let pendingDelete = null;

  registerActions({
    "open-day-form": () => open(null),
    "edit-day": (el) => {
      closeDialogs();
      open(el.dataset.date ?? null);
    },
    // A day with nothing logged: open that date.
    "fill-day": (el) => {
      closeDialogs();
      open(el.dataset.date ?? ui.today);
    },
    "day-date": (el) => pickDate(el.dataset.value ?? ui.today),
    "use-usual": () => {
      const usual = model.usual;

      if (usual) Object.assign(form, { rStart: usual.start, rEnd: usual.end });
    },
    "day-status": (el) => {
      Object.assign(form, { status: /** @type {DayStatus} */ (el.dataset.value), error: "" });
    },
    "remove-part": (el) => removePart(/** @type {DayStatus} */ (el.dataset.value)),
    "fill-predicted": () => {
      try {
        const p = predictedTimesheet({
          ...EMPTY_ENTRY,
          start: form.rStart || null,
          end: form.rEnd || null,
          hours: hoursField(form.rHours, "Hours"),
        });

        Object.assign(form, { aStart: p.start ?? "", aEnd: p.end ?? "", aHours: numText(p.hours) });
      } catch (error) {
        if (error instanceof FormError) form.error = error.message;
        else throw error;
      }
    },
    "ask-delete": (el) => {
      pendingDelete = el.dataset.date ?? null;

      if (!pendingDelete) return;

      deleteText.textContent = `${formatDay(pendingDelete)} will be removed from this device.`;
      openDialog(deleteDialog);
    },
    "confirm-delete": () => {
      if (pendingDelete) deleteDay(pendingDelete);

      pendingDelete = null;
      closeDialogs();
      toast("Day deleted");
    },
  });

  group.add(bindDom(dialog, form, { handlers: [show, boolAttr("open")] }));

  return () => group.dispose();
}
