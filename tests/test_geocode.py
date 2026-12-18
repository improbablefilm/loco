import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from cli_dispatch import dispatch_request
from core import geocode


class TestGeocode(unittest.TestCase):
    def test_sanitize_po_box_and_validation(self):
        cleaned, had_po = geocode.sanitize_geocode_query("PO Box 412, Denver, CO 80202")
        self.assertTrue(had_po)
        self.assertEqual(cleaned, "Denver, CO 80202")

        cleaned2, had_po2 = geocode.sanitize_geocode_query("P.O. Box 99 Denver, CO")
        self.assertTrue(had_po2)
        self.assertEqual(cleaned2, "Denver, CO")

        with self.assertRaises(ValueError):
            geocode.sanitize_geocode_query("PO Box 123")

        with self.assertRaises(ValueError):
            geocode.sanitize_geocode_query("   ")

    def test_known_airport_instant_and_city_not_misclassified(self):
        kden = geocode.geocode_query("KDEN")
        self.assertEqual(len(kden["results"]), 1)
        self.assertEqual(kden["results"][0]["type"], "airport")
        self.assertAlmostEqual(kden["results"][0]["lat"], 39.8561, places=3)

        # 4-letter US city "Reno" should NOT match any airport code locally; goes to Nominatim
        sample = [
            {
                "lat": "39.5261206",
                "lon": "-119.8126581",
                "display_name": "Reno, Washoe County, Nevada, United States",
                "addresstype": "city",
                "class": "boundary",
            }
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            prev_db = os.environ.get("UAS_DB_PATH")
            os.environ["UAS_DB_PATH"] = str(Path(tmpdir) / "geo.db")
            try:
                with patch("core.geocode._fetch_nominatim", return_value=sample) as mock_fetch:
                    res = geocode.geocode_query("Reno")
                    self.assertTrue(mock_fetch.called)
                    self.assertEqual(res["results"][0]["zoom"], 12)
                    self.assertIn("Reno", res["results"][0]["label"])
                    # Second lookup hits SQLite cache
                    mock_fetch.reset_mock()
                    cached = geocode.geocode_query("Reno")
                    self.assertFalse(mock_fetch.called)
                    self.assertTrue(cached["cached"])
            finally:
                if prev_db is None:
                    os.environ.pop("UAS_DB_PATH", None)
                else:
                    os.environ["UAS_DB_PATH"] = prev_db

    def test_nominatim_zip_and_cli_dispatch(self):
        zip_payload = [
            {
                "lat": "39.7392",
                "lon": "-104.9903",
                "display_name": "Denver, Denver County, Colorado, 80202, United States",
                "addresstype": "postcode",
                "class": "place",
            }
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            prev_db = os.environ.get("UAS_DB_PATH")
            os.environ["UAS_DB_PATH"] = str(Path(tmpdir) / "geo_dispatch.db")
            try:
                with patch("core.geocode._fetch_nominatim", return_value=zip_payload) as mock_fetch:
                    out = dispatch_request("GET", "/api/geocode", {"q": ["PO Box 88, 80202"]})
                    self.assertEqual(out["status"], 200)
                    body = json.loads(out["body_text"])
                    self.assertTrue(body["po_box_fallback"])
                    self.assertEqual(body["cleaned_query"], "80202")
                    self.assertEqual(mock_fetch.call_args[0][0].get("postalcode"), "80202")
                    self.assertEqual(len(body["results"]), 1)
                    self.assertTrue(body["results"][0]["po_box_fallback"])

                bad = dispatch_request("GET", "/api/geocode", {"q": [""]})
                self.assertEqual(bad["status"], 400)
            finally:
                if prev_db is None:
                    os.environ.pop("UAS_DB_PATH", None)
                else:
                    os.environ["UAS_DB_PATH"] = prev_db

    def test_worldwide_nominatim_no_countrycodes_lock(self):
        cases = [
            ("Tokyo, Japan", [{"lat": "35.6762", "lon": "139.6503", "display_name": "Tokyo, Japan", "addresstype": "city", "class": "boundary"}]),
            ("London, UK", [{"lat": "51.5074", "lon": "-0.1278", "display_name": "London, United Kingdom", "addresstype": "city", "class": "boundary"}]),
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            prev_db = os.environ.get("UAS_DB_PATH")
            os.environ["UAS_DB_PATH"] = str(Path(tmpdir) / "geo_world.db")
            try:
                for q, payload in cases:
                    with patch("core.geocode._fetch_nominatim", return_value=payload) as mock_fetch:
                        res = geocode.geocode_query(q)
                        self.assertTrue(mock_fetch.called)
                        params = mock_fetch.call_args[0][0]
                        self.assertNotIn("countrycodes", params)
                        self.assertEqual(len(res["results"]), 1)
                        self.assertIn(q.split(",")[0], res["results"][0]["label"])
            finally:
                if prev_db is None:
                    os.environ.pop("UAS_DB_PATH", None)
                else:
                    os.environ["UAS_DB_PATH"] = prev_db


if __name__ == "__main__":
    unittest.main()
