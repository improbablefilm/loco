/** Deterministic METAR & TAF Parsers + AviationWeather.gov JSON Normalizers (browser port of core/metar_parser.py & core/taf_parser.py) */

const WX_TOKENS = {
  RA: "Rain",
  DZ: "Drizzle",
  SN: "Snow",
  TS: "Thunderstorm",
  SH: "Showers",
  FG: "Fog",
  BR: "Mist",
  HZ: "Haze",
  FU: "Smoke",
  VA: "Volcanic Ash",
  DU: "Dust",
  SA: "Sand",
  SQ: "Squalls",
  FC: "Funnel Cloud",
  FZ: "Freezing",
  BL: "Blowing",
  VC: "In Vicinity",
  GR: "Hail",
  GS: "Small Hail",
  PL: "Ice Pellets",
  UP: "Unknown Precip",
  BC: "Patchy",
  MI: "Shallow",
  PR: "Partial",
  DR: "Low Drifting",
};

const WIND_RE = /^(?:(VRB)|(\d{3}))(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)$/;
const VAR_WIND_RE = /^(\d{3})V(\d{3})$/;
const CLOUD_RE = /^(FEW|SCT|BKN|OVC|VV)(\d{3}|\/\/\/)(CB|TCU)?$/;
const CLEAR_CLOUD = new Set(["SKC", "CLR", "NSC", "NCD", "CAVOK"]);
const TEMP_RE = /^(M?\d{2})\/(M?\d{2}|\/\/)?$/;
const ALTIM_RE = /^([AQ])(\d{4})$/;
const TIME_RE = /^(\d{2})(\d{2})(\d{2})Z$/;
const CHANGE_SPLIT_RE = /(?=\b(?:FM\d{6}|TEMPO\s+\d{4}\/\d{4}|BECMG\s+\d{4}\/\d{4}|PROB(?:30|40)\s+(?:TEMPO\s+)?\d{4}\/\d{4})\b)/;
const FM_RE = /^FM(\d{2})(\d{2})(\d{2})$/;
const PERIOD_RE = /^(\d{2})(\d{2})\/(\d{2})(\d{2})$/;

export function decodeWxString(wx) {
  if (!wx) return [];
  const out = [];
  for (const token of String(wx).trim().split(/\s+/)) {
    let prefix = "";
    let rest = token;
    if (rest.startsWith("+")) {
      prefix = "Heavy ";
      rest = rest.slice(1);
    } else if (rest.startsWith("-")) {
      prefix = "Light ";
      rest = rest.slice(1);
    } else if (rest.startsWith("VC")) {
      prefix = "Vicinity ";
      rest = rest.slice(2);
    }
    const parts = [];
    for (let i = 0; i < rest.length; i += 2) {
      const chunk = rest.slice(i, i + 2);
      parts.push(WX_TOKENS[chunk] || chunk);
    }
    if (parts.length) out.push((prefix + parts.join(" ")).trim());
  }
  return out;
}

function parseFraction(s) {
  const [n, d] = s.split("/").map(Number);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return NaN;
  return n / d;
}

export function parseVisibValue(val) {
  if (val == null || val === "") return [null, "=", ""];
  if (typeof val === "number" && Number.isFinite(val)) {
    return [val, "=", `${val} SM`];
  }
  const s = String(val).trim().toUpperCase();
  if (!s) return [null, "=", ""];
  if (s === "CAVOK") return [10.0, ">", "CAVOK (>6 SM)"];

  let qualifier = "=";
  let clean = s;
  if (clean.startsWith("P")) {
    qualifier = ">";
    clean = clean.slice(1);
  } else if (clean.startsWith("M")) {
    qualifier = "<";
    clean = clean.slice(1);
  } else if (clean.endsWith("+")) {
    qualifier = ">";
    clean = clean.slice(0, -1);
  }
  if (clean.endsWith("SM")) clean = clean.slice(0, -2).trim();

  try {
    let miles;
    if (clean.includes(" ") && clean.includes("/")) {
      const [wholeS, fracS] = clean.split(/\s+/, 2);
      miles = parseInt(wholeS, 10) + parseFraction(fracS);
    } else if (clean.includes("/")) {
      miles = parseFraction(clean);
    } else {
      miles = Number(clean);
    }
    if (!Number.isFinite(miles)) return [null, "=", s];
    return [Math.round(miles * 1000) / 1000, qualifier, s];
  } catch {
    return [null, "=", s];
  }
}

export function computeFlightCategory(visibSm, ceilingFt) {
  let visCat = 3;
  if (visibSm != null) {
    if (visibSm < 1.0) visCat = 0;
    else if (visibSm < 3.0) visCat = 1;
    else if (visibSm <= 5.0) visCat = 2;
  }
  let ceilCat = 3;
  if (ceilingFt != null) {
    if (ceilingFt < 500) ceilCat = 0;
    else if (ceilingFt < 1000) ceilCat = 1;
    else if (ceilingFt <= 3000) ceilCat = 2;
  }
  return ["LIFR", "IFR", "MVFR", "VFR"][Math.min(visCat, ceilCat)];
}

function parseSignedTemp(token) {
  if (!token || token === "//") return null;
  if (token.startsWith("M")) return -Number(token.slice(1));
  return Number(token);
}

function summarizeClouds(layers) {
  let ceilingFt = null;
  let lowestSctPlus = null;
  for (const l of layers) {
    const cover = l.cover || "";
    const base = l.base_ft;
    if (base == null) continue;
    if (cover === "BKN" || cover === "OVC" || cover === "VV") {
      if (ceilingFt == null || base < ceilingFt) ceilingFt = base;
    }
    if (cover === "SCT" || cover === "BKN" || cover === "OVC" || cover === "VV") {
      if (lowestSctPlus == null || base < lowestSctPlus) lowestSctPlus = base;
    }
  }
  return [ceilingFt, lowestSctPlus];
}

export function parseRawMetar(raw) {
  const text = String(raw || "").trim().split(/\s+/).join(" ");
  if (!text) throw new Error("Empty METAR string");
  const body = text.split(" RMK ", 1)[0];
  const tokens = body.split(" ");
  let idx = 0;
  let reportType = "METAR";
  if (tokens.length && (tokens[0] === "METAR" || tokens[0] === "SPECI")) {
    reportType = tokens[0];
    idx = 1;
  }
  const icao = (tokens[idx] || "UNKNOWN").toUpperCase();
  idx += 1;

  let obsZ = null;
  if (idx < tokens.length && TIME_RE.test(tokens[idx])) {
    obsZ = tokens[idx];
    idx += 1;
  }
  let autoFlag = false;
  while (idx < tokens.length && (tokens[idx] === "AUTO" || tokens[idx] === "COR")) {
    if (tokens[idx] === "AUTO") autoFlag = true;
    idx += 1;
  }

  let windDir = null;
  let windSpeedKt = null;
  let windGustKt = null;
  let windVarRange = null;
  if (idx < tokens.length) {
    const wm = tokens[idx].match(WIND_RE);
    if (wm) {
      windDir = wm[1] ? "VRB" : Number(wm[2]);
      let spd = Number(wm[3]);
      let gst = wm[4] ? Number(wm[4]) : null;
      if (wm[5] === "MPS") {
        spd = Math.round(spd * 1.94384);
        gst = gst != null ? Math.round(gst * 1.94384) : null;
      }
      windSpeedKt = spd;
      windGustKt = gst;
      idx += 1;
      if (idx < tokens.length && VAR_WIND_RE.test(tokens[idx])) {
        windVarRange = tokens[idx];
        idx += 1;
      }
    }
  }

  let visibSm = null;
  let visibQual = "=";
  let visibRaw = "";
  if (idx < tokens.length) {
    const t0 = tokens[idx];
    if (t0 === "CAVOK") {
      visibSm = 10.0;
      visibQual = ">";
      visibRaw = "CAVOK";
      idx += 1;
    } else if (/^\d+$/.test(t0) && idx + 1 < tokens.length && tokens[idx + 1].endsWith("SM") && tokens[idx + 1].includes("/")) {
      [visibSm, visibQual, visibRaw] = parseVisibValue(`${t0} ${tokens[idx + 1]}`);
      idx += 2;
    } else if (t0.endsWith("SM") || /^[PM]?\d+(?:\/\d+)?SM$/.test(t0)) {
      [visibSm, visibQual, visibRaw] = parseVisibValue(t0);
      idx += 1;
    }
  }

  const clouds = [];
  const wxTokens = [];
  let tempC = null;
  let dewpC = null;
  let altimInhg = null;
  let altimHpa = null;

  while (idx < tokens.length) {
    const tok = tokens[idx++];
    if (CLEAR_CLOUD.has(tok)) {
      if (tok === "CAVOK" && visibSm == null) {
        visibSm = 10.0;
        visibQual = ">";
        visibRaw = "CAVOK";
      }
      clouds.push({ cover: tok, base_ft: null, type: null });
      continue;
    }
    const cm = tok.match(CLOUD_RE);
    if (cm) {
      clouds.push({
        cover: cm[1],
        base_ft: /^\d+$/.test(cm[2]) ? Number(cm[2]) * 100 : null,
        type: cm[3] || null,
      });
      continue;
    }
    const tm = tok.match(TEMP_RE);
    if (tm) {
      tempC = parseSignedTemp(tm[1]);
      dewpC = parseSignedTemp(tm[2]);
      continue;
    }
    const am = tok.match(ALTIM_RE);
    if (am) {
      if (am[1] === "A") {
        altimInhg = Math.round(Number(am[2])) / 100.0;
        altimHpa = Math.round(altimInhg * 33.8639 * 10) / 10;
      } else {
        altimHpa = Number(am[2]);
        altimInhg = Math.round((altimHpa / 33.8639) * 100) / 100;
      }
      continue;
    }
    if (/^[+-]?(?:VC)?[A-Z]{2,8}$/.test(tok) && !tok.startsWith("R")) {
      wxTokens.push(tok);
    }
  }

  const [ceilingFt, lowestCloudFt] = summarizeClouds(clouds);
  const wxStr = wxTokens.join(" ");
  const spreadC = tempC != null && dewpC != null ? Math.round((tempC - dewpC) * 10) / 10 : null;
  const fltCat = computeFlightCategory(visibSm, ceilingFt);

  return {
    icao,
    report_type: reportType,
    auto: autoFlag,
    obs_time_z: obsZ,
    obs_time_iso: null,
    raw: text,
    wind_dir: windDir,
    wind_speed_kt: windSpeedKt,
    wind_gust_kt: windGustKt,
    wind_var_range: windVarRange,
    visib_sm: visibSm,
    visib_qualifier: visibQual,
    visib_raw: visibRaw,
    wx_string: wxStr,
    wx_decoded: decodeWxString(wxStr),
    clouds,
    ceiling_ft: ceilingFt,
    lowest_cloud_ft: lowestCloudFt,
    temp_c: tempC,
    dewp_c: dewpC,
    temp_dewp_spread_c: spreadC,
    altim_inhg: altimInhg,
    altim_hpa: altimHpa,
    flight_category: fltCat,
  };
}

export function normalizeAwcMetar(item) {
  const rawOb = item?.rawOb || "";
  let parsedRaw = {};
  if (rawOb) {
    try {
      parsedRaw = parseRawMetar(rawOb);
    } catch {
      parsedRaw = {};
    }
  }
  const icao = String(item?.icaoId || parsedRaw.icao || "UNKNOWN").toUpperCase();
  let obsIso = item?.reportTime || item?.receiptTime || null;
  if (!obsIso && typeof item?.obsTime === "number") {
    obsIso = new Date(item.obsTime * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  }

  let [visSm, visQual, visRaw] = parseVisibValue(item?.visib);
  if (visSm == null) {
    visSm = parsedRaw.visib_sm ?? null;
    visQual = parsedRaw.visib_qualifier || "=";
    visRaw = parsedRaw.visib_raw || "";
  }

  let wdir = parsedRaw.wind_dir ?? null;
  if (item?.wdir != null) {
    wdir = String(item.wdir).toUpperCase() === "VRB" ? "VRB" : Number.isFinite(Number(item.wdir)) ? Math.round(Number(item.wdir)) : wdir;
  }
  const windSpeedKt = item?.wspd != null ? Math.round(Number(item.wspd)) : parsedRaw.wind_speed_kt ?? null;
  const windGustKt = item?.wgst != null ? Math.round(Number(item.wgst)) : parsedRaw.wind_gust_kt ?? null;

  const rawClouds = item?.clouds != null ? item.clouds : item?.cloud;
  let clouds = [];
  if (Array.isArray(rawClouds) && rawClouds.length) {
    clouds = rawClouds.map((c) => ({
      cover: String(c.cover || "").toUpperCase(),
      base_ft: c.base != null ? Math.round(Number(c.base)) : null,
      type: c.type || null,
    }));
  } else if (Array.isArray(parsedRaw.clouds)) {
    clouds = parsedRaw.clouds;
  }

  const [ceilingFt, lowestCloudFt] = summarizeClouds(clouds);
  const tempC = item?.temp != null ? Math.round(Number(item.temp) * 10) / 10 : parsedRaw.temp_c ?? null;
  const dewpC = item?.dewp != null ? Math.round(Number(item.dewp) * 10) / 10 : parsedRaw.dewp_c ?? null;
  const spreadC = tempC != null && dewpC != null ? Math.round((tempC - dewpC) * 10) / 10 : null;

  let altimHpa = parsedRaw.altim_hpa ?? null;
  let altimInhg = parsedRaw.altim_inhg ?? null;
  if (item?.altim != null) {
    altimHpa = Math.round(Number(item.altim) * 10) / 10;
    altimInhg = Math.round((altimHpa / 33.8639) * 100) / 100;
  }

  const wxStr = String(item?.wxString || parsedRaw.wx_string || "").trim();
  const fltCat = item?.fltCat || item?.flightCategory || computeFlightCategory(visSm, ceilingFt);

  return {
    icao,
    name: item?.name || icao,
    lat: item?.lat != null ? Number(item.lat) : null,
    lon: item?.lon != null ? Number(item.lon) : null,
    elev_m: item?.elev ?? null,
    report_type: item?.metarType || parsedRaw.report_type || "METAR",
    auto: parsedRaw.auto ?? rawOb.includes("AUTO"),
    obs_time_z: parsedRaw.obs_time_z ?? null,
    obs_time_iso: obsIso,
    raw: rawOb || parsedRaw.raw || "",
    wind_dir: wdir,
    wind_speed_kt: windSpeedKt,
    wind_gust_kt: windGustKt,
    wind_var_range: parsedRaw.wind_var_range ?? null,
    visib_sm: visSm,
    visib_qualifier: visQual,
    visib_raw: visRaw,
    wx_string: wxStr,
    wx_decoded: decodeWxString(wxStr),
    clouds,
    ceiling_ft: ceilingFt,
    lowest_cloud_ft: lowestCloudFt,
    temp_c: tempC,
    dewp_c: dewpC,
    temp_dewp_spread_c: spreadC,
    altim_inhg: altimInhg,
    altim_hpa: altimHpa,
    flight_category: fltCat,
  };
}

function evaluateGroupPart107(visibSm, clouds) {
  const reasons = [];
  let status = "GO";
  let maxCloudAlt = null;
  if (visibSm != null) {
    if (visibSm < 3.0) {
      status = "NO-GO";
      reasons.push(`Vis ${visibSm} SM < 3 SM`);
    } else if (visibSm < 5.0) {
      status = "CAUTION";
      reasons.push(`Marginal vis ${visibSm} SM`);
    }
  }
  for (const l of clouds) {
    const cover = l.cover || "";
    const base = l.base_ft;
    if ((cover === "SCT" || cover === "BKN" || cover === "OVC" || cover === "VV") && base != null) {
      const legal = base - 500;
      if (maxCloudAlt == null || legal < maxCloudAlt) maxCloudAlt = legal;
      if (legal <= 0) {
        status = "NO-GO";
        reasons.push(`${cover}${String(base).padStart(3, "0")} (${base} ft ≤ 500 ft clearance)`);
      } else if (legal < 400 && status !== "NO-GO") {
        status = "CAUTION";
        reasons.push(`${cover}@${base} ft caps sUAS at ${legal} ft AGL`);
      }
    }
  }
  if (!reasons.length) reasons.push("Meets 14 CFR 107.51 VFR minimums");
  return [status, reasons.join("; "), maxCloudAlt];
}

function parseTafGroupTokens(tokens, changeType, timeWindow, prob = null) {
  let windDir = null;
  let windSpeedKt = null;
  let windGustKt = null;
  let visibSm = null;
  let visibQual = "=";
  let visibRaw = "";
  const clouds = [];
  const wxTokens = [];

  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i++];
    const wm = tok.match(WIND_RE);
    if (wm) {
      windDir = wm[1] ? "VRB" : Number(wm[2]);
      let spd = Number(wm[3]);
      let gst = wm[4] ? Number(wm[4]) : null;
      if (wm[5] === "MPS") {
        spd = Math.round(spd * 1.94384);
        gst = gst != null ? Math.round(gst * 1.94384) : null;
      }
      windSpeedKt = spd;
      windGustKt = gst;
      continue;
    }
    if (/^\d+$/.test(tok) && i < tokens.length && tokens[i].endsWith("SM") && tokens[i].includes("/")) {
      [visibSm, visibQual, visibRaw] = parseVisibValue(`${tok} ${tokens[i]}`);
      i += 1;
      continue;
    }
    if (tok.endsWith("SM") || /^[PM]?\d+(?:\/\d+)?SM$/.test(tok) || tok === "CAVOK") {
      [visibSm, visibQual, visibRaw] = parseVisibValue(tok);
      if (tok === "CAVOK") clouds.push({ cover: "CAVOK", base_ft: null, type: null });
      continue;
    }
    if (CLEAR_CLOUD.has(tok)) {
      clouds.push({ cover: tok, base_ft: null, type: null });
      continue;
    }
    const cm = tok.match(CLOUD_RE);
    if (cm) {
      clouds.push({
        cover: cm[1],
        base_ft: /^\d+$/.test(cm[2]) ? Number(cm[2]) * 100 : null,
        type: cm[3] || null,
      });
      continue;
    }
    if (/^[+-]?(?:VC)?[A-Z]{2,8}$/.test(tok) && !tok.startsWith("WS")) {
      wxTokens.push(tok);
    }
  }

  let ceilingFt = null;
  for (const c of clouds) {
    if ((c.cover === "BKN" || c.cover === "OVC" || c.cover === "VV") && c.base_ft != null) {
      if (ceilingFt == null || c.base_ft < ceilingFt) ceilingFt = c.base_ft;
    }
  }
  const wxStr = wxTokens.join(" ");
  const [p107Status, p107Note, maxAlt] = evaluateGroupPart107(visibSm, clouds);

  return {
    change_type: changeType,
    probability: prob,
    time_window: timeWindow,
    time_from_iso: null,
    time_to_iso: null,
    wind_dir: windDir,
    wind_speed_kt: windSpeedKt,
    wind_gust_kt: windGustKt,
    visib_sm: visibSm,
    visib_qualifier: visibQual,
    visib_raw: visibRaw,
    wx_string: wxStr,
    wx_decoded: decodeWxString(wxStr),
    clouds,
    ceiling_ft: ceilingFt,
    flight_category: computeFlightCategory(visibSm, ceilingFt),
    part107_status: p107Status,
    part107_note: p107Note,
    max_cloud_alt_ft: maxAlt,
  };
}

export function parseRawTaf(raw) {
  const text = String(raw || "").trim().split(/\s+/).join(" ");
  if (!text) throw new Error("Empty TAF string");
  const chunks = text.split(CHANGE_SPLIT_RE).map((c) => c.trim()).filter(Boolean);
  const hdrTokens = chunks[0].split(" ");
  let idx = 0;
  if (hdrTokens[0] === "TAF") idx = 1;
  if (idx < hdrTokens.length && (hdrTokens[idx] === "AMD" || hdrTokens[idx] === "COR" || hdrTokens[idx] === "RTD")) idx += 1;
  const icao = (hdrTokens[idx] || "UNKNOWN").toUpperCase();
  idx += 1;
  let issueZ = null;
  if (idx < hdrTokens.length && /^\d{6}Z$/.test(hdrTokens[idx])) {
    issueZ = hdrTokens[idx];
    idx += 1;
  }
  let validWindow = "";
  if (idx < hdrTokens.length && PERIOD_RE.test(hdrTokens[idx])) {
    validWindow = hdrTokens[idx];
    idx += 1;
  }
  const groups = [];
  if (idx < hdrTokens.length) {
    groups.push(parseTafGroupTokens(hdrTokens.slice(idx), "INITIAL", validWindow || "INITIAL"));
  }
  for (const chunk of chunks.slice(1)) {
    const toks = chunk.split(" ");
    if (!toks.length) continue;
    const first = toks[0];
    const fmm = first.match(FM_RE);
    if (fmm) {
      groups.push(parseTafGroupTokens(toks.slice(1), "FM", `Day ${fmm[1]} ${fmm[2]}:${fmm[3]}Z+`));
    } else if ((first === "TEMPO" || first === "BECMG") && toks.length > 1 && PERIOD_RE.test(toks[1])) {
      groups.push(parseTafGroupTokens(toks.slice(2), first, toks[1]));
    } else if (first === "PROB30" || first === "PROB40") {
      const prob = Number(first.slice(4));
      let pos = 1;
      let ctype = `PROB${prob}`;
      if (pos < toks.length && toks[pos] === "TEMPO") {
        ctype = `PROB${prob} TEMPO`;
        pos += 1;
      }
      const win = pos < toks.length && PERIOD_RE.test(toks[pos]) ? toks[pos++] : "";
      groups.push(parseTafGroupTokens(toks.slice(pos), ctype, win, prob));
    } else {
      groups.push(parseTafGroupTokens(toks, "GROUP", ""));
    }
  }
  return {
    icao,
    name: icao,
    issue_time_z: issueZ,
    issue_time_iso: null,
    valid_from_iso: null,
    valid_to_iso: null,
    valid_window: validWindow,
    raw: text,
    groups,
  };
}

function epochToIso(val) {
  if (typeof val === "number") return new Date(val * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  if (typeof val === "string" && val) return val;
  return null;
}

function fmtWindow(fromIso, toIso) {
  if (!fromIso || !toIso) return "";
  try {
    return `${fromIso.slice(8, 10)} ${fromIso.slice(11, 16)}Z → ${toIso.slice(8, 10)} ${toIso.slice(11, 16)}Z`;
  } catch {
    return `${fromIso} → ${toIso}`;
  }
}

export function normalizeAwcTaf(item) {
  const rawTaf = item?.rawTAF || "";
  let parsedRaw = {};
  if (rawTaf) {
    try {
      parsedRaw = parseRawTaf(rawTaf);
    } catch {
      parsedRaw = {};
    }
  }
  const icao = String(item?.icaoId || parsedRaw.icao || "UNKNOWN").toUpperCase();
  const validFromIso = epochToIso(item?.validTimeFrom);
  const validToIso = epochToIso(item?.validTimeTo);
  const issueIso = item?.issueTime || item?.bulletinTime || null;

  const fcsts = Array.isArray(item?.fcsts) ? item.fcsts : [];
  let groups = [];
  if (fcsts.length) {
    groups = fcsts.map((f, idx) => {
      const tFrom = epochToIso(f.timeFrom);
      const tTo = epochToIso(f.timeTo);
      const change = f.fcstChange || f.changeIndicator || (idx === 0 ? "INITIAL" : "FM");
      const prob = f.probability ?? null;
      const label = prob && String(change).toUpperCase() !== `PROB${prob}` ? `PROB${prob} ${change}`.trim() : String(change).toUpperCase();
      const [visSm, visQual, visRaw] = parseVisibValue(f.visib);
      const wdir = f.wdir == null ? null : String(f.wdir).toUpperCase() === "VRB" ? "VRB" : Number.isFinite(Number(f.wdir)) ? Math.round(Number(f.wdir)) : null;
      const wspd = f.wspd != null ? Math.round(Number(f.wspd)) : null;
      const wgst = f.wgst != null ? Math.round(Number(f.wgst)) : null;
      const rawClouds = f.clouds != null ? f.clouds : f.cloud;
      const clouds = Array.isArray(rawClouds)
        ? rawClouds.map((c) => ({
            cover: String(c.cover || "").toUpperCase(),
            base_ft: c.base != null ? Math.round(Number(c.base)) : null,
            type: c.type || null,
          }))
        : [];
      let ceilingFt = null;
      for (const c of clouds) {
        if ((c.cover === "BKN" || c.cover === "OVC" || c.cover === "VV") && c.base_ft != null) {
          if (ceilingFt == null || c.base_ft < ceilingFt) ceilingFt = c.base_ft;
        }
      }
      const wxStr = String(f.wxString || "").trim();
      const [p107Status, p107Note, maxAlt] = evaluateGroupPart107(visSm, clouds);
      return {
        change_type: label,
        probability: prob,
        time_window: fmtWindow(tFrom, tTo),
        time_from_iso: tFrom,
        time_to_iso: tTo,
        wind_dir: wdir,
        wind_speed_kt: wspd,
        wind_gust_kt: wgst,
        visib_sm: visSm,
        visib_qualifier: visQual,
        visib_raw: visRaw,
        wx_string: wxStr,
        wx_decoded: decodeWxString(wxStr),
        clouds,
        ceiling_ft: ceilingFt,
        flight_category: computeFlightCategory(visSm, ceilingFt),
        part107_status: p107Status,
        part107_note: p107Note,
        max_cloud_alt_ft: maxAlt,
      };
    });
  } else {
    groups = parsedRaw.groups || [];
  }

  return {
    icao,
    name: item?.name || parsedRaw.name || icao,
    lat: item?.lat != null ? Number(item.lat) : null,
    lon: item?.lon != null ? Number(item.lon) : null,
    issue_time_z: parsedRaw.issue_time_z ?? null,
    issue_time_iso: issueIso,
    valid_from_iso: validFromIso,
    valid_to_iso: validToIso,
    valid_window: fmtWindow(validFromIso, validToIso) || parsedRaw.valid_window || "",
    raw: rawTaf || parsedRaw.raw || "",
    groups,
  };
}
