"use client";
/* eslint-disable react-hooks/set-state-in-effect -- initial data loading synchronizes with the API. */

// «نسيم» WhatsApp assistant: conversations (take over / return to the bot /
// reply), purchase fares and margins, exchange rates, quoted profit, and a
// simulator. Every rule is enforced by the API (whatsapp-bot.routes.js);
// hiding a tab here is only a convenience.
import * as React from "react";
import { Bot, Check, Loader2, MessageCircle, RefreshCw, Send, UserRound } from "lucide-react";
import { IntakeForm } from "./external-intake";
import { adminRequest } from "@/lib/admin-api";
import { useAdminUser } from "@/components/admin/admin-shell";
import { KnowledgePanel } from "@/components/admin/whatsapp-bot-knowledge";
import { LearningPanel, ReplyFeedback } from "@/components/admin/whatsapp-bot-learning";

type Conversation = { alert?: { level: number; minutes: number; mine: boolean; escalated: boolean } | null; id: string; waId: string; displayName: string | null; mode: "BOT" | "HUMAN"; needsAttention: boolean; handoffReasonLabel: string; assignedTo: string | null; lastMessageAt: string | null; service: string | null; trip?: string; lastMessage: { body: string | null; transcript: string | null; author: string; kind: string } | null };
type Quote = { kind?: string; reason?: string; sale?: { perTravelerSdg: number; totalSdg: number }; internal?: { account?: string; currency?: string; costAmount?: number; costSdg?: number; marginSdg?: number; marginPercent?: number; rate?: number } };
type Message = { intake?: boolean; linked?: boolean; id: string; direction: string; author: "CUSTOMER" | "BOT" | "STAFF"; kind: string; body: string | null; transcript: string | null; status: string; deliveryStatus?: string | null; intent: string | null; error: string | null; createdAt: string; staffName: string | null; quote: Quote | null; parser: string | null; simulated: boolean };
type Detail = Omit<Conversation, "lastMessage"> & { windowOpen: boolean; messages: Message[] };
type Status = { bot: Record<string, string | number | boolean | null>; conversationsNeedingAttention: number; conversationsWithStaff: number; fares: { count: number; lastObservedAt: string | null }; rates: Record<string, { rate: number | null; active: boolean; updatedAt: string | null }> };
type Fare = { id: string; source: string; account: string; airlineCode: string; origin: string; destination: string; departDate: string; flightNumber: string | null; totalAmount: string; netAmount: string | null; currency: string; observedAt: string; available: boolean; cabin: string | null; passengerType: string; seatsAvailable: number | null; reviewStatus: "ACTIVE" | "QUARANTINED" | "APPROVED" | "REJECTED"; reviewReason: string | null };
type CompareAccount = { fareId: string; source: string; account: string; currency: string; totalAmount: number; netAmount: number | null; seatsAvailable: number | null; observedAt: string; reviewStatus: string; costSdg: number | null; usable: boolean; reason: string | null };
type CompareFlight = { key: string; airlineCode: string; origin: string; destination: string; departDate: string; flightNumber: string | null; cabin: string | null; passengerType: string; cheapestFareId: string | null; accounts: CompareAccount[] };
type Rule = { id: string; airlineCode: string | null; origin: string | null; destination: string | null; passengerType: string | null; marginPercent: string; minMarginSdg: string; roundToSdg: number; active: boolean };
type Profit = { days: number; quotes: number; quotedSaleSdg: number; quotedMarginSdg: number; averageMarginPercent: number | null; bookingRequests: number };

const API = "/whatsapp-bot/admin";
const sdg = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${Math.round(Number(n)).toLocaleString("en-US")} ج.س`);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" }) : "—");
const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
const PAX: Record<string, string> = { ADULT: "بالغ", CHILD: "طفل", INFANT: "رضيع" };
const REVIEW: Record<string, string> = { ACTIVE: "فعّال", QUARANTINED: "معزول للمراجعة", APPROVED: "معتمد", REJECTED: "مرفوض" };
const SKIP: Record<string, string> = { STALE: "قديم", NO_RATE: "لا سعر صرف", UNAVAILABLE: "غير متاح", QUARANTINED: "معزول", REJECTED: "مرفوض", NO_AMOUNT: "بلا سعر" };
const input = "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm";
const card = "rounded-3xl border border-border bg-card p-5 shadow-sm sm:p-6";

export function WhatsAppBotManager() {
  const user = useAdminUser();
  const manager = user?.role === "SUPER_ADMIN" || user?.role === "ADMIN";
  const tabs = [
    { key: "inbox", label: "المحادثات" },
    { key: "knowledge", label: "معرفة نسيم" },
    { key: "learning", label: "مركز التعليم" },
    ...(manager ? [{ key: "pricing", label: "الأسعار والهوامش" }, { key: "rates", label: "أسعار الصرف" }, { key: "profit", label: "الأرباح" }, { key: "simulator", label: "المحاكي" }] : []),
    { key: "status", label: "الحالة" },
  ];
  const [tab, setTab] = React.useState("inbox");
  return (
    <section className="mx-auto max-w-7xl space-y-5 px-4 py-7 sm:px-6 lg:px-10">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="أقسام نسيم">
        {tabs.map((t) => <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={`rounded-xl px-4 py-2 text-sm font-black ${tab === t.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{t.label}</button>)}
      </div>
      {tab === "inbox" ? <>
        <details className="rounded-xl border p-3"><summary className="cursor-pointer font-bold">تسجيل تحصيل خارجي يدوياً</summary>
          <ManualIntake/>
        </details>
        <Inbox manager={manager} /></> : null}
      {tab === "knowledge" ? <KnowledgePanel /> : null}
      {tab === "learning" ? <LearningPanel manager={manager} /> : null}
      {tab === "pricing" && manager ? <Pricing /> : null}
      {tab === "rates" && manager ? <Rates /> : null}
      {tab === "profit" && manager ? <ProfitPanel /> : null}
      {tab === "simulator" && manager ? <Simulator /> : null}
      {tab === "status" ? <StatusPanel /> : null}
    </section>
  );
}

function Alert({ kind, text }: { kind: "error" | "ok"; text: string }) {
  return <div className={`rounded-2xl border p-3 text-sm font-bold ${kind === "error" ? "border-destructive/20 bg-destructive/5 text-destructive" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>{kind === "ok" ? <Check className="me-2 inline size-4" /> : null}{text}</div>;
}

type Photo = { image: string; mime: string; requests: { id: string; service: string | null; createdAt: string; travelers: { id: string; fullName: string }[] }[] };
type Readout = { surname: string; givenNames: string; documentNumber: string; expirationDate: string };
function ManualIntake(){
  const [saved,setSaved]=React.useState("");
  return <>{saved && <p role="status">حُفظ للمراجعة · {saved}</p>}<IntakeForm saved={setSaved}/></>;
}
function InboxPhoto({ path, linked }: { path: string; linked?: boolean }) {
  const [photo, setPhoto] = React.useState<Photo | null>(null);
  const [scan, setScan] = React.useState<Readout | null>(null);
  const [notice, setNotice] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [collected,setCollected]=React.useState("");
  const [done, setDone] = React.useState(false);
  const [choice, setChoice] = React.useState("");
  const [checked, setChecked] = React.useState(false);
  const options = photo?.requests.flatMap(r => r.travelers.map(t => ({ requestId: r.id, travelerId: t.id,
    label: [r.service, r.id, when(r.createdAt), t.fullName].join(" · ") }))) || [];
  const target = options.find(o => o.travelerId === choice);
  async function run(action: "open" | "scan" | "link") {
    setBusy(true);
    setNotice("");
    try {
      if (action === "open") setPhoto((await adminRequest<{ data: Photo }>(path)).data);
      if (action === "scan" && photo) {
        const form = new FormData();
        const bytes = Uint8Array.from(atob(photo.image), c => c.charCodeAt(0));
        form.append("image", new Blob([bytes], { type: photo.mime }), photo.mime === "image/png" ? "passport.png" : "passport.jpg");
        setScan((await adminRequest<{ data: Readout }>("/passport-ocr/scan", { method: "POST", body: form })).data);
        setChecked(false);
      }
      if (action === "link" && target && checked) {
        await adminRequest(path + "/passport", { method: "POST", body: JSON.stringify({ requestId: target.requestId, travelerId: target.travelerId, verified: true }) });
        setPhoto(null); setScan(null); setDone(true);
      }
    } catch (err) { setNotice(action === "scan" ? "تعذرت القراءة الآلية. راجع الصورة يدوياً أو اطلب صورة أوضح." : errorText(err, "تعذر إتمام العملية")); }
    finally { setBusy(false); }
  }
  if (collected) return <p role="status">أُرسل الإثبات للمراجعة المالية · {collected}</p>;
  if (done || linked) return <p>تم الربط بملف المسافر للمراجعة</p>;
  return <section className="space-y-2 rounded-xl border p-3" aria-busy={busy}>
    {!photo ? <button type="button" disabled={busy} onClick={() => void run("open")}>معاينة الصورة الواردة</button> : <>
      <button type="button" disabled={busy} onClick={() => { setPhoto(null); setScan(null); setChecked(false); setChoice(""); setNotice(""); }}>إخفاء الصورة</button>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img alt="الصورة الواردة للمطابقة" className="max-h-96 w-full object-contain" src={"data:" + photo.mime + ";base64," + photo.image} />
      <details className="rounded-xl border p-3">
        <summary className="cursor-pointer font-bold">تسجيل الصورة كإشعار تحصيل</summary>
        <IntakeForm imagePath={path} saved={setCollected}/>
      </details>
      <button type="button" className="font-bold underline" disabled={busy} onClick={() => void run("scan")}>قراءة بيانات الجواز</button>
      {scan && <p dir="ltr">{[scan.givenNames, scan.surname, scan.documentNumber, scan.expirationDate].filter(Boolean).join(" · ")}</p>}
      {options.length ? <>
        <select aria-label="الطلب والمسافر" className="w-full rounded border p-2" disabled={busy} value={choice} onChange={e => { setChoice(e.target.value); setChecked(false); }}>
          <option value="">اختر الطلب والمسافر بعد تأكيد العميل</option>
          {options.map(o => <option key={o.travelerId} value={o.travelerId}>{o.label}</option>)}
        </select>
        <label className="block"><input type="checkbox" checked={checked} disabled={busy || !target} onChange={e => setChecked(e.target.checked)} /> طابقت الجواز مع المسافر وتأكدت من الطلب</label>
        <button type="button" disabled={busy || !target || !checked} className="rounded bg-sky-800 p-2 text-white disabled:opacity-50" onClick={() => void run("link")}>إرفاق للمراجعة</button>
      </> : <p>لا يوجد مسافر متاح في طلب مفتوح لهذا الرقم. راجع الطلب والتكليف قبل الربط.</p>}
    </>}
    <p role="status">{busy ? "جارٍ التنفيذ…" : notice}</p>
  </section>;
}

type FlightSummary = {
  day: string; sentToday: number; pendingToday: number; pending: number;
  rows: { id: string; displayName: string | null; waId: string; assignedTo: string | null;
    origin: string; destination: string; departure: string; sentAt: string; totalSdg: number | null;
    drop: { totalSdg: number; observedAt: string } | null }[];
};

function FlightFollowups({ open }: { open: (id: string) => void }) {
  const [summary, setSummary] = React.useState<FlightSummary | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const result = await adminRequest<{ data: FlightSummary }>(API + "/flight-followups");
        if (!stopped) { setSummary(result.data); setFailed(false); }
      } catch {
        if (!stopped) setFailed(true);
      } finally {
        if (!stopped) timer = setTimeout(refresh, 60000);
      }
    }
    void refresh();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);
  if (failed) return <p role="status">تعذر تحديث عروض الطيران. ستُعاد المحاولة خلال دقيقة.</p>;
  if (!summary) return null;
  return (
    <section className="mb-4 space-y-2 rounded-xl bg-muted p-3 text-sm" aria-label="متابعة عروض الطيران">
      <h3 className="font-bold">عروض اليوم · {summary.day} بتوقيت السودان</h3>
      <p>أرسل نسيم {summary.sentToday} عرضاً · {summary.pendingToday} محادثة بلا رد على آخر عرض اليوم</p>
      <details>
        <summary className="cursor-pointer font-bold text-primary">بلا رد خلال ٧ أيام ({summary.pending})</summary>
        <p className="my-2 text-xs">عروض استرشادية وليست حجوزات مؤكدة. راجع التوفر قبل التواصل.</p>
        {summary.pending > summary.rows.length && <p>تظهر أحدث {summary.rows.length} محادثة</p>}
        <ul className="max-h-80 divide-y divide-border overflow-y-auto">
          {summary.rows.map(r => <li key={r.id}>
            <button type="button" className="grid w-full gap-1 py-3 text-start" onClick={() => open(r.id)}>
              <strong>{r.displayName || r.waId} · {r.assignedTo || "غير مسند"}</strong>
              <span dir="ltr">{r.origin} → {r.destination} · {r.departure}</span>
              <span>أُرسل {when(r.sentAt)} · {r.totalSdg === null ? "عرض جزئي" : sdg(r.totalSdg)}</span>
              {r.drop && <strong className="text-emerald-700">انخفض سعر البيع إلى {sdg(r.drop.totalSdg)} · رُصد {when(r.drop.observedAt)}</strong>}
              <span className="text-primary">فتح المحادثة للمتابعة</span>
            </button>
          </li>)}
        </ul>
      </details>
    </section>
  );
}

function Inbox({ manager }: { manager: boolean }) {
  const [filter, setFilter] = React.useState("attention");
  const [items, setItems] = React.useState<Conversation[]>([]);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<Detail | null>(null);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ kind: "error" | "ok"; text: string } | null>(null);

  const loadList = React.useCallback(async () => {
    try { setItems((await adminRequest<{ data: Conversation[] }>(`${API}/conversations?filter=${filter}`)).data); } catch (err) { setMessage({ kind: "error", text: errorText(err, "تعذر تحميل المحادثات") }); }
  }, [filter]);
  const loadDetail = React.useCallback(async (id: string) => {
    try { setDetail((await adminRequest<{ data: Detail }>(`${API}/conversations/${id}`)).data); } catch (err) { setMessage({ kind: "error", text: errorText(err, "تعذر تحميل المحادثة") }); }
  }, []);
  React.useEffect(() => { void loadList(); const t = setInterval(() => void loadList(), 15000); return () => clearInterval(t); }, [loadList]);
  React.useEffect(() => { if (!selected) return; void loadDetail(selected); const t = setInterval(() => void loadDetail(selected), 10000); return () => clearInterval(t); }, [selected, loadDetail]);

  async function act(path: string, body: object, ok: string) {
    if (!selected) return;
    setBusy(true); setMessage(null);
    try { await adminRequest(`${API}/conversations/${selected}/${path}`, { method: "POST", body: JSON.stringify(body) }); setMessage({ kind: "ok", text: ok }); if (path === "reply") setText(""); await Promise.all([loadDetail(selected), loadList()]); } catch (err) { setMessage({ kind: "error", text: errorText(err, "تعذر تنفيذ العملية") }); } finally { setBusy(false); }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
      <div className={card}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <select aria-label="تصفية المحادثات" value={filter} onChange={(e) => setFilter(e.target.value)} className={input}>
            <option value="attention">تحتاج موظف</option><option value="human">مع موظف</option><option value="bot">مع نسيم</option><option value="all">الكل</option>
          </select>
          <button type="button" aria-label="تحديث" onClick={() => void loadList()} className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border"><RefreshCw className="size-4" /></button>
        </div>
        <div role="status" className="space-y-2 text-sm font-bold">
          {items.some(c => c.alert?.escalated) && (
            <p className="flex items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-destructive">
              <span className="rounded-lg bg-destructive px-2.5 py-1 text-lg tabular-nums text-destructive-foreground">{items.filter(c => c.alert?.escalated).length}</span>
              <span>متابعة المدير<span className="block text-xs font-medium">بانتظار رد الموظف منذ ١٠ دقائق أو أكثر</span></span>
            </p>
          )}
          {items.some(c => c.alert?.mine) && <p className="flex items-center justify-between rounded-xl bg-muted px-3 py-2">عاجل ومسند إليك <span className="tabular-nums">{items.filter(c => c.alert?.mine).length}</span></p>}
        </div>
        <FlightFollowups open={setSelected} />
        <ul className="max-h-[70vh] space-y-2 overflow-y-auto">
          {items.length === 0 ? <li className="p-6 text-center text-sm text-muted-foreground">لا توجد محادثات.</li> : null}
          {items.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => setSelected(c.id)} className={`w-full rounded-2xl border p-3 text-start ${selected === c.id ? "border-primary bg-primary/5" : "border-border"}`}>
                <div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-black">{c.displayName || c.waId}</span>{c.mode === "HUMAN" ? <UserRound className="size-4 text-amber-600" aria-label="مع موظف" /> : <Bot className="size-4 text-emerald-600" aria-label="مع نسيم" />}</div>
                <p className="mt-1 truncate text-xs text-muted-foreground">{c.lastMessage?.body || c.lastMessage?.transcript || (c.lastMessage?.kind === "IMAGE" ? "صورة واردة" : c.lastMessage?.kind === "AUDIO" ? "🎙️ رسالة صوتية" : "")}</p>
                {c.alert && <span className="mt-2 flex flex-wrap items-center gap-1.5 text-xs font-bold">
                  <span className={c.alert.level === 2 ? "rounded-full bg-destructive/10 px-2 py-1 text-destructive" : "rounded-full bg-amber-100 px-2 py-1 text-amber-900"}>
                    {c.alert.level === 2 ? "عاجل جداً" : "عاجل"}
                  </span>
                  <span className="tabular-nums">{c.alert.minutes < 1 ? "الآن" : `انتظار ${c.alert.minutes} د`}</span>
                  {c.alert.mine && <span className="rounded-full bg-muted px-2 py-1">مسند إليك</span>}
                  {c.alert.escalated && <span className="text-destructive">متابعة المدير</span>}
                </span>}
                {c.needsAttention ? <p className="mt-1 text-xs font-bold text-destructive">{c.handoffReasonLabel || "تحتاج متابعة"}</p> : null}
                {c.trip ? <p className="mt-1 truncate text-xs text-muted-foreground">{c.trip}</p> : null}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className={card}>
        {message ? <Alert kind={message.kind} text={message.text} /> : null}
        {!detail || detail.id !== selected ? <p className="p-10 text-center text-muted-foreground"><MessageCircle className="mx-auto mb-2 size-8" />اختر محادثة.</p> : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="text-lg font-black">{detail.displayName || detail.waId}</h2><p className="text-xs text-muted-foreground" dir="ltr">+{detail.waId}</p>{detail.handoffReasonLabel ? <p className="text-xs font-bold text-amber-700">{detail.handoffReasonLabel}{detail.assignedTo ? ` — ${detail.assignedTo}` : ""}</p> : null}{detail.trip ? <p className="text-xs font-bold text-foreground">الطلب: {detail.trip}</p> : null}</div>
              {(detail.mode === "BOT" || !detail.assignedTo)
                ? <button type="button" disabled={busy} onClick={() => void act("mode", { mode: "HUMAN" }, "استلمت المحادثة؛ نسيم متوقف عنها")} className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-black text-white">استلام المحادثة (إيقاف نسيم)</button>
                : <button type="button" disabled={busy} onClick={() => void act("mode", { mode: "BOT" }, "أُعيدت المحادثة إلى نسيم")} className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-black text-white">إعادة المحادثة إلى نسيم</button>}
            </div>
            <ol className="max-h-[55vh] space-y-2 overflow-y-auto rounded-2xl bg-muted/40 p-3">
              {detail.messages.map((m) => (
                <li key={m.id} className={`max-w-[85%] rounded-2xl p-3 text-sm ${m.author === "CUSTOMER" ? "bg-background" : m.author === "BOT" ? "ms-auto bg-emerald-50" : "ms-auto bg-sky-50"}`}>
                  <p className="mb-1 text-[11px] font-bold text-muted-foreground">{m.author === "CUSTOMER" ? "العميل" : m.author === "BOT" ? "نسيم" : m.staffName || "موظف"} · {when(m.createdAt)} · {m.status}{m.deliveryStatus ? ` (${({ sent: "أُرسلت", delivered: "وصلت", read: "قُرئت", failed: "فشل التسليم" } as Record<string, string>)[m.deliveryStatus] || m.deliveryStatus})` : ""}{m.simulated ? " · محاكاة" : ""}{m.error ? ` · ${m.error}` : ""}</p>
                  <p className="whitespace-pre-wrap leading-6">{m.body || (m.kind === "AUDIO" ? "🎙️ رسالة صوتية" : "")}</p>
                  {m.kind === "IMAGE" && m.intake && <p>أُرسل الإثبات للمراجعة المالية</p>}
                  {m.kind === "IMAGE" && !m.intake && <InboxPhoto key={m.id} path={`${API}/conversations/${detail.id}/images/${m.id}`} linked={m.linked} />}
                  {m.transcript ? <p className="mt-1 text-xs text-muted-foreground">النص المفرّغ: {m.transcript}</p> : null}
                  {manager && m.quote?.internal ? <p className="mt-2 rounded-lg bg-background/70 p-2 text-[11px] text-muted-foreground">داخلي: الحساب {m.quote.internal.account} · التكلفة {m.quote.internal.costAmount} {m.quote.internal.currency} (= {sdg(m.quote.internal.costSdg)}) · الهامش {m.quote.internal.marginPercent}% = {sdg(m.quote.internal.marginSdg)}</p> : null}
                  {m.quote?.reason ? <p className="mt-1 text-[11px] text-destructive">لا سعر: {m.quote.reason}</p> : null}
                  {m.author === "BOT" && m.body ? <ReplyFeedback messageId={m.id} /> : null}
                </li>
              ))}
            </ol>
            <form onSubmit={(e) => { e.preventDefault(); void act("reply", { text }, "أُرسلت الرسالة"); }} className="space-y-2">
              {!detail.windowOpen ? <Alert kind="error" text="مرّت 24 ساعة على آخر رسالة من العميل: واتساب لا يسمح برسالة حرة الآن." /> : null}
              <textarea aria-label="رد الموظف" value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={4000} className="w-full rounded-xl border border-border bg-background p-3 text-sm" placeholder="اكتب ردك للعميل… (إرسال رد يوقف نسيم في هذه المحادثة)" />
              <button type="submit" disabled={busy || !text.trim()} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-black text-primary-foreground">{busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}إرسال</button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}

function Pricing() {
  const [fares, setFares] = React.useState<Fare[]>([]);
  const [rules, setRules] = React.useState<Rule[]>([]);
  const [form, setForm] = React.useState({ kind: "PERCENT", airlineCode: "", origin: "", destination: "", passengerType: "", marginPercent: "10", minMarginSdg: "0", roundToSdg: "1000" });
  const [message, setMessage] = React.useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const load = React.useCallback(async () => {
    try {
      const [f, r] = await Promise.all([adminRequest<{ data: Fare[] }>(`${API}/fares`), adminRequest<{ data: Rule[] }>(`${API}/margins`)]);
      setFares(f.data); setRules(r.data);
    } catch (err) { setMessage({ kind: "error", text: errorText(err, "تعذر التحميل") }); }
  }, []);
  React.useEffect(() => { void load(); }, [load]);
  async function addRule(e: React.FormEvent) {
    e.preventDefault(); setMessage(null);
    try {
      await adminRequest(`${API}/margins`, { method: "POST", body: JSON.stringify({ airlineCode: form.airlineCode || null, origin: form.origin || null, destination: form.destination || null, passengerType: form.passengerType || null, marginPercent: form.kind === "FIXED" ? 0 : Number(form.marginPercent), minMarginSdg: Number(form.minMarginSdg), roundToSdg: Number(form.roundToSdg) }) });
      setMessage({ kind: "ok", text: "حُفظت قاعدة الهامش" }); await load();
    } catch (err) { setMessage({ kind: "error", text: errorText(err, "تعذر الحفظ") }); }
  }
  async function review(fare: Fare, status: "APPROVED" | "REJECTED") {
    try { await adminRequest(`${API}/fares/${fare.id}/review`, { method: "POST", body: JSON.stringify({ status }) }); setMessage({ kind: "ok", text: status === "APPROVED" ? "اعتُمد السعر" : "رُفض السعر (محفوظ ولن يُعرض)" }); await load(); } catch (err) { setMessage({ kind: "error", text: errorText(err, "تعذر التحديث") }); }
  }
  async function toggle(rule: Rule) {
    try { await adminRequest(`${API}/margins/${rule.id}`, { method: "PATCH", body: JSON.stringify({ active: !rule.active }) }); await load(); } catch (err) { setMessage({ kind: "error", text: errorText(err, "تعذر التحديث") }); }
  }
  return (
    <div className="space-y-4">
      {message ? <Alert kind={message.kind} text={message.text} /> : null}
      <form onSubmit={addRule} className={card}>
        <h2 className="text-lg font-black">هوامش الربح</h2>
        <p className="mt-1 text-sm text-muted-foreground">تُطبّق القاعدة الأكثر تحديدًا (مسار ثم شركة ثم فئة المسافر ثم عامة). بدون قاعدة فعّالة لا يعطي نسيم سعرًا ويحوّل العميل لموظف. الهامش الثابت مبلغ يُضاف لكل مسافر؛ النسبة تُحسب من سعر الشراء مع حد أدنى اختياري. لا تفعّل هامشًا قبل اعتماد الإدارة.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-8">
          <label className="text-xs font-bold">نوع الهامش<select className={input} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="PERCENT">نسبة %</option><option value="FIXED">مبلغ ثابت</option></select></label>
          <label className="text-xs font-bold">فئة المسافر<select className={input} value={form.passengerType} onChange={(e) => setForm({ ...form, passengerType: e.target.value })}><option value="">الكل</option><option value="ADULT">بالغ</option><option value="CHILD">طفل</option><option value="INFANT">رضيع</option></select></label>
          <label className="text-xs font-bold">الشركة (3T/J4)<input className={input} value={form.airlineCode} onChange={(e) => setForm({ ...form, airlineCode: e.target.value.toUpperCase() })} placeholder="الكل" /></label>
          <label className="text-xs font-bold">من (IATA)<input className={input} value={form.origin} onChange={(e) => setForm({ ...form, origin: e.target.value.toUpperCase() })} placeholder="الكل" /></label>
          <label className="text-xs font-bold">إلى (IATA)<input className={input} value={form.destination} onChange={(e) => setForm({ ...form, destination: e.target.value.toUpperCase() })} placeholder="الكل" /></label>
          {form.kind === "PERCENT" ? <label className="text-xs font-bold">الهامش %<input className={input} type="number" min="0" step="0.1" value={form.marginPercent} onChange={(e) => setForm({ ...form, marginPercent: e.target.value })} /></label> : null}
          <label className="text-xs font-bold">{form.kind === "FIXED" ? "الهامش الثابت (ج.س للمسافر)" : "أدنى هامش (ج.س)"}<input className={input} type="number" min="0" value={form.minMarginSdg} onChange={(e) => setForm({ ...form, minMarginSdg: e.target.value })} /></label>
          <label className="text-xs font-bold">التقريب لأعلى (ج.س)<input className={input} type="number" min="1" value={form.roundToSdg} onChange={(e) => setForm({ ...form, roundToSdg: e.target.value })} /></label>
        </div>
        <button type="submit" className="mt-4 rounded-xl bg-primary px-4 py-2 text-sm font-black text-primary-foreground">إضافة قاعدة</button>
        <ul className="mt-4 space-y-2">{rules.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm"><span>{r.airlineCode || "كل الشركات"} · {r.origin || "أي مدينة"} ← {r.destination || "أي مدينة"} · {r.passengerType ? PAX[r.passengerType] : "كل الفئات"} · {Number(r.marginPercent) === 0 ? `ثابت ${sdg(Number(r.minMarginSdg))}` : `${r.marginPercent}% · أدنى ${sdg(Number(r.minMarginSdg))}`} · تقريب {r.roundToSdg}</span><button type="button" onClick={() => void toggle(r)} className={`rounded-lg px-3 py-1 text-xs font-black ${r.active ? "bg-emerald-600 text-white" : "bg-muted"}`}>{r.active ? "فعّالة" : "متوقفة"}</button></li>)}</ul>
      </form>
      <ComparePanel />
      <div className={card}>
        <h2 className="text-lg font-black">أسعار الشراء المرصودة (داخلي)</h2>
        <p className="mt-1 text-sm text-muted-foreground">تصل من برنامجي رصد تاركو وبدر عبر /api/whatsapp-bot/fares/ingest. لا يراها العميل. السعر البعيد عن بقية الحسابات لنفس الرحلة يُعزل للمراجعة ولا يُحذف.</p>
        <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="p-2 text-start">المصدر/الحساب</th><th className="p-2 text-start">الرحلة</th><th className="p-2 text-start">التاريخ</th><th className="p-2 text-start">الإجمالي</th><th className="p-2 text-start">الصافي</th><th className="p-2 text-start">المقاعد</th><th className="p-2 text-start">رُصد</th><th className="p-2 text-start">المراجعة</th></tr></thead>
          <tbody>{fares.length === 0 ? <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">لا توجد أسعار مرصودة بعد.</td></tr> : null}{fares.map((f) => <tr key={f.id} className={`border-b ${f.available ? "" : "opacity-50"}`}><td className="p-2">{f.source} / {f.account}</td><td className="p-2" dir="ltr">{f.airlineCode} {f.flightNumber || ""} {f.origin}→{f.destination} {f.cabin || ""} {f.passengerType !== "ADULT" ? PAX[f.passengerType] : ""}</td><td className="p-2">{f.departDate.slice(0, 10)}</td><td className="p-2">{f.totalAmount} {f.currency}</td><td className="p-2">{f.netAmount ?? "—"}</td><td className="p-2">{f.seatsAvailable ?? "—"}</td><td className="p-2">{when(f.observedAt)}</td><td className="p-2"><span className={f.reviewStatus === "QUARANTINED" ? "font-black text-amber-700" : f.reviewStatus === "REJECTED" ? "text-red-700" : ""} title={f.reviewReason || undefined}>{REVIEW[f.reviewStatus] || f.reviewStatus}</span>{f.reviewStatus === "QUARANTINED" ? <span className="ms-2 inline-flex gap-1"><button type="button" onClick={() => void review(f, "APPROVED")} className="rounded-lg bg-emerald-600 px-2 py-0.5 text-xs font-black text-white">اعتماد</button><button type="button" onClick={() => void review(f, "REJECTED")} className="rounded-lg bg-red-600 px-2 py-0.5 text-xs font-black text-white">رفض</button></span> : null}</td></tr>)}</tbody></table></div>
      </div>
    </div>
  );
}

// Same flight, every purchase account side by side in SDG; cheapest usable first.
function ComparePanel() {
  const [q, setQ] = React.useState({ origin: "", destination: "", date: "" });
  const [flights, setFlights] = React.useState<CompareFlight[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  async function search(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    const params = new URLSearchParams({ origin: q.origin, destination: q.destination, ...(q.date ? { date: q.date } : {}) });
    try { setFlights((await adminRequest<{ data: { flights: CompareFlight[] } }>(`${API}/fares/compare?${params}`)).data.flights); } catch (err) { setError(errorText(err, "تعذر البحث")); }
  }
  return (
    <form onSubmit={search} className={card}>
      <h2 className="text-lg font-black">مقارنة الحسابات لنفس الرحلة</h2>
      <p className="mt-1 text-sm text-muted-foreground">نفس الشركة والمسار والتاريخ ورقم الرحلة والدرجة وفئة المسافر. التكلفة بالجنيه السوداني بأسعار صرف اليوم (الصافي أولًا). داخلي فقط.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <label className="text-xs font-bold">من (IATA)<input className={input} required value={q.origin} onChange={(e) => setQ({ ...q, origin: e.target.value.toUpperCase() })} /></label>
        <label className="text-xs font-bold">إلى (IATA)<input className={input} required value={q.destination} onChange={(e) => setQ({ ...q, destination: e.target.value.toUpperCase() })} /></label>
        <label className="text-xs font-bold">التاريخ (اختياري)<input className={input} type="date" value={q.date} onChange={(e) => setQ({ ...q, date: e.target.value })} /></label>
        <button type="submit" className="self-end rounded-xl bg-primary px-4 py-2 text-sm font-black text-primary-foreground">قارن</button>
      </div>
      {error ? <div className="mt-3"><Alert kind="error" text={error} /></div> : null}
      {flights && flights.length === 0 ? <p className="mt-4 text-sm text-muted-foreground">لا توجد أسعار لهذا المسار.</p> : null}
      <div className="mt-4 space-y-3">{(flights || []).map((fl) => (
        <div key={fl.key} className="rounded-2xl border border-border p-3">
          <div className="text-sm font-black" dir="ltr">{fl.airlineCode} {fl.flightNumber || ""} {fl.origin}→{fl.destination} · {fl.departDate} {fl.cabin || ""} · {PAX[fl.passengerType] || fl.passengerType}</div>
          <ul className="mt-2 space-y-1 text-sm">{fl.accounts.map((a) => (
            <li key={a.fareId} className={`flex flex-wrap justify-between gap-2 rounded-lg px-2 py-1 ${a.fareId === fl.cheapestFareId ? "bg-emerald-50 font-black text-emerald-800" : a.usable ? "" : "text-muted-foreground line-through"}`}>
              <span>{a.source} / {a.account} · {a.netAmount ?? a.totalAmount} {a.currency}{a.seatsAvailable !== null ? ` · ${a.seatsAvailable} مقعد` : ""}</span>
              <span>{a.usable ? sdg(a.costSdg) : SKIP[a.reason || ""] || a.reason}{a.fareId === fl.cheapestFareId ? " ← أرخص حساب للشراء" : ""}</span>
            </li>))}</ul>
        </div>))}</div>
    </form>
  );
}

const RATE_CODES = [["USD", "الدولار الأمريكي"], ["SAR", "الريال السعودي"], ["EGP", "الجنيه المصري"], ["OMR", "الريال العماني"], ["AED", "الدرهم الإماراتي"], ["QAR", "الريال القطري"]] as const;

function Rates() {
  const [rates, setRates] = React.useState<Record<string, string>>({});
  const [message, setMessage] = React.useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const load = React.useCallback(async () => {
    const data = (await adminRequest<{ data: Record<string, number | null> }>("/flights/admin/rates")).data;
    setRates(Object.fromEntries(RATE_CODES.map(([code]) => [code, data[code] ? String(data[code]) : ""])));
  }, []);
  React.useEffect(() => { void load().catch((err) => setMessage({ kind: "error", text: errorText(err, "تعذر التحميل") })); }, [load]);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setMessage(null);
    // Empty = deactivate (null), never zero.
    const body = Object.fromEntries(RATE_CODES.map(([code]) => [code, rates[code]?.trim() ? Number(rates[code]) : null]));
    try { await adminRequest("/flights/admin/rates", { method: "PATCH", body: JSON.stringify(body) }); setMessage({ kind: "ok", text: "حُفظت أسعار الصرف (تُسجَّل في سجل النشاط)" }); await load(); } catch (err) { setMessage({ kind: "error", text: errorText(err, "تعذر الحفظ") }); }
  }
  return (
    <form onSubmit={save} className={card}>
      <h2 className="text-lg font-black">أسعار الصرف اليوم (جنيه سوداني لكل وحدة)</h2>
      <p className="mt-1 text-sm text-muted-foreground">نفس أسعار لوحة الأسعار. عملة بلا سعر لا تُستخدم في المقارنة أبدًا (لا يُخمَّن سعر).</p>
      {message ? <div className="mt-3"><Alert kind={message.kind} text={message.text} /></div> : null}
      <div className="mt-4 grid gap-3 sm:grid-cols-3">{RATE_CODES.map(([code, label]) => <label key={code} className="text-xs font-bold">{label} ({code})<input className={input} type="number" min="0" step="0.0001" value={rates[code] ?? ""} onChange={(e) => setRates({ ...rates, [code]: e.target.value })} placeholder="غير مفعّلة" /></label>)}</div>
      <button type="submit" className="mt-4 rounded-xl bg-primary px-4 py-2 text-sm font-black text-primary-foreground">حفظ</button>
    </form>
  );
}

function ProfitPanel() {
  const [days, setDays] = React.useState(30);
  const [data, setData] = React.useState<Profit | null>(null);
  React.useEffect(() => { void adminRequest<{ data: Profit }>(`${API}/profit-summary?days=${days}`).then((r) => setData(r.data)).catch(() => setData(null)); }, [days]);
  return (
    <div className={card}>
      <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-black">الأرباح المقدّرة في عروض نسيم</h2><select aria-label="الفترة" className={`${input} w-32`} value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>7 أيام</option><option value={30}>30 يومًا</option><option value={90}>90 يومًا</option></select></div>
      <p className="mt-1 text-sm text-muted-foreground">تقدير من الأسعار المعروضة على العملاء، وليس من حجوزات مؤكدة.</p>
      {data ? <dl className="mt-4 grid gap-3 sm:grid-cols-5">{[["عروض أسعار", data.quotes], ["قيمة العروض", sdg(data.quotedSaleSdg)], ["الهامش المقدّر", sdg(data.quotedMarginSdg)], ["متوسط الهامش", data.averageMarginPercent === null ? "—" : `${data.averageMarginPercent}%`], ["طلبات حجز", data.bookingRequests]].map(([k, v]) => <div key={String(k)} className="rounded-2xl bg-muted/50 p-4"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="mt-1 text-lg font-black">{v}</dd></div>)}</dl> : null}
    </div>
  );
}

function Simulator() {
  const [phone, setPhone] = React.useState("0912345678");
  const [text, setText] = React.useState("");
  const [log, setLog] = React.useState<{ who: string; text: string }[]>([]);
  const [busy, setBusy] = React.useState(false);
  async function send(e: React.FormEvent) {
    e.preventDefault(); if (!text.trim()) return;
    setBusy(true); const said = text; setText("");
    setLog((l) => [...l, { who: "أنت", text: said }]);
    try {
      const r = await adminRequest<{ data: { reply: { body: string; parser: string | null } | null; inboundStatus: string } }>(`${API}/simulate`, { method: "POST", body: JSON.stringify({ phone, text: said }) });
      setLog((l) => [...l, { who: r.data.reply ? `نسيم (${r.data.reply.parser || "-"})` : "نسيم", text: r.data.reply?.body || `(لا رد — ${r.data.inboundStatus})` }]);
    } catch (err) { setLog((l) => [...l, { who: "خطأ", text: errorText(err, "تعذر الإرسال") }]); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={send} className={card}>
      <h2 className="text-lg font-black">محاكي المحادثة</h2>
      <p className="mt-1 text-sm text-muted-foreground">يجرّب ردود نسيم بالأسعار الحقيقية المخزنة دون إرسال أي رسالة واتساب. غير متاح على الإنتاج.</p>
      <label className="mt-3 block text-xs font-bold">رقم تجريبي<input className={`${input} max-w-xs`} dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
      <ol className="mt-3 max-h-[50vh] space-y-2 overflow-y-auto rounded-2xl bg-muted/40 p-3">{log.map((m, i) => <li key={i} className="whitespace-pre-wrap rounded-xl bg-background p-3 text-sm"><b className="text-xs text-muted-foreground">{m.who}</b><br />{m.text}</li>)}</ol>
      <div className="mt-3 flex gap-2"><input aria-label="رسالة تجريبية" className={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="مثلاً: عايز تذكرة من كسلا لجدة يوم 15/12 بكم؟" /><button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 text-sm font-black text-primary-foreground">{busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}إرسال</button></div>
    </form>
  );
}

const STATUS_LABELS: Record<string, string> = { enabled: "الرد الآلي مفعّل على الخادم", testMode: "وضع الاختبار (أرقام محددة فقط)", allowListCount: "أرقام الاختبار", sendingConfigured: "الإرسال عبر واتساب مُعدّ", webhookVerifyConfigured: "رمز التحقق للـ webhook", signatureCheckConfigured: "التحقق من توقيع Meta", languageModel: "نموذج فهم اللهجة", voiceTranscription: "تفريغ الرسائل الصوتية", fareIngestConfigured: "استقبال أسعار برامج الرصد", fareMaxAgeHours: "أقصى عمر للسعر (ساعات)", handoffIdleMinutes: "عودة نسيم بعد خمول الموظف (دقائق)" };

function StatusPanel() {
  const [data, setData] = React.useState<Status | null>(null);
  React.useEffect(() => { void adminRequest<{ data: Status }>(`${API}/status`).then((r) => setData(r.data)).catch(() => setData(null)); }, []);
  if (!data) return <div className={card}>جاري التحميل…</div>;
  const show = (v: unknown) => (v === true ? "✅ نعم" : v === false ? "❌ لا" : v === null ? "—" : String(v));
  return (
    <div className={card}>
      <h2 className="text-lg font-black">حالة نسيم</h2>
      <dl className="mt-4 grid gap-2 sm:grid-cols-2">{Object.entries(data.bot).map(([k, v]) => <div key={k} className="flex justify-between gap-3 rounded-xl bg-muted/40 p-3 text-sm"><dt>{STATUS_LABELS[k] || k}</dt><dd className="font-bold">{show(v)}</dd></div>)}</dl>
      <p className="mt-4 text-sm">محادثات تحتاج موظف: <b>{data.conversationsNeedingAttention}</b> · مع موظف: <b>{data.conversationsWithStaff}</b> · أسعار مرصودة: <b>{data.fares.count}</b> (آخر رصد {when(data.fares.lastObservedAt)})</p>
      <p className="mt-2 text-xs text-muted-foreground">لإيقاف الرد الآلي فورًا: صفحة «الخصائص» ← WHATSAPP_BOT.</p>
    </div>
  );
}
