/**
 * Geographic TFR analyzer, FAA ArcGIS airspace & UASFM collector, and live ADS-B traffic client.
 * Browser ES module port of core/geo_tfr.py, core/airspace.py, and core/traffic.py.
 */

import * as db from "../db.js?v=80";
import { bearingCardinal, compassBearingDeg, formatCoords, haversineNm } from "./coords.js?v=80";

const UASFM_URL =
  "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/FAA_UAS_FacilityMap_Data/FeatureServer/0/query";
const CLASS_AIRSPACE_URL =
  "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/Class_Airspace/FeatureServer/0/query";

const TRAFFIC_MEM_CACHE = new Map();

async function fetchJsonWithTimeout(url, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: { Accept: "application/json,text/plain,*/*" },
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} for ${url}`);
    }
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

export function pointInRing(lat, lon, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  let j = ring.length - 1;
  for (let i = 0; i < ring.length; i += 1) {
    const xi = Number(ring[i][0]);
    const yi = Number(ring[i][1]);
    const xj = Number(ring[j][0]);
    const yj = Number(ring[j][1]);
    const intersect = (yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
    j = i;
  }
  return inside;
}

function pointInPolygonCoords(lat, lon, rings) {
  if (!Array.isArray(rings) || !rings.length || !pointInRing(lat, lon, rings[0])) {
    return false;
  }
  for (let i = 1; i < rings.length; i += 1) {
    if (pointInRing(lat, lon, rings[i])) return false;
  }
  return true;
}

export function pointInGeometry(lat, lon, geometry) {
  if (!geometry) return false;
  const gtype = geometry.type;
  const coords = geometry.coordinates || [];
  if (gtype === "Polygon") return pointInPolygonCoords(lat, lon, coords);
  if (gtype === "MultiPolygon") return coords.some((poly) => pointInPolygonCoords(lat, lon, poly));
  return false;
}

function pointToSegmentDistanceNm(lat, lon, p1, p2) {
  const meanLatRad = ((lat + (Number(p1[1]) + Number(p2[1])) / 2) / 2) * (Math.PI / 180);
  const kx = 60.0 * Math.cos(meanLatRad);
  const ky = 60.0;

  const px = 0.0;
  const py = 0.0;
  const ax = (Number(p1[0]) - lon) * kx;
  const ay = (Number(p1[1]) - lat) * ky;
  const bx = (Number(p2[0]) - lon) * kx;
  const by = (Number(p2[1]) - lat) * ky;

  const abx = bx - ax;
  const aby = by - ay;
  const abLen2 = abx * abx + aby * aby;
  if (abLen2 <= 1e-12) return Math.hypot(px - ax, py - ay);

  let t = ((px - ax) * abx + (py - ay) * aby) / abLen2;
  t = Math.max(0.0, Math.min(1.0, t));
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  return Math.hypot(px - cx, py - cy);
}

export function distanceToGeometryNm(lat, lon, geometry) {
  if (!geometry) return null;
  if (pointInGeometry(lat, lon, geometry)) return 0.0;

  const rings = [];
  const gtype = geometry.type;
  const coords = geometry.coordinates || [];
  if (gtype === "Polygon") {
    rings.push(...coords);
  } else if (gtype === "MultiPolygon") {
    for (const poly of coords) rings.push(...poly);
  } else {
    return null;
  }

  let best = null;
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 2) continue;
    for (let i = 0; i < ring.length - 1; i += 1) {
      const d = pointToSegmentDistanceNm(lat, lon, ring[i], ring[i + 1]);
      if (best === null || d < best) best = d;
    }
    const dClose = pointToSegmentDistanceNm(lat, lon, ring[ring.length - 1], ring[0]);
    if (best === null || dClose < best) best = dClose;
  }
  return best !== null ? Math.round(best * 100) / 100 : null;
}

export function classifyTfrCategory(legal = "", title = "") {
  const blob = `${legal || ""} ${title || ""}`.toUpperCase();
  if (blob.includes("STADIUM") || blob.includes("99.7") || blob.includes("SPORTING")) return "STADIUM";
  if (blob.includes("VIP") || blob.includes("POTUS") || blob.includes("VPOTUS") || blob.includes("91.141")) return "VIP";
  if (blob.includes("SPACE") || blob.includes("ROCKET") || blob.includes("LAUNCH") || blob.includes("91.143")) return "SPACE OPS";
  if (blob.includes("THEME PARK") || blob.includes("PERMANENT")) return "PERMANENT";
  if (blob.includes("HAZARD") || blob.includes("FIRE") || blob.includes("DISASTER") || blob.includes("91.137")) return "HAZARD";
  if (blob.includes("SECURITY") || blob.includes("99.7") || blob.includes("NATIONAL DEFENSE")) return "SECURITY";
  return "OTHER";
}

function normalizeNotamId(raw = "") {
  return String(raw || "").trim().toUpperCase().replace(/^FDC\s+/i, "");
}

export function analyzeTfrs(lat, lon, wfsGeojson, tfrList = null, { opsRadiusNm = 25.0, scope = "nationwide", regionalRadiusNm = 150.0 } = {}) {
  const scopeNorm = String(scope || "nationwide").trim().toLowerCase();
  const metaById = new Map();
  if (Array.isArray(tfrList)) {
    for (const item of tfrList) {
      const nid = normalizeNotamId(item?.notam_id);
      if (nid) metaById.set(nid, item);
    }
  }

  const seenIds = new Set();
  const allTfrs = [];
  const mapFeaturesRaw = [];

  const features = wfsGeojson?.features || [];
  for (const feat of features) {
    const props = feat?.properties || {};
    const geom = feat?.geometry || null;
    const rawNotam = props.NOTAM_KEY || props.notam_id || feat?.id || "";
    const notamId = normalizeNotamId(String(rawNotam).replace("V_TFR_LOC.", ""));
    const meta = metaById.get(notamId) || {};

    const state = String(props.STATE || meta.state || "").toUpperCase();
    const facility = String(props.CNS_LOCATION_ID || meta.facility || "").toUpperCase();
    const title = props.TITLE || meta.description || "Active TFR";
    const legal = props.LEGAL || meta.type || "";
    const category = classifyTfrCategory(legal, title);

    const distNm = distanceToGeometryNm(lat, lon, geom);
    const inside = distNm === 0.0;
    const inOps = distNm !== null && distNm <= opsRadiusNm;
    const inRegion = distNm !== null && distNm <= regionalRadiusNm;

    const entry = {
      notam_id: notamId || String(props.GID || "TFR"),
      state,
      facility,
      title,
      legal,
      category,
      last_modified: props.LAST_MODIFICATION_DATETIME || meta.creation_date || null,
      inside,
      distance_nm: distNm,
      in_ops_area: inOps,
      in_regional_area: inRegion,
      has_geometry: geom !== null,
    };
    allTfrs.push(entry);

    if (geom !== null && (inOps || inRegion)) {
      mapFeaturesRaw.push({
        type: "Feature",
        geometry: geom,
        properties: {
          notam_id: entry.notam_id,
          state,
          title,
          category,
          inside,
          distance_nm: distNm,
          in_ops_area: inOps,
        },
      });
    }
    if (notamId) seenIds.add(notamId);
  }

  for (const [nid, meta] of metaById.entries()) {
    if (seenIds.has(nid)) continue;
    const state = String(meta.state || "").toUpperCase();
    const facility = String(meta.facility || "").toUpperCase();
    const desc = meta.description || "";
    const legal = meta.type || "";
    allTfrs.push({
      notam_id: nid,
      state,
      facility,
      title: desc,
      legal,
      category: classifyTfrCategory(legal, desc),
      last_modified: meta.creation_date || null,
      inside: false,
      distance_nm: null,
      in_ops_area: false,
      in_regional_area: false,
      has_geometry: false,
    });
  }

  const sortFn = (a, b) => {
    const ia = a.inside ? 0 : 1;
    const ib = b.inside ? 0 : 1;
    if (ia !== ib) return ia - ib;
    const da = a.distance_nm !== null ? a.distance_nm : 9999.0;
    const db = b.distance_nm !== null ? b.distance_nm : 9999.0;
    if (da !== db) return da - db;
    return String(a.notam_id).localeCompare(String(b.notam_id));
  };

  const opsArea = allTfrs.filter((t) => t.in_ops_area).sort(sortFn);
  const regionalTfrs = allTfrs.filter((t) => t.in_regional_area).sort(sortFn);
  const nationalTfrs = [...allTfrs].sort(sortFn).slice(0, 200);

  const insideAny = allTfrs.some((t) => t.inside);
  const withinBuffer = allTfrs.some((t) => t.distance_nm !== null && t.distance_nm > 0.0 && t.distance_nm <= 5.0);
  const nearestVals = allTfrs.map((t) => t.distance_nm).filter((v) => v !== null);
  const nearestNm = nearestVals.length ? Math.min(...nearestVals) : null;

  return {
    scope: scopeNorm,
    total_national_tfrs: allTfrs.length,
    ops_radius_nm: opsRadiusNm,
    regional_radius_nm: regionalRadiusNm,
    inside_active_tfr: insideAny,
    within_5nm_buffer: withinBuffer,
    nearest_tfr_nm: nearestNm,
    ops_area_tfrs: opsArea,
    regional_tfrs: regionalTfrs,
    national_tfrs: nationalTfrs,
    map_features: {
      type: "FeatureCollection",
      features: mapFeaturesRaw,
    },
  };
}

// =========================================================================
// FAA ArcGIS Airspace & UASFM
// =========================================================================

function toIntOrNull(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function classRank(cls = "") {
  const c = String(cls || "").toUpperCase();
  if (c === "B") return 1;
  if (c === "C") return 2;
  if (c === "D") return 3;
  if (c === "E") return 4;
  return 9;
}

export function normalizeClassAirspaceGeojson(payload) {
  const out = [];
  for (const feat of payload?.features || []) {
    const props = feat?.properties || {};
    const cls = String(props.CLASS || props.class || "").trim().toUpperCase();
    const lowRaw = String(props.LOWER_VAL ?? "").trim().toUpperCase();
    const lowUom = String(props.LOWER_UOM || "").trim().toUpperCase();
    const highRaw = String(props.UPPER_VAL ?? "").trim().toUpperCase();
    const highUom = String(props.UPPER_UOM || "").trim().toUpperCase();
    const lowerCode = String(props.LOWER_CODE || "").trim().toUpperCase();

    const lowerDesc = lowerCode === "SFC" || lowRaw === "0" ? "SFC" : `${lowRaw} ${lowUom}`.trim();
    const upperDesc = `${highRaw} ${highUom}`.trim();
    const isSurface = lowerCode === "SFC" || ["0", "000", "SFC"].includes(lowRaw);
    const controlledSurface = isSurface && (cls === "B" || cls === "C" || cls === "D" || cls === "E");

    out.push({
      type: "Feature",
      geometry: feat.geometry,
      properties: {
        name: props.NAME || props.IDENT || `Class ${cls}`,
        ident: props.IDENT || "",
        class: cls,
        lower_desc: lowerDesc || "SFC",
        upper_desc: upperDesc || "Unlim",
        is_surface: isSurface,
        controlled_surface: controlledSurface,
        airspace_type: props.TYPE_CODE || "",
      },
    });
  }
  return out;
}

export function normalizeUasfmGeojson(payload) {
  const out = [];
  for (const feat of payload?.features || []) {
    const props = feat?.properties || {};
    const ceiling = toIntOrNull(props.CEILING);
    out.push({
      type: "Feature",
      geometry: feat.geometry,
      properties: {
        ceiling,
        unit: props.UNIT || "FT",
        apt1_icao: props.APT1_ICAO || "",
        apt1_name: props.APT1_NAME || "",
        apt1_laanc: Boolean(Number(props.APT1_LAANC || 0)),
        airspace_1: props.AIRSPACE_1 || "",
      },
    });
  }
  return out;
}

export function parseAirspacePayload(lat, lon, uasfmPayload, classPayload, uasfmBboxPayload = null, classBboxPayload = null, degradedReason = null) {
  const coordsFmt = formatCoords(lat, lon);
  const uasfmGrids = [];
  let minUasfmCeiling = null;

  for (const f of uasfmPayload?.features || []) {
    const a = f?.properties || {};
    const ceilingInt = toIntOrNull(a.CEILING);
    if (ceilingInt !== null && (minUasfmCeiling === null || ceilingInt < minUasfmCeiling)) {
      minUasfmCeiling = ceilingInt;
    }
    const airports = [];
    for (let idx = 1; idx <= 5; idx += 1) {
      const icao = a[`APT${idx}_ICAO`] || a[`APT${idx}_FAAID`];
      const name = a[`APT${idx}_NAME`];
      const cls = a[`AIRSPACE_${idx}`];
      if (icao || name) {
        airports.push({
          id: icao || "",
          name: name || "",
          class: cls || "",
          laanc_enabled: Boolean(a[`APT${idx}_LAANC`]),
        });
      }
    }
    uasfmGrids.push({
      ceiling_ft: ceilingInt,
      unit: a.UNIT || "Feet",
      map_effective: a.MAP_EFF || null,
      airports,
    });
  }

  const surfaceControlled = [];
  const overlyingShelves = [];
  const specialNotes = [];

  for (const f of classPayload?.features || []) {
    const c = f?.properties || {};
    const cls = String(c.CLASS || c.class || "").trim().toUpperCase();
    const localType = String(c.LOCAL_TYPE || c.TYPE_CODE || "").trim().toUpperCase();
    const lowerVal = c.LOWER_VAL;
    const lowerCode = String(c.LOWER_CODE || "").trim().toUpperCase();
    const upperVal = c.UPPER_VAL;
    const upperUom = String(c.UPPER_UOM || "FT").trim();
    const name = c.NAME || "Airspace";
    const ident = c.IDENT || "";

    let upperStr = "Unlim";
    if (typeof upperVal === "number" && upperVal > -9000) {
      upperStr = `${Math.round(upperVal)} ${upperUom}`.trim();
    } else if (![null, undefined, -9998, -9999, "-9998", "-9999"].includes(upperVal)) {
      upperStr = `${upperVal} ${upperUom}`.trim();
    }

    const entry = {
      name,
      class: cls || localType || "SPECIAL",
      local_type: localType,
      ident,
      lower: `${typeof lowerVal === "number" ? Math.round(lowerVal) : lowerVal ?? ""} ${c.LOWER_UOM || ""} ${lowerCode}`.trim(),
      upper: upperStr,
      lower_val: lowerVal,
      lower_code: lowerCode,
    };

    if (localType === "MODE C" || !cls) {
      specialNotes.push(entry);
      continue;
    }

    const isSurface = lowerVal === 0 || String(lowerVal) === "0" || ((lowerVal === null || lowerVal === undefined) && lowerCode === "SFC") || lowerCode === "SFC";
    if (["B", "C", "D", "E"].includes(cls) && isSurface) {
      surfaceControlled.push(entry);
    } else if (["B", "C", "D", "E"].includes(cls)) {
      overlyingShelves.push(entry);
    } else {
      specialNotes.push(entry);
    }
  }

  const laancLikelyRequired = uasfmGrids.length > 0 || surfaceControlled.length > 0;
  let surfaceSummary;
  if (degradedReason) {
    surfaceSummary = "Verify in Aloft Air Control (FAA lookup degraded)";
  } else if (surfaceControlled.length) {
    const classes = [...new Set(surfaceControlled.map((x) => `Class ${x.class} (${x.ident || x.name})`))].sort().join(", ");
    surfaceSummary = `Controlled Surface Airspace — ${classes}`;
  } else if (uasfmGrids.length) {
    surfaceSummary = "Controlled Airspace Grid (UASFM Active)";
  } else {
    surfaceSummary = "Class G (Uncontrolled Surface ≤ 400 ft AGL)";
  }

  surfaceControlled.sort((a, b) => classRank(a.class) - classRank(b.class));

  return {
    status: degradedReason ? "degraded" : "ok",
    degraded_reason: degradedReason || null,
    surface_summary: surfaceSummary,
    laanc_likely_required: laancLikelyRequired,
    uasfm_ceiling_ft: minUasfmCeiling,
    uasfm_grids: uasfmGrids,
    surface_controlled: surfaceControlled,
    overlying_shelves: overlyingShelves,
    special_notes: specialNotes,
    map_airspace: {
      type: "FeatureCollection",
      features: normalizeClassAirspaceGeojson(classBboxPayload),
    },
    map_uasfm: {
      type: "FeatureCollection",
      features: normalizeUasfmGeojson(uasfmBboxPayload),
    },
    aloft: {
      url: "https://air.aloft.ai/",
      copy_coords: coordsFmt.decimal,
      dms: coordsFmt.dms,
      instructions: "Copy coords → open Aloft Air Control → paste in search bar to verify map & request LAANC.",
    },
  };
}

function pointQueryParams(lat, lon, outFields) {
  return new URLSearchParams({
    f: "geojson",
    geometry: `${lon},${lat}`,
    geometryType: "esriGeometryPoint",
    spatialRel: "esriSpatialRelIntersects",
    inSR: "4326",
    outSR: "4326",
    outFields,
    returnGeometry: "false",
  });
}

function bboxQueryParams(lat, lon, radiusDeg, outFields, extraWhere = null) {
  const minLon = lon - radiusDeg;
  const minLat = lat - radiusDeg;
  const maxLon = lon + radiusDeg;
  const maxLat = lat + radiusDeg;
  const p = new URLSearchParams({
    f: "geojson",
    geometry: `${minLon},${minLat},${maxLon},${maxLat}`,
    geometryType: "esriGeometryEnvelope",
    spatialRel: "esriSpatialRelIntersects",
    inSR: "4326",
    outSR: "4326",
    outFields,
    returnGeometry: "true",
    resultRecordCount: "250",
  });
  if (extraWhere) p.set("where", extraWhere);
  return p;
}

export async function queryFaaAirspace(lat, lon, radiusDeg = 0.25) {
  const [uasfmRes, classRes, uasfmBboxRes, classBboxRes] = await Promise.allSettled([
    fetchJsonWithTimeout(`${UASFM_URL}?${pointQueryParams(lat, lon, "CEILING,UNIT,MAP_EFF,APT1_FAAID,APT1_ICAO,APT1_NAME,APT1_LAANC,AIRSPACE_1,APT2_FAAID,APT2_ICAO,APT2_NAME,APT2_LAANC,AIRSPACE_2")}`),
    fetchJsonWithTimeout(`${CLASS_AIRSPACE_URL}?${pointQueryParams(lat, lon, "NAME,CLASS,LOWER_VAL,LOWER_UOM,LOWER_CODE,UPPER_VAL,UPPER_UOM,IDENT,LOCAL_TYPE")}`),
    fetchJsonWithTimeout(`${UASFM_URL}?${bboxQueryParams(lat, lon, Math.min(radiusDeg, 0.22), "CEILING,UNIT,APT1_ICAO,APT1_NAME,APT1_LAANC,AIRSPACE_1")}`),
    fetchJsonWithTimeout(`${CLASS_AIRSPACE_URL}?${bboxQueryParams(lat, lon, radiusDeg, "NAME,IDENT,CLASS,LOCAL_TYPE,LOWER_VAL,LOWER_UOM,LOWER_CODE,UPPER_VAL,UPPER_UOM", "LOWER_CODE='SFC' OR LOWER_VAL='0'")}`),
  ]);

  const errors = [];
  const uasfmPayload = uasfmRes.status === "fulfilled" ? uasfmRes.value : (errors.push(`UASFM: ${uasfmRes.reason?.message || uasfmRes.reason}`), null);
  const classPayload = classRes.status === "fulfilled" ? classRes.value : (errors.push(`ClassAirspace: ${classRes.reason?.message || classRes.reason}`), null);
  const uasfmBbox = uasfmBboxRes.status === "fulfilled" ? uasfmBboxRes.value : null;
  const classBbox = classBboxRes.status === "fulfilled" ? classBboxRes.value : null;

  if (uasfmPayload === null && classPayload === null) {
    return parseAirspacePayload(lat, lon, null, null, null, null, errors.join("; ") || "FAA ArcGIS unavailable");
  }

  return parseAirspacePayload(lat, lon, uasfmPayload, classPayload, uasfmBbox, classBbox, null);
}

// =========================================================================
// Live ADS-B Traffic (opendata.adsb.fi via Proxy + OpenSky direct fallback)
// =========================================================================

function computeThreat(distanceNm, altBaroFt, verticalRateFpm) {
  if (distanceNm <= 2.0 && (altBaroFt === null || altBaroFt <= 1500)) {
    return { threat: "HIGH", score: 1 };
  }
  if (distanceNm <= 5.0 && (altBaroFt === null || altBaroFt <= 2500)) {
    return { threat: "LOW_ALT_CAUTION", score: 2 };
  }
  if (distanceNm <= 5.0 && verticalRateFpm !== null && verticalRateFpm < -400 && (altBaroFt || 9999) <= 4500) {
    return { threat: "DESCENDING_NEAR", score: 2 };
  }
  if (distanceNm <= 8.0 && (altBaroFt === null || altBaroFt <= 3500)) {
    return { threat: "MODERATE", score: 3 };
  }
  return { threat: "ADVISORY", score: 4 };
}

function normalizeAdsbFiAircraft(item, refLat, refLon) {
  const acLat = item?.lat;
  const acLon = item?.lon;
  if (acLat === null || acLat === undefined || acLon === null || acLon === undefined) return null;
  const fLat = Number(acLat);
  const fLon = Number(acLon);
  const distNm = haversineNm(refLat, refLon, fLat, fLon);
  const bearing = compassBearingDeg(refLat, refLon, fLat, fLon);
  const card = bearingCardinal(bearing);

  let altRaw = item.alt_baro;
  if (altRaw === "ground" || altRaw === null || altRaw === undefined) {
    if (altRaw === "ground") return null;
    altRaw = item.alt_geom;
  }
  let altFt = null;
  if (altRaw !== null && altRaw !== undefined) {
    const n = Number(altRaw);
    if (Number.isFinite(n)) altFt = Math.round(n);
  }
  if (altFt !== null && altFt > 18000) return null;

  const gs = Number.isFinite(Number(item.gs)) ? Math.round(Number(item.gs)) : null;
  const track = Number.isFinite(Number(item.track)) ? Math.round(Number(item.track)) : null;
  const vrate = Number.isFinite(Number(item.baro_rate)) ? Math.round(Number(item.baro_rate)) : null;

  const { threat, score } = computeThreat(distNm, altFt, vrate);
  const callsign = String(item.flight || item.r || item.hex || "UNKNOWN").trim();

  return {
    hex: String(item.hex || "").toUpperCase(),
    callsign,
    registration: item.r || "",
    aircraft_type: item.t || "",
    lat: Math.round(fLat * 100000) / 100000,
    lon: Math.round(fLon * 100000) / 100000,
    alt_ft: altFt,
    gs_kt: gs,
    track_deg: track,
    vrate_fpm: vrate,
    squawk: item.squawk || "",
    distance_nm: Math.round(distNm * 100) / 100,
    bearing_deg: Math.round(bearing),
    cardinal: card,
    threat,
    threat_score: score,
  };
}

function normalizeOpenskyState(st, refLat, refLon) {
  if (!Array.isArray(st) || st.length < 11) return null;
  const acLon = st[5];
  const acLat = st[6];
  if (acLat === null || acLat === undefined || acLon === null || acLon === undefined || st[8]) return null;
  const fLat = Number(acLat);
  const fLon = Number(acLon);
  const altM = st[7] !== null && st[7] !== undefined ? st[7] : st[13];
  const altFt = altM !== null && altM !== undefined ? Math.round(Number(altM) * 3.28084) : null;
  if (altFt !== null && altFt > 18000) return null;

  const distNm = haversineNm(refLat, refLon, fLat, fLon);
  const bearing = compassBearingDeg(refLat, refLon, fLat, fLon);
  const card = bearingCardinal(bearing);
  const gs = st[9] !== null && st[9] !== undefined ? Math.round(Number(st[9]) * 1.94384) : null;
  const track = st[10] !== null && st[10] !== undefined ? Math.round(Number(st[10])) : null;
  const vrate = st[11] !== null && st[11] !== undefined ? Math.round(Number(st[11]) * 196.85) : null;

  const { threat, score } = computeThreat(distNm, altFt, vrate);
  return {
    hex: String(st[0] || "").toUpperCase(),
    callsign: String(st[1] || st[0] || "UNKNOWN").trim(),
    registration: "",
    aircraft_type: "",
    lat: Math.round(fLat * 100000) / 100000,
    lon: Math.round(fLon * 100000) / 100000,
    alt_ft: altFt,
    gs_kt: gs,
    track_deg: track,
    vrate_fpm: vrate,
    squawk: st[14] || "",
    distance_nm: Math.round(distNm * 100) / 100,
    bearing_deg: Math.round(bearing),
    cardinal: card,
    threat,
    threat_score: score,
  };
}

function summarizeTraffic(aircraftList, radiusNm, provider, status = "ok", error = null) {
  const filtered = aircraftList
    .filter((a) => a.distance_nm <= radiusNm)
    .sort((a, b) => a.threat_score - b.threat_score || a.distance_nm - b.distance_nm)
    .slice(0, 60);

  const highCount = filtered.filter((a) => a.threat === "HIGH" || a.threat === "LOW_ALT_CAUTION").length;
  const lowAltCount = filtered.filter((a) => a.alt_ft !== null && a.alt_ft <= 2000).length;

  return {
    status,
    provider,
    radius_nm: radiusNm,
    total_contacts: filtered.length,
    high_or_low_alt_alerts: highCount,
    low_alt_count: lowAltCount,
    nearest_contact: filtered[0] || null,
    aircraft: filtered,
    error,
    flightaware_url: "https://www.flightaware.com/live/",
    fetched_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

export async function fetchLiveTraffic({ lat, lon, radiusNm = 15.0 }) {
  const rad = Math.max(3.0, Math.min(50.0, Number(radiusNm) || 15.0));
  const cacheKey = `${lat.toFixed(2)}:${lon.toFixed(2)}:${Math.round(rad)}`;
  const now = Date.now();

  const memHit = TRAFFIC_MEM_CACHE.get(cacheKey);
  if (memHit && now < memHit.exp) {
    return { ...memHit.val, cached: true };
  }

  try {
    const dbHit = db.getCache(`traffic:${cacheKey}`);
    if (dbHit) {
      TRAFFIC_MEM_CACHE.set(cacheKey, { exp: now + 10000, val: dbHit });
      return { ...dbHit, cached: true };
    }
  } catch {
    // Ignore DB cache errors
  }

  const errors = [];
  // 1. Primary via Cloudflare Pages Function CORS relay
  try {
    const proxyUrl = `/api/proxy?target=adsb_fi&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&dist=${Math.round(rad)}`;
    const data = await fetchJsonWithTimeout(proxyUrl, 9000);
    const rawAc = data?.aircraft || [];
    const norm = rawAc.map((a) => normalizeAdsbFiAircraft(a, lat, lon)).filter(Boolean);
    const result = summarizeTraffic(norm, rad, "opendata.adsb.fi (Live ADS-B)");
    TRAFFIC_MEM_CACHE.set(cacheKey, { exp: Date.now() + 10000, val: result });
    try {
      db.setCache(`traffic:${cacheKey}`, result, 10.0);
    } catch {
      // Ignore cache write errors
    }
    return { ...result, cached: false };
  } catch (err) {
    errors.push(`adsb.fi: ${err?.message || err}`);
  }

  // 2. Fallback: OpenSky Network
  try {
    const dlat = rad / 60.0;
    const dlon = rad / (60.0 * Math.max(0.2, Math.abs(Math.cos((lat * Math.PI) / 180))));
    const osUrl = `https://opensky-network.org/api/states/all?lamin=${(lat - dlat).toFixed(4)}&lomin=${(lon - dlon).toFixed(4)}&lamax=${(lat + dlat).toFixed(4)}&lomax=${(lon + dlon).toFixed(4)}`;
    const data = await fetchJsonWithTimeout(osUrl, 9000);
    const states = data?.states || [];
    const norm = states.map((s) => normalizeOpenskyState(s, lat, lon)).filter(Boolean);
    const result = summarizeTraffic(norm, rad, "opensky-network.org (ADS-B fallback)");
    TRAFFIC_MEM_CACHE.set(cacheKey, { exp: Date.now() + 10000, val: result });
    try {
      db.setCache(`traffic:${cacheKey}`, result, 10.0);
    } catch {
      // Ignore cache write errors
    }
    return { ...result, cached: false };
  } catch (err) {
    errors.push(`OpenSky: ${err?.message || err}`);
  }

  return summarizeTraffic([], rad, "Unavailable", "error", errors.join("; "));
}
