"""Deterministic METAR raw text parser and AviationWeather.gov JSON normalizer."""

from __future__ import annotations

import re
from datetime import datetime, timezone
from fractions import Fraction
from typing import Any

WX_TOKENS = {
    "RA": "Rain",
    "DZ": "Drizzle",
    "SN": "Snow",
    "TS": "Thunderstorm",
    "SH": "Showers",
    "FG": "Fog",
    "BR": "Mist",
    "HZ": "Haze",
    "FU": "Smoke",
    "VA": "Volcanic Ash",
    "DU": "Dust",
    "SA": "Sand",
    "SQ": "Squalls",
    "FC": "Funnel Cloud",
    "FZ": "Freezing",
    "BL": "Blowing",
    "VC": "In Vicinity",
    "GR": "Hail",
    "GS": "Small Hail",
    "PL": "Ice Pellets",
    "UP": "Unknown Precip",
    "BC": "Patchy",
    "MI": "Shallow",
    "PR": "Partial",
    "DR": "Low Drifting",
}

_WIND_RE = re.compile(r"^(?:(VRB)|(\d{3}))(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)$")
_VAR_WIND_RE = re.compile(r"^(\d{3})V(\d{3})$")
_CLOUD_RE = re.compile(r"^(FEW|SCT|BKN|OVC|VV)(\d{3}|///)(CB|TCU)?$")
_CLEAR_CLOUD = {"SKC", "CLR", "NSC", "NCD", "CAVOK"}
_TEMP_RE = re.compile(r"^(M?\d{2})/(M?\d{2}|//)?$")
_ALTIM_RE = re.compile(r"^([AQ])(\d{4})$")
_TIME_RE = re.compile(r"^(\d{2})(\d{2})(\d{2})Z$")


def decode_wx_string(wx: str | None) -> list[str]:
    """Convert raw METAR/TAF weather string (e.g. '-TSRA BR') into plain-English labels."""
    if not wx:
        return []
    out: list[str] = []
    for token in wx.strip().split():
        prefix = ""
        rest = token
        if rest.startswith("+"):
            prefix = "Heavy "
            rest = rest[1:]
        elif rest.startswith("-"):
            prefix = "Light "
            rest = rest[1:]
        elif rest.startswith("VC"):
            prefix = "Vicinity "
            rest = rest[2:]
        parts: list[str] = []
        i = 0
        while i < len(rest):
            chunk = rest[i : i + 2]
            if chunk in WX_TOKENS:
                parts.append(WX_TOKENS[chunk])
            else:
                parts.append(chunk)
            i += 2
        if parts:
            out.append((prefix + " ".join(parts)).strip())
    return out


def parse_visib_value(val: Any) -> tuple[float | None, str, str | None]:
    """Parse visibility from numeric or string form into (miles, qualifier, raw_str)."""
    if val is None or val == "":
        return None, "=", ""
    if isinstance(val, (int, float)):
        fval = float(val)
        return fval, "=", f"{val:g} SM" if isinstance(val, float) else f"{val} SM"

    s = str(val).strip().upper()
    if not s:
        return None, "=", ""
    if s == "CAVOK":
        return 10.0, ">", "CAVOK (>6 SM)"

    qualifier = "="
    clean = s
    if clean.startswith("P"):
        qualifier = ">"
        clean = clean[1:]
    elif clean.startswith("M"):
        qualifier = "<"
        clean = clean[1:]
    elif clean.endswith("+"):
        qualifier = ">"
        clean = clean[:-1]

    if clean.endswith("SM"):
        clean = clean[:-2].strip()

    try:
        if " " in clean and "/" in clean:
            whole_s, frac_s = clean.split(None, 1)
            miles = float(int(whole_s) + Fraction(frac_s))
        elif "/" in clean:
            miles = float(Fraction(clean))
        else:
            miles = float(clean)
        return round(miles, 3), qualifier, s
    except Exception:
        return None, "=", s


def compute_flight_category(visib_sm: float | None, ceiling_ft: int | None) -> str:
    """Determine FAA flight category (LIFR, IFR, MVFR, VFR)."""
    vis_cat = 3
    if visib_sm is not None:
        if visib_sm < 1.0:
            vis_cat = 0
        elif visib_sm < 3.0:
            vis_cat = 1
        elif visib_sm <= 5.0:
            vis_cat = 2

    ceil_cat = 3
    if ceiling_ft is not None:
        if ceiling_ft < 500:
            ceil_cat = 0
        elif ceiling_ft < 1000:
            ceil_cat = 1
        elif ceiling_ft <= 3000:
            ceil_cat = 2

    cats = ["LIFR", "IFR", "MVFR", "VFR"]
    return cats[min(vis_cat, ceil_cat)]


def _parse_signed_temp(token: str | None) -> float | None:
    if not token or token == "//":
        return None
    if token.startswith("M"):
        return -float(int(token[1:]))
    return float(int(token))


def _summarize_clouds(layers: list[dict[str, Any]]) -> tuple[int | None, int | None]:
    ceiling_ft: int | None = None
    lowest_sct_plus: int | None = None
    for layer in layers:
        cover = layer.get("cover", "")
        base = layer.get("base_ft")
        if base is None:
            continue
        if cover in ("BKN", "OVC", "VV"):
            if ceiling_ft is None or base < ceiling_ft:
                ceiling_ft = base
        if cover in ("SCT", "BKN", "OVC", "VV"):
            if lowest_sct_plus is None or base < lowest_sct_plus:
                lowest_sct_plus = base
    return ceiling_ft, lowest_sct_plus


def parse_raw_metar(raw: str) -> dict[str, Any]:
    """Parse a raw METAR or SPECI observation string."""
    text = " ".join((raw or "").strip().split())
    if not text:
        raise ValueError("Empty METAR string")

    body = text.split(" RMK ", 1)[0]
    tokens = body.split()
    idx = 0
    report_type = "METAR"
    if tokens and tokens[0] in ("METAR", "SPECI"):
        report_type = tokens[0]
        idx = 1

    icao = tokens[idx].upper() if idx < len(tokens) else "UNKNOWN"
    idx += 1

    obs_day_hour_min = None
    if idx < len(tokens) and _TIME_RE.match(tokens[idx]):
        obs_day_hour_min = tokens[idx]
        idx += 1

    auto_flag = False
    while idx < len(tokens) and tokens[idx] in ("AUTO", "COR"):
        if tokens[idx] == "AUTO":
            auto_flag = True
        idx += 1

    wind_dir: int | str | None = None
    wind_speed_kt: int | None = None
    wind_gust_kt: int | None = None
    wind_var_range: str | None = None

    if idx < len(tokens):
        wm = _WIND_RE.match(tokens[idx])
        if wm:
            wind_dir = "VRB" if wm.group(1) else int(wm.group(2))
            spd = int(wm.group(3))
            gst = int(wm.group(4)) if wm.group(4) else None
            unit = wm.group(5)
            if unit == "MPS":
                spd = round(spd * 1.94384)
                gst = round(gst * 1.94384) if gst is not None else None
            wind_speed_kt = spd
            wind_gust_kt = gst
            idx += 1
            if idx < len(tokens) and _VAR_WIND_RE.match(tokens[idx]):
                wind_var_range = tokens[idx]
                idx += 1

    # Visibility (could be 1 token like '10SM', 'P6SM', '3/4SM' or 2 tokens like '1 1/2SM')
    visib_sm: float | None = None
    visib_qual = "="
    visib_raw = ""
    if idx < len(tokens):
        t0 = tokens[idx]
        if t0 == "CAVOK":
            visib_sm, visib_qual, visib_raw = 10.0, ">", "CAVOK"
            idx += 1
        elif t0.isdigit() and idx + 1 < len(tokens) and tokens[idx + 1].endswith("SM") and "/" in tokens[idx + 1]:
            combined = f"{t0} {tokens[idx + 1]}"
            visib_sm, visib_qual, visib_raw = parse_visib_value(combined)
            idx += 2
        elif t0.endswith("SM") or re.match(r"^[PM]?\d+(?:/\d+)?SM$", t0):
            visib_sm, visib_qual, visib_raw = parse_visib_value(t0)
            idx += 1

    clouds: list[dict[str, Any]] = []
    wx_tokens: list[str] = []
    temp_c: float | None = None
    dewp_c: float | None = None
    altim_inhg: float | None = None
    altim_hpa: float | None = None

    while idx < len(tokens):
        tok = tokens[idx]
        idx += 1

        if tok in _CLEAR_CLOUD:
            if tok == "CAVOK" and visib_sm is None:
                visib_sm, visib_qual, visib_raw = 10.0, ">", "CAVOK"
            clouds.append({"cover": tok, "base_ft": None, "type": None})
            continue

        cm = _CLOUD_RE.match(tok)
        if cm:
            cover = cm.group(1)
            hgt = cm.group(2)
            ctype = cm.group(3)
            base_ft = int(hgt) * 100 if hgt.isdigit() else None
            clouds.append({"cover": cover, "base_ft": base_ft, "type": ctype})
            continue

        tm = _TEMP_RE.match(tok)
        if tm:
            temp_c = _parse_signed_temp(tm.group(1))
            dewp_c = _parse_signed_temp(tm.group(2))
            continue

        am = _ALTIM_RE.match(tok)
        if am:
            if am.group(1) == "A":
                altim_inhg = round(int(am.group(2)) / 100.0, 2)
                altim_hpa = round(altim_inhg * 33.8639, 1)
            else:
                altim_hpa = float(int(am.group(2)))
                altim_inhg = round(altim_hpa / 33.8639, 2)
            continue

        # Likely present weather token (e.g. -RA, +TSRA, BR, HZ, VCTS)
        if re.match(r"^[+-]?(?:VC)?[A-Z]{2,8}$", tok) and not tok.startswith("R"):
            wx_tokens.append(tok)

    ceiling_ft, lowest_cloud_ft = _summarize_clouds(clouds)
    wx_str = " ".join(wx_tokens)
    spread_c = round(temp_c - dewp_c, 1) if (temp_c is not None and dewp_c is not None) else None
    flt_cat = compute_flight_category(visib_sm, ceiling_ft)

    return {
        "icao": icao,
        "report_type": report_type,
        "auto": auto_flag,
        "obs_time_z": obs_day_hour_min,
        "obs_time_iso": None,
        "raw": text,
        "wind_dir": wind_dir,
        "wind_speed_kt": wind_speed_kt,
        "wind_gust_kt": wind_gust_kt,
        "wind_var_range": wind_var_range,
        "visib_sm": visib_sm,
        "visib_qualifier": visib_qual,
        "visib_raw": visib_raw,
        "wx_string": wx_str,
        "wx_decoded": decode_wx_string(wx_str),
        "clouds": clouds,
        "ceiling_ft": ceiling_ft,
        "lowest_cloud_ft": lowest_cloud_ft,
        "temp_c": temp_c,
        "dewp_c": dewp_c,
        "temp_dewp_spread_c": spread_c,
        "altim_inhg": altim_inhg,
        "altim_hpa": altim_hpa,
        "flight_category": flt_cat,
    }


def normalize_awc_metar(item: dict[str, Any]) -> dict[str, Any]:
    """Normalize an AviationWeather.gov METAR JSON object into our standard schema."""
    raw_ob = item.get("rawOb") or ""
    parsed_raw: dict[str, Any] = {}
    if raw_ob:
        try:
            parsed_raw = parse_raw_metar(raw_ob)
        except Exception:
            parsed_raw = {}

    icao = (item.get("icaoId") or parsed_raw.get("icao") or "UNKNOWN").upper()

    # Timestamp normalization
    obs_iso = item.get("reportTime") or item.get("receiptTime")
    if not obs_iso and isinstance(item.get("obsTime"), (int, float)):
        obs_iso = datetime.fromtimestamp(float(item["obsTime"]), tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    # Visibility
    vis_sm, vis_qual, vis_raw = parse_visib_value(item.get("visib"))
    if vis_sm is None:
        vis_sm = parsed_raw.get("visib_sm")
        vis_qual = parsed_raw.get("visib_qualifier", "=")
        vis_raw = parsed_raw.get("visib_raw", "")

    # Wind
    wdir_raw = item.get("wdir")
    if wdir_raw is None:
        wdir = parsed_raw.get("wind_dir")
    elif str(wdir_raw).upper() == "VRB":
        wdir = "VRB"
    else:
        try:
            wdir = int(wdir_raw)
        except Exception:
            wdir = parsed_raw.get("wind_dir")

    wspd = item.get("wspd")
    wind_speed_kt = int(round(float(wspd))) if wspd is not None else parsed_raw.get("wind_speed_kt")
    wgst = item.get("wgst")
    wind_gust_kt = int(round(float(wgst))) if wgst is not None else parsed_raw.get("wind_gust_kt")

    # Clouds: AWC v4 uses 'clouds', older docs show 'cloud'
    raw_clouds = item.get("clouds") if item.get("clouds") is not None else item.get("cloud")
    clouds: list[dict[str, Any]] = []
    if isinstance(raw_clouds, list) and raw_clouds:
        for c in raw_clouds:
            cover = (c.get("cover") or "").upper()
            base = c.get("base")
            base_ft = int(round(float(base))) if base is not None else None
            clouds.append({"cover": cover, "base_ft": base_ft, "type": c.get("type")})
    elif parsed_raw.get("clouds"):
        clouds = parsed_raw["clouds"]

    ceiling_ft, lowest_cloud_ft = _summarize_clouds(clouds)

    # Temp & Dewpoint
    temp_c = round(float(item["temp"]), 1) if item.get("temp") is not None else parsed_raw.get("temp_c")
    dewp_c = round(float(item["dewp"]), 1) if item.get("dewp") is not None else parsed_raw.get("dewp_c")
    spread_c = round(temp_c - dewp_c, 1) if (temp_c is not None and dewp_c is not None) else None

    # Altimeter (AWC JSON returns altim in hPa, e.g. 1019.7)
    altim_hpa = None
    altim_inhg = None
    if item.get("altim") is not None:
        altim_hpa = round(float(item["altim"]), 1)
        altim_inhg = round(altim_hpa / 33.8639, 2)
    else:
        altim_hpa = parsed_raw.get("altim_hpa")
        altim_inhg = parsed_raw.get("altim_inhg")

    wx_str = (item.get("wxString") or parsed_raw.get("wx_string") or "").strip()
    flt_cat = item.get("fltCat") or item.get("flightCategory") or compute_flight_category(vis_sm, ceiling_ft)

    return {
        "icao": icao,
        "name": item.get("name") or icao,
        "lat": float(item["lat"]) if item.get("lat") is not None else None,
        "lon": float(item["lon"]) if item.get("lon") is not None else None,
        "elev_m": item.get("elev"),
        "report_type": item.get("metarType") or parsed_raw.get("report_type", "METAR"),
        "auto": parsed_raw.get("auto", "AUTO" in raw_ob),
        "obs_time_z": parsed_raw.get("obs_time_z"),
        "obs_time_iso": obs_iso,
        "raw": raw_ob or parsed_raw.get("raw", ""),
        "wind_dir": wdir,
        "wind_speed_kt": wind_speed_kt,
        "wind_gust_kt": wind_gust_kt,
        "wind_var_range": parsed_raw.get("wind_var_range"),
        "visib_sm": vis_sm,
        "visib_qualifier": vis_qual,
        "visib_raw": vis_raw,
        "wx_string": wx_str,
        "wx_decoded": decode_wx_string(wx_str),
        "clouds": clouds,
        "ceiling_ft": ceiling_ft,
        "lowest_cloud_ft": lowest_cloud_ft,
        "temp_c": temp_c,
        "dewp_c": dewp_c,
        "temp_dewp_spread_c": spread_c,
        "altim_inhg": altim_inhg,
        "altim_hpa": altim_hpa,
        "flight_category": flt_cat,
    }
