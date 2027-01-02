// Local persistence: the last synced (or imported) data stays on the phone so
// the app works offline, always labelled with when and where it came from.
// `storage` is injectable for tests (defaults to localStorage).
import { DEFAULT_RATES } from "./pricing.js";

const KEY = "nasaem.fares.v2";
const BACKUP_KEY = "nasaem.fares.v2.previous";

const empty = () => ({
  session: null, // { serverId, token, user: { name, role } }
  data: { fares: [], rates: { ...DEFAULT_RATES }, rules: [], maxAgeHours: 24, origin: "NONE", syncedAt: null, serverTime: null, importedAt: null },
  localRates: null, // staff edits not yet saved to the server
  settings: { autoSync: true, marginOverride: "" },
});

export function createStore(storage = globalThis.localStorage) {
  let state;
  try { state = { ...empty(), ...JSON.parse(storage.getItem(KEY) || "{}") }; } catch { state = empty(); }
  const save = () => storage.setItem(KEY, JSON.stringify(state));
  return {
    get: () => state,
    rates: () => ({ ...state.data.rates, ...(state.localRates || {}), SDG: 1 }),
    setSession(session) { state.session = session; save(); },
    clearSession() { state.session = null; save(); },
    setSettings(patch) { state.settings = { ...state.settings, ...patch }; save(); },
    setLocalRates(rates) { state.localRates = rates; save(); },
    // Replace data from the server feed (full) or merge an incremental feed.
    applyFeed(feed, { full = true } = {}) {
      const byId = new Map(full ? [] : state.data.fares.filter((f) => f.origin_src !== "EXCEL").map((f) => [f.id, f]));
      for (const f of feed.fares) byId.set(f.id, { ...f, departDate: String(f.departDate).slice(0, 10) });
      const today = new Date().toISOString().slice(0, 10);
      state.data = {
        fares: [...byId.values()].filter((f) => f.departDate >= today),
        rates: { ...feed.rates, SDG: 1 },
        rules: feed.marginRules || [],
        maxAgeHours: feed.maxAgeHours || 24,
        origin: "SERVER",
        syncedAt: new Date().toISOString(),
        serverTime: feed.serverTime,
        importedAt: null,
      };
      save();
    },
    // Excel import: keeps the previous data for one-step undo.
    applyImport({ fares, rates }) {
      storage.setItem(BACKUP_KEY, JSON.stringify(state.data));
      state.data = {
        ...state.data,
        fares: fares.map((f) => ({ ...f, origin_src: "EXCEL" })),
        rates: { ...state.data.rates, ...rates, SDG: 1 },
        origin: "EXCEL",
        importedAt: new Date().toISOString(),
      };
      save();
    },
    canUndoImport: () => Boolean(storage.getItem(BACKUP_KEY)),
    undoImport() {
      const prev = storage.getItem(BACKUP_KEY);
      if (!prev) return false;
      state.data = JSON.parse(prev);
      storage.removeItem(BACKUP_KEY);
      save();
      return true;
    },
  };
}

// Human label for the data banner: where the prices came from and how old.
export function freshness(data, now = new Date()) {
  if (data.origin === "NONE" || !data.fares.length) return { level: "none", text: "لا توجد بيانات محفوظة. سجّل الدخول وزامن، أو استورد ملف Excel." };
  if (data.origin === "EXCEL") return { level: "snapshot", text: `بيانات مستوردة من Excel (${fmtTime(data.importedAt)}) — ليست أسعارًا حية. تُراجع قبل البيع.` };
  const ageH = (now - new Date(data.syncedAt)) / 3600_000;
  if (ageH > data.maxAgeHours) return { level: "stale", text: `آخر مزامنة ${fmtTime(data.syncedAt)} (منذ ${Math.floor(ageH)} ساعة) — البيانات قديمة، زامن قبل التسعير.` };
  return { level: "fresh", text: `آخر مزامنة ${fmtTime(data.syncedAt)}` };
}
export const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" }) : "—");
