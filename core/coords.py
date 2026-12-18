"""Coordinate, Google Maps URL, DMS, and ICAO station resolution utilities."""

from __future__ import annotations

import json
import math
import os
import re
import urllib.parse
import urllib.request
from typing import Any

EARTH_RADIUS_NM = 3440.065

DEFAULT_LOCATION: dict[str, Any] = {
    "lat": 39.8561,
    "lon": -104.6737,
    "icao": "KDEN",
    "label": "KDEN — Denver International Airport",
    "source": "default",
}

# Bundled US Class B/C & regional reference airports for zero-latency offline resolution.
KNOWN_AIRPORTS: dict[str, tuple[float, float, str]] = {
    "KATL": (33.6407, -84.4277, "Hartsfield–Jackson Atlanta Intl, GA"),
    "KBOS": (42.3656, -71.0096, "Boston Logan International, MA"),
    "KBWI": (39.1774, -76.6684, "Baltimore/Washington Intl, MD"),
    "KCLT": (35.2140, -80.9431, "Charlotte Douglas Intl, NC"),
    "KDCA": (38.8512, -77.0402, "Ronald Reagan Washington National, VA"),
    "KEWR": (40.6895, -74.1745, "Newark Liberty International, NJ"),
    "KIAD": (38.9531, -77.4565, "Washington Dulles Intl, VA"),
    "KJFK": (40.6413, -73.7781, "John F. Kennedy Intl, NY"),
    "KLGA": (40.7769, -73.8740, "LaGuardia Airport, NY"),
    "KPHL": (39.8744, -75.2424, "Philadelphia International, PA"),
    "KPIT": (40.4915, -80.2329, "Pittsburgh International, PA"),
    "KRDU": (35.8801, -78.7880, "Raleigh–Durham Intl, NC"),
    "KRIC": (37.5052, -77.3197, "Richmond International, VA"),
    "KBNA": (36.1263, -86.6774, "Nashville International, TN"),
    "KCVG": (39.0488, -84.6678, "Cincinnati/Northern Kentucky Intl, KY"),
    "KDTW": (42.2162, -83.3554, "Detroit Metropolitan, MI"),
    "KIND": (39.7173, -86.2944, "Indianapolis International, IN"),
    "KMCI": (39.2976, -94.7139, "Kansas City International, MO"),
    "KMDW": (41.7868, -87.7522, "Chicago Midway Intl, IL"),
    "KMKE": (42.9472, -87.8966, "Milwaukee Mitchell Intl, WI"),
    "KMSP": (44.8848, -93.2223, "Minneapolis–Saint Paul Intl, MN"),
    "KORD": (41.9742, -87.9073, "Chicago O'Hare International, IL"),
    "KSTL": (38.7487, -90.3700, "St. Louis Lambert Intl, MO"),
    "KAUS": (30.1945, -97.6699, "Austin–Bergstrom Intl, TX"),
    "KDFW": (32.8998, -97.0403, "Dallas/Fort Worth Intl, TX"),
    "KHOU": (29.6454, -95.2789, "William P. Hobby Airport, TX"),
    "KIAH": (29.9902, -95.3368, "George Bush Intercontinental, TX"),
    "KMSY": (29.9934, -90.2580, "Louis Armstrong New Orleans Intl, LA"),
    "KSAT": (29.5337, -98.4698, "San Antonio International, TX"),
    "KABQ": (35.0402, -106.6092, "Albuquerque International Sunport, NM"),
    "KBOI": (43.5644, -116.2228, "Boise Airport, ID"),
    "KDEN": (39.8561, -104.6737, "Denver International Airport, CO"),
    "KLAS": (36.0840, -115.1537, "Harry Reid International, NV"),
    "KPHX": (33.4373, -112.0078, "Phoenix Sky Harbor Intl, AZ"),
    "KSLC": (40.7899, -111.9791, "Salt Lake City International, UT"),
    "KBUR": (34.2007, -118.3587, "Hollywood Burbank Airport, CA"),
    "KLAX": (33.9416, -118.4085, "Los Angeles International, CA"),
    "KOAK": (37.7126, -122.2197, "Oakland International, CA"),
    "KPDX": (45.5898, -122.5951, "Portland International, OR"),
    "KSAN": (32.7338, -117.1933, "San Diego International, CA"),
    "KSEA": (47.4502, -122.3088, "Seattle–Tacoma International, WA"),
    "KSFO": (37.6213, -122.3790, "San Francisco International, CA"),
    "KSJC": (37.3639, -121.9289, "San Jose Mineta International, CA"),
    "KSMF": (38.6951, -121.5901, "Sacramento International, CA"),
    "PANC": (61.1743, -149.9964, "Ted Stevens Anchorage Intl, AK"),
    "PAFA": (64.8151, -147.8563, "Fairbanks International, AK"),
    "PAJN": (58.3550, -134.5763, "Juneau International, AK"),
    "PHNL": (21.3187, -157.9225, "Daniel K. Inouye Intl (Honolulu), HI"),
    "PHOG": (20.8986, -156.4305, "Kahului Airport, HI"),
    "PHKO": (19.7388, -156.0456, "Ellison Onizuka Kona Intl, HI"),
    "TJSJ": (18.4394, -66.0018, "Luis Muñoz Marín Intl (San Juan), PR"),
}

_DECIMAL_PAIR_RE = re.compile(
    r"^\s*([+-]?\d+(?:\.\d+)?)\s*([NSns])?\s*[,;\s]+\s*([+-]?\d+(?:\.\d+)?)\s*([EWew])?\s*$"
)

_DMS_PART_RE = re.compile(
    r"([+-]?\d+(?:\.\d+)?)\s*[°ºd\s]\s*"
    r"(?:(\d+(?:\.\d+)?)\s*['′m\s]\s*)?"
    r"(?:(\d+(?:\.\d+)?)\s*(?:[\"″s]|'')\s*)?"
    r"([NSEWnsew])?"
)

_ICAO_RE = re.compile(r"^[A-Za-z0-9]{3,4}$")


def haversine_nm(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return great-circle distance between two coordinates in nautical miles."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    return 2.0 * EARTH_RADIUS_NM * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def compass_bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return initial true bearing from point 1 to point 2 in degrees [0, 360)."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dlambda = math.radians(lon2 - lon1)
    y = math.sin(dlambda) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlambda)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def bearing_cardinal(deg: float) -> str:
    """Convert bearing degrees to 16-point compass cardinal."""
    dirs = [
        "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
        "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
    ]
    idx = int((deg + 11.25) // 22.5) % 16
    return dirs[idx]


def _to_dms(value: float, pos_hemi: str, neg_hemi: str) -> str:
    hemi = pos_hemi if value >= 0 else neg_hemi
    v = abs(value)
    deg = int(v)
    rem = (v - deg) * 60.0
    minute = int(rem)
    sec = (rem - minute) * 60.0
    if round(sec, 1) >= 60.0:
        sec = 0.0
        minute += 1
    if minute >= 60:
        minute = 0
        deg += 1
    return f"{deg}°{minute:02d}'{sec:04.1f}\"{hemi}"


def format_coords(lat: float, lon: float) -> dict[str, str]:
    """Return decimal and DMS formatted strings for coordinates."""
    return {
        "decimal": f"{lat:.5f}, {lon:.5f}",
        "short_decimal": f"{lat:.4f}, {lon:.4f}",
        "dms": f"{_to_dms(lat, 'N', 'S')} {_to_dms(lon, 'E', 'W')}",
    }


def _validate_lat_lon(lat: float, lon: float) -> tuple[float, float]:
    if not (-90.0 <= lat <= 90.0):
        raise ValueError(f"Latitude out of range [-90, 90]: {lat}")
    if not (-180.0 <= lon <= 180.0):
        raise ValueError(f"Longitude out of range [-180, 180]: {lon}")
    return round(lat, 6), round(lon, 6)


def _extract_from_maps_url(raw: str) -> tuple[float, float] | None:
    if "http://" not in raw.lower() and "https://" not in raw.lower() and "maps." not in raw.lower():
        return None
    patterns = [
        r"!3d([+-]?\d+\.\d+)!4d([+-]?\d+\.\d+)",
        r"@([+-]?\d+\.\d+),([+-]?\d+\.\d+)",
        r"[?&](?:q|ll|query|destination|center)=([+-]?\d+\.\d+)(?:%2C|,|\s)+([+-]?\d+\.\d+)",
    ]
    decoded = urllib.parse.unquote(raw)
    for pat in patterns:
        m = re.search(pat, decoded)
        if m:
            return _validate_lat_lon(float(m.group(1)), float(m.group(2)))
    return None


def _parse_dms_pair(raw: str) -> tuple[float, float] | None:
    if not any(ch in raw for ch in ("°", "º", "'", "′", '"', "″", "N", "S", "E", "W", "n", "s", "e", "w")):
        return None
    matches = list(_DMS_PART_RE.finditer(raw))
    # Filter out trivial matches that don't actually contain deg/min/sec or hemisphere
    parts = [m for m in matches if m.group(2) is not None or m.group(3) is not None or m.group(4) is not None]
    if len(parts) != 2:
        return None

    vals: list[tuple[float, str | None]] = []
    for m in parts:
        deg = float(m.group(1))
        sign = -1.0 if deg < 0 else 1.0
        deg = abs(deg)
        mins = float(m.group(2) or 0.0)
        secs = float(m.group(3) or 0.0)
        hemi = m.group(4).upper() if m.group(4) else None
        if mins >= 60.0 or secs >= 60.0:
            raise ValueError(f"Invalid minutes/seconds in DMS coordinates: {raw}")
        val = sign * (deg + mins / 60.0 + secs / 3600.0)
        if hemi in ("S", "W"):
            val = -abs(val)
        elif hemi in ("N", "E"):
            val = abs(val)
        vals.append((val, hemi))

    (v1, h1), (v2, h2) = vals
    if h1 in ("E", "W") and h2 in ("N", "S"):
        lat, lon = v2, v1
    else:
        lat, lon = v1, v2
    return _validate_lat_lon(lat, lon)


def _lookup_icao_online(icao: str) -> dict[str, Any] | None:
    url = f"https://aviationweather.gov/api/data/stationinfo?ids={urllib.parse.quote(icao)}&format=json"
    req = urllib.request.Request(
        url,
        headers={"User-Agent": os.environ.get("LOCO_USER_AGENT", "ImprobableFilm-LOCO/1.0 (shot@improbablefilm.com)")},
    )
    try:
        with urllib.request.urlopen(req, timeout=6) as resp:
            if resp.status == 204:
                return None
            body = resp.read().decode("utf-8", errors="replace").strip()
            if not body:
                return None
            data = json.loads(body)
            if isinstance(data, list) and data:
                st = data[0]
                lat = st.get("lat")
                lon = st.get("lon")
                if lat is not None and lon is not None:
                    lat_f, lon_f = _validate_lat_lon(float(lat), float(lon))
                    site_name = st.get("site") or st.get("name") or st.get("icaoId") or icao
                    return {
                        "lat": lat_f,
                        "lon": lon_f,
                        "icao": (st.get("icaoId") or icao).upper(),
                        "label": f"{(st.get('icaoId') or icao).upper()} — {site_name}",
                        "source": "awc_stationinfo",
                    }
    except Exception:
        return None
    return None


def parse_location_input(raw: str | None) -> dict[str, Any]:
    """Parse coordinates, Google Maps URL, DMS string, or ICAO into normalized location."""
    text = (raw or "").strip()
    if not text:
        return dict(DEFAULT_LOCATION)

    # 1. Google Maps URL
    url_coords = _extract_from_maps_url(text)
    if url_coords:
        lat, lon = url_coords
        return {
            "lat": lat,
            "lon": lon,
            "icao": None,
            "label": f"Pin ({lat:.4f}, {lon:.4f})",
            "source": "maps_url",
        }

    # 2. Decimal pair (with optional N/S E/W)
    dec = _DECIMAL_PAIR_RE.match(text)
    if dec:
        v1 = float(dec.group(1))
        h1 = (dec.group(2) or "").upper()
        v2 = float(dec.group(3))
        h2 = (dec.group(4) or "").upper()
        if h1 in ("S", "W"):
            v1 = -abs(v1)
        elif h1 in ("N", "E"):
            v1 = abs(v1)
        if h2 in ("S", "W"):
            v2 = -abs(v2)
        elif h2 in ("N", "E"):
            v2 = abs(v2)
        if h1 in ("E", "W") and h2 in ("N", "S"):
            lat, lon = v2, v1
        else:
            lat, lon = v1, v2
        lat, lon = _validate_lat_lon(lat, lon)
        return {
            "lat": lat,
            "lon": lon,
            "icao": None,
            "label": f"Coords ({lat:.4f}, {lon:.4f})",
            "source": "decimal",
        }

    # 3. DMS / DDM pair
    dms_coords = _parse_dms_pair(text)
    if dms_coords:
        lat, lon = dms_coords
        return {
            "lat": lat,
            "lon": lon,
            "icao": None,
            "label": f"Coords ({lat:.4f}, {lon:.4f})",
            "source": "dms",
        }

    # 4. ICAO / FAA LID (e.g. KDEN, KLAX, KJFK, PANC, PHNL, or 3-letter DEN/LAX/JFK/ANC/HNL/SJU)
    if _ICAO_RE.match(text):
        code = text.upper()
        alias_map = {"SJU": "TJSJ"}
        candidates = [alias_map[code]] if code in alias_map else []
        candidates.append(code)
        if len(code) == 3:
            candidates.extend([f"K{code}", f"P{code}", f"T{code}"])
        for cand in candidates:
            if cand in KNOWN_AIRPORTS:
                lat, lon, desc = KNOWN_AIRPORTS[cand]
                return {
                    "lat": lat,
                    "lon": lon,
                    "icao": cand,
                    "label": f"{cand} — {desc}",
                    "source": "known_airport",
                }
        for cand in candidates:
            found = _lookup_icao_online(cand)
            if found:
                return found
        raise ValueError(f"Unknown airport/station identifier: {code}")

    raise ValueError(
        "Could not parse location. Paste decimal coords (39.8561, -104.6737), "
        "DMS (39°51'22\"N 104°40'25\"W), a Google Maps URL, or a US ICAO code (KDEN, KLAX, KJFK)."
    )


def is_outside_us_bounds(lat: float, lon: float) -> bool:
    """Return True if coordinates fall outside all 50 US states, DC, and US territories."""
    lat_f = float(lat)
    lon_f = float(lon)
    # CONUS + coastal waters
    if 24.0 <= lat_f <= 49.6 and -125.5 <= lon_f <= -66.5:
        return False
    # Alaska (including Aleutian Islands crossing the 180° meridian)
    if 51.0 <= lat_f <= 71.8 and (-180.0 <= lon_f <= -129.5 or 172.0 <= lon_f <= 180.0):
        return False
    # Hawaii + Midway
    if 18.5 <= lat_f <= 28.6 and -178.6 <= lon_f <= -154.5:
        return False
    # Puerto Rico & USVI
    if 17.5 <= lat_f <= 18.8 and -68.1 <= lon_f <= -64.4:
        return False
    # Guam & CNMI
    if 13.0 <= lat_f <= 21.0 and 144.4 <= lon_f <= 146.5:
        return False
    # American Samoa
    if -14.8 <= lat_f <= -11.0 and -171.3 <= lon_f <= -168.0:
        return False
    return True


def is_outside_faa_jurisdiction(
    lat: float | None,
    lon: float | None,
    nws: dict[str, Any] | None = None,
    airspace: dict[str, Any] | None = None,
    tfr_summary: dict[str, Any] | None = None,
) -> bool:
    """Dual-signal check: return True when coordinates are outside US FAA jurisdiction."""
    has_faa_hit = False
    if isinstance(airspace, dict) and airspace.get("uasfm_grids"):
        has_faa_hit = True
    if isinstance(tfr_summary, dict):
        if tfr_summary.get("inside_active_tfr") or tfr_summary.get("inside_nsufr"):
            has_faa_hit = True
    if has_faa_hit:
        return False

    if isinstance(nws, dict):
        if nws.get("status") == "ok":
            return False
        if nws.get("outside_us_coverage") or nws.get("status") == "outside_us":
            return True

    if lat is not None and lon is not None and is_outside_us_bounds(lat, lon):
        return True
    return False

