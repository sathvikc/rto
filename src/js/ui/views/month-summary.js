/** History tab: month picker and that month's summary. */
import { batch, effect, state } from "lume-js";
import { createCleanupGroup } from "lume-js/addons";
import { groupKey } from "../../domain/dates.js";
import { weekdayBreakdown } from "../../domain/stats.js";
import { formatDay, formatHours, formatPercent, monthName, plural } from "../../lib/format.js";
import { model } from "../../state/model.js";
import { data, ui } from "../../state/store.js";
import { registerActions } from "../actions.js";
import { statGrid } from "../components/stat-grid.js";
import { segmentButtons } from "../components/segmented.js";
import { actionButton } from "../components/button.js";
import { selectOptions } from "../components/select-options.js";
import { starNote, unverifiedMark } from "../components/star.js";
import { byId, html, render } from "../dom.js";

export function mountMonthSummary() {
  const group = createCleanupGroup();
  const select = byId("month-select", HTMLSelectElement);
  const summary = byId("month-summary");
  const viewToggle = byId("data-view");

  /** Whether the "Not available" days are listed. */
  const view = state({ showMissing: false });

  registerActions({
    "data-view": (el) => {
      ui.verifiedOnly = el.dataset.value === "verified";
    },
    "toggle-missing": () => {
      view.showMissing = !view.showMissing;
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
      const showMissing = view.showMissing && b.missing.length > 0;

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
            { label: "OOO", value: b.ooo },
            { label: "PTO", value: b.ptoDays ? `${formatHours(b.ptoHours)} · ${b.ptoDays}d` : formatHours(b.ptoHours) },
            { label: "Sick", value: b.sick },
            ...(b.pco ? [{ label: "PCO", value: b.pco }] : []),
            ...(b.holiday ? [{ label: "Holiday", value: b.holiday }] : []),
            ...(b.missing.length
              ? [
                  {
                    label: "Not available",
                    value: b.missing.length,
                    className: "text-star",
                    action: "toggle-missing",
                    pressed: showMissing,
                  },
                ]
              : []),
          ])}
          ${
            showMissing &&
            html`<ul class="day-list text-small" aria-label="Not available days">
              ${b.missing.map((date) => html`<li>${formatDay(date, { year: false })}</li>`)}
            </ul>`
          }
          ${!!st?.denom && html`<p class="caption">${st.present} of ${st.denom} weekdays present in the weeks logged.</p>`}
          ${
            !!st?.unverified &&
            html`<p class="caption">${starNote(`${plural(st.unverified, "day")} not verified against the timesheet.`)}</p>`
          }
          ${pendingNote} ${compare}`,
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
