"""Live ADS-B manned aircraft traffic collector (adsb.fi primary, OpenSky fallback)."""

from __future__ import annotations

import math
import threading
import time
import urllib.parse
from datetime import datetime, timezone
from typing import Any

from core import db
from core.collectors import http_get_json
from core.coords import bearing_cardinal, compass_bearing_deg, haversine_nm

FLIGHTAWARE_LIVE_URL = "https://www.flightaware.com/live/"

_TRAFFIC_LOCK = threading.Lock()
_TRAFFIC_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _flightaware_url(callsign: str, registration: str) -> str | None:
    ident = (callsign or registration or "").strip().upper()
    if not ident:
        return None
    return f"https://www.flightaware.com/live/flight/{urllib.parse.quote(ident)}"


def _compute_threat(airborne: bool, alt_ft: int | None, distance_nm: float, is_heli: bool) -> str:
    if not airborne:
        return "LOW"
    if (alt_ft is not None and alt_ft <= 1500 and distance_nm <= 5.0) or (is_heli and distance_nm <= 5.0):
        return "HIGH"
    if alt_ft is not None and alt_ft <= 3000 and distance_nm <= 10.0:
        return "MEDIUM"
    return "LOW"


def normalize_adsb_fi_aircraft(raw: dict[str, Any], ref_lat: float, ref_lon: float) -> dict[str, Any] | None:
    """Normalize an aircraft object from opendata.adsb.fi/api/v2."""
    lat = raw.get("lat")
    lon = raw.get("lon")
    if lat is None or lon is None:
        return None
    lat_f = float(lat)
    lon_f = float(lon)

    alt_raw = raw.get("alt_baro")
    on_ground = False
    alt_ft: int | None = None
    if isinstance(alt_raw, str) and alt_raw.strip().lower() == "ground":
        on_ground = True
        alt_ft = 0
    elif isinstance(alt_raw, (int, float)):
        alt_ft = int(round(float(alt_raw)))
        if alt_ft <= 50 and (raw.get("gs") or 0) < 35:
            on_ground = True
    elif isinstance(raw.get("alt_geom"), (int, float)):
        alt_ft = int(round(float(raw["alt_geom"])))

    callsign = str(raw.get("flight") or "").strip().upper()
    reg = str(raw.get("r") or "").strip().upper()
    category = str(raw.get("category") or "").strip().upper()
    desc = str(raw.get("desc") or "").strip()
    type_code = str(raw.get("t") or "").strip().upper()
    is_heli = category == "A7" or any(w in desc.upper() for w in ("HELI", "ROTOR", "BELL", "ROBINSON", "SIKORSKY", "AIRBUS H"))

    dist_nm = round(haversine_nm(ref_lat, ref_lon, lat_f, lon_f), 2)
    brg_deg = compass_bearing_deg(ref_lat, ref_lon, lat_f, lon_f)
    gs = int(round(float(raw["gs"]))) if raw.get("gs") is not None else None
    track = round(float(raw["track"]), 1) if raw.get("track") is not None else None
    vrate = int(round(float(raw["baro_rate"]))) if raw.get("baro_rate") is not None else None
    airborne = not on_ground

    return {
        "hex": str(raw.get("hex") or "").strip().lower(),
        "callsign": callsign or reg or str(raw.get("hex") or "").upper(),
        "registration": reg,
        "type_code": type_code,
        "description": desc,
        "operator": str(raw.get("ownOp") or "").strip(),
        "category": category,
        "is_helicopter": is_heli,
        "on_ground": on_ground,
        "alt_ft": alt_ft,
        "speed_kt": gs,
        "track_deg": track,
        "vrate_fpm": vrate,
        "squawk": str(raw.get("squawk") or "").strip(),
        "lat": round(lat_f, 5),
        "lon": round(lon_f, 5),
        "distance_nm": dist_nm,
        "bearing_cardinal": bearing_cardinal(brg_deg),
        "threat_level": _compute_threat(airborne, alt_ft, dist_nm, is_heli),
        "flightaware_url": _flightaware_url(callsign, reg),
    }


def normalize_opensky_state(state: list[Any], ref_lat: float, ref_lon: float) -> dict[str, Any] | None:
    """Normalize an OpenSky Network state vector array."""
    if not isinstance(state, list) or len(state) < 11:
        return None
    lon = state[5]
    lat = state[6]
    if lat is None or lon is None:
        return None
    lat_f = float(lat)
    lon_f = float(lon)

    on_ground = bool(state[8])
    alt_m = state[7] if state[7] is not None else (state[13] if len(state) > 13 else None)
    alt_ft = 0 if on_ground else (int(round(float(alt_m) * 3.28084)) if alt_m is not None else None)
    vel_ms = state[9]
    speed_kt = int(round(float(vel_ms) * 1.94384)) if vel_ms is not None else None
    track = round(float(state[10]), 1) if state[10] is not None else None
    vrate = int(round(float(state[11]) * 196.8504)) if len(state) > 11 and state[11] is not None else None
    callsign = str(state[1] or "").strip().upper()
    icao24 = str(state[0] or "").strip().lower()

    dist_nm = round(haversine_nm(ref_lat, ref_lon, lat_f, lon_f), 2)
    brg_deg = compass_bearing_deg(ref_lat, ref_lon, lat_f, lon_f)
    airborne = not on_ground

    return {
        "hex": icao24,
        "callsign": callsign or icao24.upper(),
        "registration": "",
        "type_code": "",
        "description": "",
        "operator": str(state[2] or "").strip(),
        "category": "",
        "is_helicopter": False,
        "on_ground": on_ground,
        "alt_ft": alt_ft,
        "speed_kt": speed_kt,
        "track_deg": track,
        "vrate_fpm": vrate,
        "squawk": str(state[14] or "").strip() if len(state) > 14 and state[14] else "",
        "lat": round(lat_f, 5),
        "lon": round(lon_f, 5),
        "distance_nm": dist_nm,
        "bearing_cardinal": bearing_cardinal(brg_deg),
        "threat_level": _compute_threat(airborne, alt_ft, dist_nm, False),
        "flightaware_url": _flightaware_url(callsign, ""),
    }


def _summarize_traffic(
    aircraft: list[dict[str, Any]],
    radius_nm: float,
    source: str,
    status: str = "ok",
    error: str | None = None,
) -> dict[str, Any]:
    rank = {"HIGH": 0, "MEDIUM": 1, "LOW": 2}
    filtered = [a for a in aircraft if a["distance_nm"] <= radius_nm]
    filtered.sort(
        key=lambda a: (
            1 if a["on_ground"] else 0,
            rank.get(a["threat_level"], 2),
            a["distance_nm"],
        )
    )
    airborne = [a for a in filtered if not a["on_ground"]]
    low_alt = [a for a in airborne if a["alt_ft"] is not None and a["alt_ft"] <= 2000]
    helis = [a for a in airborne if a["is_helicopter"]]
    nearest_airborne = min((a["distance_nm"] for a in airborne), default=None)

    return {
        "status": status,
        "error": error,
        "source": source,
        "fetched_at": _utc_now_iso(),
        "radius_nm": radius_nm,
        "total_count": len(filtered),
        "airborne_count": len(airborne),
        "low_alt_count": len(low_alt),
        "helicopter_count": len(helis),
        "nearest_airborne_nm": nearest_airborne,
        "flightaware_live_url": FLIGHTAWARE_LIVE_URL,
        "aircraft": filtered,
    }


def fetch_live_traffic(lat: float, lon: float, radius_nm: float = 15.0) -> dict[str, Any]:
    """Fetch live ADS-B traffic within radius_nm (10s TTL cache)."""
    rad = max(3.0, min(50.0, float(radius_nm)))
    cache_key = f"{round(lat, 2)}:{round(lon, 2)}:{int(rad)}"
    now = time.monotonic()

    with _TRAFFIC_LOCK:
        hit = _TRAFFIC_CACHE.get(cache_key)
        if hit and now < hit[0]:
            return {**hit[1], "cached": True}

    try:
        db_hit = db.cache_get(f"traffic:{cache_key}")
        if db_hit is not None:
            with _TRAFFIC_LOCK:
                _TRAFFIC_CACHE[cache_key] = (now + 10.0, db_hit)
            return {**db_hit, "cached": True}
    except Exception:
        pass

    errors: list[str] = []
    # 1. Primary: opendata.adsb.fi
    try:
        url = f"https://opendata.adsb.fi/api/v2/lat/{lat:.4f}/lon/{lon:.4f}/dist/{int(rad)}"
        data = http_get_json(url, timeout=8)
        raw_ac = data.get("aircraft") or []
        norm = [x for x in (normalize_adsb_fi_aircraft(a, lat, lon) for a in raw_ac) if x is not None]
        result = _summarize_traffic(norm, rad, "opendata.adsb.fi (Live ADS-B)")
        with _TRAFFIC_LOCK:
            _TRAFFIC_CACHE[cache_key] = (time.monotonic() + 10.0, result)
        try:
            db.cache_set(f"traffic:{cache_key}", result, 10.0)
        except Exception:
            pass
        return {**result, "cached": False}
    except Exception as exc:
        errors.append(f"adsb.fi: {exc}")

    # 2. Fallback: OpenSky Network
    try:
        dlat = rad / 60.0
        dlon = rad / (60.0 * max(0.2, abs(math.cos(math.radians(lat)))))
        os_url = (
            f"https://opensky-network.org/api/states/all"
            f"?lamin={lat - dlat:.4f}&lomin={lon - dlon:.4f}"
            f"&lamax={lat + dlat:.4f}&lomax={lon + dlon:.4f}"
        )
        data = http_get_json(os_url, timeout=8)
        states = data.get("states") or []
        norm = [x for x in (normalize_opensky_state(s, lat, lon) for s in states) if x is not None]
        result = _summarize_traffic(norm, rad, "opensky-network.org (ADS-B fallback)")
        with _TRAFFIC_LOCK:
            _TRAFFIC_CACHE[cache_key] = (time.monotonic() + 10.0, result)
        try:
            db.cache_set(f"traffic:{cache_key}", result, 10.0)
        except Exception:
            pass
        return {**result, "cached": False}
    except Exception as exc:
        errors.append(f"OpenSky: {exc}")

    return _summarize_traffic([], rad, "Unavailable", status="error", error="; ".join(errors))
