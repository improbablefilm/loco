/** Launch L.O.C.O. From Map ("Run L.O.C.O. Here") — pure coordinate picker without weather, airspace, or TFR layers */

import { geocodeLocation } from "./api.js?v=82";
import { getDefaultFallbackCoords, isNationwideScope } from "./scope.js?v=82";
import { escapeHtml } from "./weather_view.js?v=82";

const launchState = {
  map: null,
  osmLayer: null,
  fallbackLayer: null,
  resizeObserver: null,
  osmLoadedCount: 0,
  osmErrorCount: 0,
  fallbackLoadedCount: 0,
  fallbackErrorCount: 0,
  usingFallback: false,
  pinMarker: null,
  selectedLat: null,
  selectedLon: null,
  onSelectCoords: null,
  onRunBrief: null,
  controlsBound: false,
  isLoading: false,
  lastStatusText: "Base Street / Terrain Map Ready",
};

function scheduleInvalidate() {
  if (!launchState.map) return;
  const run = () => launchState.map?.invalidateSize(false);
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(run);
  } else {
    run();
  }
  setTimeout(run, 150);
  setTimeout(run, 500);
}

function getInitialView() {
  return { lat: 39.8283, lon: -98.5795, zoom: 4 };
}

function buildPinIcon() {
  const L = window.L;
  return L.divIcon({
    className: "launch-pin-icon",
    html: `<svg width="28" height="36" viewBox="0 0 28 36" aria-hidden="true" style="display:block;">
      <path d="M14 1C6.8 1 1 6.8 1 14c0 9.6 13 21 13 21s13-11.4 13-21C27 6.8 21.2 1 14 1z" fill="#cc0000" stroke="#000000" stroke-width="1.5"/>
      <circle cx="14" cy="14" r="5" fill="#ffffff" stroke="#000000" stroke-width="1.2"/>
    </svg>`,
    iconSize: [28, 36],
    iconAnchor: [14, 35],
    popupAnchor: [0, -32],
  });
}

function formatCoordStr(lat, lon) {
  return `${Number(lat).toFixed(5)}, ${Number(lon).toFixed(5)}`;
}

function updatePinUi(lat, lon, label = null) {
  const readout = document.getElementById("launch-pin-coords");
  const coordText = formatCoordStr(lat, lon);
  if (readout) readout.textContent = coordText;

  if (!launchState.pinMarker || !launchState.map) return;

  const titleHtml = label
    ? `<div style="font-weight:700;margin-bottom:2px;">${escapeHtml(label)}</div>`
    : `<div style="font-weight:700;margin-bottom:2px;">Selected Launch Point</div>`;
  const popupHtml = `
    <div style="font-family:'Helvetica Neue',Arial,sans-serif;font-size:12px;min-width:175px;">
      ${titleHtml}
      <div class="mono" style="margin-bottom:8px;color:#333333;">${escapeHtml(coordText)}</div>
      <button type="button" id="btn-popup-run-brief" class="btn btn-primary btn-sm" style="width:100%;">Run L.O.C.O. Here</button>
    </div>
  `;
  launchState.pinMarker.bindPopup(popupHtml);
  const btn = document.getElementById("btn-popup-run-brief");
  if (btn) {
    btn.disabled = launchState.isLoading;
    btn.classList.toggle("is-loading", launchState.isLoading);
    btn.innerHTML = launchState.isLoading
      ? '<span class="loco-spinner loco-spinner-sm" aria-hidden="true"></span> Loading L.O.C.O.…'
      : "Run L.O.C.O. Here";
  }
}

export function setLaunchMapLoading(isLoading, queryText = "") {
  launchState.isLoading = Boolean(isLoading);
  const popupBtn = document.getElementById("btn-popup-run-brief");
  if (popupBtn) {
    popupBtn.disabled = launchState.isLoading;
    popupBtn.classList.toggle("is-loading", launchState.isLoading);
    popupBtn.innerHTML = launchState.isLoading
      ? '<span class="loco-spinner loco-spinner-sm" aria-hidden="true"></span> Loading L.O.C.O.…'
      : "Run L.O.C.O. Here";
  }
  const statusEl = document.getElementById("launch-map-status");
  if (statusEl) {
    if (launchState.isLoading) {
      const target =
        queryText ||
        (launchState.selectedLat != null && launchState.selectedLon != null
          ? formatCoordStr(launchState.selectedLat, launchState.selectedLon)
          : "selected point");
      statusEl.textContent = `Loading live telemetry for ${target}…`;
    } else if (launchState.lastStatusText) {
      statusEl.textContent = launchState.lastStatusText;
    }
  }
}

function placeOrMovePin(lat, lon, { label = null, openPopup = false, notifySelect = false } = {}) {
  const L = window.L;
  if (!launchState.map || typeof L === "undefined") return;

  const numLat = Number(lat);
  const numLon = Number(lon);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLon)) return;

  launchState.selectedLat = numLat;
  launchState.selectedLon = numLon;

  if (!launchState.pinMarker) {
    launchState.pinMarker = L.marker([numLat, numLon], {
      icon: buildPinIcon(),
      draggable: true,
    }).addTo(launchState.map);

    launchState.pinMarker.on("dragend", () => {
      const pos = launchState.pinMarker.getLatLng();
      launchState.selectedLat = pos.lat;
      launchState.selectedLon = pos.lng;
      updatePinUi(pos.lat, pos.lng);
      if (typeof launchState.onSelectCoords === "function") {
        launchState.onSelectCoords(pos.lat, pos.lng);
      }
      launchState.pinMarker.openPopup();
    });
  } else {
    launchState.pinMarker.setLatLng([numLat, numLon]);
  }

  updatePinUi(numLat, numLon, label);
  if (notifySelect && typeof launchState.onSelectCoords === "function") {
    launchState.onSelectCoords(numLat, numLon);
  }
  if (openPopup) {
    launchState.pinMarker.openPopup();
  }
}

function focusMapResult(res, { openPopup = true } = {}) {
  if (!res || !launchState.map) return;
  const lat = Number(res.lat);
  const lon = Number(res.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  const zoom = Number.isFinite(Number(res.zoom)) ? Number(res.zoom) : 12;
  launchState.map.setView([lat, lon], zoom);
  placeOrMovePin(lat, lon, { label: res.label || null, openPopup, notifySelect: true });
  const statusEl = document.getElementById("launch-map-status");
  if (statusEl) {
    const nextText = res.po_box_fallback
      ? "P.O. Box resolved to surrounding city / postal area — drag pin to exact launch spot"
      : `Focused: ${res.label || formatCoordStr(lat, lon)}`;
    launchState.lastStatusText = nextText;
    statusEl.textContent = nextText;
  }
}

function hideSearchResults() {
  const box = document.getElementById("launch-search-results");
  if (box) {
    box.classList.add("hidden");
    box.innerHTML = "";
  }
}

function renderSearchResults(results) {
  const box = document.getElementById("launch-search-results");
  if (!box) return;
  if (!results || results.length <= 1) {
    hideSearchResults();
    return;
  }
  box.innerHTML = results
    .map(
      (r, idx) => `
      <button type="button" class="launch-search-item" data-search-idx="${idx}" role="option">
        <span class="launch-search-label">${escapeHtml(r.label)}</span>
        <span class="launch-search-meta mono">${escapeHtml(r.type || "place")} · ${Number(r.lat).toFixed(4)}, ${Number(r.lon).toFixed(4)}</span>
      </button>
    `
    )
    .join("");
  box.classList.remove("hidden");

  box.querySelectorAll(".launch-search-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.getAttribute("data-search-idx"));
      const item = results[idx];
      if (item) focusMapResult(item, { openPopup: true });
      hideSearchResults();
    });
  });
}

async function runMapSearch() {
  const input = document.getElementById("launch-search-input");
  const btn = document.getElementById("btn-launch-search");
  const statusEl = document.getElementById("launch-map-status");
  const q = (input?.value || "").trim();
  if (!q) {
    if (statusEl) statusEl.textContent = "Enter a city, ZIP code, P.O. Box + ZIP, or address";
    input?.focus();
    return;
  }
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Finding...";
  }
  if (statusEl) statusEl.textContent = `Searching "${q}"...`;
  try {
    const data = await geocodeLocation(q);
    const results = data.results || [];
    if (!results.length) {
      hideSearchResults();
      if (statusEl) statusEl.textContent = `No US locations found for "${q}" — try City, State or 5-digit ZIP`;
      return;
    }
    focusMapResult(results[0], { openPopup: true });
    renderSearchResults(results);
  } catch (err) {
    hideSearchResults();
    if (statusEl) statusEl.textContent = err.message || "Search failed";
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Find";
    }
  }
}

function bindControlsOnce() {
  if (launchState.controlsBound) return;
  launchState.controlsBound = true;

  document.getElementById("btn-launch-reset")?.addEventListener("click", () => {
    hideSearchResults();
    if (!launchState.map) return;
    const view = getInitialView();
    launchState.map.setView([view.lat, view.lon], view.zoom);
  });

  document.getElementById("btn-launch-search")?.addEventListener("click", runMapSearch);
  document.getElementById("launch-search-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      runMapSearch();
    } else if (e.key === "Escape") {
      hideSearchResults();
    }
  });
}

export function initLaunchMap({ onSelectCoords, onRunBrief } = {}) {
  launchState.onSelectCoords = onSelectCoords || null;
  launchState.onRunBrief = onRunBrief || null;
  bindControlsOnce();

  const canvas = document.getElementById("launch-map-canvas");
  const statusEl = document.getElementById("launch-map-status");
  if (!canvas || typeof window.L === "undefined") {
    if (statusEl) statusEl.textContent = "Base map unavailable offline — use coordinate input below.";
    return;
  }

  if (launchState.map) return;

  const L = window.L;
  const initial = getInitialView();
  launchState.map = L.map(canvas, {
    center: [initial.lat, initial.lon],
    zoom: initial.zoom,
    zoomControl: true,
  });

  launchState.osmLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap",
  });

  launchState.fallbackLayer = L.tileLayer(
    "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
    {
      subdomains: "abcd",
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap &copy; CARTO",
    }
  );

  const setMapStatus = (msg) => {
    launchState.lastStatusText = msg;
    if (statusEl && !launchState.isLoading) statusEl.textContent = msg;
  };

  launchState.osmLayer.on("tileload", () => {
    launchState.osmLoadedCount += 1;
  });

  launchState.osmLayer.on("tileerror", () => {
    launchState.osmErrorCount += 1;
    if (launchState.osmErrorCount >= 3 && launchState.osmLoadedCount === 0 && !launchState.usingFallback) {
      launchState.usingFallback = true;
      if (launchState.map?.hasLayer(launchState.osmLayer)) {
        launchState.map.removeLayer(launchState.osmLayer);
      }
      launchState.fallbackLayer?.addTo(launchState.map);
      setMapStatus("Map Ready (Backup Tile Server)");
      scheduleInvalidate();
    }
  });

  launchState.fallbackLayer.on("tileload", () => {
    launchState.fallbackLoadedCount += 1;
  });

  launchState.fallbackLayer.on("tileerror", () => {
    launchState.fallbackErrorCount += 1;
    if (launchState.fallbackErrorCount >= 3 && launchState.fallbackLoadedCount === 0) {
      setMapStatus("Map tiles unavailable — use search or enter coordinates below");
    }
  });

  if (navigator.onLine !== false) {
    launchState.osmLayer.addTo(launchState.map);
    setMapStatus("Base Street / Terrain Map Ready");
  } else {
    setMapStatus("Offline — enter coordinates or ICAO below");
  }

  scheduleInvalidate();
  document.fonts?.ready?.then(() => scheduleInvalidate()).catch(() => {});
  if (typeof ResizeObserver !== "undefined" && !launchState.resizeObserver) {
    launchState.resizeObserver = new ResizeObserver(() => scheduleInvalidate());
    launchState.resizeObserver.observe(canvas);
  }

  window.addEventListener("online", () => {
    launchState.osmErrorCount = 0;
    launchState.fallbackErrorCount = 0;
    if (launchState.map) {
      const targetLayer = launchState.usingFallback ? launchState.fallbackLayer : launchState.osmLayer;
      if (targetLayer && !launchState.map.hasLayer(targetLayer)) {
        targetLayer.addTo(launchState.map);
      }
      scheduleInvalidate();
    }
    setMapStatus(launchState.usingFallback ? "Map Ready (Backup Tile Server)" : "Base Street / Terrain Map Ready");
  });

  window.addEventListener("offline", () => {
    setMapStatus("Offline — map tiles paused");
  });

  window.addEventListener("resize", () => {
    if (launchState.map) launchState.map.invalidateSize(false);
  });

  window.addEventListener("orientationchange", () => scheduleInvalidate());
  window.addEventListener("pageshow", () => scheduleInvalidate());

  launchState.map.on("click", (ev) => {
    hideSearchResults();
    placeOrMovePin(ev.latlng.lat, ev.latlng.lng, { openPopup: true, notifySelect: true });
  });

  launchState.map.on("popupopen", () => {
    const popupBtn = document.getElementById("btn-popup-run-brief");
    if (popupBtn) {
      popupBtn.disabled = launchState.isLoading;
      popupBtn.classList.toggle("is-loading", launchState.isLoading);
      popupBtn.innerHTML = launchState.isLoading
        ? '<span class="loco-spinner loco-spinner-sm" aria-hidden="true"></span> Loading L.O.C.O.…'
        : "Run L.O.C.O. Here";
      popupBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (launchState.isLoading || launchState.selectedLat == null || launchState.selectedLon == null) return;
        setLaunchMapLoading(true, formatCoordStr(launchState.selectedLat, launchState.selectedLon));
        if (typeof launchState.onRunBrief === "function") {
          launchState.onRunBrief(launchState.selectedLat, launchState.selectedLon);
        }
      };
    }
  });
}

export function syncLaunchMapToBrief(brief) {
  const loc = brief?.location;
  if (!loc || loc.lat == null || loc.lon == null || !launchState.map) return;

  const lat = Number(loc.lat);
  const lon = Number(loc.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

  const nextStatus = `Active Launch: ${loc.label || formatCoordStr(lat, lon)}`;
  launchState.lastStatusText = nextStatus;
  launchState.pinMarker?.closePopup();
  const targetZoom = Math.max(launchState.map.getZoom() || 10, 12);
  launchState.map.setView([lat, lon], targetZoom);
  placeOrMovePin(lat, lon, {
    label: loc.label || "Active Launch Location",
    openPopup: false,
    notifySelect: false,
  });
}
