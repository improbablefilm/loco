/** L.O.C.O. Original Pre-Flight Checklist v2.0 (7 / 6 / 10 / 7 / 5 + Conditional VO & Field Notes) */

import { getInsuranceSummary } from "./insurance_view.js?v=82";
import { isNationwideScope } from "./scope.js?v=82";
import { escapeHtml } from "./weather_view.js?v=82";

const STORAGE_KEY = "uas_loco_checklist_v2";

export const VO_COMMS_OPTIONS = [
  "Direct Voice",
  "Two-Way Radio / Walkie",
  "Intercom / Headset",
  "Phone / Comms + Hand Signals",
];

export const VO_SECTOR_OPTIONS = [
  "360° Perimeter",
  "Approach / Departure Corridor",
  "Overhead Airspace",
  "Crowd / Ground Hazards",
];

export const IMSAFE_FACTORS = [
  { key: "illness", label: "Illness", note: "None affecting alertness" },
  { key: "medication", label: "Medication", note: "No sedatives / new Rx" },
  { key: "stress", label: "Stress", note: "Manageable, non-distracting" },
  { key: "alcohol", label: "Alcohol", note: "None in last 8 hrs" },
  { key: "fatigue", label: "Fatigue", note: "≥ 6 hrs sleep in 24 hrs" },
  { key: "eating", label: "Eating", note: "No low-blood-sugar symptoms" },
];

export const CURRENCY_STEPS = ["0-7 days", "7-30 days", "30-90 days", "90+ days"];
export const PRESSURE_STEPS = [
  "None",
  "Moderate (client waiting)",
  "High (sunset deadline, weather closing in)",
];
export const FAMILIARITY_STEPS = [
  "First visit",
  "Once before",
  "Occasional (2-5 times)",
  "Regular (6+ times)",
];
export const CREW_OPTIONS = [
  "Solo RPIC",
  "RPIC + Visual Observer",
  "RPIC + VO + Ground Assistant",
  "RPIC + VO + Client Present",
];
export const PEOPLE_DENSITY_OPTIONS = ["None", "Sparse", "Moderate", "Dense"];

export const TAB_A_ITEMS = [
  {
    id: "a1_airframe",
    tab: "aircraft",
    code: "A1",
    title: "Airframe & Gimbal Inspection",
    desc: "Visually inspect arms, motors, and gimbal for cracks, debris, or binding. Gimbal initializes freely without error on app startup.",
  },
  {
    id: "a2_props",
    tab: "aircraft",
    code: "A2",
    title: "Propeller Mount & Rotation",
    desc: "Each propeller tight on its mount with no wobble. Spin motors by hand to confirm free rotation and no grinding.",
  },
  {
    id: "a3_battery",
    tab: "aircraft",
    code: "A3",
    title: "Battery Charge & Thermal State",
    desc: "Flight battery >= 80%. Controller battery >= 50%. Tablet/phone >= 60%. No battery swelling or post-charge heat above ambient.",
  },
  {
    id: "a4_storage",
    tab: "aircraft",
    code: "A4",
    title: "SD Card & Storage",
    desc: "SD card seated, recognized by app, with sufficient free space for planned recording duration (minimum 10 min per GB at 4K/60).",
  },
  {
    id: "a5_lens",
    tab: "aircraft",
    code: "A5",
    title: "Lens & Sensor Clean",
    desc: "No dust, fingerprints, or water spots on lens. No foreign objects obstructing the gimbal range of motion.",
  },
  {
    id: "a6_compass",
    tab: "aircraft",
    code: "A6",
    title: "Compass & GPS Lock",
    desc: "Compass calibration valid (no nag). Satellite count >= 10 and HDOP <= 2.0 before takeoff.",
  },
  {
    id: "a7_rth_shotlist",
    tab: "aircraft",
    code: "A7",
    title: "RTH Altitude & Shot List",
    desc: "Return-to-Home altitude set to tallest obstacle + 100 ft AGL. Shot list or storyboard loaded on phone/tablet. Client contact saved and charged.",
  },
];

export const TAB_B_ITEMS = [
  {
    id: "b1_imsafe",
    tab: "pilot",
    code: "B1",
    kind: "imsafe",
    title: "IMSAFE Self-Assessment",
    desc: "Illness: none affecting alertness. Medication: no sedatives or new prescriptions. Stress: manageable, not distracting. Alcohol: none in last 8 hours. Fatigue: >= 6 hours sleep in last 24. Eating: no low-blood-sugar symptoms.",
  },
  {
    id: "b2_currency",
    tab: "pilot",
    code: "B2",
    kind: "slider",
    field: "currency_idx",
    steps: CURRENCY_STEPS,
    title: "Recent Currency",
    desc: "Last flight in this aircraft type. Selecting 90+ days flags a practice flight advisory before commercial sortie.",
  },
  {
    id: "b3_pressure",
    tab: "pilot",
    code: "B3",
    kind: "slider",
    field: "pressure_idx",
    steps: PRESSURE_STEPS,
    title: "Mission Pressure & Time Stress",
    desc: "Time pressure today. High pressure requires RPIC to record override rationale.",
  },
  {
    id: "b4_crew",
    tab: "pilot",
    code: "B4",
    kind: "crew",
    title: "Crew Configuration",
    desc: "Select operational crew assignment. Choosing any Visual Observer configuration activates Tab F (Visual Observer).",
  },
  {
    id: "b5_familiarity",
    tab: "pilot",
    code: "B5",
    kind: "slider",
    field: "familiarity_idx",
    steps: FAMILIARITY_STEPS,
    title: "Site Familiarity",
    desc: "I have operated at this site before. First visit triggers an enhanced obstacle scan reminder in Tab D.",
  },
  {
    id: "b6_cert",
    tab: "pilot",
    code: "B6",
    kind: "checkbox",
    title: "Part 107 Certificate & Currency",
    desc: "Certificate number confirmed current. Recurrent training completed (if applicable). Photo ID on person. Liability coverage documentation accessible (phone or printed).",
  },
];

export const TAB_C_ITEMS = [
  {
    id: "c1_brief_reviewed",
    tab: "airspace",
    code: "C1",
    title: "Brief Generated & Reviewed",
    desc: "L.O.C.O. brief generated within 15 minutes of planned launch. Risk score, limiting factor, and max AGL reviewed and understood.",
  },
  {
    id: "c2_laanc_auth",
    tab: "airspace",
    code: "C2",
    title: "LAANC / Authorization Status",
    desc: "If in controlled airspace: LAANC authorization obtained and Auth ID recorded below. If Class G: confirmed no controlled grid overlap.",
    inlineField: { key: "laanc_auth", label: "Auth ID:", placeholder: "Auth ID / Class G" },
  },
  {
    id: "c3_tfr_verify",
    tab: "airspace",
    code: "C3",
    title: "TFR Verification",
    desc: "Verified on tfr.faa.gov that no active TFR intersects the ops area. L.O.C.O. TFR cache timestamp checked (stale if > 15 min old).",
  },
  {
    id: "c4_notam",
    tab: "airspace",
    code: "C4",
    title: "NOTAM Review",
    desc: "Relevant NOTAMs checked on pilotweb.nas.faa.gov for GPS interference, runway closures, or hazard areas within 5 NM of ops coordinates.",
  },
  {
    id: "c5_sua",
    tab: "airspace",
    code: "C5",
    title: "Special Use Airspace",
    desc: "Confirmed no MOA, restricted area, prohibited zone, or national security area overlaps the planned flight path. Checked sectional chart if within 10 NM of any SUA boundary.",
  },
  {
    id: "c6_airport_prox",
    tab: "airspace",
    code: "C6",
    title: "Airport / Heliport Proximity",
    desc: "Nearest controlled airport and heliport identified. Typical traffic patterns noted (training flights, medical helicopters, news aircraft). Landing corridor clear.",
    inlineField: {
      key: "airport_dist",
      label: "Nearest:",
      placeholder: "e.g. 0.4 sm (KDEN)",
    },
  },
  {
    id: "c7_stadium_tfr",
    tab: "airspace",
    code: "C7",
    title: "Stadium & Event TFR",
    desc: "Confirmed no game-day or event-related 14 CFR 99.7 stadium TFR within 3 NM of ops area for the planned flight window. Checked sports schedule and event calendars.",
  },
  {
    id: "c8_jurisdiction",
    tab: "airspace",
    code: "C8",
    title: "Local Jurisdiction",
    desc: "Checked for state park restrictions, city ordinances, HOA rules, or private property permissions affecting the launch or overflight area. Permission obtained if required.",
  },
  {
    id: "c9_max_agl",
    tab: "airspace",
    code: "C9",
    title: "Max AGL Ceiling",
    desc: "Operating ceiling confirmed: 400 ft AGL default, or authorized grid ceiling if in controlled airspace, or structure-height + 400 ft if within 400 ft of a structure. RTH altitude set accordingly.",
  },
  {
    id: "c10_cat1_oop",
    tab: "airspace",
    code: "C10",
    kind: "cat1",
    title: "Category 1 Over People",
    desc: "If operating over people: aircraft is Category 1 eligible (<= 250g or declared compliant), no exposed rotating parts, and pilot has reviewed 107.110 requirements.",
  },
];

export const TAB_D_ITEMS = [
  {
    id: "d1_people",
    tab: "site",
    code: "D1",
    kind: "people",
    title: "People Density & Overflight",
    desc: "Launch area and flight path assessed for people on the ground: None / Sparse / Moderate / Dense. If Moderate or Dense, OOP compliance (C10) or flight path adjustment required.",
  },
  {
    id: "d2_obstacles",
    tab: "site",
    code: "D2",
    title: "Obstacle Survey",
    desc: "Power lines, towers, trees, buildings, and guy wires identified within 200 ft of planned flight path. Tallest obstacle measured or estimated. RTH altitude set to obstacle + 100 ft.",
  },
  {
    id: "d3_infrastructure",
    tab: "site",
    code: "D3",
    title: "Ground Infrastructure",
    desc: "Distance to critical infrastructure recorded: power substation, water treatment, communications tower, railway, or highway. If adjacent (< 200 ft), confirm no specific restriction applies.",
  },
  {
    id: "d4_elz",
    tab: "site",
    code: "D4",
    title: "Emergency Landing Zones",
    desc: "At least one clear LZ identified within glide/descent range of the entire flight path. LZ is free of people, vehicles, and fragile surfaces. Secondary LZ noted for battery-failure scenario.",
  },
  {
    id: "d5_site_wx",
    tab: "site",
    code: "D5",
    title: "Wind & Weather at Site",
    desc: "Visual confirmation: windsock, tree movement, or handheld anemometer reading matches or is within tolerance of L.O.C.O. brief. If discrepancy > 5 kt or visibility appears lower than brief, abort or re-brief.",
  },
  {
    id: "d6_magnetic",
    tab: "site",
    code: "D6",
    title: "Magnetic Interference",
    desc: "Launch point checked for compass interference: reinforced concrete, steel structures, vehicles, underground power lines. App compass mod indicator stable (no red warning).",
  },
  {
    id: "d7_manned_traffic",
    tab: "site",
    code: "D7",
    title: "Manned Aircraft Traffic",
    desc: "360-degree sky scan completed. Listen for rotor or fixed-wing engine noise. Note typical traffic: training patterns, medical helicopters, crop dusters, news aircraft. ADS-B traffic layer reviewed if available.",
  },
];

export const TAB_E_ITEMS = [
  {
    id: "e1_brief_archive",
    tab: "signoff",
    code: "E1",
    title: "Brief Archive Confirmed",
    desc: "L.O.C.O. brief saved to output/briefs/ with filename format AG_YYYYMMDD_HHMMZ_lat_lon.html. Brief is accessible offline on phone or printed.",
  },
  {
    id: "e2_insurance",
    tab: "signoff",
    code: "E2",
    kind: "insurance",
    title: "Insurance Status",
    desc: "Commercial UAS liability coverage confirmed active for today's flight window (if required by site or client). Policy number, coverage limit, and COI verified on file.",
  },
  {
    id: "e3_client_notify",
    tab: "signoff",
    code: "E3",
    title: "Client / Property Owner Notification",
    desc: "If on private property: owner or manager notified of flight time and area. If for a client: client confirmed ready and on-site contact briefed.",
  },
  {
    id: "e4_abort",
    tab: "signoff",
    code: "E4",
    kind: "abort",
    title: "Abort Conditions Defined",
    desc: "RPIC has identified specific abort triggers for this sortie: wind gust threshold, visibility drop, battery level, loss of VLOS, or unexpected manned aircraft. VO briefed on abort command if applicable.",
  },
  {
    id: "e5_rpic_signoff",
    tab: "signoff",
    code: "E5",
    kind: "signoff",
    title: "RPIC Sign-Off",
    desc: "have personally inspected the aircraft, reviewed the L.O.C.O. brief, verified airspace and weather conditions, and determined that this flight can be conducted safely and in compliance with 14 CFR Part 107.",
  },
];

export const TAB_F_VO_ITEMS = [
  {
    id: "f1_vo_comms",
    tab: "vo",
    code: "F1",
    title: "Two-Way Comms & Lost-Link Drill (§ 107.33a)",
    desc: "Primary comms link tested (voice, two-way radio, headset, or signals) with agreed abort command phrase and immediate RTH/land protocol if comms drop.",
  },
  {
    id: "f2_vo_vlos",
    tab: "vo",
    code: "F2",
    title: "Unaided Visual Line of Sight (§ 107.31 / § 107.33b)",
    desc: "VO positioned to keep unaided visual contact with aircraft attitude, altitude, and heading (corrective lenses only; no binoculars) while confirming they are not manipulating flight controls.",
  },
  {
    id: "f3_vo_scan",
    tab: "vo",
    code: "F3",
    title: "Scan Sector & Shared Abort Authority (§ 107.33c)",
    desc: "Airspace and ground scan sector assigned for manned aircraft, rotorcraft, birds, obstacles, and non-participants, with shared authority to call an immediate abort/land.",
  },
];

export const CHECKLIST_SCHEMA = {
  version: "2.0-original",
  sourceAttribution:
    "Compiled from FAA public-domain guidance, aircraft manufacturer operating manuals, 14 CFR Part 107, and operational experience of certificated Remote Pilots.",
  tabs: [
    { id: "aircraft", label: "A. Aircraft & Equipment", count: 7, items: TAB_A_ITEMS },
    { id: "pilot", label: "B. Pilot & Crew", count: 6, items: TAB_B_ITEMS },
    { id: "airspace", label: "C. Airspace & Brief", count: 10, items: TAB_C_ITEMS },
    { id: "site", label: "D. Site & Risk", count: 7, items: TAB_D_ITEMS },
    { id: "signoff", label: "E. Sign-Off", count: 5, items: TAB_E_ITEMS },
    { id: "vo", label: "F. Visual Observer", count: null, items: TAB_F_VO_ITEMS },
    { id: "notes", label: "G. Field Notes", count: null, items: [] },
  ],
};

let lastLiveBrief = null;

function defaultState() {
  return {
    activeTab: "aircraft",
    checked: {},
    imsafe: {
      illness: false,
      medication: false,
      stress: false,
      alcohol: false,
      fatigue: false,
      eating: false,
    },
    pilot: {
      currency_idx: null,
      pressure_idx: null,
      pressure_rationale: "",
      crew_config: "",
      familiarity_idx: null,
    },
    fields: {
      laanc_auth: "",
      airport_dist: "",
    },
    c10_choice: "",
    cat1_oop: false,
    people_density: "",
    vo: {
      enabled: false,
      name: "",
      comms: "Direct Voice",
      sector: "360° Perimeter",
    },
    abort: {
      wind_kt: "",
      vis_sm: "3",
      batt_pct: "25",
    },
    signoff: {
      rpic_name: "",
      rpic_cert: "",
      signature: "",
      signed_at: "",
    },
    notes: "",
    debrief_notes: "",
  };
}

function normalizeVoState(vo) {
  if (!vo || typeof vo !== "object") {
    return { enabled: false, name: "", comms: "Direct Voice", sector: "360° Perimeter" };
  }
  return {
    enabled: Boolean(vo.enabled),
    name: typeof vo.name === "string" ? vo.name : "",
    comms: VO_COMMS_OPTIONS.includes(vo.comms) ? vo.comms : "Direct Voice",
    sector: VO_SECTOR_OPTIONS.includes(vo.sector) ? vo.sector : "360° Perimeter",
  };
}

function normalizeIdx(val, maxIdx) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0 || n > maxIdx) return null;
  return Math.trunc(n);
}

function loadState() {
  const base = defaultState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const p = JSON.parse(raw);
    const pilotSrc = p.pilot && typeof p.pilot === "object" ? p.pilot : {};
    const abortSrc = p.abort && typeof p.abort === "object" ? p.abort : {};
    const signSrc = p.signoff && typeof p.signoff === "object" ? p.signoff : {};
    const validTabIds = CHECKLIST_SCHEMA.tabs.map((t) => t.id);
    return {
      activeTab: validTabIds.includes(p.activeTab) ? p.activeTab : "aircraft",
      checked: p.checked && typeof p.checked === "object" ? p.checked : {},
      imsafe: {
        ...base.imsafe,
        ...(p.imsafe && typeof p.imsafe === "object" ? p.imsafe : {}),
      },
      pilot: {
        currency_idx: normalizeIdx(pilotSrc.currency_idx, CURRENCY_STEPS.length - 1),
        pressure_idx: normalizeIdx(pilotSrc.pressure_idx, PRESSURE_STEPS.length - 1),
        pressure_rationale: typeof pilotSrc.pressure_rationale === "string" ? pilotSrc.pressure_rationale : "",
        crew_config: CREW_OPTIONS.includes(pilotSrc.crew_config) ? pilotSrc.crew_config : "",
        familiarity_idx: normalizeIdx(pilotSrc.familiarity_idx, FAMILIARITY_STEPS.length - 1),
      },
      fields: {
        laanc_auth: typeof p.fields?.laanc_auth === "string" ? p.fields.laanc_auth : "",
        airport_dist: typeof p.fields?.airport_dist === "string" ? p.fields.airport_dist : "",
      },
      c10_choice: p.c10_choice === "na" || p.c10_choice === "oop" ? p.c10_choice : "",
      cat1_oop: Boolean(p.cat1_oop),
      people_density: PEOPLE_DENSITY_OPTIONS.includes(p.people_density) ? p.people_density : "",
      vo: normalizeVoState(p.vo),
      abort: {
        wind_kt: typeof abortSrc.wind_kt === "string" ? abortSrc.wind_kt : "",
        vis_sm: typeof abortSrc.vis_sm === "string" ? abortSrc.vis_sm : "3",
        batt_pct: typeof abortSrc.batt_pct === "string" ? abortSrc.batt_pct : "25",
      },
      signoff: {
        rpic_name:
          typeof signSrc.rpic_name === "string" &&
          !(signSrc.rpic_name === "OsWaldo" && !signSrc.signed_at)
            ? signSrc.rpic_name
            : "",
        rpic_cert: typeof signSrc.rpic_cert === "string" ? signSrc.rpic_cert : "",
        signature: typeof signSrc.signature === "string" ? signSrc.signature : "",
        signed_at: typeof signSrc.signed_at === "string" ? signSrc.signed_at : "",
      },
      notes: typeof p.notes === "string" ? p.notes : "",
      debrief_notes: typeof p.debrief_notes === "string" ? p.debrief_notes : "",
    };
  } catch {
    return base;
  }
}

function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

function isVoCrewConfig(cfg) {
  return Boolean(cfg && cfg !== "Solo RPIC");
}

function isItemComplete(item, st) {
  if (item.tab === "aircraft" || item.tab === "vo") return Boolean(st.checked[item.id]);
  if (item.id === "b1_imsafe") {
    return Boolean(st.checked[item.id]) || IMSAFE_FACTORS.every((f) => Boolean(st.imsafe[f.key]));
  }
  if (item.id === "b2_currency") return st.pilot.currency_idx !== null;
  if (item.id === "b3_pressure") {
    if (st.pilot.pressure_idx === null) return false;
    if (st.pilot.pressure_idx === 2) {
      return Boolean((st.pilot.pressure_rationale || st.notes || "").trim());
    }
    return true;
  }
  if (item.id === "b4_crew") return Boolean(st.pilot.crew_config);
  if (item.id === "b5_familiarity") return st.pilot.familiarity_idx !== null;
  if (item.id === "b6_cert") return Boolean(st.checked[item.id]);
  if (item.id === "c10_cat1_oop") {
    return Boolean(st.c10_choice) || Boolean(st.cat1_oop) || Boolean(st.checked[item.id]);
  }
  if (item.tab === "airspace") return Boolean(st.checked[item.id]);
  if (item.id === "d1_people") return Boolean(st.people_density) || Boolean(st.checked[item.id]);
  if (item.tab === "site") return Boolean(st.checked[item.id]);
  if (item.id === "e4_abort") {
    return (
      Boolean(st.checked[item.id]) &&
      Boolean((st.abort.wind_kt || "").trim()) &&
      Boolean((st.abort.vis_sm || "").trim()) &&
      Boolean((st.abort.batt_pct || "").trim())
    );
  }
  if (item.id === "e5_rpic_signoff") {
    return (
      Boolean(st.checked[item.id]) &&
      Boolean((st.signoff.rpic_cert || "").trim()) &&
      Boolean((st.signoff.signature || "").trim())
    );
  }
  return Boolean(st.checked[item.id]);
}

function itemValueSummary(item, st) {
  if (item.id === "b1_imsafe") {
    const done = IMSAFE_FACTORS.filter((f) => st.imsafe[f.key]).length;
    return `${done}/${IMSAFE_FACTORS.length} IMSAFE`;
  }
  if (item.id === "b2_currency") {
    return st.pilot.currency_idx !== null ? CURRENCY_STEPS[st.pilot.currency_idx] : "";
  }
  if (item.id === "b3_pressure") {
    if (st.pilot.pressure_idx === null) return "";
    const lbl = PRESSURE_STEPS[st.pilot.pressure_idx];
    return st.pilot.pressure_rationale ? `${lbl} — ${st.pilot.pressure_rationale}` : lbl;
  }
  if (item.id === "b4_crew") {
    if (!st.pilot.crew_config) return "";
    return st.vo.enabled ? `${st.pilot.crew_config} (${st.vo.name || "VO"} · ${st.vo.comms})` : st.pilot.crew_config;
  }
  if (item.id === "b5_familiarity") {
    return st.pilot.familiarity_idx !== null ? FAMILIARITY_STEPS[st.pilot.familiarity_idx] : "";
  }
  if (item.inlineField) return st.fields[item.inlineField.key] || "";
  if (item.id === "c10_cat1_oop") {
    if (st.cat1_oop || st.c10_choice === "oop") return "OOP Confirmed Compliant";
    if (st.c10_choice === "na") return "N/A — No OOP Planned";
    return "";
  }
  if (item.id === "d1_people") return st.people_density || "";
  if (item.id === "e4_abort") {
    return `Gust ${st.abort.wind_kt || "--"} kt · Vis < ${st.abort.vis_sm || "--"} SM · Batt ${st.abort.batt_pct || "--"}%`;
  }
  if (item.id === "e5_rpic_signoff") {
    if (!st.checked[item.id]) return "";
    return `${st.signoff.rpic_name || "RPIC"} (Cert #${st.signoff.rpic_cert || "--"}) · ${st.signoff.signature || "--"}`;
  }
  return null;
}

export function getChecklistSummary() {
  const st = loadState();
  const tabCounts = {};
  const baseItems = [];
  let completed = 0;
  let total = 0;

  CHECKLIST_SCHEMA.tabs.forEach((tab) => {
    if (tab.id === "vo" || tab.id === "notes") return;
    let tabDone = 0;
    tab.items.forEach((item) => {
      const done = isItemComplete(item, st);
      if (done) tabDone += 1;
      baseItems.push({
        id: item.id,
        code: item.code,
        tab: tab.id,
        title: `${item.code}. ${item.title}`,
        desc: item.desc,
        checked: done,
        checked_at: st.checked[item.id] || null,
        field_value: itemValueSummary(item, st),
      });
    });
    tabCounts[tab.id] = { done: tabDone, total: tab.items.length };
    completed += tabDone;
    total += tab.items.length;
  });

  const voItems = TAB_F_VO_ITEMS.map((item) => ({
    id: item.id,
    code: item.code,
    tab: "vo",
    title: `${item.code}. ${item.title}`,
    desc: item.desc,
    checked: Boolean(st.checked[item.id]),
    checked_at: st.checked[item.id] || null,
    field_value: null,
  }));
  const voEnabled = Boolean(st.vo.enabled);
  const voDone = voItems.filter((i) => i.checked).length;
  tabCounts.vo = { done: voDone, total: TAB_F_VO_ITEMS.length, enabled: voEnabled };

  if (voEnabled) {
    completed += voDone;
    total += TAB_F_VO_ITEMS.length;
  }

  const allItems = voEnabled ? [...baseItems, ...voItems] : baseItems;

  return {
    version: CHECKLIST_SCHEMA.version,
    sourceAttribution: CHECKLIST_SCHEMA.sourceAttribution,
    completed,
    total,
    tab_counts: tabCounts,
    items: allItems,
    pilot: {
      currency: st.pilot.currency_idx !== null ? CURRENCY_STEPS[st.pilot.currency_idx] : "",
      pressure: st.pilot.pressure_idx !== null ? PRESSURE_STEPS[st.pilot.pressure_idx] : "",
      pressure_rationale: st.pilot.pressure_rationale || "",
      crew_config: st.pilot.crew_config || "",
      familiarity: st.pilot.familiarity_idx !== null ? FAMILIARITY_STEPS[st.pilot.familiarity_idx] : "",
      imsafe_done: IMSAFE_FACTORS.filter((f) => st.imsafe[f.key]).length,
    },
    fields: {
      ...st.fields,
      people_density: st.people_density || "",
    },
    abort: { ...st.abort },
    signoff: {
      rpic_name: (st.signoff.rpic_name || "").trim(),
      rpic_cert: (st.signoff.rpic_cert || "").trim(),
      signature: (st.signoff.signature || "").trim(),
      signed_at: st.signoff.signed_at || "",
      confirmed: Boolean(st.checked.e5_rpic_signoff),
    },
    vo: {
      enabled: voEnabled,
      name: (st.vo.name || "").trim(),
      comms: st.vo.comms || "Direct Voice",
      sector: st.vo.sector || "360° Perimeter",
      completed: voDone,
      total: TAB_F_VO_ITEMS.length,
      briefed: voEnabled && voDone === TAB_F_VO_ITEMS.length,
      items: voItems,
    },
    cat1_oop: Boolean(st.cat1_oop),
    notes: st.notes || "",
    debrief_notes: st.debrief_notes || "",
  };
}

export function updateCat1State(enabled, onChange) {
  const next = loadState();
  next.cat1_oop = Boolean(enabled);
  if (next.cat1_oop) {
    next.c10_choice = "oop";
    next.checked.c10_cat1_oop = next.checked.c10_cat1_oop || new Date().toISOString();
  } else if (next.c10_choice === "oop") {
    next.c10_choice = "na";
  }
  saveState(next);
  renderChecklistPanel(onChange);
  if (onChange) onChange(getChecklistSummary());
  return getChecklistSummary();
}

export function updateVisualObserverState(patch, onChange, { skipPanelSync = false } = {}) {
  const next = loadState();
  const updatedVo = normalizeVoState({ ...next.vo, ...patch });
  if (Object.prototype.hasOwnProperty.call(patch, "enabled")) {
    if (updatedVo.enabled && !isVoCrewConfig(next.pilot.crew_config)) {
      next.pilot.crew_config = "RPIC + Visual Observer";
    } else if (!updatedVo.enabled && isVoCrewConfig(next.pilot.crew_config)) {
      next.pilot.crew_config = "Solo RPIC";
    }
  }
  next.vo = updatedVo;
  saveState(next);
  renderChecklistPanel(skipPanelSync ? null : onChange);
  if (onChange && !skipPanelSync) {
    onChange(getChecklistSummary());
  }
  return getChecklistSummary();
}

function fmtShortUtc(isoStr) {
  if (!isoStr) return "";
  return isoStr.slice(11, 16) + "Z";
}

function computeLiveHints(brief) {
  if (!brief) {
    return {
      laancAuth: "",
      airportDist: "",
      aircraftMaxWind: "",
      briefAgeMin: null,
      briefTimeLabel: "",
    };
  }
  const authId = brief.decision?.overrides?.aloft_auth_id || "";
  const prim = brief.metar?.primary;
  let airportDist = "";
  if (prim && prim.distance_nm != null) {
    const sm = (Number(prim.distance_nm) * 1.15078).toFixed(1);
    airportDist = `${sm} sm (${prim.icao})`;
  }
  const acMaxGust = brief.aircraft?.max_gust_kt || brief.aircraft?.max_wind_kt || "";
  let briefAgeMin = null;
  let briefTimeLabel = "";
  if (brief.generated_at) {
    const genMs = Date.parse(brief.generated_at);
    if (Number.isFinite(genMs)) {
      briefAgeMin = Math.max(0, Math.round((Date.now() - genMs) / 60000));
    }
    briefTimeLabel = fmtShortUtc(brief.generated_at);
  }
  return {
    laancAuth: authId,
    airportDist,
    aircraftMaxWind: acMaxGust ? String(acMaxGust) : "",
    briefAgeMin,
    briefTimeLabel,
  };
}

function renderStandardCheckboxRow(item, st, liveHints, extraFooterHtml = "") {
  const ts = st.checked[item.id];
  const isChecked = isItemComplete(item, st);
  let inlineHtml = "";
  if (item.inlineField) {
    const val = st.fields[item.inlineField.key] || "";
    const hint =
      item.inlineField.key === "laanc_auth" && liveHints.laancAuth
        ? liveHints.laancAuth
        : item.inlineField.key === "airport_dist" && liveHints.airportDist
        ? liveHints.airportDist
        : item.inlineField.placeholder;
    inlineHtml = `
      <span class="checklist-inline-wrap">
        ${item.inlineField.label ? `<span class="muted">${escapeHtml(item.inlineField.label)}</span>` : ""}
        <input
          type="text"
          class="checklist-inline-input"
          data-chk-field="${escapeHtml(item.inlineField.key)}"
          value="${escapeHtml(val)}"
          placeholder="${escapeHtml(hint)}"
        >
      </span>
    `;
  }

  let extraBadge = "";
  if (item.id === "c1_brief_reviewed" && liveHints.briefTimeLabel) {
    const stale = liveHints.briefAgeMin != null && liveHints.briefAgeMin > 15;
    extraBadge = `<span class="tag ${stale ? "tag-caution" : "tag-info"}">BRIEF ${escapeHtml(liveHints.briefTimeLabel)} (${liveHints.briefAgeMin ?? 0}m)</span>`;
  } else if (item.id === "c3_tfr_verify" && liveHints.briefAgeMin != null && liveHints.briefAgeMin > 15) {
    extraBadge = `<span class="tag tag-caution">TFR CACHE ${liveHints.briefAgeMin}m (&gt;15m)</span>`;
  }

  return `
    <label class="checklist-row ${isChecked ? "checked" : ""}">
      <input type="checkbox" data-chk-id="${escapeHtml(item.id)}" ${st.checked[item.id] ? "checked" : ""}>
      <span class="checklist-text">
        <span class="checklist-title-row">
          <span class="checklist-title">${escapeHtml(item.code)}. ${escapeHtml(item.title)}</span>
          <span class="inline-row">
            ${extraBadge}
            ${ts ? `<span class="mono muted">✓ ${escapeHtml(fmtShortUtc(ts))}</span>` : ""}
          </span>
        </span>
        <span class="checklist-desc">${escapeHtml(item.desc)} ${inlineHtml}</span>
        ${extraFooterHtml}
      </span>
    </label>
  `;
}

function renderTabA(st, liveHints) {
  const ac = lastLiveBrief?.aircraft || null;
  return `
    <div class="checklist-list checklist-scroll">
      ${TAB_A_ITEMS.map((item) => {
        let extra = "";
        if (item.id === "a6_compass" && ac && ac.remote_id_builtin === false) {
          extra = `<div class="chk-callout-warn" style="margin-top:6px;"><strong>External Remote ID Module Required:</strong> Selected airframe lacks FAA-compliant built-in Remote ID — confirm external module is powered and broadcasting before takeoff.</div>`;
        } else if (item.id === "a7_rth_shotlist" && ac && ac.vtol) {
          extra = `<div class="chk-callout-info" style="margin-top:6px;"><strong>VTOL Transition Check:</strong> Verify hover-to-cruise transition wind clearance and corridor altitude before launch.</div>`;
        }
        return renderStandardCheckboxRow(item, st, liveHints, extra);
      }).join("")}
    </div>
  `;
}

function renderTabB(st) {
  const b1 = TAB_B_ITEMS[0];
  const b1Done = isItemComplete(b1, st);
  const b1Count = IMSAFE_FACTORS.filter((f) => st.imsafe[f.key]).length;
  const b1Html = `
    <div class="chk-slider-card ${b1Done ? "answered" : ""}">
      <div class="checklist-title-row">
        <label class="inline-row" style="cursor:pointer;">
          <input type="checkbox" data-chk-id="b1_imsafe" ${b1Done ? "checked" : ""}>
          <span class="checklist-title">B1. ${escapeHtml(b1.title)}</span>
        </label>
        <span class="tag ${b1Done ? "tag-success" : "tag-info"}">${b1Count}/${IMSAFE_FACTORS.length} IMSAFE</span>
      </div>
      <div class="checklist-desc" style="margin-top:4px;">${escapeHtml(b1.desc)}</div>
      <div class="chk-imsafe-grid">
        ${IMSAFE_FACTORS.map((f) => {
          const on = Boolean(st.imsafe[f.key]);
          return `
            <button type="button" class="chk-imsafe-pill ${on ? "active" : ""}" data-imsafe-key="${escapeHtml(f.key)}">
              <strong>${escapeHtml(f.label)}</strong> <span>${escapeHtml(f.note)}</span>
            </button>
          `;
        }).join("")}
      </div>
    </div>
  `;

  const renderSliderCard = (item, warnIndex, warnHtml) => {
    const val = st.pilot[item.field];
    const hasVal = val !== null;
    const displayVal = hasVal ? val : 0;
    const labelText = hasVal ? item.steps[val] : "Slide or select";
    return `
      <div class="chk-slider-card ${hasVal ? "answered" : ""}">
        <div class="checklist-title-row">
          <span class="checklist-title">${escapeHtml(item.code)}. ${escapeHtml(item.title)}</span>
          <span class="tag ${hasVal ? (val === warnIndex ? "tag-caution" : "tag-success") : "tag-info"}">${escapeHtml(labelText)}</span>
        </div>
        <div class="checklist-desc" style="margin-top:4px;">${escapeHtml(item.desc)}</div>
        <input
          type="range"
          class="chk-slider-range"
          min="0"
          max="${item.steps.length - 1}"
          step="1"
          value="${displayVal}"
          data-pilot-slider="${escapeHtml(item.field)}"
        >
        <div class="chk-slider-steps">
          ${item.steps
            .map(
              (lbl, idx) =>
                `<button type="button" class="chk-step-btn ${hasVal && val === idx ? "active" : ""}" data-pilot-step="${escapeHtml(item.field)}" data-step-idx="${idx}">${escapeHtml(lbl)}</button>`
            )
            .join("")}
        </div>
        ${hasVal && val === warnIndex ? warnHtml : ""}
      </div>
    `;
  };

  const b2Html = renderSliderCard(
    TAB_B_ITEMS[1],
    3,
    `<div class="chk-callout-warn">Consider practice flight before commercial sortie.</div>`
  );

  const b3Html = renderSliderCard(
    TAB_B_ITEMS[2],
    2,
    `<div class="chk-callout-warn">
       <strong>High Time Stress:</strong> Document RPIC override rationale below or in Tab G (Field Notes).
       <input type="text" id="chk-pressure-rationale" class="checklist-inline-input" style="width:100%;margin-top:6px;" value="${escapeHtml(st.pilot.pressure_rationale || "")}" placeholder="Enter rationale for operating under high time pressure...">
     </div>`
  );

  const b4Done = Boolean(st.pilot.crew_config);
  const b4Html = `
    <div class="chk-slider-card ${b4Done ? "answered" : ""}">
      <div class="checklist-title-row">
        <span class="checklist-title">B4. Crew Configuration</span>
        <span class="tag ${!b4Done ? "tag-info" : st.vo.enabled ? "tag-caution" : "tag-success"}">${
          !b4Done ? "SELECT CREW" : st.vo.enabled ? "VO ACTIVE (TAB F)" : "SOLO RPIC"
        }</span>
      </div>
      <div class="checklist-desc" style="margin-top:4px;">${escapeHtml(TAB_B_ITEMS[3].desc)}</div>
      <div class="vo-roster-grid" style="margin-top:8px;margin-bottom:0;">
        <div class="input-group">
          <label for="chk-crew-config">Crew Assignment</label>
          <select id="chk-crew-config">
            <option value="">-- Select Crew Config --</option>
            ${CREW_OPTIONS.map(
              (opt) => `<option value="${escapeHtml(opt)}" ${st.pilot.crew_config === opt ? "selected" : ""}>${escapeHtml(opt)}</option>`
            ).join("")}
          </select>
        </div>
        <div class="input-group">
          <label>Visual Observer Tab (F)</label>
          <div class="muted" style="font-size:12px;padding-top:6px;">${
            st.vo.enabled
              ? `VO enabled (${escapeHtml(st.vo.name || "Assigned")}) — complete F1–F3 in Tab F.`
              : st.pilot.crew_config === "Solo RPIC"
              ? "Solo VLOS (§ 107.31) — Tab F marked SOLO / N/A."
              : "Select any VO crew option to unlock Tab F briefing items."
          }</div>
        </div>
      </div>
    </div>
  `;

  const b5Html = renderSliderCard(
    TAB_B_ITEMS[4],
    0,
    `<div class="chk-callout-info"><strong>First Visit Reminder:</strong> Complete enhanced 360° obstacle &amp; EMI sweep in Tab D (D2 &amp; D6).</div>`
  );

  const b6Html = renderStandardCheckboxRow(TAB_B_ITEMS[5], st, {});

  return `<div class="checklist-list checklist-scroll">${b1Html}${b2Html}${b3Html}${b4Html}${b5Html}${b6Html}</div>`;
}

function renderTabC(st, liveHints) {
  const acCat1 = Boolean(lastLiveBrief?.aircraft?.cat1_eligible);
  return `
    <div class="checklist-list checklist-scroll">
      ${TAB_C_ITEMS.map((item) => {
        if (item.kind !== "cat1") {
          return renderStandardCheckboxRow(item, st, liveHints);
        }
        const isNa = st.c10_choice === "na" && !st.cat1_oop;
        const isOop = st.cat1_oop || st.c10_choice === "oop";
        const c10Done = isItemComplete(item, st);
        const badge = isOop
          ? acCat1
            ? `<span class="tag tag-success">OOP ELIGIBLE</span>`
            : `<span class="tag tag-danger">CHECK AIRCRAFT (&gt;250g / UNGUARDED)</span>`
          : isNa
          ? `<span class="tag tag-info">N/A — NO OOP</span>`
          : `<span class="tag tag-info">SELECT OOP MODE</span>`;
        return `
          <div class="chk-slider-card ${c10Done ? "answered" : ""}">
            <div class="checklist-title-row">
              <span class="checklist-title">C10. ${escapeHtml(item.title)}</span>
              ${badge}
            </div>
            <div class="checklist-desc" style="margin-top:4px;">${escapeHtml(item.desc)}</div>
            <div class="chk-slider-steps" style="margin-top:8px;">
              <button type="button" class="chk-step-btn ${isNa ? "active" : ""}" data-c10-choice="na">N/A — No OOP Planned</button>
              <button type="button" class="chk-step-btn ${isOop ? "active" : ""}" data-c10-choice="oop">OOP Confirmed Compliant</button>
            </div>
            ${
              isOop
                ? `<div class="${acCat1 ? "chk-callout-info" : "chk-callout-warn"}" style="margin-top:8px;">
                     ${
                       acCat1
                         ? `<strong>14 CFR § 107.110:</strong> Confirm ≤ 0.55 lb (250g) takeoff weight, no exposed rotating parts, and active Remote ID for open-air assemblies.`
                         : `<strong>14 CFR § 107.39 Waiver Required:</strong> Active airframe exceeds 250g or has exposed rotors — obtain a Part 107.39 OOP waiver or restrict to a closed-access site.`
                     }
                   </div>`
                : ""
            }
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function renderTabD(st, liveHints) {
  const ac = lastLiveBrief?.aircraft || null;
  const popPct = Number(lastLiveBrief?.nws?.hourly?.[0]?.pop_pct || 0);
  return `
    <div class="checklist-list checklist-scroll">
      ${TAB_D_ITEMS.map((item) => {
        if (item.kind === "people") {
          const done = isItemComplete(item, st);
          const warnOop = (st.people_density === "Moderate" || st.people_density === "Dense") && !st.cat1_oop;
          return `
            <div class="chk-slider-card ${done ? "answered" : ""}">
              <div class="checklist-title-row">
                <span class="checklist-title">D1. ${escapeHtml(item.title)}</span>
                <span class="tag ${done ? (warnOop ? "tag-caution" : "tag-success") : "tag-info"}">${escapeHtml(st.people_density || "SELECT DENSITY")}</span>
              </div>
              <div class="checklist-desc" style="margin-top:4px;">${escapeHtml(item.desc)}</div>
              <div class="chk-slider-steps" style="margin-top:8px;">
                ${PEOPLE_DENSITY_OPTIONS.map(
                  (opt) =>
                    `<button type="button" class="chk-step-btn ${st.people_density === opt ? "active" : ""}" data-d1-density="${escapeHtml(opt)}">${escapeHtml(opt)}</button>`
                ).join("")}
              </div>
              ${
                warnOop
                  ? `<div class="chk-callout-warn">Moderate/Dense density selected without Category 1 OOP — verify C10 compliance or adjust flight path away from non-participants.</div>`
                  : ""
              }
            </div>
          `;
        }
        const extras = [];
        if (item.id === "d2_obstacles" && st.pilot.familiarity_idx === 0) {
          extras.push(`<div class="chk-callout-info" style="margin-top:6px;">First-visit site (B5) — measure tallest obstacle and confirm RTH ≥ obstacle + 100 ft.</div>`);
        }
        if (item.id === "d4_elz" && ac && ac.vtol) {
          extras.push(`<div class="chk-callout-info" style="margin-top:6px;">VTOL Fixed-Wing: Identify an expanded clear recovery zone for fixed-wing approach/transition.</div>`);
        }
        if (item.id === "d5_site_wx" && ac && !(ac.ip_rating || "").trim() && popPct > 20) {
          extras.push(`<div class="chk-callout-warn" style="margin-top:6px;">No IP weather protection rating and forecast precip probability is ${popPct}% — monitor conditions and land before precipitation begins.</div>`);
        }
        return renderStandardCheckboxRow(item, st, liveHints, extras.join(""));
      }).join("")}
    </div>
  `;
}

function renderTabE(st, liveHints) {
  const ac = lastLiveBrief?.aircraft || null;
  const ins = getInsuranceSummary();
  const insStatus = (ins.status || "pending").toUpperCase();
  const insBadge = !ins.required
    ? `<span class="tag tag-info">NOT REQUIRED / N/A</span>`
    : ins.status === "active"
    ? `<span class="tag tag-success">LIABILITY ACTIVE · ${escapeHtml(ins.limit || "--")}</span>`
    : `<span class="tag tag-caution">LIABILITY ${escapeHtml(insStatus)}</span>`;

  const itemsHtml = TAB_E_ITEMS.map((item) => {
    if (item.kind === "insurance") {
      return renderStandardCheckboxRow(item, st, liveHints, `<div style="margin-top:6px;">${insBadge}</div>`);
    }
    if (item.kind === "abort") {
      const done = isItemComplete(item, st);
      const windHint = liveHints.aircraftMaxWind ? `e.g. ${liveHints.aircraftMaxWind}` : "e.g. 22";
      return `
        <div class="chk-slider-card ${done ? "answered" : ""}">
          <div class="checklist-title-row">
            <label class="inline-row" style="cursor:pointer;">
              <input type="checkbox" data-chk-id="e4_abort" ${st.checked.e4_abort ? "checked" : ""}>
              <span class="checklist-title">E4. ${escapeHtml(item.title)}</span>
            </label>
            ${st.checked.e4_abort ? `<span class="mono muted">✓ ${escapeHtml(fmtShortUtc(st.checked.e4_abort))}</span>` : ""}
          </div>
          <div class="checklist-desc" style="margin-top:4px;">${escapeHtml(item.desc)}</div>
          <div class="chk-abort-grid">
            <div class="input-group">
              <label for="chk-abort-wind">Wind Gust Limit (kt)</label>
              <input id="chk-abort-wind" type="text" value="${escapeHtml(st.abort.wind_kt)}" placeholder="${escapeHtml(windHint)}">
            </div>
            <div class="input-group">
              <label for="chk-abort-vis">Min Visibility (SM)</label>
              <input id="chk-abort-vis" type="text" value="${escapeHtml(st.abort.vis_sm)}" placeholder="3">
            </div>
            <div class="input-group">
              <label for="chk-abort-batt">RTH / Land Battery (%)</label>
              <input id="chk-abort-batt" type="text" value="${escapeHtml(st.abort.batt_pct)}" placeholder="25">
            </div>
          </div>
        </div>
      `;
    }
    if (item.kind === "signoff") {
      const done = isItemComplete(item, st);
      const signedTs = st.signoff.signed_at ? `${st.signoff.signed_at.slice(0, 19).replace("T", " ")}Z` : "Pending";
      return `
        <div class="chk-signoff-box ${done ? "answered" : ""}">
          <div class="checklist-title-row">
            <label class="inline-row" style="cursor:pointer;">
              <input type="checkbox" data-chk-id="e5_rpic_signoff" ${st.checked.e5_rpic_signoff ? "checked" : ""}>
              <span class="checklist-title">E5. ${escapeHtml(item.title)}</span>
            </label>
            <span class="tag ${done ? "tag-success" : "tag-caution"}">${done ? `SIGNED ${fmtShortUtc(st.signoff.signed_at)}` : "SIGN-OFF OPEN"}</span>
          </div>
          <p class="chk-attestation">
            "I, <strong>${escapeHtml(st.signoff.rpic_name || "[RPIC Name]")}</strong>, certificated Remote Pilot #<strong>${escapeHtml(st.signoff.rpic_cert || "[Cert #]")}</strong>, ${escapeHtml(item.desc)}"
          </p>
          <div class="chk-abort-grid">
            <div class="input-group">
              <label for="chk-signoff-name">RPIC Full Name</label>
              <input id="chk-signoff-name" type="text" value="${escapeHtml(st.signoff.rpic_name)}" placeholder="RPIC Name">
            </div>
            <div class="input-group">
              <label for="chk-signoff-cert">Part 107 Cert #</label>
              <input id="chk-signoff-cert" type="text" value="${escapeHtml(st.signoff.rpic_cert)}" placeholder="FAA Cert Number">
            </div>
            <div class="input-group">
              <label for="chk-signoff-sig">Signature / Initials</label>
              <input id="chk-signoff-sig" type="text" value="${escapeHtml(st.signoff.signature)}" placeholder="Initials or E-Sign">
            </div>
          </div>
          <div class="mono muted" style="font-size:11px;margin-top:6px;">Attestation Timestamp: ${escapeHtml(signedTs)}</div>
          ${ac && ac.blue_uas ? `<div class="chk-callout-info" style="margin-top:8px;">Blue UAS / NDAA Compliant Platform: Confirm contract data-security &amp; storage protocols before sign-off.</div>` : ""}
        </div>
      `;
    }
    return renderStandardCheckboxRow(item, st, liveHints);
  }).join("");

  return `
    <div class="checklist-list checklist-scroll">
      ${itemsHtml}
      <div class="chk-attribution muted">${escapeHtml(CHECKLIST_SCHEMA.sourceAttribution)}</div>
    </div>
  `;
}

function renderTabF(st, liveHints) {
  const vo = normalizeVoState(st.vo);
  const voDone = TAB_F_VO_ITEMS.filter((i) => Boolean(st.checked[i.id])).length;
  const statusTag = !vo.enabled
    ? `<span class="tag tag-info">SOLO / N/A</span>`
    : voDone === TAB_F_VO_ITEMS.length
    ? `<span class="tag tag-success">BRIEFED ${voDone}/${TAB_F_VO_ITEMS.length}</span>`
    : `<span class="tag tag-caution">BRIEF OPEN ${voDone}/${TAB_F_VO_ITEMS.length}</span>`;

  const body = !vo.enabled
    ? `
      <div class="vo-solo-note">
        <p><strong>Solo VLOS Operation (14 CFR § 107.31):</strong> A Visual Observer is optional when the RPIC maintains direct unaided Visual Line of Sight. Solo sorties are not penalized.</p>
        <p class="muted" style="margin-top:6px;">Toggle VO on above (or select a VO crew option in B4) when flying complex cinema/FPV maneuvers, tight obstacle corridors, busy airspace, or waivered operations requiring § 107.33 coordination.</p>
      </div>
    `
    : `
      <div class="chk-abort-grid" style="margin-top:0;margin-bottom:10px;">
        <div class="input-group">
          <label for="chk-vo-name">Visual Observer Name</label>
          <input id="chk-vo-name" type="text" value="${escapeHtml(vo.name)}" placeholder="Full name or initials">
        </div>
        <div class="input-group">
          <label for="chk-vo-comms">Comms Method (§ 107.33a)</label>
          <select id="chk-vo-comms">
            ${VO_COMMS_OPTIONS.map(
              (opt) => `<option value="${escapeHtml(opt)}" ${vo.comms === opt ? "selected" : ""}>${escapeHtml(opt)}</option>`
            ).join("")}
          </select>
        </div>
        <div class="input-group">
          <label for="chk-vo-sector">Assigned Scan Sector</label>
          <select id="chk-vo-sector">
            ${VO_SECTOR_OPTIONS.map(
              (opt) => `<option value="${escapeHtml(opt)}" ${vo.sector === opt ? "selected" : ""}>${escapeHtml(opt)}</option>`
            ).join("")}
          </select>
        </div>
      </div>
      <div class="checklist-list">
        ${TAB_F_VO_ITEMS.map((item) => renderStandardCheckboxRow(item, st, liveHints)).join("")}
      </div>
    `;

  return `
    <div class="checklist-scroll">
      <label class="vo-toggle-bar">
        <span class="inline-row">
          <input type="checkbox" id="chk-vo-enabled" ${vo.enabled ? "checked" : ""}>
          <span>Visual Observer (VO) Assigned — 14 CFR § 107.33</span>
        </span>
        ${statusTag}
      </label>
      ${body}
    </div>
  `;
}

function renderTabG(st) {
  const rationaleCallout =
    st.pilot.pressure_idx === 2 && st.pilot.pressure_rationale
      ? `<div class="chk-callout-warn" style="margin-top:0;margin-bottom:8px;"><strong>B3 High-Pressure Rationale:</strong> ${escapeHtml(st.pilot.pressure_rationale)}</div>`
      : "";
  return `
    <div class="checklist-notes-wrap checklist-scroll">
      ${rationaleCallout}
      <label class="field-label" for="ifp-checklist-notes">Pre-Flight Observations, Override Rationale &amp; Site Notes</label>
      <textarea
        id="ifp-checklist-notes"
        class="checklist-notes-area"
        rows="4"
        placeholder="Record site hazards, airspace remarks, client constraints, or high-pressure override rationale..."
      >${escapeHtml(st.notes || "")}</textarea>
      <label class="field-label" for="ifp-checklist-debrief" style="margin-top:8px;">Post-Flight Debrief &amp; Equipment Log</label>
      <textarea
        id="ifp-checklist-debrief"
        class="checklist-notes-area"
        rows="4"
        placeholder="Record battery pack performance, nearby traffic observations, anomalies, or follow-up items..."
      >${escapeHtml(st.debrief_notes || "")}</textarea>
      <div class="chk-attribution muted" style="margin-top:6px;">${escapeHtml(CHECKLIST_SCHEMA.sourceAttribution)}</div>
    </div>
  `;
}

function refreshProgressHeader(summary) {
  const countBadge = document.getElementById("checklist-progress-badge");
  const fill = document.querySelector("#checklist-container .progress-fill");
  const pct = summary.total ? Math.round((summary.completed / summary.total) * 100) : 0;
  if (countBadge) {
    countBadge.textContent = `${summary.completed} / ${summary.total} COMPLETE`;
    countBadge.className = `tag ${summary.completed === summary.total ? "tag-success" : summary.completed > 0 ? "tag-info" : "tag-caution"}`;
  }
  if (fill) {
    fill.style.width = `${pct}%`;
    fill.classList.toggle("complete", summary.completed === summary.total);
  }
}

export function renderChecklistPanel(onChange, liveBrief) {
  if (liveBrief !== undefined) {
    lastLiveBrief = liveBrief;
  }
  const container = document.getElementById("checklist-container");
  if (!container) return;

  const st = loadState();
  const summary = getChecklistSummary();
  const pct = summary.total ? Math.round((summary.completed / summary.total) * 100) : 0;
  const liveHints = computeLiveHints(lastLiveBrief);

  refreshProgressHeader(summary);

  const tabsHtml = CHECKLIST_SCHEMA.tabs.map((t) => {
    let badge = "";
    if (t.id === "vo") {
      badge = st.vo.enabled ? `(${summary.vo.completed}/${summary.vo.total})` : "(SOLO)";
    } else if (t.id === "notes") {
      badge = st.notes.trim() || st.debrief_notes.trim() ? "(✓)" : "";
    } else {
      const tc = summary.tab_counts[t.id] || { done: 0, total: t.count };
      badge = `(${tc.done}/${tc.total})`;
    }
    const isActive = st.activeTab === t.id;
    return `
      <button type="button" class="tab-btn ${isActive ? "active" : ""}" data-chk-tab="${t.id}">
        ${escapeHtml(t.label)} <span class="mono">${escapeHtml(badge)}</span>
      </button>
    `;
  }).join("");

  let bodyHtml = "";
  if (st.activeTab === "aircraft") {
    bodyHtml = renderTabA(st, liveHints);
  } else if (st.activeTab === "pilot") {
    bodyHtml = renderTabB(st);
  } else if (st.activeTab === "airspace") {
    bodyHtml = renderTabC(st, liveHints);
  } else if (st.activeTab === "site") {
    bodyHtml = renderTabD(st, liveHints);
  } else if (st.activeTab === "signoff") {
    bodyHtml = renderTabE(st, liveHints);
  } else if (st.activeTab === "vo") {
    bodyHtml = renderTabF(st, liveHints);
  } else {
    bodyHtml = renderTabG(st);
  }

  const showCheckAll =
    ["aircraft", "airspace", "site"].includes(st.activeTab) ||
    (st.activeTab === "vo" && Boolean(st.vo.enabled));
  const showSync = st.activeTab === "airspace" && Boolean(liveHints.airportDist || liveHints.laancAuth);

  container.innerHTML = `
    <div class="progress-track" aria-label="Checklist progress">
      <div class="progress-fill ${summary.completed === summary.total ? "complete" : ""}" style="width: ${pct}%;"></div>
    </div>
    <div class="tab-bar">${tabsHtml}</div>
    ${bodyHtml}
    <div class="checklist-actions">
      ${showCheckAll ? `<button type="button" id="btn-chk-tab-all" class="btn btn-secondary btn-sm">Check All in Tab</button>` : ""}
      ${showSync ? `<button type="button" id="btn-chk-sync-live" class="btn btn-secondary btn-sm">Sync Live Airport / Auth</button>` : ""}
      <button type="button" id="btn-chk-reset" class="btn btn-secondary btn-sm">Reset Form</button>
    </div>
  `;

  container.querySelectorAll("[data-chk-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = loadState();
      next.activeTab = btn.getAttribute("data-chk-tab") || "aircraft";
      saveState(next);
      renderChecklistPanel(onChange);
    });
  });

  container.querySelectorAll("[data-chk-id]").forEach((box) => {
    box.addEventListener("change", () => {
      const id = box.getAttribute("data-chk-id");
      const next = loadState();
      const now = new Date().toISOString();
      if (box.checked) {
        next.checked[id] = now;
        if (id === "b1_imsafe") {
          IMSAFE_FACTORS.forEach((f) => {
            next.imsafe[f.key] = true;
          });
        }
        if (id === "e5_rpic_signoff") {
          next.signoff.signed_at = now;
        }
      } else {
        delete next.checked[id];
        if (id === "b1_imsafe") {
          IMSAFE_FACTORS.forEach((f) => {
            next.imsafe[f.key] = false;
          });
        }
        if (id === "e5_rpic_signoff") {
          next.signoff.signed_at = "";
        }
      }
      saveState(next);
      renderChecklistPanel(onChange);
      if (onChange) onChange(getChecklistSummary());
    });
  });

  container.querySelectorAll("[data-chk-field]").forEach((inp) => {
    inp.addEventListener("click", (e) => e.stopPropagation());
    inp.addEventListener("input", () => {
      const key = inp.getAttribute("data-chk-field");
      const next = loadState();
      next.fields[key] = inp.value;
      saveState(next);
      if (onChange) onChange(getChecklistSummary());
    });
  });

  container.querySelectorAll("[data-imsafe-key]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-imsafe-key");
      const next = loadState();
      next.imsafe[key] = !next.imsafe[key];
      if (IMSAFE_FACTORS.every((f) => next.imsafe[f.key])) {
        next.checked.b1_imsafe = next.checked.b1_imsafe || new Date().toISOString();
      } else {
        delete next.checked.b1_imsafe;
      }
      saveState(next);
      renderChecklistPanel(onChange);
      if (onChange) onChange(getChecklistSummary());
    });
  });

  container.querySelectorAll("[data-pilot-slider]").forEach((range) => {
    range.addEventListener("change", () => {
      const field = range.getAttribute("data-pilot-slider");
      const next = loadState();
      next.pilot[field] = Number(range.value);
      saveState(next);
      renderChecklistPanel(onChange);
      if (onChange) onChange(getChecklistSummary());
    });
  });

  container.querySelectorAll("[data-pilot-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const field = btn.getAttribute("data-pilot-step");
      const idx = Number(btn.getAttribute("data-step-idx"));
      const next = loadState();
      next.pilot[field] = idx;
      saveState(next);
      renderChecklistPanel(onChange);
      if (onChange) onChange(getChecklistSummary());
    });
  });

  document.getElementById("chk-pressure-rationale")?.addEventListener("input", (e) => {
    const next = loadState();
    next.pilot.pressure_rationale = e.target.value;
    saveState(next);
    const sum = getChecklistSummary();
    refreshProgressHeader(sum);
    if (onChange) onChange(sum);
  });

  document.getElementById("chk-crew-config")?.addEventListener("change", (e) => {
    const cfg = e.target.value;
    const next = loadState();
    next.pilot.crew_config = cfg;
    next.vo = { ...next.vo, enabled: isVoCrewConfig(cfg) };
    saveState(next);
    renderChecklistPanel(onChange);
    if (onChange) onChange(getChecklistSummary());
  });

  document.getElementById("chk-vo-enabled")?.addEventListener("change", (e) => {
    updateVisualObserverState({ enabled: e.target.checked }, onChange);
  });

  document.getElementById("chk-vo-name")?.addEventListener("input", (e) => {
    const next = loadState();
    next.vo = { ...normalizeVoState(next.vo), name: e.target.value };
    saveState(next);
    if (onChange) onChange(getChecklistSummary());
  });

  document.getElementById("chk-vo-comms")?.addEventListener("change", (e) => {
    updateVisualObserverState({ comms: e.target.value }, onChange);
  });

  document.getElementById("chk-vo-sector")?.addEventListener("change", (e) => {
    updateVisualObserverState({ sector: e.target.value }, onChange);
  });

  container.querySelectorAll("[data-c10-choice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const choice = btn.getAttribute("data-c10-choice");
      const next = loadState();
      next.c10_choice = choice;
      next.cat1_oop = choice === "oop";
      next.checked.c10_cat1_oop = new Date().toISOString();
      saveState(next);
      renderChecklistPanel(onChange);
      if (onChange) onChange(getChecklistSummary());
    });
  });

  container.querySelectorAll("[data-d1-density]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.getAttribute("data-d1-density");
      const next = loadState();
      next.people_density = val;
      next.checked.d1_people = new Date().toISOString();
      saveState(next);
      renderChecklistPanel(onChange);
      if (onChange) onChange(getChecklistSummary());
    });
  });

  const bindAbort = (id, key) => {
    document.getElementById(id)?.addEventListener("input", (e) => {
      const next = loadState();
      next.abort[key] = e.target.value;
      saveState(next);
      const sum = getChecklistSummary();
      refreshProgressHeader(sum);
      if (onChange) onChange(sum);
    });
  };
  bindAbort("chk-abort-wind", "wind_kt");
  bindAbort("chk-abort-vis", "vis_sm");
  bindAbort("chk-abort-batt", "batt_pct");

  const bindSignoff = (id, key) => {
    document.getElementById(id)?.addEventListener("input", (e) => {
      const next = loadState();
      next.signoff[key] = e.target.value;
      saveState(next);
      const sum = getChecklistSummary();
      refreshProgressHeader(sum);
      if (onChange) onChange(sum);
    });
  };
  bindSignoff("chk-signoff-name", "rpic_name");
  bindSignoff("chk-signoff-cert", "rpic_cert");
  bindSignoff("chk-signoff-sig", "signature");

  const syncNotesBadge = () => {
    const next = loadState();
    const tabBtn = container.querySelector('[data-chk-tab="notes"] span.mono');
    if (tabBtn) {
      tabBtn.textContent = next.notes.trim() || next.debrief_notes.trim() ? "(✓)" : "";
    }
  };

  document.getElementById("ifp-checklist-notes")?.addEventListener("input", (e) => {
    const next = loadState();
    next.notes = e.target.value;
    saveState(next);
    syncNotesBadge();
    const sum = getChecklistSummary();
    refreshProgressHeader(sum);
    if (onChange) onChange(sum);
  });

  document.getElementById("ifp-checklist-debrief")?.addEventListener("input", (e) => {
    const next = loadState();
    next.debrief_notes = e.target.value;
    saveState(next);
    syncNotesBadge();
    if (onChange) onChange(getChecklistSummary());
  });

  document.getElementById("btn-chk-tab-all")?.addEventListener("click", () => {
    const next = loadState();
    const now = new Date().toISOString();
    const tab = CHECKLIST_SCHEMA.tabs.find((t) => t.id === next.activeTab);
    if (!tab) return;
    tab.items.forEach((item) => {
      if (item.id === "c10_cat1_oop") {
        if (!next.c10_choice) next.c10_choice = next.cat1_oop ? "oop" : "na";
        next.checked[item.id] = next.checked[item.id] || now;
      } else if (item.id === "d1_people") {
        if (!next.people_density) next.people_density = "Sparse";
        next.checked[item.id] = next.checked[item.id] || now;
      } else {
        next.checked[item.id] = next.checked[item.id] || now;
      }
    });
    saveState(next);
    renderChecklistPanel(onChange);
    if (onChange) onChange(getChecklistSummary());
  });

  document.getElementById("btn-chk-sync-live")?.addEventListener("click", () => {
    const next = loadState();
    if (liveHints.airportDist) next.fields.airport_dist = liveHints.airportDist;
    if (liveHints.laancAuth) next.fields.laanc_auth = liveHints.laancAuth;
    saveState(next);
    renderChecklistPanel(onChange);
    if (onChange) onChange(getChecklistSummary());
  });

  document.getElementById("btn-chk-reset")?.addEventListener("click", () => {
    const prevTab = loadState().activeTab;
    const fresh = defaultState();
    fresh.activeTab = prevTab;
    saveState(fresh);
    renderChecklistPanel(onChange);
    if (onChange) onChange(getChecklistSummary());
  });
}
