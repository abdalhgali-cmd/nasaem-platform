"use client";

import * as React from "react";
import { Loader2, Plane } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { FlightLegs, type FlightReservation } from "@/components/sections/flight-reservation-card";
import { Notice, btn, cx } from "@/components/admin/operations/ops-ui";

// The ticketing employee's part of a flight case (backend
// flight-reservations/): reserve in the airline's system and record it here,
// report a problem, then each passenger's ticket. The server owns the order.
type Data = { flight: FlightReservation | null; paymentStatus: string; executionStarted: boolean; closed: boolean; travelers: { id: string; name: string; birthDate: string | null; passportNo: string | null; nationality: string | null; ticketed: boolean }[] };
const field = "mt-1 h-10 w-full rounded-[10px] border border-[var(--nh-line-strong)] bg-background px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";
const card = "space-y-3 rounded-[14px] border border-border bg-card p-4 text-sm";

export function FlightCase({ caseId, onChanged }: { caseId: string; onChanged: () => void }) {
  const [data, setData] = React.useState<Data | null>(null);
  const [busy, setBusy] = React.useState("");
  const [reload, setReload] = React.useState(0);
  const [message, setMessage] = React.useState<{ tone: "success" | "error"; text: string } | null>(null);
  const base = `/contact-requests/${encodeURIComponent(caseId)}/flight`;
  React.useEffect(() => {
    let cancelled = false;
    adminRequest<{ data: Data }>(base).then((p) => { if (!cancelled) setData(p.data); }).catch((e) => { if (!cancelled) setMessage({ tone: "error", text: e instanceof Error ? e.message : "تعذر التحميل" }); });
    return () => { cancelled = true; };
  }, [base, reload]);
  async function act(key: string, path: string, body: object | FormData, success: string, form?: HTMLFormElement) {
    setBusy(key);
    setMessage(null);
    try {
      await adminRequest(`${base}${path}`, { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body) });
      setMessage({ tone: "success", text: success });
      form?.reset();
      setReload((n) => n + 1);
      onChanged();
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "تعذر الحفظ" });
    } finally {
      setBusy("");
    }
  }
  const spinner = (key: string) => (busy === key ? <Loader2 className="animate-spin" aria-hidden="true" /> : null);
  if (!data) return message ? <Notice tone={message.tone}>{message.text}</Notice> : <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" />;
  const { flight } = data;
  const paid = ["UNDER_REVIEW", "CONFIRMED"].includes(data.paymentStatus);
  const waiting = data.travelers.filter((t) => !t.ticketed);
  return (
    <div className="space-y-4" data-testid="flight-case" data-state={flight?.state}>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      <section className={card}>
        <h3 className="flex items-center gap-2 font-extrabold"><Plane className="size-4 text-[var(--nh-nile)]" aria-hidden="true" />{flight?.stateText}</h3>
        {flight ? <FlightLegs legs={flight.legs} booked={Boolean(flight.pnr)} /> : null}
        {flight?.pnr ? <p>PNR <bdi dir="ltr" className="font-mono font-bold">{flight.pnr}</bdi>{flight.deadline ? <> · المهلة <bdi dir="ltr">{new Date(flight.deadline).toLocaleString("en-GB", { timeZone: "Africa/Khartoum" })}</bdi> (الخرطوم)</> : null}</p> : null}
        {flight?.reviewReason ? <p className="font-bold text-[var(--nh-warning-ink)]">{flight.reviewReason}</p> : null}
        {flight?.indicative ? <p className="text-muted-foreground">السعر الذي رآه العميل: <bdi dir="ltr">{Number(flight.indicative.total).toLocaleString("en-US")} {flight.indicative.currency}</bdi></p> : null}
        <ul className="text-xs">{data.travelers.map((t) => <li key={t.id}>{t.name} · <bdi dir="ltr">{t.birthDate?.slice(0, 10) ?? "—"}</bdi> · <bdi dir="ltr">{t.passportNo ?? "—"}</bdi> · {t.nationality ?? "—"}{t.ticketed ? " · صدرت تذكرته" : ""}</li>)}</ul>
      </section>
      {!paid && !data.closed ? (
        <form className={card} onSubmit={(event) => { event.preventDefault(); const element = event.currentTarget; const form = new FormData(element); void act("reserve", "/reserve", { pnr: String(form.get("pnr")), deadline: `${form.get("day")}T${form.get("time")}:00+02:00`, total: String(form.get("total")), currency: String(form.get("currency")), seatsConfirmed: form.get("seats") === "on" }, "سُجّل الحجز وأُبلغ العميل. يُفتح الدفع إذا كان السعر كما رآه، وإلا بعد موافقته."); }}>
          <h3 className="font-extrabold">تسجيل الحجز المبدئي</h3>
          <p className="text-xs text-muted-foreground">احجز في نظام الشركة أولًا، ثم انقل المرجع والمهلة والسعر كما ظهرت.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-bold">PNR *<input name="pnr" dir="ltr" required minLength={5} maxLength={8} className={field} /></label>
            <label className="text-xs font-bold">آخر يوم للدفع *<input name="day" type="date" required className={field} /></label>
            <label className="text-xs font-bold">الساعة (الخرطوم) *<input name="time" type="time" required className={field} /></label>
            <label className="text-xs font-bold">الإجمالي المؤكد لكل المسافرين *<input name="total" inputMode="decimal" dir="ltr" required className={field} /></label>
            <label className="text-xs font-bold">العملة<select name="currency" className={field}>{["SDG", "SAR", "USD", "AED", "EGP", "OMR"].map((c) => <option key={c}>{c}</option>)}</select></label>
          </div>
          <label className="flex items-center gap-2 text-xs font-bold"><input type="checkbox" name="seats" required />تحققت من المقاعد والسعر لدى الشركة</label>
          <button type="submit" disabled={Boolean(busy)} className={cx(btn.base, btn.primary, btn.sm)}>{spinner("reserve")}تسجيل الحجز</button>
        </form>
      ) : null}
      {data.paymentStatus === "CONFIRMED" && !data.closed && waiting.length ? (data.executionStarted ? (
        <form className={card} onSubmit={(event) => { event.preventDefault(); const element = event.currentTarget; void act("ticket", "/ticket", new FormData(element), "نُشرت التذكرة للعميل.", element); }}>
          <h3 className="font-extrabold">إصدار تذكرة</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-bold">المسافر<select name="travelerId" className={field}>{waiting.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            <label className="text-xs font-bold">رقم التذكرة (13 رقمًا) *<input name="ticketNumber" dir="ltr" required placeholder="906-1234567890" className={field} /></label>
            <label className="text-xs font-bold">ملف التذكرة *<input name="file" type="file" required accept=".pdf,image/jpeg,image/png,image/webp" className={cx(field, "py-1.5")} /></label>
          </div>
          <button type="submit" disabled={Boolean(busy)} className={cx(btn.base, btn.primary, btn.sm)}>{spinner("ticket")}نشر التذكرة</button>
        </form>
      ) : <p className={card}>تأكد السداد. سجّل بدء التنفيذ من «سير العمل» ثم أصدر التذاكر.</p>) : null}
      {!data.closed ? (
        <form className={card} onSubmit={(event) => { event.preventDefault(); const element = event.currentTarget; const form = new FormData(element); void act("status", "/status", { status: String(form.get("status")), reason: String(form.get("reason")) }, "سُجّلت الحالة وأُبلغ العميل.", element); }}>
          <h3 className="font-extrabold">مشكلة في الحجز</h3>
          <div className="grid gap-3 sm:grid-cols-[auto_1fr_auto] sm:items-end">
            <label className="text-xs font-bold">الحالة<select name="status" className={field}>{paid ? null : <option value="UNAVAILABLE">المقاعد غير متاحة</option>}<option value="MANUAL_REVIEW">مراجعة عاجلة مع الشركة</option></select></label>
            <label className="text-xs font-bold">السبب *<input name="reason" required minLength={5} maxLength={300} className={field} /></label>
            <button type="submit" disabled={Boolean(busy)} className={cx(btn.base, btn.secondary, btn.sm)}>{spinner("status")}تسجيل</button>
          </div>
          {paid ? <p className="text-xs text-muted-foreground">بعد الدفع لا يُلغى الطلب ولا يُطلب مبلغ إضافي آليًا.</p> : null}
        </form>
      ) : null}
    </div>
  );
}
