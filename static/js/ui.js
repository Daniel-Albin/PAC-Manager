// Tiny DOM toolkit. Text is always set via textContent, so vault data can never inject HTML.

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "value") el.value = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const clear = (el, ...children) => { el.replaceChildren(); append(el, children); return el; };

// ---------------------------------------------------------------- icons (SF Symbols-inspired line icons)

const PATHS = {
  key: '<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2L20 3M16 7l3 3M14 9l2 2"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>',
  unlock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 7.6-1.7"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  card: '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3 10h18M7 15h3"/>',
  wifi: '<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.6 16a5 5 0 0 1 6.8 0"/><circle cx="12" cy="19.3" r="1.2" fill="currentColor" stroke="none"/>',
  note: '<path d="M6 3.5h8.5L19 8v11.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M14 3.5V8h5M8.5 12.5h7M8.5 16h5"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.8-4 3.8-6 7.5-6s6.7 2 7.5 6"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M15.5 4.8a3.5 3.5 0 0 1 0 6.4M18 14.8c1.9.7 3.2 2.4 3.5 5.2"/>',
  shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.3-7.5 9.5-4.3-1.2-7.5-4.9-7.5-9.5V6z"/><path d="M8.8 12l2.2 2.2 4.2-4.4"/>',
  wand: '<path d="M4 20L15 9M13.5 7.5l3 3"/><path d="M18 2.5v3M16.5 4h3M20.5 8.5v2M19.5 9.5h2M10 3v2M9 4h2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
  trash: '<path d="M4 6.5h16M9.5 6.5V4.5h5v2M6 6.5l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M10 10.5v6M14 10.5v6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 6.1A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.9 3.7M6.6 6.6C4 8.3 2.5 12 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.2-1M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  link: '<path d="M14 4.5h5.5V10M19.5 4.5L11 13M17.5 14v4.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1H10"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4"/>',
  chevronLeft: '<path d="M15 5l-7 7 7 7"/>',
  chevronRight: '<path d="M9 5l7 7-7 7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4.5M12 17.5v.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.01"/>',
  edit: '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  restore: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M4.5 19.5h15"/>',
  upload: '<path d="M12 15V4M7 9l5-5 5 5M4.5 19.5h15"/>',
  printer: '<path d="M7 9V3.5h10V9M7 17H5a1.5 1.5 0 0 1-1.5-1.5V10.5A1.5 1.5 0 0 1 5 9h14a1.5 1.5 0 0 1 1.5 1.5v5A1.5 1.5 0 0 1 19 17h-2"/><rect x="7" y="14" width="10" height="6.5" rx="1"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
  textSize: '<path d="M3 19L8 6l5 13M4.8 14.5h6.4M14 19l3.5-9 3.5 9M15.2 16h4.6"/>',
  logout: '<path d="M14.5 4.5h4a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-4M10 16.5L5.5 12 10 7.5M5.5 12h10"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 15.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>',
};

export function icon(name, cls = "") {
  const span = document.createElement("span");
  span.className = `icon ${cls}`.trim();
  span.setAttribute("aria-hidden", "true");
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${PATHS[name] || ""}</svg>`;
  return span;
}

// ---------------------------------------------------------------- toast

let toastTimer;
export function toast(message, kind = "", duration = 2600) {
  let el = document.getElementById("toast");
  if (!el) {
    el = h("div", { id: "toast", class: "toast", role: "status", "aria-live": "polite" });
    document.body.append(el);
  }
  clear(el, kind === "error" ? icon("warn") : icon("check"), h("span", { text: message }));
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), duration);
}

// ---------------------------------------------------------------- clipboard

let clipTimer;
export async function copyText(value, label = "Copied") {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const ta = h("textarea", { class: "sr-only" });
    ta.value = value;
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  toast(`${label}. Now paste it where you need it.`, "", 4000);
  clearTimeout(clipTimer);
  clipTimer = setTimeout(async () => {
    try {
      if ((await navigator.clipboard.readText()) === value) await navigator.clipboard.writeText("");
    } catch { /* clipboard read not permitted; best effort */ }
  }, 180_000);
}

// ---------------------------------------------------------------- sheets & dialogs

export function sheet({ title, content, actions = [], onClose, wide = false, dismissable = true, isDirty = null }) {
  const previous = document.activeElement;
  // Closing by tapping outside, Esc or ✕ asks first if the person has typed something.
  const requestClose = async () => {
    if (isDirty?.() && !(await confirmDialog({ title: "Discard changes?", message: "You've typed something that hasn't been saved yet.", confirm: "Discard", danger: true }))) return;
    close();
  };
  const close = () => {
    root.classList.remove("open");
    document.removeEventListener("keydown", onKey);
    setTimeout(() => root.remove(), 280);
    previous?.focus?.();
    onClose?.();
  };
  const onKey = (e) => {
    const roots = document.querySelectorAll(".sheet-root");
    if (roots[roots.length - 1] !== root) return; // only the top-most sheet reacts
    if (e.key === "Escape" && dismissable) requestClose();
    if (e.key === "Tab") trapFocus(e, panel);
  };
  const titleId = `sheet-${Math.random().toString(36).slice(2)}`;
  const panel = h("div", { class: `sheet ${wide ? "sheet-wide" : ""}`, role: "dialog", "aria-modal": "true", "aria-labelledby": titleId },
    h("header", { class: "sheet-header" },
      h("h2", { id: titleId, text: title }),
      dismissable && h("button", { class: "btn btn-icon sheet-close", "aria-label": "Close", onClick: requestClose }, icon("close"))),
    h("div", { class: "sheet-body" }, content),
    actions.length ? h("footer", { class: "sheet-footer" }, actions) : null);
  const root = h("div", { class: "sheet-root" },
    h("div", { class: "scrim", onClick: () => dismissable && requestClose() }), panel);
  document.body.append(root);
  document.addEventListener("keydown", onKey);
  requestAnimationFrame(() => {
    root.classList.add("open");
    (panel.querySelector("[autofocus]") || panel.querySelector("input, select, textarea, button:not(.sheet-close)"))?.focus();
  });
  return { close, requestClose, root, panel };
}

function trapFocus(e, container) {
  const focusables = [...container.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")]
    .filter((el) => !el.disabled && el.offsetParent !== null);
  if (!focusables.length) return;
  const first = focusables[0], last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

export function confirmDialog({ title, message, confirm = "OK", danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const s = sheet({
      title,
      content: h("p", { class: "dialog-message", text: message }),
      actions: [
        h("button", { class: "btn btn-secondary", onClick: () => s.close() }, "Cancel"),
        h("button", { class: `btn ${danger ? "btn-danger-fill" : "btn-primary"}`, autofocus: true,
          onClick: () => { result = true; s.close(); } }, confirm),
      ],
      onClose: () => resolve(result),
    });
  });
}

// Promise-based prompt for the master password (re-authentication for sensitive actions).
export function passwordPrompt({ title, message, confirm = "Continue", verify }) {
  return new Promise((resolve) => {
    let result = null;
    const input = h("input", { class: "input", type: "password", autocomplete: "current-password", autofocus: true, "aria-label": "Master password" });
    const error = h("p", { class: "form-error", role: "alert" });
    const btn = h("button", { class: "btn btn-primary", type: "submit" }, confirm);
    const form = h("form", { class: "stack", onSubmit: async (e) => {
      e.preventDefault();
      busy(btn, true);
      error.textContent = "";
      try {
        result = await verify(input.value);
        s.close();
      } catch (err) {
        error.textContent = err.message || "Master password is incorrect.";
        input.select();
      } finally { busy(btn, false); }
    } },
      message && h("p", { class: "dialog-message", text: message }),
      h("div", { class: "field" }, h("label", { text: "Master password" }), input),
      error,
      h("div", { class: "sheet-footer inline" },
        h("button", { class: "btn btn-secondary", type: "button", onClick: () => s.close() }, "Cancel"), btn));
    const s = sheet({ title, content: form, onClose: () => resolve(result) });
  });
}

export function busy(button, on, label) {
  if (!button) return;
  if (on) {
    button.dataset.label = button.textContent;
    button.disabled = true;
    clear(button, h("span", { class: "spinner" }), label ? h("span", { text: label }) : null);
  } else {
    button.disabled = false;
    if (button.dataset.label !== undefined) button.textContent = button.dataset.label;
  }
}

// ---------------------------------------------------------------- formatting

const TILE_COLORS = ["t-blue", "t-green", "t-pink", "t-purple", "t-orange", "t-teal", "t-indigo", "t-red"];

export function monogram(name, size = "") {
  const label = (name || "?").trim();
  let hash = 0;
  for (const ch of label) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  const letter = [...label][0]?.toUpperCase() || "?";
  return h("span", { class: `tile ${TILE_COLORS[hash % TILE_COLORS.length]} ${size}`, "aria-hidden": "true", text: letter });
}

export function relativeTime(seconds) {
  const diff = Date.now() / 1000 - seconds;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} hr ago`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} days ago`;
  return new Date(seconds * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function download(filename, content, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = h("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
