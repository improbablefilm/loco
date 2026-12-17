/** Standalone Weather Radar Map — Animated NOAA / NWS NEXRAD Doppler (Leaflet + IEM Tiles) */

import { getBrowserTimezone, getDefaultFallbackCoords, isNationwideScope } from "./scope.js?v=87";
import { escapeHtml } from "./weather_view.js?v=87";

const NM_TO_METERS = 1852.0;

const RADAR_FRAMES = [
  { offsetMin: -50, layer: "nexrad-n0q-900913-m50m", label: "-50 min" },
  { offsetMin: -45, layer: "nexrad-n0q-900913-m45m", label: "-45 min" },
  { offsetMin: -40, layer: "nexrad-n0q-900913-m40m", label: "-40 min" },
  { offsetMin: -35, layer: "nexrad-n0q-900913-m35m", label: "-35 min" },
  { offsetMin: -30, layer: "nexrad-n0q-900913-m30m", label: "-30 min" },
  { offsetMin: -25, layer: "nexrad-n0q-900913-m25m", label: "-25 min" },
  { offsetMin: -20, layer: "nexrad-n0q-900913-m20m", label: "-20 min" },
  { offsetMin: -15, layer: "nexrad-n0q-900913-m15m", label: "-15 min" },
  { offsetMin: -10, layer: "nexrad-n0q-900913-m10m", label: "-10 min" },
  { offsetMin: -5, layer: "nexrad-n0q-900913-m05m", label: "-5 min" },
  { offsetMin: 0, layer: "nexrad-n0q-900913", label: "LIVE" },
];

const ZOOM_PRESETS = {
  site: 11,
  area: 9,
  regional: 7,
};

const radarState = {
  map: null,
  osmLayer: null,
  overlayGroup: null,
  frameLayers: {},
  frameIndex: RADAR_FRAMES.length - 1,
  zoomKey: "area",
  opacity: 0.7,
  playing: false,
  loopTimer: null,
  cacheBust: Date.now(),
  controlsBound: false,
  lastBrief: null,
};

function catColor(cat) {
  const c = String(cat || "").toUpperCase();
  if (c === "VFR") return "#15803d";
  if (c === "MVFR") return "#a16207";
  if (c === "IFR" || c === "LIFR") return "#b91c1c";
  return "#1e40af";
}

function buildIemTileUrl(layerName, cacheBust) {
  return `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/${layerName}/{z}/{x}/{y}.png?_t=${cacheBust}`;
}

function formatFrameTimestamp(frame) {
  const now = new Date();
  const target = new Date(now.getTime() + frame.offsetMin * 60000);
  const fallbackTz = isNationwideScope() ? getBrowserTimezone() : "America/New_York";
  const tz = radarState.lastBrief?.solar?.timezone || fallbackTz;
  const localTime = target.toLocaleTimeString("en-US", {
    timeZone: tz,
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
  });
  return frame.offsetMin === 0 ? `LIVE · ${localTime}` : `${frame.label} · ${localTime}`;
}

function ensureFrameLayer(index) {
  const frame = RADAR_FRAMES[index];
  if (!frame || !radarState.map || typeof window.L === "undefined") return null;

  if (!radarState.frameLayers[frame.layer]) {
    radarState.frameLayers[frame.layer] = window.L.tileLayer(
      buildIemTileUrl(frame.layer, radarState.cacheBust),
      {
        maxZoom: 18,
        opacity: 0,
        attribution: "NEXRAD NOAA/IEM",
        zIndex: 5 + index,
      }
    );
  }

  const layer = radarState.frameLayers[frame.layer];
  if (navigator.onLine !== false && !radarState.map.hasLayer(layer)) {
    layer.addTo(radarState.map);
  }
  return layer;
}

function updatePlaybackUi() {
  const frame = RADAR_FRAMES[radarState.frameIndex] || RADAR_FRAMES[RADAR_FRAMES.length - 1];
  const slider = document.getElementById("radar-frame-slider");
  const label = document.getElementById("radar-frame-label");
  const playBtn = document.getElementById("btn-radar-play");
  const liveBtn = document.getElementById("btn-radar-live");

  if (slider) slider.value = String(radarState.frameIndex);
  if (label) {
    label.textContent = navigator.onLine === false ? "OFFLINE" : formatFrameTimestamp(frame);
    label.className = `tag mono ${
      navigator.onLine === false ? "tag-caution" : frame.offsetMin === 0 ? "tag-success" : "tag-info"
    }`;
  }
  if (playBtn) {
    playBtn.textContent = radarState.playing ? "Pause" : "Play 50m";
  }
  if (liveBtn) {
    liveBtn.classList.toggle("active", frame.offsetMin === 0);
  }
  document.querySelectorAll("[data-radar-zoom]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-radar-zoom") === radarState.zoomKey);
  });
}

function showFrame(index) {
  const clamped = Math.max(0, Math.min(RADAR_FRAMES.length - 1, index));
  radarState.frameIndex = clamped;

  if (navigator.onLine !== false && radarState.map) {
    ensureFrameLayer(clamped);
    // Pre-attach the next frame during playback so transitions stay smooth
    if (radarState.playing) {
      ensureFrameLayer((clamped + 1) % RADAR_FRAMES.length);
    }
  }

  RADAR_FRAMES.forEach((f, idx) => {
    const layer = radarState.frameLayers[f.layer];
    if (layer && radarState.map && radarState.map.hasLayer(layer)) {
      layer.setOpacity(idx === clamped ? radarState.opacity : 0);
    }
  });

  updatePlaybackUi();
}

function stopLoop() {
  radarState.playing = false;
  clearTimeout(radarState.loopTimer);
  radarState.loopTimer = null;
  updatePlaybackUi();
}

function scheduleNextLoopStep() {
  if (!radarState.playing || document.hidden || navigator.onLine === false) {
    stopLoop();
    return;
  }
  const isLiveFrame = radarState.frameIndex === RADAR_FRAMES.length - 1;
  const delayMs = isLiveFrame ? 1400 : 650;
  radarState.loopTimer = setTimeout(() => {
    if (!radarState.playing) return;
    const nextIdx = (radarState.frameIndex + 1) % RADAR_FRAMES.length;
    showFrame(nextIdx);
    scheduleNextLoopStep();
  }, delayMs);
}

function startLoop() {
  if (navigator.onLine === false || !radarState.map) return;
  radarState.playing = true;
  // Preload all loop frames gently once playback starts
  RADAR_FRAMES.forEach((_, idx) => ensureFrameLayer(idx));
  const nextIdx = (radarState.frameIndex + 1) % RADAR_FRAMES.length;
  showFrame(nextIdx);
  scheduleNextLoopStep();
}

function refreshRadarTiles() {
  radarState.cacheBust = Date.now();
  Object.entries(radarState.frameLayers).forEach(([layerName, tileLayer]) => {
    tileLayer.setUrl(buildIemTileUrl(layerName, radarState.cacheBust));
  });
  showFrame(RADAR_FRAMES.length - 1);
}

function bindRadarControlsOnce() {
  if (radarState.controlsBound) return;
  radarState.controlsBound = true;

  document.getElementById("btn-radar-play")?.addEventListener("click", () => {
    if (radarState.playing) {
      stopLoop();
    } else {
      startLoop();
    }
  });

  document.getElementById("btn-radar-prev")?.addEventListener("click", () => {
    stopLoop();
    showFrame((radarState.frameIndex - 1 + RADAR_FRAMES.length) % RADAR_FRAMES.length);
  });

  document.getElementById("btn-radar-next")?.addEventListener("click", () => {
    stopLoop();
    showFrame((radarState.frameIndex + 1) % RADAR_FRAMES.length);
  });

  document.getElementById("radar-frame-slider")?.addEventListener("input", (e) => {
    stopLoop();
    showFrame(Number(e.target.value));
  });

  document.getElementById("btn-radar-live")?.addEventListener("click", () => {
    stopLoop();
    showFrame(RADAR_FRAMES.length - 1);
  });

  document.getElementById("btn-radar-refresh")?.addEventListener("click", () => {
    refreshRadarTiles();
  });

  document.getElementById("radar-opacity-select")?.addEventListener("change", (e) => {
    const val = Number(e.target.value);
    if (!Number.isNaN(val)) {
      radarState.opacity = val;
      showFrame(radarState.frameIndex);
    }
  });

  document.querySelectorAll("[data-radar-zoom]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-radar-zoom") || "area";
      radarState.zoomKey = ZOOM_PRESETS[key] ? key : "area";
      const loc = radarState.lastBrief?.location;
      if (radarState.map && loc?.lat != null && loc?.lon != null) {
        radarState.map.setView([Number(loc.lat), Number(loc.lon)], ZOOM_PRESETS[radarState.zoomKey]);
      }
      updatePlaybackUi();
    });
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && radarState.playing) {
      stopLoop();
    }
  });
}

export function renderRadarPanel(brief) {
  radarState.lastBrief = brief || null;
  bindRadarControlsOnce();

  const canvas = document.getElementById("weather-radar-canvas");
  const offlineEl = document.getElementById("radar-offline-note");
  const nwsLink = document.getElementById("radar-nws-link");
  if (!canvas || typeof window.L === "undefined") return;

  const fallback = getDefaultFallbackCoords();
  const loc = brief?.location || { lat: fallback.lat, lon: fallback.lon, label: "Ops Site" };
  const lat = Number(loc.lat);
  const lon = Number(loc.lon);
  const online = navigator.onLine !== false;

  if (nwsLink) {
    nwsLink.href = `https://radar.weather.gov/?settings=v1_${encodeURIComponent(
      JSON.stringify({
        agenda: { id: "weather", center: [Number(lon.toFixed(4)), Number(lat.toFixed(4))], zoom: 8 },
        base: "standard",
      })
    )}`;
  }

  if (offlineEl) {
    if (!online) {
      offlineEl.innerHTML =
        "<strong>Offline Mode:</strong> Live NOAA / IEM NEXRAD Doppler tiles require internet connectivity.";
      offlineEl.classList.remove("hidden");
      stopLoop();
    } else {
      offlineEl.classList.add("hidden");
    }
  }

  const L = window.L;
  if (!radarState.map) {
    radarState.map = L.map(canvas, {
      center: [lat, lon],
      zoom: ZOOM_PRESETS[radarState.zoomKey] || 9,
      zoomControl: true,
    });

    radarState.osmLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      attribution: "&copy; OpenStreetMap",
    });

    if (online) {
      radarState.osmLayer.addTo(radarState.map);
    }

    radarState.overlayGroup = L.layerGroup().addTo(radarState.map);

    window.addEventListener("resize", () => {
      if (radarState.map) radarState.map.invalidateSize();
    });
  } else {
    if (online && radarState.osmLayer && !radarState.map.hasLayer(radarState.osmLayer)) {
      radarState.osmLayer.addTo(radarState.map);
    }
    radarState.map.setView([lat, lon], ZOOM_PRESETS[radarState.zoomKey] || radarState.map.getZoom());
  }

  radarState.overlayGroup.clearLayers();

  // 50 NM Regional Weather Awareness ring
  L.circle([lat, lon], {
    radius: 50 * NM_TO_METERS,
    color: "#9ca3af",
    weight: 1,
    dashArray: "4 8",
    fill: false,
  })
    .bindTooltip("50 NM Regional Radar Ring")
    .addTo(radarState.overlayGroup);

  // 25 NM Ops Area ring
  L.circle([lat, lon], {
    radius: 25 * NM_TO_METERS,
    color: "#4b5563",
    weight: 1.5,
    dashArray: "6 6",
    fill: false,
  })
    .bindTooltip("25 NM Ops Awareness Ring")
    .addTo(radarState.overlayGroup);

  // 5 NM Launch Buffer ring
  L.circle([lat, lon], {
    radius: 5 * NM_TO_METERS,
    color: "#d97706",
    weight: 2,
    dashArray: "4 4",
    fillColor: "#fef3c7",
    fillOpacity: 0.06,
  })
    .bindTooltip("5 NM Launch Perimeter")
    .addTo(radarState.overlayGroup);

  // Primary & secondary METAR station context markers
  const metarPrimary = brief?.metar?.primary;
  const metarSec = brief?.metar?.secondary;
  [metarPrimary, metarSec].forEach((st) => {
    if (!st || st.lat == null || st.lon == null) return;
    L.circleMarker([st.lat, st.lon], {
      radius: 6,
      color: "#111111",
      weight: 2,
      fillColor: catColor(st.flight_category),
      fillOpacity: 0.9,
    })
      .bindTooltip(`${st.icao} · ${st.flight_category}${st.distance_nm != null ? ` (${st.distance_nm} NM)` : ""}`)
      .addTo(radarState.overlayGroup);
  });

  // Launch Site Marker
  L.circleMarker([lat, lon], {
    radius: 8,
    color: "#ffffff",
    weight: 2.5,
    fillColor: "#cc0000",
    fillOpacity: 1,
  })
    .bindPopup(
      `<strong>Launch Site</strong><br>${escapeHtml(loc.label || "")}<br><span class="mono">${lat.toFixed(5)}, ${lon.toFixed(5)}</span>`
    )
    .addTo(radarState.overlayGroup);

  if (online) {
    showFrame(radarState.frameIndex);
  } else {
    updatePlaybackUi();
  }

  setTimeout(() => {
    if (radarState.map) radarState.map.invalidateSize();
  }, 80);
}
