/** Mission Log sortie freeze, SQLite history table, offline sync queue, and Print/PDF Brief */

import { getLaancSummary } from "./airspace_view.js?v=85";
import { archiveBriefHtml, createMission, deleteMission, fetchMissionDetail, fetchMissions } from "./api.js?v=85";
import { getChecklistSummary, updateCat1State, updateVisualObserverState } from "./checklist_view.js?v=85";
import {
  clearAllData,
  downloadDatabaseBackup,
  exportMissionsCsv,
  exportMissionsJson,
  importDatabaseFile,
} from "./db.js?v=85";
import { getInsuranceSummary } from "./insurance_view.js?v=85";
import { getNightOpsSummary } from "./night_ops_view.js?v=85";
import { isStandalonePwaRuntime } from "./scope.js?v=85";
import { escapeHtml, statusTagClass } from "./weather_view.js?v=85";

function triggerTextDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const PENDING_KEY = "uas_pending_missions_v1";

const logUiState = {
  search: "",
  verdictFilter: "ALL",
  missions: [],
};

function loadPendingQueue() {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePendingQueue(list) {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage errors
  }
}

export async function syncPendingMissions(onToast) {
  const queue = loadPendingQueue();
  if (!queue.length || !navigator.onLine) return 0;

  const remaining = [];
  let synced = 0;
  for (const item of queue) {
    try {
      await createMission(item);
      synced += 1;
    } catch {
      remaining.push(item);
    }
  }
  savePendingQueue(remaining);
  if (synced > 0 && onToast) {
    onToast(`Synced ${synced} offline mission log(s) to SQLite`);
  }
  return synced;
}

export function buildMissionPayload(brief, rpic, notes) {
  const loc = brief.location || {};
  const dec = brief.decision || {};
  const ov = dec.overrides || {};
  const metar = (brief.metar && brief.metar.primary) || null;
  const sec = (brief.metar && brief.metar.secondary) || null;
  const taf = (brief.taf && brief.taf.taf) || null;
  const tfr = brief.tfr || {};
  const chk = getChecklistSummary();
  const ins = getInsuranceSummary();
  const night = getNightOpsSummary();
  const laancSum = getLaancSummary();

  const tfrStatus = tfr.inside_active_tfr
    ? "INSIDE TFR"
    : tfr.within_5nm_buffer
    ? `BUFFER ${tfr.nearest_tfr_nm ?? ""} NM`
    : tfr.feed_status === "error"
    ? "FEED ERROR"
    : "CLEAR";

  return {
    logged_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    rpic: (rpic || "").trim(),
    vo_assigned: Boolean(chk.vo?.enabled),
    vo_name: chk.vo?.enabled ? (chk.vo.name || "") : "",
    vo_comms: chk.vo?.enabled ? (chk.vo.comms || "") : "",
    vo_briefed: Boolean(chk.vo?.briefed),
    ins_required: Boolean(ins.required),
    ins_provider: ins.required ? (ins.provider || "SkyWatch.AI") : "",
    ins_plan: ins.required ? (ins.plan || "") : "",
    ins_limit: ins.required ? (ins.limit || "") : "",
    ins_status: ins.required ? (ins.status || "pending") : "",
    ins_policy_id: ins.required ? (ins.policy_id || "") : "",
    ins_window: ins.required ? (ins.window || "") : "",
    ins_additional_insured: ins.required ? (ins.additional_insured || "") : "",
    ins_coi_verified: Boolean(ins.required && ins.coi_verified),
    ins_provider_id: ins.required ? (ins.provider_id || "") : "",
    ins_category: ins.required ? (ins.category || "") : "",
    ins_underwriter: ins.required ? (ins.underwriter || "") : "",
    ins_hull_coverage: ins.required ? Number(ins.hull_coverage || 0) : 0,
    ins_payload_coverage: ins.required ? Number(ins.payload_coverage || 0) : 0,
    ins_effective_date: ins.required ? (ins.effective_date || "") : "",
    ins_expiry_date: ins.required ? (ins.expiry_date || "") : "",
    ins_coi_ref: ins.required ? (ins.coi_ref || "") : "",
    ins_notes: ins.required ? (ins.notes || "") : "",
    night_ops_enabled: Boolean(night.enabled),
    night_strobe_model: night.enabled ? (night.strobe_model || "3 SM Anti-Collision Strobe") : "",
    night_strobe_mount: night.enabled ? (night.strobe_mount || "") : "",
    night_strobe_battery: night.enabled ? (night.strobe_battery || "") : "",
    night_laanc_auth: night.enabled ? (night.night_laanc_auth || "") : "",
    night_ops_compliant: Boolean(night.compliant),
    cat1_oop: Boolean(chk.cat1_oop),
    chk_currency: chk.pilot?.currency || "",
    chk_pressure: chk.pilot?.pressure || "",
    chk_familiarity: chk.pilot?.familiarity || "",
    chk_auth_id: chk.fields?.laanc_auth || ov.aloft_auth_id || "",
    chk_abort_wind_kt: chk.abort?.wind_kt || "",
    chk_abort_vis_sm: chk.abort?.vis_sm || "",
    chk_abort_batt_pct: chk.abort?.batt_pct || "",
    chk_rpic_cert: chk.signoff?.rpic_cert || "",
    chk_signoff_sig: chk.signoff?.signature || "",
    chk_signoff_at: chk.signoff?.signed_at || "",
    site_label: loc.label || "Unknown Site",
    lat: loc.lat,
    lon: loc.lon,
    primary_icao: metar ? metar.icao : loc.icao || null,
    secondary_icao: sec ? sec.icao : null,
    aircraft_name: (brief.aircraft && brief.aircraft.name) || "Unknown UAS",
    verdict: dec.verdict || "CAUTION",
    effective_max_alt_ft: dec.effective_max_alt_ft ?? 400,
    raw_metar: metar ? metar.raw || "" : "",
    raw_taf: taf ? taf.raw || "" : "",
    tfr_status: tfrStatus,
    aloft_laanc_status: ov.aloft_laanc_status || "unverified",
    aloft_laanc_ceiling_ft: ov.aloft_laanc_ceiling_ft ?? null,
    aloft_auth_id: ov.aloft_auth_id || null,
    laanc_provider: ov.laanc_provider_name || laancSum.provider_name || "Aloft",
    laanc_auth_type: ov.laanc_auth_type || laancSum.auth_type || "NRT",
    laanc_grid_reference: ov.laanc_grid_reference || "",
    laanc_waiver_shared: Boolean(ov.laanc_waiver_shared),
    laanc_sgi_number: ov.laanc_sgi_number || "",
    laanc_filed_by: ov.laanc_filed_by || "",
    checklist_completed: chk.completed,
    checklist_total: chk.total,
    checklist: chk,
    notes: (notes || "").trim(),
    snapshot: brief,
  };
}

export function renderPrintableBrief({ brief, rpic, notes, loggedAt, checklist, insurance, nightOps, cat1Oop }) {
  const sheet = document.getElementById("print-brief-sheet");
  if (!sheet || !brief) return;

  const loc = brief.location || {};
  const dec = brief.decision || {};
  const metar = (brief.metar && brief.metar.primary) || null;
  const sec = (brief.metar && brief.metar.secondary) || null;
  const taf = (brief.taf && brief.taf.taf) || null;
  const tfr = brief.tfr || {};
  const air = brief.airspace || {};
  const solar = brief.solar || {};
  const ov = dec.overrides || {};
  const chk = checklist || getChecklistSummary();
  const ins = insurance || getInsuranceSummary();
  const night = nightOps || getNightOpsSummary();
  const cat1 = cat1Oop !== undefined ? Boolean(cat1Oop) : Boolean(chk.cat1_oop);

  const byId = Object.fromEntries((dec.checks || []).map((c) => [c.id, c]));
  const vis = byId.visibility || { value: "--", status: "--" };
  const wind = byId.wind || { value: "--", status: "--" };
  const tfrChk = byId.tfr || { value: "--", status: "--" };
  const kpiCls = (s) => (s === "GO" ? "go" : s === "CAUTION" ? "caution" : "danger");

  const preItems = (chk.items || []).filter((i) => i.tab === "preflight");
  const airItems = (chk.items || []).filter((i) => i.tab === "airspace");
  const voItems = (chk.vo && Array.isArray(chk.vo.items) && chk.vo.items.length)
    ? chk.vo.items
    : (chk.items || []).filter((i) => i.tab === "vo" || i.id === "d8_vo_brief");
  const riskItems = chk.risk_assessment || [];
  const isV2Original = chk.version === "2.0-original";
  const isIfpFormat = chk.version === "ifp-v1.0" || preItems.length > 0 || riskItems.length > 0;
  const voEnabled = Boolean(chk.vo?.enabled);
  const voDoneCount = voItems.filter((i) => i.checked).length;
  const voBriefed = Boolean(chk.vo?.briefed) || (voEnabled && voDoneCount === voItems.length && voItems.length > 0);
  const voPrintLabel = !voEnabled
    ? "None (Solo VLOS)"
    : `${chk.vo?.name || "Assigned"} · ${chk.vo?.comms || "Direct Voice"} · ${
        voBriefed ? `Briefed (${voDoneCount}/${voItems.length})` : `Brief Open (${voDoneCount}/${voItems.length})`
      }`;

  let checklistPrintHtml = "";
  const fmtChkRows = (list) =>
    list
      .map((i) => {
        const extra = i.field_value ? ` <span class="mono">[${escapeHtml(i.field_value)}]</span>` : "";
        return `
          <tr>
            <td><strong>${escapeHtml(i.title)}</strong></td>
            <td>${escapeHtml(i.desc || "")}${extra}</td>
            <td><strong>${i.checked ? "DONE" : "OPEN"}</strong> ${i.checked_at ? escapeHtml(i.checked_at.slice(11, 16) + "Z") : ""}</td>
          </tr>`;
      })
      .join("");

  if (isV2Original) {
    const sections = [
      { id: "aircraft", heading: "A. Aircraft & Equipment" },
      { id: "pilot", heading: "B. Pilot & Crew" },
      { id: "airspace", heading: "C. Airspace & Brief" },
      { id: "site", heading: "D. Site & Risk" },
      { id: "signoff", heading: "E. Sign-Off & Abort" },
    ];
    const sectionsHtml = sections
      .map((secDef) => {
        const secItems = (chk.items || []).filter((i) => i.tab === secDef.id);
        const tc = chk.tab_counts?.[secDef.id] || {
          done: secItems.filter((i) => i.checked).length,
          total: secItems.length,
        };
        return `
          <h2>${escapeHtml(secDef.heading)} (${tc.done}/${tc.total})</h2>
          <table>
            <thead><tr><th>Item</th><th>Description &amp; Recorded Values</th><th>Status</th></tr></thead>
            <tbody>${fmtChkRows(secItems)}</tbody>
          </table>
        `;
      })
      .join("");
    const voPrintSectionV2 = voEnabled
      ? `
      <h2>F. Visual Observer (§ 107.33) (${voDoneCount}/${voItems.length})</h2>
      <p><strong>VO Name:</strong> ${escapeHtml(chk.vo?.name || "Unlisted")} · <strong>Comms:</strong> ${escapeHtml(chk.vo?.comms || "Direct Voice")} · <strong>Sector:</strong> ${escapeHtml(chk.vo?.sector || "360° Perimeter")}</p>
      <table>
        <thead><tr><th>Item</th><th>Description</th><th>Status</th></tr></thead>
        <tbody>${fmtChkRows(voItems)}</tbody>
      </table>`
      : "";
    const sig = chk.signoff || {};
    const abort = chk.abort || {};
    checklistPrintHtml = `
      ${sectionsHtml}
      ${voPrintSectionV2}
      <p style="margin-top:6px;"><strong>Abort Triggers:</strong> Gust &ge; ${escapeHtml(abort.wind_kt || "--")} kt · Visibility &lt; ${escapeHtml(abort.vis_sm || "--")} SM · Battery &le; ${escapeHtml(abort.batt_pct || "--")}%</p>
      <p style="margin-top:4px;"><strong>RPIC Attestation (${sig.confirmed ? "SIGNED" : "OPEN"}):</strong> Pilot ${escapeHtml(sig.rpic_name || rpic || "--")} · Cert #${escapeHtml(sig.rpic_cert || "--")} · Signature: ${escapeHtml(sig.signature || "--")} · Timestamp: ${escapeHtml(sig.signed_at || "Pending")}</p>
      ${chk.notes || chk.debrief_notes ? `<h2>G. Field Notes &amp; Debrief</h2>` : ""}
      ${chk.notes ? `<p style="margin-top:4px;"><strong>Pre-Flight Observations / Rationale:</strong> ${escapeHtml(chk.notes)}</p>` : ""}
      ${chk.debrief_notes ? `<p style="margin-top:4px;"><strong>Post-Flight Debrief:</strong> ${escapeHtml(chk.debrief_notes)}</p>` : ""}
      ${chk.sourceAttribution ? `<p class="muted" style="margin-top:6px;font-size:8.5pt;">${escapeHtml(chk.sourceAttribution)}</p>` : ""}
    `;
  } else if (isIfpFormat) {

    const riskRows = riskItems
      .map(
        (r) => `
        <tr>
          <td><strong>${escapeHtml(r.label)}</strong></td>
          <td>${escapeHtml(r.value || "Not selected")}</td>
        </tr>`
      )
      .join("");

    const voPrintSection = voEnabled
      ? `
      <h2>4. Visual Observer (§ 107.33) Briefing (${voDoneCount}/${voItems.length})</h2>
      <p><strong>VO Name:</strong> ${escapeHtml(chk.vo?.name || "Unlisted")} · <strong>Comms Method:</strong> ${escapeHtml(chk.vo?.comms || "Direct Voice")}</p>
      <table>
        <thead><tr><th>Check</th><th>Description</th><th>Status</th></tr></thead>
        <tbody>${fmtChkRows(voItems)}</tbody>
      </table>`
      : "";

    checklistPrintHtml = `
      <h2>1. Preflight Checklist (${preItems.filter((i) => i.checked).length}/${preItems.length})</h2>
      <table>
        <thead><tr><th>Check</th><th>Description</th><th>Status</th></tr></thead>
        <tbody>${fmtChkRows(preItems)}</tbody>
      </table>

      <h2>2. Part 107 Risk Assessment (${riskItems.filter((r) => r.value).length}/${riskItems.length})</h2>
      <table>
        <thead><tr><th>Factor</th><th>Assessment</th></tr></thead>
        <tbody>${riskRows}</tbody>
      </table>

      <h2>3. Airspace Assessment (${airItems.filter((i) => i.checked).length}/${airItems.length})</h2>
      <table>
        <thead><tr><th>Check</th><th>Description</th><th>Status</th></tr></thead>
        <tbody>${fmtChkRows(airItems)}</tbody>
      </table>

      ${voPrintSection}

      ${chk.notes ? `<p style="margin-top:8px;"><strong>${voEnabled ? "5" : "4"}. Checklist Notes:</strong> ${escapeHtml(chk.notes)}</p>` : ""}
    `;
  } else {
    const chkRows = (chk.items || [])
      .map(
        (i) => `
        <tr>
          <td>${escapeHtml((i.tab || "").toUpperCase())}</td>
          <td>${escapeHtml(i.title)}</td>
          <td>${escapeHtml(i.ref || "")}</td>
          <td><strong>${i.checked ? "DONE" : "OPEN"}</strong> ${i.checked_at ? escapeHtml(i.checked_at.slice(11, 16) + "Z") : ""}</td>
        </tr>`
      )
      .join("");
    checklistPrintHtml = `
      <h2>Pre-Flight Checklist Record (${chk.completed}/${chk.total} Completed)</h2>
      <table>
        <thead><tr><th>Group</th><th>Item</th><th>Ref</th><th>Status</th></tr></thead>
        <tbody>${chkRows}</tbody>
      </table>
    `;
  }

  const insPrintLabel = !ins.required
    ? "Not Required (N/A)"
    : `${ins.provider || "SkyWatch.AI"} · ${ins.plan || "Hourly"} · ${ins.limit || "--"} · ${(ins.status || "pending").toUpperCase()}${ins.policy_id ? ` · #${ins.policy_id}` : ""}`;

  const insHullLabel = Number(ins.hull_coverage || 0) > 0 ? `$${Number(ins.hull_coverage).toLocaleString()}` : "None";
  const insPayloadLabel = Number(ins.payload_coverage || 0) > 0 ? `$${Number(ins.payload_coverage).toLocaleString()}` : "None";
  const insTermDates = ins.effective_date || ins.expiry_date ? `${ins.effective_date || "--"} → ${ins.expiry_date || "--"}` : "--";
  const insPrintSection = ins.required
    ? `
      <h2>Liability Insurance (${escapeHtml(ins.provider || "SkyWatch.AI")}${ins.underwriter ? ` — ${escapeHtml(ins.underwriter)}` : ""})</h2>
      <table>
        <thead><tr><th>Plan / Term</th><th>Liability</th><th>Hull / Payload</th><th>Status</th><th>Policy / Cert #</th><th>Term Dates / Window</th><th>Additional Insured</th><th>COI</th></tr></thead>
        <tbody>
          <tr>
            <td>${escapeHtml(ins.plan || "--")}</td>
            <td class="mono">${escapeHtml(ins.limit || "--")}</td>
            <td class="mono">${escapeHtml(insHullLabel)} / ${escapeHtml(insPayloadLabel)}</td>
            <td><strong>${escapeHtml((ins.status || "pending").toUpperCase())}</strong></td>
            <td class="mono">${escapeHtml(ins.policy_id || "--")}</td>
            <td class="mono">${escapeHtml(insTermDates)}${ins.window ? `<br>${escapeHtml(ins.window)}` : ""}</td>
            <td>${escapeHtml(ins.additional_insured || "None")}</td>
            <td><strong>${ins.coi_verified ? "YES" : "NO"}</strong>${ins.coi_ref ? `<br><span class="mono">${escapeHtml(ins.coi_ref)}</span>` : ""}</td>
          </tr>
        </tbody>
      </table>
      ${ins.notes ? `<p style="margin-top:4px;"><strong>Insurance Notes:</strong> ${escapeHtml(ins.notes)}</p>` : ""}`
    : "";

  const nightPrintLabel = !night.enabled
    ? "Daylight / N/A"
    : `${night.compliant ? "107.29 Compliant" : "Open"} · ${night.strobe_model || "3 SM Strobe"}${night.strobe_battery ? ` (${night.strobe_battery})` : ""}`;

  const nightPrintSection = night.enabled
    ? `
      <h2>Night Operations — 14 CFR § 107.29 (${night.completed ?? (night.compliant ? 5 : 0)}/${night.total ?? 5})</h2>
      <p><strong>Strobe:</strong> ${escapeHtml(night.strobe_model || "3 SM Anti-Collision Strobe")} · <strong>Mount:</strong> ${escapeHtml(night.strobe_mount || "--")} · <strong>Battery:</strong> ${escapeHtml(night.strobe_battery || "--")} · <strong>Night Auth:</strong> <span class="mono">${escapeHtml(night.night_laanc_auth || "Class G / Verified")}</span></p>
      ${
        Array.isArray(night.items) && night.items.length
          ? `<table>
              <thead><tr><th>Check</th><th>Description</th><th>Status</th></tr></thead>
              <tbody>
                ${night.items
                  .map(
                    (i) => `<tr><td><strong>${escapeHtml(i.title)}</strong></td><td>${escapeHtml(i.desc || "")}</td><td><strong>${i.checked ? "DONE" : "OPEN"}</strong> ${i.checked_at ? escapeHtml(i.checked_at.slice(11, 16) + "Z") : ""}</td></tr>`
                  )
                  .join("")}
              </tbody>
            </table>`
          : ""
      }`
    : "";

  sheet.innerHTML = `
    <div class="print-doc">
      <div class="print-header">
        <div>
          <div class="print-eyebrow">UAS Live Ops Control Online (L.O.C.O.) · 14 CFR Part 107</div>
          <h1 class="print-title">UAS Live Ops Control Online — Sortie Brief</h1>
          <div class="print-subtitle">${escapeHtml(loc.label || "")} · ${(loc.formatted && escapeHtml(loc.formatted.decimal)) || ""}</div>
        </div>
        <div class="print-verdict ${kpiCls(dec.verdict)}">${escapeHtml(dec.verdict || "--")}</div>
      </div>

      <div class="print-meta">
        <span><strong>RPIC:</strong> ${escapeHtml(rpic || "--")}</span>
        <span><strong>Visual Observer (§ 107.33):</strong> ${escapeHtml(voPrintLabel)}</span>
        <span><strong>Night Ops (§ 107.29):</strong> ${escapeHtml(nightPrintLabel)}</span>
        <span><strong>Insurance:</strong> ${escapeHtml(insPrintLabel)}</span>
        <span><strong>Aircraft:</strong> ${escapeHtml((brief.aircraft && brief.aircraft.name) || "--")}${brief.aircraft?.blue_uas ? " [BLUE UAS / NDAA]" : ""}${brief.aircraft?.vtol ? " [VTOL]" : ""}</span>
        <span><strong>Category 1 OOP (§ 107.110):</strong> ${cat1 ? "YES — ≤ 0.55 lb (250g), guarded props, Remote ID verified" : "No (Standard)"}</span>
        <span><strong>Max Legal Alt:</strong> ${escapeHtml(dec.effective_max_alt_ft)} FT AGL</span>
        <span><strong>Timestamp (UTC):</strong> ${escapeHtml(loggedAt || brief.generated_at || new Date().toISOString())}</span>
      </div>

      <div class="print-kpis">
        <div class="print-kpi ${kpiCls(vis.status)}"><div class="pk-lbl">Visibility</div><div class="pk-val">${escapeHtml(vis.value)}</div><div class="pk-sub">${escapeHtml(vis.status)}</div></div>
        <div class="print-kpi ${kpiCls(wind.status)}"><div class="pk-lbl">Wind / Gusts</div><div class="pk-val">${escapeHtml(wind.value)}</div><div class="pk-sub">${escapeHtml(wind.status)}</div></div>
        <div class="print-kpi ${kpiCls(byId.clouds?.status)}"><div class="pk-lbl">Ceiling / Max Alt</div><div class="pk-val">${escapeHtml(dec.effective_max_alt_ft)} FT</div><div class="pk-sub">Base: ${escapeHtml(byId.clouds?.value || "--")}</div></div>
        <div class="print-kpi ${kpiCls(tfrChk.status)}"><div class="pk-lbl">TFR (25 NM)</div><div class="pk-val">${escapeHtml(tfrChk.value)}</div><div class="pk-sub">${tfr.nearest_tfr_nm != null ? `${tfr.nearest_tfr_nm} NM nearest` : "Clear"}</div></div>
      </div>

      <h2>Decision Summary &amp; Regulatory Checks</h2>
      ${dec.situation_explainer ? `<p style="margin:6px 0 8px;">${escapeHtml(dec.situation_explainer)}</p>` : ""}
      <ul>${(dec.summary_reasons || []).map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
      <table>
        <thead><tr><th>Check</th><th>Observed</th><th>Status</th><th>Detail</th></tr></thead>
        <tbody>
          ${(dec.checks || [])
            .map(
              (c) => `<tr><td><strong>${escapeHtml(c.label)}</strong></td><td class="mono">${escapeHtml(c.value)}</td><td><strong>${escapeHtml(c.status)}</strong></td><td>${escapeHtml(c.detail)}</td></tr>`
            )
            .join("")}
        </tbody>
      </table>

      <h2>Weather Telemetry (${escapeHtml(metar ? metar.icao : "--")}${sec ? " / " + escapeHtml(sec.icao) : ""})</h2>
      <p class="mono print-raw"><strong>Primary METAR:</strong> ${escapeHtml(metar ? metar.raw : "None")}</p>
      ${sec ? `<p class="mono print-raw"><strong>Secondary METAR (${sec.distance_nm} NM):</strong> ${escapeHtml(sec.raw)}</p>` : ""}
      ${taf ? `<p class="mono print-raw"><strong>TAF (${escapeHtml(taf.icao)}):</strong> ${escapeHtml(taf.raw)}</p>` : ""}

      <h2>Airspace, LAANC &amp; Daylight</h2>
      <p><strong>Airspace:</strong> ${escapeHtml(air.surface_summary || "--")} · <strong>LAANC (${escapeHtml(ov.laanc_provider_name || ov.laanc_provider || "Aloft")} · ${escapeHtml(ov.laanc_auth_type || "NRT")}):</strong> ${escapeHtml((ov.aloft_laanc_status || "unverified").toUpperCase())}${ov.aloft_laanc_ceiling_ft != null ? ` (${ov.aloft_laanc_ceiling_ft} ft AGL)` : ""}${ov.aloft_auth_id ? ` · Auth ID: ${escapeHtml(ov.aloft_auth_id)}` : ""}${ov.laanc_grid_reference ? ` · Grid: ${escapeHtml(ov.laanc_grid_reference)}` : ""}${ov.laanc_sgi_number ? ` · SGI: ${escapeHtml(ov.laanc_sgi_number)}` : ""}${ov.laanc_waiver_shared ? " · Shared Waiver Confirmed" : ""}</p>
      ${solar.sunrise ? `<p><strong>Daylight Window:</strong> Civil Begin ${escapeHtml(solar.civil_twilight_begin?.et || "--")} · Sunrise ${escapeHtml(solar.sunrise?.et || "--")} · Sunset ${escapeHtml(solar.sunset?.et || "--")} · Civil End ${escapeHtml(solar.civil_twilight_end?.et || "--")}</p>` : ""}

      ${checklistPrintHtml}

      ${nightPrintSection}

      ${insPrintSection}

      ${notes ? `<p style="margin-top:10px;"><strong>RPIC Mission Notes:</strong> ${escapeHtml(notes)}</p>` : ""}

      <div class="print-footer">
        <p><strong>RPIC Authority (14 CFR 107):</strong> Final GO / NO-GO determination rests solely with the Remote Pilot in Command. Verify live FAA, NOAA, and LAANC USS feeds prior to launch.</p>
        ${ins.required && ins.additional_insured ? `<p style="margin-top:4px;"><strong>Additional Insured Endorsement:</strong> ${escapeHtml(ins.additional_insured)} · Policy <span class="mono">${escapeHtml(ins.policy_id || "--")}</span> (${escapeHtml(ins.provider || "Insurance")})</p>` : ""}
        <p style="margin-top:8px;"><strong>RPIC Signature:</strong> ____________________________ &nbsp;&nbsp; <strong>Date/Time:</strong> ____________________</p>
        ${voEnabled ? `<p style="margin-top:6px;"><strong>VO Signature (§ 107.33):</strong> _______________________ &nbsp;&nbsp; <strong>VO Name:</strong> ${escapeHtml(chk.vo?.name || "____________________")}</p>` : ""}
      </div>
    </div>
  `;
}

export function getRecentMissionCount30d() {
  const cutoffMs = Date.now() - 30 * 86400000;
  return (logUiState.missions || []).filter((m) => {
    const ts = Date.parse(m.logged_at || "");
    return Number.isFinite(ts) && ts >= cutoffMs;
  }).length;
}

export async function refreshMissionList() {
  try {
    const res = await fetchMissions({
      q: logUiState.search,
      verdict: logUiState.verdictFilter === "ALL" ? "" : logUiState.verdictFilter,
    });
    logUiState.missions = res.missions || [];
  } catch {
    // Keep existing list when offline
  }
}

export function renderMissionLogPanel({ getBrief, onToast, onChecklistSync }) {
  const container = document.getElementById("mission-log-container");
  const countBadge = document.getElementById("mission-log-count");
  if (!container) return;

  const brief = getBrief();
  const chk = getChecklistSummary();
  const ins = getInsuranceSummary();
  const night = getNightOpsSummary();
  const laancSum = getLaancSummary();
  const pending = loadPendingQueue();
  const dec = brief?.decision || {};
  const ov = dec.overrides || {};
  const freezeLaancProv = (ov.laanc_provider_name || laancSum.provider_name || "Aloft").toUpperCase();
  const freezeLaancType = (ov.laanc_auth_type || laancSum.auth_type || "NRT").toUpperCase();
  const freezeLaancStatus = (ov.aloft_laanc_status || "unverified").toUpperCase();
  const vo = chk.vo || { enabled: false, name: "", comms: "Direct Voice", completed: 0, total: 3, briefed: false };
  const voTagCls = !vo.enabled ? "tag-info" : vo.briefed ? "tag-success" : "tag-caution";
  const formatVoMetaText = (v) =>
    !v.enabled
      ? "SOLO"
      : `VO: ${v.name || "ASSIGNED"} · ${v.briefed ? "BRIEFED" : `OPEN (${v.completed}/${v.total})`}`;
  const insTagCls = !ins.required
    ? "tag-info"
    : ins.is_expired || ins.status === "expired"
    ? "tag-danger"
    : ins.is_expiring_soon
    ? "tag-caution"
    : ins.status === "active"
    ? "tag-success"
    : "tag-caution";
  const insShortProv = (ins.provider || "INSURANCE").toUpperCase();
  const insMetaText = !ins.required
    ? "N/A"
    : ins.is_expired || ins.status === "expired"
    ? `${insShortProv} · EXPIRED`
    : ins.status === "active"
    ? `${insShortProv} · ACTIVE · ${ins.limit}`
    : `${insShortProv} · PENDING`;
  const nightTagCls = !night.enabled ? "tag-info" : night.compliant ? "tag-success" : "tag-caution";
  const nightMetaText = !night.enabled
    ? "DAY / N/A"
    : night.compliant
    ? "107.29 COMPLIANT"
    : `NIGHT OPEN (${night.completed}/${night.total})`;
  const cat1Checked = Boolean(chk.cat1_oop);
  const acCat1 = Boolean(brief?.aircraft?.cat1_eligible);
  const cat1TagCls = !cat1Checked ? "tag-info" : acCat1 ? "tag-success" : "tag-danger";
  const cat1MetaText = !cat1Checked ? "STD / NO OOP" : acCat1 ? "CAT 1 (§ 107.110)" : "CAT 1 — CHECK AIRCRAFT";

  if (countBadge) {
    countBadge.textContent = `${logUiState.missions.length} LOGGED` + (pending.length ? ` · ${pending.length} PENDING SYNC` : "");
    countBadge.className = `tag ${pending.length ? "tag-caution" : "tag-info"}`;
  }

  const savedSearch = document.getElementById("mission-search-input")?.value ?? logUiState.search;
  const savedNotes = document.getElementById("mission-notes-input")?.value ?? "";
  const savedRpic = document.getElementById("mission-rpic-input")?.value ?? "";

  const rowsHtml = logUiState.missions.length
    ? logUiState.missions
        .map(
          (m) => {
            const voCell = m.vo_assigned
              ? `<span class="tag ${m.vo_briefed ? "tag-success" : "tag-caution"}">${m.vo_briefed ? "VO BRIEFED" : "VO OPEN"}</span><div class="muted">${escapeHtml(m.vo_name || "Assigned")}</div>`
              : `<span class="muted mono">SOLO</span>`;
            const insStatus = (m.ins_status || "pending").toLowerCase();
            const insCls = insStatus === "active" ? "tag-success" : insStatus === "expired" ? "tag-danger" : "tag-caution";
            const insCell = m.ins_required
              ? `<span class="tag ${insCls}">${escapeHtml(insStatus.toUpperCase())}</span><div class="muted">${escapeHtml(m.ins_provider || "SkyWatch.AI")} ${escapeHtml(m.ins_limit || "")}${m.ins_policy_id ? ` · ${escapeHtml(m.ins_policy_id)}` : ""}</div>`
              : `<span class="muted mono">N/A</span>`;
            const nightCell = m.night_ops_enabled
              ? `<span class="tag ${m.night_ops_compliant ? "tag-success" : "tag-caution"}">${m.night_ops_compliant ? "107.29 OK" : "NIGHT OPEN"}</span><div class="muted">${escapeHtml(m.night_strobe_model || "3 SM Strobe")}</div>`
              : `<span class="muted mono">DAY</span>`;
            return `
          <tr>
            <td class="mono">${escapeHtml((m.logged_at || "").replace("T", " ").slice(0, 16))}Z</td>
            <td><strong>${escapeHtml(m.site_label)}</strong><div class="muted mono">${escapeHtml(m.primary_icao || "--")}</div></td>
            <td>${escapeHtml(m.aircraft_name)}${m.cat1_oop ? `<div style="margin-top:2px;"><span class="tag tag-success">CAT 1 OOP</span></div>` : ""}</td>
            <td><span class="tag ${statusTagClass(m.verdict)}">${escapeHtml(m.verdict)}</span><div class="muted mono">${m.effective_max_alt_ft} ft</div></td>
            <td class="mono">
              ${escapeHtml((m.aloft_laanc_status || "unverified").toUpperCase())}
              <div class="muted">${escapeHtml(m.laanc_provider || "Aloft")} · ${escapeHtml(m.laanc_auth_type || "NRT")}</div>
              ${m.aloft_auth_id || m.laanc_sgi_number || m.laanc_grid_reference ? `<div class="muted">${escapeHtml(m.aloft_auth_id || m.laanc_sgi_number || "")}${m.laanc_grid_reference ? ` · ${escapeHtml(m.laanc_grid_reference)}` : ""}</div>` : ""}
            </td>
            <td class="mono">${m.checklist_completed}/${m.checklist_total}</td>
            <td>${voCell}</td>
            <td>${insCell}</td>
            <td>${nightCell}</td>
            <td>${escapeHtml(m.notes || "--")}</td>
            <td class="inline-row">
              <button type="button" class="btn btn-secondary btn-sm" data-print-mission="${m.id}">Print</button>
              <button type="button" class="btn btn-secondary btn-sm" data-del-mission="${m.id}">Del</button>
            </td>
          </tr>`;
          }
        )
        .join("")
    : `<tr><td colspan="11" class="muted">No sorties logged yet. Complete checks above and click "Log Sortie / Freeze Brief".</td></tr>`;

  container.innerHTML = `
    <div class="mission-freeze-box">
      <div class="mission-freeze-meta">
        <span><strong>Verdict:</strong> <span class="tag ${statusTagClass(dec.verdict)}">${escapeHtml(dec.verdict || "--")}</span></span>
        <span><strong>Max Alt:</strong> <span class="mono">${dec.effective_max_alt_ft ?? "--"} ft AGL</span></span>
        <span><strong>LAANC:</strong> <span class="mono">${escapeHtml(`${freezeLaancProv} · ${freezeLaancStatus} (${freezeLaancType})`)}</span></span>
        <span><strong>Checklist:</strong> <span class="mono">${chk.completed}/${chk.total}</span></span>
        <span><strong>Visual Observer:</strong> <span id="mission-vo-status-pill" class="tag ${voTagCls}">${escapeHtml(formatVoMetaText(vo))}</span></span>
        <span><strong>Insurance:</strong> <span id="mission-ins-status-pill" class="tag ${insTagCls}">${escapeHtml(insMetaText)}</span></span>
        <span><strong>Night Ops:</strong> <span id="mission-night-status-pill" class="tag ${nightTagCls}">${escapeHtml(nightMetaText)}</span></span>
        <span><strong>Cat 1 OOP:</strong> <span id="mission-cat1-status-pill" class="tag ${cat1TagCls}">${escapeHtml(cat1MetaText)}</span></span>
      </div>
      <div class="mission-freeze-form">
        <div>
          <label class="field-label" for="mission-rpic-input">RPIC</label>
          <input id="mission-rpic-input" type="text" value="${escapeHtml(savedRpic)}" placeholder="RPIC Name">
        </div>
        <div class="mission-vo-group">
          <label class="field-label" for="mission-vo-name">Visual Observer (§ 107.33)</label>
          <div class="inline-row">
            <label class="muted" style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;white-space:nowrap;">
              <input type="checkbox" id="mission-vo-toggle" ${vo.enabled ? "checked" : ""}> VO
            </label>
            <input id="mission-vo-name" type="text" value="${escapeHtml(vo.name || "")}" placeholder="VO Name (optional)" ${vo.enabled ? "" : "disabled"}>
          </div>
        </div>
        <div class="mission-cat1-group">
          <label class="field-label" for="mission-cat1-toggle">Category 1 (§ 107.110)</label>
          <label class="ins-coi-box ${cat1Checked ? (acCat1 ? "checked" : "cat1-warn") : ""}" style="min-height:34px;">
            <input type="checkbox" id="mission-cat1-toggle" ${cat1Checked ? "checked" : ""}>
            <span>Cat 1 Over People</span>
          </label>
        </div>
        <div class="grow">
          <label class="field-label" for="mission-notes-input">Sortie Notes (purpose, battery #, remarks)</label>
          <input id="mission-notes-input" type="text" value="${escapeHtml(savedNotes)}" placeholder="e.g. Roof inspection · 2 packs · Remarks">
        </div>
        <div class="btn-group">
          <button type="button" id="btn-log-sortie" class="btn btn-primary" ${brief ? "" : "disabled"}>Log Sortie / Freeze Brief</button>
          <button type="button" id="btn-print-current" class="btn btn-secondary" ${brief ? "" : "disabled"}>Print / PDF Brief</button>
          <button type="button" id="btn-archive-html" class="btn btn-secondary" ${brief ? "" : "disabled"}>Archive HTML</button>
        </div>
      </div>
      ${
        pending.length
          ? `<div class="comparison-note" style="border-left-color:var(--caution); margin-top:8px;">
              <strong>${pending.length} sortie(s) queued offline.</strong> Will auto-sync to SQLite when server connectivity returns.
              <button type="button" id="btn-sync-pending" class="btn btn-secondary btn-sm" style="margin-left:8px;">Retry Sync</button>
            </div>`
          : ""
      }
    </div>

    <div class="mission-toolbar">
      <div class="inline-row" style="flex:1 1 260px;">
        <input id="mission-search-input" type="text" value="${escapeHtml(savedSearch)}" placeholder="Search location, ICAO, aircraft, Auth ID, VO, policy #, notes..." style="width:100%;">
        <select id="mission-verdict-filter">
          ${["ALL", "GO", "CAUTION", "NO-GO"]
            .map((v) => `<option value="${v}" ${logUiState.verdictFilter === v ? "selected" : ""}>${v}</option>`)
            .join("")}
        </select>
      </div>
      <div class="btn-group">
        ${
          isStandalonePwaRuntime()
            ? `<button type="button" id="btn-export-csv" class="btn btn-secondary btn-sm">Export CSV</button>
               <button type="button" id="btn-export-json" class="btn btn-secondary btn-sm">Export JSON</button>`
            : `<a href="/api/missions/export.csv" class="btn btn-secondary btn-sm" download="uas_mission_log.csv">Export CSV</a>
               <a href="/api/missions/export.json" class="btn btn-secondary btn-sm" download="uas_mission_log.json">Export JSON</a>`
        }
      </div>
    </div>

    ${
      isStandalonePwaRuntime()
        ? `<div class="comparison-note" style="margin-bottom:10px; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
            <span class="mono" style="font-size:0.74rem;"><strong>BROWSER DATABASE (SQLITE + INDEXEDDB):</strong> Stored locally on this device only.</span>
            <div class="btn-group">
              <button type="button" id="btn-db-export" class="btn btn-secondary btn-sm">Export .db</button>
              <label class="btn btn-secondary btn-sm" style="cursor:pointer;">Import .db<input type="file" id="input-db-import" accept=".db,.sqlite,.sqlite3" style="display:none;"></label>
              <button type="button" id="btn-db-clear" class="btn btn-secondary btn-sm">Clear All Data</button>
            </div>
          </div>`
        : ""
    }

    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Logged (UTC)</th>
            <th>Location / ICAO</th>
            <th>Aircraft</th>
            <th>Verdict</th>
            <th>LAANC</th>
            <th>Checklist</th>
            <th>VO</th>
            <th>Insurance</th>
            <th>Night</th>
            <th>Notes</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;

  document.getElementById("mission-vo-toggle")?.addEventListener("change", (e) => {
    updateVisualObserverState({ enabled: e.target.checked }, onChecklistSync);
    renderMissionLogPanel({ getBrief, onToast, onChecklistSync });
  });

  document.getElementById("mission-cat1-toggle")?.addEventListener("change", (e) => {
    updateCat1State(e.target.checked, onChecklistSync);
    renderMissionLogPanel({ getBrief, onToast, onChecklistSync });
  });

  document.getElementById("mission-vo-name")?.addEventListener("input", (e) => {
    const updated = updateVisualObserverState({ name: e.target.value }, null, { skipPanelSync: true });
    const pill = document.getElementById("mission-vo-status-pill");
    if (pill && updated.vo) {
      pill.textContent = formatVoMetaText(updated.vo);
    }
  });

  document.getElementById("btn-log-sortie")?.addEventListener("click", async () => {
    const curBrief = getBrief();
    if (!curBrief) return;
    const rpic = document.getElementById("mission-rpic-input").value.trim();
    const notes = document.getElementById("mission-notes-input").value.trim();
    const payload = buildMissionPayload(curBrief, rpic, notes);

    try {
      const res = await createMission(payload);
      logUiState.missions = res.missions || [];
      document.getElementById("mission-notes-input").value = "";
      onToast(`Logged sortie #${res.mission.id} (${res.mission.verdict})`);
        renderMissionLogPanel({ getBrief, onToast, onChecklistSync });
      } catch (err) {
        const q = loadPendingQueue();
        q.push(payload);
        savePendingQueue(q);
        onToast("Offline: Sortie queued locally for sync");
        renderMissionLogPanel({ getBrief, onToast, onChecklistSync });
      }
    });

  document.getElementById("btn-print-current")?.addEventListener("click", () => {
    const curBrief = getBrief();
    if (!curBrief) return;
    const rpic = document.getElementById("mission-rpic-input").value.trim();
    const notes = document.getElementById("mission-notes-input").value.trim();
    renderPrintableBrief({ brief: curBrief, rpic, notes });
    window.print();
  });

  document.getElementById("btn-archive-html")?.addEventListener("click", async () => {
    const curBrief = getBrief();
    if (!curBrief) return;
    const rpic = document.getElementById("mission-rpic-input").value.trim();
    const notes = document.getElementById("mission-notes-input").value.trim();
    renderPrintableBrief({ brief: curBrief, rpic, notes });
    const htmlBody = document.getElementById("print-brief-sheet")?.innerHTML || "";
    try {
      const res = await archiveBriefHtml({
        html: htmlBody,
        lat: curBrief.location?.lat,
        lon: curBrief.location?.lon,
      });
      onToast(`Archived brief: ${res.filename}`);
    } catch (err) {
      onToast(`Archive error: ${err.message}`);
    }
  });

  document.getElementById("btn-sync-pending")?.addEventListener("click", async () => {
    const synced = await syncPendingMissions(onToast);
    if (synced > 0) await refreshMissionList();
    renderMissionLogPanel({ getBrief, onToast, onChecklistSync });
  });

  document.getElementById("btn-export-csv")?.addEventListener("click", () => {
    try {
      const csv = exportMissionsCsv();
      triggerTextDownload("uas_mission_log.csv", csv, "text/csv;charset=utf-8");
      onToast("Exported uas_mission_log.csv");
    } catch (err) {
      onToast(`CSV export failed: ${err.message}`);
    }
  });

  document.getElementById("btn-export-json")?.addEventListener("click", () => {
    try {
      const jsonText = exportMissionsJson();
      triggerTextDownload("uas_mission_log.json", jsonText, "application/json;charset=utf-8");
      onToast("Exported uas_mission_log.json");
    } catch (err) {
      onToast(`JSON export failed: ${err.message}`);
    }
  });

  document.getElementById("btn-db-export")?.addEventListener("click", () => {
    try {
      downloadDatabaseBackup();
      onToast("Downloaded SQLite .db backup");
    } catch (err) {
      onToast(`Backup failed: ${err.message}`);
    }
  });

  document.getElementById("input-db-import")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await importDatabaseFile(file, { schemaSql: window.LOCO_SCHEMA_SQL || null });
      await refreshMissionList();
      onToast("Imported SQLite database — reloading state");
      setTimeout(() => window.location.reload(), 650);
    } catch (err) {
      onToast(`Import failed: ${err.message}`);
    }
  });

  document.getElementById("btn-db-clear")?.addEventListener("click", async () => {
    if (!window.confirm("Erase all saved locations, sorties, custom aircraft, and cached weather from this browser?")) {
      return;
    }
    try {
      await clearAllData();
      onToast("Browser database wiped — reloading clean");
      setTimeout(() => window.location.reload(), 550);
    } catch (err) {
      onToast(`Clear failed: ${err.message}`);
    }
  });

  let searchTimer = null;
  document.getElementById("mission-search-input")?.addEventListener("input", (e) => {
    logUiState.search = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      await refreshMissionList();
      renderMissionLogPanel({ getBrief, onToast, onChecklistSync });
    }, 220);
  });

  document.getElementById("mission-verdict-filter")?.addEventListener("change", async (e) => {
    logUiState.verdictFilter = e.target.value;
    await refreshMissionList();
    renderMissionLogPanel({ getBrief, onToast, onChecklistSync });
  });

  container.querySelectorAll("[data-print-mission]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-print-mission");
      try {
        const res = await fetchMissionDetail(id);
        const m = res.mission;
        const snap = m.snapshot && Object.keys(m.snapshot).length ? m.snapshot : {
          location: { label: m.site_label, formatted: { decimal: `${m.lat.toFixed(5)}, ${m.lon.toFixed(5)}` } },
          aircraft: { name: m.aircraft_name },
          decision: {
            verdict: m.verdict,
            effective_max_alt_ft: m.effective_max_alt_ft,
            checks: [],
            summary_reasons: [`Frozen sortie #${m.id}`],
            overrides: {
              aloft_laanc_status: m.aloft_laanc_status,
              aloft_laanc_ceiling_ft: m.aloft_laanc_ceiling_ft,
              aloft_auth_id: m.aloft_auth_id,
            },
          },
          metar: { primary: { icao: m.primary_icao, raw: m.raw_metar } },
          taf: { taf: m.raw_taf ? { icao: m.secondary_icao || m.primary_icao, raw: m.raw_taf } : null },
          tfr: {},
          airspace: {},
          solar: {},
        };
        const baseChk = m.checklist && Object.keys(m.checklist).length ? { ...m.checklist } : { items: [], risk_assessment: [] };
        if (!baseChk.vo && m.vo_assigned) {
          baseChk.vo = {
            enabled: true,
            name: m.vo_name || "",
            comms: m.vo_comms || "Direct Voice",
            briefed: Boolean(m.vo_briefed),
            items: (baseChk.items || []).filter((i) => i.tab === "vo" || i.id === "d8_vo_brief"),
          };
        }
        renderPrintableBrief({
          brief: snap,
          rpic: m.rpic,
          notes: m.notes,
          loggedAt: m.logged_at,
          checklist: baseChk,
          insurance: {
            required: Boolean(m.ins_required),
            provider: m.ins_provider || "SkyWatch.AI",
            provider_id: m.ins_provider_id || "",
            category: m.ins_category || "",
            underwriter: m.ins_underwriter || "",
            hull_coverage: Number(m.ins_hull_coverage || 0),
            payload_coverage: Number(m.ins_payload_coverage || 0),
            effective_date: m.ins_effective_date || "",
            expiry_date: m.ins_expiry_date || "",
            plan: m.ins_plan || "",
            limit: m.ins_limit || "",
            status: m.ins_status || "pending",
            policy_id: m.ins_policy_id || "",
            window: m.ins_window || "",
            additional_insured: m.ins_additional_insured || "",
            coi_verified: Boolean(m.ins_coi_verified),
            coi_ref: m.ins_coi_ref || "",
            notes: m.ins_notes || "",
          },
          nightOps: {
            enabled: Boolean(m.night_ops_enabled),
            strobe_model: m.night_strobe_model || "3 SM Anti-Collision Strobe",
            strobe_mount: m.night_strobe_mount || "",
            strobe_battery: m.night_strobe_battery || "",
            night_laanc_auth: m.night_laanc_auth || "",
            compliant: Boolean(m.night_ops_compliant),
            completed: m.night_ops_compliant ? 5 : 0,
            total: 5,
            items: [],
          },
          cat1Oop: Boolean(m.cat1_oop),
        });
        window.print();
      } catch (err) {
        onToast(`Unable to load sortie #${id}: ${err.message}`);
      }
    });
  });

  container.querySelectorAll("[data-del-mission]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-del-mission");
      try {
        const res = await deleteMission(id);
        logUiState.missions = res.missions || [];
        onToast(`Deleted mission #${id}`);
        renderMissionLogPanel({ getBrief, onToast, onChecklistSync });
      } catch (err) {
        onToast(err.message);
      }
    });
  });
}
