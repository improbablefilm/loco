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

    def test_nsufr_fdc_crosslink_part_time_and_prohibited_area(self):
        # 1. Permanent CBP border NSUFR (20261016-DHS-ZHU-3) cross-linked to FDC 6/1207
        border_poly = {
            "type": "Polygon",
            "coordinates": [[[-97.6, 25.85], [-97.4, 25.85], [-97.4, 25.95], [-97.6, 25.95], [-97.6, 25.85]]],
        }
        tfr_list = [
            {
                "notam_id": "6/1207",
                "type": "SECURITY",
                "facility": "ZHU",
                "state": "TX",
                "description": "U.S MEXICO BORDER, TX, Friday, December 4, 2026 through Saturday, November 13, 2027 UTC",
            }
        ]
        nsufr_inside = {
            "point_hits": [
                {
                    "_source": "nsufr",
                    "attributes": {
                        "OBJECTID": 2290,
                        "Proponent": "DHS",
                        "Branch": "CBP",
                        "Base": "ZHU",
                        "Facility": "3",
                        "State": "TX",
                        "FAA_ID": "20261016-DHS-ZHU-3",
                        "POC": "SWBDRONEZONEWAIVERS@CBP.DHS.GOV CBP AT 951-570-4185",
                        "Floor": "Surface",
                        "Ceiling": "400' AGL",
                    },
                }
            ],
            "bbox_features": [
                {
                    "_source": "nsufr",
                    "type": "Feature",
                    "geometry": border_poly,
                    "properties": {
                        "OBJECTID": 2290,
                        "Proponent": "DHS",
                        "Branch": "CBP",
                        "Base": "ZHU",
                        "Facility": "3",
                        "State": "TX",
                        "FAA_ID": "20261016-DHS-ZHU-3",
                        "POC": "SWBDRONEZONEWAIVERS@CBP.DHS.GOV CBP AT 951-570-4185",
                        "Floor": "Surface",
                        "Ceiling": "400' AGL",
                    },
                }
            ],
        }
        res_in = analyze_tfrs(25.9017, -97.4975, None, tfr_list, nsufr_data=nsufr_inside)
        self.assertTrue(res_in["inside_nsufr"])
        self.assertTrue(res_in["inside_active_tfr"])
        hit = res_in["active_nsufr_hits"][0]
        self.assertEqual(hit["notam_id"], "20261016-DHS-ZHU-3")
        self.assertEqual(hit["related_notam"], "6/1207")
        self.assertIn("SWBDRONEZONEWAIVERS@CBP.DHS.GOV", hit["poc"])
        self.assertEqual(len(res_in["map_features"]["features"]), 1)
        self.assertTrue(res_in["map_features"]["features"][0]["properties"]["is_nsufr"])

        # 2. Nearby border proximity (~2 NM north) => within_5nm_buffer True, inside_nsufr False
        nsufr_near = {"point_hits": [], "bbox_features": nsufr_inside["bbox_features"]}
        res_near = analyze_tfrs(25.985, -97.4975, None, tfr_list, nsufr_data=nsufr_near)
        self.assertFalse(res_near["inside_nsufr"])
        self.assertTrue(res_near["within_5nm_buffer"])

        # 3. Part-Time NSUFR: expired skipped, active triggers inside_nsufr
        now_ms = 1800000000000
        pt_data = {
            "point_hits": [
                {
                    "_source": "part_time_nsufr",
                    "attributes": {
                        "OBJECTID": 1,
                        "FAA_ID": "PT-EXPIRED",
                        "Proponent": "DOD",
                        "Branch": "USA",
                        "Floor": "Surface",
                        "Ceiling": "400' AGL",
                        "ALERTTIME": now_ms - 50000,
                        "ACTIVETIME": now_ms - 40000,
                        "ENDTIME": now_ms - 1000,
                    },
                },
                {
                    "_source": "part_time_nsufr",
                    "attributes": {
                        "OBJECTID": 2,
                        "FAA_ID": "PT-ACTIVE",
                        "Proponent": "DOD",
                        "Branch": "USA",
                        "Floor": "Surface",
                        "Ceiling": "400' AGL",
                        "ALERTTIME": now_ms - 50000,
                        "ACTIVETIME": now_ms - 1000,
                        "ENDTIME": now_ms + 60000,
                    },
                },
            ],
            "bbox_features": [],
        }
        res_pt = analyze_tfrs(38.0, -122.0, None, [], nsufr_data=pt_data, now_ms=now_ms)
        self.assertTrue(res_pt["inside_nsufr"])
        self.assertEqual([h["notam_id"] for h in res_pt["active_nsufr_hits"]], ["PT-ACTIVE"])

        # 4. Prohibited Area (e.g., P-56) => category PROHIBITED, inside_nsufr True
        proh_data = {
            "point_hits": [
                {
                    "_source": "prohibited",
                    "attributes": {
                        "OBJECTID": 9,
                        "NAME": "P-56",
                        "TYPE_CODE": "P",
                        "CITY": "WASHINGTON",
                        "STATE": "DC",
                        "UPPER_VAL": "18000",
                        "UPPER_UOM": "FT",
                        "UPPER_CODE": "MSL",
                    },
                }
            ],
            "bbox_features": [],
        }
        res_p = analyze_tfrs(38.8977, -77.0365, None, [], nsufr_data=proh_data)
        self.assertTrue(res_p["inside_nsufr"])
        self.assertEqual(res_p["active_nsufr_hits"][0]["category"], "PROHIBITED")


if __name__ == "__main__":
    unittest.main()
