/** "Check against timesheet" sheet: confirm unverified days in bulk or one by one. */
import { effect, state } from "lume-js";
import { createCleanupGroup } from "lume-js/addons";
import { STATUS_LABEL } from "../../domain/constants.js";
import { predictEntry, resolveDay } from "../../domain/days.js";
import { quarterChoices } from "../../domain/rounding.js";
import { isTime, spanHours } from "../../domain/time.js";
import { formatDay, formatHours, formatTime, plural } from "../../lib/format.js";
import { model } from "../../state/model.js";
import { data, verifyAsPredicted, verifyWithTimes } from "../../state/store.js";
import { registerActions } from "../actions.js";
import { closeDialogs, openDialog } from "../dialogs.js";
import { actionButton, DAY_BUTTON, editDayButton } from "../components/button.js";
import { byId, html, render } from "../dom.js";

/** @import { Day, Settings } from "../../domain/types.js" */

/** @typedef {{ start: string, end: string }} Pick */

/**
 * A day with both punch times: the timesheet times can be picked.
 * @param {Day} day
 * @returns {day is Day & { recorded: { start: string, end: string } }}
 */
const punched = (day) => !!day.recorded && isTime(day.recorded.start) && isTime(day.recorded.end);

/**
 * @param {Day} day
 * @param {Settings} settings
 */
function summary(day, settings) {
  const r = resolveDay(day, settings);

  if (day.status !== "office") return html`${STATUS_LABEL[day.status]}${r.pto !== null && ` · PTO ${formatHours(r.pto)}`}`;

  return html`${r.total === null ? "No hours" : formatHours(r.total, 1)}`;
}

/**
 * Pick which quarter hour the timesheet shows for one end of the day.
 * @param {string} date
 * @param {"in" | "out"} side
 * @param {string} raw     Your punch.
 * @param {string} picked
 */
const pickSeg = (date, side, raw, picked) =>
  html`<div class="seg verify-pick__seg" role="group" aria-label="Timesheet ${side === "in" ? "clock-in" : "clock-out"}">
    ${quarterChoices(raw).map((t) =>
      actionButton(formatTime(t), "pick-time", { className: "seg__btn", date, value: `${side}|${t}`, pressed: t === picked }),
    )}
  </div>`;

/**
 * Row for a punched day: your times, the timesheet times to pick, and
 * whether they're what the rounding rules predicted.
 * @param {Day & { recorded: { start: string, end: string } }} day
 * @param {Settings} settings
 * @param {Pick} pick
 */
function punchedRow(day, settings, pick) {
  const rec = day.recorded;
  const p = /** @type {Pick} */ (predictEntry(rec, settings));
  const hours = spanHours(pick.start, pick.end);
  const off = [pick.start !== p.start && `in ${formatTime(p.start)}`, pick.end !== p.end && `out ${formatTime(p.end)}`].filter(Boolean);

  return html`<li class="stack verify-list__row">
    <div class="cluster cluster--between">
      <div class="verify-list__info">
        <strong>${formatDay(day.date, { year: false })}</strong>
        <p class="caption">You: ${formatTime(rec.start)} → ${formatTime(rec.end)}</p>
      </div>
      <div class="cluster">
        ${editDayButton(day.date)}
        ${actionButton(off.length ? "Save" : "Matches", "verify-pick", { className: `${DAY_BUTTON} btn--primary`, date: day.date })}
      </div>
    </div>
    <div class="verify-pick">
      <span class="caption">Timesheet in</span>${pickSeg(day.date, "in", rec.start, pick.start)}
      <span class="caption">Timesheet out</span>${pickSeg(day.date, "out", rec.end, pick.end)}
    </div>
    <p class="caption">
      <strong>${formatHours(hours, 1)}</strong> ·
      ${off.length ? html`<span class="text-star">Not as predicted (${off.join(", ")})</span>` : "as predicted"}
    </p>
  </li>`;
}

export function mountVerifyDialog() {
  const group = createCleanupGroup();
  const dialog = byId("verify-dialog", HTMLDialogElement);
  const body = byId("verify-body");

  /** Times picked so far, by date. Defaults to the prediction. */
  const picks = state({ byDate: /** @type {Record<string, Pick>} */ ({}) });

  /** @param {Day} day @returns {Pick | null} */
  const pickFor = (day) => {
    if (!punched(day)) return null;

    const p = /** @type {Pick} */ (predictEntry(day.recorded, data.settings));

    return picks.byDate[day.date] ?? { start: p.start, end: p.end };
  };

  group.add(
    effect(() => {
      const { toVerify, coverage, laterUnverified, missing } = model;
      const { settings } = data;
      const chosen = picks.byDate;

      if (!coverage) return;

      const through = formatDay(coverage, { year: false });

      const later =
        laterUnverified > 0 &&
        ` ${plural(laterUnverified, "newer day")} ${laterUnverified === 1 ? "is" : "are"} waiting for the next timesheet.`;

      const missingSection =
        missing.length > 0 &&
        html`<h3 class="verify-section">Not entered</h3>
          <p class="field__hint">Weekdays with nothing logged count as absent. Add them, or mark them WFH, OOO or PCO.</p>
          <ul class="stack verify-list">
            ${missing.map(
              (date) =>
                html`<li class="cluster cluster--between verify-list__row">
                  <strong>${formatDay(date, { year: false })}</strong>
                  ${actionButton("Add", "fill-day", { className: `${DAY_BUTTON} btn--primary`, date })}
                </li>`,
            )}
          </ul>`;

      if (!toVerify.length) {
        render(
          body,
          html`<p class="text-dim">Nothing to check. Days through ${through} are verified.${later}</p>
            ${missingSection}`,
        );

        return;
      }

      render(
        body,
        html`<p class="field__hint">
            Timesheet through <strong>${through}</strong>. Pick the in and out times it shows, starting from the predicted ones. Your own
            punch is kept, so a day the timesheet rounded differently stays visible in History and the rounding check.
          </p>
          <ul class="stack verify-list">
            ${toVerify.map((day) => {
              const pick = punched(day) ? (chosen[day.date] ?? pickFor(day)) : null;

              return pick && punched(day)
                ? punchedRow(day, settings, pick)
                : html`<li class="cluster cluster--between verify-list__row">
                    <div class="verify-list__info">
                      <strong>${formatDay(day.date, { year: false })}</strong>
                      <p class="text-small">${summary(day, settings)}</p>
                    </div>
                    <div class="cluster">
                      ${editDayButton(day.date)}
                      ${actionButton("Matches", "verify-day", { className: `${DAY_BUTTON} btn--primary`, date: day.date })}
                    </div>
                  </li>`;
            })}
          </ul>
          ${actionButton(`Save all ${toVerify.length}`, "verify-all", { className: "btn btn--primary btn--block" })} ${missingSection}`,
      );
    }),
  );

  registerActions({
    "open-verify": () => openDialog(dialog),
    "pick-time": (el) => {
      const date = el.dataset.date ?? "";
      const [side, time] = (el.dataset.value ?? "").split("|");
      const day = model.toVerify.find((d) => d.date === date);
      const current = day && pickFor(day);

      if (!current || !time) return;

      picks.byDate = { ...picks.byDate, [date]: side === "in" ? { ...current, start: time } : { ...current, end: time } };
    },
    "verify-pick": (el) => {
      const day = model.toVerify.find((d) => d.date === el.dataset.date);
      const pick = day && pickFor(day);

      if (day && pick) verifyWithTimes([{ date: day.date, ...pick }]);
    },
    "verify-all": () => {
      const others = model.toVerify.filter((d) => !punched(d)).map((d) => d.date);

      /** @type {Array<Pick & { date: string }>} */
      const chosenAll = [];

      for (const day of model.toVerify) {
        const pick = pickFor(day);

        if (pick) chosenAll.push({ date: day.date, ...pick });
      }

      if (others.length) verifyAsPredicted(others);
      if (chosenAll.length) verifyWithTimes(chosenAll);

      picks.byDate = {};
      closeDialogs();
    },
  });

  return () => group.dispose();
}
