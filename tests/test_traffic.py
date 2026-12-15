import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from unittest.mock import patch

from core.traffic import normalize_adsb_fi_aircraft, normalize_opensky_state
from server import OpsHandler


class TestTraffic(unittest.TestCase):
    def test_normalize_adsb_fi_jet_heli_and_ground(self):
        jet = normalize_adsb_fi_aircraft(
            {
                "hex": "aaef89",
                "flight": "AAL775  ",
                "r": "N8031M",
                "t": "A319",
                "desc": "AIRBUS A-319",
                "ownOp": "AMERICAN AIRLINES INC",
                "alt_baro": 4500,
                "gs": 210.4,
                "track": 90.0,
                "baro_rate": 1200,
                "category": "A3",
                "lat": 39.8100,
                "lon": -104.7800,
            },
            39.8561,
            -104.6737,
        )
        self.assertIsNotNone(jet)
        self.assertEqual(jet["callsign"], "AAL775")
        self.assertFalse(jet["is_helicopter"])
        self.assertEqual(jet["threat_level"], "LOW")
        self.assertEqual(jet["flightaware_url"], "https://www.flightaware.com/live/flight/AAL775")

        heli = normalize_adsb_fi_aircraft(
            {
                "hex": "a12345",
                "flight": "N911TP ",
                "r": "N911TP",
                "t": "B407",
                "desc": "BELL 407",
                "alt_baro": 600,
                "gs": 85.0,
                "track": 180.0,
                "category": "A7",
                "lat": 39.8600,
                "lon": -104.6780,
            },
            39.8561,
            -104.6737,
        )
        self.assertTrue(heli["is_helicopter"])
        self.assertEqual(heli["threat_level"], "HIGH")
        self.assertLess(heli["distance_nm"], 1.0)

        gnd = normalize_adsb_fi_aircraft(
            {
                "hex": "b11111",
                "r": "N123AB",
                "alt_baro": "ground",
                "gs": 5.0,
                "lat": 39.8200,
                "lon": -104.7000,
            },
            39.8561,
            -104.6737,
        )
        self.assertTrue(gnd["on_ground"])
        self.assertEqual(gnd["threat_level"], "LOW")

    def test_normalize_opensky_state(self):
        vec = [
            "a85903",
            "N637PA  ",
            "United States",
            1796745211,
            1796745211,
            -104.6780,
            39.8570,
            304.8,  # ~1000 ft
            False,
            51.444,  # ~100 kt
            270.0,
            0.0,
            None,
            320.0,
            "1200",
        ]
        norm = normalize_opensky_state(vec, 39.8561, -104.6737)
        self.assertIsNotNone(norm)
        self.assertEqual(norm["callsign"], "N637PA")
        self.assertEqual(norm["alt_ft"], 1000)
        self.assertEqual(norm["speed_kt"], 100)
        self.assertEqual(norm["threat_level"], "HIGH")

    def test_http_traffic_endpoint_and_validation(self):
        mock_payload = {
            "status": "ok",
            "error": None,
            "source": "mock",
            "fetched_at": "2026-12-08T15:53:00Z",
            "radius_nm": 15.0,
            "total_count": 1,
            "airborne_count": 1,
            "low_alt_count": 1,
            "helicopter_count": 0,
            "nearest_airborne_nm": 1.2,
            "flightaware_live_url": "https://www.flightaware.com/live/",
            "aircraft": [{"hex": "abc123", "callsign": "N12345", "distance_nm": 1.2}],
        }
        server = ThreadingHTTPServer(("127.0.0.1", 0), OpsHandler)
        port = server.server_address[1]
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        try:
            with patch("server.fetch_live_traffic", return_value=mock_payload):
                with urllib.request.urlopen(
                    f"http://127.0.0.1:{port}/api/traffic?lat=39.8561&lon=-104.6737&radius_nm=15",
                    timeout=5,
                ) as resp:
                    self.assertEqual(resp.status, 200)
                    body = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(body["airborne_count"], 1)

            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(
                    f"http://127.0.0.1:{port}/api/traffic?lat=999&lon=-104.6737",
                    timeout=5,
                )
            self.assertEqual(ctx.exception.code, 400)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
