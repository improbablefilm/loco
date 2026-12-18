/** Live Airspace & Manned Aircraft Traffic Map (FlightAware-style ADS-B + Airplanes.live embed) */

import { fetchLiveTraffic } from "./api.js?v=88";
import { getDefaultFallbackCoords, isStandalonePwaRuntime } from "./scope.js?v=88";
import { escapeHtml } from "./weather_view.js?v=88";

const NM_TO_METERS = 1852.0;
const INITIAL_LOC = getDefaultFallbackCoords();

const trafficState = {
  lat: INITIAL_LOC.lat,
  lon: INITIAL_LOC.lon,
  label: INITIAL_LOC.label,
  radiusNm: 15,
  mode: isStandalonePwaRuntime() ? "airplanes" : "adsb", // "adsb" | "airplanes"
  filter: "ALL", // "ALL" | "LOW" | "CLOSE" | "HELI"
  autoPoll: !isStandalonePwaRuntime(),
  loading: false,
  hasLoadedJson: false,
  cooldownUntilMs: 0,
  pollTimer: null,
  lastPayload: null,
  lastEmbedKey: null,
  controlsBound: false,
  map: null,
  layerGroup: null,
  markersByHex: {},
};

function threatColor(ac) {
  if (ac.on_ground) return "#6b7280";
  if (ac.threat_level === "HIGH") return "#b91c1c";
  if (ac.threat_level === "MEDIUM") return "#d97706";
  return "#1e40af";
}

function buildAircraftIcon(ac) {
  const L = window.L;
  const color = threatColor(ac);
  const rot = ac.track_deg != null ? ac.track_deg : 0;
  const svg = ac.is_helicopter
    ? `<svg viewBox="0 0 24 24" width="22" height="22" style="transform:rotate(${rot}deg); filter: drop-shadow(0 1px 2px rgba(0,0,0,0.45));">
         <path d="M12 2L14 9H19V11H14L13 18L16 20V22L12 21L8 22V20L11 18L10 11H5V9H10L12 2Z" fill="${color}" stroke="#ffffff" stroke-width="1"/>
       </svg>`
    : `<svg viewBox="0 0 24 24" width="22" height="22" style="transform:rotate(${rot}deg); filter: drop-shadow(0 1px 2px rgba(0,0,0,0.45));">
         <path d="M12 2L14.2 9.2L21 12.5V14.5L14.2 13L13.5 18.5L16.5 20.5V22L12 20.8L7.5 22V20.5L10.5 18.5L9.8 13L3 14.5V12.5L9.8 9.2L12 2Z" fill="${color}" stroke="#ffffff" stroke-width="1"/>
       </svg>`;

  return L.divIcon({
    className: "ac-marker-icon",
    html: svg,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

function formatAlt(ac) {
  if (ac.on_ground) return "GND";
  if (ac.alt_ft == null) return "--";
  return `${ac.alt_ft.toLocaleString("en-US")} ft`;
}

function renderPopupHtml(ac) {
  const faLink = ac.flightaware_url
    ? `<div style="margin-top:6px;"><a href="${escapeHtml(ac.flightaware_url)}" target="_blank" rel="noopener">Track on FlightAware ↗</a></div>`
    : "";
  const vrate =
    ac.vrate_fpm != null && ac.vrate_fpm !== 0
      ? `${ac.vrate_fpm > 0 ? "+" : ""}${ac.vrate_fpm} fpm`
      : "Level";

  return `
    <div style="font-size:12px; min-width:190px;">
      <strong>${escapeHtml(ac.callsign)}</strong>
      ${ac.type_code ? ` · <span class="mono">${escapeHtml(ac.type_code)}</span>` : ""}
      ${ac.is_helicopter ? ' <span class="tag tag-caution">HELI</span>' : ""}<br>
      ${ac.description ? `<span class="muted">${escapeHtml(ac.description)}</span><br>` : ""}
      ${ac.operator ? `<span class="muted">${escapeHtml(ac.operator)}</span><br>` : ""}
      <strong>Alt:</strong> ${escapeHtml(formatAlt(ac))} · <strong>GS:</strong> ${ac.speed_kt ?? "--"} kt<br>
      <strong>Track:</strong> ${ac.track_deg != null ? `${Math.round(ac.track_deg)}°` : "--"} · <strong>VS:</strong> ${escapeHtml(vrate)}<br>
      <strong>Dist:</strong> ${ac.distance_nm} NM ${escapeHtml(ac.bearing_cardinal || "")}
      ${faLink}
    </div>
  `;
}

function renderMap() {
  const canvas = document.getElementById("traffic-map-canvas");
  const embedWrap = document.getElementById("traffic-airplanes-wrap");
  const statusEl = document.getElementById("traffic-map-status");
  if (!canvas || !embedWrap) return;

  const isAdsb = trafficState.mode === "adsb";
  canvas.classList.toggle("hidden", !isAdsb);
  embedWrap.classList.toggle("hidden", isAdsb);

  if (!isAdsb) {
    if (statusEl) {
      statusEl.textContent = "Airplanes.live live radar (direct browser feed)";
    }
    const online = navigator.onLine !== false;
    const key = `${trafficState.lat.toFixed(4)},${trafficState.lon.toFixed(4)},${online}`;
    if (key !== trafficState.lastEmbedKey || !embedWrap.querySelector("iframe")) {
      trafficState.lastEmbedKey = key;
      if (!online) {
        embedWrap.innerHTML = `<div class="comparison-note" style="border-left-color:var(--caution); margin:12px;"><strong>Offline Mode:</strong> Live Airplanes.live map requires internet connectivity.</div>`;
      } else {
        const url = `https://globe.airplanes.live/?lat=${trafficState.lat.toFixed(4)}&lon=${trafficState.lon.toFixed(4)}&zoom=11&hideSidebar`;
        embedWrap.innerHTML = `<iframe title="Airplanes.live ADS-B Radar" src="${escapeHtml(url)}" loading="lazy"></iframe>`;
      }
    }
    return;
  }

  if (typeof window.L === "undefined") {
    if (statusEl) statusEl.textContent = "Leaflet unavailable";
    return;
  }

  const L = window.L;
  const { lat, lon } = trafficState;

  if (!trafficState.map) {
    trafficState.map = L.map(canvas, { center: [lat, lon], zoom: 10, zoomControl: true });
    if (navigator.onLine !== false) {
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 18,
        attribution: "&copy; OpenStreetMap",
      }).addTo(trafficState.map);
    }
    trafficState.layerGroup = L.layerGroup().addTo(trafficState.map);
    window.addEventListener("resize", () => {
      if (trafficState.map && trafficState.mode === "adsb") trafficState.map.invalidateSize();
    });
  } else {
    trafficState.map.setView([lat, lon], trafficState.radiusNm <= 5 ? 12 : trafficState.radiusNm <= 15 ? 10 : 9);
  }

  trafficState.layerGroup.clearLayers();
  trafficState.markersByHex = {};

  // Outer selected radius ring
  L.circle([lat, lon], {
    radius: trafficState.radiusNm * NM_TO_METERS,
    color: "#6b7280",
    weight: 1.5,
    dashArray: "6 6",
    fill: false,
  })
    .bindTooltip(`${trafficState.radiusNm} NM Traffic Ring`)
    .addTo(trafficState.layerGroup);

  // Inner 5 NM awareness ring
  L.circle([lat, lon], {
    radius: 5 * NM_TO_METERS,
    color: "#d97706",
    weight: 1.5,
    dashArray: "4 4",
    fill: false,
  })
    .bindTooltip("5 NM Proximity Ring")
    .addTo(trafficState.layerGroup);

  // Launch site center marker
  L.circleMarker([lat, lon], {
    radius: 7,
    color: "#ffffff",
    weight: 2,
    fillColor: "#111111",
    fillOpacity: 1,
  })
    .bindTooltip(`Ops Center: ${trafficState.label}`)
    .addTo(trafficState.layerGroup);

  const payload = trafficState.lastPayload;
  const list = payload?.aircraft || [];
  list.forEach((ac) => {
    const marker = L.marker([ac.lat, ac.lon], { icon: buildAircraftIcon(ac) })
      .bindPopup(renderPopupHtml(ac))
      .bindTooltip(`${ac.callsign} · ${formatAlt(ac)} · ${ac.distance_nm} NM`);
    marker.addTo(trafficState.layerGroup);
    if (ac.hex) trafficState.markersByHex[ac.hex] = marker;
  });

  if (statusEl) {
    if (!payload) {
      statusEl.textContent = "Loading live ADS-B traffic...";
    } else if (payload.status === "error") {
      statusEl.textContent = `Feed error: ${payload.error || "unavailable"}`;
    } else {
      statusEl.textContent = `${payload.airborne_count} airborne (${payload.total_count} total) · ${payload.source}`;
    }
  }

  setTimeout(() => {
    if (trafficState.map && trafficState.mode === "adsb") trafficState.map.invalidateSize();
  }, 60);
}

function renderTrafficTable() {
  const box = document.getElementById("traffic-list-container");
  const badge = document.getElementById("traffic-count-badge");
  if (!box) return;

  const isPwa = isStandalonePwaRuntime();
  const coordsStr = `${trafficState.lat.toFixed(4)}, ${trafficState.lon.toFixed(4)}`;

  if (trafficState.loading) {
    if (badge) {
      badge.textContent = "LOADING";
      badge.className = "tag tag-info";
    }
    box.innerHTML = `<p class="muted">Querying live ADS-B traffic...</p>`;
    return;
  }

  const payload = trafficState.lastPayload;
  if (!payload) {
    if (isPwa) {
      if (badge) {
        badge.textContent = "ON DEMAND";
        badge.className = "tag tag-info";
      }
      box.innerHTML = `
        <div class="comparison-note" style="border-left-color:var(--info); margin-bottom:12px;">
          <strong>On-Demand Traffic Telemetry (${escapeHtml(trafficState.label || coordsStr)}):</strong>
          Structured altitude, groundspeed, and helicopter telemetry loads on demand via <strong>adsb.lol</strong>
          (30s cache) to respect API limits.
        </div>
        <p class="muted" style="margin:0 0 12px;">
          Continuous live radar on the left runs directly in your browser via <strong>Airplanes.live</strong> with zero rate limits.
        </p>
        <div class="inline-row">
          <button type="button" class="btn btn-primary btn-sm" data-traffic-load-now>Load Nearby Traffic</button>
          <a href="https://www.flightaware.com/live/" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">FlightAware Live ↗</a>
        </div>
      `;
      box.querySelector("[data-traffic-load-now]")?.addEventListener("click", () => {
        pollTraffic();
      });
      return;
    }
    if (badge) {
      badge.textContent = "LOADING";
      badge.className = "tag tag-info";
    }
    box.innerHTML = `<p class="muted">Querying live ADS-B traffic...</p>`;
    return;
  }

  if (payload.status === "rate_limited") {
    const waitSec = Math.max(1, Math.ceil((trafficState.cooldownUntilMs - Date.now()) / 1000) || Number(payload.retry_after) || 60);
    const cooling = Date.now() < trafficState.cooldownUntilMs;
    if (badge) {
      badge.textContent = "COOLDOWN";
      badge.className = "tag tag-caution";
    }
    box.innerHTML = `
      <div class="comparison-note" style="border-left-color:var(--caution); margin-bottom:12px;">
        <strong>ADS-B Rate Limit Cooldown:</strong>
        Waiting approximately <span class="mono">${waitSec}s</span> before the next request to protect the free <strong>adsb.lol</strong> API key.
      </div>
      <p class="muted" style="margin:0 0 12px;">
        Live radar on the left remains active via <strong>Airplanes.live</strong>.
      </p>
      <div class="inline-row">
        <button type="button" class="btn btn-secondary btn-sm" data-traffic-load-now ${cooling ? "disabled" : ""}>${cooling ? `Wait ${waitSec}s` : "Retry Traffic Data"}</button>
        <a href="https://www.flightaware.com/live/" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">FlightAware Live ↗</a>
      </div>
    `;
    box.querySelector("[data-traffic-load-now]")?.addEventListener("click", () => {
      pollTraffic();
    });
    return;
  }

  if (payload.status === "unconfigured") {
    if (badge) {
      badge.textContent = "RADAR MODE";
      badge.className = "tag tag-info";
    }
    box.innerHTML = `
      <div class="comparison-note" style="border-left-color:var(--info); margin-bottom:12px;">
        <strong>Direct Browser Radar Active (${escapeHtml(trafficState.label || coordsStr)}):</strong>
        Live manned aircraft are displayed in the <strong>Airplanes.live</strong> radar view with zero cloud rate limits.
      </div>
      <p class="muted" style="margin:0 0 12px;">
        To enable the structured JSON traffic table on Cloudflare, set <code>ADSB_LOL_API_KEY</code> in Workers &amp; Pages → Variables and Secrets.
      </p>
      <div class="inline-row">
        <a href="https://www.flightaware.com/live/" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">Open FlightAware Live ↗</a>
      </div>
    `;
    return;
  }

  if (payload.status === "error") {
    if (badge) {
      badge.textContent = "UNAVAILABLE";
      badge.className = "tag tag-caution";
    }
    box.innerHTML = `
      <div class="comparison-note" style="border-left-color:var(--caution); margin-bottom:12px;">
        <strong>Traffic Data Temporarily Unavailable:</strong>
        ${escapeHtml(payload.error || "Unable to reach upstream ADS-B feed.")}
      </div>
      <p class="muted" style="margin:0 0 12px;">
        Continuous live radar on the left remains active via <strong>Airplanes.live</strong>.
      </p>
      <div class="inline-row">
        <button type="button" class="btn btn-secondary btn-sm" data-traffic-load-now>Retry Traffic Data</button>
        <a href="https://www.flightaware.com/live/" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">FlightAware Live ↗</a>
      </div>
    `;
    box.querySelector("[data-traffic-load-now]")?.addEventListener("click", () => {
      pollTraffic();
    });
    return;
  }

  if (badge) {
    const hasHigh = (payload.aircraft || []).some((a) => a.threat_level === "HIGH");
    badge.textContent = `${payload.airborne_count} AIRBORNE`;
    badge.className = `tag ${hasHigh ? "tag-danger" : payload.low_alt_count > 0 ? "tag-caution" : "tag-success"}`;
  }

  const all = payload.aircraft || [];
  let filtered = all;
  if (trafficState.filter === "LOW") {
    filtered = all.filter((a) => !a.on_ground && a.alt_ft != null && a.alt_ft <= 2000);
  } else if (trafficState.filter === "CLOSE") {
    filtered = all.filter((a) => a.distance_nm <= 5.0);
  } else if (trafficState.filter === "HELI") {
    filtered = all.filter((a) => a.is_helicopter);
  }

  const filters = [
    { id: "ALL", label: `All (${all.length})` },
    { id: "LOW", label: `Low ≤2k (${payload.low_alt_count})` },
    { id: "CLOSE", label: "≤5 NM" },
    { id: "HELI", label: `Helis (${payload.helicopter_count})` },
  ];

  const rowsHtml = filtered.length
    ? filtered
        .slice(0, 60)
        .map((ac) => {
          const threatCls =
            ac.threat_level === "HIGH" ? "tag-danger" : ac.threat_level === "MEDIUM" ? "tag-caution" : "tag-info";
          return `
            <tr>
              <td>
                <button type="button" class="traffic-row-btn mono" data-focus-hex="${escapeHtml(ac.hex)}">${escapeHtml(ac.callsign)}</button>
                ${ac.flightaware_url ? `<a href="${escapeHtml(ac.flightaware_url)}" target="_blank" rel="noopener" class="muted" title="Track on FlightAware">FA↗</a>` : ""}
                <div class="muted">${escapeHtml(ac.type_code || ac.description || "--")}</div>
              </td>
              <td class="mono">${escapeHtml(formatAlt(ac))}${ac.threat_level !== "LOW" ? `<div><span class="tag ${threatCls}">${escapeHtml(ac.threat_level)}</span></div>` : ""}</td>
              <td class="mono">${ac.speed_kt != null ? `${ac.speed_kt} kt` : "--"}</td>
              <td class="mono">${ac.distance_nm} NM<div class="muted">${escapeHtml(ac.bearing_cardinal || "")}</div></td>
            </tr>`;
        })
        .join("")
    : `<tr><td colspan="4" class="muted">No manned aircraft match current filter within ${trafficState.radiusNm} NM.</td></tr>`;

  box.innerHTML = `
    <div class="traffic-kpi-strip">
      <div><span class="muted">Airborne</span><strong class="mono">${payload.airborne_count}</strong></div>
      <div><span class="muted">Low ≤2k ft</span><strong class="mono">${payload.low_alt_count}</strong></div>
      <div><span class="muted">Helis</span><strong class="mono">${payload.helicopter_count}</strong></div>
      <div><span class="muted">Nearest</span><strong class="mono">${payload.nearest_airborne_nm != null ? `${payload.nearest_airborne_nm} NM` : "--"}</strong></div>
    </div>

    <div class="filter-bar">
      ${filters
        .map(
          (f) =>
            `<button type="button" class="filter-btn ${trafficState.filter === f.id ? "active" : ""}" data-traffic-filter="${f.id}">${escapeHtml(f.label)}</button>`
        )
        .join("")}
    </div>

    <div class="table-scroll table-scroll-capped" style="max-height: 295px;">
      <table>
        <thead>
          <tr><th>Flight / Type</th><th>Alt</th><th>GS</th><th>Dist</th></tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>

    <div class="muted" style="margin-top:6px;">
      ${
        isPwa
          ? `On-demand <strong>adsb.lol</strong> snapshot (30s cache). Continuous live radar on left via <strong>Airplanes.live</strong>. <button type="button" class="btn btn-secondary btn-sm" style="margin-left:6px;" data-traffic-load-now>Refresh Traffic</button>`
          : `FlightAware blocks iframe embedding (<code>SAMEORIGIN</code>); live markers use open ADS-B with direct <a href="https://www.flightaware.com/live/" target="_blank" rel="noopener">FlightAware Live</a> links.`
      }
    </div>
  `;

  box.querySelector("[data-traffic-load-now]")?.addEventListener("click", () => {
    pollTraffic();
  });

  box.querySelectorAll("[data-traffic-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      trafficState.filter = btn.getAttribute("data-traffic-filter") || "ALL";
      renderTrafficTable();
    });
  });

  box.querySelectorAll("[data-focus-hex]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const hex = btn.getAttribute("data-focus-hex");
      const marker = trafficState.markersByHex[hex];
      if (trafficState.mode !== "adsb") {
        trafficState.mode = "adsb";
        syncTrafficControls();
        renderMap();
      }
      if (marker && trafficState.map) {
        trafficState.map.setView(marker.getLatLng(), Math.max(trafficState.map.getZoom(), 11));
        marker.openPopup();
      }
    });
  });
}

function syncTrafficControls() {
  const isPwa = isStandalonePwaRuntime();
  if (isPwa) {
    trafficState.autoPoll = false;
  }
  document.getElementById("traffic-mode-group")?.classList.remove("hidden");
  document.getElementById("traffic-adsb-controls")?.classList.remove("hidden");
  document.getElementById("wrap-traffic-autopoll")?.classList.toggle("hidden", isPwa);

  const refreshBtn = document.getElementById("btn-refresh-traffic");
  if (refreshBtn) {
    const cooling = Date.now() < trafficState.cooldownUntilMs;
    refreshBtn.disabled = trafficState.loading || cooling;
    refreshBtn.textContent = trafficState.loading ? "Loading..." : cooling ? "Cooldown" : "Refresh Traffic";
  }

  document.querySelectorAll("[data-traffic-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-traffic-mode") === trafficState.mode);
  });
  document.querySelectorAll("[data-traffic-radius]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.getAttribute("data-traffic-radius")) === trafficState.radiusNm);
  });
}

async function pollTraffic() {
  if (trafficState.loading || navigator.onLine === false) return;
  if (Date.now() < trafficState.cooldownUntilMs) {
    renderTrafficTable();
    syncTrafficControls();
    return;
  }
  trafficState.loading = true;
  syncTrafficControls();
  renderTrafficTable();
  try {
    const data = await fetchLiveTraffic({
      lat: trafficState.lat,
      lon: trafficState.lon,
      radiusNm: trafficState.radiusNm,
    });
    if (data?.status === "rate_limited") {
      trafficState.cooldownUntilMs = Date.now() + (Number(data.retry_after) || 120) * 1000;
    } else if (data?.status === "ok") {
      trafficState.hasLoadedJson = true;
    }
    trafficState.lastPayload = data;
  } catch (err) {
    trafficState.lastPayload = {
      status: "error",
      error: err.message,
      source: "Error",
      airborne_count: 0,
      total_count: 0,
      low_alt_count: 0,
      helicopter_count: 0,
      nearest_airborne_nm: null,
      aircraft: [],
    };
  } finally {
    trafficState.loading = false;
    syncTrafficControls();
    renderMap();
    renderTrafficTable();
  }
}

function configurePollTimer() {
  clearInterval(trafficState.pollTimer);
  if (!isStandalonePwaRuntime() && trafficState.autoPoll) {
    trafficState.pollTimer = setInterval(() => {
      if (!document.hidden && navigator.onLine !== false) {
        pollTraffic();
      }
    }, 30000);
  }
}

function bindTrafficControlsOnce() {
  if (trafficState.controlsBound) return;
  trafficState.controlsBound = true;

  const isPwa = isStandalonePwaRuntime();
  if (isPwa) {
    trafficState.autoPoll = false;
  }

  document.querySelectorAll("[data-traffic-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextMode = btn.getAttribute("data-traffic-mode") || "adsb";
      trafficState.mode = nextMode;
      syncTrafficControls();
      renderMap();
      if (isPwa && nextMode === "adsb" && !trafficState.hasLoadedJson && Date.now() >= trafficState.cooldownUntilMs) {
        pollTraffic();
      }
    });
  });

  document.querySelectorAll("[data-traffic-radius]").forEach((btn) => {
    btn.addEventListener("click", () => {
      trafficState.radiusNm = Number(btn.getAttribute("data-traffic-radius") || 15);
      syncTrafficControls();
      if (!isPwa || trafficState.hasLoadedJson) {
        pollTraffic();
      }
    });
  });

  document.getElementById("btn-refresh-traffic")?.addEventListener("click", () => {
    pollTraffic();
  });

  if (!isPwa) {
    const autoChk = document.getElementById("chk-traffic-autopoll");
    if (autoChk) {
      autoChk.checked = trafficState.autoPoll;
      autoChk.addEventListener("change", () => {
        trafficState.autoPoll = autoChk.checked;
        configurePollTimer();
      });
    }

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && trafficState.autoPoll && trafficState.lat != null && trafficState.lon != null) {
        pollTraffic();
      }
    });

    configurePollTimer();
  }
}

export function updateTrafficLocation(lat, lon, label) {
  trafficState.lat = Number(lat);
  trafficState.lon = Number(lon);
  trafficState.label = label || `${trafficState.lat.toFixed(4)}, ${trafficState.lon.toFixed(4)}`;
  trafficState.lastPayload = null;
  trafficState.hasLoadedJson = false;
  bindTrafficControlsOnce();
  syncTrafficControls();
  renderMap();
  if (isStandalonePwaRuntime()) {
    renderTrafficTable();
    return;
  }
  pollTraffic();
}
