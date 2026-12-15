/** Multi-Provider Liability Insurance, Coverage Calculator, Expiry Guard & COI Tracking */

import {
  ACTIVE_PROVIDERS,
  DISCONTINUED_PROVIDERS,
  INSURANCE_CATALOG,
  formatCurrencyCompact,
  getCategoryLabel,
  getProviderById,
} from "./insurance_providers.js?v=80";
import { isNationwideScope } from "./scope.js?v=80";
import { escapeHtml } from "./weather_view.js?v=80";

const STORAGE_KEY = "uas_loco_insurance_v2";
const LEGACY_STORAGE_KEY = "uas_ifp_insurance_v1";

export const PLAN_OPTIONS = [
  "Hourly — 1 Hour",
  "Hourly — 2 Hours",
  "Hourly — 4 Hours",
  "Hourly — 8 Hours",
  "Monthly Policy",
  "Annual Policy",
  "Endorsement on Commercial Policy",
];

export const LIMIT_OPTIONS = ["$500K", "$1M", "$2M", "$5M", "$10M", "$25M", "$50M"];

export const STATUS_OPTIONS = [
  { value: "pending", label: "Pending Purchase" },
  { value: "active", label: "Active / Bound" },
  { value: "expired", label: "Expired" },
];

function plansForProvider(providerObj) {
  if (!providerObj || !Array.isArray(providerObj.plans) || providerObj.plans.length === 0) {
    return PLAN_OPTIONS;
  }
  const out = [];
  if (providerObj.plans.includes("hourly")) {
    out.push("Hourly — 1 Hour", "Hourly — 2 Hours", "Hourly — 4 Hours", "Hourly — 8 Hours");
  }
  if (providerObj.plans.includes("monthly")) {
    out.push("Monthly Policy");
  }
  if (providerObj.plans.includes("annual")) {
    out.push("Annual Policy");
    if (providerObj.category === "annual_general") {
      out.push("Endorsement on Commercial Policy");
    }
  }
  return out.length ? out : PLAN_OPTIONS;
}

function defaultState() {
  const sky = getProviderById("skywatch") || ACTIVE_PROVIDERS[0];
  return {
    required: false,
    show_discontinued: false,
    provider_id: sky?.id || "skywatch",
    provider: sky?.name || "SkyWatch.AI",
    category: sky?.category || "on_demand",
    underwriter: sky?.underwriter || "Starr Insurance / Global Aerospace",
    plan: "Hourly — 1 Hour",
    limit: "$1M",
    hull_coverage: 0,
    payload_coverage: 0,
    status: "pending",
    policy_id: "",
    effective_date: "",
    expiry_date: "",
    window: "",
    additional_insured_enabled: false,
    additional_insured: "",
    coi_verified: false,
    coi_verified_at: "",
    coi_ref: "",
    notes: "",
  };
}

function normalizeState(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== "object") return base;
  const provId = typeof raw.provider_id === "string" && raw.provider_id ? raw.provider_id : raw.provider === "SkyWatch.AI" || !raw.provider ? "skywatch" : "custom";
  const provObj = getProviderById(provId);
  const validStatus = STATUS_OPTIONS.some((o) => o.value === raw.status) ? raw.status : base.status;
  const aiText = typeof raw.additional_insured === "string" ? raw.additional_insured : "";
  const aiEnabled =
    raw.additional_insured_enabled !== undefined
      ? Boolean(raw.additional_insured_enabled)
      : Boolean(aiText.trim());
  return {
    required: Boolean(raw.required),
    show_discontinued: Boolean(raw.show_discontinued),
    provider_id: provId,
    provider:
      provId !== "custom" && provObj
        ? provObj.name
        : typeof raw.provider === "string" && raw.provider.trim()
        ? raw.provider
        : base.provider,
    category:
      provId !== "custom" && provObj
        ? provObj.category
        : typeof raw.category === "string" && raw.category
        ? raw.category
        : "annual_specialist",
    underwriter:
      provId !== "custom" && provObj
        ? provObj.underwriter
        : typeof raw.underwriter === "string"
        ? raw.underwriter
        : "",
    plan: PLAN_OPTIONS.includes(raw.plan) ? raw.plan : base.plan,
    limit: LIMIT_OPTIONS.includes(raw.limit) ? raw.limit : base.limit,
    hull_coverage: Math.max(0, Number(raw.hull_coverage) || 0),
    payload_coverage: Math.max(0, Number(raw.payload_coverage) || 0),
    status: validStatus,
    policy_id: typeof raw.policy_id === "string" ? raw.policy_id : "",
    effective_date: typeof raw.effective_date === "string" ? raw.effective_date : "",
    expiry_date: typeof raw.expiry_date === "string" ? raw.expiry_date : "",
    window: typeof raw.window === "string" ? raw.window : "",
    additional_insured_enabled: aiEnabled,
    additional_insured: aiText,
    coi_verified: Boolean(raw.coi_verified),
    coi_verified_at: typeof raw.coi_verified_at === "string" ? raw.coi_verified_at : "",
    coi_ref: typeof raw.coi_ref === "string" ? raw.coi_ref : "",
    notes: typeof raw.notes === "string" ? raw.notes : "",
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return normalizeState(JSON.parse(raw));
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      const migrated = normalizeState(JSON.parse(legacy));
      saveState(migrated);
      return migrated;
    }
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

function computeExpiryMeta(expiryDateStr, status) {
  let daysUntil = null;
  if (expiryDateStr && /^\d{4}-\d{2}-\d{2}$/.test(expiryDateStr)) {
    const expMs = Date.parse(`${expiryDateStr}T23:59:59`);
    if (Number.isFinite(expMs)) {
      daysUntil = Math.floor((expMs - Date.now()) / 86400000);
    }
  }
  const expiredByDate = daysUntil !== null && daysUntil < 0;
  const isExpired = status === "expired" || expiredByDate;
  const isExpiringSoon = !isExpired && daysUntil !== null && daysUntil >= 0 && daysUntil <= 30;
  return { days_until_expiry: daysUntil, is_expired: isExpired, is_expiring_soon: isExpiringSoon };
}

export function getInsuranceSummary() {
  const st = loadState();
  const provObj = getProviderById(st.provider_id);
  const statusObj = STATUS_OPTIONS.find((o) => o.value === st.status) || STATUS_OPTIONS[0];
  const expMeta = computeExpiryMeta(st.expiry_date, st.status);
  const aiName = st.additional_insured_enabled ? (st.additional_insured || "").trim() : "";

  return {
    ...st,
    provider: (st.provider || "SkyWatch.AI").trim() || "SkyWatch.AI",
    underwriter: (st.underwriter || provObj?.underwriter || "").trim(),
    portal_url: provObj?.portal_url || provObj?.website || "https://www.skywatch.ai",
    instant_coi: Boolean(provObj?.instant_coi),
    provider_status: provObj?.status || "active",
    policy_id: (st.policy_id || "").trim(),
    effective_date: (st.effective_date || "").trim(),
    expiry_date: (st.expiry_date || "").trim(),
    window: (st.window || "").trim(),
    additional_insured: aiName,
    coi_ref: (st.coi_ref || "").trim(),
    notes: (st.notes || "").trim(),
    status_label: statusObj.label,
    is_active: Boolean(st.required && st.status === "active" && !expMeta.is_expired),
    ...expMeta,
  };
}

function updateHeaderControls(summary) {
  const badge = document.getElementById("insurance-status-badge");
  const portalLink = document.getElementById("ins-portal-link");

  if (badge) {
    if (!summary.required) {
      badge.className = "tag tag-info";
      badge.textContent = "NOT REQUIRED / N/A";
    } else if (summary.is_expired) {
      badge.className = "tag tag-danger";
      badge.textContent = "EXPIRED — UPDATE POLICY";
    } else if (summary.is_expiring_soon) {
      badge.className = "tag tag-caution";
      badge.textContent = `EXPIRES IN ${summary.days_until_expiry}D · ${summary.limit}`;
    } else if (summary.status === "active") {
      badge.className = "tag tag-success";
      badge.textContent = `ACTIVE · ${summary.limit} · ${summary.plan}`;
    } else {
      badge.className = "tag tag-caution";
      badge.textContent = "REQUIRED — PENDING";
    }
  }

  if (portalLink) {
    portalLink.href = summary.portal_url || "https://www.skywatch.ai";
    portalLink.textContent = summary.required && summary.provider_id !== "custom"
      ? `Open ${summary.provider} ↗`
      : "Open Portal ↗";
  }
}

function buildProviderOptionsHtml(selectedId, showDiscontinued) {
  const byCategory = (catId) =>
    ACTIVE_PROVIDERS.filter((p) => p.category === catId)
      .map(
        (p) =>
          `<option value="${escapeHtml(p.id)}" ${selectedId === p.id ? "selected" : ""}>${escapeHtml(
            p.name
          )} (${escapeHtml(p.underwriter)} · ${escapeHtml(p.plans.join("/"))})</option>`
      )
      .join("");

  const groups = [
    { label: "Category A: On-Demand / Pay-Per-Flight", html: byCategory("on_demand") },
    { label: "Category B: Annual Aviation Specialists", html: byCategory("annual_specialist") },
    { label: "Category C: Commercial Lines / Endorsement", html: byCategory("annual_general") },
  ];

  let out = groups
    .filter((g) => g.html)
    .map((g) => `<optgroup label="${escapeHtml(g.label)}">${g.html}</optgroup>`)
    .join("");

  out += `<optgroup label="Custom"><option value="custom" ${selectedId === "custom" ? "selected" : ""}>Custom / Other Broker Policy</option></optgroup>`;

  if (showDiscontinued || DISCONTINUED_PROVIDERS.some((p) => p.id === selectedId)) {
    const discHtml = DISCONTINUED_PROVIDERS.map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${selectedId === p.id ? "selected" : ""}>[Discontinued ${escapeHtml(
          p.discontinued_date || ""
        )}] ${escapeHtml(p.name)}</option>`
    ).join("");
    out += `<optgroup label="Discontinued (Legacy Archive Reference)">${discHtml}</optgroup>`;
  }

  return out;
}

function renderProviderDetailCard(provObj, st) {
  if (st.provider_id === "custom") {
    return `
      <div class="ins-provider-card">
        <div class="ins-badges-row">
          <span class="tag tag-info">CUSTOM POLICY</span>
          <span class="muted">Enter broker/carrier and underwriter manually below.</span>
        </div>
      </div>
    `;
  }
  if (!provObj) return "";

  const isDisc = provObj.status === "discontinued";
  const repl = provObj.replacement_recommendation ? getProviderById(provObj.replacement_recommendation) : null;
  const liabRange =
    provObj.min_liability && provObj.max_liability
      ? `${formatCurrencyCompact(provObj.min_liability)} – ${formatCurrencyCompact(provObj.max_liability)}`
      : "--";

  const restrictionText =
    Array.isArray(provObj.restrictions) && provObj.restrictions.length
      ? provObj.restrictions.join("; ")
      : "None reported (all US states subject to underwriting)";

  return `
    <div class="ins-provider-card ${isDisc ? "discontinued" : ""}">
      <div class="ins-provider-head">
        <div>
          <strong>${escapeHtml(provObj.name)}</strong>
          <span class="muted"> · ${escapeHtml(getCategoryLabel(provObj.category))}</span>
        </div>
        <div class="ins-badges-row">
          <span class="tag ${isDisc ? "tag-danger" : provObj.category === "on_demand" ? "tag-caution" : "tag-success"}">
            ${isDisc ? `DISCONTINUED (${escapeHtml(provObj.discontinued_date || "")})` : escapeHtml((provObj.plans || []).join(" / ").toUpperCase())}
          </span>
          <a href="${escapeHtml(provObj.portal_url || provObj.website)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">Portal / Quote ↗</a>
        </div>
      </div>
      ${
        isDisc
          ? `<div class="ins-expiry-danger" style="margin-top:8px;">
               <strong>Discontinued Provider:</strong> ${escapeHtml(provObj.notes || "No longer writing new policies.")}${
                 repl ? ` Migrate active coverage to <strong>${escapeHtml(repl.name)}</strong> or an annual aviation specialist.` : ""
               }
             </div>`
          : `
        <div class="ins-provider-meta">
          <span><strong>Underwriter:</strong> ${escapeHtml(provObj.underwriter)}</span>
          <span><strong>Liability:</strong> ${escapeHtml(liabRange)}</span>
          <span><strong>Hull / Payload:</strong> ${provObj.hull_available ? "Available" : "Excluded"}</span>
          <span><strong>Instant COI:</strong> ${provObj.instant_coi ? "Yes" : "Broker / Same-Day"}</span>
          <span><strong>Part 107 Req:</strong> ${provObj.part107_required ? "Yes" : "Commercial Endorsement"}</span>
        </div>
        <div class="muted" style="font-size:11.5px;margin-top:4px;">
          <strong>Restrictions:</strong> ${escapeHtml(restrictionText)} · ${escapeHtml(provObj.notes || "")}
        </div>
      `
      }
    </div>
  `;
}

function renderComparisonTable() {
  const rows = ACTIVE_PROVIDERS.map((p) => {
    const liab = `${formatCurrencyCompact(p.min_liability)}–${formatCurrencyCompact(p.max_liability)}`;
    const typeTag = p.category === "on_demand" ? `<span class="tag tag-caution">On-Demand</span>` : `<span class="tag tag-info">Annual</span>`;
    return `
      <tr>
        <td><strong>${escapeHtml(p.name)}</strong></td>
        <td>${typeTag}</td>
        <td>${escapeHtml((p.plans || []).join(", "))}</td>
        <td class="mono">${escapeHtml(liab)}</td>
        <td>${p.hull_available ? "Yes" : "No"}</td>
        <td>${p.instant_coi ? "Yes" : "No"}</td>
        <td>${escapeHtml(p.best_for || p.notes || "")}</td>
      </tr>
    `;
  }).join("");

  return `
    <details class="ins-compare-details">
      <summary>Quick Provider Comparison (${ACTIVE_PROVIDERS.length} Active Part 107 Insurers · Coverage Types &amp; Limits)</summary>
      <div class="table-scroll" style="margin-top:8px;">
        <table>
          <thead>
            <tr><th>Provider</th><th>Type</th><th>Plans</th><th>Liability</th><th>Hull</th><th>Instant COI</th><th>Best For</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </details>
  `;
}

export function renderInsurancePanel({ brief, recentFlights30d = 0, onChange, onToast } = {}) {
  const container = document.getElementById("insurance-container");
  const copyBtn = document.getElementById("btn-copy-ins-coords");
  const st = loadState();
  const summary = getInsuranceSummary();
  const provObj = getProviderById(st.provider_id);

  updateHeaderControls(summary);

  if (copyBtn) {
    copyBtn.onclick = async () => {
      const loc = brief?.location;
      const coords =
        loc?.formatted?.decimal ||
        (loc?.lat != null && loc?.lon != null ? `${loc.lat.toFixed(5)}, ${loc.lon.toFixed(5)}` : "");
      if (!coords) {
        if (onToast) onToast("Run a location brief first to copy coordinates");
        return;
      }
      try {
        await navigator.clipboard.writeText(coords);
        if (onToast) onToast(`Copied ${coords} for ${summary.provider}`);
      } catch {
        if (onToast) onToast(`Coords: ${coords}`);
      }
    };
  }

  if (!container) return;

  const isOnDemandPlan = st.plan.startsWith("Hourly");
  let calcHtml = "";
  if (recentFlights30d >= 4 && isOnDemandPlan) {
    calcHtml = `<div class="ins-calc-note"><strong>Frequency Advisory:</strong> You logged <strong>${recentFlights30d}</strong> flights in the last 30 days. An annual specialist policy (e.g., BWI Fly ~$466/yr) may be more cost-effective than hourly pay-per-flight coverage.</div>`;
  } else if (recentFlights30d > 0) {
    calcHtml = `<div class="ins-calc-note"><strong>Activity (30d):</strong> ${recentFlights30d} logged sortie(s) in the last 30 days. Hourly on-demand coverage generally wins below ~40 flight hours/year; annual policies cut cost above ~40 hrs/yr and include hull/payload options.</div>`;
  } else {
    calcHtml = `<div class="ins-calc-note"><strong>Plan Guide:</strong> Hourly on-demand fits occasional shoots (1–3/mo); Annual Aviation Specialists fit weekly commercial ops, fleets, or high-value cinema/inspection payloads.</div>`;
  }

  let expiryBannerHtml = "";
  if (st.required && summary.is_expired) {
    expiryBannerHtml = `
      <div class="ins-expiry-danger">
        <strong>Policy Expired${st.expiry_date ? ` (${escapeHtml(st.expiry_date)})` : ""}:</strong> Brief generation is blocked while Liability Insurance is marked expired. Update policy status/expiry date or set Coverage to Not Required.
      </div>
    `;
  } else if (st.required && summary.is_expiring_soon) {
    expiryBannerHtml = `
      <div class="ins-expiry-warn">
        <strong>Renewal Notice:</strong> Policy expires in <strong>${summary.days_until_expiry} day(s)</strong> (${escapeHtml(st.expiry_date)}). Schedule renewal or COI update.
      </div>
    `;
  }

  const planChoices = plansForProvider(provObj);
  const effectivePlan = planChoices.includes(st.plan) ? st.plan : planChoices[0];
  if (effectivePlan !== st.plan && st.provider_id !== "custom") {
    st.plan = effectivePlan;
    saveState(st);
  }

  const formBody = !st.required
    ? `
      <div class="vo-solo-note">
        <p><strong>Liability Insurance Not Required / Standard Ops:</strong> Coverage is marked N/A for this sortie.</p>
        <p class="muted" style="margin-top:6px;">Toggle above when a client, venue, municipality, film permit, or GC requires Third-Party Liability ($500K–$50M), Hull/Payload coverage, or an Additional Insured COI across <strong>${ACTIVE_PROVIDERS.length} active UAS insurers</strong>.</p>
      </div>
      ${renderComparisonTable()}
    `
    : `
      ${expiryBannerHtml}
      ${calcHtml}
      <div class="ins-selector-row">
        <div class="input-group" style="flex:1 1 280px;">
          <label for="ins-provider-select">Insurance Provider (${ACTIVE_PROVIDERS.length} Active)</label>
          <select id="ins-provider-select">
            ${buildProviderOptionsHtml(st.provider_id, st.show_discontinued)}
          </select>
        </div>
        <label class="ins-discontinued-toggle">
          <input type="checkbox" id="ins-show-discontinued" ${st.show_discontinued ? "checked" : ""}>
          <span>Show discontinued (Verifly / AirModo)</span>
        </label>
      </div>

      ${renderProviderDetailCard(provObj, st)}

      ${
        st.provider_id === "custom"
          ? `
        <div class="insurance-form-grid">
          <div class="input-group">
            <label for="ins-provider">Custom Provider Name</label>
            <input id="ins-provider" type="text" value="${escapeHtml(st.provider)}" placeholder="Broker or Insurance Carrier">
          </div>
          <div class="input-group">
            <label for="ins-underwriter">Underwriter</label>
            <input id="ins-underwriter" type="text" value="${escapeHtml(st.underwriter)}" placeholder="e.g. Global Aerospace / Direct">
          </div>
        </div>`
          : ""
      }

      <div class="insurance-form-grid">
        <div class="input-group">
          <label for="ins-plan">Plan / Term</label>
          <select id="ins-plan">
            ${planChoices.map((opt) => `<option value="${escapeHtml(opt)}" ${effectivePlan === opt ? "selected" : ""}>${escapeHtml(opt)}</option>`).join("")}
          </select>
        </div>
        <div class="input-group">
          <label for="ins-limit">Liability Limit</label>
          <select id="ins-limit">
            ${LIMIT_OPTIONS.map((opt) => `<option value="${escapeHtml(opt)}" ${st.limit === opt ? "selected" : ""}>${escapeHtml(opt)}</option>`).join("")}
          </select>
        </div>
        <div class="input-group">
          <label for="ins-status">Policy Status</label>
          <select id="ins-status">
            ${STATUS_OPTIONS.map((o) => `<option value="${escapeHtml(o.value)}" ${st.status === o.value ? "selected" : ""}>${escapeHtml(o.label)}</option>`).join("")}
          </select>
        </div>
        <div class="input-group">
          <label for="ins-policy-id">Policy / Cert #</label>
          <input id="ins-policy-id" type="text" class="mono" value="${escapeHtml(st.policy_id)}" placeholder="e.g. GA-2026-...">
        </div>
        <div class="input-group">
          <label for="ins-effective-date">Effective Date</label>
          <input id="ins-effective-date" type="date" value="${escapeHtml(st.effective_date)}">
        </div>
        <div class="input-group">
          <label for="ins-expiry-date">Expiry Date</label>
          <input id="ins-expiry-date" type="date" value="${escapeHtml(st.expiry_date)}">
        </div>
        <div class="input-group">
          <label for="ins-hull">Hull Coverage ($ USD)</label>
          <input id="ins-hull" type="number" min="0" step="250" value="${escapeHtml(String(st.hull_coverage || 0))}" placeholder="0">
        </div>
        <div class="input-group">
          <label for="ins-payload">Payload / Camera Coverage ($ USD)</label>
          <input id="ins-payload" type="number" min="0" step="250" value="${escapeHtml(String(st.payload_coverage || 0))}" placeholder="0">
        </div>
        <div class="input-group">
          <label for="ins-window">Flight Coverage Window</label>
          <input id="ins-window" type="text" value="${escapeHtml(st.window)}" placeholder="e.g. 08:00–18:00 Local">
        </div>
        <div class="input-group">
          <label>Additional Insured Endorsement</label>
          <div class="ins-coi-ref-row">
            <label class="ins-coi-box ${st.additional_insured_enabled ? "checked" : ""}" style="flex:0 0 auto;">
              <input type="checkbox" id="ins-ai-toggle" ${st.additional_insured_enabled ? "checked" : ""}>
              <span>Required</span>
            </label>
            <input id="ins-additional-insured" type="text" value="${escapeHtml(st.additional_insured)}" placeholder="Client / Venue / City Name" ${st.additional_insured_enabled ? "" : "disabled"}>
          </div>
        </div>
        <div class="input-group">
          <label for="ins-coi-verified">Certificate of Insurance (COI)</label>
          <label class="ins-coi-box ${st.coi_verified ? "checked" : ""}">
            <input type="checkbox" id="ins-coi-verified" ${st.coi_verified ? "checked" : ""}>
            <span>COI Verified / Delivered${st.coi_verified_at ? ` (${escapeHtml(st.coi_verified_at.slice(11, 16))}Z)` : ""}</span>
          </label>
        </div>
        <div class="input-group">
          <label for="ins-coi-ref">COI Document / File Reference</label>
          <div class="ins-coi-ref-row">
            <input id="ins-coi-ref" type="text" class="mono" value="${escapeHtml(st.coi_ref)}" placeholder="e.g. COI_Venue_2026.pdf">
            <label class="btn btn-secondary btn-sm" style="margin:0;cursor:pointer;">
              Attach
              <input id="ins-coi-file" type="file" accept=".pdf,.png,.jpg,.jpeg" style="display:none;">
            </label>
          </div>
        </div>
      </div>

      <div class="input-group" style="margin-bottom:8px;">
        <label for="ins-notes">Insurance Endorsement / Coverage Notes</label>
        <input id="ins-notes" type="text" value="${escapeHtml(st.notes)}" placeholder="e.g. Client requires $1M liability + AI endorsement">
      </div>

      ${renderComparisonTable()}

      <div class="checklist-actions">
        <button type="button" id="btn-ins-reset" class="btn btn-secondary btn-sm">Reset Insurance</button>
      </div>
    `;

  container.innerHTML = `
    <label class="vo-toggle-bar">
      <span class="inline-row">
        <input type="checkbox" id="ins-required-toggle" ${st.required ? "checked" : ""}>
        <span>Insurance Required for This Operation</span>
      </span>
      <span class="muted">Active: ${escapeHtml(summary.provider)}${summary.underwriter ? ` (${escapeHtml(summary.underwriter)})` : ""}</span>
    </label>
    ${formBody}
  `;

  document.getElementById("ins-required-toggle")?.addEventListener("change", (e) => {
    const next = { ...loadState(), required: e.target.checked };
    saveState(next);
    renderInsurancePanel({ brief, recentFlights30d, onChange, onToast });
    if (onChange) onChange(getInsuranceSummary());
  });

  document.getElementById("ins-show-discontinued")?.addEventListener("change", (e) => {
    const next = { ...loadState(), show_discontinued: e.target.checked };
    saveState(next);
    renderInsurancePanel({ brief, recentFlights30d, onChange, onToast });
  });

  document.getElementById("ins-provider-select")?.addEventListener("change", (e) => {
    const chosenId = e.target.value;
    const cur = loadState();
    const found = getProviderById(chosenId);
    if (chosenId === "custom") {
      cur.provider_id = "custom";
      cur.provider = "";
      cur.category = "annual_specialist";
      cur.underwriter = "";
    } else if (found) {
      cur.provider_id = found.id;
      cur.provider = found.name;
      cur.category = found.category;
      cur.underwriter = found.underwriter || "";
      const validPlans = plansForProvider(found);
      if (!validPlans.includes(cur.plan)) {
        cur.plan = validPlans[0];
      }
    }
    saveState(cur);
    renderInsurancePanel({ brief, recentFlights30d, onChange, onToast });
    if (onChange) onChange(getInsuranceSummary());
  });

  const bindTextInput = (id, key, transform = (v) => v) => {
    document.getElementById(id)?.addEventListener("input", (e) => {
      const next = { ...loadState(), [key]: transform(e.target.value) };
      saveState(next);
      const updated = getInsuranceSummary();
      updateHeaderControls(updated);
      if (onChange) onChange(updated);
    });
  };
  bindTextInput("ins-provider", "provider");
  bindTextInput("ins-underwriter", "underwriter");
  bindTextInput("ins-policy-id", "policy_id");
  bindTextInput("ins-hull", "hull_coverage", (v) => Math.max(0, Number(v) || 0));
  bindTextInput("ins-payload", "payload_coverage", (v) => Math.max(0, Number(v) || 0));
  bindTextInput("ins-window", "window");
  bindTextInput("ins-additional-insured", "additional_insured");
  bindTextInput("ins-coi-ref", "coi_ref");
  bindTextInput("ins-notes", "notes");

  const bindSelectOrDate = (id, key) => {
    document.getElementById(id)?.addEventListener("change", (e) => {
      const next = { ...loadState(), [key]: e.target.value };
      saveState(next);
      renderInsurancePanel({ brief, recentFlights30d, onChange, onToast });
      if (onChange) onChange(getInsuranceSummary());
    });
  };
  bindSelectOrDate("ins-plan", "plan");
  bindSelectOrDate("ins-limit", "limit");
  bindSelectOrDate("ins-status", "status");
  bindSelectOrDate("ins-effective-date", "effective_date");
  bindSelectOrDate("ins-expiry-date", "expiry_date");

  document.getElementById("ins-ai-toggle")?.addEventListener("change", (e) => {
    const next = { ...loadState(), additional_insured_enabled: e.target.checked };
    saveState(next);
    renderInsurancePanel({ brief, recentFlights30d, onChange, onToast });
    if (onChange) onChange(getInsuranceSummary());
  });

  document.getElementById("ins-coi-verified")?.addEventListener("change", (e) => {
    const next = {
      ...loadState(),
      coi_verified: e.target.checked,
      coi_verified_at: e.target.checked ? new Date().toISOString() : "",
    };
    saveState(next);
    renderInsurancePanel({ brief, recentFlights30d, onChange, onToast });
    if (onChange) onChange(getInsuranceSummary());
  });

  document.getElementById("ins-coi-file")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const next = { ...loadState(), coi_ref: file.name };
    saveState(next);
    renderInsurancePanel({ brief, recentFlights30d, onChange, onToast });
    if (onChange) onChange(getInsuranceSummary());
    if (onToast) onToast(`Attached COI reference: ${file.name}`);
  });

  document.getElementById("btn-ins-reset")?.addEventListener("click", () => {
    saveState(defaultState());
    renderInsurancePanel({ brief, recentFlights30d, onChange, onToast });
    if (onChange) onChange(getInsuranceSummary());
  });
}
