"""FAA UAS Facility Map (UASFM) & Class Airspace query + Aloft Air Control handoff."""

from __future__ import annotations

import json
import os
import time
import urllib.parse
import urllib.request
from typing import Any

from core.coords import format_coords

UASFM_URL = "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services/FAA_UAS_FacilityMap_Data/FeatureServer/0/query"
CLASS_AIRSPACE_URL = "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services/Class_Airspace/FeatureServer/0/query"
ALOFT_URL = "https://air.aloft.ai"
UA = os.environ.get("LOCO_USER_AGENT", "ImprobableFilm-LOCO/1.0 (shot@improbablefilm.com)")


def _arcgis_point_query(base_url: str, lat: float, lon: float, out_fields: str, timeout: int = 10) -> list[dict[str, Any]]:
    params = urllib.parse.urlencode({
        "geometry": f"{lon},{lat}",
        "geometryType": "esriGeometryPoint",
        "inSR": "4326",
        "spatialRel": "esriSpatialRelIntersects",
        "outFields": out_fields,
        "returnGeometry": "false",
        "f": "json",
    })
    url = f"{base_url}?{params}"
    for attempt in range(2):
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        if "error" in data:
            msg = data["error"].get("message") or "ArcGIS query error"
            if attempt == 0 and "too many requests" in msg.lower():
                time.sleep(1.2)
                continue
            raise RuntimeError(msg)
        return [f.get("attributes") or {} for f in (data.get("features") or [])]
    return []


def _arcgis_bbox_geojson(
    base_url: str,
    lat: float,
    lon: float,
    delta_deg: float,
    out_fields: str,
    where: str = "1=1",
    max_records: int = 120,
    max_allowable_offset: float = 0.001,
    timeout: int = 10,
) -> dict[str, Any]:
    """Query FAA ArcGIS FeatureServer by bounding box and return a GeoJSON FeatureCollection."""
    geom = f"{lon - delta_deg},{lat - delta_deg},{lon + delta_deg},{lat + delta_deg}"
    params = urllib.parse.urlencode({
        "f": "geojson",
        "geometry": geom,
        "geometryType": "esriGeometryEnvelope",
        "inSR": "4326",
        "outSR": "4326",
        "spatialRel": "esriSpatialRelIntersects",
        "where": where,
        "outFields": out_fields,
        "returnGeometry": "true",
        "geometryPrecision": "4",
        "maxAllowableOffset": str(max_allowable_offset),
        "resultRecordCount": str(max_records),
    })
    url = f"{base_url}?{params}"
    for attempt in range(2):
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        if isinstance(data, dict) and "error" in data:
            msg = data["error"].get("message") or "ArcGIS GeoJSON query error"
            if attempt == 0 and "too many requests" in msg.lower():
                time.sleep(1.2)
                continue
            raise RuntimeError(msg)
        return {
            "type": "FeatureCollection",
            "features": (data.get("features") if isinstance(data, dict) else None) or [],
        }
    return {"type": "FeatureCollection", "features": []}


def _format_airspace_alt(val: Any, uom: Any, code: Any, fallback: str = "") -> str:
    if isinstance(val, (int, float)) and val <= -9000:
        return "Unlim"
    if val in (-9998, -9999, "-9998", "-9999"):
        return "Unlim"
    uom_str = (uom or "").strip()
    code_str = (code or "").strip().upper()
    raw_str = "" if val is None else str(val).strip().upper()
    if val == 0 or raw_str in ("0", "000", "SFC") or (raw_str == "" and code_str == "SFC"):
        return "SFC"
    display_code = "AGL" if code_str == "SFC" else code_str
    if isinstance(val, (int, float)):
        parts = [str(int(val))]
        if uom_str:
            parts.append(uom_str)
        if display_code:
            parts.append(display_code)
        return " ".join(parts)
    if val is not None and str(val).strip():
        parts = [str(val).strip()]
        if uom_str:
            parts.append(uom_str)
        if display_code:
            parts.append(display_code)
        return " ".join(parts)
    if code_str:
        return code_str
    return fallback


def normalize_class_airspace_geojson(raw_fc: dict[str, Any] | None) -> dict[str, Any]:
    """Normalize Class B/C/D/E GeoJSON features, exclude MODE C, and layer surface above shelves."""
    class_rank = {"E": 0, "D": 1, "C": 2, "B": 3}
    normalized: list[tuple[tuple[int, int], dict[str, Any]]] = []
    for feat in (raw_fc or {}).get("features") or []:
        if not isinstance(feat, dict) or not feat.get("geometry"):
            continue
        p = feat.get("properties") or {}
        cls = str(p.get("CLASS") or "").strip().upper()
        local_type = str(p.get("LOCAL_TYPE") or "").strip().upper()
        if local_type == "MODE C" or cls not in ("B", "C", "D", "E"):
            continue
        if local_type in ("CLASS_E5", "CLASS_E6"):
            continue
        lower_val = p.get("LOWER_VAL")
        lower_code = str(p.get("LOWER_CODE") or "").strip().upper()
        zero_floor = (lower_val == 0) or (lower_val is None and lower_code == "SFC")
        if cls == "E" and not zero_floor:
            continue
        is_surface = zero_floor
        lower_str = _format_airspace_alt(lower_val, p.get("LOWER_UOM"), lower_code, fallback="--")
        upper_str = _format_airspace_alt(p.get("UPPER_VAL"), p.get("UPPER_UOM") or "FT", p.get("UPPER_CODE"), fallback="Unlim")
        clean_feat = {
            "type": "Feature",
            "geometry": feat["geometry"],
            "properties": {
                "name": str(p.get("NAME") or f"Class {cls}"),
                "class": cls,
                "local_type": local_type,
                "ident": str(p.get("IDENT") or ""),
                "lower": lower_str,
                "upper": upper_str,
                "lower_val": lower_val,
                "lower_code": lower_code,
                "is_surface": bool(is_surface),
            },
        }
        sort_key = (1 if is_surface else 0, class_rank.get(cls, 0))
        normalized.append((sort_key, clean_feat))

    normalized.sort(key=lambda item: item[0])
    return {
        "type": "FeatureCollection",
        "features": [item[1] for item in normalized],
    }


def normalize_uasfm_geojson(raw_fc: dict[str, Any] | None) -> dict[str, Any]:
    """Normalize FAA UASFM LAANC ceiling GeoJSON grid features."""
    features: list[dict[str, Any]] = []
    for feat in (raw_fc or {}).get("features") or []:
        if not isinstance(feat, dict) or not feat.get("geometry"):
            continue
        p = feat.get("properties") or {}
        ceiling = p.get("CEILING")
        ceiling_int = int(ceiling) if isinstance(ceiling, (int, float)) else None
        airport_id = str(p.get("APT1_ICAO") or p.get("APT1_FAAID") or "")
        features.append({
            "type": "Feature",
            "geometry": feat["geometry"],
            "properties": {
                "ceiling_ft": ceiling_int,
                "unit": str(p.get("UNIT") or "Feet"),
                "airport_id": airport_id,
                "airport_name": str(p.get("APT1_NAME") or ""),
                "airspace_class": str(p.get("AIRSPACE_1") or ""),
                "laanc_enabled": bool(p.get("APT1_LAANC")),
            },
        })
    return {"type": "FeatureCollection", "features": features}


def parse_airspace_payload(
    lat: float,
    lon: float,
    uasfm_attrs: list[dict[str, Any]],
    class_attrs: list[dict[str, Any]],
    degraded_reason: str | None = None,
    map_airspace: dict[str, Any] | None = None,
    map_uasfm: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Normalize UASFM and Class Airspace attributes into Part 107 / Aloft summary."""
    coords_fmt = format_coords(lat, lon)

    uasfm_grids: list[dict[str, Any]] = []
    min_uasfm_ceiling: int | None = None
    for a in uasfm_attrs:
        ceiling = a.get("CEILING")
        ceiling_int = int(ceiling) if ceiling is not None else None
        if ceiling_int is not None:
            if min_uasfm_ceiling is None or ceiling_int < min_uasfm_ceiling:
                min_uasfm_ceiling = ceiling_int
        airports = []
        for idx in range(1, 6):
            icao = a.get(f"APT{idx}_ICAO") or a.get(f"APT{idx}_FAAID")
            name = a.get(f"APT{idx}_NAME")
            cls = a.get(f"AIRSPACE_{idx}")
            if icao or name:
                airports.append({
                    "id": icao or "",
                    "name": name or "",
                    "class": cls or "",
                    "laanc_enabled": bool(a.get(f"APT{idx}_LAANC")),
                })
        uasfm_grids.append({
            "ceiling_ft": ceiling_int,
            "unit": a.get("UNIT") or "Feet",
            "map_effective": a.get("MAP_EFF"),
            "airports": airports,
        })

    surface_controlled: list[dict[str, Any]] = []
    overlying_shelves: list[dict[str, Any]] = []
    special_notes: list[dict[str, Any]] = []

    for c in class_attrs:
        cls = (c.get("CLASS") or "").strip().upper()
        local_type = (c.get("LOCAL_TYPE") or "").strip().upper()
        lower_val = c.get("LOWER_VAL")
        lower_code = (c.get("LOWER_CODE") or "").strip().upper()
        upper_val = c.get("UPPER_VAL")
        upper_uom = (c.get("UPPER_UOM") or "FT").strip()
        name = c.get("NAME") or "Airspace"
        ident = c.get("IDENT") or ""

        lower_str = _format_airspace_alt(lower_val, c.get("LOWER_UOM"), lower_code, fallback="--")
        upper_str = _format_airspace_alt(upper_val, upper_uom, c.get("UPPER_CODE"), fallback="Unlim")

        entry = {
            "name": name,
            "class": cls or local_type or "SPECIAL",
            "local_type": local_type,
            "ident": ident,
            "lower": lower_str,
            "upper": upper_str,
            "lower_val": lower_val,
            "lower_code": lower_code,
        }

        if local_type == "MODE C" or not cls:
            special_notes.append(entry)
            continue

        if cls == "E" and local_type in ("CLASS_E5", "CLASS_E6"):
            overlying_shelves.append(entry)
        elif cls == "E" and local_type in ("CLASS_E3", "CLASS_E4"):
            special_notes.append(entry)
        elif cls in ("B", "C", "D", "E") and (lower_val == 0 or (lower_val is None and lower_code == "SFC")):
            surface_controlled.append(entry)
        elif cls in ("B", "C", "D", "E"):
            overlying_shelves.append(entry)
        else:
            special_notes.append(entry)

    laanc_likely_required = bool(uasfm_grids) or bool(surface_controlled)
    if degraded_reason:
        surface_summary = "Verify in Aloft Air Control (FAA lookup degraded)"
    elif surface_controlled:
        classes = ", ".join(sorted({f"Class {x['class']} ({x['ident'] or x['name']})" for x in surface_controlled}))
        surface_summary = f"Controlled Surface Airspace — {classes}"
    elif uasfm_grids:
        surface_summary = "Controlled Airspace Grid (UASFM Active)"
    else:
        surface_summary = "Class G (Uncontrolled Surface ≤ 400 ft AGL)"

    return {
        "status": "degraded" if degraded_reason else "ok",
        "degraded_reason": degraded_reason,
        "surface_summary": surface_summary,
        "laanc_likely_required": laanc_likely_required,
        "uasfm_ceiling_ft": min_uasfm_ceiling,
        "uasfm_grids": uasfm_grids,
        "surface_controlled": surface_controlled,
        "overlying_shelves": overlying_shelves,
        "special_notes": special_notes,
        "map_airspace": normalize_class_airspace_geojson(map_airspace),
        "map_uasfm": normalize_uasfm_geojson(map_uasfm),
        "aloft": {
            "url": ALOFT_URL,
            "copy_coords": coords_fmt["decimal"],
            "dms": coords_fmt["dms"],
            "instructions": "Copy coords → open Aloft Air Control → paste in search bar to verify map & request LAANC.",
        },
    }


def query_faa_airspace(lat: float, lon: float) -> dict[str, Any]:
    """Query FAA UASFM and Class Airspace ArcGIS services for (lat, lon)."""
    try:
        uasfm_attrs = _arcgis_point_query(
            UASFM_URL,
            lat,
            lon,
            "CEILING,UNIT,MAP_EFF,APT1_FAAID,APT1_ICAO,APT1_NAME,APT1_LAANC,AIRSPACE_1,APT2_FAAID,APT2_ICAO,APT2_NAME,APT2_LAANC,AIRSPACE_2",
        )
        time.sleep(0.25)
        class_attrs = _arcgis_point_query(
            CLASS_AIRSPACE_URL,
            lat,
            lon,
            "NAME,CLASS,LOWER_VAL,LOWER_UOM,LOWER_CODE,UPPER_VAL,UPPER_UOM,UPPER_CODE,IDENT,LOCAL_TYPE",
        )
    except Exception as exc:
        return parse_airspace_payload(lat, lon, [], [], degraded_reason=str(exc))

    map_class_raw: dict[str, Any] | None = None
    map_uasfm_raw: dict[str, Any] | None = None
    try:
        map_class_raw = _arcgis_bbox_geojson(
            CLASS_AIRSPACE_URL,
            lat,
            lon,
            delta_deg=0.28,
            out_fields="NAME,CLASS,LOWER_VAL,LOWER_UOM,LOWER_CODE,UPPER_VAL,UPPER_UOM,UPPER_CODE,IDENT,LOCAL_TYPE",
            where="CLASS IN ('B','C','D') OR (CLASS='E' AND LOWER_VAL=0)",
            max_records=80,
            max_allowable_offset=0.001,
        )
    except Exception:
        map_class_raw = None

    try:
        time.sleep(0.15)
        map_uasfm_raw = _arcgis_bbox_geojson(
            UASFM_URL,
            lat,
            lon,
            delta_deg=0.18,
            out_fields="CEILING,UNIT,APT1_ICAO,APT1_FAAID,APT1_NAME,APT1_LAANC,AIRSPACE_1",
            where="1=1",
            max_records=200,
            max_allowable_offset=0.0002,
        )
    except Exception:
        map_uasfm_raw = None

    return parse_airspace_payload(
        lat,
        lon,
        uasfm_attrs,
        class_attrs,
        map_airspace=map_class_raw,
        map_uasfm=map_uasfm_raw,
    )
