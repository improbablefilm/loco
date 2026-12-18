/** Main coordinator for UAS Live Ops Control Online (L.O.C.O.) */

import {
  createSite,
  deleteAircraft,
  deleteSite,
  fetchAircraft,
  fetchBrief,
  fetchRecentQueries,
  fetchSites,
  parseManualWeather,
  saveAircraft,
} from "./api.js?v=91";
import { getLaancSummary, renderAirspaceAndSolar } from "./airspace_view.js?v=91";
import { renderChecklistPanel } from "./checklist_view.js?v=91";
import { renderEnvelopePanel } from "./envelope_view.js?v=91";
import { getInsuranceSummary, renderInsurancePanel } from "./insurance_view.js?v=91";
import { initLaunchMap, setLaunchMapLoading, syncLaunchMapToBrief } from "./launch_map.js?v=91";
import { renderTacticalMap } from "./map_view.js?v=91";
import { getNightOpsSummary, renderNightOpsPanel, syncNightOpsFromOverride } from "./night_ops_view.js?v=91";
import {
  getRecentMissionCount30d,
  refreshMissionList,
  renderMissionLogPanel,
  renderPrintableBrief,
  syncPendingMissions,
} from "./mission_log.js?v=91";
import { renderNwsPanel } from "./nws_view.js?v=91";
import { renderRadarPanel } from "./radar_view.js?v=91";
import { getBrowserTimezone, getDefaultFallbackCoords, isNationwideScope } from "./scope.js?v=91";
import { renderTfrPanel } from "./tfr_view.js?v=91";
import { updateTrafficLocation } from "./traffic_view.js?v=91";
import { bindVoiceBriefButton } from "./voice_brief.js?v=91";
import { escapeHtml, renderWeatherPanel, statusTagClass } from "./weather_view.js?v=91";
import { renderWindyPanel } from "./windy_view.js?v=91";

const BRIEF_CACHE_KEY = "uas_brief_cache_v1";

const state = {
  query: "",
  aircraftId: null,
  sites: [],
  aircraftList: [],
  recent: [],
  brief: null,
  isLoading: false,
  overrides: {
    night_ops_107_29: false,
    stadium_99_7_verified: false,
    aloft_laanc_status: "unverified",
    aloft_laanc_ceiling_ft: null,
    aloft_auth_id: null,
    laanc_provider_id: "aloft",
    laanc_auth_type: "NRT",
    laanc_grid_reference: null,
    laanc_waiver_shared: false,
    laanc_sgi_number: null,
    laanc_filed_by: null,
  },
  autoRefreshTimer: null,
};

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2600);
}

function updateClocks() {
  const now = new Date();
  const fallbackTz = getBrowserTimezone();
  const tz = state.brief?.solar?.timezone || fallbackTz;
  document.getElementById("clock-utc").textContent = now.toISOString().slice(11, 19) + "Z";
  document.getElementById("clock-et").textContent = now.toLocaleTimeString("en-US", {
    timeZone: tz,
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  });
}

function setLoading(isLoading, label = "") {
  const loading = Boolean(isLoading);
  state.isLoading = loading;

  const btn = document.getElementById("btn-run-brief");
  const ref = document.getElementById("btn-refresh-live");
  const gpsBtn = document.getElementById("btn-use-gps");
  const sitesSel = document.getElementById("sites-select");
  const recentSel = document.getElementById("recent-select");

  if (btn) {
    btn.disabled = loading;
    btn.classList.toggle("is-loading", loading);
    btn.innerHTML = loading
      ? '<span class="loco-spinner loco-spinner-sm" aria-hidden="true"></span> Loading L.O.C.O.…'
      : "Run L.O.C.O.";
  }
  if (ref) ref.disabled = loading || !state.query;
  if (gpsBtn) gpsBtn.disabled = loading;
  if (sitesSel) sitesSel.disabled = loading;
  if (recentSel) recentSel.disabled = loading;

  const target = (label || state.query || "").trim();
  setLaunchMapLoading(loading, target);

  const bar = document.getElementById("loco-loading-bar");
  const barText = document.getElementById("loco-loading-text");
  if (bar) bar.classList.toggle("hidden", !loading);
  if (barText && loading) {
    barText.textContent = target
      ? `Loading L.O.C.O. telemetry (${target}) — METAR · TAF · NWS · TFR · Airspace…`
      : "Loading L.O.C.O. telemetry — METAR · TAF · NWS · TFR · Airspace…";
  }

  const badge = document.getElementById("verdict-badge");
  const limEl = document.getElementById("verdict-limiting");
  if (loading) {
    if (badge) badge.textContent = "LOADING…";
    if (limEl) limEl.textContent = "Fetching 6 live FAA / NOAA / NWS / Open-Meteo feeds…";
  } else if (!state.brief && badge && badge.textContent === "LOADING…") {
    badge.textContent = "STANDBY";
  }
}

function renderSitesDropdown() {
  const sel = document.getElementById("sites-select");
  sel.innerHTML = `<option value="">-- Select Saved Location --</option>` +
    state.sites
      .map(
        (s) =>
          `<option value="${escapeHtml(`${s.lat}, ${s.lon}`)}">${escapeHtml(s.name)}</option>`
      )
      .join("");
}

const AIRCRAFT_CATEGORY_LABELS = {
  sub_250g: "Sub-250g / Cat 1 OOP",
  prosumer: "Prosumer / Commercial Content",
  enterprise: "Enterprise / Inspection",
  enterprise_thermal: "Thermal / Public Safety & Blue UAS",
  enterprise_heavy: "Heavy Lift / Mapping & RTK",
  vtol_fixed_wing: "VTOL / Fixed-Wing",
};

const AIRCRAFT_CATEGORY_ORDER = [
  "sub_250g",
  "prosumer",
  "enterprise",
  "enterprise_thermal",
  "enterprise_heavy",
  "vtol_fixed_wing",
];

function formatAircraftOption(a) {
  const tags = [];
  if (a.weight_g) tags.push(`${a.weight_g}g`);
  tags.push(`${a.max_wind_kt}/${a.max_gust_kt} kt`);
  if (a.max_flight_time_min) tags.push(`${a.max_flight_time_min}m`);
  if (a.ip_rating && a.ip_rating.toLowerCase() !== "none") tags.push(a.ip_rating);
  if (a.cat1_eligible) tags.push("CAT 1");
  if (a.blue_uas) tags.push("BLUE UAS");
  if (a.vtol) tags.push("VTOL");
  if (a.remote_id_builtin === false) tags.push("EXT RID");
  return `<option value="${a.id}" ${a.id === state.aircraftId ? "selected" : ""}>${escapeHtml(a.name)} (${escapeHtml(tags.join(" · "))})</option>`;
}

function renderAircraftDropdown() {
  const sel = document.getElementById("aircraft-select");
  const groups = {};
  state.aircraftList.forEach((a) => {
    const cat = AIRCRAFT_CATEGORY_LABELS[a.category] ? a.category : "prosumer";
    if (!groups[cat]) groups[cat] = [];
    groups[cat].push(a);
  });
  sel.innerHTML = AIRCRAFT_CATEGORY_ORDER.filter((cat) => groups[cat]?.length)
    .map(
      (cat) =>
        `<optgroup label="${escapeHtml(AIRCRAFT_CATEGORY_LABELS[cat])}">${groups[cat].map(formatAircraftOption).join("")}</optgroup>`
    )
    .join("");
}

function renderRecentDropdown() {
  const sel = document.getElementById("recent-select");
  if (!sel) return;
  sel.innerHTML = `<option value="">-- Recent Locations --</option>` +
    (state.recent || [])
      .slice(0, 10)
      .map(
        (r) =>
          `<option value="${escapeHtml(r.query_text)}">${escapeHtml(r.label)} (${escapeHtml(r.primary_icao || "PIN")})</option>`
      )
      .join("");
}

function renderAgentStrip(agentStatus) {
  const el = document.getElementById("agent-health-strip");
  const names = { metar: "METAR", taf: "TAF", nws: "NWS WX", aloft: "ALOFT", tfr: "FAA TFR", airspace: "UASFM" };
  el.innerHTML = Object.entries(names)
    .map(([k, label]) => {
      const info = (agentStatus && agentStatus[k]) || { status: "error" };
      const cls = info.status === "ok" ? "ok" : info.status === "degraded" ? "degraded" : "error";
      const cacheTag = info.cached ? "CACHED" : `${info.latency_ms ?? 0}ms`;
      const title = info.error ? `${label}: ${info.error}` : `${label}: ${info.status} (${cacheTag})`;
      return `<span class="agent-pill ${cls}" title="${escapeHtml(title)}">${escapeHtml(label)} · ${escapeHtml(cacheTag)}</span>`;
    })
    .join("");
}

function renderDecisionAndKpis(brief) {
  const dec = brief.decision;
  const tfr = brief.tfr || {};

  // Verdict banner
  const banner = document.getElementById("verdict-banner");
  const v = dec.verdict;
  const riskLvl = dec.risk_level || v;
  const riskScore = dec.risk_score ?? 0;
  banner.className = `verdict-banner ${v === "GO" ? "verdict-go" : v === "CAUTION" ? "verdict-caution" : "verdict-nogo"}`;
  document.getElementById("verdict-badge").textContent = riskLvl === v ? v : `${v} · ${riskLvl}`;
  const riskEl = document.getElementById("verdict-risk-score");
  if (riskEl) riskEl.textContent = `RISK: ${riskScore} / 100`;
  document.getElementById("verdict-max-alt").textContent = `MAX LEGAL ALT: ${dec.effective_max_alt_ft} FT AGL`;

  const limEl = document.getElementById("verdict-limiting");
  if (limEl) {
    const lf = dec.limiting_factor;
    limEl.innerHTML = lf
      ? `<strong>Limiting Factor:</strong> ${escapeHtml(lf.label)} (${escapeHtml(lf.status)}) — ${escapeHtml(lf.detail)}`
      : "";
  }

  const expEl = document.getElementById("verdict-explainer");
  if (expEl) {
    if (dec.situation_explainer) {
      const parts = Array.isArray(dec.situation_explainer_parts) && dec.situation_explainer_parts.length
        ? dec.situation_explainer_parts
        : [dec.situation_explainer];
      const lead = parts[0] || "";
      const body = parts.slice(1).join(" ").trim();
      expEl.innerHTML = `
        <div class="verdict-explainer-head">
          <span class="verdict-explainer-eyebrow">Situation Brief</span>
          <span class="verdict-explainer-meta mono">14 CFR 107 · LIVE EXPLAINER</span>
        </div>
        <p class="verdict-explainer-lead">${escapeHtml(lead)}</p>
        ${body ? `<p class="verdict-explainer-body">${escapeHtml(body)}</p>` : ""}
      `;
    } else {
      expEl.innerHTML = "";
    }
  }

  document.getElementById("verdict-reasons").innerHTML = (dec.summary_reasons || [])
    .map((r) => `<li>${escapeHtml(r)}</li>`)
    .join("");

  document.getElementById("rule-chips").innerHTML = (dec.checks || [])
    .map(
      (c) =>
        `<div class="rule-chip" title="${escapeHtml(c.detail)}">
          <span>${escapeHtml(c.label)}</span>
          <span class="tag ${statusTagClass(c.status)}">${escapeHtml(c.status)}</span>
        </div>`
    )
    .join("");

  // KPI cards
  const kpiClass = (s) => (s === "GO" ? "go" : s === "CAUTION" ? "caution" : "danger");
  const byId = Object.fromEntries((dec.checks || []).map((c) => [c.id, c]));

  const visCheck = byId.visibility || { status: "CAUTION", value: "--", detail: "" };
  const visEl = document.getElementById("kpi-vis");
  visEl.className = `callout ${kpiClass(visCheck.status)}`;
  visEl.querySelector(".callout-value").textContent = visCheck.value;
  visEl.querySelector(".callout-detail").textContent = `Min: 3 SM | ${visCheck.status}`;

  const windCheck = byId.wind || { status: "CAUTION", value: "--", detail: "" };
  const windEl = document.getElementById("kpi-wind");
  windEl.className = `callout ${kpiClass(windCheck.status)}`;
  let windKt = windCheck.wind_kt;
  let gustKt = windCheck.gust_kt;
  if (windKt == null && gustKt == null && typeof windCheck.value === "string") {
    const legacyMatch = windCheck.value.match(/^(\d+(?:\.\d+)?)G(\d+(?:\.\d+)?)\s*KT/i);
    if (legacyMatch) {
      windKt = Number(legacyMatch[1]);
      gustKt = Number(legacyMatch[2]);
    } else if (/^calm$/i.test(windCheck.value.trim())) {
      windKt = 0;
    } else {
      const splitMatch = windCheck.value.match(/^(\d+(?:\.\d+)?)\s*KT(?:\s*·\s*Gust\s*(\d+(?:\.\d+)?)\s*KT)?/i);
      if (splitMatch) {
        windKt = Number(splitMatch[1]);
        if (splitMatch[2] != null) gustKt = Number(splitMatch[2]);
      }
    }
  }
  const windDisplay = windKt === 0 ? "Calm" : windKt != null ? `${windKt} KT` : "N/A";
  const gustDisplay =
    gustKt != null ? `${gustKt} KT` : `<span class="wind-none">None</span>`;
  windEl.querySelector(".callout-value").innerHTML = `
    <div class="callout-wind-split">
      <div class="wind-metric">
        <span class="wind-sublabel">WIND</span>
        <span>${windDisplay}</span>
      </div>
      <div class="wind-divider" aria-hidden="true"></div>
      <div class="wind-metric">
        <span class="wind-sublabel">GUSTS</span>
        <span>${gustDisplay}</span>
      </div>
    </div>
  `;
  windEl.querySelector(".callout-detail").textContent =
    `Limits: ${brief.aircraft.max_wind_kt} kt wind · ${brief.aircraft.max_gust_kt} kt gust | ${windCheck.status}`;

  const ceilCheck = byId.clouds || { status: "GO", value: "--", detail: "" };
  const ceilEl = document.getElementById("kpi-ceiling");
  ceilEl.className = `callout ${kpiClass(ceilCheck.status)}`;
  ceilEl.querySelector(".callout-value").textContent = `${dec.effective_max_alt_ft} FT AGL`;
  ceilEl.querySelector(".callout-detail").textContent = `Cloud ceiling: ${ceilCheck.value}`;

  const tfrCheck = byId.tfr || { status: "GO", value: "CLEAR", detail: "" };
  const tfrEl = document.getElementById("kpi-tfr");
  tfrEl.className = `callout ${kpiClass(tfrCheck.status)}`;
  tfrEl.querySelector(".callout-value").textContent = tfrCheck.value;
  tfrEl.querySelector(".callout-detail").textContent = tfr.outside_faa_jurisdiction
    ? "Outside US FAA TFR coverage — check local CAA NOTAMs"
    : tfr.nearest_tfr_nm != null
    ? `Nearest TFR: ${tfr.nearest_tfr_nm} NM`
    : "No TFR polygons nearby";
}

function updateNetPill() {
  const pill = document.getElementById("net-status-pill");
  if (!pill) return;
  const online = navigator.onLine !== false;
  pill.textContent = online ? "ONLINE" : "OFFLINE";
  pill.className = `tag ${online ? "tag-success" : "tag-caution"}`;
}

function saveBriefCache(queryKey, brief) {
  try {
    const raw = localStorage.getItem(BRIEF_CACHE_KEY);
    const cache = raw ? JSON.parse(raw) : {};
    cache[queryKey.toUpperCase()] = { savedAt: Date.now(), brief };
    localStorage.setItem(BRIEF_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota errors
  }
}

function loadBriefCache(queryKey) {
  try {
    if (!queryKey) return null;
    const raw = localStorage.getItem(BRIEF_CACHE_KEY);
    if (!raw) return null;
    const cache = JSON.parse(raw);
    return cache[queryKey.toUpperCase()] || null;
  } catch {
    return null;
  }
}

function renderStandbyState() {
  state.brief = null;
  const locInput = document.getElementById("location-input");
  if (locInput) locInput.value = "";
  document.getElementById("meta-label").textContent = "Awaiting location input";
  document.getElementById("meta-coords").textContent = "--";
  document.getElementById("meta-dms").textContent = "--";
  document.getElementById("meta-generated").textContent = "--";
  document.getElementById("agent-health-strip").innerHTML = "";

  const banner = document.getElementById("verdict-banner");
  if (banner) banner.className = "verdict-banner verdict-standby";
  document.getElementById("verdict-badge").textContent = "STANDBY";
  const riskEl = document.getElementById("verdict-risk-score");
  if (riskEl) riskEl.textContent = "RISK: -- / 100";
  document.getElementById("verdict-max-alt").textContent = "MAX LEGAL ALT: -- FT AGL";

  const limEl = document.getElementById("verdict-limiting");
  if (limEl) {
    limEl.innerHTML = "<strong>Mission Input Required:</strong> Enter target coordinates, DMS, Google Maps URL, or ICAO code above, tap <strong>GPS</strong>, or choose a Saved Location.";
  }

  const exampleReason =
    "Coordinates / ICAO (e.g. 39.8561, -104.6737, Google Maps URL, or KDEN / KLAX / KJFK) trigger live 6-feed telemetry.";

  document.getElementById("verdict-reasons").innerHTML = [
    exampleReason,
    "Device GPS button acquires your current field coordinates with one tap.",
    "Saved Locations & Recent Locations dropdowns launch previously flown locations immediately.",
  ]
    .map((line) => `<li>${escapeHtml(line)}</li>`)
    .join("");

  const expEl = document.getElementById("verdict-explainer");
  if (expEl) {
    expEl.innerHTML = `
      <div class="verdict-explainer-head">
        <span class="verdict-explainer-eyebrow">Situation Brief</span>
        <span class="verdict-explainer-meta mono">14 CFR 107 · STANDBY</span>
      </div>
      <p class="verdict-explainer-lead">L.O.C.O. is standing by with no preloaded launch location.</p>
      <p class="verdict-explainer-body">Live METAR/TAF weather, boundary-layer winds aloft, FAA TFRs, airspace/LAANC grids, solar twilight, and nearby ADS-B traffic load on demand once you specify an operating area. Checklists, Night Ops, Insurance, and Mission Log history remain available below.</p>
    `;
  }

  document.getElementById("rule-chips").innerHTML = "";
  document.getElementById("kpi-grid")?.classList.add("hidden");
  document.getElementById("ops-bands")?.classList.add("hidden");

  ["btn-refresh-live", "btn-save-site", "btn-print-brief-top", "btn-voice-brief"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.disabled = true;
  });
}

function renderBrief(brief, { fromOfflineCache = false, savedAt = null } = {}) {
  state.brief = brief;
  document.getElementById("kpi-grid")?.classList.remove("hidden");
  document.getElementById("ops-bands")?.classList.remove("hidden");
  ["btn-refresh-live", "btn-save-site", "btn-print-brief-top"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.disabled = false;
  });
  const voiceBtn = document.getElementById("btn-voice-brief");
  if (voiceBtn && "speechSynthesis" in window) {
    voiceBtn.disabled = false;
  }

  const loc = brief.location || {};
  document.getElementById("meta-label").textContent = loc.label || state.query;
  document.getElementById("meta-coords").textContent = (loc.formatted && loc.formatted.decimal) || "--";
  document.getElementById("meta-dms").textContent = (loc.formatted && loc.formatted.dms) || "--";
  document.getElementById("meta-generated").textContent = brief.generated_at || "--";

  const cacheBanner = document.getElementById("offline-cache-banner");
  if (cacheBanner) {
    if (fromOfflineCache && savedAt) {
      const mins = Math.max(1, Math.round((Date.now() - savedAt) / 60000));
      cacheBanner.innerHTML = `<strong>OFFLINE / CACHED TELEMETRY:</strong> Displaying last saved brief (${mins} min ago). Checklists and local mission queueing remain active.`;
      cacheBanner.classList.remove("hidden");
    } else {
      cacheBanner.classList.add("hidden");
    }
  }

  renderAgentStrip(brief.agent_status);
  renderDecisionAndKpis(brief);
  renderAirspaceAndSolar(brief.airspace, brief.solar, state.overrides, handleOverrideChange, showToast);
  renderEnvelopePanel(brief);
  renderWeatherPanel(brief);
  renderNwsPanel(brief.nws, brief.winds_aloft, brief.solar?.timezone);
  renderTfrPanel(brief.tfr, state.overrides, handleOverrideChange);
  renderTacticalMap(brief, (coordStr) => {
    document.getElementById("location-input").value = coordStr;
    state.query = coordStr;
    resetPerSiteOverrides();
    loadBrief({ refresh: false });
  });
  if (loc.lat != null && loc.lon != null) {
    renderWindyPanel(loc.lat, loc.lon, loc.label);
    updateTrafficLocation(loc.lat, loc.lon, loc.label);
  }
  renderRadarPanel(brief);
  syncLaunchMapToBrief(brief);
  const syncChecklistOnly = () =>
    renderChecklistPanel(
      () => renderMissionLogPanel({ getBrief: () => state.brief, onToast: showToast, onChecklistSync: syncChecklistOnly }),
      state.brief
    );
  const syncMissionLogOnly = () =>
    renderMissionLogPanel({ getBrief: () => state.brief, onToast: showToast, onChecklistSync: syncChecklistOnly });
  renderInsurancePanel({
    brief: state.brief,
    recentFlights30d: getRecentMissionCount30d(),
    onChange: () => {
      syncChecklistOnly();
      syncMissionLogOnly();
    },
    onToast: showToast,
  });
  renderNightOpsPanel({
    brief: state.brief,
    onComplianceChange: handleNightComplianceChange,
    onChange: syncMissionLogOnly,
  });
  syncChecklistOnly();
  syncMissionLogOnly();
  updateClocks();
}

async function loadBrief({ refresh = false, scrollToDashboard = false } = {}) {
  if (state.isLoading || !state.query || !state.query.trim()) {
    return;
  }
  const ins = getInsuranceSummary();
  if (ins.required && ins.is_expired) {
    const errBanner = document.getElementById("error-banner");
    const msg = "Insurance policy expired — update expiry date/status or set Insurance to Not Required before running a brief.";
    if (errBanner) {
      errBanner.textContent = msg;
      errBanner.classList.remove("hidden");
    }
    showToast("Blocked: Liability Insurance Expired");
    document.getElementById("panel-insurance")?.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const errBanner = document.getElementById("error-banner");
  errBanner.classList.add("hidden");
  setLoading(true, state.query);
  try {
    const data = await fetchBrief({
      query: state.query,
      aircraftId: state.aircraftId,
      refresh,
      overrides: state.overrides,
    });
    saveBriefCache(state.query, data);
    renderBrief(data);
    if (scrollToDashboard) {
      document.getElementById("decision-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
      showToast("L.O.C.O. brief loaded");
    }
    fetchRecentQueries()
      .then((r) => {
        state.recent = r.recent || [];
        renderRecentDropdown();
      })
      .catch(() => {});
  } catch (err) {
    const cached = loadBriefCache(state.query);
    if (cached && cached.brief) {
      renderBrief(cached.brief, { fromOfflineCache: true, savedAt: cached.savedAt });
      showToast("Offline or server unreachable — restored cached brief");
    } else {
      errBanner.textContent = `Error running brief: ${err.message}`;
      errBanner.classList.remove("hidden");
    }
  } finally {
    setLoading(false);
  }
}

function handleNightComplianceChange(compliant) {
  if (Boolean(state.overrides.night_ops_107_29) === Boolean(compliant)) {
    return;
  }
  state.overrides = { ...state.overrides, night_ops_107_29: Boolean(compliant) };
  if (state.query) loadBrief({ refresh: false });
}

function handleOverrideChange(patch) {
  if (Object.prototype.hasOwnProperty.call(patch, "night_ops_107_29")) {
    syncNightOpsFromOverride(Boolean(patch.night_ops_107_29));
  }
  state.overrides = { ...state.overrides, ...patch };
  if (state.query) loadBrief({ refresh: false });
}

function renderSitesModalList() {
  const box = document.getElementById("sites-list-container");
  if (!box) return;
  box.innerHTML = state.sites.length
    ? `<div class="table-scroll"><table>
        <thead><tr><th>Name</th><th>Coords</th><th>ICAO</th><th></th></tr></thead>
        <tbody>
          ${state.sites
            .map(
              (s) => `
              <tr>
                <td><strong>${escapeHtml(s.name)}</strong><div class="muted">${escapeHtml(s.notes || "")}</div></td>
                <td class="mono">${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}</td>
                <td class="mono">${escapeHtml(s.default_icao || "--")}</td>
                <td><button type="button" class="btn btn-secondary btn-sm" data-del-site="${s.id}">Delete</button></td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table></div>`
    : `<p class="muted">No saved locations yet. Run L.O.C.O. and click Save Location to store coordinates here.</p>`;

  box.querySelectorAll("[data-del-site]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        const res = await deleteSite(btn.getAttribute("data-del-site"));
        state.sites = res.sites || [];
        renderSitesDropdown();
        renderSitesModalList();
        showToast("Location deleted");
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

function renderAircraftModalList() {
  const box = document.getElementById("aircraft-list-container");
  box.innerHTML = `
    <div class="table-scroll"><table>
      <thead><tr><th>Model &amp; Compliance</th><th>Weight / Flight</th><th>Wind / Speed</th><th>Temp / IP</th><th></th></tr></thead>
      <tbody>
        ${state.aircraftList
          .map(
            (a) => `
            <tr>
              <td>
                <strong>${escapeHtml(a.name)}</strong>
                ${a.is_default ? '<span class="tag tag-info">DEFAULT</span>' : ""}
                ${a.cat1_eligible ? '<span class="tag tag-success">CAT 1 OOP</span>' : ""}
                ${a.blue_uas ? '<span class="tag tag-info">BLUE UAS</span>' : ""}
                ${a.vtol ? '<span class="tag tag-caution">VTOL</span>' : ""}
                ${a.remote_id_builtin === false ? '<span class="tag tag-caution">EXT RID</span>' : ""}
                <div class="muted">${escapeHtml(AIRCRAFT_CATEGORY_LABELS[a.category] || a.category || "Prosumer")}${a.risk_notes || a.notes ? ` · ${escapeHtml(a.risk_notes || a.notes)}` : ""}</div>
              </td>
              <td class="mono">${a.weight_g ? `${a.weight_g} g` : "--"}<div class="muted">${a.max_flight_time_min ? `${a.max_flight_time_min} min` : "--"}</div></td>
              <td class="mono">${a.max_wind_kt}/${a.max_gust_kt} kt<div class="muted">${a.max_speed_mps ? `${a.max_speed_mps} m/s` : "--"}</div></td>
              <td class="mono">${a.min_temp_c ?? 0}..${a.max_temp_c ?? 40}°C<div class="muted">${escapeHtml(a.ip_rating || "No IP")}</div></td>
              <td>${
                state.aircraftList.length > 1
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-del-ac="${a.id}">Delete</button>`
                  : ""
              }</td>
            </tr>`
          )
          .join("")}
      </tbody>
    </table></div>
  `;

  box.querySelectorAll("[data-del-ac]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        const res = await deleteAircraft(btn.getAttribute("data-del-ac"));
        state.aircraftList = res.aircraft || [];
        if (!state.aircraftList.some((a) => a.id === state.aircraftId)) {
          state.aircraftId = state.aircraftList[0]?.id || null;
        }
        renderAircraftDropdown();
        renderAircraftModalList();
        if (state.query) loadBrief({ refresh: false });
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

function setupModals() {
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById(btn.getAttribute("data-close-modal")).classList.add("hidden");
    });
  });

  document.getElementById("btn-manual-modal").addEventListener("click", () => {
    const primaryRaw = state.brief?.metar?.primary?.raw || "";
    const tafRaw = state.brief?.taf?.taf?.raw || "";
    const mInput = document.getElementById("manual-metar-input");
    const tInput = document.getElementById("manual-taf-input");
    if (!mInput.value && primaryRaw) mInput.value = primaryRaw;
    if (!tInput.value && tafRaw) tInput.value = tafRaw;
    document.getElementById("manual-modal").classList.remove("hidden");
  });

  document.getElementById("btn-run-manual").addEventListener("click", async () => {
    const rawMetar = document.getElementById("manual-metar-input").value.trim();
    const rawTaf = document.getElementById("manual-taf-input").value.trim();
    const outEl = document.getElementById("manual-result");
    const fallbackLoc = getDefaultFallbackCoords();
    try {
      const res = await parseManualWeather({
        rawMetar,
        rawTaf,
        aircraftId: state.aircraftId,
        lat: state.brief?.location?.lat ?? fallbackLoc.lat,
        lon: state.brief?.location?.lon ?? fallbackLoc.lon,
        overrides: state.overrides,
        nws: state.brief?.nws || null,
        tfr: state.brief?.tfr || null,
        airspace: state.brief?.airspace || null,
      });
      const d = res.decision;
      outEl.innerHTML = `
        <div class="verdict-banner ${d.verdict === "GO" ? "verdict-go" : d.verdict === "CAUTION" ? "verdict-caution" : "verdict-nogo"}">
          <div>
            <div class="verdict-title-row">
              <span class="verdict-pill">${escapeHtml(d.verdict)}</span>
              <span class="verdict-alt mono">MAX ALT: ${d.effective_max_alt_ft} FT AGL</span>
            </div>
            ${d.situation_explainer ? `<p class="verdict-explainer-inline">${escapeHtml(d.situation_explainer)}</p>` : ""}
            <ul class="verdict-reasons">${d.summary_reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
          </div>
        </div>
      `;
    } catch (err) {
      outEl.innerHTML = `<div class="alert-banner">${escapeHtml(err.message)}</div>`;
    }
  });

  document.getElementById("btn-aircraft-modal").addEventListener("click", () => {
    renderAircraftModalList();
    document.getElementById("aircraft-modal").classList.remove("hidden");
  });

  document.getElementById("btn-sites-modal")?.addEventListener("click", () => {
    renderSitesModalList();
    document.getElementById("sites-modal").classList.remove("hidden");
  });

  document.getElementById("btn-save-aircraft").addEventListener("click", async () => {
    const name = document.getElementById("ac-name").value.trim();
    const category = document.getElementById("ac-category")?.value || "prosumer";
    const manufacturer = document.getElementById("ac-manufacturer")?.value.trim() || "";
    const weightG = Number(document.getElementById("ac-weight")?.value || 0);
    const maxWind = Number(document.getElementById("ac-wind").value);
    const maxGust = Number(document.getElementById("ac-gust").value);
    const maxSpeedMps = Number(document.getElementById("ac-speed")?.value || 0);
    const flightTimeMin = Number(document.getElementById("ac-flight-time")?.value || 0);
    const notes = document.getElementById("ac-notes").value.trim();
    const minTemp = Number(document.getElementById("ac-min-temp")?.value ?? 0);
    const maxTemp = Number(document.getElementById("ac-max-temp")?.value ?? 40);
    const ipRating = document.getElementById("ac-ip")?.value.trim() || "";
    const maxCeil = Number(document.getElementById("ac-ceil")?.value ?? 16400);
    const cat1Eligible = Boolean(document.getElementById("ac-cat1")?.checked);
    const ridBuiltin = document.getElementById("ac-rid") ? Boolean(document.getElementById("ac-rid").checked) : true;
    const blueUas = Boolean(document.getElementById("ac-blue-uas")?.checked);
    const vtol = Boolean(document.getElementById("ac-vtol")?.checked);
    try {
      const res = await saveAircraft({
        name,
        category,
        manufacturer,
        weight_g: weightG,
        max_wind_kt: maxWind,
        max_gust_kt: maxGust,
        max_speed_mps: maxSpeedMps,
        max_flight_time_min: flightTimeMin,
        notes,
        risk_notes: notes,
        min_temp_c: minTemp,
        max_temp_c: maxTemp,
        ip_rating: ipRating,
        max_ceiling_ft: maxCeil,
        cat1_eligible: cat1Eligible,
        remote_id_builtin: ridBuiltin,
        blue_uas: blueUas,
        vtol,
      });
      state.aircraftList = res.list || [];
      state.aircraftId = res.aircraft.id;
      renderAircraftDropdown();
      renderAircraftModalList();
      document.getElementById("ac-name").value = "";
      document.getElementById("ac-notes").value = "";
      const cat1Chk = document.getElementById("ac-cat1");
      if (cat1Chk) cat1Chk.checked = false;
      showToast(`Saved aircraft profile: ${res.aircraft.name}`);
      if (state.query) loadBrief({ refresh: false });
    } catch (err) {
      showToast(err.message);
    }
  });
}

function resetPerSiteOverrides() {
  state.overrides = {
    ...state.overrides,
    aloft_laanc_status: "unverified",
    aloft_laanc_ceiling_ft: null,
    aloft_auth_id: null,
    laanc_auth_type: "NRT",
    laanc_grid_reference: null,
    laanc_sgi_number: null,
  };
}

async function init() {
  const savedLaanc = getLaancSummary();
  state.overrides.laanc_provider_id = savedLaanc.provider_id || "aloft";
  state.overrides.laanc_waiver_shared = Boolean(savedLaanc.waiver_shared);
  state.overrides.laanc_filed_by = savedLaanc.filed_by || null;
  state.overrides.night_ops_107_29 = getNightOpsSummary().compliant;
  if (document.querySelector('meta[name="loco-auth"]')?.content === "1") {
    document.getElementById("btn-sign-out")?.classList.remove("hidden");
  }
  if (isNationwideScope()) {
    document.querySelectorAll('[data-local-only="1"]').forEach((el) => el.remove());
    const locInput = document.getElementById("location-input");
    if (locInput) {
      locInput.placeholder = "Paste US coords (39.8561, -104.6737), DMS, Google Maps URL, or ICAO (KDEN, KLAX, KJFK)";
    }
    const clockLocal = document.getElementById("clock-et");
    if (clockLocal) clockLocal.textContent = "--:--:-- LOCAL";
    const manualMetar = document.getElementById("manual-metar-input");
    if (manualMetar) {
      manualMetar.placeholder = "METAR KDEN 022053Z 18008KT 10SM FEW080 18/02 A3005";
    }
    const manualTaf = document.getElementById("manual-taf-input");
    if (manualTaf) {
      manualTaf.placeholder = "TAF KDEN 021730Z 0218/0324 19009KT P6SM SCT090 FM030100 26006KT P6SM FEW100";
    }
    const qsCoords = document.getElementById("qs-coords-example");
    if (qsCoords) {
      qsCoords.innerHTML =
        'Search a city or ZIP, drop a pin on the map, tap <strong>GPS</strong>, or enter US coords / ICAO below (e.g. <code>KDEN</code>, <code>KLAX</code>, <code>KJFK</code>).';
    }
  }
  updateClocks();
  setInterval(updateClocks, 1000);
  updateNetPill();
  initLaunchMap({
    onSelectCoords: (lat, lon) => {
      const input = document.getElementById("location-input");
      if (input) input.value = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    },
    onRunBrief: (lat, lon) => {
      const coordStr = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
      const input = document.getElementById("location-input");
      if (input) input.value = coordStr;
      state.query = coordStr;
      resetPerSiteOverrides();
      loadBrief({ refresh: false, scrollToDashboard: true });
    },
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => {});
  }

  window.addEventListener("online", async () => {
    updateNetPill();
    await syncPendingMissions(showToast);
    await refreshMissionList();
    if (state.brief?.location) {
      renderWindyPanel(state.brief.location.lat, state.brief.location.lon, state.brief.location.label);
      renderRadarPanel(state.brief);
    }
    renderMissionLogPanel({ getBrief: () => state.brief, onToast: showToast });
  });

  window.addEventListener("offline", () => {
    updateNetPill();
    if (state.brief?.location) {
      renderWindyPanel(state.brief.location.lat, state.brief.location.lon, state.brief.location.label);
      renderRadarPanel(state.brief);
    }
  });

  renderChecklistPanel(() => {
    renderMissionLogPanel({ getBrief: () => state.brief, onToast: showToast });
  });

  try {
    const [sitesData, acData, recentData] = await Promise.all([fetchSites(), fetchAircraft(), fetchRecentQueries()]);
    state.sites = sitesData.sites || [];
    state.aircraftList = acData.aircraft || [];
    state.recent = recentData.recent || [];
  } catch {
    state.sites = [];
    state.aircraftList = [];
    state.recent = [];
  }
  const defaultAc = state.aircraftList.find((a) => a.is_default) || state.aircraftList[0];
  state.aircraftId = defaultAc ? defaultAc.id : null;

  renderSitesDropdown();
  renderRecentDropdown();
  renderAircraftDropdown();
  setupModals();
  bindVoiceBriefButton(() => state.brief, showToast);

  document.getElementById("btn-use-gps")?.addEventListener("click", () => {
    if (!navigator.geolocation) {
      showToast("Geolocation not available in this browser");
      return;
    }
    showToast("Acquiring device GPS coordinates...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`;
        document.getElementById("location-input").value = coords;
        state.query = coords;
        resetPerSiteOverrides();
        loadBrief({ refresh: false });
      },
      (err) => showToast(`GPS error: ${err.message}`),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });

  document.getElementById("recent-select")?.addEventListener("change", (e) => {
    const val = e.target.value;
    if (!val) return;
    document.getElementById("location-input").value = val;
    state.query = val;
    resetPerSiteOverrides();
    loadBrief({ refresh: false });
  });

  await syncPendingMissions(showToast);
  await refreshMissionList();
  const syncInitChecklist = () =>
    renderChecklistPanel(
      () => renderMissionLogPanel({ getBrief: () => state.brief, onToast: showToast, onChecklistSync: syncInitChecklist }),
      state.brief
    );
  renderInsurancePanel({
    brief: state.brief,
    recentFlights30d: getRecentMissionCount30d(),
    onChange: () => {
      renderChecklistPanel(
        () => renderMissionLogPanel({ getBrief: () => state.brief, onToast: showToast, onChecklistSync: syncInitChecklist }),
        state.brief
      );
      renderMissionLogPanel({
        getBrief: () => state.brief,
        onToast: showToast,
        onChecklistSync: syncInitChecklist,
      });
    },
    onToast: showToast,
  });
  renderNightOpsPanel({
    brief: state.brief,
    onComplianceChange: handleNightComplianceChange,
    onChange: () =>
      renderMissionLogPanel({
        getBrief: () => state.brief,
        onToast: showToast,
        onChecklistSync: syncInitChecklist,
      }),
  });
  renderMissionLogPanel({
    getBrief: () => state.brief,
    onToast: showToast,
    onChecklistSync: syncInitChecklist,
  });

  document.getElementById("btn-print-brief-top")?.addEventListener("click", () => {
    if (!state.brief) return;
    const rpic = document.getElementById("mission-rpic-input")?.value?.trim() || "";
    const notes = document.getElementById("mission-notes-input")?.value?.trim() || "";
    renderPrintableBrief({ brief: state.brief, rpic, notes });
    window.print();
  });

  document.getElementById("location-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const inputEl = document.getElementById("location-input");
    const val = inputEl.value.trim();
    if (!val) {
      showToast("Enter coordinates, Google Maps URL, ICAO, or tap GPS");
      inputEl.focus();
      return;
    }
    state.query = val;
    resetPerSiteOverrides();
    loadBrief({ refresh: false });
  });

  document.getElementById("btn-refresh-live").addEventListener("click", () => {
    if (!state.query) {
      showToast("Enter a location first");
      return;
    }
    loadBrief({ refresh: true });
  });

  document.getElementById("sites-select").addEventListener("change", (e) => {
    const val = e.target.value;
    if (!val) return;
    document.getElementById("location-input").value = val;
    state.query = val;
    resetPerSiteOverrides();
    loadBrief({ refresh: false });
  });

  document.getElementById("aircraft-select").addEventListener("change", (e) => {
    state.aircraftId = Number(e.target.value);
    if (state.query) loadBrief({ refresh: false });
  });

  document.getElementById("btn-save-site").addEventListener("click", async () => {
    const loc = state.brief?.location;
    if (!loc) return;
    const defaultName = loc.label || `${loc.lat.toFixed(4)}, ${loc.lon.toFixed(4)}`;
    const name = window.prompt("Save current coordinates as location name:", defaultName);
    if (!name) return;
    try {
      const res = await createSite({
        name,
        lat: loc.lat,
        lon: loc.lon,
        default_icao: state.brief?.metar?.primary?.icao || loc.icao || null,
      });
      state.sites = res.sites || [];
      renderSitesDropdown();
      showToast(`Saved location: ${name}`);
    } catch (err) {
      showToast(err.message);
    }
  });

  const autoToggle = document.getElementById("auto-refresh-toggle");
  const configureAutoRefresh = () => {
    clearInterval(state.autoRefreshTimer);
    if (autoToggle.checked) {
      state.autoRefreshTimer = setInterval(() => {
        if (state.query) loadBrief({ refresh: true });
      }, 300000);
    }
  };
  autoToggle.addEventListener("change", configureAutoRefresh);
  configureAutoRefresh();

  renderStandbyState();
}

init();
