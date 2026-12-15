"""SQLite persistence for saved locations, aircraft profiles, recent queries, and mission logs."""

from __future__ import annotations

import csv
import io
import json
import os
import sqlite3
import time
from collections.abc import Iterator
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "uas_ops.db"
AIRCRAFT_CATALOG_PATH = Path(__file__).resolve().parent.parent / "config" / "aircraft-profiles.json"

RECENT_QUERY_LIMIT = 10

FALLBACK_AIRCRAFT_CATALOG = [
    {
        "id": "dji_mavic2pro",
        "manufacturer": "DJI",
        "model": "Mavic 2 Pro",
        "category": "prosumer",
        "is_default": True,
        "weight_g": 907,
        "max_wind_mps": 11.8,
        "max_gust_mps": 13.9,
        "max_wind_kt": 23.0,
        "max_gust_kt": 27.0,
        "max_speed_mps": 20,
        "max_flight_time_min": 31,
        "thermal_min_c": 0,
        "thermal_max_c": 40,
        "ip_rating": None,
        "service_ceiling_m": 5000,
        "remote_id_builtin": True,
        "cat1_eligible": False,
        "blue_uas": False,
        "vtol": False,
        "camera_summary": "1-inch 20MP Hasselblad CMOS",
        "best_for": ["commercial_video", "real_estate"],
        "risk_notes": "Operator baseline aircraft. FAA Standard Remote ID supported via firmware.",
    },
    {
        "id": "dji_neo",
        "manufacturer": "DJI",
        "model": "Neo",
        "category": "sub_250g",
        "is_default": False,
        "weight_g": 135,
        "max_wind_mps": 8,
        "max_gust_mps": 8,
        "max_wind_kt": 15.5,
        "max_gust_kt": 15.5,
        "max_speed_mps": 16,
        "max_flight_time_min": 18,
        "thermal_min_c": -10,
        "thermal_max_c": 40,
        "ip_rating": None,
        "service_ceiling_m": 2000,
        "remote_id_builtin": False,
        "cat1_eligible": True,
        "blue_uas": False,
        "vtol": False,
        "camera_summary": "4K video, 12MP stills, single-axis gimbal",
        "best_for": ["social_content", "vlogging", "OOP_shots"],
        "risk_notes": "Max wind resistance 8 m/s (~15.5 kt); sub-250g; external Remote ID module required for US Part 107 ops.",
    },
]


def _load_seed_aircraft_rows() -> list[tuple[Any, ...]]:
    raw_profiles = FALLBACK_AIRCRAFT_CATALOG
    if AIRCRAFT_CATALOG_PATH.is_file():
        try:
            loaded = json.loads(AIRCRAFT_CATALOG_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, dict) and isinstance(loaded.get("profiles"), list) and loaded["profiles"]:
                raw_profiles = loaded["profiles"]
        except Exception:
            raw_profiles = FALLBACK_AIRCRAFT_CATALOG

    rows: list[tuple[Any, ...]] = []
    for p in raw_profiles:
        mfr = str(p.get("manufacturer") or "").strip()
        model = str(p.get("model") or p.get("name") or "").strip()
        full_name = f"{mfr} {model}".strip() if mfr and not model.lower().startswith(mfr.lower()) else model
        wind_mps = float(p.get("max_wind_mps") or 0.0)
        gust_mps = float(p.get("max_gust_mps") or wind_mps)
        wind_kt = round(float(p["max_wind_kt"]), 1) if p.get("max_wind_kt") is not None else round(wind_mps * 1.943844, 1)
        gust_kt = round(float(p["max_gust_kt"]), 1) if p.get("max_gust_kt") is not None else round(gust_mps * 1.943844, 1)
        ceil_m = int(p.get("service_ceiling_m") or 5000)
        ceil_ft = int(p["max_ceiling_ft"]) if p.get("max_ceiling_ft") is not None else round(ceil_m * 3.28084)
        best_for = p.get("best_for") if isinstance(p.get("best_for"), list) else []
        rows.append((
            full_name,
            wind_kt,
            gust_kt,
            str(p.get("risk_notes") or p.get("notes") or "").strip(),
            1 if p.get("is_default") else 0,
            float(p.get("thermal_min_c") if p.get("thermal_min_c") is not None else 0.0),
            float(p.get("thermal_max_c") if p.get("thermal_max_c") is not None else 40.0),
            str(p.get("ip_rating") or "").strip(),
            ceil_ft,
            1 if p.get("cat1_eligible") else 0,
            str(p.get("id") or "").strip(),
            mfr,
            str(p.get("category") or "prosumer").strip(),
            int(p.get("weight_g") or 0),
            wind_mps,
            gust_mps,
            float(p.get("max_speed_mps") or 0.0),
            int(p.get("max_flight_time_min") or 0),
            ceil_m,
            1 if p.get("remote_id_builtin", True) else 0,
            1 if p.get("blue_uas") else 0,
            1 if p.get("vtol") else 0,
            str(p.get("camera_summary") or "").strip(),
            json.dumps(best_for),
            str(p.get("risk_notes") or "").strip(),
        ))
    return rows


SEED_AIRCRAFT = _load_seed_aircraft_rows()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def get_db_path(db_path: str | Path | None = None) -> Path:
    if db_path is not None:
        return Path(db_path)
    env_path = os.environ.get("UAS_DB_PATH")
    if env_path:
        return Path(env_path)
    return DEFAULT_DB_PATH


@contextmanager
def _connect(db_path: str | Path | None = None) -> Iterator[sqlite3.Connection]:
    path = get_db_path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=10)
    conn.row_factory = sqlite3.Row
    with closing(conn):
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA busy_timeout=10000")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise


def init_db(db_path: str | Path | None = None) -> Path:
    path = get_db_path(db_path)
    with _connect(path) as conn:
        conn.executescript(
            """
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
            """
        )

        # Safe migration for existing aircraft_profiles tables
        ac_cols = {r[1] for r in conn.execute("PRAGMA table_info(aircraft_profiles)").fetchall()}
        migrations = [
            ("min_temp_c", "ALTER TABLE aircraft_profiles ADD COLUMN min_temp_c REAL DEFAULT 0"),
            ("max_temp_c", "ALTER TABLE aircraft_profiles ADD COLUMN max_temp_c REAL DEFAULT 40"),
            ("ip_rating", "ALTER TABLE aircraft_profiles ADD COLUMN ip_rating TEXT DEFAULT ''"),
            ("max_ceiling_ft", "ALTER TABLE aircraft_profiles ADD COLUMN max_ceiling_ft INTEGER DEFAULT 16400"),
            ("cat1_eligible", "ALTER TABLE aircraft_profiles ADD COLUMN cat1_eligible INTEGER NOT NULL DEFAULT 0"),
            ("profile_key", "ALTER TABLE aircraft_profiles ADD COLUMN profile_key TEXT DEFAULT ''"),
            ("manufacturer", "ALTER TABLE aircraft_profiles ADD COLUMN manufacturer TEXT DEFAULT ''"),
            ("category", "ALTER TABLE aircraft_profiles ADD COLUMN category TEXT DEFAULT 'prosumer'"),
            ("weight_g", "ALTER TABLE aircraft_profiles ADD COLUMN weight_g INTEGER NOT NULL DEFAULT 0"),
            ("max_wind_mps", "ALTER TABLE aircraft_profiles ADD COLUMN max_wind_mps REAL NOT NULL DEFAULT 0"),
            ("max_gust_mps", "ALTER TABLE aircraft_profiles ADD COLUMN max_gust_mps REAL NOT NULL DEFAULT 0"),
            ("max_speed_mps", "ALTER TABLE aircraft_profiles ADD COLUMN max_speed_mps REAL NOT NULL DEFAULT 0"),
            ("max_flight_time_min", "ALTER TABLE aircraft_profiles ADD COLUMN max_flight_time_min INTEGER NOT NULL DEFAULT 0"),
            ("service_ceiling_m", "ALTER TABLE aircraft_profiles ADD COLUMN service_ceiling_m INTEGER NOT NULL DEFAULT 5000"),
            ("remote_id_builtin", "ALTER TABLE aircraft_profiles ADD COLUMN remote_id_builtin INTEGER NOT NULL DEFAULT 1"),
            ("blue_uas", "ALTER TABLE aircraft_profiles ADD COLUMN blue_uas INTEGER NOT NULL DEFAULT 0"),
            ("vtol", "ALTER TABLE aircraft_profiles ADD COLUMN vtol INTEGER NOT NULL DEFAULT 0"),
            ("camera_summary", "ALTER TABLE aircraft_profiles ADD COLUMN camera_summary TEXT DEFAULT ''"),
            ("best_for_json", "ALTER TABLE aircraft_profiles ADD COLUMN best_for_json TEXT DEFAULT '[]'"),
            ("risk_notes", "ALTER TABLE aircraft_profiles ADD COLUMN risk_notes TEXT DEFAULT ''"),
        ]
        for col_name, ddl in migrations:
            if col_name not in ac_cols:
                conn.execute(ddl)
                if col_name == "cat1_eligible":
                    conn.execute("UPDATE aircraft_profiles SET cat1_eligible = 1 WHERE LOWER(name) LIKE '%dji neo%'")

        # Safe migration for existing mission_logs tables (Visual Observer, Insurance, Night Ops & Cat 1 OOP)
        ml_cols = {r[1] for r in conn.execute("PRAGMA table_info(mission_logs)").fetchall()}
        ml_migrations = [
            ("vo_assigned", "ALTER TABLE mission_logs ADD COLUMN vo_assigned INTEGER NOT NULL DEFAULT 0"),
            ("vo_name", "ALTER TABLE mission_logs ADD COLUMN vo_name TEXT DEFAULT ''"),
            ("vo_comms", "ALTER TABLE mission_logs ADD COLUMN vo_comms TEXT DEFAULT ''"),
            ("vo_briefed", "ALTER TABLE mission_logs ADD COLUMN vo_briefed INTEGER NOT NULL DEFAULT 0"),
            ("ins_required", "ALTER TABLE mission_logs ADD COLUMN ins_required INTEGER NOT NULL DEFAULT 0"),
            ("ins_provider", "ALTER TABLE mission_logs ADD COLUMN ins_provider TEXT DEFAULT ''"),
            ("ins_plan", "ALTER TABLE mission_logs ADD COLUMN ins_plan TEXT DEFAULT ''"),
            ("ins_limit", "ALTER TABLE mission_logs ADD COLUMN ins_limit TEXT DEFAULT ''"),
            ("ins_status", "ALTER TABLE mission_logs ADD COLUMN ins_status TEXT DEFAULT ''"),
            ("ins_policy_id", "ALTER TABLE mission_logs ADD COLUMN ins_policy_id TEXT DEFAULT ''"),
            ("ins_window", "ALTER TABLE mission_logs ADD COLUMN ins_window TEXT DEFAULT ''"),
            ("ins_additional_insured", "ALTER TABLE mission_logs ADD COLUMN ins_additional_insured TEXT DEFAULT ''"),
            ("ins_coi_verified", "ALTER TABLE mission_logs ADD COLUMN ins_coi_verified INTEGER NOT NULL DEFAULT 0"),
            ("ins_provider_id", "ALTER TABLE mission_logs ADD COLUMN ins_provider_id TEXT DEFAULT ''"),
            ("ins_category", "ALTER TABLE mission_logs ADD COLUMN ins_category TEXT DEFAULT ''"),
            ("ins_underwriter", "ALTER TABLE mission_logs ADD COLUMN ins_underwriter TEXT DEFAULT ''"),
            ("ins_hull_coverage", "ALTER TABLE mission_logs ADD COLUMN ins_hull_coverage INTEGER NOT NULL DEFAULT 0"),
            ("ins_payload_coverage", "ALTER TABLE mission_logs ADD COLUMN ins_payload_coverage INTEGER NOT NULL DEFAULT 0"),
            ("ins_effective_date", "ALTER TABLE mission_logs ADD COLUMN ins_effective_date TEXT DEFAULT ''"),
            ("ins_expiry_date", "ALTER TABLE mission_logs ADD COLUMN ins_expiry_date TEXT DEFAULT ''"),
            ("ins_coi_ref", "ALTER TABLE mission_logs ADD COLUMN ins_coi_ref TEXT DEFAULT ''"),
            ("ins_notes", "ALTER TABLE mission_logs ADD COLUMN ins_notes TEXT DEFAULT ''"),
            ("night_ops_enabled", "ALTER TABLE mission_logs ADD COLUMN night_ops_enabled INTEGER NOT NULL DEFAULT 0"),
            ("night_strobe_model", "ALTER TABLE mission_logs ADD COLUMN night_strobe_model TEXT DEFAULT ''"),
            ("night_strobe_mount", "ALTER TABLE mission_logs ADD COLUMN night_strobe_mount TEXT DEFAULT ''"),
            ("night_strobe_battery", "ALTER TABLE mission_logs ADD COLUMN night_strobe_battery TEXT DEFAULT ''"),
            ("night_laanc_auth", "ALTER TABLE mission_logs ADD COLUMN night_laanc_auth TEXT DEFAULT ''"),
            ("night_ops_compliant", "ALTER TABLE mission_logs ADD COLUMN night_ops_compliant INTEGER NOT NULL DEFAULT 0"),
            ("cat1_oop", "ALTER TABLE mission_logs ADD COLUMN cat1_oop INTEGER NOT NULL DEFAULT 0"),
            ("chk_currency", "ALTER TABLE mission_logs ADD COLUMN chk_currency TEXT DEFAULT ''"),
            ("chk_pressure", "ALTER TABLE mission_logs ADD COLUMN chk_pressure TEXT DEFAULT ''"),
            ("chk_familiarity", "ALTER TABLE mission_logs ADD COLUMN chk_familiarity TEXT DEFAULT ''"),
            ("chk_auth_id", "ALTER TABLE mission_logs ADD COLUMN chk_auth_id TEXT DEFAULT ''"),
            ("chk_abort_wind_kt", "ALTER TABLE mission_logs ADD COLUMN chk_abort_wind_kt TEXT DEFAULT ''"),
            ("chk_abort_vis_sm", "ALTER TABLE mission_logs ADD COLUMN chk_abort_vis_sm TEXT DEFAULT ''"),
            ("chk_abort_batt_pct", "ALTER TABLE mission_logs ADD COLUMN chk_abort_batt_pct TEXT DEFAULT ''"),
            ("chk_rpic_cert", "ALTER TABLE mission_logs ADD COLUMN chk_rpic_cert TEXT DEFAULT ''"),
            ("chk_signoff_sig", "ALTER TABLE mission_logs ADD COLUMN chk_signoff_sig TEXT DEFAULT ''"),
            ("chk_signoff_at", "ALTER TABLE mission_logs ADD COLUMN chk_signoff_at TEXT DEFAULT ''"),
            ("laanc_provider", "ALTER TABLE mission_logs ADD COLUMN laanc_provider TEXT DEFAULT 'Aloft'"),
            ("laanc_auth_type", "ALTER TABLE mission_logs ADD COLUMN laanc_auth_type TEXT DEFAULT 'NRT'"),
            ("laanc_grid_reference", "ALTER TABLE mission_logs ADD COLUMN laanc_grid_reference TEXT DEFAULT ''"),
            ("laanc_waiver_shared", "ALTER TABLE mission_logs ADD COLUMN laanc_waiver_shared INTEGER NOT NULL DEFAULT 0"),
            ("laanc_sgi_number", "ALTER TABLE mission_logs ADD COLUMN laanc_sgi_number TEXT DEFAULT ''"),
            ("laanc_filed_by", "ALTER TABLE mission_logs ADD COLUMN laanc_filed_by TEXT DEFAULT ''"),
        ]
        for col_name, ddl in ml_migrations:
            if col_name not in ml_cols:
                conn.execute(ddl)

        ac_count = conn.execute("SELECT COUNT(*) FROM aircraft_profiles").fetchone()[0]
        seed_rows = _load_seed_aircraft_rows()
        if ac_count == 0:
            conn.executemany(
                """INSERT INTO aircraft_profiles
                   (name, max_wind_kt, max_gust_kt, notes, is_default, min_temp_c, max_temp_c,
                    ip_rating, max_ceiling_ft, cat1_eligible, profile_key, manufacturer, category,
                    weight_g, max_wind_mps, max_gust_mps, max_speed_mps, max_flight_time_min,
                    service_ceiling_m, remote_id_builtin, blue_uas, vtol, camera_summary,
                    best_for_json, risk_notes)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                seed_rows,
            )
        elif "profile_key" not in ac_cols:
            # One-time enrichment & 18-aircraft catalog backfill on existing databases
            for row in seed_rows:
                (
                    r_name, r_wkt, r_gkt, r_notes, r_def, r_tmin, r_tmax, r_ip, r_cft, r_cat1,
                    r_key, r_mfr, r_cat, r_wt, r_wmps, r_gmps, r_spd, r_ft, r_cm, r_rid,
                    r_blue, r_vtol, r_cam, r_best, r_rnotes,
                ) = row
                existing = conn.execute("SELECT id FROM aircraft_profiles WHERE name = ?", (r_name,)).fetchone()
                if existing:
                    conn.execute(
                        """UPDATE aircraft_profiles
                           SET profile_key = ?, manufacturer = ?, category = ?, weight_g = ?,
                               max_wind_mps = ?, max_gust_mps = ?, max_speed_mps = ?,
                               max_flight_time_min = ?, service_ceiling_m = ?, remote_id_builtin = ?,
                               blue_uas = ?, vtol = ?, camera_summary = ?, best_for_json = ?, risk_notes = ?,
                               min_temp_c = ?, max_temp_c = ?, ip_rating = ?, max_ceiling_ft = ?,
                               notes = CASE WHEN COALESCE(notes, '') = '' THEN ? ELSE notes END
                           WHERE id = ?""",
                        (
                            r_key, r_mfr, r_cat, r_wt, r_wmps, r_gmps, r_spd, r_ft, r_cm, r_rid,
                            r_blue, r_vtol, r_cam, r_best, r_rnotes, r_tmin, r_tmax, r_ip, r_cft,
                            r_notes, existing["id"],
                        ),
                    )
                else:
                    conn.execute(
                        """INSERT OR IGNORE INTO aircraft_profiles
                           (name, max_wind_kt, max_gust_kt, notes, is_default, min_temp_c, max_temp_c,
                            ip_rating, max_ceiling_ft, cat1_eligible, profile_key, manufacturer, category,
                            weight_g, max_wind_mps, max_gust_mps, max_speed_mps, max_flight_time_min,
                            service_ceiling_m, remote_id_builtin, blue_uas, vtol, camera_summary,
                            best_for_json, risk_notes)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (
                            r_name, r_wkt, r_gkt, r_notes, 0, r_tmin, r_tmax, r_ip, r_cft, r_cat1,
                            r_key, r_mfr, r_cat, r_wt, r_wmps, r_gmps, r_spd, r_ft, r_cm, r_rid,
                            r_blue, r_vtol, r_cam, r_best, r_rnotes,
                        ),
                    )
    return path


def list_sites(db_path: str | Path | None = None) -> list[dict[str, Any]]:
    init_db(db_path)
    with _connect(db_path) as conn:
        rows = conn.execute(
            "SELECT id, name, lat, lon, default_icao, notes, created_at FROM sites ORDER BY id ASC"
        ).fetchall()
    return [dict(r) for r in rows]


def add_site(
    name: str,
    lat: float,
    lon: float,
    default_icao: str | None = None,
    notes: str = "",
    db_path: str | Path | None = None,
) -> dict[str, Any]:
    init_db(db_path)
    clean_name = name.strip()
    if not clean_name:
        raise ValueError("Site name is required")
    now = _utc_now_iso()
    with _connect(db_path) as conn:
        cur = conn.execute(
            "INSERT INTO sites (name, lat, lon, default_icao, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (clean_name, float(lat), float(lon), (default_icao or "").strip().upper() or None, notes.strip(), now),
        )
        row = conn.execute(
            "SELECT id, name, lat, lon, default_icao, notes, created_at FROM sites WHERE id = ?",
            (cur.lastrowid,),
        ).fetchone()
    return dict(row)


def delete_site(site_id: int, db_path: str | Path | None = None) -> bool:
    init_db(db_path)
    with _connect(db_path) as conn:
        cur = conn.execute("DELETE FROM sites WHERE id = ?", (int(site_id),))
        return cur.rowcount > 0


_AIRCRAFT_SELECT_COLS = """id, name, max_wind_kt, max_gust_kt, notes, is_default,
    COALESCE(min_temp_c, 0) AS min_temp_c,
    COALESCE(max_temp_c, 40) AS max_temp_c,
    COALESCE(ip_rating, '') AS ip_rating,
    COALESCE(max_ceiling_ft, 16400) AS max_ceiling_ft,
    COALESCE(cat1_eligible, 0) AS cat1_eligible,
    COALESCE(profile_key, '') AS profile_key,
    COALESCE(manufacturer, '') AS manufacturer,
    COALESCE(category, 'prosumer') AS category,
    COALESCE(weight_g, 0) AS weight_g,
    COALESCE(max_wind_mps, 0) AS max_wind_mps,
    COALESCE(max_gust_mps, 0) AS max_gust_mps,
    COALESCE(max_speed_mps, 0) AS max_speed_mps,
    COALESCE(max_flight_time_min, 0) AS max_flight_time_min,
    COALESCE(service_ceiling_m, 5000) AS service_ceiling_m,
    COALESCE(remote_id_builtin, 1) AS remote_id_builtin,
    COALESCE(blue_uas, 0) AS blue_uas,
    COALESCE(vtol, 0) AS vtol,
    COALESCE(camera_summary, '') AS camera_summary,
    COALESCE(best_for_json, '[]') AS best_for_json,
    COALESCE(risk_notes, '') AS risk_notes"""


def _decode_aircraft_row(row: sqlite3.Row) -> dict[str, Any]:
    item = dict(row)
    item["cat1_eligible"] = bool(item.get("cat1_eligible"))
    item["remote_id_builtin"] = bool(item.get("remote_id_builtin", 1))
    item["blue_uas"] = bool(item.get("blue_uas"))
    item["vtol"] = bool(item.get("vtol"))
    raw_bf = item.pop("best_for_json", "[]")
    try:
        bf = json.loads(raw_bf) if raw_bf else []
        item["best_for"] = bf if isinstance(bf, list) else []
    except Exception:
        item["best_for"] = []
    return item


def list_aircraft(db_path: str | Path | None = None) -> list[dict[str, Any]]:
    init_db(db_path)
    with _connect(db_path) as conn:
        rows = conn.execute(
            f"SELECT {_AIRCRAFT_SELECT_COLS} FROM aircraft_profiles ORDER BY is_default DESC, id ASC"
        ).fetchall()
    return [_decode_aircraft_row(r) for r in rows]


def get_aircraft(aircraft_id: int | None = None, db_path: str | Path | None = None) -> dict[str, Any]:
    init_db(db_path)
    with _connect(db_path) as conn:
        row = None
        if aircraft_id is not None:
            row = conn.execute(
                f"SELECT {_AIRCRAFT_SELECT_COLS} FROM aircraft_profiles WHERE id = ?",
                (int(aircraft_id),),
            ).fetchone()
        if row is None:
            row = conn.execute(
                f"SELECT {_AIRCRAFT_SELECT_COLS} FROM aircraft_profiles ORDER BY is_default DESC, id ASC LIMIT 1"
            ).fetchone()
    return _decode_aircraft_row(row)


def upsert_aircraft(
    name: str,
    max_wind_kt: float,
    max_gust_kt: float,
    notes: str = "",
    is_default: bool = False,
    aircraft_id: int | None = None,
    min_temp_c: float = 0.0,
    max_temp_c: float = 40.0,
    ip_rating: str = "",
    max_ceiling_ft: int = 16400,
    cat1_eligible: bool = False,
    manufacturer: str = "",
    category: str = "prosumer",
    weight_g: int = 0,
    max_wind_mps: float | None = None,
    max_gust_mps: float | None = None,
    max_speed_mps: float = 0.0,
    max_flight_time_min: int = 0,
    service_ceiling_m: int | None = None,
    remote_id_builtin: bool = True,
    blue_uas: bool = False,
    vtol: bool = False,
    camera_summary: str = "",
    best_for: list[str] | None = None,
    risk_notes: str = "",
    profile_key: str = "",
    db_path: str | Path | None = None,
) -> dict[str, Any]:
    init_db(db_path)
    clean_name = name.strip()
    if not clean_name:
        raise ValueError("Aircraft profile name is required")
    wind = float(max_wind_kt)
    gust = float(max_gust_kt)
    if wind <= 0 or gust <= 0:
        raise ValueError("Wind and gust limits must be positive")
    min_t = float(min_temp_c)
    max_t = float(max_temp_c)
    ip = str(ip_rating or "").strip()
    ceil_ft = int(max_ceiling_ft)
    cat1_flag = 1 if cat1_eligible else 0
    mfr = str(manufacturer or "").strip()
    cat_val = str(category or "prosumer").strip() or "prosumer"
    wt_g = max(0, int(weight_g or 0))
    wmps = float(max_wind_mps) if max_wind_mps is not None else round(wind / 1.943844, 1)
    gmps = float(max_gust_mps) if max_gust_mps is not None else round(gust / 1.943844, 1)
    spd_mps = max(0.0, float(max_speed_mps or 0.0))
    ft_min = max(0, int(max_flight_time_min or 0))
    ceil_m = int(service_ceiling_m) if service_ceiling_m is not None else round(ceil_ft * 0.3048)
    rid_flag = 1 if remote_id_builtin else 0
    blue_flag = 1 if blue_uas else 0
    vtol_flag = 1 if vtol else 0
    cam = str(camera_summary or "").strip()
    bf_json = json.dumps(best_for if isinstance(best_for, list) else [])
    rnotes = str(risk_notes or notes or "").strip()
    pkey = str(profile_key or "").strip()

    with _connect(db_path) as conn:
        if is_default:
            conn.execute("UPDATE aircraft_profiles SET is_default = 0")
        if aircraft_id is not None:
            conn.execute(
                """UPDATE aircraft_profiles
                   SET name = ?, max_wind_kt = ?, max_gust_kt = ?, notes = ?, is_default = ?,
                       min_temp_c = ?, max_temp_c = ?, ip_rating = ?, max_ceiling_ft = ?, cat1_eligible = ?,
                       profile_key = ?, manufacturer = ?, category = ?, weight_g = ?,
                       max_wind_mps = ?, max_gust_mps = ?, max_speed_mps = ?, max_flight_time_min = ?,
                       service_ceiling_m = ?, remote_id_builtin = ?, blue_uas = ?, vtol = ?,
                       camera_summary = ?, best_for_json = ?, risk_notes = ?
                   WHERE id = ?""",
                (
                    clean_name, wind, gust, notes.strip(), 1 if is_default else 0, min_t, max_t, ip, ceil_ft, cat1_flag,
                    pkey, mfr, cat_val, wt_g, wmps, gmps, spd_mps, ft_min, ceil_m, rid_flag, blue_flag, vtol_flag,
                    cam, bf_json, rnotes, int(aircraft_id),
                ),
            )
            target_id = int(aircraft_id)
        else:
            existing = conn.execute(
                "SELECT id FROM aircraft_profiles WHERE name = ?", (clean_name,)
            ).fetchone()
            if existing:
                target_id = existing["id"]
                conn.execute(
                    """UPDATE aircraft_profiles
                       SET max_wind_kt = ?, max_gust_kt = ?, notes = ?, is_default = ?,
                           min_temp_c = ?, max_temp_c = ?, ip_rating = ?, max_ceiling_ft = ?, cat1_eligible = ?,
                           profile_key = ?, manufacturer = ?, category = ?, weight_g = ?,
                           max_wind_mps = ?, max_gust_mps = ?, max_speed_mps = ?, max_flight_time_min = ?,
                           service_ceiling_m = ?, remote_id_builtin = ?, blue_uas = ?, vtol = ?,
                           camera_summary = ?, best_for_json = ?, risk_notes = ?
                       WHERE id = ?""",
                    (
                        wind, gust, notes.strip(), 1 if is_default else 0, min_t, max_t, ip, ceil_ft, cat1_flag,
                        pkey, mfr, cat_val, wt_g, wmps, gmps, spd_mps, ft_min, ceil_m, rid_flag, blue_flag, vtol_flag,
                        cam, bf_json, rnotes, target_id,
                    ),
                )
            else:
                cur = conn.execute(
                    """INSERT INTO aircraft_profiles
                       (name, max_wind_kt, max_gust_kt, notes, is_default, min_temp_c, max_temp_c,
                        ip_rating, max_ceiling_ft, cat1_eligible, profile_key, manufacturer, category,
                        weight_g, max_wind_mps, max_gust_mps, max_speed_mps, max_flight_time_min,
                        service_ceiling_m, remote_id_builtin, blue_uas, vtol, camera_summary,
                        best_for_json, risk_notes)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        clean_name, wind, gust, notes.strip(), 1 if is_default else 0, min_t, max_t, ip, ceil_ft, cat1_flag,
                        pkey, mfr, cat_val, wt_g, wmps, gmps, spd_mps, ft_min, ceil_m, rid_flag, blue_flag, vtol_flag,
                        cam, bf_json, rnotes,
                    ),
                )
                target_id = cur.lastrowid
        row = conn.execute(
            f"SELECT {_AIRCRAFT_SELECT_COLS} FROM aircraft_profiles WHERE id = ?",
            (target_id,),
        ).fetchone()
    return _decode_aircraft_row(row)


def delete_aircraft(aircraft_id: int, db_path: str | Path | None = None) -> bool:
    init_db(db_path)
    with _connect(db_path) as conn:
        count = conn.execute("SELECT COUNT(*) FROM aircraft_profiles").fetchone()[0]
        if count <= 1:
            raise ValueError("At least one aircraft profile must remain")
        cur = conn.execute("DELETE FROM aircraft_profiles WHERE id = ?", (int(aircraft_id),))
        return cur.rowcount > 0


def record_query(
    query_text: str,
    lat: float,
    lon: float,
    label: str,
    primary_icao: str | None = None,
    db_path: str | Path | None = None,
) -> None:
    init_db(db_path)
    now = _utc_now_iso()
    clean_q = (query_text or label).strip()
    with _connect(db_path) as conn:
        conn.execute("DELETE FROM recent_queries WHERE query_text = ?", (clean_q,))
        conn.execute(
            "INSERT INTO recent_queries (query_text, lat, lon, label, primary_icao, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (clean_q, float(lat), float(lon), label, primary_icao, now),
        )
        conn.execute(
            f"DELETE FROM recent_queries WHERE id NOT IN (SELECT id FROM recent_queries ORDER BY id DESC LIMIT {RECENT_QUERY_LIMIT})"
        )


def list_recent_queries(db_path: str | Path | None = None) -> list[dict[str, Any]]:
    init_db(db_path)
    with _connect(db_path) as conn:
        rows = conn.execute(
            f"SELECT id, query_text, lat, lon, label, primary_icao, created_at FROM recent_queries ORDER BY id DESC LIMIT {RECENT_QUERY_LIMIT}"
        ).fetchall()
    return [dict(r) for r in rows]


def _decode_mission_row(row: sqlite3.Row, include_snapshot: bool = False) -> dict[str, Any]:
    item = dict(row)
    item["vo_assigned"] = bool(item.get("vo_assigned"))
    item["vo_briefed"] = bool(item.get("vo_briefed"))
    item["vo_name"] = item.get("vo_name") or ""
    item["vo_comms"] = item.get("vo_comms") or ""
    item["ins_required"] = bool(item.get("ins_required"))
    item["ins_provider"] = item.get("ins_provider") or ""
    item["ins_plan"] = item.get("ins_plan") or ""
    item["ins_limit"] = item.get("ins_limit") or ""
    item["ins_status"] = item.get("ins_status") or ""
    item["ins_policy_id"] = item.get("ins_policy_id") or ""
    item["ins_window"] = item.get("ins_window") or ""
    item["ins_additional_insured"] = item.get("ins_additional_insured") or ""
    item["ins_coi_verified"] = bool(item.get("ins_coi_verified"))
    item["ins_provider_id"] = item.get("ins_provider_id") or ""
    item["ins_category"] = item.get("ins_category") or ""
    item["ins_underwriter"] = item.get("ins_underwriter") or ""
    item["ins_hull_coverage"] = int(item.get("ins_hull_coverage") or 0)
    item["ins_payload_coverage"] = int(item.get("ins_payload_coverage") or 0)
    item["ins_effective_date"] = item.get("ins_effective_date") or ""
    item["ins_expiry_date"] = item.get("ins_expiry_date") or ""
    item["ins_coi_ref"] = item.get("ins_coi_ref") or ""
    item["ins_notes"] = item.get("ins_notes") or ""
    item["night_ops_enabled"] = bool(item.get("night_ops_enabled"))
    item["night_strobe_model"] = item.get("night_strobe_model") or ""
    item["night_strobe_mount"] = item.get("night_strobe_mount") or ""
    item["night_strobe_battery"] = item.get("night_strobe_battery") or ""
    item["night_laanc_auth"] = item.get("night_laanc_auth") or ""
    item["night_ops_compliant"] = bool(item.get("night_ops_compliant"))
    item["cat1_oop"] = bool(item.get("cat1_oop"))
    item["laanc_provider"] = item.get("laanc_provider") or "Aloft"
    item["laanc_auth_type"] = item.get("laanc_auth_type") or "NRT"
    item["laanc_grid_reference"] = item.get("laanc_grid_reference") or ""
    item["laanc_waiver_shared"] = bool(item.get("laanc_waiver_shared"))
    item["laanc_sgi_number"] = item.get("laanc_sgi_number") or ""
    item["laanc_filed_by"] = item.get("laanc_filed_by") or ""
    for chk_key in (
        "chk_currency",
        "chk_pressure",
        "chk_familiarity",
        "chk_auth_id",
        "chk_abort_wind_kt",
        "chk_abort_vis_sm",
        "chk_abort_batt_pct",
        "chk_rpic_cert",
        "chk_signoff_sig",
        "chk_signoff_at",
    ):
        item[chk_key] = item.get(chk_key) or ""
    raw_chk = item.pop("checklist_json", "{}")
    try:
        item["checklist"] = json.loads(raw_chk) if raw_chk else {}
    except Exception:
        item["checklist"] = {}
    if include_snapshot:
        raw_snap = item.pop("snapshot_json", "{}")
        try:
            item["snapshot"] = json.loads(raw_snap) if raw_snap else {}
        except Exception:
            item["snapshot"] = {}
    else:
        item.pop("snapshot_json", None)
    return item


def create_mission_log(entry: dict[str, Any], db_path: str | Path | None = None) -> dict[str, Any]:
    init_db(db_path)
    site_label = str(entry.get("site_label") or "").strip()
    verdict = str(entry.get("verdict") or "").strip().upper()
    if not site_label:
        raise ValueError("site_label is required")
    if verdict not in ("GO", "CAUTION", "NO-GO"):
        raise ValueError("verdict must be GO, CAUTION, or NO-GO")
    if entry.get("lat") is None or entry.get("lon") is None:
        raise ValueError("lat and lon are required")

    logged_at = str(entry.get("logged_at") or "").strip() or _utc_now_iso()
    rpic = str(entry.get("rpic") or "").strip()
    aircraft_name = str(entry.get("aircraft_name") or "Unknown UAS").strip()
    effective_max_alt_ft = int(entry.get("effective_max_alt_ft") if entry.get("effective_max_alt_ft") is not None else 400)
    ceil_raw = entry.get("aloft_laanc_ceiling_ft")
    aloft_ceil = int(ceil_raw) if ceil_raw not in (None, "") else None
    checklist_obj = entry.get("checklist") or {}
    checklist_completed = int(entry.get("checklist_completed") if entry.get("checklist_completed") is not None else checklist_obj.get("completed", 0))
    checklist_total = int(entry.get("checklist_total") if entry.get("checklist_total") is not None else checklist_obj.get("total", 0))
    snapshot_obj = entry.get("snapshot") or {}
    vo_assigned = 1 if entry.get("vo_assigned") else 0
    vo_name = str(entry.get("vo_name") or "").strip()
    vo_comms = str(entry.get("vo_comms") or "").strip()
    vo_briefed = 1 if entry.get("vo_briefed") else 0
    ins_required = 1 if entry.get("ins_required") else 0
    ins_provider = str(entry.get("ins_provider") or "").strip()
    ins_plan = str(entry.get("ins_plan") or "").strip()
    ins_limit = str(entry.get("ins_limit") or "").strip()
    ins_status = str(entry.get("ins_status") or "").strip()
    ins_policy_id = str(entry.get("ins_policy_id") or "").strip()
    ins_window = str(entry.get("ins_window") or "").strip()
    ins_additional_insured = str(entry.get("ins_additional_insured") or "").strip()
    ins_coi_verified = 1 if entry.get("ins_coi_verified") else 0
    ins_provider_id = str(entry.get("ins_provider_id") or "").strip()
    ins_category = str(entry.get("ins_category") or "").strip()
    ins_underwriter = str(entry.get("ins_underwriter") or "").strip()
    ins_hull_coverage = int(entry.get("ins_hull_coverage") or 0)
    ins_payload_coverage = int(entry.get("ins_payload_coverage") or 0)
    ins_effective_date = str(entry.get("ins_effective_date") or "").strip()
    ins_expiry_date = str(entry.get("ins_expiry_date") or "").strip()
    ins_coi_ref = str(entry.get("ins_coi_ref") or "").strip()
    ins_notes = str(entry.get("ins_notes") or "").strip()
    night_ops_enabled = 1 if entry.get("night_ops_enabled") else 0
    night_strobe_model = str(entry.get("night_strobe_model") or "").strip()
    night_strobe_mount = str(entry.get("night_strobe_mount") or "").strip()
    night_strobe_battery = str(entry.get("night_strobe_battery") or "").strip()
    night_laanc_auth = str(entry.get("night_laanc_auth") or "").strip()
    night_ops_compliant = 1 if entry.get("night_ops_compliant") else 0
    cat1_oop = 1 if entry.get("cat1_oop") else 0
    chk_pilot = checklist_obj.get("pilot") if isinstance(checklist_obj, dict) else {}
    chk_fields = checklist_obj.get("fields") if isinstance(checklist_obj, dict) else {}
    chk_abort = checklist_obj.get("abort") if isinstance(checklist_obj, dict) else {}
    chk_sign = checklist_obj.get("signoff") if isinstance(checklist_obj, dict) else {}
    chk_currency = str(entry.get("chk_currency") or (chk_pilot or {}).get("currency") or "").strip()
    chk_pressure = str(entry.get("chk_pressure") or (chk_pilot or {}).get("pressure") or "").strip()
    chk_familiarity = str(entry.get("chk_familiarity") or (chk_pilot or {}).get("familiarity") or "").strip()
    chk_auth_id = str(entry.get("chk_auth_id") or (chk_fields or {}).get("laanc_auth") or "").strip()
    chk_abort_wind_kt = str(entry.get("chk_abort_wind_kt") or (chk_abort or {}).get("wind_kt") or "").strip()
    chk_abort_vis_sm = str(entry.get("chk_abort_vis_sm") or (chk_abort or {}).get("vis_sm") or "").strip()
    chk_abort_batt_pct = str(entry.get("chk_abort_batt_pct") or (chk_abort or {}).get("batt_pct") or "").strip()
    chk_rpic_cert = str(entry.get("chk_rpic_cert") or (chk_sign or {}).get("rpic_cert") or "").strip()
    chk_signoff_sig = str(entry.get("chk_signoff_sig") or (chk_sign or {}).get("signature") or "").strip()
    chk_signoff_at = str(entry.get("chk_signoff_at") or (chk_sign or {}).get("signed_at") or "").strip()
    laanc_provider = str(entry.get("laanc_provider") or "Aloft").strip() or "Aloft"
    laanc_auth_type = str(entry.get("laanc_auth_type") or "NRT").strip().upper() or "NRT"
    laanc_grid_reference = str(entry.get("laanc_grid_reference") or "").strip()
    laanc_waiver_shared = 1 if entry.get("laanc_waiver_shared") else 0
    laanc_sgi_number = str(entry.get("laanc_sgi_number") or "").strip()
    laanc_filed_by = str(entry.get("laanc_filed_by") or "").strip()

    with _connect(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO mission_logs (
                logged_at, rpic, site_label, lat, lon, primary_icao, secondary_icao,
                aircraft_name, verdict, effective_max_alt_ft, raw_metar, raw_taf,
                tfr_status, aloft_laanc_status, aloft_laanc_ceiling_ft, aloft_auth_id,
                checklist_completed, checklist_total, checklist_json, notes, snapshot_json,
                vo_assigned, vo_name, vo_comms, vo_briefed,
                ins_required, ins_provider, ins_plan, ins_limit, ins_status,
                ins_policy_id, ins_window, ins_additional_insured, ins_coi_verified,
                ins_provider_id, ins_category, ins_underwriter,
                ins_hull_coverage, ins_payload_coverage,
                ins_effective_date, ins_expiry_date, ins_coi_ref, ins_notes,
                night_ops_enabled, night_strobe_model, night_strobe_mount,
                night_strobe_battery, night_laanc_auth, night_ops_compliant, cat1_oop,
                chk_currency, chk_pressure, chk_familiarity, chk_auth_id,
                chk_abort_wind_kt, chk_abort_vis_sm, chk_abort_batt_pct,
                chk_rpic_cert, chk_signoff_sig, chk_signoff_at,
                laanc_provider, laanc_auth_type, laanc_grid_reference,
                laanc_waiver_shared, laanc_sgi_number, laanc_filed_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                logged_at,
                rpic,
                site_label,
                float(entry["lat"]),
                float(entry["lon"]),
                (entry.get("primary_icao") or "").strip().upper() or None,
                (entry.get("secondary_icao") or "").strip().upper() or None,
                aircraft_name,
                verdict,
                effective_max_alt_ft,
                str(entry.get("raw_metar") or ""),
                str(entry.get("raw_taf") or ""),
                str(entry.get("tfr_status") or ""),
                str(entry.get("aloft_laanc_status") or "unverified"),
                aloft_ceil,
                (entry.get("aloft_auth_id") or "").strip() or None,
                checklist_completed,
                checklist_total,
                json.dumps(checklist_obj),
                str(entry.get("notes") or "").strip(),
                json.dumps(snapshot_obj),
                vo_assigned,
                vo_name,
                vo_comms,
                vo_briefed,
                ins_required,
                ins_provider,
                ins_plan,
                ins_limit,
                ins_status,
                ins_policy_id,
                ins_window,
                ins_additional_insured,
                ins_coi_verified,
                ins_provider_id,
                ins_category,
                ins_underwriter,
                ins_hull_coverage,
                ins_payload_coverage,
                ins_effective_date,
                ins_expiry_date,
                ins_coi_ref,
                ins_notes,
                night_ops_enabled,
                night_strobe_model,
                night_strobe_mount,
                night_strobe_battery,
                night_laanc_auth,
                night_ops_compliant,
                cat1_oop,
                chk_currency,
                chk_pressure,
                chk_familiarity,
                chk_auth_id,
                chk_abort_wind_kt,
                chk_abort_vis_sm,
                chk_abort_batt_pct,
                chk_rpic_cert,
                chk_signoff_sig,
                chk_signoff_at,
                laanc_provider,
                laanc_auth_type,
                laanc_grid_reference,
                laanc_waiver_shared,
                laanc_sgi_number,
                laanc_filed_by,
            ),
        )
        row = conn.execute("SELECT * FROM mission_logs WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _decode_mission_row(row, include_snapshot=True)


def list_mission_logs(
    search: str | None = None,
    verdict: str | None = None,
    limit: int = 100,
    include_snapshot: bool = False,
    db_path: str | Path | None = None,
) -> list[dict[str, Any]]:
    init_db(db_path)
    clauses: list[str] = []
    params: list[Any] = []

    if verdict and verdict.upper() in ("GO", "CAUTION", "NO-GO"):
        clauses.append("verdict = ?")
        params.append(verdict.upper())

    if search and search.strip():
        like = f"%{search.strip()}%"
        clauses.append(
            "(site_label LIKE ? OR COALESCE(primary_icao, '') LIKE ? OR aircraft_name LIKE ? "
            "OR COALESCE(aloft_auth_id, '') LIKE ? OR COALESCE(laanc_provider, '') LIKE ? "
            "OR COALESCE(laanc_sgi_number, '') LIKE ? OR COALESCE(laanc_grid_reference, '') LIKE ? "
            "OR COALESCE(vo_name, '') LIKE ? "
            "OR COALESCE(ins_policy_id, '') LIKE ? OR COALESCE(ins_additional_insured, '') LIKE ? "
            "OR COALESCE(ins_underwriter, '') LIKE ? OR COALESCE(ins_coi_ref, '') LIKE ? "
            "OR COALESCE(night_strobe_model, '') LIKE ? OR COALESCE(night_laanc_auth, '') LIKE ? "
            "OR COALESCE(chk_auth_id, '') LIKE ? OR COALESCE(chk_rpic_cert, '') LIKE ? "
            "OR notes LIKE ? OR raw_metar LIKE ?)"
        )
        params.extend([like] * 18)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    cols = (
        "*"
        if include_snapshot
        else (
            "id, logged_at, rpic, vo_assigned, vo_name, vo_comms, vo_briefed, "
            "ins_required, ins_provider, ins_plan, ins_limit, ins_status, "
            "ins_policy_id, ins_window, ins_additional_insured, ins_coi_verified, "
            "ins_provider_id, ins_category, ins_underwriter, "
            "ins_hull_coverage, ins_payload_coverage, ins_effective_date, "
            "ins_expiry_date, ins_coi_ref, ins_notes, "
            "night_ops_enabled, night_strobe_model, night_strobe_mount, "
            "night_strobe_battery, night_laanc_auth, night_ops_compliant, cat1_oop, "
            "chk_currency, chk_pressure, chk_familiarity, chk_auth_id, "
            "chk_abort_wind_kt, chk_abort_vis_sm, chk_abort_batt_pct, "
            "chk_rpic_cert, chk_signoff_sig, chk_signoff_at, "
            "site_label, lat, lon, primary_icao, secondary_icao, "
            "aircraft_name, verdict, effective_max_alt_ft, raw_metar, raw_taf, "
            "tfr_status, aloft_laanc_status, aloft_laanc_ceiling_ft, aloft_auth_id, "
            "laanc_provider, laanc_auth_type, laanc_grid_reference, "
            "laanc_waiver_shared, laanc_sgi_number, laanc_filed_by, "
            "checklist_completed, checklist_total, checklist_json, notes"
        )
    )
    sql = f"SELECT {cols} FROM mission_logs {where_sql} ORDER BY id DESC LIMIT ?"
    params.append(int(limit))
    with _connect(db_path) as conn:
        rows = conn.execute(sql, params).fetchall()
    return [_decode_mission_row(r, include_snapshot=include_snapshot) for r in rows]


def get_mission_log(log_id: int, db_path: str | Path | None = None) -> dict[str, Any] | None:
    init_db(db_path)
    with _connect(db_path) as conn:
        row = conn.execute("SELECT * FROM mission_logs WHERE id = ?", (int(log_id),)).fetchone()
    return _decode_mission_row(row, include_snapshot=True) if row else None


def delete_mission_log(log_id: int, db_path: str | Path | None = None) -> bool:
    init_db(db_path)
    with _connect(db_path) as conn:
        cur = conn.execute("DELETE FROM mission_logs WHERE id = ?", (int(log_id),))
        return cur.rowcount > 0


def export_mission_logs_csv(db_path: str | Path | None = None) -> str:
    rows = list_mission_logs(limit=10000, include_snapshot=False, db_path=db_path)
    columns = [
        "id",
        "logged_at",
        "rpic",
        "vo_assigned",
        "vo_name",
        "vo_comms",
        "vo_briefed",
        "ins_required",
        "ins_provider",
        "ins_plan",
        "ins_limit",
        "ins_status",
        "ins_policy_id",
        "ins_window",
        "ins_additional_insured",
        "ins_coi_verified",
        "ins_provider_id",
        "ins_category",
        "ins_underwriter",
        "ins_hull_coverage",
        "ins_payload_coverage",
        "ins_effective_date",
        "ins_expiry_date",
        "ins_coi_ref",
        "ins_notes",
        "night_ops_enabled",
        "night_strobe_model",
        "night_strobe_mount",
        "night_strobe_battery",
        "night_laanc_auth",
        "night_ops_compliant",
        "site_label",
        "lat",
        "lon",
        "primary_icao",
        "secondary_icao",
        "aircraft_name",
        "cat1_oop",
        "verdict",
        "effective_max_alt_ft",
        "tfr_status",
        "aloft_laanc_status",
        "aloft_laanc_ceiling_ft",
        "aloft_auth_id",
        "laanc_provider",
        "laanc_auth_type",
        "laanc_grid_reference",
        "laanc_waiver_shared",
        "laanc_sgi_number",
        "laanc_filed_by",
        "checklist_completed",
        "checklist_total",
        "chk_currency",
        "chk_pressure",
        "chk_familiarity",
        "chk_auth_id",
        "chk_abort_wind_kt",
        "chk_abort_vis_sm",
        "chk_abort_batt_pct",
        "chk_rpic_cert",
        "chk_signoff_sig",
        "chk_signoff_at",
        "raw_metar",
        "raw_taf",
        "notes",
    ]
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(columns)
    for r in rows:
        writer.writerow([r.get(c, "") if r.get(c) is not None else "" for c in columns])
    return buf.getvalue()


def cache_get(key: str, db_path: str | Path | None = None) -> Any | None:
    init_db(db_path)
    now = time.time()
    with _connect(db_path) as conn:
        row = conn.execute(
            "SELECT payload_json, expires_at FROM api_cache WHERE cache_key = ?",
            (key,),
        ).fetchone()
        if not row:
            return None
        if now >= float(row["expires_at"]):
            conn.execute("DELETE FROM api_cache WHERE cache_key = ?", (key,))
            return None
        try:
            return json.loads(row["payload_json"])
        except Exception:
            return None


def cache_set(key: str, payload: Any, ttl_seconds: float, db_path: str | Path | None = None) -> None:
    init_db(db_path)
    expires_at = time.time() + float(ttl_seconds)
    now_iso = _utc_now_iso()
    raw = json.dumps(payload)
    with _connect(db_path) as conn:
        conn.execute(
            """INSERT INTO api_cache (cache_key, payload_json, expires_at, updated_at)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(cache_key) DO UPDATE SET
                 payload_json = excluded.payload_json,
                 expires_at = excluded.expires_at,
                 updated_at = excluded.updated_at""",
            (key, raw, expires_at, now_iso),
        )


def cache_clear(db_path: str | Path | None = None) -> None:
    init_db(db_path)
    with _connect(db_path) as conn:
        conn.execute("DELETE FROM api_cache")
