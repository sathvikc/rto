/** History's one control bar: Week/Month/Year, which one (‹ ›), and All/Verified. It drives the summary, the day list and the charts' year. */
import { batch, effect } from "lume-js";
import { createCleanupGroup } from "lume-js/addons";
import { periodAnchor, periodKeyOf, stepPeriod } from "../../domain/stats.js";
import { periodName } from "../../lib/format.js";
import { model } from "../../state/model.js";
import { data, ui } from "../../state/store.js";
import { registerActions } from "../actions.js";
import { actionButton } from "../components/button.js";
import { segmentButtons } from "../components/segmented.js";
import { selectOptions } from "../components/select-options.js";
import { byId, html, render } from "../dom.js";

/** @import { Period } from "../../domain/stats.js" */

const PERIODS = /** @type {const} */ ([
  ["week", "Week"],
  ["month", "Month"],
  ["year", "Year"],
]);

const VIEWS = /** @type {const} */ ([
  ["all", "All"],
  ["verified", "Verified"],
]);

/** @param {string} key */
const select = (key) => {
  /** @param {string} k */
  const isCurrent = (k) => k === model.currentPeriodKey;

  if (model.period === "month") {
    const keys = model.monthKeys.includes(key) ? model.monthKeys : [...model.monthKeys, key].sort().reverse();

    return html`<label for="period-select" class="visually-hidden">Month</label>
      <select id="period-select" class="select period-picker__select">
        ${selectOptions(keys.map((k) => /** @type {const} */ ([k, periodName("month", k)])))}
      </select>`;
  }

  if (model.period === "year") {
    return html`<label for="period-select" class="visually-hidden">Year</label>
      <select id="period-select" class="select period-picker__select">
        ${selectOptions(model.yearKeys.map((k) => /** @type {const} */ ([k, k])))}
      </select>`;
  }

  return html`<span class="period-picker__label">${isCurrent(key) ? "This week" : periodName("week", key)}</span>`;
};

export function mountHistoryBar() {
  const group = createCleanupGroup();
  const toggle = byId("period-toggle");
  const picker = byId("period-picker");
  const viewToggle = byId("data-view");

  group.add(
    effect(() => {
      const { period, periodKey, currentPeriodKey, firstPeriodKey } = model;

      render(toggle, segmentButtons(PERIODS, period, "history-period"));
      render(viewToggle, segmentButtons(VIEWS, ui.verifiedOnly ? "verified" : "all", "data-view"));

      if (!periodKey) return;

      render(
        picker,
        html`${actionButton("‹", "period-step", {
          className: "icon-btn icon-btn--ghost period-picker__step",
          value: -1,
          label: `Previous ${period}`,
          disabled: periodKey <= firstPeriodKey,
        })}
        ${select(periodKey)}
        ${actionButton("›", "period-step", {
          className: "icon-btn icon-btn--ghost period-picker__step",
          value: 1,
          label: `Next ${period}`,
          disabled: periodKey >= currentPeriodKey,
        })}`,
      );

      const el = picker.querySelector("select");

      if (el) el.value = periodKey;
    }),
  );

  /** @param {Event} event */
  const onChange = (event) => {
    if (event.target instanceof HTMLSelectElement) ui.periodSel = event.target.value;
  };

  picker.addEventListener("change", onChange);
  group.add(() => picker.removeEventListener("change", onChange));

  registerActions({
    "history-period": (el) => {
      const next = /** @type {Period} */ (el.dataset.value);

      if (next === model.period) return;

      // Keep looking at the same time: today when it's in view, else the start of the current selection.
      const anchor = periodAnchor(model.period, model.periodKey, ui.today, data.settings.grouping);
      const key = periodKeyOf(next, anchor, data.settings.grouping);

      batch(() => {
        ui.period = next;
        ui.periodSel = key === periodKeyOf(next, ui.today, data.settings.grouping) ? null : key;
      });
    },
    "period-step": (el) => {
      const key = stepPeriod(model.period, model.periodKey, el.dataset.value === "1" ? 1 : -1);

      ui.periodSel = key === model.currentPeriodKey ? null : key;
    },
    "data-view": (el) => {
      ui.verifiedOnly = el.dataset.value === "verified";
    },
  });

  return () => group.dispose();
}
