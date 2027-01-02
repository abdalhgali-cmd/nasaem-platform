// A submission key makes a retry of the same application return the request
// the first attempt created. Kept in localStorage so it survives a reload
// after a lost response, but only while the application is the same one
// (fingerprint of phone, service and travelers) and recent: a new
// application never inherits an old key.
const TTL_MS = 6 * 60 * 60 * 1000;

type Stored = { key: string; fingerprint: string; at: number };

export function submissionFingerprint(parts: Array<string | number | null | undefined>): string {
  const text = parts.map((part) => String(part ?? "").trim().toLowerCase()).join("|");
  // Only its digest is stored: the parts name the travelers and their passports.
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${(b >>> 0).toString(36)}${(a >>> 0).toString(36)}-${text.length}`;
}

export function loadSubmissionKey(storageKey: string, fingerprint: string, make: () => string, inMemory = ""): string {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw) {
      const stored = JSON.parse(raw) as Stored;
      if (stored && stored.fingerprint === fingerprint && typeof stored.key === "string" && Date.now() - stored.at < TTL_MS) {
        return stored.key;
      }
    }
    const key = make();
    window.localStorage.setItem(storageKey, JSON.stringify({ key, fingerprint, at: Date.now() } satisfies Stored));
    return key;
  } catch {
    // Storage unavailable: keep the key for this page's lifetime only.
    return inMemory || make();
  }
}

// The key of a submission that was started in this browser and has not been
// confirmed yet (a reload after a lost answer), whatever the form now holds.
export function peekSubmissionKey(storageKey: string): string | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Stored;
    return stored && typeof stored.key === "string" && Date.now() - stored.at < TTL_MS ? stored.key : null;
  } catch {
    return null;
  }
}

export function clearSubmissionKey(storageKey: string): void {
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // ignore
  }
}
