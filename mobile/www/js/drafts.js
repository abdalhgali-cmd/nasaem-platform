// What a customer typed in an unfinished request, kept on this phone.
// - Each draft belongs to one account (or to the guest) and one service.
// - Passport numbers, birth dates and residence numbers go to the phone's
//   protected storage (secure-store.js); the rest to the app's own storage.
// - Files are never kept: the customer picks them again.
// - Signing out removes that account's drafts; every draft ends after 14 days.
import { secureGet, secureRemove, secureSet } from "./secure-store.js";
import { DRAFT_TTL_MS, isSensitiveKey } from "./intake-core.js";

const PREFIX = "nasaem.draft.v2:";
const SECRET = "nasaem.draft.v2.secret:";
let owner = "guest";
export const setDraftOwner = (id) => { owner = id ? `c-${id}` : "guest"; };
export const draftOwner = () => owner;

const read = (key) => { try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
const drop = (key) => { try { localStorage.removeItem(key); } catch { /* storage blocked */ } };
const keys = () => { try { return Object.keys(localStorage).filter((key) => key.startsWith(PREFIX)); } catch { return []; } };
const keyOf = (item, who = owner) => `${PREFIX}${who}:${item?.isVisaType ? "v" : "s"}:${item?.id || item?.code || "x"}`;

/** Splits typed values into what may stay in plain storage and what may not. */
export function splitSensitive(value) {
  if (Array.isArray(value)) {
    const rows = value.map(splitSensitive);
    return { plain: rows.map((row) => row.plain), secret: rows.some((row) => row.secret !== undefined) ? rows.map((row) => row.secret ?? null) : undefined };
  }
  if (!value || typeof value !== "object") return { plain: value, secret: undefined };
  const plain = {};
  const secret = {};
  for (const [key, inner] of Object.entries(value)) {
    if (isSensitiveKey(key)) { if (inner) secret[key] = inner; continue; }
    const parts = splitSensitive(inner);
    plain[key] = parts.plain;
    if (parts.secret !== undefined) secret[key] = parts.secret;
  }
  return { plain, secret: Object.keys(secret).length ? secret : undefined };
}
export function joinSensitive(plain, secret) {
  if (secret === undefined || secret === null) return plain;
  if (Array.isArray(plain)) return plain.map((row, index) => joinSensitive(row, secret[index]));
  if (!plain || typeof plain !== "object") return secret;
  const out = { ...plain };
  for (const [key, inner] of Object.entries(secret)) out[key] = key in plain ? joinSensitive(plain[key], inner) : inner;
  return out;
}

const alive = (draft) => Boolean(draft?.values && typeof draft.savedAt === "number" && Date.now() - draft.savedAt < DRAFT_TTL_MS);

// Writes to the protected storage follow one another, so an older value can
// never land after a newer one or after the draft was removed.
let queue = Promise.resolve();
const later = (work) => (queue = queue.then(work).catch(() => {}));

/** meta: { step, stepTitle, missingFiles } shown on «أكمل طلبك». Returns the time it was saved. */
export function saveDraft(item, values, meta = {}, who = owner) {
  const key = keyOf(item, who);
  const { plain, secret } = splitSensitive(values);
  const savedAt = Date.now();
  if (!write(key, { savedAt, item: { id: item.id, code: item.code, name: item.name, isVisaType: Boolean(item.isVisaType) }, step: meta.step || "", stepTitle: meta.stepTitle || "", values: plain })) return 0;
  later(() => (secret ? secureSet(SECRET + key, JSON.stringify(secret)) : secureRemove(SECRET + key)));
  return savedAt;
}

export async function loadDraft(item) {
  const key = keyOf(item);
  await queue;
  const draft = read(key);
  if (!alive(draft)) { if (draft) clearDraft(item); return null; }
  let secret = null;
  try { secret = JSON.parse((await secureGet(SECRET + key)) || "null"); } catch { /* typed again */ }
  return { ...draft, values: joinSensitive(draft.values, secret) };
}

function removeKey(key) {
  drop(key);
  later(() => secureRemove(SECRET + key));
}
export const clearDraft = (item, who = owner) => removeKey(keyOf(item, who));

/** This owner's unfinished requests, newest first (without the protected values). */
export function listDrafts() {
  return keys().filter((key) => key.startsWith(`${PREFIX}${owner}:`)).map((key) => ({ key, ...read(key) }))
    .filter((draft) => { if (alive(draft)) return true; removeKey(draft.key); return false; })
    .sort((a, b) => b.savedAt - a.savedAt);
}
export const clearDraftKey = (key) => { if (key.startsWith(`${PREFIX}${owner}:`)) removeKey(key); };

/** Signing out: nothing typed under that account stays on the phone. */
export function clearOwnerDrafts(id) {
  for (const key of keys()) if (key.startsWith(`${PREFIX}c-${id}:`)) removeKey(key);
}

/** The one draft a guest was writing when they chose to sign in moves to the account. */
export async function adoptGuestDraft(item, id) {
  const from = keyOf(item, "guest");
  const to = keyOf(item, `c-${id}`);
  const draft = read(from);
  if (!alive(draft)) return false;
  await queue;
  const secret = await secureGet(SECRET + from).catch(() => null);
  if (!write(to, draft)) return false;
  if (secret) await later(() => secureSet(SECRET + to, secret));
  removeKey(from);
  return true;
}

// Drafts of earlier versions held passport numbers in plain storage and did
// not belong to anyone: they are removed, not moved.
export function removeOldDrafts() {
  try { for (const key of Object.keys(localStorage)) if (key.startsWith("nasaem.intake.draft.v1:")) localStorage.removeItem(key); } catch { /* storage blocked */ }
}
