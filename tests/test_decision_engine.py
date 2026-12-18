import unittest

from core.decision_engine import evaluate_part107


class TestDecisionEngine(unittest.TestCase):
    def setUp(self):
        self.aircraft = {"name": "DJI Mavic 3 Pro", "max_wind_kt": 23.0, "max_gust_kt": 23.0}
        self.solar_day = {
            "phase": "DAYLIGHT",
            "is_daylight": True,
            "within_107_29_daylight": True,
            "minutes_to_twilight_end": 180,
            "civil_twilight_end": {"et": "06:00 PM EST"},
        }
        self.solar_night = {
            "phase": "NIGHT",
            "is_daylight": False,
            "within_107_29_daylight": False,
            "minutes_to_twilight_end": None,
            "civil_twilight_end": {"et": "06:00 PM EST"},
        }
        self.tfr_clear = {"feed_status": "ok", "inside_active_tfr": False, "within_5nm_buffer": False}
        self.air_g = {"status": "ok", "laanc_likely_required": False, "uasfm_ceiling_ft": None}
        self.nws_ok = {"status": "ok", "alerts": [], "hourly": [{"wind_speed_kt": 5, "wind_gust_kt": None, "pop_pct": 10, "short_forecast": "Clear"}]}

    def _metar(self, vis=10.0, wind=6, gust=None, clouds=None):
        return {
            "visib_sm": vis,
            "visib_qualifier": "=",
            "wind_speed_kt": wind,
            "wind_gust_kt": gust,
            "clouds": clouds if clouds is not None else [{"cover": "OVC", "base_ft": 3000}],
            "ceiling_ft": 3000,
        }

    def test_all_go(self):
        d = evaluate_part107(self._metar(), None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day, self.aircraft)
        self.assertEqual(d["verdict"], "GO")
        self.assertEqual(d["effective_max_alt_ft"], 400)
        self.assertIn("situation_explainer", d)
        self.assertEqual(len(d["situation_explainer_parts"]), 3)
        self.assertIn("DJI Mavic 3 Pro", d["situation_explainer"])
        self.assertIn("400 ft AGL", d["situation_explainer"])
        self.assertIn("favorable", d["situation_explainer"])

    def test_low_vis_nogo(self):
        d = evaluate_part107(self._metar(vis=2.5), None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day, self.aircraft)
        self.assertEqual(d["verdict"], "NO-GO")
        self.assertIn("NO-GO", d["situation_explainer"])
        self.assertIn("Visibility (107.51)", d["situation_explainer"])

    def test_cloud_500_nogo_and_700_caution_cap(self):
        d_nogo = evaluate_part107(
            self._metar(clouds=[{"cover": "BKN", "base_ft": 500}]),
            None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day, self.aircraft,
        )
        self.assertEqual(d_nogo["verdict"], "NO-GO")

        d_cap = evaluate_part107(
            self._metar(clouds=[{"cover": "SCT", "base_ft": 700}]),
            None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day, self.aircraft,
        )
        self.assertEqual(d_cap["verdict"], "CAUTION")
        self.assertEqual(d_cap["effective_max_alt_ft"], 200)

    def test_wind_exceeds_aircraft_limit(self):
        d = evaluate_part107(self._metar(wind=18, gust=26), None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day, self.aircraft)
        self.assertEqual(d["verdict"], "NO-GO")
        wind_chk = next(c for c in d["checks"] if c["id"] == "wind")
        self.assertEqual(wind_chk["wind_kt"], 18)
        self.assertEqual(wind_chk["gust_kt"], 26)
        self.assertEqual(wind_chk["value"], "18 KT · Gust 26 KT")

    def test_wind_no_gust_displays_cleanly(self):
        d = evaluate_part107(self._metar(wind=8, gust=None), None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day, self.aircraft)
        wind_chk = next(c for c in d["checks"] if c["id"] == "wind")
        self.assertEqual(wind_chk["wind_kt"], 8)
        self.assertIsNone(wind_chk["gust_kt"])
        self.assertEqual(wind_chk["value"], "8 KT")

    def test_tfr_inside_nogo(self):
        tfr_hit = {"feed_status": "ok", "inside_active_tfr": True, "within_5nm_buffer": False}
        d = evaluate_part107(self._metar(), None, self.nws_ok, tfr_hit, self.air_g, self.solar_day, self.aircraft)
        self.assertEqual(d["verdict"], "NO-GO")

    def test_night_toggle(self):
        d_no = evaluate_part107(self._metar(), None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_night, self.aircraft)
        self.assertEqual(d_no["verdict"], "NO-GO")
        d_yes = evaluate_part107(
            self._metar(), None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_night, self.aircraft,
            overrides={"night_ops_107_29": True},
        )
        self.assertEqual(d_yes["verdict"], "GO")

    def test_aloft_laanc_ceiling_cap(self):
        air_ctrl = {"status": "ok", "laanc_likely_required": True, "uasfm_ceiling_ft": 200}
        d_unverified = evaluate_part107(self._metar(), None, self.nws_ok, self.tfr_clear, air_ctrl, self.solar_day, self.aircraft)
        self.assertEqual(d_unverified["verdict"], "CAUTION")
        self.assertEqual(d_unverified["effective_max_alt_ft"], 200)
        self.assertIn("CAUTION", d_unverified["situation_explainer"])
        self.assertIn("Airspace & LAANC", d_unverified["situation_explainer"])
        self.assertIn("200 ft AGL", d_unverified["situation_explainer"])

        d_approved = evaluate_part107(
            self._metar(), None, self.nws_ok, self.tfr_clear, air_ctrl, self.solar_day, self.aircraft,
            overrides={"aloft_laanc_status": "approved", "aloft_laanc_ceiling_ft": 150, "aloft_auth_id": "ALF-123"},
        )
        self.assertEqual(d_approved["verdict"], "GO")
        self.assertEqual(d_approved["effective_max_alt_ft"], 150)

    def test_metar_wx_staleness_fog_shear_and_risk_score(self):
        from datetime import datetime, timezone

        now = datetime(2026, 12, 3, 18, 0, tzinfo=timezone.utc)
        # 1. Severe thunderstorm in METAR -> NO-GO & risk_score >= 80
        m_ts = {**self._metar(), "wx_string": "+TSRA", "obs_time_iso": "2026-12-03T17:55:00Z"}
        d_ts = evaluate_part107(m_ts, None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day, self.aircraft, now_utc=now)
        self.assertEqual(d_ts["verdict"], "NO-GO")
        self.assertEqual(d_ts["risk_level"], "NO-GO")
        self.assertGreaterEqual(d_ts["risk_score"], 80)
        self.assertEqual(d_ts["limiting_factor"]["label"], "METAR WX & Thermal")

        # 2. Stale METAR (> 75 min) + Fog spread (<= 2C) -> CAUTION
        m_stale = {**self._metar(), "obs_time_iso": "2026-12-03T16:00:00Z", "temp_c": 20.0, "temp_dewp_spread_c": 1.0}
        d_stale = evaluate_part107(m_stale, None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day, self.aircraft, now_utc=now)
        self.assertEqual(d_stale["verdict"], "CAUTION")
        self.assertGreaterEqual(d_stale["obs_age_minutes"], 115)

        # 3. Low-level wind shear at 400 ft AGL
        aloft_shear = {"status": "ok", "alt_120m_kt": 18.0, "shear_ratio": 3.0, "shear_warning": True}
        d_shear = evaluate_part107(
            {**self._metar(), "obs_time_iso": "2026-12-03T17:55:00Z"},
            None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day, self.aircraft,
            winds_aloft=aloft_shear, now_utc=now,
        )
        self.assertEqual(d_shear["verdict"], "CAUTION")
        self.assertIn(d_shear["risk_level"], ("ELEVATED", "CAUTION", "MARGINAL"))

        # 4. 400 ft AGL wind exceeds aircraft limit -> NO-GO
        aloft_over = {"status": "ok", "alt_120m_kt": 28.0, "shear_ratio": 4.0, "shear_warning": True}
        d_over = evaluate_part107(
            {**self._metar(), "obs_time_iso": "2026-12-03T17:55:00Z"},
            None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day, self.aircraft,
            winds_aloft=aloft_over, now_utc=now,
        )
        self.assertEqual(d_over["verdict"], "NO-GO")

    def test_aircraft_ip_precipitation_and_advisories(self):
        rain_metar = {**self._metar(), "wx_string": "-RA"}
        d_no_ip = evaluate_part107(
            rain_metar, None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day,
            {"name": "DJI Matrice 4T", "max_wind_kt": 23.0, "max_gust_kt": 29.0, "ip_rating": ""},
        )
        self.assertEqual(d_no_ip["verdict"], "NO-GO")
        wx_chk = next(c for c in d_no_ip["checks"] if c["id"] == "metar_wx")
        self.assertEqual(wx_chk["status"], "NO-GO")

        d_ip55 = evaluate_part107(
            rain_metar, None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day,
            {
                "name": "Skydio X10D",
                "max_wind_kt": 23.0,
                "max_gust_kt": 25.0,
                "ip_rating": "IP55",
                "weight_g": 2110,
                "max_flight_time_min": 40,
                "remote_id_builtin": False,
                "blue_uas": True,
                "vtol": True,
            },
        )
        self.assertEqual(d_ip55["verdict"], "CAUTION")
        adv_texts = " ".join(a["text"] for a in d_ip55["aircraft_advisories"])
        self.assertIn("external Remote ID", adv_texts)
        self.assertIn("Blue UAS", adv_texts)
        self.assertIn("VTOL", adv_texts)
        self.assertIn("32 min", adv_texts)

    def test_laanc_provider_capability_validation(self):
        air_ctrl = {"status": "ok", "laanc_likely_required": True, "uasfm_ceiling_ft": 200}
        air_zero = {"status": "ok", "laanc_likely_required": True, "uasfm_ceiling_ft": 0}

        # Providers without Further Coordination must block FC requests (NRT-only)
        for no_fc_prov in ("autopylot", "flightloop", "wing"):
            d_fc_block = evaluate_part107(
                self._metar(), None, self.nws_ok, self.tfr_clear, air_ctrl, self.solar_day, self.aircraft,
                overrides={"laanc_provider_id": no_fc_prov, "laanc_auth_type": "FC", "aloft_laanc_status": "approved", "aloft_laanc_ceiling_ft": 300},
            )
            self.assertEqual(d_fc_block["verdict"], "NO-GO")
            air_chk = next(c for c in d_fc_block["checks"] if c["id"] == "airspace")
            self.assertEqual(air_chk["label"], "Airspace & LAANC")
            self.assertEqual(air_chk["value"], "NO FC SUPPORT")
            self.assertIn("Further Coordination", air_chk["detail"])

        # AutoPylot in a 0 ft UASFM grid also triggers FC block
        d_zero_block = evaluate_part107(
            self._metar(), None, self.nws_ok, self.tfr_clear, air_zero, self.solar_day, self.aircraft,
            overrides={"laanc_provider_id": "autopylot", "aloft_laanc_status": "unverified"},
        )
        self.assertEqual(d_zero_block["verdict"], "NO-GO")

        # FC-capable providers pass when FC is approved
        for fc_prov in ("aloft", "uasidekick", "flyfreely"):
            d_fc_ok = evaluate_part107(
                self._metar(), None, self.nws_ok, self.tfr_clear, air_ctrl, self.solar_day, self.aircraft,
                overrides={"laanc_provider_id": fc_prov, "laanc_auth_type": "FC", "aloft_laanc_status": "approved", "aloft_laanc_ceiling_ft": 300, "aloft_auth_id": "FC-771"},
            )
            self.assertEqual(d_fc_ok["verdict"], "GO")

        # Discontinued AirMap is blocked
        d_airmap = evaluate_part107(
            self._metar(), None, self.nws_ok, self.tfr_clear, self.air_g, self.solar_day, self.aircraft,
            overrides={"laanc_provider_id": "airmap"},
        )
        self.assertEqual(d_airmap["verdict"], "NO-GO")
        self.assertIn("shut down", next(c for c in d_airmap["checks"] if c["id"] == "airspace")["detail"])

        # FlyFreely does not support recreational operations; shared waiver advisory passes on Part 107
        d_rec_ff = evaluate_part107(
            self._metar(), None, self.nws_ok, self.tfr_clear, air_ctrl, self.solar_day, self.aircraft,
            overrides={"laanc_provider_id": "flyfreely", "laanc_op_mode": "recreational"},
        )
        self.assertEqual(d_rec_ff["verdict"], "NO-GO")

        d_waiver = evaluate_part107(
            self._metar(), None, self.nws_ok, self.tfr_clear, air_ctrl, self.solar_day, self.aircraft,
            overrides={"laanc_provider_id": "flyfreely", "aloft_laanc_status": "approved", "aloft_laanc_ceiling_ft": 200, "laanc_waiver_shared": True},
        )
        self.assertEqual(d_waiver["verdict"], "GO")
        self.assertIn("shared waiver", next(c for c in d_waiver["checks"] if c["id"] == "airspace")["detail"])

        # UASidekick digital SGI: CAUTION without number, GO with SGI number
        d_sgi_missing = evaluate_part107(
            self._metar(), None, self.nws_ok, self.tfr_clear, air_ctrl, self.solar_day, self.aircraft,
            overrides={"laanc_provider_id": "uasidekick", "aloft_laanc_status": "sgi", "laanc_auth_type": "SGI"},
        )
        self.assertEqual(d_sgi_missing["verdict"], "CAUTION")

        d_sgi_ok = evaluate_part107(
            self._metar(), None, self.nws_ok, self.tfr_clear, air_ctrl, self.solar_day, self.aircraft,
            overrides={"laanc_provider_id": "uasidekick", "aloft_laanc_status": "sgi", "laanc_auth_type": "SGI", "laanc_sgi_number": "SGI-2026-009", "aloft_laanc_ceiling_ft": 250},
        )
        self.assertEqual(d_sgi_ok["verdict"], "GO")
        self.assertEqual(d_sgi_ok["effective_max_alt_ft"], 250)

    def test_nsufr_hard_nogo_zero_ceiling_and_poc(self):
        tfr_nsufr = {
            "feed_status": "ok",
            "inside_active_tfr": True,
            "inside_nsufr": True,
            "within_5nm_buffer": False,
            "nearest_tfr_nm": 0.0,
            "active_nsufr_hits": [
                {
                    "notam_id": "20261016-DHS-ZHU-3",
                    "related_notam": "6/1207",
                    "category": "SECURITY",
                    "proponent": "DHS / CBP",
                    "floor": "Surface",
                    "ceiling": "400' AGL",
                    "poc": "SWBDRONEZONEWAIVERS@CBP.DHS.GOV CBP AT 951-570-4185",
                }
            ],
        }
        d = evaluate_part107(
            self._metar(), None, self.nws_ok, tfr_nsufr, self.air_g, self.solar_day, self.aircraft
        )
        self.assertEqual(d["verdict"], "NO-GO")
        self.assertEqual(d["risk_score"], 100)
        self.assertEqual(d["effective_max_alt_ft"], 0)
        self.assertEqual(d["limiting_factor"]["label"], "TFR & NOTAMs")
        tfr_chk = next(c for c in d["checks"] if c["id"] == "tfr")
        self.assertEqual(tfr_chk["value"], "99.7 SSI")
        self.assertIn("99.7", tfr_chk["detail"])
        self.assertIn("SWBDRONEZONEWAIVERS@CBP.DHS.GOV", tfr_chk["detail"])
        self.assertIn("6/1207", tfr_chk["detail"])

    def test_outside_faa_jurisdiction_caution_and_explainer(self):
        nws_outside = {"status": "outside_us", "outside_us_coverage": True, "http_status": 404, "hourly": [], "alerts": []}
        tfr_outside = {
            "feed_status": "ok",
            "outside_faa_jurisdiction": True,
            "inside_active_tfr": False,
            "inside_nsufr": False,
            "within_5nm_buffer": False,
            "nearest_tfr_nm": None,
        }
        air_outside = {
            "status": "ok",
            "outside_faa_jurisdiction": True,
            "laanc_likely_required": False,
            "uasfm_ceiling_ft": None,
        }
        d = evaluate_part107(
            self._metar(), None, nws_outside, tfr_outside, air_outside, self.solar_day, self.aircraft
        )
        by_id = {c["id"]: c for c in d["checks"]}
        self.assertEqual(by_id["tfr"]["status"], "CAUTION")
        self.assertEqual(by_id["tfr"]["value"], "NON-US / CAA")
        self.assertEqual(by_id["airspace"]["status"], "CAUTION")
        self.assertEqual(by_id["airspace"]["value"], "NON-US / CAA")
        self.assertEqual(by_id["nws"]["status"], "GO")
        self.assertEqual(by_id["nws"]["value"], "NON-US")
        self.assertIn("outside US FAA jurisdiction", d["situation_explainer"])
        self.assertNotIn("Class G", d["situation_explainer"])
        self.assertNotIn("TFRs are clear", d["situation_explainer"])


if __name__ == "__main__":
    unittest.main()
