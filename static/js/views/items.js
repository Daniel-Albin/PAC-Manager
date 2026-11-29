// Vault items: list, detail and editor.
import { h, icon, clear, toast, copyText, sheet, confirmDialog, busy, monogram, relativeTime } from "../ui.js";
import * as vault from "../vault.js";
import { estimateStrength, generatePassword } from "../generator.js";
import { parseTotp, totpCode } from "../totp.js";
import { go } from "../router.js";
import { strengthMeter } from "./auth.js";

const squash = (v) => String(v).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export const TYPES = {
  login: {
    label: "Login", plural: "Logins", icon: "key",
    fields: [
      { key: "username", label: "Username or email", autocomplete: "off" },
      { key: "password", label: "Password", secret: true, generate: true },
      { key: "url", label: "Website", placeholder: "example.com", link: true },
      { key: "totp", label: "Authenticator key", secret: true, totp: true, optional: true,
        hint: "Optional. Paste the setup key a website gives you when you turn on two-step verification, and PAC will show the codes." },
    ],
  },
  card: {
    label: "Payment Card", plural: "Cards", icon: "card",
    fields: [
      { key: "cardholder", label: "Name on card", autocomplete: "off" },
      { key: "number", label: "Card number", secret: true, inputmode: "numeric", mono: true, format: "card" },
      { key: "expiry", label: "Expires", placeholder: "MM/YY", inputmode: "numeric" },
      { key: "cvv", label: "Security code", secret: true, inputmode: "numeric", mono: true },
      { key: "pin", label: "PIN", secret: true, inputmode: "numeric", mono: true, optional: true },
    ],
  },
  wifi: {
    label: "Wi‑Fi", plural: "Wi‑Fi", icon: "wifi",
    fields: [
      { key: "network", label: "Network name", placeholder: "The name you pick from the Wi‑Fi list" },
      { key: "password", label: "Wi‑Fi password", secret: true },
    ],
  },
  note: { label: "Note", plural: "Notes", icon: "note", fields: [] },
  identity: {
    label: "Identity", plural: "Identities", icon: "person",
    fields: [
      { key: "fullName", label: "Full name" },
      { key: "birthday", label: "Date of birth", placeholder: "MM/DD/YYYY" },
      { key: "email", label: "Email", inputmode: "email" },
      { key: "phone", label: "Phone", inputmode: "tel" },
      { key: "address", label: "Address", multiline: true },
      { key: "idNumber", label: "Driver's license or passport no.", secret: true, mono: true },
      { key: "ssn", label: "Social Security number", secret: true, mono: true, optional: true },
    ],
  },
};

export function filterTitle(filter) {
  return {
    all: "All Items", favorites: "Favorites", login: "Logins", card: "Cards", wifi: "Wi‑Fi", note: "Notes",
    identity: "Identities", personal: "Personal", family: vault.state.family?.name || "Family",
    trash: "Recently Deleted",
  }[filter] || "All Items";
}

export function matchesFilter(item, filter) {
  if (filter === "trash") return !!item.deletedAt;
  if (item.deletedAt) return false;
  switch (filter) {
    case "favorites": return !!item.favorite;
    case "personal": return !item.familyId;
    case "family": return !!item.familyId;
    case "login": case "card": case "wifi": case "note": case "identity": return item.type === filter;
    default: return true;
  }
}

export function hostname(url) {
  if (!url) return "";
  try { return new URL(url.includes("://") ? url : `https://${url}`).hostname.replace(/^www\./, ""); }
  catch { return url; }
}

function subtitle(item) {
  switch (item.type) {
    case "login": return item.username || hostname(item.url) || "Login";
    case "card": return item.number ? `•••• ${item.number.replace(/\D/g, "").slice(-4)}` : item.cardholder || "Card";
    case "wifi": return item.network ? `Network: ${item.network}` : "Wi‑Fi";
    case "note": return (item.notes || "").split("\n")[0].slice(0, 80) || "Note";
    case "identity": return item.fullName || "Identity";
    default: return "";
  }
}

const byName = (a, b) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" });

// ---------------------------------------------------------------- items view

const ui = { query: "" };

export function itemsView(filter = "all", selectedId = null) {
  const titleEl = h("h1", { class: "pane-title", text: filterTitle(filter) });
  const search = h("input", {
    class: "search-input", type: "search", placeholder: "Search", "aria-label": "Search your passwords",
    value: ui.query, autocomplete: "off", spellcheck: false,
  });
  const listEl = h("div", { class: "item-list", role: "list" });
  const detailEl = h("section", { class: "detail-pane", "aria-label": "Item details" });
  const isTrash = filter === "trash";

  const header = h("div", { class: "pane-header" },
    h("button", { class: "btn btn-plain mobile-only menu-btn", onClick: () => document.body.classList.toggle("drawer-open") }, icon("menu"), h("span", {}, "Menu")),
    titleEl,
    isTrash ? null : h("button", { class: "btn btn-primary btn-new", onClick: () => openEditor(null, defaultsFor(filter)) }, icon("plus"), h("span", {}, "New")));

  const chips = h("div", { class: "chips mobile-only", role: "tablist", "aria-label": "Categories" },
    ["all", "favorites", "login", "wifi", "card", "note", "identity", ...(vault.state.family ? ["family"] : []), "trash"].map((f) =>
      h("a", { class: `chip ${f === filter ? "active" : ""}`, href: `#/items/${f}`, role: "tab", "aria-selected": String(f === filter) },
        f === "all" ? "All" : f === "trash" ? "Deleted" : filterTitle(f))));

  const listPane = h("section", { class: "list-pane", "aria-label": filterTitle(filter) },
    header,
    h("div", { class: "search" }, icon("search"), search),
    chips,
    isTrash ? h("p", { class: "trash-note" }, "Items here are deleted forever after 30 days.") : null,
    listEl);

  const root = h("div", { class: `items-view ${selectedId ? "has-selection" : ""}` }, listPane, detailEl);

  function visibleItems() {
    // "wifi" should find "Wi‑Fi": compare letters and numbers only, ignoring case and punctuation.
    const q = squash(ui.query);
    const famName = vault.state.family?.name;
    return vault.state.items
      .filter((i) => matchesFilter(i, filter))
      .filter((i) => !q || [i.name, i.username, i.url, i.notes, i.cardholder, i.fullName, i.email, i.network, TYPES[i.type]?.label, i.familyId ? famName : null]
        .some((v) => v && squash(v).includes(q)))
      .sort(byName);
  }

  function renderList() {
    const items = visibleItems();
    if (!items.length) {
      clear(listEl, emptyState(filter, !!ui.query.trim()));
      return;
    }
    clear(listEl, items.map((item) => h("a", {
      class: `item-row ${item.id === selectedId ? "selected" : ""}`, href: `#/items/${filter}/${item.id}`, role: "listitem",
      "aria-current": item.id === selectedId ? "true" : null,
    },
      monogram(item.name),
      h("span", { class: "item-text" },
        h("span", { class: "item-name", text: item.name || "Untitled" }),
        h("span", { class: "item-sub", text: subtitle(item) })),
      h("span", { class: "item-badges" },
        item.favorite ? icon("star", "badge-star") : null,
        item.familyId && filter !== "family" ? icon("people", "badge-family") : null))));
  }

  function renderDetail() {
    const item = selectedId && vault.state.items.find((i) => i.id === selectedId);
    if (!item) {
      clear(detailEl, h("div", { class: "detail-empty" },
        h("img", { src: "/static/img/logo.svg", alt: "", class: "detail-empty-logo" }),
        h("p", {}, vault.state.items.length ? "Select an item to see its details." : "Your vault is ready.")));
      return;
    }
    clear(detailEl, itemDetail(item, filter));
  }

  search.addEventListener("input", () => { ui.query = search.value; renderList(); });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") listEl.querySelector(".item-row")?.click();
    if (e.key === "Escape") { search.value = ui.query = ""; renderList(); }
  });

  renderList();
  renderDetail();
  root.refresh = () => { titleEl.textContent = filterTitle(filter); renderList(); renderDetail(); };
  root.focusSearch = () => search.focus();
  if (selectedId) requestAnimationFrame(() => listEl.querySelector(".selected")?.scrollIntoView({ block: "nearest" }));
  return root;
}

function defaultsFor(filter) {
  const d = {};
  if (["login", "card", "wifi", "note", "identity"].includes(filter)) d.type = filter;
  if (filter === "family") d.familyId = vault.state.family?.id;
  if (filter === "favorites") d.favorite = true;
  return d;
}

function emptyState(filter, searching) {
  if (searching) {
    return h("div", { class: "empty" }, icon("search", "empty-icon"), h("h2", {}, "No results"), h("p", {}, "Try a different word, like the website name."));
  }
  if (filter === "trash") {
    return h("div", { class: "empty" }, icon("trash", "empty-icon"), h("h2", {}, "Nothing here"), h("p", {}, "Deleted items stay here for 30 days, so you can bring them back."));
  }
  if (filter === "favorites") {
    return h("div", { class: "empty" }, icon("star", "empty-icon"), h("h2", {}, "No favorites yet"), h("p", {}, "Tap the star on any item to keep it here for quick access."));
  }
  if (filter === "family" && !vault.state.family) {
    return h("div", { class: "empty" }, icon("people", "empty-icon"), h("h2", {}, "Share with your family"),
      h("p", {}, "Create a Family Vault to share passwords like the Wi‑Fi or streaming services."),
      h("a", { class: "btn btn-primary", href: "#/family" }, "Set Up Family"));
  }
  return h("div", { class: "empty" }, icon("lock", "empty-icon"),
    h("h2", {}, filter === "all" ? "Add your first password" : `No ${filterTitle(filter).toLowerCase()} yet`),
    h("p", {}, "Everything you save is encrypted on this device before it's stored."),
    h("button", { class: "btn btn-primary", onClick: () => openEditor(null, defaultsFor(filter)) }, icon("plus"), "Add Item"),
    filter === "all" ? h("a", { class: "btn btn-plain", href: "#/settings/import" }, "Import from another app") : null);
}

// ---------------------------------------------------------------- detail

function itemDetail(item, filter) {
  const type = TYPES[item.type] || TYPES.login;
  const trashed = !!item.deletedAt;

  const favBtn = h("button", {
    class: `btn btn-icon fav-btn ${item.favorite ? "on" : ""}`, "aria-pressed": String(!!item.favorite),
    "aria-label": item.favorite ? "Remove from favorites" : "Add to favorites",
    onClick: async () => {
      try { await vault.saveItem({ ...item, favorite: !item.favorite }); }
      catch (e) { toast(e.message, "error"); }
    },
  }, icon("star"));

  const rows = [];
  for (const f of type.fields) {
    const value = item[f.key];
    if (!value) continue;
    if (f.totp) rows.push(totpRow(value));
    else rows.push(fieldRow(f, value, item));
  }

  const back = h("a", { class: "btn btn-plain back-btn mobile-only", href: `#/items/${filter}` }, icon("chevronLeft"), filterTitle(filter));

  return h("article", { class: "detail" },
    h("div", { class: "detail-toolbar" }, back, h("span", { class: "spacer" }),
      trashed ? null : favBtn,
      trashed ? null : h("button", { class: "btn btn-secondary", onClick: () => openEditor(item) }, icon("edit"), "Edit")),
    h("header", { class: "detail-header" },
      monogram(item.name, "tile-xl"),
      h("h2", { class: "detail-title", text: item.name || "Untitled" }),
      h("p", { class: "detail-meta" }, icon(type.icon), type.label, " · ",
        item.familyId ? [icon("people"), vault.state.family?.name || "Family"] : [icon("lock"), "Personal"])),
    rows.length ? h("div", { class: "group" }, rows) : null,
    item.notes ? h("div", { class: "group" },
      h("div", { class: "row row-notes" },
        h("span", { class: "row-label" }, item.type === "note" ? "Note" : "Notes"),
        h("p", { class: "notes-text", text: item.notes }),
        h("div", { class: "row-actions" }, h("button", { class: "btn btn-plain", onClick: () => copyText(item.notes, "Note copied") }, "Copy")))) : null,
    h("p", { class: "detail-dates" },
      `Last edited ${relativeTime(item.updatedAt)} · Created ${relativeTime(item.createdAt)}`),
    trashed
      ? h("div", { class: "detail-actions" },
          h("button", { class: "btn btn-primary", onClick: async () => {
            await vault.restoreItem(item.id);
            toast(`"${item.name}" restored`);
          } }, icon("restore"), "Restore"),
          h("button", { class: "btn btn-danger", onClick: async () => {
            if (await confirmDialog({ title: "Delete forever?", message: `"${item.name}" will be permanently deleted. This can't be undone.`, confirm: "Delete Forever", danger: true })) {
              await vault.deleteItem(item.id);
              go(`/items/trash`);
            }
          } }, "Delete Forever"))
      : h("div", { class: "detail-actions" },
          h("button", { class: "btn btn-danger", onClick: async () => {
            await vault.trashItem(item.id);
            toast(`Moved to Recently Deleted`);
            go(`/items/${filter}`);
          } }, icon("trash"), "Delete")));
}

function fieldRow(f, value, item) {
  let revealed = false;
  const display = (v) => {
    if (f.format === "card") return v.replace(/\D/g, "").replace(/(.{4})/g, "$1 ").trim();
    return v;
  };
  const valueEl = h("span", { class: `row-value ${f.mono || f.secret ? "mono" : ""}` });
  const paint = () => {
    if (f.secret && !revealed) {
      valueEl.textContent = "•".repeat(Math.min(14, Math.max(8, value.length)));
      valueEl.classList.add("masked");
    } else {
      valueEl.classList.remove("masked");
      if (f.key === "password") clear(valueEl, colorize(value));
      else valueEl.textContent = display(value);
    }
  };
  paint();
  const actions = [];
  if (f.secret) {
    const eye = h("button", { class: "btn btn-icon", "aria-label": `Show ${f.label.toLowerCase()}`, onClick: () => {
      revealed = !revealed;
      eye.replaceChildren(icon(revealed ? "eyeOff" : "eye"));
      eye.setAttribute("aria-label", `${revealed ? "Hide" : "Show"} ${f.label.toLowerCase()}`);
      paint();
    } }, icon("eye"));
    actions.push(eye);
  }
  if (f.link) {
    const href = value.includes("://") ? value : `https://${value}`;
    if (/^https?:\/\//i.test(href)) actions.push(h("a", { class: "btn btn-icon", href, target: "_blank", rel: "noopener noreferrer", "aria-label": "Open website" }, "Open"));
  }
  actions.push(h("button", { class: "btn btn-plain copy-btn", onClick: () => copyText(f.format === "card" ? value.replace(/\s/g, "") : value, `${f.label} copied`) }, "Copy"));

  let extra = null;
  if (f.key === "password") {
    const s = estimateStrength(value);
    extra = h("span", { class: `pill pill-${s.score}` }, s.label);
  }
  return h("div", { class: "row" },
    h("span", { class: "row-label" }, f.label, extra),
    valueEl,
    h("div", { class: "row-actions" }, actions));
}

export function colorize(pw) {
  return [...pw].map((ch) => h("span", { class: /\d/.test(ch) ? "c-digit" : /[^A-Za-z0-9]/.test(ch) ? "c-symbol" : null, text: ch }));
}

function totpRow(secret) {
  const config = parseTotp(secret);
  const codeEl = h("span", { class: "row-value mono totp-code" });
  const ring = h("span", { class: "totp-ring" });
  const row = h("div", { class: "row" },
    h("span", { class: "row-label" }, "One-time code"),
    h("div", { class: "totp" }, codeEl, ring),
    h("div", { class: "row-actions" }, h("button", { class: "btn btn-plain", onClick: async () => {
      if (config) copyText((await totpCode(config)).code, "Code copied");
    } }, "Copy")));
  if (!config) {
    codeEl.textContent = "Invalid key";
    return row;
  }
  const tick = async () => {
    if (!row.isConnected && row.dataset.started) { clearInterval(timer); return; }
    row.dataset.started = "1";
    const { code, remaining, period } = await totpCode(config);
    codeEl.textContent = `${code.slice(0, 3)} ${code.slice(3)}`;
    ring.style.setProperty("--p", String(remaining / period));
    ring.textContent = String(remaining);
    ring.classList.toggle("ending", remaining <= 5);
  };
  const timer = setInterval(tick, 1000);
  tick();
  return row;
}

// ---------------------------------------------------------------- editor

export function openEditor(existing, defaults = {}) {
  if (!existing && !defaults.type) return typePicker(defaults);
  const item = existing ? { ...existing } : { type: defaults.type, name: "", favorite: !!defaults.favorite, familyId: defaults.familyId || null };
  const type = TYPES[item.type];
  const inputs = {};
  let dirty = false;
  const err = h("p", { class: "form-error", role: "alert" });

  const name = h("input", { class: "input", required: true, maxlength: 200, value: item.name || "", autofocus: true,
    placeholder: item.type === "login" ? "e.g. Bank, Email, Netflix" : item.type === "card" ? "e.g. Visa, Costco Card" : item.type === "identity" ? "e.g. Mom's Passport" : item.type === "wifi" ? "e.g. Home Wi‑Fi" : "e.g. Alarm Code, Gate Code" });

  const fieldEls = type.fields.map((f) => {
    const attrs = { class: `input ${f.mono ? "mono" : ""}`, value: item[f.key] || "", placeholder: f.placeholder || "",
      autocomplete: "off", spellcheck: false, inputmode: f.inputmode || null };
    let control;
    if (f.multiline) {
      control = h("textarea", { ...attrs, class: "textarea", rows: 3 });
    } else if (f.secret) {
      const input = h("input", { ...attrs, type: f.key === "password" && !item.id ? "text" : "password" });
      control = input;
      const toggle = h("button", { type: "button", class: "btn btn-icon", "aria-label": `Show ${f.label.toLowerCase()}`, onClick: () => {
        input.type = input.type === "password" ? "text" : "password";
        toggle.replaceChildren(icon(input.type === "password" ? "eye" : "eyeOff"));
      } }, icon(input.type === "password" ? "eye" : "eyeOff"));
      inputs[f.key] = input;
      const wrap = h("div", { class: "input-wrap" }, input, toggle);
      if (f.generate) {
        const meter = strengthMeter();
        const hint = h("p", { class: "field-hint", text: item.id
          ? "Changed it on the website? Type the new password here."
          : "Type the password you already use. Making a new account? Tap “Make one” for a strong password." });
        input.addEventListener("input", () => meter.update(input.value));
        meter.update(input.value);
        const gen = h("button", { type: "button", class: "btn btn-secondary", onClick: () => {
          input.value = generatePassword({ length: 20 });
          input.type = "text";
          meter.update(input.value);
          dirty = true;
        } }, icon("wand"), "Make one");
        return h("div", { class: "field" }, h("label", { text: f.label }),
          h("div", { class: "input-row" }, wrap, gen), hint, meter);
      }
      const field = h("div", { class: "field" }, h("label", { text: f.label + (f.optional ? " (optional)" : "") }), wrap,
        f.hint ? h("p", { class: "field-hint", text: f.hint }) : null);
      // Rarely-needed fields stay tucked away unless they already hold something.
      return f.totp && !item[f.key] ? h("details", { class: "more-options" }, h("summary", {}, "More options"), field) : field;
    } else {
      control = h("input", attrs);
    }
    inputs[f.key] = control;
    return h("div", { class: "field" }, h("label", { text: f.label + (f.optional ? " (optional)" : "") }), control,
      f.hint ? h("p", { class: "field-hint", text: f.hint }) : null);
  });

  const notes = h("textarea", { class: "textarea", rows: item.type === "note" ? 8 : 3, value: item.notes || "",
    placeholder: item.type === "note" ? "Write anything you want to keep private." : "Anything else to remember" });

  let familyId = item.familyId || null;
  const family = vault.state.family;
  const vaultPicker = family ? h("div", { class: "field" },
    h("span", { class: "field-label" }, "Save in"),
    (() => {
      const seg = h("div", { class: "segmented", role: "group", "aria-label": "Vault" });
      const opts = [[null, "Only me"], [family.id, family.name]];
      const paint = () => seg.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", String(opts[i][0] === familyId)));
      opts.forEach(([id, label]) => seg.append(h("button", { type: "button", onClick: () => { familyId = id; dirty = true; paint(); } }, label)));
      paint();
      return seg;
    })(),
    h("p", { class: "field-hint", text: "Anything saved for the family can be seen by everyone in your family." })) : null;

  const favorite = h("input", { type: "checkbox", checked: !!item.favorite, "aria-label": "Favorite" });
  const save = h("button", { class: "btn btn-primary", type: "submit" }, existing ? "Save" : "Add Item");

  const form = h("form", { class: "stack editor", onSubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    if (!name.value.trim()) { err.textContent = "Please give this item a name."; name.focus(); return; }
    const next = { ...item, name: name.value.trim(), notes: notes.value, favorite: favorite.checked, familyId };
    for (const f of type.fields) next[f.key] = inputs[f.key].value.trim();
    if (next.totp && !parseTotp(next.totp)) {
      err.textContent = "That authenticator key doesn't look right. It's usually 16 or 32 letters and numbers.";
      return;
    }
    if (item.type === "login" && next.password !== (existing?.password || "")) next.passwordUpdatedAt = Math.floor(Date.now() / 1000);
    busy(save, true, "Saving…");
    try {
      const saved = await vault.saveItem(next);
      s.close();
      toast(existing ? "Saved" : `"${saved.name}" added`);
      const hash = location.hash.split("/");
      const filter = hash[1] === "items" && hash[2] ? hash[2] : "all";
      go(`/items/${matchesFilter(saved, filter) ? filter : "all"}/${saved.id}`);
    } catch (ex) {
      err.textContent = ex.message;
      busy(save, false);
    }
  } },
    h("div", { class: "field" }, h("label", { text: "Name" }), name),
    fieldEls,
    h("div", { class: "field" }, h("label", { text: item.type === "note" ? "Note" : "Notes" }), notes),
    vaultPicker,
    h("label", { class: "switch-row" }, h("span", {}, icon("star"), "Favorite"), h("span", { class: "switch" }, favorite, h("span"))),
    err,
    h("div", { class: "sheet-footer inline" },
      h("button", { class: "btn btn-secondary", type: "button", onClick: () => s.requestClose() }, "Cancel"), save));
  form.addEventListener("input", () => { dirty = true; });
  form.addEventListener("change", () => { dirty = true; });

  const s = sheet({ title: existing ? `Edit ${type.label}` : `New ${type.label}`, content: form, isDirty: () => dirty });
}

function typePicker(defaults) {
  const s = sheet({
    title: "What would you like to add?",
    content: h("div", { class: "type-grid" }, Object.entries(TYPES).map(([key, t]) =>
      h("button", { class: `type-option type-${key}`, onClick: () => { s.close(); setTimeout(() => openEditor(null, { ...defaults, type: key }), 200); } },
        h("span", { class: "type-icon" }, icon(t.icon)),
        h("span", { class: "type-label" }, t.label),
        h("span", { class: "type-desc" }, {
          login: "A website or app password",
          card: "Credit, debit or store card",
          wifi: "Network name and password",
          note: "Alarm codes, anything else",
          identity: "License, passport, SSN",
        }[key])))),
  });
}
