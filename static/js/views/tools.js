// Password Health and Generator.
import { h, icon, clear, copyText, busy, monogram, toast } from "../ui.js";
import * as vault from "../vault.js";
import { estimateStrength, generatePassword, generatePassphrase } from "../generator.js";
import { sha1Hex } from "../crypto.js";
import { colorize, openEditor } from "./items.js";

// ---------------------------------------------------------------- health

const breachCache = new Map(); // password -> count (memory only, cleared on reload)
const YEAR = 365 * 86400;

function analyze() {
  const logins = vault.state.items.filter((i) => !i.deletedAt && i.type === "login" && i.password);
  const counts = new Map();
  for (const i of logins) counts.set(i.password, (counts.get(i.password) || 0) + 1);
  const now = Date.now() / 1000;
  const weak = logins.filter((i) => estimateStrength(i.password).score <= 1);
  const reused = logins.filter((i) => counts.get(i.password) > 1);
  const old = logins.filter((i) => now - (i.passwordUpdatedAt || i.createdAt) > YEAR);
  const breached = logins.filter((i) => breachCache.get(i.password) > 0);
  const atRisk = new Set([...weak, ...reused, ...breached].map((i) => i.id));
  const score = logins.length ? Math.round(100 * (1 - atRisk.size / logins.length) - Math.min(10, old.length)) : 100;
  return { logins, weak, reused, old, breached, score: Math.max(0, score), checked: logins.every((i) => breachCache.has(i.password)) };
}

export function healthView() {
  const root = h("div", { class: "page" });
  const render = () => {
    const a = analyze();
    const ringColor = a.score >= 80 ? "good" : a.score >= 50 ? "ok" : "bad";
    const circumference = 2 * Math.PI * 52;
    const ring = h("div", { class: `score-ring ${ringColor}` });
    ring.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" class="ring-bg"/><circle cx="60" cy="60" r="52" class="ring-fg" stroke-dasharray="${circumference}" stroke-dashoffset="${circumference * (1 - a.score / 100)}"/></svg>`;
    ring.append(h("span", { class: "score-num", text: String(a.score) }));

    const headline = !a.logins.length ? "Add some logins to see your score."
      : a.score >= 90 ? "Your passwords are in great shape."
      : a.score >= 70 ? "Looking good, with a few things to fix."
      : "Some passwords need attention.";

    const checkBtn = h("button", { class: "btn btn-secondary", onClick: async () => {
      busy(checkBtn, true, "Checking…");
      try { await checkBreaches(a.logins); render(); }
      catch { toast("Couldn't reach the leak database. Try again later.", "error"); busy(checkBtn, false); }
    } }, icon("shield"), a.checked && a.logins.length ? "Check Again" : "Check for Leaked Passwords");

    clear(root,
      h("header", { class: "page-header" },
        h("button", { class: "btn btn-icon mobile-only menu-btn", "aria-label": "Show categories", onClick: () => document.body.classList.toggle("drawer-open") }, icon("menu")),
        h("h1", { class: "page-title" }, "Password Health")),
      h("section", { class: "health-hero" },
        ring,
        h("div", {},
          h("h2", { text: headline }),
          h("p", { class: "muted", text: `${a.logins.length} login${a.logins.length === 1 ? "" : "s"} checked on this device.` }))),
      h("div", { class: "health-cards" },
        healthCard("Weak", a.weak.length, "warn", "Easy to guess"),
        healthCard("Reused", a.reused.length, "refresh", "Used on more than one site"),
        healthCard("Leaked", a.checked ? a.breached.length : "–", "shield", a.checked ? "Found in known data breaches" : "Not checked yet"),
        healthCard("Old", a.old.length, "clock", "Not changed in over a year")),
      h("div", { class: "breach-box" },
        h("div", {},
          h("h3", {}, "Check for leaked passwords"),
          h("p", { class: "muted" }, "PAC compares your passwords with billions of leaked ones without ever sending them. Only the first 5 characters of a scrambled fingerprint leave this device.")),
        checkBtn),
      issueList("Leaked passwords", "Change these right away. They appear in public data breaches.", a.breached, "breached"),
      issueList("Weak passwords", "These would be easy for someone to guess.", a.weak, "weak"),
      issueList("Reused passwords", "If one of these sites is hacked, the others are at risk too.", a.reused, "reused"),
      issueList("Older passwords", "Consider updating passwords you haven't changed in a while.", a.old, "old"));
  };
  render();
  root.refresh = render;
  return root;
}

function healthCard(title, value, iconName, desc) {
  const n = typeof value === "number" ? value : null;
  return h("div", { class: `health-card ${n === 0 ? "ok" : n ? "issue" : ""}` },
    icon(n === 0 ? "check" : iconName),
    h("strong", { text: String(value) }),
    h("span", { class: "health-card-title", text: title }),
    h("span", { class: "health-card-desc", text: desc }));
}

function issueList(title, desc, items, kind) {
  if (!items.length) return null;
  return h("section", { class: "issue-section" },
    h("h3", { text: title }),
    h("p", { class: "muted", text: desc }),
    h("div", { class: "group" }, items.map((item) =>
      h("div", { class: "issue-row" },
        monogram(item.name),
        h("a", { class: "item-text", href: `#/items/all/${item.id}` },
          h("span", { class: "item-name", text: item.name }),
          h("span", { class: "item-sub", text: kind === "breached" ? `Seen ${breachCache.get(item.password).toLocaleString()} times in breaches` : item.username || "" })),
        h("button", { class: "btn btn-secondary btn-sm", onClick: () => openEditor(item) }, "Change")))));
}

async function checkBreaches(logins) {
  const unique = [...new Set(logins.map((i) => i.password))];
  await Promise.all(unique.map(async (pw) => {
    const hash = await sha1Hex(pw);
    const res = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
      headers: { "Add-Padding": "true" }, referrerPolicy: "no-referrer", credentials: "omit",
    });
    if (!res.ok) throw new Error("lookup failed");
    const text = await res.text();
    const line = text.split("\n").find((l) => l.startsWith(hash.slice(5)));
    breachCache.set(pw, line ? parseInt(line.split(":")[1], 10) : 0);
  }));
}

// ---------------------------------------------------------------- generator

const genState = { mode: "random", length: 20, words: 4, digits: true, symbols: true };

export function generatorView() {
  const output = h("div", { class: "gen-output", "aria-live": "polite" });
  const strength = h("p", { class: "gen-strength" });
  const controls = h("div", { class: "group gen-controls" });
  let current = "";

  const generate = () => {
    current = genState.mode === "random"
      ? generatePassword({ length: genState.length, digits: genState.digits, symbols: genState.symbols })
      : generatePassphrase({ words: genState.words });
    clear(output, colorize(current));
    const s = estimateStrength(current);
    clear(strength, h("span", { class: `pill pill-${s.score}` }, s.label));
  };

  const renderControls = () => {
    const seg = h("div", { class: "segmented", role: "group", "aria-label": "Password type" },
      [["random", "Random"], ["memorable", "Memorable"]].map(([k, label]) =>
        h("button", { type: "button", "aria-pressed": String(genState.mode === k), onClick: () => { genState.mode = k; renderControls(); generate(); } }, label)));

    const isRandom = genState.mode === "random";
    const value = isRandom ? genState.length : genState.words;
    const valueLabel = h("span", { class: "range-value", text: String(value) });
    const range = h("input", { type: "range", min: isRandom ? 8 : 3, max: isRandom ? 64 : 8, value: String(value),
      "aria-label": isRandom ? "Length" : "Number of words" });
    range.addEventListener("input", () => {
      if (isRandom) genState.length = +range.value; else genState.words = +range.value;
      valueLabel.textContent = range.value;
      generate();
    });

    const toggle = (key, label) => {
      const input = h("input", { type: "checkbox", checked: genState[key], "aria-label": label });
      input.addEventListener("change", () => { genState[key] = input.checked; generate(); });
      return h("label", { class: "row switch-row" }, h("span", {}, label), h("span", { class: "switch" }, input, h("span")));
    };

    clear(controls,
      h("div", { class: "row row-center" }, seg),
      h("div", { class: "row range-row" }, h("span", { class: "row-label-inline" }, isRandom ? "Characters" : "Words"), range, valueLabel),
      isRandom ? toggle("digits", "Numbers (0–9)") : null,
      isRandom ? toggle("symbols", "Symbols (!@#$)") : null);
  };

  renderControls();
  generate();

  return h("div", { class: "page page-narrow" },
    h("header", { class: "page-header" },
      h("button", { class: "btn btn-icon mobile-only menu-btn", "aria-label": "Show categories", onClick: () => document.body.classList.toggle("drawer-open") }, icon("menu")),
      h("h1", { class: "page-title" }, "Password Generator")),
    h("p", { class: "page-sub" }, "Create a strong, unique password for every account. Memorable passwords are easier to type on a TV or phone."),
    h("div", { class: "gen-card" },
      output, strength,
      h("div", { class: "gen-actions" },
        h("button", { class: "btn btn-secondary btn-lg", onClick: generate }, icon("refresh"), "New Password"),
        h("button", { class: "btn btn-primary btn-lg", onClick: () => copyText(current, "Password copied") }, icon("copy"), "Copy"))),
    controls);
}
