import unittest

from core.airspace import (
    normalize_class_airspace_geojson,
    normalize_uasfm_geojson,
    parse_airspace_payload,
)


class TestAirspace(unittest.TestCase):
    def test_rural_class_g_with_overlying_b_and_e5(self):
        class_attrs = [
            {
                "NAME": "DENVER CLASS B",
                "CLASS": "B",
                "LOWER_VAL": 7000,
                "LOWER_UOM": "FT",
                "LOWER_CODE": "MSL",
                "UPPER_VAL": 12000,
                "UPPER_UOM": "FT",
                "IDENT": "DEN",
                "LOCAL_TYPE": "CLASS_B",
            },
            {
                "NAME": "DENVER CLASS E5",
                "CLASS": "E",
                "LOWER_VAL": 700,
                "LOWER_UOM": "FT",
                "LOWER_CODE": "SFC",
                "UPPER_VAL": -9998,
                "UPPER_UOM": None,
                "IDENT": None,
                "LOCAL_TYPE": "CLASS_E5",
            },
            {
                "NAME": "DENVER INTERNATIONAL MODE C",
                "CLASS": None,
                "LOWER_VAL": 0,
                "LOWER_UOM": "FT",
                "LOWER_CODE": "SFC",
                "UPPER_VAL": 12000,
                "UPPER_UOM": "FT",
                "IDENT": "DEN",
                "LOCAL_TYPE": "MODE C",
            },
        ]
        res = parse_airspace_payload(39.8561, -104.6737, [], class_attrs)
        self.assertEqual(res["status"], "ok")
        self.assertFalse(res["laanc_likely_required"])
        self.assertEqual(len(res["overlying_shelves"]), 2)
        self.assertEqual(res["overlying_shelves"][1]["upper"], "Unlim")
        self.assertEqual(res["aloft"]["url"], "https://air.aloft.ai")
        self.assertEqual(res["map_airspace"], {"type": "FeatureCollection", "features": []})
        self.assertEqual(res["map_uasfm"], {"type": "FeatureCollection", "features": []})

    def test_kden_controlled_surface_with_uasfm(self):
        uasfm_attrs = [
            {
                "CEILING": 200,
                "UNIT": "Feet",
                "MAP_EFF": "11/26/2026",
                "APT1_ICAO": "KDEN",
                "APT1_NAME": "Denver Intl",
                "APT1_LAANC": 1,
                "AIRSPACE_1": "B",
            }
        ]
        res = parse_airspace_payload(39.8561, -104.6737, uasfm_attrs, [])
        self.assertTrue(res["laanc_likely_required"])
        self.assertEqual(res["uasfm_ceiling_ft"], 200)

    def test_normalize_class_airspace_geojson_filters_mode_c_and_orders_surface(self):
        poly = {"type": "Polygon", "coordinates": [[[-104.7, 39.8], [-104.6, 39.8], [-104.6, 39.9], [-104.7, 39.9], [-104.7, 39.8]]]}
        raw = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "geometry": poly,
                    "properties": {
                        "NAME": "DENVER CLASS B",
                        "CLASS": "B",
                        "LOWER_VAL": 0,
                        "LOWER_UOM": "FT",
                        "LOWER_CODE": "SFC",
                        "UPPER_VAL": 12000,
                        "UPPER_UOM": "FT",
                        "UPPER_CODE": "MSL",
                        "IDENT": "DEN",
                        "LOCAL_TYPE": "CLASS_B",
                    },
                },
                {
                    "type": "Feature",
                    "geometry": poly,
                    "properties": {
                        "NAME": "DENVER CLASS B SHELF",
                        "CLASS": "B",
                        "LOWER_VAL": 7000,
                        "LOWER_UOM": "FT",
                        "LOWER_CODE": "MSL",
                        "UPPER_VAL": 12000,
                        "UPPER_UOM": "FT",
                        "UPPER_CODE": "MSL",
                        "IDENT": "DEN",
                        "LOCAL_TYPE": "CLASS_B",
                    },
                },
                {
                    "type": "Feature",
                    "geometry": poly,
                    "properties": {
                        "NAME": "DENVER CLASS E5",
                        "CLASS": "E",
                        "LOWER_VAL": 700,
                        "LOWER_UOM": "FT",
                        "LOWER_CODE": "SFC",
                        "UPPER_VAL": -9998,
                        "UPPER_UOM": None,
                        "UPPER_CODE": None,
                        "IDENT": None,
                        "LOCAL_TYPE": "CLASS_E5",
                    },
                },
                {
                    "type": "Feature",
                    "geometry": poly,
                    "properties": {
                        "NAME": "MODE C VEIL",
                        "CLASS": "B",
                        "LOWER_VAL": 0,
                        "LOWER_UOM": "FT",
                        "LOWER_CODE": "SFC",
                        "UPPER_VAL": 12000,
                        "UPPER_UOM": "FT",
                        "UPPER_CODE": "MSL",
                        "IDENT": "DEN",
                        "LOCAL_TYPE": "MODE C",
                    },
                },
            ],
        }
        fc = normalize_class_airspace_geojson(raw)
        self.assertEqual(len(fc["features"]), 2)
        # MODE C and statewide/regional CLASS_E5 blankets filtered out; overlying shelf sorted beneath surface
        self.assertEqual(fc["features"][0]["properties"]["name"], "DENVER CLASS B SHELF")
        self.assertEqual(fc["features"][0]["properties"]["class"], "B")
        self.assertFalse(fc["features"][0]["properties"]["is_surface"])
        self.assertEqual(fc["features"][1]["properties"]["name"], "DENVER CLASS B")
        self.assertEqual(fc["features"][1]["properties"]["class"], "B")
        self.assertTrue(fc["features"][1]["properties"]["is_surface"])

    def test_normalize_uasfm_geojson_extracts_laanc_properties(self):
        poly = {"type": "Polygon", "coordinates": [[[-104.7, 39.8], [-104.69, 39.8], [-104.69, 39.81], [-104.7, 39.81], [-104.7, 39.8]]]}
        raw = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "geometry": poly,
                    "properties": {
                        "CEILING": 200,
                        "UNIT": "Feet",
                        "APT1_ICAO": "KDEN",
                        "APT1_NAME": "Denver Intl",
                        "APT1_LAANC": 1,
                        "AIRSPACE_1": "B",
                    },
                }
            ],
        }
        fc = normalize_uasfm_geojson(raw)
        self.assertEqual(len(fc["features"]), 1)
        props = fc["features"][0]["properties"]
        self.assertEqual(props["ceiling_ft"], 200)
        self.assertEqual(props["airport_id"], "KDEN")
        self.assertEqual(props["airport_name"], "Denver Intl")
        self.assertTrue(props["laanc_enabled"])

    def test_class_e2_surface_vs_e4_extension_and_e5_transition(self):
        # 1. Class E5 transition shelves (700/1200 FT LOWER_CODE="SFC") + overlying Class B => Class G surface
        e5_and_b = [
            {
                "NAME": "STATE CLASS E5",
                "CLASS": "E",
                "LOWER_VAL": 1200,
                "LOWER_UOM": "FT",
                "LOWER_CODE": "SFC",
                "UPPER_VAL": -9998,
                "UPPER_UOM": None,
                "UPPER_CODE": None,
                "IDENT": None,
                "LOCAL_TYPE": "CLASS_E5",
            },
            {
                "NAME": "METRO CLASS E5",
                "CLASS": "E",
                "LOWER_VAL": 700,
                "LOWER_UOM": "FT",
                "LOWER_CODE": "SFC",
                "UPPER_VAL": -9998,
                "UPPER_UOM": None,
                "UPPER_CODE": None,
                "IDENT": None,
                "LOCAL_TYPE": "CLASS_E5",
            },
            {
                "NAME": "METRO CLASS B",
                "CLASS": "B",
                "LOWER_VAL": 1200,
                "LOWER_UOM": "FT",
                "LOWER_CODE": "MSL",
                "UPPER_VAL": 10000,
                "UPPER_UOM": "FT",
                "UPPER_CODE": "MSL",
                "IDENT": "DEN",
                "LOCAL_TYPE": "CLASS_B",
            },
        ]
        res_g = parse_airspace_payload(39.95, -104.75, [], e5_and_b)
        self.assertFalse(res_g["laanc_likely_required"])
        self.assertEqual(res_g["surface_controlled"], [])
        self.assertIn("Class G", res_g["surface_summary"])
        self.assertEqual(len(res_g["overlying_shelves"]), 3)
        self.assertEqual(res_g["overlying_shelves"][1]["lower"], "700 FT AGL")

        # 2. Class E4 surface extension to Class D does not trigger Part 107.41 LAANC
        e4_attrs = [
            {
                "NAME": "TEST CLASS E4",
                "CLASS": "E",
                "LOWER_VAL": 0,
                "LOWER_UOM": "FT",
                "LOWER_CODE": "SFC",
                "UPPER_VAL": -9998,
                "UPPER_UOM": None,
                "UPPER_CODE": None,
                "IDENT": "TST",
                "LOCAL_TYPE": "CLASS_E4",
            }
        ]
        res_e4 = parse_airspace_payload(39.95, -104.75, [], e4_attrs)
        self.assertFalse(res_e4["laanc_likely_required"])
        self.assertEqual(len(res_e4["special_notes"]), 1)
        self.assertEqual(res_e4["special_notes"][0]["lower"], "SFC")

        # 3. Class E2 airport surface area DOES trigger controlled surface airspace
        e2_attrs = [
            {
                "NAME": "TEST AIRPORT CLASS E2",
                "CLASS": "E",
                "LOWER_VAL": 0,
                "LOWER_UOM": "FT",
                "LOWER_CODE": "SFC",
                "UPPER_VAL": -9998,
                "UPPER_UOM": None,
                "UPPER_CODE": None,
                "IDENT": "TST",
                "LOCAL_TYPE": "CLASS_E2",
            }
        ]
        res_e2 = parse_airspace_payload(39.95, -104.75, [], e2_attrs)
        self.assertTrue(res_e2["laanc_likely_required"])
        self.assertEqual(len(res_e2["surface_controlled"]), 1)


if __name__ == "__main__":
    unittest.main()
