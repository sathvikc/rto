/** Row of small labelled figures (Average · Presence · Office days …). */
import { html } from "../dom.js";
import { actionButton } from "./button.js";

/** @import { SafeHtml } from "../dom.js" */

/**
 * @typedef {object} Stat
 * @property {string} label
 * @property {string | number | SafeHtml} value
 * @property {string} [className]  e.g. "text-ok"
 * @property {string} [action]     Makes the value a button that runs this action (e.g. to show details).
 * @property {boolean} [pressed]   With `action`: whether its details are shown.
 */

/** @param {Stat[]} stats */
export const statGrid = (stats) =>
  html`<dl class="stat-grid">
    ${stats.map(
      (s) =>
        html`<div class="stat-grid__item${s.action ? " stat-grid__item--action" : ""}">
          <dt>${s.label}</dt>
          <dd class="${s.className ?? ""}">
            ${s.action ? actionButton(html`${s.value} <span aria-hidden="true">›</span>`, s.action, { className: "stat-grid__btn", pressed: s.pressed, label: `${s.label}: ${s.value}` }) : s.value}
          </dd>
        </div>`,
    )}
  </dl>`;
