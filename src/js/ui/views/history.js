/** History list: day cards filtered by week, selected month, or year. */
import { effect, state } from "lume-js";
import { createCleanupGroup, repeat } from "lume-js/addons";
import { STATUS_LABEL } from "../../domain/constants.js";
import { addDays, groupKey, startOfWeekMonday } from "../../domain/dates.js";
import { weekdayBreakdown } from "../../domain/stats.js";
import { canToggleMatch, isVerified, predictEntry, resolveDay } from "../../domain/days.js";
import { isTime } from "../../domain/time.js";
import { formatDay, formatHours, formatTime, monthName, plural } from "../../lib/format.js";
import { model } from "../../state/model.js";
import { data, toggleMatch, ui, verifyAsPredicted } from "../../state/store.js";
import { registerActions } from "../actions.js";
import { segmentButtons } from "../components/segmented.js";
import { actionButton, DAY_BUTTON, editDayButton } from "../components/button.js";
import { badge } from "../components/badge.js";
import { emptyState } from "../components/empty-state.js";
import { statGrid } from "../components/stat-grid.js";
import { selectOptions } from "../components/select-options.js";
import { unverifiedMark } from "../components/star.js";
import { byId, html, render } from "../dom.js";

/** @import { Day, Settings } from "../../domain/types.js" */
/** @import { Breakdown } from "../../domain/stats.js" */
/** @import { HistoryFilter } from "../../state/store.js" */
/** @import { SafeHtml } from "../dom.js" */

const FILTER_OPTIONS = /** @type {const} */ ([
  ["week", "Week"],
  ["month", "Month"],
  ["all", "All"],
]);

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
      : day.status === "office"
        ? r.total === null
          ? "No hours"
          : "No times"
        : day.status === "holiday"
          ? (day.note ?? "Company holiday")
          : STATUS_LABEL[day.status];

  /** @type {Array<SafeHtml | string>} */
  const details = [];

  const office = day.status === "office";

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

  if (r.pto !== null) details.push(`PTO ${formatHours(r.pto)}${r.work !== null ? ` · worked ${formatHours(r.work)}` : ""}`);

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
      <div class="day-card__badges">${badge("No entry", "missing")}</div>
    </div>
    <p class="caption">Nothing logged, so it counts as absent. Add it if you were in.</p>
    <div class="cluster day-card__actions">${actionButton("Add", "fill-day", { className: `${DAY_BUTTON} btn--primary`, date })}</div>`;

/**
 * Day types over the weekdays in the filter.
 * @param {Breakdown} b
 * @returns {SafeHtml}
 */
const breakdownGrid = (b) =>
  statGrid([
    { label: "Workdays", value: b.workdays },
    { label: "Office", value: b.office },
    { label: "WFH", value: b.wfh },
    { label: "OOO", value: b.ooo },
    { label: b.ptoDays ? `PTO · ${plural(b.ptoDays, "day")}` : "PTO", value: formatHours(b.ptoHours) },
    { label: "Sick", value: b.sick },
    ...(b.pco ? [{ label: "PCO", value: b.pco }] : []),
    ...(b.holiday ? [{ label: "Holiday", value: b.holiday }] : []),
    ...(b.missing.length ? [{ label: "Absent", value: b.missing.length, className: "text-star" }] : []),
  ]);

export function mountHistory() {
  const group = createCleanupGroup();
  const filterEl = byId("history-filter");
  const caption = byId("history-caption");
  const yearFilter = byId("year-filter");
  const yearSelect = byId("year-select", HTMLSelectElement);
  const empty = byId("history-empty");
  const breakdownEl = byId("history-breakdown");

  /** @type {{ items: Array<{ key: string, html: SafeHtml }> }} */
  const initialList = { items: [] };
  const list = state(initialList);

  group.add(
    effect(() => {
      const { days, settings } = data;
      const { filter, yearSel, today } = ui;
      const { selKey } = model;

      render(filterEl, segmentButtons(FILTER_OPTIONS, filter, "history-filter"));

      const years = [...new Set(days.map((d) => d.date.slice(0, 4)))].sort().reverse();
      const fallbackYear = (selKey || today).slice(0, 4);

      const year =
        yearSel === "all" || (yearSel && years.includes(yearSel)) ? yearSel : years.includes(fallbackYear) ? fallbackYear : "all";

      render(yearSelect, selectOptions([["all", "All years"], ...years.map((y) => /** @type {const} */ ([y, y]))]));

      yearSelect.value = year;
      yearFilter.hidden = filter !== "all";

      /** @type {(date: string) => boolean} */
      let inRange = () => true;

      if (filter === "week") {
        const start = startOfWeekMonday(today);
        const end = addDays(start, 6);

        inRange = (date) => date >= start && date <= end;
        caption.textContent = `${formatDay(start, { year: false })} – ${formatDay(end, { year: false })}`;
      } else if (filter === "month") {
        inRange = (date) => groupKey(date, settings.grouping) === selKey;
        caption.textContent = selKey ? monthName(selKey) : "";
      } else if (year !== "all") {
        inRange = (date) => date.startsWith(year);
      }

      let rows = days.filter((d) => inRange(d.date));

      if (filter === "all") caption.textContent = plural(rows.length, "day");

      const breakdown = weekdayBreakdown(days, settings, ui.verifiedOnly ? model.coverage : today, inRange);

      render(breakdownEl, breakdown.workdays ? breakdownGrid(breakdown) : html``);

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
      if (filter !== "all") {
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

  const onYearChange = () => {
    ui.yearSel = yearSelect.value;
  };

  yearSelect.addEventListener("change", onYearChange);
  group.add(() => yearSelect.removeEventListener("change", onYearChange));

  registerActions({
    "history-filter": (el) => {
      ui.filter = /** @type {HistoryFilter} */ (el.dataset.value);
    },
    "verify-day": (el) => verifyAsPredicted([el.dataset.date ?? ""]),
    "toggle-match": (el) => toggleMatch(el.dataset.date ?? ""),
  });

  return () => group.dispose();
}
