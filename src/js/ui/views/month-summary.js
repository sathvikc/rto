/** History tab: month picker and that month's summary. */
import { batch, effect } from "lume-js";
import { createCleanupGroup } from "lume-js/addons";
import { groupKey, startOfWeekSunday } from "../../domain/dates.js";
import { OFF_KINDS } from "../../domain/days.js";
import { weekdayBreakdown } from "../../domain/stats.js";
import { OFF_LABEL, formatDateRange, formatDay, formatHours, formatPercent, monthLong, monthName, plural } from "../../lib/format.js";
import { model } from "../../state/model.js";
import { data, ui, updateSettings } from "../../state/store.js";
import { registerActions } from "../actions.js";
import { statGrid } from "../components/stat-grid.js";
import { segmentButtons } from "../components/segmented.js";
import { actionButton } from "../components/button.js";
import { selectOptions } from "../components/select-options.js";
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

export function mountMonthSummary() {
  const group = createCleanupGroup();
  const select = byId("month-select", HTMLSelectElement);
  const summary = byId("month-summary");
  const viewToggle = byId("data-view");

  /** @param {number} value */
  const setWorkdays = (value) =>
    updateSettings({ workdaysOverride: { key: model.currentKey, value: Math.max(0, Math.min(MAX_WORKDAYS, value)) } });

  registerActions({
    "workdays-dec": () => setWorkdays(model.left - 1),
    "workdays-inc": () => setWorkdays(model.left + 1),
    "workdays-reset": () => updateSettings({ workdaysOverride: null }),
    "data-view": (el) => {
      ui.verifiedOnly = el.dataset.value === "verified";
    },
    "show-missing": () => {
      const { selKey, coverage } = model;
      const { days, settings } = data;
      const upTo = ui.verifiedOnly ? coverage : ui.today;

      openMissingDays(selKey, weekdayBreakdown(days, settings, upTo, (d) => groupKey(d, settings.grouping) === selKey).missing);
    },
  });

  group.add(
    effect(() => {
      const { monthKeys, selKey } = model;

      render(select, selectOptions(monthKeys.map((k) => /** @type {const} */ ([k, monthName(k)]))));
      select.value = selKey;
    }),
  );

  group.add(
    effect(() => {
      const { selStat: st, selStatOther: other, selKey, currentKey, coverage } = model;
      const verifiedOnly = ui.verifiedOnly;

      render(
        viewToggle,
        segmentButtons(
          [
            ["all", "All days"],
            ["verified", "Verified only"],
          ],
          verifiedOnly ? "verified" : "all",
          "data-view",
        ),
      );

      // In the dashboard view, covered days you haven't matched yet count as
      // absent: say so, since matching them is what makes the numbers agree.
      const pending = verifiedOnly ? model.toVerify.filter((d) => groupKey(d.date, data.settings.grouping) === selKey).length : 0;

      const pendingNote = pending
        ? html`<p class="caption">
            ${starNote(`${plural(pending, "day")} through ${formatDay(coverage, { year: false })} not matched yet; counted as absent here.`)}
            ${actionButton("Review", "open-verify", { className: "link-btn" })}
          </p>`
        : "";

      // The other view's numbers, so a mismatch with the timesheet stands out.
      const differs = other && st && (other.avg?.toFixed(1) !== st.avg?.toFixed(1) || other.presencePct !== st.presencePct);
      const otherLabel = verifiedOnly ? "All days" : `Verified through ${formatDay(coverage, { year: false })}`;

      const compare =
        differs && other
          ? html`<p class="compare">
              ${otherLabel}: <strong>${formatHours(other.avg, 1)}</strong> avg ·
              <strong>${formatPercent(other.presencePct)}</strong> presence
            </p>`
          : "";

      const { settings } = data;
      const { target, grouping } = settings;

      if (!selKey) return;

      // Day types over the month's weekdays: the same days presence counts.
      const b = weekdayBreakdown(data.days, settings, verifiedOnly ? coverage : ui.today, (date) => groupKey(date, grouping) === selKey);

      const verdict =
        st?.avg == null
          ? ""
          : st.avg >= target
            ? `At or above the ${target}h target.`
            : `${formatHours(target - st.avg, 1)} under the ${target}h target${selKey === currentKey ? " so far" : ""}.`;

      render(
        summary,
        html`<p class="caption">
            ${selKey === currentKey ? "This month" : monthName(selKey)} · ${grouping}
            month${verifiedOnly ? ` · verified, through ${formatDay(coverage, { year: false })}` : ""}
          </p>
          <p class="figure">${formatHours(st?.avg, 1)}${!!st?.unverifiedAvg && unverifiedMark()}</p>
          <p class="caption">${verdict}</p>
          ${statGrid([
            { label: "Office days", value: b.office },
            { label: "Presence", value: formatPercent(st?.presencePct) },
            { label: "WFH", value: b.wfh },
            ...OFF_KINDS.filter((k) => k !== "pco" || b.leave.pco.days).map((k) => ({
              label: OFF_LABEL[k],
              value: b.leave[k].days ? `${b.leave[k].days}d · ${formatHours(b.leave[k].hours)}` : 0,
            })),
            ...(b.holiday ? [{ label: "Holiday", value: b.holiday }] : []),
            ...(b.missing.length
              ? [
                  {
                    label: "Not available",
                    value: b.missing.length,
                    className: "text-star",
                    action: "show-missing",
                  },
                ]
              : []),
          ])}
          ${!!st?.denom && html`<p class="caption">${st.present} of ${st.denom} weekdays present in the weeks logged.</p>`}
          ${
            !!st?.unverified &&
            html`<p class="caption">${starNote(`${plural(st.unverified, "day")} not verified against the timesheet.`)}</p>`
          }
          ${pendingNote} ${compare} ${selKey === currentKey && !verifiedOnly && monthEndPlan()}`,
      );
    }),
  );

  const onChange = () =>
    batch(() => {
      ui.monthSel = select.value;
      ui.yearSel = null;
    });

  select.addEventListener("change", onChange);
  group.add(() => select.removeEventListener("change", onChange));

  return () => group.dispose();
}
