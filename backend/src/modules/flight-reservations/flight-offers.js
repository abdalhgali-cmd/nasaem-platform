// The flights a customer may choose, from what is already stored: the
// agency's own inventory and the fares the airline monitors sent. A search
// never calls a supplier. A detail nobody recorded is null, never guessed.
import prisma from "../../config/database.js";
import { dayRange, localOf } from "../../utils/airport-time.js";
import { money, sum } from "../../utils/money.js";
import { parseDateOnly, todayInKhartoum } from "../egypt-clearance/egypt-approval-rules.js";
import { getCurrencyRates } from "../flights/flights.service.js";
import { botConfig } from "../whatsapp-bot/config.js";
import { PASSENGER_TYPES, isFresh, quoteFare } from "../whatsapp-bot/fare-quote.js";

const AIRLINES = { "3T": "تاركو للطيران", J4: "بدر للطيران", SD: "الخطوط الجوية السودانية" };
export const MAX_CALENDAR_DAYS = 92;
const addDays = (day, count) => new Date(new Date(`${day}T00:00:00.000Z`).getTime() + count * 86_400_000).toISOString().slice(0, 10);
const dateOf = (value) => new Date(value).toISOString().slice(0, 10);
const at = (day) => new Date(`${day}T00:00:00.000Z`);

/** "بورتسودان", "Port Sudan" or "PZU" → "PZU"; null when it names no airport. */
export async function airportCode(text) {
  const value = String(text || "").trim();
  if (/^[a-z]{3}$/i.test(value)) return value.toUpperCase();
  if (value.length < 2) return null;
  const same = { equals: value, mode: "insensitive" };
  const airport = await prisma.airport.findFirst({ where: { active: true, iataCode: { not: null }, OR: [{ nameAr: same }, { nameEn: same }, { cityAr: same }, { cityEn: same }] }, select: { iataCode: true } });
  return airport?.iataCode || null;
}

async function inventoryRows({ from, to, start, end, id = null }) {
  const rows = id
    ? await prisma.$queryRawUnsafe(`SELECT * FROM flight_inventory WHERE id = $1 AND active = true`, id)
    : await prisma.$queryRawUnsafe(`SELECT * FROM flight_inventory WHERE active = true AND UPPER(origin_code) = $1 AND UPPER(destination_code) = $2 AND departure_at >= $3 AND departure_at < $4 ORDER BY departure_at LIMIT 300`, from, to, start, end);
  return rows.filter((row) => new Date(row.departure_at) > new Date());
}
function inventoryOffer(row) {
  // What the ticket says: each time on the clock of its own airport.
  const leaves = localOf(row.departure_at, row.origin_code) || localOf(row.departure_at, "KRT");
  const lands = localOf(row.arrival_at, row.destination_code);
  const seat = row.price_sdg === null ? null : String(money(row.price_sdg));
  return {
    id: `inv:${row.id}`, source: "AGENCY", airlineCode: null, airline: row.airline_name, flightNumber: row.flight_number, from: String(row.origin_code || "").toUpperCase(), to: String(row.destination_code || "").toUpperCase(),
    date: leaves.date, departTime: leaves.time, arriveTime: lands?.time ?? null, arriveDate: lands?.date ?? null,
    durationMinutes: row.duration_minutes, stops: row.stops, connectionMinutes: null, baggage: row.baggage, cabin: row.cabin, conditions: null, seats: row.available_seats,
    // The inventory holds one seat price; an infant's fare is confirmed by staff.
    prices: { adult: seat, child: seat, infant: null }, currency: "SDG", priceUpdatedAt: row.updated_at,
  };
}

const flightKey = (fare) => ["fare", fare.airlineCode, fare.flightNumber || "-", fare.origin, fare.destination, dateOf(fare.departDate), fare.cabin || "-"].join("|");
async function pricing(now) {
  const [rates, rules] = await Promise.all([getCurrencyRates(), prisma.botMarginRule.findMany({ where: { active: true } })]);
  return { rates, rules, now, config: botConfig() };
}
function monitorOffers(fares, { rates, rules, now, config }) {
  const groups = Map.groupBy(fares, flightKey);
  return [...groups].flatMap(([id, rows]) => {
    const quote = (passengerType) => quoteFare(rows, rates, rules, { now, maxAgeHours: config.fareMaxAgeHours, defaultMarginPercent: config.defaultMarginPercent, passengerType });
    const [adult, child, infant] = PASSENGER_TYPES.map(quote);
    if (!adult.ok) return []; // stale, held for review or without a rate: not shown
    const usable = rows.filter((r) => r.available && isFresh(r, now, config.fareMaxAgeHours));
    const detail = (key) => usable.find((r) => r[key] !== null)?.[key] ?? null;
    const seats = usable.map((r) => r.seatsAvailable).filter((n) => n !== null);
    const [first] = rows;
    return [{
      id, source: "MONITOR", airlineCode: first.airlineCode, airline: AIRLINES[first.airlineCode] || first.airlineCode, flightNumber: first.flightNumber, from: first.origin, to: first.destination,
      date: dateOf(first.departDate), departTime: detail("departTime"), arriveTime: detail("arriveTime"), arriveDate: null, durationMinutes: detail("durationMinutes"), stops: detail("stops"), connectionMinutes: detail("connectionMinutes"),
      baggage: detail("baggage"), cabin: first.cabin, conditions: detail("conditions"), seats: seats.length ? Math.max(...seats) : null,
      prices: { adult: String(adult.sale.perTravelerSdg), child: child.ok ? String(child.sale.perTravelerSdg) : null, infant: infant.ok ? String(infant.sale.perTravelerSdg) : null }, currency: "SDG", priceUpdatedAt: adult.sale.observedAt,
    }];
  });
}

async function offersBetween({ from, to, start, days, now }) {
  const range = { start: at(start), end: at(addDays(start, days)) };
  const [rows, fares, context] = await Promise.all([
    inventoryRows({ from, to, ...dayRange(start, from, days) }),
    prisma.supplierFare.findMany({ where: { origin: from, destination: to, departDate: { gte: range.start, lt: range.end } }, take: 3000 }),
    pricing(now),
  ]);
  return [...rows.map(inventoryOffer), ...monitorOffers(fares, context)].sort((a, b) => Number(a.prices.adult ?? Infinity) - Number(b.prices.adult ?? Infinity));
}

/** The day's flights, and the nearest days that have any when it has none. */
export async function searchOffers({ from, to, date, now = new Date() }) {
  const today = todayInKhartoum(now);
  if (!parseDateOnly(date) || date < today) return { offers: [], alternatives: [] };
  const offers = await offersBetween({ from, to, start: date, days: 1, now });
  if (offers.length) return { offers, alternatives: [] };
  const start = addDays(date, -14) < today ? today : addDays(date, -14);
  const near = calendarOf(await offersBetween({ from, to, start, days: 29, now }));
  const distance = (day) => Math.abs(at(day) - at(date));
  return { offers, alternatives: near.sort((a, b) => distance(a.date) - distance(b.date)).slice(0, 5).sort((a, b) => a.date.localeCompare(b.date)) };
}
const calendarOf = (offers) => [...Map.groupBy(offers.filter((o) => o.prices.adult !== null), (o) => o.date)].map(([date, list]) => ({ date, from: String(Math.min(...list.map((o) => Number(o.prices.adult)))), currency: "SDG" }));
/** Days with flights and the lowest indicative adult fare. */
export async function offerCalendar({ from, to, start, days = 42, now = new Date() }) {
  const today = todayInKhartoum(now);
  const first = parseDateOnly(start || "") && start > today ? start : today;
  return calendarOf(await offersBetween({ from, to, start: first, days: Math.min(days, MAX_CALENDAR_DAYS), now })).sort((a, b) => a.date.localeCompare(b.date));
}

export async function findOffer(id, now = new Date()) {
  if (String(id).startsWith("inv:")) {
    const [row] = await inventoryRows({ id: String(id).slice(4) });
    return row ? inventoryOffer(row) : null;
  }
  const [kind, airlineCode, flightNumber, origin, destination, day, cabin] = String(id || "").split("|");
  if (kind !== "fare" || !parseDateOnly(day || "") || day < todayInKhartoum(now)) return null;
  const fares = await prisma.supplierFare.findMany({ where: { airlineCode, origin, destination, departDate: at(day), flightNumber: flightNumber === "-" ? null : flightNumber, cabin: cabin === "-" ? null : cabin }, take: 300 });
  return monitorOffers(fares, await pricing(now)).find((offer) => offer.id === id) || null;
}

/** adult (12+), child (2–11), infant (under 2) on the day of the flight. */
export function passengerCategory(birthDate, day) {
  const born = parseDateOnly(birthDate || "");
  const on = parseDateOnly(day || "");
  if (!born || !on || birthDate > day) return null;
  const age = on.year - born.year - (on.month < born.month || (on.month === born.month && on.day < born.day) ? 1 : 0);
  return age < 2 ? "infant" : age < 12 ? "child" : "adult";
}
/** Indicative total of the chosen flights; null when any fare is unknown. */
export function indicativeTotal(legs, travelers) {
  const parts = legs.flatMap((leg) => travelers.map((t) => leg.offer?.prices?.[passengerCategory(t.birthDate, leg.date)] ?? null));
  return parts.length && parts.every((p) => p !== null) ? { total: String(sum(parts)), currency: "SDG" } : null;
}
