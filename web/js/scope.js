/** Nationwide US runtime helpers */

export function getLocoScope() {
  return "nationwide";
}

export function isNationwideScope() {
  return true;
}

export function isStandalonePwaRuntime() {
  if (typeof document === "undefined") return false;
  const meta = document.querySelector('meta[name="loco-runtime"]');
  return Boolean(meta && meta.content === "pwa");
}

export function getDefaultFallbackCoords() {
  return { lat: 39.8283, lon: -98.5795, label: "US Ops" };
}

export function getBrowserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";
  } catch {
    return "America/New_York";
  }
}
