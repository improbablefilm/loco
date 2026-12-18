# UAS LIVE OPS CONTROL ONLINE (L.O.C.O.)
**An Improbable Film Project V 1.0** · **Classification:** `14 CFR PART 107 | FAA | WX`

**UAS Live Ops Control Online (L.O.C.O.)** (*An Improbable Film Project V 1.0*) is a single integrated pre-flight decision-support platform for **14 CFR Part 107** sUAS operations, built with **Python 3 stdlib + Vanilla HTML5/CSS3/ES Modules + SQLite + Vendored Leaflet** (zero external build or runtime dependencies) and deterministic parallel data collectors.

---

## Quickstart

### Live Standalone Public PWA (Cloudflare Workers Static Assets)
* **Live URL (Canonical Origin):** [https://runloco.org](https://runloco.org) (`www.runloco.org` 301-redirects to `https://runloco.org` at the Cloudflare edge so browser `IndexedDB`/`localStorage` stays on one origin) · **Repository:** [github.com/improbablefilm/loco](https://github.com/improbablefilm/loco) · **License:** MIT (`LICENSE`)
* **Architecture:** Static edge bundle (`dist/` built with `python3 scripts/build.py` and deployed with `npx wrangler deploy` via `wrangler.jsonc` + `worker.js`), zero user accounts, zero tracking, self-hosted fonts, strict CSP, and browser-local SQLite (`sql.js` WASM + IndexedDB).

### Local Development / Offline Workstation

```bash
python3 server.py
```

Open **http://127.0.0.1:8080** in your browser.

Optional flags:

```bash
python3 server.py --host 127.0.0.1 --port 8080
```

> **Note after updates:** Restart `python3 server.py` so backend route changes load into memory, and do a hard reload (`Cmd+Shift+R` on macOS) to refresh the PWA Service Worker cache (`uas-part107-v89`).

### Nationwide US Coverage (All 50 States & Territories)
* **Nationwide US Operations (`LOCO_SCOPE=nationwide`):** Operable nationwide across all 50 US states and territories. Resolves major US ICAO/FAA LID codes (`KDEN`, `KLAX`, `KJFK`, `KORD`, `PANC`, `PHNL`, `TJSJ`, etc.) plus any station via live AviationWeather lookup, covers all US timezones (Eastern, Central, Mountain, Pacific, Alaska, Hawaii, Puerto Rico), and displays **Ops Area (≤ 25 NM)**, **Nearby Regional (≤ 150 NM)**, and **All US National TFR Awareness**.

---

## Capabilities

### 1. Coordinate-First Input & Language Lock
* **Multi-format Location Bar & Launch L.O.C.O. From Map (Standby-First):** Starts in **STANDBY** with no preloaded telemetry overlays; includes a top **Launch L.O.C.O. From Map** picker with a **City / ZIP / P.O. Box + ZIP / Address / Landmark Search Box** (`/api/geocode`), draggable pin (with on-pin **Run L.O.C.O. Here** popup button), instant loading feedback (fixed top progress sweep bar, button spinner with duplicate-click lock, and auto-scroll to the dashboard on map launch), mobile layout-settle sizing (`ResizeObserver`/`pageshow`) + automatic CartoDB Voyager backup tile fallback, and **zero weather, airspace, TFR, or traffic overlays**, paired with a 4-step **How to Start Using L.O.C.O.** Quick Start Guide, plus decimal coordinates, DMS, Google Maps URLs, or US ICAO identifiers (`KDEN`, `KLAX`, `KJFK`, `KORD`, etc.).
* **Quick Picks & Field GPS:** One-tap device **GPS** (`navigator.geolocation`), **Saved Locations** manager (`Save Location` / `Delete` — starts empty with no preloaded presets), and **Recent Locations** selector (capped at the 10 most recent runs).
* **English UI Lock:** Enforces `en` / `en-US` across HTML (`translate="no"` / `notranslate`), HTTP `Content-Language: en`, Windy (`lang=en`), `en-US` Web Speech readout, and US number formatting.

### 2. Six Deterministic Parallel Brief Collectors (SQLite-Backed TTL Cache)
1. **METAR & Station Discovery (`aviationweather.gov`):** Ranks nearest stations by NM distance, pairs primary with secondary cross-check, computes per-layer cloud clearances, renders a **12-hour METAR table + inline SVG sparklines** (visibility, ceiling, wind/gusts), and detects stale observations (`> 75 min`).
2. **TAF Forecast Collector (`aviationweather.gov`):** Resolves nearest valid TAF and evaluates `INITIAL`, `FM`, `TEMPO`, `PROB30/40`, and `BECMG` blocks against Part 107.51 minimums.
3. **NWS Hyper-Local Point WX & Alerts (`api.weather.gov`):** Exact-coordinate hourly surface wind/gusts, precipitation/thunderstorm probability, active NWS warnings/watches, and automatic IANA `timeZone` resolution across all US timezones (e.g., `America/New_York`, `America/Chicago`, `America/Denver`, `America/Los_Angeles`).
4. **Boundary-Layer Winds Aloft & Shear (`api.open-meteo.com`):** Fetches `10m`, `80m` (~260 ft), `120m` (~400 ft), and `180m` (~590 ft) AGL winds and flags low-level shear (`≥ 1.5x` surface wind or `≥ 10 kt` delta).
5. **FAA TFR & 14 CFR § 99.7 NSUFR Tracker (`tfr.faa.gov` + FAA ArcGIS `DoD_Mar_13` / Part-Time NSUFR / Prohibited Areas):** Computes exact point-in-polygon and server-side intersection plus NM distance across live WFS TFR polygons, `tfrapi/exportTfrList`, all 2,295 permanent **14 CFR § 99.7 National Security UAS Flight Restrictions** (including U.S./Mexico border SSI zones cross-linked to non-geometry FDC NOTAMs such as `FDC 6/1207` / `6/1205` with CBP/agency waiver POCs), active Part-Time NSUFRs, and FAA **Prohibited Areas** (`P-xx`, 14 CFR § 91.133) — enforcing hard **`NO-GO` (`0 ft AGL`, risk `100`)** with statutory notices (`49 U.S.C. § 40103(b)(3)`, `10 U.S.C. § 130i`, `6 U.S.C. § 124n`), **Ops Area (≤ 25 NM)**, **Regional (≤ 150 NM) & US National Awareness**, and manual stadium event verification.
6. **LAANC & Airspace Notification (FAA ArcGIS UASFM + Class Airspace + 12 FAA-Approved USS):** Separates surface controlled airspace from overlying shelves at exact coordinates (accurately distinguishing FAA `LOWER_CODE="SFC"` AGL vertical datums and **14 CFR § 107.41** Class E sub-types: `CLASS_E2` airport surface areas vs. `CLASS_E3/E4` advisory extensions vs. `CLASS_E5/E6` `700 / 1,200 ft AGL` overlying shelves), queries bounding-box GeoJSON polygons for nearby Class B/C/D and surface Class E zones and UASFM LAANC grids (4-decimal `airspace_v5:` IndexedDB cache / `airspace_v2:` SQLite cache across 726 LAANC airports), integrates a multi-provider **LAANC** workflow (`config/laanc-providers.json` v1.1 covering 12 active FAA-approved USS across Tiers 1–3 + discontinued `AirMap` guard), validates Further Coordination (`FC`), platform compatibility, `FlyFreely` shared waivers, and `UASidekick` digital `SGI` authorizations, and persists grid reference, auth type, and Auth ID logging.

### 3. Multi-Map Tactical & Airspace Suite
* **Tactical Map & TFR Suite (`web/js/map_view.js`, `web/js/tfr_view.js`):**
  * **Airspace & TFR Map (AIRSPACE Band, Right of LAANC):** Vendored Leaflet 1.9.4 map rendering FAA Class B / C / D and surface Class E (`CLASS_E2`/`E3`/`E4`) airspace polygons (`map_airspace`, excluding statewide/regional `CLASS_E5`/`E6` `700/1,200 ft AGL` transition blankets so Part 107 maps stay uncluttered), UASFM LAANC ceiling grids (`map_uasfm`), live FAA TFR polygons, 5 NM buffer ring, 25 NM ops ring, METAR station pins, interactive **Airspace / LAANC Grid / TFRs** layer toggles, FAA Zone color legend, and click-to-run L.O.C.O. (with NEXRAD weather radar dedicated solely to the **Weather Radar — NOAA NEXRAD** panel).
  * **FAA Visualize It (Toggle):** Embeds the official FAA ArcGIS Experience centered dynamically on active coordinates via Web Mercator (`EPSG:3857` / `WKID 102100`) with **Site / Area / Region** zoom presets and synced external link.
  * **FAA TFR Tracker & 14 CFR 99.7 (AIRSPACE Band — Directly Under Tactical Map):** Compact collapsible module embedded beneath the Tactical Map legend inside `#panel-tactical-map`, surfacing active Ops Area (`≤ 25 NM`) status + `14 CFR 99.7` stadium verification while expanding **Nearby (≤ 150 NM) / All US National** filtered TFR tables on demand.
* **Weather Maps Suite (`web/js/radar_view.js`, `web/js/windy_view.js`):**
  * **Weather Radar Map — NOAA / NWS NEXRAD Doppler (WEATHER Band, Left of NWS Point Forecast):** Standalone interactive Leaflet map pulling animated 50-minute (11-frame, 5-minute step) Iowa Environmental Mesonet (IEM) NOAA NEXRAD reflectivity loops with **Play 50m / Pause**, timeline scrubber, **Site / Area / Region** zoom presets, opacity control, concentric **5 / 25 / 50 NM** perimeter rings, METAR station markers, dBZ color scale, and direct **NWS Radar ↗** link.
  * **Windy.com Surface Wind & Gust Map (AIRCRAFT & WINDS Band, Right of Aircraft Envelope & Winds):** Paired directly beside **Aircraft Envelope & Winds** and synced to active coordinates with **Wind (kt)**, **Wind Gusts**, **Rain / Thunder**, and **Clouds** overlays.
* **Airspace Traffic Map — Live ADS-B (`core/traffic.py`, `web/js/traffic_view.js`):**
  * **Standalone Public PWA (`runloco.org`):** Defaults to direct browser-side **Airplanes.live** interactive radar (`globe.airplanes.live` with `&hideSidebar`) loaded from the pilot's own IP, paired with an **on-demand** **Nearby Manned Traffic** JSON table powered by authenticated `api.adsb.lol` (`x-api-key` via Cloudflare Worker Secret `ADSB_LOL_API_KEY`, 2-decimal coordinate-coalesced `30s` edge cache, strict `Retry-After` circuit breaker, and zero background auto-polling) plus direct **FlightAware Live ↗** links.
  * **Local Workstation (`python3 server.py`):** Polls open ADS-B feeds (`opendata.adsb.fi` / `opensky-network.org`) every 30s with a 10s SQLite cache and configurable `5 / 15 / 25 NM` radius, rotated directional aircraft/helicopter SVG markers, `HIGH` / `MEDIUM` / `LOW` proximity alerts, **Airplanes.live** embed toggle, **Nearby Manned Traffic** filterable table, and per-flight **FlightAware Live ↗** links *(FlightAware blocks direct iframe embedding via `X-Frame-Options: SAMEORIGIN`)*.

### 4. 0–100 Composite Risk Engine, Situation Brief, Voice Brief & Offline Solar
* Evaluates 8 checks (`Visibility`, `Cloud Clearance`, `Wind, Gusts & Shear`, `METAR WX & Thermal`, `TFR & NOTAMs`, `Daylight 107.29`, `NWS Point WX`, `Airspace & LAANC`) into a 2-column Composite Assessment banner (`GO / CAUTION / NO-GO / STANDBY`), a `0–100` risk score (`GO / ELEVATED / CAUTION / MARGINAL / NO-GO`), effective max AGL ceiling, primary **Limiting Factor**, a structured right-column **Situation Brief** editorial card (`situation_explainer` + `situation_explainer_parts`), and a full-width 4×2 rule-chip bar—synced across the Manual METAR/TAF modal, Printable/PDF brief, and **Speak Brief** (`web/js/voice_brief.js`).
* Includes offline NOAA solar/civil twilight math (`core/solar.py`) and manual raw METAR/TAF evaluation modal.

### 5. Aircraft Profiles, Night Ops, L.O.C.O. Preflight Checklist, Multi-Provider Insurance, Mission Log & PWA
* **Aircraft Profiles & Redesigned Aircraft Envelope (`config/aircraft-profiles.json`, `web/js/envelope_view.js`, `core/decision_engine.py`):** Fact-checked **18-aircraft fleet catalog across 6 categories** (Sub-250g, Prosumer, Enterprise Inspection, Thermal / Public Safety, Enterprise Heavy Lift, and VTOL / Fixed-Wing) defaulting to `DJI Mavic 2 Pro`, including **Category 1 OOP** (`DJI Neo`, `Mini 4 Pro`, `Mini 3`), **NDAA / Blue UAS** (`Skydio X10`, `X10D`, `Parrot ANAFI USA`, `Red Cat Teal 2`), and **VTOL** (`Autel Dragonfish Lite`). The **Aircraft Envelope & Winds** panel pairs beside **Windy.com** with a self-explaining verdict banner synchronized to a trigger-specific header badge (`ENVELOPE OK`, `[PARAM] MARGINAL`, `FOG RISK`, `SHEAR WARNING`, `MODERATE SHEAR`, `CHECK MANUALLY`, and trigger-accurate NO-GO banners: `ENVELOPE EXCEEDED — NO-GO`, `PRECIPITATION NO-GO`, `WEATHER NO-GO`, `VISIBILITY NO-GO`, `MULTIPLE HAZARDS — NO-GO`), 3-zone CSS margin gauges (`0–80%` green, `80–100%` yellow, `>= 100%` red) with high-contrast white circular markers and vertical limit ticks, unambiguous `% margin remaining` / `% of limit — EXCEEDED` readouts, bidirectional `Cold`/`Hot` thermal range gauge (muted red endcaps when in-range) + dewpoint spread micro-indicator, inline N/A notices (zero empty bars), collision-free labels (`Forecast Wind @ 400 ft AGL`, `Peak Gust (METAR)`, `Temperature & Dewpoint`, `Wind Profile (Open-Meteo)`), plain-language boundary-layer shear ratios (`2.5×` Moderate / `3.5×` High), a primary-hazard-first `Limiting factor:` summary sentence, and a persistent `Compact` / `Expand` view toggle, while enforcing **IPX4+ precipitation protection** and driving conditional checklist alerts (`External Remote ID`, `VTOL transition wind/LZ`, `no-IP precip warning`, and `Blue UAS contract security`).
* **Category 1 Operations Over People (§ 107.110):** Dedicated per-sortie **Cat 1 Over People** selector in both `C10. Airspace & Brief Verification` (Checklist v2.0) and the Mission Freeze bar, cross-checking active aircraft eligibility (`cat1_eligible`, flagging non-compliant >250g/unguarded aircraft) and logging `cat1_oop` into SQLite, CSV/JSON exports, and the Printable PDF Brief.
* **Night Operations — 14 CFR § 107.29 (`web/js/night_ops_view.js`):** Dedicated daylight / twilight / night compliance panel showing live solar phase & civil twilight end, strobe hardware fields (model, unobstructed mount position, battery check, night LAANC/auth reference), and a 5-point § 107.29 checklist (training post-Apr 6, 2021, ≥ 3 SM anti-collision strobe flash rate, mount/CG/Remote ID, daylight recon & VLOS, night authorization) that auto-syncs `night_ops_107_29` with the Part 107 Decision Engine and Airspace/Solar toggle.
* **Liability Insurance & COI (`web/js/insurance_view.js`, `web/js/insurance_providers.js`, `config/insurance-providers.json`):** Multi-provider commercial UAS insurance tracker supporting **9 active insurers across 3 categories** (On-Demand: `SkyWatch.AI`, `Athos Insurance`; Annual Specialists: `BWI Fly`, `Global Aerospace`, `USAIG`, `Starr Insurance Companies`; Commercial Endorsements: `AIG`, `Great American Insurance Group`, `Old Republic Aerospace`) plus `Custom / Broker` entry and **2 legacy discontinued references** (`Verifly`, `AirModo`). Includes provider detail cards with 1-click portal links and coordinate copy, 30-day sortie frequency plan advisor, **30-day expiry warnings & expired-policy brief guard**, `$500K–$50M` liability + Hull/Payload tracking, Policy/Term dates, Additional Insured endorsement (synced into PDF brief footer), COI document reference/attachment, and a quick comparison table persisted in `localStorage` (`uas_loco_insurance_v2`), SQLite, and exports.
* **L.O.C.O. Preflight Checklist (`web/js/checklist_view.js`):** Original brand-neutral, brief-integrated 7-tab workflow (**A. Aircraft & Equipment** [7 checks incl. RTH + shot list], **B. Pilot & Crew** [6 checks: IMSAFE chips, Recent Currency / Mission Pressure / Site Familiarity graded sliders, Crew Config], **C. Airspace & Brief** [10 checks incl. brief timestamp review, LAANC Auth ID, and Cat 1 OOP toggle], **D. Site & Risk** [7 checks incl. people density pills, obstacle survey, LZs, site wind confirmation, compass interference, and sky scan], **E. Sign-Off** [5 checks incl. archive verification, generic liability coverage check, client notice, abort thresholds, and formal RPIC attestation with Cert #, signature, and UTC timestamp], **F. Visual Observer (§ 107.33)** [optional Solo N/A or 3-point comms/unaided-VLOS/scan-sector briefing synced bidirectionally with `Crew Configuration` and Mission Log], and **G. Field Notes** [pre-flight observations + post-flight debrief log]) persisted in `localStorage`.
* **Mission Log & Exports (`web/js/mission_log.js`, `core/db.py`):** Captures immutable sortie snapshots in SQLite (`data/uas_ops.db`) including **Multi-Provider LAANC** (`laanc_provider`, `laanc_auth_type`, `laanc_grid_reference`, `laanc_waiver_shared`, `laanc_sgi_number`, `laanc_filed_by`), **Visual Observer** (`vo_*`), **Insurance** (`ins_*`), **Night Ops** (`night_*`), **Category 1 OOP** (`cat1_oop`), and **Checklist v2.0** (`chk_currency`, `chk_pressure`, `chk_familiarity`, `chk_auth_id`, `chk_abort_*`, `chk_rpic_cert`, `chk_signoff_*`) audit fields, offline queueing, search/verdict filtering, **CSV / JSON export**, **Print / Save PDF** (printing Sections `A`–`G` with abort triggers, RPIC attestation/signature, VO briefing, debrief notes, and FAA/manufacturer source attribution alongside Night/Insurance summaries), and standalone HTML brief archival (`output/briefs/`).
* **Mobile/Offline PWA (`web/manifest.json`, `web/sw.js`, `web/js/sw_register.js`, `web/js/db.js`, `web/js/engine/`):** Uses versioned ES module imports (`?v=89`), dual-mode runtime (`scope.js` / `api.js` dispatching between `/api/*` and client-side `pwa_backend.js`), externalized Service Worker registration (`sw_register.js`) compliant with strict CSP (`script-src 'self' 'wasm-unsafe-eval'`), self-hosted `.woff2` fonts (`Montserrat` & `JetBrains Mono` — zero Google Fonts requests), PNG/ICO PWA icons (`favicon.ico`, `192×192`, `512×512`, Apple Touch `180×180`), `/robots.txt` crawler policy (`Disallow: /api/`), `no-cache, no-store, must-revalidate` headers on `/` and `/index.html`, pre-module `updateViaCache: "none"` Service Worker updates with automatic one-time `controllerchange` reload on new deployments (`uas-part107-v89`), resilient per-asset `Promise.allSettled` precaching, and vendored `sql.js` (`1.12.0` WASM) + IndexedDB browser persistence backed by the shared `db/schema.sql` with `.db` Export/Import & CSV/JSON downloads alongside cached telemetry fallback.

### 6. Deployment Options (Cloudflare Workers/Pages PWA & Any Self-Hosted Server)
* **Option A — Live Standalone PWA on Cloudflare (`https://runloco.org`):**
  * Connected to `github.com/improbablefilm/loco` (`main`) with **Build command:** `python3 scripts/build.py` and **Deploy command:** `npx wrangler deploy`.
  * **Canonical Apex Domain & `www` 301 Redirect:** `runloco.org` is attached as the Workers Custom Domain, while `www.runloco.org` uses a proxied placeholder DNS record (`AAAA 100::`) and a Cloudflare edge `301` Redirect Rule (`http(s)://www.runloco.org/*` → `https://runloco.org/*`, preserving path and query string with 0 Worker invocations) so browser `IndexedDB` (SQLite WASM logbook) and `localStorage` never split across two origins.
  * `wrangler.jsonc` serves static files + `dist/_headers` (`ASSETS` binding from `./dist`), while `worker.js` delegates `/api/proxy` (`GET` / `OPTIONS`) to `functions/api/proxy.js` (zero-logging, zero-cookie CORS relay restricted to `https://runloco.org`, Cloudflare preview origins, and local dev with `Sec-Fetch-Site: cross-site` filtering; active PWA traffic goes to `awc_metar`, `awc_taf`, `awc_stationinfo`, `faa_tfr_wfs`, `faa_tfr_list`, `nominatim`, and on-demand authenticated `adsb_lol` using the `ADSB_LOL_API_KEY` Cloudflare **Runtime Secret** — full raw API key under *Workers & Pages → Settings → Runtime variables and secrets → Production*, not Build variables, never committed to Git — with `30s` cache + `Retry-After` circuit breaker alongside the default direct Airplanes.live radar) — also compatible with Cloudflare Pages directly.
  * **Edge Hardening & Static Hygiene:** Includes `/robots.txt` (`Disallow: /api/`), multi-size `/favicon.ico`, strict `/api/proxy` origin allowlisting + `Sec-Fetch-Site: cross-site` rejection, and Cloudflare **Bot Fight Mode** enabled on the `runloco.org` zone.
  * Preserves 100% browser-local persistence (`sql.js` + IndexedDB) with client-side `.db` Export/Import and CSV/JSON/HTML downloads.
* **Option B — Any Self-Hosted Web Server (`server.py` or `cli_dispatch.py`):**
  * **Zero Site Impact:** Deployable behind any Nginx, Apache, LiteSpeed, or CGI/PHP web gateway on a dedicated port or subdomain, keeping Python `core/`, SQLite WAL database, and archived HTML briefs outside the web root.
  * **Security & Operational Controls:** Supports optional HTTP/session authentication, HSTS, strict CSP (OSM, CARTO basemaps, IEM NEXRAD, ArcGIS, Windy, Airplanes.live), `no-cache` Service Worker headers, `X-Content-Type-Options: nosniff`, request body caps (`64 KB` JSON / `2 MB` archives), visibility-aware ADS-B polling pause when hidden, and configurable contact `User-Agent` headers.

### 7. Visual Design System (Ilford Editorial)
* **Palette & Contrast:** Gallery-white background (`#ffffff`), secondary surfaces (`#f7f7f5` / `#ededed`), `1px` rules (`#dedede` resting, `#b0b0b0` hover, `#000000` primary dividers), high-contrast black/gray ink (`#000000` / `#333333` / `#777777`), and **Ilford Red** (`#cc0000` / hover `#990000`) editorial accents.
* **Typography:** **`Montserrat`** (`600`–`800`, uppercase, tracked) for wordmark, headings, navigation, labels, tags, and buttons; **`Helvetica Neue`** (`400`, `line-height: 1.55`) for body copy; **`JetBrains Mono`** for raw METAR/TAF strings and numeric aviation telemetry.
* **Geometry & Motion:** Strictly `border-radius: 0px` and `box-shadow: none` across all panels, inputs, buttons, tabs, tables, and map frames, paired with generous band spacing and `0.4s cubic-bezier(0.25, 0.46, 0.45, 0.94)` micro-interactions across both screen (`web/css/styles.css`) and print/PDF (`web/css/print.css`).
* **Part 107 Pilot-First Module Workflow (6 Domain-Pure Bands):**
  1. **AIRSPACE:** **LAANC** | **Tactical Map — Airspace & TFR** *(with compact collapsible **FAA TFR Tracker & 14 CFR 99.7** embedded directly below the map)*
  2. **WEATHER (2 Balanced Rows):** **METAR Decoder & Multi-Station Cross-Check** *(w/ `Current METAR` | `12-Hr Trend` toggle)* | **TAF Forecast Timeline** · **Weather Radar — NOAA NEXRAD** | **NWS Exact-Coordinate Point Forecast**
  3. **AIRCRAFT & WINDS:** **Aircraft Envelope & Winds** (`web/js/envelope_view.js`, trigger-specific header badge & synced banner, 3-zone safety-margin gauges, thermal range + dewpoint spread bar, Open-Meteo `10m–180m` Wind Profile, primary-hazard `Limiting factor:` summary, and `Compact` / `Expand` mode) | **Windy.com Surface Wind & Gust Map**
  4. **AIRSPACE TRAFFIC:** **Airspace Traffic Map (Live ADS-B)** | **Nearby Manned Traffic**
  5. **COMPLIANCE (Always Visible):** **Daylight, Civil Twilight & Night Ops (§ 107.29)** | **Liability Insurance & COI**
  6. **PREFLIGHT (Always Visible):** **L.O.C.O. Preflight Checklist** | **Mission Log & Sortie Freeze**
* **Standardized 2-Column Modular Grid & Mission Location & Aircraft Header:** A structured two-row **Mission Location & Aircraft** header (`command-grid-primary` + `command-grid-secondary` + split `command-actions-bar`) pairs with a 4-cell Active Location / Data Feeds status strip, while all 6 domain-pure gallery bands (14 balanced panel cards with embedded compact TFR Tracker & tabbed `12-Hr Trend`) align cleanly on one uniform `1fr / 1fr` desktop grid (`align-items: stretch`, matching card heights and map viewports).
* **Responsive Mobile & Tablet Layout:** Breakpoints at `<= 1024px`, `<= 680px`, and `<= 380px` stack multi-column bands cleanly into full-width columns (including Compliance, Preflight Checklist, and Mission Log), enforce `16px` mobile inputs to prevent browser auto-zoom, size buttons/tabs for touch, and wrap data/modal tables in `.table-scroll`.
* **Preserved Safety Semantics:** Common-sense aviation alert and status colors remain untouched (`GO`/`VFR` green `#15803d`, `CAUTION`/`MVFR` amber `#a16207`, `NO-GO`/`IFR`/`LIFR`/warnings red `#b91c1c`, `INFO`/LAANC blue `#1e40af`).

---

## REST API Reference

| Method & Path | Description |
| :--- | :--- |
| `GET /api/health` | Service health check (returns `auth_configured` and `authenticated` flags on the hosted gateway; all other `/api/*` endpoints require an authenticated session in production) |
| `GET \| POST /api/brief` | Run 6 parallel collectors, solar math, and Part 107 decision engine for `query` (coords/URL/ICAO) |
| `GET /api/geocode?q=` | Resolve US city, ZIP, P.O. Box + ZIP/city, address, landmark, or airport code via OpenStreetMap Nominatim (24h SQLite cache) |
| `GET /api/traffic?lat=&lon=&radius_nm=` | Live ADS-B manned traffic around coordinates (`3–50 NM`) |
| `POST /api/parse-manual` | Evaluate pasted raw METAR and/or raw TAF offline |
| `GET \| POST /api/sites`, `DELETE /api/sites/{id}` | Manage saved locations in SQLite (starts empty, no presets) |
| `GET \| POST /api/aircraft`, `DELETE /api/aircraft/{id}` | Manage aircraft wind, gust, thermal, IP, and Category 1 (`cat1_eligible`) profiles |
| `GET /api/recent` | List up to 10 most recent location queries |
| `GET \| POST /api/missions`, `GET \| DELETE /api/missions/{id}` | Log, search (including VO name, Policy #, Additional Insured, Strobe, Night Auth, Checklist Auth ID, and RPIC Cert #), and retrieve immutable sortie snapshots |
| `GET /api/missions/export.csv`, `/api/missions/export.json` | Export mission log audit trail including `laanc_*`, `vo_*`, `ins_*`, `night_*`, `cat1_oop`, and `chk_*` fields |
| `GET \| POST /api/briefs/archive` | Archive and retrieve standalone HTML sortie briefs |

---

## Project Structure

```text
UAS/
├── server.py                  # ThreadingHTTPServer, shared API dispatcher & static/PWA server
├── cli_dispatch.py            # Stateless stdin/stdout Python 3.9+ API dispatcher for web gateways
├── db/
│   └── schema.sql             # Canonical SQLite schema shared across Python Local & browser sql.js
├── core/
│   ├── airspace.py            # FAA ArcGIS UASFM & Class Airspace (point + GeoJSON zones) + LAANC USS handoff
│   ├── collectors.py          # 6 concurrent collectors with SQLite-backed TTL cache
│   ├── coords.py              # Decimal, DMS, Google Maps URL & ICAO parser + haversine
│   ├── db.py                  # SQLite schema, migrations, cache & mission log CRUD/CSV
│   ├── decision_engine.py     # 14 CFR 107.51/107.29 rules & 0-100 risk scoring engine
│   ├── geo_tfr.py             # FAA TFR polygon math, distance & category classifier
│   ├── geocode.py             # US city, ZIP, P.O. Box + ZIP, address & landmark geocoder (Nominatim)
│   ├── metar_parser.py        # Raw & AWC JSON METAR decoder
│   ├── solar.py               # Offline NOAA sunrise/sunset & civil twilight calculator
│   ├── taf_parser.py          # Raw & AWC JSON TAF timeline decoder
│   └── traffic.py             # Live ADS-B traffic collector (adsb.fi / OpenSky)
├── wrangler.jsonc             # Cloudflare Workers Static Assets config (dist/ + worker.js)
├── worker.js                  # Cloudflare Worker routing /api/proxy & static assets
├── functions/
│   └── api/proxy.js           # Stateless Cloudflare CORS proxy Function (8 allowlisted targets)
├── scripts/
│   └── build.py               # Builds dist/ standalone PWA bundle (nationwide defaults, CSP _headers, config JS)
├── web/
│   ├── index.html             # Balanced 2-column UAS Live Ops Control Online (L.O.C.O.) dashboard
│   ├── manifest.json          # PWA manifest
│   ├── sw.js                  # Service Worker (uas-part107-v89)
│   ├── robots.txt             # Crawler policy (Allow /, Disallow /api/)
│   ├── favicon.ico            # Multi-size 16x16 / 32x32 favicon
│   ├── pages/                 # Standalone Privacy & About pages
│   ├── css/                   # Ilford editorial styles.css & print.css (0px geometry + semantic alerts)
│   ├── vendor/                # Vendored Leaflet 1.9.4 JS & CSS + sql-wasm.{js,wasm}
│   ├── icons/                 # PWA SVG + PNG icons (180, 192, 512)
│   └── js/                    # app, api, db, scope, sw_register, engine/* (client JS Part 107 & collector runtime), view modules
├── config/
│   ├── aircraft-profiles.json   # Fact-checked 18-aircraft Part 107 fleet catalog (6 categories)
│   ├── insurance-providers.json # Multi-provider commercial sUAS insurance catalog (9 active + 2 legacy)
│   └── laanc-providers.json     # FAA-approved LAANC USS catalog v1.1 (12 active across 3 tiers + legacy AirMap)
├── docs/
│   └── EXECUTIVE_SUMMARY.md   # Sanitized UAS Live Ops Control Online (L.O.C.O.) executive summary
├── tests/                     # Automated unit & HTTP test suites (71 tests)
├── data/                      # Runtime SQLite database (gitignored)
└── output/briefs/             # Archived standalone HTML briefs (gitignored)
```

---

## Tests

Runs the 71-test automated suite (including `tests/test_cli_dispatch.py` for stateless CLI dispatch / SQLite WAL mode and `tests/test_pwa_build.py` for Cloudflare Pages PWA build, CORS proxy, browser JS engine modules, and static pages):

```bash
python3 -m unittest discover -s tests -v
```
