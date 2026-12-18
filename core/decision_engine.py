"""14 CFR Part 107.51 & 107.29 GO / CAUTION / NO-GO decision engine with 0-100 risk scoring."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any

SEVERE_WX_TOKENS = ("TS", "SQ", "GR", "GS", "FC", "VA", "FZRA", "FZDZ", "PL")
CAUTION_WX_TOKENS = ("VCTS", "SH", "RA", "DZ", "FG", "BR", "HZ", "FU", "DU", "SA")
_LAANC_PROVIDERS_CACHE: dict[str, dict[str, Any]] | None = None


def _load_laanc_providers() -> dict[str, dict[str, Any]]:
    """Load FAA-approved LAANC USS catalog keyed by provider ID."""
    global _LAANC_PROVIDERS_CACHE
    if _LAANC_PROVIDERS_CACHE is not None:
        return _LAANC_PROVIDERS_CACHE
    cfg_path = Path(__file__).resolve().parent.parent / "config" / "laanc-providers.json"
    if not cfg_path.exists():
        _LAANC_PROVIDERS_CACHE = {}
        return _LAANC_PROVIDERS_CACHE
    try:
        raw = json.loads(cfg_path.read_text(encoding="utf-8"))
        _LAANC_PROVIDERS_CACHE = {
            str(p["id"]).lower(): p for p in raw.get("providers") or [] if isinstance(p, dict) and p.get("id")
        }
    except Exception:
        _LAANC_PROVIDERS_CACHE = {}
    return _LAANC_PROVIDERS_CACHE


def _worst_status(*statuses: str) -> str:
    rank = {"GO": 0, "CAUTION": 1, "NO-GO": 2}
    best = "GO"
    for s in statuses:
        if rank.get(s, 0) > rank.get(best, 0):
            best = s
    return best


def _parse_iso_utc(iso_str: str | None) -> datetime | None:
    if not iso_str:
        return None
    try:
        clean = iso_str.strip()
        if clean.endswith("Z"):
            clean = clean[:-1] + "+00:00"
        dt = datetime.fromisoformat(clean)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def _ip_water_rating(ip_rating: str | None) -> int:
    """Return numeric water ingress digit from an IP code (e.g. IP55 -> 5, None -> 0)."""
    raw = (ip_rating or "").strip().upper()
    if len(raw) >= 4 and raw.startswith("IP") and raw[3].isdigit():
        return int(raw[3])
    return 0


def _has_active_precip(wx_string: str | None) -> bool:
    raw = (wx_string or "").strip().upper()
    if not raw:
        return False
    return any(code in tok for tok in raw.split() for code in ("RA", "DZ", "SN", "SH", "PL", "GR", "GS", "UP", "TS"))


def _build_aircraft_advisories(aircraft: dict[str, Any]) -> list[dict[str, str]]:
    """Build deterministic Part 107 / airframe operational advisories from expanded specs."""
    adv: list[dict[str, str]] = []
    wt_g = int(aircraft.get("weight_g") or 0)
    if wt_g > 25000:
        adv.append({"level": "danger", "text": f"Weight {wt_g:,} g (> 25 kg / 55 lb) exceeds standard 14 CFR Part 107 sUAS limit."})
    elif wt_g > 250:
        adv.append({"level": "info", "text": f"Weight {wt_g:,} g (> 250 g): FAA Part 107 registration required."})

    if aircraft.get("remote_id_builtin") is False:
        adv.append({"level": "caution", "text": "No FAA-compliant built-in Remote ID — external Remote ID broadcast module required for US Part 107 ops."})

    if aircraft.get("blue_uas"):
        adv.append({"level": "info", "text": "NDAA / Blue UAS compliant platform (log for government contract audit trail)."})

    if aircraft.get("vtol"):
        adv.append({"level": "caution", "text": "VTOL fixed-wing: verify transition-phase wind check and expanded clear landing zone."})

    ft_min = int(aircraft.get("max_flight_time_min") or 0)
    if ft_min > 0:
        eff_min = max(1, round(ft_min * 0.8))
        adv.append({"level": "info", "text": f"Endurance {ft_min} min max → plan ~{eff_min} min effective sortie with 20% reserve."})
    return adv


def _score_wx_phenomena(wx_string: str | None) -> tuple[str, str, str]:
    raw = (wx_string or "").strip().upper()
    if not raw:
        return "GO", "None", "No adverse METAR weather phenomena reported."
    tokens = raw.split()
    for tok in tokens:
        if "VCTS" in tok:
            return "CAUTION", raw, f"Thunderstorm in vicinity ({raw}) — monitor lightning & outflow closely."
        if any(code in tok for code in SEVERE_WX_TOKENS):
            return "NO-GO", raw, f"Severe METAR weather ({raw}) unsafe for Part 107 sUAS operations."
    for tok in tokens:
        if any(code in tok for code in CAUTION_WX_TOKENS):
            return "CAUTION", raw, f"Present weather ({raw}) may degrade VLOS or airframe moisture limits."
    return "GO", raw, f"Weather phenomena ({raw}) within normal advisory bounds."


def _build_situation_explainer(
    *,
    overall: str,
    risk_score: int,
    risk_level: str,
    effective_max_alt_ft: int,
    limiting_factor: dict[str, Any],
    checks: list[dict[str, Any]],
    aircraft: dict[str, Any],
    max_w: float,
    max_g: float,
    eff_spd: float | None,
    eff_gst: float | None,
    aloft_120_kt: float | None,
    aloft_shear: bool,
    tfr_summary: dict[str, Any] | None,
    airspace: dict[str, Any] | None,
    laanc_req: bool,
    uasfm_ceil: int | None,
    aloft_status: str,
    aloft_ceiling_ft: int | None,
    laanc_provider_name: str,
    laanc_auth_type: str,
    solar: dict[str, Any] | None,
    night_ops_107_29: bool,
    taf_warnings: list[str],
) -> tuple[str, list[str]]:
    """Synthesize a deterministic 2-3 sentence operational explainer for the Composite Assessment."""
    ac_name = aircraft.get("name") or "sUAS"
    lf_label = limiting_factor.get("label") or "None"
    lf_detail = (limiting_factor.get("detail") or "").rstrip(".")
    by_id = {c["id"]: c for c in checks}

    # Sentence 1: Verdict, risk level, altitude ceiling, and primary limiting factor
    if overall == "GO":
        s1 = (
            f"Conditions are favorable for {ac_name} operations up to {effective_max_alt_ft} ft AGL "
            f"(Risk {risk_score}/100 · {risk_level})"
        )
        if lf_label != "None":
            s1 += f", with minor advisories on {lf_label}."
        else:
            s1 += "."
    elif overall == "CAUTION":
        s1 = (
            f"Flight is currently CAUTION (Risk {risk_score}/100) for {ac_name} with an effective ceiling "
            f"of {effective_max_alt_ft} ft AGL, primarily due to {lf_label} ({lf_detail})."
        )
    else:
        s1 = (
            f"Flight is currently NO-GO (Risk {risk_score}/100) for {ac_name} due to {lf_label} ({lf_detail})."
        )

    # Sentence 2: Visibility/sky, wind vs. aircraft envelope, TFR, and airspace posture
    vis_val = (by_id.get("visibility") or {}).get("value", "N/A")
    ceil_val = (by_id.get("clouds") or {}).get("value", "N/A")
    sky_txt = "clear/unlimited skies" if ceil_val == "CLR / Unlim" else f"lowest layer at {ceil_val}"

    if eff_spd == 0:
        wind_txt = "calm surface winds"
    elif eff_spd is not None:
        wind_txt = f"surface winds at {eff_spd:g} kt" + (f" (gusting {eff_gst:g} kt)" if eff_gst else "")
    else:
        wind_txt = "surface wind unavailable"

    if aloft_120_kt is not None:
        wind_txt += f" and 400 ft aloft at {aloft_120_kt:g} kt" + (" with low-level shear" if aloft_shear else "")
    wind_txt += f" against the {ac_name} {max_w:g}/{max_g:g} kt limit"

    outside_faa_tfr = bool(tfr_summary and tfr_summary.get("outside_faa_jurisdiction"))
    outside_faa_air = bool(airspace and airspace.get("outside_faa_jurisdiction"))

    if outside_faa_tfr and not (tfr_summary and (tfr_summary.get("inside_nsufr") or tfr_summary.get("inside_active_tfr"))):
        tfr_txt = "coordinates are outside US FAA jurisdiction (FAA TFRs do not cover foreign airspace — verify local CAA NOTAMs)"
    elif not tfr_summary or tfr_summary.get("feed_status") == "error":
        tfr_txt = "TFR feed requires manual verification"
    elif tfr_summary.get("inside_nsufr"):
        tfr_txt = "coordinates lie INSIDE a 14 CFR 99.7 National Security UAS Flight Restriction (National Defense Airspace — all UAS operations prohibited without prior agency coordination)"
    elif tfr_summary.get("inside_active_tfr"):
        tfr_txt = "coordinates lie inside an active TFR"
    elif tfr_summary.get("within_5nm_buffer"):
        nearest = tfr_summary.get("nearest_tfr_nm")
        tfr_txt = f"an active TFR sits {nearest} NM away (within 5 NM buffer)"
    else:
        tfr_txt = "TFRs are clear within 25 NM"

    if outside_faa_air:
        air_txt = "and FAA airspace/LAANC data does not apply (check local CAA rules)"
    elif aloft_status == "denied":
        air_txt = f"with {laanc_provider_name} LAANC marked DENIED"
    elif aloft_status == "sgi":
        cap = aloft_ceiling_ft if aloft_ceiling_ft is not None else 400
        air_txt = f"with {laanc_provider_name} SGI authorization active to {cap} ft AGL"
    elif aloft_status == "approved":
        cap = aloft_ceiling_ft if aloft_ceiling_ft is not None else (uasfm_ceil if uasfm_ceil is not None else 400)
        air_txt = f"with {laanc_provider_name} LAANC ({laanc_auth_type}) approved to {cap} ft AGL"
    elif aloft_status == "pending":
        air_txt = f"with {laanc_provider_name} LAANC ({laanc_auth_type}) pending approval"
    elif aloft_status in ("class_g", "not_required") or (airspace and not laanc_req and airspace.get("status") != "degraded"):
        air_txt = "in Class G airspace"
    elif laanc_req:
        air_txt = f"in controlled airspace requiring LAANC approval ({laanc_provider_name})"
    else:
        air_txt = f"with airspace requiring manual {laanc_provider_name} / B4UFLY verification"

    s2 = f"METAR shows {vis_val} visibility under {sky_txt}, {wind_txt}; {tfr_txt} {air_txt}."

    # Sentence 3: Daylight/Night compliance window + secondary cautions/TAF notes
    if not solar:
        s3_parts = ["Daylight solar window could not be verified"]
    elif solar.get("within_107_29_daylight"):
        mins_left = solar.get("minutes_to_twilight_end")
        end_lbl = (solar.get("civil_twilight_end") or {}).get("local") or (solar.get("civil_twilight_end") or {}).get("et") or "--"
        if mins_left is not None and mins_left <= 30 and not night_ops_107_29:
            s3_parts = [f"Civil twilight ends in {mins_left} min ({end_lbl}) — confirm strobe readiness before launch"]
        else:
            s3_parts = [f"Daylight/civil twilight remains open until {end_lbl}"]
    elif night_ops_107_29:
        s3_parts = ["14 CFR 107.29 night compliance is active (verify 3 SM anti-collision strobe & VLOS)"]
    else:
        s3_parts = ["Outside civil twilight — 14 CFR 107.29 night compliance and a 3 SM anti-collision strobe are required"]

    other_issues = [c["label"] for c in checks if c["status"] != "GO" and c["label"] != lf_label]
    if other_issues:
        s3_parts.append(f"also monitor {', '.join(other_issues)}")
    if taf_warnings:
        s3_parts.append(f"TAF outlook flags {taf_warnings[0]}")

    s3 = f"{'; '.join(s3_parts)}."
    parts = [s1, s2, s3]
    return " ".join(parts), parts


def evaluate_part107(
    metar: dict[str, Any] | None,
    taf: dict[str, Any] | None,
    nws: dict[str, Any] | None,
    tfr_summary: dict[str, Any] | None,
    airspace: dict[str, Any] | None,
    solar: dict[str, Any] | None,
    aircraft: dict[str, Any],
    overrides: dict[str, Any] | None = None,
    winds_aloft: dict[str, Any] | None = None,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Evaluate all collected feeds against 14 CFR Part 107.51 / 107.29, aircraft limits, and 0-100 risk score."""
    ov = overrides or {}
    night_ops_107_29 = bool(ov.get("night_ops_107_29", False))
    stadium_99_7_verified = bool(ov.get("stadium_99_7_verified", False))
    aloft_status = (ov.get("aloft_laanc_status") or "unverified").strip().lower()
    aloft_ceiling_raw = ov.get("aloft_laanc_ceiling_ft")
    aloft_ceiling_ft = int(aloft_ceiling_raw) if aloft_ceiling_raw not in (None, "") else None
    aloft_auth_id = (ov.get("aloft_auth_id") or "").strip() or None
    laanc_provider_id = (ov.get("laanc_provider_id") or "aloft").strip().lower() or "aloft"
    providers_map = _load_laanc_providers()
    prov = providers_map.get(laanc_provider_id)
    laanc_provider_name = str(prov.get("name")) if prov else laanc_provider_id.replace("_", " ").title()
    raw_auth_type = (ov.get("laanc_auth_type") or "NRT").strip().upper()
    laanc_auth_type = raw_auth_type if raw_auth_type in ("NRT", "FC", "SGI") else "NRT"
    laanc_grid_reference = (ov.get("laanc_grid_reference") or "").strip() or None
    laanc_waiver_shared = bool(ov.get("laanc_waiver_shared", False))
    laanc_sgi_number = (ov.get("laanc_sgi_number") or "").strip() or None
    laanc_filed_by = (ov.get("laanc_filed_by") or "").strip() or None
    laanc_op_mode = (ov.get("laanc_op_mode") or "part107").strip().lower()

    checks: list[dict[str, Any]] = []
    cloud_evals: list[dict[str, Any]] = []
    risk_points: dict[str, int] = {}

    # 1. Visibility (14 CFR 107.51(c))
    vis_sm = metar.get("visib_sm") if metar else None
    if vis_sm is None:
        checks.append({
            "id": "visibility",
            "label": "Visibility (107.51)",
            "status": "CAUTION",
            "value": "N/A",
            "detail": "Visibility unavailable from METAR — verify visually and via primary FAA source.",
        })
        risk_points["visibility"] = 18
    elif vis_sm < 3.0:
        checks.append({
            "id": "visibility",
            "label": "Visibility (107.51)",
            "status": "NO-GO",
            "value": f"{vis_sm:g} SM",
            "detail": f"Visibility {vis_sm:g} SM is below 3 SM Part 107 minimum.",
        })
        risk_points["visibility"] = 55
    elif vis_sm < 5.0:
        checks.append({
            "id": "visibility",
            "label": "Visibility (107.51)",
            "status": "CAUTION",
            "value": f"{vis_sm:g} SM",
            "detail": f"Visibility {vis_sm:g} SM meets 3 SM legal min, but is marginal (< 5 SM).",
        })
        risk_points["visibility"] = 18
    else:
        qual = "+" if (metar and metar.get("visib_qualifier") == ">") else ""
        checks.append({
            "id": "visibility",
            "label": "Visibility (107.51)",
            "status": "GO",
            "value": f"{vis_sm:g}{qual} SM",
            "detail": "Exceeds 3 SM minimum under 14 CFR 107.51(c).",
        })
        risk_points["visibility"] = 4 if vis_sm < 7.0 else 0

    # 2. Cloud Clearance (14 CFR 107.51(d): 500 ft below clouds)
    min_cloud_max_alt: int | None = None
    cloud_status = "GO"
    if not metar:
        cloud_status = "CAUTION"
        cloud_detail = "No METAR cloud layer data — verify sky conditions visually."
        risk_points["clouds"] = 15
    else:
        for layer in metar.get("clouds") or []:
            cover = layer.get("cover", "")
            base = layer.get("base_ft")
            if cover in ("SCT", "BKN", "OVC", "VV") and base is not None:
                max_alt = base - 500
                if min_cloud_max_alt is None or max_alt < min_cloud_max_alt:
                    min_cloud_max_alt = max_alt
                if max_alt <= 0:
                    l_status = "NO-GO"
                    l_note = "Below 500 ft cloud clearance minimum"
                elif max_alt < 400:
                    l_status = "CAUTION"
                    l_note = f"Caps legal sUAS flight to {max_alt} ft AGL"
                else:
                    l_status = "GO"
                    l_note = "Allows full 400 ft AGL flight"
                cloud_evals.append({
                    "cover": cover,
                    "base_ft": base,
                    "max_suas_alt_ft": max(0, max_alt),
                    "status": l_status,
                    "note": l_note,
                })
            elif cover == "FEW" and base is not None:
                cloud_evals.append({
                    "cover": cover,
                    "base_ft": base,
                    "max_suas_alt_ft": max(0, base - 500),
                    "status": "INFO",
                    "note": "FEW layer (not ceiling); still maintain 500 ft below / 2,000 ft horizontal",
                })
            else:
                cloud_evals.append({
                    "cover": cover,
                    "base_ft": None,
                    "max_suas_alt_ft": 400,
                    "status": "GO",
                    "note": "Clear skies below 12,000 ft",
                })

        if min_cloud_max_alt is not None and min_cloud_max_alt <= 0:
            cloud_status = "NO-GO"
            cloud_detail = "Cloud base ≤ 500 ft AGL leaves ≤ 0 ft vertical clearance."
            risk_points["clouds"] = 55
        elif min_cloud_max_alt is not None and min_cloud_max_alt < 400:
            cloud_status = "CAUTION"
            cloud_detail = f"Cloud clearance caps flight at {min_cloud_max_alt} ft AGL (500 ft below layer)."
            risk_points["clouds"] = 20
        else:
            cloud_detail = "All SCT/BKN/OVC layers allow 400 ft AGL with ≥ 500 ft clearance."
            risk_points["clouds"] = 4 if (min_cloud_max_alt is not None and min_cloud_max_alt < 1500) else 0

    checks.append({
        "id": "clouds",
        "label": "Cloud Clearance (107.51)",
        "status": cloud_status,
        "value": f"{metar['ceiling_ft']:,} ft" if (metar and metar.get("ceiling_ft") is not None) else "CLR / Unlim",
        "detail": cloud_detail,
    })

    # 3. Wind, Gusts & Low-Level Shear (Aircraft Manufacturer Limit; no Part 107 hard limit)
    max_w = float(aircraft.get("max_wind_kt") or 23.0)
    max_g = float(aircraft.get("max_gust_kt") or max_w)
    m_spd = metar.get("wind_speed_kt") if metar else None
    m_gst = metar.get("wind_gust_kt") if metar else None

    nws_cur = (nws.get("hourly") or [None])[0] if nws else None
    p_spd = nws_cur.get("wind_speed_kt") if nws_cur else None
    p_gst = nws_cur.get("wind_gust_kt") if nws_cur else None

    aloft_120_kt = winds_aloft.get("alt_120m_kt") if (winds_aloft and winds_aloft.get("status") == "ok") else None
    aloft_shear = bool(winds_aloft.get("shear_warning")) if (winds_aloft and winds_aloft.get("status") == "ok") else False

    eff_spd = max([x for x in (m_spd, p_spd) if x is not None], default=None)
    eff_gst = max([x for x in (m_gst, p_gst) if x is not None], default=None)

    if eff_spd == 0 and not eff_gst:
        wind_val = "Calm"
    elif eff_spd is not None and eff_gst:
        wind_val = f"{eff_spd:g} KT · Gust {eff_gst:g} KT"
    elif eff_spd is not None:
        wind_val = f"{eff_spd:g} KT"
    elif eff_gst is not None:
        wind_val = f"Gust {eff_gst:g} KT"
    else:
        wind_val = "N/A"
    if eff_spd is None and eff_gst is None and aloft_120_kt is None:
        w_status = "CAUTION"
        w_detail = "Wind unavailable — check local wind conditions before launch."
        risk_points["wind"] = 14
    elif (eff_gst is not None and eff_gst > max_g) or (eff_spd is not None and eff_spd > max_w):
        w_status = "NO-GO"
        w_detail = f"Surface wind exceeds {aircraft['name']} limit ({max_w:g} kt / {max_g:g} kt gust). No 14 CFR 107 hard limit."
        risk_points["wind"] = 50
    elif aloft_120_kt is not None and aloft_120_kt > max_g:
        w_status = "NO-GO"
        w_detail = f"400 ft AGL wind ({aloft_120_kt:g} kt) exceeds {aircraft['name']} limit ({max_g:g} kt)."
        risk_points["wind"] = 48
    elif (
        (eff_spd is not None and eff_spd >= 0.8 * max_w)
        or (eff_gst is not None and eff_gst >= 0.8 * max_g)
        or (eff_spd is not None and eff_gst is not None and (eff_gst - eff_spd) >= 10)
    ):
        w_status = "CAUTION"
        w_detail = f"Approaching {aircraft['name']} limit ({max_w:g} kt / {max_g:g} kt gust) or gusty spread."
        risk_points["wind"] = 18
    elif aloft_shear:
        w_status = "CAUTION"
        ratio = winds_aloft.get("shear_ratio")
        w_detail = f"Low-level wind shear: 400 ft AGL {aloft_120_kt:g} kt ({ratio}x surface)."
        risk_points["wind"] = 16
    else:
        w_status = "GO"
        aloft_note = f" 400 ft AGL: {aloft_120_kt:g} kt." if aloft_120_kt is not None else ""
        w_detail = f"Within {aircraft['name']} limit ({max_w:g} kt / {max_g:g} kt gust).{aloft_note} Advisory under Part 107."
        ratio_used = max((eff_spd or 0) / max_w, (eff_gst or 0) / max_g) if max_w > 0 else 0
        risk_points["wind"] = 6 if ratio_used >= 0.55 else 0

    checks.append({
        "id": "wind",
        "label": "Wind, Gusts & Shear",
        "status": w_status,
        "value": wind_val,
        "wind_kt": eff_spd,
        "gust_kt": eff_gst,
        "detail": w_detail,
    })

    # 4. METAR Present WX, Staleness & Fog/Thermal Envelope
    wx_status, wx_val, wx_detail = _score_wx_phenomena(metar.get("wx_string") if metar else None)
    notes_extra: list[str] = []
    wx_pts = 55 if wx_status == "NO-GO" else (15 if wx_status == "CAUTION" else 0)

    # Staleness check (> 75 min)
    ref_now = (now_utc or datetime.now(timezone.utc)).astimezone(timezone.utc)
    obs_dt = _parse_iso_utc(metar.get("obs_time_iso") if metar else None)
    obs_age_min: int | None = None
    if obs_dt is not None:
        obs_age_min = max(0, int((ref_now - obs_dt).total_seconds() // 60))
        if obs_age_min > 75:
            wx_status = _worst_status(wx_status, "CAUTION")
            wx_pts = max(wx_pts, 14)
            notes_extra.append(f"METAR is {obs_age_min} min old (stale) — cross-check secondary station")

    # Fog onset & Aircraft thermal limits
    spread_c = metar.get("temp_dewp_spread_c") if metar else None
    if spread_c is not None and spread_c <= 2.0:
        wx_status = _worst_status(wx_status, "CAUTION")
        wx_pts = max(wx_pts, 12)
        notes_extra.append(f"Temp/DP spread {spread_c:g}°C (≤ 2°C) — fog/mist onset risk")

    temp_c = metar.get("temp_c") if metar else None
    min_tc = float(aircraft.get("min_temp_c") if aircraft.get("min_temp_c") is not None else 0.0)
    max_tc = float(aircraft.get("max_temp_c") if aircraft.get("max_temp_c") is not None else 40.0)
    if temp_c is not None and (temp_c < min_tc or temp_c > max_tc):
        if temp_c < min_tc - 5.0 or temp_c > max_tc + 5.0:
            wx_status = _worst_status(wx_status, "NO-GO")
            wx_pts = max(wx_pts, 45)
        else:
            wx_status = _worst_status(wx_status, "CAUTION")
            wx_pts = max(wx_pts, 15)
        notes_extra.append(f"Ambient temp {temp_c:g}°C outside {aircraft['name']} thermal spec ({min_tc:g}..{max_tc:g}°C)")

    # Precipitation vs. Aircraft IP water-ingress rating
    wx_raw = metar.get("wx_string") if metar else None
    if _has_active_precip(wx_raw):
        ip_lbl = (aircraft.get("ip_rating") or "").strip() or "None"
        water_lvl = _ip_water_rating(ip_lbl)
        if water_lvl < 4:
            wx_status = _worst_status(wx_status, "NO-GO")
            wx_pts = max(wx_pts, 50)
            notes_extra.append(f"Active precipitation ({wx_raw}) exceeds {aircraft['name']} weather rating (IP: {ip_lbl} < IPX4)")
        elif wx_status != "NO-GO":
            notes_extra.append(f"Light precipitation present ({wx_raw}) — {ip_lbl} tolerates light spray only; avoid heavy rain")

    if notes_extra:
        wx_detail = f"{wx_detail} {'; '.join(notes_extra)}."
        if wx_val == "None":
            wx_val = "ADVISORY"

    checks.append({
        "id": "metar_wx",
        "label": "METAR WX & Thermal",
        "status": wx_status,
        "value": wx_val,
        "detail": wx_detail,
    })
    risk_points["metar_wx"] = wx_pts

    # 5. TFR Check
    outside_faa_tfr = bool(tfr_summary and tfr_summary.get("outside_faa_jurisdiction"))
    outside_faa_air = bool(airspace and airspace.get("outside_faa_jurisdiction"))
    tfr_status = "GO"
    tfr_val = "CLEAR"
    tfr_detail = "No active TFRs intersecting or within 5 NM buffer of ops coordinates."
    tfr_pts = 0
    if tfr_summary and tfr_summary.get("inside_nsufr"):
        hits = tfr_summary.get("active_nsufr_hits") or []
        hit = hits[0] if hits else {}
        is_prohibited = hit.get("category") == "PROHIBITED"
        tfr_status = "NO-GO"
        tfr_val = "PROHIBITED" if is_prohibited else "99.7 SSI"
        nid = hit.get("notam_id") or "NSUFR"
        rel = hit.get("related_notam")
        rel_txt = f" (FDC {rel})" if rel else ""
        fl_txt = f"{hit.get('floor') or 'Surface'}–{hit.get('ceiling') or '400 ft AGL'}"
        prop_txt = hit.get("proponent") or "DOD / DHS"
        poc_txt = hit.get("poc") or "See FAA Domestic Notice / tfr.faa.gov"
        head = "FAA Prohibited Area" if is_prohibited else "14 CFR § 99.7 National Defense Airspace / Special Security Instructions (SSI)"
        tfr_detail = (
            f"Coordinates lie INSIDE {head} {nid}{rel_txt} ({fl_txt}, {prop_txt}). "
            f"Prior coordination required — POC: {poc_txt}. "
            "Statutory enforcement notice: 49 U.S.C. § 40103(b)(3); 10 U.S.C. § 130i / 6 U.S.C. § 124n."
        )
        tfr_pts = 100
    elif tfr_summary and tfr_summary.get("inside_active_tfr"):
        tfr_status = "NO-GO"
        tfr_val = "ACTIVE"
        tfr_detail = "Coordinates lie INSIDE an active FAA TFR polygon."
        tfr_pts = 60
    elif outside_faa_tfr:
        tfr_status = "CAUTION"
        tfr_val = "NON-US / CAA"
        tfr_detail = (
            "Outside US FAA jurisdiction — FAA TFRs & 14 CFR § 99.7 restrictions do not cover foreign airspace. "
            "Verify local CAA NOTAMs and prohibited zones before flight."
        )
        tfr_pts = 15
    elif not tfr_summary or tfr_summary.get("feed_status") == "error":
        tfr_status = "CAUTION"
        tfr_val = "VERIFY"
        tfr_detail = "FAA TFR feed unavailable — verify directly on tfr.faa.gov and Aloft before flight."
        tfr_pts = 18
    elif tfr_summary.get("within_5nm_buffer"):
        tfr_status = "CAUTION"
        nearest = tfr_summary.get("nearest_tfr_nm")
        tfr_val = f"{nearest} NM"
        tfr_detail = f"Active TFR boundary within {nearest} NM (≤ 5 NM buffer). Verify exact boundary in Aloft."
        tfr_pts = 20
    elif not stadium_99_7_verified:
        tfr_detail += " Confirm 14 CFR 99.7 stadium check manually."
        tfr_pts = 4

    checks.append({
        "id": "tfr",
        "label": "TFR & NOTAMs",
        "status": tfr_status,
        "value": tfr_val,
        "detail": tfr_detail,
    })
    risk_points["tfr"] = tfr_pts

    # 6. Daylight / Civil Twilight (14 CFR 107.29)
    day_pts = 0
    if not solar:
        day_status = "CAUTION"
        day_val = "N/A"
        day_detail = "Solar window unavailable."
        day_pts = 12
    elif solar.get("within_107_29_daylight"):
        mins_left = solar.get("minutes_to_twilight_end")
        end_lbl = (solar.get("civil_twilight_end") or {}).get("local") or (solar.get("civil_twilight_end") or {}).get("et")
        if mins_left is not None and mins_left <= 30 and not night_ops_107_29:
            day_status = "CAUTION"
            day_val = f"{mins_left}m left"
            day_detail = f"Civil twilight ends in {mins_left} min ({end_lbl})."
            day_pts = 15
        else:
            day_status = "GO"
            day_val = "DAY" if solar.get("is_daylight") else "TWILIGHT"
            day_detail = f"Within daylight/civil twilight until {end_lbl}."
    else:
        if night_ops_107_29:
            day_status = "GO"
            day_val = "107.29 NIGHT"
            day_detail = "Night ops toggled compliant (3 SM anti-collision lighting + 107.29 training)."
            day_pts = 5
        else:
            day_status = "NO-GO"
            day_val = "NIGHT"
            day_detail = "Outside civil twilight — requires 14 CFR 107.29 night compliance & anti-collision strobe."
            day_pts = 50

    checks.append({
        "id": "daylight",
        "label": "Daylight (107.29)",
        "status": day_status,
        "value": day_val,
        "detail": day_detail,
    })
    risk_points["daylight"] = day_pts

    # 7. NWS Point WX & Alerts
    nws_status = "GO"
    nws_val = "NOMINAL"
    nws_detail = "No active NWS warnings or high convective risk at coordinates."
    nws_pts = 0
    if nws and (nws.get("outside_us_coverage") or nws.get("status") == "outside_us"):
        nws_status = "GO"
        nws_val = "NON-US"
        nws_detail = "Outside US NWS coverage — using global METAR, TAF, and Open-Meteo Winds Aloft."
        nws_pts = 0
    elif not nws or nws.get("status") == "error":
        nws_status = "CAUTION"
        nws_val = "UNAVAIL"
        nws_detail = "NWS point forecast unavailable — verify local storm/lightning risk."
        nws_pts = 10
    else:
        alerts = nws.get("alerts") or []
        severe_warnings = [a for a in alerts if (a.get("severity") or "").lower() in ("extreme", "severe") or "warning" in (a.get("event") or "").lower()]
        if severe_warnings:
            nws_status = "NO-GO"
            nws_val = "WARNING"
            nws_detail = f"Active NWS Warning: {severe_warnings[0].get('event')}"
            nws_pts = 55
        elif alerts:
            nws_status = "CAUTION"
            nws_val = f"{len(alerts)} ALERT"
            nws_detail = f"Active NWS Alert: {alerts[0].get('event')}"
            nws_pts = 18
        else:
            upcoming = (nws.get("hourly") or [])[:2]
            thunder = [h for h in upcoming if "thunder" in (h.get("short_forecast") or "").lower() or "t-storm" in (h.get("short_forecast") or "").lower()]
            high_pop = max((h.get("pop_pct") or 0 for h in upcoming), default=0)
            if thunder:
                nws_status = "CAUTION"
                nws_val = "T-STORM"
                nws_detail = f"NWS forecasts thunderstorms at launch coordinates ({thunder[0].get('short_forecast')})."
                nws_pts = 22
            elif high_pop >= 50:
                nws_status = "CAUTION"
                nws_val = f"{high_pop}% POP"
                nws_detail = f"Elevated rain probability ({high_pop}%) in next 2 hours at coordinates."
                nws_pts = 14
            elif high_pop >= 25:
                nws_pts = 5

    checks.append({
        "id": "nws",
        "label": "NWS Point WX",
        "status": nws_status,
        "value": nws_val,
        "detail": nws_detail,
    })
    risk_points["nws"] = nws_pts

    # 8. Airspace & LAANC (12 FAA-Approved USS Providers)
    uasfm_ceil = airspace.get("uasfm_ceiling_ft") if airspace else None
    laanc_req = bool(airspace.get("laanc_likely_required")) if airspace else False
    fc_required = (
        laanc_auth_type == "FC"
        or (laanc_req and uasfm_ceil == 0 and aloft_status not in ("class_g", "not_required", "sgi"))
        or (
            laanc_req
            and uasfm_ceil is not None
            and aloft_ceiling_ft is not None
            and aloft_ceiling_ft > uasfm_ceil
            and aloft_status not in ("class_g", "not_required", "sgi")
        )
    )
    air_status = "GO"
    air_val = "CLASS G"
    air_detail = "Uncontrolled surface airspace (≤ 400 ft AGL)."
    air_pts = 0

    if outside_faa_air:
        air_status = "CAUTION"
        air_val = "NON-US / CAA"
        air_detail = (
            "Outside US FAA jurisdiction — FAA Class Airspace & LAANC do not apply. "
            "Verify airspace class, altitude caps, and permissions with the local national aviation authority (CAA)."
        )
        air_pts = 15
    elif prov and prov.get("status") == "discontinued":
        air_status = "NO-GO"
        air_val = "DISCONTINUED"
        air_detail = (
            f"{laanc_provider_name} consumer LAANC shut down on {prov.get('discontinued_date', '2023-06-22')}. "
            "Select an active FAA-approved USS (Aloft, UASidekick, Airspace Link, or Avision)."
        )
        air_pts = 55
    elif laanc_op_mode == "recreational" and prov and not prov.get("recreational"):
        air_status = "NO-GO"
        air_val = "NO REC LAANC"
        air_detail = (
            f"{laanc_provider_name} does not support recreational LAANC. "
            "Switch to Aloft, UASidekick, AutoPylot, or Airspace Link."
        )
        air_pts = 55
    elif fc_required and prov and not prov.get("part107_fc"):
        air_status = "NO-GO"
        air_val = "NO FC SUPPORT"
        air_detail = (
            f"{laanc_provider_name} does not support Further Coordination (FC) requests above the UASFM grid or in 0 ft grids. "
            "Choose Aloft, UASidekick, FlyFreely, Airspace Link, Avision, AirMatrix, or SkedFlex."
        )
        air_pts = 55
    elif aloft_status == "denied":
        air_status = "NO-GO"
        air_val = "DENIED"
        air_detail = f"{laanc_provider_name} LAANC status marked DENIED."
        air_pts = 55
    elif aloft_status == "sgi":
        cap = aloft_ceiling_ft if aloft_ceiling_ft is not None else 400
        if laanc_sgi_number:
            air_status = "GO"
            air_val = f"SGI {cap}ft"
            air_detail = (
                f"{laanc_provider_name} digital SGI authorization active up to {cap} ft AGL "
                f"(SGI: {laanc_sgi_number})."
            )
            air_pts = 4
        else:
            air_status = "CAUTION"
            air_val = "SGI NO #"
            air_detail = f"{laanc_provider_name} SGI selected — enter FAA SGI authorization number."
            air_pts = 14
    elif aloft_status == "approved":
        if aloft_ceiling_ft == 0 and laanc_auth_type != "FC":
            air_status = "NO-GO"
            air_val = "0 FT GRID"
            air_detail = "0 ft LAANC ceiling — requires Further Coordination (FC) or FAADroneZone authorization."
            air_pts = 55
        else:
            air_status = "GO"
            cap = aloft_ceiling_ft if aloft_ceiling_ft is not None else (uasfm_ceil if uasfm_ceil is not None else 400)
            air_val = f"LAANC {cap}ft"
            meta_parts = []
            if aloft_auth_id:
                meta_parts.append(f"Auth: {aloft_auth_id}")
            if laanc_grid_reference:
                meta_parts.append(f"Grid: {laanc_grid_reference}")
            if laanc_filed_by:
                meta_parts.append(f"Filed by: {laanc_filed_by}")
            meta_suffix = f" ({', '.join(meta_parts)})" if meta_parts else ""
            air_detail = f"{laanc_provider_name} LAANC ({laanc_auth_type}) approved up to {cap} ft AGL{meta_suffix}."
            if laanc_waiver_shared and laanc_provider_id == "flyfreely":
                air_detail += " Operating under shared waiver — confirm authority in FlyFreely."
            air_pts = 4
    elif aloft_status in ("class_g", "not_required"):
        air_status = "GO"
        air_val = "CLASS G"
        air_detail = f"RPIC verified Class G ({laanc_provider_name}) — LAANC authorization not required."
    elif aloft_status == "pending":
        air_status = "CAUTION"
        air_val = "PENDING"
        air_detail = f"{laanc_provider_name} LAANC ({laanc_auth_type}) authorization pending — do not launch until approved."
        air_pts = 18
    elif laanc_req:
        air_status = "CAUTION"
        air_val = f"UASFM {uasfm_ceil}ft" if uasfm_ceil is not None else "CONTROLLED"
        air_detail = f"Controlled surface airspace — verify map & obtain LAANC via {laanc_provider_name} (or another FAA-approved USS)."
        air_pts = 18
    elif airspace and airspace.get("status") == "degraded":
        air_status = "CAUTION"
        air_val = "VERIFY LAANC"
        air_detail = f"FAA ArcGIS unavailable — confirm airspace class in {laanc_provider_name} or B4UFLY."
        air_pts = 12

    if laanc_waiver_shared and air_status == "GO" and "shared waiver" not in air_detail:
        air_detail += " Operating under shared waiver — confirm authority in FlyFreely."

    checks.append({
        "id": "airspace",
        "label": "Airspace & LAANC",
        "status": air_status,
        "value": air_val,
        "detail": air_detail,
    })
    risk_points["airspace"] = air_pts

    # Effective legal max sUAS altitude (AGL)
    caps = [400]
    if tfr_summary and (tfr_summary.get("inside_active_tfr") or tfr_summary.get("inside_nsufr")):
        caps.append(0)
    if min_cloud_max_alt is not None:
        caps.append(max(0, min_cloud_max_alt))
    if aloft_status in ("approved", "sgi") and aloft_ceiling_ft is not None:
        caps.append(max(0, aloft_ceiling_ft))
    elif laanc_req and uasfm_ceil is not None and aloft_status not in ("class_g", "not_required"):
        caps.append(max(0, uasfm_ceil))
    effective_max_alt_ft = min(caps)

    overall = _worst_status(*(c["status"] for c in checks))

    # 0-100 Composite Risk Score & 5-state Risk Level
    raw_score = sum(risk_points.values())
    if overall == "NO-GO":
        risk_score = max(80, min(100, raw_score))
        risk_level = "NO-GO"
    else:
        risk_score = max(0, min(79, raw_score))
        if risk_score >= 60:
            risk_level = "MARGINAL"
        elif risk_score >= 35 or overall == "CAUTION":
            risk_level = "CAUTION"
        elif risk_score >= 15:
            risk_level = "ELEVATED"
        else:
            risk_level = "GO"

    # Primary limiting factor
    rank = {"NO-GO": 2, "CAUTION": 1, "GO": 0}
    sorted_checks = sorted(
        checks,
        key=lambda c: (rank.get(c["status"], 0), risk_points.get(c["id"], 0)),
        reverse=True,
    )
    top_check = sorted_checks[0]
    if top_check["status"] == "GO" and risk_points.get(top_check["id"], 0) == 0:
        limiting_factor = {"label": "None", "status": "GO", "detail": "Optimal Part 107 operating conditions."}
    else:
        limiting_factor = {
            "label": top_check["label"],
            "status": top_check["status"],
            "detail": top_check["detail"],
        }

    reasons = [f"{c['label']}: {c['detail']}" for c in checks if c["status"] != "GO"]
    if not reasons:
        reasons = ["All Part 107.51 / 107.29, TFR, aircraft wind, and airspace checks passed."]

    taf_warnings: list[str] = []
    if taf and taf.get("groups"):
        for g in taf["groups"]:
            if g.get("part107_status") in ("NO-GO", "CAUTION"):
                taf_warnings.append(f"{g.get('change_type')} ({g.get('time_window')}): {g.get('part107_note')}")

    situation_explainer, situation_explainer_parts = _build_situation_explainer(
        overall=overall,
        risk_score=risk_score,
        risk_level=risk_level,
        effective_max_alt_ft=effective_max_alt_ft,
        limiting_factor=limiting_factor,
        checks=checks,
        aircraft=aircraft,
        max_w=max_w,
        max_g=max_g,
        eff_spd=eff_spd,
        eff_gst=eff_gst,
        aloft_120_kt=aloft_120_kt,
        aloft_shear=aloft_shear,
        tfr_summary=tfr_summary,
        airspace=airspace,
        laanc_req=laanc_req,
        uasfm_ceil=uasfm_ceil,
        aloft_status=aloft_status,
        aloft_ceiling_ft=aloft_ceiling_ft,
        laanc_provider_name=laanc_provider_name,
        laanc_auth_type=laanc_auth_type,
        solar=solar,
        night_ops_107_29=night_ops_107_29,
        taf_warnings=taf_warnings,
    )

    return {
        "verdict": overall,
        "risk_score": risk_score,
        "risk_level": risk_level,
        "limiting_factor": limiting_factor,
        "situation_explainer": situation_explainer,
        "situation_explainer_parts": situation_explainer_parts,
        "obs_age_minutes": obs_age_min,
        "effective_max_alt_ft": effective_max_alt_ft,
        "checks": checks,
        "cloud_layers": cloud_evals,
        "summary_reasons": reasons,
        "taf_advisories": taf_warnings[:5],
        "aircraft_advisories": _build_aircraft_advisories(aircraft),
        "effective_wind": {
            "speed_kt": eff_spd,
            "gust_kt": eff_gst,
            "aloft_120m_kt": aloft_120_kt,
            "source": "METAR / NWS Point / Open-Meteo",
        },
        "overrides": {
            "night_ops_107_29": night_ops_107_29,
            "stadium_99_7_verified": stadium_99_7_verified,
            "aloft_laanc_status": aloft_status,
            "aloft_laanc_ceiling_ft": aloft_ceiling_ft,
            "aloft_auth_id": aloft_auth_id,
            "laanc_provider_id": laanc_provider_id,
            "laanc_provider_name": laanc_provider_name,
            "laanc_auth_type": laanc_auth_type,
            "laanc_grid_reference": laanc_grid_reference,
            "laanc_waiver_shared": laanc_waiver_shared,
            "laanc_sgi_number": laanc_sgi_number,
            "laanc_filed_by": laanc_filed_by,
        },
    }
