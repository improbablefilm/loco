/** One-tap hands-free Web Speech API RPIC Voice Brief */

import { getChecklistSummary } from "./checklist_view.js?v=82";

let speaking = false;

export function buildVoiceBriefScript(brief) {
  if (!brief || !brief.decision) return "";
  const dec = brief.decision;
  const loc = brief.location || {};
  const chk = getChecklistSummary();
  const chkNote =
    chk && chk.completed > 0
      ? ` L.O.C.O. preflight checklist is ${chk.completed} of ${chk.total} complete across sections A through G${
          chk.signoff?.confirmed ? ", and RPIC sign-off is recorded" : ""
        }.`
      : "";
  if (dec.situation_explainer) {
    const spokenExplainer = String(dec.situation_explainer)
      .replace(/\bAGL\b/g, "A G L")
      .replace(/\bTFRs\b/g, "T F Rs")
      .replace(/\bTFR\b/g, "T F R")
      .replace(/\bSM\b/g, "statute miles")
      .replace(/\bNM\b/g, "nautical miles")
      .replace(/\bkt\b/g, "knots");
    return `Part 107 briefing for ${loc.label || "selected coordinates"}. ${spokenExplainer}${chkNote}`;
  }
  const metar = brief.metar?.primary;
  const tfr = brief.tfr || {};
  const solar = brief.solar || {};
  const ov = dec.overrides || {};

  const parts = [
    `Part 107 briefing for ${loc.label || "selected coordinates"}.`,
    `Overall status is ${dec.risk_level || dec.verdict}, risk score ${dec.risk_score ?? 0} out of 100.`,
    `Maximum legal altitude is ${dec.effective_max_alt_ft} feet A G L.`,
  ];

  if (dec.limiting_factor && dec.limiting_factor.label !== "None") {
    parts.push(`Primary limiting factor: ${dec.limiting_factor.label}. ${dec.limiting_factor.detail}`);
  }

  if (metar) {
    const visTxt = metar.visib_sm != null ? `${metar.visib_sm} statute miles` : "unavailable";
    const windTxt =
      metar.wind_speed_kt === 0
        ? "calm"
        : metar.wind_speed_kt != null
        ? `${metar.wind_speed_kt} knots${metar.wind_gust_kt ? ` gusting ${metar.wind_gust_kt}` : ""}`
        : "unavailable";
    const ceilTxt = metar.ceiling_ft != null ? `${metar.ceiling_ft} feet` : "unlimited";
    parts.push(`Station ${metar.icao} reports ${metar.flight_category}, visibility ${visTxt}, surface wind ${windTxt}, ceiling ${ceilTxt}.`);
  }

  const aloft = brief.winds_aloft;
  if (aloft && aloft.status === "ok" && aloft.alt_120m_kt != null) {
    parts.push(`Forecast wind at 400 feet A G L is ${aloft.alt_120m_kt} knots.`);
  }

  if (tfr.inside_active_tfr) {
    parts.push("Warning: coordinates are inside an active T F R.");
  } else if (tfr.within_5nm_buffer) {
    parts.push(`Caution: active T F R within ${tfr.nearest_tfr_nm} nautical miles.`);
  } else {
    parts.push("T F R status within 25 nautical miles is clear.");
  }

  parts.push(`Aloft LAANC status is ${ov.aloft_laanc_status || "unverified"}.`);

  const twEnd = solar.civil_twilight_end?.local || solar.civil_twilight_end?.et;
  if (twEnd) {
    parts.push(`Civil twilight ends at ${twEnd}.`);
  }
  if (chkNote) {
    parts.push(chkNote.trim());
  }

  return parts.join(" ");
}

export function bindVoiceBriefButton(getBrief, onToast) {
  const btn = document.getElementById("btn-voice-brief");
  if (!btn) return;
  if (!("speechSynthesis" in window)) {
    btn.disabled = true;
    btn.title = "Speech synthesis not supported in this browser";
    return;
  }

  btn.addEventListener("click", () => {
    const synth = window.speechSynthesis;
    if (speaking || synth.speaking) {
      synth.cancel();
      speaking = false;
      btn.textContent = "Speak Brief";
      return;
    }

    const brief = getBrief();
    const script = buildVoiceBriefScript(brief);
    if (!script) {
      if (onToast) onToast("Run a brief first to speak summary");
      return;
    }

    const utter = new SpeechSynthesisUtterance(script);
    utter.lang = "en-US";
    const enVoice = synth.getVoices().find((v) => /^en(-|_)/i.test(v.lang));
    if (enVoice) utter.voice = enVoice;
    utter.rate = 1.02;
    utter.onend = () => {
      speaking = false;
      btn.textContent = "Speak Brief";
    };
    utter.onerror = () => {
      speaking = false;
      btn.textContent = "Speak Brief";
    };
    speaking = true;
    btn.textContent = "Stop Audio";
    synth.speak(utter);
  });
}
