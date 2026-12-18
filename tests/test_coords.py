import unittest

from core.coords import (
    DEFAULT_LOCATION,
    format_coords,
    haversine_nm,
    is_outside_faa_jurisdiction,
    is_outside_us_bounds,
    parse_location_input,
)


class TestCoords(unittest.TestCase):
    def test_default_empty_returns_kden(self):
        loc = parse_location_input("")
        self.assertEqual(loc["icao"], "KDEN")
        self.assertAlmostEqual(loc["lat"], DEFAULT_LOCATION["lat"], places=4)
        self.assertAlmostEqual(loc["lon"], DEFAULT_LOCATION["lon"], places=4)

    def test_decimal_pair(self):
        loc = parse_location_input("39.8561, -104.6737")
        self.assertAlmostEqual(loc["lat"], 39.8561, places=4)
        self.assertAlmostEqual(loc["lon"], -104.6737, places=4)

    def test_dms_pair(self):
        loc = parse_location_input("39°51'22\"N 104°40'25\"W")
        self.assertAlmostEqual(loc["lat"], 39.8561, places=3)
        self.assertAlmostEqual(loc["lon"], -104.6737, places=3)

    def test_google_maps_urls(self):
        u1 = parse_location_input("https://www.google.com/maps/@33.9416,-118.4085,15z")
        self.assertAlmostEqual(u1["lat"], 33.9416, places=4)
        self.assertAlmostEqual(u1["lon"], -118.4085, places=4)

        u2 = parse_location_input("https://maps.google.com/?q=40.6413,-73.7781")
        self.assertAlmostEqual(u2["lat"], 40.6413, places=4)
        self.assertAlmostEqual(u2["lon"], -73.7781, places=4)

    def test_icao_lookup_known(self):
        loc = parse_location_input("klax")
        self.assertEqual(loc["icao"], "KLAX")
        self.assertAlmostEqual(loc["lat"], 33.9416, places=4)

    def test_nationwide_airports_and_lids(self):
        for code, expected_icao in [
            ("KDEN", "KDEN"),
            ("den", "KDEN"),
            ("KLAX", "KLAX"),
            ("KJFK", "KJFK"),
            ("anc", "PANC"),
            ("hnl", "PHNL"),
            ("sju", "TJSJ"),
        ]:
            loc = parse_location_input(code)
            self.assertEqual(loc["icao"], expected_icao)
            self.assertEqual(loc["source"], "known_airport")

    def test_haversine_jfk_to_lga(self):
        d = haversine_nm(40.6413, -73.7781, 40.7769, -73.8740)
        self.assertTrue(8.0 <= d <= 10.5, f"Unexpected distance: {d}")

    def test_invalid_input_raises(self):
        with self.assertRaises(ValueError):
            parse_location_input("95.0, -82.0")
        with self.assertRaises(ValueError):
            parse_location_input("not a valid coordinate string")

    def test_format_coords(self):
        fmt = format_coords(39.8561, -104.6737)
        self.assertIn("39.85610, -104.67370", fmt["decimal"])
        self.assertIn("N", fmt["dms"])
        self.assertIn("W", fmt["dms"])

    def test_is_outside_us_bounds(self):
        # US states, DC & territories (all inside -> False)
        inside_pts = [
            (39.8561, -104.6737),   # Denver, CO (CONUS)
            (38.8977, -77.0365),    # Washington, DC
            (61.2181, -149.9003),   # Anchorage, AK
            (51.8800, -176.6581),   # Adak, AK (Aleutians W)
            (52.8400, 173.1700),    # Attu, AK (Aleutians E across 180°)
            (21.3069, -157.8583),   # Honolulu, HI
            (18.4655, -66.1057),    # San Juan, PR
            (18.3381, -64.8941),    # USVI
            (13.4443, 144.7937),    # Guam
            (15.1850, 145.7467),    # Saipan, CNMI
            (-14.2756, -170.7020),  # Pago Pago, American Samoa
        ]
        for lat, lon in inside_pts:
            self.assertFalse(is_outside_us_bounds(lat, lon), f"Expected inside US bounds: {lat}, {lon}")

        # Foreign cities (all outside -> True)
        outside_pts = [
            (51.5074, -0.1278),     # London, UK
            (35.6762, 139.6503),    # Tokyo, JP
            (21.1619, -86.8515),    # Cancún, MX
            (48.8566, 2.3522),      # Paris, FR
            (-33.8688, 151.2093),   # Sydney, AU
        ]
        for lat, lon in outside_pts:
            self.assertTrue(is_outside_us_bounds(lat, lon), f"Expected outside US bounds: {lat}, {lon}")

    def test_is_outside_faa_jurisdiction_dual_signal(self):
        # Tijuana MX sits inside CONUS bounding box, AND FAA Class_Airspace charts cross-border MMTJ Class D,
        # but NWS HTTP 404 + empty US-only UASFM grids proves it is outside US FAA jurisdiction.
        self.assertTrue(
            is_outside_faa_jurisdiction(
                32.5149,
                -117.0382,
                nws={"status": "outside_us", "outside_us_coverage": True, "http_status": 404},
                airspace={
                    "status": "ok",
                    "laanc_likely_required": True,
                    "surface_summary": "Controlled Surface Airspace — Class D (MMTJ)",
                    "uasfm_grids": [],
                },
                tfr_summary={"feed_status": "ok", "inside_active_tfr": False, "inside_nsufr": False},
            )
        )
        # Non-empty FAA UASFM LAANC grid exists only in US airspace -> False even if NWS returned 404
        self.assertFalse(
            is_outside_faa_jurisdiction(
                32.7338,
                -117.1933,
                nws={"status": "outside_us", "outside_us_coverage": True, "http_status": 404},
                airspace={"status": "ok", "uasfm_grids": [{"ceiling_ft": 200}]},
                tfr_summary={"feed_status": "ok", "inside_active_tfr": False, "inside_nsufr": False},
            )
        )
        # Denver CO during transient NWS 503 outage must NOT be falsely flagged outside US
        self.assertFalse(
            is_outside_faa_jurisdiction(
                39.8561,
                -104.6737,
                nws={"status": "error", "error": "HTTP 503"},
                airspace={"status": "ok", "laanc_likely_required": False, "surface_airspace": [], "uasfm_grids": []},
                tfr_summary={"feed_status": "ok", "inside_active_tfr": False, "inside_nsufr": False},
            )
        )
        # Active FAA hit (e.g. § 99.7 NSUFR border strip at Brownsville TX) always keeps FAA jurisdiction
        self.assertFalse(
            is_outside_faa_jurisdiction(
                25.9017,
                -97.4975,
                nws={"status": "outside_us", "outside_us_coverage": True},
                airspace={"status": "ok"},
                tfr_summary={"feed_status": "ok", "inside_nsufr": True},
            )
        )
        # London UK offline (no NWS response) falls back to bounds check -> True
        self.assertTrue(
            is_outside_faa_jurisdiction(51.5074, -0.1278, nws=None, airspace=None, tfr_summary=None)
        )


if __name__ == "__main__":
    unittest.main()
