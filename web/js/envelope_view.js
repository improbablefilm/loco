/** Aircraft Envelope & Winds Panel (Safety-Critical Operating Limits vs. Live Telemetry) */

import { escapeHtml } from "./weather_view.js?v=86";

const COMPACT_STORAGE_KEY = "uas_loco_envelope_compact_v1";

export const DEFAULT_ENVELOPE_THRESHOLDS = {
  wind_caution_threshold_pct: 80,
  wind_no_go_threshold_pct: 100,
  shear_caution_ratio: 2.5,
  shear_warning_ratio: 3.5,
  temp_caution_threshold_pct: 90,
  temp_no_go_threshold_pct: 100,
};

let _lastBrief = null;
let _modeBound = false;

function readCompactPref() {
  try {
    return window.localStorage.getItem(COMPACT_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCompactPref(compact) {
  try {
    window.localStorage.setItem(COMPACT_STORAGE_KEY, compact ? "1" : "0");
  } catch {
    // Ignore storage errors in private browsing
  }
}

function resolveThresholds(ac) {
  const num = (val, fallback) => {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    wind_caution_threshold_pct: num(ac?.wind_caution_threshold_pct, DEFAULT_ENVELOPE_THRESHOLDS.wind_caution_threshold_pct),
    wind_no_go_threshold_pct: num(ac?.wind_no_go_threshold_pct, DEFAULT_ENVELOPE_THRESHOLDS.wind_no_go_threshold_pct),
    shear_caution_ratio: num(ac?.shear_caution_ratio, DEFAULT_ENVELOPE_THRESHOLDS.shear_caution_ratio),
    shear_warning_ratio: num(ac?.shear_warning_ratio, DEFAULT_ENVELOPE_THRESHOLDS.shear_warning_ratio),
    temp_caution_threshold_pct: num(ac?.temp_caution_threshold_pct, DEFAULT_ENVELOPE_THRESHOLDS.temp_caution_threshold_pct),
    temp_no_go_threshold_pct: num(ac?.temp_no_go_threshold_pct, DEFAULT_ENVELOPE_THRESHOLDS.temp_no_go_threshold_pct),
  };
}

function bindEnvelopeModeButton() {
  if (_modeBound) return;
  const btn = document.getElementById("btn-envelope-mode");
  if (!btn) return;
  _modeBound = true;
  btn.addEventListener("click", () => {
    const next = !readCompactPref();
    writeCompactPref(next);
    updateModeButtonUi(next);
    if (_lastBrief) renderEnvelopePanel(_lastBrief);
  });
}

function updateModeButtonUi(isCompact) {
  const btn = document.getElementById("btn-envelope-mode");
  if (!btn) return;
  const collapseIcon =
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 6.5 4.5 3h2.25V1h2.5v2h2.25L8 6.5zm0 3L11.5 13H9.25v2h-2.5v-2H4.5L8 9.5z"/></svg>';
  const expandIcon =
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 4.5 4.5h2.25v2h2.5v-2h2.25L8 1zm0 14 3.5-3.5H9.25v-2h-2.5v2H4.5L8 15z"/></svg>';
  btn.innerHTML = isCompact ? `${expandIcon}<span>Expand</span>` : `${collapseIcon}<span>Compact</span>`;
  btn.classList.toggle("is-active", Boolean(isCompact));
  btn.setAttribute("aria-pressed", isCompact ? "true" : "false");
}

function formatGaugeMargin(pct) {
  const rounded = Math.round(pct);
  if (pct >= 100) {
    return `<span class="envelope-gauge-exceeded">${rounded}% of limit — EXCEEDED</span>`;
  }
  const margin = Math.max(0, 100 - rounded);
  return `<span>${margin}% margin remaining</span>`;
}

function dewpointSpreadMeta(spreadC) {
  if (spreadC <= 2) return { cls: "danger", label: "fog risk" };
  if (spreadC <= 4) return { cls: "caution", label: "marginal" };
  return { cls: "ok", label: "clear" };
}

function getHeaderBadge({
  exceededList,
  windCheck,
  wxCheck,
  visCheck,
  dangerAdvs,
  cautionList,
  fogCaution,
  shearHigh,
  shearBannerWarn,
  shearModerate,
  spd,
  w120,
  cautionAdvs,
}) {
  if (
    exceededList.length > 0 ||
    windCheck.status === "NO-GO" ||
    wxCheck.status === "NO-GO" ||
    visCheck.status === "NO-GO" ||
    dangerAdvs.length > 0
  ) {
    return { text: "NO-GO", cls: "tag-danger" };
  }
  if (cautionList.length > 0) {
    return { text: `${cautionList[0].shortName.toUpperCase()} MARGINAL`, cls: "tag-caution" };
  }
  if (fogCaution) {
    return { text: "FOG RISK", cls: "tag-caution" };
  }
  if (shearHigh || shearBannerWarn) {
    return { text: "SHEAR WARNING", cls: "tag-caution" };
  }
  if (spd == null && w120 == null) {
    return { text: "CHECK MANUALLY", cls: "tag-info" };
  }
  if (w120 == null) {
    return { text: "CHECK MANUALLY", cls: "tag-caution" };
  }
  if (shearModerate) {
    return { text: "MODERATE SHEAR", cls: "tag-caution" };
  }
  if (windCheck.status === "CAUTION" || cautionAdvs.length > 0) {
    return { text: "MARGIN CAUTION", cls: "tag-caution" };
  }
  return { text: "ENVELOPE OK", cls: "tag-success" };
}

function renderWindGaugeRow({ label, valLabel, limitNum, unit, pct, cautionPct, noGoPct }) {
  const scaleMax = Math.max(noGoPct * 1.1, 110);
  const toPos = (v) => Math.max(0, Math.min(100, (v / scaleMax) * 100));
  const greenWidth = toPos(cautionPct);
  const yellowLeft = greenWidth;
  const yellowWidth = Math.max(0, toPos(noGoPct) - yellowLeft);
  const redLeft = toPos(noGoPct);
  const redWidth = Math.max(0, 100 - redLeft);
  const dotLeft = toPos(pct);

  return `
    <div class="envelope-gauge-row">
      <div class="envelope-gauge-head">
        <span>${escapeHtml(label)}</span>
        <span class="mono"><strong>${escapeHtml(valLabel)}</strong> <span class="muted">/ ${escapeHtml(String(limitNum))} ${escapeHtml(unit)} max</span></span>
      </div>
      <div class="envelope-gauge-track" aria-hidden="true">
        <div class="envelope-gauge-zone green" style="left:0%;width:${greenWidth.toFixed(2)}%;"></div>
        <div class="envelope-gauge-zone yellow" style="left:${yellowLeft.toFixed(2)}%;width:${yellowWidth.toFixed(2)}%;"></div>
        <div class="envelope-gauge-zone red" style="left:${redLeft.toFixed(2)}%;width:${redWidth.toFixed(2)}%;"></div>
        <div class="envelope-gauge-limit" style="left:${redLeft.toFixed(2)}%;"></div>
        <div class="envelope-gauge-dot" style="left:${dotLeft.toFixed(2)}%;"></div>
      </div>
      <div class="envelope-gauge-labels mono">
        <span>0 ${escapeHtml(unit)}</span>
        ${formatGaugeMargin(pct)}
        <span>Limit: ${escapeHtml(String(limitNum))} ${escapeHtml(unit)}</span>
      </div>
    </div>
  `;
}

function renderTempGaugeRow({ label, valLabel, tempC, spreadC, minTc, maxTc, cautionPct }) {
  const span = Math.max(1, maxTc - minTc);
  const pad = Math.max(5, Math.round(span * 0.15));
  const domMin = minTc - pad;
  const domMax = maxTc + pad;
  const domSpan = domMax - domMin;
  const toPos = (t) => Math.max(0, Math.min(100, ((t - domMin) / domSpan) * 100));

  const cautionFraction = Math.max(0.05, (100 - cautionPct) / 200);
  const lowYellowEnd = minTc + span * cautionFraction;
  const highYellowStart = maxTc - span * cautionFraction;

  const minPos = toPos(minTc);
  const lowYellowPos = toPos(lowYellowEnd);
  const highYellowPos = toPos(highYellowStart);
  const maxPos = toPos(maxTc);
  const dotPos = toPos(tempC);

  let dewpointHtml = "";
  if (spreadC != null) {
    const dp = dewpointSpreadMeta(spreadC);
    const dpWidth = Math.max(0, Math.min(100, (spreadC / 10) * 100));
    dewpointHtml = `
      <div class="envelope-dewpoint-strip">
        <span class="envelope-dewpoint-label">Dewpoint spread:</span>
        <div class="envelope-dewpoint-bar" aria-hidden="true">
          <div class="envelope-dewpoint-fill ${dp.cls}" style="width:${dpWidth.toFixed(0)}%;"></div>
        </div>
        <span class="envelope-dewpoint-text ${dp.cls} mono">${escapeHtml(String(spreadC))}°C — ${escapeHtml(dp.label)}</span>
      </div>
    `;
  }

  const tempExceeded = tempC < minTc || tempC > maxTc;

  return `
    <div class="envelope-gauge-row">
      <div class="envelope-gauge-head">
        <span>${escapeHtml(label)}</span>
        <span class="mono"><strong>${escapeHtml(valLabel)}</strong> <span class="muted">/ ${minTc}..${maxTc}°C</span></span>
      </div>
      <div class="envelope-temp-zone-labels" aria-hidden="true">
        <span>Cold</span>
        <span>Hot</span>
      </div>
      <div class="envelope-gauge-track is-temp-gauge${tempExceeded ? " is-temp-exceeded" : ""}" aria-hidden="true">
        <div class="envelope-gauge-zone red" style="left:0%;width:${minPos.toFixed(2)}%;"></div>
        <div class="envelope-gauge-zone yellow" style="left:${minPos.toFixed(2)}%;width:${Math.max(0, lowYellowPos - minPos).toFixed(2)}%;"></div>
        <div class="envelope-gauge-zone green" style="left:${lowYellowPos.toFixed(2)}%;width:${Math.max(0, highYellowPos - lowYellowPos).toFixed(2)}%;"></div>
        <div class="envelope-gauge-zone yellow" style="left:${highYellowPos.toFixed(2)}%;width:${Math.max(0, maxPos - highYellowPos).toFixed(2)}%;"></div>
        <div class="envelope-gauge-zone red" style="left:${maxPos.toFixed(2)}%;width:${Math.max(0, 100 - maxPos).toFixed(2)}%;"></div>
        <div class="envelope-gauge-limit" style="left:${minPos.toFixed(2)}%;"></div>
        <div class="envelope-gauge-limit" style="left:${maxPos.toFixed(2)}%;"></div>
        <div class="envelope-gauge-dot" style="left:${dotPos.toFixed(2)}%;"></div>
      </div>
      <div class="envelope-gauge-labels mono">
        <span>Min: ${minTc}°C</span>
        <span>Max: ${maxTc}°C</span>
      </div>
      ${dewpointHtml}
    </div>
  `;
}

function renderNaRow(label, note, isWarning = false) {
  return `
    <div class="envelope-na-row${isWarning ? " is-warning" : ""}">
      <span class="envelope-na-label">${escapeHtml(label)}</span>
      <span class="envelope-na-note">${escapeHtml(note)}</span>
    </div>
  `;
}

function formatNum(val, decimals = 1) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "--";
  return Number.isInteger(n) ? String(n) : n.toFixed(decimals);
}

export function renderEnvelopePanel(brief) {
  _lastBrief = brief || null;
  bindEnvelopeModeButton();

  const tagEl = document.getElementById("envelope-status-tag");
  const container = document.getElementById("envelope-container");
  if (!container) return;

  const isCompact = readCompactPref();
  updateModeButtonUi(isCompact);

  const ac = brief?.aircraft || {};
  const dec = brief?.decision || {};
  const effWind = dec.effective_wind || {};
  const metar = brief?.metar?.primary || null;
  const aloft = brief?.winds_aloft || null;

  const acName = ac.name || "Active UAS";
  const rawMaxW = ac.max_wind_kt != null ? Number(ac.max_wind_kt) : 0;
  const rawMaxG = ac.max_gust_kt != null ? Number(ac.max_gust_kt) : 0;
  const hasLimits = rawMaxW > 0 || rawMaxG > 0;
  const maxW = rawMaxW > 0 ? rawMaxW : rawMaxG;
  const maxG = rawMaxG > 0 ? rawMaxG : rawMaxW;
  const minTc = ac.min_temp_c != null ? Number(ac.min_temp_c) : 0;
  const maxTc = ac.max_temp_c != null ? Number(ac.max_temp_c) : 40;
  const ipRating = ac.ip_rating ? ac.ip_rating : "None";
  const cat1 = Boolean(ac.cat1_eligible);
  const vtol = Boolean(ac.vtol);
  const ridBuiltin = ac.remote_id_builtin !== false;
  const thresholds = resolveThresholds(ac);

  const flightBadges = [
    cat1 ? `<span class="tag tag-success">CAT 1 OOP</span>` : "",
    vtol ? `<span class="tag tag-caution">VTOL</span>` : "",
    !ridBuiltin ? `<span class="tag tag-caution">EXT RID REQ</span>` : "",
  ]
    .filter(Boolean)
    .join(" ");

  if (!hasLimits) {
    if (tagEl) {
      tagEl.className = "tag tag-info";
      tagEl.textContent = "LIMITS NOT CONFIGURED";
    }
    container.innerHTML = `
      <div class="envelope-banner info" role="status" aria-label="Limits not configured for active aircraft profile.">
        <span class="envelope-banner-icon" aria-hidden="true">i</span>
        <div class="envelope-banner-text">
          <div class="envelope-banner-title">LIMITS NOT CONFIGURED</div>
          <div class="envelope-banner-sub">Set wind and gust operating limits in the Aircraft Profile editor to evaluate flight envelope.</div>
        </div>
      </div>
      <div class="envelope-aircraft-row">
        <div>
          <div class="envelope-aircraft-name">${escapeHtml(acName)}</div>
          <div class="envelope-aircraft-meta mono">Temp range ${minTc}..${maxTc}°C · IP: ${escapeHtml(ipRating)}</div>
        </div>
        ${flightBadges ? `<div class="inline-row">${flightBadges}</div>` : ""}
      </div>
    `;
    return;
  }

  const byId = Object.fromEntries((dec.checks || []).map((c) => [c.id, c]));
  const windCheck = byId.wind || { status: "GO" };
  const wxCheck = byId.metar_wx || { status: "GO" };
  const visCheck = byId.visibility || { status: "GO" };

  const spd = effWind.speed_kt != null ? Number(effWind.speed_kt) : null;
  const gst = effWind.gust_kt != null ? Number(effWind.gust_kt) : null;
  const aloftOk = Boolean(aloft && aloft.status === "ok");
  const w10 = aloftOk && aloft.surface_10m_kt != null ? Number(aloft.surface_10m_kt) : null;
  const w80 = aloftOk && aloft.alt_80m_kt != null ? Number(aloft.alt_80m_kt) : null;
  const w120 = aloftOk && aloft.alt_120m_kt != null ? Number(aloft.alt_120m_kt) : null;
  const w180 = aloftOk && aloft.alt_180m_kt != null ? Number(aloft.alt_180m_kt) : null;
  const dir120 = aloftOk && aloft.dir_120m_deg != null ? Number(aloft.dir_120m_deg) : null;
  const tempC = metar && metar.temp_c != null ? Number(metar.temp_c) : null;
  const spreadC = metar && metar.temp_dewp_spread_c != null ? Number(metar.temp_dewp_spread_c) : null;

  // Compute plain-language surface-to-boundary-layer wind shear
  let topAltLabel = "180m (~590 ft)";
  let wTop = w180;
  let shearRatio = null;
  if (w10 != null && w180 != null) {
    shearRatio = w180 / Math.max(1.0, w10);
  } else if (w10 != null && w120 != null) {
    topAltLabel = "120m (~400 ft)";
    wTop = w120;
    shearRatio = w120 / Math.max(1.0, w10);
  } else if (aloftOk && aloft.shear_ratio != null) {
    topAltLabel = "120m (~400 ft)";
    wTop = w120;
    shearRatio = Number(aloft.shear_ratio);
  }

  const shearMeaningful = shearRatio != null && wTop != null && wTop >= 10;
  const shearHigh = shearMeaningful && shearRatio >= thresholds.shear_warning_ratio;
  const shearModerate = !shearHigh && shearMeaningful && shearRatio >= thresholds.shear_caution_ratio;
  const shearBannerWarn = shearMeaningful && shearRatio >= 3.0;

  // Monitored envelope parameters & percentages
  const monitored = [];
  if (spd != null && maxW > 0) {
    const pct = (spd / maxW) * 100;
    monitored.push({
      id: "surface_wind",
      priority: 2,
      shortName: "surface wind",
      label: "Surface wind",
      pct,
      exceeded: pct >= thresholds.wind_no_go_threshold_pct,
      caution: pct >= thresholds.wind_caution_threshold_pct && pct < thresholds.wind_no_go_threshold_pct,
      valueStr: `${formatNum(spd)} kt`,
      limitStr: `${formatNum(maxW)} kt max`,
      compactMetric: `Surface wind ${Math.round(pct)}% of limit`,
      compactBadMetric: `Surface wind ${formatNum(spd)} kt / ${formatNum(maxW)} kt max`,
    });
  }
  if (gst != null && maxG > 0) {
    const pct = (gst / maxG) * 100;
    monitored.push({
      id: "peak_gust",
      priority: 3,
      shortName: "peak gust",
      label: "Peak gust",
      pct,
      exceeded: pct >= thresholds.wind_no_go_threshold_pct,
      caution: pct >= thresholds.wind_caution_threshold_pct && pct < thresholds.wind_no_go_threshold_pct,
      valueStr: `${formatNum(gst)} kt`,
      limitStr: `${formatNum(maxG)} kt max`,
      compactMetric: `Peak gust ${Math.round(pct)}% of limit`,
      compactBadMetric: `Peak gust ${formatNum(gst)} kt / ${formatNum(maxG)} kt max`,
    });
  }
  if (w120 != null && maxG > 0) {
    const pct = (w120 / maxG) * 100;
    monitored.push({
      id: "aloft_400ft",
      priority: 1,
      shortName: "400 ft wind",
      label: "400 ft wind",
      pct,
      exceeded: pct >= thresholds.wind_no_go_threshold_pct,
      caution: pct >= thresholds.wind_caution_threshold_pct && pct < thresholds.wind_no_go_threshold_pct,
      valueStr: `${formatNum(w120)} kt`,
      limitStr: `${formatNum(maxG)} kt max`,
      compactMetric: `400 ft wind ${Math.round(pct)}% of limit`,
      compactBadMetric: `400 ft wind ${formatNum(w120)} kt / ${formatNum(maxG)} kt max`,
    });
  }

  let tempEdgePct = null;
  let tempExceeded = false;
  let tempCaution = false;
  if (tempC != null && maxTc > minTc) {
    const mid = (minTc + maxTc) / 2;
    const half = (maxTc - minTc) / 2;
    tempEdgePct = (Math.abs(tempC - mid) / half) * 100;
    tempExceeded = tempC < minTc || tempC > maxTc || tempEdgePct >= thresholds.temp_no_go_threshold_pct;
    tempCaution = !tempExceeded && tempEdgePct >= thresholds.temp_caution_threshold_pct;
    monitored.push({
      id: "temperature",
      priority: 4,
      shortName: "temperature",
      label: "Temperature",
      pct: tempEdgePct,
      exceeded: tempExceeded,
      caution: tempCaution,
      valueStr: `${tempC}°C`,
      limitStr: `${minTc}..${maxTc}°C`,
      compactMetric: `Temp ${tempC}°C (${Math.round(tempEdgePct)}% edge)`,
      compactBadMetric: `Temp ${tempC}°C / ${minTc}..${maxTc}°C`,
    });
  }

  monitored.sort((a, b) => (b.pct - a.pct) || (a.priority - b.priority));
  const limiting = monitored[0] || null;
  const exceededList = monitored.filter((m) => m.exceeded);
  const cautionList = monitored.filter((m) => m.caution);

  const advisories = Array.isArray(dec.aircraft_advisories) ? dec.aircraft_advisories : [];
  const dangerAdvs = advisories.filter((a) => a.level === "danger");
  const cautionAdvs = advisories.filter((a) => a.level === "caution");
  const fogCaution = spreadC != null && spreadC <= 2;

  const ensurePeriod = (s) => {
    const t = String(s || "").trim();
    if (!t) return "";
    return /[.!?]$/.test(t) ? t : `${t}.`;
  };

  const wxDetail = String(wxCheck.detail || "").trim();
  const wxRaw = metar?.wx_string ? String(metar.wx_string).trim() : "";
  const cleanedWxDetail = wxDetail.replace(/^No hazardous present weather phenomena\.\s*/i, "").trim();

  const hasEnvelopeExceeded = exceededList.length > 0 || windCheck.status === "NO-GO" || dangerAdvs.length > 0;
  const hasPrecipNoGo =
    wxCheck.status === "NO-GO" &&
    (/active precipitation|weather rating|ip:/i.test(wxDetail) ||
      /(?:^|\s)(?:[-+]|VC)?(?:RA|DZ|SN|SH|PL|GR|GS|UP|TS|FZ)/i.test(wxRaw));
  const hasOtherWxNoGo =
    wxCheck.status === "NO-GO" &&
    !hasPrecipNoGo &&
    !(tempExceeded && /thermal spec/i.test(wxDetail) && !/(TS|SQ|GR|FC|VA|FZ|PL|SN|RA|DZ|SH)/i.test(wxDetail));
  const hasVisNoGo = visCheck.status === "NO-GO";

  const activeNoGoBuckets = [];
  if (hasEnvelopeExceeded) {
    const envelopeReason =
      exceededList.length > 0
        ? `${exceededList[0].label} (${exceededList[0].valueStr}) exceeds aircraft limit (${exceededList[0].limitStr}).`
        : dangerAdvs.length > 0
        ? ensurePeriod(dangerAdvs[0].text)
        : ensurePeriod(windCheck.detail || "Wind limit exceeded.");
    activeNoGoBuckets.push({
      kind: "envelope",
      title: "ENVELOPE EXCEEDED — NO-GO",
      reason: envelopeReason,
      compactTitle: "Exceeds Limit",
      compactMetric: exceededList[0]?.compactBadMetric || windCheck.value || "Envelope NO-GO",
    });
  }
  if (hasPrecipNoGo) {
    const precipReason = wxRaw
      ? `Active precipitation (${wxRaw}) exceeds ${acName} weather rating (IP: ${ipRating}).`
      : ensurePeriod(cleanedWxDetail || `Active precipitation exceeds ${acName} weather rating (IP: ${ipRating}).`);
    activeNoGoBuckets.push({
      kind: "precip",
      title: "PRECIPITATION NO-GO",
      reason: precipReason,
      compactTitle: "Precipitation NO-GO",
      compactMetric: wxRaw ? `Precip (${wxRaw}) · IP: ${ipRating}` : `Precip · IP: ${ipRating}`,
    });
  }
  if (hasOtherWxNoGo) {
    activeNoGoBuckets.push({
      kind: "weather",
      title: "WEATHER NO-GO",
      reason: ensurePeriod(cleanedWxDetail || "Hazardous present weather detected."),
      compactTitle: "Weather NO-GO",
      compactMetric: wxCheck.value || "Weather NO-GO",
    });
  }
  if (hasVisNoGo) {
    activeNoGoBuckets.push({
      kind: "visibility",
      title: "VISIBILITY NO-GO",
      reason: ensurePeriod(visCheck.detail || "Visibility below 14 CFR 107.51(c) 3 SM VLOS minimum."),
      compactTitle: "Visibility NO-GO",
      compactMetric: visCheck.value ? `Visibility ${visCheck.value}` : "Visibility NO-GO",
    });
  }

  // Determine banner state strictly per Rule 4.1 (every warning explains itself)
  let bannerState = "success";
  let bannerIcon = "✓";
  let bannerTitle = "AIRCRAFT ENVELOPE — ALL CLEAR";
  let bannerSub = "All monitored parameters within safe operating envelope.";
  let compactTitle = "All clear";
  let compactDot = "ok";
  let compactRight = limiting ? limiting.compactMetric : "Nominal";

  if (activeNoGoBuckets.length > 0) {
    bannerState = "danger";
    bannerIcon = "✕";
    bannerTitle = activeNoGoBuckets.length > 1 ? "MULTIPLE HAZARDS — NO-GO" : activeNoGoBuckets[0].title;
    bannerSub = activeNoGoBuckets.map((b) => b.reason).join(" ");
    compactTitle = activeNoGoBuckets.length > 1 ? "Multiple Hazards" : activeNoGoBuckets[0].compactTitle;
    compactDot = "bad";
    compactRight = activeNoGoBuckets[0].compactMetric;
  } else if (spd == null && w120 == null) {
    bannerState = "info";
    bannerIcon = "i";
    bannerTitle = "DATA UNAVAILABLE";
    bannerSub = "Wind check required. Add METAR source or confirm manually before flight.";
    compactTitle = "Data Unavailable";
    compactDot = "info";
    compactRight = "Wind check required";
  } else if (cautionList.length > 0 || windCheck.status === "CAUTION" || fogCaution || cautionAdvs.length > 0 || w120 == null) {
    bannerState = "caution";
    bannerIcon = "!";
    bannerTitle = "MARGIN CAUTION";
    compactTitle = "Caution";
    compactDot = "warn";
    if (cautionList.length > 0) {
      const top = cautionList[0];
      bannerSub = `${top.label} at ${Math.round(top.pct)}% of aircraft limit (${top.valueStr} / ${top.limitStr}). Monitor closely.`;
      compactRight = top.compactMetric;
    } else if (w120 == null) {
      bannerSub = "Wind aloft data unavailable. Confirm upper-level winds manually before flight.";
      compactRight = spd != null ? `Surface wind ${Math.round((spd / maxW) * 100)}% · Aloft N/A` : "Wind aloft unavailable";
    } else if (fogCaution) {
      bannerSub = `Dewpoint spread is ${spreadC}°C (≤ 2°C) — fog / condensation risk. Monitor closely.`;
      compactRight = `Dewpoint spread ${spreadC}°C`;
    } else if (cautionAdvs.length > 0) {
      bannerSub = cautionAdvs[0].text;
      compactRight = "Check aircraft advisories";
    } else {
      bannerSub = `${windCheck.detail || "Wind margin caution"}. Monitor closely.`;
      compactRight = windCheck.value || "Wind caution";
    }
  } else if (shearBannerWarn) {
    bannerState = "caution";
    bannerIcon = "!";
    bannerTitle = "SHEAR WARNING";
    bannerSub = `Wind increases ${shearRatio.toFixed(1)}× from surface (${formatNum(w10)} kt) to ${topAltLabel} (${formatNum(wTop)} kt). Expect significant turbulence.`;
    compactTitle = "Shear Warning";
    compactDot = "warn";
    compactRight = `Shear ${shearRatio.toFixed(1)}× (${formatNum(w10)}→${formatNum(wTop)} kt)`;
  } else if (limiting) {
    bannerSub = `Closest margin: ${limiting.shortName} at ${Math.round(limiting.pct)}% of aircraft limit. No parameters near threshold.`;
    compactRight = limiting.compactMetric;
  }

  const headerBadge = getHeaderBadge({
    exceededList,
    windCheck,
    wxCheck,
    visCheck,
    dangerAdvs,
    cautionList,
    fogCaution,
    shearHigh,
    shearBannerWarn,
    shearModerate,
    spd,
    w120,
    cautionAdvs,
  });

  if (bannerState === "caution") {
    bannerTitle = headerBadge.text;
  }

  if (tagEl) {
    tagEl.className = `tag ${headerBadge.cls}`;
    tagEl.textContent = headerBadge.text;
  }

  if (isCompact) {
    container.innerHTML = `
      <div class="envelope-compact-bar state-${escapeHtml(bannerState)}" id="envelope-compact-expand" role="button" tabindex="0" aria-label="Aircraft Envelope ${escapeHtml(compactTitle)}. ${escapeHtml(compactRight)}. Activate to expand full details.">
        <div class="envelope-compact-left">
          <span class="envelope-compact-dot ${escapeHtml(compactDot)}" aria-hidden="true"></span>
          <span><strong>Aircraft Envelope</strong> — ${escapeHtml(compactTitle)}</span>
        </div>
        <div class="envelope-compact-right">
          <span class="mono">${escapeHtml(compactRight)}</span>
          <span class="envelope-compact-expand-cue">Expand ▾</span>
        </div>
      </div>
    `;
    const expandEl = document.getElementById("envelope-compact-expand");
    if (expandEl) {
      const expand = () => {
        writeCompactPref(false);
        updateModeButtonUi(false);
        renderEnvelopePanel(_lastBrief);
      };
      expandEl.addEventListener("click", expand);
      expandEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          expand();
        }
      });
    }
    return;
  }

  const advHtml =
    dangerAdvs.length || cautionAdvs.length
      ? `<div class="envelope-advisories">${[...dangerAdvs, ...cautionAdvs]
          .map((a) => `<div class="envelope-adv-item ${escapeHtml(a.level)}">${escapeHtml(a.text)}</div>`)
          .join("")}</div>`
      : "";

  const surfaceWindRow =
    spd != null
      ? renderWindGaugeRow({
          label: "Surface Wind (METAR / NWS)",
          valLabel: `${formatNum(spd)} kt`,
          limitNum: formatNum(maxW),
          unit: "kt",
          pct: (spd / maxW) * 100,
          cautionPct: thresholds.wind_caution_threshold_pct,
          noGoPct: thresholds.wind_no_go_threshold_pct,
        })
      : renderNaRow("Surface Wind (METAR / NWS)", "Unavailable — add METAR source or confirm manually", true);

  const gustRow =
    gst != null
      ? renderWindGaugeRow({
          label: "Peak Gust (METAR)",
          valLabel: `${formatNum(gst)} kt`,
          limitNum: formatNum(maxG),
          unit: "kt",
          pct: (gst / maxG) * 100,
          cautionPct: thresholds.wind_caution_threshold_pct,
          noGoPct: thresholds.wind_no_go_threshold_pct,
        })
      : renderNaRow("Peak Gust (METAR)", "Not reported in current METAR", false);

  const forecast400Row =
    w120 != null
      ? renderWindGaugeRow({
          label: `Forecast Wind @ 400 ft AGL (120m${dir120 != null ? `, ${dir120}°` : ""})`,
          valLabel: `${formatNum(w120)} kt`,
          limitNum: formatNum(maxG),
          unit: "kt",
          pct: (w120 / maxG) * 100,
          cautionPct: thresholds.wind_caution_threshold_pct,
          noGoPct: thresholds.wind_no_go_threshold_pct,
        })
      : renderNaRow("Forecast Wind @ 400 ft AGL", "Wind aloft data unavailable — confirm manually before flight", true);

  const tempValLabel = tempC != null ? `${tempC}°C${spreadC != null ? ` (Δ ${spreadC}°C)` : ""}` : "N/A";
  const tempRow =
    tempC != null
      ? renderTempGaugeRow({
          label: "Temperature & Dewpoint",
          valLabel: tempValLabel,
          tempC,
          spreadC,
          minTc,
          maxTc,
          cautionPct: thresholds.temp_caution_threshold_pct,
        })
      : renderNaRow("Temperature & Dewpoint", "N/A — add METAR source or input manually", false);

  let windProfileHtml = "";
  if (aloftOk) {
    const shearBadgeCls = shearHigh ? "tag-danger" : shearModerate ? "tag-caution" : "tag-success";
    const shearBadgeLbl = shearHigh ? "HIGH SHEAR" : shearModerate ? "MODERATE SHEAR" : "NOMINAL SHEAR";
    const shearText =
      w10 != null && wTop != null && shearRatio != null
        ? `Wind increases from <strong>${escapeHtml(formatNum(w10))} kt</strong> at surface (10m) to <strong>${escapeHtml(formatNum(wTop))} kt</strong> at ${escapeHtml(topAltLabel)}. Shear ratio: <strong>${escapeHtml(shearRatio.toFixed(1))}×</strong> (surface to ${escapeHtml(topAltLabel.split(" ")[0])}). ${
            shearHigh
              ? "Expect significant turbulence and rapid wind increase during climb."
              : shearModerate
              ? `${exceededList.length ? "Exceeds aircraft limits at altitude." : "Within aircraft limits."} Expect light turbulence during climb through the boundary layer.`
              : "Smooth climb profile within aircraft limits."
          }`
        : `Shear ratio ${escapeHtml(shearRatio != null ? `${shearRatio.toFixed(1)}×` : "--")}.`;

    windProfileHtml = `
      <div class="envelope-wind-profile">
        <div class="envelope-wind-profile-head">
          <strong>Wind Profile (Open-Meteo)</strong>
          <span class="tag ${shearBadgeCls}">${shearBadgeLbl}</span>
        </div>
        <div class="envelope-wind-profile-body">${shearText}</div>
        <div class="aloft-wind-grid mono">
          <div><span class="muted">10m Sfc:</span> <strong>${aloft.surface_10m_kt ?? "--"} kt</strong></div>
          <div><span class="muted">80m (~260ft):</span> <strong>${aloft.alt_80m_kt ?? "--"} kt</strong></div>
          <div><span class="muted">120m (~400ft):</span> <strong>${aloft.alt_120m_kt ?? "--"} kt</strong></div>
          <div><span class="muted">180m (~590ft):</span> <strong>${aloft.alt_180m_kt ?? "--"} kt</strong></div>
        </div>
      </div>
    `;
  } else {
    windProfileHtml = `
      <div class="envelope-wind-profile is-unavailable">
        <div class="envelope-wind-profile-head">
          <strong>Wind Profile (Open-Meteo)</strong>
          <span class="tag tag-info">UNAVAILABLE</span>
        </div>
        <div class="envelope-wind-profile-body">Wind aloft profile unavailable for this briefing. Confirm upper-level winds manually before flight.</div>
      </div>
    `;
  }

  // Rule 4.6: Single limiting-factor summary sentence at the bottom
  let summarySentence = "None. All monitored parameters within safe envelope.";
  const fogSuffix = fogCaution ? ` Fog risk from ${spreadC}°C dewpoint spread.` : "";
  if (activeNoGoBuckets.length > 0) {
    summarySentence = `${activeNoGoBuckets.map((b) => b.reason).join(" ")}${fogSuffix}`;
  } else if (limiting) {
    const marginBelow = Math.max(0, 100 - Math.round(limiting.pct));
    const shearSuffix = shearHigh
      ? " High shear expected during climb."
      : shearModerate
      ? " Shear is moderate but within safe envelope."
      : "";
    if (limiting.caution) {
      summarySentence = `${limiting.label} at ${limiting.valueStr} — ${Math.round(limiting.pct)}% of limit. Caution advised.${shearSuffix}${fogSuffix}`;
    } else {
      summarySentence = `${limiting.label} at ${limiting.valueStr} — ${marginBelow}% margin below aircraft limit. All other monitored parameters nominal.${shearSuffix}${fogSuffix}`;
    }
  } else if (spd == null && w120 == null) {
    summarySentence = `Wind telemetry unavailable — add a METAR source or verify surface winds on site before launch.${fogSuffix}`;
  } else if (fogCaution) {
    summarySentence = `Fog risk from ${spreadC}°C dewpoint spread.`;
  }

  container.innerHTML = `
    <div class="envelope-banner ${escapeHtml(bannerState)}" role="status" aria-label="${escapeHtml(bannerTitle)}. ${escapeHtml(bannerSub)}">
      <span class="envelope-banner-icon" aria-hidden="true">${escapeHtml(bannerIcon)}</span>
      <div class="envelope-banner-text">
        <div class="envelope-banner-title">${escapeHtml(bannerTitle)}</div>
        <div class="envelope-banner-sub">${escapeHtml(bannerSub)}</div>
      </div>
    </div>

    <div class="envelope-aircraft-row">
      <div>
        <div class="envelope-aircraft-name">${escapeHtml(acName)}</div>
        <div class="envelope-aircraft-meta mono">Wind limit ${formatNum(maxW)} kt · Gust limit ${formatNum(maxG)} kt · Temp ${minTc}..${maxTc}°C · IP: ${escapeHtml(ipRating)}</div>
      </div>
      ${flightBadges ? `<div class="inline-row">${flightBadges}</div>` : ""}
    </div>

    ${advHtml}

    <div class="envelope-gauges">
      ${surfaceWindRow}
      ${forecast400Row}
      ${gustRow}
      ${tempRow}
    </div>

    ${windProfileHtml}

    <div class="envelope-summary">
      <strong>Limiting factor:</strong> ${escapeHtml(summarySentence)}
    </div>
  `;
}
