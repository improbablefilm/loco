const CACHE_NAME = "uas-part107-v89";

const SHELL_ASSETS = [
  "/css/styles.css?v=89",
  "/css/print.css",
  "/fonts/montserrat-latin.woff2",
  "/fonts/montserrat-italic-latin.woff2",
  "/fonts/jetbrains-mono-latin.woff2",
  "/vendor/leaflet.css?v=89",
  "/vendor/leaflet.js?v=89",
  "/vendor/sql-wasm.js",
  "/vendor/sql-wasm.wasm",
  "/js/pwa_bundle_config.js?v=89",
  "/js/sw_register.js?v=89",
  "/js/app.js?v=89",
  "/js/api.js?v=89",
  "/js/db.js?v=89",
  "/js/scope.js?v=89",
  "/js/launch_map.js?v=89",
  "/js/weather_view.js?v=89",
  "/js/nws_view.js?v=89",
  "/js/tfr_view.js?v=89",
  "/js/airspace_view.js?v=89",
  "/js/laanc_providers.js?v=89",
  "/js/envelope_view.js?v=89",
  "/js/checklist_view.js?v=89",
  "/js/insurance_view.js?v=89",
  "/js/insurance_providers.js?v=89",
  "/js/night_ops_view.js?v=89",
  "/js/mission_log.js?v=89",
  "/js/windy_view.js?v=89",
  "/js/radar_view.js?v=89",
  "/js/map_view.js?v=89",
  "/js/traffic_view.js?v=89",
  "/js/voice_brief.js?v=89",
  "/js/engine/coords.js?v=89",
  "/js/engine/weather_parsers.js?v=89",
  "/js/engine/geo_airspace.js?v=89",
  "/js/engine/decision_engine.js?v=89",
  "/js/engine/pwa_backend.js?v=89",
  "/pages/about.html",
  "/pages/privacy.html",
  "/manifest.json",
  "/favicon.ico",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          SHELL_ASSETS.map((asset) =>
            fetch(asset, { cache: "reload" })
              .then((resp) => {
                if (resp && resp.ok && !resp.redirected) {
                  return cache.put(asset, resp);
                }
                return null;
              })
              .catch(() => null)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (url.origin !== self.location.origin) {
    return;
  }

  if (
    req.method !== "GET" ||
    url.pathname.startsWith("/api/") ||
    url.pathname === "/login" ||
    url.pathname === "/logout"
  ) {
    return;
  }

  // Network-first with cache fallback for app shell assets
  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.status === 200 && !resp.redirected) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return resp;
      })
      .catch(() => caches.match(req))
  );
});
