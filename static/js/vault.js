// Vault state and every operation that touches keys. Keys live only in memory and are
// discarded when the vault locks.
import * as C from "./crypto.js";
import { api, ApiError } from "./api.js";

export const state = {
  profile: null,     // public account info + wrapped keys from the server
  unlocked: false,
  items: [],         // decrypted items
  family: null,      // { id, name, role, members }
  onboarding: false, // true while a new account is looking at its Recovery Kit
};

let keys = null;     // { userRaw, userKey, privateKey, familyKey, familyRaw }
let pendingWrap = null; // wrap key held between password and 2FA steps

const listeners = new Set();
export const subscribe = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const emit = () => listeners.forEach((fn) => fn(state));

const WRONG_PASSWORD = "That master password isn't right. Please try again.";

// ---------------------------------------------------------------- session

export async function fetchSession() {
  state.profile = (await api.get("/auth/session")).profile;
  return state.profile;
}

export async function register({ name, email, password }) {
  const kdfSalt = C.b64(C.randomBytes(16));
  const master = await C.deriveMasterKey(password, kdfSalt);
  const { authHash, wrapKey } = await C.stretch(master);
  const { raw: userRaw, key: userKey } = await C.newSymmetricKey();
  const recoveryKey = C.newRecoveryKey();
  const recovery = await C.recoveryKeys(recoveryKey, email);
  const pair = await C.newKeyPair();

  const { profile } = await api.post("/auth/register", {
    email, name, kdfSalt, kdfIterations: C.KDF_ITERATIONS, authHash,
    encUserKey: await C.encryptBytes(wrapKey, userRaw),
    recoveryAuthHash: recovery.authHash,
    encUserKeyRecovery: await C.encryptBytes(recovery.wrapKey, userRaw),
    publicKey: pair.publicKey,
    encPrivateKey: await C.encryptBytes(userKey, pair.privateKeyBytes),
  });
  state.onboarding = true;
  try {
    await openVault(profile, wrapKey);
  } catch (err) {
    state.onboarding = false;
    throw err;
  }
  return recoveryKey;
}

export function finishOnboarding() {
  state.onboarding = false;
  emit();
}

export async function login(email, password) {
  const pre = await api.post("/auth/prelogin", { email });
  const master = await C.deriveMasterKey(password, pre.kdfSalt, pre.kdfIterations);
  const { authHash, wrapKey } = await C.stretch(master);
  const res = await api.post("/auth/login", { email, authHash });
  if (res.twoFactorRequired) {
    pendingWrap = wrapKey;
    return "2fa";
  }
  await openVault(res.profile, wrapKey);
  return "ok";
}

export async function submitTwoFactor(code) {
  const { profile } = await api.post("/auth/2fa", { code });
  const wrap = pendingWrap;
  pendingWrap = null;
  await openVault(profile, wrap);
}

export async function unlock(password) {
  const p = state.profile;
  const master = await C.deriveMasterKey(password, p.kdfSalt, p.kdfIterations);
  const { wrapKey } = await C.stretch(master);
  await openVault(p, wrapKey);
}

async function openVault(profile, wrapKey) {
  let userRaw;
  try {
    userRaw = await C.decryptBytes(wrapKey, profile.encUserKey);
  } catch {
    throw new Error(WRONG_PASSWORD);
  }
  const userKey = await C.importSymmetricKey(userRaw);
  const privateKey = await C.importPrivateKey(await C.decryptBytes(userKey, profile.encPrivateKey));
  keys = { userRaw, userKey, privateKey, familyKey: null, familyRaw: null };
  state.profile = profile;
  await loadFamily();
  await loadItems();
  state.unlocked = true;
  emit();
}

export function lock() {
  keys?.userRaw?.fill(0);
  keys?.familyRaw?.fill(0);
  keys = null;
  pendingWrap = null;
  state.items = [];
  state.family = null;
  state.unlocked = false;
  emit();
}

export async function logout() {
  lock();
  state.profile = null;
  await api.post("/auth/logout").catch(() => {});
  emit();
}

/** Confirm the master password locally, then return its server auth hash. */
export async function confirmMaster(password) {
  const p = state.profile;
  const master = await C.deriveMasterKey(password, p.kdfSalt, p.kdfIterations);
  const { authHash, wrapKey } = await C.stretch(master);
  try {
    await C.decryptBytes(wrapKey, p.encUserKey);
  } catch {
    throw new Error(WRONG_PASSWORD);
  }
  return authHash;
}

// ---------------------------------------------------------------- items

const META = ["id", "familyId", "createdAt", "updatedAt", "deletedAt"];
const keyFor = (familyId) => (familyId ? keys.familyKey : keys.userKey);

async function decryptItem(row) {
  try {
    const data = await C.decryptJSON(keyFor(row.familyId), row.data);
    return { ...data, id: row.id, familyId: row.familyId, createdAt: row.createdAt, updatedAt: row.updatedAt, deletedAt: row.deletedAt };
  } catch {
    return null; // unreadable (e.g. family key changed); hide rather than crash
  }
}

const strip = (item) => Object.fromEntries(Object.entries(item).filter(([k]) => !META.includes(k)));

export async function loadItems() {
  const { items } = await api.get("/items");
  state.items = (await Promise.all(items.map(decryptItem))).filter(Boolean);
  emit();
}

function upsert(item) {
  const i = state.items.findIndex((x) => x.id === item.id);
  if (i >= 0) state.items[i] = item; else state.items.unshift(item);
  emit();
  return item;
}

export async function saveItem(item) {
  const familyId = item.familyId || null;
  const payload = { data: await C.encryptJSON(keyFor(familyId), strip(item)), familyId };
  const res = item.id ? await api.put(`/items/${item.id}`, payload) : await api.post("/items", payload);
  return upsert(await decryptItem(res.item));
}

export async function trashItem(id) { return upsert(await decryptItem((await api.post(`/items/${id}/trash`)).item)); }
export async function restoreItem(id) { return upsert(await decryptItem((await api.post(`/items/${id}/restore`)).item)); }

export async function deleteItem(id) {
  await api.del(`/items/${id}`);
  state.items = state.items.filter((i) => i.id !== id);
  emit();
}

export async function importItems(list, familyId = null) {
  const items = await Promise.all(list.map(async (data) => ({ data: await C.encryptJSON(keyFor(familyId), data), familyId })));
  const res = await api.post("/items/import", { items });
  await loadItems();
  return res.imported;
}

// ---------------------------------------------------------------- family

export async function loadFamily() {
  const { family } = await api.get("/family");
  state.family = family;
  if (family) {
    keys.familyRaw = await C.openSealed(keys.privateKey, family.encFamilyKey);
    keys.familyKey = await C.importSymmetricKey(keys.familyRaw);
  } else {
    keys.familyKey = keys.familyRaw = null;
  }
  emit();
}

export async function createFamily(name) {
  const { raw } = await C.newSymmetricKey();
  const encFamilyKey = await C.sealForPublicKey(state.profile.publicKey, raw);
  await api.post("/family", { name, encFamilyKey });
  await loadFamily();
}

export async function lookupMember(email) {
  const { user } = await api.post("/family/lookup", { email });
  return { ...user, fingerprint: await C.publicKeyFingerprint(user.publicKey) };
}

export async function addMember(user) {
  const encFamilyKey = await C.sealForPublicKey(user.publicKey, keys.familyRaw);
  await api.post("/family/members", { userId: user.id, encFamilyKey });
  await loadFamily();
}

export async function removeMember(userId) {
  await api.del(`/family/members/${userId}`);
  if (userId === state.profile.id) {
    await loadFamily();
    await loadItems();
  } else {
    await loadFamily();
  }
}

export async function deleteFamily(authHash) {
  await api.post("/family/delete", { authHash });
  await loadFamily();
  await loadItems();
}

export const myFingerprint = () => C.publicKeyFingerprint(state.profile.publicKey);

// ---------------------------------------------------------------- account

export async function changeMasterPassword(authHash, newPassword) {
  const newKdfSalt = C.b64(C.randomBytes(16));
  const { authHash: newAuthHash, wrapKey } = await C.stretch(await C.deriveMasterKey(newPassword, newKdfSalt));
  const newEncUserKey = await C.encryptBytes(wrapKey, keys.userRaw);
  await api.post("/account/password", {
    authHash, newKdfSalt, newKdfIterations: C.KDF_ITERATIONS, newAuthHash, newEncUserKey,
  });
  Object.assign(state.profile, { kdfSalt: newKdfSalt, kdfIterations: C.KDF_ITERATIONS, encUserKey: newEncUserKey });
}

export async function newRecoveryKit(authHash) {
  const recoveryKey = C.newRecoveryKey();
  const recovery = await C.recoveryKeys(recoveryKey, state.profile.email);
  await api.post("/account/recovery", {
    authHash,
    recoveryAuthHash: recovery.authHash,
    encUserKeyRecovery: await C.encryptBytes(recovery.wrapKey, keys.userRaw),
  });
  return recoveryKey;
}

export async function recoverAccount(email, recoveryKey, newPassword) {
  const recovery = await C.recoveryKeys(recoveryKey, email);
  const { encUserKeyRecovery } = await api.post("/auth/recover", { email, recoveryAuthHash: recovery.authHash });
  let userRaw;
  try {
    userRaw = await C.decryptBytes(recovery.wrapKey, encUserKeyRecovery);
  } catch {
    throw new ApiError("That recovery key doesn't match this account.", 401);
  }
  const kdfSalt = C.b64(C.randomBytes(16));
  const { authHash, wrapKey } = await C.stretch(await C.deriveMasterKey(newPassword, kdfSalt));
  const { profile } = await api.post("/auth/recover/reset", {
    email, recoveryAuthHash: recovery.authHash, kdfSalt, kdfIterations: C.KDF_ITERATIONS, authHash,
    encUserKey: await C.encryptBytes(wrapKey, userRaw),
  });
  await openVault(profile, wrapKey);
}

export async function updateName(name) {
  await api.patch("/account", { name });
  state.profile.name = name;
  emit();
}

export async function deleteAccount(authHash) {
  await api.post("/account/delete", { authHash });
  lock();
  state.profile = null;
  emit();
}
