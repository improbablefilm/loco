"""Six deterministic parallel collector agents with SQLite-backed TTL caching."""

from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any

from core import db
from core.airspace import query_faa_airspace
from core.coords import bearing_cardinal, compass_bearing_deg, haversine_nm
from core.geo_tfr import analyze_tfrs
from core.metar_parser import normalize_awc_metar
from core.taf_parser import normalize_awc_taf

USER_AGENT = os.environ.get("LOCO_USER_AGENT", "ImprobableFilm-LOCO/1.0 (shot@improbablefilm.com)")

TFR_WFS_URL = (
    "https://tfr.faa.gov/geoserver/TFR/ows"
    "?service=WFS&version=1.1.0&request=GetFeature"
    "&typeName=TFR:V_TFR_LOC&outputFormat=application/json&srsName=EPSG:4326"
)
TFR_LIST_URL = "https://tfr.faa.gov/tfrapi/exportTfrList"
NSUFR_URL = "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/DoD_Mar_13/FeatureServer/0/query"
PART_TIME_NSUFR_URL = (
    "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/"
    "Part_Time_National_Security_UAS_Flight_Restrictions/FeatureServer/0/query"
)
PROHIBITED_URL = "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/Prohibited_Areas/FeatureServer/0/query"


class TTLCache:
    """Thread-safe in-memory TTL cache optionally backed by SQLite api_cache."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._store: dict[str, tuple[float, Any]] = {}

    def get(self, key: str, persist: bool = False) -> Any | None:
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry:
                expires_at, val = entry
                if now < expires_at:
                    return val
                del self._store[key]
        if persist:
            try:
                val = db.cache_get(key)
                if val is not None:
                    with self._lock:
                        self._store[key] = (time.monotonic() + 60.0, val)
                    return val
            except Exception:
                return None
        return None

    def set(self, key: str, value: Any, ttl_seconds: float, persist: bool = False) -> None:
        with self._lock:
            self._store[key] = (time.monotonic() + ttl_seconds, value)
        if persist:
            try:
                db.cache_set(key, value, ttl_seconds)
            except Exception:
                pass

    def clear(self) -> None:
        with self._lock:
            self._store.clear()
        try:
            db.cache_clear()
        except Exception:
            pass


CACHE = TTLCache()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def http_get_json(url: str, timeout: int = 10, extra_headers: dict[str, str] | None = None) -> Any:
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if resp.status == 204:
            return []
        raw = resp.read().decode("utf-8", errors="replace").strip()
        if not raw:
            return []
        return json.loads(raw)


def _cached_fetch(key: str, ttl: float, force_refresh: bool, fn, persist: bool = False) -> tuple[Any, bool]:
    if not force_refresh:
        hit = CACHE.get(key, persist=persist)
        if hit is not None:
            return hit, True
    val = fn()
    CACHE.set(key, val, ttl, persist=persist)
    return val, False


def _compare_stations(primary: dict[str, Any] | None, secondary: dict[str, Any] | None) -> dict[str, Any] | None:
    if not primary or not secondary:
        return None
    notes: list[str] = []
    if primary.get("flight_category") != secondary.get("flight_category"):
        notes.append(
            f"Flight category differs: {primary['icao']} is {primary.get('flight_category')} vs {secondary['icao']} {secondary.get('flight_category')}"
        )
    p_vis, s_vis = primary.get("visib_sm"), secondary.get("visib_sm")
    if p_vis is not None and s_vis is not None and abs(p_vis - s_vis) >= 2.0:
        notes.append(f"Visibility spread: {primary['icao']} {p_vis:g} SM vs {secondary['icao']} {s_vis:g} SM")

    p_w, s_w = primary.get("wind_speed_kt"), secondary.get("wind_speed_kt")
    if p_w is not None and s_w is not None and abs(p_w - s_w) >= 5:
        notes.append(f"Wind delta: {primary['icao']} {p_w} kt vs {secondary['icao']} {s_w} kt")

    p_g, s_g = primary.get("wind_gust_kt"), secondary.get("wind_gust_kt")
    if (s_g or 0) > (p_g or 0):
        notes.append(f"Secondary reports gusts to {s_g} kt ({secondary['icao']})")

    p_c, s_c = primary.get("ceiling_ft"), secondary.get("ceiling_ft")
    if p_c is not None and s_c is not None and abs(p_c - s_c) >= 1000:
        notes.append(f"Ceiling delta: {primary['icao']} {p_c:,} ft vs {secondary['icao']} {s_c:,} ft")

    return {
        "aligned": len(notes) == 0,
        "notes": notes if notes else [f"{primary['icao']} and {secondary['icao']} conditions are closely aligned."],
    }


def collect_metar_and_stations(
    lat: float,
    lon: float,
    preferred_icao: str | None = None,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Collector 1: Discover nearest METAR stations, fetch 12-hr history, and compare primary vs secondary."""
    pref = (preferred_icao or "").strip().upper() or None
    cache_key = f"metar:{round(lat, 3)}:{round(lon, 3)}:{pref or ''}"

    def _fetch():
        discovered: list[dict[str, Any]] = []
        for delta in (0.6, 1.2, 2.0):
            bbox = f"{lat - delta:.4f},{lon - delta:.4f},{lat + delta:.4f},{lon + delta:.4f}"
            url = f"https://aviationweather.gov/api/data/metar?bbox={bbox}&format=json"
            payload = http_get_json(url, timeout=10)
            if isinstance(payload, list) and len(payload) >= 2:
                discovered = payload
                break
            if isinstance(payload, list) and payload:
                discovered = payload

        by_icao: dict[str, dict[str, Any]] = {}
        for item in discovered:
            norm = normalize_awc_metar(item)
            icao = norm["icao"]
            s_lat = norm.get("lat")
            s_lon = norm.get("lon")
            if s_lat is not None and s_lon is not None:
                norm["distance_nm"] = round(haversine_nm(lat, lon, s_lat, s_lon), 1)
                norm["bearing_cardinal"] = bearing_cardinal(compass_bearing_deg(lat, lon, s_lat, s_lon))
            else:
                norm["distance_nm"] = 0.0 if icao == pref else 999.0
                norm["bearing_cardinal"] = ""
            if icao not in by_icao:
                by_icao[icao] = norm

        if pref and pref not in by_icao:
            direct = http_get_json(f"https://aviationweather.gov/api/data/metar?ids={urllib.parse.quote(pref)}&format=json", timeout=10)
            if isinstance(direct, list) and direct:
                norm = normalize_awc_metar(direct[0])
                s_lat, s_lon = norm.get("lat"), norm.get("lon")
                norm["distance_nm"] = round(haversine_nm(lat, lon, s_lat, s_lon), 1) if (s_lat is not None and s_lon is not None) else 0.0
                norm["bearing_cardinal"] = bearing_cardinal(compass_bearing_deg(lat, lon, s_lat, s_lon)) if (s_lat is not None and s_lon is not None) else ""
                by_icao[pref] = norm

        stations_ranked = sorted(by_icao.values(), key=lambda x: x["distance_nm"])
        if pref and pref in by_icao:
            stations_ranked = [by_icao[pref]] + [s for s in stations_ranked if s["icao"] != pref]

        primary = stations_ranked[0] if stations_ranked else None
        secondary = stations_ranked[1] if len(stations_ranked) > 1 else None

        history: list[dict[str, Any]] = []
        if primary:
            hist_url = f"https://aviationweather.gov/api/data/metar?ids={urllib.parse.quote(primary['icao'])}&hours=12&format=json"
            hist_payload = http_get_json(hist_url, timeout=10)
            if isinstance(hist_payload, list):
                history = [normalize_awc_metar(h) for h in hist_payload]
                history.sort(key=lambda x: x.get("obs_time_iso") or "", reverse=True)

        return {
            "primary": primary,
            "secondary": secondary,
            "nearby_stations": [
                {
                    "icao": s["icao"],
                    "name": s.get("name"),
                    "distance_nm": s["distance_nm"],
                    "bearing_cardinal": s.get("bearing_cardinal", ""),
                    "flight_category": s.get("flight_category"),
                    "visib_sm": s.get("visib_sm"),
                    "wind_speed_kt": s.get("wind_speed_kt"),
                    "wind_gust_kt": s.get("wind_gust_kt"),
                    "ceiling_ft": s.get("ceiling_ft"),
                }
                for s in stations_ranked[:6]
            ],
            "history": history[:15],
            "comparison": _compare_stations(primary, secondary),
        }

    data, cached = _cached_fetch(cache_key, 300.0, force_refresh, _fetch)
    return {"data": data, "cached": cached}


def collect_taf(
    lat: float,
    lon: float,
    preferred_icao: str | None = None,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Collector 2: Fetch TAF for primary station or nearest TAF-issuing airport."""
    pref = (preferred_icao or "").strip().upper() or None
    cache_key = f"taf:{round(lat, 3)}:{round(lon, 3)}:{pref or ''}"

    def _fetch():
        candidates: list[dict[str, Any]] = []
        if pref:
            res = http_get_json(f"https://aviationweather.gov/api/data/taf?ids={urllib.parse.quote(pref)}&format=json", timeout=10)
            if isinstance(res, list) and res:
                candidates = res

        if not candidates:
            for delta in (1.0, 2.0):
                bbox = f"{lat - delta:.4f},{lon - delta:.4f},{lat + delta:.4f},{lon + delta:.4f}"
                res = http_get_json(f"https://aviationweather.gov/api/data/taf?bbox={bbox}&format=json", timeout=10)
                if isinstance(res, list) and res:
                    candidates = res
                    break

        if not candidates:
            return {"taf": None, "nearest_note": "No active TAF found within 120 NM."}

        normalized: list[dict[str, Any]] = []
        for item in candidates:
            t = normalize_awc_taf(item)
            t_lat, t_lon = t.get("lat"), t.get("lon")
            if t_lat is not None and t_lon is not None:
                t["distance_nm"] = round(haversine_nm(lat, lon, t_lat, t_lon), 1)
                t["bearing_cardinal"] = bearing_cardinal(compass_bearing_deg(lat, lon, t_lat, t_lon))
            else:
                t["distance_nm"] = 999.0
                t["bearing_cardinal"] = ""
            normalized.append(t)

        normalized.sort(key=lambda x: x["distance_nm"])
        chosen = normalized[0]
        if pref and chosen["icao"] == pref:
            note = f"Station TAF ({chosen['icao']})"
        else:
            note = f"Nearest TAF station: {chosen['icao']} ({chosen['distance_nm']} NM {chosen['bearing_cardinal']})"
        return {"taf": chosen, "nearest_note": note}

    data, cached = _cached_fetch(cache_key, 900.0, force_refresh, _fetch)
    return {"data": data, "cached": cached}


def _parse_nws_wind_kt(wind_str: str | None) -> tuple[int | None, int | None]:
    if not wind_str:
        return None, None
    nums = [int(n) for n in re.findall(r"\d+", wind_str)]
    if not nums:
        return None, None
    if len(nums) == 1:
        return round(nums[0] * 0.868976), None
    return round(nums[0] * 0.868976), round(nums[-1] * 0.868976)


def collect_nws_point(lat: float, lon: float, force_refresh: bool = False) -> dict[str, Any]:
    """Collector 3: NWS hyper-local point forecast & active alerts for exact coordinates."""
    cache_key = f"nws_v2:{round(lat, 3)}:{round(lon, 3)}"

    def _fetch():
        headers = {"Accept": "application/geo+json"}
        try:
            pt = http_get_json(f"https://api.weather.gov/points/{lat:.4f},{lon:.4f}", timeout=10, extra_headers=headers)
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return {
                    "status": "outside_us",
                    "outside_us_coverage": True,
                    "http_status": 404,
                    "location_name": f"{lat:.4f}, {lon:.4f}",
                    "grid_office": None,
                    "time_zone": None,
                    "hourly": [],
                    "alerts": [],
                    "error": "Outside US NWS coverage area (HTTP 404)",
                }
            raise
        props = pt.get("properties") or {}
        hourly_url = props.get("forecastHourly")
        rel = (props.get("relativeLocation") or {}).get("properties") or {}
        city = rel.get("city")
        state = rel.get("state")

        hourly_periods: list[dict[str, Any]] = []
        if hourly_url:
            hr = http_get_json(hourly_url, timeout=10, extra_headers=headers)
            for p in (hr.get("properties") or {}).get("periods", [])[:12]:
                spd_kt, max_kt = _parse_nws_wind_kt(p.get("windSpeed"))
                pop = (p.get("probabilityOfPrecipitation") or {}).get("value")
                hourly_periods.append({
                    "start_time": p.get("startTime"),
                    "temp_f": p.get("temperature"),
                    "wind_speed_raw": p.get("windSpeed"),
                    "wind_speed_kt": spd_kt,
                    "wind_gust_kt": max_kt,
                    "wind_dir": p.get("windDirection"),
                    "pop_pct": pop if pop is not None else 0,
                    "rh_pct": (p.get("relativeHumidity") or {}).get("value"),
                    "short_forecast": p.get("shortForecast"),
                    "is_daytime": p.get("isDaytime"),
                })

        alerts_payload = http_get_json(
            f"https://api.weather.gov/alerts/active?point={lat:.4f},{lon:.4f}",
            timeout=10,
            extra_headers=headers,
        )
        alerts = []
        for f in alerts_payload.get("features") or []:
            ap = f.get("properties") or {}
            alerts.append({
                "event": ap.get("event"),
                "severity": ap.get("severity"),
                "headline": ap.get("headline"),
                "expires": ap.get("expires"),
            })

        return {
            "status": "ok",
            "location_name": f"{city}, {state}" if city and state else f"{lat:.4f}, {lon:.4f}",
            "grid_office": props.get("gridId"),
            "time_zone": props.get("timeZone"),
            "hourly": hourly_periods,
            "alerts": alerts,
        }

    data, cached = _cached_fetch(cache_key, 600.0, force_refresh, _fetch, persist=True)
    return {"data": data, "cached": cached}


def collect_winds_aloft(lat: float, lon: float, force_refresh: bool = False) -> dict[str, Any]:
    """Collector 6: Low-level boundary layer winds aloft (80m, 120m, 180m AGL) & shear check."""
    cache_key = f"aloft:{round(lat, 3)}:{round(lon, 3)}"

    def _fetch():
        url = (
            f"https://api.open-meteo.com/v1/forecast?latitude={lat:.4f}&longitude={lon:.4f}"
            "&hourly=wind_speed_10m,wind_speed_80m,wind_speed_120m,wind_speed_180m,"
            "wind_direction_80m,wind_direction_120m,wind_gusts_10m"
            "&wind_speed_unit=kn&forecast_days=1&timezone=GMT"
        )
        payload = http_get_json(url, timeout=10)
        hr = payload.get("hourly") or {}
        times = hr.get("time") or []
        if not times:
            return {"status": "degraded", "error": "No hourly wind profile returned", "hourly": []}

        now_hour_prefix = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:00")
        start_idx = 0
        for idx, t in enumerate(times):
            if t >= now_hour_prefix:
                start_idx = idx
                break

        s10 = hr.get("wind_speed_10m") or []
        s80 = hr.get("wind_speed_80m") or []
        s120 = hr.get("wind_speed_120m") or []
        s180 = hr.get("wind_speed_180m") or []
        d80 = hr.get("wind_direction_80m") or []
        d120 = hr.get("wind_direction_120m") or []
        g10 = hr.get("wind_gusts_10m") or []

        def _val(arr, i):
            if i < len(arr) and arr[i] is not None:
                return round(float(arr[i]), 1)
            return None

        rows = []
        for idx in range(start_idx, min(len(times), start_idx + 6)):
            w10 = _val(s10, idx)
            w80 = _val(s80, idx)
            w120 = _val(s120, idx)
            w180 = _val(s180, idx)
            dir120 = int(round(float(d120[idx]))) if idx < len(d120) and d120[idx] is not None else None
            dir80 = int(round(float(d80[idx]))) if idx < len(d80) and d80[idx] is not None else None
            gust10 = _val(g10, idx)
            ratio = round((w120 or 0.0) / max(1.0, w10 or 0.0), 2) if w120 is not None else 1.0
            rows.append({
                "time_utc": times[idx] + "Z",
                "surface_10m_kt": w10,
                "gust_10m_kt": gust10,
                "alt_80m_kt": w80,
                "alt_120m_kt": w120,
                "alt_180m_kt": w180,
                "dir_80m_deg": dir80,
                "dir_120m_deg": dir120,
                "shear_ratio": ratio,
            })

        cur = rows[0] if rows else {}
        w10_c = cur.get("surface_10m_kt") or 0.0
        w120_c = cur.get("alt_120m_kt") or 0.0
        max_aloft = max((x for x in (cur.get("alt_80m_kt"), cur.get("alt_120m_kt"), cur.get("alt_180m_kt")) if x is not None), default=None)
        shear_ratio = cur.get("shear_ratio") or 1.0
        shear_warning = (w120_c >= 12.0 and shear_ratio >= 1.5) or ((w120_c - w10_c) >= 10.0)

        return {
            "status": "ok",
            "source": "Open-Meteo Boundary Layer (10m/80m/120m/180m)",
            "surface_10m_kt": cur.get("surface_10m_kt"),
            "gust_10m_kt": cur.get("gust_10m_kt"),
            "alt_80m_kt": cur.get("alt_80m_kt"),
            "alt_120m_kt": cur.get("alt_120m_kt"),
            "alt_180m_kt": cur.get("alt_180m_kt"),
            "dir_120m_deg": cur.get("dir_120m_deg"),
            "max_aloft_kt": max_aloft,
            "shear_ratio": shear_ratio,
            "shear_warning": shear_warning,
            "hourly": rows,
        }

    data, cached = _cached_fetch(cache_key, 900.0, force_refresh, _fetch, persist=True)
    return {"data": data, "cached": cached}


def _fetch_nsufr_data(lat: float, lon: float, force_refresh: bool = False) -> dict[str, Any]:
    """Query official FAA ArcGIS NSUFR (14 CFR 99.7), Part-Time NSUFR, and Prohibited Areas."""
    cache_key = f"nsufr_v1:{round(lat, 4)}:{round(lon, 4)}"

    def _query_all() -> dict[str, Any]:
        layers = [
            ("nsufr", NSUFR_URL, "OBJECTID,FAA_ID,Proponent,Branch,Base,Facility,Airspace,Reason,State,POC,Floor,Ceiling"),
            ("part_time_nsufr", PART_TIME_NSUFR_URL, "OBJECTID,FAA_ID,Proponent,Branch,Base,Facility,Airspace,Reason,State,POC,Floor,Ceiling,ALERTTIME,ACTIVETIME,ENDTIME,ALERTYPE"),
            ("prohibited", PROHIBITED_URL, "OBJECTID,GLOBAL_ID,NAME,TYPE_CODE,CITY,STATE,UPPER_VAL,UPPER_UOM,UPPER_CODE"),
        ]
        delta_deg = 0.42
        geom_env = f"{lon - delta_deg},{lat - delta_deg},{lon + delta_deg},{lat + delta_deg}"
        point_hits: list[dict[str, Any]] = []
        bbox_features: list[dict[str, Any]] = []

        def _fetch_point(spec: tuple[str, str, str]) -> list[dict[str, Any]]:
            source, url_base, fields = spec
            params = urllib.parse.urlencode({
                "geometry": f"{lon},{lat}",
                "geometryType": "esriGeometryPoint",
                "inSR": "4326",
                "spatialRel": "esriSpatialRelIntersects",
                "outFields": fields,
                "returnGeometry": "false",
                "f": "json",
            })
            data = http_get_json(f"{url_base}?{params}", timeout=10)
            out: list[dict[str, Any]] = []
            for feat in (data.get("features") or []):
                attrs = feat.get("attributes") or {}
                attrs["_source"] = source
                out.append({"_source": source, "attributes": attrs})
            return out

        def _fetch_bbox(spec: tuple[str, str, str]) -> list[dict[str, Any]]:
            source, url_base, fields = spec
            params = urllib.parse.urlencode({
                "f": "geojson",
                "geometry": geom_env,
                "geometryType": "esriGeometryEnvelope",
                "inSR": "4326",
                "outSR": "4326",
                "spatialRel": "esriSpatialRelIntersects",
                "outFields": fields,
                "returnGeometry": "true",
                "geometryPrecision": "4",
                "maxAllowableOffset": "0.0005",
                "resultRecordCount": "80",
            })
            data = http_get_json(f"{url_base}?{params}", timeout=12)
            out: list[dict[str, Any]] = []
            for feat in (data.get("features") or []):
                if not isinstance(feat, dict) or not feat.get("geometry"):
                    continue
                feat_copy = dict(feat)
                feat_copy["_source"] = source
                out.append(feat_copy)
            return out

        with ThreadPoolExecutor(max_workers=6) as pool:
            futs_pt = [pool.submit(_fetch_point, spec) for spec in layers]
            futs_bb = [pool.submit(_fetch_bbox, spec) for spec in layers]
            for fut in futs_pt:
                try:
                    point_hits.extend(fut.result())
                except Exception:
                    pass
            for fut in futs_bb:
                try:
                    bbox_features.extend(fut.result())
                except Exception:
                    pass

        return {"point_hits": point_hits, "bbox_features": bbox_features}

    data, _ = _cached_fetch(cache_key, 1800.0, force_refresh, _query_all, persist=True)
    return data if isinstance(data, dict) else {"point_hits": [], "bbox_features": []}


def collect_tfrs(lat: float, lon: float, force_refresh: bool = False) -> dict[str, Any]:
    """Collector 4: FAA WFS GeoJSON + TFR list + official 14 CFR 99.7 NSUFR & Prohibited Areas."""

    def _fetch_raw_feeds():
        wfs = None
        tfr_list = None
        errors: list[str] = []
        try:
            wfs = http_get_json(TFR_WFS_URL, timeout=12)
        except Exception as exc:
            errors.append(f"WFS: {exc}")
        try:
            tfr_list = http_get_json(TFR_LIST_URL, timeout=10)
        except Exception as exc:
            errors.append(f"List: {exc}")
        return {"wfs": wfs, "list": tfr_list, "errors": errors}

    with ThreadPoolExecutor(max_workers=2) as pool:
        fut_raw = pool.submit(_cached_fetch, "tfr_national_feeds", 300.0, force_refresh, _fetch_raw_feeds, True)
        fut_nsufr = pool.submit(_fetch_nsufr_data, lat, lon, force_refresh)
        raw_feeds, cached = fut_raw.result()
        try:
            nsufr_data = fut_nsufr.result()
        except Exception:
            nsufr_data = {"point_hits": [], "bbox_features": []}

    wfs = raw_feeds.get("wfs")
    tfr_list = raw_feeds.get("list")
    errors = raw_feeds.get("errors") or []
    has_nsufr = bool((nsufr_data or {}).get("point_hits") or (nsufr_data or {}).get("bbox_features"))

    scope = (os.environ.get("LOCO_SCOPE") or "nationwide").strip().lower()
    if wfs is None and tfr_list is None and not has_nsufr:
        return {
            "data": {
                "feed_status": "error",
                "error": "; ".join(errors) or "TFR feeds unreachable",
                "scope": scope,
                "total_national_tfrs": 0,
                "ops_radius_nm": 25.0,
                "regional_radius_nm": 150.0,
                "inside_active_tfr": False,
                "inside_nsufr": False,
                "active_nsufr_hits": [],
                "within_5nm_buffer": False,
                "nearest_tfr_nm": None,
                "ops_area_tfrs": [],
                "regional_tfrs": [],
                "national_tfrs": [],
            },
            "cached": cached,
        }

    analyzed = analyze_tfrs(lat, lon, wfs, tfr_list, ops_radius_nm=25.0, scope=scope, nsufr_data=nsufr_data)
    analyzed["feed_status"] = "degraded" if errors else "ok"
    if errors:
        analyzed["error"] = "; ".join(errors)
    return {"data": analyzed, "cached": cached}


def collect_airspace(lat: float, lon: float, force_refresh: bool = False) -> dict[str, Any]:
    """Collector 5: FAA UASFM & Class Airspace query + Aloft handoff."""
    cache_key = f"airspace_v2:{round(lat, 4)}:{round(lon, 4)}"
    if not force_refresh:
        hit = CACHE.get(cache_key, persist=True)
        if hit is not None:
            return {"data": hit, "cached": True}
    data = query_faa_airspace(lat, lon)
    ttl = 3600.0 if data.get("status") == "ok" else 30.0
    CACHE.set(cache_key, data, ttl, persist=(data.get("status") == "ok"))
    return {"data": data, "cached": False}


def run_all_collectors(
    lat: float,
    lon: float,
    preferred_icao: str | None = None,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Run all 6 deterministic collector agents concurrently with fault isolation."""
    specs = {
        "metar": lambda: collect_metar_and_stations(lat, lon, preferred_icao=preferred_icao, force_refresh=force_refresh),
        "taf": lambda: collect_taf(lat, lon, preferred_icao=preferred_icao, force_refresh=force_refresh),
        "nws": lambda: collect_nws_point(lat, lon, force_refresh=force_refresh),
        "aloft": lambda: collect_winds_aloft(lat, lon, force_refresh=force_refresh),
        "tfr": lambda: collect_tfrs(lat, lon, force_refresh=force_refresh),
        "airspace": lambda: collect_airspace(lat, lon, force_refresh=force_refresh),
    }

    results: dict[str, Any] = {}
    agent_status: dict[str, dict[str, Any]] = {}

    def _run_one(name: str, fn):
        t0 = time.monotonic()
        try:
            out = fn()
            ms = round((time.monotonic() - t0) * 1000)
            payload = out["data"]
            st = "ok"
            err = None
            if isinstance(payload, dict):
                if payload.get("status") == "outside_us":
                    st = "degraded"
                    err = "Outside US NWS coverage"
                elif payload.get("status") == "degraded" or payload.get("feed_status") == "degraded":
                    st = "degraded"
                    err = payload.get("degraded_reason") or payload.get("error")
                elif payload.get("feed_status") == "error":
                    st = "error"
                    err = payload.get("error")
            return name, payload, {
                "status": st,
                "cached": bool(out.get("cached")),
                "latency_ms": ms,
                "fetched_at": _utc_now_iso(),
                "error": err,
            }
        except Exception as exc:
            ms = round((time.monotonic() - t0) * 1000)
            return name, None, {
                "status": "error",
                "cached": False,
                "latency_ms": ms,
                "fetched_at": _utc_now_iso(),
                "error": str(exc),
            }

    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(_run_one, k, fn) for k, fn in specs.items()]
        for fut in futures:
            name, payload, meta = fut.result()
            results[name] = payload
            agent_status[name] = meta

    return {
        "results": results,
        "agent_status": agent_status,
        "generated_at": _utc_now_iso(),
    }
