"""Offline NOAA solar position, sunrise/sunset, and 14 CFR 107.29 civil twilight calculator."""

from __future__ import annotations

import math
from datetime import date, datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

DEFAULT_EASTERN_TZ = ZoneInfo("America/New_York")


def resolve_timezone(lat: float, lon: float, tz_name: str | None = None) -> tuple[str, ZoneInfo]:
    """Resolve IANA timezone name (using NWS tz_name or US lat/lon fallback)."""
    if tz_name:
        try:
            return tz_name, ZoneInfo(tz_name)
        except Exception:
            pass
    # Hawaii & US Pacific Islands
    if lat < 24.0 and lon < -150.0:
        return "Pacific/Honolulu", ZoneInfo("Pacific/Honolulu")
    # Alaska
    if lat >= 51.0 and lon <= -130.0:
        return "America/Anchorage", ZoneInfo("America/Anchorage")
    # Puerto Rico & USVI
    if 17.0 <= lat <= 19.5 and -68.0 <= lon <= -64.0:
        return "America/Puerto_Rico", ZoneInfo("America/Puerto_Rico")
    # CONUS longitude bands
    if lon < -115.0:
        return "America/Los_Angeles", ZoneInfo("America/Los_Angeles")
    if lon < -102.0:
        return "America/Denver", ZoneInfo("America/Denver")
    # Central Time (west of ~85W)
    if lon < -87.0 or (24.0 <= lat <= 31.5 and lon < -85.0):
        return "America/Chicago", ZoneInfo("America/Chicago")
    return "America/New_York", DEFAULT_EASTERN_TZ


def _julian_day(dt_utc: datetime) -> float:
    dt = dt_utc.astimezone(timezone.utc)
    return dt.timestamp() / 86400.0 + 2440587.5


def solar_elevation_deg(lat: float, lon: float, dt_utc: datetime) -> float:
    """Compute apparent solar elevation angle (degrees) using NOAA equations."""
    jd = _julian_day(dt_utc)
    n = jd - 2451545.0
    L = (280.460 + 0.9856474 * n) % 360.0
    g = math.radians((357.528 + 0.9856003 * n) % 360.0)
    lam = math.radians(L + 1.915 * math.sin(g) + 0.020 * math.sin(2 * g))
    eps = math.radians(23.439 - 0.0000004 * n)

    sin_dec = math.sin(eps) * math.sin(lam)
    dec = math.asin(sin_dec)

    # Equation of time in minutes
    y = math.tan(eps / 2.0) ** 2
    L_rad = math.radians(L)
    eq_time = 4.0 * math.degrees(
        y * math.sin(2 * L_rad)
        - 2 * 0.016708 * math.sin(g)
        + 4 * 0.016708 * y * math.sin(g) * math.cos(2 * L_rad)
        - 0.5 * y * y * math.sin(4 * L_rad)
        - 1.25 * 0.016708 * 0.016708 * math.sin(2 * g)
    )

    dt = dt_utc.astimezone(timezone.utc)
    utc_minutes = dt.hour * 60.0 + dt.minute + dt.second / 60.0
    true_solar_time = (utc_minutes + eq_time + 4.0 * lon) % 1440.0
    hour_angle = math.radians(true_solar_time / 4.0 - 180.0)

    lat_rad = math.radians(lat)
    cos_zenith = math.sin(lat_rad) * math.sin(dec) + math.cos(lat_rad) * math.cos(dec) * math.cos(hour_angle)
    cos_zenith = max(-1.0, min(1.0, cos_zenith))
    zenith_deg = math.degrees(math.acos(cos_zenith))
    return 90.0 - zenith_deg


def _sun_event_utc(
    lat: float,
    lon: float,
    target_date: date,
    zenith_deg: float,
    rising: bool,
    local_tz: ZoneInfo = DEFAULT_EASTERN_TZ,
) -> datetime | None:
    """Compute sunrise/sunset or civil twilight UTC datetime for a given zenith angle."""
    n_day = target_date.timetuple().tm_yday
    lng_hour = lon / 15.0
    t = n_day + ((6.0 - lng_hour) / 24.0 if rising else (18.0 - lng_hour) / 24.0)

    M = 0.9856 * t - 3.289
    L = (M + 1.916 * math.sin(math.radians(M)) + 0.020 * math.sin(math.radians(2 * M)) + 282.634) % 360.0

    RA = math.degrees(math.atan(0.91764 * math.tan(math.radians(L)))) % 360.0
    l_quadrant = math.floor(L / 90.0) * 90.0
    ra_quadrant = math.floor(RA / 90.0) * 90.0
    RA = (RA + (l_quadrant - ra_quadrant)) / 15.0

    sin_dec = 0.39782 * math.sin(math.radians(L))
    cos_dec = math.cos(math.asin(sin_dec))

    cos_h = (
        math.cos(math.radians(zenith_deg)) - sin_dec * math.sin(math.radians(lat))
    ) / (cos_dec * math.cos(math.radians(lat)))

    if cos_h > 1.0 or cos_h < -1.0:
        return None

    H = 360.0 - math.degrees(math.acos(cos_h)) if rising else math.degrees(math.acos(cos_h))
    H /= 15.0

    T = H + RA - 0.06571 * t - 6.622
    UT = (T - lng_hour) % 24.0

    base = datetime(target_date.year, target_date.month, target_date.day, tzinfo=timezone.utc)
    candidate = base + timedelta(hours=UT)
    # Handle UTC date rollover relative to local date
    local_candidate = candidate.astimezone(local_tz).date()
    if local_candidate < target_date:
        candidate += timedelta(days=1)
    elif local_candidate > target_date:
        candidate -= timedelta(days=1)
    return candidate


def _fmt_times(dt: datetime | None, local_tz: ZoneInfo = DEFAULT_EASTERN_TZ) -> dict[str, str | None]:
    if dt is None:
        return {"utc": None, "local": None, "et": None}
    local_str = dt.astimezone(local_tz).strftime("%I:%M %p %Z")
    return {
        "utc": dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "local": local_str,
        "et": local_str,
    }


def compute_solar_status(
    lat: float,
    lon: float,
    now_utc: datetime | None = None,
    tz_name: str | None = None,
) -> dict[str, Any]:
    """Compute daylight and 14 CFR 107.29 civil twilight status for coordinates."""
    tz_label, local_tz = resolve_timezone(lat, lon, tz_name)
    now = (now_utc or datetime.now(timezone.utc)).astimezone(timezone.utc)
    local_date = now.astimezone(local_tz).date()

    elev = round(solar_elevation_deg(lat, lon, now), 2)
    civil_begin = _sun_event_utc(lat, lon, local_date, 96.0, rising=True, local_tz=local_tz)
    sunrise = _sun_event_utc(lat, lon, local_date, 90.833, rising=True, local_tz=local_tz)
    sunset = _sun_event_utc(lat, lon, local_date, 90.833, rising=False, local_tz=local_tz)
    civil_end = _sun_event_utc(lat, lon, local_date, 96.0, rising=False, local_tz=local_tz)

    is_daylight = elev >= -0.833
    is_civil_twilight = False
    if civil_begin and civil_end:
        is_legal_day_or_twilight = civil_begin <= now <= civil_end
        is_civil_twilight = is_legal_day_or_twilight and not is_daylight
    else:
        is_legal_day_or_twilight = elev >= -6.0
        is_civil_twilight = is_legal_day_or_twilight and not is_daylight

    minutes_to_twilight_end: int | None = None
    if civil_end and now <= civil_end:
        minutes_to_twilight_end = int((civil_end - now).total_seconds() // 60)

    minutes_to_twilight_begin: int | None = None
    if civil_begin:
        if now < civil_begin:
            minutes_to_twilight_begin = int((civil_begin - now).total_seconds() // 60)
        elif civil_end and now > civil_end:
            next_begin = _sun_event_utc(lat, lon, local_date + timedelta(days=1), 96.0, rising=True, local_tz=local_tz)
            if next_begin:
                minutes_to_twilight_begin = int((next_begin - now).total_seconds() // 60)

    if is_daylight:
        phase = "DAYLIGHT"
    elif is_civil_twilight:
        phase = "CIVIL_TWILIGHT"
    else:
        phase = "NIGHT"

    local_now_str = now.astimezone(local_tz).strftime("%Y-%m-%d %I:%M %p %Z")
    return {
        "timezone": tz_label,
        "now_utc": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "now_local": local_now_str,
        "now_et": local_now_str,
        "solar_elevation_deg": elev,
        "phase": phase,
        "is_daylight": is_daylight,
        "is_civil_twilight": is_civil_twilight,
        "within_107_29_daylight": is_legal_day_or_twilight,
        "minutes_to_twilight_end": minutes_to_twilight_end,
        "minutes_to_twilight_begin": minutes_to_twilight_begin,
        "civil_twilight_begin": _fmt_times(civil_begin, local_tz),
        "sunrise": _fmt_times(sunrise, local_tz),
        "sunset": _fmt_times(sunset, local_tz),
        "civil_twilight_end": _fmt_times(civil_end, local_tz),
    }
