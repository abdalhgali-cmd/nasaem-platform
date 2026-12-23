"use client";

// The ferry desk (backend ferries/ferry-desk.routes.js): sailings and the
// messages to their passengers, monthly timetables, fares and vessels. The
// server owns every rule and says why something is refused.
import * as React from "react";
import { CalendarDays, Coins, FileSpreadsheet, Loader2, Ship } from "lucide-react";
import { API_URL } from "@/lib/api-url";
import { adminRequest } from "@/lib/admin-api";
import { Notice, btn, cx } from "@/components/admin/operations/ops-ui";

type Vessel = { id: string; name: string; nameEn: string | null; classes: string[]; groupTicket: boolean; infantBelow: number; adultFrom: number; changeTerms: string | null; cancelTerms: string | null; active: boolean };
type Fare = { id: string; vessel: string; operator: string | null; sailingDate: string | null; direction: string | null; classLabel: string; adult: string; child: string | null; infant: string | null; currency: string; validFrom: string; validTo: string | null };
type Desk = { vessels: Vessel[]; operators: { id: string; name: string; active: boolean }[]; classes: Record<string, string>; statuses: Record<string, string>; events: Record<string, string>; directions: { key: string; label: string }[]; fares: Fare[] };
type Sailing = { id: string; vesselId: string; vessel: string; operator: string; direction: string; date: string; arriveBy: string | null; departureTime: string | null; arrivalTime: string | null; status: string; statusText: string; notes: string | null; active: boolean; classes: { key: string; label: string; open: boolean }[]; requests: number; messages: number };
type Row = { vesselId: string; operatorId: string; direction: string; date: string; arriveBy: string; departureTime: string; arrivalTime: string; notes: string; unread: string[]; state?: string; problems?: string[]; current?: Sailing };
type Import = { id: string; fileName: string; source: "SHEET" | "DOCUMENT"; status: string; isImage: boolean; result: Record<string, number> | null; rows: Row[] };
type Run = (path: string, init: RequestInit, success: string) => Promise<unknown>;

const field = "mt-1 h-10 w-full rounded-[10px] border border-[var(--nh-line-strong)] bg-background px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";
const card = "space-y-3 rounded-[14px] border border-border bg-card p-4 text-sm";
const json = (method: string, body: object = {}): RequestInit => ({ method, body: JSON.stringify(body) });
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const text = (form: FormData, key: string) => String(form.get(key) || "").trim();
const TABS = [["sailings", "الرحلات", CalendarDays], ["imports", "جدول الشهر", FileSpreadsheet], ["fares", "الأسعار", Coins], ["vessels", "السفن", Ship]] as const;
const options = (list: { id: string; name: string }[]) => list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>);

function Messages({ sailing, desk, run }: { sailing: Sailing; desk: Desk; run: Run }) {
  type Message = { id: string; eventLabel: string; body: string; createdAt: string; deliveries: { id: string; name: string; inApp: boolean; statusText: string; canRetry: boolean }[] };
  const [rows, setRows] = React.useState<Message[]>([]);
  const [reload, setReload] = React.useState(0);
  const [key, setKey] = React.useState(() => crypto.randomUUID());
  const base = `/ferries/desk/sailings/${sailing.id}/messages`;
  React.useEffect(() => { adminRequest<{ data: { messages: Message[] } }>(base).then((p) => setRows(p.data.messages)).catch(() => {}); }, [base, reload]);
  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    if (await run(base, json("POST", { event: text(form, "event"), body: text(form, "body"), idempotencyKey: key }), "أُرسلت الرسالة إلى ركاب الرحلة.")) { element.reset(); setKey(crypto.randomUUID()); setReload((n) => n + 1); }
  }
  return (
    <div className="space-y-3 border-t border-border pt-3" data-testid="sailing-messages">
      <form onSubmit={send} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
        <label className="text-xs font-bold">نوع الرسالة<select name="event" className={field}>{Object.entries(desk.events).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
        <label className="text-xs font-bold">نص الرسالة *<textarea name="body" required minLength={5} maxLength={700} rows={2} className={cx(field, "h-auto py-2")} /></label>
        <button type="submit" disabled={!sailing.requests} className={cx(btn.base, btn.primary, btn.sm)}>إرسال لكل الركاب</button>
      </form>
      <p className="text-xs text-muted-foreground">تصل كل عميل نسخة خاصة به، ولا يظهر رقم أحد لغيره.</p>
      {rows.map((m) => (
        <details key={m.id} className="rounded-[10px] bg-muted/40 p-3"><summary className="cursor-pointer font-bold">{m.eventLabel} — <bdi dir="ltr">{m.createdAt.slice(0, 16).replace("T", " ")}</bdi></summary>
          <p className="mt-2 whitespace-pre-line">{m.body}</p>
          <ul className="mt-2 grid gap-1 text-xs">{m.deliveries.map((d) => <li key={d.id} className="flex flex-wrap items-center justify-between gap-2"><span>{d.name}{d.inApp ? " · إشعار في الحساب" : ""}</span><span>واتساب: {d.statusText}{d.canRetry ? <button type="button" className="ms-2 underline" onClick={() => void run(`${base}/${d.id}/retry`, json("POST"), "أُعيدت المحاولة.").then(() => setReload((n) => n + 1))}>إعادة المحاولة</button> : null}</span></li>)}</ul>
        </details>
      ))}
    </div>
  );
}

function Sailings({ desk, run }: { desk: Desk; run: Run }) {
  const [rows, setRows] = React.useState<Sailing[] | null>(null);
  const [from, setFrom] = React.useState(() => inDays(0));
  const [open, setOpen] = React.useState("");
  const [reload, setReload] = React.useState(0);
  React.useEffect(() => { adminRequest<{ data: { sailings: Sailing[] } }>(`/ferries/desk/sailings?from=${from}`).then((p) => setRows(p.data.sailings)).catch(() => setRows([])); }, [from, reload]);
  const act = async (path: string, init: RequestInit, success: string) => { const done = await run(path, init, success); if (done) setReload((n) => n + 1); return done; };
  return (
    <div className="space-y-4">
      <form className={card} data-testid="new-sailing" onSubmit={async (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); await act("/ferries/desk/sailings", json("POST", { vesselId: text(form, "vesselId"), operatorId: text(form, "operatorId"), direction: text(form, "direction"), date: text(form, "date"), arriveBy: text(form, "arriveBy") || null, departureTime: text(form, "departureTime") || null, arrivalTime: text(form, "arrivalTime") || null, notes: text(form, "notes") || null }), "أُضيفت الرحلة وهي متاحة للحجز."); }}>
        <h2 className="font-extrabold">إضافة رحلة</h2>
        <div className="grid gap-3 sm:grid-cols-4 sm:items-end">
          <label className="text-xs font-bold">السفينة *<select name="vesselId" required className={field}><option value="">اختر</option>{options(desk.vessels.filter((v) => v.active))}</select></label>
          <label className="text-xs font-bold">الشركة *<select name="operatorId" required className={field}><option value="">اختر</option>{options(desk.operators.filter((o) => o.active))}</select></label>
          <label className="text-xs font-bold">الاتجاه *<select name="direction" required className={field}>{desk.directions.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}</select></label>
          <label className="text-xs font-bold">التاريخ *<input name="date" type="date" required min={inDays(1)} className={field} /></label>
          <label className="text-xs font-bold">الحضور<input name="arriveBy" type="time" className={field} /></label>
          <label className="text-xs font-bold">الإبحار<input name="departureTime" type="time" className={field} /></label>
          <label className="text-xs font-bold">الوصول<input name="arrivalTime" type="time" className={field} /></label>
          <label className="text-xs font-bold">ملاحظات للعميل<input name="notes" maxLength={500} className={field} /></label>
        </div>
        <button type="submit" className={cx(btn.base, btn.primary, btn.sm)}>إضافة</button>
      </form>
      <label className="block max-w-56 text-xs font-bold">من تاريخ<input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className={field} /></label>
      {rows === null ? <Loader2 className="size-5 animate-spin" /> : !rows.length ? <p className="text-sm text-muted-foreground">لا رحلات من هذا التاريخ.</p> : rows.map((s) => (
        <section key={s.id} className={card} data-testid="sailing" data-status={s.status}>
          <div className="flex flex-wrap items-center justify-between gap-2"><b>{s.vessel} · {s.operator} · {desk.directions.find((d) => d.key === s.direction)?.label} · <bdi dir="ltr">{s.date}</bdi></b><span className="rounded-md bg-muted px-2 text-xs font-bold">{s.active ? s.statusText : "مخفية"} · {s.requests} طلب</span></div>
          <button type="button" aria-expanded={open === s.id} className={cx(btn.base, btn.secondary, btn.sm)} onClick={() => setOpen(open === s.id ? "" : s.id)}>{open === s.id ? "إغلاق" : "تعديل ومراسلة الركاب"}</button>
          {open === s.id ? (
            <>
              <form className="grid gap-3 border-t border-border pt-3 sm:grid-cols-4 sm:items-end" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); void act(`/ferries/desk/sailings/${s.id}`, json("PATCH", { date: text(form, "date"), status: text(form, "status"), arriveBy: text(form, "arriveBy") || null, departureTime: text(form, "departureTime") || null, arrivalTime: text(form, "arrivalTime") || null, notes: text(form, "notes") || null, active: form.get("active") === "on", closedClasses: s.classes.filter((c) => form.get(`open-${c.key}`) !== "on").map((c) => c.key) }), s.requests ? "حُفظت الرحلة. لم يُبلَّغ الركاب بعد: اكتب لهم رسالة." : "حُفظت الرحلة."); }}>
                <label className="text-xs font-bold">التاريخ<input name="date" type="date" required defaultValue={s.date} className={field} /></label>
                <label className="text-xs font-bold">الحالة<select name="status" defaultValue={s.status} className={field}>{Object.entries(desk.statuses).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
                <label className="text-xs font-bold">الحضور<input name="arriveBy" type="time" defaultValue={s.arriveBy ?? ""} className={field} /></label>
                <label className="text-xs font-bold">الإبحار<input name="departureTime" type="time" defaultValue={s.departureTime ?? ""} className={field} /></label>
                <label className="text-xs font-bold">الوصول<input name="arrivalTime" type="time" defaultValue={s.arrivalTime ?? ""} className={field} /></label>
                <label className="text-xs font-bold sm:col-span-3">ملاحظات للعميل<input name="notes" maxLength={500} defaultValue={s.notes ?? ""} className={field} /></label>
                <fieldset className="flex flex-wrap gap-3 text-xs sm:col-span-4"><legend className="font-bold">المتاح للحجز</legend>{s.classes.map((c) => <label key={c.key} className="inline-flex items-center gap-1"><input type="checkbox" name={`open-${c.key}`} defaultChecked={c.open} />{c.label}</label>)}<label className="inline-flex items-center gap-1"><input type="checkbox" name="active" defaultChecked={s.active} />ظاهرة للعملاء</label></fieldset>
                <button type="submit" className={cx(btn.base, btn.primary, btn.sm, "w-fit")}>حفظ الرحلة</button>
              </form>
              <Messages sailing={s} desk={desk} run={run} />
            </>
          ) : null}
        </section>
      ))}
    </div>
  );
}

const STATE: Record<string, string> = { NEW: "جديدة", UNCHANGED: "مسجلة كما هي", CHANGED: "مواعيدها تغيّرت", INVALID: "ناقصة", DONE: "نُشرت" };
const emptyRow = (): Row => ({ vesselId: "", operatorId: "", direction: "", date: "", arriveBy: "", departureTime: "", arrivalTime: "", notes: "", unread: [] });
const bare = ({ vesselId, operatorId, direction, date, arriveBy, departureTime, arrivalTime, notes, unread }: Row): Row => ({ vesselId, operatorId, direction, date, arriveBy, departureTime, arrivalTime, notes, unread });

function Imports({ desk, run }: { desk: Desk; run: Run }) {
  const [draft, setDraft] = React.useState<Import | null>(null);
  const [dirty, setDirty] = React.useState(false);
  const [apply, setApply] = React.useState(false);
  const [list, setList] = React.useState<{ id: string; fileName: string; status: string; result: Record<string, number> | null }[]>([]);
  const [reload, setReload] = React.useState(0);
  React.useEffect(() => { adminRequest<{ data: { imports: typeof list } }>("/ferries/desk/imports").then((p) => setList(p.data.imports)).catch(() => {}); }, [reload]);
  const take = (payload: unknown) => { const next = (payload as { data?: { import?: Import } } | null)?.data?.import; if (next) { setDraft(next); setDirty(false); } return Boolean(next); };
  const setRow = (index: number, patch: Partial<Row>) => { setDraft((d) => d && { ...d, rows: d.rows.map((r, i) => (i === index ? { ...r, ...patch } : r)) }); setDirty(true); };
  const review = draft?.status === "REVIEW";
  const changed = draft?.rows.filter((r) => r.state === "CHANGED").length ?? 0;
  return (
    <div className="space-y-4">
      <form className={card} data-testid="schedule-upload" onSubmit={async (event) => { event.preventDefault(); const element = event.currentTarget; if (take(await run("/ferries/desk/imports", { method: "POST", body: new FormData(element) }, "رُفع الجدول. راجع الصفوف ثم انشرها."))) { element.reset(); setReload((n) => n + 1); } }}>
        <h2 className="font-extrabold">رفع جدول الشهر</h2>
        <p className="text-xs text-muted-foreground">Excel وCSV تُقرأ صفوفهما تلقائيًا. PDF والصور تُعرض بجانبك لتُدخل الرحلات منها. لا يظهر شيء للعملاء قبل النشر.</p>
        <div className="flex flex-wrap items-end gap-3"><label className="min-w-56 flex-1 text-xs font-bold">الملف<input name="file" type="file" required accept=".xlsx,.xls,.csv,.pdf,image/jpeg,image/png,image/webp" className={cx(field, "py-1.5")} /></label><button type="submit" className={cx(btn.base, btn.primary, btn.sm)}>رفع</button></div>
      </form>
      {draft ? (
        <section className={card} data-testid="schedule-review">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-extrabold">{draft.fileName}</h2><a className="text-xs font-bold text-[var(--nh-primary-ink)] underline" target="_blank" rel="noopener" href={`${API_URL}/ferries/desk/imports/${draft.id}/file`}>فتح الملف الأصلي</a></div>
          {/* eslint-disable-next-line @next/next/no-img-element -- a private staff file served by the API */}
          {draft.isImage ? <img src={`${API_URL}/ferries/desk/imports/${draft.id}/file`} alt="صورة الجدول المرفوع" className="max-h-96 w-full rounded-[10px] border border-border object-contain" /> : null}
          {draft.rows.map((row, index) => (
            <fieldset key={index} disabled={!review} className={cx("grid gap-2 rounded-[10px] border p-3 sm:grid-cols-4", row.state === "INVALID" ? "border-destructive/40" : "border-border")} data-testid="schedule-row" data-state={row.state ?? "DRAFT"}>
              <legend className="px-1 text-xs font-bold">{index + 1} · {row.state ? STATE[row.state] : "لم تُحفظ"}</legend>
              <label className="text-xs">السفينة<select value={row.vesselId} onChange={(e) => setRow(index, { vesselId: e.target.value })} className={field}><option value="">اختر</option>{options(desk.vessels)}</select></label>
              <label className="text-xs">الشركة<select value={row.operatorId} onChange={(e) => setRow(index, { operatorId: e.target.value })} className={field}><option value="">اختر</option>{options(desk.operators)}</select></label>
              <label className="text-xs">الاتجاه<select value={row.direction} onChange={(e) => setRow(index, { direction: e.target.value })} className={field}><option value="">اختر</option>{desk.directions.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}</select></label>
              <label className="text-xs">التاريخ<input type="date" value={row.date} onChange={(e) => setRow(index, { date: e.target.value })} className={field} /></label>
              {(["arriveBy", "departureTime", "arrivalTime"] as const).map((key, i) => <label key={key} className="text-xs">{["الحضور", "الإبحار", "الوصول"][i]}<input type="time" value={row[key]} onChange={(e) => setRow(index, { [key]: e.target.value })} className={field} /></label>)}
              <label className="text-xs">ملاحظات<input maxLength={500} value={row.notes} onChange={(e) => setRow(index, { notes: e.target.value })} className={field} /></label>
              {row.unread.length ? <p className="text-xs text-[var(--nh-warning-ink)] sm:col-span-4">في الملف: {row.unread.join(" · ")}</p> : null}
              {row.problems?.length ? <p className="text-xs font-bold text-destructive sm:col-span-4">{row.problems.join(" ")}</p> : null}
              {row.state === "CHANGED" && row.current ? <p className="text-xs sm:col-span-4">المسجل الآن: {row.current.operator} · الحضور {row.current.arriveBy ?? "—"} · الإبحار {row.current.departureTime ?? "—"} · الوصول {row.current.arrivalTime ?? "—"}</p> : null}
              {review ? <button type="button" className="w-fit text-xs underline" onClick={() => { setDraft({ ...draft, rows: draft.rows.filter((_, i) => i !== index) }); setDirty(true); }}>حذف الصف</button> : null}
            </fieldset>
          ))}
          {review ? (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} onClick={() => { setDraft({ ...draft, rows: [...draft.rows, emptyRow()] }); setDirty(true); }}>إضافة رحلة</button>
              <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} onClick={async () => take(await run(`/ferries/desk/imports/${draft.id}/rows`, json("PUT", { rows: draft.rows.map(bare) }), "حُفظت الصفوف وفُحصت."))}>حفظ وفحص</button>
              {changed ? <label className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} />طبّق المواعيد الجديدة على {changed} رحلة مسجلة</label> : null}
              <button type="button" disabled={dirty || !draft.rows.length || draft.rows.some((r) => r.state === "INVALID")} className={cx(btn.base, btn.primary, btn.sm)} onClick={async () => { if (await run(`/ferries/desk/imports/${draft.id}/publish`, json("POST", { applyChanges: apply }), "نُشر الجدول.")) { setDraft(null); setReload((n) => n + 1); } }}>نشر الجدول</button>
              <button type="button" className={cx(btn.base, btn.ghost, btn.sm)} onClick={async () => { if (await run(`/ferries/desk/imports/${draft.id}/discard`, json("POST"), "أُلغيت المسودة.")) { setDraft(null); setReload((n) => n + 1); } }}>إلغاء المسودة</button>
              {dirty ? <span className="text-xs text-muted-foreground">احفظ وافحص قبل النشر.</span> : null}
            </div>
          ) : null}
        </section>
      ) : null}
      {list.length ? <section className={card}><h2 className="font-extrabold">آخر الجداول</h2><ul className="grid gap-1">{list.map((i) => <li key={i.id} className="flex flex-wrap justify-between gap-2"><button type="button" className="underline" onClick={async () => take(await run(`/ferries/desk/imports/${i.id}`, {}, ""))}>{i.fileName}</button><span className="text-xs text-muted-foreground">{i.status === "REVIEW" ? "بانتظار المراجعة" : i.status === "PUBLISHED" ? `نُشر: ${i.result?.created ?? 0} جديدة، ${i.result?.changed ?? 0} معدلة` : "ملغى"}</span></li>)}</ul></section> : null}
    </div>
  );
}

function Fares({ desk, run }: { desk: Desk; run: Run }) {
  const [vesselId, setVesselId] = React.useState(desk.vessels[0]?.id ?? "");
  const vessel = desk.vessels.find((v) => v.id === vesselId);
  return (
    <div className="space-y-4">
      <form className={card} data-testid="new-fare" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); void run("/ferries/desk/fares", json("POST", { vesselId, operatorId: text(form, "operatorId") || null, direction: text(form, "direction"), classKey: text(form, "classKey"), adult: text(form, "adult"), child: text(form, "child") || null, infant: text(form, "infant") || null, currency: text(form, "currency"), validFrom: text(form, "validFrom"), validTo: text(form, "validTo") || null }), "حُفظ السعر للحجوزات الجديدة. الطلبات السابقة تبقى على سعرها."); }}>
        <h2 className="font-extrabold">سعر جديد</h2>
        <div className="grid gap-3 sm:grid-cols-4 sm:items-end">
          <label className="text-xs font-bold">السفينة<select value={vesselId} onChange={(e) => setVesselId(e.target.value)} className={field}>{options(desk.vessels)}</select></label>
          <label className="text-xs font-bold">الدرجة<select name="classKey" key={vesselId} className={field}>{vessel?.classes.map((c) => <option key={c} value={c}>{desk.classes[c]}</option>)}</select></label>
          <label className="text-xs font-bold">الاتجاه<select name="direction" className={field}>{desk.directions.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}</select></label>
          <label className="text-xs font-bold">الشركة<select name="operatorId" className={field}><option value="">كل الشركات</option>{options(desk.operators)}</select></label>
          <label className="text-xs font-bold">بالغ (من {vessel?.adultFrom} سنة) *<input name="adult" inputMode="decimal" dir="ltr" required className={field} /></label>
          <label className="text-xs font-bold">طفل<input name="child" inputMode="decimal" dir="ltr" className={field} /></label>
          <label className="text-xs font-bold">رضيع (دون {vessel?.infantBelow})<input name="infant" inputMode="decimal" dir="ltr" className={field} /></label>
          <label className="text-xs font-bold">العملة<select name="currency" className={field}>{["SAR", "SDG", "USD"].map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className="text-xs font-bold">للرحلات من *<input name="validFrom" type="date" required defaultValue={inDays(0)} className={field} /></label>
          <label className="text-xs font-bold">إلى (اختياري)<input name="validTo" type="date" className={field} /></label>
        </div>
        <p className="text-xs text-muted-foreground">فئة بلا سعر: يصل الطلب «السعر بعد المراجعة» ولا يُفتح الدفع.</p>
        <button type="submit" className={cx(btn.base, btn.primary, btn.sm)}>حفظ السعر</button>
      </form>
      <section className={card}><h2 className="font-extrabold">الأسعار السارية</h2>
        {desk.fares.length ? <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-right text-xs"><thead><tr className="border-b border-border">{["السفينة", "الدرجة", "الاتجاه", "بالغ / طفل / رضيع", "الرحلات", ""].map((h) => <th key={h} className="p-2 font-bold">{h}</th>)}</tr></thead>
          <tbody>{desk.fares.map((f) => <tr key={f.id} className="border-b border-border" data-testid="fare-row"><td className="p-2">{f.vessel}{f.operator ? ` · ${f.operator}` : ""}</td><td className="p-2">{f.classLabel}</td><td className="p-2">{desk.directions.find((d) => d.key === f.direction)?.label}</td><td className="p-2"><bdi dir="ltr">{f.adult} / {f.child ?? "—"} / {f.infant ?? "—"} {f.currency}</bdi></td><td className="p-2"><bdi dir="ltr">{f.sailingDate ?? `${f.validFrom} → ${f.validTo ?? "…"}`}</bdi></td><td className="p-2"><button type="button" className="underline" onClick={() => void run(`/ferries/desk/fares/${f.id}/end`, json("POST"), "أُنهي السعر.")}>إنهاء</button></td></tr>)}</tbody></table></div>
          : <p className="text-muted-foreground">لم تُحدد أسعار بعد. الحجوزات تصل «السعر بعد المراجعة».</p>}
      </section>
    </div>
  );
}

function Vessels({ desk, run }: { desk: Desk; run: Run }) {
  const blank: Vessel = { id: "", name: "", nameEn: null, classes: [], groupTicket: false, infantBelow: 2, adultFrom: 12, changeTerms: null, cancelTerms: null, active: true };
  return (
    <div className="space-y-4">{[...desk.vessels, blank].map((v) => (
      <form key={`${v.id || "new"}-${desk.vessels.length}`} className={card} data-testid="vessel" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); void run(`/ferries/desk/vessels${v.id ? `/${v.id}` : ""}`, json(v.id ? "PUT" : "POST", { name: text(form, "name"), nameEn: text(form, "nameEn") || null, classes: form.getAll("classes").map(String), groupTicket: form.get("groupTicket") === "on", infantBelow: Number(form.get("infantBelow")), adultFrom: Number(form.get("adultFrom")), changeTerms: text(form, "changeTerms") || null, cancelTerms: text(form, "cancelTerms") || null, active: form.get("active") === "on" }), "حُفظت السفينة."); }}>
        <h2 className="font-extrabold">{v.name || "سفينة جديدة"}</h2>
        <div className="grid gap-3 sm:grid-cols-4 sm:items-end">
          <label className="text-xs font-bold">الاسم *<input name="name" required defaultValue={v.name} className={field} /></label>
          <label className="text-xs font-bold">الاسم بالإنجليزية<input name="nameEn" dir="ltr" defaultValue={v.nameEn ?? ""} className={field} /></label>
          <label className="text-xs font-bold">رضيع دون (سنة)<input name="infantBelow" type="number" min={0} max={17} required defaultValue={v.infantBelow} className={field} /></label>
          <label className="text-xs font-bold">بالغ من (سنة)<input name="adultFrom" type="number" min={1} max={18} required defaultValue={v.adultFrom} className={field} /></label>
          <label className="text-xs font-bold sm:col-span-2">شروط التعديل للعميل<textarea name="changeTerms" rows={2} maxLength={1000} defaultValue={v.changeTerms ?? ""} className={cx(field, "h-auto py-2")} /></label>
          <label className="text-xs font-bold sm:col-span-2">شروط الإلغاء للعميل<textarea name="cancelTerms" rows={2} maxLength={1000} defaultValue={v.cancelTerms ?? ""} className={cx(field, "h-auto py-2")} /></label>
        </div>
        <fieldset className="flex flex-wrap gap-4 text-xs"><legend className="font-bold">الدرجات</legend>{Object.entries(desk.classes).map(([key, label]) => <label key={key} className="inline-flex items-center gap-1"><input type="checkbox" name="classes" value={key} defaultChecked={v.classes.includes(key)} />{label}</label>)}</fieldset>
        <div className="flex flex-wrap gap-4 text-xs"><label className="inline-flex items-center gap-1"><input type="checkbox" name="groupTicket" defaultChecked={v.groupTicket} />ملف تذاكر واحد للمجموعة</label><label className="inline-flex items-center gap-1"><input type="checkbox" name="active" defaultChecked={v.active} />متاحة للحجز</label></div>
        <button type="submit" className={cx(btn.base, btn.secondary, btn.sm)}>حفظ</button>
      </form>
    ))}</div>
  );
}

export function FerryDesk() {
  const [desk, setDesk] = React.useState<Desk | null>(null);
  const [tab, setTab] = React.useState<(typeof TABS)[number][0]>("sailings");
  const [message, setMessage] = React.useState<{ tone: "success" | "error"; text: string } | null>(null);
  const load = React.useCallback(() => adminRequest<{ data: Desk }>("/ferries/desk").then((p) => setDesk(p.data)).catch((e) => setMessage({ tone: "error", text: e instanceof Error ? e.message : "تعذر التحميل" })), []);
  React.useEffect(() => { void load(); }, [load]);
  const run: Run = async (path, init, success) => {
    setMessage(null);
    try {
      const payload = await adminRequest(path, init);
      if (success) setMessage({ tone: "success", text: success });
      if (/fares|vessels/.test(path)) await load();
      return payload;
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "تعذر الحفظ" });
      return null;
    }
  };
  return (
    <div className="space-y-5" data-testid="ferry-desk">
      <header><h1 className="text-2xl font-extrabold">العبّارات</h1><p className="mt-1 text-sm text-muted-foreground">الرحلات والجداول والأسعار والسفن، ورسائل ركاب كل رحلة.</p></header>
      <div role="tablist" className="flex flex-wrap gap-2">{TABS.map(([key, label, Icon]) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={cx(btn.base, tab === key ? btn.primary : btn.secondary, btn.sm)} onClick={() => { setTab(key); setMessage(null); }}><Icon aria-hidden="true" />{label}</button>)}</div>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {!desk ? (message ? null : <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" />) : tab === "sailings" ? <Sailings desk={desk} run={run} /> : tab === "imports" ? <Imports desk={desk} run={run} /> : tab === "fares" ? <Fares desk={desk} run={run} /> : <Vessels desk={desk} run={run} />}
    </div>
  );
}
