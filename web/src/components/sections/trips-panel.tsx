"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock, Download, FileText, Loader2, UserRound } from "lucide-react";
import { ServiceArt } from "@/components/site-photo";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api-url";
import { customerAuthHeaders } from "@/lib/customer-api";
import { readCustomerToken } from "@/lib/customer-session";
import { FILE_GROUPS, TRIP_ART, TRIP_EMPTY, TRIP_TABS, countdownText, filePath, legFacts, placeText, tripDay, warningText } from "@/lib/trips-view";
import { cn } from "@/lib/utils";

type Clocked = { date: string; time: string };
type Leg = { from: string; to: string; date: string; departTime: string | null; arriveDate: string | null; arriveTime: string | null; startsAt: string | null; carrier: string | null; vehicle: string | null; number: string | null; [key: string]: unknown };
export type TravelFile = { id: string | null; requestId: string; service: string; type: string; label: string; fileName: string; mimeType: string; travelers: string[] };
type Trip = { id: string; kind: "FLIGHT" | "FERRY" | "UMRAH"; state: string; title: string; service: string; confirmed: boolean; roundTrip: boolean; statusText: string; reference: string | null; startsAt: string; legs: Leg[]; tickets: { number: string; travelers: string[] }[]; travelers: string[]; files: TravelFile[]; warnings: { code: string }[]; departure: Clocked | null; comeBack: Clocked | null; program?: { title: string; kind: string; at: Clocked; place: string | null }[]; facts?: [string, string][]; notes?: string | null };
type Places = Record<string, { city: string; name: string }>;
type Channel = "customer" | "tracking";

async function read<T>(channel: Channel, path: string): Promise<{ status: number; data: T | null; message?: string }> {
  const res = await fetch(`${API_URL}/${channel}/${path}`, { credentials: "include", cache: "no-store", headers: channel === "customer" ? customerAuthHeaders() : {} });
  const payload = await res.json().catch(() => null);
  return { status: res.status, data: res.ok ? payload?.data ?? null : null, message: payload?.message };
}

function FileRow({ file, channel }: { file: TravelFile; channel: Channel }) {
  const [state, setState] = React.useState<"" | "busy" | "failed">("");
  // Fetched with the customer's own session; its address opens for nobody else.
  async function open() {
    setState("busy");
    try {
      const res = await fetch(`${API_URL}${filePath(channel, file)}`, { credentials: "include", headers: channel === "customer" ? customerAuthHeaders() : {} });
      if (!res.ok) throw new Error();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await res.blob());
      link.download = file.fileName || file.label;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      setState("");
    } catch { setState("failed"); }
  }
  return (
    <button type="button" onClick={open} disabled={state === "busy"} className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-start text-primary transition hover:border-primary dark:text-navy">
      <FileText className="size-6 shrink-0" aria-hidden="true" />
      <span className="grid min-w-0 flex-1 [overflow-wrap:anywhere]"><b>{file.label}</b><span className="text-sm text-muted-foreground">{state === "failed" ? "تعذّر تنزيل الملف. أعد المحاولة." : [file.travelers.join("، "), file.service].filter(Boolean).join(" · ")}</span></span>
      {state === "busy" ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <Download className="size-5 shrink-0" aria-hidden="true" />}
    </button>
  );
}

const route = (trip: Trip, places: Places) => (trip.legs.length ? `${placeText(trip.legs[0].from, places)} ← ${placeText((trip.roundTrip ? trip.legs[0] : trip.legs.at(-1)!).to, places)}` : trip.title);
const StateLine = ({ trip }: { trip: Trip }) => <p className={cn("flex items-center gap-2 font-semibold", trip.confirmed ? "text-success" : "text-[#8a5f00] dark:text-accent")}>{trip.confirmed ? <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" /> : <Clock className="size-5 shrink-0" aria-hidden="true" />}{trip.statusText}</p>;

function Stop({ title, small, lines, last }: { title: React.ReactNode; small: string; lines: React.ReactNode[]; last?: boolean }) {
  return (
    <li className="relative grid grid-cols-[20px_minmax(0,1fr)] gap-3 pb-5 last:pb-0">
      {last ? null : <span aria-hidden="true" className="absolute start-[8px] top-3 -bottom-2 w-0.5 bg-[#c5c9d4] dark:bg-border" />}
      <span aria-hidden="true" className={cn("relative mt-1.5 size-4.5 rounded-full border-3 border-card bg-primary ring-2", last ? "ring-accent" : "ring-primary")} />
      <span className="grid gap-0.5"><span className="text-sm text-muted-foreground">{small}</span><b className="text-lg text-navy">{title}</b>{lines.filter(Boolean).map((line, index) => <span key={index} className="text-muted-foreground">{line}</span>)}</span>
    </li>
  );
}

function TripDetail({ trip, places, channel, onBack }: { trip: Trip; places: Places; channel: Channel; onBack: () => void }) {
  const heading = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => { heading.current?.focus(); }, []);
  const when = (date: string | null, time: string | null) => <>{tripDay(date || "")}{time ? <> · <bdi>{time}</bdi></> : " · الوقت يُؤكَّد"}</>;
  const place = (code: string) => <>{placeText(code, places)}{places[code] ? <> <bdi>({code})</bdi></> : null}</>;
  const card = "grid gap-3 rounded-2xl border border-border bg-card p-5";
  return (
    <div className="grid gap-5" data-testid="trip-detail">
      <Button type="button" variant="outline" className="min-h-12 justify-self-start rounded-xl" onClick={onBack}>كل الرحلات</Button>
      <header className="grid gap-2">
        <h2 ref={heading} tabIndex={-1} className="text-3xl font-extrabold text-primary outline-none dark:text-navy">{route(trip, places)}</h2>
        {countdownText(trip) ? <p className="w-fit rounded-xl bg-[#e6e9f7] px-4 py-1 font-bold text-primary">{countdownText(trip)}</p> : null}
        <StateLine trip={trip} />
        {trip.reference ? <p>{trip.kind === "FLIGHT" ? "مرجع الحجز (PNR)" : "رقم الرحلة"}: <bdi className="font-extrabold tracking-wider">{trip.reference}</bdi></p> : null}
      </header>
      {trip.warnings.map((warning, index) => <p key={index} role="note" className="flex items-start gap-3 rounded-2xl bg-[#fff3e0] p-4 leading-7 text-[#6b4a00]"><AlertTriangle className="mt-1 size-5 shrink-0" aria-hidden="true" />{warningText(warning, places)}</p>)}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {trip.legs.map((leg, index) => (
          <section key={index} className={card}>
            <h3 className="text-lg font-extrabold text-primary dark:text-navy">{[leg.carrier, leg.vehicle].filter(Boolean).join(" · ") || "الرحلة"}{leg.number ? <> <bdi>{leg.number}</bdi></> : null}</h3>
            <ol><Stop small="المغادرة" title={place(leg.from)} lines={[when(leg.date, leg.departTime), places[leg.from]?.name]} /><Stop last small="الوصول" title={place(leg.to)} lines={[when(leg.arriveDate || (leg.arriveTime ? leg.date : ""), leg.arriveTime), places[leg.to]?.name]} /></ol>
            <ul className="grid gap-1 border-t border-border pt-3 text-sm empty:hidden">{legFacts(leg, places).map((fact: string) => <li key={fact}>{fact}</li>)}</ul>
            <p className="text-xs text-muted-foreground">كل وقت بتوقيت مكانه.</p>
          </section>
        ))}
        {trip.departure ? (
          <section className={card}>
            <h3 className="text-lg font-extrabold text-primary dark:text-navy">المواعيد</h3>
            <ol>
              <Stop small="المغادرة" title={tripDay(trip.departure.date)} lines={[<bdi key="t">{trip.departure.time}</bdi>]} last={!trip.program?.length && !trip.comeBack} />
              {trip.program?.map((event, index) => <Stop key={index} small={event.kind} title={event.title} lines={[when(event.at.date, event.at.time), event.place]} last={!trip.comeBack && index === trip.program!.length - 1} />)}
              {trip.comeBack ? <Stop last small="العودة" title={tripDay(trip.comeBack.date)} lines={[<bdi key="t">{trip.comeBack.time}</bdi>]} /> : null}
            </ol>
            <p className="text-xs text-muted-foreground">المواعيد بتوقيت السودان.</p>
            {trip.facts?.length ? <dl className="grid gap-2 border-t border-border pt-3">{trip.facts.map(([term, value]) => <div key={term} className="flex justify-between gap-4"><dt className="text-muted-foreground">{term}</dt><dd className="text-end font-bold">{value}</dd></div>)}</dl> : null}
          </section>
        ) : null}
        <section className={card}>
          <h3 className="text-lg font-extrabold text-primary dark:text-navy">المسافرون</h3>
          <ul className="grid gap-2">{trip.travelers.map((name, index) => <li key={index} className="flex flex-wrap items-center gap-2"><UserRound className="size-5 text-primary dark:text-navy" aria-hidden="true" />{name}{trip.tickets.filter((t) => t.travelers.includes(name)).map((t) => <bdi key={t.number} className="font-mono text-sm">{t.number}</bdi>)}</li>)}</ul>
        </section>
        <section className={card}>
          <h3 className="text-lg font-extrabold text-primary dark:text-navy">الملفات والفاتورة</h3>
          {trip.files.length ? trip.files.map((file) => <FileRow key={file.id || file.type} file={file} channel={channel} />) : <p className="text-muted-foreground">تظهر التذاكر والملفات هنا فور صدورها.</p>}
        </section>
      </div>
      {trip.notes ? <p className="rounded-2xl bg-section p-4">{trip.notes}</p> : null}
      <div className="flex flex-wrap gap-3">
        <Button asChild size="lg" variant="outline" className="rounded-xl"><Link href={channel === "customer" ? "/account?tab=requests" : "/track"}>فتح الطلب</Link></Button>
        <Button asChild size="lg" variant="ghost" className="rounded-xl"><Link href="/contact">أحتاج مساعدة في هذه الرحلة</Link></Button>
      </div>
    </div>
  );
}

/** «رحلاتي» and «وثائقي»: the account's own, or those of the phone verified by a code. */
export function TripsPanel() {
  const [channel, setChannel] = React.useState<Channel | null>(null);
  const [state, setState] = React.useState<"loading" | "ready" | "sign-in" | "failed">("loading");
  const [trips, setTrips] = React.useState<Trip[]>([]);
  const [files, setFiles] = React.useState<TravelFile[]>([]);
  const [places, setPlaces] = React.useState<Places>({});
  const [view, setView] = React.useState<"trips" | "files">("trips");
  const [tab, setTab] = React.useState("UPCOMING");
  const [open, setOpen] = React.useState<string | null>(null);
  const load = React.useCallback(async () => {
    setState("loading");
    try {
      const wanted: Channel = readCustomerToken() ? "customer" : "tracking";
      const [mine, papers] = await Promise.all([read<{ trips: Trip[]; places: Places }>(wanted, "trips"), read<TravelFile[]>(wanted, "files")]);
      if (mine.status === 401) return setState("sign-in");
      if (!mine.data || !papers.data) return setState("failed");
      setChannel(wanted); setTrips(mine.data.trips); setPlaces(mine.data.places); setFiles(papers.data); setState("ready");
    } catch { setState("failed"); }
  }, []);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address and the session are known in the browser only.
    if (new URLSearchParams(window.location.search).get("view") === "files") setView("files");
    void load();
  }, [load]);

  if (state === "loading") return <div role="status" className="grid gap-4"><span className="sr-only">جارٍ التحميل…</span>{[1, 2].map((n) => <div key={n} className="h-36 animate-pulse rounded-2xl bg-section motion-reduce:animate-none" />)}</div>;
  if (state === "sign-in") return (
    <div className="mx-auto grid max-w-lg justify-items-center gap-4 py-8 text-center" data-testid="trips-sign-in">
      <h2 className="text-2xl font-extrabold text-navy">افتح رحلاتك ووثائقك</h2><p className="text-muted-foreground">سجّل الدخول، أو تحقق من رقم الهاتف الذي أرسلت به طلبك.</p>
      <Button asChild size="lg" className="w-full rounded-xl"><Link href="/account/login?next=/trips">تسجيل الدخول</Link></Button>
      <Button asChild size="lg" variant="outline" className="w-full rounded-xl"><Link href="/track">المتابعة برقم الهاتف</Link></Button>
    </div>
  );
  if (state === "failed" || !channel) return <div role="alert" className="grid justify-items-center gap-4 py-8 text-center"><p>تعذّر تحميل رحلاتك. تحقق من الاتصال.</p><Button type="button" onClick={() => void load()}>إعادة المحاولة</Button></div>;

  const chosen = trips.find((trip) => trip.id === open);
  if (chosen) return <TripDetail trip={chosen} places={places} channel={channel} onBack={() => setOpen(null)} />;
  const pill = (active: boolean) => cn("min-h-12 rounded-xl px-4 font-bold transition", active ? "bg-primary text-primary-foreground" : "border border-border bg-card text-navy hover:border-primary");
  const rows = trips.filter((trip) => trip.state === tab);
  return (
    <div className="grid gap-6" data-testid="trips-panel">
      <div role="group" aria-label="القسم" className="grid max-w-md grid-cols-2 gap-2"><button type="button" aria-pressed={view === "trips"} className={pill(view === "trips")} onClick={() => setView("trips")}>رحلاتي</button><button type="button" aria-pressed={view === "files"} className={pill(view === "files")} onClick={() => setView("files")}>وثائقي</button></div>
      {view === "trips" ? <>
        <div role="group" aria-label="حالة الرحلات" className="flex flex-wrap gap-2">{TRIP_TABS.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)} className={cn("min-h-12 rounded-full border px-5 font-semibold", tab === key ? "border-primary bg-[#e6e9f7] text-primary" : "border-border")}>{label} ({trips.filter((trip) => trip.state === key).length.toLocaleString("ar-EG")})</button>)}</div>
        <ul className="grid gap-4 lg:grid-cols-2">{rows.map((trip) => { const start = trip.departure || { date: trip.legs[0].date, time: trip.legs[0].departTime }; return (
          <li key={trip.id}><button type="button" onClick={() => setOpen(trip.id)} data-testid="trip-card" data-kind={trip.kind} className="grid h-full w-full gap-3 rounded-2xl border border-border bg-card p-5 text-start transition hover:border-primary">
            <span className="flex flex-wrap items-center gap-3"><ServiceArt name={(TRIP_ART as Record<string, string>)[trip.kind]} size={48} /><span className="grid min-w-32 flex-1"><b className="text-xl text-primary dark:text-navy">{route(trip, places)}</b><span className="text-sm text-muted-foreground">{trip.service}{trip.roundTrip ? " · ذهاب وعودة" : ""}</span></span>{countdownText(trip) ? <span className="rounded-xl bg-[#e6e9f7] px-3 py-1 font-bold text-primary">{countdownText(trip)}</span> : null}</span>
            <span>{tripDay(start.date)}{start.time ? <> · <bdi>{start.time}</bdi></> : null}</span>
            <StateLine trip={trip} />
            {trip.warnings.length ? <span className="flex items-center gap-2 font-semibold text-[#8a5f00] dark:text-accent"><AlertTriangle className="size-5" aria-hidden="true" />رحلتان بحجزين منفصلين</span> : null}
            <span className="inline-flex items-center gap-1 font-bold text-primary dark:text-navy">التفاصيل والملفات<ArrowLeft className="size-4" aria-hidden="true" /></span>
          </button></li>
        ); })}</ul>
        {rows.length ? null : <p className="rounded-2xl border border-dashed border-border p-6 text-center text-muted-foreground">{(TRIP_EMPTY as Record<string, string>)[tab]}</p>}
      </> : files.length ? FILE_GROUPS.filter(([type]) => files.some((file) => file.type === type)).map(([type, label]) => (
        <section key={type} className="grid gap-3"><h2 className="nx-gold-line text-2xl font-extrabold text-navy">{label}</h2><div className="grid gap-3 lg:grid-cols-2">{files.filter((file) => file.type === type).map((file) => <FileRow key={`${file.requestId}${file.id}`} file={file} channel={channel} />)}</div></section>
      )) : <p className="rounded-2xl border border-dashed border-border p-6 text-center text-muted-foreground">تظهر هنا التأشيرات والتذاكر والموافقات والفواتير فور صدورها.</p>}
    </div>
  );
}
