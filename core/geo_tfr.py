"""FAA TFR geometry math, point-in-polygon detection, and US national categorization."""

from __future__ import annotations

import math
import time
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


def _find_related_notam(
    props: dict[str, Any],
    meta_by_id: dict[str, dict[str, Any]],
    seen_ids: set[str],
) -> tuple[str | None, str | None, str]:
    base_val = str(props.get("Base") or "").strip().upper()
    branch = str(props.get("Branch") or "").strip().upper()
    state_raw = str(props.get("State") or "").strip().upper()
    states = {s.strip() for s in state_raw.split(",") if s.strip()}

    best_nid: str | None = None
    best_desc = ""
    for nid, meta in meta_by_id.items():
        if nid in seen_ids:
            continue
        m_type = str(meta.get("type") or "").upper()
        m_fac = str(meta.get("facility") or "").strip().upper()
        m_state = str(meta.get("state") or "").strip().upper()
        m_desc = str(meta.get("description") or "")
        m_desc_u = m_desc.upper()
        if "SECURITY" not in m_type and "99.7" not in m_desc_u and "BORDER" not in m_desc_u:
            continue
        if m_fac and base_val and m_fac == base_val and m_state and m_state in states:
            best_nid = nid
            best_desc = m_desc
            break
        if "BORDER" in m_desc_u and branch == "CBP" and m_state and m_state in states:
            best_nid = nid
            best_desc = m_desc
            # keep looking for exact facility match first
    if best_nid:
        detail_url = f"https://tfr.faa.gov/tfr3/?page=detail_{best_nid.replace('/', '_')}"
        return best_nid, detail_url, best_desc
    return None, None, ""


def _normalize_security_records(
    lat: float,
    lon: float,
    nsufr_data: dict[str, Any] | None,
    meta_by_id: dict[str, dict[str, Any]],
    seen_ids: set[str],
    ops_radius_nm: float,
    regional_radius_nm: float,
    now_ms: int | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    if not nsufr_data:
        return [], []

    ref_ms = int(now_ms if now_ms is not None else time.time() * 1000)
    merged: dict[str, dict[str, Any]] = {}

    def _record_key(props: dict[str, Any], source: str) -> str:
        ident = str(props.get("FAA_ID") or props.get("NAME") or props.get("GLOBAL_ID") or props.get("OBJECTID") or "").strip()
        return f"{source}:{ident}"

    for item in nsufr_data.get("point_hits") or []:
        source = str(item.get("_source") or "nsufr")
        props = item.get("attributes") or item.get("properties") or item
        key = _record_key(props, source)
        if not key or key.endswith(":"):
            continue
        merged[key] = {"source": source, "props": dict(props), "geom": None, "point_hit": True}

    for feat in nsufr_data.get("bbox_features") or []:
        source = str(feat.get("_source") or (feat.get("properties") or {}).get("_source") or "nsufr")
        props = feat.get("properties") or feat.get("attributes") or {}
        geom = feat.get("geometry")
        key = _record_key(props, source)
        if not key or key.endswith(":"):
            continue
        if key in merged:
            merged[key]["geom"] = geom or merged[key]["geom"]
            merged[key]["props"] = {**props, **merged[key]["props"]}
        else:
            merged[key] = {"source": source, "props": dict(props), "geom": geom, "point_hit": False}

    entries: list[dict[str, Any]] = []
    map_features: list[dict[str, Any]] = []

    for rec in merged.values():
        source = rec["source"]
        props = rec["props"]
        geom = rec["geom"]
        point_hit = rec["point_hit"]

        if source == "part_time_nsufr" or ("ACTIVETIME" in props and "ENDTIME" in props):
            active_ms = props.get("ACTIVETIME")
            end_ms = props.get("ENDTIME")
            alert_ms = props.get("ALERTTIME")
            if isinstance(end_ms, (int, float)) and end_ms < ref_ms:
                continue
            is_active = isinstance(active_ms, (int, float)) and isinstance(end_ms, (int, float)) and (active_ms <= ref_ms <= end_ms)
            is_upcoming = isinstance(alert_ms, (int, float)) and isinstance(active_ms, (int, float)) and (alert_ms <= ref_ms < active_ms)
            if not is_active and not is_upcoming:
                continue
            upcoming = not is_active
        else:
            upcoming = False

        if source == "prohibited" or str(props.get("TYPE_CODE") or "").strip().upper() == "P":
            category = "PROHIBITED"
            notam_id = str(props.get("NAME") or props.get("OBJECTID") or "PROHIBITED").strip()
            proponent = "FAA Prohibited Area"
            floor_txt = "Surface"
            upper_val = props.get("UPPER_VAL")
            upper_uom = str(props.get("UPPER_UOM") or "FT").strip()
            upper_code = str(props.get("UPPER_CODE") or "MSL").strip()
            ceiling_txt = f"{upper_val} {upper_uom} {upper_code}".strip() if upper_val not in (None, "") else "Unlim"
            poc = "FAA / Controlling Agency (14 CFR § 91.133 — Flight Prohibited)"
            city = str(props.get("CITY") or "").strip()
            state = str(props.get("STATE") or "").strip().upper()
            title = f"Prohibited Area {notam_id}" + (f" — {city}, {state}" if city or state else "")
            legal = "14 CFR 91.133"
            related_notam, detail_url = None, None
        else:
            category = "SECURITY"
            notam_id = str(props.get("FAA_ID") or props.get("Facility") or props.get("Base") or "NSUFR").strip()
            prop_parts = [str(props.get("Proponent") or "").strip(), str(props.get("Branch") or "").strip()]
            proponent = " / ".join(p for p in prop_parts if p) or "DOD / DHS"
            floor_txt = str(props.get("Floor") or "Surface").strip()
            ceiling_txt = str(props.get("Ceiling") or "400' AGL").strip()
            poc = str(props.get("POC") or "").strip()
            state = str(props.get("State") or "").strip().upper()
            related_notam, detail_url, related_desc = _find_related_notam(props, meta_by_id, seen_ids)
            base_lbl = str(props.get("Base") or "").strip()
            fac_lbl = str(props.get("Facility") or "").strip()
            label_parts = [p for p in (base_lbl, fac_lbl) if p]
            title_base = " ".join(label_parts) or notam_id
            if related_desc:
                title = f"14 CFR § 99.7 NSUFR — {related_desc}"
            else:
                title = f"14 CFR § 99.7 National Security UAS Flight Restriction ({title_base})"
            if upcoming:
                title = f"[UPCOMING] {title}"
            legal = "14 CFR 99.7 SSI"

        inside_geom = bool(point_hit or (geom is not None and point_in_geometry(lon, lat, geom)))
        inside = inside_geom and not upcoming
        dist_nm = 0.0 if inside_geom else (distance_to_geometry_nm(lat, lon, geom) if geom is not None else None)
        in_ops = inside or (dist_nm is not None and dist_nm <= ops_radius_nm)
        in_region = inside or (dist_nm is not None and dist_nm <= regional_radius_nm)

        entry = {
            "notam_id": notam_id,
            "state": state,
            "facility": str(props.get("Base") or "").strip().upper(),
            "title": title,
            "legal": legal,
            "category": category,
            "last_modified": None,
            "inside": inside,
            "distance_nm": dist_nm,
            "in_ops_area": in_ops,
            "in_regional_area": in_region,
            "has_geometry": geom is not None,
            "is_nsufr": True,
            "upcoming": upcoming,
            "proponent": proponent,
            "floor": floor_txt,
            "ceiling": ceiling_txt,
            "poc": poc,
            "related_notam": related_notam,
            "detail_url": detail_url,
        }
        entries.append(entry)

        if geom is not None and (in_ops or in_region):
            map_features.append({
                "type": "Feature",
                "geometry": geom,
                "properties": {
                    "notam_id": notam_id,
                    "state": state,
                    "title": title,
                    "category": category,
                    "inside": inside,
                    "distance_nm": dist_nm,
                    "in_ops_area": in_ops,
                    "is_nsufr": True,
                    "upcoming": upcoming,
                    "proponent": proponent,
                    "floor": floor_txt,
                    "ceiling": ceiling_txt,
                    "poc": poc,
                    "related_notam": related_notam,
                    "detail_url": detail_url,
                },
            })

    return entries, map_features


def analyze_tfrs(
    lat: float,
    lon: float,
    wfs_geojson: dict[str, Any] | None,
    tfr_list: list[dict[str, Any]] | None = None,
    ops_radius_nm: float = 25.0,
    scope: str = "nationwide",
    regional_radius_nm: float = 150.0,
    nsufr_data: dict[str, Any] | None = None,
    now_ms: int | None = None,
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

    # Merge official FAA 14 CFR 99.7 NSUFR & Prohibited Areas polygons/hits
    nsufr_entries, nsufr_map_features = _normalize_security_records(
        lat,
        lon,
        nsufr_data,
        meta_by_id,
        seen_ids,
        ops_radius_nm,
        regional_radius_nm,
        now_ms=now_ms,
    )
    all_tfrs.extend(nsufr_entries)
    map_features_raw.extend(nsufr_map_features)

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

    active_nsufr_hits = [t for t in all_tfrs if t.get("inside") and t.get("is_nsufr")]
    inside_nsufr = bool(active_nsufr_hits)
    inside_any = any(t["inside"] for t in all_tfrs)
    within_buffer = any(t["distance_nm"] is not None and 0.0 < t["distance_nm"] <= 5.0 and not t.get("upcoming") for t in all_tfrs)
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
        "inside_nsufr": inside_nsufr,
        "active_nsufr_hits": active_nsufr_hits,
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
