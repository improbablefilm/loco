"""Automated tests for Cloudflare Pages PWA build, CORS proxy, browser engine modules, and static pages."""

from __future__ import annotations

from functools import partial
import http.server
import json
from pathlib import Path
import re
import socketserver
import tempfile
import threading
import unittest
import urllib.request

from scripts.build import build, transform_index_html

ROOT = Path(__file__).resolve().parent.parent


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return


class PwaBuildAndEngineTests(unittest.TestCase):
    def test_cloudflare_cors_proxy_allowlist_and_headers(self):
        proxy_js = (ROOT / "functions" / "api" / "proxy.js").read_text(encoding="utf-8")
        for target in (
            "awc_metar",
            "awc_taf",
            "awc_stationinfo",
            "faa_tfr_wfs",
            "faa_tfr_list",
            "adsb_lol",
            "adsb_fi",
            "nominatim",
        ):
            self.assertIn(f'target === "{target}"', proxy_js)
        self.assertIn("LOCO-UAS-PWA", proxy_js)
        self.assertIn("Access-Control-Allow-Origin", proxy_js)
        self.assertIn('"https://runloco.org"', proxy_js)
        self.assertNotIn('"Access-Control-Allow-Origin": "*"', proxy_js)
        self.assertIn("ADSB_LOL_API_KEY", proxy_js)
        self.assertIn('"x-api-key"', proxy_js)
        self.assertIn("parseRetryAfterSec", proxy_js)
        self.assertIn("adsb_lol_cooldown", proxy_js)
        self.assertIn("ttl: 30", proxy_js)
        self.assertIn(".toFixed(2)", proxy_js)
        self.assertNotIn('"countrycodes"', proxy_js)
        self.assertNotIn("hostinger", proxy_js.lower())
        self.assertNotIn("88.223.84.117", proxy_js)

        wrangler_cfg = json.loads((ROOT / "wrangler.jsonc").read_text(encoding="utf-8"))
        self.assertEqual(wrangler_cfg["name"], "loco")
        self.assertEqual(wrangler_cfg["main"], "worker.js")
        self.assertEqual(wrangler_cfg["assets"]["directory"], "./dist")
        self.assertEqual(wrangler_cfg["assets"]["binding"], "ASSETS")

        worker_js = (ROOT / "worker.js").read_text(encoding="utf-8")
        self.assertIn("./functions/api/proxy.js", worker_js)
        self.assertIn('"/api/proxy"', worker_js)
        self.assertIn("onRequestGet({ request, env })", worker_js)
        self.assertIn("env.ASSETS.fetch", worker_js)

        traffic_js = (ROOT / "web" / "js" / "traffic_view.js").read_text(encoding="utf-8")
        self.assertIn("isStandalonePwaRuntime", traffic_js)
        self.assertIn('isStandalonePwaRuntime() ? "airplanes" : "adsb"', traffic_js)
        self.assertIn("ON DEMAND", traffic_js)
        self.assertIn("RADAR MODE", traffic_js)
        self.assertIn("hideSidebar", traffic_js)

        geo_js = (ROOT / "web" / "js" / "engine" / "geo_airspace.js").read_text(encoding="utf-8")
        self.assertIn("function isZeroFloor", geo_js)
        self.assertNotIn('|| lowerCode === "SFC"', geo_js)
        self.assertIn('"CLASS_E5"', geo_js)
        self.assertIn('"CLASS_E4"', geo_js)
        self.assertIn("ceiling_ft:", geo_js)
        self.assertIn("airport_id:", geo_js)
        self.assertIn("CLASS IN ('B','C','D') OR (CLASS='E' AND LOWER_VAL=0)", geo_js)
        self.assertIn("DoD_Mar_13", geo_js)
        self.assertIn("Part_Time_National_Security_UAS_Flight_Restrictions", geo_js)
        self.assertIn("Prohibited_Areas", geo_js)

        tfr_js = (ROOT / "web" / "js" / "tfr_view.js").read_text(encoding="utf-8")
        self.assertIn("NATIONAL DEFENSE AIRSPACE", tfr_js)

        pwa_backend_js = (ROOT / "web" / "js" / "engine" / "pwa_backend.js").read_text(encoding="utf-8")
        self.assertIn("airspace_v5:${lat.toFixed(4)}:${lon.toFixed(4)}", pwa_backend_js)

    def test_engine_modules_and_versioned_imports(self):
        expected_exports = {
            "coords.js": ("KNOWN_AIRPORTS", "haversineNm", "parseLocationInput", "computeSolarStatus"),
            "weather_parsers.js": ("parseRawMetar", "normalizeAwcMetar", "parseRawTaf", "normalizeAwcTaf"),
            "geo_airspace.js": ("analyzeTfrs", "parseAirspacePayload", "queryFaaAirspace", "fetchLiveTraffic"),
            "decision_engine.js": ("scoreWxPhenomena", "evaluatePart107"),
            "pwa_backend.js": ("fetchBrief", "parseManualWeather", "fetchLiveTraffic", "geocodeLocation", "archiveBriefHtml"),
        }
        engine_dir = ROOT / "web" / "js" / "engine"
        for filename, symbols in expected_exports.items():
            fpath = engine_dir / filename
            self.assertTrue(fpath.exists(), f"Missing engine module {filename}")
            text = fpath.read_text(encoding="utf-8")
            for sym in symbols:
                self.assertIn(sym, text, f"{filename} missing export {sym}")
            rel_imports = re.findall(r'from\s+"(\.\.?/[^"]+)"', text)
            for target in rel_imports:
                self.assertTrue(target.endswith(".js?v=91"), f"{filename} invalid relative import: {target}")

    def test_static_about_and_privacy_pages(self):
        for rel in ("web/pages/privacy.html", "web/pages/about.html"):
            p = ROOT / rel
            self.assertTrue(p.exists(), f"Missing {rel}")
            html = p.read_text(encoding="utf-8")
            self.assertIn('/css/styles.css?v=91', html)
            self.assertIn("runloco.org", html.lower())
            self.assertIn("shot@improbablefilm.com", html.lower())
            self.assertNotIn("fonts.googleapis.com", html)

    def test_transform_index_html_strips_local_only_and_injects_pwa_meta(self):
        sample = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
        sample_with_local = sample.replace(
            "<body>",
            '<body>\n  <div id="local-banner" data-local-only>Local Only Notice</div>',
            1,
        )
        out = transform_index_html(sample_with_local)
        self.assertIn('<meta name="loco-scope" content="nationwide">', out)
        self.assertIn('<meta name="loco-runtime" content="pwa">', out)
        self.assertIn('/js/pwa_bundle_config.js?v=91', out)
        self.assertNotIn("local-banner", out)

    def test_build_script_outputs_and_ephemeral_http_smoke(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            dist_dir = Path(tmpdir) / "dist"
            out_dir = build(dist_dir=dist_dir)
            self.assertEqual(out_dir, dist_dir)

            index_html = (dist_dir / "index.html").read_text(encoding="utf-8")
            self.assertIn('<meta name="loco-scope" content="nationwide">', index_html)
            self.assertIn('<meta name="loco-runtime" content="pwa">', index_html)
            self.assertIn('/js/pwa_bundle_config.js?v=91', index_html)
            self.assertIn('/js/sw_register.js?v=91', index_html)

            headers_txt = (dist_dir / "_headers").read_text(encoding="utf-8")
            self.assertIn("/\n  Cache-Control: no-cache, no-store, must-revalidate", headers_txt)
            self.assertIn("'wasm-unsafe-eval'", headers_txt)
            self.assertIn("application/wasm", headers_txt)
            self.assertIn("mesonet.agron.iastate.edu", headers_txt)
            self.assertIn("experience.arcgis.com", headers_txt)
            self.assertIn("globe.airplanes.live", headers_txt)
            self.assertNotIn("fonts.googleapis.com", headers_txt)

            manifest_data = json.loads((dist_dir / "js" / "asset_manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest_data["cache_name"], "uas-part107-v91")
            self.assertIn("/js/pwa_bundle_config.js", manifest_data["assets"])
            self.assertIn("/robots.txt", manifest_data["assets"])
            self.assertIn("/favicon.ico", manifest_data["assets"])

            bundle_txt = (dist_dir / "js" / "pwa_bundle_config.js").read_text(encoding="utf-8")
            schema_match = re.search(r"window\.LOCO_SCHEMA_SQL\s*=\s*(.+?);\n", bundle_txt)
            cfg_match = re.search(r"window\.LOCO_CONFIG\s*=\s*(.+?);\n", bundle_txt)
            self.assertIsNotNone(schema_match)
            self.assertIsNotNone(cfg_match)
            schema_sql = json.loads(schema_match.group(1))
            loco_cfg = json.loads(cfg_match.group(1))
            self.assertIn("CREATE TABLE", schema_sql)
            self.assertIn("aircraft_profiles", loco_cfg)
            self.assertIn("laanc_providers", loco_cfg)
            self.assertIn("insurance_providers", loco_cfg)

            handler = partial(_QuietHandler, directory=str(dist_dir))
            with socketserver.TCPServer(("127.0.0.1", 0), handler) as httpd:
                port = httpd.server_address[1]
                thread = threading.Thread(target=httpd.serve_forever, daemon=True)
                thread.start()
                try:
                    for url_path in (
                        "/",
                        "/robots.txt",
                        "/favicon.ico",
                        "/pages/privacy.html",
                        "/pages/about.html",
                        "/js/pwa_bundle_config.js",
                        "/js/engine/pwa_backend.js",
                        "/vendor/sql-wasm.wasm",
                        "/fonts/montserrat-latin.woff2",
                    ):
                        with urllib.request.urlopen(f"http://127.0.0.1:{port}{url_path}", timeout=5) as resp:
                            self.assertEqual(resp.status, 200, f"Expected 200 for {url_path}")
                            body = resp.read()
                            self.assertGreater(len(body), 0, f"Empty response for {url_path}")
                            if url_path == "/robots.txt":
                                self.assertIn(b"Disallow: /api/", body)
                finally:
                    httpd.shutdown()

    def test_repository_is_strictly_nationwide_zero_regional_lock(self):
        # Construct tokens without literal regional strings so this test remains clean
        forbidden_tokens = (
            "flor" + "ida",
            "tam" + "pa",
            "kv" + "df",
            "kt" + "pa",
            "casper" + ".aero",
            "pan" + "handle",
            "fl_" + "bbox",
            "fl_" + "facilities",
            "is_flor" + "ida",
            "flor" + "ida_tfr",
            "28." + "0139",
            "-82." + "3453",
            "27." + "9755",
            "-82." + "5332",
            "dis" + "ney",
            "cape " + "canaveral",
        )
        scan_dirs = [
            ROOT / "README.md",
            ROOT / "server.py",
            ROOT / "cli_dispatch.py",
            ROOT / "docs",
            ROOT / "core",
            ROOT / "web",
            ROOT / "functions",
            ROOT / "scripts",
            ROOT / "config",
            ROOT / "db",
            ROOT / "tests",
        ]
        skip_suffixes = (".pyc", ".png", ".ico", ".woff2", ".wasm")
        hits = []
        for entry in scan_dirs:
            files = [entry] if entry.is_file() else [p for p in entry.rglob("*") if p.is_file()]
            for f in files:
                if f.suffix.lower() in skip_suffixes or "__pycache__" in f.parts:
                    continue
                low = f.read_text(encoding="utf-8", errors="ignore").lower()
                for tok in forbidden_tokens:
                    if tok in low:
                        hits.append(f"{f.relative_to(ROOT)}:{tok}")
        self.assertEqual(hits, [], f"Regional references found: {hits}")


if __name__ == "__main__":
    unittest.main()
