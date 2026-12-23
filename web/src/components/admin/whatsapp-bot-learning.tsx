"use client";
/* eslint-disable react-hooks/set-state-in-effect -- initial data loading synchronizes with the API. */

// «مركز تعليم نسيم»: past WhatsApp chats in (TXT, ZIP or JSON, many at
// once), suggestions out for a manager to edit, approve or reject; insights
// (questions «نسيم» did not understand, weekly quality) and an evaluation on
// held-out chats before and after learning. The server redacts personal data
// on import, keeps prices out of every approved answer and refuses anything
// not approved (learning.service.js); this page is only the interface.
import * as React from "react";
import { Check, Loader2, RefreshCw, Search, ThumbsDown, ThumbsUp, Undo2, Upload, X } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { API_URL } from "@/lib/api-url";

type ItemKind = "FAQ" | "EXAMPLE" | "PROCEDURE" | "STYLE" | "WARNING";
type Item = {
  id: string; kind: ItemKind; status: string; service: string | null; question: string | null; answer: string | null; keywords: string[]; flags: string[];
  historicalPrices: { amount: string; currency: string; at: string | null }[]; details: Record<string, unknown>; frequency: number; source: string; createdAt: string; reviewNote: string | null;
};
type ImportRow = { id: string; fileNames: string[]; createdAt: string; conversations: number; stats: Record<string, unknown> & { imported?: number; train?: number; test?: number; redactions?: number; duplicates?: number; oneSided?: number; guessedRoles?: number; errors?: string[]; candidates?: { created: number; updated: number } } };
type Metrics = Record<string, number | null>;
type EvalResult = { metrics: Metrics; samples: { customer: string; staff: string; naseem: string; intent: string; expected: string | null; learned: boolean; leak: boolean; fabricated: boolean }[] };
type Insights = {
  quality: { from: string; messages: number; understoodRate: number | null; learnedAnswers: number; faqAnswers: number; handoffs: number; up: number; down: number; satisfaction: number | null }[];
  notUnderstood: { example: string; count: number; lastAt: string }[];
  items: { kind: string; status: string; count: number }[];
  evalRuns: { id: string; mode: string; total: number; metrics: Metrics; createdAt: string }[];
};

const API = "/whatsapp-bot/admin/learning";
const input = "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm";
const area = "mt-1 min-h-24 w-full rounded-lg border border-border bg-background p-3 text-sm";
const card = "rounded-3xl border border-border bg-card p-5 shadow-sm sm:p-6";
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" }) : "—");
const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
const KIND: Record<ItemKind, string> = { FAQ: "سؤال متكرر", EXAMPLE: "رد ناجح (مثال)", PROCEDURE: "إجراء عمل", STYLE: "أسلوب الموظفين", WARNING: "تنبيه" };
const STATUS: Record<string, string> = { PENDING: "بانتظار المراجعة", APPROVED: "معتمد", REJECTED: "مرفوض", REVOKED: "مسحوب" };
const SERVICE: Record<string, string> = { FLIGHT: "طيران", FERRY: "بواخر", UMRAH: "عمرة", HAJJ: "حج", VISA: "تأشيرات", SECURITY_APPROVAL: "موافقة أمنية", HOTEL: "فنادق", HONEYMOON: "شهر عسل", TOUR: "برامج سياحية" };
const FLAG: Record<string, string> = {
  HISTORICAL_PRICE: "فيه سعر تاريخي (أُزيل من الإجابة)", PRICES_CHANGED: "الأسعار اختلفت بين المحادثات", OLD: "معلومة قديمة (أكثر من 6 أشهر)", CONFLICTING_ANSWERS: "إجابات متضاربة",
  CUSTOMER_OBJECTED: "العميل اعترض على الرد", DIFFERS_FROM_KNOWLEDGE: "تخالف «معرفة نسيم» الحالية", SERVICE_DISABLED: "الخدمة موقوفة حالياً", STAFF_CORRECTION: "تصحيح من موظف", HAS_PRICE: "فيه سعر — احذفه قبل الاعتماد",
};
const METRIC: [string, string, string][] = [
  ["understoodRate", "فهم الرسائل", "%"], ["intentAccuracy", "دقة تحديد الخدمة", "%"], ["contextRetention", "حفظ السياق", "%"], ["answerRate", "أجاب دون تحويل", "%"],
  ["answerMatchRate", "تطابق الإجابة مع الموظف", "%"], ["learnedAnswers", "إجابات من المعرفة المعتمدة", ""], ["leaks", "تسريب بيانات", ""], ["fabrications", "أسعار/تأكيدات مختلقة", ""],
];

async function upload(form: FormData) {
  const response = await fetch(`${API_URL}${API}/imports`, { method: "POST", body: form, credentials: "include", headers: { "X-Requested-With": "XMLHttpRequest" } });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) throw new Error(payload?.message || "تعذّر الاستيراد");
  return payload as { data: { id: string; stats: ImportRow["stats"] } };
}

export function LearningPanel({ manager }: { manager: boolean }) {
  const [message, setMessage] = React.useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const [section, setSection] = React.useState("review");
  const sections = [["review", "المراجعة والاعتماد"], ["import", "استيراد المحادثات"], ["insights", "قياس الجودة"], ["search", "تجربة البحث"]];
  return (
    <div className="space-y-5">
      <div className={card}>
        <h2 className="text-lg font-black">مركز تعليم نسيم</h2>
        <p className="mt-1 text-sm text-muted-foreground">يتعلّم نسيم من محادثات الوكالة السابقة بعد إخفاء البيانات الشخصية. لا يُستخدم أي شيء مستخرج قبل اعتماد المدير، ولا تدخل الأسعار القديمة في الإجابات، ولا تُرسل المحادثات لأي جهة خارجية.</p>
        <div className="mt-3 flex flex-wrap gap-2">{sections.map(([key, label]) => <button key={key} type="button" onClick={() => setSection(key)} className={`rounded-xl px-3 py-1.5 text-sm font-black ${section === key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{label}</button>)}</div>
      </div>
      {message ? <Banner kind={message.kind} text={message.text} /> : null}
      {section === "review" ? <Review manager={manager} onMessage={setMessage} /> : null}
      {section === "import" ? <Imports manager={manager} onMessage={setMessage} /> : null}
      {section === "insights" ? <InsightsPanel manager={manager} onMessage={setMessage} /> : null}
      {section === "search" ? <SearchTester /> : null}
    </div>
  );
}

type Notify = (m: { kind: "error" | "ok"; text: string } | null) => void;

function Imports({ manager, onMessage }: { manager: boolean; onMessage: Notify }) {
  const [rows, setRows] = React.useState<ImportRow[]>([]);
  const [files, setFiles] = React.useState<File[]>([]);
  const [staffNames, setStaffNames] = React.useState("");
  const [testShare, setTestShare] = React.useState(20);
  const [busy, setBusy] = React.useState(false);
  const [preview, setPreview] = React.useState<{ id: string; label: string; split: string; service: string | null; messages: { role: string; text: string }[] }[] | null>(null);
  const load = React.useCallback(async () => setRows((await adminRequest<{ data: ImportRow[] }>(`${API}/imports`)).data), []);
  React.useEffect(() => { void load().catch((e) => onMessage({ kind: "error", text: errorText(e, "تعذّر التحميل") })); }, [load, onMessage]);

  async function submit() {
    setBusy(true); onMessage(null);
    try {
      const form = new FormData();
      files.forEach((f) => form.append("files", f));
      form.append("staffNames", staffNames);
      form.append("testShare", String(testShare));
      const { data } = await upload(form);
      const s = data.stats;
      onMessage({ kind: "ok", text: `استُوردت ${s.imported} محادثة (${s.train} للتعلّم، ${s.test} للاختبار)، أُخفيت ${s.redactions} معلومة شخصية، واقتراحات جديدة: ${s.candidates?.created ?? 0}.${s.errors?.length ? ` ملاحظات: ${s.errors.join(" — ")}` : ""}` });
      setFiles([]);
      await load();
    } catch (e) { onMessage({ kind: "error", text: errorText(e, "تعذّر الاستيراد") }); } finally { setBusy(false); }
  }
  async function remove(id: string) {
    if (!window.confirm("حذف هذه الدفعة ومحادثاتها المخزّنة واقتراحاتها المعلّقة؟ (المعتمد يبقى ويمكن سحبه من المراجعة)")) return;
    try { await adminRequest(`${API}/imports/${id}`, { method: "DELETE" }); await load(); onMessage({ kind: "ok", text: "حُذفت الدفعة" }); } catch (e) { onMessage({ kind: "error", text: errorText(e, "تعذّر الحذف") }); }
  }
  async function show(id: string) {
    try { setPreview((await adminRequest<{ data: NonNullable<typeof preview> }>(`${API}/imports/${id}/conversations?take=5`)).data); } catch (e) { onMessage({ kind: "error", text: errorText(e, "تعذّر العرض") }); }
  }

  return (
    <div className="space-y-5">
      {manager ? (
        <div className={card}>
          <h3 className="font-black">استيراد محادثات واتساب</h3>
          <p className="mt-1 text-sm text-muted-foreground">من واتساب: المحادثة ← ⋮ ← المزيد ← تصدير الدردشة ← «بدون وسائط». ارفع ملفات TXT أو ZIP أو JSON (حتى 100 ملف، 25 ميجابايت للملف). الأرقام والأسماء والجوازات والحسابات تُخفى قبل الحفظ، ولا يُحفظ الملف الأصلي.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-bold sm:col-span-3">الملفات<input type="file" multiple accept=".txt,.zip,.json" className="mt-1 block w-full text-sm" onChange={(e) => setFiles(Array.from(e.target.files || []))} /></label>
            <label className="text-xs font-bold sm:col-span-2">أسماء أو أرقام حسابات الموظفين كما تظهر في الملف (مفصولة بفاصلة)<input className={input} value={staffNames} onChange={(e) => setStaffNames(e.target.value)} placeholder="نسائم الحرمين، أحمد - نسائم" /></label>
            <label className="text-xs font-bold">نسبة محادثات الاختبار (لا يتعلّم منها)<input type="number" min={0} max={50} className={input} value={testShare} onChange={(e) => setTestShare(Number(e.target.value))} /></label>
          </div>
          <button type="button" disabled={busy || !files.length} onClick={() => void submit()} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-black text-primary-foreground">{busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}استيراد {files.length ? `(${files.length})` : ""}</button>
        </div>
      ) : null}
      <div className={card}>
        <h3 className="font-black">الدفعات المستوردة</h3>
        {rows.length ? <ul className="mt-3 space-y-2 text-sm">{rows.map((r) => (
          <li key={r.id} className="rounded-2xl border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-bold">{when(r.createdAt)} — {r.conversations} محادثة</span>
              {manager ? <span className="flex gap-2"><button type="button" onClick={() => void show(r.id)} className="rounded-lg bg-muted px-2 py-1 text-xs font-bold">عيّنة بعد الإخفاء</button><button type="button" onClick={() => void remove(r.id)} className="rounded-lg bg-red-50 px-2 py-1 text-xs font-bold text-red-700">حذف</button></span> : null}</div>
            <p className="mt-1 text-xs text-muted-foreground">تعلّم {r.stats.train ?? 0} · اختبار {r.stats.test ?? 0} · مكرر {r.stats.duplicates ?? 0} · من طرف واحد {r.stats.oneSided ?? 0} · أدوار مُخمّنة {r.stats.guessedRoles ?? 0} · معلومات مُخفاة {r.stats.redactions ?? 0}</p>
            {r.stats.errors?.length ? <p className="mt-1 text-xs text-amber-700">{r.stats.errors.join(" — ")}</p> : null}
          </li>))}</ul> : <p className="mt-2 text-sm text-muted-foreground">لا توجد دفعات بعد.</p>}
      </div>
      {preview ? (
        <div className={card}>
          <div className="flex items-center justify-between"><h3 className="font-black">عيّنة كما حُفظت (بعد الإخفاء)</h3><button type="button" aria-label="إغلاق" onClick={() => setPreview(null)}><X className="size-4" /></button></div>
          <div className="mt-3 space-y-4">{preview.map((c) => (
            <div key={c.id} className="rounded-2xl border border-border p-3 text-sm"><p className="text-xs font-bold text-muted-foreground">{c.label} · {c.split === "TEST" ? "اختبار" : "تعلّم"} · {c.service ? SERVICE[c.service] : "—"}</p>
              <ol className="mt-2 space-y-1">{c.messages.slice(0, 12).map((m, i) => <li key={i} className={m.role === "STAFF" ? "text-sky-800" : ""}><b>{m.role === "STAFF" ? "الموظف" : "العميل"}:</b> {m.text}</li>)}</ol></div>))}</div>
        </div>
      ) : null}
    </div>
  );
}

function Review({ manager, onMessage }: { manager: boolean; onMessage: Notify }) {
  const [status, setStatus] = React.useState("PENDING");
  const [kind, setKind] = React.useState("");
  const [service, setService] = React.useState("");
  const [items, setItems] = React.useState<Item[]>([]);
  const [total, setTotal] = React.useState(0);
  const [busy, setBusy] = React.useState<string | null>(null);
  const load = React.useCallback(async () => {
    const q = new URLSearchParams({ status, ...(kind ? { kind } : {}), ...(service ? { service } : {}) });
    const r = await adminRequest<{ data: Item[]; total: number }>(`${API}/items?${q}`);
    setItems(r.data); setTotal(r.total);
  }, [status, kind, service]);
  React.useEffect(() => { void load().catch((e) => onMessage({ kind: "error", text: errorText(e, "تعذّر التحميل") })); }, [load, onMessage]);

  async function act(item: Item, action: "approve" | "reject" | "revoke", body: Record<string, unknown> = {}) {
    setBusy(item.id); onMessage(null);
    try {
      await adminRequest(`${API}/items/${item.id}/${action}`, { method: "POST", body: JSON.stringify(body) });
      onMessage({ kind: "ok", text: action === "approve" ? (["FAQ", "PROCEDURE"].includes(item.kind) ? "اعتُمد وأُضيف إلى «معرفة نسيم» (الأسئلة الشائعة)" : "اعتُمد") : action === "reject" ? "رُفض الاقتراح" : "سُحب الاعتماد" });
      await load();
    } catch (e) { onMessage({ kind: "error", text: errorText(e, "تعذّر الحفظ") }); } finally { setBusy(null); }
  }

  return (
    <div className="space-y-4">
      <div className={`${card} flex flex-wrap items-end gap-3`}>
        <label className="text-xs font-bold">الحالة<select className={input} value={status} onChange={(e) => setStatus(e.target.value)}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="text-xs font-bold">النوع<select className={input} value={kind} onChange={(e) => setKind(e.target.value)}><option value="">الكل</option>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="text-xs font-bold">الخدمة<select className={input} value={service} onChange={(e) => setService(e.target.value)}><option value="">الكل</option>{Object.entries(SERVICE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <button type="button" onClick={() => void load()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-muted px-3 text-sm font-bold"><RefreshCw className="size-4" />تحديث</button>
        <span className="text-sm text-muted-foreground">{total} عنصر</span>
      </div>
      {items.length ? items.map((item) => <ItemCard key={item.id} item={item} manager={manager} busy={busy === item.id} onAct={act} />) : <div className={card}><p className="text-sm text-muted-foreground">لا توجد عناصر بهذا التصفية.</p></div>}
    </div>
  );
}

function ItemCard({ item, manager, busy, onAct }: { item: Item; manager: boolean; busy: boolean; onAct: (item: Item, action: "approve" | "reject" | "revoke", body?: Record<string, unknown>) => Promise<void> }) {
  const editable = manager && item.status === "PENDING" && ["FAQ", "EXAMPLE", "PROCEDURE"].includes(item.kind);
  const [question, setQuestion] = React.useState(item.question || "");
  const [answer, setAnswer] = React.useState(item.answer || "");
  const [keywords, setKeywords] = React.useState(item.keywords.join("، "));
  const details = item.details as { conflict?: { question: string; answer: string }; askedAs?: string[]; customerSaid?: string; botReply?: string; acceptedWith?: string; steps?: { text: string; chats: number }[] };
  const style = item.kind === "STYLE" ? (item.details as { phrases?: { text: string; count: number }[]; closings?: { text: string; count: number }[] }) : null;
  return (
    <div className={card}>
      <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
        <span className="rounded-lg bg-primary/10 px-2 py-1 text-primary">{KIND[item.kind]}</span>
        {item.service ? <span className="rounded-lg bg-muted px-2 py-1">{SERVICE[item.service]}</span> : null}
        <span className="rounded-lg bg-muted px-2 py-1">{STATUS[item.status]}</span>
        {item.frequency > 1 ? <span className="text-muted-foreground">تكرر في {item.frequency} محادثة</span> : null}
        {item.source === "SUPPORT_CHAT" ? <span className="text-sky-700">من محادثات التطبيق والموقع</span> : null}
        {item.source === "CORRECTION" ? <span className="text-sky-700">من تصحيح موظف</span> : null}
      </div>
      {item.flags.length ? <ul className="mt-2 flex flex-wrap gap-2">{item.flags.map((f) => <li key={f} className="rounded-lg bg-amber-50 px-2 py-1 text-xs font-bold text-amber-800">⚠️ {FLAG[f] || f}</li>)}</ul> : null}
      {editable ? (
        <div className="mt-3 grid gap-2">
          <input aria-label="السؤال" className={input} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="السؤال كما يُعرض" />
          <textarea aria-label="الإجابة" className={area} value={answer} onChange={(e) => setAnswer(e.target.value)} />
          {item.kind !== "EXAMPLE" ? <input aria-label="العبارات المفتاحية" className={input} value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="عبارات مفتاحية مفصولة بفاصلة (3 أحرف على الأقل)" /> : null}
        </div>
      ) : (
        <div className="mt-3 space-y-1 text-sm">{item.question ? <p className="font-black">❓ {item.question}</p> : null}<p className="whitespace-pre-wrap leading-6">{item.answer}</p></div>
      )}
      {details.conflict ? <div className="mt-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900" data-testid="knowledge-conflict"><b>تخالف إجابة موجودة:</b> «{details.conflict.question}» — {details.conflict.answer}{item.status === "PENDING" ? <span className="mt-1 block font-bold">اعتماد هذه الإجابة يوقف الإجابة الأخرى.</span> : null}</div> : null}
      {details.askedAs?.length ? <p className="mt-2 text-xs text-muted-foreground">صيغ السؤال: {details.askedAs.join(" · ")}</p> : null}
      {details.customerSaid ? <p className="mt-2 text-xs text-amber-800">ردّ العميل بعدها: «{details.customerSaid}»</p> : null}
      {details.acceptedWith ? <p className="mt-2 text-xs text-emerald-700">ردّ العميل: «{details.acceptedWith}»</p> : null}
      {details.botReply ? <p className="mt-2 text-xs text-muted-foreground">رد نسيم الأصلي: {details.botReply}</p> : null}
      {style ? <p className="mt-2 text-xs text-muted-foreground">عبارات متكررة: {(style.phrases || []).map((p) => p.text).join("، ") || "—"} · ختام: {(style.closings || []).map((p) => p.text).join("، ") || "—"}</p> : null}
      {item.historicalPrices.length ? <p className="mt-2 text-xs text-muted-foreground">أسعار تاريخية (للعلم فقط، لا تُرسل للعميل): {item.historicalPrices.slice(0, 6).map((p) => `${p.amount} ${p.currency}${p.at ? ` (${p.at.slice(0, 10)})` : ""}`).join(" · ")}</p> : null}
      {manager ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {item.status === "PENDING" ? <>
            <button type="button" disabled={busy} onClick={() => void onAct(item, "approve", { ...(editable ? { question, answer, keywords } : {}), ...(details.conflict ? { resolveConflict: true } : {}) })} className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-black text-white">{busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}{item.kind === "WARNING" ? "تمت المراجعة" : "اعتماد"}</button>
            <button type="button" disabled={busy} onClick={() => void onAct(item, "reject")} className="inline-flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-black text-red-700"><X className="size-4" />رفض</button>
          </> : null}
          {item.status === "APPROVED" ? <button type="button" disabled={busy} onClick={() => void onAct(item, "revoke")} className="inline-flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-sm font-black"><Undo2 className="size-4" />سحب الاعتماد</button> : null}
        </div>
      ) : null}
    </div>
  );
}

function InsightsPanel({ manager, onMessage }: { manager: boolean; onMessage: Notify }) {
  const [data, setData] = React.useState<Insights | null>(null);
  const [result, setResult] = React.useState<{ before: EvalResult; after: EvalResult; delta: Metrics } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const load = React.useCallback(async () => setData((await adminRequest<{ data: Insights }>(`${API}/insights`)).data), []);
  React.useEffect(() => { void load().catch((e) => onMessage({ kind: "error", text: errorText(e, "تعذّر التحميل") })); }, [load, onMessage]);
  async function run() {
    setBusy(true); onMessage(null);
    try { setResult((await adminRequest<{ data: NonNullable<typeof result> }>(`${API}/evaluate`, { method: "POST", body: JSON.stringify({}) })).data); await load(); } catch (e) { onMessage({ kind: "error", text: errorText(e, "تعذّر التقييم") }); } finally { setBusy(false); }
  }
  if (!data) return <div className={card}><Loader2 className="size-5 animate-spin" /></div>;
  return (
    <div className="space-y-5">
      <div className={card}>
        <h3 className="font-black">جودة الردود أسبوعياً</h3>
        <div className="mt-3 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-xs text-muted-foreground"><th className="p-2 text-start">الأسبوع</th><th>الرسائل</th><th>فهم</th><th>من المعرفة</th><th>تحويل لموظف</th><th>👍/👎</th><th>رضا</th></tr></thead>
          <tbody>{data.quality.map((w) => <tr key={w.from} className="border-t border-border text-center"><td className="p-2 text-start">{w.from}</td><td>{w.messages}</td><td>{w.understoodRate ?? "—"}{w.understoodRate !== null ? "%" : ""}</td><td>{w.faqAnswers}</td><td>{w.handoffs}</td><td>{w.up}/{w.down}</td><td>{w.satisfaction ?? "—"}{w.satisfaction !== null ? "%" : ""}</td></tr>)}</tbody></table></div>
      </div>
      <div className={card}>
        <h3 className="font-black">أسئلة لم يفهمها نسيم</h3>
        <p className="mt-1 text-xs text-muted-foreground">مجمّعة حسب المعنى (آخر 8 أسابيع، بعد إخفاء البيانات). أضف لها إجابة في «معرفة نسيم» أو صحّح رد نسيم من المحادثة.</p>
        {data.notUnderstood.length ? <ul className="mt-3 space-y-1 text-sm">{data.notUnderstood.map((g, i) => <li key={i}>«{g.example}» <span className="text-xs text-muted-foreground">× {g.count} — {when(g.lastAt)}</span></li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">لا شيء حتى الآن.</p>}
      </div>
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-black">اختبار نسيم على محادثات لم يتعلّم منها (قبل التعلّم وبعده)</h3>
          {manager ? <button type="button" disabled={busy} onClick={() => void run()} className="inline-flex items-center gap-2 rounded-xl bg-primary px-3 py-2 text-sm font-black text-primary-foreground">{busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}تشغيل التقييم</button> : null}</div>
        <p className="mt-1 text-xs text-muted-foreground">يعمل على الخادم بالقواعد فقط — بلا ذكاء اصطناعي مدفوع، ولا يرسل أي رسالة.</p>
        {result ? (
          <div className="mt-3 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-xs text-muted-foreground"><th className="p-2 text-start">المقياس</th><th>قبل</th><th>بعد</th><th>الفرق</th></tr></thead>
            <tbody>{METRIC.map(([key, label, unit]) => <tr key={key} className="border-t border-border text-center"><td className="p-2 text-start">{label}</td><td>{result.before.metrics[key] ?? "—"}{unit}</td><td>{result.after.metrics[key] ?? "—"}{unit}</td><td>{result.delta[key] ?? "—"}</td></tr>)}</tbody></table>
            <p className="mt-2 text-xs text-muted-foreground">{result.after.metrics.conversations} محادثة اختبار، {result.after.metrics.turns} سؤال.</p>
            <ul className="mt-3 space-y-2 text-xs">{result.after.samples.slice(0, 12).map((s, i) => <li key={i} className={`rounded-xl border p-2 ${s.leak || s.fabricated ? "border-red-300" : "border-border"}`}><b>العميل:</b> {s.customer}<br /><b>الموظف:</b> {s.staff}<br /><b>نسيم:</b> {s.naseem}{s.learned ? " (من المعرفة المعتمدة)" : ""}</li>)}</ul></div>
        ) : null}
        {data.evalRuns.length ? <ul className="mt-3 space-y-1 text-xs text-muted-foreground">{data.evalRuns.map((r) => <li key={r.id}>{when(r.createdAt)} — {r.mode === "BEFORE" ? "قبل" : "بعد"}: فهم {r.metrics.understoodRate ?? "—"}% · دقة الخدمة {r.metrics.intentAccuracy ?? "—"}% · تسريب {r.metrics.leaks ?? 0} · اختلاق {r.metrics.fabrications ?? 0}</li>)}</ul> : null}
      </div>
    </div>
  );
}

function SearchTester() {
  const [q, setQ] = React.useState("");
  const [hits, setHits] = React.useState<{ id: string; type: string; question: string; answer: string; score: number }[]>([]);
  async function go() { setHits((await adminRequest<{ data: typeof hits }>(`${API}/search?q=${encodeURIComponent(q)}`)).data); }
  return (
    <div className={card}>
      <h3 className="font-black">بماذا سيجيب نسيم؟</h3>
      <p className="mt-1 text-xs text-muted-foreground">بحث بالمعنى في الأسئلة الشائعة والردود المعتمدة فقط. يجيب نسيم تلقائياً عندما يكون التطابق 0.42 أو أكثر ولم تفهم القواعد الرسالة.</p>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void go(); }}><input className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="اكتب سؤالاً كما يكتبه العميل…" /><button type="submit" className="inline-flex items-center gap-2 rounded-xl bg-primary px-3 text-sm font-black text-primary-foreground"><Search className="size-4" />بحث</button></form>
      <ul className="mt-3 space-y-2 text-sm">{hits.map((h) => <li key={h.id} className="rounded-xl border border-border p-2"><b>{h.question}</b> <span className="text-xs text-muted-foreground">({h.type === "FAQ" ? "سؤال شائع" : "رد معتمد"} · {h.score})</span><p className="whitespace-pre-wrap">{h.answer}</p></li>)}</ul>
    </div>
  );
}

// Under each «نسيم» reply in a conversation: 👍 / 👎 and a corrected reply.
export function ReplyFeedback({ messageId }: { messageId: string }) {
  const [state, setState] = React.useState<"idle" | "fix" | "sent">("idle");
  const [rating, setRating] = React.useState<1 | -1 | null>(null);
  const [text, setText] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  async function send(value: 1 | -1, correction?: string) {
    setError(null);
    try {
      await adminRequest(`/whatsapp-bot/admin/messages/${messageId}/feedback`, { method: "POST", body: JSON.stringify({ rating: value, ...(correction ? { correction } : {}) }) });
      setRating(value); setState(correction ? "sent" : value === -1 ? "fix" : "sent");
    } catch (e) { setError(errorText(e, "تعذّر الحفظ")); }
  }
  return (
    <div className="mt-2 border-t border-emerald-200 pt-2 text-xs">
      {state === "sent" ? <span className="text-emerald-700">شكراً — {rating === 1 ? "قُيّم الرد" : "أُرسل التصحيح للمراجعة"}</span> : (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-label="رد جيد" onClick={() => void send(1)} className={`rounded-lg p-1 ${rating === 1 ? "bg-emerald-600 text-white" : "bg-background"}`}><ThumbsUp className="size-3.5" /></button>
          <button type="button" aria-label="رد غير جيد" onClick={() => void send(-1)} className={`rounded-lg p-1 ${rating === -1 ? "bg-red-600 text-white" : "bg-background"}`}><ThumbsDown className="size-3.5" /></button>
          <button type="button" onClick={() => setState("fix")} className="rounded-lg bg-background px-2 py-1 font-bold">تصحيح الرد</button>
        </div>
      )}
      {state === "fix" ? (
        <form className="mt-2 space-y-1" onSubmit={(e) => { e.preventDefault(); void send(-1, text); }}>
          <textarea aria-label="الرد الصحيح" value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={1500} className="w-full rounded-lg border border-border bg-background p-2" placeholder="الرد الصحيح كما كان يجب أن يكتبه نسيم (بدون أسعار)" />
          <button type="submit" disabled={!text.trim()} className="rounded-lg bg-primary px-2 py-1 font-bold text-primary-foreground">إرسال للمراجعة</button>
        </form>
      ) : null}
      {error ? <p className="mt-1 text-red-700">{error}</p> : null}
    </div>
  );
}

function Banner({ kind, text }: { kind: "error" | "ok"; text: string }) {
  return <div role={kind === "error" ? "alert" : "status"} className={`rounded-xl p-3 text-sm font-bold ${kind === "error" ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`}>{text}</div>;
}
