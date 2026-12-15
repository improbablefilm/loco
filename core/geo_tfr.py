"""FAA TFR geometry math, point-in-polygon detection, and US national categorization."""

from __future__ import annotations

import math
from typing import Any

from core.coords import haversine_nm


def point_in_ring(lon: float, lat: float, ring: list[list[float]]) -> bool:
    """Ray-casting point-in-polygon test for a single coordinate ring [[lon, lat], ...]."""
    if len(ring) < 3:
        return False
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        intersects = ((yi > lat) != (yj > lat)) and (
            lon < (xj - xi) * (lat - yi) / ((yj - yi) if (yj - yi) != 0 else 1e-12) + xi
        )
        if intersects:
            inside = not inside
        j = i
    return inside


def _point_in_polygon_coords(lon: float, lat: float, coords: list[list[list[float]]]) -> bool:
    if not coords:
        return False
    if not point_in_ring(lon, lat, coords[0]):
        return False
    # Subtract interior holes
    for hole in coords[1:]:
        if point_in_ring(lon, lat, hole):
            return False
    return True


def point_in_geometry(lon: float, lat: float, geometry: dict[str, Any] | None) -> bool:
    """Return True if (lon, lat) lies inside a GeoJSON Polygon or MultiPolygon."""
    if not geometry:
        return False
    gtype = geometry.get("type")
    coords = geometry.get("coordinates") or []
    if gtype == "Polygon":
        return _point_in_polygon_coords(lon, lat, coords)
    if gtype == "MultiPolygon":
        return any(_point_in_polygon_coords(lon, lat, poly) for poly in coords)
    return False


def _point_to_segment_distance_nm(lat: float, lon: float, a_lon: float, a_lat: float, b_lon: float, b_lat: float) -> float:
    """Compute shortest distance from (lat, lon) to segment A-B in nautical miles."""
    cos_lat = math.cos(math.radians(lat))
    ax = (a_lon - lon) * cos_lat * 60.0
    ay = (a_lat - lat) * 60.0
    bx = (b_lon - lon) * cos_lat * 60.0
    by = (b_lat - lat) * 60.0
    dx = bx - ax
    dy = by - ay
    denom = dx * dx + dy * dy
    if denom <= 1e-12:
        return haversine_nm(lat, lon, a_lat, a_lon)
    t = max(0.0, min(1.0, -(ax * dx + ay * dy) / denom))
    proj_lon = a_lon + t * (b_lon - a_lon)
    proj_lat = a_lat + t * (b_lat - a_lat)
    return haversine_nm(lat, lon, proj_lat, proj_lon)


def _iter_rings(geometry: dict[str, Any] | None):
    if not geometry:
        return
    gtype = geometry.get("type")
    coords = geometry.get("coordinates") or []
    if gtype == "Polygon":
        for ring in coords:
            yield ring
    elif gtype == "MultiPolygon":
        for poly in coords:
            for ring in poly:
                yield ring


def distance_to_geometry_nm(lat: float, lon: float, geometry: dict[str, Any] | None) -> float | None:
    """Return 0.0 if inside geometry, else minimum distance in NM to any ring edge."""
    if not geometry:
        return None
    if point_in_geometry(lon, lat, geometry):
        return 0.0
    best: float | None = None
    for ring in _iter_rings(geometry):
        if len(ring) < 2:
            continue
        for idx in range(len(ring) - 1):
            a_lon, a_lat = ring[idx][0], ring[idx][1]
            b_lon, b_lat = ring[idx + 1][0], ring[idx + 1][1]
            d = _point_to_segment_distance_nm(lat, lon, a_lon, a_lat, b_lon, b_lat)
            if best is None or d < best:
                best = d
    return round(best, 2) if best is not None else None


def classify_tfr_category(legal: str | None, title: str | None) -> str:
    txt = f"{legal or ''} {title or ''}".upper()
    if "SPACE" in txt or "LAUNCH" in txt:
        return "SPACE_OPS"
    if "THEME PARK" in txt or "PERMANENT" in txt:
        return "PERMANENT"
    if "STADIUM" in txt or "SPORT" in txt:
        return "STADIUM"
    if "HAZARD" in txt or "FIRE" in txt or "DISASTER" in txt or "EMERGENCY" in txt:
        return "HAZARD"
    if "VIP" in txt or "POTUS" in txt or "91.141" in txt:
        return "VIP"
    if "SECURITY" in txt or "99.7" in txt or "91.137" in txt:
        return "SECURITY"
    return "OTHER"


def _normalize_notam_id(raw: str | None) -> str:
    if not raw:
        return ""
    # e.g. '5/6914-1-FDC-F' -> '5/6914'
    return str(raw).strip().split("-", 1)[0]


def analyze_tfrs(
    lat: float,
    lon: float,
    wfs_geojson: dict[str, Any] | None,
    tfr_list: list[dict[str, Any]] | None = None,
    ops_radius_nm: float = 25.0,
    scope: str = "nationwide",
    regional_radius_nm: float = 150.0,
) -> dict[str, Any]:
    """Combine FAA WFS polygons and TFR JSON list, scoring ops radius, regional, and US national awareness."""
    scope_norm = (scope or "nationwide").strip().lower()
    meta_by_id: dict[str, dict[str, Any]] = {}
    if isinstance(tfr_list, list):
        for item in tfr_list:
            nid = _normalize_notam_id(item.get("notam_id"))
            if nid:
                meta_by_id[nid] = item

    seen_ids: set[str] = set()
    all_tfrs: list[dict[str, Any]] = []
    map_features_raw: list[dict[str, Any]] = []

    features = (wfs_geojson or {}).get("features") or []
    for feat in features:
        props = feat.get("properties") or {}
        geom = feat.get("geometry")
        raw_notam = props.get("NOTAM_KEY") or props.get("notam_id") or feat.get("id") or ""
        notam_id = _normalize_notam_id(raw_notam.replace("V_TFR_LOC.", ""))
        meta = meta_by_id.get(notam_id, {})

        state = (props.get("STATE") or meta.get("state") or "").upper()
        facility = (props.get("CNS_LOCATION_ID") or meta.get("facility") or "").upper()
        title = props.get("TITLE") or meta.get("description") or "Active TFR"
        legal = props.get("LEGAL") or meta.get("type") or ""
        category = classify_tfr_category(legal, title)

        dist_nm = distance_to_geometry_nm(lat, lon, geom)
        inside = dist_nm == 0.0
        in_ops = dist_nm is not None and dist_nm <= ops_radius_nm
        in_region = dist_nm is not None and dist_nm <= regional_radius_nm

        entry = {
            "notam_id": notam_id or str(props.get("GID") or "TFR"),
            "state": state,
            "facility": facility,
            "title": title,
            "legal": legal,
            "category": category,
            "last_modified": props.get("LAST_MODIFICATION_DATETIME") or meta.get("creation_date"),
            "inside": inside,
            "distance_nm": dist_nm,
            "in_ops_area": in_ops,
            "in_regional_area": in_region,
            "has_geometry": geom is not None,
        }
        all_tfrs.append(entry)
        if geom is not None and (in_ops or in_region):
            map_features_raw.append({
                "type": "Feature",
                "geometry": geom,
                "properties": {
                    "notam_id": entry["notam_id"],
                    "state": state,
                    "title": title,
                    "category": category,
                    "inside": inside,
                    "distance_nm": dist_nm,
                    "in_ops_area": in_ops,
                },
            })
        if notam_id:
            seen_ids.add(notam_id)

    # Include tabular TFRs that may be upcoming / without active WFS polygon yet
    for nid, meta in meta_by_id.items():
        if nid in seen_ids:
            continue
        state = (meta.get("state") or "").upper()
        facility = (meta.get("facility") or "").upper()
        desc = meta.get("description") or ""
        legal = meta.get("type") or ""
        all_tfrs.append({
            "notam_id": nid,
            "state": state,
            "facility": facility,
            "title": desc,
            "legal": legal,
            "category": classify_tfr_category(legal, desc),
            "last_modified": meta.get("creation_date"),
            "inside": False,
            "distance_nm": None,
            "in_ops_area": False,
            "in_regional_area": False,
            "has_geometry": False,
        })

    def _sort_key(item: dict[str, Any]) -> tuple[int, float, str]:
        return (
            0 if item["inside"] else 1,
            item["distance_nm"] if item["distance_nm"] is not None else 9999.0,
            str(item["notam_id"]),
        )

    ops_area = [t for t in all_tfrs if t["in_ops_area"]]
    ops_area.sort(key=_sort_key)

    regional_tfrs = [t for t in all_tfrs if t.get("in_regional_area")]
    regional_tfrs.sort(key=_sort_key)

    national_tfrs = sorted(all_tfrs, key=_sort_key)[:200]

    inside_any = any(t["inside"] for t in all_tfrs)
    within_buffer = any(t["distance_nm"] is not None and 0.0 < t["distance_nm"] <= 5.0 for t in all_tfrs)
    nearest_nm = min(
        (t["distance_nm"] for t in all_tfrs if t["distance_nm"] is not None),
        default=None,
    )

    return {
        "scope": scope_norm,
        "total_national_tfrs": len(all_tfrs),
        "ops_radius_nm": ops_radius_nm,
        "regional_radius_nm": regional_radius_nm,
        "inside_active_tfr": inside_any,
        "within_5nm_buffer": within_buffer,
        "nearest_tfr_nm": nearest_nm,
        "ops_area_tfrs": ops_area,
        "regional_tfrs": regional_tfrs,
        "national_tfrs": national_tfrs,
        "map_features": {
            "type": "FeatureCollection",
            "features": map_features_raw,
        },
    }
