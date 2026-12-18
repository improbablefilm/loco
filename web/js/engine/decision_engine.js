/**
 * 14 CFR Part 107.51 / 107.29, Aircraft Envelope, TFR, and 0-100 Risk Scoring Engine.
 * Browser ES module port of core/decision_engine.py with identical output schema.
 */

const SEVERE_WX_TOKENS = ["TS", "SQ", "GR", "GS", "FC", "VA", "FZRA", "FZDZ", "PL"];
const CAUTION_WX_TOKENS = ["VCTS", "SH", "RA", "DZ", "FG", "BR", "HZ", "FU", "DU", "SA"];

function getLaancProvidersMap() {
  const raw = window.LOCO_CONFIG?.laanc_providers;
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.providers) ? raw.providers : [];
  const map = new Map();
  for (const item of list) {
    if (item && item.id) {
      map.set(String(item.id).trim().toLowerCase(), item);
    }
  }
  return map;
}

function ipWaterRating(ipRating) {
  const raw = String(ipRating || "").trim().toUpperCase();
  if (raw.length >= 4 && raw.startsWith("IP") && /\d/.test(raw[3])) {
    return Number(raw[3]);
  }
  return 0;
}

function hasActivePrecip(wxString) {
  const raw = String(wxString || "").trim().toUpperCase();
  if (!raw) return false;
  const tokens = raw.split(/\s+/);
  const codes = ["RA", "DZ", "SN", "SH", "PL", "GR", "GS", "UP", "TS"];
  return tokens.some((tok) => codes.some((code) => tok.includes(code)));
}

function buildAircraftAdvisories(aircraft) {
  const ac = aircraft || {};
  const adv = [];
  const wtG = Number(ac.weight_g || 0);
  if (wtG > 25000) {
    adv.push({ level: "danger", text: `Weight ${wtG.toLocaleString()} g (> 25 kg / 55 lb) exceeds standard 14 CFR Part 107 sUAS limit.` });
  } else if (wtG > 250) {
    adv.push({ level: "info", text: `Weight ${wtG.toLocaleString()} g (> 250 g): FAA Part 107 registration required.` });
  }
  if (ac.remote_id_builtin === false || ac.remote_id_builtin === 0) {
    adv.push({ level: "caution", text: "No FAA-compliant built-in Remote ID — external Remote ID broadcast module required for US Part 107 ops." });
  }
  if (ac.blue_uas) {
    adv.push({ level: "info", text: "NDAA / Blue UAS compliant platform (log for government contract audit trail)." });
  }
  if (ac.vtol) {
    adv.push({ level: "caution", text: "VTOL fixed-wing: verify transition-phase wind check and expanded clear landing zone." });
  }
  const ftMin = Number(ac.max_flight_time_min || 0);
  if (ftMin > 0) {
    const effMin = Math.max(1, Math.round(ftMin * 0.8));
    adv.push({ level: "info", text: `Endurance ${ftMin} min max → plan ~${effMin} min effective sortie with 20% reserve.` });
  }
  return adv;
}

export function scoreWxPhenomena(wxString) {
  const raw = String(wxString || "").trim().toUpperCase();
  if (!raw) return { status: "GO", value: "None", detail: "No adverse METAR weather phenomena reported." };
  const tokens = raw.split(/\s+/);
  for (const tok of tokens) {
    if (tok.includes("VCTS")) {
      return { status: "CAUTION", value: raw, detail: `Thunderstorm in vicinity (${raw}) — monitor lightning & outflow closely.` };
    }
    if (SEVERE_WX_TOKENS.some((code) => tok.includes(code))) {
      return { status: "NO-GO", value: raw, detail: `Severe METAR weather (${raw}) unsafe for Part 107 sUAS operations.` };
    }
  }
  for (const tok of tokens) {
    if (CAUTION_WX_TOKENS.some((code) => tok.includes(code))) {
      return { status: "CAUTION", value: raw, detail: `Present weather (${raw}) may degrade VLOS or airframe moisture limits.` };
    }
  }
  return { status: "GO", value: raw, detail: `Weather phenomena (${raw}) within normal advisory bounds.` };
}

function worstStatus(...statuses) {
  const rank = { GO: 0, CAUTION: 1, "NO-GO": 2 };
  let best = "GO";
  for (const s of statuses) {
    if ((rank[s] || 0) > (rank[best] || 0)) best = s;
  }
  return best;
}

function buildSituationExplainer({
  overall,
  riskScore,
  effectiveMaxAltFt,
  limitingFactor,
  checks,
  acName,
  maxW,
  maxG,
  effSpd,
  effGst,
  aloft120Kt,
  aloftShear,
  tfrSummary,
  airspace,
  laancReq,
  uasfmCeil,
  aloftStatus,
  aloftCeilingFt,
  laancProviderName,
  laancAuthType,
  solar,
  nightOps10729,
  tafWarnings,
}) {
  const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
  const nonGo = checks.filter((c) => c.status !== "GO");
  const lfLabel = limitingFactor.label;
  const lfDetail = limitingFactor.detail;

  let s1;
  if (overall === "GO") {
    s1 = nonGo.length
      ? `Conditions are favorable for ${acName} operations up to ${effectiveMaxAltFt} ft AGL (Risk ${riskScore}/100 · GO), with minor advisories on ${lfLabel}.`
      : `Conditions are favorable for ${acName} operations up to ${effectiveMaxAltFt} ft AGL (Risk ${riskScore}/100 · GO), with all 14 CFR Part 107.51, 107.29, and airspace checks clear.`;
  } else if (overall === "CAUTION") {
    s1 = `Flight carries CAUTION (Risk ${riskScore}/100) for ${acName} up to ${effectiveMaxAltFt} ft AGL due to ${lfLabel} (${lfDetail}).`;
  } else {
    s1 = `Flight is currently NO-GO (Risk ${riskScore}/100) for ${acName} due to ${lfLabel} (${lfDetail}).`;
  }

  const visVal = byId.visibility?.value || "N/A";
  const ceilVal = byId.clouds?.value || "N/A";
  const skyTxt = ceilVal === "CLR / Unlim" ? "clear/unlimited skies" : `lowest layer at ${ceilVal}`;

  let windTxt;
  if (effSpd === 0) windTxt = "calm surface winds";
  else if (effSpd !== null && effSpd !== undefined) {
    windTxt = `surface winds at ${Number(effSpd)} kt` + (effGst ? ` (gusting ${Number(effGst)} kt)` : "");
  } else {
    windTxt = "surface wind unavailable";
  }

  if (aloft120Kt !== null && aloft120Kt !== undefined) {
    windTxt += ` and 400 ft aloft at ${Number(aloft120Kt)} kt` + (aloftShear ? " with low-level shear" : "");
  }
  windTxt += ` against the ${acName} ${maxW}/${maxG} kt limit`;

  const outsideFaaTfr = Boolean(tfrSummary && tfrSummary.outside_faa_jurisdiction);
  const outsideFaaAir = Boolean(airspace && airspace.outside_faa_jurisdiction);

  let tfrTxt;
  if (outsideFaaTfr && !(tfrSummary && (tfrSummary.inside_nsufr || tfrSummary.inside_active_tfr))) {
    tfrTxt = "coordinates are outside US FAA jurisdiction (FAA TFRs do not cover foreign airspace — verify local CAA NOTAMs)";
  } else if (!tfrSummary || tfrSummary.feed_status === "error") tfrTxt = "TFR feed requires manual verification";
  else if (tfrSummary.inside_nsufr) tfrTxt = "coordinates lie INSIDE a 14 CFR 99.7 National Security UAS Flight Restriction (National Defense Airspace — all UAS operations prohibited without prior agency coordination)";
  else if (tfrSummary.inside_active_tfr) tfrTxt = "coordinates lie inside an active TFR";
  else if (tfrSummary.within_5nm_buffer) tfrTxt = `an active TFR sits ${tfrSummary.nearest_tfr_nm} NM away (within 5 NM buffer)`;
  else tfrTxt = "TFRs are clear within 25 NM";

  let airTxt;
  if (outsideFaaAir) airTxt = "and FAA airspace/LAANC data does not apply (check local CAA rules)";
  else if (aloftStatus === "denied") airTxt = `with ${laancProviderName} LAANC marked DENIED`;
  else if (aloftStatus === "sgi") airTxt = `with ${laancProviderName} SGI authorization active to ${aloftCeilingFt ?? 400} ft AGL`;
  else if (aloftStatus === "approved") airTxt = `with ${laancProviderName} LAANC (${laancAuthType}) approved to ${aloftCeilingFt ?? (uasfmCeil ?? 400)} ft AGL`;
  else if (aloftStatus === "pending") airTxt = `with ${laancProviderName} LAANC (${laancAuthType}) pending approval`;
  else if (aloftStatus === "class_g" || aloftStatus === "not_required" || (airspace && !laancReq && airspace.status !== "degraded")) {
    airTxt = "in Class G airspace";
  } else if (laancReq) {
    airTxt = `in controlled airspace requiring LAANC approval (${laancProviderName})`;
  } else {
    airTxt = `with airspace requiring manual ${laancProviderName} / B4UFLY verification`;
  }

  const s2 = `METAR shows ${visVal} visibility under ${skyTxt}, ${windTxt}; ${tfrTxt} ${airTxt}.`;

  const s3Parts = [];
  if (!solar) {
    s3Parts.push("Daylight solar window could not be verified");
  } else if (solar.within_107_29_daylight) {
    const minsLeft = solar.minutes_to_twilight_end;
    const endLbl = solar.civil_twilight_end?.local || solar.civil_twilight_end?.et || "--";
    if (minsLeft !== null && minsLeft !== undefined && minsLeft <= 30 && !nightOps10729) {
      s3Parts.push(`Civil twilight ends in ${minsLeft} min (${endLbl}) — confirm strobe readiness before launch`);
    } else {
      s3Parts.push(`Daylight/civil twilight remains open until ${endLbl}`);
    }
  } else if (nightOps10729) {
    s3Parts.push("14 CFR 107.29 night compliance is active (verify 3 SM anti-collision strobe & VLOS)");
  } else {
    s3Parts.push("Outside civil twilight — 14 CFR 107.29 night compliance and a 3 SM anti-collision strobe are required");
  }

  const otherIssues = checks.filter((c) => c.status !== "GO" && c.label !== lfLabel).map((c) => c.label);
  if (otherIssues.length) s3Parts.push(`also monitor ${otherIssues.join(", ")}`);
  if (tafWarnings && tafWarnings.length) s3Parts.push(`TAF outlook flags ${tafWarnings[0]}`);

  const s3 = `${s3Parts.join("; ")}.`;
  return { text: `${s1} ${s2} ${s3}`, parts: [s1, s2, s3] };
}

export function evaluatePart107({ metar, taf, nws, tfrSummary, airspace, solar, aircraft, overrides = {}, windsAloft = null }) {
  const ov = overrides || {};
  const nightOps10729 = Boolean(ov.night_ops_107_29);
  const stadium997Verified = Boolean(ov.stadium_99_7_verified);
  const aloftStatus = String(ov.aloft_laanc_status || "unverified").trim().toLowerCase();
  const aloftCeilingRaw = ov.aloft_laanc_ceiling_ft;
  const aloftCeilingFt = aloftCeilingRaw !== null && aloftCeilingRaw !== undefined && aloftCeilingRaw !== "" ? Number(aloftCeilingRaw) : null;
  const aloftAuthId = String(ov.aloft_auth_id || "").trim() || null;

  const laancProviderId = String(ov.laanc_provider_id || "aloft").trim().toLowerCase() || "aloft";
  const provMap = getLaancProvidersMap();
  const prov = provMap.get(laancProviderId);
  const laancProviderName = prov?.name ? String(prov.name) : laancProviderId.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

  const rawAuthType = String(ov.laanc_auth_type || "NRT").trim().toUpperCase();
  const laancAuthType = ["NRT", "FC", "SGI"].includes(rawAuthType) ? rawAuthType : "NRT";
  const laancGridReference = String(ov.laanc_grid_reference || "").trim() || null;
  const laancWaiverShared = Boolean(ov.laanc_waiver_shared);
  const laancSgiNumber = String(ov.laanc_sgi_number || "").trim() || null;
  const laancFiledBy = String(ov.laanc_filed_by || "").trim() || null;
  const laancOpMode = String(ov.laanc_op_mode || "part107").trim().toLowerCase();
  const nightLaancCompliant = Boolean(ov.night_laanc_compliant);

  const acName = aircraft?.name || "UAS Profile";
  const maxW = Number(aircraft?.max_wind_kt ?? 23.0);
  const maxG = Number(aircraft?.max_gust_kt ?? 27.0);
  const minTemp = Number(aircraft?.min_temp_c ?? 0.0);
  const maxTemp = Number(aircraft?.max_temp_c ?? 40.0);
  const ipRating = String(aircraft?.ip_rating || "").trim();
  const ipLevel = ipWaterRating(ipRating);

  const checks = [];
  const cloudEvals = [];
  const riskPoints = {};

  // 1. Visibility
  const visSm = metar?.visib_sm ?? null;
  if (visSm === null) {
    checks.push({ id: "visibility", label: "Visibility (107.51)", status: "CAUTION", value: "N/A", detail: "Visibility unavailable from METAR — verify visually and via primary FAA source." });
    riskPoints.visibility = 18;
  } else if (visSm < 3.0) {
    checks.push({ id: "visibility", label: "Visibility (107.51)", status: "NO-GO", value: `${visSm} SM`, detail: `Visibility ${visSm} SM is below 3 SM Part 107 minimum.` });
    riskPoints.visibility = 55;
  } else if (visSm < 5.0) {
    checks.push({ id: "visibility", label: "Visibility (107.51)", status: "CAUTION", value: `${visSm} SM`, detail: `Visibility ${visSm} SM meets 3 SM legal min, but is marginal (< 5 SM).` });
    riskPoints.visibility = 18;
  } else {
    const qual = metar?.visib_qualifier === ">" ? "+" : "";
    checks.push({ id: "visibility", label: "Visibility (107.51)", status: "GO", value: `${visSm}${qual} SM`, detail: "Exceeds 3 SM minimum under 14 CFR 107.51(c)." });
    riskPoints.visibility = visSm < 7.0 ? 4 : 0;
  }

  // 2. Cloud Clearance
  let minCloudMaxAlt = null;
  let cloudStatus = "GO";
  let cloudDetail;
  if (!metar) {
    cloudStatus = "CAUTION";
    cloudDetail = "No METAR cloud layer data — verify sky conditions visually.";
    riskPoints.clouds = 15;
  } else {
    for (const layer of metar.clouds || []) {
      const cover = layer.cover || "";
      const base = layer.base_ft ?? null;
      if (["SCT", "BKN", "OVC", "VV"].includes(cover) && base !== null) {
        const maxAlt = base - 500;
        if (minCloudMaxAlt === null || maxAlt < minCloudMaxAlt) minCloudMaxAlt = maxAlt;
        let lStatus = "GO";
        let lNote = "Allows full 400 ft AGL flight";
        if (maxAlt <= 0) {
          lStatus = "NO-GO";
          lNote = "Below 500 ft cloud clearance minimum";
        } else if (maxAlt < 400) {
          lStatus = "CAUTION";
          lNote = `Caps legal sUAS flight to ${maxAlt} ft AGL`;
        }
        cloudEvals.push({ cover, base_ft: base, max_suas_alt_ft: Math.max(0, maxAlt), status: lStatus, note: lNote });
      } else if (cover === "FEW" && base !== null) {
        cloudEvals.push({ cover, base_ft: base, max_suas_alt_ft: Math.max(0, base - 500), status: "INFO", note: "FEW layer (not ceiling); still maintain 500 ft below / 2,000 ft horizontal" });
      } else {
        cloudEvals.push({ cover, base_ft: null, max_suas_alt_ft: 400, status: "GO", note: "Clear skies below 12,000 ft" });
      }
    }

    if (minCloudMaxAlt !== null && minCloudMaxAlt <= 0) {
      cloudStatus = "NO-GO";
      cloudDetail = `Cloud base ≤ 500 ft leaves 0 ft legal clearance (${minCloudMaxAlt + 500} ft AGL).`;
      riskPoints.clouds = 55;
    } else if (minCloudMaxAlt !== null && minCloudMaxAlt < 400) {
      cloudStatus = "CAUTION";
      cloudDetail = `Cloud clearance 500 ft below base caps ops to ${minCloudMaxAlt} ft AGL.`;
      riskPoints.clouds = 16;
    } else {
      cloudStatus = "GO";
      cloudDetail = "500 ft cloud clearance allows full 400 ft AGL envelope.";
      riskPoints.clouds = 0;
    }
  }
  const cloudVal = minCloudMaxAlt !== null ? `${minCloudMaxAlt + 500} ft base` : "CLR / Unlim";
  checks.push({ id: "clouds", label: "Cloud Clearance (107.51)", status: cloudStatus, value: cloudVal, detail: cloudDetail });

  // 3. Wind, Gusts & Shear
  const metarW = metar?.wind_speed_kt ?? metar?.wspd_kt ?? null;
  const metarG = metar?.wind_gust_kt ?? metar?.wgst_kt ?? null;
  const nwsCur = nws?.hourly?.[0] || nws?.current_hourly || {};
  const nwsW = nwsCur.wind_speed_kt ?? null;
  const effSpd = metarW !== null ? metarW : nwsW;
  const effGst = metarG;
  const aloftCur = windsAloft?.current || {};
  const aloft120Kt = windsAloft?.alt_120m_kt ?? aloftCur.wind_120m_kt ?? null;
  const aloftShear = Boolean(windsAloft?.shear_warning ?? aloftCur.shear_warning);
  const aloftShearRatio = windsAloft?.shear_ratio ?? aloftCur.shear_ratio ?? null;

  let windStatus = "GO";
  let windDetail;
  let windPts = 0;
  if (effSpd === null) {
    windStatus = "CAUTION";
    windDetail = "Surface wind unavailable — check anemometer visually.";
    windPts = 12;
  } else {
    const sustainedPct = maxW > 0 ? (effSpd / maxW) * 100 : 0;
    const gustPct = effGst !== null && maxG > 0 ? (effGst / maxG) * 100 : 0;
    const aloftPct = aloft120Kt !== null && maxG > 0 ? (aloft120Kt / maxG) * 100 : 0;
    const topPct = Math.max(sustainedPct, gustPct);

    if (effSpd > maxW || (effGst !== null && effGst > maxG)) {
      windStatus = "NO-GO";
      windDetail = `Wind ${effSpd}G${effGst ?? "--"} kt exceeds ${acName} envelope (${maxW}/${maxG} kt).`;
      windPts = 55;
    } else if (aloft120Kt !== null && aloft120Kt > maxG) {
      windStatus = "CAUTION";
      windDetail = `Surface OK (${effSpd} kt), but 400 ft AGL wind aloft (${aloft120Kt} kt) exceeds ${acName} ${maxG} kt gust limit.`;
      windPts = 22;
    } else if (topPct >= 80 || aloftPct >= 85 || aloftShear) {
      windStatus = "CAUTION";
      windDetail = aloftShear
        ? `Low-level wind shear detected (400 ft aloft ${aloft120Kt} kt, ratio ${aloftShearRatio ?? "--"}×).`
        : `High wind margin (${topPct.toFixed(0)}% of ${acName} envelope).`;
      windPts = 16;
    } else {
      windDetail = `Within ${acName} envelope (${maxW}/${maxG} kt)${aloft120Kt !== null ? ` · 400 ft aloft ${aloft120Kt} kt` : ""}.`;
      windPts = topPct >= 55 ? 6 : 0;
    }
  }
  const windVal = effSpd !== null ? `${effSpd}${effGst ? `G${effGst}` : ""} kt` : "N/A";
  checks.push({ id: "wind", label: "Wind, Gusts & Shear", status: windStatus, value: windVal, detail: windDetail });
  riskPoints.wind = windPts;

  // 4. WX Phenomena & Thermal
  const wxString = metar?.wx_string || metar?.wx_raw || (metar?.wx_tokens || []).join(" ");
  const wxEval = scoreWxPhenomena(wxString);
  let wxStatus = wxEval.status;
  let wxValue = wxEval.value;
  let wxDetail = wxEval.detail;
  let wxPts = wxStatus === "NO-GO" ? 55 : wxStatus === "CAUTION" ? 18 : 0;

  const nwsTempC =
    nwsCur.temp_c !== undefined && nwsCur.temp_c !== null
      ? nwsCur.temp_c
      : nwsCur.temp_f !== undefined && nwsCur.temp_f !== null
      ? Math.round((((Number(nwsCur.temp_f) - 32) * 5) / 9) * 10) / 10
      : null;
  const effTemp = metar?.temp_c ?? nwsTempC ?? null;
  const effDewp = metar?.dewp_c ?? null;
  const spread =
    metar?.temp_dewp_spread_c ??
    metar?.dewpoint_spread_c ??
    (effTemp !== null && effDewp !== null ? Math.round((effTemp - effDewp) * 10) / 10 : null);

  if (hasActivePrecip(wxString) && ipLevel < 4) {
    wxStatus = "NO-GO";
    wxDetail = `Active precipitation (${wxString}) exceeds ${acName} weather rating (IP: ${ipRating || "None"}).`;
    wxPts = 55;
  } else if (effTemp !== null && (effTemp < minTemp || effTemp > maxTemp)) {
    wxStatus = "NO-GO";
    wxDetail = `Temp ${effTemp}°C outside ${acName} envelope (${minTemp}..${maxTemp}°C).`;
    wxPts = 55;
  } else if (spread !== null && spread <= 2.0 && wxStatus === "GO") {
    wxStatus = "CAUTION";
    wxDetail = `Narrow dewpoint spread (${spread}°C) — fog/lens condensation risk.`;
    wxPts = Math.max(wxPts, 14);
  }
  checks.push({ id: "wx", label: "METAR WX & Thermal", status: wxStatus, value: wxValue, detail: wxDetail });
  riskPoints.wx = wxPts;

  // 5. TFR & 14 CFR 99.7
  const outsideFaaTfr = Boolean(tfrSummary && tfrSummary.outside_faa_jurisdiction);
  const outsideFaaAir = Boolean(airspace && airspace.outside_faa_jurisdiction);
  let tfrStatus = "GO";
  let tfrValue = "CLEAR";
  let tfrDetail = "No active TFRs intersecting or within 5 NM buffer of ops coordinates.";
  let tfrPts = 0;
  if (tfrSummary && tfrSummary.inside_nsufr) {
    const hit = (tfrSummary.active_nsufr_hits || [])[0] || {};
    const isProhibited = hit.category === "PROHIBITED";
    tfrStatus = "NO-GO";
    tfrValue = isProhibited ? "PROHIBITED" : "99.7 SSI";
    const nid = hit.notam_id || "NSUFR";
    const relTxt = hit.related_notam ? ` (FDC ${hit.related_notam})` : "";
    const flTxt = `${hit.floor || "Surface"}–${hit.ceiling || "400 ft AGL"}`;
    const propTxt = hit.proponent || "DOD / DHS";
    const pocTxt = hit.poc || "See FAA Domestic Notice / tfr.faa.gov";
    const head = isProhibited
      ? "FAA Prohibited Area"
      : "14 CFR § 99.7 National Defense Airspace / Special Security Instructions (SSI)";
    tfrDetail =
      `Coordinates lie INSIDE ${head} ${nid}${relTxt} (${flTxt}, ${propTxt}). ` +
      `Prior coordination required — POC: ${pocTxt}. ` +
      "Statutory enforcement notice: 49 U.S.C. § 40103(b)(3); 10 U.S.C. § 130i / 6 U.S.C. § 124n.";
    tfrPts = 100;
  } else if (tfrSummary && tfrSummary.inside_active_tfr) {
    tfrStatus = "NO-GO";
    tfrValue = "INSIDE TFR";
    tfrDetail = "Coordinates fall INSIDE an active FAA TFR polygon.";
    tfrPts = 60;
  } else if (outsideFaaTfr) {
    tfrStatus = "CAUTION";
    tfrValue = "NON-US / CAA";
    tfrDetail =
      "Outside US FAA jurisdiction — FAA TFRs & 14 CFR § 99.7 restrictions do not cover foreign airspace. " +
      "Verify local CAA NOTAMs and prohibited zones before flight.";
    tfrPts = 15;
  } else if (!tfrSummary || tfrSummary.feed_status === "error") {
    tfrStatus = "CAUTION";
    tfrValue = "UNVERIFIED";
    tfrDetail = "Live FAA TFR feed unavailable — verify manually on tfr.faa.gov.";
    tfrPts = 15;
  } else if (tfrSummary.within_5nm_buffer) {
    tfrStatus = "CAUTION";
    tfrValue = `${tfrSummary.nearest_tfr_nm} NM`;
    tfrDetail = `Active TFR within ${tfrSummary.nearest_tfr_nm} NM buffer — confirm boundaries & NOTAM times.`;
    tfrPts = 18;
  } else if (!stadium997Verified) {
    tfrDetail += " Confirm 14 CFR 99.7 stadium check manually.";
    tfrPts = 4;
  }
  checks.push({ id: "tfr", label: "TFR & NOTAMs", status: tfrStatus, value: tfrValue, detail: tfrDetail });
  riskPoints.tfr = tfrPts;

  // 6. Daylight / Night (14 CFR 107.29)
  let solarStatus = "GO";
  let solarValue = solar?.phase || "UNKNOWN";
  let solarDetail = "Within legal daylight / civil twilight window.";
  let solarPts = 0;
  if (!solar) {
    solarStatus = "CAUTION";
    solarDetail = "Unable to compute solar twilight locally.";
    solarPts = 12;
  } else if (!solar.within_107_29_daylight) {
    if (nightOps10729) {
      solarStatus = "CAUTION";
      solarValue = `${solar.phase} (107.29)`;
      solarDetail = "Night Ops enabled — ensure 3 SM anti-collision strobe + recurrent night training.";
      solarPts = 14;
    } else {
      solarStatus = "NO-GO";
      solarValue = solar.phase;
      solarDetail = "Outside civil twilight — 14 CFR 107.29 night compliance + 3 SM strobe required.";
      solarPts = 55;
    }
  } else if (solar.minutes_to_twilight_end !== null && solar.minutes_to_twilight_end <= 30) {
    solarStatus = "CAUTION";
    solarValue = `${solar.phase} (${solar.minutes_to_twilight_end}m left)`;
    solarDetail = `Civil twilight ends in ${solar.minutes_to_twilight_end} min — prepare 3 SM strobe.`;
    solarPts = 12;
  }
  if (!solar?.within_107_29_daylight && airspace?.laanc_likely_required) {
    const laancActive = aloftStatus === "approved" || aloftStatus === "sgi";
    if (laancActive && nightLaancCompliant) {
      solarDetail += " Night LAANC confirmed.";
    } else if (aloftStatus !== "denied" && (laancAuthType === "NRT" || !laancActive || !nightLaancCompliant)) {
      if (solarStatus === "GO") solarStatus = "CAUTION";
      solarDetail += " Night controlled airspace requires Further Coordination or active night LAANC clearance (Confirm via USS/FAA).";
    }
  }
  checks.push({ id: "daylight", label: "Daylight (107.29)", status: solarStatus, value: solarValue, detail: solarDetail });
  riskPoints.daylight = solarPts;

  // 7. NWS Point WX
  const pop = nwsCur.pop_pct ?? nwsCur.precip_prob_pct ?? null;
  let nwsStatus = "GO";
  let nwsValue = pop !== null ? `${pop}% PoP` : "N/A";
  let nwsDetail = nwsCur.short_forecast || "NWS point forecast unavailable.";
  let nwsPts = 0;
  if (nws && (nws.outside_us_coverage || nws.status === "outside_us")) {
    nwsStatus = "GO";
    nwsValue = "NON-US";
    nwsDetail = "Outside US NWS coverage — using global METAR, TAF, and Open-Meteo Winds Aloft.";
    nwsPts = 0;
  } else if (pop !== null && pop >= 40) {
    nwsStatus = "CAUTION";
    nwsDetail = `Precip probability ${pop}%: ${nwsDetail}`;
    nwsPts = pop >= 70 ? 18 : 10;
  }
  checks.push({ id: "nws", label: "NWS Point WX", status: nwsStatus, value: nwsValue, detail: nwsDetail });
  riskPoints.nws = nwsPts;

  // 8. Airspace & LAANC
  const uasfmCeil = airspace?.uasfm_ceiling_ft ?? null;
  const laancReq = Boolean(airspace?.laanc_likely_required);
  const fcRequired =
    laancAuthType === "FC" ||
    (laancReq && uasfmCeil === 0 && !["class_g", "not_required", "sgi"].includes(aloftStatus)) ||
    (laancReq && uasfmCeil !== null && aloftCeilingFt !== null && aloftCeilingFt > uasfmCeil && !["class_g", "not_required", "sgi"].includes(aloftStatus));

  let airStatus = "GO";
  let airVal = "CLASS G";
  let airDetail = "Uncontrolled surface airspace (≤ 400 ft AGL).";
  let airPts = 0;

  if (outsideFaaAir) {
    airStatus = "CAUTION";
    airVal = "NON-US / CAA";
    airDetail =
      "Outside US FAA jurisdiction — FAA Class Airspace & LAANC do not apply. " +
      "Verify airspace class, altitude caps, and permissions with the local national aviation authority (CAA).";
    airPts = 15;
  } else if (prov && prov.status === "discontinued") {
    airStatus = "NO-GO";
    airVal = "DISCONTINUED";
    airDetail = `${laancProviderName} consumer LAANC shut down on ${prov.discontinued_date || "2023-06-22"}. Select an active FAA-approved USS.`;
    airPts = 55;
  } else if (laancOpMode === "recreational" && prov && !prov.recreational) {
    airStatus = "NO-GO";
    airVal = "NO REC LAANC";
    airDetail = `${laancProviderName} does not support recreational LAANC.`;
    airPts = 55;
  } else if (fcRequired && prov && !prov.part107_fc) {
    airStatus = "NO-GO";
    airVal = "NO FC SUPPORT";
    airDetail = `${laancProviderName} does not support Further Coordination (FC) requests above the UASFM grid or in 0 ft grids.`;
    airPts = 55;
  } else if (aloftStatus === "denied") {
    airStatus = "NO-GO";
    airVal = "DENIED";
    airDetail = `${laancProviderName} LAANC status marked DENIED.`;
    airPts = 55;
  } else if (aloftStatus === "sgi") {
    const cap = aloftCeilingFt !== null ? aloftCeilingFt : 400;
    if (laancSgiNumber) {
      airStatus = "GO";
      airVal = `SGI ${cap}ft`;
      airDetail = `${laancProviderName} digital SGI authorization active up to ${cap} ft AGL (SGI: ${laancSgiNumber}).`;
      airPts = 4;
    } else {
      airStatus = "CAUTION";
      airVal = "SGI NO #";
      airDetail = `${laancProviderName} SGI selected — enter FAA SGI authorization number.`;
      airPts = 14;
    }
  } else if (aloftStatus === "approved") {
    if (aloftCeilingFt === 0 && laancAuthType !== "FC") {
      airStatus = "NO-GO";
      airVal = "0 FT GRID";
      airDetail = "0 ft LAANC ceiling — requires Further Coordination (FC) or FAADroneZone authorization.";
      airPts = 55;
    } else {
      airStatus = "GO";
      const cap = aloftCeilingFt !== null ? aloftCeilingFt : uasfmCeil !== null ? uasfmCeil : 400;
      airVal = `LAANC ${cap}ft`;
      const metaParts = [];
      if (aloftAuthId) metaParts.push(`Auth: ${aloftAuthId}`);
      if (laancGridReference) metaParts.push(`Grid: ${laancGridReference}`);
      if (laancFiledBy) metaParts.push(`Filed by: ${laancFiledBy}`);
      const metaSuffix = metaParts.length ? ` (${metaParts.join(", ")})` : "";
      airDetail = `${laancProviderName} LAANC (${laancAuthType}) approved up to ${cap} ft AGL${metaSuffix}.`;
      airPts = 4;
    }
  } else if (aloftStatus === "class_g" || aloftStatus === "not_required") {
    airStatus = "GO";
    airVal = "CLASS G";
    airDetail = `RPIC verified Class G (${laancProviderName}) — LAANC authorization not required.`;
  } else if (aloftStatus === "pending") {
    airStatus = "CAUTION";
    airVal = "PENDING";
    airDetail = `${laancProviderName} LAANC (${laancAuthType}) authorization pending — do not launch until approved.`;
    airPts = 18;
  } else if (laancReq) {
    airStatus = "CAUTION";
    airVal = uasfmCeil !== null ? `UASFM ${uasfmCeil}ft` : "CONTROLLED";
    airDetail = `Controlled surface airspace — verify map & obtain LAANC via ${laancProviderName} (or another FAA-approved USS).`;
    airPts = 18;
  } else if (airspace?.status === "degraded") {
    airStatus = "CAUTION";
    airVal = "VERIFY LAANC";
    airDetail = `FAA ArcGIS unavailable — confirm airspace class in ${laancProviderName} or B4UFLY.`;
    airPts = 12;
  }

  checks.push({ id: "airspace", label: "Airspace & LAANC", status: airStatus, value: airVal, detail: airDetail });
  riskPoints.airspace = airPts;

  const caps = [400];
  if (tfrSummary && (tfrSummary.inside_active_tfr || tfrSummary.inside_nsufr)) caps.push(0);
  if (minCloudMaxAlt !== null) caps.push(Math.max(0, minCloudMaxAlt));
  if ((aloftStatus === "approved" || aloftStatus === "sgi") && aloftCeilingFt !== null) {
    caps.push(Math.max(0, aloftCeilingFt));
  } else if (laancReq && uasfmCeil !== null && aloftStatus !== "class_g" && aloftStatus !== "not_required") {
    caps.push(Math.max(0, uasfmCeil));
  }
  const effectiveMaxAltFt = Math.min(...caps);

  const overall = worstStatus(...checks.map((c) => c.status));
  const rawScore = Object.values(riskPoints).reduce((acc, v) => acc + Number(v || 0), 0);
  let riskScore;
  let riskLevel;
  if (overall === "NO-GO") {
    riskScore = Math.max(80, Math.min(100, rawScore));
    riskLevel = "NO-GO";
  } else {
    riskScore = Math.max(0, Math.min(79, rawScore));
    if (riskScore >= 60) riskLevel = "MARGINAL";
    else if (riskScore >= 35 || overall === "CAUTION") riskLevel = "CAUTION";
    else if (riskScore >= 15) riskLevel = "ELEVATED";
    else riskLevel = "GO";
  }

  const rank = { "NO-GO": 2, CAUTION: 1, GO: 0 };
  const sortedChecks = [...checks].sort(
    (a, b) => (rank[b.status] || 0) - (rank[a.status] || 0) || (riskPoints[b.id] || 0) - (riskPoints[a.id] || 0)
  );
  const topCheck = sortedChecks[0];
  const limitingFactor =
    topCheck.status === "GO" && (riskPoints[topCheck.id] || 0) === 0
      ? { label: "None", status: "GO", detail: "Optimal Part 107 operating conditions." }
      : { label: topCheck.label, status: topCheck.status, detail: topCheck.detail };

  const reasons = checks.filter((c) => c.status !== "GO").map((c) => `${c.label}: ${c.detail}`);
  const finalReasons = reasons.length ? reasons : ["All Part 107.51 / 107.29, TFR, aircraft wind, and airspace checks passed."];

  const tafWarnings = [];
  for (const g of taf?.groups || []) {
    if (g.part107_status === "NO-GO" || g.part107_status === "CAUTION") {
      tafWarnings.push(`${g.change_type} (${g.time_window}): ${g.part107_note}`);
    }
  }

  const explainer = buildSituationExplainer({
    overall,
    riskScore,
    effectiveMaxAltFt,
    limitingFactor,
    checks,
    acName,
    maxW,
    maxG,
    effSpd,
    effGst,
    aloft120Kt,
    aloftShear,
    tfrSummary,
    airspace,
    laancReq,
    uasfmCeil,
    aloftStatus,
    aloftCeilingFt,
    laancProviderName,
    laancAuthType,
    solar,
    nightOps10729,
    tafWarnings,
  });

  let obsAgeMinutes = metar?.age_minutes ?? null;
  if (obsAgeMinutes === null && metar?.obs_time_iso) {
    const obsDt = new Date(metar.obs_time_iso);
    if (!Number.isNaN(obsDt.getTime())) {
      obsAgeMinutes = Math.max(0, Math.round((Date.now() - obsDt.getTime()) / 60000));
    }
  }

  return {
    verdict: overall,
    risk_score: riskScore,
    risk_level: riskLevel,
    limiting_factor: limitingFactor,
    situation_explainer: explainer.text,
    situation_explainer_parts: explainer.parts,
    obs_age_minutes: obsAgeMinutes,
    effective_max_alt_ft: effectiveMaxAltFt,
    checks,
    cloud_layers: cloudEvals,
    summary_reasons: finalReasons,
    taf_advisories: tafWarnings.slice(0, 5),
    aircraft_advisories: buildAircraftAdvisories(aircraft),
    effective_wind: {
      speed_kt: effSpd,
      gust_kt: effGst,
      aloft_120m_kt: aloft120Kt,
      source: "METAR / NWS Point / Open-Meteo",
    },
    overrides: {
      night_ops_107_29: nightOps10729,
      stadium_99_7_verified: stadium997Verified,
      aloft_laanc_status: aloftStatus,
      aloft_laanc_ceiling_ft: aloftCeilingFt,
      aloft_auth_id: aloftAuthId,
      laanc_provider_id: laancProviderId,
      laanc_provider_name: laancProviderName,
      laanc_auth_type: laancAuthType,
      laanc_grid_reference: laancGridReference,
      laanc_waiver_shared: laancWaiverShared,
      laanc_sgi_number: laancSgiNumber,
      laanc_filed_by: laancFiledBy,
      night_laanc_compliant: nightLaancCompliant,
    },
  };
}
