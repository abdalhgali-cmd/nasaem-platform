// What a customer typed in a service form, kept in this browser so a reload or
// a dropped connection does not lose it. Files are never stored. Removed when
// the server confirms the request, by «ابدأ من جديد», or after 14 days.
const PREFIX = "nasaem-form-draft:";
const TTL_MS = 14 * 24 * 60 * 60 * 1000;

export function readTypedDraft<T>(key: string): T | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PREFIX + key) || "null") as { savedAt: number; values: T } | null;
    return parsed?.values && Date.now() - parsed.savedAt < TTL_MS ? parsed.values : null;
  } catch {
    return null;
  }
}

export function saveTypedDraft(key: string, values: unknown) {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify({ savedAt: Date.now(), values }));
  } catch {
    // Storage is full or blocked: the form works without a draft.
  }
}

export function clearTypedDraft(key: string) {
  try {
    window.localStorage.removeItem(PREFIX + key);
  } catch {
    // ignore
  }
}
