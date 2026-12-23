/** Home: the current month at a glance. Month-end planning is in History. */
import { effect } from "lume-js";
import { formatHours, formatPercent, monthName, plural } from "../../lib/format.js";
import { model } from "../../state/model.js";
import { data } from "../../state/store.js";
import { statGrid } from "../components/stat-grid.js";
import { actionButton } from "../components/button.js";
import { starNote, unverifiedMark } from "../components/star.js";
import { byId, html, render } from "../dom.js";

export function mountMonthCard() {
  const card = byId("month-card");

  return effect(() => {
    const { currentKey, currentStat: st } = model;
    const { target } = data.settings;

    if (!currentKey) return;

    const onTrack = st?.avg != null && st.avg >= target;

    render(
      card,
      html`<header class="cluster cluster--between cluster--baseline">
          <h2 class="month-card__title">${monthName(currentKey)}</h2>
          ${actionButton("Details", "go-history", { className: "link-btn text-small" })}
        </header>

        ${statGrid([
          {
            label: "Average",
            value: html`${formatHours(st?.avg, 1)}${!!st?.unverifiedAvg && unverifiedMark()}`,
            className: onTrack ? "text-ok" : "",
          },
          { label: "Presence", value: formatPercent(st?.presencePct) },
          { label: "Office days", value: st?.counted ?? 0 },
        ])}
        <p class="caption">Through today. ${!!st?.unverifiedAvg && starNote(`${plural(st.unverifiedAvg, "day")} not verified.`)}</p>`,
    );
  });
}
