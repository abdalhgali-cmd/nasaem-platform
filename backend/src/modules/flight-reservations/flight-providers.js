// The one contract every airline source implements, and what is actually
// connected. No supplier publishes an API to the agency today, so the live
// adapters declare what they need and refuse to be used; the manual provider
// (an authorized employee in the airline's own system) is the working one.
//
// provider: {
//   code, label, airlineCodes,
//   capabilities: { schedule, reserve, ticket },
//   connected(env) → bool,          a verified link, not a hope
//   requirements: [text],           what a live link needs
//   fetchSchedule({ origin, destination, from, days }) → [fare]  (fare-store.js shape)
//   reserve({ operationKey, legs, passengers }) → { state: "CONFIRMED", pnr, deadline, total, currency } | { state: "FAILED", reason } | throws (outcome unknown)
//   findReservation({ operationKey }) → the same, or null when it was never made
// }
const providers = new Map();
export function registerFlightProvider(provider) {
  providers.set(provider.code, Object.freeze({ airlineCodes: [], requirements: [], ...provider }));
}
export const flightProvider = (code) => providers.get(code) || null;
export const flightProviders = () => [...providers.values()];
export const providerFor = (airlineCode, capability, env = process.env) =>
  flightProviders().find((p) => p.capabilities[capability] && p.airlineCodes.includes(airlineCode) && p.connected(env)) || null;

const NOT_CONNECTED = { connected: () => false, capabilities: { schedule: false, reserve: false, ticket: false } };
const refuse = (label) => async () => { throw new Error(`${label}: no verified integration`); };
const planned = (code, label, airlineCodes, requirements) => registerFlightProvider({ ...NOT_CONNECTED, code, label, airlineCodes, requirements, fetchSchedule: refuse(label), reserve: refuse(label), findReservation: refuse(label) });

planned("TARCO", "تاركو للطيران", ["3T"], ["واجهة رسمية أو تفويض مكتوب من تاركو للحجز الآلي", "حساب وكالة مخصص للربط بصلاحيات محدودة", "بيئة اختبار من الشركة", "حدود الطلبات المسموحة ومهلة الحجز المبدئي"]);
planned("BADR", "بدر للطيران", ["J4"], ["واجهة رسمية أو تفويض مكتوب من بدر للحجز الآلي", "حساب وكالة مخصص للربط", "بيئة اختبار من الشركة"]);
planned("GNS", "نظام GNS", [], ["عقد وصول إلى GNS وشركات الطيران المتاحة فيه", "بيانات دخول للربط وبيئة اختبار"]);
planned("TRIPSTACK", "نظام TripStack", [], ["عقد توزيع مع TripStack", "بيانات دخول للربط وبيئة اختبار", "شروط إعادة البيع والاسترداد"]);
registerFlightProvider({ code: "MANUAL", label: "موظف حجز الطيران", connected: () => true, capabilities: { schedule: false, reserve: false, ticket: false }, requirements: [] });
