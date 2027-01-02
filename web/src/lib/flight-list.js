// The flights a search returned: how each is read, and the orders and filters
// that the returned data can really answer. A detail the source did not give
// is said to be missing or left out; nothing is filled in here. The website
// uses an identical copy (web/src/lib/flight-list.js).
const arabic = (value) => String(value).replace(/\d/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[digit]);

/** One shape for the agency's own flight (origin: {code, name}) and an airline-monitor offer (from: "PZU"). */
export function flightView(raw) {
  const own = typeof raw.origin === "object" && raw.origin;
  const given = own ? raw.departureLocal : { date: raw.date, time: raw.departTime };
  const arrival = own ? raw.arrivalLocal : raw.arriveTime ? { date: raw.arriveDate || "", time: raw.arriveTime } : null;
  const iso = String(raw.departureAt || "");
  return {
    airline: raw.airline || "", flightNumber: raw.flightNumber || "",
    from: own ? raw.origin.code || raw.origin.name : raw.from, to: own ? raw.destination.code || raw.destination.name : raw.to,
    fromName: own ? raw.origin.name : raw.from, toName: own ? raw.destination.name : raw.to,
    date: given?.date || iso.slice(0, 10), departTime: given?.time || "", arriveDate: arrival?.date || "", arriveTime: arrival?.time || "",
    minutes: Number(raw.durationMinutes) > 0 ? Number(raw.durationMinutes) : null,
    stops: Number.isInteger(raw.stops) && raw.stops >= 0 ? raw.stops : null, connection: Number(raw.connectionMinutes) > 0 ? Number(raw.connectionMinutes) : null,
    baggage: raw.baggage || "", cabin: raw.cabin || "", conditions: raw.conditions || raw.fareRules || "",
    price: Number(own ? raw.priceSdg ?? raw.price : raw.prices?.adult ?? raw.price) || null, updatedAt: raw.priceUpdatedAt || "",
  };
}
export const durationText = (minutes) => (minutes ? [Math.floor(minutes / 60) ? `${arabic(Math.floor(minutes / 60))} س` : "", minutes % 60 ? `${arabic(minutes % 60)} د` : ""].filter(Boolean).join(" ") : "");
export const stopsText = (stops) => (stops === null ? "" : stops === 0 ? "مباشرة" : stops === 1 ? "توقف واحد" : stops === 2 ? "توقفان" : `${arabic(stops)} توقفات`);
export function freshText(updatedAt, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(updatedAt)) / 60_000);
  if (!updatedAt || Number.isNaN(minutes) || minutes < 0) return "";
  if (minutes < 60) return "حُدّث السعر خلال الساعة الماضية";
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `حُدّث السعر قبل ${hours === 1 ? "ساعة" : hours === 2 ? "ساعتين" : `${arabic(hours)} ${hours < 11 ? "ساعات" : "ساعة"}`}` : `حُدّث السعر قبل ${arabic(Math.floor(hours / 24))} أيام`;
}
const PARTS = { morning: ["صباحًا (قبل ١٢)", (time) => time < "12:00"], evening: ["بعد الظهر والمساء", (time) => time >= "12:00"] };
const differ = (values) => new Set(values.filter((value) => value !== null && value !== "")).size > 1;

/** Only the orders and filters that change something for these flights. */
export function listTools(views) {
  const airlines = [...new Set(views.map((view) => view.airline).filter(Boolean))];
  return {
    sorts: [["cheapest", "الأقل سعرًا"], ...(differ(views.map((view) => view.minutes)) ? [["fastest", "الأقصر مدة"]] : []), ...(differ(views.map((view) => view.departTime)) ? [["earliest", "الأبكر إقلاعًا"]] : [])],
    direct: views.some((view) => view.stops === 0) && views.some((view) => view.stops !== 0),
    baggage: views.some((view) => view.baggage) && views.some((view) => !view.baggage),
    airlines: airlines.length > 1 ? airlines : [],
    parts: Object.entries(PARTS).every(([, [, inside]]) => views.some((view) => view.departTime && inside(view.departTime))) ? Object.entries(PARTS).map(([key, [label]]) => [key, label]) : [],
  };
}
const last = (value) => (value === null || value === "" ? Infinity : value);
/** The positions of the flights to show, in order. Unknown values come last, never first. */
export function arrange(views, { sort = "cheapest", direct = false, baggage = false, airline = "", part = "" } = {}) {
  const value = { cheapest: (view) => last(view.price), fastest: (view) => last(view.minutes), earliest: (view) => (view.departTime ? Number(view.departTime.replace(":", "")) : Infinity) }[sort];
  const compare = (a, b) => (a === b ? 0 : a < b ? -1 : 1);
  return views.map((view, index) => ({ view, index }))
    .filter(({ view }) => (!direct || view.stops === 0) && (!baggage || view.baggage) && (!airline || view.airline === airline) && (!part || (view.departTime && PARTS[part][1](view.departTime))))
    .sort((a, b) => compare(value(a.view), value(b.view)) || compare(last(a.view.price), last(b.view.price)) || a.index - b.index).map(({ index }) => index);
}
/** «+١» beside an arrival on a later date. */
export const nextDay = (view) => { const days = view.arriveDate && view.date ? Math.round((Date.parse(view.arriveDate) - Date.parse(view.date)) / 86_400_000) : 0; return days > 0 ? `+${arabic(days)}` : ""; };
