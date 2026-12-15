/**
 * Stateless CORS Relay for L.O.C.O. Standalone PWA (Cloudflare Pages Function)
 * Zero logging, zero storage, zero cookies, strict upstream allowlist.
 */

const UA = "LOCO-UAS-PWA/1.0 (https://runloco.org; shot@improbablefilm.com)";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept",
  "X-Content-Type-Options": "nosniff",
};

function jsonError(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
    },
  });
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
    return {
      url: `https://api.adsb.lol/v2/lat/${lat.toFixed(4)}/lon/${lon.toFixed(4)}/dist/${dist}`,
      ttl: 10,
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
    return {
      url: `https://opendata.adsb.fi/api/v2/lat/${lat.toFixed(4)}/lon/${lon.toFixed(4)}/dist/${dist}`,
      ttl: 10,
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

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request }) {
  const reqUrl = new URL(request.url);
  let spec;
  try {
    spec = buildUpstreamRequest(reqUrl);
  } catch (err) {
    return jsonError(400, err?.message || "Invalid proxy request");
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(reqUrl.toString(), { method: "GET" });
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return cached;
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
      ...CORS_HEADERS,
    });

    const out = new Response(body, {
      status: upstreamResp.status,
      headers: respHeaders,
    });

    if (cache && upstreamResp.ok && spec.ttl > 0) {
      await cache.put(cacheKey, out.clone());
    }
    return out;
  } catch (err) {
    return jsonError(502, `Upstream fetch failed: ${err?.message || "network error"}`);
  }
}
