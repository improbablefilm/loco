"""Local ThreadingHTTPServer and REST API for UAS Live Ops Control Online (L.O.C.O.)."""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import sys
import urllib.parse
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from core import db
from core.collectors import run_all_collectors
from core.coords import DEFAULT_LOCATION, format_coords, is_outside_faa_jurisdiction, parse_location_input
from core.decision_engine import evaluate_part107
from core.geocode import geocode_query
from core.metar_parser import parse_raw_metar
from core.solar import compute_solar_status
from core.taf_parser import parse_raw_taf
from core.traffic import fetch_live_traffic

WEB_DIR = Path(__file__).resolve().parent / "web"
DEFAULT_BRIEFS_DIR = Path(__file__).resolve().parent / "output" / "briefs"
MAX_JSON_BODY_BYTES = 65_536
MAX_ARCHIVE_BODY_BYTES = 2_000_000


def get_briefs_dir() -> Path:
    env_dir = os.environ.get("UAS_BRIEFS_DIR")
    return Path(env_dir) if env_dir else DEFAULT_BRIEFS_DIR


mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("image/png", ".png")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("text/plain; charset=utf-8", ".sql")


def build_brief_response(
    query: str | None = None,
    aircraft_id: int | None = None,
    force_refresh: bool = False,
    overrides: dict[str, Any] | None = None,
    record_history: bool = True,
) -> dict[str, Any]:
    loc = parse_location_input(query)
    lat = loc["lat"]
    lon = loc["lon"]
    preferred_icao = loc.get("icao")
    aircraft = db.get_aircraft(aircraft_id)

    collected = run_all_collectors(
        lat,
        lon,
        preferred_icao=preferred_icao,
        force_refresh=force_refresh,
    )
    res = collected["results"]
    metar_bundle = res.get("metar") or {}
    taf_bundle = res.get("taf") or {}
    nws = res.get("nws")
    aloft = res.get("aloft")
    tfr_raw = res.get("tfr")
    airspace_raw = res.get("airspace")
    outside_faa = is_outside_faa_jurisdiction(
        lat, lon, nws=nws, airspace=airspace_raw, tfr_summary=tfr_raw
    )
    airspace = dict(airspace_raw) if isinstance(airspace_raw, dict) else {"status": "degraded"}
    airspace["outside_faa_jurisdiction"] = outside_faa
    if outside_faa:
        airspace["surface_summary"] = "Outside US FAA Jurisdiction — Check Local CAA / NOTAMs"
    tfr = dict(tfr_raw) if isinstance(tfr_raw, dict) else {"feed_status": "error"}
    tfr["outside_faa_jurisdiction"] = outside_faa
    tz_name = nws.get("time_zone") if isinstance(nws, dict) else None
    solar = compute_solar_status(lat, lon, tz_name=tz_name)

    primary_metar = metar_bundle.get("primary")
    taf_obj = taf_bundle.get("taf")
    decision = evaluate_part107(
        primary_metar,
        taf_obj,
        nws,
        tfr,
        airspace,
        solar,
        aircraft,
        overrides=overrides,
        winds_aloft=aloft,
    )

    if record_history:
        p_icao = primary_metar["icao"] if primary_metar else preferred_icao
        db.record_query(query or DEFAULT_LOCATION["icao"], lat, lon, loc["label"], p_icao)

    return {
        "location": {
            **loc,
            "formatted": format_coords(lat, lon),
        },
        "jurisdiction": {
            "faa_covered": not outside_faa,
            "outside_faa": outside_faa,
            "authority": "NON-US / LOCAL CAA" if outside_faa else "FAA (14 CFR PART 107)",
        },
        "aircraft": aircraft,
        "generated_at": collected["generated_at"],
        "agent_status": collected["agent_status"],
        "decision": decision,
        "metar": metar_bundle,
        "taf": taf_bundle,
        "nws": nws,
        "winds_aloft": aloft,
        "tfr": tfr,
        "airspace": airspace,
        "solar": solar,
    }


def render_archive_document(html_body: str) -> str:
    """Wrap printable brief HTML fragment in a standalone Ilford-styled HTML archive."""
    return (
        "<!DOCTYPE html><html lang='en' translate='no' class='notranslate'><head><meta charset='UTF-8'>"
        "<meta http-equiv='Content-Language' content='en'><meta name='google' content='notranslate'>"
        "<title>UAS Live Ops Control Online (L.O.C.O.) — Sortie Brief Archive</title>"
        "<style>body{font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:8.5in;margin:28px auto;padding:0 28px;color:#000;line-height:1.5}"
        ".print-header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #000;padding-bottom:12px;margin-bottom:14px}"
        ".print-eyebrow{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.16em;color:#c00}"
        ".print-title{font-size:20px;font-weight:800;text-transform:uppercase;margin:2px 0}"
        ".print-subtitle{font-size:12px;color:#333}"
        ".print-verdict{font-weight:800;padding:6px 14px;border-radius:0;color:#fff;background:#000;text-transform:uppercase;letter-spacing:.08em}"
        ".print-verdict.go{background:#15803d}.print-verdict.caution{background:#a16207}.print-verdict.danger{background:#b91c1c}"
        ".print-meta{display:flex;flex-wrap:wrap;gap:14px;font-size:12px;margin-bottom:12px;color:#333}"
        ".print-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:14px 0}"
        ".print-kpi{border:1px solid #dedede;border-top:3px solid #000;padding:8px;border-radius:0;background:#f7f7f5}"
        ".print-kpi.go{border-top-color:#15803d}.print-kpi.caution{border-top-color:#a16207}.print-kpi.danger{border-top-color:#b91c1c}"
        ".pk-lbl{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:#777}.pk-val{font-family:monospace;font-size:15px;font-weight:700;margin:2px 0}.pk-sub{font-size:11px;color:#333}"
        "h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;margin:16px 0 6px;border-left:3px solid #c00;padding-left:8px}"
        "table{width:100%;border-collapse:collapse;font-size:12px;margin:8px 0}th,td{border-bottom:1px solid #dedede;padding:5px 6px;text-align:left}"
        "th{background:#f7f7f5;font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:#777}"
        ".mono{font-family:monospace}.print-raw{background:#f7f7f5;border:1px solid #dedede;padding:6px 8px;font-size:11.5px;border-radius:0}"
        ".print-footer{margin-top:16px;padding-top:10px;border-top:1px solid #000;font-size:11px;color:#333}</style>"
        f"</head><body>{html_body}</body></html>"
    )


def _json_resp(status: int, payload: Any) -> dict[str, Any]:
    return {
        "status": int(status),
        "content_type": "application/json; charset=utf-8",
        "filename": None,
        "body_text": json.dumps(payload),
    }


def _attachment_resp(content: str, content_type: str, filename: str) -> dict[str, Any]:
    return {
        "status": int(HTTPStatus.OK),
        "content_type": content_type,
        "filename": filename,
        "body_text": content,
    }


def dispatch_api_request(
    method: str,
    path: str,
    qs: dict[str, list[str]] | None = None,
    body: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Unified stateless API dispatcher shared by ThreadingHTTPServer and cli_dispatch.py."""
    m = (method or "GET").upper()
    q = qs or {}
    payload_in = body or {}

    if m == "GET":
        if path == "/api/health":
            db.init_db()
            return _json_resp(
                HTTPStatus.OK,
                {"status": "ok", "service": "UAS Live Ops Control Online (L.O.C.O.)"},
            )

        if path == "/api/brief":
            query = (q.get("query") or [None])[0]
            ac_raw = (q.get("aircraft_id") or [None])[0]
            ac_id = int(ac_raw) if ac_raw and ac_raw.isdigit() else None
            refresh = (q.get("refresh") or ["0"])[0] in ("1", "true", "yes")
            try:
                return _json_resp(
                    HTTPStatus.OK,
                    build_brief_response(query=query, aircraft_id=ac_id, force_refresh=refresh),
                )
            except ValueError as exc:
                return _json_resp(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            except Exception as exc:
                return _json_resp(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

        if path == "/api/sites":
            return _json_resp(HTTPStatus.OK, {"sites": db.list_sites()})

        if path == "/api/aircraft":
            return _json_resp(HTTPStatus.OK, {"aircraft": db.list_aircraft()})

        if path == "/api/recent":
            return _json_resp(HTTPStatus.OK, {"recent": db.list_recent_queries()})

        if path == "/api/geocode":
            search_q = (q.get("q") or q.get("query") or [""])[0]
            try:
                return _json_resp(HTTPStatus.OK, geocode_query(search_q))
            except ValueError as exc:
                return _json_resp(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            except Exception as exc:
                return _json_resp(HTTPStatus.BAD_GATEWAY, {"error": f"Location search unavailable: {exc}"})

        if path == "/api/traffic":
            try:
                lat_s = (q.get("lat") or [None])[0]
                lon_s = (q.get("lon") or [None])[0]
                rad_s = (q.get("radius_nm") or ["15"])[0]
                lat = float(lat_s) if lat_s is not None else DEFAULT_LOCATION["lat"]
                lon = float(lon_s) if lon_s is not None else DEFAULT_LOCATION["lon"]
                radius_nm = max(3.0, min(50.0, float(rad_s)))
                if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                    raise ValueError("Coordinates out of range")
                return _json_resp(HTTPStatus.OK, fetch_live_traffic(lat, lon, radius_nm=radius_nm))
            except ValueError as exc:
                return _json_resp(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            except Exception as exc:
                return _json_resp(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

        if path == "/api/missions/export.csv":
            return _attachment_resp(
                db.export_mission_logs_csv(),
                "text/csv; charset=utf-8",
                "uas_mission_log.csv",
            )

        if path == "/api/missions/export.json":
            rows = db.list_mission_logs(limit=10000, include_snapshot=True)
            return _attachment_resp(
                json.dumps({"exported_at": db._utc_now_iso(), "missions": rows}, indent=2),
                "application/json; charset=utf-8",
                "uas_mission_log.json",
            )

        if path == "/api/missions":
            search_q = (q.get("q") or [None])[0]
            verdict = (q.get("verdict") or [None])[0]
            return _json_resp(
                HTTPStatus.OK,
                {"missions": db.list_mission_logs(search=search_q, verdict=verdict)},
            )

        m_mission = re.match(r"^/api/missions/(\d+)$", path)
        if m_mission:
            item = db.get_mission_log(int(m_mission.group(1)))
            if item is None:
                return _json_resp(HTTPStatus.NOT_FOUND, {"error": "Mission log entry not found"})
            return _json_resp(HTTPStatus.OK, {"mission": item})

        if path == "/api/briefs/archive":
            bdir = get_briefs_dir()
            files = []
            if bdir.is_dir():
                for p in sorted(bdir.glob("*.html"), reverse=True)[:50]:
                    files.append({"filename": p.name, "size_bytes": p.stat().st_size, "url": f"/api/briefs/archive/{p.name}"})
            return _json_resp(HTTPStatus.OK, {"briefs": files})

        m_brief_file = re.match(r"^/api/briefs/archive/([A-Za-z0-9._-]+\.html)$", path)
        if m_brief_file:
            bdir = get_briefs_dir().resolve()
            target = (bdir / m_brief_file.group(1)).resolve()
            if not str(target).startswith(str(bdir)) or not target.is_file():
                return _json_resp(HTTPStatus.NOT_FOUND, {"error": "Archived brief not found"})
            return {
                "status": int(HTTPStatus.OK),
                "content_type": "text/html; charset=utf-8",
                "filename": None,
                "body_text": target.read_text(encoding="utf-8"),
            }

        return _json_resp(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})

    if m == "POST":
        if path == "/api/brief":
            try:
                ac_raw = payload_in.get("aircraft_id")
                ac_id = int(ac_raw) if ac_raw is not None else None
                res_payload = build_brief_response(
                    query=payload_in.get("query"),
                    aircraft_id=ac_id,
                    force_refresh=bool(payload_in.get("refresh", False)),
                    overrides=payload_in.get("overrides") or {},
                    record_history=bool(payload_in.get("record_history", True)),
                )
                return _json_resp(HTTPStatus.OK, res_payload)
            except ValueError as exc:
                return _json_resp(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            except Exception as exc:
                return _json_resp(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

        if path == "/api/parse-manual":
            raw_metar = (payload_in.get("raw_metar") or "").strip()
            raw_taf = (payload_in.get("raw_taf") or "").strip()
            if not raw_metar and not raw_taf:
                return _json_resp(HTTPStatus.BAD_REQUEST, {"error": "Provide a raw METAR or raw TAF string."})
            try:
                metar = parse_raw_metar(raw_metar) if raw_metar else None
                taf = parse_raw_taf(raw_taf) if raw_taf else None
                ac_raw = payload_in.get("aircraft_id")
                aircraft = db.get_aircraft(int(ac_raw) if ac_raw is not None else None)
                lat = float(payload_in.get("lat", DEFAULT_LOCATION["lat"]))
                lon = float(payload_in.get("lon", DEFAULT_LOCATION["lon"]))
                solar = compute_solar_status(lat, lon)
                decision = evaluate_part107(
                    metar,
                    taf,
                    payload_in.get("nws"),
                    payload_in.get("tfr"),
                    payload_in.get("airspace"),
                    solar,
                    aircraft,
                    overrides=payload_in.get("overrides") or {},
                )
                return _json_resp(
                    HTTPStatus.OK,
                    {
                        "metar": metar,
                        "taf": taf,
                        "decision": decision,
                        "aircraft": aircraft,
                        "solar": solar,
                    },
                )
            except ValueError as exc:
                return _json_resp(HTTPStatus.BAD_REQUEST, {"error": str(exc)})

        if path == "/api/sites":
            try:
                site = db.add_site(
                    name=payload_in.get("name", ""),
                    lat=float(payload_in["lat"]),
                    lon=float(payload_in["lon"]),
                    default_icao=payload_in.get("default_icao"),
                    notes=payload_in.get("notes", ""),
                )
                return _json_resp(HTTPStatus.CREATED, {"site": site, "sites": db.list_sites()})
            except Exception as exc:
                return _json_resp(HTTPStatus.BAD_REQUEST, {"error": str(exc)})

        if path == "/api/aircraft":
            try:
                ac = db.upsert_aircraft(
                    name=payload_in.get("name", ""),
                    max_wind_kt=float(payload_in["max_wind_kt"]),
                    max_gust_kt=float(payload_in.get("max_gust_kt", payload_in["max_wind_kt"])),
                    notes=payload_in.get("notes", ""),
                    is_default=bool(payload_in.get("is_default", False)),
                    aircraft_id=payload_in.get("id"),
                    min_temp_c=float(payload_in.get("min_temp_c", 0.0)),
                    max_temp_c=float(payload_in.get("max_temp_c", 40.0)),
                    ip_rating=str(payload_in.get("ip_rating", "")),
                    max_ceiling_ft=int(payload_in.get("max_ceiling_ft", 16400)),
                    cat1_eligible=bool(payload_in.get("cat1_eligible", False)),
                    manufacturer=str(payload_in.get("manufacturer", "")),
                    category=str(payload_in.get("category", "prosumer")),
                    weight_g=int(payload_in.get("weight_g") or 0),
                    max_wind_mps=float(payload_in["max_wind_mps"]) if payload_in.get("max_wind_mps") is not None else None,
                    max_gust_mps=float(payload_in["max_gust_mps"]) if payload_in.get("max_gust_mps") is not None else None,
                    max_speed_mps=float(payload_in.get("max_speed_mps") or 0.0),
                    max_flight_time_min=int(payload_in.get("max_flight_time_min") or 0),
                    service_ceiling_m=int(payload_in["service_ceiling_m"]) if payload_in.get("service_ceiling_m") is not None else None,
                    remote_id_builtin=bool(payload_in.get("remote_id_builtin", True)),
                    blue_uas=bool(payload_in.get("blue_uas", False)),
                    vtol=bool(payload_in.get("vtol", False)),
                    camera_summary=str(payload_in.get("camera_summary", "")),
                    best_for=payload_in.get("best_for") if isinstance(payload_in.get("best_for"), list) else None,
                    risk_notes=str(payload_in.get("risk_notes", "")),
                )
                return _json_resp(HTTPStatus.OK, {"aircraft": ac, "list": db.list_aircraft()})
            except Exception as exc:
                return _json_resp(HTTPStatus.BAD_REQUEST, {"error": str(exc)})

        if path == "/api/briefs/archive":
            try:
                html_body = str(payload_in.get("html") or "").strip()
                if not html_body:
                    return _json_resp(HTTPStatus.BAD_REQUEST, {"error": "html payload is required"})
                lat = float(payload_in.get("lat", DEFAULT_LOCATION["lat"]))
                lon = float(payload_in.get("lon", DEFAULT_LOCATION["lon"]))
                ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%MZ")
                fname = f"UAS_{ts}_{lat:.4f}_{lon:.4f}.html".replace("-", "m")
                bdir = get_briefs_dir()
                bdir.mkdir(parents=True, exist_ok=True)
                doc = render_archive_document(html_body)
                target = bdir / fname
                target.write_text(doc, encoding="utf-8")
                return _json_resp(
                    HTTPStatus.CREATED,
                    {"filename": fname, "path": str(target), "url": f"/api/briefs/archive/{fname}"},
                )
            except Exception as exc:
                return _json_resp(HTTPStatus.BAD_REQUEST, {"error": str(exc)})

        if path == "/api/missions":
            try:
                entry = db.create_mission_log(payload_in)
                return _json_resp(HTTPStatus.CREATED, {"mission": entry, "missions": db.list_mission_logs()})
            except Exception as exc:
                return _json_resp(HTTPStatus.BAD_REQUEST, {"error": str(exc)})

        return _json_resp(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})

    if m == "DELETE":
        m_site = re.match(r"^/api/sites/(\d+)$", path)
        if m_site:
            ok = db.delete_site(int(m_site.group(1)))
            return _json_resp(HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND, {"deleted": ok, "sites": db.list_sites()})

        m_ac = re.match(r"^/api/aircraft/(\d+)$", path)
        if m_ac:
            try:
                ok = db.delete_aircraft(int(m_ac.group(1)))
                return _json_resp(HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND, {"deleted": ok, "aircraft": db.list_aircraft()})
            except ValueError as exc:
                return _json_resp(HTTPStatus.BAD_REQUEST, {"error": str(exc)})

        m_mission = re.match(r"^/api/missions/(\d+)$", path)
        if m_mission:
            ok = db.delete_mission_log(int(m_mission.group(1)))
            return _json_resp(HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND, {"deleted": ok, "missions": db.list_mission_logs()})

        return _json_resp(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})

    return _json_resp(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Method not allowed"})


class PayloadTooLargeError(ValueError):
    """Raised when an HTTP request body exceeds configured size limits."""


class OpsHandler(BaseHTTPRequestHandler):
    server_version = "UASPart107Ops/1.0"

    def log_message(self, format: str, *args: Any) -> None:
        return

    def log_error(self, format: str, *args: Any) -> None:
        print(f"[LOCO] {format % args}", file=sys.stderr, flush=True)

    def _send_dispatched(self, res: dict[str, Any]) -> None:
        data = res["body_text"].encode("utf-8")
        self.send_response(res["status"])
        self.send_header("Content-Type", res["content_type"])
        self.send_header("X-Content-Type-Options", "nosniff")
        if res.get("filename"):
            self.send_header("Content-Disposition", f'attachment; filename="{res["filename"]}"')
        self.send_header("Content-Length", str(len(data)))
        if res["content_type"].startswith("application/json") or res.get("filename"):
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _send_json(self, status: int, payload: Any) -> None:
        self._send_dispatched(_json_resp(status, payload))

    def _read_json_body(self, max_bytes: int = MAX_JSON_BODY_BYTES) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        if length > max_bytes:
            raise PayloadTooLargeError(f"Request body exceeds {max_bytes} bytes")
        raw = self.rfile.read(length).decode("utf-8", errors="replace")
        if not raw.strip():
            return {}
        return json.loads(raw)

    def _serve_static(self, req_path: str) -> None:
        clean = req_path.split("?", 1)[0]
        if clean == "/":
            clean = "/index.html"
        rel = clean.lstrip("/")
        target = (WEB_DIR / rel).resolve()
        if not str(target).startswith(str(WEB_DIR.resolve())) or not target.is_file():
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return
        ctype, _ = mimetypes.guess_type(str(target))
        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype or "application/octet-stream")
        self.send_header("Content-Language", "en")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data)))
        if clean == "/sw.js":
            self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)
        if path.startswith("/api/"):
            self._send_dispatched(dispatch_api_request("GET", path, qs, {}))
            return
        self._serve_static(path)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)
        max_bytes = MAX_ARCHIVE_BODY_BYTES if path == "/api/briefs/archive" else MAX_JSON_BODY_BYTES
        try:
            body = self._read_json_body(max_bytes=max_bytes)
        except PayloadTooLargeError as exc:
            self._send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": str(exc)})
            return
        except Exception:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
            return
        self._send_dispatched(dispatch_api_request("POST", path, qs, body))

    def do_DELETE(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        self._send_dispatched(dispatch_api_request("DELETE", parsed.path, {}, {}))


def run_server(host: str = "127.0.0.1", port: int = 8080) -> None:
    db.init_db()
    server = ThreadingHTTPServer((host, port), OpsHandler)
    print(f"UAS Live Ops Control Online (L.O.C.O.) listening on http://{host}:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="UAS Live Ops Control Online (L.O.C.O.) Server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()
    run_server(host=args.host, port=args.port)
