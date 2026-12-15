/** Browser SQLite Database Layer (sql.js WASM + IndexedDB persistence) — zero external dependencies */

const IDB_NAME = "loco-pwa-db";
const IDB_STORE = "sqlite";
const IDB_KEY = "loco-db-v1";
const SAVE_DEBOUNCE_MS = 500;
const RECENT_QUERY_LIMIT = 10;
const SQLITE_MAGIC = "SQLite format 3\0";

let _SQL = null;
let _db = null;
let _schemaSqlCache = "";
let _aircraftCatalogCache = [];
let _saveTimer = null;
let _lifecycleBound = false;

function utcNowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable in this browser"));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(IDB_STORE)) {
        idb.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB"));
  });
}

async function idbGet(key) {
  const idb = await openIdb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error("IndexedDB read error"));
    });
  } finally {
    idb.close();
  }
}

async function idbSet(key, val) {
  const idb = await openIdb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, "readwrite");
      const req = tx.objectStore(IDB_STORE).put(val, key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error || new Error("IndexedDB write error"));
    });
  } finally {
    idb.close();
  }
}

async function idbDelete(key) {
  const idb = await openIdb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, "readwrite");
      const req = tx.objectStore(IDB_STORE).delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error || new Error("IndexedDB delete error"));
    });
  } finally {
    idb.close();
  }
}

async function loadSqlJsEngine() {
  if (_SQL) return _SQL;
  if (typeof window.initSqlJs !== "function") {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/vendor/sql-wasm.js";
      script.async = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error("Failed to load /vendor/sql-wasm.js"));
      document.head.appendChild(script);
    });
  }
  _SQL = await window.initSqlJs({
    locateFile: (file) => `/vendor/${file}`,
  });
  return _SQL;
}

function queryAll(sql, params = []) {
  if (!_db) throw new Error("Database not initialized");
  const stmt = _db.prepare(sql);
  const rows = [];
  try {
    stmt.bind(params);
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
  } finally {
    stmt.free();
  }
  return rows;
}

function queryOne(sql, params = []) {
  const rows = queryAll(sql, params);
  return rows.length ? rows[0] : null;
}

function lastInsertId() {
  const row = queryOne("SELECT last_insert_rowid() AS id");
  return row ? Number(row.id) : 0;
}

export async function flushDatabaseSave() {
  if (_saveTimer) {
    clearTimeout(_saveTimer);
    _saveTimer = null;
  }
  if (!_db) return;
  const bytes = _db.export();
  await idbSet(IDB_KEY, bytes);
}

export function scheduleSave() {
  if (_saveTimer) clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => {
    flushDatabaseSave().catch(() => {});
  }, SAVE_DEBOUNCE_MS);
}

function bindLifecycleFlush() {
  if (_lifecycleBound || typeof window === "undefined") return;
  _lifecycleBound = true;
  const flush = () => {
    if (_saveTimer) {
      flushDatabaseSave().catch(() => {});
    }
  };
  window.addEventListener("pagehide", flush);
  window.addEventListener("beforeunload", flush);
}

function isWriteSql(sql) {
  return /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP)\b/i.test(String(sql || ""));
}

export function exec(sql, params = []) {
  if (!_db) throw new Error("Database not initialized");
  if (isWriteSql(sql)) {
    _db.run(sql, params);
    scheduleSave();
    return [];
  }
  return queryAll(sql, params);
}

function normalizeAircraftCatalog(rawCatalog) {
  if (Array.isArray(rawCatalog)) return rawCatalog;
  if (rawCatalog && Array.isArray(rawCatalog.profiles)) return rawCatalog.profiles;
  const embedded = typeof window !== "undefined" ? window.LOCO_CONFIG?.aircraft_profiles : null;
  if (embedded && Array.isArray(embedded.profiles)) return embedded.profiles;
  return [];
}

function seedAircraftProfiles(catalog) {
  if (!_db) return;
  const existingCount = Number(queryOne("SELECT COUNT(*) AS cnt FROM aircraft_profiles")?.cnt || 0);
  const profiles = normalizeAircraftCatalog(catalog);
  if (!profiles.length) return;

  for (const raw of profiles) {
    const mfr = String(raw.manufacturer || "").trim();
    const model = String(raw.model || "").trim();
    const name = String(raw.name || `${mfr} ${model}`.trim()).trim();
    if (!name) continue;
    const maxW = Number(raw.max_wind_kt ?? (raw.max_wind_mps ? Number(raw.max_wind_mps) * 1.94384 : 23));
    const maxG = Number(raw.max_gust_kt ?? (raw.max_gust_mps ? Number(raw.max_gust_mps) * 1.94384 : maxW));
    const minTc = Number(raw.thermal_min_c ?? raw.min_temp_c ?? 0);
    const maxTc = Number(raw.thermal_max_c ?? raw.max_temp_c ?? 40);
    const ipRating = String(raw.ip_rating || "");
    const ceilM = Number(raw.service_ceiling_m ?? 5000);
    const maxCeilFt = Math.round(ceilM * 3.28084);
    const cat1 = raw.cat1_eligible ? 1 : 0;
    const profileKey = String(raw.id || name.toLowerCase().replace(/\s+/g, "_"));
    const category = String(raw.category || "prosumer");
    const wtG = Number(raw.weight_g || 0);
    const wMps = Number(raw.max_wind_mps || 0);
    const gMps = Number(raw.max_gust_mps || 0);
    const spdMps = Number(raw.max_speed_mps || 0);
    const ftMin = Number(raw.max_flight_time_min || 0);
    const ridBuiltin = raw.remote_id_builtin === false ? 0 : 1;
    const blueUas = raw.blue_uas ? 1 : 0;
    const vtol = raw.vtol ? 1 : 0;
    const camSum = String(raw.camera_summary || "");
    const bestFor = JSON.stringify(Array.isArray(raw.best_for) ? raw.best_for : []);
    const riskNotes = String(raw.risk_notes || "");
    const isDef = raw.is_default && existingCount === 0 ? 1 : 0;

    _db.run(
      `INSERT OR IGNORE INTO aircraft_profiles
         (name, max_wind_kt, max_gust_kt, notes, is_default, min_temp_c, max_temp_c,
          ip_rating, max_ceiling_ft, cat1_eligible, profile_key, manufacturer, category,
          weight_g, max_wind_mps, max_gust_mps, max_speed_mps, max_flight_time_min,
          service_ceiling_m, remote_id_builtin, blue_uas, vtol, camera_summary,
          best_for_json, risk_notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name,
        maxW,
        maxG,
        riskNotes,
        isDef,
        minTc,
        maxTc,
        ipRating,
        maxCeilFt,
        cat1,
        profileKey,
        mfr,
        category,
        wtG,
        wMps,
        gMps,
        spdMps,
        ftMin,
        ceilM,
        ridBuiltin,
        blueUas,
        vtol,
        camSum,
        bestFor,
        riskNotes,
      ]
    );
  }
}

export async function initDatabase({ schemaSql = "", aircraftCatalog = null } = {}) {
  bindLifecycleFlush();
  const SQL = await loadSqlJsEngine();

  let schema = schemaSql;
  if (!schema && typeof window !== "undefined" && window.LOCO_SCHEMA_SQL) {
    schema = window.LOCO_SCHEMA_SQL;
  }
  if (!schema && typeof fetch === "function") {
    const resp = await fetch("/db/schema.sql");
    if (resp.ok) schema = await resp.text();
  }
  _schemaSqlCache = schema || "";
  if (aircraftCatalog) _aircraftCatalogCache = aircraftCatalog;

  let stored = null;
  try {
    stored = await idbGet(IDB_KEY);
  } catch {
    stored = null;
  }

  if (stored && stored.byteLength) {
    _db = new SQL.Database(new Uint8Array(stored));
  } else {
    _db = new SQL.Database();
  }

  if (_schemaSqlCache) {
    _db.run(_schemaSqlCache);
  }
  seedAircraftProfiles(_aircraftCatalogCache);
  await flushDatabaseSave();
  return _db;
}

/* Sites */
export function listSites() {
  return queryAll("SELECT id, name, lat, lon, default_icao, notes, created_at FROM sites ORDER BY id ASC");
}

export function saveSite({ name, lat, lon, default_icao = null, notes = "" }) {
  const cleanName = String(name || "").trim();
  if (!cleanName) throw new Error("Location name is required");
  const now = utcNowIso();
  _db.run(
    "INSERT INTO sites (name, lat, lon, default_icao, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [cleanName, Number(lat), Number(lon), String(default_icao || "").trim().toUpperCase() || null, String(notes || "").trim(), now]
  );
  const row = queryOne("SELECT id, name, lat, lon, default_icao, notes, created_at FROM sites WHERE id = ?", [lastInsertId()]);
  scheduleSave();
  return row;
}

export function deleteSite(siteId) {
  _db.run("DELETE FROM sites WHERE id = ?", [Number(siteId)]);
  const changed = _db.getRowsModified() > 0;
  if (changed) scheduleSave();
  return changed;
}

/* Aircraft Profiles */
function decodeAircraft(row) {
  if (!row) return null;
  const out = { ...row };
  out.cat1_eligible = Boolean(out.cat1_eligible);
  out.is_default = Boolean(out.is_default);
  out.remote_id_builtin = out.remote_id_builtin === undefined ? true : Boolean(out.remote_id_builtin);
  out.blue_uas = Boolean(out.blue_uas);
  out.vtol = Boolean(out.vtol);
  try {
    const bf = out.best_for_json ? JSON.parse(out.best_for_json) : [];
    out.best_for = Array.isArray(bf) ? bf : [];
  } catch {
    out.best_for = [];
  }
  delete out.best_for_json;
  return out;
}

export function listAircraft() {
  return queryAll("SELECT * FROM aircraft_profiles ORDER BY is_default DESC, id ASC").map(decodeAircraft);
}

export function getAircraft(aircraftId = null) {
  let row = null;
  if (aircraftId != null) {
    row = queryOne("SELECT * FROM aircraft_profiles WHERE id = ?", [Number(aircraftId)]);
  }
  if (!row) {
    row = queryOne("SELECT * FROM aircraft_profiles ORDER BY is_default DESC, id ASC LIMIT 1");
  }
  return decodeAircraft(row);
}

export function upsertAircraft(payload) {
  const name = String(payload?.name || "").trim();
  if (!name) throw new Error("Aircraft name is required");
  const maxW = Number(payload.max_wind_kt ?? 23);
  const maxG = Number(payload.max_gust_kt ?? maxW);
  const minTc = Number(payload.min_temp_c ?? 0);
  const maxTc = Number(payload.max_temp_c ?? 40);
  const ipRating = String(payload.ip_rating || "").trim();
  const ceilFt = Number(payload.max_ceiling_ft ?? 16400);
  const cat1 = payload.cat1_eligible ? 1 : 0;
  const rid = payload.remote_id_builtin === false ? 0 : 1;
  const blue = payload.blue_uas ? 1 : 0;
  const vtol = payload.vtol ? 1 : 0;
  const isDefault = payload.is_default ? 1 : 0;
  const notes = String(payload.notes || payload.risk_notes || "").trim();

  if (isDefault) {
    _db.run("UPDATE aircraft_profiles SET is_default = 0");
  }

  let targetId = payload.id != null ? Number(payload.id) : null;
  if (targetId != null) {
    _db.run(
      `UPDATE aircraft_profiles
       SET name = ?, max_wind_kt = ?, max_gust_kt = ?, notes = ?, is_default = ?,
           min_temp_c = ?, max_temp_c = ?, ip_rating = ?, max_ceiling_ft = ?,
           cat1_eligible = ?, remote_id_builtin = ?, blue_uas = ?, vtol = ?
       WHERE id = ?`,
      [name, maxW, maxG, notes, isDefault, minTc, maxTc, ipRating, ceilFt, cat1, rid, blue, vtol, targetId]
    );
  } else {
    _db.run(
      `INSERT INTO aircraft_profiles
         (name, max_wind_kt, max_gust_kt, notes, is_default, min_temp_c, max_temp_c,
          ip_rating, max_ceiling_ft, cat1_eligible, remote_id_builtin, blue_uas, vtol)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET
         max_wind_kt = excluded.max_wind_kt,
         max_gust_kt = excluded.max_gust_kt,
         notes = excluded.notes,
         is_default = excluded.is_default,
         min_temp_c = excluded.min_temp_c,
         max_temp_c = excluded.max_temp_c,
         ip_rating = excluded.ip_rating,
         max_ceiling_ft = excluded.max_ceiling_ft,
         cat1_eligible = excluded.cat1_eligible,
         remote_id_builtin = excluded.remote_id_builtin,
         blue_uas = excluded.blue_uas,
         vtol = excluded.vtol`,
      [name, maxW, maxG, notes, isDefault, minTc, maxTc, ipRating, ceilFt, cat1, rid, blue, vtol]
    );
    const found = queryOne("SELECT id FROM aircraft_profiles WHERE name = ?", [name]);
    targetId = found ? Number(found.id) : lastInsertId();
  }
  scheduleSave();
  return getAircraft(targetId);
}

export function deleteAircraft(aircraftId) {
  const count = Number(queryOne("SELECT COUNT(*) AS cnt FROM aircraft_profiles")?.cnt || 0);
  if (count <= 1) throw new Error("At least one aircraft profile must remain");
  _db.run("DELETE FROM aircraft_profiles WHERE id = ?", [Number(aircraftId)]);
  const changed = _db.getRowsModified() > 0;
  if (changed) scheduleSave();
  return changed;
}

/* Recent Queries */
export function listRecentQueries(limit = RECENT_QUERY_LIMIT) {
  return queryAll(
    "SELECT id, query_text, lat, lon, label, primary_icao, created_at FROM recent_queries ORDER BY id DESC LIMIT ?",
    [Math.min(RECENT_QUERY_LIMIT, Math.max(1, Number(limit) || RECENT_QUERY_LIMIT))]
  );
}

export function addRecentQuery({ query_text, lat, lon, label, primary_icao = null }) {
  const now = utcNowIso();
  _db.run("DELETE FROM recent_queries WHERE query_text = ?", [String(query_text || "")]);
  _db.run(
    "INSERT INTO recent_queries (query_text, lat, lon, label, primary_icao, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [String(query_text || ""), Number(lat), Number(lon), String(label || ""), primary_icao || null, now]
  );
  _db.run(
    `DELETE FROM recent_queries WHERE id NOT IN (SELECT id FROM recent_queries ORDER BY id DESC LIMIT ${RECENT_QUERY_LIMIT})`
  );
  scheduleSave();
}

/* API TTL Cache */
export function getCache(key) {
  const row = queryOne("SELECT payload_json, expires_at FROM api_cache WHERE cache_key = ?", [String(key)]);
  if (!row) return null;
  if (Date.now() / 1000 >= Number(row.expires_at)) {
    _db.run("DELETE FROM api_cache WHERE cache_key = ?", [String(key)]);
    scheduleSave();
    return null;
  }
  try {
    return JSON.parse(row.payload_json);
  } catch {
    return null;
  }
}

export function setCache(key, payload, ttlSeconds = 300) {
  const exp = Date.now() / 1000 + Number(ttlSeconds || 0);
  const now = utcNowIso();
  _db.run(
    `INSERT INTO api_cache (cache_key, payload_json, expires_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       payload_json = excluded.payload_json,
       expires_at = excluded.expires_at,
       updated_at = excluded.updated_at`,
    [String(key), JSON.stringify(payload), exp, now]
  );
  scheduleSave();
}

/* Mission Logs */
function decodeMissionRow(row, includeSnapshot = false) {
  if (!row) return null;
  const out = { ...row };
  for (const bKey of [
    "vo_assigned",
    "vo_briefed",
    "ins_required",
    "ins_coi_verified",
    "ins_hull_coverage",
    "ins_payload_coverage",
    "night_ops_enabled",
    "night_ops_compliant",
    "cat1_oop",
    "laanc_waiver_shared",
  ]) {
    out[bKey] = Boolean(out[bKey]);
  }
  try {
    out.checklist = out.checklist_json ? JSON.parse(out.checklist_json) : {};
  } catch {
    out.checklist = {};
  }
  delete out.checklist_json;
  if (includeSnapshot) {
    try {
      out.snapshot = out.snapshot_json ? JSON.parse(out.snapshot_json) : {};
    } catch {
      out.snapshot = {};
    }
  }
  delete out.snapshot_json;
  return out;
}

export function createMission(payload) {
  const now = utcNowIso();
  const cols = [
    "logged_at", "rpic", "site_label", "lat", "lon", "primary_icao", "secondary_icao",
    "aircraft_name", "verdict", "effective_max_alt_ft", "raw_metar", "raw_taf",
    "tfr_status", "aloft_laanc_status", "aloft_laanc_ceiling_ft", "aloft_auth_id",
    "checklist_completed", "checklist_total", "checklist_json", "notes", "snapshot_json",
    "vo_assigned", "vo_name", "vo_comms", "vo_briefed",
    "ins_required", "ins_provider", "ins_plan", "ins_limit", "ins_status",
    "ins_policy_id", "ins_window", "ins_additional_insured", "ins_coi_verified",
    "ins_provider_id", "ins_category", "ins_underwriter", "ins_hull_coverage",
    "ins_payload_coverage", "ins_effective_date", "ins_expiry_date", "ins_coi_ref", "ins_notes",
    "night_ops_enabled", "night_strobe_model", "night_strobe_mount",
    "night_strobe_battery", "night_laanc_auth", "night_ops_compliant", "cat1_oop",
    "chk_currency", "chk_pressure", "chk_familiarity", "chk_auth_id",
    "chk_abort_wind_kt", "chk_abort_vis_sm", "chk_abort_batt_pct",
    "chk_rpic_cert", "chk_signoff_sig", "chk_signoff_at",
    "laanc_provider", "laanc_auth_type", "laanc_grid_reference",
    "laanc_waiver_shared", "laanc_sgi_number", "laanc_filed_by",
  ];
  const p = payload || {};
  const vals = [
    p.logged_at || now,
    String(p.rpic || ""),
    String(p.site_label || ""),
    Number(p.lat || 0),
    Number(p.lon || 0),
    p.primary_icao || null,
    p.secondary_icao || null,
    String(p.aircraft_name || ""),
    String(p.verdict || "GO"),
    Number(p.effective_max_alt_ft ?? 400),
    String(p.raw_metar || ""),
    String(p.raw_taf || ""),
    String(p.tfr_status || ""),
    String(p.aloft_laanc_status || "unverified"),
    p.aloft_laanc_ceiling_ft != null ? Number(p.aloft_laanc_ceiling_ft) : null,
    p.aloft_auth_id || null,
    Number(p.checklist_completed || 0),
    Number(p.checklist_total || 0),
    JSON.stringify(p.checklist || {}),
    String(p.notes || ""),
    JSON.stringify(p.snapshot || {}),
    p.vo_assigned ? 1 : 0,
    String(p.vo_name || ""),
    String(p.vo_comms || ""),
    p.vo_briefed ? 1 : 0,
    p.ins_required ? 1 : 0,
    String(p.ins_provider || ""),
    String(p.ins_plan || ""),
    String(p.ins_limit || ""),
    String(p.ins_status || ""),
    String(p.ins_policy_id || ""),
    String(p.ins_window || ""),
    String(p.ins_additional_insured || ""),
    p.ins_coi_verified ? 1 : 0,
    String(p.ins_provider_id || ""),
    String(p.ins_category || ""),
    String(p.ins_underwriter || ""),
    p.ins_hull_coverage ? 1 : 0,
    p.ins_payload_coverage ? 1 : 0,
    String(p.ins_effective_date || ""),
    String(p.ins_expiry_date || ""),
    String(p.ins_coi_ref || ""),
    String(p.ins_notes || ""),
    p.night_ops_enabled ? 1 : 0,
    String(p.night_strobe_model || ""),
    String(p.night_strobe_mount || ""),
    String(p.night_strobe_battery || ""),
    String(p.night_laanc_auth || ""),
    p.night_ops_compliant ? 1 : 0,
    p.cat1_oop ? 1 : 0,
    String(p.chk_currency || ""),
    String(p.chk_pressure || ""),
    String(p.chk_familiarity || ""),
    String(p.chk_auth_id || ""),
    String(p.chk_abort_wind_kt || ""),
    String(p.chk_abort_vis_sm || ""),
    String(p.chk_abort_batt_pct || ""),
    String(p.chk_rpic_cert || ""),
    String(p.chk_signoff_sig || ""),
    String(p.chk_signoff_at || ""),
    String(p.laanc_provider || "Aloft"),
    String(p.laanc_auth_type || "NRT"),
    String(p.laanc_grid_reference || ""),
    p.laanc_waiver_shared ? 1 : 0,
    String(p.laanc_sgi_number || ""),
    String(p.laanc_filed_by || ""),
  ];
  const placeholders = cols.map(() => "?").join(", ");
  _db.run(`INSERT INTO mission_logs (${cols.join(", ")}) VALUES (${placeholders})`, vals);
  const created = getMission(lastInsertId());
  scheduleSave();
  return created;
}

export function listMissions({ q = "", verdict = "", limit = 100, includeSnapshot = false } = {}) {
  const clauses = [];
  const params = [];
  const v = String(verdict || "").toUpperCase();
  if (v === "GO" || v === "CAUTION" || v === "NO-GO") {
    clauses.push("verdict = ?");
    params.push(v);
  }
  if (q && String(q).trim()) {
    const like = `%${String(q).trim()}%`;
    const searchCols = [
      "site_label", "COALESCE(primary_icao, '')", "aircraft_name",
      "COALESCE(aloft_auth_id, '')", "COALESCE(laanc_provider, '')",
      "COALESCE(laanc_sgi_number, '')", "COALESCE(laanc_grid_reference, '')",
      "COALESCE(vo_name, '')", "COALESCE(ins_policy_id, '')",
      "COALESCE(ins_additional_insured, '')", "COALESCE(ins_underwriter, '')",
      "COALESCE(ins_coi_ref, '')", "COALESCE(night_strobe_model, '')",
      "COALESCE(night_laanc_auth, '')", "COALESCE(chk_auth_id, '')",
      "COALESCE(chk_rpic_cert, '')", "notes", "raw_metar",
    ];
    clauses.push(`(${searchCols.map((c) => `${c} LIKE ?`).join(" OR ")})`);
    for (let i = 0; i < searchCols.length; i += 1) params.push(like);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  params.push(Number(limit || 100));
  return queryAll(`SELECT * FROM mission_logs ${where} ORDER BY id DESC LIMIT ?`, params).map((r) =>
    decodeMissionRow(r, includeSnapshot)
  );
}

export function getMission(id) {
  const row = queryOne("SELECT * FROM mission_logs WHERE id = ?", [Number(id)]);
  return decodeMissionRow(row, true);
}

export function deleteMission(id) {
  _db.run("DELETE FROM mission_logs WHERE id = ?", [Number(id)]);
  const changed = _db.getRowsModified() > 0;
  if (changed) scheduleSave();
  return changed;
}

export function exportMissionsCsv() {
  const rows = listMissions({ limit: 10000, includeSnapshot: false });
  const columns = [
    "id", "logged_at", "rpic", "vo_assigned", "vo_name", "vo_comms", "vo_briefed",
    "ins_required", "ins_provider", "ins_plan", "ins_limit", "ins_status",
    "ins_policy_id", "ins_window", "ins_additional_insured", "ins_coi_verified",
    "ins_provider_id", "ins_category", "ins_underwriter", "ins_hull_coverage",
    "ins_payload_coverage", "ins_effective_date", "ins_expiry_date", "ins_coi_ref", "ins_notes",
    "night_ops_enabled", "night_strobe_model", "night_strobe_mount",
    "night_strobe_battery", "night_laanc_auth", "night_ops_compliant",
    "site_label", "lat", "lon", "primary_icao", "secondary_icao",
    "aircraft_name", "cat1_oop", "verdict", "effective_max_alt_ft", "tfr_status",
    "aloft_laanc_status", "aloft_laanc_ceiling_ft", "aloft_auth_id",
    "laanc_provider", "laanc_auth_type", "laanc_grid_reference",
    "laanc_waiver_shared", "laanc_sgi_number", "laanc_filed_by",
    "checklist_completed", "checklist_total",
    "chk_currency", "chk_pressure", "chk_familiarity", "chk_auth_id",
    "chk_abort_wind_kt", "chk_abort_vis_sm", "chk_abort_batt_pct",
    "chk_rpic_cert", "chk_signoff_sig", "chk_signoff_at",
    "raw_metar", "raw_taf", "notes",
  ];
  const esc = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.join(",")];
  for (const r of rows) {
    lines.push(columns.map((c) => esc(r[c])).join(","));
  }
  return lines.join("\r\n");
}

export function exportMissionsJson() {
  return JSON.stringify(
    {
      exported_at: utcNowIso(),
      missions: listMissions({ limit: 10000, includeSnapshot: true }),
    },
    null,
    2
  );
}

/* Preferences (Checklist, Insurance, Night Ops, LAANC, Compact toggle) */
export function getPref(key, fallback = null) {
  const row = queryOne("SELECT value_json FROM user_prefs WHERE pref_key = ?", [String(key)]);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json);
  } catch {
    return fallback;
  }
}

export function setPref(key, value) {
  _db.run(
    `INSERT INTO user_prefs (pref_key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(pref_key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`,
    [String(key), JSON.stringify(value), utcNowIso()]
  );
  scheduleSave();
}

/* Backup / Restore / Clear All Data */
export function exportDatabaseBytes() {
  if (!_db) throw new Error("Database not initialized");
  return _db.export();
}

export function downloadDatabaseBackup() {
  const bytes = exportDatabaseBytes();
  const blob = new Blob([bytes], { type: "application/x-sqlite3" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `loco-backup-${stamp}.db`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function importDatabaseFile(file) {
  if (!file) throw new Error("No database file selected");
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const header = String.fromCharCode(...bytes.slice(0, 16));
  if (header !== SQLITE_MAGIC) {
    throw new Error("Invalid file — expected a SQLite (.db) backup");
  }
  const SQL = await loadSqlJsEngine();
  const nextDb = new SQL.Database(bytes);
  if (_schemaSqlCache) nextDb.run(_schemaSqlCache);
  if (_db && typeof _db.close === "function") {
    try {
      _db.close();
    } catch {
      // ignore close errors
    }
  }
  _db = nextDb;
  seedAircraftProfiles(_aircraftCatalogCache);
  await flushDatabaseSave();
  return _db;
}

export async function clearAllData() {
  if (_saveTimer) {
    clearTimeout(_saveTimer);
    _saveTimer = null;
  }
  if (_db && typeof _db.close === "function") {
    try {
      _db.close();
    } catch {
      // ignore close errors
    }
    _db = null;
  }
  await idbDelete(IDB_KEY).catch(() => {});
  if (typeof window !== "undefined" && window.localStorage) {
    for (const k of Object.keys(window.localStorage)) {
      if (k.startsWith("uas_") || k.startsWith("loco_")) {
        window.localStorage.removeItem(k);
      }
    }
  }
  return initDatabase({
    schemaSql: _schemaSqlCache,
    aircraftCatalog: _aircraftCatalogCache,
  });
}
