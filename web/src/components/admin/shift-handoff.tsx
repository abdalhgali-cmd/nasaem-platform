"use client";

import * as React from "react";
import { API_URL } from "@/lib/api-url";

type Entry = { id: string; requestId: string; fromName: string; toName: string; lastAction: string; nextAction: string;
  dueAt: string; createdAt: string; resolvedAt: string | null; outcome: string; canAccept: boolean; canCancel: boolean; canReject?: boolean; late: boolean; note?: string | null };
type Info = { rows: Entry[]; staff: { id: string; fullName: string }[] };
const format = (value: string) => new Date(value).toLocaleString("ar-SD", { timeZone: "Africa/Khartoum", dateStyle: "short", timeStyle: "short" });
const labels: Record<string,string> = { ACCEPTED: "تم الاستلام", PENDING: "بانتظار الاستلام", CANCELLED: "ملغي", REJECTED: "اعتذر المستلم", SUPERSEDED: "انتهى بتغيّر الحالة" };
const button = "rounded-lg bg-primary px-3 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50";
const field = "w-full rounded-lg border border-border bg-background p-2 text-sm";

export function ShiftHandoff({ requestId, onChanged }: { requestId?: string; onChanged?: () => void }) {
  const url = API_URL + "/contact-requests/" + (requestId ? encodeURIComponent(requestId) + "/" : "") + "shift-handoffs";
  const [data, setData] = React.useState<Info | null>(null);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [version, reload] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    fetch(url, { credentials: "include", cache: "no-store", signal }).then(async res => {
      if (res.status === 403) return null;
      if (!res.ok) throw Error();
      return (await res.json()).data;
    }).then(value => { if (!signal.aborted) setData(value); })
      .catch(() => { if (!signal.aborted) setError("تعذر تحميل تسليم الوردية"); });
    return () => controller.abort();
  }, [url, version]);
  async function send(body: Record<string,string>) {
    setBusy(true); setError("");
    try {
      const res = await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await res.json();
      if (!res.ok || !result.success) throw Error(result.message || "تعذر تحديث التسليم");
      setData(null); reload(); onChanged?.();
    } catch (e) { setError(e instanceof Error ? e.message : "تعذر التسليم"); }
    finally { setBusy(false); }
  }
  if (!error && !data?.rows.length && !data?.staff.length) return null;
  return <section className="my-3 grid gap-3 rounded-xl border border-border bg-card p-4 text-sm">
    <h3 className="font-bold">تسليم الوردية · توقيت السودان</h3>
    {error && <p role="alert">{error} <button type="button" onClick={() => { setError(""); reload(); }}>تحديث</button></p>}
    {!!data?.staff.length && <details>
      <summary className="cursor-pointer font-bold">تسليم لموظف آخر</summary>
      <form className="mt-2 grid gap-2" onSubmit={e => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const get = (name: string) => String(form.get(name) || "").trim();
        const due = new Date(get("dueAt") + "+02:00");
        if (!Number.isFinite(due.getTime())) return setError("راجع الموعد");
        void send({ action: "offer", toId: get("toId"), lastAction: get("lastAction"), nextAction: get("nextAction"), dueAt: due.toISOString() });
      }}>
        <label>المستلم<select className={field} name="toId" required defaultValue=""><option value="">اختر موظفاً</option>{data.staff.map(s => <option key={s.id} value={s.id}>{s.fullName}</option>)}</select></label>
        <label>آخر إجراء<textarea className={field} name="lastAction" minLength={3} maxLength={500} required /></label>
        <label>الخطوة الجاية<textarea className={field} name="nextAction" minLength={3} maxLength={500} required /></label>
        <label>موعد المتابعة<input className={field} type="datetime-local" name="dueAt" required /></label>
        <p>الطلب يظل في مسؤوليتك حتى تأكيد الاستلام. لا تكتب أرقام جوازات أو بيانات مالية.</p>
        <button disabled={busy} className={button}>طلب استلام الوردية</button>
      </form>
    </details>}
    {data?.rows.map(r => <article key={r.id} className="grid gap-1 border-t border-border pt-2 break-words">
      <strong>{r.fromName} إلى {r.toName} · {labels[r.outcome]} {r.late && <span className="text-destructive">فات موعد المتابعة دون استلام</span>}</strong>
      <p>أُرسل {format(r.createdAt)} {r.resolvedAt && " · " + labels[r.outcome] + " " + format(r.resolvedAt)}</p>
      {requestId ? <>
        <p>آخر إجراء — {r.lastAction}</p><p>المطلوب — {r.nextAction}</p>
      </> : <a className="font-bold underline" href={"/admin/cases?requestId=" + encodeURIComponent(r.requestId)}>فتح الطلب · {r.requestId.slice(-6)}</a>}
      <p>المتابعة {format(r.dueAt)}</p>
      {requestId && r.canAccept && <button type="button" disabled={busy} className={button} onClick={() => void send({ action: "accept", id: r.id })}>تأكيد الاستلام</button>}
      {r.note && <p>سبب الاعتذار — {r.note}</p>}
      {requestId && r.canReject && <form className="grid gap-2" onSubmit={e => {
        e.preventDefault();
        const reason = String(new FormData(e.currentTarget).get("reason") || "").trim();
        void send({ action: "reject", id: r.id, reason });
      }}>
        <label>سبب الاعتذار عن الاستلام<input className={field} name="reason" minLength={3} maxLength={500} required /></label>
        <button type="submit" disabled={busy} className="rounded-lg border border-border px-3 py-2 text-sm">اعتذار عن الاستلام</button>
      </form>}
      {requestId && r.canCancel && <button type="button" disabled={busy} onClick={() => void send({ action: "cancel", id: r.id })}>إلغاء التسليم</button>}
    </article>)}
  </section>;
}
