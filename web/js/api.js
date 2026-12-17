/** Backend REST / Standalone PWA Dual-Mode API Client Helpers */

import { isStandalonePwaRuntime } from "./scope.js?v=86";

let _pwaBackendPromise = null;

function getPwaBackend() {
  if (!_pwaBackendPromise) {
    _pwaBackendPromise = import("./engine/pwa_backend.js?v=86");
  }
  return _pwaBackendPromise;
}

async function requestJson(url, options = {}) {
  const resp = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await resp.json().catch(() => ({}));
  if (resp.status === 401) {
    if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
      window.location.href = "/login";
    }
    throw new Error(data.error || "Authentication required");
  }
  if (!resp.ok) {
    throw new Error(data.error || `HTTP ${resp.status}`);
  }
  return data;
}

export async function fetchBrief({ query, aircraftId, refresh = false, overrides = {} }) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.fetchBrief({ query, aircraftId, refresh, overrides });
  }
  return requestJson("/api/brief", {
    method: "POST",
    body: JSON.stringify({
      query: query || "",
      aircraft_id: aircraftId || null,
      refresh: Boolean(refresh),
      overrides,
    }),
  });
}

export async function parseManualWeather({ rawMetar, rawTaf, aircraftId, lat, lon, overrides, nws, tfr, airspace }) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.parseManualWeather({ rawMetar, rawTaf, aircraftId, lat, lon, overrides, nws, tfr, airspace });
  }
  return requestJson("/api/parse-manual", {
    method: "POST",
    body: JSON.stringify({
      raw_metar: rawMetar,
      raw_taf: rawTaf,
      aircraft_id: aircraftId || null,
      lat,
      lon,
      overrides,
      nws,
      tfr,
      airspace,
    }),
  });
}

export async function fetchSites() {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.fetchSites();
  }
  return requestJson("/api/sites");
}

export async function createSite(site) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.createSite(site);
  }
  return requestJson("/api/sites", {
    method: "POST",
    body: JSON.stringify(site),
  });
}

export async function fetchAircraft() {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.fetchAircraft();
  }
  return requestJson("/api/aircraft");
}

export async function saveAircraft(profile) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.saveAircraft(profile);
  }
  return requestJson("/api/aircraft", {
    method: "POST",
    body: JSON.stringify(profile),
  });
}

export async function deleteAircraft(id) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.deleteAircraft(id);
  }
  return requestJson(`/api/aircraft/${id}`, { method: "DELETE" });
}

export async function fetchMissions({ q = "", verdict = "" } = {}) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.fetchMissions({ q, verdict });
  }
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (verdict) params.set("verdict", verdict);
  const qs = params.toString();
  return requestJson(`/api/missions${qs ? "?" + qs : ""}`);
}

export async function fetchMissionDetail(id) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.fetchMissionDetail(id);
  }
  return requestJson(`/api/missions/${id}`);
}

export async function createMission(payload) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.createMission(payload);
  }
  return requestJson("/api/missions", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteMission(id) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.deleteMission(id);
  }
  return requestJson(`/api/missions/${id}`, { method: "DELETE" });
}

export async function deleteSite(id) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.deleteSite(id);
  }
  return requestJson(`/api/sites/${id}`, { method: "DELETE" });
}

export async function fetchRecentQueries() {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.fetchRecentQueries();
  }
  return requestJson("/api/recent");
}

export async function archiveBriefHtml(payload) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.archiveBriefHtml(payload);
  }
  return requestJson("/api/briefs/archive", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchLiveTraffic({ lat, lon, radiusNm = 15 }) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.fetchLiveTraffic({ lat, lon, radiusNm });
  }
  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
    radius_nm: String(radiusNm),
  });
  return requestJson(`/api/traffic?${params.toString()}`);
}

export async function geocodeLocation(query) {
  if (isStandalonePwaRuntime()) {
    const pwa = await getPwaBackend();
    return pwa.geocodeLocation(query);
  }
  return requestJson(`/api/geocode?q=${encodeURIComponent(query)}`);
}
