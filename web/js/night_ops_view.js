/** Night & Civil Twilight Operations — 14 CFR § 107.29 Strobe & Readiness Section */

import { escapeHtml } from "./weather_view.js?v=88";

const STORAGE_KEY = "uas_ifp_night_ops_v1";

export const STROBE_MOUNT_OPTIONS = [
  "Top Center — 360° White Strobe",
  "Top + Rear (White / Red / Green)",
  "Dual Arms (Red / Green) + Top White",
  "Top + Belly Dual Strobe",
];

export const STROBE_BATTERY_OPTIONS = [
  "100% — Fully Charged",
  "75%+ — Verified",
  "50%+ — Short Sortie Only",
  "Needs Charge",
];

export const NIGHT_CHECK_ITEMS = [
  {
    id: "night_training",
    title: "§ 107.29(a)(1) Night Knowledge / Recurrent Training",
    desc: "RPIC completed initial Part 107 test or updated FAA recurrent training (post-Apr 6, 2021) covering night ops & vision.",
  },
  {
    id: "night_strobe_3sm",
    title: "§ 107.29(a)(2) 3 SM Anti-Collision Strobe & Flash Rate",
    desc: "Anti-collision strobe powered ON, verified visible ≥ 3 statute miles with collision-avoidance flash rate (never extinguished in flight).",
  },
  {
    id: "night_mount_weight",
    title: "Strobe Placement, Battery & Weight / CG Check",
    desc: "Strobe unobstructed by airframe/gimbal, battery charged, attachment secure, and MTOW / CG & Remote ID verified.",
  },
  {
    id: "night_recon_vlos",
    title: "Daylight Site Recon & Night VLOS (§ 107.31)",
    desc: "Unlit obstacles (wires, towers, trees), lighted emergency landing zone, and unaided VLOS / orientation plan verified (VO recommended).",
  },
  {
    id: "night_laanc_auth",
    title: "Night Airspace Authorization (§ 107.41)",
    desc: "Confirmed Class G or active night-valid LAANC / FAA DroneZone authorization for twilight/night operating window.",
  },
];

function defaultState() {
  return {
    enabled: false,
    strobe_model: "3 SM Anti-Collision Strobe",
    strobe_mount: STROBE_MOUNT_OPTIONS[0],
    strobe_battery: STROBE_BATTERY_OPTIONS[0],
    night_laanc_auth: "",
    checked: {},
  };
}

function normalizeState(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== "object") return base;
  return {
    enabled: Boolean(raw.enabled),
    strobe_model: typeof raw.strobe_model === "string" ? raw.strobe_model : base.strobe_model,
    strobe_mount: STROBE_MOUNT_OPTIONS.includes(raw.strobe_mount) ? raw.strobe_mount : base.strobe_mount,
    strobe_battery: STROBE_BATTERY_OPTIONS.includes(raw.strobe_battery) ? raw.strobe_battery : base.strobe_battery,
    night_laanc_auth: typeof raw.night_laanc_auth === "string" ? raw.night_laanc_auth : "",
    checked: raw.checked && typeof raw.checked === "object" ? raw.checked : {},
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return normalizeState(JSON.parse(raw));
  } catch {
    // Ignore corrupt localStorage
  }
  return defaultState();
}

function saveState(st) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(st));
  } catch {
    // Ignore storage quota errors
  }
}

export function getNightOpsSummary() {
  const st = loadState();
  const items = NIGHT_CHECK_ITEMS.map((item) => {
    const ts = st.checked[item.id] || null;
    return {
      id: item.id,
      title: item.title,
      desc: item.desc,
      checked: Boolean(ts),
      checked_at: ts,
    };
  });
  const completed = items.filter((i) => i.checked).length;
  const total = NIGHT_CHECK_ITEMS.length;
  const compliant = Boolean(st.enabled && completed === total);
  return {
    enabled: Boolean(st.enabled),
    strobe_model: (st.strobe_model || "").trim() || "3 SM Anti-Collision Strobe",
    strobe_mount: st.strobe_mount,
    strobe_battery: st.strobe_battery,
    night_laanc_auth: (st.night_laanc_auth || "").trim(),
    completed,
    total,
    compliant,
    items,
  };
}

export function syncNightOpsFromOverride(isCompliant) {
  const next = loadState();
  if (isCompliant) {
    next.enabled = true;
    const now = new Date().toISOString();
    NIGHT_CHECK_ITEMS.forEach((i) => {
      if (!next.checked[i.id]) next.checked[i.id] = now;
    });
  } else {
    next.enabled = false;
  }
  saveState(next);
  return getNightOpsSummary();
}

function fmtShortUtc(isoStr) {
  if (!isoStr) return "";
  return isoStr.slice(11, 16) + "Z";
}

function updateHeaderBadge(summary, solar) {
  const badge = document.getElementById("night-ops-status-badge");
  if (!badge) return;
  const phase = String((solar && solar.phase) || "");
  if (summary.enabled && summary.compliant) {
    badge.className = "tag tag-success";
    badge.textContent = `107.29 COMPLIANT (${summary.completed}/${summary.total})`;
  } else if (summary.enabled) {
    badge.className = "tag tag-caution";
    badge.textContent = `NIGHT OPS OPEN (${summary.completed}/${summary.total})`;
  } else if (solar && !solar.within_107_29_daylight) {
    badge.className = "tag tag-danger";
    badge.textContent = "NIGHT — 107.29 REQ";
  } else if (phase.includes("TWILIGHT")) {
    badge.className = "tag tag-caution";
    badge.textContent = "TWILIGHT — STROBE REQ";
  } else {
    badge.className = "tag tag-info";
    badge.textContent = "DAYLIGHT / N/A";
  }
}

export function renderNightOpsPanel({ brief, onComplianceChange, onChange } = {}) {
  const container = document.getElementById("night-ops-container");
  const tzEl = document.getElementById("night-ops-tz-tag");
  const solar = brief?.solar || null;
  const st = loadState();
  const summary = getNightOpsSummary();

  updateHeaderBadge(summary, solar);
  if (tzEl) tzEl.textContent = (solar && solar.timezone) || "";
  if (!container) return;

  const phase = String((solar && solar.phase) || "DAYLIGHT");
  const isTwilight = phase.includes("TWILIGHT");
  const isNight = Boolean(solar && !solar.within_107_29_daylight);
  const solarTagCls = isNight ? "tag-danger" : isTwilight ? "tag-caution" : "tag-success";
  const civilBeginTxt = solar?.civil_twilight_begin?.local || solar?.civil_twilight_begin?.et || "--";
  const sunriseTxt = solar?.sunrise?.local || solar?.sunrise?.et || "--";
  const sunsetTxt = solar?.sunset?.local || solar?.sunset?.et || "--";
  const civilEndTxt = solar?.civil_twilight_end?.local || solar?.civil_twilight_end?.et || "--";

  const windowNote = solar
    ? solar.within_107_29_daylight
      ? solar.minutes_to_twilight_end != null
        ? `Legal 14 CFR § 107.29 daylight / civil twilight window open (${solar.minutes_to_twilight_end} min remaining until civil twilight end).`
        : "Within 14 CFR § 107.29 daylight / civil twilight operating window."
      : summary.compliant
      ? "Night / twilight window active — 14 CFR § 107.29 compliance confirmed (3 SM anti-collision strobe + recurrent training)."
      : "Outside 14 CFR § 107.29 civil twilight — enable Night Ops below & complete all 5 items before launch."
    : "Run L.O.C.O. above to load live solar elevation, sunrise/sunset, and civil twilight timing.";

  const solarStripHtml = solar
    ? `
      <div class="solar-strip">
        <div class="solar-cell">
          <span class="solar-cell-label">Phase</span>
          <span class="solar-cell-val"><span class="tag ${solarTagCls}">${escapeHtml(phase.replace("_", " "))}</span></span>
        </div>
        <div class="solar-cell">
          <span class="solar-cell-label">Solar Elevation</span>
          <span class="solar-cell-val">${solar.solar_elevation_deg}&deg;</span>
        </div>
        <div class="solar-cell">
          <span class="solar-cell-label">Civil Begin</span>
          <span class="solar-cell-val">${escapeHtml(civilBeginTxt)}</span>
        </div>
        <div class="solar-cell">
          <span class="solar-cell-label">Sunrise</span>
          <span class="solar-cell-val">${escapeHtml(sunriseTxt)}</span>
        </div>
        <div class="solar-cell">
          <span class="solar-cell-label">Sunset</span>
          <span class="solar-cell-val">${escapeHtml(sunsetTxt)}</span>
        </div>
        <div class="solar-cell">
          <span class="solar-cell-label">Civil End</span>
          <span class="solar-cell-val">${escapeHtml(civilEndTxt)}</span>
        </div>
      </div>
      <div class="comparison-note" style="margin-bottom:8px; border-left-color: ${
        solar.within_107_29_daylight ? "var(--success)" : summary.compliant ? "var(--info)" : "var(--danger)"
      };">${escapeHtml(windowNote)}</div>
    `
    : `<div class="comparison-note" style="margin-bottom:8px; border-left-color: var(--border-strong);">${escapeHtml(windowNote)}</div>`;

  const soloAlertBorder = isNight
    ? "border-left-color: var(--danger);"
    : isTwilight
    ? "border-left-color: var(--caution);"
    : "";

  const bodyHtml = !st.enabled
    ? `
      <div class="vo-solo-note" style="${soloAlertBorder}">
        <p><strong>Daylight Ops (Sunrise – Sunset):</strong> Anti-collision strobe is optional during standard daylight ops.</p>
        <p class="muted" style="margin-top:6px;">Toggle ON before launching into <strong>Civil Twilight</strong> or <strong>Night</strong> (14 CFR § 107.29) to log your 3 SM strobe hardware, mount/battery verification, night LAANC authorization, and auto-sync compliance to the Decision Engine.</p>
      </div>
    `
    : `
      <div class="night-ops-grid">
        <div class="input-group">
          <label for="night-strobe-model">Strobe Model / Spec</label>
          <input id="night-strobe-model" type="text" value="${escapeHtml(st.strobe_model)}" placeholder="e.g. Lume Cube Strobe (3+ SM)">
        </div>
        <div class="input-group">
          <label for="night-strobe-mount">Mount Position</label>
          <select id="night-strobe-mount">
            ${STROBE_MOUNT_OPTIONS.map((opt) => `<option value="${escapeHtml(opt)}" ${st.strobe_mount === opt ? "selected" : ""}>${escapeHtml(opt)}</option>`).join("")}
          </select>
        </div>
        <div class="input-group">
          <label for="night-strobe-battery">Strobe Battery Status</label>
          <select id="night-strobe-battery">
            ${STROBE_BATTERY_OPTIONS.map((opt) => `<option value="${escapeHtml(opt)}" ${st.strobe_battery === opt ? "selected" : ""}>${escapeHtml(opt)}</option>`).join("")}
          </select>
        </div>
        <div class="input-group">
          <label for="night-laanc-auth">Night Auth / LAANC Ref</label>
          <input id="night-laanc-auth" type="text" class="mono" value="${escapeHtml(st.night_laanc_auth)}" placeholder="Class G or Night Auth ID">
        </div>
      </div>

      <div class="checklist-list checklist-scroll">
        ${summary.items
          .map(
            (item) => `
          <label class="checklist-row ${item.checked ? "checked" : ""}">
            <input type="checkbox" data-night-chk-id="${escapeHtml(item.id)}" ${item.checked ? "checked" : ""}>
            <span class="checklist-text">
              <span class="checklist-title-row">
                <span class="checklist-title">${escapeHtml(item.title)}</span>
                ${item.checked_at ? `<span class="mono muted">✓ ${escapeHtml(fmtShortUtc(item.checked_at))}</span>` : ""}
              </span>
              <span class="checklist-desc">${escapeHtml(item.desc)}</span>
            </span>
          </label>
        `
          )
          .join("")}
      </div>

      <div class="checklist-actions">
        <button type="button" id="btn-night-check-all" class="btn btn-secondary btn-sm">Check All § 107.29</button>
        <button type="button" id="btn-night-reset" class="btn btn-secondary btn-sm">Reset Night Ops</button>
      </div>
    `;

  container.innerHTML = `
    ${solarStripHtml}
    <label class="vo-toggle-bar">
      <span class="inline-row">
        <input type="checkbox" id="night-ops-enabled-toggle" ${st.enabled ? "checked" : ""}>
        <span>Night / Civil Twilight Ops Active — 14 CFR § 107.29</span>
      </span>
      <span class="muted">Strobes Equipped · 3 SM Anti-Collision</span>
    </label>
    ${bodyHtml}
  `;

  const applyAndNotify = (mutator, { rerender = true } = {}) => {
    const prevSummary = getNightOpsSummary();
    const cur = loadState();
    mutator(cur);
    saveState(cur);
    const nextSummary = getNightOpsSummary();
    updateHeaderBadge(nextSummary, solar);
    if (rerender) {
      renderNightOpsPanel({ brief, onComplianceChange, onChange });
    }
    if (onChange) onChange(nextSummary);
    if (onComplianceChange && nextSummary.compliant !== prevSummary.compliant) {
      onComplianceChange(nextSummary.compliant);
    }
  };

  document.getElementById("night-ops-enabled-toggle")?.addEventListener("change", (e) => {
    applyAndNotify((cur) => {
      cur.enabled = e.target.checked;
    });
  });

  document.getElementById("night-strobe-model")?.addEventListener("input", (e) => {
    applyAndNotify((cur) => {
      cur.strobe_model = e.target.value;
    }, { rerender: false });
  });

  document.getElementById("night-laanc-auth")?.addEventListener("input", (e) => {
    applyAndNotify((cur) => {
      cur.night_laanc_auth = e.target.value;
    }, { rerender: false });
  });

  document.getElementById("night-strobe-mount")?.addEventListener("change", (e) => {
    applyAndNotify((cur) => {
      cur.strobe_mount = e.target.value;
    });
  });

  document.getElementById("night-strobe-battery")?.addEventListener("change", (e) => {
    applyAndNotify((cur) => {
      cur.strobe_battery = e.target.value;
    });
  });

  container.querySelectorAll("[data-night-chk-id]").forEach((box) => {
    box.addEventListener("change", () => {
      const id = box.getAttribute("data-night-chk-id");
      applyAndNotify((cur) => {
        if (box.checked) {
          cur.checked[id] = new Date().toISOString();
        } else {
          delete cur.checked[id];
        }
      });
    });
  });

  document.getElementById("btn-night-check-all")?.addEventListener("click", () => {
    const now = new Date().toISOString();
    applyAndNotify((cur) => {
      NIGHT_CHECK_ITEMS.forEach((i) => {
        if (!cur.checked[i.id]) cur.checked[i.id] = now;
      });
    });
  });

  document.getElementById("btn-night-reset")?.addEventListener("click", () => {
    applyAndNotify((cur) => {
      const fresh = defaultState();
      Object.assign(cur, fresh);
    });
  });
}
