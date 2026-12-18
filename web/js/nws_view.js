/** NWS exact-coordinate hourly point forecast and alerts renderer */

import { getBrowserTimezone, isNationwideScope } from "./scope.js?v=90";
import { escapeHtml } from "./weather_view.js?v=90";

function fmtHour(isoStr, tzName) {
  if (!isoStr) return "--";
  const fallbackTz = isNationwideScope() ? getBrowserTimezone() : "America/New_York";
  try {
    const d = new Date(isoStr);
    return d.toLocaleTimeString("en-US", {
      timeZone: tzName || fallbackTz,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return isoStr.slice(11, 16);
  }
}

export function renderNwsPanel(nws, _windsAloft, tzName) {
  const officeTag = document.getElementById("nws-office-tag");
  const container = document.getElementById("nws-container");

  if (nws && (nws.outside_us_coverage || nws.status === "outside_us")) {
    officeTag.textContent = "OUTSIDE US NWS";
    container.innerHTML = `<div class="comparison-note" style="border-left-color: var(--caution);"><strong>Outside US NWS Coverage:</strong> Coordinates are outside the 50 US states and US territories. Global METAR, TAF, Windy.com, and Open-Meteo Winds Aloft remain active.</div>`;
    return;
  }

  if (!nws || nws.status === "error") {
    officeTag.textContent = "UNAVAILABLE";
    container.innerHTML = `<p class="muted">NWS point forecast unavailable. Verify at <a href="https://www.weather.gov" target="_blank" rel="noopener">weather.gov</a>.</p>`;
    return;
  }

  const fallbackTz = isNationwideScope() ? getBrowserTimezone() : "America/New_York";
  const effectiveTz = tzName || nws.time_zone || fallbackTz;
  officeTag.textContent = `${nws.location_name || ""} (${nws.grid_office || "NWS"})`;

  const alerts = nws.alerts || [];
  const alertsHtml = alerts.length
    ? alerts
        .map(
          (a) => `
          <div class="alert-banner" style="margin:0 0 10px;">
            <strong>${escapeHtml(a.event)}</strong> (${escapeHtml(a.severity || "Alert")}): ${escapeHtml(a.headline || "")}
          </div>`
        )
        .join("")
    : `<div class="muted" style="margin-bottom:8px;">No active NWS watches, warnings, or advisories at exact coordinates.</div>`;

  const hourly = nws.hourly || [];
  const rowsHtml = hourly
    .slice(0, 10)
    .map((h) => {
      const windKt =
        h.wind_speed_kt != null
          ? h.wind_gust_kt != null
            ? `${h.wind_speed_kt}–${h.wind_gust_kt} kt`
            : `${h.wind_speed_kt} kt`
          : "--";
      const pop = h.pop_pct ?? 0;
      const isStorm = /thunder|t-storm/i.test(h.short_forecast || "");
      const popTag = isStorm
        ? `<span class="tag tag-danger">${pop}% · STORM</span>`
        : pop >= 40
        ? `<span class="tag tag-caution">${pop}%</span>`
        : `<span class="mono">${pop}%</span>`;

      return `
        <tr>
          <td class="mono">${escapeHtml(fmtHour(h.start_time, effectiveTz))}</td>
          <td class="mono">${escapeHtml(h.wind_dir || "")} ${escapeHtml(windKt)} <span class="muted">(${escapeHtml(h.wind_speed_raw || "")})</span></td>
          <td>${popTag}</td>
          <td class="mono">${h.temp_f != null ? `${h.temp_f}°F` : "--"}</td>
          <td>${escapeHtml(h.short_forecast || "--")}</td>
        </tr>
      `;
    })
    .join("");

  container.innerHTML = `
    ${alertsHtml}
    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Local Time</th>
            <th>Point Wind</th>
            <th>Precip</th>
            <th>Temp</th>
            <th>Forecast</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}
