"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Search } from "lucide-react";
import { API_URL } from "@/lib/api-url";
import { serviceArt } from "@/lib/service-art";
import { FINDER_PLACES, FINDER_PURPOSES, finderResult, searchServices, withPublished } from "@/lib/service-finder";
import type { PublicCatalog } from "@/lib/services";
import { isTravelPackage, isUmrahService, resolveServiceHref } from "@/lib/service-routes";

/** One of our own drawings (service-art.js): a constant string, never input. */
export function ServiceArt({ name, size = 48 }: { name: string; size?: number }) {
  return <span aria-hidden="true" className="inline-grid shrink-0 place-items-center" dangerouslySetInnerHTML={{ __html: serviceArt(name, size) }} />;
}

// The agency's other published services: shown only while the back-office publishes them.
function otherServices({ services, visaTypes, packages }: PublicCatalog) {
  const rows = [
    { key: "hotels", title: "حجز الفنادق", href: "/hotels", shown: services.some((item) => resolveServiceHref(item) === "/hotels") },
    { key: "packages", title: "باقات السفر", href: "/packages", shown: [...packages, ...services].some(isTravelPackage) },
    { key: "tasheel", title: "مواعيد تساهيل", href: "/services/tasheel", shown: services.some((item) => item.code === "SVC-TASHEEL" || item.category.toLowerCase() === "tasheel") },
    { key: "visas", title: "تأشيرات أخرى", href: "/visas", shown: visaTypes.some((item) => !isUmrahService(item) && !item.code.startsWith("VISA-EGYPT-CLEARANCE")) },
  ];
  return rows.filter((row) => row.shown);
}

const row = "flex min-h-16 items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-start text-navy transition hover:border-primary";
const tile = "flex h-full min-h-28 flex-col items-center justify-start gap-2 rounded-2xl border border-border bg-card px-1 py-3 text-center text-sm font-bold leading-snug wrap-anywhere text-navy sm:min-h-40 sm:justify-center sm:gap-3 sm:px-3 sm:text-lg";

export function HomeServices({ catalog: initial }: { catalog: PublicCatalog }) {
  const [catalog, setCatalog] = React.useState(initial);
  const [query, setQuery] = React.useState("");
  const [guide, setGuide] = React.useState(false);
  React.useEffect(() => {
    let active = true;
    // The page may be a minute old; what is published is asked again.
    fetch(`${API_URL}/services/public`, { cache: "no-store" }).then((res) => (res.ok ? res.json() : null)).then((payload) => {
      if (active && payload?.data) setCatalog((current) => ({ ...current, services: payload.data.services ?? [], visaTypes: payload.data.visaTypes ?? [] }));
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const services = React.useMemo(() => withPublished(catalog), [catalog]);
  const open = (key: string) => services.some((service) => service.key === key && service.item);
  const typing = query.trim().length >= 2;
  const found = typing ? searchServices(query).slice(0, 4) : [];
  const others = otherServices(catalog);

  return (
    <div id="services" className="grid scroll-mt-24 gap-5" data-testid="home-services">
      <h2 className="text-2xl font-extrabold text-navy sm:text-3xl">خدماتنا</h2>
      <label className="relative block max-w-xl"><span className="sr-only">ابحث عن خدمة</span>
        <Search className="pointer-events-none absolute start-4 top-4 size-5 text-muted-foreground" aria-hidden="true" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" placeholder="مثلًا: باخرة، مصر، زيارة" className="h-13 w-full rounded-xl border-[1.5px] border-[#b9c7d6] bg-card ps-12 pe-4 text-base outline-none focus:border-primary focus:ring-3 focus:ring-primary/20 dark:border-border" />
      </label>
      <div role="status" className={typing ? "grid max-w-xl gap-2" : "sr-only"} data-testid="home-search-results">
        {typing && !found.length ? <p className="rounded-xl bg-primary/5 p-4 text-sm">لا توجد خدمة بهذا الاسم. جرّب اسم البلد أو نوع الرحلة، أو استعمل «محتاج مساعدة في الاختيار؟».</p> : null}
        {found.map(({ service }) => (open(service.key)
          ? <Link key={service.key} href={service.href} className={row}><ServiceArt name={service.key} size={40} /><span className="grid flex-1"><b>{service.label}</b><span className="text-xs text-muted-foreground">{service.start}</span></span><ArrowLeft className="size-5" aria-hidden="true" /></Link>
          : <p key={service.key} className="rounded-xl bg-primary/5 p-4 text-sm">«{service.label}» غير متاحة للطلب الآن.</p>))}
      </div>
      {found.length ? null : (
        <div className="nx-services-wrap">
          <ul className="nx-services">
            {services.map((service) => (
              <li key={service.key}>{service.item
                ? <Link prefetch={false} href={service.href} data-testid="home-service-card" data-service={service.key} className={`${tile} transition hover:border-primary hover:shadow-md`}><ServiceArt name={service.key} size={56} /><span>{service.short || service.label}</span></Link>
                : <span data-service-unavailable={service.key} className={`${tile} bg-section text-muted-foreground`}><span className="opacity-50 grayscale"><ServiceArt name={service.key} size={56} /></span><span>{service.short || service.label}</span><span className="text-xs font-normal">غير متاحة الآن</span></span>}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <div>
          <button type="button" aria-expanded={guide} aria-controls="home-finder" onClick={() => setGuide((shown) => !shown)} className={`${row} w-full font-bold`}><span className="flex-1">محتاج مساعدة في الاختيار؟</span><ArrowLeft className={`size-5 transition-transform motion-reduce:transition-none ${guide ? "-rotate-90" : ""}`} aria-hidden="true" /></button>
          <div id="home-finder" hidden={!guide}>{guide ? <Finder open={open} /> : null}</div>
        </div>
        {others.length ? (
          <nav aria-label="خدمات الوكالة الأخرى" className="flex flex-wrap content-start items-center gap-2 rounded-2xl border border-border bg-card px-4 py-2">
            <span className="text-sm text-muted-foreground">خدمات أخرى:</span>
            {others.map((item) => <Link prefetch={false} key={item.key} href={item.href} data-testid="home-service-card" data-service={item.key} className="inline-flex min-h-12 items-center rounded-xl px-3 font-bold text-primary underline-offset-4 hover:underline dark:text-secondary">{item.title}</Link>)}
          </nav>
        ) : null}
      </div>
      <p><Link className="inline-flex min-h-12 items-center font-bold text-primary underline underline-offset-4 dark:text-secondary" href="/services">استعرض جميع الخدمات والباقات المنشورة</Link></p>
    </div>
  );
}

type Eight = { key: string; label: string; start: string; href: string };

// Where to, then only when needed why. Nothing typed, nothing sent.
function Finder({ open }: { open: (key: string) => boolean }) {
  const [place, setPlace] = React.useState("");
  const [purpose, setPurpose] = React.useState("");
  const purposes = (FINDER_PURPOSES as Record<string, readonly { key: string; label: string }[]>)[place];
  const result = place ? (finderResult(place, purpose) as { service: Eight; why: string; others: Eight[] } | null) : null;
  const choice = (selected: boolean) => `min-h-12 rounded-xl border-[1.5px] px-4 py-2 text-start font-semibold transition ${selected ? "border-primary bg-primary/5" : "border-[#b9c7d6] hover:border-primary dark:border-border"}`;
  return (
    <div className="mt-3 grid gap-5 rounded-2xl border border-border bg-card p-4 sm:p-6" data-testid="home-finder">
      <fieldset><legend className="mb-3 text-lg font-extrabold text-navy">إلى أين تسافر؟</legend>
        <div className="grid grid-cols-2 gap-2">{FINDER_PLACES.map((option) => <button key={option.key} type="button" aria-pressed={place === option.key} onClick={() => { setPlace(option.key); setPurpose(""); }} className={choice(place === option.key)}>{option.label}</button>)}</div></fieldset>
      {purposes ? <fieldset><legend className="mb-3 text-lg font-extrabold text-navy">ما الذي تحتاجه؟</legend>
        <div className="grid gap-2">{purposes.map((option) => <button key={option.key} type="button" aria-pressed={purpose === option.key} onClick={() => setPurpose(option.key)} className={choice(purpose === option.key)}>{option.label}</button>)}</div></fieldset> : null}
      {result ? (
        <div role="status" className="grid gap-3 rounded-2xl border-2 border-accent p-4">
          <div className="flex items-center gap-3"><ServiceArt name={result.service.key} size={56} /><div><b className="text-lg text-navy">{result.service.label}</b><p className="text-sm text-muted-foreground">{result.why}</p></div></div>
          {open(result.service.key)
            ? <Link href={result.service.href} className="inline-flex min-h-13 items-center justify-center rounded-xl bg-button px-6 font-bold text-button-foreground">{result.service.start}</Link>
            : <p className="text-sm">هذه الخدمة غير متاحة للطلب الآن.</p>}
          {result.others.length ? <p className="text-sm">أو ربما تقصد: {result.others.map((other) => <Link key={other.key} href={other.href} className="mx-1 inline-flex min-h-12 items-center font-bold text-primary underline underline-offset-4 dark:text-secondary">{other.label}</Link>)}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
