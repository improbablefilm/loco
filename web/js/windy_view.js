/** Windy.com surface wind, gust, rain/thunder & cloud layer embed synchronized to active coordinates */

import { escapeHtml } from "./weather_view.js?v=87";

const OVERLAYS = [
  { id: "wind", label: "Wind (kt)" },
  { id: "gust", label: "Wind Gusts" },
  { id: "rain", label: "Rain / Thunder" },
  { id: "clouds", label: "Clouds" },
];

let currentOverlay = "wind";
let lastRenderedKey = null;

export function renderWindyPanel(lat, lon, label) {
  const container = document.getElementById("windy-container");
  const fullLink = document.getElementById("windy-fullscreen-link");
  if (!container) return;

  const latFixed = Number(lat).toFixed(4);
  const lonFixed = Number(lon).toFixed(4);
  const fullUrl = `https://www.windy.com/${latFixed}/${lonFixed}?${currentOverlay},${latFixed},${lonFixed},11`;

  if (fullLink) {
    fullLink.href = fullUrl;
  }

  const online = navigator.onLine !== false;
  const key = `${latFixed},${lonFixed},${currentOverlay},${online}`;
  if (key === lastRenderedKey && container.querySelector(".windy-frame-wrap")) {
    return;
  }
  lastRenderedKey = key;

  const controlsHtml = `
    <div class="windy-toolbar">
      <div class="filter-bar" style="margin:0;">
        ${OVERLAYS.map(
          (o) =>
            `<button type="button" class="filter-btn ${currentOverlay === o.id ? "active" : ""}" data-windy-overlay="${o.id}">${escapeHtml(o.label)}</button>`
        ).join("")}
      </div>
      <span class="mono muted">${escapeHtml(label || "")} (${latFixed}, ${lonFixed})</span>
    </div>
  `;

  if (!online) {
    container.innerHTML = `
      ${controlsHtml}
      <div class="comparison-note" style="border-left-color: var(--caution); margin-top:8px;">
        <strong>Offline Mode:</strong> Windy.com live map tiles require internet connectivity. Cached METAR/TAF and checklists remain active.
      </div>
    `;
    return;
  }

  const embedUrl =
    `https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=in&metricTemp=%C2%B0F&metricWind=kt` +
    `&lang=en&zoom=11&overlay=${encodeURIComponent(currentOverlay)}&product=ecmwf&level=surface` +
    `&lat=${latFixed}&lon=${lonFixed}&detailLat=${latFixed}&detailLon=${lonFixed}&marker=true&message=true`;

  container.innerHTML = `
    ${controlsHtml}
    <div class="windy-frame-wrap">
      <iframe
        title="Windy Surface Wind &amp; Gust Forecast"
        src="${escapeHtml(embedUrl)}"
        loading="lazy"
        referrerpolicy="no-referrer-when-downgrade"
      ></iframe>
    </div>
  `;

  container.querySelectorAll("[data-windy-overlay]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentOverlay = btn.getAttribute("data-windy-overlay") || "wind";
      lastRenderedKey = null;
      renderWindyPanel(lat, lon, label);
    });
  });
}
