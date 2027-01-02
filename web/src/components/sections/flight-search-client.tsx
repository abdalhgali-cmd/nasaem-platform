"use client";
/* eslint-disable react-hooks/set-state-in-effect -- debounced airport-suggestion lookup synchronizes with the public API. */
/* eslint-disable @next/next/no-img-element -- airline logos are served by the environment-specific backend asset endpoint. */

import * as React from "react";
import Link from "next/link";
import { CalendarDays, Check, Plus, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHero } from "@/components/sections/page-hero";
import { Container } from "@/components/container";
import { API_URL } from "@/lib/api-url";
import { arrange, durationText, flightView, freshText, listTools, nextDay, stopsText } from "@/lib/flight-list";
import { cn } from "@/lib/utils";
import { FlightBookingClient } from "@/components/sections/flight-booking-client";

type TripType = "ONE_WAY" | "ROUND_TRIP" | "MULTI_CITY";
type Leg = { from: string; to: string; departureDate: string };
type PassengerType = "ADULT" | "CHILD" | "INFANT";
type PassengerCounts = { adults: number; children: number; infants: number };
type PassengerPrice = { amount: number; currency: string };
type Flight = { id: string; source: "MANUAL" | "TRIP" | "MONITOR"; departureLocal?: { date: string; time: string } | null; arrivalLocal?: { date: string; time: string } | null; connectionMinutes?: number | null; priceUpdatedAt?: string; airline: string; flightNumber: string; origin: { code?: string | null; name: string }; destination: { code?: string | null; name: string }; departureAt: string; arrivalAt: string; durationMinutes?: number | null; stops: number; baggage?: string | null; fareRules?: string | null; passengerPrices?: Partial<Record<PassengerType, PassengerPrice>> | null; cabin?: string | null; price: number; currency: string; priceSdg?: number | null; fxRateToSdg?: number | null; airlineLogoKey?: string | null };

// GET /api/airports/search's public shape (backend/src/modules/airports/
// airports.service.js's PUBLIC_AIRPORT_SELECT).
type AirportSuggestion = {
  id: string;
  nameAr: string;
  nameEn: string | null;
  cityAr: string;
  cityEn: string | null;
  iataCode: string | null;
  icaoCode: string | null;
};

// Fares the airline monitors read (backend flight-offers.js). A detail they
// did not read stays empty; it is never filled in here.
type Offer = { id: string; source: string; airline: string; flightNumber: string | null; from: string; to: string; date: string; departTime: string | null; arriveTime: string | null; arriveDate?: string | null; connectionMinutes?: number | null; durationMinutes: number | null; stops: number | null; baggage: string | null; cabin: string | null; conditions: string | null; prices: { adult: string | null; child: string | null; infant: string | null }; currency: string; priceUpdatedAt: string };
type NearDay = { date: string; from: string; currency: string };
function offerFlight(o: Offer): Flight {
  const price = Number(o.prices.adult);
  const fares = { ADULT: o.prices.adult, CHILD: o.prices.child, INFANT: o.prices.infant };
  return { id: o.id, source: "MONITOR", airline: o.airline, flightNumber: o.flightNumber ?? "", origin: { code: o.from, name: o.from }, destination: { code: o.to, name: o.to }, departureAt: `${o.date}T${o.departTime ?? "00:00"}:00Z`, arrivalAt: "", departureLocal: { date: o.date, time: o.departTime ?? "" }, arrivalLocal: o.arriveTime ? { date: o.arriveDate ?? "", time: o.arriveTime } : null, connectionMinutes: o.connectionMinutes ?? null, durationMinutes: o.durationMinutes, stops: o.stops ?? -1, baggage: o.baggage, cabin: o.cabin, fareRules: o.conditions, price, currency: "SDG", priceSdg: price, priceUpdatedAt: o.priceUpdatedAt, passengerPrices: Object.fromEntries(Object.entries(fares).filter(([, v]) => v !== null).map(([k, v]) => [k, { amount: Number(v), currency: o.currency }])) };
}

function formatSdg(value?: number | null) { return value == null ? "السعر غير متاح" : `${new Intl.NumberFormat("ar-SD", { maximumFractionDigits: 2 }).format(value)} ج.س`; }
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="flex flex-col gap-2"><span className="text-xs font-bold text-muted-foreground">{label}</span>{children}</label>; }
const passengerLabels: Record<PassengerType, string> = { ADULT: "بالغ", CHILD: "طفل", INFANT: "رضيع" };
const sudanAirports = [{ code: "KRT", label: "الخرطوم" }, { code: "PZU", label: "بورتسودان" }, { code: "KSL", label: "كسلا" }];

function PassengerCounter({ label, hint, value, min, max, onChange }: { label: string; hint: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background p-3"><div><p className="text-sm font-black">{label}</p><p className="text-xs text-muted-foreground">{hint}</p></div><div className="flex items-center gap-2"><button type="button" aria-label={`إنقاص ${label}`} onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} className="size-9 rounded-lg border font-black disabled:opacity-40">−</button><output aria-label={`عدد ${label}`} className="w-6 text-center font-black">{value}</output><button type="button" aria-label={`زيادة ${label}`} onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} className="size-9 rounded-lg border font-black disabled:opacity-40">+</button></div></div>;
}

// Real-data autocomplete against the Airport directory (Platform 3.0 Phase
// 11) — searches Arabic/English name, city, IATA and ICAO in one query
// (airports.service.js's searchAirports). Selecting a suggestion fills the
// field with its IATA code (falling back to ICAO, then the Arabic name)
// since that's what flights.service.js's buildRouteWhere matches manual
// flights on (LOWER(origin_code) = LOWER($from)) — free typing still works
// exactly as before for anyone who doesn't use a suggestion.
function AirportField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [suggestions, setSuggestions] = React.useState<AirportSuggestion[]>([]);
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    const term = value.trim();
    if (term.length < 2) {
      setSuggestions([]);
      return;
    }
    let ignore = false;
    const timer = setTimeout(() => {
      fetch(`${API_URL}/airports/search?q=${encodeURIComponent(term)}&limit=8`)
        .then((res) => res.json())
        .then((payload) => {
          if (!ignore) setSuggestions(Array.isArray(payload?.data) ? payload.data : []);
        })
        .catch(() => {
          if (!ignore) setSuggestions([]);
        });
    }, 300);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [value]);

  function selectAirport(airport: AirportSuggestion) {
    onChange(airport.iataCode || airport.icaoCode || airport.nameAr);
    setOpen(false);
    setSuggestions([]);
  }

  return (
    <Field label={label}>
      <div className="relative">
        <input
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          autoComplete="off"
          className="h-13 w-full rounded-xl border-[1.5px] border-[#b9c7d6] bg-background px-3 text-base dark:border-border outline-none focus:border-primary"
          placeholder="المدينة أو رمز المطار"
        />
        {open && suggestions.length > 0 ? (
          <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-xl border border-border bg-card shadow-lg">
            {suggestions.map((airport) => (
              <li key={airport.id}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectAirport(airport)}
                  className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-start text-sm hover:bg-muted"
                >
                  <span className="font-bold text-foreground">
                    {airport.nameAr}
                    {airport.nameEn ? ` · ${airport.nameEn}` : ""}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {airport.cityAr}
                    {airport.iataCode ? ` · ${airport.iataCode}` : ""}
                    {airport.icaoCode ? ` / ${airport.icaoCode}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Field>
  );
}

/** Days that have flights, with the lowest indicative fare (stored data only). */
function FlightCalendar({ from, to, selected, onPick }: { from: string; to: string; selected: string; onPick: (date: string) => void }) {
  const [days, setDays] = React.useState<NearDay[]>([]);
  React.useEffect(() => {
    let ignore = false;
    const timer = setTimeout(() => {
      if (from.trim().length < 3 || to.trim().length < 3) return setDays([]);
      fetch(`${API_URL}/flights/booking/calendar?${new URLSearchParams({ from, to, days: "45" })}`).then((r) => (r.ok ? r.json() : null)).then((p) => { if (!ignore) setDays(p?.data?.days ?? []); }).catch(() => { if (!ignore) setDays([]); });
    }, 400);
    return () => { ignore = true; clearTimeout(timer); };
  }, [from, to]);
  if (!days.length) return null;
  return <div data-testid="flight-calendar"><p className="mb-2 text-xs font-bold text-muted-foreground">أيام فيها رحلات (أقل سعر مبدئي للبالغ)</p><div className="flex gap-2 overflow-x-auto pb-2">{days.map((day) => <button key={day.date} type="button" aria-pressed={selected === day.date} onClick={() => onPick(day.date)} className={cn("shrink-0 rounded-xl border px-3 py-2 text-center text-xs font-bold", selected === day.date ? "border-primary bg-primary/5" : "border-border")}><bdi dir="ltr">{day.date.slice(5)}</bdi><span className="mt-1 block text-muted-foreground">{Number(day.from).toLocaleString("en-US")}</span></button>)}</div></div>;
}

const dayName = (date: string) => (/^\d{4}-\d{2}-\d{2}$/.test(date) ? new Intl.DateTimeFormat("ar-SD", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`)) : date);
const toolClass = "h-12 w-full rounded-xl border-[1.5px] border-[#9aa0b4] bg-background px-3 text-base dark:border-border";

/** One leg's flights: the orders and filters its own data can answer, then a card for each. */
function FlightList({ flights, selectedId, onSelect }: { flights: Flight[]; selectedId?: string; onSelect: (flight: Flight) => void }) {
  const [show, setShow] = React.useState({ sort: "cheapest", direct: false, baggage: false, airline: "", part: "" });
  const views = flights.map((flight) => flightView(flight));
  const tools = listTools(views);
  const order = arrange(views, show);
  const select = (key: "sort" | "airline" | "part", label: string, rows: string[][], all?: string) => (rows.length > (all ? 0 : 1)
    ? <Field label={label}><select value={show[key]} onChange={(e) => setShow({ ...show, [key]: e.target.value })} className={toolClass}>{all ? <option value="">{all}</option> : null}{rows.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></Field> : null);
  const box = (key: "direct" | "baggage", label: string) => (tools[key] ? <label className="flex min-h-12 items-center gap-3 self-end text-sm font-bold"><input type="checkbox" checked={show[key]} onChange={(e) => setShow({ ...show, [key]: e.target.checked })} className="size-5 accent-primary" />{label}</label> : null);
  return (
    <div className="grid gap-4">
      {flights.length > 1 ? <div role="group" aria-label="ترتيب الرحلات وتصفيتها" className="grid gap-3 rounded-2xl border border-border bg-card p-4 empty:hidden sm:grid-cols-2 lg:grid-cols-4" data-testid="flight-tools">
        {select("sort", "الترتيب", tools.sorts)}{select("airline", "الشركة", tools.airlines.map((name) => [name, name]), "كل الشركات")}{select("part", "وقت الإقلاع", tools.parts as string[][], "أي وقت")}{box("direct", "المباشرة فقط")}{box("baggage", "الأمتعة مذكورة")}
      </div> : null}
      {order.length ? null : <p role="status" className="rounded-2xl border border-dashed p-5 text-sm">لا رحلة بهذه التصفية. غيّرها لترى البقية.</p>}
      {order.map((index: number) => { const flight = flights[index]; const view = views[index]; const selected = selectedId === flight.id; return (
        <article key={`${flight.source}-${flight.id}`} data-testid="flight-card" className={cn("grid gap-4 rounded-2xl border-[1.5px] bg-card p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_260px] lg:gap-8", selected ? "border-primary ring-2 ring-primary/20" : "border-border")}>
          <div className="grid content-start gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {flight.airlineLogoKey ? <img src={`${API_URL}/site-assets/${flight.airlineLogoKey}/file`} alt="" className="size-8 shrink-0 rounded bg-white object-contain" /> : null}
              <b className="text-lg text-primary dark:text-navy">{view.airline}</b><bdi className="text-sm text-muted-foreground">{view.flightNumber}</bdi>
              <span className="ms-auto text-xs text-muted-foreground">{flight.source === "MANUAL" ? "مخزون وكالة نسائم" : flight.source === "MONITOR" ? "سعر مبدئي من نظام الشركة" : "مزود الرحلات"}</span>
            </div>
            <p className="text-sm text-muted-foreground">{dayName(view.date)}</p>
            <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 text-center">
              <span><b className="block text-2xl text-navy sm:text-3xl"><bdi>{view.departTime || "—"}</bdi></b><span className="text-sm text-muted-foreground">{view.fromName}{view.fromName !== view.from ? <> <bdi>({view.from})</bdi></> : null}</span></span>
              <span className="grid gap-1.5"><span className="text-xs text-muted-foreground">{[durationText(view.minutes), stopsText(view.stops)].filter(Boolean).join(" · ")}</span><i aria-hidden="true" className="nx-flight-path" /></span>
              <span><b className="block text-2xl text-navy sm:text-3xl"><bdi>{view.arriveTime || "—"}</bdi>{nextDay(view) ? <sup aria-label="يصل في يوم لاحق" className="ms-1 text-xs text-[#8a5f00] dark:text-accent">{nextDay(view)}</sup> : null}</b><span className="text-sm text-muted-foreground">{view.toName}{view.toName !== view.to ? <> <bdi>({view.to})</bdi></> : null}</span></span>
            </div>
            {view.departTime && view.arriveTime ? null : <p className="text-sm text-muted-foreground">{view.departTime ? "وقت الوصول" : "الوقت"} يُؤكَّد مع الحجز.</p>}
            <ul className="grid gap-1 text-sm text-muted-foreground empty:hidden">{[view.connection && `مدة التوقف ${durationText(view.connection)}`, view.cabin && `الدرجة: ${view.cabin}`, view.baggage && `الأمتعة: ${view.baggage}`, view.conditions && `شروط السعر: ${view.conditions}`].filter(Boolean).map((fact) => <li key={fact as string}>{fact}</li>)}</ul>
          </div>
          <div className="grid content-center gap-2 border-t border-border pt-4 lg:border-s lg:border-t-0 lg:ps-6 lg:pt-0">
            <p className="text-2xl font-extrabold text-primary dark:text-navy">{flight.price.toLocaleString()} {flight.currency}</p>
            <p className="text-xs text-muted-foreground">سعر مبدئي{freshText(view.updatedAt) ? ` · ${freshText(view.updatedAt)}` : ""}</p>
            {flight.priceSdg != null && flight.currency !== "SDG" ? <p className="text-sm text-muted-foreground">يعادل {formatSdg(flight.priceSdg)}{flight.fxRateToSdg ? ` · صرف ${flight.fxRateToSdg}` : ""}</p> : null}
            {flight.passengerPrices ? <div className="grid gap-1 border-t border-border pt-2">{Object.entries(flight.passengerPrices).map(([type, fare]) => fare ? <p key={type} className="text-sm">{passengerLabels[type as PassengerType]}: {fare.amount.toLocaleString()} {fare.currency}</p> : null)}</div> : null}
            {flight.source === "TRIP" ? <p className="rounded-xl bg-muted p-3 text-center text-sm font-bold text-muted-foreground">للاطلاع فقط · غير قابلة للحجز المباشر</p>
              : <Button size="lg" className="w-full rounded-xl" variant={selected ? "primary" : "gold"} aria-pressed={selected} onClick={() => onSelect(flight)} disabled={flight.priceSdg == null}>{selected ? <><Check className="size-4" />تم الاختيار</> : flight.priceSdg == null ? "لا يتوفر تحويل معتمد" : "اختيار الرحلة"}</Button>}
          </div>
        </article>
      ); })}
      <p className="text-xs text-muted-foreground">كل وقت بتوقيت مطاره.</p>
    </div>
  );
}

export function FlightSearchClient() {
  const [tripType, setTripType] = React.useState<TripType>("ONE_WAY");
  const [passengers, setPassengers] = React.useState<PassengerCounts>({ adults: 1, children: 0, infants: 0 });
  const [legs, setLegs] = React.useState<Leg[]>([{ from: "بورتسودان", to: "جدة", departureDate: "" }]);
  const [returnDate, setReturnDate] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [results, setResults] = React.useState<Array<{ leg: number; manual: Flight[]; trip: Flight[] }>>([]);
  const [tripConfigured, setTripConfigured] = React.useState(false);
  const [selectedFlights, setSelectedFlights] = React.useState<Record<number, Flight>>({});
  const [showBooking, setShowBooking] = React.useState(false);
  const [nearDays, setNearDays] = React.useState<Record<number, NearDay[]>>({});
  const [searched, setSearched] = React.useState(false);
  const today = React.useMemo(() => new Date().toISOString().slice(0, 10), []);
  const travelers = passengers.adults + passengers.children + passengers.infants;

  function updateLeg(index: number, patch: Partial<Leg>) { setLegs((current) => current.map((leg, i) => i === index ? { ...leg, ...patch } : leg)); }
  function addLeg() { setLegs((current) => [...current, { from: current.at(-1)?.to ?? "", to: "", departureDate: "" }]); }
  function removeLeg(index: number) { setLegs((current) => current.length <= 1 ? current : current.filter((_, i) => i !== index)); }
  function selectFlight(leg: number, flight: Flight) { if (flight.priceSdg == null || flight.source === "TRIP") return; setSelectedFlights((current) => ({ ...current, [leg]: flight })); }
  function resetType(key: TripType) { setTripType(key); setError(""); setSelectedFlights({}); if (key !== "MULTI_CITY") setLegs((current) => [current[0]]); }
  const allLegsSelected = results.length > 0 && results.every((group) => Boolean(selectedFlights[group.leg]));
  const perPassengerPrice = Object.values(selectedFlights).reduce((sum, flight) => sum + Number(flight.priceSdg || 0), 0);
  const selectedList = Object.keys(selectedFlights).sort((a,b) => Number(a)-Number(b)).map((key) => selectedFlights[Number(key)]);

  async function search() {
    setError(""); setSelectedFlights({}); setSearched(false);
    if (legs.some((leg) => !leg.from || !leg.to || !leg.departureDate)) return setError("أكمل بيانات جميع قطاعات الرحلة أولاً.");
    if (legs.some((leg) => leg.from.trim().toLowerCase() === leg.to.trim().toLowerCase())) return setError("يجب أن يختلف مطار المغادرة عن مطار الوصول.");
    if (tripType === "ROUND_TRIP" && !returnDate) return setError("حدد تاريخ العودة.");
    if (tripType === "ROUND_TRIP" && returnDate < legs[0].departureDate) return setError("تاريخ العودة يجب أن يكون بعد تاريخ الذهاب.");
    if (legs.some((leg) => leg.departureDate < today)) return setError("لا يمكن البحث عن رحلة بتاريخ سابق.");
    if (legs.some((leg, index) => index > 0 && leg.departureDate < legs[index - 1].departureDate)) return setError("تواريخ القطاعات المتعددة يجب أن تكون بالترتيب.");
    if (passengers.infants > passengers.adults) return setError("يجب ألا يزيد عدد الرضع عن عدد البالغين.");
    setLoading(true);
    try {
      const params = new URLSearchParams({ tripType, travelers: String(travelers), adults: String(passengers.adults), children: String(passengers.children), infants: String(passengers.infants), from: legs[0].from, to: legs[0].to, date: legs[0].departureDate });
      if (tripType === "ROUND_TRIP") params.set("returnDate", returnDate);
      if (tripType === "MULTI_CITY") params.set("legs", JSON.stringify(legs));
      const response = await fetch(`${API_URL}/flights/search?${params.toString()}`);
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.message || "تعذر البحث عن الرحلات");
      // The stored monitor fares of each leg, and the nearest days when a leg has none.
      const wanted = tripType === "ROUND_TRIP" ? [legs[0], { from: legs[0].to, to: legs[0].from, departureDate: returnDate }] : legs;
      const stored = await Promise.all(wanted.map((leg) => fetch(`${API_URL}/flights/booking/offers?${new URLSearchParams({ from: leg.from, to: leg.to, date: leg.departureDate })}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
      const groups = ((payload.legs ?? []) as Array<{ leg: number; manual: Flight[]; trip: Flight[] }>).map((group, index) => ({ ...group, manual: [...group.manual, ...((stored[index]?.data?.offers ?? []) as Offer[]).filter((o) => o.source === "MONITOR").map(offerFlight)] }));
      setNearDays(Object.fromEntries(stored.map((s, index) => [index + 1, s?.data?.alternatives ?? []])));
      setResults(groups); setTripConfigured(Boolean(payload.tripConfigured)); setSearched(true);
    } catch (err) { setResults([]); setError(err instanceof Error ? err.message : "حدث خطأ أثناء البحث"); } finally { setLoading(false); }
  }

  return <>
    <PageHero eyebrow="حجز الطيران" breadcrumb="تذاكر الطيران" title="ابحث عن رحلتك" description="الأسعار هنا مبدئية من مخزون الوكالة أو المزود المفعّل. يؤكد الموظف السعر والمقاعد، ولا تدفع قبل موافقتك." />
    <section className="bg-section py-8"><Container><div className="rounded-3xl border border-border bg-card p-4 sm:p-6">
      <div role="group" aria-label="نوع الرحلة" className="grid grid-cols-3 gap-1 rounded-2xl bg-section p-1">{([["ONE_WAY", "ذهاب فقط"], ["ROUND_TRIP", "ذهاب وعودة"], ["MULTI_CITY", "مدن متعددة"]] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={tripType === key} onClick={() => resetType(key)} className={`min-h-12 rounded-xl px-2 text-sm font-bold transition ${tripType === key ? "bg-card text-primary shadow-sm ring-2 ring-primary dark:text-secondary" : "text-muted-foreground hover:text-foreground"}`}>{label}</button>)}</div>
      <div className="mt-5 space-y-4">
        <div className="flex flex-wrap items-center gap-2"><span className="text-xs font-bold text-muted-foreground">مطارات سودانية:</span>{sudanAirports.map((airport) => <button key={airport.code} type="button" onClick={() => updateLeg(0, { from: airport.code })} className="rounded-full border border-border px-3 py-1.5 text-xs font-bold hover:border-primary">{airport.label} · {airport.code}</button>)}</div>
        {legs.map((leg, index) => <div key={index} className="rounded-2xl border border-border p-4">{tripType === "MULTI_CITY" ? <div className="mb-3 text-xs font-black text-primary">القطاع {index + 1}</div> : null}<div className="grid gap-4 md:grid-cols-3"><AirportField label="من" value={leg.from} onChange={(value) => updateLeg(index, { from: value })} /><AirportField label="إلى" value={leg.to} onChange={(value) => updateLeg(index, { to: value })} /><Field label="تاريخ السفر"><div className="relative"><CalendarDays className="absolute right-3 top-3.5 size-4 text-muted-foreground" /><input type="date" min={index ? legs[index - 1].departureDate || today : today} value={leg.departureDate} onChange={(e) => updateLeg(index, { departureDate: e.target.value })} className="h-11 w-full rounded-xl border border-border bg-background px-9 text-sm outline-none focus:border-primary" /></div></Field></div>{tripType === "MULTI_CITY" && legs.length > 1 ? <button type="button" onClick={() => removeLeg(index)} className="mt-3 text-xs font-bold text-destructive">حذف القطاع</button> : null}</div>)}
        <FlightCalendar from={legs[0].from} to={legs[0].to} selected={legs[0].departureDate} onPick={(date) => updateLeg(0, { departureDate: date })} />
        {tripType === "ROUND_TRIP" ? <Field label="تاريخ العودة"><input type="date" min={legs[0].departureDate || today} value={returnDate} onChange={(e) => setReturnDate(e.target.value)} className="h-13 w-full rounded-xl border-[1.5px] border-[#b9c7d6] bg-background px-3 text-base dark:border-border outline-none focus:border-primary" /></Field> : null}
        <div><div className="mb-2 flex items-center gap-2 text-xs font-bold text-muted-foreground"><Users className="size-4" />المسافرون · {travelers}</div><div className="grid gap-2 sm:grid-cols-3"><PassengerCounter label="البالغون" hint="12 سنة فأكثر" value={passengers.adults} min={1} max={9 - passengers.children - passengers.infants} onChange={(adults) => setPassengers((current) => ({ ...current, adults }))} /><PassengerCounter label="الأطفال" hint="من 2 إلى 11 سنة" value={passengers.children} min={0} max={9 - passengers.adults - passengers.infants} onChange={(children) => setPassengers((current) => ({ ...current, children }))} /><PassengerCounter label="الرضع" hint="أقل من سنتين" value={passengers.infants} min={0} max={Math.min(passengers.adults, 9 - passengers.adults - passengers.children)} onChange={(infants) => setPassengers((current) => ({ ...current, infants }))} /></div></div>
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">{tripType === "MULTI_CITY" ? <Button type="button" variant="outline" onClick={addLeg}><Plus className="size-4" />إضافة قطاع</Button> : <span />}<Button type="button" variant="gold" size="lg" onClick={search} disabled={loading}><Search className="size-4" />{loading ? "جاري البحث..." : "بحث عن الرحلات"}</Button></div>
        {error ? <p className="rounded-xl bg-destructive/10 p-3 text-sm font-bold text-destructive">{error}</p> : null}
      </div>
    </div></Container></section>
    {searched && Object.values(nearDays).some((days) => days.length) ? <section className="pb-8"><Container><div className="rounded-3xl border border-border bg-card p-5" data-testid="near-days"><h2 className="font-black">أقرب الأيام المتاحة</h2>{Object.entries(nearDays).filter(([, days]) => days.length).map(([leg, days]) => <div key={leg} className="mt-3 flex flex-wrap items-center gap-2 text-sm">{results.length > 1 ? <b>{leg === "1" ? "الذهاب:" : tripType === "ROUND_TRIP" ? "العودة:" : `القطاع ${leg}:`}</b> : null}{days.map((day) => <button key={day.date} type="button" className="rounded-xl border border-border px-3 py-2 font-bold hover:border-primary" onClick={() => { if (tripType === "ROUND_TRIP" && leg === "2") setReturnDate(day.date); else updateLeg(Number(leg) - 1, { departureDate: day.date }); setSearched(false); setResults([]); setNearDays({}); }}><bdi dir="ltr">{day.date}</bdi> · من {Number(day.from).toLocaleString("en-US")} {day.currency}</button>)}</div>)}<p className="mt-2 text-xs text-muted-foreground">اختر يومًا ثم ابحث من جديد. الأسعار مبدئية.</p></div></Container></section> : null}
    {searched && !results.some((group) => group.manual.length || group.trip.length) ? <section className="pb-20"><Container><div className="rounded-3xl border border-border bg-card p-8 text-center"><h2 className="text-xl font-black">لا توجد رحلات موثقة لهذه الرحلة حاليًا</h2><p className="mt-2 text-sm text-muted-foreground">جرّب تاريخًا آخر. لن نعرض سعرًا أو توفرًا غير وارد من المصدر.</p></div></Container></section> : null}
    {results.some((group) => group.manual.length || group.trip.length) ? <section className="pb-20"><Container>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold text-muted-foreground">نتائج البحث</p><h2 className="mt-1 text-2xl font-black">الرحلات المتاحة</h2></div></div>
      {!tripConfigured ? <p className="mb-5 text-sm text-muted-foreground">هذه الرحلات مسجلة لدى الوكالة. إن لم تجد ما يناسبك فأرسل طلبك ويتحقق الموظف من بقية الرحلات.</p> : null}
      <div className="space-y-8">{results.map((group) => { const flights = [...group.manual, ...group.trip]; const groupLabel = tripType === "ROUND_TRIP" ? (group.leg === 1 ? "رحلة الذهاب" : "رحلة العودة") : results.length > 1 ? `القطاع ${group.leg}` : "الرحلة"; return <div key={group.leg}><div className="mb-3 flex items-center justify-between"><h3 className="text-base font-black">{groupLabel}</h3>{selectedFlights[group.leg] ? <span className="text-xs font-black text-emerald-600">✓ تم الاختيار</span> : null}</div>{flights.length ? <FlightList flights={flights} selectedId={selectedFlights[group.leg]?.id} onSelect={(flight) => selectFlight(group.leg, flight)} /> : <p className="rounded-2xl border border-dashed p-5 text-sm text-muted-foreground">لا توجد نتيجة موثقة لهذا القطاع.</p>}</div>; })}</div>
      {allLegsSelected ? <div className="sticky bottom-4 z-10 mt-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card p-4 shadow-xl"><div><p className="text-xs font-bold text-muted-foreground">القطاعات المختارة</p><p className="font-black">{selectedList.length} {selectedList.length === 1 ? "رحلة" : "رحلات"} · {formatSdg(perPassengerPrice)} للمسافر</p>{passengers.infants > 0 ? <p className="mt-1 text-xs font-bold text-amber-700">الحجز مع رضيع يُسعَّر من فريق نسائم ولا يتم مباشرة من الموقع.</p> : <p className="mt-1 text-xs text-muted-foreground" data-testid="flight-search-total">الإجمالي لـ {travelers} {travelers === 1 ? "مسافر" : "مسافرين"}: {formatSdg(perPassengerPrice * travelers)}</p>}</div>{passengers.infants > 0 ? <Link href="/contact" className="inline-flex h-12 items-center rounded-xl bg-secondary px-6 text-sm font-black text-secondary-foreground">تواصل مع فريق نسائم</Link> : null}{passengers.infants > 0 ? <Button variant="gold" size="lg" onClick={() => setShowBooking(true)}>أرسل طلبًا يشمل الرضيع</Button> : <Button variant="gold" size="lg" onClick={() => setShowBooking(true)}>متابعة إلى بيانات المسافرين</Button>}</div> : null}
    </Container></section> : null}
    {showBooking ? <FlightBookingClient flights={selectedList} passengerCounts={passengers} travelDate={legs[0].departureDate} onClose={() => setShowBooking(false)} /> : null}
  </>;
}
