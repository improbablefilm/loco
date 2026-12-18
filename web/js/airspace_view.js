/** Airspace UASFM preview, Multi-Provider FAA LAANC USS workflow, and decision overrides */

import {
  ACTIVE_LAANC_PROVIDERS,
  DISCONTINUED_LAANC_PROVIDERS,
  LAANC_CATALOG_META,
  LAANC_TIER_GROUPS,
  detectClientPlatform,
  getCompatibleFcProviders,
  getLaancProviderById,
} from "./laanc_providers.js?v=90";
import { escapeHtml } from "./weather_view.js?v=90";

const LAANC_PREF_KEY = "uas_loco_laanc_v2";

function loadLaancPrefs() {
  const defaults = {
    default_provider_id: "aloft",
    provider_id: "aloft",
    auth_type: "NRT",
    grid_reference: "",
    waiver_shared: false,
    sgi_number: "",
    filed_by: "",
    show_compare: false,
  };
  try {
    const raw = localStorage.getItem(LAANC_PREF_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      ...defaults,
      ...(parsed && typeof parsed === "object" ? parsed : {}),
    };
  } catch {
    return defaults;
  }
}

function saveLaancPrefs(prefs) {
  try {
    localStorage.setItem(LAANC_PREF_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}

export function getLaancSummary() {
  const prefs = loadLaancPrefs();
  const prov = getLaancProviderById(prefs.provider_id || prefs.default_provider_id);
  return {
    provider_id: prov.id,
    provider_name: prov.name,
    default_provider_id: prefs.default_provider_id || "aloft",
    auth_type: (prefs.auth_type || "NRT").toUpperCase(),
    grid_reference: prefs.grid_reference || "",
    waiver_shared: Boolean(prefs.waiver_shared),
    sgi_number: prefs.sgi_number || "",
    filed_by: prefs.filed_by || "",
  };
}

function buildCapabilityChips(prov) {
  const chips = [
    { label: "107 NRT", ok: Boolean(prov.part107_nrt) },
    { label: "107 FC", ok: Boolean(prov.part107_fc) },
    { label: "B4UFLY", ok: Boolean(prov.b4ufly) },
    { label: "iOS", ok: Boolean(prov.ios) },
    { label: "Android", ok: Boolean(prov.android) },
    { label: "Web", ok: Boolean(prov.desktop) },
    { label: "Rec", ok: Boolean(prov.recreational) },
  ];
  if (prov.sgi) chips.push({ label: "Digital SGI", ok: true, special: true });
  if (prov.waiver_management === "advanced") chips.push({ label: "Waiver Share", ok: true, special: true });

  return chips
    .map((c) => {
      const cls = c.special ? "cap-special" : c.ok ? "cap-yes" : "cap-no";
      const mark = c.ok ? "✓" : "✕";
      return `<span class="laanc-cap-chip ${cls}">${mark} ${escapeHtml(c.label)}</span>`;
    })
    .join("");
}

function buildProviderOptionsHtml(selectedId) {
  const groups = [1, 2, 3].map((tier) => {
    const items = ACTIVE_LAANC_PROVIDERS.filter((p) => p.tier === tier);
    const opts = items
      .map((p) => {
        const flags = [p.part107_fc ? "NRT+FC" : "NRT only"];
        if (p.b4ufly) flags.push("B4UFLY");
        if (p.sgi) flags.push("SGI");
        if (p.waiver_management === "advanced") flags.push("Waivers");
        if (!p.ios && !p.android) flags.push("Web only");
        else if (p.ios && !p.android && !p.desktop) flags.push("iOS only");
        else if (!p.desktop) flags.push("Mobile only");
        return `<option value="${escapeHtml(p.id)}" ${selectedId === p.id ? "selected" : ""}>${escapeHtml(p.name)} — ${escapeHtml(flags.join(" · "))}</option>`;
      })
      .join("");
    return `<optgroup label="${escapeHtml(LAANC_TIER_GROUPS[tier])}">${opts}</optgroup>`;
  });

  const legacyOpts = DISCONTINUED_LAANC_PROVIDERS.map(
    (p) =>
      `<option value="${escapeHtml(p.id)}" ${selectedId === p.id ? "selected" : ""}>${escapeHtml(p.name)} — DISCONTINUED (${escapeHtml(p.discontinued_date || "Legacy")})</option>`
  ).join("");
  groups.push(`<optgroup label="Discontinued / Legacy Reference">${legacyOpts}</optgroup>`);
  return groups.join("");
}

function buildCompareTableHtml(selectedId) {
  const compareProviders = ACTIVE_LAANC_PROVIDERS.filter((p) => p.tier === 1 || p.tier === 2);
  const badge = (yes) =>
    yes ? `<span class="tag tag-success">YES</span>` : `<span class="tag tag-danger">NO</span>`;
  const rows = compareProviders
    .map(
      (p) => `
      <tr class="${p.id === selectedId ? "laanc-row-active" : ""}">
        <td>
          <strong>${escapeHtml(p.name)}</strong>
          <div class="muted" style="font-size:10px;">Tier ${p.tier}${p.premium_price ? ` · ${escapeHtml(p.premium_price)}` : " · Free"}</div>
        </td>
        <td>${badge(p.part107_nrt)}</td>
        <td>${badge(p.part107_fc)}</td>
        <td>${badge(p.b4ufly)}</td>
        <td>${badge(p.ios)}</td>
        <td>${badge(p.android)}</td>
        <td>${badge(p.desktop)}</td>
        <td>${badge(p.recreational)}</td>
        <td>
          <button type="button" class="btn btn-secondary btn-sm" data-select-laanc-prov="${escapeHtml(p.id)}">${
        p.id === selectedId ? "Active" : "Select"
      }</button>
        </td>
      </tr>`
    )
    .join("");

  return `
    <div class="laanc-compare-wrap">
      <div class="laanc-compare-meta">
        <span><strong>FAA UAS Data Exchange (Tier 1 &amp; 2)</strong> · ${LAANC_CATALOG_META.airports_covered} Airports</span>
        <span class="mono muted">FAA Table: ${escapeHtml(LAANC_CATALOG_META.faa_last_updated)}</span>
      </div>
      <div class="table-scroll">
        <table class="laanc-compare-table">
          <thead>
            <tr>
              <th>Provider</th>
              <th>NRT</th>
              <th>FC</th>
              <th>B4UFLY</th>
              <th>iOS</th>
              <th>Android</th>
              <th>Web</th>
              <th>Rec</th>
              <th></th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>
  `;
}

export function renderAirspaceAndSolar(airspace, _solar, overrides, onOverrideChange, onToast) {
  const tagEl = document.getElementById("airspace-surface-tag");
  const container = document.getElementById("airspace-container");
  if (!container) return;

  const prefs = loadLaancPrefs();
  const ov = overrides || {};
  const providerId = (ov.laanc_provider_id || prefs.provider_id || prefs.default_provider_id || "aloft").toLowerCase();
  const prov = getLaancProviderById(providerId);

  const air = airspace || {};
  const outsideFaa = Boolean(air.outside_faa_jurisdiction);
  const aloftMeta = air.aloft || {};
  const laancReq = Boolean(air.laanc_likely_required);
  const currentStatus = (ov.aloft_laanc_status || "unverified").toLowerCase();
  const currentCeil = ov.aloft_laanc_ceiling_ft != null ? ov.aloft_laanc_ceiling_ft : "";
  const currentAuth = ov.aloft_auth_id || "";
  const authType = (ov.laanc_auth_type || prefs.auth_type || "NRT").toUpperCase();

  const defaultGridHint =
    air.uasfm_grids && air.uasfm_grids.length && air.uasfm_grids[0].airports && air.uasfm_grids[0].airports.length
      ? `${air.uasfm_grids[0].airports[0].id}-${air.uasfm_grids[0].ceiling_ft}`
      : "";
  const currentGridRef = ov.laanc_grid_reference || "";
  const waiverShared = ov.laanc_waiver_shared != null ? Boolean(ov.laanc_waiver_shared) : Boolean(prefs.waiver_shared);
  const sgiNumber = ov.laanc_sgi_number || "";
  const filedBy = ov.laanc_filed_by != null ? ov.laanc_filed_by : prefs.filed_by || "";

  if (tagEl) {
    if (outsideFaa) {
      tagEl.className = "tag tag-caution";
      tagEl.textContent = "OUTSIDE FAA";
    } else if (prov.status === "discontinued") {
      tagEl.className = "tag tag-danger";
      tagEl.textContent = "LEGACY / BLOCKED";
    } else if (air.status === "degraded") {
      tagEl.className = "tag tag-caution";
      tagEl.textContent = "VERIFY LAANC";
    } else if (currentStatus === "approved" || currentStatus === "sgi") {
      tagEl.className = "tag tag-success";
      tagEl.textContent = `${prov.name.toUpperCase()} · ${currentStatus === "sgi" ? "SGI" : authType}`;
    } else if (laancReq) {
      tagEl.className = "tag tag-caution";
      tagEl.textContent = air.uasfm_ceiling_ft != null ? `UASFM ${air.uasfm_ceiling_ft} FT` : "LAANC REQ";
    } else {
      tagEl.className = "tag tag-success";
      tagEl.textContent = "CLASS G";
    }
  }

  const outsideFaaBannerHtml = outsideFaa
    ? `<div class="laanc-warning-box warn-caution" id="airspace-outside-faa-banner" style="margin-bottom:10px; border-left:4px solid var(--caution);">
        <div style="font-weight:800; letter-spacing:0.04em; margin-bottom:4px;">OUTSIDE FAA JURISDICTION — CHECK LOCAL CAA / NOTAMS</div>
        <div>Coordinates are outside the United States and US territories. FAA Class Airspace, UASFM grids, and LAANC authorizations do not cover foreign airspace. Do not treat this location as uncontrolled Class G — verify airspace class, altitude limits, and flight permissions with the local national aviation authority (e.g., EASA, UK CAA, Transport Canada, AFAC, CASA).</div>
      </div>`
    : "";

  const uasfmHtml = outsideFaa
    ? `<div class="muted"><strong>UASFM Grid:</strong> Not applicable outside US FAA jurisdiction. Check your national aviation authority map.</div>`
    : air.uasfm_grids && air.uasfm_grids.length
      ? air.uasfm_grids
          .map((g) => {
            const apts = (g.airports || []).map((a) => `${a.id} Class ${a.class}`).join(", ");
            return `<div class="muted"><strong>UASFM Grid:</strong> Ceiling <strong>${g.ceiling_ft} ft AGL</strong> (${escapeHtml(
              apts || "Controlled"
            )}; eff ${escapeHtml(g.map_effective || "--")})</div>`;
          })
          .join("")
      : `<div class="muted"><strong>UASFM Grid:</strong> Coordinates outside LAANC grid polygons. Verify B4UFLY prior to flight.</div>`;

  const shelvesHtml =
    air.overlying_shelves && air.overlying_shelves.length
      ? `<div class="muted" style="margin-top:4px;"><strong>Overlying Shelves (&gt; 400 ft AGL):</strong> ${air.overlying_shelves
          .map((s) => `${escapeHtml(s.name)} (${escapeHtml(s.lower)} – ${escapeHtml(s.upper)})`)
          .join("; ")}</div>`
      : "";

  const fcNeeded =
    authType === "FC" ||
    (laancReq && air.uasfm_ceiling_ft === 0 && currentStatus !== "class_g" && currentStatus !== "sgi") ||
    (laancReq &&
      air.uasfm_ceiling_ft != null &&
      currentCeil !== "" &&
      Number(currentCeil) > Number(air.uasfm_ceiling_ft) &&
      currentStatus !== "class_g");

  const clientPlatform = detectClientPlatform();
  const warnings = [];
  if (prov.status === "discontinued") {
    warnings.push({
      level: "danger",
      title: `DISCONTINUED PROVIDER — ${prov.name}`,
      text: `${prov.discontinued_note || "Consumer LAANC shut down 22 June 2023."} Switch to an active FAA-approved USS below.`,
      switchIds: ["aloft", "uasidekick", "airspace_link", "avision"],
    });
  } else if (fcNeeded && !prov.part107_fc) {
    warnings.push({
      level: "danger",
      title: "FURTHER COORDINATION (FC) NOT SUPPORTED",
      text: `This operation requires Further Coordination (FC) — above UASFM grid or 0 ft grid — and ${prov.name} supports NRT only per FAA table. Switch provider for this filing:`,
      switchIds: getCompatibleFcProviders()
        .slice(0, 5)
        .map((p) => p.id),
    });
  }

  if (prov.status === "active") {
    if (clientPlatform !== "desktop" && !prov.ios && !prov.android && prov.desktop) {
      warnings.push({
        level: "caution",
        title: "DESKTOP / WEB ONLY PROVIDER",
        text: `${prov.name} has no native iOS or Android app per FAA table (${clientPlatform.toUpperCase()} detected). Use responsive browser or choose a mobile-enabled USS.`,
        switchIds: [],
      });
    } else if (clientPlatform === "android" && !prov.android && prov.ios) {
      warnings.push({
        level: "caution",
        title: "iOS ONLY PROVIDER",
        text: `${prov.name} is iOS-only per FAA table (no Android or desktop). Switch to a cross-platform USS:`,
        switchIds: ["aloft", "uasidekick", "airspace_link"],
      });
    } else if (clientPlatform === "desktop" && !prov.desktop) {
      warnings.push({
        level: "caution",
        title: "MOBILE APP ONLY PROVIDER",
        text: `${prov.name} has no desktop web portal per FAA table — file LAANC from iOS/Android or select a web-capable USS.`,
        switchIds: [],
      });
    }
    if (prov.id === "flyfreely") {
      warnings.push({
        level: "caution",
        title: "PART 107 ONLY · NO B4UFLY",
        text: "FlyFreely supports commercial Part 107 waivers & LAANC (web only), but does not support recreational LAANC or B4UFLY awareness checks.",
        switchIds: [],
      });
    } else if (prov.id === "wing") {
      warnings.push({
        level: "caution",
        title: "OPEN SKY REGIONAL CAVEAT",
        text: "Verify Wing OpenSky app availability in your US app store before relying on it as primary.",
        switchIds: [],
      });
    }
  }

  const warningsHtml = warnings
    .map(
      (w) => `
      <div class="laanc-warning-box warn-${w.level}">
        <div><strong>${escapeHtml(w.title)}:</strong> ${escapeHtml(w.text)}</div>
        ${
          w.switchIds && w.switchIds.length
            ? `<div class="laanc-quick-switch">
                <span>Quick switch:</span>
                ${w.switchIds
                  .map((id) => {
                    const target = getLaancProviderById(id);
                    return `<button type="button" class="btn btn-secondary btn-sm" data-switch-laanc="${escapeHtml(
                      target.id
                    )}">${escapeHtml(target.name)}</button>`;
                  })
                  .join("")}
              </div>`
            : ""
        }
      </div>`
    )
    .join("");

  const showSgiField = prov.id === "uasidekick" || authType === "SGI" || currentStatus === "sgi";
  const showWaiverField = prov.id === "flyfreely";
  const showFiledBy = Boolean(prov.team_multi_pilot);
  const isDefault = prefs.default_provider_id === prov.id;

  container.innerHTML = `
    ${outsideFaaBannerHtml}
    <div class="laanc-airspace-summary">
      <div class="laanc-req-row">
        <div><strong>Surface Airspace:</strong> ${escapeHtml(air.surface_summary || "Unknown")}</div>
        ${
          outsideFaa
            ? `<span class="tag tag-caution">FAA LAANC: N/A (NON-US)</span>`
            : `<span class="tag ${laancReq ? "tag-caution" : "tag-success"}">LAANC REQUIRED: ${
                laancReq ? "YES" : "NO (CLASS G)"
              }</span>`
        }
      </div>
      ${uasfmHtml}
      ${shelvesHtml}
    </div>

    <div class="laanc-provider-card">
      <div class="laanc-provider-bar">
        <div style="flex:1 1 230px;">
          <label class="field-label" for="laanc-provider-select">Primary LAANC Provider (FAA-Approved USS)</label>
          <select id="laanc-provider-select" style="width:100%;">
            ${buildProviderOptionsHtml(prov.id)}
          </select>
        </div>
        <div class="laanc-action-row">
          <button type="button" id="btn-set-laanc-default" class="btn btn-secondary btn-sm" ${
            isDefault || prov.status === "discontinued" ? "disabled" : ""
          }>${isDefault ? "Default ★" : "Set as Default"}</button>
          <button type="button" id="btn-copy-aloft-coords" class="btn btn-secondary btn-sm">Copy Coords</button>
          ${
            prov.laanc_url
              ? `<a href="${escapeHtml(prov.laanc_url)}" target="_blank" rel="noopener" class="btn btn-aloft btn-sm">File LAANC ↗</a>`
              : `<button type="button" class="btn btn-secondary btn-sm" disabled>Discontinued</button>`
          }
          ${
            prov.website
              ? `<a href="${escapeHtml(prov.website)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">Portal ↗</a>`
              : ""
          }
        </div>
      </div>

      <div class="laanc-provider-meta">
        <div>
          <strong>${escapeHtml(prov.name)}</strong>
          ${prov.tier ? `<span class="tag tag-info">TIER ${prov.tier}</span>` : `<span class="tag tag-danger">LEGACY</span>`}
          ${prov.free_laanc ? `<span class="tag tag-success">FREE LAANC</span>` : ""}
          <span class="muted" style="margin-left:6px;">${escapeHtml(prov.market_position || "")}</span>
        </div>
        <span class="mono muted" style="font-size:11.5px;">${escapeHtml(aloftMeta.copy_coords || "")}</span>
      </div>

      <div class="laanc-cap-chips">${buildCapabilityChips(prov)}</div>
      ${
        prov.premium_price
          ? `<div class="muted" style="font-size:11.5px; margin-top:6px;"><strong>Paid Tier:</strong> ${escapeHtml(
              prov.premium_price
            )}${prov.cross_platform_sync && prov.cross_platform_sync.length ? ` · Sync: ${escapeHtml(prov.cross_platform_sync.join(", "))}` : ""}</div>`
          : ""
      }

      ${warningsHtml}

      <div class="laanc-form-grid">
        <div>
          <label class="field-label" for="aloft-status-select">Authorization Status</label>
          <select id="aloft-status-select" style="width:100%;">
            <option value="unverified" ${currentStatus === "unverified" ? "selected" : ""}>Unverified / Not Filed</option>
            <option value="class_g" ${currentStatus === "class_g" || currentStatus === "not_required" ? "selected" : ""}>Not Required (Class G)</option>
            <option value="approved" ${currentStatus === "approved" ? "selected" : ""}>LAANC Approved</option>
            <option value="pending" ${currentStatus === "pending" ? "selected" : ""}>LAANC Pending</option>
            <option value="denied" ${currentStatus === "denied" ? "selected" : ""}>LAANC Denied</option>
            <option value="sgi" ${currentStatus === "sgi" ? "selected" : ""}>SGI Authorized (Emergency / Public Safety)</option>
          </select>
        </div>
        <div>
          <label class="field-label" for="laanc-auth-type-select">Auth Type</label>
          <select id="laanc-auth-type-select" style="width:100%;">
            <option value="NRT" ${authType === "NRT" ? "selected" : ""}>NRT — Near Real-Time (≤ Grid)</option>
            <option value="FC" ${authType === "FC" ? "selected" : ""}>FC — Further Coordination (&gt; Grid / 0 ft)</option>
            <option value="SGI" ${authType === "SGI" ? "selected" : ""}>SGI — Special Govt Interest</option>
          </select>
        </div>
        <div>
          <label class="field-label" for="aloft-ceiling-input">Approved Alt (ft AGL)</label>
          <input id="aloft-ceiling-input" type="number" min="0" max="400" step="50" value="${escapeHtml(
            currentCeil
          )}" placeholder="${air.uasfm_ceiling_ft != null ? `Grid ${air.uasfm_ceiling_ft}` : "e.g. 200"}" style="width:100%;">
        </div>
        <div>
          <label class="field-label" for="aloft-auth-input">Auth # / Confirmation ID</label>
          <input id="aloft-auth-input" type="text" value="${escapeHtml(currentAuth)}" placeholder="e.g. LA-2026-..." style="width:100%;">
        </div>
        <div>
          <label class="field-label" for="laanc-grid-input">UASFM Grid Reference</label>
          <input id="laanc-grid-input" type="text" value="${escapeHtml(currentGridRef)}" placeholder="${escapeHtml(
    defaultGridHint || "e.g. KDEN-200"
  )}" style="width:100%;">
        </div>
        ${
          showSgiField
            ? `<div>
                <label class="field-label" for="laanc-sgi-input">FAA SGI Waiver # (UASidekick)</label>
                <input id="laanc-sgi-input" type="text" value="${escapeHtml(sgiNumber)}" placeholder="e.g. SGI-2026-001" style="width:100%;">
              </div>`
            : showFiledBy
            ? `<div>
                <label class="field-label" for="laanc-filed-by-input">Filed By (Team / Dispatcher)</label>
                <input id="laanc-filed-by-input" type="text" value="${escapeHtml(filedBy)}" placeholder="Optional team member" style="width:100%;">
              </div>`
            : `<div></div>`
        }
      </div>

      ${
        showWaiverField
          ? `<label class="laanc-waiver-check">
              <input type="checkbox" id="laanc-waiver-shared" ${waiverShared ? "checked" : ""}>
              <span>Operating under <strong>FlyFreely Shared Waiver</strong> — confirm delegated waiver authority &amp; conditions prior to takeoff</span>
            </label>`
          : ""
      }

      <div class="laanc-form-footer">
        <button type="button" id="btn-toggle-laanc-compare" class="btn btn-secondary btn-sm">${
          prefs.show_compare ? "Hide Comparison Matrix" : "Compare FAA Providers (Tier 1 & 2)"
        }</button>
        <button type="button" id="btn-apply-aloft" class="btn btn-primary btn-sm">Apply LAANC to Decision</button>
      </div>
    </div>

    ${prefs.show_compare ? buildCompareTableHtml(prov.id) : ""}
  `;

  const gatherFormPatch = (overrideProviderId = null) => {
    const chosenProvId = overrideProviderId || document.getElementById("laanc-provider-select")?.value || prov.id;
    const status = document.getElementById("aloft-status-select")?.value || currentStatus;
    const nextAuthType = document.getElementById("laanc-auth-type-select")?.value || authType;
    const ceilRaw = document.getElementById("aloft-ceiling-input")?.value.trim() || "";
    const authId = document.getElementById("aloft-auth-input")?.value.trim() || "";
    const gridRef = document.getElementById("laanc-grid-input")?.value.trim() || "";
    const sgiInput = document.getElementById("laanc-sgi-input")?.value.trim() ?? sgiNumber;
    const filedByInput = document.getElementById("laanc-filed-by-input")?.value.trim() ?? filedBy;
    const sharedChk = document.getElementById("laanc-waiver-shared");
    const nextWaiverShared = sharedChk ? Boolean(sharedChk.checked) : chosenProvId === "flyfreely" ? waiverShared : false;

    const latestPrefs = loadLaancPrefs();
    latestPrefs.provider_id = chosenProvId;
    latestPrefs.auth_type = nextAuthType;
    latestPrefs.grid_reference = gridRef;
    latestPrefs.waiver_shared = nextWaiverShared;
    latestPrefs.sgi_number = sgiInput;
    latestPrefs.filed_by = filedByInput;
    saveLaancPrefs(latestPrefs);

    return {
      aloft_laanc_status: status,
      aloft_laanc_ceiling_ft: ceilRaw === "" ? null : Number(ceilRaw),
      aloft_auth_id: authId || null,
      laanc_provider_id: chosenProvId,
      laanc_auth_type: nextAuthType,
      laanc_grid_reference: gridRef || null,
      laanc_waiver_shared: nextWaiverShared,
      laanc_sgi_number: sgiInput || null,
      laanc_filed_by: filedByInput || null,
    };
  };

  document.getElementById("laanc-provider-select")?.addEventListener("change", (e) => {
    const nextId = e.target.value;
    const patch = gatherFormPatch(nextId);
    onOverrideChange(patch);
  });

  document.getElementById("btn-set-laanc-default")?.addEventListener("click", () => {
    const latest = loadLaancPrefs();
    latest.default_provider_id = prov.id;
    latest.provider_id = prov.id;
    saveLaancPrefs(latest);
    if (onToast) onToast(`Default LAANC provider set to ${prov.name}`);
    renderAirspaceAndSolar(airspace, _solar, overrides, onOverrideChange, onToast);
  });

  document.getElementById("btn-copy-aloft-coords")?.addEventListener("click", async () => {
    const txt = aloftMeta.copy_coords || "";
    try {
      await navigator.clipboard.writeText(txt);
      if (onToast) onToast(`Copied ${txt} for ${prov.name}`);
    } catch {
      if (onToast) onToast(`Coords: ${txt}`);
    }
  });

  document.getElementById("btn-apply-aloft")?.addEventListener("click", () => {
    onOverrideChange(gatherFormPatch());
  });

  document.getElementById("laanc-auth-type-select")?.addEventListener("change", () => {
    onOverrideChange(gatherFormPatch());
  });

  container.querySelectorAll("[data-switch-laanc], [data-select-laanc-prov]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-switch-laanc") || btn.getAttribute("data-select-laanc-prov");
      if (!targetId) return;
      const patch = gatherFormPatch(targetId);
      const targetProv = getLaancProviderById(targetId);
      if (onToast) onToast(`Switched LAANC provider to ${targetProv.name}`);
      onOverrideChange(patch);
    });
  });

  document.getElementById("btn-toggle-laanc-compare")?.addEventListener("click", () => {
    const latest = loadLaancPrefs();
    latest.show_compare = !latest.show_compare;
    saveLaancPrefs(latest);
    renderAirspaceAndSolar(airspace, _solar, overrides, onOverrideChange, onToast);
  });
}
