"use client";

// The WhatsApp messages sent (or not) to the request's customer, from the
// outbox (backend customer-messages): what was queued, its honest state, and a
// re-send for a message that failed, was skipped or whose outcome is unknown.
// «قبله المزود» is not proof it reached the phone, so it is never shown as
// «وصلت».

import * as React from "react";
import { API_URL } from "@/lib/api-url";
import { btn, cx } from "@/components/admin/operations/ops-ui";

type Message = { id: string; kind: string; channel: string; body?: string | null; status: string; attempts: number; lastError?: string | null; createdAt: string; lastAttemptAt?: string | null };

const STATUS_AR: Record<string, string> = {
  PENDING: "بانتظار الإرسال",
  SENDING: "قيد الإرسال",
  ACCEPTED: "قبلها مزود واتساب",
  UNCERTAIN: "النتيجة غير معروفة",
  FAILED: "فشلت",
  SKIPPED: "لم تُرسل",
};

const SKIP_REASON_AR: Record<string, string> = {
  NOT_CONFIGURED: "واتساب غير مهيأ",
  DISABLED: "واتساب موقوف",
  NO_RECIPIENT: "لا رقم",
  INVALID_RECIPIENT: "رقم غير صالح",
  EXPIRED: "انتهت صلاحيتها",
};

function label(m: Message) {
  if (m.kind === "REQUEST_CONFIRMATION") return "تأكيد استلام الطلب";
  if (m.kind === "PAYMENT_RECEIPT") return "إيصال السداد";
  return m.body ? m.body.split("\n")[0] : m.kind;
}

export function CustomerMessagesList({ requestId }: { requestId: string }) {
  const [rows, setRows] = React.useState<Message[] | null>(null);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);

  const [reload, setReload] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_URL}/contact-requests/${encodeURIComponent(requestId)}/customer-messages`, { credentials: "include" });
        const payload = await res.json().catch(() => null);
        if (!res.ok) throw new Error(payload?.message || "تعذر تحميل الرسائل.");
        if (cancelled) return;
        setRows((payload?.data || []).filter((m: Message) => m.channel === "WHATSAPP"));
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "تعذر تحميل الرسائل.");
      }
    })();
    return () => { cancelled = true; };
  }, [requestId, reload]);

  async function resend(id: string) {
    setBusy(id);
    try {
      const res = await fetch(`${API_URL}/contact-requests/${encodeURIComponent(requestId)}/customer-messages/${encodeURIComponent(id)}/resend`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const payload = await res.json().catch(() => null);
      setError(res.ok ? "" : payload?.message || "تعذرت إعادة الإرسال.");
      setReload((n) => n + 1);
    } finally {
      setBusy(null);
    }
  }

  if (error && !rows) return <p className="text-xs text-[var(--nh-warning-ink)]">{error}</p>;
  if (!rows) return <p className="text-xs text-muted-foreground">جارٍ التحميل…</p>;
  if (!rows.length) return <p className="text-xs text-muted-foreground">لا رسائل واتساب لهذا الطلب بعد.</p>;
  return (
    <div data-testid="customer-messages">
      {error ? <p role="status" className="mb-2 text-xs font-bold text-[var(--nh-warning-ink)]">{error}</p> : null}
      <ul className="space-y-1">
        {rows.map((m) => (
          <li key={m.id} data-message-status={m.status} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold">{label(m)}</span>
            <span className={cx("rounded-md px-2", m.status === "ACCEPTED" ? "bg-[var(--nh-success-soft)] text-[var(--nh-success-ink)]" : ["FAILED", "UNCERTAIN"].includes(m.status) ? "bg-[var(--nh-warning-soft)] text-[var(--nh-warning-ink)]" : "bg-muted text-muted-foreground")}>
              {STATUS_AR[m.status] || m.status}
              {m.lastError && m.status !== "ACCEPTED" ? ` — ${SKIP_REASON_AR[m.lastError] || m.lastError}` : ""}
            </span>
            <span className="text-muted-foreground" dir="ltr">{String(m.lastAttemptAt || m.createdAt).slice(0, 16).replace("T", " ")}</span>
            {m.kind.startsWith("STATUS:") && ["FAILED", "SKIPPED", "UNCERTAIN"].includes(m.status) ? (
              <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} disabled={busy === m.id} onClick={() => void resend(m.id)}>إعادة الإرسال</button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
