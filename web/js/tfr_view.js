/** Compact FAA TFR Tracker (<=25 NM Ops Area + Collapsible Regional/National Awareness) & 14 CFR 99.7 */

import { escapeHtml, statusTagClass } from "./weather_view.js?v=81";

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

  const regionalRadius = tfr.regional_radius_nm || 150;
  const regionalAll = tfr.regional_tfrs || [];
  const nationalAll = tfr.national_tfrs || [];

  if (countEl) {
    countEl.textContent = `${tfr.total_national_tfrs} National · ${regionalAll.length} Nearby`;
  }

  const ops = tfr.ops_area_tfrs || [];
  const opsHtml = ops.length
    ? `
      <div class="table-scroll">
        <table>
          <thead>
            <tr><th>NOTAM</th><th>Type</th><th>Distance</th><th>Description</th></tr>
          </thead>
          <tbody>
            ${ops
              .map((t) => {
                const badge = t.inside
                  ? `<span class="tag tag-danger">INSIDE (0 NM)</span>`
                  : t.distance_nm <= 5
                  ? `<span class="tag tag-caution">${t.distance_nm} NM</span>`
                  : `<span class="tag tag-info">${t.distance_nm} NM</span>`;
                return `
                  <tr>
                    <td class="mono"><strong>${escapeHtml(t.notam_id)}</strong></td>
                    <td><span class="tag tag-info">${escapeHtml(t.category)}</span></td>
                    <td>${badge}</td>
                    <td>${escapeHtml(t.title)}</td>
                  </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>`
    : `<div class="comparison-note" style="border-left-color: var(--success);"><strong>Ops Area (≤ 25 NM):</strong> CLEAR — No active TFRs within 25 NM of coordinates.</div>`;

  const filters = ["ALL", "SECURITY", "VIP", "HAZARD", "SPACE_OPS", "STADIUM", "PERMANENT"];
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
    ${opsHtml}

    <label class="toggle-row">
      <input type="checkbox" id="chk-stadium-99-7" ${stadiumChecked ? "checked" : ""}>
      <span>14 CFR 99.7 Stadium Event Verified Clear (no MLB/NFL/NCAA/NASCAR within 3 NM / ±1 hr)</span>
    </label>

    <div class="tfr-embedded-footer">
      <div class="muted" style="font-size:11.5px;">
        Source: <a href="https://tfr.faa.gov" target="_blank" rel="noopener">tfr.faa.gov</a> ·
        <span class="tag ${statusTagClass(tfr.inside_active_tfr ? "NO-GO" : tfr.within_5nm_buffer ? "CAUTION" : "GO")}">${
          tfr.inside_active_tfr ? "INSIDE TFR" : tfr.within_5nm_buffer ? "BUFFER ≤ 5 NM" : "CLEAR"
        }</span>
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
