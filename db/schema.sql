-- Canonical SQLite schema for UAS Live Ops Control Online (L.O.C.O.)
-- Shared between Python Desktop (core/db.py) and Standalone PWA (web/js/db.js + sql.js)

CREATE TABLE IF NOT EXISTS sites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    default_icao TEXT,
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS aircraft_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    max_wind_kt REAL NOT NULL,
    max_gust_kt REAL NOT NULL,
    notes TEXT DEFAULT '',
    is_default INTEGER NOT NULL DEFAULT 0,
    min_temp_c REAL DEFAULT 0,
    max_temp_c REAL DEFAULT 40,
    ip_rating TEXT DEFAULT '',
    max_ceiling_ft INTEGER DEFAULT 16400,
    cat1_eligible INTEGER NOT NULL DEFAULT 0,
    profile_key TEXT DEFAULT '',
    manufacturer TEXT DEFAULT '',
    category TEXT DEFAULT 'prosumer',
    weight_g INTEGER NOT NULL DEFAULT 0,
    max_wind_mps REAL NOT NULL DEFAULT 0,
    max_gust_mps REAL NOT NULL DEFAULT 0,
    max_speed_mps REAL NOT NULL DEFAULT 0,
    max_flight_time_min INTEGER NOT NULL DEFAULT 0,
    service_ceiling_m INTEGER NOT NULL DEFAULT 5000,
    remote_id_builtin INTEGER NOT NULL DEFAULT 1,
    blue_uas INTEGER NOT NULL DEFAULT 0,
    vtol INTEGER NOT NULL DEFAULT 0,
    camera_summary TEXT DEFAULT '',
    best_for_json TEXT DEFAULT '[]',
    risk_notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS api_cache (
    cache_key TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    expires_at REAL NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recent_queries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    query_text TEXT NOT NULL,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    label TEXT NOT NULL,
    primary_icao TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mission_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    logged_at TEXT NOT NULL,
    rpic TEXT NOT NULL DEFAULT '',
    site_label TEXT NOT NULL,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    primary_icao TEXT,
    secondary_icao TEXT,
    aircraft_name TEXT NOT NULL,
    verdict TEXT NOT NULL,
    effective_max_alt_ft INTEGER NOT NULL DEFAULT 400,
    raw_metar TEXT DEFAULT '',
    raw_taf TEXT DEFAULT '',
    tfr_status TEXT DEFAULT '',
    aloft_laanc_status TEXT DEFAULT 'unverified',
    aloft_laanc_ceiling_ft INTEGER,
    aloft_auth_id TEXT,
    checklist_completed INTEGER NOT NULL DEFAULT 0,
    checklist_total INTEGER NOT NULL DEFAULT 0,
    checklist_json TEXT NOT NULL DEFAULT '{}',
    notes TEXT DEFAULT '',
    snapshot_json TEXT NOT NULL DEFAULT '{}',
    vo_assigned INTEGER NOT NULL DEFAULT 0,
    vo_name TEXT DEFAULT '',
    vo_comms TEXT DEFAULT '',
    vo_briefed INTEGER NOT NULL DEFAULT 0,
    ins_required INTEGER NOT NULL DEFAULT 0,
    ins_provider TEXT DEFAULT '',
    ins_plan TEXT DEFAULT '',
    ins_limit TEXT DEFAULT '',
    ins_status TEXT DEFAULT '',
    ins_policy_id TEXT DEFAULT '',
    ins_window TEXT DEFAULT '',
    ins_additional_insured TEXT DEFAULT '',
    ins_coi_verified INTEGER NOT NULL DEFAULT 0,
    ins_provider_id TEXT DEFAULT '',
    ins_category TEXT DEFAULT '',
    ins_underwriter TEXT DEFAULT '',
    ins_hull_coverage INTEGER NOT NULL DEFAULT 0,
    ins_payload_coverage INTEGER NOT NULL DEFAULT 0,
    ins_effective_date TEXT DEFAULT '',
    ins_expiry_date TEXT DEFAULT '',
    ins_coi_ref TEXT DEFAULT '',
    ins_notes TEXT DEFAULT '',
    night_ops_enabled INTEGER NOT NULL DEFAULT 0,
    night_strobe_model TEXT DEFAULT '',
    night_strobe_mount TEXT DEFAULT '',
    night_strobe_battery TEXT DEFAULT '',
    night_laanc_auth TEXT DEFAULT '',
    night_ops_compliant INTEGER NOT NULL DEFAULT 0,
    cat1_oop INTEGER NOT NULL DEFAULT 0,
    chk_currency TEXT DEFAULT '',
    chk_pressure TEXT DEFAULT '',
    chk_familiarity TEXT DEFAULT '',
    chk_auth_id TEXT DEFAULT '',
    chk_abort_wind_kt TEXT DEFAULT '',
    chk_abort_vis_sm TEXT DEFAULT '',
    chk_abort_batt_pct TEXT DEFAULT '',
    chk_rpic_cert TEXT DEFAULT '',
    chk_signoff_sig TEXT DEFAULT '',
    chk_signoff_at TEXT DEFAULT '',
    laanc_provider TEXT DEFAULT 'Aloft',
    laanc_auth_type TEXT DEFAULT 'NRT',
    laanc_grid_reference TEXT DEFAULT '',
    laanc_waiver_shared INTEGER NOT NULL DEFAULT 0,
    laanc_sgi_number TEXT DEFAULT '',
    laanc_filed_by TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS user_prefs (
    pref_key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
