"use client";

// One Umrah group: its program before publishing, «تحديث مواعيد الفوج» after,
// supplier confirmations, the requests in it and every past schedule. Times
// are entered and shown in Khartoum time.

import * as React from "react";
import { CalendarClock, Loader2, Plus, Trash2 } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { btn, Card, cx, Notice } from "@/components/admin/operations/ops-ui";

type GroupEvent = { id?: string; kind: string; title: string; startsAt: string; endsAt?: string | null; place?: string | null; mapUrl?: string | null; notes?: string | null };
type Supplier = { id: string; item: string; supplier: string; reference: string | null; status: string };
type Change = { id: string; version: number; reason: string; causedBy: string; postponed: boolean; createdAt: string; previous: { departureAt: string | null }; updated: { departureAt: string | null } };
type Detail = {
  id: string; code: string; name: string; status: string; mode: "AIR" | "SEA" | null; departureAt: string | null; returnAt: string | null; publishedAt: string | null;
  events: (GroupEvent & { id: string })[]; suppliers: Supplier[]; changes: Change[];
  requests: { id: string; name: string; service: string | null; travelers: { id: string; fullName: string }[] }[];
};

const KINDS: Record<string, string> = { GATHERING: "التجمع", ARRIVE_BY: "موعد الحضور", DEPARTURE: "المغادرة", ARRIVAL: "الوصول", RECEPTION: "الاستقبال في جدة", HOTEL_TRANSFER: "النقل إلى الفندق", ACCOMMODATION: "السكن", UMRAH: "أداء العمرة", LOCAL_TRANSPORT: "النقل الداخلي", VISIT: "زيارة", RETURN: "العودة", OTHER: "أخرى" };
const ITEMS: Record<string, string> = { TRANSPORT: "الناقل", HOTEL_MAKKAH: "فندق مكة", HOTEL_MADINAH: "فندق المدينة", GROUND_TRANSPORT: "النقل الداخلي", OTHER: "أخرى" };
const CAUSES: Record<string, string> = { AGENCY: "الوكالة", SUPPLIER: "الناقل أو المورد", AUTHORITY: "الجهات الرسمية", OTHER: "سبب آخر" };
const SUPPLIER_STATUS: Record<string, string> = { REQUESTED: "بانتظار التأكيد", CONFIRMED: "مؤكد", DECLINED: "اعتذر", RECONFIRM: "يحتاج تأكيدًا جديدًا" };
export const GROUP_STATUS: Record<string, string> = { PLANNED: "قيد التجهيز", PUBLISHED: "منشور للعملاء", POSTPONED: "مؤجل", COMPLETED: "انتهى" };

// <input type="datetime-local"> ⇄ ISO, both in Khartoum time (UTC+2 all year).
const toInput = (iso: string | null | undefined) => (iso ? new Date(new Date(iso).getTime() + 7_200_000).toISOString().slice(0, 16) : "");
const toIso = (value: string) => (value ? new Date(`${value}:00+02:00`).toISOString() : null);
const show = (iso: string | null) => (iso ? new Date(iso).toLocaleString("ar-EG-u-nu-latn", { timeZone: "Africa/Khartoum", dateStyle: "medium", timeStyle: "short" }) : "غير محدد");
const field = "h-10 rounded-lg border border-border bg-background px-2 text-sm font-normal";
const failure = (error: unknown) => (error instanceof Error ? error.message : "تعذر إتمام العملية");

export function GroupProgramEditor({ groupId, onChanged }: { groupId: string; onChanged: () => void }) {
  const [group, setGroup] = React.useState<Detail | null>(null);
  const [notice, setNotice] = React.useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    adminRequest<{ data: Detail }>(`/umrah-groups/${groupId}`).then((p) => { if (live) setGroup(p.data); }).catch((e) => { if (live) setNotice({ tone: "error", text: failure(e) }); });
    return () => { live = false; };
  }, [groupId]);

  async function send(path: string, method: string, body: unknown, done: (payload: { notified?: number; suppliersToReconfirm?: number }) => string) {
    setBusy(true);
    setNotice(null);
    try {
      const payload = await adminRequest<{ data: Detail; notified?: number; suppliersToReconfirm?: number }>(`/umrah-groups/${groupId}${path}`, { method, body: JSON.stringify(body ?? {}) });
      setGroup(payload.data);
      setNotice({ tone: "success", text: done(payload) });
      onChanged();
      return true;
    } catch (error) {
      setNotice({ tone: "error", text: failure(error) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!group) return notice ? <Notice tone="error">{notice.text}</Notice> : <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" />;
  return (
    <Card title={`${group.name} — ${GROUP_STATUS[group.status] ?? group.status}`} icon={<CalendarClock className="size-4" aria-hidden="true" />}>
      <div className="space-y-6 p-5" data-testid="group-program">
        {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
        <p className="text-sm">المغادرة: <b data-testid="group-departure">{show(group.departureAt)}</b> · العودة: <b>{show(group.returnAt)}</b> · {group.requests.length} طلب، {group.requests.reduce((n, r) => n + r.travelers.length, 0)} معتمر</p>
        {group.publishedAt ? <ScheduleForm key={`${group.id}-${group.changes.length}`} group={group} busy={busy} send={send} /> : <ProgramForm key={`${group.id}-${group.events.length}`} group={group} busy={busy} send={send} />}
        <Suppliers group={group} busy={busy} send={send} />
        <section>
          <h3 className="text-sm font-bold">طلبات الفوج</h3>
          {group.requests.length ? <ul className="mt-2 divide-y divide-border text-sm">{group.requests.map((r) => <li key={r.id} className="py-2"><a href={`/admin/cases?requestId=${encodeURIComponent(r.id)}&tab=umrah`} className="font-bold text-primary hover:underline">{r.name}</a> · {r.travelers.map((t) => t.fullName).join("، ")}</li>)}</ul> : <p className="mt-1 text-sm text-muted-foreground">أضف الطلبات من ملف الطلب، قسم «الفوج».</p>}
        </section>
        {group.changes.length ? (
          <section data-testid="group-history">
            <h3 className="text-sm font-bold">المواعيد السابقة</h3>
            <ul className="mt-2 divide-y divide-border text-sm">{group.changes.map((c) => <li key={c.id} className="py-2">{show(c.previous.departureAt)} ← <b>{show(c.updated.departureAt)}</b> · {c.postponed ? "تأجيل" : "تعديل"} بسبب {CAUSES[c.causedBy] ?? c.causedBy}: {c.reason}{c.causedBy === "AGENCY" ? " · أي تكلفة إضافية على الوكالة" : ""}</li>)}</ul>
          </section>
        ) : null}
      </div>
    </Card>
  );
}

type Send = (path: string, method: string, body: unknown, done: (payload: { notified?: number; suppliersToReconfirm?: number }) => string) => Promise<boolean>;

function ProgramForm({ group, busy, send }: { group: Detail; busy: boolean; send: Send }) {
  const [mode, setMode] = React.useState(group.mode ?? "AIR");
  const [departure, setDeparture] = React.useState(toInput(group.departureAt));
  const [back, setBack] = React.useState(toInput(group.returnAt));
  const [events, setEvents] = React.useState<GroupEvent[]>(() => group.events.map((e) => ({ ...e, startsAt: toInput(e.startsAt), endsAt: toInput(e.endsAt) })));
  const [asking, setAsking] = React.useState(false);
  const change = (index: number, patch: Partial<GroupEvent>) => setEvents((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  async function save() {
    const program = events.filter((e) => e.startsAt).map((e) => ({ kind: e.kind, title: e.title.trim() || KINDS[e.kind], startsAt: toIso(e.startsAt), endsAt: toIso(e.endsAt || ""), place: e.place || null, mapUrl: e.mapUrl || null, notes: e.notes || null }));
    return (await send("", "PATCH", { mode, departureAt: toIso(departure), returnAt: toIso(back) }, () => "حُفظت المواعيد.")) && send("/program", "PUT", { events: program }, () => "حُفظ البرنامج. لا يراه العملاء قبل النشر.");
  }
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap gap-3 text-xs font-bold">
        <label>وسيلة السفر<select value={mode} onChange={(e) => setMode(e.target.value as "AIR" | "SEA")} className={cx(field, "mt-1 block")}><option value="AIR">الطيران</option><option value="SEA">البحر</option></select></label>
        <label>المغادرة<input type="datetime-local" value={departure} onChange={(e) => setDeparture(e.target.value)} className={cx(field, "mt-1 block")} /></label>
        <label>العودة<input type="datetime-local" value={back} onChange={(e) => setBack(e.target.value)} className={cx(field, "mt-1 block")} /></label>
      </div>
      <ol className="space-y-3">
        {events.map((event, index) => (
          <li key={index} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3 text-xs font-bold" data-testid="program-event">
            <label>النوع<select value={event.kind} onChange={(e) => change(index, { kind: e.target.value })} className={cx(field, "mt-1 block")}>{Object.entries(KINDS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
            <label>العنوان<input value={event.title} maxLength={160} placeholder={KINDS[event.kind]} onChange={(e) => change(index, { title: e.target.value })} className={cx(field, "mt-1 block")} /></label>
            <label>من<input type="datetime-local" value={event.startsAt} onChange={(e) => change(index, { startsAt: e.target.value })} className={cx(field, "mt-1 block")} /></label>
            <label>إلى (اختياري)<input type="datetime-local" value={event.endsAt ?? ""} onChange={(e) => change(index, { endsAt: e.target.value })} className={cx(field, "mt-1 block")} /></label>
            <label>المكان<input value={event.place ?? ""} maxLength={200} onChange={(e) => change(index, { place: e.target.value })} className={cx(field, "mt-1 block")} /></label>
            <label>رابط الخريطة<input dir="ltr" value={event.mapUrl ?? ""} onChange={(e) => change(index, { mapUrl: e.target.value })} className={cx(field, "mt-1 block")} /></label>
            <button type="button" className={cx(btn.base, btn.ghost, btn.sm)} aria-label={`حذف ${event.title || KINDS[event.kind]}`} onClick={() => setEvents((rows) => rows.filter((_, i) => i !== index))}><Trash2 aria-hidden="true" /></button>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={cx(btn.base, btn.secondary, btn.md)} onClick={() => setEvents((rows) => [...rows, { kind: rows.length ? "VISIT" : "GATHERING", title: "", startsAt: rows.at(-1)?.startsAt || departure }])}><Plus aria-hidden="true" />إضافة موعد</button>
        <button type="button" disabled={busy} className={cx(btn.base, btn.primary, btn.md)} onClick={() => void save()}>حفظ البرنامج</button>
        <button type="button" disabled={busy || !group.events.length} aria-expanded={asking} className={cx(btn.base, btn.secondary, btn.md)} onClick={() => setAsking(true)}>نشر للعملاء (للمدير)</button>
      </div>
      {asking ? (
        <div role="group" aria-label="مراجعة النشر" data-testid="group-publish-preview" className="rounded-xl border-2 border-accent bg-accent/5 p-4 text-sm">
          <p className="font-black">سيرى العملاء هذا البرنامج ويصلهم إشعار</p>
          <p className="mt-1">{group.requests.length ? `الطلبات المتأثرة الآن: ${group.requests.length} — ${group.requests.map((r) => r.name).join("، ")}` : "لا طلبات في الفوج الآن. يظهر البرنامج لكل طلب يُضاف إليه لاحقًا."}</p>
          <p className="mt-1">المغادرة: <b>{show(group.departureAt)}</b> · العودة: <b>{show(group.returnAt)}</b></p>
          <ol className="mt-2 space-y-1">{group.events.map((e) => <li key={e.id}>{show(e.startsAt)} — <b>{e.title}</b>{e.place ? ` · ${e.place}` : ""}</li>)}</ol>
          <p className="mt-2 text-muted-foreground">يُنشر آخر برنامج محفوظ. أي تعديل لم تحفظه لا يدخل فيه.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={cx(btn.base, btn.primary, btn.md)} onClick={() => void send("/publish", "POST", null, (p) => `نُشر البرنامج، وسُجّل الإشعار لـ ${p.notified ?? 0} طلب.`)}>تأكيد النشر</button>
            <button type="button" disabled={busy} className={cx(btn.base, btn.ghost, btn.md)} onClick={() => setAsking(false)}>إلغاء</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function ScheduleForm({ group, busy, send }: { group: Detail; busy: boolean; send: Send }) {
  const [open, setOpen] = React.useState(false);
  const [departure, setDeparture] = React.useState(toInput(group.departureAt));
  const [back, setBack] = React.useState(toInput(group.returnAt));
  const [times, setTimes] = React.useState<Record<string, { startsAt: string; endsAt: string }>>(() => Object.fromEntries(group.events.map((e) => [e.id, { startsAt: toInput(e.startsAt), endsAt: toInput(e.endsAt) }])));
  const [reason, setReason] = React.useState("");
  const [causedBy, setCausedBy] = React.useState("");
  const [postponed, setPostponed] = React.useState(true);

  // Moving the departure moves the return and the whole program with it; each
  // line can still be corrected by hand before saving.
  function moveDeparture(next: string) {
    const shift = departure && next ? Date.parse(`${next}:00Z`) - Date.parse(`${departure}:00Z`) : 0;
    const move = (value: string) => (value && shift ? new Date(Date.parse(`${value}:00Z`) + shift).toISOString().slice(0, 16) : value);
    setDeparture(next);
    if (!shift) return;
    setBack(move);
    setTimes((rows) => Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, { startsAt: move(row.startsAt), endsAt: move(row.endsAt) }])));
  }
  const save = () => send("/schedule", "POST", {
    ...(departure ? { departureAt: toIso(departure) } : {}), returnAt: toIso(back), reason, causedBy, postponed,
    events: Object.entries(times).filter(([, row]) => row.startsAt).map(([id, row]) => ({ id, startsAt: toIso(row.startsAt), endsAt: toIso(row.endsAt) })),
  }, (p) => `حُدّثت مواعيد الفوج، وسُجّل الإشعار لـ ${p.notified ?? 0} طلب.${p.suppliersToReconfirm ? ` ${p.suppliersToReconfirm} مورد يحتاج تأكيدًا جديدًا.` : ""}`);

  return (
    <section>
      <ol className="space-y-1 text-sm">{group.events.map((e) => <li key={e.id}>{show(e.startsAt)} — <b>{e.title}</b>{e.place ? ` · ${e.place}` : ""}</li>)}</ol>
      <button type="button" aria-expanded={open} className={cx(btn.base, btn.primary, btn.md, "mt-3")} onClick={() => setOpen(!open)}>تحديث مواعيد الفوج</button>
      {open ? (
        <form className="mt-4 space-y-4 rounded-xl border border-border p-4 text-xs font-bold" data-testid="group-schedule-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <p className="text-sm font-normal text-muted-foreground">يغيّر المواعيد فقط. لا تتغيّر الطلبات ولا الباقات ولا الأسعار، ولا تُضاف رسوم. تأكيد الناقل والفنادق منفصل.</p>
          <div className="flex flex-wrap gap-3">
            <label>المغادرة الجديدة<input required type="datetime-local" value={departure} onChange={(e) => moveDeparture(e.target.value)} className={cx(field, "mt-1 block")} /></label>
            <label>العودة الجديدة<input type="datetime-local" value={back} onChange={(e) => setBack(e.target.value)} className={cx(field, "mt-1 block")} /></label>
          </div>
          {group.events.map((e) => (
            <div key={e.id} className="flex flex-wrap items-end gap-2">
              <span className="w-40 text-sm">{e.title}</span>
              <input aria-label={`بداية ${e.title}`} type="datetime-local" required value={times[e.id]?.startsAt ?? ""} onChange={(x) => setTimes({ ...times, [e.id]: { ...times[e.id], startsAt: x.target.value } })} className={field} />
              {e.endsAt ? <input aria-label={`نهاية ${e.title}`} type="datetime-local" value={times[e.id]?.endsAt ?? ""} onChange={(x) => setTimes({ ...times, [e.id]: { ...times[e.id], endsAt: x.target.value } })} className={field} /> : null}
            </div>
          ))}
          <div className="flex flex-wrap items-end gap-3">
            <label>المتسبب<select required value={causedBy} onChange={(e) => setCausedBy(e.target.value)} className={cx(field, "mt-1 block")}><option value="">اختر</option>{Object.entries(CAUSES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
            <label className="min-w-60 flex-1">السبب (يظهر للعملاء)<input required minLength={5} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className={cx(field, "mt-1 block w-full")} /></label>
            <label className="flex h-10 items-center gap-2"><input type="checkbox" checked={postponed} onChange={(e) => setPostponed(e.target.checked)} />تأجيل الفوج</label>
          </div>
          <button type="submit" disabled={busy} className={cx(btn.base, btn.primary, btn.md)}>حفظ وإبلاغ {group.requests.length} طلب</button>
        </form>
      ) : null}
    </section>
  );
}

function Suppliers({ group, busy, send }: { group: Detail; busy: boolean; send: Send }) {
  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    if (await send("/suppliers", "POST", { item: form.get("item"), supplier: form.get("supplier"), reference: form.get("reference") || null, status: form.get("reference") ? "CONFIRMED" : "REQUESTED" }, () => "حُفظ سجل المورد.")) target.reset();
  }
  return (
    <section data-testid="group-suppliers">
      <h3 className="text-sm font-bold">تأكيدات الموردين (داخلي)</h3>
      <ul className="mt-2 divide-y divide-border text-sm">
        {group.suppliers.map((s) => (
          <li key={`${s.id}-${s.status}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>{ITEMS[s.item] ?? s.item}: {s.supplier}{s.reference ? <> · <bdi dir="ltr">{s.reference}</bdi></> : null} · <b className={s.status === "CONFIRMED" ? "text-[var(--nh-success-ink)]" : "text-[var(--nh-warning-ink)]"}>{SUPPLIER_STATUS[s.status] ?? s.status}</b></span>
            {s.status === "CONFIRMED" ? null : (
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(`/suppliers/${s.id}`, "PUT", { item: s.item, supplier: s.supplier, reference: String(new FormData(e.currentTarget).get("reference") || ""), status: "CONFIRMED" }, () => "سُجّل تأكيد المورد."); }}>
                <input name="reference" required aria-label={`رقم تأكيد ${s.supplier}`} placeholder="رقم التأكيد" dir="ltr" defaultValue={s.reference ?? ""} className={cx(field, "w-36")} />
                <button type="submit" disabled={busy} className={cx(btn.base, btn.secondary, btn.sm)}>تسجيل التأكيد</button>
              </form>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="mt-3 flex flex-wrap items-end gap-2 text-xs font-bold">
        <label>البند<select name="item" className={cx(field, "mt-1 block")}>{Object.entries(ITEMS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
        <label>المورد<input name="supplier" required minLength={2} maxLength={120} className={cx(field, "mt-1 block")} /></label>
        <label>رقم التأكيد (إن وُجد)<input name="reference" dir="ltr" maxLength={80} className={cx(field, "mt-1 block")} /></label>
        <button type="submit" disabled={busy} className={cx(btn.base, btn.secondary, btn.md)}>إضافة</button>
      </form>
    </section>
  );
}
