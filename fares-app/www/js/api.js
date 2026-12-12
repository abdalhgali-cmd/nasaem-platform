// Talks to the platform API with the staff member's own session token
// (POST /auth/login). On Android, CapacitorHttp routes fetch natively.
import { CONFIG } from "./config.js";

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export function serverById(id) {
  return CONFIG.servers.find((s) => s.id === id) || CONFIG.servers[0];
}

async function call(base, path, { token, method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(`${base}${path}`, {
      method,
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("لا يوجد اتصال بالخادم", 0);
  }
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok) throw new ApiError(json?.message || `خطأ ${res.status}`, res.status);
  return json;
}

export async function login(serverId, email, password) {
  const server = serverById(serverId);
  const json = await call(server.apiBaseUrl, "/auth/login", { method: "POST", body: { email, password } });
  const user = json.data.user;
  if (!["ADMIN", "SUPER_ADMIN"].includes(user.role)) throw new ApiError("هذا التطبيق للمديرين فقط (تكاليف الشراء داخلية).", 403);
  return { serverId: server.id, token: json.data.token, user: { name: user.fullName || user.email, role: user.role } };
}

export async function logout(session) {
  try { await call(serverById(session.serverId).apiBaseUrl, "/auth/logout", { token: session.token, method: "POST" }); } catch { /* token dropped locally anyway */ }
}

export async function fetchFeed(session, { days = CONFIG.feedDays } = {}) {
  const json = await call(serverById(session.serverId).apiBaseUrl, `/whatsapp-bot/admin/fares/feed?days=${days}`, { token: session.token });
  return json.data;
}

// Central rates (same as the admin panel). SDG is always 1 and never sent.
export async function saveRates(session, rates) {
  const body = Object.fromEntries(Object.entries(rates).filter(([c]) => c !== "SDG").map(([c, v]) => [c, v === "" || v === null ? null : Number(v)]));
  const json = await call(serverById(session.serverId).apiBaseUrl, "/flights/admin/rates", { token: session.token, method: "PATCH", body });
  return json.data;
}
