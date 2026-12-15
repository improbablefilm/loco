import unittest

from core.metar_parser import normalize_awc_metar, parse_raw_metar


class TestMetarParser(unittest.TestCase):
    def test_standard_kden_metar(self):
        m = parse_raw_metar("METAR KDEN 022035Z AUTO 07006KT 5SM HZ BKN032 OVC060 26/22 A3011 RMK AO2")
        self.assertEqual(m["icao"], "KDEN")
        self.assertTrue(m["auto"])
        self.assertEqual(m["wind_dir"], 70)
        self.assertEqual(m["wind_speed_kt"], 6)
        self.assertEqual(m["visib_sm"], 5.0)
        self.assertEqual(m["ceiling_ft"], 3200)
        self.assertEqual(m["temp_c"], 26.0)
        self.assertEqual(m["dewp_c"], 22.0)
        self.assertEqual(m["altim_inhg"], 30.11)
        self.assertEqual(m["flight_category"], "MVFR")

    def test_fractional_vis_and_vv_lifr(self):
        m = parse_raw_metar("SPECI KORD 021200Z 00000KT 3/4SM FG VV002 18/18 A3005")
        self.assertEqual(m["visib_sm"], 0.75)
        self.assertEqual(m["ceiling_ft"], 200)
        self.assertEqual(m["flight_category"], "LIFR")

    def test_mixed_fraction_and_gusts_vrb(self):
        m = parse_raw_metar("METAR KJFK 021800Z VRB08G22KT 1 1/2SM +TSRA FEW015 SCT025CB BKN040 M02/M05 A2992")
        self.assertEqual(m["wind_dir"], "VRB")
        self.assertEqual(m["wind_speed_kt"], 8)
        self.assertEqual(m["wind_gust_kt"], 22)
        self.assertEqual(m["visib_sm"], 1.5)
        self.assertEqual(m["ceiling_ft"], 4000)
        self.assertEqual(m["lowest_cloud_ft"], 2500)
        self.assertEqual(m["temp_c"], -2.0)
        self.assertEqual(m["dewp_c"], -5.0)
        self.assertEqual(m["temp_dewp_spread_c"], 3.0)

    def test_p6sm_and_clr(self):
        m = parse_raw_metar("METAR KLAX 021753Z 12010KT P6SM CLR 27/18 A3010")
        self.assertEqual(m["visib_sm"], 6.0)
        self.assertEqual(m["visib_qualifier"], ">")
        self.assertIsNone(m["ceiling_ft"])
        self.assertEqual(m["flight_category"], "VFR")

    def test_m_quarter_sm(self):
        m = parse_raw_metar("METAR KSEA 021153Z 00000KT M1/4SM FG VV001 19/19 A3008")
        self.assertEqual(m["visib_sm"], 0.25)
        self.assertEqual(m["visib_qualifier"], "<")

    def test_normalize_awc_both_cloud_keys(self):
        item_clouds = {
            "icaoId": "KORD",
            "visib": "10+",
            "wdir": 50,
            "wspd": 5,
            "altim": 1020.1,
            "clouds": [{"cover": "SCT", "base": 2800}, {"cover": "BKN", "base": 5000}],
            "fltCat": "VFR",
            "rawOb": "SPECI KORD 022031Z 05005KT 10SM SCT028 BKN050 26/20 A3012",
        }
        norm1 = normalize_awc_metar(item_clouds)
        self.assertEqual(norm1["visib_sm"], 10.0)
        self.assertEqual(norm1["ceiling_ft"], 5000)
        self.assertEqual(norm1["lowest_cloud_ft"], 2800)

        item_cloud_singular = {
            "icaoId": "KDEN",
            "visib": 5,
            "wdir": "VRB",
            "wspd": 4,
            "cloud": [{"cover": "OVC", "base": 3000}],
        }
        norm2 = normalize_awc_metar(item_cloud_singular)
        self.assertEqual(norm2["wind_dir"], "VRB")
        self.assertEqual(norm2["ceiling_ft"], 3000)


if __name__ == "__main__":
    unittest.main()
