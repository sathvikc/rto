/** Manual entry / edit sheet, and the delete confirmation. */
import { bindDom, effect, state } from "lume-js";
import { createCleanupGroup } from "lume-js/addons";
import { boolAttr, show } from "lume-js/handlers";
import { STATUSES, STATUS_LABEL } from "../../domain/constants.js";
import { addDays, isDateKey, isWeekday } from "../../domain/dates.js";
import { isOpen, predictEntry, takesTimes } from "../../domain/days.js";
import { round2, spanHours } from "../../domain/time.js";
import { formatDay, formatHours, formatTime, hoursOffLabel } from "../../lib/format.js";
import { model } from "../../state/model.js";
import { data, deleteDay, findDay, predictedTimesheet, saveDay, toast, ui } from "../../state/store.js";
import { registerActions } from "../actions.js";
import { closeDialogs, openDialog } from "../dialogs.js";
import { segmentButtons } from "../components/segmented.js";
import { byId, render } from "../dom.js";

/** @import { DayStatus, Entry } from "../../domain/types.js" */

/** @type {Readonly<Record<DayStatus, string>>} */
const STATUS_HINT = {
  office: "Counts toward presence and your average (work + PTO).",
  wfh: "Presence 0. Not counted in your average.",
  ooo: "Day off: presence 1. A full day is left out of your average. Worked part of the day? Add your clock times too.",
  pco: "Paid caregiver leave: like PTO. Presence 1. Worked part of the day? Add your clock times too.",
  sick: "Sick: presence 1 only with hours (no hours = absent, like the timesheet). Worked part of the day? Add your clock times too.",
  holiday: "Company holiday: counts as present, left out of your average. Put its name in the note.",
};

const STATUS_OPTIONS = STATUSES.map((s) => /** @type {const} */ ([s, STATUS_LABEL[s]]));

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

/** @param {number | null} n */
const numText = (n) => (n === null ? "" : String(n));

export function mountDayDialog() {
  const group = createCleanupGroup();
  const dialog = byId("day-dialog", HTMLDialogElement);
  const formEl = byId("day-form", HTMLFormElement);
  const statusEl = byId("f-status");
  const deleteDialog = byId("delete-dialog", HTMLDialogElement);
  const deleteText = byId("delete-text");

  const form = state({
    title: "",
    saveLabel: "Save",
    editOf: /** @type {string | null} */ (null),
    date: "",
    status: /** @type {DayStatus} */ ("office"),
    rStart: "",
    rEnd: "",
    rHours: "",
    rPto: "",
    verified: false,
    aStart: "",
    aEnd: "",
    aHours: "",
    aPto: "",
    note: "",
    error: "",
    // Derived, for data-show / data-disabled bindings:
    statusHint: "",
    showTimes: true,
    showPto: true,
    hoursLocked: false,
    canFill: false,
    preview: "",
    usualLabel: "",
    ptoLabelHint: "",
    canVerify: true,
    moreLabel: "",
    moreOpen: false,
  });

  const dateChips = byId("f-date-chips");

  group.add(
    effect(() => {
      const { status, rStart, rEnd, rHours, rPto } = form;
      const { settings } = data;

      render(statusEl, segmentButtons(STATUS_OPTIONS, status, "day-status"));

      const today = ui.today;
      const yesterday = addDays(today, -1);

      render(
        dateChips,
        segmentButtons(
          [
            [today, "Today"],
            [yesterday, "Yesterday"],
          ],
          form.date,
          "day-date",
        ),
      );

      const office = status === "office";
      const timed = takesTimes(status);
      const usual = model.usual;

      form.usualLabel = office && usual && !rStart && !rEnd ? `Usual: ${formatTime(usual.start)} – ${formatTime(usual.end)}` : "";

      form.statusHint = STATUS_HINT[status];
      form.showTimes = timed;
      form.showPto = status !== "wfh" && status !== "holiday";
      form.ptoLabelHint = office ? "(PTO, optional, for a partial day off)" : `(${hoursOffLabel(status)})`;

      // A timesheet can only confirm a day that has happened.
      form.canVerify = form.date <= ui.today;
      form.moreLabel = form.canVerify ? "More: timesheet, hours without times, note" : "More: hours without times, note";
      form.hoursLocked = Boolean(rStart && rEnd);
      form.canFill = timed ? Boolean((rStart && rEnd) || rHours.trim() || rPto.trim()) : Boolean(rPto.trim());

      if (timed && rStart && rEnd) {
        const p = predictEntry({ start: rStart, end: rEnd, hours: null, pto: null }, settings);

        form.preview =
          p?.hours == null
            ? "Clock out must differ from clock in."
            : `Predicted timesheet: ${formatTime(p.start)} → ${formatTime(p.end)} · ${formatHours(p.hours)}`;
      } else if (timed && rStart) {
        form.preview = "No clock-out yet: the day stays in progress.";
      } else {
        form.preview = "";
      }
    }),
  );

  /**
   * @param {string | null} date  null = new entry
   * @param {string} [newDate]    Date for a new entry (default: today, or yesterday once today is logged).
   */
  function open(date, newDate) {
    const day = date ? findDay(date) : null;
    const r = day?.recorded;
    const a = day?.actual;
    const hasExtras = Boolean(a || day?.note || (r && r.hours != null && !r.start));

    const defaultDate = firstUnlogged();

    form.moreOpen = false;

    Object.assign(form, {
      title: day ? `Edit ${formatDay(day.date, { year: false })}` : "Add a day",
      saveLabel: day ? "Save changes" : "Save day",
      moreOpen: hasExtras,
      editOf: day?.date ?? null,
      date: day?.date ?? newDate ?? defaultDate,
      status: day?.status ?? "office",
      rStart: r?.start ?? "",
      rEnd: r?.end ?? "",
      rHours: numText(r?.hours ?? null),
      rPto: numText(r?.pto ?? null),
      verified: Boolean(a),
      aStart: a?.start ?? "",
      aEnd: a?.end ?? "",
      aHours: numText(a?.hours ?? null),
      aPto: numText(a?.pto ?? null),
      note: day?.note ?? "",
      error: "",
    });

    openDialog(dialog);
  }

  /**
   * A new entry defaults to today, or else the latest weekday with nothing
   * logged, so it never lands on (and offers to replace) an existing day.
   */
  function firstUnlogged() {
    if (!findDay(ui.today)) return ui.today;

    for (let i = 1; i <= 31; i++) {
      const date = addDays(ui.today, -i);

      if (isWeekday(date) && !findDay(date)) return date;
    }

    return addDays(ui.today, -1);
  }

  function fillPredicted() {
    const p = predictedTimesheet({
      start: form.rStart || null,
      end: form.rEnd || null,
      hours: hoursField(form.rHours, "Hours"),
      pto: hoursField(form.rPto, "Hours off"),
    });

    Object.assign(form, { aStart: p.start ?? "", aEnd: p.end ?? "", aHours: numText(p.hours), aPto: numText(p.pto) });
  }

  /** @returns {{ recorded: Entry | null, actual: Entry | null }} */
  function readEntries() {
    const f = form;
    const office = f.status === "office";
    const timed = takesTimes(f.status);
    const rHours = hoursField(f.rHours, "Hours");
    const rPto = hoursField(f.rPto, "Hours off");
    const aHours = hoursField(f.aHours, "Timesheet hours");
    const aPto = hoursField(f.aPto, "Timesheet PTO hours");

    /** @type {Entry | null} */
    let recorded = null;

    if (timed) {
      if (f.rEnd && !f.rStart) throw new FormError("Add a clock-in time, or clear clock-out.");
      if (f.rStart && f.rStart === f.rEnd) throw new FormError("Clock out must differ from clock in.");

      const hasTimes = Boolean(f.rStart || f.rEnd);

      if (hasTimes || rHours !== null || rPto !== null) {
        recorded = { start: f.rStart || null, end: f.rEnd || null, hours: hasTimes ? null : rHours, pto: rPto };
      }
    } else if (rPto !== null) {
      recorded = { start: null, end: null, hours: null, pto: rPto };
    }

    /** @type {Entry | null} */
    let actual = null;

    if (f.verified && f.date <= ui.today) {
      if (timed) {
        if (f.aEnd && !f.aStart) throw new FormError("Timesheet: add the in time, or clear the out time.");

        const span = spanHours(f.aStart || null, f.aEnd || null);

        actual = { start: f.aStart || null, end: f.aEnd || null, hours: aHours ?? (span === null ? null : round2(span)), pto: aPto };

        if (office && actual.hours === null && actual.pto === null)
          throw new FormError("Timesheet: enter in and out times, hours or PTO, or turn off Verified.");
      } else {
        actual = { start: null, end: null, hours: null, pto: f.status === "wfh" ? null : aPto };
      }
    }

    return { recorded, actual };
  }

  function save() {
    try {
      if (!isDateKey(form.date)) throw new FormError("Pick a date.");

      const { recorded, actual } = readEntries();

      if (recorded?.start && !recorded.end) {
        const other = data.days.find((d) => isOpen(d) && d.date !== form.date && d.date !== form.editOf);

        if (other) throw new FormError(`You are still clocked in on ${formatDay(other.date, { year: false })}. Clock out there first.`);
      }

      // The date picker switches days, so a new entry only meets an existing
      // day if it was added elsewhere meanwhile.
      if (form.editOf === null && findDay(form.date) && !window.confirm(`${formatDay(form.date)} already has an entry. Replace it?`))
        return;

      // Keep a holiday's real date when it's edited.
      const before = form.editOf ? findDay(form.editOf) : null;

      // WFH and Holiday keep no punch times: don't drop a clock-in (or stop a running clock) unasked.
      const punch = takesTimes(form.status) ? null : before?.recorded?.start;

      if (
        punch &&
        !window.confirm(
          `${STATUS_LABEL[form.status]} removes the clock-in at ${formatTime(punch)}${before && isOpen(before) ? " and stops the clock" : ""}. For a partial day off, choose PTO or Sick and keep the times. Continue?`,
        )
      )
        return;

      const observedFrom = form.status === "holiday" ? before?.observedFrom : undefined;

      saveDay({ date: form.date, status: form.status, recorded, actual, note: form.note, observedFrom });
      toast(form.editOf ? "Day updated" : "Day saved");
      closeDialogs();
    } catch (error) {
      if (!(error instanceof FormError)) throw error;

      form.error = error.message;
    }
  }

  /** @param {SubmitEvent} event */
  const onSubmit = (event) => {
    event.preventDefault();
    save();
  };

  /**
   * The date picker chooses which day you're entering. A date that already
   * has a day opens it for editing; while editing, an empty date starts a new
   * entry. A day is never moved or replaced by picking a date, so editing
   * today's running shift and switching to another date leaves it alone.
   * @param {string} date
   */
  function pickDate(date) {
    // The input's binding may already have written the new date into the form.
    if (!isDateKey(date) || date === form.editOf) {
      form.date = date;

      return;
    }

    if (findDay(date)) open(date);
    else if (form.editOf !== null) open(null, date);
    else form.date = date;
  }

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
    // A day with nothing logged: edit its blank record, or start a new one on that date.
    "fill-day": (el) => {
      const date = el.dataset.date ?? ui.today;

      closeDialogs();

      if (findDay(date)) open(date);
      else open(null, date);
    },
    "day-date": (el) => pickDate(el.dataset.value ?? ui.today),
    "set-pto": (el) => {
      form.rPto = el.dataset.value ?? "";
    },
    "use-usual": () => {
      const usual = model.usual;

      if (usual) Object.assign(form, { rStart: usual.start, rEnd: usual.end });
    },
    "day-status": (el) => {
      form.status = /** @type {DayStatus} */ (el.dataset.value);
    },
    "fill-predicted": () => {
      try {
        fillPredicted();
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
