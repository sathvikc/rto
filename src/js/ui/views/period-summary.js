/** History tab: the selected week, month or year at a glance. */
import { effect } from "lume-js";
import { periodIncludes } from "../../domain/stats.js";
import { formatDay, formatHours, formatPercent, periodName, plural } from "../../lib/format.js";
import { model } from "../../state/model.js";
import { data, ui } from "../../state/store.js";
import { registerActions } from "../actions.js";
import { statGrid } from "../components/stat-grid.js";
import { actionButton } from "../components/button.js";
import { starNote, unverifiedMark } from "../components/star.js";
import { byId, html, render } from "../dom.js";
import { openMissingDays } from "./missing-dialog.js";

/** @type {Readonly<Record<string, string>>} */
const THIS = { week: "This week", month: "This month", year: "This year" };

export function mountPeriodSummary() {
  const summary = byId("period-summary");

  registerActions({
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
    const pto = formatHours(b.ptoHours, b.ptoHours >= 100 ? 0 : undefined);
    const scope = period === "month" ? ` · ${grouping} month` : "";

    render(
      summary,
      html`<p class="caption">
          ${isCurrent ? THIS[period] : periodName(period, periodKey)}${scope}${verifiedOnly ? ` · verified, through ${through}` : ""}
        </p>
        <p class="figure">${formatHours(st?.avg, 1)}${!!st?.unverifiedAvg && unverifiedMark()}</p>
        <p class="caption">${verdict}</p>
        ${statGrid([
          { label: "Office days", value: b.office },
          { label: "Presence", value: formatPercent(st?.presencePct) },
          { label: "WFH", value: b.wfh },
          { label: "OOO", value: b.ooo },
          { label: "PTO", value: b.ptoDays ? `${pto} · ${b.ptoDays}d` : pto },
          { label: "Sick", value: b.sick },
          ...(b.pco ? [{ label: "PCO", value: b.pco }] : []),
          ...(b.holiday ? [{ label: "Holiday", value: b.holiday }] : []),
          ...(b.missing.length
            ? [{ label: "Not available", value: b.missing.length, className: "text-star", action: "show-missing" }]
            : []),
        ])}
        ${!!st?.denom && html`<p class="caption">${st.present} of ${st.denom} weekdays present in the weeks logged.</p>`}
        ${!!st?.unverified && html`<p class="caption">${starNote(`${plural(st.unverified, "day")} not verified against the timesheet.`)}</p>`}
        ${pendingNote} ${compare}`,
    );
  });
}
