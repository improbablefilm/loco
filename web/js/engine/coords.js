/** Coordinate, Maps URL, DMS, ICAO lookup & NOAA Solar / Civil Twilight Engine (browser port of core/coords.py & core/solar.py) */

export const EARTH_RADIUS_NM = 3440.065;

export const KNOWN_AIRPORTS = {
  KATL: [33.6407, -84.4277, "Hartsfield–Jackson Atlanta Intl, GA"],
  KBOS: [42.3656, -71.0096, "Boston Logan International, MA"],
  KBWI: [39.1774, -76.6684, "Baltimore/Washington Intl, MD"],
  KCLT: [35.2140, -80.9431, "Charlotte Douglas Intl, NC"],
  KDCA: [38.8512, -77.0402, "Ronald Reagan Washington National, VA"],
  KEWR: [40.6895, -74.1745, "Newark Liberty International, NJ"],
  KIAD: [38.9531, -77.4565, "Washington Dulles Intl, VA"],
  KJFK: [40.6413, -73.7781, "John F. Kennedy Intl, NY"],
  KLGA: [40.7769, -73.8740, "LaGuardia Airport, NY"],
  KPHL: [39.8744, -75.2424, "Philadelphia International, PA"],
  KPIT: [40.4915, -80.2329, "Pittsburgh International, PA"],
  KRDU: [35.8801, -78.7880, "Raleigh–Durham Intl, NC"],
  KRIC: [37.5052, -77.3197, "Richmond International, VA"],
  KBNA: [36.1263, -86.6774, "Nashville International, TN"],
  KCVG: [39.0488, -84.6678, "Cincinnati/Northern Kentucky Intl, KY"],
  KDTW: [42.2162, -83.3554, "Detroit Metropolitan, MI"],
  KIND: [39.7173, -86.2944, "Indianapolis International, IN"],
  KMCI: [39.2976, -94.7139, "Kansas City International, MO"],
  KMDW: [41.7868, -87.7522, "Chicago Midway Intl, IL"],
  KMKE: [42.9472, -87.8966, "Milwaukee Mitchell Intl, WI"],
  KMSP: [44.8848, -93.2223, "Minneapolis–Saint Paul Intl, MN"],
  KORD: [41.9742, -87.9073, "Chicago O'Hare International, IL"],
  KSTL: [38.7487, -90.3700, "St. Louis Lambert Intl, MO"],
  KAUS: [30.1945, -97.6699, "Austin–Bergstrom Intl, TX"],
  KDFW: [32.8998, -97.0403, "Dallas/Fort Worth Intl, TX"],
  KHOU: [29.6454, -95.2789, "William P. Hobby Airport, TX"],
  KIAH: [29.9902, -95.3368, "George Bush Intercontinental, TX"],
  KMSY: [29.9934, -90.2580, "Louis Armstrong New Orleans Intl, LA"],
  KSAT: [29.5337, -98.4698, "San Antonio International, TX"],
  KABQ: [35.0402, -106.6092, "Albuquerque International Sunport, NM"],
  KBOI: [43.5644, -116.2228, "Boise Airport, ID"],
  KDEN: [39.8561, -104.6737, "Denver International Airport, CO"],
  KLAS: [36.0840, -115.1537, "Harry Reid International, NV"],
  KPHX: [33.4373, -112.0078, "Phoenix Sky Harbor Intl, AZ"],
  KSLC: [40.7899, -111.9791, "Salt Lake City International, UT"],
  KBUR: [34.2007, -118.3587, "Hollywood Burbank Airport, CA"],
  KLAX: [33.9416, -118.4085, "Los Angeles International, CA"],
  KOAK: [37.7126, -122.2197, "Oakland International, CA"],
  KPDX: [45.5898, -122.5951, "Portland International, OR"],
  KSAN: [32.7338, -117.1933, "San Diego International, CA"],
  KSEA: [47.4502, -122.3088, "Seattle–Tacoma International, WA"],
  KSFO: [37.6213, -122.3790, "San Francisco International, CA"],
  KSJC: [37.3639, -121.9289, "San Jose Mineta International, CA"],
  KSMF: [38.6951, -121.5901, "Sacramento International, CA"],
  PANC: [61.1743, -149.9964, "Ted Stevens Anchorage Intl, AK"],
  PAFA: [64.8151, -147.8563, "Fairbanks International, AK"],
  PAJN: [58.3550, -134.5763, "Juneau International, AK"],
  PHNL: [21.3187, -157.9225, "Daniel K. Inouye Intl (Honolulu), HI"],
  PHOG: [20.8986, -156.4305, "Kahului Airport, HI"],
  PHKO: [19.7388, -156.0456, "Ellison Onizuka Kona Intl, HI"],
  TJSJ: [18.4394, -66.0018, "Luis Muñoz Marín Intl (San Juan), PR"],
};

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const DECIMAL_PAIR_RE = /^\s*([+-]?\d+(?:\.\d+)?)\s*([NSns])?\s*[,;\s]+\s*([+-]?\d+(?:\.\d+)?)\s*([EWew])?\s*$/;
const ICAO_RE = /^[A-Za-z0-9]{3,4}$/;

export function haversineNm(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG_TO_RAD;
  const p2 = lat2 * DEG_TO_RAD;
  const dp = (lat2 - lat1) * DEG_TO_RAD;
  const dl = (lon2 - lon1) * DEG_TO_RAD;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2.0 * EARTH_RADIUS_NM * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0.0, 1.0 - a)));
}

export function compassBearingDeg(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG_TO_RAD;
  const p2 = lat2 * DEG_TO_RAD;
  const dl = (lon2 - lon1) * DEG_TO_RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * RAD_TO_DEG) + 360.0) % 360.0;
}

export function bearingCardinal(deg) {
  const dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  return dirs[Math.floor((deg + 11.25) / 22.5) % 16];
}

function toDms(value, posHemi, negHemi) {
  const hemi = value >= 0 ? posHemi : negHemi;
  const v = Math.abs(value);
  let deg = Math.floor(v);
  const rem = (v - deg) * 60.0;
  let min = Math.floor(rem);
  let sec = (rem - min) * 60.0;
  if (Math.round(sec * 10) / 10 >= 60.0) {
    sec = 0.0;
    min += 1;
  }
  if (min >= 60) {
    min = 0;
    deg += 1;
  }
  return `${deg}°${String(min).padStart(2, "0")}'${sec.toFixed(1).padStart(4, "0")}"${hemi}`;
}

export function formatCoords(lat, lon) {
  return {
    decimal: `${Number(lat).toFixed(5)}, ${Number(lon).toFixed(5)}`,
    short_decimal: `${Number(lat).toFixed(4)}, ${Number(lon).toFixed(4)}`,
    dms: `${toDms(lat, "N", "S")} ${toDms(lon, "E", "W")}`,
  };
}

function validateLatLon(lat, lon) {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new Error(`Latitude out of range [-90, 90]: ${lat}`);
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new Error(`Longitude out of range [-180, 180]: ${lon}`);
  }
  return [Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6];
}

function extractFromMapsUrl(raw) {
  const low = raw.toLowerCase();
  if (!low.includes("http://") && !low.includes("https://") && !low.includes("maps.")) return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const patterns = [
    /!3d([+-]?\d+\.\d+)!4d([+-]?\d+\.\d+)/,
    /@([+-]?\d+\.\d+),([+-]?\d+\.\d+)/,
    /[?&](?:q|ll|query|destination|center)=([+-]?\d+\.\d+)(?:%2C|,|\s)+([+-]?\d+\.\d+)/i,
  ];
  for (const pat of patterns) {
    const m = decoded.match(pat);
    if (m) return validateLatLon(Number(m[1]), Number(m[2]));
  }
  return null;
}

function parseDmsPair(raw) {
  if (!/[°º'′"″NSEWnsew]/.test(raw)) return null;
  const re = /([+-]?\d+(?:\.\d+)?)\s*[°ºd\s]\s*(?:(\d+(?:\.\d+)?)\s*['′m\s]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:["″s]|'')\s*)?([NSEWnsew])?/g;
  const parts = [];
  let m;
  while ((m = re.exec(raw)) !== null) {
    if (m[2] !== undefined || m[3] !== undefined || m[4] !== undefined) {
      parts.push(m);
    }
  }
  if (parts.length !== 2) return null;

  const vals = parts.map((p) => {
    let deg = Number(p[1]);
    const sign = deg < 0 ? -1 : 1;
    deg = Math.abs(deg);
    const mins = Number(p[2] || 0);
    const secs = Number(p[3] || 0);
    const hemi = p[4] ? p[4].toUpperCase() : null;
    if (mins >= 60 || secs >= 60) throw new Error(`Invalid minutes/seconds in DMS coordinates: ${raw}`);
    let val = sign * (deg + mins / 60.0 + secs / 3600.0);
    if (hemi === "S" || hemi === "W") val = -Math.abs(val);
    else if (hemi === "N" || hemi === "E") val = Math.abs(val);
    return [val, hemi];
  });

  const [[v1, h1], [v2, h2]] = vals;
  const [lat, lon] = (h1 === "E" || h1 === "W") && (h2 === "N" || h2 === "S") ? [v2, v1] : [v1, v2];
  return validateLatLon(lat, lon);
}

async function lookupIcaoOnline(icao) {
  try {
    const resp = await fetch(`/api/proxy?target=awc_stationinfo&ids=${encodeURIComponent(icao)}`);
    if (!resp.ok || resp.status === 204) return null;
    const data = await resp.json();
    if (Array.isArray(data) && data.length) {
      const st = data[0];
      if (st.lat != null && st.lon != null) {
        const [latF, lonF] = validateLatLon(Number(st.lat), Number(st.lon));
        const code = String(st.icaoId || icao).toUpperCase();
        const siteName = st.site || st.name || code;
        return {
          lat: latF,
          lon: lonF,
          icao: code,
          label: `${code} — ${siteName}`,
          source: "awc_stationinfo",
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function parseLocationInput(raw) {
  const text = String(raw || "").trim();
  if (!text) {
    throw new Error("Enter coordinates, Google Maps URL, or ICAO identifier.");
  }

  const urlCoords = extractFromMapsUrl(text);
  if (urlCoords) {
    const [lat, lon] = urlCoords;
    return { lat, lon, icao: null, label: `Pin (${lat.toFixed(4)}, ${lon.toFixed(4)})`, source: "maps_url" };
  }

  const dec = text.match(DECIMAL_PAIR_RE);
  if (dec) {
    let v1 = Number(dec[1]);
    const h1 = (dec[2] || "").toUpperCase();
    let v2 = Number(dec[3]);
    const h2 = (dec[4] || "").toUpperCase();
    if (h1 === "S" || h1 === "W") v1 = -Math.abs(v1);
    else if (h1 === "N" || h1 === "E") v1 = Math.abs(v1);
    if (h2 === "S" || h2 === "W") v2 = -Math.abs(v2);
    else if (h2 === "N" || h2 === "E") v2 = Math.abs(v2);
    const [rawLat, rawLon] = (h1 === "E" || h1 === "W") && (h2 === "N" || h2 === "S") ? [v2, v1] : [v1, v2];
    const [lat, lon] = validateLatLon(rawLat, rawLon);
    return { lat, lon, icao: null, label: `Coords (${lat.toFixed(4)}, ${lon.toFixed(4)})`, source: "decimal" };
  }

  const dms = parseDmsPair(text);
  if (dms) {
    const [lat, lon] = dms;
    return { lat, lon, icao: null, label: `Coords (${lat.toFixed(4)}, ${lon.toFixed(4)})`, source: "dms" };
  }

  if (ICAO_RE.test(text)) {
    const code = text.toUpperCase();
    const candidates = code === "SJU" ? ["TJSJ", code] : [code];
    if (code.length === 3) candidates.push(`K${code}`, `P${code}`, `T${code}`);
    for (const cand of candidates) {
      if (KNOWN_AIRPORTS[cand]) {
        const [lat, lon, desc] = KNOWN_AIRPORTS[cand];
        return { lat, lon, icao: cand, label: `${cand} — ${desc}`, source: "known_airport" };
      }
    }
    for (const cand of candidates) {
      const found = await lookupIcaoOnline(cand);
      if (found) return found;
    }
    throw new Error(`Unknown airport/station identifier: ${code}`);
  }

  throw new Error(
    'Could not parse location. Paste decimal coords (39.8561, -104.6737), DMS (39°51\'22"N 104°40\'25"W), a Google Maps URL, or a US ICAO code (KDEN, KLAX, KJFK).'
  );
}

/* Solar / Civil Twilight (NOAA algorithm, browser port of core/solar.py) */
export function resolveTimezone(lat, lon, tzName = null) {
  if (tzName) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tzName });
      return tzName;
    } catch {
      // fall through
    }
  }
  if (lat < 24.0 && lon < -150.0) return "Pacific/Honolulu";
  if (lat >= 51.0 && lon <= -130.0) return "America/Anchorage";
  if (lat >= 17.0 && lat <= 19.5 && lon >= -68.0 && lon <= -64.0) return "America/Puerto_Rico";
  if (lon < -115.0) return "America/Los_Angeles";
  if (lon < -102.0) return "America/Denver";
  if (lon < -87.0 || (lat >= 24.0 && lat <= 31.5 && lon < -85.0)) return "America/Chicago";
  return "America/New_York";
}

function localDateParts(dateObj, timeZone) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const [y, m, d] = fmt.format(dateObj).split("-").map(Number);
  return { year: y, month: m, day: d };
}

function dayOfYearUtc(year, month, day) {
  const start = Date.UTC(year, 0, 0);
  const cur = Date.UTC(year, month - 1, day);
  return Math.round((cur - start) / 86400000);
}

export function solarElevationDeg(lat, lon, dtUtc = new Date()) {
  const jd = dtUtc.getTime() / 86400000.0 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (((280.460 + 0.9856474 * n) % 360.0) + 360.0) % 360.0;
  const g = ((((357.528 + 0.9856003 * n) % 360.0) + 360.0) % 360.0) * DEG_TO_RAD;
  const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG_TO_RAD;
  const eps = (23.439 - 0.0000004 * n) * DEG_TO_RAD;
  const sinDec = Math.sin(eps) * Math.sin(lam);
  const dec = Math.asin(sinDec);
  const y = Math.tan(eps / 2.0) ** 2;
  const Lrad = L * DEG_TO_RAD;
  const eqTime =
    4.0 *
    RAD_TO_DEG *
    (y * Math.sin(2 * Lrad) -
      2 * 0.016708 * Math.sin(g) +
      4 * 0.016708 * y * Math.sin(g) * Math.cos(2 * Lrad) -
      0.5 * y * y * Math.sin(4 * Lrad) -
      1.25 * 0.016708 * 0.016708 * Math.sin(2 * g));

  const utcMinutes = dtUtc.getUTCHours() * 60.0 + dtUtc.getUTCMinutes() + dtUtc.getUTCSeconds() / 60.0;
  const trueSolarTime = (((utcMinutes + eqTime + 4.0 * lon) % 1440.0) + 1440.0) % 1440.0;
  const hourAngle = (trueSolarTime / 4.0 - 180.0) * DEG_TO_RAD;
  const latRad = lat * DEG_TO_RAD;
  const cosZenith = Math.max(
    -1.0,
    Math.min(1.0, Math.sin(latRad) * Math.sin(dec) + Math.cos(latRad) * Math.cos(dec) * Math.cos(hourAngle))
  );
  return 90.0 - Math.acos(cosZenith) * RAD_TO_DEG;
}

function sunEventUtc(lat, lon, ymd, zenithDeg, rising, timeZone) {
  const nDay = dayOfYearUtc(ymd.year, ymd.month, ymd.day);
  const lngHour = lon / 15.0;
  const t = nDay + ((rising ? 6.0 - lngHour : 18.0 - lngHour) / 24.0);
  const M = 0.9856 * t - 3.289;
  const L = (((M + 1.916 * Math.sin(M * DEG_TO_RAD) + 0.020 * Math.sin(2 * M * DEG_TO_RAD) + 282.634) % 360.0) + 360.0) % 360.0;
  let RA = (((Math.atan(0.91764 * Math.tan(L * DEG_TO_RAD)) * RAD_TO_DEG) % 360.0) + 360.0) % 360.0;
  const lQuad = Math.floor(L / 90.0) * 90.0;
  const raQuad = Math.floor(RA / 90.0) * 90.0;
  RA = (RA + (lQuad - raQuad)) / 15.0;
  const sinDec = 0.39782 * Math.sin(L * DEG_TO_RAD);
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosH = (Math.cos(zenithDeg * DEG_TO_RAD) - sinDec * Math.sin(lat * DEG_TO_RAD)) / (cosDec * Math.cos(lat * DEG_TO_RAD));
  if (cosH > 1.0 || cosH < -1.0) return null;
  let H = rising ? 360.0 - Math.acos(cosH) * RAD_TO_DEG : Math.acos(cosH) * RAD_TO_DEG;
  H /= 15.0;
  const T = H + RA - 0.06571 * t - 6.622;
  const UT = (((T - lngHour) % 24.0) + 24.0) % 24.0;
  let ms = Date.UTC(ymd.year, ymd.month - 1, ymd.day) + UT * 3600000;
  const targetStr = `${ymd.year}-${String(ymd.month).padStart(2, "0")}-${String(ymd.day).padStart(2, "0")}`;
  const candParts = localDateParts(new Date(ms), timeZone);
  const candStr = `${candParts.year}-${String(candParts.month).padStart(2, "0")}-${String(candParts.day).padStart(2, "0")}`;
  if (candStr < targetStr) ms += 86400000;
  else if (candStr > targetStr) ms -= 86400000;
  return new Date(ms);
}

function fmtSolarTimes(dt, timeZone) {
  if (!dt) return { utc: null, local: null, et: null };
  const localStr = dt.toLocaleTimeString("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  });
  return {
    utc: dt.toISOString().replace(/\.\d{3}Z$/, "Z"),
    local: localStr,
    et: localStr,
  };
}

export function computeSolarStatus(lat, lon, nowUtcOrOpts = new Date(), tzNameArg = null) {
  let nowUtc = nowUtcOrOpts;
  let tzName = tzNameArg;
  if (nowUtcOrOpts && !(nowUtcOrOpts instanceof Date) && typeof nowUtcOrOpts === "object") {
    nowUtc = nowUtcOrOpts.nowUtc instanceof Date ? nowUtcOrOpts.nowUtc : new Date();
    tzName = nowUtcOrOpts.tzName ?? tzNameArg ?? null;
  }
  if (!(nowUtc instanceof Date) || Number.isNaN(nowUtc.getTime())) {
    nowUtc = new Date();
  }
  const tzLabel = resolveTimezone(lat, lon, tzName);
  const now = new Date(nowUtc.getTime());
  const ymd = localDateParts(now, tzLabel);
  const elev = Math.round(solarElevationDeg(lat, lon, now) * 100) / 100;
  const civilBegin = sunEventUtc(lat, lon, ymd, 96.0, true, tzLabel);
  const sunrise = sunEventUtc(lat, lon, ymd, 90.833, true, tzLabel);
  const sunset = sunEventUtc(lat, lon, ymd, 90.833, false, tzLabel);
  const civilEnd = sunEventUtc(lat, lon, ymd, 96.0, false, tzLabel);

  const isDaylight = elev >= -0.833;
  let isLegal = false;
  let isCivilTwilight = false;
  if (civilBegin && civilEnd) {
    isLegal = now >= civilBegin && now <= civilEnd;
    isCivilTwilight = isLegal && !isDaylight;
  } else {
    isLegal = elev >= -6.0;
    isCivilTwilight = isLegal && !isDaylight;
  }

  let minutesToEnd = null;
  if (civilEnd && now <= civilEnd) {
    minutesToEnd = Math.floor((civilEnd.getTime() - now.getTime()) / 60000);
  }

  let minutesToBegin = null;
  if (civilBegin) {
    if (now < civilBegin) {
      minutesToBegin = Math.floor((civilBegin.getTime() - now.getTime()) / 60000);
    } else if (civilEnd && now > civilEnd) {
      const nextYmd = localDateParts(new Date(now.getTime() + 86400000), tzLabel);
      const nextBegin = sunEventUtc(lat, lon, nextYmd, 96.0, true, tzLabel);
      if (nextBegin) minutesToBegin = Math.floor((nextBegin.getTime() - now.getTime()) / 60000);
    }
  }

  const phase = isDaylight ? "DAYLIGHT" : isCivilTwilight ? "CIVIL_TWILIGHT" : "NIGHT";
  const nowLocalStr = now.toLocaleString("en-US", {
    timeZone: tzLabel,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  });

  return {
    timezone: tzLabel,
    now_utc: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    now_local: nowLocalStr,
    now_et: nowLocalStr,
    solar_elevation_deg: elev,
    phase,
    is_daylight: isDaylight,
    is_civil_twilight: isCivilTwilight,
    within_107_29_daylight: isLegal,
    minutes_to_twilight_end: minutesToEnd,
    minutes_to_twilight_begin: minutesToBegin,
    civil_twilight_begin: fmtSolarTimes(civilBegin, tzLabel),
    sunrise: fmtSolarTimes(sunrise, tzLabel),
    sunset: fmtSolarTimes(sunset, tzLabel),
    civil_twilight_end: fmtSolarTimes(civilEnd, tzLabel),
  };
}

export function isOutsideUsBounds(lat, lon) {
  const latF = Number(lat);
  const lonF = Number(lon);
  if (!Number.isFinite(latF) || !Number.isFinite(lonF)) return false;
  // CONUS + coastal waters
  if (latF >= 24.0 && latF <= 49.6 && lonF >= -125.5 && lonF <= -66.5) return false;
  // Alaska (including Aleutian Islands crossing the 180° meridian)
  if (latF >= 51.0 && latF <= 71.8 && ((lonF >= -180.0 && lonF <= -129.5) || (lonF >= 172.0 && lonF <= 180.0))) return false;
  // Hawaii + Midway
  if (latF >= 18.5 && latF <= 28.6 && lonF >= -178.6 && lonF <= -154.5) return false;
  // Puerto Rico & USVI
  if (latF >= 17.5 && latF <= 18.8 && lonF >= -68.1 && lonF <= -64.4) return false;
  // Guam & CNMI
  if (latF >= 13.0 && latF <= 21.0 && lonF >= 144.4 && lonF <= 146.5) return false;
  // American Samoa
  if (latF >= -14.8 && latF <= -11.0 && lonF >= -171.3 && lonF <= -168.0) return false;
  return true;
}

export function isOutsideFaaJurisdiction({ lat, lon, nws = null, airspace = null, tfrSummary = null } = {}) {
  let hasFaaHit = false;
  if (airspace && typeof airspace === "object") {
    if (Array.isArray(airspace.uasfm_grids) && airspace.uasfm_grids.length > 0) {
      hasFaaHit = true;
    }
  }
  if (tfrSummary && typeof tfrSummary === "object") {
    if (tfrSummary.inside_active_tfr || tfrSummary.inside_nsufr) {
      hasFaaHit = true;
    }
  }
  if (hasFaaHit) return false;

  if (nws && typeof nws === "object") {
    if (nws.status === "ok") return false;
    if (nws.outside_us_coverage || nws.status === "outside_us") return true;
  }

  if (lat !== null && lat !== undefined && lon !== null && lon !== undefined && isOutsideUsBounds(lat, lon)) {
    return true;
  }
  return false;
}

