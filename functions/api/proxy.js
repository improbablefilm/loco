/**
 * Stateless CORS Relay for L.O.C.O. Standalone PWA (Cloudflare Pages Function)
 * Zero logging, zero storage, zero cookies, strict upstream allowlist.
 */

const UA = "LOCO-UAS-PWA/1.0 (https://runloco.org; shot@improbablefilm.com)";
const CANONICAL_ORIGIN = "https://runloco.org";

function getAllowedOrigin(request) {
  const origin = (request?.headers?.get("Origin") || "").trim();
  if (!origin) return null;
  if (origin === CANONICAL_ORIGIN) return origin;
  if (/^https:\/\/[a-z0-9-]+\.loco\.[a-z0-9-]+\.workers\.dev$/i.test(origin)) return origin;
  if (/^https:\/\/[a-z0-9-]+\.pages\.dev$/i.test(origin)) return origin;
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return origin;
  return false;
}

function buildCorsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin || CANONICAL_ORIGIN,
    Vary: "Origin",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "X-Content-Type-Options": "nosniff",
  };
}

function jsonError(status, message, origin = CANONICAL_ORIGIN) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...buildCorsHeaders(origin),
    },
  });
}

function validateProxyOrigin(request) {
  const secFetchSite = (request?.headers?.get("Sec-Fetch-Site") || "").trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    return { ok: false, error: jsonError(403, "Cross-site request blocked") };
  }
  const allowedOrigin = getAllowedOrigin(request);
  if (allowedOrigin === false) {
    return { ok: false, error: jsonError(403, "Origin not allowed") };
  }
  return { ok: true, origin: allowedOrigin || CANONICAL_ORIGIN };
}

function buildUpstreamRequest(url) {
  const sp = url.searchParams;
  const target = (sp.get("target") || "").trim();

  if (target === "awc_metar") {
    const u = new URL("https://aviationweather.gov/api/data/metar");
    for (const key of ["bbox", "ids", "hours", "format"]) {
      const val = sp.get(key);
      if (val) u.searchParams.set(key, val);
    }
    if (!u.searchParams.has("format")) u.searchParams.set("format", "json");
    return { url: u.toString(), ttl: 180, accept: "application/json" };
  }

  if (target === "awc_taf") {
    const u = new URL("https://aviationweather.gov/api/data/taf");
    for (const key of ["bbox", "ids", "format"]) {
      const val = sp.get(key);
      if (val) u.searchParams.set(key, val);
    }
    if (!u.searchParams.has("format")) u.searchParams.set("format", "json");
    return { url: u.toString(), ttl: 300, accept: "application/json" };
  }

  if (target === "awc_stationinfo") {
    const ids = (sp.get("ids") || "").trim();
    if (!/^[A-Za-z0-9,]{1,40}$/.test(ids)) {
      throw new Error("Invalid station ids parameter");
    }
    const u = new URL("https://aviationweather.gov/api/data/stationinfo");
    u.searchParams.set("ids", ids);
    u.searchParams.set("format", "json");
    return { url: u.toString(), ttl: 86400, accept: "application/json" };
  }

  if (target === "faa_tfr_wfs") {
    return {
      url: "https://tfr.faa.gov/geoserver/TFR/ows?service=WFS&version=1.1.0&request=GetFeature&typeName=TFR:V_TFR_LOC&outputFormat=application/json",
      ttl: 300,
      accept: "application/json",
    };
  }

  if (target === "faa_tfr_list") {
    return {
      url: "https://tfr.faa.gov/tfrapi/exportTfrList",
      ttl: 300,
      accept: "application/json",
    };
  }

  if (target === "adsb_lol") {
    const lat = Number(sp.get("lat"));
    const lon = Number(sp.get("lon"));
    const dist = Math.max(1, Math.min(50, Math.round(Number(sp.get("dist") || 15))));
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw new Error("Invalid coordinates for ADS-B query");
    }
    const latKey = lat.toFixed(2);
    const lonKey = lon.toFixed(2);
    return {
      url: `https://api.adsb.lol/v2/lat/${latKey}/lon/${lonKey}/dist/${dist}`,
      cacheKey: `${CANONICAL_ORIGIN}/api/proxy?target=adsb_lol&lat=${latKey}&lon=${lonKey}&dist=${dist}`,
      ttl: 25,
      accept: "application/json",
    };
  }

  if (target === "adsb_fi") {
    const lat = Number(sp.get("lat"));
    const lon = Number(sp.get("lon"));
    const dist = Math.max(1, Math.min(50, Math.round(Number(sp.get("dist") || 15))));
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw new Error("Invalid coordinates for ADS-B query");
    }
    const latKey = lat.toFixed(2);
    const lonKey = lon.toFixed(2);
    return {
      url: `https://opendata.adsb.fi/api/v2/lat/${latKey}/lon/${lonKey}/dist/${dist}`,
      cacheKey: `${CANONICAL_ORIGIN}/api/proxy?target=adsb_fi&lat=${latKey}&lon=${lonKey}&dist=${dist}`,
      ttl: 25,
      accept: "application/json",
    };
  }

  if (target === "opensky") {
    const lat = Number(sp.get("lat"));
    const lon = Number(sp.get("lon"));
    const dist = Math.max(1, Math.min(50, Math.round(Number(sp.get("dist") || 15))));
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw new Error("Invalid coordinates for OpenSky query");
    }
    const latNum = Number(lat.toFixed(2));
    const lonNum = Number(lon.toFixed(2));
    const latKey = latNum.toFixed(2);
    const lonKey = lonNum.toFixed(2);
    const dlat = dist / 60.0;
    const dlon = dist / (60.0 * Math.max(0.2, Math.abs(Math.cos((latNum * Math.PI) / 180))));
    const lamin = (latNum - dlat).toFixed(2);
    const lomin = (lonNum - dlon).toFixed(2);
    const lamax = (latNum + dlat).toFixed(2);
    const lomax = (lonNum + dlon).toFixed(2);
    return {
      url: `https://opensky-network.org/api/states/all?lamin=${lamin}&lomin=${lomin}&lamax=${lamax}&lomax=${lomax}`,
      cacheKey: `${CANONICAL_ORIGIN}/api/proxy?target=opensky&lat=${latKey}&lon=${lonKey}&dist=${dist}`,
      ttl: 45,
      accept: "application/json",
    };
  }

  if (target === "nominatim") {
    const u = new URL("https://nominatim.openstreetmap.org/search");
    for (const key of ["q", "postalcode", "limit", "addressdetails"]) {
      const val = sp.get(key);
      if (val) u.searchParams.set(key, val);
    }
    u.searchParams.set("countrycodes", "us");
    u.searchParams.set("format", "jsonv2");
    if (!u.searchParams.has("q") && !u.searchParams.has("postalcode")) {
      throw new Error("Missing search query for nominatim");
    }
    return { url: u.toString(), ttl: 86400, accept: "application/json" };
  }

  throw new Error("Unsupported or missing proxy target");
}

export async function onRequestOptions({ request } = {}) {
  const originCheck = validateProxyOrigin(request);
  if (!originCheck.ok) {
    return originCheck.error;
  }
  return new Response(null, { status: 204, headers: buildCorsHeaders(originCheck.origin) });
}

export async function onRequestGet({ request }) {
  const originCheck = validateProxyOrigin(request);
  if (!originCheck.ok) {
    return originCheck.error;
  }
  const corsHeaders = buildCorsHeaders(originCheck.origin);

  const reqUrl = new URL(request.url);
  let spec;
  try {
    spec = buildUpstreamRequest(reqUrl);
  } catch (err) {
    return jsonError(400, err?.message || "Invalid proxy request", originCheck.origin);
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(spec.cacheKey || reqUrl.toString(), { method: "GET" });
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const cachedHeaders = new Headers(cached.headers);
      for (const [k, v] of Object.entries(corsHeaders)) {
        cachedHeaders.set(k, v);
      }
      return new Response(cached.body, {
        status: cached.status,
        headers: cachedHeaders,
      });
    }
  }

  try {
    const upstreamResp = await fetch(spec.url, {
      method: "GET",
      headers: {
        "User-Agent": UA,
        Accept: spec.accept,
      },
    });

    const body = await upstreamResp.arrayBuffer();
    const contentType = upstreamResp.headers.get("Content-Type") || "application/json; charset=utf-8";
    const respHeaders = new Headers({
      "Content-Type": contentType,
      "Cache-Control": upstreamResp.ok ? `public, max-age=${spec.ttl}` : "no-store",
      ...corsHeaders,
    });
    if (upstreamResp.status === 429) {
      const retryAfter = upstreamResp.headers.get("Retry-After");
      if (retryAfter) {
        respHeaders.set("Retry-After", retryAfter);
      }
    }

    const out = new Response(body, {
      status: upstreamResp.status,
      headers: respHeaders,
    });

    if (cache && upstreamResp.ok && spec.ttl > 0) {
      await cache.put(cacheKey, out.clone());
    }
    return out;
  } catch (err) {
    return jsonError(502, `Upstream fetch failed: ${err?.message || "network error"}`, originCheck.origin);
  }
}
