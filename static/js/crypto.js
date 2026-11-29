// Client-side cryptography. Nothing in this file ever leaves the browser unencrypted.
//
//   master password ──PBKDF2-SHA256 (600k)──▶ master key
//   master key ──HKDF "auth"──▶ auth key   (sent to server, which stores Argon2(auth key))
//   master key ──HKDF "wrap"──▶ wrap key   (AES-GCM, encrypts the vault key)
//   vault key (random 256-bit) ──AES-GCM──▶ every item
//   recovery key (random 160-bit) ──HKDF──▶ a second wrap of the vault key
//   RSA-OAEP keypair ──▶ shares the family key between family members

const subtle = globalThis.crypto.subtle;
const te = new TextEncoder();
const td = new TextDecoder();

export const KDF_ITERATIONS = 600_000;

export function b64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < arr.length; i += 0x8000) s += String.fromCharCode(...arr.subarray(i, i + 0x8000));
  return btoa(s);
}

export function unb64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

export async function deriveMasterKey(password, saltB64, iterations = KDF_ITERATIONS) {
  const base = await subtle.importKey("raw", te.encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  const bits = await subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: unb64(saltB64), iterations }, base, 256);
  return new Uint8Array(bits);
}

async function hkdf(raw, info, salt = new Uint8Array(32)) {
  const base = await subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  const bits = await subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info: te.encode(info) }, base, 256);
  return new Uint8Array(bits);
}

const aesKey = (raw, extractable = false) =>
  subtle.importKey("raw", raw, { name: "AES-GCM" }, extractable, ["encrypt", "decrypt"]);

export async function stretch(masterKey) {
  return {
    authHash: b64(await hkdf(masterKey, "pac-auth-v1")),
    wrapKey: await aesKey(await hkdf(masterKey, "pac-wrap-v1")),
  };
}

export async function encryptBytes(key, bytes) {
  const iv = randomBytes(12);
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key, bytes);
  return `v1.${b64(iv)}.${b64(ct)}`;
}

export async function decryptBytes(key, payload) {
  const [version, iv, ct] = payload.split(".");
  if (version !== "v1") throw new Error("Unsupported format");
  return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, key, unb64(ct)));
}

export const encryptJSON = async (key, obj) => encryptBytes(key, te.encode(JSON.stringify(obj)));
export const decryptJSON = async (key, payload) => JSON.parse(td.decode(await decryptBytes(key, payload)));

export async function newSymmetricKey() {
  const raw = randomBytes(32);
  return { raw, key: await aesKey(raw) };
}

export const importSymmetricKey = (raw) => aesKey(raw);

// ---------------------------------------------------------------- recovery key

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L — easy to read aloud

export function newRecoveryKey() {
  // Rejection sampling keeps every character uniformly random: 32 chars × log2(31) ≈ 158 bits.
  let out = "";
  while (out.length < 32) {
    for (const b of randomBytes(64)) {
      if (b < 248 && out.length < 32) out += ALPHABET[b % ALPHABET.length];
    }
  }
  return out.match(/.{4}/g).join("-");
}

export function normalizeRecoveryKey(input) {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export async function recoveryKeys(recoveryKey, email) {
  const raw = te.encode(normalizeRecoveryKey(recoveryKey));
  const salt = te.encode(`pac-recovery:${email.trim().toLowerCase()}`);
  return {
    authHash: b64(await hkdf(raw, "pac-recovery-auth-v1", salt)),
    wrapKey: await aesKey(await hkdf(raw, "pac-recovery-wrap-v1", salt)),
  };
}

// ---------------------------------------------------------------- sharing (RSA-OAEP)

const RSA = { name: "RSA-OAEP", hash: "SHA-256" };

export async function newKeyPair() {
  const pair = await subtle.generateKey(
    { ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["encrypt", "decrypt"]);
  return {
    publicKey: b64(await subtle.exportKey("spki", pair.publicKey)),
    privateKeyBytes: new Uint8Array(await subtle.exportKey("pkcs8", pair.privateKey)),
  };
}

export const importPrivateKey = (pkcs8) => subtle.importKey("pkcs8", pkcs8, RSA, false, ["decrypt"]);

export async function sealForPublicKey(publicKeyB64, bytes) {
  const pub = await subtle.importKey("spki", unb64(publicKeyB64), RSA, false, ["encrypt"]);
  return b64(await subtle.encrypt(RSA, pub, bytes));
}

export async function openSealed(privateKey, sealedB64) {
  return new Uint8Array(await subtle.decrypt(RSA, privateKey, unb64(sealedB64)));
}

// ---------------------------------------------------------------- misc

export async function sha1Hex(text) {
  const digest = await subtle.digest("SHA-1", te.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

export async function publicKeyFingerprint(publicKeyB64) {
  const digest = new Uint8Array(await subtle.digest("SHA-256", unb64(publicKeyB64)));
  const words = [];
  for (let i = 0; i < 5; i++) words.push(((digest[i * 2] << 8) | digest[i * 2 + 1]).toString(16).padStart(4, "0"));
  return words.join("-");
}
