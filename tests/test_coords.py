import unittest

from core.coords import DEFAULT_LOCATION, format_coords, haversine_nm, parse_location_input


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


if __name__ == "__main__":
    unittest.main()
