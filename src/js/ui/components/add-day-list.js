/** Rows of dates with nothing logged, each with an Add button (review sheet, Not available sheet). */
import { formatDay } from "../../lib/format.js";
import { html } from "../dom.js";
import { actionButton, DAY_BUTTON } from "./button.js";

/**
 * @param {string[]} dates "YYYY-MM-DD", in the order to show
 */
export const addDayList = (dates) =>
  html`<ul class="stack verify-list">
    ${dates.map(
      (date) =>
        html`<li class="cluster cluster--between verify-list__row">
          <strong>${formatDay(date, { year: false })}</strong>
          ${actionButton("Add", "fill-day", { className: `${DAY_BUTTON} btn--primary`, date })}
        </li>`,
    )}
  </ul>`;
