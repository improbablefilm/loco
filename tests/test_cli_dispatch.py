import csv
import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from cli_dispatch import dispatch_request
from core import db


class TestCliDispatchAndWal(unittest.TestCase):
    def test_dispatch_health_aircraft_missions_and_csv(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            prev_db = os.environ.get("UAS_DB_PATH")
            prev_briefs = os.environ.get("UAS_BRIEFS_DIR")
            db_path = Path(tmpdir) / "cli_ops.db"
            os.environ["UAS_DB_PATH"] = str(db_path)
            os.environ["UAS_BRIEFS_DIR"] = str(Path(tmpdir) / "briefs")
            try:
                health = dispatch_request("GET", "/api/health")
                self.assertEqual(health["status"], 200)
                self.assertIn("L.O.C.O.", health["body_text"])

                ac = dispatch_request("GET", "/api/aircraft")
                self.assertEqual(ac["status"], 200)
                ac_list = json.loads(ac["body_text"])["aircraft"]
                neo = next((a for a in ac_list if a["name"] == "DJI Neo"), None)
                self.assertIsNotNone(neo)
                self.assertTrue(neo["cat1_eligible"])

                created = dispatch_request(
                    "POST",
                    "/api/missions",
                    body={
                        "rpic": "Test Pilot",
                        "site_label": "KDEN — Denver International Airport",
                        "lat": 39.8561,
                        "lon": -104.6737,
                        "aircraft_name": "DJI Neo",
                        "cat1_oop": True,
                        "verdict": "GO",
                        "effective_max_alt_ft": 400,
                        "notes": "CLI dispatch sortie",
                    },
                )
                self.assertEqual(created["status"], 201)
                mid = json.loads(created["body_text"])["mission"]["id"]

                csv_res = dispatch_request("GET", "/api/missions/export.csv")
                self.assertEqual(csv_res["status"], 200)
                self.assertEqual(csv_res["filename"], "uas_mission_log.csv")
                rows = list(csv.DictReader(io.StringIO(csv_res["body_text"])))
                self.assertEqual(len(rows), 1)
                self.assertEqual(rows[0]["cat1_oop"], "True")

                arch = dispatch_request(
                    "POST",
                    "/api/briefs/archive",
                    body={"html": "<div class='print-doc'>Archived</div>", "lat": 39.8561, "lon": -104.6737},
                )
                self.assertEqual(arch["status"], 201)
                arch_name = json.loads(arch["body_text"])["filename"]

                fetched_arch = dispatch_request("GET", f"/api/briefs/archive/{arch_name}")
                self.assertEqual(fetched_arch["status"], 200)
                self.assertEqual(fetched_arch["content_type"], "text/html; charset=utf-8")
                self.assertIn("L.O.C.O.", fetched_arch["body_text"])

                deleted = dispatch_request("DELETE", f"/api/missions/{mid}")
                self.assertEqual(deleted["status"], 200)
                self.assertTrue(json.loads(deleted["body_text"])["deleted"])
            finally:
                if prev_db is None:
                    os.environ.pop("UAS_DB_PATH", None)
                else:
                    os.environ["UAS_DB_PATH"] = prev_db
                if prev_briefs is None:
                    os.environ.pop("UAS_BRIEFS_DIR", None)
                else:
                    os.environ["UAS_BRIEFS_DIR"] = prev_briefs

    def test_subprocess_cli_dispatch_and_parse_manual(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            env = dict(os.environ)
            env["UAS_DB_PATH"] = str(Path(tmpdir) / "subproc.db")
            repo_root = str(Path(__file__).resolve().parent.parent)
            req_payload = json.dumps(
                {
                    "method": "POST",
                    "path": "/api/parse-manual",
                    "query": {},
                    "body": {
                        "raw_metar": "METAR KDEN 022035Z AUTO 07006KT 10SM CLR 18/02 A3011",
                        "lat": 39.8561,
                        "lon": -104.6737,
                    },
                }
            )
            proc = subprocess.run(
                [sys.executable, str(Path(repo_root) / "cli_dispatch.py")],
                input=req_payload,
                text=True,
                capture_output=True,
                cwd=repo_root,
                env=env,
                timeout=15,
            )
            self.assertEqual(proc.returncode, 0, msg=proc.stderr)
            res = json.loads(proc.stdout)
            self.assertEqual(res["status"], 200)
            body = json.loads(res["body_text"])
            self.assertEqual(body["metar"]["visib_sm"], 10.0)
            self.assertIn(body["decision"]["verdict"], ("GO", "CAUTION", "NO-GO"))

    def test_sqlite_wal_mode_and_404_handling(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / "wal_check.db"
            db.init_db(db_path)
            with sqlite3.connect(str(db_path)) as conn:
                mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
                self.assertEqual(str(mode).lower(), "wal")

        missing = dispatch_request("GET", "/api/does-not-exist")
        self.assertEqual(missing["status"], 404)


if __name__ == "__main__":
    unittest.main()
