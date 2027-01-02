"use client";

import * as React from "react";
import { AlertTriangle, CalendarClock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api-url";
import { customerErrorMessage } from "@/lib/network-error";
import type { EgyptOverview } from "@/components/sections/egypt-journey-section";

// What the customer can do about the circular on /track: give the travel
// details, choose the paid emergency service (never preselected, its price
// shown and agreed to first), and ask to move a circular already submitted or
// issued. Availability, prices and texts all come from the server
// (backend egypt-emergency.js egyptCustomerView).

export type EgyptChange = {
  id: string;
  kind: string;
  label: string;
  status: string;
  statusText: string;
  open: boolean;
  canCancel: boolean;
  requested: { entryDate?: string } | null;
  original: { entryDate?: string | null } | null;
  reviewNote?: string | null;
  createdAt: string;
};

export type EgyptEmergency = {
  state: "NONE" | "AVAILABLE" | "NEEDS_REVIEW" | "REVIEW_REQUESTED" | "AWAITING_PAYMENT" | "PAID";
  standardHours: number;
  targetHours: number;
  price: { perTraveler: string; travelers: number; total: string; currency: string } | null;
  addonRequestId: string | null;
};

export type EgyptValidity = { months: number; startsOn: string | null; endsOn: string | null; expired: boolean; travelAfterExpiry: boolean };

const field = "mt-1 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/10";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Khartoum", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

async function call(requestId: string, path: string, body: FormData | object) {
  const form = body instanceof FormData;
  const res = await fetch(`${API_URL}/tracking/requests/${encodeURIComponent(requestId)}/${path}`, {
    method: "POST",
    credentials: "include",
    ...(form ? { body } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok || payload?.success === false) throw new Error(payload?.message || "تعذّر حفظ طلبك، حاول مرة أخرى");
  return payload?.data;
}

// One action at a time, with its error beside it.
function useAction(done: () => Promise<void>) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      await work();
      await done();
      return true;
    } catch (err) {
      setError(customerErrorMessage(err, "تعذّر حفظ طلبك، حاول مرة أخرى"));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

const ErrorText = ({ children }: { children: string }) => (children ? <p className="mt-2 text-xs text-red-600 dark:text-red-400" role="alert">{children}</p> : null);

export function EgyptValidityLine({ validity }: { validity?: EgyptValidity }) {
  if (!validity) return null;
  if (!validity.endsOn) return <p className="mt-2 text-xs text-muted-foreground" data-testid="egypt-validity">صلاحية الموافقة: {validity.months === 1 ? "شهر واحد" : `${validity.months} أشهر`} من تاريخ إصدارها.</p>;
  return (
    <p className={`mt-1 text-xs ${validity.expired || validity.travelAfterExpiry ? "font-semibold text-amber-800 dark:text-amber-300" : "text-muted-foreground"}`} data-testid="egypt-validity">
      {validity.expired ? "انتهت صلاحية الموافقة في" : "الموافقة صالحة حتى"} <bdi dir="ltr">{validity.endsOn}</bdi>
      {validity.travelAfterExpiry && !validity.expired ? " — تاريخ سفرك بعد انتهاء الصلاحية؛ تواصل مع الوكالة." : ""}
    </p>
  );
}

/** Travel details before the circular is submitted. */
export function EgyptTravelForm({ requestId, egypt, onDone }: { requestId: string; egypt: EgyptOverview; onDone: () => Promise<void> }) {
  const [open, setOpen] = React.useState(false);
  const { busy, error, run } = useAction(onDone);
  const border = egypt.entryMode === "BORDER";
  const hasTicket = egypt.tickets.length > 0;
  if (!open) {
    return <Button type="button" size="sm" variant="gold" className="mt-3" onClick={() => setOpen(true)} data-testid="egypt-travel-open">{egypt.travel.travelDate ? "تعديل بيانات السفر" : "إضافة بيانات السفر"}</Button>;
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const body = new FormData();
    body.set("entryMode", border ? "BORDER" : "AIR");
    body.set("entryDate", String(values.get("entryDate") || ""));
    const file = values.get("file");
    const withFile = file instanceof File && file.size > 0;
    // By air without a ticket yet: the date is kept and the booking is open.
    body.set("bookingStatus", border || withFile || egypt.tickets.some((t) => t.source === "CUSTOMER") ? "EXISTING" : "NEEDS_NASAEM");
    for (const key of ["entryPort", "flightNumber", "airline", "departureTime", "arrivalTime"]) {
      const value = String(values.get(key) || "").trim();
      if (value) body.set(key, value);
    }
    if (withFile) body.set("file", file);
    if (await run(() => call(requestId, "egypt-travel-plan", body))) setOpen(false);
  }
  return (
    <form onSubmit={submit} className="mt-3 grid gap-3 rounded-lg border border-border p-3 text-xs sm:grid-cols-2" data-testid="egypt-travel-form">
      <label className="font-semibold">{border ? "تاريخ الوصول إلى المنفذ *" : "تاريخ السفر *"}<input name="entryDate" type="date" min={today()} defaultValue={egypt.travel.travelDate || ""} required className={field} /></label>
      {border ? (
        <label className="font-semibold">منفذ الدخول *<input name="entryPort" maxLength={80} defaultValue={egypt.route?.entryPort || ""} required className={field} /></label>
      ) : (
        <>
          <label className="font-semibold">التذكرة المؤكدة {hasTicket ? "(مرفوعة؛ ارفع بديلًا عند الحاجة)" : "(إن وُجدت)"}<input name="file" type="file" accept="image/*,.pdf" className={`${field} py-2`} /></label>
          <label className="font-semibold">رقم الرحلة<input name="flightNumber" dir="ltr" maxLength={12} defaultValue={egypt.flight?.details?.flightNumber || ""} className={field} /></label>
          <label className="font-semibold">شركة الطيران<input name="airline" maxLength={80} defaultValue={egypt.flight?.details?.airline || ""} className={field} /></label>
          <label className="font-semibold">وقت الإقلاع<input name="departureTime" type="time" className={field} /></label>
          <label className="font-semibold">وقت الوصول<input name="arrivalTime" type="time" className={field} /></label>
        </>
      )}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" size="sm" variant="gold" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}حفظ بيانات السفر</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>إلغاء</Button>
      </div>
      <div className="sm:col-span-2"><ErrorText>{error}</ErrorText></div>
    </form>
  );
}

export function EgyptEmergencyPanel({ requestId, emergency, onDone }: { requestId: string; emergency?: EgyptEmergency; onDone: () => Promise<void> }) {
  const [agreed, setAgreed] = React.useState(false);
  const { busy, error, run } = useAction(onDone);
  if (!emergency || emergency.state === "NONE") return null;
  const { state, price } = emergency;
  return (
    <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs" data-testid="egypt-emergency" data-state={state}>
      <p className="flex items-center gap-2 text-sm font-bold text-foreground"><AlertTriangle className="size-4 text-amber-600" />بقي أقل من {emergency.standardHours} ساعة على سفرك</p>
      {state === "AVAILABLE" && price ? (
        <>
          <p className="mt-1 text-muted-foreground">يمكنك اختيار التعميم الطارئ: نستهدف إصداره خلال {emergency.targetHours} ساعة من تأكيد السداد، ولا نضمن موعد الإصدار لأنه بيد الجهة المختصة.</p>
          <p className="mt-2 font-semibold text-foreground">الرسوم الإضافية: <bdi dir="ltr">{price.perTraveler} {price.currency}</bdi> × {price.travelers} = <bdi dir="ltr" data-testid="egypt-emergency-total">{price.total} {price.currency}</bdi></p>
          <label className="mt-2 flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>أوافق على الرسوم الإضافية، وأعلم أن المدة مستهدفة وليست مضمونة.</span></label>
          <Button type="button" size="sm" variant="gold" className="mt-2" disabled={!agreed || busy} onClick={() => void run(() => call(requestId, "egypt/emergency", { acceptedTotal: price.total, acceptedCurrency: price.currency, acceptFee: true }))}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}اختيار التعميم الطارئ</Button>
        </>
      ) : null}
      {state === "NEEDS_REVIEW" ? (
        <>
          <p className="mt-1 text-muted-foreground">الوقت قصير جدًا؛ يراجع موظف إمكانية التعميم قبل أي رسوم.</p>
          <Button type="button" size="sm" variant="gold" className="mt-2" disabled={busy} onClick={() => void run(() => call(requestId, "egypt/emergency", { review: true }))}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}اطلب مراجعة الوكالة</Button>
        </>
      ) : null}
      {state === "REVIEW_REQUESTED" ? <p className="mt-1">وصل طلبك إلى الوكالة وسيراجعه موظف. لا رسوم عليك الآن.</p> : null}
      {state === "AWAITING_PAYMENT" ? <p className="mt-1">اخترت التعميم الطارئ. أكمل سداده من طلب «التعميم الطارئ لمصر» في هذه الصفحة؛ يبدأ العمل بعد تأكيد السداد.</p> : null}
      {state === "PAID" ? <p className="mt-1">تأكد سداد التعميم الطارئ والعمل عليه جارٍ بأولوية.</p> : null}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function EgyptChangePanel({ requestId, egypt, onDone }: { requestId: string; egypt: EgyptOverview; onDone: () => Promise<void> }) {
  const [open, setOpen] = React.useState(false);
  const { busy, error, run } = useAction(onDone);
  const available = egypt.circularChange;
  const changes = egypt.changes ?? [];
  if (!available && !changes.length) return null;
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const file = values.get("file");
    const ok = await run(async () => {
      let ticketDocumentId: string | undefined;
      if (file instanceof File && file.size) {
        const upload = new FormData();
        upload.set("label", "تذكرة الموعد الجديد — التعميم");
        upload.set("file", file);
        ticketDocumentId = (await call(requestId, "documents", upload))?.id;
      }
      const departureTime = String(values.get("departureTime") || "");
      await call(requestId, "changes", { kind: available!.kind, data: { entryDate: String(values.get("entryDate") || ""), ...(ticketDocumentId ? { ticketDocumentId } : {}), ...(departureTime ? { departureTime } : {}) } });
    });
    if (ok) setOpen(false);
  }
  return (
    <div className="mt-3 rounded-lg border border-border bg-background p-3 text-xs" data-testid="egypt-change">
      {changes.slice(0, 3).map((change) => (
        <div key={change.id} className="mb-2 rounded-lg bg-primary/5 p-2" data-testid="egypt-change-row" data-status={change.status}>
          <p className="flex items-center gap-2 font-bold text-foreground"><CalendarClock className="size-4 text-primary" />{change.label}</p>
          <p className="mt-1">{change.statusText}{change.status === "REJECTED" && change.reviewNote ? ` — ${change.reviewNote}` : ""}</p>
          <p className="mt-1 text-muted-foreground">{change.original?.entryDate ? <>من <bdi dir="ltr">{change.original.entryDate}</bdi> </> : null}إلى <bdi dir="ltr">{change.requested?.entryDate}</bdi></p>
          {change.canCancel ? <Button type="button" size="sm" variant="ghost" className="mt-1" disabled={busy} onClick={() => void run(() => call(requestId, `changes/${encodeURIComponent(change.id)}/cancel`, {}))}>إلغاء طلب التغيير</Button> : null}
        </div>
      ))}
      {available && !open ? <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="egypt-change-open">{available.label}</Button> : null}
      {available && open ? (
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2" data-testid="egypt-change-form">
          <p className="text-muted-foreground sm:col-span-2">التغيير مجاني قبل السفر بـ{available.freeHours} ساعة أو أكثر. لا يتغير موعدك الحالي قبل موافقة الوكالة{egypt.circular.status === "ISSUED" ? "، ويبقى تعميمك الحالي متاحًا حتى ذلك الحين" : ""}.</p>
          <label className="font-semibold">الموعد الجديد *<input name="entryDate" type="date" min={today()} required className={field} /></label>
          {egypt.entryMode === "AIR" ? (
            <>
              <label className="font-semibold">وقت الإقلاع<input name="departureTime" type="time" className={field} /></label>
              <label className="font-semibold sm:col-span-2">التذكرة الجديدة (إن تغيّرت)<input name="file" type="file" accept="image/*,.pdf" className={`${field} py-2`} /></label>
            </>
          ) : null}
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" size="sm" variant="gold" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}إرسال الطلب</Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>إلغاء</Button>
          </div>
        </form>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
