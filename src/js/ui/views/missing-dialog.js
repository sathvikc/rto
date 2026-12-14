/** "Not available" sheet: a month's weekdays with nothing logged, one tap to fill each in. */
import { effect, state } from "lume-js";
import { plural } from "../../lib/format.js";
import { openDialog } from "../dialogs.js";
import { addDayList } from "../components/add-day-list.js";
import { byId, html, render } from "../dom.js";

const view = state({ title: "", dates: /** @type {string[]} */ ([]) });

/**
 * Open the sheet for a period.
 * @param {string} title  e.g. "Oct 2026"
 * @param {string[]} dates
 */
export function openMissingDays(title, dates) {
  view.title = title;
  view.dates = [...dates].reverse();
  openDialog(byId("missing-dialog", HTMLDialogElement));
}

export function mountMissingDialog() {
  const body = byId("missing-body");

  return effect(() => {
    const { title, dates } = view;

    if (!title) return;

    render(
      body,
      html`<p class="field__hint">
          ${title}: ${plural(dates.length, "weekday")} with nothing logged, so ${dates.length === 1 ? "it counts" : "they count"} as absent.
          Add any day you were in, or mark it WFH, OOO or PCO.
        </p>
        ${addDayList(dates)}`,
    );
  });
}
