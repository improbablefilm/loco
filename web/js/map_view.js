/** Dual-Mode Tactical Map: Local Leaflet Airspace & TFR Map (Default) + Official FAA "Visualize It" ArcGIS Experience */

import { getDefaultFallbackCoords } from "./scope.js?v=91";
import { escapeHtml } from "./weather_view.js?v=91";

const NM_TO_METERS = 1852.0;
const FAA_EXPERIENCE_BASE = "https://experience.arcgis.com/experience/e6e8b84c6f1144f69a30f9632ebe4352";
const FAA_DATASOURCE_ID = "3b4034c30d8e4e0d8d4b7967dcde8cce";

const FAA_ZOOM_PRESETS = {
  site: { level: 13, scale: 36112, label: "Site" },
  area: { level: 11, scale: 144448, label: "Area" },
  region: { level: 9.232879954475576, scale: 510512.63529899647, label: "Region" },
};

let mapMode = "leaflet";
let faaZoomKey = "area";
let lastFaaKey = null;
let controlsBound = false;

let showAirspace = true;
let showUasfm = true;
let showTfrs = true;

let mapInstance = null;
let osmLayer = null;
let airspaceGroup = null;
let uasfmGroup = null;
let ringsGroup = null;
let tfrGroup = null;
let markersGroup = null;

let lastBriefRef = null;
let lastPickHandler = null;

export function latLonToWebMercator(lat, lon) {
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, Number(lat)));
  const x = (Number(lon) * 20037508.34) / 180.0;
  const y =
    Math.log(Math.tan(((90.0 + clampedLat) * Math.PI) / 360.0)) * (20037508.34 / Math.PI);
  return { x, y };
}

export function buildFaaVisualizeUrl(lat, lon, zoomKey = "area") {
  const preset = FAA_ZOOM_PRESETS[zoomKey] || FAA_ZOOM_PRESETS.area;
  const { x, y } = latLonToWebMercator(lat, lon);
  const viewpoint = encodeURIComponent(
    JSON.stringify({
      rotation: 0,
      scale: preset.scale,
      targetGeometry: {
        spatialReference: { latestWkid: 3857, wkid: 102100 },
        x,
        y,
      },
    })
  );
  return (
    `${FAA_EXPERIENCE_BASE}#widget_6=active_datasource_id:${FAA_DATASOURCE_ID}` +
    `,center:${x}%2C${y}%2C102100,scale:${preset.scale},level:${preset.level}` +
    `,rotation:0,viewpoint:${viewpoint}&zoom_to_selection=true`
  );
}

function catColor(cat) {
  const c = String(cat || "").toUpperCase();
  if (c === "VFR") return "#15803d";
  if (c === "MVFR") return "#a16207";
  if (c === "IFR" || c === "LIFR") return "#b91c1c";
  return "#1e40af";
}

function airspaceStyle(props) {
  const cls = String(props?.class || "").toUpperCase();
  const isSurface = Boolean(props?.is_surface);
  if (cls === "B") {
    return {
      color: "#1d4ed8",
      weight: isSurface ? 2.2 : 1.4,
      dashArray: isSurface ? null : "6 4",
      fillColor: "#1d4ed8",
      fillOpacity: isSurface ? 0.14 : 0.05,
    };
  }
  if (cls === "C") {
    return {
      color: "#a21caf",
      weight: isSurface ? 2.2 : 1.4,
      dashArray: isSurface ? null : "6 4",
      fillColor: "#a21caf",
      fillOpacity: isSurface ? 0.14 : 0.05,
    };
  }
  if (cls === "D") {
    return {
      color: "#0284c7",
      weight: 2,
      dashArray: "5 4",
      fillColor: "#0284c7",
      fillOpacity: 0.13,
    };
  }
  return {
    color: "#c026d3",
    weight: 1.3,
    dashArray: "4 4",
    fillColor: "#c026d3",
    fillOpacity: isSurface ? 0.1 : 0.03,
  };
}

function uasfmStyle(props) {
  const ceil = props?.ceiling_ft;
  let color = "#0d9488";
  let fillOpacity = 0.11;
  if (ceil === 0) {
    color = "#b91c1c";
    fillOpacity = 0.16;
  } else if (typeof ceil === "number" && ceil <= 200) {
    color = "#d97706";
    fillOpacity = 0.13;
  }
  return {
    color,
    weight: 1,
    fillColor: color,
    fillOpacity,
  };
}

function syncToggleGroups() {
  if (mapInstance) {
    if (airspaceGroup) {
      if (showAirspace && !mapInstance.hasLayer(airspaceGroup)) mapInstance.addLayer(airspaceGroup);
      if (!showAirspace && mapInstance.hasLayer(airspaceGroup)) mapInstance.removeLayer(airspaceGroup);
    }
    if (uasfmGroup) {
      if (showUasfm && !mapInstance.hasLayer(uasfmGroup)) mapInstance.addLayer(uasfmGroup);
      if (!showUasfm && mapInstance.hasLayer(uasfmGroup)) mapInstance.removeLayer(uasfmGroup);
    }
    if (tfrGroup) {
      if (showTfrs && !mapInstance.hasLayer(tfrGroup)) mapInstance.addLayer(tfrGroup);
      if (!showTfrs && mapInstance.hasLayer(tfrGroup)) mapInstance.removeLayer(tfrGroup);
    }
  }

  const airBtn = document.getElementById("btn-toggle-airspace");
  const uasfmBtn = document.getElementById("btn-toggle-uasfm");
  const tfrBtn = document.getElementById("btn-toggle-tfrs");
  if (airBtn) {
    airBtn.classList.toggle("active", showAirspace);
    airBtn.textContent = `Airspace: ${showAirspace ? "ON" : "OFF"}`;
  }
  if (uasfmBtn) {
    uasfmBtn.classList.toggle("active", showUasfm);
    uasfmBtn.textContent = `LAANC Grid: ${showUasfm ? "ON" : "OFF"}`;
  }
  if (tfrBtn) {
    tfrBtn.classList.toggle("active", showTfrs);
    tfrBtn.textContent = `TFRs: ${showTfrs ? "ON" : "OFF"}`;
  }
}

function renderFaaMap(lat, lon, label) {
  const faaWrap = document.getElementById("tactical-map-faa");
  const fullLink = document.getElementById("faa-map-fullscreen-link");
  if (!faaWrap) return;

  const url = buildFaaVisualizeUrl(lat, lon, faaZoomKey);
  if (fullLink) fullLink.href = url;

  const online = navigator.onLine !== false;
  const key = `${Number(lat).toFixed(4)},${Number(lon).toFixed(4)},${faaZoomKey},${online}`;
  if (key === lastFaaKey && faaWrap.querySelector("iframe")) {
    return;
  }
  lastFaaKey = key;

  if (!online) {
    faaWrap.innerHTML = `
      <div class="comparison-note" style="border-left-color: var(--caution); margin: 12px;">
        <strong>Offline Mode:</strong> FAA Visualize It requires internet connectivity. Switch to <strong>Airspace &amp; TFR</strong> for cached local FAA zones and TFR polygons.
      </div>
    `;
    return;
  }

  faaWrap.innerHTML = `
    <iframe
      title="FAA Visualize It — Official FAA Map (${escapeHtml(label || "")})"
      src="${escapeHtml(url)}"
      loading="lazy"
      referrerpolicy="no-referrer-when-downgrade"
      allowfullscreen
    ></iframe>
  `;
}

function renderLeafletMap(brief) {
  const container = document.getElementById("tactical-map-canvas");
  const statusEl = document.getElementById("tactical-map-status");
  if (!container || typeof window.L === "undefined") {
    if (statusEl) statusEl.textContent = "Leaflet unavailable";
    return;
  }

  const L = window.L;
  const loc = brief?.location || getDefaultFallbackCoords();
  const lat = Number(loc.lat);
  const lon = Number(loc.lon);

  if (!mapInstance) {
    mapInstance = L.map(container, {
      center: [lat, lon],
      zoom: 10,
      zoomControl: true,
    });

    window.addEventListener("resize", () => {
      if (mapInstance && mapMode === "leaflet") mapInstance.invalidateSize();
    });

    osmLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      attribution: "&copy; OpenStreetMap",
    });

    if (navigator.onLine !== false) {
      osmLayer.addTo(mapInstance);
    }

    // Visual stacking order: Class Airspace -> UASFM Grids -> Ops Rings -> TFRs -> Site/METAR Pins
    airspaceGroup = L.layerGroup().addTo(mapInstance);
    uasfmGroup = L.layerGroup().addTo(mapInstance);
    ringsGroup = L.layerGroup().addTo(mapInstance);
    tfrGroup = L.layerGroup().addTo(mapInstance);
    markersGroup = L.layerGroup().addTo(mapInstance);

    mapInstance.on("click", (e) => {
      const pLat = e.latlng.lat.toFixed(5);
      const pLon = e.latlng.lng.toFixed(5);
      const popupEl = document.createElement("div");
      popupEl.innerHTML = `
        <div style="font-size:12px;">
          <strong>Picked Point</strong><br>
          <span class="mono">${pLat}, ${pLon}</span><br>
          <button type="button" class="btn btn-primary btn-sm btn-run-loco" style="margin-top:6px;">Run L.O.C.O. Here</button>
        </div>
      `;
      popupEl.querySelector("button").addEventListener("click", () => {
        mapInstance.closePopup();
        if (lastPickHandler) lastPickHandler(`${pLat}, ${pLon}`);
      });
      L.popup().setLatLng(e.latlng).setContent(popupEl).openOn(mapInstance);
    });
  } else {
    mapInstance.setView([lat, lon], Math.max(mapInstance.getZoom(), 9));
  }

  airspaceGroup.clearLayers();
  uasfmGroup.clearLayers();
  ringsGroup.clearLayers();
  tfrGroup.clearLayers();
  markersGroup.clearLayers();

  // 1. FAA Class Airspace Polygons (B, C, D, E)
  const airFc = brief?.airspace?.map_airspace;
  const airCount = airFc?.features?.length || 0;
  if (airFc && airCount > 0) {
    L.geoJSON(airFc, {
      style: (feat) => airspaceStyle(feat.properties || {}),
      onEachFeature: (feat, layer) => {
        const p = feat.properties || {};
        const identPart = p.ident ? ` (${escapeHtml(p.ident)})` : "";
        const scopeLabel = p.is_surface ? "Surface Controlled Airspace" : "Overlying Shelf";
        layer.bindPopup(
          `<strong>Class ${escapeHtml(p.class)}${identPart}</strong><br>` +
            `${escapeHtml(p.name)}<br>` +
            `Altitude: <span class="mono">${escapeHtml(p.lower)} → ${escapeHtml(p.upper)}</span><br>` +
            `<span class="muted">${scopeLabel}</span>`
        );
      },
    }).addTo(airspaceGroup);
  }

  // 2. FAA UASFM LAANC Ceiling Grid Polygons
  const uasfmFc = brief?.airspace?.map_uasfm;
  const uasfmCount = uasfmFc?.features?.length || 0;
  if (uasfmFc && uasfmCount > 0) {
    L.geoJSON(uasfmFc, {
      style: (feat) => uasfmStyle(feat.properties || {}),
      onEachFeature: (feat, layer) => {
        const p = feat.properties || {};
        const ceilLabel = p.ceiling_ft != null ? `${p.ceiling_ft} ft AGL` : "--";
        const aptLabel = [p.airport_id, p.airport_name].filter(Boolean).join(" — ");
        layer.bindTooltip(`LAANC Max: ${ceilLabel}${p.airport_id ? ` (${p.airport_id})` : ""}`, {
          sticky: true,
        });
        layer.bindPopup(
          `<strong>UASFM LAANC Grid</strong><br>` +
            `Max Auto Ceiling: <strong class="mono">${escapeHtml(ceilLabel)}</strong><br>` +
            `${aptLabel ? `Facility: ${escapeHtml(aptLabel)}<br>` : ""}` +
            `${p.airspace_class ? `Class: ${escapeHtml(p.airspace_class)} · ` : ""}` +
            `LAANC: ${p.laanc_enabled ? "<strong>Enabled</strong>" : "Manual Auth"}`
        );
      },
    }).addTo(uasfmGroup);
  }

  // 3. 25 NM Ops Area ring & 5 NM TFR Buffer ring
  L.circle([lat, lon], {
    radius: 25 * NM_TO_METERS,
    color: "#6b7280",
    weight: 1,
    dashArray: "6 6",
    fill: false,
  })
    .bindTooltip("25 NM Ops Awareness Ring")
    .addTo(ringsGroup);

  L.circle([lat, lon], {
    radius: 5 * NM_TO_METERS,
    color: "#d97706",
    weight: 2,
    dashArray: "4 4",
    fillColor: "#fef3c7",
    fillOpacity: 0.06,
  })
    .bindTooltip("5 NM TFR Buffer")
    .addTo(ringsGroup);

  // 4. FAA TFR, 14 CFR § 99.7 NSUFR & Prohibited Area Polygons
  const mapFc = brief?.tfr?.map_features;
  const tfrCount = mapFc?.features?.length || 0;
  if (mapFc && tfrCount > 0) {
    L.geoJSON(mapFc, {
      style: (feat) => {
        const p = feat.properties || {};
        if (p.is_nsufr) {
          const nsufrColor = p.inside ? "#991b1b" : "#b91c1c";
          return {
            color: nsufrColor,
            weight: p.inside ? 3 : 2.2,
            fillColor: nsufrColor,
            fillOpacity: p.inside ? 0.35 : 0.2,
          };
        }
        const color = p.inside ? "#b91c1c" : p.in_ops_area ? "#d97706" : "#7c3aed";
        return {
          color,
          weight: p.inside ? 3 : 2,
          fillColor: color,
          fillOpacity: p.inside ? 0.35 : 0.18,
        };
      },
      onEachFeature: (feat, layer) => {
        const p = feat.properties || {};
        if (p.is_nsufr) {
          const heading = p.category === "PROHIBITED"
            ? "FAA Prohibited Area"
            : "14 CFR § 99.7 National Security UAS Flight Restriction";
          const notamLine = p.related_notam
            ? `FDC NOTAM: <a href="${escapeHtml(p.detail_url || `https://tfr.faa.gov/tfr3/?page=detail_${String(p.related_notam).replace(/\//g, "_")}`)}" target="_blank" rel="noopener"><strong>FDC ${escapeHtml(p.related_notam)} ↗</strong></a><br>`
            : "";
          layer.bindPopup(
            `<strong>${heading}</strong><br>` +
              `FAA_ID: <span class="mono"><strong>${escapeHtml(p.notam_id)}</strong></span><br>` +
              notamLine +
              `Proponent: ${escapeHtml(p.proponent || "DOD / DHS")}<br>` +
              `Altitude: <span class="mono">${escapeHtml(p.floor || "Surface")} → ${escapeHtml(p.ceiling || "400' AGL")}</span><br>` +
              `Distance: ${p.inside ? "<strong>INSIDE (0 NM)</strong>" : `${p.distance_nm ?? "--"} NM`}<br>` +
              `<strong>Waiver / Deconfliction POC:</strong> ${escapeHtml(p.poc || "See tfr.faa.gov")}`
          );
          return;
        }
        layer.bindPopup(
          `<strong>TFR ${escapeHtml(p.notam_id)}</strong> (${escapeHtml(p.category)})<br>` +
            `Distance: ${p.inside ? "<strong>INSIDE (0 NM)</strong>" : `${p.distance_nm ?? "--"} NM`}<br>` +
            `${escapeHtml(p.title || "")}`
        );
      },
    }).addTo(tfrGroup);
  }

  // 5. Nearby METAR Station Pins & Launch Site Marker
  const nearby = brief?.metar?.nearby_stations || [];
  const metarPrimary = brief?.metar?.primary;
  const metarSec = brief?.metar?.secondary;
  const coordsByIcao = {};
  if (metarPrimary?.icao && metarPrimary.lat != null) coordsByIcao[metarPrimary.icao] = [metarPrimary.lat, metarPrimary.lon];
  if (metarSec?.icao && metarSec.lat != null) coordsByIcao[metarSec.icao] = [metarSec.lat, metarSec.lon];

  nearby.forEach((st) => {
    const pos = coordsByIcao[st.icao];
    if (!pos) return;
    L.circleMarker(pos, {
      radius: 7,
      color: "#111111",
      weight: 2,
      fillColor: catColor(st.flight_category),
      fillOpacity: 0.9,
    })
      .bindTooltip(`${st.icao} · ${st.flight_category} (${st.distance_nm} NM)`)
      .addTo(markersGroup);
  });

  L.circleMarker([lat, lon], {
    radius: 8,
    color: "#ffffff",
    weight: 2.5,
    fillColor: "#111111",
    fillOpacity: 1,
  })
    .bindPopup(`<strong>Launch Site</strong><br>${escapeHtml(loc.label || "")}<br><span class="mono">${lat.toFixed(5)}, ${lon.toFixed(5)}</span>`)
    .addTo(markersGroup);

  syncToggleGroups();

  if (statusEl) {
    const outsideFaa = Boolean(brief?.airspace?.outside_faa_jurisdiction || brief?.tfr?.outside_faa_jurisdiction);
    statusEl.textContent = outsideFaa
      ? "OUTSIDE FAA JURISDICTION · NO FOREIGN OVERLAYS"
      : `${airCount} airspace · ${uasfmCount} LAANC · ${tfrCount} TFR`;
  }

  setTimeout(() => {
    if (mapInstance && mapMode === "leaflet") mapInstance.invalidateSize();
  }, 60);
}

function syncModeVisibility() {
  const faaWrap = document.getElementById("tactical-map-faa");
  const leafletEl = document.getElementById("tactical-map-canvas");
  const faaControls = document.getElementById("faa-map-controls");
  const leafletControls = document.getElementById("leaflet-map-controls");
  const legendEl = document.getElementById("tactical-map-legend");

  const isFaa = mapMode === "faa";
  faaWrap?.classList.toggle("hidden", !isFaa);
  leafletEl?.classList.toggle("hidden", isFaa);
  faaControls?.classList.toggle("hidden", !isFaa);
  leafletControls?.classList.toggle("hidden", isFaa);
  legendEl?.classList.toggle("hidden", isFaa);

  document.querySelectorAll("[data-map-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-map-mode") === mapMode);
  });
  document.querySelectorAll("[data-faa-zoom]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-faa-zoom") === faaZoomKey);
  });
  syncToggleGroups();
}

function bindControlsOnce() {
  if (controlsBound) return;
  controlsBound = true;

  document.querySelectorAll("[data-map-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      mapMode = btn.getAttribute("data-map-mode") || "leaflet";
      syncModeVisibility();
      if (lastBriefRef) renderTacticalMap(lastBriefRef, lastPickHandler);
    });
  });

  document.querySelectorAll("[data-faa-zoom]").forEach((btn) => {
    btn.addEventListener("click", () => {
      faaZoomKey = btn.getAttribute("data-faa-zoom") || "area";
      lastFaaKey = null;
      syncModeVisibility();
      if (lastBriefRef) renderTacticalMap(lastBriefRef, lastPickHandler);
    });
  });

  document.getElementById("btn-toggle-airspace")?.addEventListener("click", () => {
    showAirspace = !showAirspace;
    syncToggleGroups();
  });

  document.getElementById("btn-toggle-uasfm")?.addEventListener("click", () => {
    showUasfm = !showUasfm;
    syncToggleGroups();
  });

  document.getElementById("btn-toggle-tfrs")?.addEventListener("click", () => {
    showTfrs = !showTfrs;
    syncToggleGroups();
  });
}

export function renderTacticalMap(brief, onPickPoint) {
  lastBriefRef = brief;
  lastPickHandler = onPickPoint;
  bindControlsOnce();
  syncModeVisibility();

  const loc = brief?.location || getDefaultFallbackCoords();
  const lat = Number(loc.lat);
  const lon = Number(loc.lon);
  const fullLink = document.getElementById("faa-map-fullscreen-link");
  if (fullLink) fullLink.href = buildFaaVisualizeUrl(lat, lon, faaZoomKey);

  if (mapMode === "faa") {
    renderFaaMap(lat, lon, loc.label);
  } else {
    renderLeafletMap(brief);
  }
}
