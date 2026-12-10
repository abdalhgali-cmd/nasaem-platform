"use client";
/* eslint-disable react-hooks/set-state-in-effect -- initial data loading synchronizes with the API. */

// «معرفة نسيم»: everything «نسيم» may tell a customer, in one place.
// Services and prices are edited on their own pages (linked); the services
// on offer, the agency's information and policies, branches, offers and FAQs
// are edited here and sent to customers word for word. Managers edit; every
// staff member reads. The API enforces both (whatsapp-bot.routes.js), refuses
// a save made on an older copy (409) and logs who changed which section.
import * as React from "react";
import { Check, Loader2, Plus, Trash2 } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";

type Item = { id: string; code: string; name: string; mode: string; unitPrice: number | null; currency: string; unitPriceSdg: number | null; priceUnit: string };
type Branch = { id?: string; name: string; city: string; address: string; hours: string; phone: string; whatsapp: string; mapUrl: string; active: boolean };
type Offer = { id?: string; service: string; title: string; details: string; price: number | null; currency: string; terms: string; validFrom: string | null; validUntil: string | null; active: boolean; validNow?: boolean };
type Faq = { id?: string; question: string; answer: string; keywords: string[]; active: boolean };
type Sailing = { id: string; operator: string; origin: string; destination: string; date: string; time: string | null; price: number; currency: string };
type Knowledge = {
  services: { key: string; title: string; editPath: string; categories: string[]; items: Item[] }[];
  ferries: { editPath: string; upcoming: Sailing[] };
  flights: { faresTotal: number; freshFares: number; lastObservedAt: string | null; activeMarginRules: number; rates: Record<string, { rate: number | null; active: boolean }> };
  offered: { key: string; title: string; enabled: boolean }[];
  info: { topics: { key: string; title: string }[]; values: Record<string, string>; maxLength: number };
  branches: Branch[];
  offers: Offer[];
  faqs: Faq[];
  limits: { branches: number; offers: number; faqs: number };
  version: number;
  updatedAt: string | null;
  canEdit: boolean;
};
type History = { id: string; at: string; by: string | null; changed: string[]; version: number | null };
type Revision = { version: number; at: string; by: string | null; note: string | null };

const API = "/whatsapp-bot/admin";
const input = "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm";
const area = "mt-1 min-h-24 w-full rounded-lg border border-border bg-background p-3 text-sm";
const card = "rounded-3xl border border-border bg-card p-5 shadow-sm sm:p-6";
const sdg = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${Math.round(Number(n)).toLocaleString("en-US")} ج.س`);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" }) : "—");
const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
const SECTION: Record<string, string> = { services: "الخدمات المتاحة", branches: "الفروع", offers: "العروض", faqs: "الأسئلة الشائعة" };
const CURRENCIES = ["SDG", "SAR", "USD", "AED", "OMR", "EGP"];

export function KnowledgePanel() {
  const [data, setData] = React.useState<Knowledge | null>(null);
  const [info, setInfo] = React.useState<Record<string, string>>({});
  const [offered, setOffered] = React.useState<Record<string, boolean>>({});
  const [branches, setBranches] = React.useState<Branch[]>([]);
  const [offers, setOffers] = React.useState<Offer[]>([]);
  const [faqs, setFaqs] = React.useState<Faq[]>([]);
  const [history, setHistory] = React.useState<History[]>([]);
  const [revisions, setRevisions] = React.useState<Revision[]>([]);
  const [message, setMessage] = React.useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    const [d, h, r] = await Promise.all([adminRequest<{ data: Knowledge }>(`${API}/knowledge`), adminRequest<{ data: History[] }>(`${API}/knowledge/history`), adminRequest<{ data: Revision[] }>(`${API}/knowledge/revisions`)]);
    setData(d.data); setHistory(h.data); setRevisions(r.data);
    setInfo(d.data.info.values);
    setOffered(Object.fromEntries(d.data.offered.map((s) => [s.key, s.enabled])));
    setBranches(d.data.branches); setOffers(d.data.offers.map((o) => ({ ...o, validNow: undefined }))); setFaqs(d.data.faqs);
  }, []);
  React.useEffect(() => { void load().catch((err) => setMessage({ kind: "error", text: errorText(err, "تعذر التحميل") })); }, [load]);

  async function save(section: "info" | "services" | "branches" | "offers" | "faqs") {
    if (!data) return;
    setMessage(null); setBusy(true);
    const body = { version: data.version, [section]: { info, services: offered, branches, offers, faqs }[section] };
    try {
      const r = await adminRequest<{ data: { changed: string[] } }>(`${API}/knowledge`, { method: "PUT", body: JSON.stringify(body) });
      setMessage({ kind: "ok", text: r.data.changed.length ? "حُفظ التعديل، ونسيم يستخدمه من الرسالة التالية (مسجّل في السجل)" : "لا تغيير" });
      await load();
    } catch (err) { setMessage({ kind: "error", text: errorText(err, "تعذر الحفظ") }); } finally { setBusy(false); }
  }

  async function restore(version: number) {
    if (!data || !window.confirm(`استرجاع «معرفة نسيم» كما كانت في النسخة ${version}؟`)) return;
    setMessage(null); setBusy(true);
    try {
      await adminRequest(`${API}/knowledge/restore`, { method: "POST", body: JSON.stringify({ version, expectedVersion: data.version }) });
      setMessage({ kind: "ok", text: `استُرجعت النسخة ${version} (محفوظة كنسخة جديدة)` });
      await load();
    } catch (err) { setMessage({ kind: "error", text: errorText(err, "تعذر الاسترجاع") }); } finally { setBusy(false); }
  }

  if (!data) return <div className={card}>{message ? <Banner {...message} /> : "جاري التحميل…"}</div>;
  const edit = data.canEdit;
  const price = (i: Item) => (i.mode !== "FIXED" || i.unitPrice === null ? "السعر يحدده الموظف" : `${Number(i.unitPrice).toLocaleString("en-US")} ${i.currency}${i.currency !== "SDG" && i.unitPriceSdg ? ` (≈ ${sdg(i.unitPriceSdg)})` : ""}${i.priceUnit === "PER_TRAVELER" ? " للشخص" : ""}`);
  const activeRates = Object.values(data.flights.rates).filter((r) => r.active && r.rate).length;
  return (
    <div className="space-y-5">
      {message ? <Banner {...message} /> : null}
      <div className={card}>
        <h2 className="text-lg font-black">معرفة نسيم</h2>
        <p className="mt-1 text-sm text-muted-foreground">نسيم يرد فقط بما هو مسجّل هنا وفي صفحات الخدمات والأسعار. لا يخترع سعرًا أو خدمة أو عرضًا ولا يؤكد حجزًا؛ ما لا يجده يحوّله لموظف. نسخة {data.version}{data.updatedAt ? ` · آخر تحديث ${when(data.updatedAt)}` : ""}.</p>
        <h3 className="mt-5 font-black">الخدمات المتاحة حاليًا</h3>
        <p className="text-xs text-muted-foreground">الخدمة الموقوفة لا يعرضها نسيم ويقول للعميل إنها غير متاحة حاليًا.</p>
        <div className="mt-2 flex flex-wrap gap-2">{data.offered.map((s) => <label key={s.key} className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${offered[s.key] ? "border-emerald-600" : "border-border opacity-60"}`}><input type="checkbox" disabled={!edit} checked={Boolean(offered[s.key])} onChange={(e) => setOffered({ ...offered, [s.key]: e.target.checked })} />{s.title}</label>)}</div>
        <SaveButton edit={edit} busy={busy} onSave={() => void save("services")} />
      </div>

      <div className={card}>
        <h2 className="text-lg font-black">الخدمات والأسعار كما يراها نسيم</h2>
        <div className="mt-3 rounded-2xl bg-muted/40 p-4 text-sm">
          <h3 className="font-black">✈️ تذاكر الطيران (تاركو وبدر)</h3>
          <p className="mt-1">أسعار صالحة الآن: <b>{data.flights.freshFares}</b> من {data.flights.faresTotal} · آخر رصد {when(data.flights.lastObservedAt)} · أسعار صرف مفعّلة: <b>{activeRates}</b> · قواعد هامش فعّالة: <b>{data.flights.activeMarginRules}</b></p>
          {data.flights.freshFares === 0 ? <p className="mt-1 text-amber-700">لا توجد أسعار حديثة: نسيم يحوّل أسئلة أسعار التذاكر للموظف حتى يرسل برنامج الرصد أسعارًا جديدة.</p> : null}
          {data.flights.activeMarginRules === 0 ? <p className="mt-1 text-amber-700">لا توجد قاعدة هامش فعّالة: لن يعرض نسيم سعر تذكرة حتى يُعتمد هامش من «الأسعار والهوامش».</p> : null}
        </div>
        <div className="mt-3 rounded-2xl border border-border p-4 text-sm">
          <div className="flex items-center justify-between gap-2"><h3 className="font-black">🚢 البواخر — الرحلات القادمة</h3><a href={data.ferries.editPath} className="text-xs font-bold text-primary underline">تعديل جدول البواخر</a></div>
          {data.ferries.upcoming.length ? <ul className="mt-2 space-y-1">{data.ferries.upcoming.map((r) => <li key={r.id}>• {r.operator}: {r.origin} ← {r.destination} — {r.date}{r.time ? ` ${r.time}` : ""}: <b>{r.price.toLocaleString("en-US")} {r.currency}</b></li>)}</ul> : <p className="mt-2 text-amber-700">لا توجد رحلات قادمة: نسيم يحوّل السؤال لموظف.</p>}
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {data.services.map((s) => (
            <div key={s.key} className="rounded-2xl border border-border p-4">
              <div className="flex items-center justify-between gap-2"><h3 className="font-black">{s.title}</h3><a href={s.editPath} className="text-xs font-bold text-primary underline">إضافة/تعديل/تعطيل</a></div>
              {s.items.length ? <ul className="mt-2 space-y-1 text-sm">{s.items.map((i) => <li key={i.id}>• {i.name}: <b>{price(i)}</b></li>)}</ul> : <p className="mt-2 text-sm text-amber-700">لا توجد خدمة فعّالة: نسيم يحوّل السؤال لموظف.</p>}
              {s.categories.length ? <p className="mt-2 text-xs text-muted-foreground">تظهر هنا الخدمات المفعّلة ذات التصنيف: <span dir="ltr">{s.categories.join(", ")}</span>{s.key === "HONEYMOON" ? " أو التي يحتوي اسمها «شهر العسل»" : ""}</p> : <p className="mt-2 text-xs text-muted-foreground">من صفحة التأشيرات.</p>}
            </div>
          ))}
        </div>
      </div>

      <div className={card}>
        <h2 className="text-lg font-black">معلومات الوكالة وسياسات الخدمة</h2>
        <p className="mt-1 text-sm text-muted-foreground">يرسلها نسيم للعميل كما هي حرفيًا. اترك الحقل فارغًا ليحوّل نسيم السؤال لموظف.</p>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {data.info.topics.map((t) => <label key={t.key} className="text-xs font-bold">{t.title}<textarea className={area} maxLength={data.info.maxLength} readOnly={!edit} value={info[t.key] ?? ""} onChange={(e) => setInfo({ ...info, [t.key]: e.target.value })} placeholder="غير مكتوبة — يحوّل نسيم السؤال لموظف" /></label>)}
        </div>
        <SaveButton edit={edit} busy={busy} onSave={() => void save("info")} />
      </div>

      <div className={card}>
        <h2 className="text-lg font-black">الفروع ووسائل التواصل</h2>
        <p className="mt-1 text-sm text-muted-foreground">تظهر مع أسئلة العنوان والتواصل ومواعيد العمل. الفرع الموقوف لا يظهر.</p>
        <div className="mt-3 space-y-3">{branches.map((b, i) => (
          <div key={b.id || i} className="grid gap-2 rounded-2xl border border-border p-3 sm:grid-cols-4">
            {(["name", "city", "address", "hours", "phone", "whatsapp", "mapUrl"] as const).map((f) => <input key={f} aria-label={f} readOnly={!edit} className={input} value={b[f]} placeholder={{ name: "اسم الفرع", city: "المدينة", address: "العنوان", hours: "مواعيد العمل", phone: "الهاتف", whatsapp: "واتساب", mapUrl: "رابط الخريطة https://" }[f]} dir={f === "mapUrl" || f === "phone" || f === "whatsapp" ? "ltr" : undefined} onChange={(e) => setBranches(branches.map((x, j) => (j === i ? { ...x, [f]: e.target.value } : x)))} />)}
            <Toggle edit={edit} active={b.active} onChange={(active) => setBranches(branches.map((x, j) => (j === i ? { ...x, active } : x)))} onRemove={() => setBranches(branches.filter((_, j) => j !== i))} />
          </div>
        ))}</div>
        {edit && branches.length < data.limits.branches ? <AddButton onClick={() => setBranches([...branches, { name: "", city: "", address: "", hours: "", phone: "", whatsapp: "", mapUrl: "", active: true }])} label="إضافة فرع" /> : null}
        <SaveButton edit={edit} busy={busy} onSave={() => void save("branches")} />
      </div>

      <div className={card}>
        <h2 className="text-lg font-black">العروض</h2>
        <p className="mt-1 text-sm text-muted-foreground">يعرض نسيم العرض فقط بين تاريخ البداية والنهاية (بتوقيت السودان) ومع الخدمة التابع لها، أو عند السؤال «في عروض؟». العرض المنتهي يختفي تلقائيًا.</p>
        <div className="mt-3 space-y-3">{offers.map((o, i) => {
          const set = (patch: Partial<Offer>) => setOffers(offers.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          const status = data.offers.find((x) => x.id && x.id === o.id)?.validNow;
          return (
            <div key={o.id || i} className="grid gap-2 rounded-2xl border border-border p-3 sm:grid-cols-4">
              <select aria-label="الخدمة" disabled={!edit} className={input} value={o.service} onChange={(e) => set({ service: e.target.value })}>{data.offered.map((s) => <option key={s.key} value={s.key}>{s.title}</option>)}<option value="OTHER">أخرى</option></select>
              <input aria-label="عنوان العرض" readOnly={!edit} className={input} value={o.title} placeholder="عنوان العرض" onChange={(e) => set({ title: e.target.value })} />
              <input aria-label="السعر" readOnly={!edit} className={input} type="number" min="0" value={o.price ?? ""} placeholder="السعر (اختياري)" onChange={(e) => set({ price: e.target.value === "" ? null : Number(e.target.value) })} />
              <select aria-label="العملة" disabled={!edit} className={input} value={o.currency} onChange={(e) => set({ currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
              <label className="text-xs font-bold">يبدأ<input readOnly={!edit} className={input} type="date" value={o.validFrom || ""} onChange={(e) => set({ validFrom: e.target.value || null })} /></label>
              <label className="text-xs font-bold">ينتهي<input readOnly={!edit} className={input} type="date" value={o.validUntil || ""} onChange={(e) => set({ validUntil: e.target.value || null })} /></label>
              <textarea aria-label="التفاصيل" readOnly={!edit} className={area} value={o.details} placeholder="التفاصيل" onChange={(e) => set({ details: e.target.value })} />
              <textarea aria-label="الشروط" readOnly={!edit} className={area} value={o.terms} placeholder="شروط العرض" onChange={(e) => set({ terms: e.target.value })} />
              <div className="flex items-center gap-2 text-xs sm:col-span-4">{status === undefined ? null : status ? <span className="font-black text-emerald-700">ساري الآن</span> : <span className="font-black text-amber-700">غير ساري الآن</span>}<Toggle edit={edit} active={o.active} onChange={(active) => set({ active })} onRemove={() => setOffers(offers.filter((_, j) => j !== i))} /></div>
            </div>
          );
        })}</div>
        {edit && offers.length < data.limits.offers ? <AddButton onClick={() => setOffers([...offers, { service: "UMRAH", title: "", details: "", price: null, currency: "SDG", terms: "", validFrom: null, validUntil: null, active: true }])} label="إضافة عرض" /> : null}
        <SaveButton edit={edit} busy={busy} onSave={() => void save("offers")} />
      </div>

      <div className={card}>
        <h2 className="text-lg font-black">الأسئلة الشائعة</h2>
        <p className="mt-1 text-sm text-muted-foreground">إذا احتوت رسالة العميل إحدى العبارات المفتاحية (3 أحرف على الأقل، مفصولة بفاصلة) يرسل نسيم الإجابة كما هي. اختر عبارات محددة حتى لا تطغى على أسئلة الأسعار.</p>
        <div className="mt-3 space-y-3">{faqs.map((f, i) => {
          const set = (patch: Partial<Faq>) => setFaqs(faqs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          return (
            <div key={f.id || i} className="grid gap-2 rounded-2xl border border-border p-3 sm:grid-cols-2">
              <input aria-label="السؤال" readOnly={!edit} className={input} value={f.question} placeholder="السؤال" onChange={(e) => set({ question: e.target.value })} />
              <input aria-label="العبارات المفتاحية" readOnly={!edit} className={input} value={f.keywords.join("، ")} placeholder="عبارات مفتاحية: فيها سكن، تشمل السكن" onChange={(e) => set({ keywords: e.target.value.split(/[,،]/).map((k) => k.trim()).filter(Boolean) })} />
              <textarea aria-label="الإجابة" readOnly={!edit} className={`${area} sm:col-span-2`} value={f.answer} placeholder="الإجابة المعتمدة" onChange={(e) => set({ answer: e.target.value })} />
              <Toggle edit={edit} active={f.active} onChange={(active) => set({ active })} onRemove={() => setFaqs(faqs.filter((_, j) => j !== i))} />
            </div>
          );
        })}</div>
        {edit && faqs.length < data.limits.faqs ? <AddButton onClick={() => setFaqs([...faqs, { question: "", answer: "", keywords: [], active: true }])} label="إضافة سؤال" /> : null}
        <SaveButton edit={edit} busy={busy} onSave={() => void save("faqs")} />
      </div>

      <div className={card}>
        <h2 className="text-lg font-black">سجل التعديلات</h2>
        {revisions.length > 1 ? (
          <div className="mt-3 rounded-2xl bg-muted/40 p-3">
            <p className="text-sm font-bold">التراجع عن تعديل: استرجع نسخة سابقة (تُحفظ كنسخة جديدة ويمكن التراجع عنها أيضاً).</p>
            <ul className="mt-2 space-y-1 text-sm">{revisions.slice(1, 11).map((r) => <li key={r.version} className="flex flex-wrap items-center gap-2">نسخة {r.version} — {when(r.at)} — {r.by || "—"}{r.note ? ` (${r.note})` : ""}{edit ? <button type="button" disabled={busy} onClick={() => void restore(r.version)} className="rounded-lg bg-background px-2 py-0.5 text-xs font-bold">استرجاع</button> : null}</li>)}</ul>
          </div>
        ) : null}
        {history.length ? <ul className="mt-3 space-y-1 text-sm">{history.map((h) => <li key={h.id}>{when(h.at)} — {h.by || "—"}: {h.changed.map((c) => SECTION[c] || data.info.topics.find((t) => t.key === c)?.title || c).join("، ")}{h.version !== null ? ` (نسخة ${h.version})` : ""}</li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">لا توجد تعديلات بعد.</p>}
      </div>
    </div>
  );
}

function SaveButton({ edit, busy, onSave }: { edit: boolean; busy: boolean; onSave: () => void }) {
  return edit
    ? <button type="button" disabled={busy} onClick={onSave} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-black text-primary-foreground">{busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}حفظ</button>
    : <p className="mt-3 text-xs text-muted-foreground">التعديل للمدير فقط.</p>;
}
function Banner({ kind, text }: { kind: "error" | "ok"; text: string }) {
  return <div role={kind === "error" ? "alert" : "status"} className={`rounded-xl p-3 text-sm font-bold ${kind === "error" ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`}>{text}</div>;
}
function AddButton({ onClick, label }: { onClick: () => void; label: string }) {
  return <button type="button" onClick={onClick} className="mt-3 inline-flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-sm font-bold"><Plus className="size-4" />{label}</button>;
}
function Toggle({ edit, active, onChange, onRemove }: { edit: boolean; active: boolean; onChange: (active: boolean) => void; onRemove: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <button type="button" disabled={!edit} onClick={() => onChange(!active)} className={`rounded-lg px-3 py-1 text-xs font-black ${active ? "bg-emerald-600 text-white" : "bg-muted"}`}>{active ? "مفعّل" : "موقوف"}</button>
      {edit ? <button type="button" aria-label="حذف" onClick={onRemove} className="rounded-lg bg-red-50 p-1.5 text-red-700"><Trash2 className="size-4" /></button> : null}
    </div>
  );
}
