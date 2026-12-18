/**
 * Geographic TFR analyzer, FAA ArcGIS airspace & UASFM collector, and live ADS-B traffic client.
 * Browser ES module port of core/geo_tfr.py, core/airspace.py, and core/traffic.py.
 */

import * as db from "../db.js?v=89";
import { bearingCardinal, compassBearingDeg, formatCoords, haversineNm } from "./coords.js?v=89";

const UASFM_URL =
  "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/FAA_UAS_FacilityMap_Data/FeatureServer/0/query";
const CLASS_AIRSPACE_URL =
  "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/Class_Airspace/FeatureServer/0/query";
const NSUFR_URL =
  "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/DoD_Mar_13/FeatureServer/0/query";
const PART_TIME_NSUFR_URL =
  "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/Part_Time_National_Security_UAS_Flight_Restrictions/FeatureServer/0/query";
const PROHIBITED_URL =
  "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/Prohibited_Areas/FeatureServer/0/query";

const TRAFFIC_MEM_CACHE = new Map();
let ADSB_COOLDOWN_UNTIL_MS = 0;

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
  if (blob.includes("STADIUM") || blob.includes("SPORTING") || blob.includes("SPORT")) return "STADIUM";
  if (blob.includes("VIP") || blob.includes("POTUS") || blob.includes("VPOTUS") || blob.includes("91.141")) return "VIP";
  if (blob.includes("SPACE") || blob.includes("ROCKET") || blob.includes("LAUNCH") || blob.includes("91.143")) return "SPACE OPS";
  if (blob.includes("THEME PARK") || blob.includes("PERMANENT")) return "PERMANENT";
  if (blob.includes("HAZARD") || blob.includes("FIRE") || blob.includes("DISASTER") || blob.includes("91.137")) return "HAZARD";
  if (blob.includes("SECURITY") || blob.includes("99.7") || blob.includes("NATIONAL DEFENSE") || blob.includes("BORDER")) return "SECURITY";
  return "OTHER";
}

function normalizeNotamId(raw = "") {
  return String(raw || "").trim().toUpperCase().replace(/^FDC\s+/i, "");
}

function findRelatedNotam(props, metaById, seenIds) {
  const baseVal = String(props?.Base || "").trim().toUpperCase();
  const branch = String(props?.Branch || "").trim().toUpperCase();
  const stateRaw = String(props?.State || "").trim().toUpperCase();
  const states = new Set(stateRaw.split(",").map((s) => s.trim()).filter(Boolean));

  let bestNid = null;
  let bestDesc = "";
  for (const [nid, meta] of metaById.entries()) {
    if (seenIds.has(nid)) continue;
    const mType = String(meta?.type || "").toUpperCase();
    const mFac = String(meta?.facility || "").trim().toUpperCase();
    const mState = String(meta?.state || "").trim().toUpperCase();
    const mDesc = String(meta?.description || "");
    const mDescU = mDesc.toUpperCase();
    if (!mType.includes("SECURITY") && !mDescU.includes("99.7") && !mDescU.includes("BORDER")) continue;
    if (mFac && baseVal && mFac === baseVal && mState && states.has(mState)) {
      bestNid = nid;
      bestDesc = mDesc;
      break;
    }
    if (mDescU.includes("BORDER") && branch === "CBP" && mState && states.has(mState)) {
      bestNid = nid;
      bestDesc = mDesc;
    }
  }
  if (bestNid) {
    return {
      relatedNotam: bestNid,
      detailUrl: `https://tfr.faa.gov/tfr3/?page=detail_${bestNid.replace(/\//g, "_")}`,
      relatedDesc: bestDesc,
    };
  }
  return { relatedNotam: null, detailUrl: null, relatedDesc: "" };
}

function normalizeSecurityRecords(lat, lon, nsufrData, metaById, seenIds, opsRadiusNm, regionalRadiusNm, nowMs = Date.now()) {
  if (!nsufrData) return { entries: [], mapFeatures: [] };
  const merged = new Map();

  const recordKey = (props, source) => {
    const ident = String(props?.FAA_ID || props?.NAME || props?.GLOBAL_ID || props?.OBJECTID || "").trim();
    return ident ? `${source}:${ident}` : "";
  };

  for (const item of nsufrData.point_hits || []) {
    const source = String(item?._source || item?.properties?._source || "nsufr");
    const props = item?.attributes || item?.properties || item || {};
    const key = recordKey(props, source);
    if (!key) continue;
    merged.set(key, { source, props: { ...props }, geom: null, pointHit: true });
  }

  for (const feat of nsufrData.bbox_features || []) {
    const source = String(feat?._source || feat?.properties?._source || "nsufr");
    const props = feat?.properties || feat?.attributes || {};
    const geom = feat?.geometry || null;
    const key = recordKey(props, source);
    if (!key) continue;
    const prev = merged.get(key);
    if (prev) {
      prev.geom = geom || prev.geom;
      prev.props = { ...props, ...prev.props };
    } else {
      merged.set(key, { source, props: { ...props }, geom, pointHit: false });
    }
  }

  const entries = [];
  const mapFeatures = [];

  for (const rec of merged.values()) {
    const { source, props, geom, pointHit } = rec;
    let upcoming = false;

    if (source === "part_time_nsufr" || ("ACTIVETIME" in props && "ENDTIME" in props)) {
      const activeMs = Number(props.ACTIVETIME);
      const endMs = Number(props.ENDTIME);
      const alertMs = Number(props.ALERTTIME);
      if (Number.isFinite(endMs) && endMs < nowMs) continue;
      const isActive = Number.isFinite(activeMs) && Number.isFinite(endMs) && activeMs <= nowMs && nowMs <= endMs;
      const isUpcoming = Number.isFinite(alertMs) && Number.isFinite(activeMs) && alertMs <= nowMs && nowMs < activeMs;
      if (!isActive && !isUpcoming) continue;
      upcoming = !isActive;
    }

    let category;
    let notamId;
    let proponent;
    let floorTxt;
    let ceilingTxt;
    let poc;
    let state;
    let title;
    let legal;
    let relatedNotam = null;
    let detailUrl = null;

    if (source === "prohibited" || String(props.TYPE_CODE || "").trim().toUpperCase() === "P") {
      category = "PROHIBITED";
      notamId = String(props.NAME || props.OBJECTID || "PROHIBITED").trim();
      proponent = "FAA Prohibited Area";
      floorTxt = "Surface";
      const upperVal = props.UPPER_VAL;
      const upperUom = String(props.UPPER_UOM || "FT").trim();
      const upperCode = String(props.UPPER_CODE || "MSL").trim();
      ceilingTxt = upperVal !== null && upperVal !== undefined && String(upperVal).trim() !== ""
        ? `${upperVal} ${upperUom} ${upperCode}`.trim()
        : "Unlim";
      poc = "FAA / Controlling Agency (14 CFR § 91.133 — Flight Prohibited)";
      const city = String(props.CITY || "").trim();
      state = String(props.STATE || "").trim().toUpperCase();
      title = `Prohibited Area ${notamId}${city || state ? ` — ${city}, ${state}` : ""}`;
      legal = "14 CFR 91.133";
    } else {
      category = "SECURITY";
      notamId = String(props.FAA_ID || props.Facility || props.Base || "NSUFR").trim();
      proponent = [props.Proponent, props.Branch].map((v) => String(v || "").trim()).filter(Boolean).join(" / ") || "DOD / DHS";
      floorTxt = String(props.Floor || "Surface").trim();
      ceilingTxt = String(props.Ceiling || "400' AGL").trim();
      poc = String(props.POC || "").trim();
      state = String(props.State || "").trim().toUpperCase();
      const rel = findRelatedNotam(props, metaById, seenIds);
      relatedNotam = rel.relatedNotam;
      detailUrl = rel.detailUrl;
      const titleBase = [props.Base, props.Facility].map((v) => String(v || "").trim()).filter(Boolean).join(" ") || notamId;
      title = rel.relatedDesc
        ? `14 CFR § 99.7 NSUFR — ${rel.relatedDesc}`
        : `14 CFR § 99.7 National Security UAS Flight Restriction (${titleBase})`;
      if (upcoming) title = `[UPCOMING] ${title}`;
      legal = "14 CFR 99.7 SSI";
    }

    const insideGeom = Boolean(pointHit || (geom !== null && pointInGeometry(lat, lon, geom)));
    const inside = insideGeom && !upcoming;
    const distNm = insideGeom ? 0.0 : geom !== null ? distanceToGeometryNm(lat, lon, geom) : null;
    const inOps = inside || (distNm !== null && distNm <= opsRadiusNm);
    const inRegion = inside || (distNm !== null && distNm <= regionalRadiusNm);

    entries.push({
      notam_id: notamId,
      state,
      facility: String(props.Base || "").trim().toUpperCase(),
      title,
      legal,
      category,
      last_modified: null,
      inside,
      distance_nm: distNm,
      in_ops_area: inOps,
      in_regional_area: inRegion,
      has_geometry: geom !== null,
      is_nsufr: true,
      upcoming,
      proponent,
      floor: floorTxt,
      ceiling: ceilingTxt,
      poc,
      related_notam: relatedNotam,
      detail_url: detailUrl,
    });

    if (geom !== null && (inOps || inRegion)) {
      mapFeatures.push({
        type: "Feature",
        geometry: geom,
        properties: {
          notam_id: notamId,
          state,
          title,
          category,
          inside,
          distance_nm: distNm,
          in_ops_area: inOps,
          is_nsufr: true,
          upcoming,
          proponent,
          floor: floorTxt,
          ceiling: ceilingTxt,
          poc,
          related_notam: relatedNotam,
          detail_url: detailUrl,
        },
      });
    }
  }

  return { entries, mapFeatures };
}

export function analyzeTfrs(
  lat,
  lon,
  wfsGeojson,
  tfrList = null,
  { opsRadiusNm = 25.0, scope = "nationwide", regionalRadiusNm = 150.0, nsufrData = null, nowMs = Date.now() } = {}
) {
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

  const sec = normalizeSecurityRecords(lat, lon, nsufrData, metaById, seenIds, opsRadiusNm, regionalRadiusNm, nowMs);
  allTfrs.push(...sec.entries);
  mapFeaturesRaw.push(...sec.mapFeatures);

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

  const activeNsufrHits = allTfrs.filter((t) => t.inside && t.is_nsufr);
  const insideNsufr = activeNsufrHits.length > 0;
  const insideAny = allTfrs.some((t) => t.inside);
  const withinBuffer = allTfrs.some((t) => t.distance_nm !== null && t.distance_nm > 0.0 && t.distance_nm <= 5.0 && !t.upcoming);
  const nearestVals = allTfrs.map((t) => t.distance_nm).filter((v) => v !== null);
  const nearestNm = nearestVals.length ? Math.min(...nearestVals) : null;

  return {
    scope: scopeNorm,
    total_national_tfrs: allTfrs.length,
    ops_radius_nm: opsRadiusNm,
    regional_radius_nm: regionalRadiusNm,
    inside_active_tfr: insideAny,
    inside_nsufr: insideNsufr,
    active_nsufr_hits: activeNsufrHits,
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

function isZeroFloor(lowerVal, lowerCode) {
  if (lowerVal === 0) return true;
  const raw = lowerVal === null || lowerVal === undefined ? "" : String(lowerVal).trim().toUpperCase();
  if (raw === "0" || raw === "000" || raw === "SFC") return true;
  return raw === "" && lowerCode === "SFC";
}

function formatAirspaceAlt(val, uom, code, fallback = "") {
  if (typeof val === "number" && val <= -9000) return "Unlim";
  if ([-9998, -9999, "-9998", "-9999"].includes(val)) return "Unlim";
  const uomStr = String(uom || "").trim();
  const codeStr = String(code || "").trim().toUpperCase();
  if (isZeroFloor(val, codeStr)) return "SFC";
  if (val !== null && val !== undefined && String(val).trim() !== "") {
    const valStr = typeof val === "number" && Number.isFinite(val) ? String(Math.round(val)) : String(val).trim();
    const displayCode = codeStr === "SFC" ? "AGL" : codeStr;
    return [valStr, uomStr, displayCode].filter(Boolean).join(" ");
  }
  return codeStr || fallback;
}

export function normalizeClassAirspaceGeojson(payload) {
  const classOrder = { E: 0, D: 1, C: 2, B: 3 };
  const items = [];
  for (const feat of payload?.features || []) {
    if (!feat || !feat.geometry) continue;
    const props = feat.properties || {};
    const cls = String(props.CLASS || props.class || "").trim().toUpperCase();
    const localType = String(props.LOCAL_TYPE || props.TYPE_CODE || "").trim().toUpperCase();
    if (localType === "MODE C" || !["B", "C", "D", "E"].includes(cls)) continue;
    if (["CLASS_E5", "CLASS_E6"].includes(localType)) continue;

    const lowerCode = String(props.LOWER_CODE || "").trim().toUpperCase();
    const zeroFloor = isZeroFloor(props.LOWER_VAL, lowerCode);
    if (cls === "E" && !zeroFloor) continue;

    const isSurface = zeroFloor;
    const controlledSurface = isSurface && !["CLASS_E3", "CLASS_E4"].includes(localType);
    const lower = formatAirspaceAlt(props.LOWER_VAL, props.LOWER_UOM, lowerCode, "--");
    const upper = formatAirspaceAlt(props.UPPER_VAL, props.UPPER_UOM || "FT", props.UPPER_CODE, "Unlim");

    const cleanFeat = {
      type: "Feature",
      geometry: feat.geometry,
      properties: {
        name: String(props.NAME || props.IDENT || `Class ${cls}`),
        ident: String(props.IDENT || ""),
        class: cls,
        local_type: localType,
        lower,
        upper,
        lower_val: props.LOWER_VAL ?? null,
        lower_code: lowerCode,
        is_surface: Boolean(isSurface),
        controlled_surface: Boolean(controlledSurface),
      },
    };
    items.push({
      surfaceKey: isSurface ? 1 : 0,
      classKey: classOrder[cls] ?? 0,
      feature: cleanFeat,
    });
  }
  items.sort((a, b) => a.surfaceKey - b.surfaceKey || a.classKey - b.classKey);
  return items.map((x) => x.feature);
}

export function normalizeUasfmGeojson(payload) {
  const out = [];
  for (const feat of payload?.features || []) {
    if (!feat || !feat.geometry) continue;
    const props = feat.properties || {};
    const ceiling = toIntOrNull(props.CEILING);
    out.push({
      type: "Feature",
      geometry: feat.geometry,
      properties: {
        ceiling_ft: ceiling,
        unit: String(props.UNIT || "Feet"),
        airport_id: String(props.APT1_ICAO || props.APT1_FAAID || ""),
        airport_name: String(props.APT1_NAME || ""),
        airspace_class: String(props.AIRSPACE_1 || ""),
        laanc_enabled: Boolean(Number(props.APT1_LAANC || 0)),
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

    const lower = formatAirspaceAlt(lowerVal, c.LOWER_UOM, lowerCode, "--");
    const upperStr = formatAirspaceAlt(upperVal, upperUom, c.UPPER_CODE, "Unlim");

    const entry = {
      name,
      class: cls || localType || "SPECIAL",
      local_type: localType,
      ident,
      lower,
      upper: upperStr,
      lower_val: lowerVal,
      lower_code: lowerCode,
    };

    if (localType === "MODE C" || !cls) {
      specialNotes.push(entry);
      continue;
    }

    if (cls === "E" && ["CLASS_E5", "CLASS_E6"].includes(localType)) {
      overlyingShelves.push(entry);
    } else if (cls === "E" && ["CLASS_E3", "CLASS_E4"].includes(localType)) {
      specialNotes.push(entry);
    } else if (["B", "C", "D", "E"].includes(cls) && isZeroFloor(lowerVal, lowerCode)) {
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
    fetchJsonWithTimeout(`${CLASS_AIRSPACE_URL}?${pointQueryParams(lat, lon, "NAME,CLASS,LOWER_VAL,LOWER_UOM,LOWER_CODE,UPPER_VAL,UPPER_UOM,UPPER_CODE,IDENT,LOCAL_TYPE")}`),
    fetchJsonWithTimeout(`${UASFM_URL}?${bboxQueryParams(lat, lon, Math.min(radiusDeg, 0.22), "CEILING,UNIT,APT1_ICAO,APT1_FAAID,APT1_NAME,APT1_LAANC,AIRSPACE_1")}`),
    fetchJsonWithTimeout(`${CLASS_AIRSPACE_URL}?${bboxQueryParams(lat, lon, radiusDeg, "NAME,IDENT,CLASS,LOCAL_TYPE,LOWER_VAL,LOWER_UOM,LOWER_CODE,UPPER_VAL,UPPER_UOM,UPPER_CODE", "CLASS IN ('B','C','D') OR (CLASS='E' AND LOWER_VAL=0)")}`),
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

export async function queryFaaSecurityRestrictions(lat, lon, radiusDeg = 0.42) {
  const layers = [
    ["nsufr", NSUFR_URL, "OBJECTID,FAA_ID,Proponent,Branch,Base,Facility,Airspace,Reason,State,POC,Floor,Ceiling"],
    ["part_time_nsufr", PART_TIME_NSUFR_URL, "OBJECTID,FAA_ID,Proponent,Branch,Base,Facility,Airspace,Reason,State,POC,Floor,Ceiling,ALERTTIME,ACTIVETIME,ENDTIME,ALERTYPE"],
    ["prohibited", PROHIBITED_URL, "OBJECTID,GLOBAL_ID,NAME,TYPE_CODE,CITY,STATE,UPPER_VAL,UPPER_UOM,UPPER_CODE"],
  ];

  const ptPromises = layers.map(([source, baseUrl, fields]) =>
    fetchJsonWithTimeout(`${baseUrl}?${pointQueryParams(lat, lon, fields)}`).then((data) =>
      (data?.features || []).map((f) => ({
        _source: source,
        attributes: { ...(f.properties || f.attributes || {}), _source: source },
      }))
    )
  );

  const bbPromises = layers.map(([source, baseUrl, fields]) => {
    const params = bboxQueryParams(lat, lon, radiusDeg, fields);
    params.set("geometryPrecision", "4");
    params.set("maxAllowableOffset", "0.0005");
    params.set("resultRecordCount", "80");
    return fetchJsonWithTimeout(`${baseUrl}?${params}`).then((data) =>
      (data?.features || [])
        .filter((f) => f && f.geometry)
        .map((f) => ({
          ...f,
          _source: source,
          properties: { ...(f.properties || {}), _source: source },
        }))
    );
  });

  const settled = await Promise.allSettled([...ptPromises, ...bbPromises]);
  const pointHits = [];
  const bboxFeatures = [];
  settled.slice(0, layers.length).forEach((res) => {
    if (res.status === "fulfilled") pointHits.push(...res.value);
  });
  settled.slice(layers.length).forEach((res) => {
    if (res.status === "fulfilled") bboxFeatures.push(...res.value);
  });

  return { point_hits: pointHits, bbox_features: bboxFeatures };
}

// =========================================================================
// Live ADS-B Traffic (api.adsb.lol + opendata.adsb.fi via Proxy + OpenSky direct fallback)
// =========================================================================

function flightawareUrl(callsign, registration) {
  const ident = String(callsign || registration || "").trim().toUpperCase();
  return ident ? `https://www.flightaware.com/live/flight/${encodeURIComponent(ident)}` : null;
}

function computeThreat(airborne, altFt, distanceNm, isHeli) {
  if (!airborne) return "LOW";
  if ((altFt !== null && altFt <= 1500 && distanceNm <= 5.0) || (isHeli && distanceNm <= 5.0)) {
    return "HIGH";
  }
  if (altFt !== null && altFt <= 3000 && distanceNm <= 10.0) {
    return "MEDIUM";
  }
  return "LOW";
}

function normalizeAdsbV2Aircraft(item, refLat, refLon) {
  const acLat = item?.lat;
  const acLon = item?.lon;
  if (acLat === null || acLat === undefined || acLon === null || acLon === undefined) return null;
  const fLat = Number(acLat);
  const fLon = Number(acLon);

  const altRaw = item.alt_baro;
  let onGround = false;
  let altFt = null;
  if (typeof altRaw === "string" && altRaw.trim().toLowerCase() === "ground") {
    onGround = true;
    altFt = 0;
  } else if (typeof altRaw === "number" && Number.isFinite(altRaw)) {
    altFt = Math.round(altRaw);
    if (altFt <= 50 && Number(item.gs || 0) < 35) onGround = true;
  } else if (typeof item.alt_geom === "number" && Number.isFinite(item.alt_geom)) {
    altFt = Math.round(item.alt_geom);
  }
  if (altFt !== null && altFt > 18000) return null;

  const callsign = String(item.flight || "").trim().toUpperCase();
  const reg = String(item.r || "").trim().toUpperCase();
  const category = String(item.category || "").trim().toUpperCase();
  const desc = String(item.desc || "").trim();
  const typeCode = String(item.t || "").trim().toUpperCase();
  const isHeli =
    category === "A7" ||
    ["HELI", "ROTOR", "BELL", "ROBINSON", "SIKORSKY", "AIRBUS H"].some((w) => desc.toUpperCase().includes(w)) ||
    ["H60", "B407", "R44", "R22", "EC35", "EC45", "AS35", "A109", "AW139", "S76"].some((p) => typeCode.startsWith(p));

  const distNm = Math.round(haversineNm(refLat, refLon, fLat, fLon) * 100) / 100;
  const bearing = compassBearingDeg(refLat, refLon, fLat, fLon);
  const card = bearingCardinal(bearing);
  const gs = Number.isFinite(Number(item.gs)) ? Math.round(Number(item.gs)) : null;
  const track = Number.isFinite(Number(item.track)) ? Math.round(Number(item.track) * 10) / 10 : null;
  const vrate = Number.isFinite(Number(item.baro_rate)) ? Math.round(Number(item.baro_rate)) : null;
  const airborne = !onGround;

  return {
    hex: String(item.hex || "").trim().toLowerCase(),
    callsign: callsign || reg || String(item.hex || "UNKNOWN").toUpperCase(),
    registration: reg,
    type_code: typeCode,
    description: desc,
    operator: String(item.ownOp || "").trim(),
    category,
    is_helicopter: isHeli,
    on_ground: onGround,
    alt_ft: altFt,
    speed_kt: gs,
    track_deg: track,
    vrate_fpm: vrate,
    squawk: String(item.squawk || "").trim(),
    lat: Math.round(fLat * 100000) / 100000,
    lon: Math.round(fLon * 100000) / 100000,
    distance_nm: distNm,
    bearing_deg: Math.round(bearing * 10) / 10,
    bearing_cardinal: card,
    threat_level: computeThreat(airborne, altFt, distNm, isHeli),
    flightaware_url: flightawareUrl(callsign, reg),
  };
}

function normalizeOpenskyState(st, refLat, refLon) {
  if (!Array.isArray(st) || st.length < 11) return null;
  const acLon = st[5];
  const acLat = st[6];
  if (acLat === null || acLat === undefined || acLon === null || acLon === undefined) return null;
  const fLat = Number(acLat);
  const fLon = Number(acLon);
  const onGround = Boolean(st[8]);
  const altM = st[7] !== null && st[7] !== undefined ? st[7] : st[13];
  const altFt = onGround ? 0 : altM !== null && altM !== undefined ? Math.round(Number(altM) * 3.28084) : null;
  if (altFt !== null && altFt > 18000) return null;

  const callsign = String(st[1] || "").trim().toUpperCase();
  const hexCode = String(st[0] || "").trim().toLowerCase();
  const distNm = Math.round(haversineNm(refLat, refLon, fLat, fLon) * 100) / 100;
  const bearing = compassBearingDeg(refLat, refLon, fLat, fLon);
  const card = bearingCardinal(bearing);
  const gs = st[9] !== null && st[9] !== undefined ? Math.round(Number(st[9]) * 1.94384) : null;
  const track = st[10] !== null && st[10] !== undefined ? Math.round(Number(st[10]) * 10) / 10 : null;
  const vrate = st[11] !== null && st[11] !== undefined ? Math.round(Number(st[11]) * 196.85) : null;
  const airborne = !onGround;

  return {
    hex: hexCode,
    callsign: callsign || hexCode.toUpperCase() || "UNKNOWN",
    registration: "",
    type_code: "",
    description: "",
    operator: "",
    category: "",
    is_helicopter: false,
    on_ground: onGround,
    alt_ft: altFt,
    speed_kt: gs,
    track_deg: track,
    vrate_fpm: vrate,
    squawk: String(st[14] || "").trim(),
    lat: Math.round(fLat * 100000) / 100000,
    lon: Math.round(fLon * 100000) / 100000,
    distance_nm: distNm,
    bearing_deg: Math.round(bearing * 10) / 10,
    bearing_cardinal: card,
    threat_level: computeThreat(airborne, altFt, distNm, false),
    flightaware_url: flightawareUrl(callsign, ""),
  };
}

function summarizeTraffic(aircraftList, radiusNm, sourceName, status = "ok", error = null) {
  const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 };
  const filtered = aircraftList
    .filter((a) => a.distance_nm <= radiusNm)
    .sort((a, b) => (a.on_ground ? 1 : 0) - (b.on_ground ? 1 : 0) || (rank[a.threat_level] ?? 9) - (rank[b.threat_level] ?? 9) || a.distance_nm - b.distance_nm)
    .slice(0, 60);

  const airborne = filtered.filter((a) => !a.on_ground);
  const lowAlt = airborne.filter((a) => a.alt_ft !== null && a.alt_ft <= 2000);
  const helis = filtered.filter((a) => a.is_helicopter);

  return {
    status,
    error,
    source: sourceName,
    fetched_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    radius_nm: radiusNm,
    total_count: filtered.length,
    airborne_count: airborne.length,
    low_alt_count: lowAlt.length,
    helicopter_count: helis.length,
    nearest_airborne_nm: airborne.length ? airborne[0].distance_nm : null,
    flightaware_live_url: "https://www.flightaware.com/live/",
    aircraft: filtered,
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
      TRAFFIC_MEM_CACHE.set(cacheKey, { exp: now + 30000, val: dbHit });
      return { ...dbHit, cached: true };
    }
  } catch {
    // Ignore DB cache errors
  }

  if (Date.now() < ADSB_COOLDOWN_UNTIL_MS) {
    const retryAfter = Math.max(1, Math.ceil((ADSB_COOLDOWN_UNTIL_MS - Date.now()) / 1000));
    return {
      ...summarizeTraffic([], rad, "api.adsb.lol (Cooldown)", "rate_limited", "Cooling down to respect ADS-B rate limit."),
      retry_after: retryAfter,
      cached: false,
    };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const proxyUrl = `/api/proxy?target=adsb_lol&lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}&dist=${Math.round(rad)}`;
    const resp = await fetch(proxyUrl, {
      headers: { Accept: "application/json" },
      signal: ctrl.signal,
    });

    if (resp.status === 429) {
      let retryRaw = resp.headers.get("Retry-After");
      try {
        const errJson = await resp.json();
        if (!retryRaw && errJson?.retry_after != null) {
          retryRaw = String(errJson.retry_after);
        }
      } catch {
        // Ignore non-JSON body
      }
      let sec = Number(retryRaw);
      if (!Number.isFinite(sec)) {
        const dt = Date.parse(String(retryRaw || ""));
        sec = Number.isFinite(dt) ? (dt - Date.now()) / 1000 : 120;
      }
      const retrySec = Math.max(30, Math.ceil(sec || 120));
      ADSB_COOLDOWN_UNTIL_MS = Date.now() + retrySec * 1000;
      return {
        ...summarizeTraffic([], rad, "api.adsb.lol (Cooldown)", "rate_limited", `Rate limit reached — wait ${retrySec}s before retrying.`),
        retry_after: retrySec,
        cached: false,
      };
    }

    if (resp.status === 503) {
      return {
        ...summarizeTraffic([], rad, "Airplanes.live Radar", "unconfigured", "ADS-B API key is not configured on this server."),
        cached: false,
      };
    }

    if (!resp.ok) {
      return summarizeTraffic([], rad, "Unavailable", "error", `HTTP ${resp.status}`);
    }

    const data = await resp.json();
    const rawAc = data?.ac || data?.aircraft || [];
    const norm = rawAc.map((a) => normalizeAdsbV2Aircraft(a, lat, lon)).filter(Boolean);
    const result = summarizeTraffic(norm, rad, "api.adsb.lol (Live ADS-B)");
    TRAFFIC_MEM_CACHE.set(cacheKey, { exp: Date.now() + 30000, val: result });
    try {
      db.setCache(`traffic:${cacheKey}`, result, 30.0);
    } catch {
      // Ignore cache write errors
    }
    return { ...result, cached: false };
  } catch (err) {
    return summarizeTraffic([], rad, "Unavailable", "error", err?.message || String(err));
  } finally {
    clearTimeout(timer);
  }
}
