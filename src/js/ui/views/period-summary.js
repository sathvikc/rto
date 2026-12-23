/** History tab: the selected week, month or year at a glance. */
import { effect } from "lume-js";
import { startOfWeekSunday } from "../../domain/dates.js";
import { OFF_KINDS } from "../../domain/days.js";
import { periodIncludes } from "../../domain/stats.js";
import { OFF_LABEL, formatDateRange, formatDay, formatHours, formatPercent, monthLong, periodName, plural } from "../../lib/format.js";
import { model } from "../../state/model.js";
import { data, ui, updateSettings } from "../../state/store.js";
import { registerActions } from "../actions.js";
import { statGrid } from "../components/stat-grid.js";
import { actionButton } from "../components/button.js";
import { starNote, unverifiedMark } from "../components/star.js";
import { byId, html, render } from "../dom.js";
import { openMissingDays } from "./missing-dialog.js";

const MAX_WORKDAYS = 31;

/**
 * The current month's plan to month end: the average needed on each office
 * day left, with a stepper to correct how many there are.
 */
function monthEndPlan() {
  const { currentKey, needed, left, autoLeft, autoLeftDates } = model;
  const { target, workdaysOverride } = data.settings;
  const overridden = workdaysOverride?.key === currentKey;

  // A tracking month can run into the next calendar month: say so, or the
  // count looks wrong ("Includes Dec 1–4: that week starts Nov 29").
  const spill = autoLeftDates.filter((d) => d.slice(0, 7) !== currentKey);

  const spillNote =
    spill.length > 0 && !overridden
      ? `Includes ${formatDateRange(spill[0], spill[spill.length - 1])}: that week starts ${formatDay(startOfWeekSunday(spill[0]), { year: false })}, so it counts toward ${monthLong(currentKey)}.`
      : "";

  return html`<div class="cluster cluster--between cluster--top month-plan">
      <div>
        <p class="caption">Needed per day to month end</p>
        <p class="figure">${formatHours(needed, 1)}</p>
      </div>
      <div class="text-end">
        <p class="caption">Office days left</p>
        <div class="stepper">
          ${actionButton("−", "workdays-dec", { className: "icon-btn icon-btn--small", label: "Fewer office days left" })}
          <output class="stepper__value" aria-live="polite">${left}</output>
          ${actionButton("+", "workdays-inc", { className: "icon-btn icon-btn--small", label: "More office days left" })}
        </div>
        ${overridden && actionButton(`Reset to ${autoLeft}`, "workdays-reset", { className: "link-btn text-small" })}
      </div>
    </div>
    <p class="caption">
      ${left > 0 ? `To finish the month at ${target}h over ${plural(left, "more office day")}.` : "No office days left this month."}
    </p>
    ${spillNote && html`<p class="caption">${spillNote}</p>`}`;
}

export function mountPeriodSummary() {
  const summary = byId("period-summary");

  /** @param {number} value */
  const setWorkdays = (value) =>
    updateSettings({ workdaysOverride: { key: model.currentKey, value: Math.max(0, Math.min(MAX_WORKDAYS, value)) } });

  registerActions({
    "workdays-dec": () => setWorkdays(model.left - 1),
    "workdays-inc": () => setWorkdays(model.left + 1),
    "workdays-reset": () => updateSettings({ workdaysOverride: null }),
    "show-missing": () => openMissingDays(periodName(model.period, model.periodKey), model.breakdown?.missing ?? []),
  });

  return effect(() => {
    const { selStat: st, selStatOther: other, period, periodKey, currentPeriodKey, coverage, breakdown: b } = model;
    const verifiedOnly = ui.verifiedOnly;
    const { target, grouping } = data.settings;

    if (!periodKey || !b) return;

    const isCurrent = periodKey === currentPeriodKey;
    const through = formatDay(coverage, { year: false });

    // In the dashboard view, covered days you haven't matched yet count as
    // absent: say so, since matching them is what makes the numbers agree.
    const inPeriod = periodIncludes(period, periodKey, grouping);
    const pending = verifiedOnly ? model.toVerify.filter((d) => inPeriod(d.date)).length : 0;

    const pendingNote =
      pending > 0 &&
      html`<p class="caption">
        ${starNote(`${plural(pending, "day")} through ${through} not matched yet; counted as absent here.`)}
        ${actionButton("Review", "open-verify", { className: "link-btn" })}
      </p>`;

    // The other view's numbers, so a mismatch with the timesheet stands out.
    const differs = other && st && (other.avg?.toFixed(1) !== st.avg?.toFixed(1) || other.presencePct !== st.presencePct);

    const compare =
      differs &&
      other &&
      html`<p class="compare">
        ${verifiedOnly ? "All days" : `Verified through ${through}`}: <strong>${formatHours(other.avg, 1)}</strong> avg ·
        <strong>${formatPercent(other.presencePct)}</strong> presence
      </p>`;

    const verdict =
      st?.avg == null
        ? ""
        : st.avg >= target
          ? `At or above the ${target}h target.`
          : `${formatHours(target - st.avg, 1)} under the ${target}h target${isCurrent ? " so far" : ""}.`;

    // Whole hours once the total is large (a year), so the stat stays on one line.
    /** @param {number} h */
    const hours = (h) => formatHours(h, h >= 100 ? 0 : undefined);

    render(
      summary,
      html`${verifiedOnly && html`<p class="caption">Verified, through ${through}</p>`}
        <p class="figure">${formatHours(st?.avg, 1)}${!!st?.unverifiedAvg && unverifiedMark()}</p>
        <p class="caption">${verdict}</p>
        ${statGrid([
          { label: "Office days", value: b.office },
          {
            label: "Presence",
            value: html`${formatPercent(st?.presencePct)}${!!st?.denom && html`<span class="stat-grid__sub">${st.present}/${st.denom}</span>`}`,
          },
          // Other day types only when they happened: fewer boxes, same facts.
          ...(b.wfh ? [{ label: "WFH", value: b.wfh }] : []),
          // Hours off by kind (full and partial days), each with its day count.
          ...OFF_KINDS.filter((k) => b.leave[k].days).map((k) => ({
            label: OFF_LABEL[k],
            value: html`${hours(b.leave[k].hours)}<span class="stat-grid__sub">${plural(b.leave[k].days, "day")}</span>`,
          })),
          ...(b.holiday ? [{ label: "Holiday", value: b.holiday }] : []),
          ...(b.missing.length
            ? [{ label: "Not available", value: b.missing.length, className: "text-star", action: "show-missing" }]
            : []),
        ])}
        ${!!st?.unverified && html`<p class="caption">${starNote(`${plural(st.unverified, "day")} not verified against the timesheet.`)}</p>`}
        ${pendingNote} ${compare} ${period === "month" && isCurrent && !verifiedOnly && monthEndPlan()}`,
    );
  });
}
