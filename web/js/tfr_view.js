/** Compact FAA TFR Tracker (<=25 NM Ops Area + Collapsible Regional/National Awareness) & 14 CFR 99.7 */

import { escapeHtml, statusTagClass } from "./weather_view.js?v=91";

let currentFilter = "ALL";
let currentAwarenessTab = "REGIONAL"; // "REGIONAL" | "NATIONAL"
let awarenessExpanded = false;

export function renderTfrPanel(tfr, overrides, onOverrideChange) {
  const countEl = document.getElementById("tfr-national-count");
  const container = document.getElementById("tfr-container");
  if (!container) return;

  if (!tfr || tfr.feed_status === "error") {
    if (countEl) countEl.textContent = "FEED ERROR";
    container.innerHTML = `
      <div class="alert-banner" style="margin:0 0 8px;">
        FAA TFR feed unavailable (${escapeHtml((tfr && tfr.error) || "timeout")}). Verify manually at
        <a href="https://tfr.faa.gov" target="_blank" rel="noopener">tfr.faa.gov</a> or your FAA-approved LAANC USS.
      </div>
    `;
    return;
  }

  const outsideFaa = Boolean(tfr.outside_faa_jurisdiction);
  const regionalRadius = tfr.regional_radius_nm || 150;
  const regionalAll = tfr.regional_tfrs || [];
  const nationalAll = tfr.national_tfrs || [];

  if (countEl) {
    countEl.textContent = outsideFaa
      ? "OUTSIDE FAA · CHECK LOCAL NOTAMS"
      : `${tfr.total_national_tfrs} National · ${regionalAll.length} Nearby`;
  }

  const nsufrHits = tfr.active_nsufr_hits || [];
  const nsufrBannerHtml = nsufrHits.length
    ? `<div class="alert-banner" style="margin:0 0 10px; border-left:4px solid #991b1b; background:#fef2f2; color:#7f1d1d;">
        <div style="font-weight:800; letter-spacing:0.04em; margin-bottom:4px;">NATIONAL DEFENSE AIRSPACE — 14 CFR § 99.7 UAS PROHIBITED (NO-GO)</div>
        ${nsufrHits
          .map((h) => {
            const notamLink = h.related_notam
              ? ` · <a href="${escapeHtml(h.detail_url || `https://tfr.faa.gov/tfr3/?page=detail_${String(h.related_notam).replace(/\//g, "_")}`)}" target="_blank" rel="noopener" style="color:#991b1b; font-weight:700;">FDC ${escapeHtml(h.related_notam)} ↗</a>`
              : "";
            return `<div style="margin-top:4px; font-size:12px;">
              <strong>${escapeHtml(h.notam_id)}</strong>${notamLink}
              · ${escapeHtml(h.proponent || "DOD / DHS")}
              · <span class="mono">${escapeHtml(h.floor || "Surface")} → ${escapeHtml(h.ceiling || "400' AGL")}</span><br>
              <strong>Waiver / Deconfliction POC:</strong> ${escapeHtml(h.poc || "See FAA Domestic Notice / tfr.faa.gov")}
            </div>`;
          })
          .join("")}
        <div style="margin-top:6px; font-size:11px; color:#7f1d1d;">
          Unauthorized UAS are subject to interception, disruption, seizure, or destruction under 49 U.S.C. § 40103(b)(3), 10 U.S.C. § 130i, and 6 U.S.C. § 124n. Prior agency approval is required.
        </div>
      </div>`
    : "";

  const ops = tfr.ops_area_tfrs || [];
  const opsHtml = outsideFaa
    ? `<div class="laanc-warning-box warn-caution" id="tfr-outside-faa-banner" style="margin:0 0 8px; border-left:4px solid var(--caution);">
        <div style="font-weight:800; letter-spacing:0.04em; margin-bottom:4px;">OUTSIDE FAA JURISDICTION — CHECK LOCAL CAA / NOTAMS</div>
        <div>FAA TFRs (tfr.faa.gov) and 14 CFR § 99.7 National Security UAS Flight Restrictions apply only to US airspace and US territories. Zero FAA polygons here does NOT mean foreign airspace is clear — verify official national NOTAMs, restricted/prohibited zones, and temporary security areas with the local CAA before flight.</div>
      </div>`
    : ops.length
    ? `
      <div class="table-scroll">
        <table>
          <thead>
            <tr><th>NOTAM / ID</th><th>Type</th><th>Distance</th><th>Description</th></tr>
          </thead>
          <tbody>
            ${ops
              .map((t) => {
                const badge = t.inside
                  ? `<span class="tag tag-danger">INSIDE (0 NM)</span>`
                  : t.distance_nm <= 5
                  ? `<span class="tag tag-caution">${t.distance_nm} NM</span>`
                  : `<span class="tag tag-info">${t.distance_nm} NM</span>`;
                const typeLabel = t.category === "PROHIBITED" ? "PROHIBITED" : t.is_nsufr ? "99.7 SSI" : t.category;
                const typeCls = t.category === "PROHIBITED" || t.is_nsufr ? "tag-danger" : "tag-info";
                const relLink = t.related_notam
                  ? `<div><a href="${escapeHtml(t.detail_url || `https://tfr.faa.gov/tfr3/?page=detail_${String(t.related_notam).replace(/\//g, "_")}`)}" target="_blank" rel="noopener" class="mono" style="font-size:11px;">FDC ${escapeHtml(t.related_notam)} ↗</a></div>`
                  : "";
                const pocLine = t.poc ? `<div class="muted" style="font-size:11px;"><strong>POC:</strong> ${escapeHtml(t.poc)}</div>` : "";
                return `
                  <tr>
                    <td class="mono"><strong>${escapeHtml(t.notam_id)}</strong>${relLink}</td>
                    <td><span class="tag ${typeCls}">${escapeHtml(typeLabel)}</span></td>
                    <td>${badge}</td>
                    <td>${escapeHtml(t.title)}${pocLine}</td>
                  </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>`
    : `<div class="comparison-note" style="border-left-color: var(--success);"><strong>Ops Area (≤ 25 NM):</strong> CLEAR — No active TFRs within 25 NM of coordinates.</div>`;

  const filters = ["ALL", "SECURITY", "PROHIBITED", "VIP", "HAZARD", "SPACE_OPS", "STADIUM", "PERMANENT"];
  if (!filters.includes(currentFilter)) currentFilter = "ALL";

  const activeSourceList = currentAwarenessTab === "NATIONAL" ? nationalAll : regionalAll;

  const filteredList =
    currentFilter === "ALL"
      ? activeSourceList
      : activeSourceList.filter((t) => (t.category || "").toUpperCase() === currentFilter);

  const awarenessHeading = `<div class="filter-bar" style="margin:6px 0;">
       <button type="button" class="filter-btn ${currentAwarenessTab === "REGIONAL" ? "active" : ""}" data-tfr-tab="REGIONAL">Nearby ≤ ${regionalRadius} NM (${regionalAll.length})</button>
       <button type="button" class="filter-btn ${currentAwarenessTab === "NATIONAL" ? "active" : ""}" data-tfr-tab="NATIONAL">All US National (${tfr.total_national_tfrs})</button>
     </div>`;

  const tableHtml = filteredList.length
    ? `
      <div class="table-scroll table-scroll-capped">
        <table>
          <thead>
            <tr>
              <th>NOTAM</th>
              <th>State</th>
              <th>Category</th>
              <th>Dist</th>
              <th>Description</th>
            </tr>
          </thead>
          <tbody>
            ${filteredList
              .map((t) => {
                const dist = t.inside ? "INSIDE" : t.distance_nm != null ? `${t.distance_nm} NM` : "Scheduled";
                return `
                  <tr>
                    <td class="mono"><strong>${escapeHtml(t.notam_id)}</strong></td>
                    <td class="mono">${escapeHtml(t.state || t.facility || "--")}</td>
                    <td><span class="tag tag-info">${escapeHtml(t.category)}</span></td>
                    <td class="mono">${escapeHtml(dist)}</td>
                    <td>${escapeHtml(t.title)}</td>
                  </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>`
    : `<p class="muted" style="margin:4px 0;">No ${
        currentAwarenessTab === "NATIONAL" ? "US National" : `nearby (≤ ${regionalRadius} NM)`
      } TFRs match filter "${escapeHtml(currentFilter)}".</p>`;

  const stadiumChecked = Boolean(overrides && overrides.stadium_99_7_verified);
  const toggleBtnText = awarenessExpanded
    ? "Hide Regional / National List ▴"
    : `Regional / National TFRs (${regionalAll.length} nearby) ▾`;

  container.innerHTML = `
    ${nsufrBannerHtml}
    ${opsHtml}

    ${
      !outsideFaa
        ? `<label class="toggle-row">
      <input type="checkbox" id="chk-stadium-99-7" ${stadiumChecked ? "checked" : ""}>
      <span>14 CFR 99.7 Stadium Event Verified Clear (no MLB/NFL/NCAA/NASCAR within 3 NM / ±1 hr)</span>
    </label>`
        : ""
    }

    <div class="tfr-embedded-footer">
      <div class="muted" style="font-size:11.5px;">
        Source: <a href="https://tfr.faa.gov" target="_blank" rel="noopener">tfr.faa.gov</a> · FAA NSUFR (14 CFR 99.7) ·
        ${
          outsideFaa
            ? `<span class="tag tag-caution">OUTSIDE FAA</span>`
            : `<span class="tag ${statusTagClass(tfr.inside_active_tfr ? "NO-GO" : tfr.within_5nm_buffer ? "CAUTION" : "GO")}">${
                tfr.inside_nsufr ? "99.7 NO-GO" : tfr.inside_active_tfr ? "INSIDE TFR" : tfr.within_5nm_buffer ? "BUFFER ≤ 5 NM" : "CLEAR"
              }</span>`
        }
      </div>
      <button type="button" id="btn-toggle-tfr-list" class="btn btn-secondary btn-sm">${escapeHtml(toggleBtnText)}</button>
    </div>

    ${
      awarenessExpanded
        ? `<div class="tfr-awareness-drawer">
            ${awarenessHeading}
            <div class="filter-bar" style="margin-bottom:6px;">
              ${filters
                .map(
                  (f) =>
                    `<button type="button" class="filter-btn ${currentFilter === f ? "active" : ""}" data-tfr-filter="${f}">${f.replace("_", " ")}</button>`
                )
                .join("")}
            </div>
            ${tableHtml}
          </div>`
        : ""
    }
  `;

  document.getElementById("btn-toggle-tfr-list")?.addEventListener("click", () => {
    awarenessExpanded = !awarenessExpanded;
    renderTfrPanel(tfr, overrides, onOverrideChange);
  });

  container.querySelectorAll("[data-tfr-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentAwarenessTab = btn.getAttribute("data-tfr-tab") || "REGIONAL";
      renderTfrPanel(tfr, overrides, onOverrideChange);
    });
  });

  container.querySelectorAll("[data-tfr-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentFilter = btn.getAttribute("data-tfr-filter") || "ALL";
      renderTfrPanel(tfr, overrides, onOverrideChange);
    });
  });

  const stadiumBox = document.getElementById("chk-stadium-99-7");
  if (stadiumBox) {
    stadiumBox.addEventListener("change", () => {
      onOverrideChange({ stadium_99_7_verified: stadiumBox.checked });
    });
  }
}
