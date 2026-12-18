import csv
import io
import json
import os
import tempfile
import threading
import unittest
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

from core import db
from server import OpsHandler


class TestMissionsAndPwa(unittest.TestCase):
    def test_mission_log_crud_filter_and_csv(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / "missions.db"
            db.init_db(db_path)

            m1 = db.create_mission_log(
                {
                    "rpic": "Test Pilot",
                    "site_label": "KDEN — Denver International Airport",
                    "lat": 39.8561,
                    "lon": -104.6737,
                    "primary_icao": "KDEN",
                    "secondary_icao": "KAPA",
                    "aircraft_name": "DJI Mavic 3 Pro / Enterprise",
                    "verdict": "GO",
                    "effective_max_alt_ft": 400,
                    "raw_metar": "METAR KDEN 022035Z 07006KT 10SM CLR 18/02 A3011",
                    "tfr_status": "CLEAR",
                    "aloft_laanc_status": "class_g",
                    "vo_assigned": True,
                    "vo_name": "Alex Rivera",
                    "vo_comms": "Two-Way Radio / Walkie",
                    "vo_briefed": True,
                    "ins_required": True,
                    "ins_provider": "SkyWatch.AI",
                    "ins_provider_id": "skywatch",
                    "ins_category": "on_demand",
                    "ins_underwriter": "Starr Insurance / Global Aerospace",
                    "ins_hull_coverage": 5000,
                    "ins_payload_coverage": 2500,
                    "ins_effective_date": "2026-12-01",
                    "ins_expiry_date": "2027-12-01",
                    "ins_coi_ref": "COI_CityFilm_2026.pdf",
                    "ins_notes": "Additional insured required by venue",
                    "ins_plan": "Hourly — 2 Hours",
                    "ins_limit": "$1M",
                    "ins_status": "active",
                    "ins_policy_id": "SW-2026-8841",
                    "ins_window": "13:00-15:00 ET",
                    "ins_additional_insured": "City Film Office",
                    "ins_coi_verified": True,
                    "night_ops_enabled": True,
                    "night_strobe_model": "Lume Cube Strobe 3SM",
                    "night_strobe_mount": "Top Center — 360° White Strobe",
                    "night_strobe_battery": "100% — Fully Charged",
                    "night_laanc_auth": "NIGHT-LAANC-901",
                    "night_ops_compliant": True,
                    "cat1_oop": True,
                    "chk_currency": "0-7 days",
                    "chk_pressure": "None",
                    "chk_familiarity": "Regular (6+ times)",
                    "chk_auth_id": "ALF-CHK-77",
                    "chk_abort_wind_kt": "23",
                    "chk_abort_vis_sm": "3",
                    "chk_abort_batt_pct": "25",
                    "chk_rpic_cert": "4412098",
                    "chk_signoff_sig": "OO",
                    "chk_signoff_at": "2026-12-14T16:30:00Z",
                    "checklist": {"completed": 36, "total": 36, "version": "2.0-original", "items": [{"id": "a1_airframe", "checked": True}]},
                    "notes": "Routine survey",
                    "snapshot": {"decision": {"verdict": "GO"}},
                },
                db_path=db_path,
            )
            self.assertEqual(m1["verdict"], "GO")
            self.assertEqual(m1["checklist_completed"], 36)
            self.assertEqual(m1["chk_currency"], "0-7 days")
            self.assertEqual(m1["chk_auth_id"], "ALF-CHK-77")
            self.assertEqual(m1["chk_abort_wind_kt"], "23")
            self.assertEqual(m1["chk_rpic_cert"], "4412098")
            self.assertEqual(m1["chk_signoff_sig"], "OO")
            self.assertTrue(m1["vo_assigned"])
            self.assertEqual(m1["vo_name"], "Alex Rivera")
            self.assertEqual(m1["vo_comms"], "Two-Way Radio / Walkie")
            self.assertTrue(m1["vo_briefed"])
            self.assertTrue(m1["ins_required"])
            self.assertEqual(m1["ins_provider"], "SkyWatch.AI")
            self.assertEqual(m1["ins_provider_id"], "skywatch")
            self.assertEqual(m1["ins_underwriter"], "Starr Insurance / Global Aerospace")
            self.assertEqual(m1["ins_hull_coverage"], 5000)
            self.assertEqual(m1["ins_payload_coverage"], 2500)
            self.assertEqual(m1["ins_coi_ref"], "COI_CityFilm_2026.pdf")
            self.assertEqual(m1["ins_policy_id"], "SW-2026-8841")
            self.assertTrue(m1["ins_coi_verified"])
            self.assertTrue(m1["night_ops_enabled"])
            self.assertEqual(m1["night_strobe_model"], "Lume Cube Strobe 3SM")
            self.assertEqual(m1["night_laanc_auth"], "NIGHT-LAANC-901")
            self.assertTrue(m1["night_ops_compliant"])
            self.assertTrue(m1["cat1_oop"])

            m2 = db.create_mission_log(
                {
                    "rpic": "Test Pilot",
                    "site_label": "KLAX — Los Angeles International Area",
                    "lat": 33.9416,
                    "lon": -118.4085,
                    "primary_icao": "KLAX",
                    "aircraft_name": "DJI Matrice 350 RTK",
                    "verdict": "CAUTION",
                    "effective_max_alt_ft": 200,
                    "aloft_laanc_status": "approved",
                    "aloft_laanc_ceiling_ft": 200,
                    "aloft_auth_id": "ALF-9921",
                    "checklist_completed": 14,
                    "checklist_total": 15,
                    "notes": "Tower inspection",
                },
                db_path=db_path,
            )

            all_rows = db.list_mission_logs(db_path=db_path)
            self.assertEqual(len(all_rows), 2)
            self.assertEqual(all_rows[0]["id"], m2["id"])  # newest first
            self.assertNotIn("snapshot", all_rows[0])

            filtered_verdict = db.list_mission_logs(verdict="GO", db_path=db_path)
            self.assertEqual(len(filtered_verdict), 1)
            self.assertEqual(filtered_verdict[0]["primary_icao"], "KDEN")

            filtered_search = db.list_mission_logs(search="ALF-9921", db_path=db_path)
            self.assertEqual(len(filtered_search), 1)
            self.assertEqual(filtered_search[0]["id"], m2["id"])

            filtered_vo = db.list_mission_logs(search="Alex Rivera", db_path=db_path)
            self.assertEqual(len(filtered_vo), 1)
            self.assertEqual(filtered_vo[0]["id"], m1["id"])
            self.assertFalse(all_rows[0]["vo_assigned"])
            self.assertFalse(all_rows[0]["ins_required"])

            filtered_ins = db.list_mission_logs(search="SW-2026-8841", db_path=db_path)
            self.assertEqual(len(filtered_ins), 1)
            self.assertEqual(filtered_ins[0]["id"], m1["id"])

            filtered_ai = db.list_mission_logs(search="City Film Office", db_path=db_path)
            self.assertEqual(len(filtered_ai), 1)
            self.assertEqual(filtered_ai[0]["id"], m1["id"])

            filtered_night = db.list_mission_logs(search="NIGHT-LAANC-901", db_path=db_path)
            self.assertEqual(len(filtered_night), 1)
            self.assertEqual(filtered_night[0]["id"], m1["id"])
            self.assertFalse(all_rows[0]["night_ops_enabled"])

            filtered_cert = db.list_mission_logs(search="4412098", db_path=db_path)
            self.assertEqual(len(filtered_cert), 1)
            self.assertEqual(filtered_cert[0]["id"], m1["id"])

            detail = db.get_mission_log(m1["id"], db_path=db_path)
            self.assertIsNotNone(detail)
            self.assertEqual(detail["snapshot"]["decision"]["verdict"], "GO")
            self.assertEqual(detail["checklist"]["items"][0]["id"], "a1_airframe")

            csv_text = db.export_mission_logs_csv(db_path=db_path)
            parsed = list(csv.DictReader(io.StringIO(csv_text)))
            self.assertEqual(len(parsed), 2)
            self.assertEqual(parsed[0]["aloft_auth_id"], "ALF-9921")
            self.assertEqual(parsed[0]["vo_assigned"], "False")
            self.assertEqual(parsed[0]["ins_required"], "False")
            self.assertEqual(parsed[0]["night_ops_enabled"], "False")
            self.assertEqual(parsed[0]["cat1_oop"], "False")
            self.assertEqual(parsed[1]["verdict"], "GO")
            self.assertEqual(parsed[1]["vo_assigned"], "True")
            self.assertEqual(parsed[1]["vo_name"], "Alex Rivera")
            self.assertEqual(parsed[1]["vo_comms"], "Two-Way Radio / Walkie")
            self.assertEqual(parsed[1]["vo_briefed"], "True")
            self.assertEqual(parsed[1]["ins_required"], "True")
            self.assertEqual(parsed[1]["ins_provider"], "SkyWatch.AI")
            self.assertEqual(parsed[1]["ins_plan"], "Hourly — 2 Hours")
            self.assertEqual(parsed[1]["ins_limit"], "$1M")
            self.assertEqual(parsed[1]["ins_status"], "active")
            self.assertEqual(parsed[1]["ins_policy_id"], "SW-2026-8841")
            self.assertEqual(parsed[1]["ins_coi_verified"], "True")
            self.assertEqual(parsed[1]["ins_provider_id"], "skywatch")
            self.assertEqual(parsed[1]["ins_hull_coverage"], "5000")
            self.assertEqual(parsed[1]["ins_coi_ref"], "COI_CityFilm_2026.pdf")
            self.assertEqual(parsed[1]["night_ops_enabled"], "True")
            self.assertEqual(parsed[1]["night_strobe_model"], "Lume Cube Strobe 3SM")
            self.assertEqual(parsed[1]["night_laanc_auth"], "NIGHT-LAANC-901")
            self.assertEqual(parsed[1]["night_ops_compliant"], "True")
            self.assertEqual(parsed[1]["cat1_oop"], "True")
            self.assertEqual(parsed[1]["chk_currency"], "0-7 days")
            self.assertEqual(parsed[1]["chk_auth_id"], "ALF-CHK-77")
            self.assertEqual(parsed[1]["chk_rpic_cert"], "4412098")
            self.assertEqual(parsed[1]["chk_signoff_sig"], "OO")

            self.assertTrue(db.delete_mission_log(m1["id"], db_path=db_path))
            self.assertEqual(len(db.list_mission_logs(db_path=db_path)), 1)

    def test_http_missions_and_pwa_assets(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            prev_env = os.environ.get("UAS_DB_PATH")
            os.environ["UAS_DB_PATH"] = str(Path(tmpdir) / "http_test.db")
            db.init_db()
            server = ThreadingHTTPServer(("127.0.0.1", 0), OpsHandler)
            port = server.server_address[1]
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base = f"http://127.0.0.1:{port}"
            try:
                # 1. Create mission via POST
                payload = json.dumps(
                    {
                        "rpic": "Test Pilot",
                        "site_label": "KDEN — Denver International Airport",
                        "lat": 39.8561,
                        "lon": -104.6737,
                        "primary_icao": "KDEN",
                        "aircraft_name": "DJI Mavic 3 Pro / Enterprise",
                        "verdict": "GO",
                        "effective_max_alt_ft": 400,
                        "vo_assigned": True,
                        "vo_name": "Jamie Chen",
                        "vo_comms": "Intercom / Headset",
                        "vo_briefed": True,
                        "ins_required": True,
                        "ins_provider": "SkyWatch.AI",
                        "ins_plan": "Hourly — 4 Hours",
                        "ins_limit": "$2M",
                        "ins_status": "active",
                        "ins_policy_id": "SW-HTTP-442",
                        "ins_window": "14:00-18:00 ET",
                        "ins_additional_insured": "Bayfront Venue",
                        "ins_coi_verified": True,
                        "night_ops_enabled": True,
                        "night_strobe_model": "Firehouse ARC V",
                        "night_strobe_mount": "Top + Belly Dual Strobe",
                        "night_strobe_battery": "100% — Fully Charged",
                        "night_laanc_auth": "N-4421",
                        "night_ops_compliant": True,
                        "cat1_oop": True,
                        "checklist_completed": 37,
                        "checklist_total": 37,
                        "notes": "HTTP test sortie",
                    }
                ).encode("utf-8")
                req = urllib.request.Request(
                    f"{base}/api/missions",
                    data=payload,
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    self.assertEqual(resp.status, 201)
                    created = json.loads(resp.read().decode("utf-8"))
                    mid = created["mission"]["id"]
                    self.assertTrue(created["mission"]["vo_assigned"])
                    self.assertEqual(created["mission"]["vo_name"], "Jamie Chen")
                    self.assertTrue(created["mission"]["vo_briefed"])
                    self.assertTrue(created["mission"]["ins_required"])
                    self.assertEqual(created["mission"]["ins_policy_id"], "SW-HTTP-442")
                    self.assertTrue(created["mission"]["ins_coi_verified"])
                    self.assertTrue(created["mission"]["night_ops_enabled"])
                    self.assertEqual(created["mission"]["night_strobe_model"], "Firehouse ARC V")
                    self.assertTrue(created["mission"]["night_ops_compliant"])
                    self.assertTrue(created["mission"]["cat1_oop"])

                # 2. List & filter
                with urllib.request.urlopen(f"{base}/api/missions?verdict=GO", timeout=5) as resp:
                    listed = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(len(listed["missions"]), 1)

                # 3. Detail
                with urllib.request.urlopen(f"{base}/api/missions/{mid}", timeout=5) as resp:
                    detail = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(detail["mission"]["notes"], "HTTP test sortie")

                # 4. CSV & JSON exports
                with urllib.request.urlopen(f"{base}/api/missions/export.csv", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    self.assertIn("text/csv", resp.headers.get("Content-Type", ""))
                    csv_rows = list(csv.DictReader(io.StringIO(resp.read().decode("utf-8"))))
                    self.assertEqual(len(csv_rows), 1)
                    self.assertEqual(csv_rows[0]["vo_name"], "Jamie Chen")
                    self.assertEqual(csv_rows[0]["vo_comms"], "Intercom / Headset")
                    self.assertEqual(csv_rows[0]["ins_provider"], "SkyWatch.AI")
                    self.assertEqual(csv_rows[0]["ins_limit"], "$2M")
                    self.assertEqual(csv_rows[0]["ins_policy_id"], "SW-HTTP-442")
                    self.assertEqual(csv_rows[0]["night_strobe_model"], "Firehouse ARC V")
                    self.assertEqual(csv_rows[0]["night_ops_compliant"], "True")
                    self.assertEqual(csv_rows[0]["cat1_oop"], "True")

                with urllib.request.urlopen(f"{base}/api/missions/export.json", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    exported = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(len(exported["missions"]), 1)

                # 5. Delete
                del_req = urllib.request.Request(f"{base}/api/missions/{mid}", method="DELETE")
                with urllib.request.urlopen(del_req, timeout=5) as resp:
                    self.assertTrue(json.loads(resp.read().decode("utf-8"))["deleted"])

                # 6. PWA, Print & Vendored Leaflet assets
                for asset_path, expected_ct in [
                    ("/manifest.json", "application/json"),
                    ("/sw.js", "application/javascript"),
                    ("/js/insurance_view.js", "application/javascript"),
                    ("/js/insurance_providers.js", "application/javascript"),
                    ("/js/night_ops_view.js", "application/javascript"),
                    ("/js/radar_view.js", "application/javascript"),
                    ("/js/envelope_view.js", "application/javascript"),
                    ("/js/db.js", "application/javascript"),
                    ("/css/print.css", "text/css"),
                    ("/fonts/montserrat-latin.woff2", "font/woff2"),
                    ("/icons/icon.svg", "image/svg+xml"),
                    ("/icons/icon-192.png", "image/png"),
                    ("/vendor/leaflet.js", "application/javascript"),
                    ("/vendor/leaflet.css", "text/css"),
                    ("/vendor/sql-wasm.wasm", "application/wasm"),
                ]:
                    with urllib.request.urlopen(f"{base}{asset_path}", timeout=5) as resp:
                        self.assertEqual(resp.status, 200)
                        self.assertIn(expected_ct, resp.headers.get("Content-Type", ""))
                        if asset_path == "/manifest.json":
                            manifest = json.loads(resp.read().decode("utf-8"))
                            self.assertEqual(manifest["short_name"], "L.O.C.O.")

                # 7. Archive standalone HTML brief
                prev_briefs = os.environ.get("UAS_BRIEFS_DIR")
                os.environ["UAS_BRIEFS_DIR"] = str(Path(tmpdir) / "briefs")
                try:
                    arch_req = urllib.request.Request(
                        f"{base}/api/briefs/archive",
                        data=json.dumps({"html": "<h1>Test Brief</h1>", "lat": 39.8561, "lon": -104.6737}).encode("utf-8"),
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(arch_req, timeout=5) as resp:
                        self.assertEqual(resp.status, 201)
                        arch_data = json.loads(resp.read().decode("utf-8"))
                        fname = arch_data["filename"]
                    with urllib.request.urlopen(f"{base}/api/briefs/archive", timeout=5) as resp:
                        listed_b = json.loads(resp.read().decode("utf-8"))
                        self.assertEqual(len(listed_b["briefs"]), 1)
                    with urllib.request.urlopen(f"{base}/api/briefs/archive/{fname}", timeout=5) as resp:
                        self.assertIn("Test Brief", resp.read().decode("utf-8"))
                finally:
                    if prev_briefs is None:
                        os.environ.pop("UAS_BRIEFS_DIR", None)
                    else:
                        os.environ["UAS_BRIEFS_DIR"] = prev_briefs
            finally:
                server.shutdown()
                server.server_close()
                if prev_env is None:
                    os.environ.pop("UAS_DB_PATH", None)
                else:
                    os.environ["UAS_DB_PATH"] = prev_env

    def test_mission_logs_migration_adds_vo_columns(self):
        import sqlite3

        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / "legacy.db"
            with sqlite3.connect(str(db_path)) as conn:
                conn.execute(
                    """
                    CREATE TABLE aircraft_profiles (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        name TEXT NOT NULL UNIQUE,
                        max_wind_kt REAL NOT NULL,
                        max_gust_kt REAL NOT NULL,
                        notes TEXT DEFAULT '',
                        is_default INTEGER NOT NULL DEFAULT 0
                    )
                    """
                )
                conn.execute(
                    "INSERT INTO aircraft_profiles (name, max_wind_kt, max_gust_kt) VALUES ('DJI Neo', 15.5, 15.5)"
                )
                conn.execute(
                    "INSERT INTO aircraft_profiles (name, max_wind_kt, max_gust_kt) VALUES ('DJI Mavic 2 Pro', 20, 20)"
                )
                conn.execute(
                    """
                    CREATE TABLE mission_logs (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        logged_at TEXT NOT NULL,
                        rpic TEXT NOT NULL DEFAULT 'OsWaldo',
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
                        snapshot_json TEXT NOT NULL DEFAULT '{}'
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO mission_logs (logged_at, rpic, site_label, lat, lon, aircraft_name, verdict)
                    VALUES ('2026-12-01T12:00:00Z', 'OsWaldo', 'Legacy Site', 28.0, -82.3, 'DJI Neo', 'GO')
                    """
                )

            db.init_db(db_path)
            rows = db.list_mission_logs(db_path=db_path)
            self.assertEqual(len(rows), 1)
            self.assertFalse(rows[0]["vo_assigned"])
            self.assertEqual(rows[0]["vo_name"], "")
            self.assertFalse(rows[0]["vo_briefed"])
            self.assertFalse(rows[0]["ins_required"])
            self.assertEqual(rows[0]["ins_provider"], "")
            self.assertEqual(rows[0]["ins_hull_coverage"], 0)
            self.assertEqual(rows[0]["ins_expiry_date"], "")
            self.assertFalse(rows[0]["ins_coi_verified"])
            self.assertFalse(rows[0]["night_ops_enabled"])
            self.assertEqual(rows[0]["night_strobe_model"], "")
            self.assertFalse(rows[0]["night_ops_compliant"])
            self.assertFalse(rows[0]["cat1_oop"])
            self.assertEqual(rows[0]["chk_rpic_cert"], "")
            self.assertEqual(rows[0]["chk_signoff_sig"], "")

            ac_migrated = {a["name"]: a for a in db.list_aircraft(db_path=db_path)}
            self.assertTrue(ac_migrated["DJI Neo"]["cat1_eligible"])
            self.assertFalse(ac_migrated["DJI Mavic 2 Pro"]["cat1_eligible"])

            new_row = db.create_mission_log(
                {
                    "rpic": "OsWaldo",
                    "site_label": "Post-Migration Site",
                    "lat": 28.01,
                    "lon": -82.34,
                    "aircraft_name": "DJI Neo",
                    "verdict": "GO",
                    "vo_assigned": True,
                    "vo_name": "Sam Vega",
                    "vo_comms": "Direct Voice",
                    "vo_briefed": True,
                    "ins_required": True,
                    "ins_provider": "BWI Fly",
                    "ins_provider_id": "bwi",
                    "ins_category": "annual_specialist",
                    "ins_underwriter": "Global Aerospace",
                    "ins_hull_coverage": 15000,
                    "ins_payload_coverage": 8000,
                    "ins_effective_date": "2026-01-15",
                    "ins_expiry_date": "2027-01-15",
                    "ins_coi_ref": "COI_BWI_2026.pdf",
                    "ins_notes": "Annual fleet policy",
                    "ins_plan": "Annual Policy",
                    "ins_limit": "$5M",
                    "ins_status": "active",
                    "ins_policy_id": "BWI-MIG-101",
                    "ins_coi_verified": True,
                    "night_ops_enabled": True,
                    "night_strobe_model": "3 SM Anti-Collision Strobe",
                    "night_strobe_mount": "Top Center — 360° White Strobe",
                    "night_strobe_battery": "100% — Fully Charged",
                    "night_laanc_auth": "CLASS-G",
                    "night_ops_compliant": True,
                    "cat1_oop": True,
                    "chk_currency": "7-30 days",
                    "chk_pressure": "Moderate (client waiting)",
                    "chk_familiarity": "First visit",
                    "chk_auth_id": "LAANC-MIG-9",
                    "chk_abort_wind_kt": "18",
                    "chk_abort_vis_sm": "3",
                    "chk_abort_batt_pct": "30",
                    "chk_rpic_cert": "998877",
                    "chk_signoff_sig": "SV",
                    "chk_signoff_at": "2026-12-14T17:00:00Z",
                },
                db_path=db_path,
            )
            self.assertTrue(new_row["vo_assigned"])
            self.assertEqual(new_row["vo_name"], "Sam Vega")
            self.assertTrue(new_row["ins_required"])
            self.assertEqual(new_row["ins_policy_id"], "BWI-MIG-101")
            self.assertEqual(new_row["ins_provider_id"], "bwi")
            self.assertEqual(new_row["ins_hull_coverage"], 15000)
            self.assertEqual(new_row["ins_expiry_date"], "2027-01-15")
            self.assertEqual(new_row["ins_coi_ref"], "COI_BWI_2026.pdf")
            self.assertTrue(new_row["night_ops_enabled"])
            self.assertTrue(new_row["night_ops_compliant"])
            self.assertTrue(new_row["cat1_oop"])
            self.assertEqual(new_row["chk_familiarity"], "First visit")
            self.assertEqual(new_row["chk_rpic_cert"], "998877")
            self.assertEqual(new_row["chk_signoff_sig"], "SV")

    def test_insurance_provider_catalog_config(self):
        cfg_path = Path(__file__).resolve().parent.parent / "config" / "insurance-providers.json"
        self.assertTrue(cfg_path.exists())
        data = json.loads(cfg_path.read_text(encoding="utf-8"))
        active = [p for p in data["providers"] if p["status"] == "active"]
        discontinued = [p for p in data["providers"] if p["status"] == "discontinued"]
        self.assertEqual(len(active), 9)
        self.assertEqual(len(discontinued), 2)

    def test_nationwide_defaults_and_ui_compliance(self):
        repo_root = Path(__file__).resolve().parent.parent
        scope_js = repo_root / "web" / "js" / "scope.js"
        sw_js = (repo_root / "web" / "sw.js").read_text(encoding="utf-8")
        index_html = (repo_root / "web" / "index.html").read_text(encoding="utf-8")
        airspace_js = (repo_root / "web" / "js" / "airspace_view.js").read_text(encoding="utf-8")
        cli_py = (repo_root / "cli_dispatch.py").read_text(encoding="utf-8")
        collectors_py = (repo_root / "core" / "collectors.py").read_text(encoding="utf-8")
        coords_py = (repo_root / "core" / "coords.py").read_text(encoding="utf-8")

        self.assertTrue(scope_js.exists())
        self.assertIn('"/js/scope.js?v=90"', sw_js)
        self.assertIn('uas-part107-v90', sw_js)
        # Ensure Primary Verification links were removed and prominent RPIC Decision Authority notice is present
        footer_block = index_html.split('<footer class="doc-footer">', 1)[1].split("</footer>", 1)[0]
        self.assertIn("rpic-authority-box", footer_block)
        for removed in (
            "Primary Verification",
            "aviationweather.gov",
            "weather.gov",
            "tfr.faa.gov",
            "air.aloft.ai",
            "FAA Visualize It",
            "FlightAware Live",
            "SkyWatch.AI",
        ):
            self.assertNotIn(removed, footer_block)
        # Local-only airport notifier link must not exist anywhere in airspace view
        self.assertNotIn("casper" + ".aero", airspace_js.lower())
        # Core collectors and generic CLI dispatcher remain host-agnostic and default to nationwide scope
        self.assertIn("LOCO_SCOPE", collectors_py)
        self.assertIn("KDEN", coords_py)
        self.assertIn("self-hosted", cli_py)

    def test_no_prefilled_rpic_default(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / "no_prefill.db"
            created = db.create_mission_log(
                {
                    "site_label": "KDEN — Denver",
                    "lat": 39.8561,
                    "lon": -104.6737,
                    "aircraft_name": "DJI Mavic 2 Pro",
                    "verdict": "GO",
                },
                db_path=db_path,
            )
            self.assertEqual(created["rpic"], "")

        repo_root = Path(__file__).resolve().parent.parent
        for rel in ("web/js/mission_log.js", "web/js/app.js", "core/db.py"):
            txt = (repo_root / rel).read_text(encoding="utf-8")
            self.assertNotIn("OsWaldo", txt, f"{rel} should not prefill OsWaldo")

    def test_launch_map_and_quick_start_assets(self):
        repo_root = Path(__file__).resolve().parent.parent
        launch_js_path = repo_root / "web" / "js" / "launch_map.js"
        sw_js = (repo_root / "web" / "sw.js").read_text(encoding="utf-8")
        index_html = (repo_root / "web" / "index.html").read_text(encoding="utf-8")

        self.assertTrue(launch_js_path.exists())
        launch_js = launch_js_path.read_text(encoding="utf-8")
        self.assertIn('"/js/launch_map.js?v=90"', sw_js)
        # Ensure Launch Map code body stays pure (no weather radar, TFR, airspace, or ADS-B layers)
        launch_code_body = launch_js.split("\n", 1)[1]
        for forbidden in ("mesonet", "nexrad", "FeatureServer", "UASFM", "tfr", "adsb", "flightaware", "windy"):
            self.assertNotIn(forbidden.lower(), launch_code_body.lower())
        for dom_id in ("launch-hub", "launch-map-canvas", "launch-search-input", "btn-launch-search", "btn-launch-reset", "panel-quick-start"):
            self.assertIn(f'id="{dom_id}"', index_html)
        self.assertLess(index_html.index('id="launch-hub"'), index_html.index('id="location-form"'))
        self.assertIn("Launch L.O.C.O. From Map", index_html)
        self.assertIn("Analyze the Data", index_html)
        self.assertIn("Run L.O.C.O.", index_html)
        self.assertIn("L.O.C.O. DATA DASHBOARD", index_html)
        self.assertLess(index_html.index("L.O.C.O. DATA DASHBOARD"), index_html.index('id="verdict-banner"'))
        # Daylight/Civil Twilight and Night Ops are fused into one section; LAANC stays separate
        self.assertIn("<h2>LAANC</h2>", index_html)
        self.assertIn("<h2>Aircraft Envelope &amp; Winds</h2>", index_html)
        self.assertNotIn("<h2>Aircraft Envelope &amp; Winds Aloft</h2>", index_html)
        self.assertLess(index_html.index('id="panel-airspace"'), index_html.index('id="panel-tactical-map"'))
        self.assertLess(index_html.index('id="tactical-map-legend"'), index_html.index('id="panel-tfr"'))
        self.assertLess(index_html.index('id="panel-tfr"'), index_html.index('id="panel-weather"'))
        self.assertLess(index_html.index('id="panel-weather"'), index_html.index('id="metar-history-container"'))
        self.assertLess(index_html.index('id="metar-history-container"'), index_html.index('id="panel-taf"'))
        self.assertLess(index_html.index('id="panel-taf"'), index_html.index('id="panel-weather-radar"'))
        self.assertLess(index_html.index('id="panel-weather-radar"'), index_html.index('id="panel-nws"'))
        self.assertLess(index_html.index('id="panel-nws"'), index_html.index('id="panel-envelope"'))
        self.assertLess(index_html.index('id="panel-envelope"'), index_html.index('id="panel-windy"'))
        self.assertIn('data-metar-view="trend"', index_html)
        self.assertNotIn("TFR &amp; WEATHER RADAR", index_html)
        section_titles = (
            "AIRSPACE",
            "WEATHER",
            "AIRCRAFT &amp; WINDS",
            "AIRSPACE TRAFFIC",
            "COMPLIANCE",
            "PREFLIGHT",
        )
        last_idx = -1
        for title in section_titles:
            marker = f'<h3 class="band-section-title">{title}</h3>'
            self.assertIn(marker, index_html)
            pos = index_html.index(marker)
            self.assertGreater(pos, last_idx)
            last_idx = pos
        self.assertNotIn('id="panel-solar"', index_html)
        self.assertIn("<h2>Daylight, Civil Twilight &amp; Night Ops — 14 CFR § 107.29</h2>", index_html)
        night_js = (repo_root / "web" / "js" / "night_ops_view.js").read_text(encoding="utf-8")
        self.assertIn("solar-strip", night_js)
        map_js = (repo_root / "web" / "js" / "map_view.js").read_text(encoding="utf-8")
        app_js = (repo_root / "web" / "js" / "app.js").read_text(encoding="utf-8")
        self.assertFalse((repo_root / "web" / "js" / "layout_manager.js").exists())
        self.assertIn('id="loco-loading-bar"', index_html)
        self.assertIn('id="loco-loading-text"', index_html)
        self.assertIn("setLaunchMapLoading", launch_js)
        self.assertIn("state.isLoading", app_js)
        self.assertIn("Run L.O.C.O. Here", launch_js)
        self.assertIn("Run L.O.C.O. Here", map_js)
        for src in (index_html, launch_js, map_js, app_js):
            self.assertNotIn("Run Brief", src)
        self.assertNotIn("initLayoutManager", app_js)
        for cls in ("command-bar-header", "command-grid-primary", "command-grid-secondary", "command-actions-bar", "meta-feeds-row"):
            self.assertIn(cls, index_html)
        self.assertIn("Mission Location &amp; Aircraft", index_html)
        for loc_txt in ("Saved Locations", "Manage Saved Locations", "Recent Locations", "Save Location", "Active Location"):
            self.assertIn(loc_txt, index_html)
        for old_site_txt in ("Saved Sites", "Manage Saved Sites", "Save Site", "Active Site"):
            self.assertNotIn(old_site_txt, index_html)
        for removed_id in ("btn-launch-run-pin", "btn-launch-toggle", "launch-hub-collapsed-bar", "btn-customize-layout", "layout-edit-bar"):
            self.assertNotIn(f'id="{removed_id}"', index_html)

    def test_laanc_catalog_and_mission_persistence(self):
        repo_root = Path(__file__).resolve().parent.parent
        cfg = json.loads((repo_root / "config" / "laanc-providers.json").read_text(encoding="utf-8"))
        self.assertEqual(cfg["version"], "1.1")
        self.assertEqual(cfg["airports_covered"], 726)
        providers = {p["id"]: p for p in cfg["providers"]}
        active = [p for p in cfg["providers"] if p["status"] == "active"]
        discontinued = [p for p in cfg["providers"] if p["status"] == "discontinued"]
        self.assertEqual(len(active), 12)
        self.assertEqual(len(discontinued), 1)
        self.assertEqual(discontinued[0]["id"], "airmap")

        # Verify v1.1 FAA UAS Data Exchange capability constraints
        for no_fc in ("autopylot", "flightloop", "wing"):
            self.assertFalse(providers[no_fc]["part107_fc"])
        for desktop_only in ("flyfreely", "airmatrix", "flightloop", "skedflex"):
            self.assertFalse(providers[desktop_only]["ios"])
            self.assertFalse(providers[desktop_only]["android"])
            self.assertTrue(providers[desktop_only]["desktop"])
        self.assertTrue(providers["flightready"]["ios"])
        self.assertFalse(providers["flightready"]["android"])
        self.assertFalse(providers["flightready"]["desktop"])
        for mobile_only in ("astrautm", "wing"):
            self.assertFalse(providers[mobile_only]["desktop"])
        self.assertFalse(providers["flyfreely"]["recreational"])

        sw_js = (repo_root / "web" / "sw.js").read_text(encoding="utf-8")
        airspace_js = (repo_root / "web" / "js" / "airspace_view.js").read_text(encoding="utf-8")
        self.assertNotIn("laanc-backup-row", airspace_js)
        self.assertNotIn("laanc-backup-select", airspace_js)
        envelope_js = (repo_root / "web" / "js" / "envelope_view.js").read_text(encoding="utf-8")
        for clutter in ("Payload / Sensor", "envelope-bestfor-row", "Ops Notes"):
            self.assertNotIn(clutter, envelope_js)
        self.assertTrue((repo_root / "web" / "js" / "laanc_providers.js").exists())
        self.assertIn('"/js/laanc_providers.js?v=90"', sw_js)

        checklist_js = (repo_root / "web" / "js" / "checklist_view.js").read_text(encoding="utf-8")
        for brand in ("Aloft", "UASidekick", "AutoPylot", "FlyFreely", "SkyWatch"):
            self.assertNotIn(brand, checklist_js)

        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / "laanc_audit.db"
            created = db.create_mission_log(
                {
                    "site_label": "KDEN — Denver",
                    "lat": 39.8561,
                    "lon": -104.6737,
                    "aircraft_name": "DJI Mavic 2 Pro",
                    "verdict": "GO",
                    "aloft_laanc_status": "approved",
                    "aloft_laanc_ceiling_ft": 200,
                    "aloft_auth_id": "LA-2026-9901",
                    "laanc_provider": "UASidekick",
                    "laanc_auth_type": "SGI",
                    "laanc_grid_reference": "KDEN-200",
                    "laanc_waiver_shared": True,
                    "laanc_sgi_number": "SGI-2026-44",
                    "laanc_filed_by": "Chief Pilot",
                },
                db_path=db_path,
            )
            self.assertEqual(created["laanc_provider"], "UASidekick")
            self.assertEqual(created["laanc_auth_type"], "SGI")
            self.assertEqual(created["laanc_grid_reference"], "KDEN-200")
            self.assertTrue(created["laanc_waiver_shared"])
            self.assertEqual(created["laanc_sgi_number"], "SGI-2026-44")
            self.assertEqual(created["laanc_filed_by"], "Chief Pilot")

            found = db.list_mission_logs(search="SGI-2026-44", db_path=db_path)
            self.assertEqual(len(found), 1)
            csv_txt = db.export_mission_logs_csv(db_path=db_path)
            header = csv_txt.splitlines()[0]
            for col in ("laanc_provider", "laanc_auth_type", "laanc_grid_reference", "laanc_waiver_shared", "laanc_sgi_number", "laanc_filed_by"):
                self.assertIn(col, header)
            self.assertIn("UASidekick", csv_txt)
            self.assertIn("SGI-2026-44", csv_txt)

    def test_mobile_chrome_cache_and_launch_map_resilience(self):
        import re

        repo_root = Path(__file__).resolve().parent.parent
        js_dir = repo_root / "web" / "js"
        for js_file in sorted(js_dir.rglob("*.js")):
            txt = js_file.read_text(encoding="utf-8")
            rel_imports = re.findall(r'from\s+"(\.\.?/[^"]+)"', txt)
            for target in rel_imports:
                self.assertTrue(
                    target.endswith(".js?v=90"),
                    f"{js_file.name} has unversioned or mismatched import: {target}",
                )

        sw_js = (repo_root / "web" / "sw.js").read_text(encoding="utf-8")
        shell_block = sw_js.split("const SHELL_ASSETS = [", 1)[1].split("];", 1)[0]
        self.assertNotIn('"/"', shell_block)
        self.assertNotIn('"/index.html"', shell_block)
        self.assertIn("Promise.allSettled", sw_js)

        launch_js = (js_dir / "launch_map.js").read_text(encoding="utf-8")
        for marker in ("ResizeObserver", "pageshow", "tileerror", "basemaps.cartocdn.com"):
            self.assertIn(marker, launch_js)

    def test_envelope_panel_redesign(self):
        repo_root = Path(__file__).resolve().parent.parent
        envelope_js = (repo_root / "web" / "js" / "envelope_view.js").read_text(encoding="utf-8")
        index_html = (repo_root / "web" / "index.html").read_text(encoding="utf-8")
        styles_css = (repo_root / "web" / "css" / "styles.css").read_text(encoding="utf-8")

        for banner_title in (
            "AIRCRAFT ENVELOPE — ALL CLEAR",
            "MARGIN CAUTION",
            "SHEAR WARNING",
            "ENVELOPE EXCEEDED — NO-GO",
            "PRECIPITATION NO-GO",
            "WEATHER NO-GO",
            "VISIBILITY NO-GO",
            "MULTIPLE HAZARDS — NO-GO",
            "DATA UNAVAILABLE",
            "LIMITS NOT CONFIGURED",
        ):
            self.assertIn(banner_title, envelope_js)

        for gauge_cls in (
            "envelope-gauge-track",
            "envelope-gauge-zone",
            "envelope-gauge-limit",
            "envelope-gauge-dot",
        ):
            self.assertIn(gauge_cls, envelope_js)
            self.assertIn(f".{gauge_cls}", styles_css)

        for na_phrase in (
            "Not reported in current METAR",
            "add METAR source or input manually",
            "Wind aloft data unavailable",
        ):
            self.assertIn(na_phrase, envelope_js)

        for label_txt in (
            "Forecast Wind @ 400 ft AGL",
            "Wind Profile (Open-Meteo)",
            "Peak Gust (METAR)",
            "Temperature & Dewpoint",
            "MODERATE SHEAR",
            "HIGH SHEAR",
            "Limiting factor:",
            "DEFAULT_ENVELOPE_THRESHOLDS",
            "envelope-compact-bar",
            "ENVELOPE OK",
            "FOG RISK",
            "CHECK MANUALLY",
            "MARGINAL",
            "NO-GO",
            "margin remaining",
            "of limit — EXCEEDED",
            "Cold",
            "Hot",
            "envelope-dewpoint-strip",
            "Dewpoint spread:",
            "fog risk",
            "Fog risk from",
            "Expand",
            "Compact",
            "is-active",
        ):
            self.assertIn(label_txt, envelope_js)

        self.assertIn("bannerTitle = headerBadge.text", envelope_js)
        self.assertIn("weather rating (IP:", envelope_js)
        self.assertIn("is-temp-gauge", envelope_js)
        self.assertIn(".envelope-gauge-track.is-temp-gauge .envelope-gauge-zone.red", styles_css)
        self.assertIn("opacity: 0.45;", styles_css)
        self.assertIn('id="btn-envelope-mode"', index_html)
        self.assertIn("OPERATING LIMITS · WIND PROFILE · WINDY.COM", index_html)
        self.assertIn(".envelope-compact-bar", styles_css)
        dot_rule = styles_css.split(".envelope-gauge-dot {", 1)[1].split("}", 1)[0]
        self.assertIn("border-radius: 50%", dot_rule)
        self.assertIn(".envelope-dewpoint-strip", styles_css)
        self.assertIn("#btn-envelope-mode.is-active", styles_css)

        # Audit regression checks (no dead layout attributes, backup helper, or legacy site seeders)
        self.assertNotIn("data-module-id", index_html)
        laanc_js = (repo_root / "web" / "js" / "laanc_providers.js").read_text(encoding="utf-8")
        self.assertNotIn("getRecommendedBackup", laanc_js)
        db_py = (repo_root / "core" / "db.py").read_text(encoding="utf-8")
        self.assertNotIn("get_seed_sites", db_py)
        self.assertNotIn("purge_legacy_preset_sites", db_py)

    def test_pwa_foundation_fonts_icons_schema_and_db_layer(self):
        import sqlite3

        repo_root = Path(__file__).resolve().parent.parent

        # Phase 0: MIT LICENSE & canonical db/schema.sql
        license_txt = (repo_root / "LICENSE").read_text(encoding="utf-8")
        self.assertIn("MIT License", license_txt)
        gitignore_txt = (repo_root / ".gitignore").read_text(encoding="utf-8")
        self.assertIn("dist/", gitignore_txt)

        schema_sql = (repo_root / "db" / "schema.sql").read_text(encoding="utf-8")
        conn = sqlite3.connect(":memory:")
        conn.executescript(schema_sql)
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        for tbl in ("sites", "aircraft_profiles", "api_cache", "recent_queries", "mission_logs", "user_prefs"):
            self.assertIn(tbl, tables)
        conn.close()

        # Phase 1: Self-hosted fonts, zero Google Fonts requests, PNG icons, updated manifest
        index_html = (repo_root / "web" / "index.html").read_text(encoding="utf-8")
        self.assertNotIn("fonts.googleapis.com", index_html)
        self.assertNotIn("fonts.gstatic.com", index_html)
        self.assertIn("apple-mobile-web-app-capable", index_html)
        self.assertIn("apple-touch-icon.png", index_html)

        styles_css = (repo_root / "web" / "css" / "styles.css").read_text(encoding="utf-8")
        for font_name in ("montserrat-latin.woff2", "montserrat-italic-latin.woff2", "jetbrains-mono-latin.woff2"):
            font_bytes = (repo_root / "web" / "fonts" / font_name).read_bytes()
            self.assertEqual(font_bytes[:4], b"wOF2")
            self.assertIn(f"/fonts/{font_name}", styles_css)

        for icon_name in ("icon-192.png", "icon-512.png", "apple-touch-icon.png"):
            icon_bytes = (repo_root / "web" / "icons" / icon_name).read_bytes()
            self.assertEqual(icon_bytes[:4], b"\x89PNG")

        manifest = json.loads((repo_root / "web" / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["short_name"], "L.O.C.O.")
        icon_srcs = {item["src"] for item in manifest["icons"]}
        self.assertIn("/icons/icon-192.png", icon_srcs)
        self.assertIn("/icons/icon-512.png", icon_srcs)

        # Phase 2: vendored sql.js + IndexedDB wrapper web/js/db.js
        wasm_bytes = (repo_root / "web" / "vendor" / "sql-wasm.wasm").read_bytes()
        self.assertEqual(wasm_bytes[:4], b"\x00asm")
        self.assertTrue((repo_root / "web" / "vendor" / "sql-wasm.js").exists())

        db_js = (repo_root / "web" / "js" / "db.js").read_text(encoding="utf-8")
        for sym in (
            "initDatabase",
            "flushDatabaseSave",
            "listSites",
            "saveSite",
            "listAircraft",
            "upsertAircraft",
            "listMissions",
            "createMission",
            "exportMissionsCsv",
            "exportDatabaseBytes",
            "downloadDatabaseBackup",
            "importDatabaseFile",
            "clearAllData",
            "getPref",
            "setPref",
        ):
            self.assertIn(f"function {sym}", db_js)

    def test_outside_faa_jurisdiction_banners_and_js_parity(self):
        repo_root = Path(__file__).resolve().parent.parent
        air_js = (repo_root / "web" / "js" / "airspace_view.js").read_text(encoding="utf-8")
        tfr_js = (repo_root / "web" / "js" / "tfr_view.js").read_text(encoding="utf-8")
        map_js = (repo_root / "web" / "js" / "map_view.js").read_text(encoding="utf-8")
        nws_js = (repo_root / "web" / "js" / "nws_view.js").read_text(encoding="utf-8")
        dec_js = (repo_root / "web" / "js" / "engine" / "decision_engine.js").read_text(encoding="utf-8")
        coords_js = (repo_root / "web" / "js" / "engine" / "coords.js").read_text(encoding="utf-8")

        banner = "OUTSIDE FAA JURISDICTION — CHECK LOCAL CAA / NOTAMS"
        self.assertIn(banner, air_js)
        self.assertIn("outside_faa_jurisdiction", air_js)
        self.assertIn("airspace-outside-faa-banner", air_js)

        self.assertIn(banner, tfr_js)
        self.assertIn("outside_faa_jurisdiction", tfr_js)
        self.assertIn("tfr-outside-faa-banner", tfr_js)

        self.assertIn("outside_faa_jurisdiction", map_js)
        self.assertIn("OUTSIDE FAA JURISDICTION · NO FOREIGN OVERLAYS", map_js)

        self.assertIn("outside_us_coverage", nws_js)
        self.assertIn("OUTSIDE US NWS", nws_js)

        self.assertIn("outside_faa_jurisdiction", dec_js)
        self.assertIn("NON-US / CAA", dec_js)
        self.assertIn("outside US FAA jurisdiction", dec_js)

        self.assertIn("export function isOutsideUsBounds", coords_js)
        self.assertIn("export function isOutsideFaaJurisdiction", coords_js)


if __name__ == "__main__":
    unittest.main()
