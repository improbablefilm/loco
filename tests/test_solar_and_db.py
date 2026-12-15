import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from core import db
from core.solar import compute_solar_status


class TestSolarAndDb(unittest.TestCase):
    def test_jfk_solar_midday_and_night(self):
        # 2026-12-02 17:00 UTC = 12:00 PM EST (noon in New York -> daylight)
        noon_utc = datetime(2026, 12, 2, 17, 0, tzinfo=timezone.utc)
        s_day = compute_solar_status(40.6413, -73.7781, now_utc=noon_utc)
        self.assertTrue(s_day["is_daylight"])
        self.assertTrue(s_day["within_107_29_daylight"])
        self.assertGreater(s_day["solar_elevation_deg"], 20.0)

        # 2026-12-02 04:00 UTC = 11:00 PM EST (night)
        night_utc = datetime(2026, 12, 2, 4, 0, tzinfo=timezone.utc)
        s_night = compute_solar_status(40.6413, -73.7781, now_utc=night_utc)
        self.assertFalse(s_night["is_daylight"])
        self.assertFalse(s_night["within_107_29_daylight"])
        self.assertEqual(s_night["phase"], "NIGHT")

    def test_db_sites_aircraft_and_recent_crud(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / "test_uas.db"
            db.init_db(db_path)

            sites = db.list_sites(db_path)
            self.assertEqual(len(sites), 0)

            added = db.add_site("Test LZ", 39.85, -104.67, "KDEN", "Field test", db_path=db_path)
            self.assertEqual(added["name"], "Test LZ")
            self.assertEqual(len(db.list_sites(db_path)), 1)
            self.assertTrue(db.delete_site(added["id"], db_path=db_path))
            self.assertEqual(len(db.list_sites(db_path)), 0)

            ac_list = db.list_aircraft(db_path)
            self.assertEqual(len(ac_list), 18)
            neo = next((a for a in ac_list if a["name"] == "DJI Neo"), None)
            self.assertIsNotNone(neo)
            self.assertEqual(neo["max_wind_kt"], 15.5)
            self.assertEqual(neo["max_ceiling_ft"], 6562)
            self.assertTrue(neo["cat1_eligible"])
            self.assertFalse(neo["remote_id_builtin"])
            self.assertEqual(neo["weight_g"], 135)
            mavic = next((a for a in ac_list if a["name"] == "DJI Mavic 2 Pro"), None)
            self.assertIsNotNone(mavic)
            self.assertFalse(mavic["cat1_eligible"])
            self.assertTrue(mavic["is_default"])
            m4t = next((a for a in ac_list if a["name"] == "DJI Matrice 4T"), None)
            self.assertIsNotNone(m4t)
            self.assertEqual(m4t["weight_g"], 1219)
            self.assertEqual(m4t["ip_rating"], "")
            self.assertEqual(m4t["min_temp_c"], -10.0)
            teal2 = next((a for a in ac_list if a["name"] == "Red Cat Teal 2"), None)
            self.assertIsNotNone(teal2)
            self.assertEqual(teal2["max_wind_mps"], 8.0)
            self.assertEqual(teal2["max_flight_time_min"], 30)
            self.assertTrue(teal2["blue_uas"])
            dfish = next((a for a in ac_list if a["name"] == "Autel Dragonfish Lite"), None)
            self.assertIsNotNone(dfish)
            self.assertTrue(dfish["vtol"])
            ac_new = db.upsert_aircraft("Custom Quad", 18.0, 22.0, "Test", blue_uas=True, vtol=False, weight_g=1400, db_path=db_path)
            self.assertEqual(ac_new["max_wind_kt"], 18.0)
            self.assertTrue(ac_new["blue_uas"])
            self.assertEqual(ac_new["weight_g"], 1400)
            self.assertTrue(db.delete_aircraft(ac_new["id"], db_path=db_path))

            for i in range(1, 16):
                db.record_query(f"39.85{i:02d}, -104.6737", 39.85, -104.6737, f"LZ {i}", "KDEN", db_path=db_path)
            recent = db.list_recent_queries(db_path)
            self.assertEqual(len(recent), 10)
            self.assertEqual(recent[0]["label"], "LZ 15")
            self.assertEqual(recent[-1]["label"], "LZ 6")

            # Persistent SQLite API cache + thermal/IP aircraft fields
            db.cache_set("test_key", {"hello": "world"}, ttl_seconds=60, db_path=db_path)
            self.assertEqual(db.cache_get("test_key", db_path=db_path)["hello"], "world")
            db.cache_clear(db_path=db_path)
            self.assertIsNone(db.cache_get("test_key", db_path=db_path))

            ac_adv = db.upsert_aircraft(
                "Thermal Quad", 20.0, 24.0, "Cold ops", min_temp_c=-20.0, max_temp_c=45.0, ip_rating="IP55", max_ceiling_ft=15000,
                cat1_eligible=True, db_path=db_path,
            )
            self.assertEqual(ac_adv["min_temp_c"], -20.0)
            self.assertEqual(ac_adv["ip_rating"], "IP55")
            self.assertTrue(ac_adv["cat1_eligible"])

    def test_central_timezone_solar(self):
        noon_utc = datetime(2026, 12, 2, 18, 0, tzinfo=timezone.utc)
        s_ord = compute_solar_status(41.9742, -87.9073, now_utc=noon_utc)
        self.assertEqual(s_ord["timezone"], "America/Chicago")
        self.assertIn("CST", s_ord["sunset"]["local"])

    def test_nationwide_timezone_fallbacks(self):
        sample_utc = datetime(2026, 12, 2, 19, 0, tzinfo=timezone.utc)
        self.assertEqual(compute_solar_status(39.8561, -104.6737, now_utc=sample_utc)["timezone"], "America/Denver")
        self.assertEqual(compute_solar_status(33.9416, -118.4085, now_utc=sample_utc)["timezone"], "America/Los_Angeles")
        self.assertEqual(compute_solar_status(61.1743, -149.9964, now_utc=sample_utc)["timezone"], "America/Anchorage")
        self.assertEqual(compute_solar_status(21.3187, -157.9225, now_utc=sample_utc)["timezone"], "Pacific/Honolulu")
        self.assertEqual(compute_solar_status(18.4394, -66.0018, now_utc=sample_utc)["timezone"], "America/Puerto_Rico")

    def test_nationwide_seed_sites_when_scope_nationwide(self):
        prev = os.environ.get("LOCO_SCOPE")
        try:
            with tempfile.TemporaryDirectory() as tmpdir:
                os.environ["LOCO_SCOPE"] = "nationwide"
                db_path = Path(tmpdir) / "nationwide.db"
                db.init_db(db_path)
                self.assertEqual(db.list_sites(db_path), [])
        finally:
            if prev is None:
                os.environ.pop("LOCO_SCOPE", None)
            else:
                os.environ["LOCO_SCOPE"] = prev


if __name__ == "__main__":
    unittest.main()
