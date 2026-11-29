// Signed-out and locked screens.
import { h, icon, busy, monogram, copyText, download } from "../ui.js";
import { getPref, setPref } from "../prefs.js";
import * as vault from "../vault.js";
import { estimateStrength, generatePassphrase } from "../generator.js";
import { go } from "../router.js";

const LAST_EMAIL = "pac.lastEmail";
const getLastEmail = () => { try { return localStorage.getItem(LAST_EMAIL) || ""; } catch { return ""; } };
const setLastEmail = (v) => { try { localStorage.setItem(LAST_EMAIL, v); } catch { /* private mode */ } };

function authLayout(...children) {
  return h("div", { class: "auth" },
    h("a", { class: "logo auth-logo", href: "/" }, h("img", { src: "/static/img/logo.svg", alt: "" }), "PAC"),
    h("div", { class: "auth-card" }, children),
    textSizeToggle(),
    h("p", { class: "auth-footnote" }, icon("lock"), "End-to-end encrypted. Only you can see your passwords."));
}

// Lets people make text bigger before they've even signed in.
function textSizeToggle() {
  const sizes = [["normal", "Normal"], ["large", "Large"], ["xlarge", "Largest"]];
  const btn = h("button", { type: "button", class: "btn btn-plain text-toggle" });
  const paint = () => {
    const i = Math.max(0, sizes.findIndex(([k]) => k === getPref("text")));
    btn.replaceChildren(icon("textSize"), `Text size: ${sizes[i][1]}`);
  };
  btn.addEventListener("click", () => {
    const i = Math.max(0, sizes.findIndex(([k]) => k === getPref("text")));
    setPref("text", sizes[(i + 1) % sizes.length][0]);
    paint();
  });
  paint();
  return btn;
}

const errorBox = () => h("p", { class: "form-error", role: "alert" });

function passwordInput(attrs) {
  const input = h("input", { class: "input", type: "password", spellcheck: false, ...attrs });
  const toggle = h("button", { type: "button", class: "btn btn-icon", "aria-label": "Show password", onClick: () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    toggle.setAttribute("aria-label", show ? "Hide password" : "Show password");
    toggle.replaceChildren(icon(show ? "eyeOff" : "eye"));
  } }, icon("eye"));
  return { input, wrap: h("div", { class: "input-wrap" }, input, toggle) };
}

export function strengthMeter() {
  const bar = h("div", { class: "meter" }, [0, 1, 2, 3].map(() => h("span")));
  const label = h("span", { class: "meter-label" });
  const el = h("div", { class: "meter-wrap", "aria-live": "polite" }, bar, label);
  el.update = (pw) => {
    const s = estimateStrength(pw);
    el.dataset.score = pw ? s.score : "";
    label.textContent = pw ? s.label : "";
    return s;
  };
  return el;
}

// ---------------------------------------------------------------- sign in

export function signInView() {
  const email = h("input", { class: "input", type: "email", autocomplete: "username", required: true, value: getLastEmail(), placeholder: "you@example.com" });
  const pw = passwordInput({ autocomplete: "current-password", required: true, placeholder: "Master password" });
  const err = errorBox();
  const submit = h("button", { class: "btn btn-primary btn-lg btn-block", type: "submit" }, "Sign In");

  const form = h("form", { class: "stack", onSubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    busy(submit, true, "Unlocking your vault…");
    try {
      const result = await vault.login(email.value.trim(), pw.input.value);
      setLastEmail(email.value.trim());
      if (result === "2fa") go("/2fa");
    } catch (ex) {
      err.textContent = ex.message;
      pw.input.select();
    } finally { busy(submit, false); }
  } },
    h("div", { class: "field" }, h("label", { text: "Email" }), email),
    h("div", { class: "field" }, h("label", { text: "Master password" }), pw.wrap),
    err, submit);

  setTimeout(() => (email.value ? pw.input : email).focus(), 50);
  return authLayout(
    h("h1", { class: "auth-title" }, "Sign in to PAC"),
    h("p", { class: "auth-sub" }, "Welcome back. Enter your email and master password."),
    form,
    h("div", { class: "auth-links" },
      h("a", { href: "#/recover" }, "Forgot your master password?"),
      h("p", {}, "New to PAC? ", h("a", { href: "#/signup" }, "Create an account"))));
}

// ---------------------------------------------------------------- two-step

export function twoFactorView() {
  const code = h("input", { class: "input code-input", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 7, pattern: "[0-9 ]*", placeholder: "000 000", "aria-label": "6-digit code" });
  const err = errorBox();
  const submit = h("button", { class: "btn btn-primary btn-lg btn-block", type: "submit" }, "Verify");
  const form = h("form", { class: "stack", onSubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    busy(submit, true, "Checking…");
    try { await vault.submitTwoFactor(code.value); }
    catch (ex) {
      err.textContent = ex.message;
      code.select();
      if (ex.status === 401 && /start again/.test(ex.message)) setTimeout(() => go("/signin"), 1500);
    } finally { busy(submit, false); }
  } }, code, err, submit);
  code.addEventListener("input", () => {
    if (code.value.replace(/\D/g, "").length === 6) form.requestSubmit();
  });
  setTimeout(() => code.focus(), 50);
  return authLayout(
    h("div", { class: "auth-icon" }, icon("phone")),
    h("h1", { class: "auth-title" }, "Two-step verification"),
    h("p", { class: "auth-sub" }, "Open your authenticator app and enter the 6-digit code for PAC."),
    form,
    h("div", { class: "auth-links" },
      h("a", { href: "#/recover" }, "Lost your phone? Use your Recovery Kit"),
      h("a", { href: "#/signin" }, "Back to sign in")));
}

// ---------------------------------------------------------------- unlock (session exists, keys not in memory)

export function unlockView() {
  const p = vault.state.profile;
  const pw = passwordInput({ autocomplete: "current-password", required: true, placeholder: "Master password", "aria-label": "Master password" });
  const hiddenUser = h("input", { type: "email", autocomplete: "username", value: p.email, class: "sr-only", tabindex: "-1", "aria-hidden": "true" });
  const err = errorBox();
  const submit = h("button", { class: "btn btn-primary btn-lg btn-block", type: "submit" }, "Unlock");
  const form = h("form", { class: "stack", onSubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    busy(submit, true, "Opening… this takes a few seconds");
    try { await vault.unlock(pw.input.value); }
    catch (ex) { err.textContent = ex.message; pw.input.select(); }
    finally { busy(submit, false); }
  } }, hiddenUser, pw.wrap, err, submit);
  setTimeout(() => pw.input.focus(), 50);
  return authLayout(
    h("div", { class: "unlock-avatar" }, monogram(p.name, "tile-xl")),
    h("h1", { class: "auth-title" }, `Welcome back, ${p.name.split(" ")[0]}`),
    h("p", { class: "auth-sub" }, "PAC is locked to keep your passwords safe. Enter your master password to open it."),
    form,
    h("div", { class: "auth-links" },
      h("a", { href: "#/recover" }, "Forgot your master password?"),
      h("p", {}, `Not ${p.name.split(" ")[0]}? `, h("a", { href: "#", onClick: (e) => { e.preventDefault(); vault.logout().then(() => go("/signin")); } }, "Sign out"))));
}

// ---------------------------------------------------------------- sign up (3 steps)

export function signUpView() {
  const data = { name: "", email: "", password: "" };
  const container = h("div");
  const steps = h("ol", { class: "steps-dots", "aria-label": "Progress" }, [1, 2, 3].map(() => h("li")));
  const setStep = (n) => [...steps.children].forEach((li, i) => {
    li.className = i < n ? "done" : i === n ? "current" : "";
    li.setAttribute("aria-current", i === n ? "step" : "false");
  });

  function stepOne() {
    setStep(0);
    const name = h("input", { class: "input", autocomplete: "given-name", required: true, maxlength: 80, value: data.name, placeholder: "First name" });
    const email = h("input", { class: "input", type: "email", autocomplete: "email", required: true, value: data.email, placeholder: "you@example.com" });
    const form = h("form", { class: "stack", onSubmit: (e) => {
      e.preventDefault();
      data.name = name.value.trim();
      data.email = email.value.trim().toLowerCase();
      stepTwo();
    } },
      h("div", { class: "field" }, h("label", { text: "What should we call you?" }), name),
      h("div", { class: "field" }, h("label", { text: "Email" }), email,
        h("p", { class: "field-hint", text: "You'll use this to sign in. We'll never send you marketing." })),
      h("button", { class: "btn btn-primary btn-lg btn-block", type: "submit" }, "Continue"));
    container.replaceChildren(
      h("h1", { class: "auth-title" }, "Create your account"),
      h("p", { class: "auth-sub" }, "One safe place for every password, card and note."),
      form,
      h("div", { class: "auth-links" }, h("p", {}, "Already have an account? ", h("a", { href: "#/signin" }, "Sign in"))));
    setTimeout(() => name.focus(), 50);
  }

  function stepTwo() {
    setStep(1);
    const pw = passwordInput({ autocomplete: "new-password", required: true, placeholder: "Master password", "aria-label": "Master password" });
    const confirm = passwordInput({ autocomplete: "new-password", required: true, placeholder: "Type it again", "aria-label": "Confirm master password" });
    const meter = strengthMeter();
    const err = errorBox();
    const submit = h("button", { class: "btn btn-primary btn-lg btn-block", type: "submit" }, "Create Account");
    pw.input.addEventListener("input", () => meter.update(pw.input.value));
    const suggest = h("button", { type: "button", class: "btn btn-secondary btn-block", onClick: () => {
      const phrase = generatePassphrase({ words: 4 });
      pw.input.value = confirm.input.value = phrase;
      pw.input.type = confirm.input.type = "text";
      meter.update(phrase);
      pw.input.focus();
    } }, icon("sparkle"), "Suggest a memorable password");

    const form = h("form", { class: "stack", onSubmit: async (e) => {
      e.preventDefault();
      err.textContent = "";
      const s = estimateStrength(pw.input.value);
      if (pw.input.value.length < 10 || s.score < 2) {
        err.textContent = "Please choose something longer or less predictable. Try the suggestion button for an easy one.";
        return;
      }
      if (pw.input.value !== confirm.input.value) {
        err.textContent = "Those two passwords don't match.";
        return;
      }
      data.password = pw.input.value;
      busy(submit, true, "Setting up… this takes a few seconds");
      try {
        const recoveryKey = await vault.register(data);
        setLastEmail(data.email);
        stepThree(recoveryKey);
      } catch (ex) {
        err.textContent = ex.message;
        busy(submit, false);
      }
    } },
      h("input", { type: "email", autocomplete: "username", value: data.email, class: "sr-only", tabindex: "-1", "aria-hidden": "true" }),
      h("div", { class: "field" }, h("label", { text: "Master password" }), pw.wrap, meter),
      h("div", { class: "field" }, h("label", { text: "Confirm master password" }), confirm.wrap),
      suggest, err, submit,
      h("button", { type: "button", class: "btn btn-plain btn-block", onClick: stepOne }, "Back"));

    container.replaceChildren(
      h("h1", { class: "auth-title" }, "Choose a master password"),
      h("p", { class: "auth-sub" }, "This is the only password you'll need to remember. Make it long and personal. Four random words work great."),
      h("div", { class: "callout" }, icon("info"),
        h("p", {}, h("b", {}, "PAC can't see or reset it. "), "That's what keeps your passwords private. You'll get a Recovery Kit next, just in case.")),
      form);
    setTimeout(() => pw.input.focus(), 50);
  }

  function stepThree(recoveryKey) {
    setStep(2);
    const ack = h("input", { type: "checkbox" });
    const done = h("button", { class: "btn btn-primary btn-lg btn-block", disabled: true, onClick: () => {
      go("/items/all");
      vault.finishOnboarding();
    } }, "Open PAC");
    ack.addEventListener("change", () => { done.disabled = !ack.checked; });
    container.replaceChildren(
      h("div", { class: "auth-icon success" }, icon("check")),
      h("h1", { class: "auth-title" }, "Save your Recovery Kit"),
      h("p", { class: "auth-sub" }, "If you ever forget your master password, this key is the only way back in. Print it and keep it with your important papers."),
      recoveryKitCard(recoveryKey, data.email),
      h("label", { class: "check ack" }, ack, h("span", {}, "I've printed or saved my Recovery Kit somewhere safe.")),
      done);
  }

  stepOne();
  return authLayout(steps, container);
}

export function recoveryKitCard(recoveryKey, email) {
  return h("div", { class: "kit" },
    h("div", { class: "kit-key", "aria-label": `Recovery key ${recoveryKey}` },
      recoveryKey.split("-").map((g) => h("span", { text: g }))),
    h("button", { type: "button", class: "btn btn-primary btn-lg btn-block kit-print", onClick: () => printKit(recoveryKey, email) }, icon("printer"), "Print Recovery Kit"),
    h("p", { class: "kit-tip" }, "Write your master password in the space on the printout, and keep it with your important papers."),
    h("div", { class: "kit-actions-minor" },
      h("button", { type: "button", class: "btn btn-plain", onClick: () =>
        download("PAC Recovery Kit.txt", kitText(recoveryKey, email)) }, "Save as a file"),
      h("button", { type: "button", class: "btn btn-plain", onClick: () => copyText(recoveryKey, "Recovery key copied") }, "Copy key")));
}

function kitText(key, email) {
  return `PAC RECOVERY KIT\n================\n\nAccount: ${email}\nRecovery key: ${key}\nCreated: ${new Date().toLocaleDateString()}\n\n` +
    `If you forget your master password, open PAC, choose "Forgot your master password?"\n` +
    `and enter this recovery key. Keep this somewhere safe, like a fireproof box.\nAnyone with this key and your email can open your vault.\n`;
}

function printKit(key, email) {
  const area = document.getElementById("print-area");
  area.replaceChildren(
    h("div", { class: "print-kit" },
      h("img", { src: "/static/img/logo.svg", alt: "", class: "print-logo" }),
      h("h1", {}, "PAC Recovery Kit"),
      h("p", { class: "print-sub" }, "Keep this page somewhere safe, like a fireproof box or with your important papers."),
      h("dl", {},
        h("dt", {}, "Account email"), h("dd", { text: email }),
        h("dt", {}, "Recovery key"), h("dd", { class: "print-key", text: key }),
        h("dt", {}, "Created"), h("dd", { text: new Date().toLocaleDateString(undefined, { dateStyle: "long" }) }),
        h("dt", {}, "Sign-in address"), h("dd", { text: location.origin }),
        h("dt", {}, "Master password (optional)"), h("dd", { class: "print-blank" })),
      h("h2", {}, "Forgot your master password?"),
      h("ol", {},
        h("li", {}, `Go to ${location.origin}/app`),
        h("li", {}, "Choose \"Forgot your master password?\""),
        h("li", {}, "Enter your email and the recovery key above, then choose a new master password.")),
      h("p", { class: "print-warn" }, "Anyone with this key and your email can open your vault. Don't share it or store it online.")));
  window.print();
}

// ---------------------------------------------------------------- recover

export function recoverView() {
  const email = h("input", { class: "input", type: "email", autocomplete: "username", required: true, value: getLastEmail(), placeholder: "you@example.com" });
  const key = h("input", { class: "input mono", required: true, autocomplete: "off", spellcheck: false, placeholder: "XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" });
  const pw = passwordInput({ autocomplete: "new-password", required: true, placeholder: "New master password", "aria-label": "New master password" });
  const confirm = passwordInput({ autocomplete: "new-password", required: true, placeholder: "Type it again", "aria-label": "Confirm new master password" });
  const meter = strengthMeter();
  pw.input.addEventListener("input", () => meter.update(pw.input.value));
  const err = errorBox();
  const submit = h("button", { class: "btn btn-primary btn-lg btn-block", type: "submit" }, "Reset Master Password");
  const form = h("form", { class: "stack", onSubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    if (pw.input.value.length < 10 || estimateStrength(pw.input.value).score < 2) {
      err.textContent = "Please choose a longer or less predictable master password.";
      return;
    }
    if (pw.input.value !== confirm.input.value) { err.textContent = "Those two passwords don't match."; return; }
    busy(submit, true, "Recovering… this takes a few seconds");
    try {
      await vault.recoverAccount(email.value.trim(), key.value, pw.input.value);
      setLastEmail(email.value.trim());
      go("/items/all");
    } catch (ex) { err.textContent = ex.message; }
    finally { busy(submit, false); }
  } },
    h("div", { class: "field" }, h("label", { text: "Email" }), email),
    h("div", { class: "field" }, h("label", { text: "Recovery key (from your Recovery Kit)" }), key),
    h("div", { class: "field" }, h("label", { text: "New master password" }), pw.wrap, meter),
    h("div", { class: "field" }, h("label", { text: "Confirm new master password" }), confirm.wrap),
    err, submit);
  return authLayout(
    h("h1", { class: "auth-title" }, "Recover your account"),
    h("p", { class: "auth-sub" }, "Use the recovery key from the Recovery Kit you saved when you signed up. Two-step verification will be turned off so you can get back in."),
    form,
    h("div", { class: "auth-links" }, h("a", { href: "#/signin" }, "Back to sign in")));
}
