// Import from other password managers' CSV exports and export PAC data.

export function parseCSV(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== "")) rows.push(row);
  return rows;
}

const ALIASES = {
  name: ["name", "title", "account", "site name", "item name"],
  url: ["url", "website", "login_uri", "login uri", "web site", "address", "urls"],
  username: ["username", "login_username", "user name", "login", "email", "user", "login name"],
  password: ["password", "login_password", "pass"],
  notes: ["notes", "note", "extra", "comments", "comment"],
  totp: ["totp", "login_totp", "otpauth", "one-time password", "otp"],
  favorite: ["favorite", "fav", "favourite"],
};

function hostname(url) {
  try { return new URL(url.includes("://") ? url : `https://${url}`).hostname.replace(/^www\./, ""); }
  catch { return url; }
}

// Returns a list of item objects ready to be encrypted.
export function itemsFromCSV(text) {
  const [header, ...rows] = parseCSV(text);
  if (!header) throw new Error("That file looks empty.");
  const cols = header.map((h) => h.trim().toLowerCase());
  const index = {};
  for (const [key, names] of Object.entries(ALIASES)) {
    const i = cols.findIndex((c) => names.includes(c));
    if (i >= 0) index[key] = i;
  }
  if (index.password === undefined && index.notes === undefined) {
    throw new Error("We couldn't find a password column. Export a CSV from your old password manager or browser and try again.");
  }
  const typeCol = cols.indexOf("type");
  return rows.map((r) => {
    const get = (k) => (index[k] !== undefined ? (r[index[k]] || "").trim() : "");
    const url = get("url"), username = get("username"), password = get("password");
    const isNote = typeCol >= 0 && /note/i.test(r[typeCol] || "") && !password;
    return {
      type: isNote ? "note" : "login",
      name: get("name") || hostname(url) || username || "Imported item",
      username, password, url,
      totp: get("totp"),
      notes: get("notes"),
      favorite: ["1", "true", "yes"].includes(get("favorite").toLowerCase()),
      passwordUpdatedAt: Math.floor(Date.now() / 1000),
    };
  }).filter((i) => i.password || i.notes || i.username);
}

const csvCell = (v) => {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function itemsToCSV(items) {
  const cols = ["type", "name", "url", "username", "password", "totp", "notes", "favorite",
    "cardholder", "number", "expiry", "cvv", "fullName", "email", "phone", "address", "birthday", "idNumber"];
  return [cols.join(","), ...items.map((i) => cols.map((c) => csvCell(i[c])).join(","))].join("\n");
}
