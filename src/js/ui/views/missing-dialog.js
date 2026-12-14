/** "Not available" sheet: a month's weekdays with nothing logged, one tap to fill each in. */
import { effect, state } from "lume-js";
import { monthName, plural } from "../../lib/format.js";
import { openDialog } from "../dialogs.js";
import { addDayList } from "../components/add-day-list.js";
import { byId, html, render } from "../dom.js";

const view = state({ key: "", dates: /** @type {string[]} */ ([]) });

/**
 * Open the sheet for a month.
 * @param {string} key    Group month "YYYY-MM".
 * @param {string[]} dates
 */
export function openMissingDays(key, dates) {
  view.key = key;
  view.dates = [...dates].reverse();
  openDialog(byId("missing-dialog", HTMLDialogElement));
}

export function mountMissingDialog() {
  const body = byId("missing-body");

  return effect(() => {
    const { key, dates } = view;

    if (!key) return;

    render(
      body,
      html`<p class="field__hint">
          ${monthName(key)}: ${plural(dates.length, "weekday")} with nothing logged, so ${dates.length === 1 ? "it counts" : "they count"}
          as absent. Add any day you were in, or mark it WFH, OOO or PCO.
        </p>
        ${addDayList(dates)}`,
    );
  });
}
