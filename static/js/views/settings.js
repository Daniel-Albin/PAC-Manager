// Settings and Family management.
import { h, icon, clear, toast, sheet, confirmDialog, passwordPrompt, busy, monogram, download } from "../ui.js";
import * as vault from "../vault.js";
import { api } from "../api.js";
import { getPref, setPref } from "../prefs.js";
import { estimateStrength } from "../generator.js";
import { itemsFromCSV, itemsToCSV } from "../importers.js";
import { recoveryKitCard, strengthMeter } from "./auth.js";
import { go } from "../router.js";

const LOCK_OPTIONS = [[1, "1 minute"], [5, "5 minutes"], [10, "10 minutes"], [30, "30 minutes"], [60, "1 hour"], [240, "4 hours"]];

const masterPrompt = (title, message, confirm) =>
  passwordPrompt({ title, message, confirm, verify: (pw) => vault.confirmMaster(pw) });

function pageHeader(title) {
  return h("header", { class: "page-header" },
    h("button", { class: "btn btn-icon mobile-only menu-btn", "aria-label": "Show categories", onClick: () => document.body.classList.toggle("drawer-open") }, icon("menu")),
    h("h1", { class: "page-title" }, title));
}

function navRow(iconName, label, value, onClick, cls = "") {
  return h("button", { class: `row row-button ${cls}`, onClick },
    h("span", { class: `row-icon ${cls}` }, icon(iconName)),
    h("span", { class: "row-main", text: label }),
    value != null ? h("span", { class: "row-detail", text: value }) : null,
    h("span", { class: "chevron" }, icon("chevronRight")));
}

function section(title, ...rows) {
  return h("section", { class: "settings-section" },
    title ? h("h2", { class: "section-heading", text: title }) : null,
    h("div", { class: "group" }, rows));
}

// ---------------------------------------------------------------- settings

export function settingsView(sub) {
  const root = h("div", { class: "page page-narrow" });
  const render = () => {
    const p = vault.state.profile;
    const fam = vault.state.family;

    const themeSeg = h("div", { class: "segmented", role: "group", "aria-label": "Appearance" },
      [["auto", "Automatic"], ["light", "Light"], ["dark", "Dark"]].map(([k, label]) =>
        h("button", { type: "button", "aria-pressed": String(getPref("theme") === k), onClick: () => { setPref("theme", k); render(); } }, label)));

    const textSeg = h("div", { class: "segmented", role: "group", "aria-label": "Text size" });
    const paintText = () => textSeg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.size === (getPref("text") || "normal"))));
    [["normal", "Normal"], ["large", "Large"], ["xlarge", "Largest"]].forEach(([k, label]) =>
      textSeg.append(h("button", { type: "button", "data-size": k, onClick: () => { setPref("text", k); paintText(); } }, label)));
    paintText();

    const lockSelect = h("select", { class: "select select-inline", "aria-label": "Auto-lock" },
      LOCK_OPTIONS.map(([m, label]) => h("option", { value: String(m), selected: getPref("lockMinutes") === m }, label)));
    lockSelect.addEventListener("change", () => { setPref("lockMinutes", +lockSelect.value); toast("Auto-lock updated"); });

    clear(root,
      pageHeader("Settings"),
      h("div", { class: "profile-card" },
        monogram(p.name, "tile-xl"),
        h("div", {}, h("h2", { text: p.name }), h("p", { class: "muted", text: p.email })),
        h("button", { class: "btn btn-secondary", onClick: () => editName(render) }, "Edit Name")),

      section("Appearance",
        h("div", { class: "row" }, h("span", { class: "row-icon" }, icon("sparkle")), h("span", { class: "row-main" }, "Theme"), themeSeg),
        h("div", { class: "row" }, h("span", { class: "row-icon" }, icon("textSize")),
          h("span", { class: "row-main" }, "Text Size", h("small", { class: "row-sub" }, "Makes everything easier to read")), textSeg)),

      section("Security",
        h("div", { class: "row" }, h("span", { class: "row-icon" }, icon("clock")),
          h("span", { class: "row-main" }, "Auto-lock", h("small", { class: "row-sub" }, "Lock after this long without activity")), lockSelect),
        navRow("phone", "Two-step verification", p.twoFactorEnabled ? "On" : "Off", () => twoFactorSheet(render)),
        navRow("key", "Change master password", null, changePasswordSheet),
        navRow("printer", "New Recovery Kit", null, newRecoveryKitSheet),
        navRow("logout", "Sign out of other devices", null, signOutOthers)),

      section("Family",
        navRow("people", fam ? fam.name : "Set up Family Sharing", fam ? `${fam.members.length} member${fam.members.length === 1 ? "" : "s"}` : null, () => go("/family"))),

      section("Your data",
        navRow("upload", "Import passwords", null, importSheet),
        navRow("download", "Export passwords", null, exportVault)),

      section(null,
        navRow("lock", "Lock now", null, () => vault.lock()),
        navRow("logout", "Sign out", null, async () => { await vault.logout(); go("/signin"); })),

      section(null, navRow("trash", "Delete account", null, deleteAccount, "danger")),

      h("p", { class: "about" }, h("img", { src: "/static/img/logo.svg", alt: "" }),
        "PAC · Zero-knowledge encryption: AES‑256‑GCM, PBKDF2‑SHA256 (600,000 rounds), RSA‑OAEP for family sharing."));
  };
  render();
  root.refresh = render;
  if (sub === "import") setTimeout(importSheet, 100);
  return root;
}

function editName(done) {
  const input = h("input", { class: "input", value: vault.state.profile.name, maxlength: 80, autofocus: true });
  const save = h("button", { class: "btn btn-primary", type: "submit" }, "Save");
  const s = sheet({ title: "Your name", content: h("form", { class: "stack", onSubmit: async (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    busy(save, true);
    try { await vault.updateName(input.value.trim()); s.close(); done(); toast("Name updated"); }
    catch (ex) { toast(ex.message, "error"); busy(save, false); }
  } }, h("div", { class: "field" }, h("label", { text: "Name" }), input),
    h("div", { class: "sheet-footer inline" }, h("button", { class: "btn btn-secondary", type: "button", onClick: () => s.close() }, "Cancel"), save)) });
}

async function twoFactorSheet(done) {
  const p = vault.state.profile;
  if (p.twoFactorEnabled) {
    const authHash = await masterPrompt("Turn off two-step verification?", "You'll only need your master password to sign in.", "Turn Off");
    if (!authHash) return;
    await api.post("/2fa/disable", { authHash });
    p.twoFactorEnabled = false;
    toast("Two-step verification is off");
    done();
    return;
  }
  const authHash = await masterPrompt("Set up two-step verification", "First, confirm it's you.", "Continue");
  if (!authHash) return;
  const setup = await api.post("/2fa/setup", { authHash });
  const code = h("input", { class: "input code-input", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 7, placeholder: "000 000", "aria-label": "6-digit code" });
  const err = h("p", { class: "form-error", role: "alert" });
  const enable = h("button", { class: "btn btn-primary", type: "submit" }, "Turn On");
  const s = sheet({ title: "Two-step verification", content: h("form", { class: "stack", onSubmit: async (e) => {
    e.preventDefault();
    busy(enable, true);
    try {
      await api.post("/2fa/enable", { code: code.value });
      p.twoFactorEnabled = true;
      s.close();
      toast("Two-step verification is on");
      done();
    } catch (ex) { err.textContent = ex.message; busy(enable, false); }
  } },
    h("ol", { class: "how-to" },
      h("li", {}, "Install an authenticator app on your phone, like Google Authenticator, Microsoft Authenticator or the Passwords app on iPhone."),
      h("li", {}, "In the app, add an account and scan this code with your phone's camera.")),
    h("img", { class: "qr", src: setup.qr, alt: "QR code for your authenticator app" }),
    h("details", { class: "manual-key" }, h("summary", {}, "Can't scan? Enter this key instead"),
      h("code", { text: setup.secret.match(/.{1,4}/g).join(" ") })),
    h("div", { class: "field" }, h("label", { text: "3. Enter the 6-digit code from the app" }), code),
    err,
    h("div", { class: "sheet-footer inline" }, h("button", { class: "btn btn-secondary", type: "button", onClick: () => s.close() }, "Cancel"), enable)) });
}

async function changePasswordSheet() {
  const authHash = await masterPrompt("Change master password", "Enter your current master password.", "Continue");
  if (!authHash) return;
  const pw = h("input", { class: "input", type: "password", autocomplete: "new-password", autofocus: true });
  const confirm = h("input", { class: "input", type: "password", autocomplete: "new-password" });
  const meter = strengthMeter();
  pw.addEventListener("input", () => meter.update(pw.value));
  const err = h("p", { class: "form-error", role: "alert" });
  const save = h("button", { class: "btn btn-primary", type: "submit" }, "Change Password");
  const s = sheet({ title: "New master password", content: h("form", { class: "stack", onSubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    if (pw.value.length < 10 || estimateStrength(pw.value).score < 2) { err.textContent = "Please choose a longer or less predictable password."; return; }
    if (pw.value !== confirm.value) { err.textContent = "Those two passwords don't match."; return; }
    busy(save, true, "Updating…");
    try {
      await vault.changeMasterPassword(authHash, pw.value);
      s.close();
      toast("Master password changed. Other devices were signed out.");
    } catch (ex) { err.textContent = ex.message; busy(save, false); }
  } },
    h("p", { class: "dialog-message" }, "Your Recovery Kit will keep working. Other devices will be signed out."),
    h("div", { class: "field" }, h("label", { text: "New master password" }), pw, meter),
    h("div", { class: "field" }, h("label", { text: "Confirm new master password" }), confirm),
    err,
    h("div", { class: "sheet-footer inline" }, h("button", { class: "btn btn-secondary", type: "button", onClick: () => s.close() }, "Cancel"), save)) });
}

async function newRecoveryKitSheet() {
  const authHash = await masterPrompt("New Recovery Kit", "Your old Recovery Kit will stop working. Confirm your master password to continue.", "Create New Kit");
  if (!authHash) return;
  const key = await vault.newRecoveryKit(authHash);
  const s = sheet({ title: "Your new Recovery Kit", dismissable: false, content: h("div", { class: "stack" },
    h("p", { class: "dialog-message" }, "Print or save this, then throw away your old kit."),
    recoveryKitCard(key, vault.state.profile.email),
    h("button", { class: "btn btn-primary btn-block", onClick: () => s.close() }, "Done")) });
}

async function signOutOthers() {
  if (!(await confirmDialog({ title: "Sign out of other devices?", message: "You'll stay signed in here. Everywhere else will need your master password again.", confirm: "Sign Out Others" }))) return;
  await api.post("/account/signout-everywhere");
  toast("Other devices signed out");
}

function importSheet() {
  const file = h("input", { type: "file", accept: ".csv,text/csv", class: "file-input", id: "import-file" });
  const status = h("p", { class: "muted" });
  const err = h("p", { class: "form-error", role: "alert" });
  const fam = vault.state.family;
  let target = null;
  const btn = h("button", { class: "btn btn-primary", type: "submit", disabled: true }, "Import");
  let parsed = [];
  file.addEventListener("change", async () => {
    err.textContent = "";
    try {
      parsed = itemsFromCSV(await file.files[0].text());
      status.textContent = `Found ${parsed.length} item${parsed.length === 1 ? "" : "s"} ready to import.`;
      btn.disabled = !parsed.length;
    } catch (ex) { err.textContent = ex.message; btn.disabled = true; }
  });
  const s = sheet({ title: "Import passwords", content: h("form", { class: "stack", onSubmit: async (e) => {
    e.preventDefault();
    busy(btn, true, "Encrypting and importing…");
    try {
      const n = await vault.importItems(parsed, target);
      s.close();
      toast(`Imported ${n} item${n === 1 ? "" : "s"}`);
      go("/items/all");
    } catch (ex) { err.textContent = ex.message; busy(btn, false); }
  } },
    h("p", { class: "dialog-message" }, "Export a CSV file from your browser or old password manager, then choose it here. It works with Chrome, Safari, Firefox, 1Password, Bitwarden and LastPass."),
    h("label", { class: "file-drop", for: "import-file" }, icon("upload"), h("span", {}, "Choose a CSV file"), file),
    status,
    fam ? h("label", { class: "check" }, (() => {
      const c = h("input", { type: "checkbox" });
      c.addEventListener("change", () => { target = c.checked ? fam.id : null; });
      return c;
    })(), h("span", {}, `Import into the ${fam.name} vault instead of Personal`)) : null,
    h("div", { class: "callout warn" }, icon("warn"), h("p", {}, "After importing, delete the CSV file. It contains your passwords in plain text.")),
    err,
    h("div", { class: "sheet-footer inline" }, h("button", { class: "btn btn-secondary", type: "button", onClick: () => s.close() }, "Cancel"), btn)) });
}

async function exportVault() {
  const authHash = await masterPrompt("Export passwords",
    "The exported file is NOT encrypted. Anyone who opens it can read your passwords. Store it carefully and delete it when you're done.", "Export");
  if (!authHash) return;
  const items = vault.state.items.filter((i) => !i.deletedAt);
  download(`PAC Export ${new Date().toISOString().slice(0, 10)}.csv`, itemsToCSV(items), "text/csv");
  toast(`Exported ${items.length} items`);
}

async function deleteAccount() {
  const authHash = await masterPrompt("Delete your account?", "This permanently deletes your account and every item in your personal vault. This can't be undone.", "Delete Account");
  if (!authHash) return;
  if (!(await confirmDialog({ title: "Are you absolutely sure?", message: "Everything in your personal vault will be gone forever.", confirm: "Delete Everything", danger: true }))) return;
  try {
    await vault.deleteAccount(authHash);
    location.href = "/";
  } catch (ex) { toast(ex.message, "error"); }
}

// ---------------------------------------------------------------- family

export function familyView() {
  const root = h("div", { class: "page page-narrow" });
  const render = async () => {
    const fam = vault.state.family;
    const me = vault.state.profile;
    if (!fam) {
      const name = h("input", { class: "input", placeholder: `e.g. The ${me.name.split(" ").slice(-1)[0]} Family`, maxlength: 60, required: true });
      const create = h("button", { class: "btn btn-primary btn-lg", type: "submit" }, "Create Family");
      clear(root,
        pageHeader("Family"),
        h("div", { class: "family-intro" },
          h("div", { class: "family-hero-icon" }, icon("people")),
          h("h2", {}, "Share passwords with your family"),
          h("p", { class: "muted" }, "A Family Vault holds the logins everyone needs, like the Wi‑Fi, streaming services or the alarm code. Each person still has their own private vault that only they can see."),
          h("form", { class: "stack family-create", onSubmit: async (e) => {
            e.preventDefault();
            busy(create, true, "Creating…");
            try { await vault.createFamily(name.value.trim()); toast("Family created"); render(); }
            catch (ex) { toast(ex.message, "error"); busy(create, false); }
          } }, h("div", { class: "field" }, h("label", { text: "Family name" }), name), create)),
        h("section", { class: "settings-section" },
          h("h2", { class: "section-heading", text: "Joining someone else's family?" }),
          h("div", { class: "group" }, h("div", { class: "row" }, h("span", { class: "row-label" }, "Your sharing fingerprint"), h("code", { class: "fingerprint", text: await vault.myFingerprint() }))),
          h("p", { class: "section-foot" }, "Give the family organizer your email. They can compare this code with what they see when adding you.")));
      return;
    }
    const isOwner = fam.role === "owner";
    const fp = await vault.myFingerprint();
    const sharedCount = vault.state.items.filter((i) => i.familyId && !i.deletedAt).length;
    clear(root,
      pageHeader(fam.name),
      h("p", { class: "page-sub" }, `${sharedCount} shared item${sharedCount === 1 ? "" : "s"} · `, h("a", { href: "#/items/family" }, "Open Family Vault")),
      h("section", { class: "settings-section" },
        h("h2", { class: "section-heading", text: "Members" }),
        h("div", { class: "group" }, fam.members.map((m) =>
          h("div", { class: "row member-row" },
            monogram(m.name),
            h("span", { class: "row-main" }, m.name, m.id === me.id ? " (you)" : "", h("small", { class: "row-sub", text: m.email })),
            h("span", { class: "row-detail", text: m.role === "owner" ? "Organizer" : "Member" }),
            isOwner && m.role !== "owner" ? h("button", { class: "btn btn-danger btn-sm", onClick: () => removeMember(m, render) }, "Remove") : null)),
          isOwner ? h("button", { class: "row row-button add-row", onClick: () => addMemberSheet(render) },
            h("span", { class: "row-icon accent" }, icon("plus")), h("span", { class: "row-main" }, "Add family member")) : null)),
      h("section", { class: "settings-section" },
        h("h2", { class: "section-heading", text: "Your sharing fingerprint" }),
        h("div", { class: "group" }, h("div", { class: "row" }, h("code", { class: "fingerprint", text: fp }))),
        h("p", { class: "section-foot" }, "When someone adds you, they can compare this code with what they see to be certain it's really you.")),
      h("section", { class: "settings-section" },
        h("div", { class: "group" }, isOwner
          ? navRow("trash", "Delete family", null, async () => {
              const authHash = await masterPrompt("Delete family?", `Every item in the ${fam.name} vault will be deleted for everyone. Personal vaults aren't affected.`, "Delete Family");
              if (!authHash) return;
              await vault.deleteFamily(authHash);
              toast("Family deleted");
              render();
            }, "danger")
          : navRow("logout", "Leave family", null, async () => {
              if (!(await confirmDialog({ title: `Leave ${fam.name}?`, message: "You'll lose access to the shared vault. Your personal vault stays the same.", confirm: "Leave", danger: true }))) return;
              await vault.removeMember(me.id);
              toast("You left the family");
              render();
            }, "danger"))));
  };
  render();
  root.refresh = render;
  return root;
}

async function removeMember(m, done) {
  if (!(await confirmDialog({ title: `Remove ${m.name}?`, message: `${m.name} will lose access to the shared vault. Consider changing any shared passwords they knew.`, confirm: "Remove", danger: true }))) return;
  try { await vault.removeMember(m.id); toast(`${m.name} removed`); done(); }
  catch (ex) { toast(ex.message, "error"); }
}

function addMemberSheet(done) {
  const email = h("input", { class: "input", type: "email", placeholder: "their-email@example.com", autofocus: true, required: true });
  const err = h("p", { class: "form-error", role: "alert" });
  const find = h("button", { class: "btn btn-primary", type: "submit" }, "Find");
  const body = h("div", { class: "stack" });
  const s = sheet({ title: "Add family member", content: body });

  const lookupForm = h("form", { class: "stack", onSubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    busy(find, true);
    try { confirmStep(await vault.lookupMember(email.value.trim())); }
    catch (ex) { err.textContent = ex.message; busy(find, false); }
  } },
    h("p", { class: "dialog-message" }, "They need their own PAC account first. Ask them to sign up, then enter their email here."),
    h("div", { class: "field" }, h("label", { text: "Their email" }), email), err,
    h("div", { class: "sheet-footer inline" }, h("button", { class: "btn btn-secondary", type: "button", onClick: () => s.close() }, "Cancel"), find));
  body.append(lookupForm);

  function confirmStep(user) {
    const add = h("button", { class: "btn btn-primary" }, `Add ${user.name}`);
    add.addEventListener("click", async () => {
      busy(add, true, "Sharing keys…");
      try { await vault.addMember(user); s.close(); toast(`${user.name} added to your family`); done(); }
      catch (ex) { toast(ex.message, "error"); busy(add, false); }
    });
    clear(body,
      h("div", { class: "member-confirm" }, monogram(user.name, "tile-xl"), h("h3", { text: user.name }), h("p", { class: "muted", text: user.email })),
      h("div", { class: "group" }, h("div", { class: "row" }, h("span", { class: "row-label" }, "Sharing fingerprint"), h("code", { class: "fingerprint", text: user.fingerprint }))),
      h("p", { class: "field-hint" }, `For extra safety, ask ${user.name} to open Settings → Family on their device and check that they see the same fingerprint.`),
      h("div", { class: "sheet-footer inline" }, h("button", { class: "btn btn-secondary", onClick: () => s.close() }, "Cancel"), add));
  }
}
