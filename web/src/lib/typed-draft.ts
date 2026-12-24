// What a customer typed in a service form, kept in this browser so a reload or
// a dropped connection does not lose it. Each account and the guest have their
// own. The passport number and birth date stay in this tab's session only and
// go when the browser is closed; files are never stored. Removed when the
// server confirms the request, by «ابدأ من جديد», on sign-out, or after 14 days.
import { readCustomerToken } from "@/lib/customer-session";

const PREFIX = "nasaem-form-draft:";
const TTL_MS = 14 * 24 * 60 * 60 * 1000;
const SENSITIVE = new Set(["passportNo", "birthDate", "iqamaNumber", "iqamaExpiry"]);
export type DraftMeta = { name?: string; href?: string; stepTitle?: string };
type Stored = { savedAt: number; values: unknown } & DraftMeta;

/** Whose draft: the signed-in account's own id, or the guest. */
export function draftOwner(): string {
  try {
    const payload = readCustomerToken()?.split(".")[1];
    if (!payload) return "guest";
    const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return String(claims.sub || "account");
  } catch {
    return "account";
  }
}
const fullKey = (key: string, owner = draftOwner()) => `${PREFIX}${owner}:${key}`;

/** The same shape without the sensitive values, and those values alone by path. */
export function splitSensitive(value: unknown, path = "", kept: Record<string, string> = {}): { open: unknown; kept: Record<string, string> } {
  if (Array.isArray(value)) return { open: value.map((item, index) => splitSensitive(item, `${path}/${index}`, kept).open), kept };
  if (!value || typeof value !== "object") return { open: value, kept };
  const open: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE.has(key) && typeof item === "string") {
      if (item) kept[`${path}/${key}`] = item;
      open[key] = "";
    } else open[key] = splitSensitive(item, `${path}/${key}`, kept).open;
  }
  return { open, kept };
}
export function mergeSensitive<T>(value: T, kept: Record<string, string>): T {
  const copy = JSON.parse(JSON.stringify(value));
  for (const [path, item] of Object.entries(kept)) {
    const parts = path.split("/").slice(1);
    const last = parts.pop()!;
    const target = parts.reduce<Record<string, unknown> | undefined>((at, part) => at?.[part] as Record<string, unknown> | undefined, copy);
    if (target && last in target) target[last] = item;
  }
  return copy;
}

/** The browser key of a draft, for what belongs beside it (a server draft's token). */
export const draftStorageKey = (key: string) => fullKey(key);

// Copies written before drafts had an owner held the passport number openly:
// they become the guest's, protected, and the open copy goes.
const OLD_WIZARD = /^nasaem-intake-draft:((?:umrah|visa|package):.+?)(:token|:submissionKey)?$/;
function protectOldDrafts() {
  for (const key of Object.keys(window.localStorage)) {
    if (/^nasaem-form-draft:application:/.test(key) || key === "nasaem:egypt-clearance:intake") { window.localStorage.removeItem(key); continue; }
    const wizard = OLD_WIZARD.exec(key);
    if (!wizard) continue;
    const raw = window.localStorage.getItem(key);
    window.localStorage.removeItem(key);
    if (wizard[2]) window.localStorage.setItem(`${fullKey(`wizard:${wizard[1]}`, "guest")}${wizard[2]}`, raw!);
    else try { saveTypedDraft(`wizard:${wizard[1]}`, JSON.parse(raw!), {}, "guest"); } catch { /* unreadable: gone */ }
  }
}

const read = (storage: Storage, key: string) => { try { return JSON.parse(storage.getItem(key) || "null"); } catch { return null; } };
const fresh = (row: Stored | null) => Boolean(row?.values && Date.now() - row.savedAt < TTL_MS);

export function readTypedDraft<T>(key: string): T | null {
  try {
    protectOldDrafts();
    const row = read(window.localStorage, fullKey(key)) as Stored | null;
    if (!fresh(row)) return null;
    return mergeSensitive(row!.values as T, read(window.sessionStorage, fullKey(key)) || {});
  } catch {
    return null;
  }
}

export function saveTypedDraft(key: string, values: unknown, meta: DraftMeta = {}, owner = draftOwner()) {
  try {
    const { open, kept } = splitSensitive(values);
    window.localStorage.setItem(fullKey(key, owner), JSON.stringify({ ...meta, savedAt: Date.now(), values: open }));
    window.sessionStorage.setItem(fullKey(key, owner), JSON.stringify(kept));
  } catch {
    // Storage is full or blocked: the form works without a draft.
  }
}

export function clearTypedDraft(key: string) {
  try {
    window.localStorage.removeItem(fullKey(key));
    window.sessionStorage.removeItem(fullKey(key));
  } catch {
    // ignore
  }
}

export type TypedDraftInfo = { key: string; name: string; href: string; stepTitle: string };
/** This person's unfinished requests in this browser, newest first. */
export function listTypedDrafts(): TypedDraftInfo[] {
  try {
    const start = `${PREFIX}${draftOwner()}:`;
    return Object.keys(window.localStorage).filter((key) => key.startsWith(start)).map((key) => ({ key, row: read(window.localStorage, key) as Stored | null }))
      .filter(({ row }) => fresh(row) && row!.name && row!.href)
      .sort((a, b) => b.row!.savedAt - a.row!.savedAt)
      .map(({ key, row }) => ({ key, name: row!.name!, href: row!.href!, stepTitle: row!.stepTitle || "" }));
  } catch {
    return [];
  }
}

/** Signing in halfway: what the guest typed becomes the account's, unless it has its own. */
export function adoptGuestDrafts() {
  try {
    const owner = draftOwner();
    if (owner === "guest") return;
    const start = `${PREFIX}guest:`;
    for (const storage of [window.localStorage, window.sessionStorage]) {
      for (const key of Object.keys(storage).filter((name) => name.startsWith(start))) {
        const mine = `${PREFIX}${owner}:${key.slice(start.length)}`;
        if (!storage.getItem(mine)) storage.setItem(mine, storage.getItem(key)!);
        storage.removeItem(key);
      }
    }
  } catch {
    // ignore
  }
}

/** On sign-out: nothing of the account stays on a shared computer. Call before the token is dropped. */
export function clearOwnerDrafts(owner = draftOwner()) {
  try {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      for (const key of Object.keys(storage)) if (key.startsWith(`${PREFIX}${owner}:`)) storage.removeItem(key);
    }
  } catch {
    // ignore
  }
}
