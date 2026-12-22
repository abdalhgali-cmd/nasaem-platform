"use client";

import * as React from "react";
import { CheckCircle2, Clock3, Loader2, Plane } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api-url";
import { FamilyVisitSection, type FamilyVisit } from "@/components/sections/family-visit-section";
import { FerryTripCard, type FerryTrip } from "@/components/sections/ferry-trip-card";
import { customerErrorMessage } from "@/lib/network-error";

// A submitted application on /track (backend application-requests.js
// applicationView): each traveler's trip and visa, the target, moving the
// travel date and the flight offered after the visa.
type Row = { key: string; label: string; value: string; ltr?: boolean };
export type ApplicationView = {
  kind: string;
  rows: Row[];
  travelers: { id: string; name: string; rows: Row[]; visa: { issued: boolean; label: string; reason: string | null; followUpAt: string | null } }[];
  target: { dueAt: string | null; hours: number } | null;
  tickets: { mode: "AIR" | "SEA"; label: string; state: "OFFERED" | "REQUESTED" | "READY"; inquiryId: string | null }[];
  familyVisit?: FamilyVisit;
  ferry?: FerryTrip | null;
  changes: { id: string; label: string; status: string; statusText: string; canCancel: boolean; requested: { entryDate?: string } | null; reviewNote?: string | null }[];
  availableChanges: { kind: string; label: string }[];
};

const Rows = ({ rows }: { rows: Row[] }) => (
  <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
    {rows.map((row) => <React.Fragment key={row.key}><dt className="text-muted-foreground">{row.label}</dt><dd className="break-words font-semibold" dir={row.ltr ? "ltr" : undefined} style={row.ltr ? { textAlign: "right" } : undefined}>{row.value}</dd></React.Fragment>)}
  </dl>
);

export function ApplicationSection({ requestId, application, closed, onActionComplete }: { requestId: string; application: ApplicationView; closed: boolean; onActionComplete: () => Promise<void> }) {
  const [moving, setMoving] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  async function send(path: string, body: object | FormData): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/tracking/requests/${encodeURIComponent(requestId)}/${path}`, { method: "POST", credentials: "include", ...(body instanceof FormData ? { body } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
      const payload = await res.json().catch(() => null);
      if (!res.ok || payload?.success === false) throw new Error(payload?.message || "تعذّر حفظ طلبك");
      setMoving(false);
      await onActionComplete();
      return true;
    } catch (err) {
      setError(customerErrorMessage(err, "تعذّر حفظ طلبك، حاول مرة أخرى"));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const dateChange = application.availableChanges.find((change) => change.kind === "APPLICATION_TRAVEL_DATE");
  return (
    <section className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-3 min-[400px]:p-4" data-testid="application-view" aria-label="تفاصيل الطلب">
      <Rows rows={application.rows} />
      {application.ferry ? <FerryTripCard trip={application.ferry} /> : null}
      {application.target && !closed ? <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"><Clock3 className="size-4" />{application.target.dueAt ? <>الموعد المستهدف للإنجاز: <bdi dir="ltr">{application.target.dueAt.slice(0, 10)}</bdi></> : `المدة المستهدفة ${application.target.hours} ساعة عمل بعد تأكيد السداد`} (غير مضمون)</p> : null}
      <ul className="mt-3 grid gap-2">
        {application.travelers.map((traveler) => (
          <li key={traveler.id} className="rounded-lg border border-border bg-background p-3" data-testid="application-view-traveler">
            <p className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold">{traveler.name}<span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${traveler.visa.issued ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-primary/10 text-primary dark:text-secondary"}`}>{traveler.visa.issued ? <CheckCircle2 className="size-3.5" /> : null}{traveler.visa.label}</span></p>
            {traveler.visa.reason ? <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">{traveler.visa.reason}{traveler.visa.followUpAt ? <> — المتابعة <bdi dir="ltr">{traveler.visa.followUpAt.slice(0, 10)}</bdi></> : null}</p> : null}
            <Rows rows={traveler.rows} />
          </li>
        ))}
      </ul>
      {application.changes.slice(0, 3).map((change) => (
        <p key={change.id} className="mt-2 rounded-lg bg-background p-2 text-xs" data-testid="application-change"><b>{change.label}</b> إلى <bdi dir="ltr">{change.requested?.entryDate}</bdi>: {change.statusText}{change.status === "REJECTED" && change.reviewNote ? ` — ${change.reviewNote}` : ""}
          {change.canCancel ? <button type="button" className="ms-2 underline" disabled={busy} onClick={() => void send(`changes/${encodeURIComponent(change.id)}/cancel`, {})}>إلغاء</button> : null}</p>
      ))}
      {!closed && dateChange && !moving ? <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => setMoving(true)}>{dateChange.label}</Button> : null}
      {moving && dateChange ? (
        <form className="mt-3 grid gap-3 rounded-lg border border-border bg-background p-3 text-xs" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); void send("changes", { kind: dateChange.kind, data: { travelDate: String(data.get("travelDate")), travelerIds: data.getAll("traveler").map(String) } }); }}>
          <label className="font-semibold">تاريخ السفر الجديد *<input name="travelDate" type="date" required min={new Date().toISOString().slice(0, 10)} className="mt-1 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm" /></label>
          {application.travelers.length > 1 ? <fieldset><legend className="font-semibold">لمن؟</legend>{application.travelers.map((t) => <label key={t.id} className="mt-1 flex items-center gap-2"><input type="checkbox" name="traveler" value={t.id} defaultChecked className="size-4 accent-primary" />{t.name}</label>)}</fieldset> : null}
          <p className="text-muted-foreground">لا يتغير التاريخ قبل موافقة الوكالة.</p>
          <div className="flex gap-2"><Button type="submit" size="sm" variant="gold" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}إرسال الطلب</Button><Button type="button" size="sm" variant="ghost" onClick={() => setMoving(false)}>إلغاء</Button></div>
        </form>
      ) : null}
      {application.familyVisit ? <FamilyVisitSection requestId={requestId} visit={application.familyVisit} closed={closed} issued={application.travelers.some((t) => t.visa.issued)} canChange={!closed && application.availableChanges.some((c) => c.kind === "BIOMETRIC_APPOINTMENT")} busy={busy} send={send} /> : null}
      {application.tickets.length ? (
        <div className="mt-3 border-t border-border pt-3 text-sm" data-testid="application-tickets">
          {application.tickets.some((t) => t.state === "OFFERED") ? <p className="flex items-center gap-2 font-bold"><Plane className="size-4 text-primary" />صدرت التأشيرة. هل تريد حجز التذكرة معنا؟ (اختياري)</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            {application.tickets.map((ticket) => ticket.state === "OFFERED"
              ? <Button key={ticket.mode} type="button" size="sm" variant="gold" disabled={busy} onClick={() => void send("application/ticket", { mode: ticket.mode })}>{ticket.label}: أرسلوا لي السعر</Button>
              : <p key={ticket.mode} className="text-xs text-muted-foreground">{ticket.label}: {ticket.state === "READY" ? "جاهزة في الطلب المرتبط." : "الطلب لدى الوكالة، وسيصلك السعر."}</p>)}
          </div>
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p> : null}
    </section>
  );
}
