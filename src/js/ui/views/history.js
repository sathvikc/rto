/** History list: day cards filtered by week, selected month, or year. */
import { effect, state } from "lume-js";
import { createCleanupGroup, repeat } from "lume-js/addons";
import { STATUS_LABEL } from "../../domain/constants.js";
import { periodIncludes } from "../../domain/stats.js";
import { canToggleMatch, isVerified, isWorkDay, predictEntry, resolveDay } from "../../domain/days.js";
import { isTime } from "../../domain/time.js";
import { formatDay, formatHours, formatTime, formatKinds, plural } from "../../lib/format.js";
import { model } from "../../state/model.js";
import { data, toggleMatch, ui, verifyAsPredicted } from "../../state/store.js";
import { registerActions } from "../actions.js";
import { actionButton, DAY_BUTTON, editDayButton } from "../components/button.js";
import { badge } from "../components/badge.js";
import { emptyState } from "../components/empty-state.js";
import { unverifiedMark } from "../components/star.js";
import { byId, html, render } from "../dom.js";

/** @import { Day, Settings } from "../../domain/types.js" */
/** @import { SafeHtml } from "../dom.js" */

/**
 * @param {Day} day
 * @param {Settings} settings
 * @param {string} today
 * @returns {SafeHtml}
 */
function dayCard(day, settings, today) {
  const r = resolveDay(day, settings);
  const { recorded: rec, actual: act } = day;
  const isPast = day.date <= today;
  const unverified = !r.verified && !r.open && isPast;

  const shown = r.verified && act && (act.start || act.end) ? act : rec;

  const timeLine =
    shown && (shown.start || shown.end)
      ? `${formatTime(shown.start)} → ${r.open ? "…" : formatTime(shown.end)}`
      : isWorkDay(day)
        ? r.total === null
          ? "No hours"
          : "No times"
        : day.status === "holiday"
          ? (day.note ?? "Company holiday")
          : STATUS_LABEL[day.status];

  /** @type {Array<SafeHtml | string>} */
  const details = [];

  const office = isWorkDay(day);

  if (office && r.verified && act) {
    const punchedDiffers = rec && isTime(rec.start) && isTime(rec.end) && (rec.start !== act.start || rec.end !== act.end);

    details.push(
      html`<span class="text-ok">✓ Timesheet</span
        >${punchedDiffers && rec && ` · you punched ${formatTime(rec.start)} → ${formatTime(rec.end)}`}`,
    );

    // Where the timesheet didn't round the way the rules predict.
    if (rec && isTime(rec.start) && isTime(rec.end)) {
      const p = predictEntry(rec, settings);

      const off = [p?.start !== act.start && `in ${formatTime(p?.start)}`, p?.end !== act.end && `out ${formatTime(p?.end)}`].filter(
        Boolean,
      );

      if (off.length) details.push(html`<span class="text-star">Not as predicted (${off.join(", ")})</span>`);
    }
  } else if (rec && isTime(rec.start) && isTime(rec.end)) {
    const p = predictEntry(rec, settings);

    details.push(
      `Predicted ${formatTime(p?.start)} → ${formatTime(p?.end)} · ${formatHours(p?.hours)} · ${isPast ? "not verified" : "planned"}`,
    );
  } else if (r.open) {
    details.push("Hours are calculated at clock-out");
  } else if (office && isPast) {
    details.push("Not verified");
  }

  if (day.status === "holiday" && day.observedFrom) details.push(`Observed for ${formatDay(day.observedFrom, { year: false })}`);

  const kinds = formatKinds(r.kinds);

  if (kinds) details.push(`${kinds}${r.work !== null ? ` · worked ${formatHours(r.work)}` : ""}`);

  const star = unverified && unverifiedMark();

  return html` <div class="cluster cluster--between cluster--top">
      <h3 class="day-card__date">${formatDay(day.date)}</h3>
      <div class="day-card__badges">
        ${day.date === today && badge("Today")} ${day.status !== "office" && badge(STATUS_LABEL[day.status], day.status)}
        ${r.open && badge("In progress", "open")}
      </div>
    </div>
    <div class="cluster cluster--between cluster--baseline">
      <p class="day-card__times">${timeLine}</p>
      ${r.total !== null ? html`<span class="day-card__hours">${formatHours(r.total, 1)}${star}</span>` : star}
    </div>
    ${details.map((d) => html`<p class="caption">${d}</p>`)}
    ${day.note && day.status !== "holiday" && html`<p class="day-card__note text-small">${day.note}</p>`}
    <div class="cluster day-card__actions">
      ${editDayButton(day.date)}
      ${
        isPast &&
        canToggleMatch(day) &&
        actionButton(r.verified ? "✓ Matched" : "Matches?", "toggle-match", {
          className: `${DAY_BUTTON} btn--toggle`,
          date: day.date,
          pressed: r.verified,
          title: r.verified ? "Matches the timesheet. Tap to undo." : "Mark as matching the timesheet",
        })
      }
      ${actionButton("Delete", "ask-delete", { className: `${DAY_BUTTON} text-danger`, date: day.date })}
    </div>`;
}

/**
 * A weekday with nothing logged: counts as absent until it's filled in.
 * @param {string} date
 * @returns {SafeHtml}
 */
const missingCard = (date) =>
  html`<div class="cluster cluster--between cluster--top">
      <h3 class="day-card__date">${formatDay(date)}</h3>
      <div class="day-card__badges">${badge("Not available", "missing")}</div>
    </div>
    <p class="caption">Nothing logged, so it counts as absent. Add it if you were in.</p>
    <div class="cluster day-card__actions">${actionButton("Add", "fill-day", { className: `${DAY_BUTTON} btn--primary`, date })}</div>`;

export function mountHistory() {
  const group = createCleanupGroup();
  const caption = byId("history-caption");
  const empty = byId("history-empty");

  /** @type {{ items: Array<{ key: string, html: SafeHtml }> }} */
  const initialList = { items: [] };
  const list = state(initialList);

  group.add(
    effect(() => {
      const { days, settings } = data;
      const { today } = ui;
      const { period, periodKey, breakdown } = model;

      if (!periodKey) return;

      // The bar at the top picks the week, month or year.
      const inRange = periodIncludes(period, periodKey, settings.grouping);

      let rows = days.filter((d) => inRange(d.date));

      caption.textContent = plural(rows.length, "day");

      // "Verified only" shows what the latest timesheet covers: verified
      // days up to its coverage date.
      if (ui.verifiedOnly) {
        const coverage = model.coverage;
        const shown = rows.filter((d) => d.date <= coverage && isVerified(d));
        const hidden = rows.length - shown.length;

        rows = shown;

        if (hidden)
          caption.textContent = `${caption.textContent} · ${plural(hidden, "day")} hidden (unverified or after ${formatDay(coverage, { year: false })})`;
      }

      /** @type {Array<{ key: string, html: SafeHtml }>} */
      const items = rows.map((d) => ({ key: d.date, html: dayCard(d, settings, today) }));

      // Show gaps as cards in a week or month, so they're one tap to fill in.
      // (A blank Office record already has its own card.)
      if (period !== "year" && breakdown) {
        const logged = new Set(rows.map((d) => d.date));

        for (const date of breakdown.missing) if (!logged.has(date)) items.push({ key: `missing-${date}`, html: missingCard(date) });

        items.sort((a, b) => b.key.slice(-10).localeCompare(a.key.slice(-10)));
      }

      list.items = items;

      render(
        empty,
        items.length
          ? html``
          : emptyState({ text: days.length ? "No days in this range." : "Nothing here yet. Clock in, or tap + Add day." }),
      );
    }),
  );

  group.add(
    repeat(byId("history"), list, "items", {
      key: (item) => item.key,
      element: "article",
      render: (item, el) => {
        el.className = "card day-card";
        render(el, item.html);
      },
    }),
  );

  registerActions({
    "verify-day": (el) => verifyAsPredicted([el.dataset.date ?? ""]),
    "toggle-match": (el) => toggleMatch(el.dataset.date ?? ""),
  });

  return () => group.dispose();
}
