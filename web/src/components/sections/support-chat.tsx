"use client";

// The customer's conversation with the agency, inside the website: text, voice
// and files, in general or about one request. The assistant answers first and a
// person when needed (backend support-chat). Used by phone tracking and the
// account; WhatsApp stays a separate conversation.

import * as React from "react";
import { FileText, Loader2, MessageCircle, Mic, Paperclip, Send, Square, Star, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api-url";
import { customerAuthHeaders } from "@/lib/customer-api";
import { customerErrorMessage } from "@/lib/network-error";

type Channel = "tracking" | "account";
type Message = { id: string; author: "CUSTOMER" | "STAFF" | "BOT" | "SYSTEM"; kind: "TEXT" | "VOICE" | "FILE"; body: string | null; createdAt: string; staffName?: string | null; file?: { name: string | null; mimeType: string; sizeBytes: number } };
type Summary = { id: string; status: "OPEN" | "CLOSED"; withPerson: boolean; requestId: string | null; title: string; department: string; lastMessageAt: string; seenAt: string | null; rating: number | null; canRate: boolean; unread: number };
type Conversation = Summary & { messages: Message[] };

const baseOf = (channel: Channel) => `${API_URL}/${channel === "tracking" ? "tracking" : "customer"}/support/conversations`;
const headersOf = (channel: Channel, extra: Record<string, string> = {}) => (channel === "account" ? customerAuthHeaders(extra) : extra);
const clock = (value: string) => new Date(value).toLocaleString("ar-EG-u-nu-latn", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

async function call<T>(channel: Channel, path: string, init: RequestInit = {}): Promise<T> {
  const json = init.body && !(init.body instanceof FormData);
  const response = await fetch(`${baseOf(channel)}${path}`, { ...init, credentials: "include", headers: headersOf(channel, json ? { "Content-Type": "application/json" } : {}) });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) throw new Error(payload?.message || "تعذر الاتصال بالمحادثة");
  return payload.data as T;
}

export function SupportChatButton({ channel, requestId = null, label }: { channel: Channel; requestId?: string | null; label: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="mt-3" data-testid={requestId ? `support-${requestId}` : "support-general"}>
      <Button type="button" size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? <X className="size-4" /> : <MessageCircle className="size-4" />}{open ? "إخفاء المحادثة" : label}</Button>
      {open ? <SupportThread channel={channel} requestId={requestId} /> : null}
    </div>
  );
}

/** Every conversation of this customer, for the account's own tab. */
export function SupportConversations({ channel, openRequestId = undefined }: { channel: Channel; openRequestId?: string | null }) {
  const [rows, setRows] = React.useState<Summary[] | null>(null);
  const [selected, setSelected] = React.useState<{ requestId: string | null } | null>(openRequestId !== undefined ? { requestId: openRequestId } : null);
  const [error, setError] = React.useState("");
  const load = React.useCallback(() => { call<Summary[]>(channel, "").then(setRows).catch((err) => setError(customerErrorMessage(err, "تعذر تحميل المحادثات"))); }, [channel]);
  React.useEffect(load, [load]);
  if (selected) return <div><Button type="button" size="sm" variant="ghost" onClick={() => { setSelected(null); load(); }}>كل المحادثات</Button><SupportThread key={selected.requestId || "general"} channel={channel} requestId={selected.requestId} /></div>;
  return (
    <section className="rounded-2xl border border-border bg-card p-5" data-testid="support-conversations">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-bold">محادثاتي مع الوكالة</h2><Button type="button" size="sm" variant="gold" onClick={() => setSelected({ requestId: null })}><MessageCircle className="size-4" />محادثة عامة</Button></div>
      {error ? <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p> : null}
      {rows && !rows.length ? <p className="mt-3 text-sm text-muted-foreground">لا محادثات بعد. اسأل عن أي خدمة، أو افتح محادثة من صفحة طلبك.</p> : null}
      <ul className="mt-3 grid gap-2">{rows?.map((c) => (
        <li key={c.id}><button type="button" className="flex w-full items-center justify-between gap-3 rounded-xl border border-border p-3 text-start text-sm hover:border-primary" onClick={() => setSelected({ requestId: c.requestId })}>
          <span><b className="block">{c.title}</b><span className="text-xs text-muted-foreground">{c.withPerson ? `مع قسم ${c.department}` : "المساعد الآلي"} · {clock(c.lastMessageAt)}</span></span>
          {c.unread ? <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-bold text-primary-foreground">{c.unread} جديد</span> : null}
        </button></li>
      ))}</ul>
    </section>
  );
}

function SupportThread({ channel, requestId }: { channel: Channel; requestId: string | null }) {
  const [chat, setChat] = React.useState<Conversation | null>(null);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [recording, setRecording] = React.useState<MediaRecorder | null>(null);
  // Kept until the message is stored: sending again after a lost connection
  // never writes it twice.
  const pending = React.useRef<{ signature: string; key: string } | null>(null);
  const listRef = React.useRef<HTMLOListElement>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  const id = chat?.id;
  const count = chat?.messages.length || 0;

  React.useEffect(() => {
    call<Conversation>(channel, "", { method: "POST", body: JSON.stringify({ requestId }) }).then(setChat).catch((err) => setError(customerErrorMessage(err, "تعذر فتح المحادثة")));
  }, [channel, requestId]);
  React.useEffect(() => {
    if (!id) return undefined;
    const timer = window.setInterval(() => { if (!document.hidden) call<Conversation>(channel, `/${id}`).then(setChat).catch(() => { /* next round */ }); }, 6000);
    return () => window.clearInterval(timer);
  }, [channel, id]);
  React.useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [count]);
  React.useEffect(() => () => recording?.stream.getTracks().forEach((t) => t.stop()), [recording]);

  async function send(body: string, file: File | null = null) {
    if (!id || busy || (!body.trim() && !file)) return;
    setBusy(true);
    setError("");
    const signature = `${body}|${file ? `${file.name}:${file.size}:${file.lastModified}` : ""}`;
    if (pending.current?.signature !== signature) pending.current = { signature, key: crypto.randomUUID() };
    const form = new FormData();
    if (body.trim()) form.set("body", body.trim());
    form.set("clientKey", pending.current.key);
    if (file) form.set("file", file);
    try {
      setChat(await call<Conversation>(channel, `/${id}/messages`, { method: "POST", body: form }));
      pending.current = null;
      if (!file) setText((now) => (now === body ? "" : now)); // typed meanwhile: kept
    } catch (err) {
      setError(customerErrorMessage(err, "لم تُرسل الرسالة. أعد المحاولة؛ لن تتكرر."));
    } finally {
      setBusy(false);
    }
  }

  async function record() {
    if (recording) return recording.stop();
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(null);
        const type = (recorder.mimeType || "audio/webm").split(";")[0];
        if (chunks.length) void send("", new File(chunks, `voice.${type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm"}`, { type }));
      };
      recorder.start();
      setRecording(recorder);
    } catch {
      setError("لم نتمكن من استخدام الميكروفون. اسمح به من إعدادات المتصفح أو اكتب رسالتك.");
    }
  }

  if (!chat) return error ? <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p> : <p className="mt-3 text-sm text-muted-foreground"><Loader2 className="inline size-4 animate-spin" /> نفتح المحادثة…</p>;
  const lastMine = [...chat.messages].reverse().find((m) => m.author === "CUSTOMER");
  return (
    <section className="mt-3 rounded-2xl border border-border bg-background" aria-label={chat.title} data-testid="support-thread">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3"><h4 className="text-sm font-bold">{chat.title}</h4><span className="text-xs text-muted-foreground" data-testid="support-with">{chat.withPerson ? `مع فريق ${chat.department}` : "المساعد الآلي «نسيم» · يرد على مدار الساعة"}</span></header>
      <ol ref={listRef} className="grid max-h-96 gap-2 overflow-y-auto p-4" aria-live="polite">
        {!chat.messages.length ? <li className="text-sm text-muted-foreground">اكتب سؤالك. إن احتجت شخصًا فاكتب «موظف».</li> : null}
        {chat.messages.map((m) => (m.author === "SYSTEM"
          ? <li key={m.id} className="text-center text-xs text-muted-foreground">{m.body}</li>
          : (
            <li key={m.id} data-author={m.author} className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${m.author === "CUSTOMER" ? "justify-self-start bg-primary text-primary-foreground" : "justify-self-end border border-border bg-card"}`}>
              {m.author !== "CUSTOMER" ? <span className="block text-[11px] font-bold text-muted-foreground">{m.author === "BOT" ? "المساعد الآلي" : m.staffName || "موظف الوكالة"}</span> : null}
              {m.file ? <ChatFile channel={channel} conversationId={chat.id} message={m} /> : null}
              {m.body ? <span className="whitespace-pre-wrap break-words">{m.body}</span> : null}
              <span className="mt-1 block text-[11px] opacity-70">{clock(m.createdAt)}{m.id === lastMine?.id && chat.seenAt && chat.seenAt >= m.createdAt ? " · قرأها الموظف" : ""}</span>
            </li>
          )))}
      </ol>
      {chat.canRate && (chat.status === "CLOSED" || chat.withPerson) ? <RateConversation channel={channel} id={chat.id} onRated={(rating) => setChat({ ...chat, rating, canRate: false })} /> : chat.rating ? <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">تقييمك: {chat.rating} من 5. شكرًا لك.</p> : null}
      <form className="flex items-end gap-2 border-t border-border p-3" onSubmit={(event) => { event.preventDefault(); void send(text); }}>
        <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" aria-label="إرفاق ملف" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void send("", file); }} />
        <Button type="button" size="icon" variant="ghost" aria-label="إرفاق صورة أو PDF" disabled={busy || Boolean(recording)} onClick={() => picker.current?.click()}><Paperclip className="size-4" /></Button>
        <Button type="button" size="icon" variant="ghost" aria-label={recording ? "إيقاف التسجيل وإرساله" : "تسجيل رسالة صوتية"} disabled={busy} onClick={() => void record()}>{recording ? <Square className="size-4 text-red-600" /> : <Mic className="size-4" />}</Button>
        <textarea value={text} onChange={(event) => setText(event.target.value)} rows={1} maxLength={4000} aria-label="رسالتك" placeholder={recording ? "جارٍ التسجيل… اضغط المربع للإرسال" : "اكتب رسالتك"} className="min-h-10 flex-1 resize-y rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-primary" />
        <Button type="submit" size="icon" variant="gold" aria-label="إرسال" disabled={busy || !text.trim()}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}</Button>
      </form>
      {error ? <p role="alert" className="px-4 pb-3 text-xs text-red-600 dark:text-red-400">{error}</p> : null}
    </section>
  );
}

// Private files: read with the customer's session, never a public address.
function ChatFile({ channel, conversationId, message }: { channel: Channel; conversationId: string; message: Message }) {
  const [url, setUrl] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  async function load() {
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch(`${baseOf(channel)}/${conversationId}/files/${message.id}`, { credentials: "include", headers: headersOf(channel) });
      if (!response.ok) throw new Error();
      setUrl(URL.createObjectURL(await response.blob()));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const type = message.file!.mimeType;
  if (url && type.startsWith("audio/")) return <audio controls src={url} className="my-1 h-10 w-56 max-w-full" />;
  // eslint-disable-next-line @next/next/no-img-element -- a private object URL
  if (url && type.startsWith("image/")) return <img src={url} alt={message.file!.name || "صورة مرفقة"} className="my-1 max-h-56 rounded-lg" />;
  if (url) return <a href={url} download={message.file!.name || "file.pdf"} className="flex items-center gap-1 font-bold underline"><FileText className="size-4" />تنزيل {message.file!.name || "الملف"}</a>;
  return <button type="button" className="flex items-center gap-1 font-bold underline" disabled={busy} onClick={() => void load()}>{busy ? <Loader2 className="size-4 animate-spin" /> : message.kind === "VOICE" ? <Mic className="size-4" /> : <FileText className="size-4" />}{failed ? "تعذر الفتح، أعد المحاولة" : message.kind === "VOICE" ? "رسالة صوتية: استماع" : `عرض ${message.file!.name || "الملف"}`}</button>;
}

function RateConversation({ channel, id, onRated }: { channel: Channel; id: string; onRated: (rating: number) => void }) {
  const [rating, setRating] = React.useState(0);
  const [comment, setComment] = React.useState("");
  const [error, setError] = React.useState("");
  async function save() {
    try {
      const response = await fetch(`${baseOf(channel)}/${id}/rating`, { method: "POST", credentials: "include", headers: headersOf(channel, { "Content-Type": "application/json" }), body: JSON.stringify({ rating, ...(comment.trim() ? { comment: comment.trim() } : {}) }) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.message || "تعذر حفظ التقييم");
      onRated(rating);
    } catch (err) {
      setError(customerErrorMessage(err, "تعذر حفظ التقييم"));
    }
  }
  return (
    <div className="border-t border-border px-4 py-3" data-testid="support-rating">
      <div className="flex flex-wrap items-center gap-2 text-xs"><span className="font-bold">كيف كانت الخدمة؟</span>
        {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" aria-label={`${n} من 5`} aria-pressed={rating === n} onClick={() => setRating(n)}><Star className={`size-5 ${n <= rating ? "fill-amber-400 text-amber-500" : "text-muted-foreground"}`} /></button>)}
      </div>
      {rating ? <div className="mt-2 flex gap-2"><input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} aria-label="ملاحظة على الخدمة" placeholder="ملاحظة (اختياري)" className="h-9 flex-1 rounded-lg border border-border bg-card px-3 text-xs" /><Button type="button" size="sm" variant="gold" onClick={() => void save()}>إرسال التقييم</Button></div> : null}
      {error ? <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p> : null}
    </div>
  );
}
