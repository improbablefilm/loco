/**
 * Standalone PWA Client Backend Engine (Zero Backend Server Required).
 * Coordinates SQLite WASM + IndexedDB, weather/airspace/TFR collectors, Nominatim geocoding,
 * Part 107 decision evaluation, and client-side CSV/JSON/HTML exports.
 * Mirrors the exact REST response shapes of server.py & core/collectors.py so app.js & views work unchanged.
 */

import * as db from "../db.js?v=91";
import { getLocoScope } from "../scope.js?v=91";
import {
  KNOWN_AIRPORTS,
  bearingCardinal,
  compassBearingDeg,
  computeSolarStatus,
  formatCoords,
  haversineNm,
  isOutsideFaaJurisdiction,
  parseLocationInput,
  resolveTimezone,
} from "./coords.js?v=91";
import { evaluatePart107 } from "./decision_engine.js?v=91";
import { analyzeTfrs, fetchLiveTraffic as trafficFetch, queryFaaAirspace, queryFaaSecurityRestrictions } from "./geo_airspace.js?v=91";
import { normalizeAwcMetar, normalizeAwcTaf, parseRawMetar, parseRawTaf } from "./weather_parsers.js?v=91";

const METAR_TTL_S = 180;
const TAF_TTL_S = 300;
const NWS_TTL_S = 300;
const TFR_TTL_S = 300;
const AIRSPACE_TTL_S = 900;
const ALOFT_TTL_S = 300;
const GEOCODE_TTL_S = 86400;

const ZIP_RE = /^\d{5}(?:-\d{4})?$/;
const PO_BOX_PREFIX_RE = /\bP\.?\s*O\.?\s*BOX\b\s*#?\s*[A-Z0-9-]+/gi;
const COORD_PAIR_RE = /^\s*-?\d+(?:\.\d+)?\s*[,\s]\s*-?\d+(?:\.\d+)?\s*$/;

let _dbInitPromise = null;

async function ensureDbReady() {
  if (!_dbInitPromise) {
    _dbInitPromise = db.initDatabase({
      schemaSql: window.LOCO_SCHEMA_SQL || null,
      aircraftCatalog: window.LOCO_CONFIG?.aircraft_profiles || null,
    });
  }
  return _dbInitPromise;
}

function utcNowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

async function fetchJsonTimed(url, { timeoutMs = 14000, headers = {} } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const resp = await fetch(url, {
      headers: { Accept: "application/json,text/plain,*/*", ...headers },
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      const err = new Error(`HTTP ${resp.status}`);
      err.status = resp.status;
      throw err;
    }
    const data = await resp.json();
    return { data, ms: Math.round(performance.now() - t0) };
  } finally {
    clearTimeout(timer);
  }
}

function compareStationsSummary(primary, secondary) {
  if (!primary || !secondary) return null;
  const notes = [];
  if (primary.flight_category !== secondary.flight_category) {
    notes.push(
      `Flight category differs: ${primary.icao} is ${primary.flight_category} vs ${secondary.icao} ${secondary.flight_category}`
    );
  }
  const pVis = primary.visib_sm;
  const sVis = secondary.visib_sm;
  if (pVis !== null && pVis !== undefined && sVis !== null && sVis !== undefined && Math.abs(pVis - sVis) >= 2.0) {
    notes.push(`Visibility spread: ${primary.icao} ${pVis} SM vs ${secondary.icao} ${sVis} SM`);
  }
  const pW = primary.wind_speed_kt;
  const sW = secondary.wind_speed_kt;
  if (pW !== null && pW !== undefined && sW !== null && sW !== undefined && Math.abs(pW - sW) >= 5) {
    notes.push(`Wind delta: ${primary.icao} ${pW} kt vs ${secondary.icao} ${sW} kt`);
  }
  const pG = primary.wind_gust_kt || 0;
  const sG = secondary.wind_gust_kt || 0;
  if (sG > pG) {
    notes.push(`Secondary reports gusts to ${sG} kt (${secondary.icao})`);
  }
  const pC = primary.ceiling_ft;
  const sC = secondary.ceiling_ft;
  if (pC !== null && pC !== undefined && sC !== null && sC !== undefined && Math.abs(pC - sC) >= 1000) {
    notes.push(`Ceiling delta: ${primary.icao} ${pC.toLocaleString()} ft vs ${secondary.icao} ${sC.toLocaleString()} ft`);
  }
  return {
    aligned: notes.length === 0,
    has_divergence: notes.length > 0,
    notes: notes.length ? notes : [`${primary.icao} and ${secondary.icao} conditions are closely aligned.`],
  };
}

function attachStationDistance(norm, lat, lon, prefIcao = null) {
  const sLat = norm.lat;
  const sLon = norm.lon;
  if (sLat !== null && sLat !== undefined && sLon !== null && sLon !== undefined) {
    norm.distance_nm = Math.round(haversineNm(lat, lon, sLat, sLon) * 10) / 10;
    norm.bearing_cardinal = bearingCardinal(compassBearingDeg(lat, lon, sLat, sLon));
  } else {
    norm.distance_nm = prefIcao && norm.icao === prefIcao ? 0.0 : 999.0;
    norm.bearing_cardinal = "";
  }
  return norm;
}

async function collectMetarAndStations(lat, lon, { referenceIcao = null, refresh = false } = {}) {
  const t0 = performance.now();
  const pref = referenceIcao ? String(referenceIcao).trim().toUpperCase() : null;
  const ckey = `metar_v3:${lat.toFixed(2)}:${lon.toFixed(2)}:${pref || ""}`;

  if (!refresh) {
    const cached = db.getCache(ckey);
    if (cached) {
      return [
        cached,
        {
          status: cached.primary ? "ok" : "error",
          cached: true,
          latency_ms: Math.round(performance.now() - t0),
          fetched_at: utcNowIso(),
          error: cached.error || null,
        },
      ];
    }
  }

  let discovered = [];
  let error = null;
  for (const pad of [0.6, 1.2, 2.0]) {
    const bbox = `${(lat - pad).toFixed(4)},${(lon - pad).toFixed(4)},${(lat + pad).toFixed(4)},${(lon + pad).toFixed(4)}`;
    try {
      const { data } = await fetchJsonTimed(`/api/proxy?target=awc_metar&bbox=${encodeURIComponent(bbox)}&format=json`);
      if (Array.isArray(data) && data.length >= 2) {
        discovered = data;
        break;
      }
      if (Array.isArray(data) && data.length) {
        discovered = data;
      }
    } catch (err) {
      error = err?.message || String(err);
    }
  }

  const byIcao = new Map();
  for (const item of discovered) {
    const norm = attachStationDistance(normalizeAwcMetar(item), lat, lon, pref);
    const icao = norm.icao;
    if (!icao) continue;
    const prev = byIcao.get(icao);
    if (!prev || String(norm.obs_time_iso || "") > String(prev.obs_time_iso || "")) {
      byIcao.set(icao, norm);
    }
  }

  if (pref && !byIcao.has(pref)) {
    try {
      const { data } = await fetchJsonTimed(`/api/proxy?target=awc_metar&ids=${encodeURIComponent(pref)}&format=json`);
      if (Array.isArray(data) && data.length) {
        byIcao.set(pref, attachStationDistance(normalizeAwcMetar(data[0]), lat, lon, pref));
      }
    } catch (err) {
      error = error || err?.message || String(err);
    }
  }

  let stationsRanked = [...byIcao.values()].sort((a, b) => (a.distance_nm ?? 999) - (b.distance_nm ?? 999));
  if (pref && byIcao.has(pref)) {
    const prefItem = byIcao.get(pref);
    stationsRanked = [prefItem, ...stationsRanked.filter((s) => s.icao !== pref)];
  }

  const primary = stationsRanked[0] || null;
  const secondary = stationsRanked.length > 1 ? stationsRanked[1] : null;

  let history = [];
  if (primary?.icao) {
    try {
      const { data } = await fetchJsonTimed(`/api/proxy?target=awc_metar&ids=${encodeURIComponent(primary.icao)}&hours=12&format=json`);
      if (Array.isArray(data)) {
        history = data.map((h) => normalizeAwcMetar(h));
        history.sort((a, b) => String(b.obs_time_iso || "").localeCompare(String(a.obs_time_iso || "")));
      }
    } catch {
      // History optional
    }
  }

  const out = {
    primary,
    secondary,
    nearby_stations: stationsRanked.slice(0, 6).map((s) => ({
      icao: s.icao,
      name: s.name || null,
      distance_nm: s.distance_nm,
      bearing_cardinal: s.bearing_cardinal || "",
      flight_category: s.flight_category || null,
      visib_sm: s.visib_sm ?? null,
      wind_speed_kt: s.wind_speed_kt ?? null,
      wind_gust_kt: s.wind_gust_kt ?? null,
      ceiling_ft: s.ceiling_ft ?? null,
    })),
    history: history.slice(0, 15),
    comparison: compareStationsSummary(primary, secondary),
    error,
  };

  const latencyMs = Math.round(performance.now() - t0);
  if (primary) {
    db.setCache(ckey, out, METAR_TTL_S);
    return [out, { status: "ok", cached: false, latency_ms: latencyMs, fetched_at: utcNowIso(), error: null }];
  }
  return [out, { status: "error", cached: false, latency_ms: latencyMs, fetched_at: utcNowIso(), error: error || "No METAR found" }];
}

async function collectTaf(lat, lon, primaryIcao = null, { refresh = false } = {}) {
  const t0 = performance.now();
  const pref = primaryIcao ? String(primaryIcao).trim().toUpperCase() : null;
  const ckey = `taf_v2:${lat.toFixed(2)}:${lon.toFixed(2)}:${pref || ""}`;

  if (!refresh) {
    const cached = db.getCache(ckey);
    if (cached) {
      return [
        cached,
        {
          status: cached.taf ? "ok" : "error",
          cached: true,
          latency_ms: Math.round(performance.now() - t0),
          fetched_at: utcNowIso(),
          error: null,
        },
      ];
    }
  }

  let candidates = [];
  let error = null;
  if (pref) {
    try {
      const { data } = await fetchJsonTimed(`/api/proxy?target=awc_taf&ids=${encodeURIComponent(pref)}&format=json`);
      if (Array.isArray(data) && data.length) candidates = data;
    } catch (err) {
      error = err?.message || String(err);
    }
  }

  if (!candidates.length) {
    for (const delta of [0.8, 1.8]) {
      const bbox = `${(lat - delta).toFixed(4)},${(lon - delta).toFixed(4)},${(lat + delta).toFixed(4)},${(lon + delta).toFixed(4)}`;
      try {
        const { data } = await fetchJsonTimed(`/api/proxy?target=awc_taf&bbox=${encodeURIComponent(bbox)}&format=json`);
        if (Array.isArray(data) && data.length) {
          candidates = data;
          break;
        }
      } catch (err) {
        error = error || err?.message || String(err);
      }
    }
  }

  let out;
  if (!candidates.length) {
    out = { taf: null, nearest_note: "No active TAF found within 120 NM." };
  } else {
    const normalized = candidates.map((item) => attachStationDistance(normalizeAwcTaf(item), lat, lon, pref));
    normalized.sort((a, b) => (a.distance_nm ?? 999) - (b.distance_nm ?? 999));
    const chosen = normalized[0];
    const nearestNote =
      pref && chosen.icao === pref
        ? `Station TAF (${chosen.icao})`
        : `Nearest TAF station: ${chosen.icao} (${chosen.distance_nm} NM ${chosen.bearing_cardinal})`;
    out = { taf: chosen, nearest_note: nearestNote };
  }

  const latencyMs = Math.round(performance.now() - t0);
  if (out.taf) {
    db.setCache(ckey, out, TAF_TTL_S);
    return [out, { status: "ok", cached: false, latency_ms: latencyMs, fetched_at: utcNowIso(), error: null }];
  }
  return [out, { status: error ? "error" : "ok", cached: false, latency_ms: latencyMs, fetched_at: utcNowIso(), error }];
}

function parseNwsWindKt(windStr) {
  const nums = (String(windStr || "").match(/\d+/g) || []).map(Number);
  if (!nums.length) return [null, null];
  if (nums.length === 1) return [Math.round(nums[0] * 0.868976), null];
  return [Math.round(nums[0] * 0.868976), Math.round(nums[nums.length - 1] * 0.868976)];
}

async function collectNwsPoint(lat, lon, { refresh = false } = {}) {
  const t0 = performance.now();
  const ckey = `nws_v3:${lat.toFixed(2)}:${lon.toFixed(2)}`;
  if (!refresh) {
    const cached = db.getCache(ckey);
    if (cached) {
      if (cached.outside_us_coverage) {
        return [cached, { status: "degraded", cached: true, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: "Outside US NWS coverage" }];
      }
      return [cached, { status: "ok", cached: true, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: null }];
    }
  }

  try {
    const nwsHeaders = { Accept: "application/geo+json" };
    const { data: pt } = await fetchJsonTimed(`https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`, { headers: nwsHeaders });
    const props = pt?.properties || {};
    const hourlyUrl = props.forecastHourly;
    const rel = props.relativeLocation?.properties || {};
    const city = rel.city;
    const state = rel.state;

    const [hourlyRes, alertsRes] = await Promise.allSettled([
      hourlyUrl ? fetchJsonTimed(hourlyUrl, { headers: nwsHeaders }) : Promise.resolve({ data: null }),
      fetchJsonTimed(`https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`, { headers: nwsHeaders }),
    ]);

    const hourlyRaw = hourlyRes.status === "fulfilled" ? hourlyRes.value?.data?.properties?.periods || [] : [];
    const hourly = hourlyRaw.slice(0, 12).map((p) => {
      const [spdKt, maxKt] = parseNwsWindKt(p.windSpeed);
      const pop = p.probabilityOfPrecipitation?.value;
      return {
        start_time: p.startTime,
        temp_f: p.temperature,
        wind_speed_raw: p.windSpeed,
        wind_speed_kt: spdKt,
        wind_gust_kt: maxKt,
        wind_dir: p.windDirection,
        pop_pct: pop !== null && pop !== undefined ? pop : 0,
        rh_pct: p.relativeHumidity?.value ?? null,
        short_forecast: p.shortForecast,
        is_daytime: p.isDaytime,
      };
    });

    const alertsRaw = alertsRes.status === "fulfilled" ? alertsRes.value?.data?.features || [] : [];
    const alerts = alertsRaw.map((f) => {
      const ap = f?.properties || {};
      return {
        event: ap.event,
        severity: ap.severity,
        headline: ap.headline,
        expires: ap.expires,
      };
    });

    const out = {
      status: "ok",
      location_name: city && state ? `${city}, ${state}` : `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
      grid_office: props.gridId || null,
      time_zone: props.timeZone || null,
      radar_station: props.radarStation || null,
      hourly,
      alerts,
    };
    db.setCache(ckey, out, NWS_TTL_S);
    return [out, { status: "ok", cached: false, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: null }];
  } catch (err) {
    if (err?.status === 404) {
      const outsideOut = {
        status: "outside_us",
        outside_us_coverage: true,
        http_status: 404,
        location_name: `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
        grid_office: null,
        time_zone: null,
        radar_station: null,
        hourly: [],
        alerts: [],
        error: "Outside US NWS coverage area (HTTP 404)",
      };
      db.setCache(ckey, outsideOut, NWS_TTL_S);
      return [
        outsideOut,
        { status: "degraded", cached: false, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: "Outside US NWS coverage" },
      ];
    }
    const errMsg = err?.message || String(err);
    return [
      { status: "degraded", location_name: `${lat.toFixed(4)}, ${lon.toFixed(4)}`, grid_office: null, time_zone: null, hourly: [], alerts: [], error: errMsg },
      { status: "error", cached: false, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: errMsg },
    ];
  }
}

async function collectWindsAloft(lat, lon, { refresh = false } = {}) {
  const t0 = performance.now();
  const ckey = `aloft_v2:${lat.toFixed(2)}:${lon.toFixed(2)}`;
  if (!refresh) {
    const cached = db.getCache(ckey);
    if (cached) {
      return [
        cached,
        { status: cached.status || "ok", cached: true, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: null },
      ];
    }
  }

  const omUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    "&hourly=wind_speed_10m,wind_speed_80m,wind_speed_120m,wind_speed_180m," +
    "wind_direction_80m,wind_direction_120m,wind_gusts_10m" +
    "&wind_speed_unit=kn&forecast_days=1&timezone=GMT";

  try {
    const { data: payload } = await fetchJsonTimed(omUrl, { timeoutMs: 10000 });
    const hr = payload?.hourly || {};
    const times = hr.time || [];
    if (!times.length) {
      const degraded = { status: "degraded", error: "No hourly wind profile returned", hourly: [] };
      return [degraded, { status: "degraded", cached: false, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: degraded.error }];
    }

    const nowPrefix = new Date().toISOString().slice(0, 13) + ":00";
    let startIdx = 0;
    for (let i = 0; i < times.length; i += 1) {
      if (times[i] >= nowPrefix) {
        startIdx = i;
        break;
      }
    }

    const valAt = (arr, i) => (Array.isArray(arr) && i < arr.length && arr[i] !== null && arr[i] !== undefined ? Math.round(Number(arr[i]) * 10) / 10 : null);
    const dirAt = (arr, i) => (Array.isArray(arr) && i < arr.length && arr[i] !== null && arr[i] !== undefined ? Math.round(Number(arr[i])) : null);

    const rows = [];
    for (let idx = startIdx; idx < Math.min(times.length, startIdx + 6); idx += 1) {
      const w10 = valAt(hr.wind_speed_10m, idx);
      const w80 = valAt(hr.wind_speed_80m, idx);
      const w120 = valAt(hr.wind_speed_120m, idx);
      const w180 = valAt(hr.wind_speed_180m, idx);
      const ratio = w120 !== null ? Math.round(((w120 || 0) / Math.max(1.0, w10 || 0)) * 100) / 100 : 1.0;
      rows.push({
        time_utc: `${times[idx]}Z`,
        surface_10m_kt: w10,
        gust_10m_kt: valAt(hr.wind_gusts_10m, idx),
        alt_80m_kt: w80,
        alt_120m_kt: w120,
        alt_180m_kt: w180,
        dir_80m_deg: dirAt(hr.wind_direction_80m, idx),
        dir_120m_deg: dirAt(hr.wind_direction_120m, idx),
        shear_ratio: ratio,
      });
    }

    const cur = rows[0] || {};
    const w10C = cur.surface_10m_kt || 0.0;
    const w120C = cur.alt_120m_kt || 0.0;
    const aloftVals = [cur.alt_80m_kt, cur.alt_120m_kt, cur.alt_180m_kt].filter((x) => x !== null && x !== undefined);
    const maxAloft = aloftVals.length ? Math.max(...aloftVals) : null;
    const shearRatio = cur.shear_ratio || 1.0;
    const shearWarning = (w120C >= 12.0 && shearRatio >= 1.5) || w120C - w10C >= 10.0;

    const out = {
      status: "ok",
      source: "Open-Meteo Boundary Layer (10m/80m/120m/180m)",
      surface_10m_kt: cur.surface_10m_kt ?? null,
      gust_10m_kt: cur.gust_10m_kt ?? null,
      alt_80m_kt: cur.alt_80m_kt ?? null,
      alt_120m_kt: cur.alt_120m_kt ?? null,
      alt_180m_kt: cur.alt_180m_kt ?? null,
      dir_120m_deg: cur.dir_120m_deg ?? null,
      max_aloft_kt: maxAloft,
      shear_ratio: shearRatio,
      shear_warning: shearWarning,
      hourly: rows,
    };
    db.setCache(ckey, out, ALOFT_TTL_S);
    return [out, { status: "ok", cached: false, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: null }];
  } catch (err) {
    const errMsg = err?.message || String(err);
    return [
      { status: "degraded", source: "Open-Meteo", error: errMsg, hourly: [] },
      { status: "error", cached: false, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: errMsg },
    ];
  }
}

async function collectTfrs(lat, lon, { scope = "nationwide", refresh = false } = {}) {
  const t0 = performance.now();
  const rawKey = `faa_tfr_raw_v1:${scope}`;
  const nsufrKey = `nsufr_v1:${lat.toFixed(4)}:${lon.toFixed(4)}`;
  let wfsJson = null;
  let tfrList = null;
  let nsufrData = null;
  let cachedRaw = false;

  if (!refresh) {
    const cached = db.getCache(rawKey);
    if (cached) {
      wfsJson = cached.wfs;
      tfrList = cached.list;
      cachedRaw = true;
    }
    const cachedNsufr = db.getCache(nsufrKey);
    if (cachedNsufr) {
      nsufrData = cachedNsufr;
    }
  }

  let errMsg = null;
  const tasks = [];
  if (wfsJson === null && tfrList === null) {
    tasks.push(
      Promise.allSettled([
        fetchJsonTimed("/api/proxy?target=faa_tfr_wfs", { timeoutMs: 14000 }),
        fetchJsonTimed("/api/proxy?target=faa_tfr_list", { timeoutMs: 14000 }),
      ]).then(([wfsRes, listRes]) => {
        const errs = [];
        if (wfsRes.status === "fulfilled") wfsJson = wfsRes.value.data;
        else errs.push(`WFS: ${wfsRes.reason?.message || wfsRes.reason}`);
        if (listRes.status === "fulfilled") tfrList = listRes.value.data;
        else errs.push(`List: ${listRes.reason?.message || listRes.reason}`);
        errMsg = errs.length ? errs.join("; ") : null;
        if (wfsJson !== null || tfrList !== null) {
          db.setCache(rawKey, { wfs: wfsJson, list: tfrList }, TFR_TTL_S);
        }
      })
    );
  }
  if (nsufrData === null) {
    tasks.push(
      queryFaaSecurityRestrictions(lat, lon)
        .then((res) => {
          nsufrData = res;
          db.setCache(nsufrKey, res, 1800);
        })
        .catch(() => {
          nsufrData = { point_hits: [], bbox_features: [] };
        })
    );
  }
  if (tasks.length) {
    await Promise.all(tasks);
  }

  const hasNsufr = Boolean(nsufrData && ((nsufrData.point_hits || []).length || (nsufrData.bbox_features || []).length));
  if (wfsJson === null && tfrList === null && !hasNsufr) {
    return [
      {
        scope,
        feed_status: "error",
        error: errMsg || "FAA TFR feed unavailable",
        total_national_tfrs: 0,
        inside_active_tfr: false,
        inside_nsufr: false,
        active_nsufr_hits: [],
        within_5nm_buffer: false,
        nearest_tfr_nm: null,
        ops_area_tfrs: [],
        regional_tfrs: [],
        national_tfrs: [],
        map_features: { type: "FeatureCollection", features: [] },
      },
      { status: "error", cached: false, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: errMsg },
    ];
  }

  const summary = analyzeTfrs(lat, lon, wfsJson, tfrList, { scope, nsufrData });
  summary.feed_status = wfsJson ? "ok" : "degraded";
  summary.error = errMsg;
  return [
    summary,
    { status: summary.feed_status, cached: cachedRaw, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: errMsg },
  ];
}

async function collectAirspace(lat, lon, { refresh = false } = {}) {
  const t0 = performance.now();
  const ckey = `airspace_v5:${lat.toFixed(4)}:${lon.toFixed(4)}`;
  if (!refresh) {
    const cached = db.getCache(ckey);
    if (cached) {
      return [
        cached,
        { status: cached.status || "ok", cached: true, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: cached.degraded_reason || null },
      ];
    }
  }

  const out = await queryFaaAirspace(lat, lon);
  if (out.status === "ok") {
    db.setCache(ckey, out, AIRSPACE_TTL_S);
  }
  return [
    out,
    { status: out.status || "ok", cached: false, latency_ms: Math.round(performance.now() - t0), fetched_at: utcNowIso(), error: out.degraded_reason || null },
  ];
}

// =========================================================================
// Public REST-equivalent API handlers
// =========================================================================

export async function fetchBrief({ query, aircraftId, refresh = false, overrides = {} }) {
  await ensureDbReady();
  const parsedLoc = await parseLocationInput(query || "");
  const lat = parsedLoc.lat;
  const lon = parsedLoc.lon;
  const referenceIcao = parsedLoc.icao || null;
  const scope = getLocoScope();

  const allAircraft = db.listAircraft();
  const aircraft = (aircraftId ? db.getAircraft(aircraftId) : null) || allAircraft.find((a) => a.is_default) || allAircraft[0] || {
    id: 1,
    name: "DJI Mavic 2 Pro",
    max_wind_kt: 23,
    max_gust_kt: 27,
    min_temp_c: 0,
    max_temp_c: 40,
    max_ceiling_ft: 16400,
    remote_id_builtin: true,
  };

  try {
    db.addRecentQuery({
      query_text: String(query || "").trim() || `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
      lat,
      lon,
      label: parsedLoc.label,
      primary_icao: referenceIcao,
    });
  } catch {
    // Non-fatal
  }

  const [metarRes, tafRes, nwsRes, tfrRes, airRes, aloftRes] = await Promise.all([
    collectMetarAndStations(lat, lon, { referenceIcao, refresh }),
    collectTaf(lat, lon, referenceIcao, { refresh }),
    collectNwsPoint(lat, lon, { refresh }),
    collectTfrs(lat, lon, { scope, refresh }),
    collectAirspace(lat, lon, { refresh }),
    collectWindsAloft(lat, lon, { refresh }),
  ]);

  const [metarData, metarStatus] = metarRes;
  const [tafData, tafStatus] = tafRes;
  const [nwsData, nwsStatus] = nwsRes;
  const [tfrData, tfrStatus] = tfrRes;
  const [airData, airStatus] = airRes;
  const [aloftData, aloftStatus] = aloftRes;

  const outsideFaa = isOutsideFaaJurisdiction({ lat, lon, nws: nwsData, airspace: airData, tfrSummary: tfrData });
  const airPayload = airData && typeof airData === "object" ? { ...airData, outside_faa_jurisdiction: outsideFaa } : { status: "degraded", outside_faa_jurisdiction: outsideFaa };
  if (outsideFaa) {
    airPayload.surface_summary = "Outside US FAA Jurisdiction — Check Local CAA / NOTAMs";
  }
  const tfrPayload = tfrData && typeof tfrData === "object" ? { ...tfrData, outside_faa_jurisdiction: outsideFaa } : { feed_status: "error", outside_faa_jurisdiction: outsideFaa };

  const tzName = nwsData?.time_zone || resolveTimezone(lat, lon);
  const solarData = computeSolarStatus(lat, lon, new Date(), tzName);
  const decision = evaluatePart107({
    metar: metarData.primary,
    taf: tafData.taf,
    nws: nwsData,
    tfrSummary: tfrPayload,
    airspace: airPayload,
    solar: solarData,
    aircraft,
    overrides,
    windsAloft: aloftData,
  });

  return {
    generated_at: utcNowIso(),
    location: {
      query: parsedLoc.raw_query,
      label: parsedLoc.label,
      source: parsedLoc.source,
      icao: referenceIcao,
      lat,
      lon,
      formatted: formatCoords(lat, lon),
    },
    jurisdiction: {
      faa_covered: !outsideFaa,
      outside_faa: outsideFaa,
      authority: outsideFaa ? "NON-US / LOCAL CAA" : "FAA (14 CFR PART 107)",
    },
    aircraft,
    aircraft_catalog: allAircraft,
    agent_status: {
      metar: metarStatus,
      taf: tafStatus,
      nws: nwsStatus,
      aloft: aloftStatus,
      tfr: tfrStatus,
      airspace: airStatus,
    },
    metar: metarData,
    taf: tafData,
    nws: nwsData,
    winds_aloft: aloftData,
    tfr: tfrPayload,
    airspace: airPayload,
    solar: solarData,
    decision,
  };
}

export async function parseManualWeather({ rawMetar = "", rawTaf = "", aircraftId = null, lat = 39.8283, lon = -98.5795, overrides = {}, nws = null, tfr = null, airspace = null }) {
  await ensureDbReady();
  const parsedMetar = rawMetar.trim() ? parseRawMetar(rawMetar.trim()) : null;
  const parsedTaf = rawTaf.trim() ? parseRawTaf(rawTaf.trim()) : null;

  const allAircraft = db.listAircraft();
  const aircraft = (aircraftId ? db.getAircraft(aircraftId) : null) || allAircraft.find((a) => a.is_default) || allAircraft[0] || {
    name: "DJI Mavic 2 Pro",
    max_wind_kt: 23,
    max_gust_kt: 27,
    min_temp_c: 0,
    max_temp_c: 40,
    max_ceiling_ft: 16400,
    remote_id_builtin: true,
  };

  const fLat = Number(lat) || 39.8283;
  const fLon = Number(lon) || -98.5795;
  const outsideFaa = isOutsideFaaJurisdiction({ lat: fLat, lon: fLon, nws, airspace, tfrSummary: tfr });
  const airPayload = airspace && typeof airspace === "object" ? { ...airspace, outside_faa_jurisdiction: outsideFaa } : airspace;
  if (outsideFaa && airPayload) {
    airPayload.surface_summary = "Outside US FAA Jurisdiction — Check Local CAA / NOTAMs";
  }
  const tfrPayload = tfr && typeof tfr === "object" ? { ...tfr, outside_faa_jurisdiction: outsideFaa } : tfr;
  const solar = computeSolarStatus(fLat, fLon, new Date(), nws?.time_zone || resolveTimezone(fLat, fLon));

  const decision = evaluatePart107({
    metar: parsedMetar,
    taf: parsedTaf,
    nws,
    tfrSummary: tfrPayload,
    airspace: airPayload,
    solar,
    aircraft,
    overrides,
  });

  return {
    metar: parsedMetar,
    taf: parsedTaf,
    solar,
    decision,
  };
}

export async function fetchSites() {
  await ensureDbReady();
  return { sites: db.listSites() };
}

export async function createSite(site) {
  await ensureDbReady();
  const name = String(site?.name || "").trim();
  if (!name) throw new Error("Location name is required");
  const created = db.saveSite({
    name,
    lat: Number(site.lat),
    lon: Number(site.lon),
    default_icao: site.default_icao || null,
    notes: site.notes || "",
  });
  return { site: created, sites: db.listSites() };
}

export async function deleteSite(siteId) {
  await ensureDbReady();
  const deleted = db.deleteSite(siteId);
  return { deleted, sites: db.listSites() };
}

export async function fetchAircraft() {
  await ensureDbReady();
  return { aircraft: db.listAircraft() };
}

export async function saveAircraft(profile) {
  await ensureDbReady();
  const saved = db.upsertAircraft(profile);
  return { aircraft: saved, list: db.listAircraft() };
}

export async function deleteAircraft(aircraftId) {
  await ensureDbReady();
  const deleted = db.deleteAircraft(aircraftId);
  return { deleted, aircraft: db.listAircraft() };
}

export async function fetchMissions({ q = "", verdict = "" } = {}) {
  await ensureDbReady();
  return { missions: db.listMissions({ q, verdict, limit: 150 }) };
}

export async function fetchMissionDetail(id) {
  await ensureDbReady();
  const m = db.getMission(id);
  if (!m) throw new Error("Mission not found");
  return { mission: m };
}

export async function createMission(payload) {
  await ensureDbReady();
  const created = db.createMission(payload);
  return { mission: created, missions: db.listMissions({ limit: 150 }) };
}

export async function deleteMission(id) {
  await ensureDbReady();
  const deleted = db.deleteMission(id);
  return { deleted, missions: db.listMissions({ limit: 150 }) };
}

export async function fetchRecentQueries() {
  await ensureDbReady();
  return { recent: db.listRecentQueries(10) };
}

export async function archiveBriefHtml({ html = "", lat = null, lon = null }) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "").slice(0, 15) + "Z";
  const coordTag = lat !== null && lon !== null ? `${Number(lat).toFixed(4)}_${Number(lon).toFixed(4)}_` : "";
  const filename = `brief_${coordTag}${stamp}.html`;
  const doc =
    "<!DOCTYPE html><html lang='en' translate='no' class='notranslate'><head><meta charset='UTF-8'>" +
    "<meta http-equiv='Content-Language' content='en'><meta name='google' content='notranslate'>" +
    "<title>UAS Live Ops Control Online (L.O.C.O.) — Sortie Brief Archive</title>" +
    "<style>body{font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:8.5in;margin:28px auto;padding:0 28px;color:#000;line-height:1.5}" +
    ".print-header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #000;padding-bottom:12px;margin-bottom:14px}" +
    ".print-eyebrow{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.16em;color:#c00}" +
    ".print-title{font-size:20px;font-weight:800;text-transform:uppercase;margin:2px 0}" +
    ".print-subtitle{font-size:12px;color:#333}" +
    ".print-verdict{font-weight:800;padding:6px 14px;border-radius:0;color:#fff;background:#000;text-transform:uppercase;letter-spacing:.08em}" +
    ".print-verdict.go{background:#15803d}.print-verdict.caution{background:#a16207}.print-verdict.danger{background:#b91c1c}" +
    ".print-meta{display:flex;flex-wrap:wrap;gap:14px;font-size:12px;margin-bottom:12px;color:#333}" +
    ".print-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:14px 0}" +
    ".print-kpi{border:1px solid #dedede;border-top:3px solid #000;padding:8px;border-radius:0;background:#f7f7f5}" +
    ".print-kpi.go{border-top-color:#15803d}.print-kpi.caution{border-top-color:#a16207}.print-kpi.danger{border-top-color:#b91c1c}" +
    ".pk-lbl{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:#777}.pk-val{font-family:monospace;font-size:15px;font-weight:700;margin:2px 0}.pk-sub{font-size:11px;color:#333}" +
    "h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;margin:16px 0 6px;border-left:3px solid #c00;padding-left:8px}" +
    "table{width:100%;border-collapse:collapse;font-size:12px;margin:8px 0}th,td{border-bottom:1px solid #dedede;padding:5px 6px;text-align:left}" +
    "th{background:#f7f7f5;font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:#777}" +
    ".mono{font-family:monospace}.print-raw{background:#f7f7f5;border:1px solid #dedede;padding:6px 8px;font-size:11.5px;border-radius:0}" +
    ".print-footer{margin-top:16px;padding-top:10px;border-top:1px solid #000;font-size:11px;color:#333}</style>" +
    `</head><body>${html || ""}</body></html>`;
  const blob = new Blob([doc], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { filename, downloaded: true };
}

export async function fetchLiveTraffic({ lat, lon, radiusNm = 15 }) {
  return trafficFetch({ lat: Number(lat), lon: Number(lon), radiusNm: Number(radiusNm) });
}

export async function geocodeLocation(query) {
  await ensureDbReady();
  const rawQuery = String(query || "").trim();
  if (!rawQuery) return { query: "", cleaned_query: "", po_box_fallback: false, results: [] };

  const hadPoBox = PO_BOX_PREFIX_RE.test(rawQuery);
  PO_BOX_PREFIX_RE.lastIndex = 0;
  let cleaned = rawQuery.replace(PO_BOX_PREFIX_RE, " ").replace(/^[\s,;:\-/]+/, "").replace(/,\s*,+/g, ",").replace(/\s+/g, " ").trim();
  if (!cleaned) cleaned = rawQuery;

  if (COORD_PAIR_RE.test(cleaned)) {
    const parts = cleaned.replace(/,/g, " ").trim().split(/\s+/);
    const lat = Number(parts[0]);
    const lon = Number(parts[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      return {
        query: rawQuery,
        cleaned_query: cleaned,
        po_box_fallback: false,
        results: [{
          lat,
          lon,
          label: `Coordinates (${lat.toFixed(5)}, ${lon.toFixed(5)})`,
          display_name: `Coordinates (${lat.toFixed(5)}, ${lon.toFixed(5)})`,
          short_name: `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
          category: "coordinates",
          type: "point",
          zoom: 14,
          suggested_zoom: 14,
          po_box_fallback: false,
        }],
      };
    }
  }

  const token = cleaned.toUpperCase();
  const k = KNOWN_AIRPORTS[token] || (!token.startsWith("K") && token.length === 3 ? KNOWN_AIRPORTS[`K${token}`] : null);
  if (k) {
    const icaoCode = KNOWN_AIRPORTS[token] ? token : `K${token}`;
    const [apLat, apLon, apName] = k;
    return {
      query: rawQuery,
      cleaned_query: cleaned,
      po_box_fallback: false,
      results: [{
        lat: apLat,
        lon: apLon,
        label: `${icaoCode} — ${apName}`,
        display_name: `${icaoCode} — ${apName}`,
        short_name: `${icaoCode} · ${apName}`,
        category: "aeroway",
        type: "airport",
        zoom: 13,
        suggested_zoom: 13,
        po_box_fallback: false,
      }],
    };
  }

  const ckey = `geocode:v2:${cleaned.toLowerCase()}:5`;
  const cached = db.getCache(ckey);
  if (Array.isArray(cached)) {
    return {
      query: rawQuery,
      cleaned_query: cleaned,
      po_box_fallback: hadPoBox,
      cached: true,
      results: cached.map((item) => ({ ...item, po_box_fallback: hadPoBox })),
    };
  }

  const isZip = ZIP_RE.test(cleaned);
  let rawItems = [];
  if (isZip) {
    const zip5 = cleaned.slice(0, 5);
    const res1 = await fetchJsonTimed(`/api/proxy?target=nominatim&postalcode=${encodeURIComponent(zip5)}&limit=5&addressdetails=1`);
    rawItems = Array.isArray(res1.data) ? res1.data : [];
    if (!rawItems.length) {
      const res2 = await fetchJsonTimed(`/api/proxy?target=nominatim&q=${encodeURIComponent(zip5)}&limit=5&addressdetails=1`);
      rawItems = Array.isArray(res2.data) ? res2.data : [];
    }
  } else {
    const res = await fetchJsonTimed(`/api/proxy?target=nominatim&q=${encodeURIComponent(cleaned)}&limit=5&addressdetails=1`);
    rawItems = Array.isArray(res.data) ? res.data : [];
  }

  const seen = new Set();
  const results = [];
  for (const item of rawItems) {
    const lat = Number(item?.lat);
    const lon = Number(item?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const key = `${lat.toFixed(4)}:${lon.toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const addr = item.address || {};
    const shortParts = [
      addr.city || addr.town || addr.village || addr.hamlet || addr.county || "",
      addr.state_code || addr.state || "",
      addr.postcode || "",
      addr.country_code ? String(addr.country_code).toUpperCase() : "",
    ].filter(Boolean);
    const displayName = String(item.display_name || "").trim();
    const shortName = shortParts.length ? shortParts.join(", ") : displayName.split(",").slice(0, 3).join(",").trim() || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;

    const cat = String(item.category || "").toLowerCase();
    const t = String(item.type || "").toLowerCase();
    const arank = Number(item.place_rank || item.rank || 0);
    let zoom = 12;
    if (cat === "boundary" || t === "administrative") {
      if (arank <= 8) zoom = 6;
      else if (arank <= 12) zoom = 10;
      else zoom = 12;
    } else if (["postcode", "postal_code"].includes(t) || cat === "place") {
      zoom = ["state", "region"].includes(t) ? 7 : 12;
    } else if (["building", "house", "highway"].includes(cat)) {
      zoom = 15;
    }

    results.push({
      lat: Math.round(lat * 1000000) / 1000000,
      lon: Math.round(lon * 1000000) / 1000000,
      label: displayName || shortName,
      display_name: displayName || shortName,
      short_name: shortName,
      category: item.category || "",
      type: item.type || "",
      zoom,
      suggested_zoom: zoom,
      po_box_fallback: hadPoBox,
    });
  }

  if (results.length) {
    db.setCache(ckey, results, GEOCODE_TTL_S);
  }

  return {
    query: rawQuery,
    cleaned_query: cleaned,
    po_box_fallback: hadPoBox,
    cached: false,
    results,
  };
}
