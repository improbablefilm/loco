"""Deterministic TAF raw text parser and AviationWeather.gov TAF JSON normalizer."""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

from core.metar_parser import (
    _CLOUD_RE,
    _CLEAR_CLOUD,
    _WIND_RE,
    compute_flight_category,
    decode_wx_string,
    parse_visib_value,
)

_CHANGE_SPLIT_RE = re.compile(
    r"(?=\b(?:FM\d{6}|TEMPO\s+\d{4}/\d{4}|BECMG\s+\d{4}/\d{4}|PROB(?:30|40)\s+(?:TEMPO\s+)?\d{4}/\d{4})\b)"
)
_FM_RE = re.compile(r"^FM(\d{2})(\d{2})(\d{2})$")
_PERIOD_RE = re.compile(r"^(\d{2})(\d{2})/(\d{2})(\d{2})$")


def _evaluate_group_part107(visib_sm: float | None, clouds: list[dict[str, Any]]) -> tuple[str, str, int | None]:
    """Return (status, note, max_alt_ft) for a single TAF forecast block under 14 CFR 107.51."""
    reasons: list[str] = []
    status = "GO"
    max_cloud_alt: int | None = None

    if visib_sm is not None:
        if visib_sm < 3.0:
            status = "NO-GO"
            reasons.append(f"Vis {visib_sm:g} SM < 3 SM")
        elif visib_sm < 5.0:
            status = "CAUTION"
            reasons.append(f"Marginal vis {visib_sm:g} SM")

    for layer in clouds:
        cover = layer.get("cover", "")
        base = layer.get("base_ft")
        if cover in ("SCT", "BKN", "OVC", "VV") and base is not None:
            legal = base - 500
            if max_cloud_alt is None or legal < max_cloud_alt:
                max_cloud_alt = legal
            if legal <= 0:
                status = "NO-GO"
                reasons.append(f"{cover}{base:03d} ({base} ft ≤ 500 ft clearance)")
            elif legal < 400 and status != "NO-GO":
                status = "CAUTION"
                reasons.append(f"{cover}@{base} ft caps sUAS at {legal} ft AGL")

    if not reasons:
        reasons.append("Meets 14 CFR 107.51 VFR minimums")
    return status, "; ".join(reasons), max_cloud_alt


def _parse_taf_group_tokens(tokens: list[str], change_type: str, time_window: str, prob: int | None = None) -> dict[str, Any]:
    wind_dir: int | str | None = None
    wind_speed_kt: int | None = None
    wind_gust_kt: int | None = None
    visib_sm: float | None = None
    visib_qual = "="
    visib_raw = ""
    clouds: list[dict[str, Any]] = []
    wx_tokens: list[str] = []

    i = 0
    while i < len(tokens):
        tok = tokens[i]
        i += 1
        wm = _WIND_RE.match(tok)
        if wm:
            wind_dir = "VRB" if wm.group(1) else int(wm.group(2))
            spd = int(wm.group(3))
            gst = int(wm.group(4)) if wm.group(4) else None
            if wm.group(5) == "MPS":
                spd = round(spd * 1.94384)
                gst = round(gst * 1.94384) if gst is not None else None
            wind_speed_kt = spd
            wind_gust_kt = gst
            continue

        if tok.isdigit() and i < len(tokens) and tokens[i].endswith("SM") and "/" in tokens[i]:
            visib_sm, visib_qual, visib_raw = parse_visib_value(f"{tok} {tokens[i]}")
            i += 1
            continue
        if tok.endswith("SM") or re.match(r"^[PM]?\d+(?:/\d+)?SM$", tok) or tok == "CAVOK":
            visib_sm, visib_qual, visib_raw = parse_visib_value(tok)
            if tok == "CAVOK":
                clouds.append({"cover": "CAVOK", "base_ft": None, "type": None})
            continue

        if tok in _CLEAR_CLOUD:
            clouds.append({"cover": tok, "base_ft": None, "type": None})
            continue

        cm = _CLOUD_RE.match(tok)
        if cm:
            hgt = cm.group(2)
            clouds.append({
                "cover": cm.group(1),
                "base_ft": int(hgt) * 100 if hgt.isdigit() else None,
                "type": cm.group(3),
            })
            continue

        if re.match(r"^[+-]?(?:VC)?[A-Z]{2,8}$", tok) and not tok.startswith("WS"):
            wx_tokens.append(tok)

    ceiling_ft: int | None = None
    for c in clouds:
        if c["cover"] in ("BKN", "OVC", "VV") and c["base_ft"] is not None:
            if ceiling_ft is None or c["base_ft"] < ceiling_ft:
                ceiling_ft = c["base_ft"]

    wx_str = " ".join(wx_tokens)
    p107_status, p107_note, max_alt = _evaluate_group_part107(visib_sm, clouds)

    return {
        "change_type": change_type,
        "probability": prob,
        "time_window": time_window,
        "time_from_iso": None,
        "time_to_iso": None,
        "wind_dir": wind_dir,
        "wind_speed_kt": wind_speed_kt,
        "wind_gust_kt": wind_gust_kt,
        "visib_sm": visib_sm,
        "visib_qualifier": visib_qual,
        "visib_raw": visib_raw,
        "wx_string": wx_str,
        "wx_decoded": decode_wx_string(wx_str),
        "clouds": clouds,
        "ceiling_ft": ceiling_ft,
        "flight_category": compute_flight_category(visib_sm, ceiling_ft),
        "part107_status": p107_status,
        "part107_note": p107_note,
        "max_cloud_alt_ft": max_alt,
    }


def parse_raw_taf(raw: str) -> dict[str, Any]:
    """Parse a raw TAF string into header metadata and decoded change groups."""
    text = " ".join((raw or "").strip().split())
    if not text:
        raise ValueError("Empty TAF string")

    chunks = [c.strip() for c in _CHANGE_SPLIT_RE.split(text) if c.strip()]
    header_chunk = chunks[0]
    hdr_tokens = header_chunk.split()

    idx = 0
    if hdr_tokens and hdr_tokens[0] == "TAF":
        idx = 1
    if idx < len(hdr_tokens) and hdr_tokens[idx] in ("AMD", "COR", "RTD"):
        idx += 1

    icao = hdr_tokens[idx].upper() if idx < len(hdr_tokens) else "UNKNOWN"
    idx += 1

    issue_z = None
    if idx < len(hdr_tokens) and re.match(r"^\d{6}Z$", hdr_tokens[idx]):
        issue_z = hdr_tokens[idx]
        idx += 1

    valid_window = ""
    if idx < len(hdr_tokens) and _PERIOD_RE.match(hdr_tokens[idx]):
        valid_window = hdr_tokens[idx]
        idx += 1

    groups: list[dict[str, Any]] = []
    if idx < len(hdr_tokens):
        groups.append(_parse_taf_group_tokens(hdr_tokens[idx:], "INITIAL", valid_window or "INITIAL"))

    for chunk in chunks[1:]:
        toks = chunk.split()
        if not toks:
            continue
        first = toks[0]
        if first.startswith("FM") and _FM_RE.match(first):
            m = _FM_RE.match(first)
            win = f"Day {m.group(1)} {m.group(2)}:{m.group(3)}Z+"
            groups.append(_parse_taf_group_tokens(toks[1:], "FM", win))
        elif first in ("TEMPO", "BECMG") and len(toks) > 1 and _PERIOD_RE.match(toks[1]):
            groups.append(_parse_taf_group_tokens(toks[2:], first, toks[1]))
        elif first in ("PROB30", "PROB40"):
            prob = int(first[4:])
            pos = 1
            ctype = f"PROB{prob}"
            if pos < len(toks) and toks[pos] == "TEMPO":
                ctype = f"PROB{prob} TEMPO"
                pos += 1
            win = toks[pos] if pos < len(toks) and _PERIOD_RE.match(toks[pos]) else ""
            if win:
                pos += 1
            groups.append(_parse_taf_group_tokens(toks[pos:], ctype, win, prob=prob))
        else:
            groups.append(_parse_taf_group_tokens(toks, "GROUP", ""))

    return {
        "icao": icao,
        "name": icao,
        "issue_time_z": issue_z,
        "issue_time_iso": None,
        "valid_from_iso": None,
        "valid_to_iso": None,
        "valid_window": valid_window,
        "raw": text,
        "groups": groups,
    }


def _epoch_to_iso(val: Any) -> str | None:
    if isinstance(val, (int, float)):
        return datetime.fromtimestamp(float(val), tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    if isinstance(val, str) and val:
        return val
    return None


def _fmt_window(from_iso: str | None, to_iso: str | None) -> str:
    if not from_iso or not to_iso:
        return ""
    try:
        t1 = from_iso[8:10] + " " + from_iso[11:16] + "Z"
        t2 = to_iso[8:10] + " " + to_iso[11:16] + "Z"
        return f"{t1} → {t2}"
    except Exception:
        return f"{from_iso} → {to_iso}"


def normalize_awc_taf(item: dict[str, Any]) -> dict[str, Any]:
    """Normalize an AviationWeather.gov TAF JSON object into our standard schema."""
    raw_taf = item.get("rawTAF") or ""
    parsed_raw: dict[str, Any] = {}
    if raw_taf:
        try:
            parsed_raw = parse_raw_taf(raw_taf)
        except Exception:
            parsed_raw = {}

    icao = (item.get("icaoId") or parsed_raw.get("icao") or "UNKNOWN").upper()
    valid_from_iso = _epoch_to_iso(item.get("validTimeFrom"))
    valid_to_iso = _epoch_to_iso(item.get("validTimeTo"))
    issue_iso = item.get("issueTime") or item.get("bulletinTime")

    fcsts = item.get("fcsts") or []
    groups: list[dict[str, Any]] = []
    if isinstance(fcsts, list) and fcsts:
        for idx, f in enumerate(fcsts):
            t_from = _epoch_to_iso(f.get("timeFrom"))
            t_to = _epoch_to_iso(f.get("timeTo"))
            change = f.get("fcstChange") or f.get("changeIndicator") or ("INITIAL" if idx == 0 else "FM")
            prob = f.get("probability")
            if prob and str(change).upper() != f"PROB{prob}":
                label = f"PROB{prob} {change}".strip()
            else:
                label = str(change).upper()

            vis_sm, vis_qual, vis_raw = parse_visib_value(f.get("visib"))
            wdir_raw = f.get("wdir")
            if wdir_raw is None:
                wdir = None
            elif str(wdir_raw).upper() == "VRB":
                wdir = "VRB"
            else:
                try:
                    wdir = int(wdir_raw)
                except Exception:
                    wdir = None
            wspd = int(round(float(f["wspd"]))) if f.get("wspd") is not None else None
            wgst = int(round(float(f["wgst"]))) if f.get("wgst") is not None else None

            raw_clouds = f.get("clouds") if f.get("clouds") is not None else f.get("cloud")
            clouds: list[dict[str, Any]] = []
            if isinstance(raw_clouds, list):
                for c in raw_clouds:
                    cover = (c.get("cover") or "").upper()
                    base = c.get("base")
                    base_ft = int(round(float(base))) if base is not None else None
                    clouds.append({"cover": cover, "base_ft": base_ft, "type": c.get("type")})

            ceiling_ft: int | None = None
            for c in clouds:
                if c["cover"] in ("BKN", "OVC", "VV") and c["base_ft"] is not None:
                    if ceiling_ft is None or c["base_ft"] < ceiling_ft:
                        ceiling_ft = c["base_ft"]

            wx_str = (f.get("wxString") or "").strip()
            p107_status, p107_note, max_alt = _evaluate_group_part107(vis_sm, clouds)

            groups.append({
                "change_type": label,
                "probability": prob,
                "time_window": _fmt_window(t_from, t_to),
                "time_from_iso": t_from,
                "time_to_iso": t_to,
                "wind_dir": wdir,
                "wind_speed_kt": wspd,
                "wind_gust_kt": wgst,
                "visib_sm": vis_sm,
                "visib_qualifier": vis_qual,
                "visib_raw": vis_raw,
                "wx_string": wx_str,
                "wx_decoded": decode_wx_string(wx_str),
                "clouds": clouds,
                "ceiling_ft": ceiling_ft,
                "flight_category": compute_flight_category(vis_sm, ceiling_ft),
                "part107_status": p107_status,
                "part107_note": p107_note,
                "max_cloud_alt_ft": max_alt,
            })
    else:
        groups = parsed_raw.get("groups", [])

    return {
        "icao": icao,
        "name": item.get("name") or parsed_raw.get("name") or icao,
        "lat": float(item["lat"]) if item.get("lat") is not None else None,
        "lon": float(item["lon"]) if item.get("lon") is not None else None,
        "issue_time_z": parsed_raw.get("issue_time_z"),
        "issue_time_iso": issue_iso,
        "valid_from_iso": valid_from_iso,
        "valid_to_iso": valid_to_iso,
        "valid_window": _fmt_window(valid_from_iso, valid_to_iso) or parsed_raw.get("valid_window", ""),
        "raw": raw_taf or parsed_raw.get("raw", ""),
        "groups": groups,
    }
