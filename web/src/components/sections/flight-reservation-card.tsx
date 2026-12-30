"use client";

import * as React from "react";
import { Loader2, Plane, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api-url";
import { customerErrorMessage } from "@/lib/network-error";

// The preliminary reservation of a flight request (backend
// flight-reservations/). The server decides when payment is open; this shows
// why, counts down to the airline's deadline and asks for a new check.
type Offer = { id: string; airline: string; flightNumber: string | null; date: string; departTime: string | null; baggage: string | null; prices: { adult: string | null }; currency: string } | null;
export type FlightLeg = { from: string; to: string; date: string; offer: Offer };
export type FlightReservation = {
  state: string; stateText: string; legs: FlightLeg[]; pnr: string | null; deadline: string | null; paymentOpen: boolean; paymentLock: string | null;
  indicative: { total: string; currency: string } | null; previousPrice: { total: string; currency: string } | null; price: { total: string; currency: string } | null;
  canRevalidate: boolean; canReselect: boolean; tickets: { number: string; travelers: string[] }[];
  status?: string | null; provider?: string; reviewReason?: string | null;
};
type Alternatives = { from: string; to: string; date: string; offers: NonNullable<Offer>[]; alternatives: { date: string; from: string; currency: string }[] }[];
const amount = (p: { total: string; currency: string }) => `${Number(p.total).toLocaleString("en-US")} ${p.currency}`;

function useCountdown(deadline: string | null) {
  const [left, setLeft] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!deadline) return;
    const tick = () => setLeft(Math.max(0, new Date(deadline).getTime() - Date.now()));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);
  if (!deadline || left === null) return null;
  const two = (n: number) => String(n).padStart(2, "0");
  return { over: left === 0, days: Math.floor(left / 86_400_000), text: `${two(Math.floor(left / 3_600_000) % 24)}:${two(Math.floor(left / 60_000) % 60)}:${two(Math.floor(left / 1000) % 60)}` };
}

export function FlightLegs({ legs, booked = false }: { legs: FlightLeg[]; booked?: boolean }) {
  return <ul className="mt-2 grid gap-1 text-xs">{legs.map((leg, i) => <li key={i}><b><bdi dir="ltr">{leg.from} → {leg.to}</bdi></b> · <bdi dir="ltr">{leg.date}</bdi>{leg.offer ? ` · ${leg.offer.airline}${leg.offer.flightNumber ? ` ${leg.offer.flightNumber}` : ""}${leg.offer.departTime ? ` · ${leg.offer.departTime}` : " · الوقت يُؤكَّد مع الحجز"}${leg.offer.baggage ? ` · الأمتعة ${leg.offer.baggage}` : ""}` : booked ? " · حجزتها الوكالة" : " · تقترح الوكالة الرحلة"}</li>)}</ul>;
}

export function FlightReservationCard({ requestId, flight, onActionComplete }: { requestId: string; flight: FlightReservation; onActionComplete: () => Promise<void> }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [options, setOptions] = React.useState<Alternatives | null>(null);
  const [chosen, setChosen] = React.useState<Record<number, string>>({});
  const clock = useCountdown(["AWAITING_PAYMENT", "RESERVED"].includes(flight.state) ? flight.deadline : null);
  const base = `${API_URL}/tracking/requests/${encodeURIComponent(requestId)}/flight`;
  async function run(work: () => Promise<Response>, then: (payload: { data?: unknown }) => Promise<void> | void) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await work();
      const payload = await res.json().catch(() => null);
      if (!res.ok || payload?.success === false) throw new Error(payload?.message || "تعذّر حفظ طلبك");
      await then(payload);
    } catch (err) {
      setError(customerErrorMessage(err, "تعذّر حفظ طلبك، حاول مرة أخرى"));
    } finally {
      setBusy(false);
    }
  }
  const post = (path: string, body: object = {}) => run(() => fetch(`${base}/${path}`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), async () => { setOptions(null); await onActionComplete(); });
  const legs = options?.map((leg, i) => { const offer = leg.offers.find((o) => o.id === chosen[i]); return offer ? { from: leg.from, to: leg.to, date: offer.date, offerId: offer.id } : { from: leg.from, to: leg.to, date: leg.date, offerId: null }; });
  return (
    <section className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-3 text-sm min-[400px]:p-4" data-testid="flight-reservation" data-state={flight.state} aria-label="حجز الطيران">
      <h4 className="flex items-center gap-2 font-bold"><Plane className="size-4 text-primary" />{flight.stateText}</h4>
      <FlightLegs legs={flight.legs} booked={Boolean(flight.pnr)} />
      {flight.pnr ? <p className="mt-2 text-xs">مرجع الحجز (PNR): <bdi dir="ltr" className="font-mono font-bold">{flight.pnr}</bdi>{flight.state === "TICKETED" ? "" : " — ليس تذكرة بعد."}</p> : null}
      {flight.previousPrice && flight.price ? <p className="mt-2 rounded-lg bg-amber-500/10 p-2 text-xs" data-testid="flight-price-change">تغيّر السعر عند الحجز: كان <bdi dir="ltr" className="line-through">{amount(flight.previousPrice)}</bdi> وأصبح <bdi dir="ltr" className="font-bold">{amount(flight.price)}</bdi>. وافق عليه أولًا ليُفتح الدفع.</p>
        : flight.price ? <p className="mt-2 text-xs">السعر المؤكد: <bdi dir="ltr" className="font-bold">{amount(flight.price)}</bdi></p>
          : flight.indicative ? <p className="mt-2 text-xs text-muted-foreground">السعر المبدئي <bdi dir="ltr">{amount(flight.indicative)}</bdi>، ويُؤكَّد قبل الدفع.</p> : null}
      {clock ? <p className="mt-2 flex items-center gap-2 text-xs font-bold" data-testid="flight-countdown"><Timer className="size-4 shrink-0" />{clock.over ? "انتهت مهلة الدفع. حدّث الصفحة." : <span>تنتهي مهلة الدفع بعد {clock.days ? `${clock.days} يوم و ` : ""}<bdi dir="ltr" className="font-mono">{clock.text}</bdi></span>}</p> : null}
      {flight.paymentLock ? <p className="mt-2 text-xs text-muted-foreground">{flight.paymentLock}</p> : null}
      {flight.tickets.map((t) => <p key={t.number} className="mt-1 text-xs">تذكرة {t.travelers.join("، ")}: <bdi dir="ltr" className="font-mono font-bold">{t.number}</bdi></p>)}
      <div className="mt-3 flex flex-wrap gap-2">
        {flight.canRevalidate ? <Button type="button" size="sm" variant="gold" disabled={busy} onClick={() => void post("revalidate")}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}أعد التحقق من السعر والمقاعد</Button> : null}
        {flight.canReselect && !options ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(() => fetch(`${base}/alternatives`, { credentials: "include" }), (p) => setOptions((p.data as { legs: Alternatives }).legs))}>اختيار رحلة بديلة</Button> : null}
      </div>
      {options ? (
        <div className="mt-3 grid gap-3 rounded-lg border border-border bg-background p-3 text-xs" data-testid="flight-alternatives">
          {options.map((leg, i) => (
            <fieldset key={i} className="grid gap-2"><legend className="font-bold"><bdi dir="ltr">{leg.from} → {leg.to}</bdi></legend>
              {leg.offers.map((o) => <label key={o.id} className="flex items-center gap-2"><input type="radio" name={`leg-${i}`} className="size-4 accent-primary" checked={chosen[i] === o.id} onChange={() => setChosen({ ...chosen, [i]: o.id })} />{o.airline} {o.flightNumber} · <bdi dir="ltr">{o.date}</bdi>{o.departTime ? ` · ${o.departTime}` : ""}{o.prices.adult ? <> · <bdi dir="ltr">{Number(o.prices.adult).toLocaleString("en-US")} {o.currency}</bdi></> : null}</label>)}
              {leg.alternatives.map((d) => <Button key={d.date} type="button" size="sm" variant="outline" disabled={busy} className="w-fit" onClick={() => void run(() => fetch(`${API_URL}/flights/booking/offers?${new URLSearchParams({ from: leg.from, to: leg.to, date: d.date })}`), (p) => setOptions(options.map((x, k) => (k === i ? { ...x, date: d.date, offers: (p.data as { offers: NonNullable<Offer>[] }).offers, alternatives: [] } : x))))}><bdi dir="ltr">{d.date}</bdi> · من {Number(d.from).toLocaleString("en-US")} {d.currency}</Button>)}
              {!leg.offers.length && !leg.alternatives.length ? <p className="text-muted-foreground">لا رحلات مسجلة قريبة؛ تقترح الوكالة البديل.</p> : null}
            </fieldset>
          ))}
          <Button type="button" size="sm" variant="gold" className="w-fit" disabled={busy || !Object.keys(chosen).length} onClick={() => void post("reselect", { legs })}>اطلب حجز هذه الرحلة</Button>
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p> : null}
    </section>
  );
}
