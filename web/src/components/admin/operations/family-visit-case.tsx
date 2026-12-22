"use client";

import * as React from "react";
import { CalendarClock, FileText, Loader2, Receipt } from "lucide-react";
import { API_URL } from "@/lib/api-url";
import { adminRequest } from "@/lib/admin-api";
import { Notice, btn, cx } from "@/components/admin/operations/ops-ui";

// Staff side of a family visit: each supporting document (copy, original,
// attestations, exceptions), the biometric appointment and the embassy
// receipts. The server owns the order of the steps and says why one is refused.
type Doc = { id: string; key: string; label: string; reason: string; traveler: string | null; state: string; stateLabel: string; ready: boolean; originalRequired: boolean; note: string | null; documentId: string | null; attestations: { authority: string; done: boolean }[] };
type Appointment = { id: string; status: string; label: string; center: string; preferredDate: string; time: string | null; accepted: boolean; reference: string | null; note: string | null };
export type FamilyVisitCaseData = { documents: Doc[]; appointment: Appointment | null; history: Appointment[]; embassyReceipts: { id: string; label: string; publishedAt: string }[]; evidenceOptions: { key: string; label: string }[]; notReady: number; yellowCard: string | null };
const STATES: [string, string][] = [["COPY_UPLOADED", "رُفعت الصورة"], ["REVIEWED", "رُوجعت الصورة"], ["ORIGINAL_REQUIRED", "مطلوب الأصل"], ["ORIGINAL_RECEIVED", "استلمنا الأصل"], ["ATTESTATION_REQUIRED", "يحتاج توثيقًا"], ["READY", "جاهز"]];
const field = "mt-1 h-10 w-full rounded-[10px] border border-[var(--nh-line-strong)] bg-background px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";
const card = "space-y-3 rounded-[14px] border border-border bg-card p-4";

export function FamilyVisitCase({ caseId, visit, travelers, onChanged }: { caseId: string; visit: FamilyVisitCaseData; travelers: { id: string; name: string }[]; onChanged: () => void }) {
  const [busy, setBusy] = React.useState("");
  const [message, setMessage] = React.useState<{ tone: "success" | "error"; text: string } | null>(null);
  const base = `/contact-requests/${encodeURIComponent(caseId)}`;
  async function act(key: string, path: string, init: RequestInit, success: string) {
    setBusy(key);
    setMessage(null);
    try {
      await adminRequest(`${base}/${path}`, init);
      setMessage({ tone: "success", text: success });
      onChanged();
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "تعذر الحفظ" });
    } finally {
      setBusy("");
    }
  }
  const json = (method: string, body: object): RequestInit => ({ method, body: JSON.stringify(body) });

  function saveDocument(event: React.FormEvent<HTMLFormElement>, doc: Doc) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const status = String(data.get("status") || "");
    const note = String(data.get("note") || "").trim();
    const waive = data.get("waive") === "on";
    void act(doc.id, `family-visit/documents/${doc.id}`, json("PATCH", {
      ...(status ? { status } : {}), attestations: doc.attestations.map((a, i) => ({ authority: a.authority, done: data.get(`attest-${i}`) === "on" })),
      ...(waive !== (doc.state === "WAIVED") ? { waive } : {}), note,
    }), "حُفظت حالة المستند.");
  }
  function book(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    // The time is typed as the center's local time (Khartoum, UTC+2).
    void act("book", "family-visit/appointment", json("POST", { action: "BOOK", scheduledAt: `${data.get("date")}T${data.get("time")}:00+02:00`, reference: String(data.get("reference") || "") }), "سُجّل الموعد وأُبلغ العميل.");
  }
  const { appointment } = visit;
  return (
    <div className="space-y-4" data-testid="family-visit-case">
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      <section className={card}>
        <h3 className="flex items-center gap-2 text-sm font-extrabold"><FileText className="size-4 text-[var(--nh-nile)]" aria-hidden="true" />مستندات القرابة{visit.notReady ? <span className="rounded-md bg-[var(--nh-warning-soft)] px-2 text-xs text-[var(--nh-warning-ink)]">{visit.notReady} غير جاهز</span> : null}</h3>
        {visit.documents.length ? visit.documents.map((doc) => (
          <form key={`${doc.id}-${doc.state}-${doc.note}`} onSubmit={(e) => saveDocument(e, doc)} className="space-y-2 rounded-[10px] bg-muted/40 p-3 text-sm" data-testid="supporting-document-case" data-state={doc.state}>
            <p className="font-bold">{doc.label}{doc.traveler ? ` — ${doc.traveler}` : ""} · <span className={doc.ready ? "text-[var(--nh-success-ink)]" : "text-[var(--nh-warning-ink)]"}>{doc.stateLabel}</span></p>
            <p className="text-xs text-muted-foreground">{doc.reason}{doc.originalRequired ? " · الأصل مطلوب" : ""}{doc.documentId ? <> · <a className="font-bold text-[var(--nh-primary-ink)] underline" target="_blank" rel="noopener" href={`${API_URL}${base}/documents/${encodeURIComponent(doc.documentId)}/file`}>فتح الصورة</a></> : null}</p>
            {doc.attestations.length ? <div className="flex flex-wrap gap-4">{doc.attestations.map((a, i) => <label key={a.authority} className="inline-flex items-center gap-2"><input type="checkbox" name={`attest-${i}`} defaultChecked={a.done} />موثق من {a.authority}</label>)}</div> : null}
            <div className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
              <label className="text-xs font-bold">الحالة<select name="status" defaultValue={STATES.some(([s]) => s === doc.state) ? doc.state : ""} className={field}><option value="">بلا تغيير</option>{STATES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label className="text-xs font-bold">ملاحظة للعميل أو سبب الاستثناء<input name="note" maxLength={500} defaultValue={doc.note ?? ""} className={field} /></label>
              <button type="submit" disabled={Boolean(busy)} className={cx(btn.base, btn.secondary, btn.sm)}>{busy === doc.id ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}حفظ</button>
            </div>
            <label className="inline-flex items-center gap-2 text-xs"><input type="checkbox" name="waive" defaultChecked={doc.state === "WAIVED"} />غير مطلوب في هذه الحالة (يلزم كتابة السبب)</label>
          </form>
        )) : <p className="text-sm text-muted-foreground">لا مستندات قرابة مطلوبة حسب القواعد.</p>}
        <details className="text-sm"><summary className="cursor-pointer text-xs font-bold">طلب مستند إضافي</summary>
          <form className="mt-2 grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); void act("add", "family-visit/documents", json("POST", { key: data.get("key"), travelerId: data.get("travelerId") || null, reason: String(data.get("reason")) }), "أُضيف المستند وأُبلغ العميل."); }}>
            <label className="text-xs font-bold">المستند<select name="key" required className={field}>{visit.evidenceOptions.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select></label>
            <label className="text-xs font-bold">يخص<select name="travelerId" className={field}><option value="">الطلب كله</option>{travelers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            <label className="text-xs font-bold">السبب<input name="reason" required minLength={5} maxLength={300} className={field} /></label>
            <button type="submit" disabled={Boolean(busy)} className={cx(btn.base, btn.secondary, btn.sm)}>إضافة</button>
          </form>
        </details>
      </section>

      <section className={card} data-testid="biometric-case" data-status={appointment?.status ?? "NONE"}>
        <h3 className="flex items-center gap-2 text-sm font-extrabold"><CalendarClock className="size-4 text-[var(--nh-nile)]" aria-hidden="true" />موعد البصمة</h3>
        {appointment ? <p className="text-sm"><b>{appointment.label}</b> · {appointment.center} · {appointment.time ? <bdi dir="ltr">{appointment.time}</bdi> : <>المفضل <bdi dir="ltr">{appointment.preferredDate}</bdi></>}{appointment.accepted ? " · وافق عليه العميل" : ""}{appointment.reference ? <> · مرجع <bdi dir="ltr">{appointment.reference}</bdi></> : null}</p> : <p className="text-sm text-muted-foreground">لم يطلب العميل موعدًا بعد.</p>}
        {visit.notReady && appointment && ["REQUESTED", "CONFIRMED"].includes(appointment.status) ? <p className="text-xs font-bold text-[var(--nh-warning-ink)]">{visit.notReady} مستند قد لا يجهز قبل الموعد.</p> : null}
        {appointment?.status === "REQUESTED" ? (
          <form onSubmit={book} className="grid gap-3 sm:grid-cols-4 sm:items-end">
            <label className="text-xs font-bold">التاريخ المحجوز<input name="date" type="date" required defaultValue={appointment.time?.slice(0, 10) ?? appointment.preferredDate} className={field} /></label>
            <label className="text-xs font-bold">الوقت<input name="time" type="time" required defaultValue={appointment.time?.slice(11) ?? "09:00"} className={field} /></label>
            <label className="text-xs font-bold">المرجع<input name="reference" dir="ltr" maxLength={80} className={field} /></label>
            <button type="submit" disabled={Boolean(busy)} className={cx(btn.base, btn.primary, btn.sm)}>{busy === "book" ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}تسجيل الحجز</button>
            <p className="text-xs text-muted-foreground sm:col-span-4">إذا اختلف التاريخ عن طلب العميل يُعرض عليه أولًا، ولا يتأكد قبل موافقته.</p>
          </form>
        ) : null}
        {appointment?.status === "CONFIRMED" ? <div className="flex flex-wrap gap-2">{([["ATTENDED", "تمت البصمة"], ["NO_SHOW", "لم يحضر"]] as const).map(([action, label]) => <button key={action} type="button" disabled={Boolean(busy)} className={cx(btn.base, action === "ATTENDED" ? btn.primary : btn.secondary, btn.sm)} onClick={() => void act(action, "family-visit/appointment", json("POST", { action }), "سُجّلت النتيجة.")}>{label}</button>)}</div> : null}
        {visit.history.length > 1 ? <details className="text-xs"><summary className="cursor-pointer font-bold">المواعيد السابقة</summary><ul className="mt-1">{visit.history.slice(1).map((a) => <li key={a.id}>{a.label} · <bdi dir="ltr">{a.time ?? a.preferredDate}</bdi></li>)}</ul></details> : null}
      </section>

      <section className={card}>
        <h3 className="flex items-center gap-2 text-sm font-extrabold"><Receipt className="size-4 text-[var(--nh-nile)]" aria-hidden="true" />إيصالات رسوم السفارة</h3>
        <ul className="text-sm">{visit.embassyReceipts.map((r) => <li key={r.id}><a className="font-bold text-[var(--nh-primary-ink)] underline" target="_blank" rel="noopener" href={`${API_URL}${base}/deliverables/${encodeURIComponent(r.id)}/file`}>{r.label}</a></li>)}</ul>
        <form className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end" onSubmit={(event) => { event.preventDefault(); void act("embassy", "family-visit/embassy-receipts", { method: "POST", body: new FormData(event.currentTarget) }, "رُفع الإيصال وأصبح متاحًا للعميل."); }}>
          <label className="text-xs font-bold">إيصال السفارة<input name="file" type="file" required accept=".pdf,image/jpeg,image/png,image/webp" className={cx(field, "py-1.5")} /></label>
          <button type="submit" disabled={Boolean(busy)} className={cx(btn.base, btn.secondary, btn.sm)}>{busy === "embassy" ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}رفع للعميل</button>
        </form>
        {visit.yellowCard ? <p className="text-sm">كرت الحمى الصفراء: {visit.yellowCard === "HAVE" ? "متوفر" : "غير متوفر — تواصل مع العميل"}</p> : null}
      </section>
    </div>
  );
}
