"use client";

import * as React from "react";
import { CalendarClock, CheckCircle2, FileUp, Loader2, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { siteConfig } from "@/lib/site-config";
import { API_URL } from "@/lib/api-url";

// The family visit's own part of /track (backend family-visit-view.js): the
// supporting documents and where their originals stand, the biometric
// appointment and its fees, the embassy receipts and the yellow-fever card.
// Every amount is the server's and is agreed to before anything is opened.
type Fee = { perPerson: string; people: number; total: string; currency: string };
type Child = { id: string; paymentStatus: string; status: string } | null;
export type FamilyVisit = {
  documents: {
    id: string; label: string; reason: string; hint: string; traveler: string | null; state: string; stateLabel: string; ready: boolean; originalRequired: boolean; note: string | null; canUpload: boolean;
    attestations: { authority: string; done: boolean }[]; assistance: { type: "OBTAIN" | "ATTEST"; label: string; price: { total: string; currency: string } | null; request: Child }[];
  }[];
  appointment: { status: string; label: string; center: string; preferredDate: string; time: string | null } | null;
  canRequest: boolean;
  noShowFee: (Fee & { request: Child }) | null;
  changeFee: Fee | null;
  preferredCenter: string | null;
  centers: { id: string; name: string; city: string; address: string; mapUrl: string; branch: string; workingHours: string; instructions: string; suggested: string[] }[];
  arriveBeforeHours: number;
  embassyReceipts: { id: string; label: string }[];
  yellowCard: "HAVE" | "NONE" | null;
};

const box = "mt-3 rounded-lg border border-border bg-background p-3 text-xs";
const field = "mt-1 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm";
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
type Send = (path: string, body: object | FormData) => Promise<boolean>;

function Agree({ label, action, busy, onConfirm }: { label: React.ReactNode; action: string; busy: boolean; onConfirm: () => void }) {
  const [agreed, setAgreed] = React.useState(false);
  return (
    <div className="mt-2">
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>{label}</span></label>
      <Button type="button" size="sm" variant="gold" className="mt-2" disabled={!agreed || busy} onClick={onConfirm}>{action}</Button>
    </div>
  );
}

export function FamilyVisitSection({ requestId, visit, closed, issued, canChange, busy, send }: { requestId: string; visit: FamilyVisit; closed: boolean; issued: boolean; canChange: boolean; busy: boolean; send: Send }) {
  const [asking, setAsking] = React.useState<string | null>(null);
  const [changing, setChanging] = React.useState(false);
  const [centerId, setCenterId] = React.useState(visit.preferredCenter && visit.centers.some((c) => c.id === visit.preferredCenter) ? visit.preferredCenter : visit.centers[0]?.id ?? "");
  const [date, setDate] = React.useState("");
  const centre = visit.centers.find((c) => c.id === centerId);
  const { appointment } = visit;
  const upload = (id: string, file: File | undefined) => {
    if (!file) return;
    const body = new FormData();
    body.set("file", file);
    void send(`family-visit/documents/${encodeURIComponent(id)}`, body);
  };
  const picker = (
    <>
      <label className="font-semibold">المركز<select value={centerId} onChange={(e) => setCenterId(e.target.value)} className={field}>{visit.centers.map((c) => <option key={c.id} value={c.id}>{c.name} — {c.city}</option>)}</select></label>
      <label className="mt-2 block font-semibold">التاريخ المفضل *<input type="date" value={date} min={tomorrow()} onChange={(e) => setDate(e.target.value)} className={field} /></label>
      {centre?.suggested.length ? <p className="mt-2 flex flex-wrap items-center gap-2">نقترح: {centre.suggested.map((d) => <button key={d} type="button" className="rounded-full border border-border px-2 py-1" aria-pressed={date === d} onClick={() => setDate(d)}><bdi dir="ltr">{d}</bdi></button>)}</p> : null}
      {centre?.instructions ? <p className="mt-2 text-muted-foreground">{centre.instructions}</p> : null}
    </>
  );
  return (
    <div data-testid="family-visit">
      {visit.documents.length ? (
        <section className={box} aria-label="مستندات القرابة">
          <h4 className="text-sm font-bold">مستندات إثبات القرابة</h4>
          <p className="mt-1 text-muted-foreground">الصورة للمراجعة الأولية. ما يلزم أصله يُسلَّم في الفرع قبل موعد البصمة.</p>
          <ul className="mt-2 grid gap-2">
            {visit.documents.map((doc) => (
              <li key={doc.id} className="rounded-lg bg-primary/5 p-2" data-testid="supporting-document" data-state={doc.state}>
                <p className="flex flex-wrap items-center justify-between gap-2 font-bold"><span>{doc.label}{doc.traveler ? ` — ${doc.traveler}` : ""}</span><span className={doc.ready ? "text-emerald-700 dark:text-emerald-400" : "text-amber-800 dark:text-amber-300"}>{doc.stateLabel}</span></p>
                <p className="text-muted-foreground">{doc.reason}. {doc.hint}</p>
                {doc.attestations.length && doc.state !== "WAIVED" ? <p>التوثيق: {doc.attestations.map((a) => `${a.authority}${a.done ? " ✓" : ""}`).join("، ")}{doc.originalRequired ? " · الأصل مطلوب" : ""}</p> : null}
                {doc.note ? <p className="text-amber-800 dark:text-amber-300">{doc.note}</p> : null}
                {doc.canUpload ? <label className="mt-1 inline-flex cursor-pointer items-center gap-1 font-bold text-primary dark:text-secondary"><FileUp className="size-4" />{doc.state === "MISSING" ? "رفع صورة المستند" : "رفع صورة بديلة"}<input type="file" className="sr-only" disabled={busy} accept="image/*,.pdf" onChange={(e) => { upload(doc.id, e.target.files?.[0]); e.target.value = ""; }} /></label> : null}
                {doc.assistance.map((help) => {
                  const key = `${doc.id}:${help.type}`;
                  if (help.request) return <p key={key} className="mt-1">{help.type === "OBTAIN" ? "طلبت استخراجه" : "طلبت توثيقه"}: {help.request.paymentStatus === "CONFIRMED" ? "تأكد السداد والعمل جارٍ." : help.request.paymentStatus === "NOT_REQUIRED" ? "ستصلك الوكالة بالسعر." : "أكمل السداد من الطلب المرتبط في هذه الصفحة."}</p>;
                  if (asking !== key) return <button key={key} type="button" className="me-3 mt-1 underline" onClick={() => setAsking(key)}>{help.label}</button>;
                  return <div key={key} className="mt-2 rounded-lg bg-background p-2">{help.price
                    ? <Agree busy={busy} action="تأكيد الطلب" label={<>أوافق على رسوم إضافية <bdi dir="ltr">{help.price.total} {help.price.currency}</bdi> منفصلة عن رسوم الزيارة.</>} onConfirm={() => void send(`family-visit/documents/${doc.id}/assistance`, { type: help.type, acceptedTotal: help.price!.total, acceptedCurrency: help.price!.currency })} />
                    : <><p>ترسل لك الوكالة السعر أولًا، ولا رسوم قبل موافقتك.</p><Button type="button" size="sm" variant="gold" className="mt-2" disabled={busy} onClick={() => void send(`family-visit/documents/${doc.id}/assistance`, { type: help.type })}>اطلب السعر</Button></>}</div>;
                })}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className={box} data-testid="biometric" data-status={appointment?.status ?? "NONE"}>
        <h4 className="flex items-center gap-2 text-sm font-bold"><CalendarClock className="size-4 text-primary" />موعد البصمة</h4>
        {appointment ? <p className="mt-1"><b>{appointment.label}</b> — {appointment.center}، {appointment.time ? <bdi dir="ltr">{appointment.time}</bdi> : <>التاريخ المفضل <bdi dir="ltr">{appointment.preferredDate}</bdi></>}</p> : !visit.canRequest ? <p className="mt-1 text-muted-foreground">يُطلب الموعد بعد تأكيد السداد.</p> : null}
        {appointment?.status === "CONFIRMED" ? <p className="mt-1 text-muted-foreground">احضر إلى فرع الوكالة قبل الموعد بـ{visit.arriveBeforeHours} ساعة لاستلام الأوراق.</p> : null}
        {appointment?.status === "PROPOSED" ? <div className="mt-2 flex gap-2"><Button type="button" size="sm" variant="gold" disabled={busy} onClick={() => void send("family-visit/appointment/answer", { accept: true })}>أوافق على هذا الموعد</Button><Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void send("family-visit/appointment/answer", { accept: false })}>لا يناسبني</Button></div> : null}
        {visit.noShowFee && !visit.canRequest ? (visit.noShowFee.request
          ? <p className="mt-2">أكمل سداد رسوم عدم الحضور من الطلب المرتبط، ثم اطلب موعدًا جديدًا.</p>
          : <Agree busy={busy} action="الموافقة والانتقال للسداد" label={<>لطلب موعد جديد أوافق على رسوم عدم الحضور: <bdi dir="ltr">{visit.noShowFee.perPerson} {visit.noShowFee.currency}</bdi> × {visit.noShowFee.people} = <bdi dir="ltr">{visit.noShowFee.total} {visit.noShowFee.currency}</bdi>.</>} onConfirm={() => void send("family-visit/no-show-fee", { acceptedTotal: visit.noShowFee!.total, acceptedCurrency: visit.noShowFee!.currency, acceptFee: true })} />) : null}
        {visit.canRequest ? <div className="mt-2" data-testid="biometric-form">{picker}<p className="mt-2 text-muted-foreground">تحجز الوكالة الموعد، ولا يُعد مؤكدًا قبل إشعارك.</p><Button type="button" size="sm" variant="gold" className="mt-2" disabled={busy || !date} onClick={() => void send("family-visit/appointment", { centerId, preferredDate: date })}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}طلب الموعد</Button></div> : null}
        {canChange && !changing ? <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setChanging(true)}>تغيير موعد البصمة</Button> : null}
        {canChange && changing ? (
          <div className="mt-2 rounded-lg border border-border p-2">{picker}
            {visit.changeFee
              ? (date ? <Agree key={date} busy={busy} action="إرسال طلب التغيير" label={<>أوافق على رسوم التغيير: <bdi dir="ltr">{visit.changeFee.total} {visit.changeFee.currency}</bdi>.</>} onConfirm={() => void send("changes", { kind: "BIOMETRIC_APPOINTMENT", data: { centerId, preferredDate: date, acceptedTotal: visit.changeFee!.total, acceptedCurrency: visit.changeFee!.currency } }).then((ok) => ok && setChanging(false))} /> : null)
              : <><p className="mt-2 text-muted-foreground">يراجع موظف طلبك أولًا. لا رسوم قبل موافقتك.</p><Button type="button" size="sm" variant="gold" className="mt-2" disabled={busy || !date} onClick={() => void send("changes", { kind: "BIOMETRIC_APPOINTMENT", data: { centerId, preferredDate: date } }).then((ok) => ok && setChanging(false))}>إرسال طلب التغيير</Button></>}
          </div>
        ) : null}
        {centre && (centre.address || centre.branch || centre.workingHours || centre.mapUrl) ? <p className="mt-2 flex flex-wrap items-center gap-2 text-muted-foreground"><MapPin className="size-4" />{[centre.address, centre.branch, centre.workingHours].filter(Boolean).join(" · ")}{centre.mapUrl ? <a className="underline" href={centre.mapUrl} target="_blank" rel="noopener noreferrer">الموقع على الخريطة</a> : null}</p> : null}
      </section>

      {visit.embassyReceipts.length ? <section className={box}><h4 className="text-sm font-bold">إيصالات رسوم السفارة</h4><ul className="mt-1">{visit.embassyReceipts.map((r) => <li key={r.id}><a className="underline" target="_blank" rel="noopener noreferrer" href={`${API_URL}/tracking/requests/${encodeURIComponent(requestId)}/deliverables/${encodeURIComponent(r.id)}/file`}>{r.label}</a></li>)}</ul></section> : null}

      {issued ? (
        <section className={box} data-testid="yellow-card">
          <h4 className="text-sm font-bold">هل لدى المسافرين كرت الحمى الصفراء؟</h4>
          {visit.yellowCard === "HAVE" ? <p className="mt-1 flex items-center gap-1"><CheckCircle2 className="size-4 text-emerald-600" />نعم، لديهم الكرت.</p>
            : visit.yellowCard === "NONE" ? <p className="mt-1">أبلغنا الموظف وسيتواصل معك. <a className="underline" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${siteConfig.whatsapp}`}>تواصل مع الموظف</a></p>
              : closed && !issued ? null : <div className="mt-2 flex gap-2"><Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void send("family-visit/yellow-card", { available: true })}>لدي الكرت</Button><Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void send("family-visit/yellow-card", { available: false })}>ليس لدي</Button></div>}
        </section>
      ) : null}
    </div>
  );
}
