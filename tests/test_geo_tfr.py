import unittest

from core.geo_tfr import analyze_tfrs, distance_to_geometry_nm, point_in_geometry


class TestGeoTfr(unittest.TestCase):
    def setUp(self):
        # 0.1 deg box around Denver (~39.75..39.85, -104.85..-104.75) with an inner hole
        self.poly_with_hole = {
            "type": "Polygon",
            "coordinates": [
                [
                    [-104.85, 39.75],
                    [-104.75, 39.75],
                    [-104.75, 39.85],
                    [-104.85, 39.85],
                    [-104.85, 39.75],
                ],
                [
                    [-104.81, 39.79],
                    [-104.79, 39.79],
                    [-104.79, 39.81],
                    [-104.81, 39.81],
                    [-104.81, 39.79],
                ],
            ],
        }

    def test_point_in_polygon_and_hole(self):
        self.assertTrue(point_in_geometry(-104.83, 39.77, self.poly_with_hole))
        self.assertFalse(point_in_geometry(-104.80, 39.80, self.poly_with_hole))  # inside hole
        self.assertFalse(point_in_geometry(-104.99, 39.74, self.poly_with_hole))  # downtown Denver outside box

    def test_distance_and_analyze_tfrs(self):
        self.assertEqual(distance_to_geometry_nm(39.77, -104.83, self.poly_with_hole), 0.0)
        d_edge = distance_to_geometry_nm(39.88, -104.80, self.poly_with_hole)
        self.assertIsNotNone(d_edge)
        self.assertTrue(1.0 <= d_edge <= 3.0)

        wfs = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "id": "V_TFR_LOC.4/3634",
                    "geometry": self.poly_with_hole,
                    "properties": {
                        "NOTAM_KEY": "4/3634-1-FDC-F",
                        "STATE": "CO",
                        "CNS_LOCATION_ID": "ZDV",
                        "TITLE": "Denver Security Permanent TFR, CO",
                        "LEGAL": "SECURITY",
                    },
                }
            ],
        }
        tfr_list = [
            {
                "notam_id": "6/0518",
                "type": "SPACE OPERATIONS",
                "facility": "ZLA",
                "state": "CA",
                "description": "Pacific Space Launch Complex, CA, Dec 4, 2026",
            }
        ]
        # Inside Denver TFR
        res_inside = analyze_tfrs(39.77, -104.83, wfs, tfr_list)
        self.assertTrue(res_inside["inside_active_tfr"])
        self.assertEqual(len(res_inside["ops_area_tfrs"]), 1)
        self.assertEqual(res_inside["total_national_tfrs"], 2)

        # Colorado Springs (~55 NM south)
        res_cos = analyze_tfrs(38.8339, -104.8214, wfs, tfr_list)
        self.assertFalse(res_cos["inside_active_tfr"])
        self.assertFalse(res_cos["within_5nm_buffer"])
        self.assertEqual(len(res_cos["ops_area_tfrs"]), 0)
        self.assertEqual(len(res_cos["regional_tfrs"]), 1)

    def test_empty_feeds_safe(self):
        res = analyze_tfrs(39.8561, -104.6737, None, None)
        self.assertEqual(res["total_national_tfrs"], 0)
        self.assertFalse(res["inside_active_tfr"])

    def test_tfr_classification_and_far_region_exclusion(self):
        from core.geo_tfr import classify_tfr_category

        self.assertEqual(classify_tfr_category("SECURITY", "14 CFR 99.7 Security TFR"), "SECURITY")
        self.assertEqual(classify_tfr_category("SECURITY", "14 CFR 99.7 Stadium Sporting Event"), "STADIUM")
        self.assertEqual(classify_tfr_category("SECURITY", "Theme Park Permanent TFR"), "PERMANENT")
        self.assertEqual(classify_tfr_category("SPACE", "Rocket Launch Corridor"), "SPACE_OPS")

        wfs = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "id": "V_TFR_LOC.9/1111",
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [[[-111.7, 35.1], [-111.6, 35.1], [-111.6, 35.2], [-111.7, 35.2], [-111.7, 35.1]]],
                    },
                    "properties": {
                        "NOTAM_KEY": "9/1111-1-FDC-F",
                        "STATE": "AZ",
                        "CNS_LOCATION_ID": "ZAB",
                        "TITLE": "FLAGSTAFF FLIGHT TEST, AZ",
                        "LEGAL": "HAZARDS",
                    },
                }
            ],
        }
        # Flagstaff AZ is >150 NM from Denver so excluded from regional map overlay but present in national list
        res = analyze_tfrs(39.8561, -104.6737, wfs, [])
        self.assertEqual(len(res["regional_tfrs"]), 0)
        self.assertEqual(res["total_national_tfrs"], 1)
        self.assertEqual(len(res["map_features"]["features"]), 0)

    def test_nationwide_scope_includes_regional_and_national_tfrs(self):
        wfs = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "id": "V_TFR_LOC.7/2020",
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [[[-105.0, 39.7], [-104.9, 39.7], [-104.9, 39.8], [-105.0, 39.8], [-105.0, 39.7]]],
                    },
                    "properties": {
                        "NOTAM_KEY": "7/2020-1-FDC-F",
                        "STATE": "CO",
                        "CNS_LOCATION_ID": "ZDV",
                        "TITLE": "Denver Sports Complex TFR, CO",
                        "LEGAL": "SECURITY",
                    },
                },
                {
                    "type": "Feature",
                    "id": "V_TFR_LOC.7/3030",
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [[[-122.4, 47.5], [-122.3, 47.5], [-122.3, 47.6], [-122.4, 47.6], [-122.4, 47.5]]],
                    },
                    "properties": {
                        "NOTAM_KEY": "7/3030-1-FDC-F",
                        "STATE": "WA",
                        "CNS_LOCATION_ID": "ZSE",
                        "TITLE": "Seattle Harbor TFR, WA",
                        "LEGAL": "HAZARDS",
                    },
                },
            ],
        }
        tfr_list = [
            {
                "notam_id": "7/4040",
                "type": "VIP",
                "facility": "ZLA",
                "state": "CA",
                "description": "Los Angeles, CA VIP Movement",
            }
        ]
        # Query from KDEN (~15 NM from Denver polygon, >800 NM from Seattle) in nationwide scope
        res = analyze_tfrs(39.8561, -104.6737, wfs, tfr_list, scope="nationwide")
        self.assertEqual(res["scope"], "nationwide")
        self.assertEqual(res["total_national_tfrs"], 3)
        self.assertEqual(len(res["regional_tfrs"]), 1)
        self.assertEqual(res["regional_tfrs"][0]["notam_id"], "7/2020")
        self.assertEqual(len(res["national_tfrs"]), 3)
        # Non-FL polygon within 150 NM should render on Tactical Map in nationwide mode
        self.assertEqual(len(res["map_features"]["features"]), 1)
        self.assertEqual(res["map_features"]["features"][0]["properties"]["state"], "CO")


if __name__ == "__main__":
    unittest.main()
