"""Worldwide city, postal/ZIP code, address, landmark, airport, and P.O. Box geocoding (OpenStreetMap Nominatim + offline lookup)."""

from __future__ import annotations

import json
import os
import re
import urllib.parse
import urllib.request
from typing import Any

from core import db
from core.coords import KNOWN_AIRPORTS, parse_location_input

UA = os.environ.get("LOCO_USER_AGENT", "ImprobableFilm-LOCO/1.0 (shot@improbablefilm.com)")
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
GEOCODE_CACHE_TTL_S = 86_400.0

_PO_BOX_RE = re.compile(r"(?i)\bP\.?\s*O\.?\s*Box\s+[A-Za-z0-9-]+\s*,?\s*")
_ZIP_RE = re.compile(r"^(\d{5})(?:-\d{4})?$")
_TOKEN_RE = re.compile(r"^[A-Za-z0-9]{3,4}$")


def sanitize_geocode_query(raw: str) -> tuple[str, bool]:
    """Normalize input and strip P.O. Box tokens so the surrounding city/ZIP can be geocoded."""
    text = (raw or "").strip()
    if not text:
        raise ValueError("Enter a city, ZIP code, address, or airport code to search.")

    had_po_box = bool(_PO_BOX_RE.search(text))
    cleaned = _PO_BOX_RE.sub(" ", text)
    cleaned = re.sub(r"^[,\s-]+|[,\s]+$", "", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()

    if had_po_box and not cleaned:
        raise ValueError("Include a city, state, or ZIP code with a P.O. Box (e.g. PO Box 123, Denver, CO 80202).")
    if not cleaned:
        raise ValueError("Enter a city, ZIP code, address, or airport code to search.")
    return cleaned, had_po_box


def suggest_zoom(item: dict[str, Any]) -> int:
    """Choose an appropriate Leaflet zoom level based on Nominatim result granularity."""
    atype = str(item.get("addresstype") or item.get("type") or "").lower()
    cls = str(item.get("class") or "").lower()
    if atype in ("country", "state", "region"):
        return 7
    if atype == "county":
        return 10
    if atype in ("city", "town", "village", "municipality", "postcode", "suburb", "administrative"):
        return 12
    if atype in ("neighbourhood", "quarter", "hamlet", "aerodrome", "airport", "park"):
        return 13
    if cls in ("highway", "building", "amenity", "shop", "tourism") or atype in ("house", "building", "road", "residential"):
        return 15
    return 12


def normalize_nominatim_results(raw_list: Any, po_box_note: bool = False, limit: int = 5) -> list[dict[str, Any]]:
    """Normalize and deduplicate Nominatim search results."""
    if not isinstance(raw_list, list):
        return []
    out: list[dict[str, Any]] = []
    seen_coords: set[tuple[float, float]] = set()
    for item in raw_list:
        if not isinstance(item, dict):
            continue
        try:
            lat = float(item["lat"])
            lon = float(item["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        key = (round(lat, 3), round(lon, 3))
        if key in seen_coords:
            continue
        seen_coords.add(key)
        label = str(item.get("display_name") or f"{lat:.4f}, {lon:.4f}").strip()
        place_type = str(item.get("addresstype") or item.get("type") or "place").strip()
        out.append({
            "label": label,
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "zoom": suggest_zoom(item),
            "type": place_type,
            "po_box_fallback": po_box_note,
        })
        if len(out) >= limit:
            break
    return out


def _match_known_airport(text: str) -> dict[str, Any] | None:
    if not _TOKEN_RE.match(text):
        return None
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
                "label": f"{cand} — {desc}",
                "lat": lat,
                "lon": lon,
                "zoom": 12,
                "type": "airport",
                "po_box_fallback": False,
            }
    return None


def _looks_like_explicit_coords(text: str) -> bool:
    if not any(ch.isdigit() for ch in text):
        return False
    low = text.lower()
    if "http://" in low or "https://" in low or "google.com/maps" in low or "maps.app.goo.gl" in low:
        return True
    if any(sym in text for sym in ("°", "º", "′", "\"")):
        return True
    # Decimal pair check
    return bool(re.match(r"^\s*[+-]?\d+(?:\.\d+)?\s*[NSns]?\s*[,;\s]+\s*[+-]?\d+(?:\.\d+)?\s*[EWew]?\s*$", text))


def _fetch_nominatim(params: dict[str, Any], timeout: int = 8) -> list[dict[str, Any]]:
    qs = urllib.parse.urlencode(params)
    url = f"{NOMINATIM_URL}?{qs}"
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8", errors="replace"))
    return data if isinstance(data, list) else []


def geocode_query(raw_query: str, limit: int = 5) -> dict[str, Any]:
    """Resolve worldwide city, postal/ZIP code, P.O. Box + ZIP/city, address, airport, or coords for map focus."""
    cleaned, had_po_box = sanitize_geocode_query(raw_query)

    # 1. Known US airport match (without treating 3-4 letter cities like Reno/Mesa as airports)
    airport = _match_known_airport(cleaned)
    if airport:
        return {
            "query": raw_query,
            "cleaned_query": cleaned,
            "po_box_fallback": had_po_box,
            "cached": False,
            "results": [airport],
        }

    # 2. Explicit decimal, DMS, or Google Maps URL
    if _looks_like_explicit_coords(cleaned):
        try:
            parsed = parse_location_input(cleaned)
            return {
                "query": raw_query,
                "cleaned_query": cleaned,
                "po_box_fallback": had_po_box,
                "cached": False,
                "results": [{
                    "label": parsed["label"],
                    "lat": parsed["lat"],
                    "lon": parsed["lon"],
                    "zoom": 13,
                    "type": "coordinates",
                    "po_box_fallback": had_po_box,
                }],
            }
        except ValueError:
            pass

    # 3. Persistent SQLite cache lookup
    cache_key = f"geocode_v2:{cleaned.lower()}"
    cached = db.cache_get(cache_key)
    if isinstance(cached, list):
        results = [{**item, "po_box_fallback": had_po_box} for item in cached[:limit]]
        return {
            "query": raw_query,
            "cleaned_query": cleaned,
            "po_box_fallback": had_po_box,
            "cached": True,
            "results": results,
        }

    # 4. Query OpenStreetMap Nominatim (worldwide scope)
    base_params: dict[str, Any] = {
        "format": "jsonv2",
        "addressdetails": "1",
        "limit": str(max(1, min(10, int(limit)))),
    }
    zip_m = _ZIP_RE.match(cleaned)
    raw_items: list[dict[str, Any]] = []
    if zip_m:
        raw_items = _fetch_nominatim({**base_params, "postalcode": zip_m.group(1)})
        if not raw_items:
            raw_items = _fetch_nominatim({**base_params, "q": zip_m.group(1)})
    else:
        raw_items = _fetch_nominatim({**base_params, "q": cleaned})

    results = normalize_nominatim_results(raw_items, po_box_note=had_po_box, limit=limit)
    if results:
        db.cache_set(cache_key, results, ttl_seconds=GEOCODE_CACHE_TTL_S)

    return {
        "query": raw_query,
        "cleaned_query": cleaned,
        "po_box_fallback": had_po_box,
        "cached": False,
        "results": results,
    }
