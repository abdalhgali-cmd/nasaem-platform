"use client";

import * as React from "react";
import { Loader2, TicketCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api-url";
import { customerErrorMessage } from "@/lib/network-error";

// Changing or cancelling a paid ticket (backend ticket-cases/). The customer
// asks, sees the exact amounts the agency stated, and agrees before anything
// is done.
export type TicketCase = {
  id: string; kind: "MODIFY" | "CANCEL"; label: string; status: string; statusText: string; open: boolean; travelers: string[]; requested: string; note: string | null; refunded: boolean; canWithdraw: boolean;
  quote: { base: string | null; lines: { label: string; amount: string }[]; total: string; refundable: string; currency: string; conditions: string } | null;
  payment: { requestId: string; paymentStatus: string } | null; bank: { beneficiary: string; bankName: string; accountNumber: string } | null;
};
export type TicketCases = { service: string; cases: TicketCase[]; canAsk: boolean; wholeRequest: boolean; terms: { change: string | null; cancel: string | null } | null; travelers: { id: string; name: string }[] };
type Sailing = { id: string; directionLabel: string; date: string; vessel: string; departureTime: string | null; classes: { key: string; label: string; fare: { adult: string; currency: string } | null }[] };

const field = "mt-1 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal";
type Send = (path: string, body: object) => Promise<void>;

export function QuoteLines({ quote, kind }: { quote: NonNullable<TicketCase["quote"]>; kind: string }) {
  const row = (label: string, value: string, strong = false) => <li key={label} className={`flex justify-between gap-3 ${strong ? "border-t border-border pt-1 font-bold" : ""}`}><span>{label}</span><bdi dir="ltr">{value} {quote.currency}</bdi></li>;
  return (
    <>
      <ul className="mt-2 grid gap-1">
        {kind === "CANCEL" && quote.base ? row("المدفوع عن هذه التذاكر", quote.base) : null}
        {quote.lines.map((line) => row(line.label, kind === "CANCEL" ? `- ${line.amount}` : line.amount))}
        {kind === "CANCEL" || Number(quote.refundable) > 0 ? row("المبلغ المسترد", quote.refundable, true) : row("المطلوب سداده", quote.total, true)}
      </ul>
      <p className="mt-2 whitespace-pre-line text-muted-foreground">الشروط: {quote.conditions}</p>
    </>
  );
}

function Answer({ item, busy, send }: { item: TicketCase; busy: boolean; send: Send }) {
  const quote = item.quote!;
  const refund = Number(quote.refundable) > 0;
  return (
    <form className="mt-3 grid gap-3" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void send(`ticket-cases/${encodeURIComponent(item.id)}/answer`, { accept: true, acceptedTotal: quote.total, acceptedRefund: quote.refundable, acceptedCurrency: quote.currency, ...(refund ? { bank: { beneficiary: String(data.get("beneficiary")), bankName: String(data.get("bankName")), accountNumber: String(data.get("accountNumber")) } } : {}) });
    }}>
      {refund ? (
        <fieldset className="grid gap-2 sm:grid-cols-3"><legend className="font-semibold">الحساب الذي نحوّل إليه</legend>
          <label>اسم صاحب الحساب *<input name="beneficiary" required minLength={3} maxLength={120} autoComplete="name" className={field} /></label>
          <label>البنك *<input name="bankName" required minLength={2} maxLength={120} className={field} /></label>
          <label>رقم الحساب أو الآيبان *<input name="accountNumber" dir="ltr" required pattern="[A-Za-z0-9 \-]{6,40}" autoComplete="off" className={field} /></label>
          <p className="text-muted-foreground sm:col-span-3">تظهر بيانات الحساب للمالية فقط.</p>
        </fieldset>
      ) : null}
      <label className="flex items-start gap-2"><input type="checkbox" required className="mt-0.5 size-4 accent-primary" /><span>أوافق على المبالغ والشروط أعلاه.</span></label>
      <div className="flex flex-wrap gap-2"><Button type="submit" size="sm" variant="gold" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}{item.kind === "CANCEL" ? "تأكيد الإلغاء" : "تأكيد التعديل"}</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void send(`ticket-cases/${encodeURIComponent(item.id)}/answer`, { accept: false })}>لا أوافق</Button></div>
    </form>
  );
}

function AskForm({ kind, data, busy, send, onClose }: { kind: "MODIFY" | "CANCEL"; data: TicketCases; busy: boolean; send: Send; onClose: () => void }) {
  const [sailings, setSailings] = React.useState<Sailing[] | null>(null);
  const [sailing, setSailing] = React.useState("");
  const ferry = data.service === "FERRY" && kind === "MODIFY";
  React.useEffect(() => {
    if (!ferry) return;
    let cancelled = false;
    fetch(`${API_URL}/ferries/public`, { cache: "no-store" }).then((r) => r.json()).then((p) => { if (!cancelled) setSailings(p?.data?.sailings ?? []); }).catch(() => { if (!cancelled) setSailings([]); });
    return () => { cancelled = true; };
  }, [ferry]);
  const chosen = sailings?.find((s) => s.id === sailing);
  const terms = kind === "CANCEL" ? data.terms?.cancel : data.terms?.change;
  return (
    <form className="mt-3 grid gap-3 rounded-lg border border-border bg-background p-3" onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const note = String(form.get("note") || "").trim();
      void send("ticket-cases", { kind, travelerIds: kind === "MODIFY" && data.wholeRequest ? [] : form.getAll("traveler").map(String), ...(kind === "CANCEL" ? { ...(note ? { reason: note } : {}) } : { data: { ...(sailing ? { sailing, classKey: String(form.get("classKey") || "") } : {}), ...(note ? { note } : {}) } }) });
    }}>
      {terms ? <p className="whitespace-pre-line rounded-lg bg-amber-500/10 p-2">الشروط: {terms}</p> : null}
      {ferry && sailings === null ? <Loader2 className="size-4 animate-spin" /> : null}
      {ferry && sailings?.length ? (
        <>
          <label className="font-semibold">الرحلة الجديدة<select value={sailing} onChange={(e) => setSailing(e.target.value)} className={field}><option value="">اختر</option>{sailings.map((s) => <option key={s.id} value={s.id}>{s.directionLabel} — {s.date} — {s.vessel}{s.departureTime ? ` — ${s.departureTime}` : ""}</option>)}</select></label>
          {chosen ? <label className="font-semibold">الدرجة<select name="classKey" key={chosen.id} required className={field}>{chosen.classes.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></label> : null}
        </>
      ) : null}
      {data.travelers.length > 1 && !(kind === "MODIFY" && data.wholeRequest) ? <fieldset><legend className="font-semibold">لمن؟</legend>{data.travelers.map((t) => <label key={t.id} className="mt-1 flex items-center gap-2"><input type="checkbox" name="traveler" value={t.id} defaultChecked className="size-4 accent-primary" />{t.name}</label>)}</fieldset> : null}
      {kind === "MODIFY" && data.wholeRequest && data.travelers.length > 1 ? <p className="text-muted-foreground">يشمل التعديل كل ركاب الطلب.</p> : null}
      <label className="font-semibold">{kind === "CANCEL" ? "السبب (اختياري)" : sailing ? "ملاحظة (اختياري)" : "التعديل المطلوب *"}<input name="note" required={kind === "MODIFY" && !sailing} maxLength={300} className={field} /></label>
      <p className="text-muted-foreground">تعرض عليك الوكالة المبالغ والشروط أولًا، ولا يُنفَّذ شيء قبل موافقتك.</p>
      <div className="flex gap-2"><Button type="submit" size="sm" variant="gold" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}إرسال الطلب</Button><Button type="button" size="sm" variant="ghost" onClick={onClose}>رجوع</Button></div>
    </form>
  );
}

export function TicketCasesSection({ requestId, data, onActionComplete }: { requestId: string; data: TicketCases; onActionComplete: () => Promise<void> }) {
  const [asking, setAsking] = React.useState<"MODIFY" | "CANCEL" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const send: Send = async (path, body) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/tracking/requests/${encodeURIComponent(requestId)}/${path}`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await res.json().catch(() => null);
      if (!res.ok || payload?.success === false) throw new Error(payload?.message || "تعذّر حفظ طلبك");
      setAsking(null);
      await onActionComplete();
    } catch (err) {
      setError(customerErrorMessage(err, "تعذّر حفظ طلبك، حاول مرة أخرى"));
    } finally {
      setBusy(false);
    }
  };
  if (!data.canAsk && !data.cases.length) return null;
  return (
    <section className="mt-3 rounded-xl border border-border bg-card p-3 text-xs" data-testid="ticket-cases" aria-label="تعديل التذكرة أو إلغاؤها">
      <h4 className="flex items-center gap-2 text-sm font-bold"><TicketCheck className="size-4 text-primary" />تعديل التذكرة أو إلغاؤها</h4>
      {data.cases.slice(0, 4).map((item) => (
        <div key={item.id} className="mt-2 rounded-lg bg-primary/5 p-3" data-testid="ticket-case" data-status={item.status}>
          <p className="flex flex-wrap justify-between gap-2 font-bold"><span>{item.label}</span><span>{item.statusText}</span></p>
          {item.requested ? <p className="mt-1">{item.requested}</p> : null}
          {item.kind === "CANCEL" && item.travelers.length ? <p className="mt-1 text-muted-foreground">{item.travelers.join("، ")}</p> : null}
          {item.note ? <p className="mt-1">{item.note}</p> : null}
          {item.quote ? <QuoteLines quote={item.quote} kind={item.kind} /> : null}
          {item.status === "QUOTED" ? <Answer item={item} busy={busy} send={send} /> : null}
          {item.status === "ACCEPTED" && item.payment ? <p className="mt-2 font-semibold">أكمل سداد رسوم التعديل من الطلب المرتبط في هذه الصفحة.</p> : null}
          {item.canWithdraw ? <button type="button" className="mt-2 underline" disabled={busy} onClick={() => void send(`ticket-cases/${encodeURIComponent(item.id)}/withdraw`, {})}>سحب الطلب</button> : null}
        </div>
      ))}
      {data.canAsk && !asking ? <div className="mt-3 flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" onClick={() => setAsking("MODIFY")}>طلب تعديل</Button><Button type="button" size="sm" variant="outline" onClick={() => setAsking("CANCEL")}>طلب إلغاء</Button></div> : null}
      {data.canAsk && asking ? <AskForm key={asking} kind={asking} data={data} busy={busy} send={send} onClose={() => setAsking(null)} /> : null}
      {error ? <p role="alert" className="mt-2 text-red-600 dark:text-red-400">{error}</p> : null}
    </section>
  );
}
