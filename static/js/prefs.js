// Per-device preferences (appearance, auto-lock). Never contains vault data.
const KEY = "pac.prefs";
const DEFAULTS = { theme: "auto", text: "normal", lockMinutes: 10 };

let prefs = { ...DEFAULTS };
try { prefs = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { /* storage unavailable */ }

export const getPref = (k) => prefs[k];

export function setPref(k, v) {
  prefs[k] = v;
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* storage unavailable */ }
  applyAppearance();
}

export function applyAppearance() {
  const root = document.documentElement;
  if (prefs.theme === "auto") root.removeAttribute("data-theme"); else root.dataset.theme = prefs.theme;
  if (prefs.text === "large" || prefs.text === "xlarge") root.dataset.text = prefs.text; else root.removeAttribute("data-text");
}
