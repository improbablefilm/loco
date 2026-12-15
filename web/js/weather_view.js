/** METAR multi-station comparison, cloud clearance table, 12-hr trend, and TAF timeline renderer */

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function statusTagClass(status) {
  const s = String(status || "").toUpperCase();
  if (s === "GO" || s === "VFR") return "tag-success";
  if (s === "NO-GO" || s === "LIFR" || s === "IFR") return "tag-danger";
  if (s === "CAUTION" || s === "MVFR") return "tag-caution";
  return "tag-info";
}

function fmtWind(m) {
  if (!m) return "--";
  const dir = m.wind_dir === "VRB" ? "VRB" : m.wind_dir != null ? String(m.wind_dir).padStart(3, "0") : "---";
  const spd = m.wind_speed_kt != null ? m.wind_speed_kt : "--";
  if (spd === 0 && m.wind_gust_kt == null) return "Calm (0 kt)";
  const gst = m.wind_gust_kt != null ? ` · Gust ${m.wind_gust_kt} kt` : "";
  return `${dir}° @ ${spd} kt${gst}`;
}

function fmtVis(m) {
  if (!m || m.visib_sm == null) return "--";
  const plus = m.visib_qualifier === ">" ? "+" : m.visib_qualifier === "<" ? "<" : "";
  return `${m.visib_sm}${plus} SM`;
}

function fmtCloudsCompact(clouds) {
  if (!clouds || !clouds.length) return "CLR";
  return clouds
    .map((c) => (c.base_ft != null ? `${c.cover}${String(Math.round(c.base_ft / 100)).padStart(3, "0")}` : c.cover))
    .join(" ");
}

function renderStationCard(st, roleLabel) {
  if (!st) {
    return `<div class="station-card"><div class="muted">${escapeHtml(roleLabel)}: No station data</div></div>`;
  }
  const dist = st.distance_nm != null ? `${st.distance_nm} NM ${st.bearing_cardinal || ""}` : "";
  const tempTxt = st.temp_c != null && st.dewp_c != null ? `${st.temp_c}°C / ${st.dewp_c}°C (Δ${st.temp_dewp_spread_c}°C)` : "--";
  const wxTxt = st.wx_decoded && st.wx_decoded.length ? st.wx_decoded.join(", ") : "None";

  return `
    <div class="station-card">
      <div class="station-card-head">
        <div>
          <strong>${escapeHtml(st.icao)}</strong>
          <span class="muted">${escapeHtml(roleLabel)} ${dist ? "· " + escapeHtml(dist) : ""}</span>
        </div>
        <span class="tag ${statusTagClass(st.flight_category)}">${escapeHtml(st.flight_category || "--")}</span>
      </div>
      <div class="raw-box">${escapeHtml(st.raw || "No raw METAR")}</div>
      <div class="station-metrics">
        <div><strong>Vis:</strong> ${escapeHtml(fmtVis(st))}</div>
        <div><strong>Wind:</strong> ${escapeHtml(fmtWind(st))}</div>
        <div><strong>Ceiling:</strong> ${st.ceiling_ft != null ? `${st.ceiling_ft.toLocaleString("en-US")} ft` : "Unlimited"}</div>
        <div><strong>Altim:</strong> ${st.altim_inhg != null ? `${st.altim_inhg}" Hg` : "--"}</div>
        <div><strong>Temp/DP:</strong> ${escapeHtml(tempTxt)}</div>
        <div><strong>WX:</strong> ${escapeHtml(wxTxt)}</div>
      </div>
    </div>
  `;
}

let metarViewBound = false;

function bindMetarViewSwitch() {
  if (metarViewBound) return;
  const btns = document.querySelectorAll("[data-metar-view]");
  if (!btns.length) return;
  metarViewBound = true;
  btns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.getAttribute("data-metar-view") || "current";
      btns.forEach((b) => b.classList.toggle("active", b === btn));
      document.getElementById("metar-current-view")?.classList.toggle("hidden", mode !== "current");
      document.getElementById("metar-trend-view")?.classList.toggle("hidden", mode !== "trend");
    });
  });
}

export function renderWeatherPanel(data) {
  bindMetarViewSwitch();
  const metarBundle = data.metar || {};
  const primary = metarBundle.primary;
  const secondary = metarBundle.secondary;
  const comparison = metarBundle.comparison;
  const cloudEval = (data.decision && data.decision.cloud_layers) || [];

  const fltTag = document.getElementById("primary-fltcat-tag");
  if (primary) {
    fltTag.className = `tag ${statusTagClass(primary.flight_category)}`;
    fltTag.textContent = `${primary.icao} · ${primary.flight_category}`;
  } else {
    fltTag.className = "tag tag-caution";
    fltTag.textContent = "NO METAR";
  }

  const multiEl = document.getElementById("multi-station-container");
  const compHtml = comparison
    ? `<div class="comparison-note"><strong>Cross-Check:</strong> ${comparison.notes.map(escapeHtml).join(" · ")}</div>`
    : "";

  const nearbyRows = (metarBundle.nearby_stations || [])
    .map(
      (s) =>
        `<span class="agent-pill" title="${escapeHtml(s.name || "")}">${escapeHtml(s.icao)} (${s.distance_nm} NM · ${escapeHtml(
          s.flight_category || "--"
        )})</span>`
    )
    .join(" ");

  multiEl.innerHTML = `
    <div class="station-pair">
      ${renderStationCard(primary, "Primary Station")}
      ${renderStationCard(secondary, "Secondary Cross-Ref")}
    </div>
    ${compHtml}
    ${nearbyRows ? `<div class="muted" style="margin-bottom:8px;">Nearby reporting stations: ${nearbyRows}</div>` : ""}
  `;

  // Cloud clearance table
  const cloudEl = document.getElementById("cloud-clearance-container");
  if (!cloudEval.length) {
    cloudEl.innerHTML = `<p class="muted">No cloud layers reported.</p>`;
  } else {
    cloudEl.innerHTML = `
      <h3>14 CFR 107.51(d) Cloud Clearance Breakdown (500 ft Below Rule)</h3>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Layer</th>
              <th>Base AGL</th>
              <th>Max Legal sUAS Alt</th>
              <th>Status</th>
              <th>Regulatory Note</th>
            </tr>
          </thead>
          <tbody>
            ${cloudEval
              .map(
                (c) => `
                <tr>
                  <td class="mono"><strong>${escapeHtml(c.cover)}</strong></td>
                  <td class="mono">${c.base_ft != null ? `${c.base_ft.toLocaleString("en-US")} ft` : "N/A"}</td>
                  <td class="mono"><strong>${c.max_suas_alt_ft} ft AGL</strong></td>
                  <td><span class="tag ${statusTagClass(c.status)}">${escapeHtml(c.status)}</span></td>
                  <td>${escapeHtml(c.note)}</td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  // 12-hr history sparklines + table
  const histTag = document.getElementById("history-station-tag");
  histTag.textContent = primary ? `${primary.icao} (Last 12 hrs)` : "--";
  const histEl = document.getElementById("metar-history-container");
  const history = metarBundle.history || [];
  if (!history.length) {
    histEl.innerHTML = `<p class="muted">No historical METAR observations returned.</p>`;
  } else {
    const chrono = [...history].reverse();
    const visPts = chrono.map((h) => (h.visib_sm != null ? Math.min(10, Number(h.visib_sm)) : null));
    const ceilPts = chrono.map((h) => (h.ceiling_ft != null ? Math.min(6000, Number(h.ceiling_ft)) : 6000));
    const windPts = chrono.map((h) => (h.wind_gust_kt != null ? Number(h.wind_gust_kt) : h.wind_speed_kt != null ? Number(h.wind_speed_kt) : null));

    const buildSparkSvg = (vals, minVal, maxVal, color, refVal, refLabel) => {
      const w = 220;
      const h = 44;
      const valid = vals.map((v, idx) => (v == null ? null : { idx, v })).filter(Boolean);
      if (valid.length < 2) return `<div class="muted">Insufficient trend points</div>`;
      const span = Math.max(1, maxVal - minVal);
      const xStep = (w - 12) / Math.max(1, vals.length - 1);
      const toY = (v) => h - 6 - ((Math.max(minVal, Math.min(maxVal, v)) - minVal) / span) * (h - 12);
      const ptsStr = valid.map((p) => `${(6 + p.idx * xStep).toFixed(1)},${toY(p.v).toFixed(1)}`).join(" ");
      const refY = refVal != null ? toY(refVal).toFixed(1) : null;
      const last = valid[valid.length - 1];
      return `
        <svg viewBox="0 0 ${w} ${h}" class="spark-svg" role="img" aria-label="12h trend">
          ${refY ? `<line x1="4" y1="${refY}" x2="${w - 4}" y2="${refY}" stroke="#d97706" stroke-width="1" stroke-dasharray="3 3" />` : ""}
          <polyline fill="none" stroke="${color}" stroke-width="2" points="${ptsStr}" />
          <circle cx="${(6 + last.idx * xStep).toFixed(1)}" cy="${toY(last.v).toFixed(1)}" r="3" fill="${color}" />
          ${refLabel && refY ? `<text x="6" y="${Math.max(9, Number(refY) - 2)}" font-size="8" fill="#a16207">${escapeHtml(refLabel)}</text>` : ""}
        </svg>
      `;
    };

    const sparkHtml = `
      <div class="spark-grid">
        <div class="spark-card">
          <div class="spark-head"><span>Visibility (12h)</span><strong class="mono">${fmtVis(primary)}</strong></div>
          ${buildSparkSvg(visPts, 0, 10, "#15803d", 3, "3 SM min")}
        </div>
        <div class="spark-card">
          <div class="spark-head"><span>Ceiling (12h)</span><strong class="mono">${primary?.ceiling_ft != null ? `${primary.ceiling_ft.toLocaleString("en-US")} ft` : "Unlim"}</strong></div>
          ${buildSparkSvg(ceilPts, 0, 6000, "#1e40af", 900, "900 ft")}
        </div>
        <div class="spark-card">
          <div class="spark-head"><span>Wind / Gust (12h)</span><strong class="mono">${fmtWind(primary)}</strong></div>
          ${buildSparkSvg(windPts, 0, 30, "#111111", 20, "20 kt")}
        </div>
      </div>
    `;

    histEl.innerHTML = `
      ${sparkHtml}
      <div class="table-scroll table-scroll-capped">
        <table>
          <thead>
            <tr>
              <th>Time (UTC)</th>
              <th>Cat</th>
              <th>Vis</th>
              <th>Wind</th>
              <th>Sky / Ceiling</th>
              <th>Temp/DP</th>
            </tr>
          </thead>
          <tbody>
            ${history
              .map((h) => {
                const ts = h.obs_time_iso ? h.obs_time_iso.slice(11, 16) + "Z" : h.obs_time_z || "--";
                return `
                  <tr>
                    <td class="mono">${escapeHtml(ts)}</td>
                    <td><span class="tag ${statusTagClass(h.flight_category)}">${escapeHtml(h.flight_category)}</span></td>
                    <td class="mono">${escapeHtml(fmtVis(h))}</td>
                    <td class="mono">${escapeHtml(fmtWind(h))}</td>
                    <td class="mono">${escapeHtml(fmtCloudsCompact(h.clouds))}</td>
                    <td class="mono">${h.temp_c != null ? `${h.temp_c}/${h.dewp_c ?? "--"}°C` : "--"}</td>
                  </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  // TAF timeline
  const tafBundle = data.taf || {};
  const taf = tafBundle.taf;
  const tafNoteEl = document.getElementById("taf-station-note");
  tafNoteEl.textContent = tafBundle.nearest_note || "No TAF";
  tafNoteEl.className = `tag ${taf ? "tag-info" : "tag-caution"}`;

  const tafEl = document.getElementById("taf-container");
  if (!taf) {
    tafEl.innerHTML = `<p class="muted">No active TAF available for this location.</p>`;
  } else {
    tafEl.innerHTML = `
      <div class="raw-box">${escapeHtml(taf.raw)}</div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Group</th>
              <th>Valid Window</th>
              <th>Wind</th>
              <th>Vis</th>
              <th>Clouds / WX</th>
              <th>Part 107</th>
            </tr>
          </thead>
          <tbody>
            ${(taf.groups || [])
              .map(
                (g) => `
                <tr>
                  <td class="mono"><strong>${escapeHtml(g.change_type)}</strong></td>
                  <td class="mono">${escapeHtml(g.time_window || "--")}</td>
                  <td class="mono">${escapeHtml(fmtWind(g))}</td>
                  <td class="mono">${escapeHtml(fmtVis(g))}</td>
                  <td class="mono">${escapeHtml(fmtCloudsCompact(g.clouds))} ${escapeHtml(g.wx_string || "")}</td>
                  <td>
                    <span class="tag ${statusTagClass(g.part107_status)}">${escapeHtml(g.part107_status)}</span>
                    <div class="muted">${escapeHtml(g.part107_note || "")}</div>
                  </td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }
}
