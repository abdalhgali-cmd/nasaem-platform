"use client";

import * as React from "react";
import { Loader2, TicketCheck } from "lucide-react";
import { API_URL } from "@/lib/api-url";
import { adminRequest } from "@/lib/admin-api";
import { ExtraFields, QuoteLines, readExtraFields, type AfterBooking, type TicketCase } from "@/components/sections/ticket-cases-section";
import { Notice, btn, cx } from "@/components/admin/operations/ops-ui";

// Staff side of a ticket change or cancellation (backend ticket-cases/): the
// carrier's conditions and amounts, carrying it out after the customer
// agreed (and paid), and finance's refund with its evidence.
type StaffCase = TicketCase & { source: string; reason: string | null; supplierReference: string | null; hasEvidence: boolean };
type Data = {
  services: { kind: string; label: string; fee: string | null; currency: string; terms: string }[]; extras: AfterBooking[]; cases: StaffCase[]; canAsk: boolean; wholeRequest: boolean; travelers: { id: string; name: string }[]; remaining: { amount: string; currency: string | null };
  suggestion: { newTotal: string; currency: string; currentTotal: string; currentCurrency: string; difference: string | null } | null;
};
const field = "mt-1 h-10 w-full rounded-[10px] border border-[var(--nh-line-strong)] bg-background px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";
const card = "space-y-3 rounded-[14px] border border-border bg-card p-4 text-sm";

export function TicketCasesPanel({ requestId, finance = false, onChanged }: { requestId: string; finance?: boolean; onChanged?: () => void }) {
  const [data, setData] = React.useState<Data | null | undefined>(undefined);
  const [busy, setBusy] = React.useState("");
  const [reload, setReload] = React.useState(0);
  const [charges, setCharges] = React.useState(1);
  const [message, setMessage] = React.useState<{ tone: "success" | "error"; text: string } | null>(null);
  const base = `/contact-requests/${encodeURIComponent(requestId)}/ticket-cases`;
  React.useEffect(() => {
    let cancelled = false;
    adminRequest<{ data: Data | null }>(base).then((p) => { if (!cancelled) setData(p.data); }).catch((e) => { if (!cancelled) { setData(null); setMessage({ tone: "error", text: e instanceof Error ? e.message : "تعذر التحميل" }); } });
    return () => { cancelled = true; };
  }, [base, reload]);
  async function act(key: string, path: string, body: object | FormData, success: string) {
    setBusy(key);
    setMessage(null);
    try {
      await adminRequest(`${base}${path}`, { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body) });
      setMessage({ tone: "success", text: success });
      setReload((n) => n + 1);
      onChanged?.();
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "تعذر الحفظ" });
    } finally {
      setBusy("");
    }
  }
  if (data === undefined) return <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" />;
  const spinner = (key: string) => (busy === key ? <Loader2 className="animate-spin" aria-hidden="true" /> : null);

  function quote(event: React.FormEvent<HTMLFormElement>, item: StaffCase) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const lines = Array.from({ length: charges }, (_, i) => ({ label: String(form.get(`label-${i}`) || "").trim(), amount: String(form.get(`amount-${i}`) || "").trim() })).filter((l) => l.label && l.amount);
    const refundable = String(form.get("refundable") || "").trim();
    void act("quote", `/${item.id}/quote`, { lines, conditions: String(form.get("conditions")), ...(item.kind === "CANCEL" ? { base: String(form.get("base")) } : refundable ? { refundable } : {}) }, "أُرسلت المبالغ للعميل وبانتظار موافقته.");
  }
  function withFile(event: React.FormEvent<HTMLFormElement>, key: string, path: string, success: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!(form.get("file") as File)?.size) form.delete("file");
    if (key === "complete") form.set("coversAll", form.get("coversAll") === "on" ? "true" : "false");
    void act(key, path, form, success);
  }
  return (
    <div className="space-y-4" data-testid="ticket-cases-panel">
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {data === null ? (message ? null : <p className="text-sm text-muted-foreground">يتاح تعديل التذكرة وإلغاؤها بعد تأكيد السداد.</p>) : null}
      {data?.cases.map((item) => (
        <section key={item.id} className={card} data-testid="ticket-case-staff" data-status={item.status}>
          <h3 className="flex flex-wrap items-center justify-between gap-2 font-extrabold"><span className="flex items-center gap-2"><TicketCheck className="size-4 text-[var(--nh-nile)]" aria-hidden="true" />{item.label}</span><span className="rounded-md bg-muted px-2 text-xs">{item.statusText}</span></h3>
          <p>{item.travelers.join("، ")}</p>
          {item.requested ? <p className="font-bold">المطلوب: {item.requested}</p> : null}
          {item.reason ? <p className="text-muted-foreground">السبب: {item.reason}</p> : null}
          {item.quote ? <div className="text-xs"><QuoteLines quote={item.quote} kind={item.kind} /></div> : null}
          {item.supplierReference ? <p>مرجع الشركة <bdi dir="ltr">{item.supplierReference}</bdi></p> : null}
          {item.payment ? <p>الرسوم: {item.payment.paymentStatus === "CONFIRMED" ? "تأكد سدادها." : "لم يتأكد سدادها بعد."}</p> : null}

          {!finance && ["REQUESTED", "QUOTED"].includes(item.status) ? (
            <form onSubmit={(e) => quote(e, item)} className="space-y-3 border-t border-border pt-3">
              {data.suggestion ? <p className="rounded-[10px] bg-muted p-2 text-xs">سعر الرحلة الجديدة اليوم <bdi dir="ltr">{data.suggestion.newTotal} {data.suggestion.currency}</bdi>، والمدفوع <bdi dir="ltr">{data.suggestion.currentTotal} {data.suggestion.currentCurrency}</bdi>{data.suggestion.difference ? <>، الفرق <bdi dir="ltr">{data.suggestion.difference}</bdi></> : null}. راجعه مع الشركة.</p> : null}
              {item.extra ? <ServiceHint service={data.services.find((row) => row.kind === item.kind)} /> : null}
              <div className="grid gap-3 sm:grid-cols-2">
                {item.kind === "CANCEL" ? <label className="text-xs font-bold sm:col-span-2">المدفوع عن هذه التذاكر * (المتبقي من المدفوع <bdi dir="ltr">{data.remaining.amount} {data.remaining.currency}</bdi>)<input name="base" inputMode="decimal" dir="ltr" required className={field} /></label> : null}
                {Array.from({ length: charges }, (_, i) => <React.Fragment key={i}>
                  <label className="text-xs font-bold">{item.kind === "CANCEL" ? "رسم يُخصم" : "رسم يدفعه العميل"}<input name={`label-${i}`} maxLength={120} placeholder={item.extra ? item.label : item.kind === "CANCEL" ? "رسوم الإلغاء" : "فرق السعر"} className={field} /></label>
                  <label className="text-xs font-bold">المبلغ<input name={`amount-${i}`} inputMode="decimal" dir="ltr" className={field} /></label>
                </React.Fragment>)}
              </div>
              {charges < 5 ? <button type="button" className="text-xs font-bold underline" onClick={() => setCharges((n) => n + 1)}>إضافة رسم</button> : null}
              {item.kind === "MODIFY" ? <label className="block text-xs font-bold">أو مبلغ يُعاد للعميل إذا كانت التذكرة الجديدة أرخص<input name="refundable" inputMode="decimal" dir="ltr" className={field} /></label> : null}
              <label className="block text-xs font-bold">شروط الشركة كما تظهر للعميل *<textarea name="conditions" required minLength={5} maxLength={1000} rows={2} className={cx(field, "h-auto py-2")} /></label>
              <button type="submit" disabled={Boolean(busy)} className={cx(btn.base, btn.primary, btn.sm)}>{spinner("quote")}{item.status === "QUOTED" ? "تحديث المبالغ" : "إرسال المبالغ للعميل"}</button>
            </form>
          ) : null}

          {!finance && item.status === "READY" ? (
            <form onSubmit={(e) => withFile(e, "complete", `/${item.id}/complete`, "سُجّل التنفيذ وأُبلغ العميل.")} className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
              <label className="text-xs font-bold">مرجع شركة النقل *<input name="supplierReference" dir="ltr" required minLength={2} maxLength={80} className={field} /></label>
              <label className="text-xs font-bold">{item.extra ? "ملف أصدرته الشركة (بطاقة صعود، إيصال وزن…)" : item.kind === "CANCEL" ? "ملف التذكرة الباقية (إن كانت مشتركة)" : "التذكرة الجديدة"}<input name="file" type="file" accept=".pdf,image/jpeg,image/png,image/webp" className={cx(field, "py-1.5")} /></label>
              {item.extra ? <label className="text-xs font-bold sm:col-span-2">ما أكدته الشركة (يظهر للعميل)<input name="outcome" maxLength={300} placeholder="مثال: أُضيفت قطعة ٢٣ كجم لكل راكب" className={field} /></label> : null}
              {!item.extra && data.travelers.length > item.travelers.length ? <label className="inline-flex items-center gap-2 text-xs sm:col-span-2"><input type="checkbox" name="coversAll" />الملف الجديد يشمل بقية الركاب أيضًا</label> : null}
              <button type="submit" disabled={Boolean(busy)} className={cx(btn.base, btn.primary, btn.sm, "w-fit")}>{spinner("complete")}تم التنفيذ لدى الشركة</button>
            </form>
          ) : null}

          {!finance && ["REQUESTED", "QUOTED", "ACCEPTED"].includes(item.status) ? (
            <form className="flex flex-wrap items-end gap-2 border-t border-border pt-3" onSubmit={(e) => { e.preventDefault(); void act("reject", `/${item.id}/reject`, { note: String(new FormData(e.currentTarget).get("note")) }, "رُفض الطلب وأُبلغ العميل."); }}>
              <label className="min-w-48 flex-1 text-xs font-bold">سبب الرفض (يظهر للعميل)<input name="note" required minLength={5} maxLength={500} className={field} /></label>
              <button type="submit" disabled={Boolean(busy)} className={cx(btn.base, btn.secondary, btn.sm)}>{spinner("reject")}رفض</button>
            </form>
          ) : null}

          {item.status === "REFUND_DUE" ? (finance ? (
            <form onSubmit={(e) => withFile(e, "refund", `/${item.id}/refund`, "سُجّل التحويل وأُبلغ العميل.")} className="grid gap-3 border-t border-border pt-3 sm:grid-cols-[1fr_auto] sm:items-end">
              {item.bank ? <p className="sm:col-span-2">حوّل <bdi dir="ltr" className="font-extrabold">{item.quote?.refundable} {item.quote?.currency}</bdi> إلى {item.bank.beneficiary} — {item.bank.bankName} — <bdi dir="ltr" className="font-mono">{item.bank.accountNumber}</bdi></p> : null}
              <label className="text-xs font-bold">إثبات التحويل *<input name="file" type="file" required accept=".pdf,image/jpeg,image/png,image/webp" className={cx(field, "py-1.5")} /></label>
              <button type="submit" disabled={Boolean(busy)} className={cx(btn.base, btn.primary, btn.sm)}>{spinner("refund")}سجّل التحويل</button>
            </form>
          ) : <p className="border-t border-border pt-3 text-xs text-muted-foreground">الاسترداد لدى المالية: «الفواتير والتسويات» ← الاستردادات المستحقة.</p>) : null}
          {item.hasEvidence && finance ? <a className="text-xs font-bold text-[var(--nh-primary-ink)] underline" href={`${API_URL}${base}/${item.id}/refund/file`}>إثبات التحويل</a> : null}
        </section>
      ))}
      {data?.extras?.length && !finance ? <StaffExtra data={data} busy={Boolean(busy)} onSend={(body) => void act("open", "", body, "فُتح الطلب. حدّد السعر والشروط.")} /> : null}
      {data?.canAsk && !finance ? (
        <form className={card} onSubmit={(e) => { e.preventDefault(); const form = new FormData(e.currentTarget); const kind = String(form.get("kind")); const note = String(form.get("note")); void act("open", "", { kind, travelerIds: form.getAll("traveler").map(String), ...(kind === "CANCEL" ? { reason: note } : { data: { note } }) }, "فُتح الطلب. حدّد المبالغ والشروط ليوافق عليها العميل."); }}>
          <h3 className="font-extrabold">فتح تعديل أو إلغاء نيابة عن العميل</h3>
          <p className="text-xs text-muted-foreground">مثل إلغاء الشركة للرحلة. لا يُنفَّذ شيء قبل موافقة العميل على المبالغ.</p>
          <div className="grid gap-3 sm:grid-cols-[auto_1fr_auto] sm:items-end">
            <label className="text-xs font-bold">النوع<select name="kind" className={field}><option value="CANCEL">إلغاء واسترداد</option><option value="MODIFY">تعديل</option></select></label>
            <label className="text-xs font-bold">السبب أو التعديل المطلوب *<input name="note" required minLength={3} maxLength={300} className={field} /></label>
            <button type="submit" disabled={Boolean(busy)} className={cx(btn.base, btn.secondary, btn.sm)}>{spinner("open")}فتح</button>
          </div>
          {data.travelers.length > 1 ? <div className="flex flex-wrap gap-3 text-xs">{data.travelers.map((t) => <label key={t.id} className="inline-flex items-center gap-1"><input type="checkbox" name="traveler" value={t.id} defaultChecked />{t.name}</label>)}</div> : null}
        </form>
      ) : null}
    </div>
  );
}

/** What the manager set for this service: a help for the quote, never sent by itself. */
function ServiceHint({ service }: { service?: { fee: string | null; currency: string; terms: string } }) {
  if (!service?.fee && !service?.terms) return null;
  return <p className="rounded-[10px] bg-muted p-2 text-xs">{service.fee ? <>الرسوم المعتادة <bdi dir="ltr">{service.fee} {service.currency}</bdi>. </> : null}{service.terms}</p>;
}

/** Staff ask for a service on the customer's behalf; the customer still agrees to the price. */
function StaffExtra({ data, busy, onSend }: { data: Data; busy: boolean; onSend: (body: object) => void }) {
  const [kind, setKind] = React.useState("");
  const extra = data.extras.find((row) => row.kind === kind);
  return (
    <form className={card} onSubmit={(e) => { e.preventDefault(); if (extra) onSend({ kind, travelerIds: data.travelers.map((t) => t.id), data: readExtraFields(extra, new FormData(e.currentTarget)) }); }}>
      <h3 className="font-extrabold">خدمة بعد الحجز نيابة عن العميل</h3>
      <label className="block text-xs font-bold">الخدمة<select value={kind} onChange={(e) => setKind(e.target.value)} required className={field}><option value="">اختر</option>{data.extras.map((row) => <option key={row.kind} value={row.kind}>{row.label}</option>)}</select></label>
      {extra ? <ExtraFields extra={extra} /> : null}
      <button type="submit" disabled={busy || !extra} className={cx(btn.base, btn.secondary, btn.sm)}>فتح الخدمة</button>
    </form>
  );
}

/** Finance: refunds the customer and the agency have already agreed on. */
export function RefundsDue() {
  const [rows, setRows] = React.useState<{ requestId: string; customer: string; service: string | null; status: string }[]>([]);
  const [reload, setReload] = React.useState(0);
  React.useEffect(() => {
    let cancelled = false;
    adminRequest<{ data: { requestId: string; customer: string; service: string | null; status: string }[] }>("/ticket-cases").then((p) => { if (!cancelled) setRows(p.data.filter((r) => r.status === "REFUND_DUE")); }).catch(() => {});
    return () => { cancelled = true; };
  }, [reload]);
  if (!rows.length) return null;
  return (
    <section className="space-y-3 rounded-[14px] border border-border bg-card p-5" data-testid="refunds-due">
      <h2 className="text-base font-extrabold">الاستردادات المستحقة ({rows.length})</h2>
      {rows.map((row) => <details key={row.requestId} className="rounded-[10px] border border-border p-3"><summary className="cursor-pointer text-sm font-bold">{row.customer}{row.service ? ` — ${row.service}` : ""}</summary><div className="mt-3"><TicketCasesPanel requestId={row.requestId} finance onChanged={() => setReload((n) => n + 1)} /></div></details>)}
    </section>
  );
}
