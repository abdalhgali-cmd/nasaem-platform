"use client";

import * as React from "react";
import { Check, Download, Landmark, Package, Stamp } from "lucide-react";
import { API_URL } from "@/lib/api-url";
import { customerApi, customerAuthHeaders } from "@/lib/customer-api";

// «رحلتي إلى الحرمين» on the website. Renders the server's journey object
// (progress.umrah, backend umrah-journey.js) as is — the same one the app
// renders — so no stage or action is inferred in the browser.

export const UMRAH_NO_ACTION_MESSAGE = "لا يوجد إجراء مطلوب منك حالياً. سنُحدّث حالة طلبك عند اكتمال الخطوة التالية.";

type StageState = "done" | "current" | "upcoming" | "not_included";
type JourneyFile = { id: string; label: string; publishedAt?: string | null };

export type UmrahJourney = {
  title: string;
  reference: string;
  packageKind: "VISA_ONLY" | "AIR" | "SEA" | null;
  packageLabel: string;
  pilgrimCount: number;
  status: string;
  updatedAt: string | null;
  servicesIncluded: boolean;
  visasIssued: number;
  visaSummary?: string;
  servicesDelivered: number | null;
  stages: { key: string; label: string; state: StageState; status: string }[];
  pilgrims: {
    id: string;
    name: string;
    visa: "ISSUED" | "IN_PROGRESS" | "PENDING" | "DELAYED" | "REJECTED";
    // Delayed / rejected only: the reason staff gave and the next follow-up day.
    visaNote?: string;
    visaReason?: string | null;
    visaFollowUpAt?: string | null;
    visaFiles: JourneyFile[];
    // Recorded by staff, shown once the visa is issued.
    visaNumber?: string;
    visaIssuedAt?: string | null;
    services?: "DELIVERED" | "PREPARING" | "PENDING";
    serviceFiles?: JourneyFile[];
  }[];
  now: {
    stepKey: string | null;
    stepLabel: string;
    actor: "CUSTOMER" | "AGENCY" | "NONE";
    actionRequired: boolean;
    message: string;
    noActionMessage?: string | null;
    nextStepLabel: string | null;
  };
  primaryAction: { key: string; label: string } | null;
  ticketBooking?: { available: boolean; inquiryId: string | null; status: string | null; mode: "AIR" | "SEA"; modes?: ("AIR" | "SEA")[] };
  // The 13-stage lifecycle (backend umrah-lifecycle.js) and any refund recorded.
  lifecycle?: { key: string; label: string };
  refund?: { paid: number; refunded: number; remaining: number; fullyRefunded: boolean };
  // Flight/sea packages only: the trip the agency arranged (null until added).
  travelPlan?: TravelPlan | null;
  group?: UmrahGroup;
};

// The published program of the group (backend umrah-group-schedule.js).
type UmrahGroup = {
  name: string; code: string; mode: "AIR" | "SEA" | null; postponed: boolean; departureAt: string | null; returnAt: string | null;
  events: { kind: string; kindLabel: string; title: string; startsAt: string; endsAt: string | null; place: string | null; mapUrl: string | null; notes: string | null }[];
  lastChange: { reason: string; postponed: boolean; previousDepartureAt: string | null; at: string } | null;
};

type TravelPlan = {
  carrier: string | null; tripNumber: string | null; departureCity: string | null; departurePlace: string | null;
  departureAt: string | null; returnAt: string | null; makkahHotel: string | null; madinahHotel: string | null;
  transport: string | null; meetingPoint: string | null; instructions: string | null; contactNumbers: string | null;
};

const TRIP_ROWS: { key: keyof TravelPlan; label: string; when?: boolean; ltr?: boolean }[] = [
  { key: "carrier", label: "الناقل" },
  { key: "tripNumber", label: "رقم الرحلة", ltr: true },
  { key: "departureCity", label: "مدينة المغادرة" },
  { key: "departurePlace", label: "مكان المغادرة" },
  { key: "departureAt", label: "موعد المغادرة", when: true },
  { key: "returnAt", label: "موعد العودة", when: true },
  { key: "makkahHotel", label: "فندق مكة" },
  { key: "madinahHotel", label: "فندق المدينة" },
  { key: "transport", label: "النقل" },
  { key: "meetingPoint", label: "نقطة التجمع" },
  { key: "contactNumbers", label: "أرقام التواصل", ltr: true },
];

function TripDetails({ plan }: { plan: TravelPlan | null }) {
  if (!plan) return <p className="text-sm text-muted-foreground" data-testid="umrah-travel-plan-pending">ستضيف الوكالة تفاصيل الرحلة (الناقل والفنادق ونقطة التجمع) هنا عند اعتمادها.</p>;
  const rows = TRIP_ROWS.filter((row) => plan[row.key]);
  const fmt = (value: string) => new Date(value).toLocaleString("ar-SA-u-nu-latn", { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-2 text-sm">
        {rows.map((row) => (
          <div key={row.key} className="rounded-lg bg-muted/60 p-2">
            <dt className="text-xs text-muted-foreground">{row.label}</dt>
            <dd className="font-bold" dir={row.ltr ? "ltr" : undefined} data-testid={`umrah-trip-${row.key}`}>{row.when ? fmt(plan[row.key] as string) : plan[row.key]}</dd>
          </div>
        ))}
      </dl>
      {plan.instructions ? <p className="whitespace-pre-line rounded-lg border border-border p-2 text-sm" data-testid="umrah-trip-instructions">{plan.instructions}</p> : null}
    </div>
  );
}

const groupTime = (value: string | null) => (value ? new Date(value).toLocaleString("ar-EG-u-nu-latn", { timeZone: "Africa/Khartoum", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }) : "تُحدد لاحقًا");

function GroupProgram({ group }: { group: UmrahGroup }) {
  return (
    <section aria-label="برنامج الفوج" className="space-y-3 rounded-xl border border-border p-3" data-testid="umrah-group">
      <h4 className="text-sm font-bold text-primary">برنامج الفوج: {group.name}</h4>
      {group.lastChange ? (
        <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200" role="status" data-testid="umrah-group-change">
          <b>{group.lastChange.postponed ? "أُجّل موعد الفوج" : "تغيّرت مواعيد الفوج"}.</b> {group.lastChange.reason}. {group.lastChange.previousDepartureAt ? <>الموعد السابق: {groupTime(group.lastChange.previousDepartureAt)}. </> : null}طلبك وباقتك كما هما.
        </p>
      ) : null}
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-muted-foreground">المغادرة</dt><dd className="font-bold" data-testid="umrah-group-departure">{groupTime(group.departureAt)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">العودة</dt><dd className="font-bold">{groupTime(group.returnAt)}</dd></div>
      </dl>
      <ol className="space-y-3 border-s-2 border-[#d6aa4b] ps-4">
        {group.events.map((event, index) => (
          <li key={`${event.startsAt}-${index}`} className="text-sm">
            <time dateTime={event.startsAt} className="text-xs text-muted-foreground">{groupTime(event.startsAt)}</time>
            <p className="font-bold">{event.title}</p>
            {event.place ? <p>{event.place}{event.mapUrl ? <> — <a href={event.mapUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary underline-offset-4 hover:underline">الموقع على الخريطة</a></> : null}</p> : null}
            {event.notes ? <p className="text-muted-foreground">{event.notes}</p> : null}
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">المواعيد بتوقيت السودان.</p>
    </section>
  );
}

const VISA_STATE = { ISSUED: "صدرت التأشيرة", IN_PROGRESS: "قيد الإجراءات", PENDING: "لم تبدأ بعد", DELAYED: "تأشيرة متأخرة", REJECTED: "تأشيرة مرفوضة" } as const;
const SERVICE_STATE = { DELIVERED: "سُلّمت الخدمات", PREPARING: "قيد التجهيز", PENDING: "لم تبدأ بعد" } as const;
const ACTOR = { CUSTOMER: "مطلوب منك", AGENCY: "الوكالة", NONE: "—" } as const;
const STAGE_STATE: Record<StageState, string> = { done: "مكتملة", current: "الآن", upcoming: "لاحقًا", not_included: "غير مشمولة" };

// Server action key → the section of this request that performs it.
export function umrahActionSection(key: string, requestId: string): string | null {
  switch (key) {
    case "COMPLETE_DOCUMENTS":
    case "REVIEW_DATA":
      return `documents-${requestId}`;
    case "PAY":
    case "REUPLOAD_RECEIPT":
      return `payment-${requestId}`;
    case "DOWNLOAD_VISAS":
    case "VIEW_FILES":
      return `umrah-pilgrims-${requestId}`;
    default:
      return null;
  }
}

const BADGE: Record<string, string> = {
  ISSUED: "bg-emerald-50 text-emerald-700",
  DELIVERED: "bg-emerald-50 text-emerald-700",
  IN_PROGRESS: "bg-amber-50 text-amber-800",
  PREPARING: "bg-amber-50 text-amber-800",
  PENDING: "bg-muted text-muted-foreground",
  DELAYED: "bg-amber-50 text-amber-800",
  REJECTED: "bg-red-50 text-red-700",
};

function formatUpdated(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("ar", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
}

// Which session reads the files and books tickets: the phone-verified
// tracking session (/track) or the signed-in account (/account).
export type JourneyChannel = "tracking" | "account";
const CHANNEL_BASE: Record<JourneyChannel, string> = { tracking: "tracking", account: "customer" };

const FILE_LINK_CLASS = "inline-flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm font-semibold text-primary outline-none transition hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60";

function fileUrl(channel: JourneyChannel, requestId: string, fileId: string) {
  return `${API_URL}/${CHANNEL_BASE[channel]}/requests/${requestId}/deliverables/${fileId}/file`;
}

// The signed-in account reads files with the stored bearer token: the site and
// the API are on different domains in production, so a plain link would carry
// no session where the browser blocks the API's cookie.
function AccountFileButton({ requestId, file }: { requestId: string; file: JourneyFile }) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const url = fileUrl("account", requestId, file.id);

  const download = async () => {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch(url, { credentials: "include", headers: customerAuthHeaders() });
      if (!response.ok) throw new Error(String(response.status));
      const objectUrl = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = file.label;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch {
      setError("تعذّر تحميل الملف. حدّث الصفحة وحاول مرة أخرى.");
    } finally {
      setPending(false);
    }
  };

  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" onClick={() => void download()} disabled={pending} aria-busy={pending} className={FILE_LINK_CLASS} data-testid="umrah-file" data-file-url={url}>
        <Download className="size-4" aria-hidden />
        {file.label}
      </button>
      {error ? <span role="alert" className="text-xs text-red-700">{error}</span> : null}
    </span>
  );
}

function FileLinks({ requestId, files, channel }: { requestId: string; files: JourneyFile[]; channel: JourneyChannel }) {
  return (
    <>
      {files.map((file) =>
        channel === "account" ? (
          <AccountFileButton key={file.id} requestId={requestId} file={file} />
        ) : (
          <a key={file.id} href={fileUrl(channel, requestId, file.id)} className={FILE_LINK_CLASS} data-testid="umrah-file">
            <Download className="size-4" aria-hidden />
            {file.label}
          </a>
        ),
      )}
    </>
  );
}

export function UmrahJourneySection({ requestId, journey, onActionComplete, channel = "tracking" }: { requestId: string; journey: UmrahJourney; onActionComplete?: () => void; channel?: JourneyChannel }) {
  const [bookingPending, setBookingPending] = React.useState(false);
  const [bookingMessage, setBookingMessage] = React.useState("");
  const [inquiryId, setInquiryId] = React.useState<string | null>(null);
  const bookingInFlight = React.useRef(false);
  const section = journey.primaryAction ? umrahActionSection(journey.primaryAction.key, requestId) : null;
  // Never a button whose action cannot be performed: shown only once the
  // section that performs it is on the page with content.
  // (Rendered hidden; revealed from the DOM after mount, no extra render.)
  const actionRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    const target = section ? document.getElementById(section) : null;
    if (actionRef.current) actionRef.current.hidden = !(target && target.childElementCount > 0);
  }, [section, journey]);

  const now = journey.now;
  const anyFiles = journey.pilgrims.some((p) => p.visaFiles.length || p.serviceFiles?.length);
  const updated = formatUpdated(journey.updatedAt);

  function runAction() {
    const target = section ? document.getElementById(section) : null;
    if (!target) return;
    target.scrollIntoView({ block: "start", behavior: "smooth" });
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }

  async function requestTickets(mode: "AIR" | "SEA") {
    if (bookingInFlight.current) return;
    bookingInFlight.current = true;
    setBookingPending(true);
    setBookingMessage("");
    try {
      if (channel === "account") {
        const data = await customerApi<{ inquiryId: string }>(`/customer/requests/${encodeURIComponent(requestId)}/umrah/tickets`, { method: "POST", body: { mode } });
        setInquiryId(data.inquiryId);
      } else {
        const response = await fetch(`${API_URL}/tracking/requests/${requestId}/umrah/tickets`, {
          method: "POST", credentials: "include", headers: { "X-Requested-With": "XMLHttpRequest", "Content-Type": "application/json" }, body: JSON.stringify({ mode }), signal: AbortSignal.timeout(20_000),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload?.message || "تعذّر إرسال طلب الحجز؛ حاول مجددًا.");
        setInquiryId(payload.data.inquiryId);
      }
      onActionComplete?.();
    } catch (error) {
      setBookingMessage(error instanceof Error ? error.message : "تعذّر الاتصال؛ يمكنك إعادة المحاولة دون تكرار الطلب.");
    } finally {
      bookingInFlight.current = false;
      setBookingPending(false);
    }
  }

  return (
    <section className="mt-3 grid gap-4 rounded-2xl border border-border bg-background p-4" aria-labelledby={`umrah-title-${requestId}`} data-testid="umrah-journey">
      <header className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-[#d6aa4b]" aria-hidden>
          <Landmark className="size-5" />
        </span>
        <div>
          <h3 id={`umrah-title-${requestId}`} className="text-base font-bold text-primary">{journey.title}</h3>
          <p className="text-sm font-semibold text-[#b88a2a]" role="status" data-testid="umrah-status">{journey.status}</p>
        </div>
      </header>

      {/* What to do now, then the files; the offer of tickets never comes before them. */}
      <div className={`grid gap-2 rounded-xl border p-3 ${now.actionRequired ? "border-amber-300 bg-amber-50" : "border-border bg-card"}`} data-testid="umrah-now">
        <h4 className="text-sm font-bold text-primary">ماذا يحدث الآن؟</h4>
        {now.stepLabel ? <p className="text-sm"><span className="text-xs text-muted-foreground">المرحلة الحالية: </span><b>{now.stepLabel}</b></p> : null}
        <p className="text-sm leading-7" data-testid="umrah-now-message">{now.actionRequired ? now.message : now.noActionMessage || now.message}</p>
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-2 text-xs">
          <div><dt className="text-muted-foreground">المسؤول</dt><dd className="font-bold">{ACTOR[now.actor] ?? "—"}</dd></div>
          <div><dt className="text-muted-foreground">هل يلزمك إجراء؟</dt><dd className="font-bold">{now.actionRequired ? "نعم" : "لا"}</dd></div>
          {now.nextStepLabel ? <div><dt className="text-muted-foreground">الخطوة التالية</dt><dd className="font-bold">{now.nextStepLabel}</dd></div> : null}
        </dl>
        {journey.primaryAction && section ? (
          <button
            ref={actionRef}
            hidden
            type="button"
            onClick={runAction}
            className="min-h-11 w-full rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground outline-none transition hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-[#d6aa4b]"
            data-testid="umrah-action"
            data-action={journey.primaryAction.key}
          >
            {journey.primaryAction.label}
          </button>
        ) : null}
      </div>

      <div id={`umrah-pilgrims-${requestId}`} className="scroll-mt-24" data-testid="umrah-pilgrims">
        <h4 className="text-sm font-bold text-primary">المعتمرون{journey.servicesIncluded ? " والخدمات" : ""}</h4>
        <p className="mb-2 text-xs text-muted-foreground">
          <span data-testid="umrah-visa-count">{journey.visaSummary || `صدرت ${journey.visasIssued} من ${journey.pilgrims.length} تأشيرات`}</span>
          {journey.servicesIncluded ? ` — سُلّمت خدمات ${journey.servicesDelivered ?? 0} من ${journey.pilgrims.length}` : ""}
        </p>
        <ul className="grid gap-2">
          {journey.pilgrims.map((pilgrim) => (
            <li key={pilgrim.id} className="grid gap-2 rounded-lg border border-border p-3" data-testid="umrah-pilgrim">
              <div className="flex flex-wrap items-center gap-2">
                <b className="basis-full text-sm">{pilgrim.name}</b>
                <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${BADGE[pilgrim.visa]}`} data-testid="umrah-visa-state">
                  <Stamp className="size-3.5" aria-hidden />
                  {VISA_STATE[pilgrim.visa]}
                </span>
                {pilgrim.visaNumber ? (
                  <span className="text-xs text-muted-foreground" data-testid="umrah-visa-number">
                    رقم التأشيرة: <span dir="ltr" className="font-bold text-foreground">{pilgrim.visaNumber}</span>
                    {pilgrim.visaIssuedAt ? <> — صدرت <span dir="ltr">{String(pilgrim.visaIssuedAt).slice(0, 10)}</span></> : null}
                  </span>
                ) : null}
                {pilgrim.services ? (
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${BADGE[pilgrim.services]}`}>
                    <Package className="size-3.5" aria-hidden />
                    {SERVICE_STATE[pilgrim.services]}
                  </span>
                ) : null}
              </div>
              {pilgrim.visaNote ? <p className="text-xs text-muted-foreground">{pilgrim.visaNote}</p> : null}
              {pilgrim.visa === "DELAYED" || pilgrim.visa === "REJECTED" ? (
                <p className="text-sm" role="status" data-testid="umrah-visa-reason">
                  {pilgrim.visaReason ? <span>{pilgrim.visaReason}. </span> : null}
                  {pilgrim.visa === "DELAYED" && pilgrim.visaFollowUpAt ? <span>المتابعة القادمة: <bdi>{String(pilgrim.visaFollowUpAt).slice(0, 10)}</bdi>. </span> : null}
                  <span>ستتواصل معك الوكالة بالقرار؛ لا يُغلق الطلب قبل ذلك.</span>
                </p>
              ) : null}
              {pilgrim.visaFiles.length || pilgrim.serviceFiles?.length ? (
                <div className="flex flex-wrap gap-2">
                  <FileLinks requestId={requestId} files={pilgrim.visaFiles} channel={channel} />
                  <FileLinks requestId={requestId} files={pilgrim.serviceFiles ?? []} channel={channel} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        {anyFiles ? null : <p className="mt-2 text-xs text-muted-foreground">تظهر هنا التأشيرات ومستندات الخدمات فور نشرها.</p>}
      </div>

      {journey.travelPlan !== undefined ? (
        <section aria-label="تفاصيل الرحلة" className="space-y-2" data-testid="umrah-travel-plan">
          <h3 className="text-sm font-bold">تفاصيل الرحلة</h3>
          <TripDetails plan={journey.travelPlan ?? null} />
        </section>
      ) : null}

      {journey.group ? <GroupProgram group={journey.group} /> : null}

      <ol className="grid" aria-label="مراحل رحلتك" data-testid="umrah-stages">
        {journey.stages.map((stage, index) => (
          <li
            key={stage.key}
            className={`relative flex items-start gap-3 pb-3 ${stage.state === "not_included" ? "opacity-60" : ""}`}
            aria-current={stage.state === "current" ? "step" : undefined}
            data-state={stage.state}
          >
            {index < journey.stages.length - 1 ? (
              <span aria-hidden className={`absolute top-6 bottom-0.5 w-0.5 start-[10px] ${stage.state === "done" ? "bg-[#d6aa4b]" : "bg-border"}`} />
            ) : null}
            <span
              aria-hidden
              className={`grid size-[22px] shrink-0 place-items-center rounded-full border-2 ${stage.state === "done" ? "border-[#d6aa4b] bg-[#d6aa4b] text-white" : stage.state === "current" ? "border-primary bg-background ring-4 ring-primary/10" : "border-border bg-background"}`}
            >
              {stage.state === "done" ? <Check className="size-3" /> : null}
            </span>
            <span className="grid gap-0.5">
              <b className={`text-sm ${stage.state === "current" ? "text-primary" : "text-foreground"}`}>{stage.label}</b>
              {stage.state === "current" && stage.status ? <small className="text-xs text-muted-foreground">{stage.status}</small> : null}
              {stage.state === "not_included" ? <small className="text-xs text-muted-foreground">غير مشمولة في باقتك</small> : null}
              <span className="sr-only"> — {STAGE_STATE[stage.state]}</span>
            </span>
          </li>
        ))}
      </ol>

      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-lg bg-muted/60 p-2"><dt className="text-xs text-muted-foreground">رقم الطلب</dt><dd className="break-all font-mono text-xs font-bold" data-testid="umrah-reference">{journey.reference}</dd></div>
        <div className="rounded-lg bg-muted/60 p-2"><dt className="text-xs text-muted-foreground">الباقة</dt><dd className="font-bold">{journey.packageLabel}</dd></div>
        <div className="rounded-lg bg-muted/60 p-2"><dt className="text-xs text-muted-foreground">عدد المعتمرين</dt><dd className="font-bold">{journey.pilgrimCount}</dd></div>
        {journey.lifecycle ? <div className="rounded-lg bg-muted/60 p-2"><dt className="text-xs text-muted-foreground">مرحلة الطلب</dt><dd className="font-bold" data-testid="umrah-lifecycle" data-stage={journey.lifecycle.key}>{journey.lifecycle.label}</dd></div> : null}
        {journey.refund && journey.refund.refunded > 0 ? <div className="col-span-2 rounded-lg bg-amber-50 p-2 dark:bg-amber-950/30"><dt className="text-xs text-muted-foreground">الاسترداد</dt><dd className="font-bold" data-testid="umrah-refund">استُرد {journey.refund.refunded.toLocaleString("en-US")} من {journey.refund.paid.toLocaleString("en-US")}</dd></div> : null}
        {updated ? <div className="rounded-lg bg-muted/60 p-2"><dt className="text-xs text-muted-foreground">آخر تحديث</dt><dd className="font-bold">{updated}</dd></div> : null}
      </dl>

      {journey.ticketBooking?.available || journey.ticketBooking?.inquiryId || inquiryId ? (
        <div className="mt-4 rounded-lg border border-border p-3" data-testid="umrah-ticket-booking">
          <h4 className="font-bold">حجز التذاكر بعد صدور التأشيرات</h4>
          <p className="my-2 text-sm text-muted-foreground">خدمة اختيارية؛ يؤكد موظف الوكالة السعر والتوفر قبل الحجز. تأشيراتك متاحة للتنزيل في كل الأحوال.</p>
          {journey.ticketBooking?.inquiryId || inquiryId ? (
            <p role="status">أُرسل طلب الحجز إلى الوكالة. رقم الطلب: <bdi>{journey.ticketBooking?.inquiryId || inquiryId}</bdi></p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {(journey.ticketBooking?.modes ?? [journey.ticketBooking?.mode ?? "AIR"]).map((mode) => (
                <button key={mode} type="button" disabled={bookingPending} onClick={() => void requestTickets(mode)} className="min-h-11 rounded-lg border border-border px-3 font-semibold text-primary disabled:opacity-50">{bookingPending ? "جارٍ إرسال الطلب…" : `طلب حجز تذاكر ${mode === "SEA" ? "البحر" : "الطيران"} من الوكالة`}</button>
              ))}
            </div>
          )}
          {bookingMessage ? <p role="alert" className="mt-2 text-sm text-destructive">{bookingMessage}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
