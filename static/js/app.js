// App entry: decides which screen to show, draws the shell, and handles auto-lock.
import { h, icon, clear, toast } from "./ui.js";
import * as vault from "./vault.js";
import { current, go } from "./router.js";
import { applyAppearance, getPref } from "./prefs.js";
import { signInView, signUpView, unlockView, twoFactorView, recoverView } from "./views/auth.js";
import { itemsView, matchesFilter, openEditor } from "./views/items.js";
import { healthView, generatorView } from "./views/tools.js";
import { settingsView, familyView } from "./views/settings.js";

const root = document.getElementById("root");
let view = null;      // current main view element (may expose .refresh())
let viewKey = "";     // route + auth mode the current view was built for

applyAppearance();

// ---------------------------------------------------------------- render

function mode() {
  const s = vault.state;
  if (s.unlocked && !s.onboarding) return "app";
  if (s.onboarding) return "onboarding";
  if (s.profile) return "locked";
  return "signedout";
}

function render() {
  const m = mode();
  const parts = current();
  const key = `${m}:${parts.join("/")}`;
  if (m === "onboarding") return; // keep the sign-up screen showing the Recovery Kit
  if (key === viewKey && view?.refresh) { view.refresh(); refreshSidebar(); return; }
  viewKey = key;
  document.body.classList.remove("drawer-open");

  if (m === "signedout") {
    const page = parts[0];
    const screens = { signup: signUpView, recover: recoverView, "2fa": twoFactorView };
    view = (screens[page] || signInView)();
    document.title = "PAC";
    return mount(view);
  }
  if (m === "locked") {
    if (parts[0] === "recover") { view = recoverView(); return mount(view); }
    view = unlockView();
    document.title = "PAC — Locked";
    return mount(view);
  }

  // Unlocked app
  const [section = "items", a, b] = parts;
  let active = section;
  if (section === "items" || !["health", "generator", "settings", "family"].includes(section)) {
    const filter = a || "all";
    if (section !== "items") return go("/items/all", { replace: true });
    view = itemsView(filter, b || null);
    active = `items/${filter}`;
  } else if (section === "health") view = healthView();
  else if (section === "generator") view = generatorView();
  else if (section === "settings") view = settingsView(a);
  else if (section === "family") view = familyView();
  document.title = "PAC";
  mount(shell(active, view));
}

function mount(el) {
  clear(root, el);
  root.className = "";
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- shell

let sidebarEl = null;
let activeKey = "";

function shell(active, content) {
  activeKey = active;
  sidebarEl = h("nav", { class: "sidebar", "aria-label": "Vault navigation" });
  refreshSidebar();
  const tabs = [
    ["items/all", "grid", "Passwords", "#/items/all"],
    ["generator", "wand", "Generator", "#/generator"],
    ["health", "shield", "Health", "#/health"],
    ["settings", "gear", "Settings", "#/settings"],
  ];
  const tabbar = h("nav", { class: "tabbar", "aria-label": "Main" }, tabs.map(([key, ic, label, href]) => {
    const on = key === "items/all" ? active.startsWith("items") : active === key || (key === "settings" && active === "family");
    return h("a", { class: `tab ${on ? "active" : ""}`, href, "aria-current": on ? "page" : null }, icon(ic), h("span", {}, label));
  }));
  return h("div", { class: "shell" },
    sidebarEl,
    h("div", { class: "drawer-scrim", onClick: () => document.body.classList.remove("drawer-open") }),
    h("main", { class: "main", id: "main" }, content),
    tabbar);
}

function refreshSidebar() {
  if (!sidebarEl) return;
  const items = vault.state.items;
  const count = (f) => items.filter((i) => matchesFilter(i, f)).length;
  const link = (key, ic, label, n, cls = "") => {
    const on = activeKey === key;
    return h("a", { class: `side-link ${on ? "active" : ""}`, href: `#/${key}`, "aria-current": on ? "page" : null },
      h("span", { class: `side-icon ${cls}` }, icon(ic)), h("span", { class: "side-label", text: label }),
      n != null ? h("span", { class: "side-count", text: String(n) }) : null);
  };
  const fam = vault.state.family;
  const p = vault.state.profile;
  clear(sidebarEl,
    h("div", { class: "side-top" },
      h("a", { class: "logo", href: "#/items/all" }, h("img", { src: "/static/img/logo.svg", alt: "" }), "PAC"),
      h("button", { class: "btn btn-plain side-lock", title: "Lock PAC (⌘L)", onClick: () => vault.lock() }, icon("lock"), "Lock")),
    h("div", { class: "side-scroll" },
      h("div", { class: "side-group" },
        link("items/all", "grid", "All Items", count("all"), "c-blue"),
        link("items/favorites", "star", "Favorites", count("favorites"), "c-yellow"),
        link("items/login", "key", "Logins", count("login"), "c-purple"),
        link("items/wifi", "wifi", "Wi‑Fi", count("wifi"), "c-indigo"),
        link("items/card", "card", "Cards", count("card"), "c-green"),
        link("items/note", "note", "Notes", count("note"), "c-orange"),
        link("items/identity", "person", "Identities", count("identity"), "c-teal")),
      h("div", { class: "side-group" },
        h("p", { class: "side-heading" }, "Vaults"),
        link("items/personal", "lock", "Personal", count("personal"), "c-gray"),
        fam ? link("items/family", "people", fam.name, count("family"), "c-pink") : link("family", "people", "Set Up Family", null, "c-pink")),
      h("div", { class: "side-group" },
        h("p", { class: "side-heading" }, "Tools"),
        link("health", "shield", "Password Health", null, "c-green"),
        link("generator", "wand", "Generator", null, "c-indigo"),
        fam ? link("family", "people", "Family", null, "c-pink") : null,
        link("items/trash", "trash", "Recently Deleted", count("trash") || null, "c-gray"))),
    h("div", { class: "side-bottom" },
      h("a", { class: `side-user ${activeKey === "settings" ? "active" : ""}`, href: "#/settings" },
        h("span", { class: "side-avatar", text: (p?.name || "?")[0].toUpperCase() }),
        h("span", { class: "side-user-text" }, h("span", { class: "side-user-name", text: p?.name || "" }), h("span", { class: "side-user-sub", text: "Settings" })),
        icon("gear"))));
}

// ---------------------------------------------------------------- auto-lock

let lastActivity = Date.now();
for (const ev of ["pointerdown", "keydown", "wheel", "touchstart", "mousemove"]) {
  window.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true, capture: true });
}

function checkIdle() {
  if (!vault.state.unlocked) return;
  const minutes = getPref("lockMinutes") || 10;
  if (Date.now() - lastActivity > minutes * 60_000) lockNow();
}

function lockNow() {
  document.querySelectorAll(".sheet-root").forEach((el) => el.remove());
  vault.lock();
}

setInterval(checkIdle, 10_000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkIdle(); });

// ---------------------------------------------------------------- keyboard shortcuts

window.addEventListener("keydown", (e) => {
  if (!vault.state.unlocked || document.querySelector(".sheet-root")) return;
  const mod = e.metaKey || e.ctrlKey;
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
  if (mod && e.key.toLowerCase() === "l") { e.preventDefault(); lockNow(); }
  else if ((mod && e.key.toLowerCase() === "f") || (!typing && e.key === "/")) {
    if (view?.focusSearch) { e.preventDefault(); view.focusSearch(); }
  } else if (!typing && e.key.toLowerCase() === "n" && !mod) {
    e.preventDefault();
    openEditor(null);
  }
});

// ---------------------------------------------------------------- boot

window.addEventListener("hashchange", render);
vault.subscribe(() => render());

(async () => {
  try {
    await vault.fetchSession();
  } catch (err) {
    clear(root, h("div", { class: "auth" }, h("div", { class: "auth-card" },
      h("h1", { class: "auth-title" }, "Can't connect"), h("p", { class: "auth-sub", text: err.message }),
      h("button", { class: "btn btn-primary btn-block", onClick: () => location.reload() }, "Try Again"))));
    root.className = "";
    return;
  }
  if (!location.hash && vault.state.profile) history.replaceState(null, "", "#/items/all");
  render();
})();

window.addEventListener("unhandledrejection", (e) => {
  const msg = e.reason?.message;
  if (msg) toast(msg, "error");
  if (e.reason?.status === 401 && vault.state.profile) {
    vault.logout().then(() => go("/signin"));
  }
});
