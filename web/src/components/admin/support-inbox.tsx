"use client";
/* eslint-disable react-hooks/set-state-in-effect -- the inbox is read from the server and refreshed. */

// Customer conversations from the app and the website (backend support-chat).
// The server returns only what this employee may read; managers also set the
// assistant, the retention period and see everyone's ratings.
import * as React from "react";
import Link from "next/link";
import { ArrowRightLeft, BookmarkPlus, Bot, CheckCheck, FileText, Loader2, Paperclip, Send, Star } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { API_URL } from "@/lib/api-url";
import { useAdminUser } from "@/components/admin/admin-shell";
import { Notice, btn, cx } from "@/components/admin/operations/ops-ui";

type Row = { id: string; status: string; mode: "BOT" | "HUMAN"; customerName: string | null; phone: string | null; requestId: string | null; requestName: string | null; departmentKey: string; department: string; assignedUserId: string | null; assignedTo: string | null; reason: string | null; needsAttention: boolean; customerReadAt: string | null; lastMessageAt: string; rating: number | null; ratingComment: string | null; unread: number };
type Message = { id: string; author: "CUSTOMER" | "STAFF" | "BOT" | "SYSTEM"; kind: "TEXT" | "VOICE" | "FILE" | "NOTE"; body: string | null; transcript: string | null; createdAt: string; staffName?: string | null; proposed?: boolean; file?: { name: string | null; mimeType: string } };
type Thread = Row & { canAnswer: boolean; messages: Message[] };
type List = { conversations: Row[]; total: number; counts: Record<string, number> };
type Targets = { departments: { key: string; name: string }[]; users: { id: string; fullName: string }[] };
type Settings = { enabled: boolean; assistant: boolean; retentionDays: number | null; ratingAlertAt: number };
type Ratings = { summary: { userId: string | null; name: string; count: number; average: number }[]; latest: { conversationId: string; rating: number; comment: string | null; at: string; name: string }[] };

const VIEWS = [["attention", "تحتاج ردًا"], ["mine", "محادثاتي"], ["waiting", "بلا موظف"], ["open", "المفتوحة"], ["assistant", "مع المساعد"], ["closed", "المغلقة"]] as const;
const API = "/support-chat";
const time = (value: string) => new Date(value).toLocaleString("ar-EG-u-nu-latn", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const field = "h-10 rounded-[10px] border border-[var(--nh-line-strong)] bg-background px-3 text-sm outline-none focus:border-primary";
const errorText = (err: unknown) => (err instanceof Error ? err.message : "تعذر إتمام العملية");

export function SupportInbox() {
  const user = useAdminUser();
  const [view, setView] = React.useState<string>("attention");
  const [search, setSearch] = React.useState("");
  const [list, setList] = React.useState<List | null>(null);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");
  const manager = user?.role === "ADMIN" || user?.role === "SUPER_ADMIN";
  const load = React.useCallback(async () => {
    try {
      const query = new URLSearchParams({ view, ...(search.trim() ? { search: search.trim() } : {}) });
      setList((await adminRequest<{ data: List }>(`${API}/conversations?${query}`)).data);
      setError("");
    } catch (err) { setError(errorText(err)); }
  }, [view, search]);
  React.useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [load]);
  return (
    <div className="mx-auto grid max-w-7xl gap-5 px-4 py-6 sm:px-6 lg:px-10" data-testid="support-inbox">
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="flex flex-wrap gap-2">{VIEWS.map(([key, label]) => <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)} className={cx(btn.base, view === key ? btn.primary : btn.secondary, btn.sm)}>{label}{list ? ` (${list.counts[key]})` : ""}</button>)}
        <input className={cx(field, "ms-auto w-full sm:w-64")} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="اسم العميل أو هاتفه أو رقم الطلب" aria-label="بحث في المحادثات" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <ul className="max-h-[70vh] divide-y divide-border overflow-y-auto rounded-[14px] border border-border bg-card">
          {!list ? <li className="p-4 text-sm text-muted-foreground"><Loader2 className="inline size-4 animate-spin" /> جارٍ التحميل…</li> : !list.conversations.length ? <li className="p-4 text-sm text-muted-foreground">لا محادثات هنا.</li> : null}
          {list?.conversations.map((c) => (
            <li key={c.id}><button type="button" data-testid={`conversation-${c.id}`} onClick={() => setOpenId(c.id)} className={cx("grid w-full gap-1 p-3 text-start text-sm transition hover:bg-[var(--nh-primary-soft)]", openId === c.id && "bg-[var(--nh-primary-soft)]")}>
              <span className="flex items-center justify-between gap-2"><b>{c.customerName || "عميل"}</b>{c.unread ? <span className="rounded-full bg-[var(--nh-danger)] px-2 text-xs font-bold text-white">{c.unread}</span> : null}</span>
              <span className="text-xs text-muted-foreground">{c.requestName || "عامة"} · {c.department}</span>
              <span className="text-xs text-muted-foreground">{c.mode === "BOT" ? "المساعد الآلي" : c.assignedTo || "بلا موظف"} · {time(c.lastMessageAt)}</span>
              {c.reason && c.needsAttention ? <span className="text-xs font-bold text-[var(--nh-warning-ink)]">{c.reason}</span> : null}
            </button></li>
          ))}
        </ul>
        {openId ? <ThreadPanel key={openId} id={openId} onChanged={load} onGone={() => { setOpenId(null); void load(); }} /> : <p className="rounded-[14px] border border-dashed border-border p-8 text-center text-sm text-muted-foreground">اختر محادثة.</p>}
      </div>
      <RatingsCard />
      {manager ? <SettingsCard /> : null}
    </div>
  );
}

/** The conversations about one request, inside its case. */
export function RequestConversations({ requestId }: { requestId: string }) {
  const [rows, setRows] = React.useState<Row[] | null>(null);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");
  const load = React.useCallback(async () => {
    try {
      const lists = await Promise.all(["open", "closed"].map((view) => adminRequest<{ data: List }>(`${API}/conversations?${new URLSearchParams({ view, search: requestId })}`)));
      const mine = [...new Map(lists.flatMap((list) => list.data.conversations).filter((row) => row.requestId === requestId).map((row) => [row.id, row])).values()];
      setRows(mine);
      setOpenId((current) => current ?? mine[0]?.id ?? null);
      setError("");
    } catch (err) { setError(errorText(err)); }
  }, [requestId]);
  React.useEffect(() => { void load(); }, [load]);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!rows) return <p className="text-sm text-muted-foreground"><Loader2 className="inline size-4 animate-spin" /> جارٍ التحميل…</p>;
  if (!rows.length) return <p className="rounded-[14px] border border-dashed border-border p-6 text-center text-sm text-muted-foreground" data-testid="case-no-conversation">لم يبدأ العميل محادثة عن هذا الطلب، أو أن محادثته لدى قسم آخر.</p>;
  return (
    <div className="grid gap-3" data-testid="case-conversations">
      <p className="text-sm text-muted-foreground">ما تكتبه هنا يصل إلى العميل، ما لم تختر «ملاحظة داخلية».</p>
      {rows.length > 1 ? <div className="flex flex-wrap gap-2">{rows.map((row) => <button key={row.id} type="button" aria-pressed={openId === row.id} onClick={() => setOpenId(row.id)} className={cx(btn.base, openId === row.id ? btn.primary : btn.secondary, btn.sm)}>{time(row.lastMessageAt)}{row.status === "OPEN" ? "" : " · مغلقة"}</button>)}</div> : null}
      {openId ? <ThreadPanel key={openId} id={openId} onChanged={load} onGone={() => { setOpenId(null); void load(); }} /> : null}
    </div>
  );
}

function ThreadPanel({ id, onChanged, onGone }: { id: string; onChanged: () => Promise<void>; onGone: () => void }) {
  const [thread, setThread] = React.useState<Thread | null>(null);
  const [text, setText] = React.useState("");
  const [internal, setInternal] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [panel, setPanel] = React.useState<"transfer" | null>(null);
  const [proposal, setProposal] = React.useState<{ id: string; question: string; answer: string } | null>(null);
  const [notice, setNotice] = React.useState("");
  const key = React.useRef<{ text: string; key: string } | null>(null);
  const listRef = React.useRef<HTMLOListElement>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  const url = `${API}/conversations/${encodeURIComponent(id)}`;
  const load = React.useCallback(async () => {
    try { setThread((await adminRequest<{ data: Thread }>(url)).data); } catch (err) { setError(errorText(err)); }
  }, [url]);
  React.useEffect(() => {
    void load().then(onChanged);
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 6000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the list refresh is only for the first opening
  }, [load]);
  const count = thread?.messages.length;
  React.useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [count]);

  async function act(work: () => Promise<{ data: Thread | null }>, done?: () => void) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data } = await work();
      done?.();
      if (!data) return onGone();
      setThread(data);
      await onChanged();
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }
  const post = (path: string, body: object = {}) => adminRequest<{ data: Thread | null }>(`${url}/${path}`, { method: "POST", body: JSON.stringify(body) });
  const send = (file: File | null = null) => {
    if (!file && !text.trim()) return;
    if (file || key.current?.text !== text) key.current = { text: file ? "" : text, key: crypto.randomUUID() };
    // What is typed while this one is on its way stays in the box.
    const form = new FormData();
    if (!file) form.set("body", text.trim()); else form.set("file", file);
    form.set("clientKey", key.current!.key);
    if (internal && !file) form.set("internal", "true");
    void act(() => adminRequest<{ data: Thread }>(`${url}/messages`, { method: "POST", body: form }), () => { if (!file) { setText((now) => (now === text ? "" : now)); setInternal(false); } });
  };
  async function propose() {
    if (!proposal) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await adminRequest<{ data: { conflict: { answer: string } | null } }>(`${url}/messages/${proposal.id}/knowledge`, { method: "POST", body: JSON.stringify({ question: proposal.question, answer: proposal.answer }) });
      setNotice(data.conflict ? `أُرسل للإدارة: الإجابة تخالف إجابة موجودة («${data.conflict.answer.slice(0, 80)}»).` : "أُرسل الاقتراح للإدارة. لا يستخدمه المساعد قبل اعتماده.");
      setProposal(null);
      await load();
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }
  if (!thread) return error ? <Notice tone="error">{error}</Notice> : <p className="p-4 text-sm text-muted-foreground"><Loader2 className="inline size-4 animate-spin" /> جارٍ التحميل…</p>;
  const open = thread.status === "OPEN";
  return (
    <section className="min-w-0 rounded-[14px] border border-border bg-card" data-testid="support-conversation">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="text-sm"><b>{thread.customerName || "عميل"}</b>{thread.phone ? <span className="ms-2 text-xs text-muted-foreground"><bdi dir="ltr">{thread.phone}</bdi></span> : null}<span className="block text-xs text-muted-foreground">{thread.department} · {thread.mode === "BOT" ? "يرد المساعد الآلي" : thread.assignedTo ? `مع ${thread.assignedTo}` : "بلا موظف"}{thread.requestId ? <> · <Link className="font-bold underline" href={`/admin/cases?requestId=${encodeURIComponent(thread.requestId)}`}>فتح الطلب: {thread.requestName}</Link></> : null}</span></div>
        {open ? <div className="flex flex-wrap gap-2">
          <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} aria-expanded={panel === "transfer"} onClick={() => setPanel(panel ? null : "transfer")}><ArrowRightLeft />تحويل</button>
          {thread.mode === "HUMAN" && thread.canAnswer ? <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} disabled={busy} onClick={() => void act(() => post("assistant"))}><Bot />إعادة للمساعد</button> : null}
          {thread.canAnswer ? <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} disabled={busy} onClick={() => void act(() => post("close"))}><CheckCheck />إغلاق</button> : null}
        </div> : <span className="text-xs font-bold text-muted-foreground">مغلقة</span>}
      </header>
      {panel === "transfer" ? <TransferForm busy={busy} current={thread.departmentKey} onSubmit={(body) => void act(() => post("transfer", body), () => setPanel(null))} /> : null}
      <ol ref={listRef} className="grid max-h-[52vh] gap-2 overflow-y-auto p-4">
        {thread.messages.map((m) => (m.author === "SYSTEM" ? <li key={m.id} className="text-center text-xs text-muted-foreground">{m.body}</li> : (
          <li key={m.id} data-author={m.author} className={cx("max-w-[80%] rounded-2xl px-3 py-2 text-sm", m.author === "CUSTOMER" ? "justify-self-start bg-muted" : m.kind === "NOTE" ? "justify-self-end border border-dashed border-[var(--nh-warning)] bg-[var(--nh-warning-soft)]" : "justify-self-end bg-[var(--nh-primary-soft)]")}>
            <span className="block text-[11px] font-bold text-muted-foreground">{m.author === "CUSTOMER" ? "العميل" : m.author === "BOT" ? "المساعد الآلي" : `${m.staffName || "موظف"}${m.kind === "NOTE" ? " — ملاحظة داخلية" : ""}`}</span>
            {m.file ? <StaffFile src={`${API_URL}${url}/files/${m.id}`} message={m} /> : null}
            {m.body ? <span className="whitespace-pre-wrap break-words">{m.body}</span> : null}
            {m.transcript ? <span className="block text-xs text-muted-foreground">تفريغ آلي: {m.transcript}</span> : null}
            <span className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">{time(m.createdAt)}{m.author === "STAFF" && m.kind !== "NOTE" && thread.customerReadAt && thread.customerReadAt >= m.createdAt ? " · قرأها العميل" : ""}
              {m.author === "STAFF" && m.kind === "TEXT" ? m.proposed ? <span>اقتُرحت كمعرفة</span> : <button type="button" className="inline-flex items-center gap-1 underline" onClick={() => setProposal({ id: m.id, question: "", answer: m.body || "" })}><BookmarkPlus className="size-3" />اقترح كإجابة للمساعد</button> : null}</span>
          </li>
        )))}
      </ol>
      {proposal ? <div className="grid gap-2 border-t border-border bg-muted p-4 text-sm" data-testid="knowledge-proposal"><p className="text-xs text-muted-foreground">تُحذف بيانات العميل تلقائيًا، وتراجع الإدارة الإجابة قبل استخدامها.</p>
        <input className={field} value={proposal.question} maxLength={200} onChange={(e) => setProposal({ ...proposal, question: e.target.value })} placeholder="السؤال الذي يجيب عنه هذا الرد" aria-label="السؤال" />
        <textarea className={cx(field, "h-20 py-2")} value={proposal.answer} maxLength={1500} onChange={(e) => setProposal({ ...proposal, answer: e.target.value })} aria-label="الإجابة" />
        <div className="flex gap-2"><button type="button" className={cx(btn.base, btn.primary, btn.sm)} disabled={busy || proposal.question.trim().length < 5} onClick={() => void propose()}>إرسال للإدارة</button><button type="button" className={cx(btn.base, btn.ghost, btn.sm)} onClick={() => setProposal(null)}>إلغاء</button></div></div> : null}
      {thread.rating ? <p className="border-t border-border px-4 py-2 text-xs">تقييم العميل: {thread.rating} من 5{thread.ratingComment ? ` — ${thread.ratingComment}` : ""}</p> : null}
      {open || internal ? (
        <form className="grid gap-2 border-t border-border p-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
          {!thread.canAnswer ? <p className="text-xs font-bold text-muted-foreground">المحادثة مع موظف آخر. يمكنك كتابة ملاحظة داخلية أو تحويلها إليك.</p> : null}
          <div className="flex items-end gap-2">
            <input ref={picker} type="file" className="hidden" accept="image/jpeg,image/png,image/webp,application/pdf" aria-label="إرفاق ملف للعميل" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) send(file); }} />
            <button type="button" aria-label="إرفاق صورة أو PDF" className={cx(btn.base, btn.ghost, "size-10")} disabled={busy || !thread.canAnswer} onClick={() => picker.current?.click()}><Paperclip /></button>
            <textarea className={cx(field, "h-auto min-h-10 flex-1 py-2")} rows={2} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} aria-label="الرد" placeholder={internal ? "ملاحظة داخلية لا يراها العميل" : "اكتب الرد للعميل"} />
            <button type="submit" className={cx(btn.base, btn.primary, btn.md)} disabled={busy || !text.trim() || (!thread.canAnswer && !internal)}>{busy ? <Loader2 className="animate-spin" /> : <Send />}{internal ? "حفظ" : "إرسال"}</button>
          </div>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />ملاحظة داخلية</label>
        </form>
      ) : null}
      {notice ? <p role="status" className="px-4 pb-3 text-xs font-bold">{notice}</p> : null}
      {error ? <p role="alert" className="px-4 pb-3 text-xs font-bold text-destructive">{error}</p> : null}
    </section>
  );
}

function StaffFile({ src, message }: { src: string; message: Message }) {
  const [shown, setShown] = React.useState(false);
  const { mimeType, name } = message.file!;
  if (mimeType.startsWith("audio/")) return shown ? <audio controls autoPlay src={src} className="my-1 h-10 w-60 max-w-full" crossOrigin="use-credentials" /> : <button type="button" className="font-bold underline" onClick={() => setShown(true)}>رسالة صوتية: استماع</button>;
  return <a href={src} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 font-bold underline"><FileText className="size-4" />{name || "ملف"}</a>;
}

function TransferForm({ busy, current, onSubmit }: { busy: boolean; current: string; onSubmit: (body: object) => void }) {
  const [targets, setTargets] = React.useState<Targets | null>(null);
  const [departmentKey, setDepartment] = React.useState(current);
  const [userId, setUser] = React.useState("");
  const [reason, setReason] = React.useState("");
  React.useEffect(() => { adminRequest<{ data: Targets }>(`${API}/targets`).then((p) => setTargets(p.data)).catch(() => setTargets({ departments: [], users: [] })); }, []);
  return (
    <form className="flex flex-wrap items-end gap-2 border-b border-border bg-muted p-3" onSubmit={(e) => { e.preventDefault(); onSubmit({ departmentKey, ...(userId ? { userId } : {}), reason: reason.trim() }); }}>
      <label className="grid gap-1 text-xs font-bold">القسم<select className={field} value={departmentKey} onChange={(e) => setDepartment(e.target.value)}>{targets?.departments.map((d) => <option key={d.key} value={d.key}>{d.name}</option>)}</select></label>
      <label className="grid gap-1 text-xs font-bold">الموظف<select className={field} value={userId} onChange={(e) => setUser(e.target.value)}><option value="">المتاح في القسم</option>{targets?.users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</select></label>
      <label className="grid flex-1 gap-1 text-xs font-bold">السبب<input className={field} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
      <button type="submit" className={cx(btn.base, btn.primary, btn.md)} disabled={busy || reason.trim().length < 3}>تحويل</button>
    </form>
  );
}

function RatingsCard() {
  const [data, setData] = React.useState<Ratings | null>(null);
  React.useEffect(() => { adminRequest<{ data: Ratings }>(`${API}/ratings`).then((p) => setData(p.data)).catch(() => setData(null)); }, []);
  if (!data?.summary.length) return null;
  return (
    <section className="rounded-[14px] border border-border bg-card p-4 text-sm" data-testid="support-ratings">
      <h2 className="font-extrabold">التقييمات في آخر 90 يومًا</h2><p className="mt-1 text-xs text-muted-foreground">للمتابعة وتحسين الخدمة. لا يترتب عليها أي إجراء تلقائي، ويرى الموظف تقييماته فقط.</p>
      <ul className="mt-3 flex flex-wrap gap-2">{data.summary.map((s) => <li key={s.userId || "bot"} className="rounded-[10px] border border-border px-3 py-2"><b>{s.name}</b> <Star className="inline size-4 fill-amber-400 text-amber-500" /> <bdi dir="ltr">{s.average}</bdi> <span className="text-xs text-muted-foreground">({s.count})</span></li>)}</ul>
      <ul className="mt-3 grid gap-1 text-xs">{data.latest.filter((r) => r.comment).slice(0, 8).map((r) => <li key={r.conversationId}>{r.rating} من 5 — {r.name}: «{r.comment}»</li>)}</ul>
    </section>
  );
}

function SettingsCard() {
  const [settings, setSettings] = React.useState<Settings | null>(null);
  const [message, setMessage] = React.useState("");
  React.useEffect(() => { adminRequest<{ data: { settings: Settings } }>(`${API}/settings`).then((p) => setSettings(p.data.settings)).catch(() => setSettings(null)); }, []);
  if (!settings) return null;
  async function save() {
    try { setSettings((await adminRequest<{ data: { settings: Settings } }>(`${API}/settings`, { method: "PUT", body: JSON.stringify(settings) })).data.settings); setMessage("حُفظت الإعدادات."); } catch (err) { setMessage(errorText(err)); }
  }
  return (
    <section className="grid gap-3 rounded-[14px] border border-border bg-card p-4 text-sm" data-testid="support-settings">
      <h2 className="font-extrabold">إعدادات المحادثات</h2>
      <label className="flex items-center gap-2"><input type="checkbox" checked={settings.enabled} onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })} />المحادثة متاحة للعملاء</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={settings.assistant} onChange={(e) => setSettings({ ...settings, assistant: e.target.checked })} />يرد المساعد الآلي أولًا</label>
      <div className="flex flex-wrap gap-3">
        <label className="grid gap-1 text-xs font-bold">حذف المحادثات المغلقة بعد (يوم)<input type="number" min={30} max={3650} className={field} value={settings.retentionDays ?? ""} placeholder="لا تُحذف" onChange={(e) => setSettings({ ...settings, retentionDays: e.target.value ? Number(e.target.value) : null })} /></label>
        <label className="grid gap-1 text-xs font-bold">تنبيه الإدارة عند تقييم<select className={field} value={settings.ratingAlertAt} onChange={(e) => setSettings({ ...settings, ratingAlertAt: Number(e.target.value) })}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} أو أقل</option>)}</select></label>
      </div>
      <button type="button" className={cx(btn.base, btn.primary, btn.md, "w-fit")} onClick={() => void save()}>حفظ</button>
      {message ? <p role="status" className="text-xs font-bold">{message}</p> : null}
    </section>
  );
}
