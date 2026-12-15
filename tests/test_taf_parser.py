import unittest

from core.taf_parser import normalize_awc_taf, parse_raw_taf


class TestTafParser(unittest.TestCase):
    def test_parse_raw_taf_groups(self):
        raw = (
            "TAF KDEN 021734Z 0218/0324 04006KT P6SM SCT008 BKN030 "
            "FM022100 06005KT P6SM SCT030 BKN050 "
            "TEMPO 0306/0310 2SM BR BKN004 "
            "PROB30 0312/0315 4SM -TSRA BKN015CB "
            "BECMG 0315/0317 08008KT P6SM SCT025"
        )
        taf = parse_raw_taf(raw)
        self.assertEqual(taf["icao"], "KDEN")
        self.assertEqual(len(taf["groups"]), 5)
        self.assertEqual(taf["groups"][0]["part107_status"], "CAUTION")  # SCT008 -> 300 ft cap
        self.assertEqual(taf["groups"][1]["part107_status"], "GO")
        self.assertEqual(taf["groups"][2]["change_type"], "TEMPO")
        self.assertEqual(taf["groups"][2]["part107_status"], "NO-GO")  # 2SM & BKN004
        self.assertEqual(taf["groups"][3]["change_type"], "PROB30")
        self.assertEqual(taf["groups"][3]["part107_status"], "CAUTION")  # 4SM
        self.assertEqual(taf["groups"][4]["change_type"], "BECMG")

    def test_normalize_awc_taf(self):
        item = {
            "icaoId": "KDEN",
            "validTimeFrom": 1796234400,
            "validTimeTo": 1796342400,
            "rawTAF": "TAF KDEN 021734Z 0218/0324 04006KT P6SM SCT030",
            "fcsts": [
                {
                    "timeFrom": 1796234400,
                    "timeTo": 1796245200,
                    "fcstChange": None,
                    "wdir": 40,
                    "wspd": 6,
                    "visib": "6+",
                    "clouds": [{"cover": "SCT", "base": 3000}],
                }
            ],
        }
        norm = normalize_awc_taf(item)
        self.assertEqual(norm["icao"], "KDEN")
        self.assertEqual(len(norm["groups"]), 1)
        self.assertEqual(norm["groups"][0]["part107_status"], "GO")


if __name__ == "__main__":
    unittest.main()
