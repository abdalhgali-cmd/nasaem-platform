// Example prices, accounts, a sailing and a flight for trying the screens on
// this computer only. Every name says TEST; nothing here is an agency price.
// Refuses any address that is not localhost.
const API = process.env.PREVIEW_API || "http://localhost:5000/api";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(API)) throw new Error("fixtures are for a local server only");
const email = process.env.PREVIEW_ADMIN_EMAIL || "admin@nasaem-platform.local";
const password = process.env.PREVIEW_ADMIN_PASSWORD || process.env.SEED_ADMIN_PASSWORD;
if (!password) throw new Error("PREVIEW_ADMIN_PASSWORD is required");
let cookie = "";
const call = async (method, path, body) => {
  const res = await fetch(API + path, { method, headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Origin: "http://localhost:3000", ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = res.headers.getSetCookie?.() || [];
  if (set.length) cookie = set.map((value) => value.split(";")[0]).join("; ");
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json.message || ""}`);
  return json.data;
};
const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const tolerate = async (label, work) => { try { await work(); console.log("ok  ", label); } catch (error) { console.log("skip", label, "—", error.message); } };

await call("POST", "/auth/login", { email, password });
for (const [code, amount, currency] of [["VISA_ETHIOPIA", "71", "USD"], ["VISA_UGANDA", "91", "USD"], ["VISA_SOUTH_SUDAN", "111", "USD"]]) await tolerate(code, () => call("POST", "/service-prices", { code, amount, currency }));
await tolerate("FAMILY_VISIT", () => call("POST", "/service-prices", { code: "FAMILY_VISIT", amount: "501", currency: "SAR", minAge: 0, maxAge: null }));
const visas = await call("GET", "/visa-types?limit=200");
for (const [code, basePrice] of [["VISA-EGYPT-CLEARANCE-BORDER", 81], ["VISA-EGYPT-CLEARANCE-AIR", 91]]) {
  const visa = visas.find((row) => row.code === code);
  if (visa) await tolerate(code, () => call("PATCH", `/visa-types/${visa.id}`, { pricingMode: "FIXED", basePrice, currency: "USD", priceUnit: "PER_TRAVELER", active: true }));
}
const services = await call("GET", "/services?limit=200");
for (const [code, basePrice] of [["SVC-UMRAH-VISA", 100], ["SVC-UMRAH-AIR", 200], ["SVC-UMRAH-SEA", 150]]) {
  const service = services.find((row) => row.code === code);
  if (service) await tolerate(code, () => call("PATCH", `/services/${service.id}`, { pricingMode: "FIXED", basePrice, currency: "SAR", priceUnit: "PER_TRAVELER", active: true }));
}
for (const currency of ["USD", "SAR", "SDG"]) await tolerate(`account ${currency}`, () => call("POST", "/payment-accounts", { name: `TEST ${currency}`, bankName: "TEST بنك تجريبي — لا تحوّل", accountName: "TEST", accountNumber: `TEST${currency}0001`, currency }));
const desk = await call("GET", "/ferries/desk");
const vessel = (key) => desk.vessels.find((row) => row.key === key);
for (const [key, direction, day, departureTime, classKey] of [["DALILA", "SUAKIN_JEDDAH", 10, "18:00", "FIRST_BED"], ["MONT_EXPRESS", "SUAKIN_JEDDAH", 10, "21:00", "PULLMAN_SEAT"], ["DALILA", "SUAKIN_JEDDAH", 13, "18:00", "FIRST_BED"], ["DALILA", "JEDDAH_SUAKIN", 12, "17:00", "FIRST_BED"]]) {
  const ship = vessel(key);
  if (!ship) { console.log("skip", key, desk.vessels.map((row) => row.key).join(",")); continue; }
  await tolerate(`fare ${key} ${classKey} ${direction}`, () => call("POST", "/ferries/desk/fares", { vesselId: ship.id, direction, classKey, adult: "301", child: "201", infant: "51", currency: "SAR", validFrom: inDays(0) }));
  await tolerate(`sailing ${key} +${day}`, () => call("POST", "/ferries/desk/sailings", { vesselId: ship.id, operatorId: desk.operators[0].id, direction, date: inDays(day), arriveBy: "14:00", departureTime }));
}
for (const [number, day] of [["TEST101", 15], ["TEST102", 16]]) await tolerate(`flight ${number}`, () => call("POST", "/flights", { airline: "TARCO", flightNumber: number, originCode: "PZU", originName: "بورتسودان", destinationCode: "JED", destinationName: "جدة", departureAt: `${inDays(day)}T08:00:00.000Z`, arrivalAt: `${inDays(day)}T10:00:00.000Z`, price: 100000, currency: "SDG", seatsAvailable: 9 }));
