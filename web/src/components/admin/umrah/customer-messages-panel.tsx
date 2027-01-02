"use client";

// WhatsApp messages the customer was sent about this request (backend
// customer-messages): each with an honest state. «قُبلت لدى المزوّد» is not
// «وصلت»: only the provider's delivery report says a message arrived, and an
// unconfigured WhatsApp is shown as such, never as sent.

import * as React from "react";
import { API_URL } from "@/lib/api-url";

type Delivery = {
  id: string; kind: string; channel: string; status: string; attempts: number; lastError: string | null;
  createdAt: string; body?: string | null; deliveryStatus?: string | null; deliveredAt?: string | null;
};

const EVENT_LABELS: Record<string, string> = {
  REQUEST_CONFIRMATION: "تأكيد استلام الطلب",
  PAYMENT_RECEIPT: "إيصال السداد",
  PAYMENT_OPEN: "فتح الدفع",
  PAYMENT_CONFIRMED: "تأكيد الدفع",
  PAYMENT_REJECTED: "رفض الإيصال",
  DOCUMENT_REQUESTED: "طلب مستند",
  DOCUMENT_REVIEWED: "مراجعة مستند",
  FILE_READY: "ملف جاهز",
  EXECUTION_STARTED: "بدء التنفيذ",
  STATUS_CHANGED: "تحديث الحالة",
  COMPLETED: "اكتمال الطلب",
  INVOICE_SET: "تحديد السعر",
  OFFER_ADDED: "عرض سعر",
  EGYPT_APPROVAL: "موافقة مصر",
};

export function eventName(kind: string) {
  const key = kind.startsWith("EVENT:") ? kind.split(":")[1] : kind;
  return EVENT_LABELS[key] || key;
}

/** The honest label for one delivery. */
export function deliveryLabel(d: Pick<Delivery, "status" | "deliveryStatus" | "lastError">) {
  if (d.deliveryStatus === "read") return { text: "قُرئت", tone: "ok" };
  if (d.deliveryStatus === "delivered") return { text: "وصلت", tone: "ok" };
  if (d.deliveryStatus === "failed") return { text: "فشل التسليم", tone: "bad" };
  if (d.status === "ACCEPTED") return { text: "قُبلت لدى المزوّد — لم يُؤكَّد الوصول", tone: "wait" };
  if (d.status === "SKIPPED") return { text: d.lastError === "NOT_CONFIGURED" || d.lastError === "DISABLED" ? "واتساب غير مفعّل — لم تُرسل" : "لم تُرسل", tone: "muted" };
  if (d.status === "FAILED") return { text: "فشلت", tone: "bad" };
  if (d.status === "UNCERTAIN") return { text: "غير مؤكدة — راجع قبل إعادة الإرسال", tone: "bad" };
  return { text: "قيد الإرسال", tone: "wait" };
}

const TONE: Record<string, string> = {
  ok: "bg-emerald-500/10 text-emerald-700",
  wait: "bg-amber-500/10 text-amber-800",
  bad: "bg-destructive/10 text-destructive",
  muted: "bg-muted text-muted-foreground",
};

export function CustomerMessagesPanel({ requestId }: { requestId: string }) {
  const [rows, setRows] = React.useState<Delivery[] | null>(null);
  React.useEffect(() => {
    let live = true;
    fetch(`${API_URL}/contact-requests/${encodeURIComponent(requestId)}/customer-messages`, { credentials: "include" })
      .then((r) => r.json())
      .then((p) => { if (live) setRows(Array.isArray(p?.data) ? p.data : []); })
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [requestId]);

  if (rows === null) return <p className="text-xs text-muted-foreground">جارٍ التحميل…</p>;
  const whatsapp = rows.filter((r) => r.channel === "WHATSAPP");
  if (!whatsapp.length) return <p className="text-xs text-muted-foreground">لا رسائل واتساب لهذا الطلب.</p>;
  return (
    <ul className="space-y-1" data-testid="customer-messages">
      {whatsapp.map((d) => {
        const label = deliveryLabel(d);
        return (
          <li key={d.id} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold">{eventName(d.kind)}</span>
            <span className={`rounded-md px-2 font-bold ${TONE[label.tone]}`} data-testid="customer-message-state">{label.text}</span>
            <span className="text-muted-foreground" dir="ltr">{new Date(d.createdAt).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</span>
            {d.attempts > 1 ? <span className="text-muted-foreground">محاولات: {d.attempts}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}
