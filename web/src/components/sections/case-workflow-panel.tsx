"use client";
/* eslint-disable react-hooks/set-state-in-effect -- the panel loads the case detail from the API when it opens (same pattern as case-workspace.tsx). */

import * as React from "react";
import { CheckCircle2, CircleDot, Circle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api-url";
import { ReceiptReadingNote, ReceivedAmountFields, receivedProblem, type Received, type ReceiptReading } from "@/components/admin/received-amount";

// The request workflow inside the case workspace: price, payment receipt,
// execution, final files and closing. Every control is shown only when the
// server lists the action in `allowedActions` for this staff member (the
// same policy it enforces), and every refusal shows the server's Arabic
// reason. No second workflow: these are the same endpoints the back-office
// request screen uses.

type Step = { key: string; label: string; state: "done" | "current" | "upcoming" };
type Reason = { code: string; message: string };
type Deliverable = { id: string; label: string; kind?: string; publishedAt: string | null; firstDownloadedAt?: string | null; customerConfirmedAt?: string | null; travelerIds: string[]; createdAt: string };
// Umrah file kinds (backend umrah-delivery.js): a pilgrim's visa, or a
// service document of a flight/sea package.
const UMRAH_KIND_LABEL: Record<string, string> = { VISA: "تأشيرة", GENERAL: "تأشيرة", SERVICE: "مستند خدمة", TICKET: "مستند خدمة" };
type Detail = {
  id: string;
  status: string;
  outcome: string | null;
  paymentStatus: string;
  paymentRejectionReason: string | null;
  executionStartedAt: string | null;
  executionNote: string | null;
  invoice: { amount: string; currency: string; status: string; amountSdg: string | null } | null;
  offers: { id: string; carrier: string; amount: string; currency: string }[];
  selectedOfferId: string | null;
  travelers: { id: string; fullName: string }[];
  documents: { id: string; label: string; status: string; classification: string; supersededAt: string | null; transferReference?: string | null; receiptReading?: ReceiptReading; paymentSettlement?: { payCurrency?: string } | null }[];
  // Refunds recorded against the confirmed payment (administrators only).
  refunds?: { id: string; amount: string; currency: string; reason: string; createdAt: string }[];
  deliverables: Deliverable[];
  allowedActions: string[];
  progress: {
    label: string;
    serviceKindLabel: string;
    steps: Step[];
    blockers: Reason[];
    completionBlockers?: Reason[];
    delivery: { complete: boolean; missingTravelerIds: string[] };
    umrah?: { servicesIncluded: boolean; visasIssued: number; servicesDelivered: number | null } | null;
  };
};

export const PAYMENT_LABEL: Record<string, string> = {
  NOT_REQUIRED: "لم يُحدَّد سعر",
  AWAITING_TRANSFER: "بانتظار التحويل",
  UNDER_REVIEW: "بانتظار مراجعة التحويل",
  CONFIRMED: "الدفع مقبول",
};
const CURRENCIES = ["SAR", "USD", "SDG", "EGP", "AED"];

async function call(path: string, init: RequestInit = {}) {
  const response = await fetch(`${API_URL}${path}`, { credentials: "include", ...init });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    const reasons: Reason[] = payload?.reasons ?? [];
    throw Object.assign(new Error(payload?.message || reasons.map((r) => r.message).join(" ") || "تعذر تنفيذ العملية"), { code: payload?.code as string | undefined });
  }
  return payload;
}

function postJson(path: string, body: unknown) {
  return call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

// What staff confirm before a final file reaches the customer: the file
// itself (previewed), whom it is for and, for an Umrah visa, what the group
// looks like afterwards — partial issuance is said, never implied.
type PendingPublish = {
  // Which file this confirmation is for: a late preview of another file never
  // lands here (a draft's id, or a fresh id for a new upload).
  id: string;
  label: string;
  kind: string;
  travelerIds: string[];
  previewUrl: string | null;
  mimeType: string;
  submit: () => Promise<unknown>;
};

const VISA_KINDS = new Set(["VISA", "GENERAL"]);

function PublishConfirm({ pending, detail, busy, onConfirm, onCancel }: { pending: PendingPublish; detail: Detail; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const nameOf = (id: string) => detail.travelers.find((t) => t.id === id)?.fullName ?? "—";
  const whole = !pending.travelerIds.length;
  const visa = Boolean(detail.progress.umrah) && VISA_KINDS.has(pending.kind || "GENERAL");
  const covered = new Set(detail.deliverables.filter((d) => d.publishedAt && VISA_KINDS.has(d.kind || "GENERAL")).flatMap((d) => d.travelerIds));
  for (const id of pending.travelerIds) covered.add(id);
  if (whole && detail.travelers.length <= 1) detail.travelers.forEach((t) => covered.add(t.id));
  const remaining = detail.travelers.filter((t) => !covered.has(t.id));
  return (
    <div role="dialog" aria-modal="false" aria-labelledby="publish-confirm-title" className="mt-3 rounded-xl border-2 border-[#fab60d] bg-[#fab60d]/5 p-3" data-testid="publish-confirm">
      <p id="publish-confirm-title" className="font-black">تأكيد النشر للعميل</p>
      <p className="mt-1 text-sm"><b>{pending.label}</b>{visa ? " — تأشيرة" : ""}</p>
      <p className="text-sm" data-testid="publish-confirm-travelers">يخص: {whole ? (detail.travelers.length > 1 ? "غير مُسند" : "الطلب كاملًا") : pending.travelerIds.map(nameOf).join("، ")}</p>
      {visa && detail.travelers.length > 1 ? (
        <p className="mt-1 text-sm font-bold" data-testid="publish-confirm-partial">
          {remaining.length ? `بعد النشر: تبقى تأشيرة ${remaining.map((t) => t.fullName).join("، ")}؛ يبقى الطلب مفتوحًا.` : "بعد النشر: تكتمل تأشيرات جميع المعتمرين."}
        </p>
      ) : null}
      <div className="mt-2 overflow-hidden rounded-lg border border-border bg-background" data-testid="publish-confirm-preview">
        {!pending.previewUrl ? (
          <p className="p-3 text-xs text-muted-foreground"><Loader2 className="me-1 inline size-3 animate-spin" />جارٍ تحميل المعاينة…</p>
        ) : pending.mimeType.startsWith("image/") ? (
          // eslint-disable-next-line @next/next/no-img-element -- a local blob preview, not a site image
          <img src={pending.previewUrl} alt={`معاينة ${pending.label}`} className="max-h-72 w-full object-contain" />
        ) : (
          <iframe src={pending.previewUrl} title={`معاينة ${pending.label}`} className="h-72 w-full" />
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy || !pending.previewUrl} onClick={onConfirm} data-testid="publish-confirm-submit">{busy ? <Loader2 className="size-4 animate-spin" /> : null}تأكيد النشر</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>إلغاء</Button>
      </div>
    </div>
  );
}

/** `only="money"`: the price and the payment alone (the «السعر والدفع» tab). */
export function CaseWorkflowPanel({ caseId, onChanged, only }: { caseId: string; onChanged: () => void; only?: "money" }) {
  const [detail, setDetail] = React.useState<Detail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState("");
  const [receivedDraft, setReceived] = React.useState<Received | null>(null);
  const [confirmReason, setConfirmReason] = React.useState("");
  // The receipt's bank reference is used by another request: an administrator
  // may still confirm, with a written reason (the server checks the role).
  const [duplicateReference, setDuplicateReference] = React.useState(false);
  const [overrideReason, setOverrideReason] = React.useState("");
  // The same reference on another account / in another service: the
  // confirmer writes what the bank statement shows (any finance role).
  const [referenceReview, setReferenceReview] = React.useState(false);
  const [reviewNote, setReviewNote] = React.useState("");
  const [pendingPublish, setPendingPublish] = React.useState<PendingPublish | null>(null);
  const deliverableForm = React.useRef<HTMLFormElement | null>(null);
  // The confirmation on screen now; a late preview response checks it.
  const openPublishId = React.useRef<string | null>(null);
  React.useEffect(() => { openPublishId.current = pendingPublish?.id ?? null; }, [pendingPublish]);
  // The preview is a local object URL: released when the confirmation closes.
  React.useEffect(() => () => { if (pendingPublish?.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(pendingPublish.previewUrl); }, [pendingPublish]);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const payload = await call(`/contact-requests/${encodeURIComponent(caseId)}`);
      setDetail(payload.data as Detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تحميل الطلب");
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await action();
      setMessage(success);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تنفيذ العملية");
      setDuplicateReference((err as { code?: string })?.code === "DUPLICATE_TRANSFER_REFERENCE");
      setReferenceReview((err as { code?: string })?.code === "TRANSFER_REFERENCE_NEEDS_REVIEW");
    } finally {
      await load();
      setBusy(false);
    }
  }

  if (loading && !detail) return <p className="text-sm text-muted-foreground">جارٍ تحميل سير العمل...</p>;
  if (!detail) return <p className="text-sm font-bold text-destructive">{error || "تعذر تحميل الطلب"}</p>;

  const can = (action: string) => detail.allowedActions.includes(action);
  const base = `/contact-requests/${encodeURIComponent(detail.id)}`;
  const nameOf = (id: string) => detail.travelers.find((t) => t.id === id)?.fullName ?? "—";
  const receipts = detail.documents.filter((d) => d.classification === "FINANCIAL_DOCUMENT" && !d.supersededAt);
  // The currency the customer transferred in, else the price's own.
  const claim = receipts.find((d) => d.status === "PENDING")?.paymentSettlement;
  const received: Received = receivedDraft ?? { amount: "", currency: claim?.payCurrency || detail.invoice?.currency || "SAR" };
  const hasReceipt = receipts.some((d) => d.status !== "REJECTED");

  return (
    <div className="flex flex-col gap-4" data-testid={only === "money" ? "case-money" : "case-workflow"}>
      {message ? <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-700" role="status">{message}</p> : null}
      {error ? <p className="rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-sm font-bold text-destructive" role="alert">{error}</p> : null}

      <section className="rounded-2xl border border-border p-4">
        <p className="text-xs text-muted-foreground">{detail.progress.serviceKindLabel} · ما يراه العميل:</p>
        <p className="mt-1 font-black" data-testid="workflow-label">{detail.progress.label}</p>
        <ol className="mt-3 flex flex-col gap-1">
          {detail.progress.steps.map((step) => (
            <li key={step.key} data-step={step.key} data-state={step.state} className={`flex items-center gap-2 text-sm ${step.state === "current" ? "font-black" : step.state === "done" ? "text-muted-foreground" : "text-muted-foreground/70"}`}>
              {step.state === "done" ? <CheckCircle2 className="size-4 text-emerald-600" /> : step.state === "current" ? <CircleDot className="size-4 text-primary" /> : <Circle className="size-4" />}
              {step.label}
            </li>
          ))}
        </ol>
        {detail.status === "CLOSED" ? <p className="mt-3 text-xs font-bold text-muted-foreground">الطلب مغلق وللقراءة فقط.</p> : null}
      </section>

      <section className="rounded-2xl border border-border p-4">
        <h4 className="font-black">السعر</h4>
        {detail.invoice ? (
          <p className="mt-1 text-sm">{Number(detail.invoice.amount).toLocaleString("en-US")} {detail.invoice.currency} — {detail.invoice.status === "APPROVED" ? "وافق العميل" : detail.invoice.status === "REJECTED" ? "رفضه العميل" : "بانتظار العميل"}</p>
        ) : detail.offers.length ? (
          <ul className="mt-1 text-sm">{detail.offers.map((o) => <li key={o.id}>{o.carrier}: {Number(o.amount).toLocaleString("en-US")} {o.currency}{o.id === detail.selectedOfferId ? " — اختاره العميل" : ""}</li>)}</ul>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">لم يُحدَّد سعر بعد.</p>
        )}
        {can("ISSUE_QUOTE") ? (
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            data-testid="workflow-quote"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const amount = Number(form.get("amount"));
              if (!(amount > 0)) return setError("أدخل مبلغًا أكبر من صفر.");
              void run(() => postJson(`${base}/invoice`, { amount, currency: form.get("currency"), description: form.get("description") || undefined }), "تم حفظ السعر وإرساله للعميل.");
            }}
          >
            <label className="flex flex-col text-xs font-bold">المبلغ<input name="amount" type="number" min="0.01" step="0.01" required className="mt-1 h-9 w-32 rounded-lg border bg-background px-2 text-sm" /></label>
            <label className="flex flex-col text-xs font-bold">العملة<select name="currency" defaultValue={detail.invoice?.currency ?? "SAR"} className="mt-1 h-9 rounded-lg border bg-background px-2 text-sm">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label className="flex flex-col text-xs font-bold">وصف (اختياري)<input name="description" maxLength={200} className="mt-1 h-9 rounded-lg border bg-background px-2 text-sm" /></label>
            <Button type="submit" size="sm" disabled={busy}>{detail.invoice ? "تحديث السعر" : "حفظ السعر"}</Button>
          </form>
        ) : null}
      </section>

      <section className="rounded-2xl border border-border p-4">
        <h4 className="font-black">الدفع: {PAYMENT_LABEL[detail.paymentStatus] ?? detail.paymentStatus}</h4>
        {receipts.length ? (
          <ul className="mt-1 text-sm">
            {receipts.map((receipt) => (
              <li key={receipt.id}><a className="text-primary underline" href={`${API_URL}${base}/documents/${encodeURIComponent(receipt.id)}/file`} target="_blank" rel="noreferrer">{receipt.label}</a> — {receipt.status === "PENDING" ? "قيد المراجعة" : receipt.status === "ACCEPTED" ? "مقبول" : "مرفوض"}
                {" — "}{receipt.transferReference ? <span>المرجع: <span dir="ltr" className="font-bold" data-testid="receipt-transfer-reference">{receipt.transferReference}</span></span> : <span className="text-amber-800">بدون رقم مرجعي — طابقه مع كشف البنك</span>}
                <ReceiptReadingNote reading={receipt.receiptReading} reference={receipt.transferReference} /></li>
            ))}
          </ul>
        ) : null}
        {detail.paymentRejectionReason && detail.paymentStatus === "AWAITING_TRANSFER" ? <p className="mt-1 text-xs text-destructive">آخر رفض: {detail.paymentRejectionReason}</p> : null}
        {detail.refunds?.length ? (
          <ul className="mt-1 text-xs" data-testid="workflow-refunds">
            {detail.refunds.map((refund) => <li key={refund.id}>استرداد {refund.amount} {refund.currency} — {refund.reason}</li>)}
          </ul>
        ) : null}
        {detail.paymentStatus === "CONFIRMED" ? (
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            data-testid="workflow-refund-form"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const amount = Number(form.get("amount"));
              const reason = String(form.get("reason") || "").trim();
              if (!(amount > 0)) return setError("أدخل مبلغ الاسترداد.");
              if (reason.length < 5) return setError("اكتب سبب الاسترداد (5 أحرف على الأقل).");
              void run(() => postJson(`${base}/refunds`, { amount, currency: String(form.get("currency") || ""), reason, idempotencyKey: crypto.randomUUID() }), "سُجّل الاسترداد وأُبلغ العميل.");
            }}
          >
            <label className="flex flex-col text-xs font-bold">مبلغ الاسترداد<input name="amount" type="number" min="0" step="0.01" className="mt-1 h-9 w-32 rounded-lg border bg-background px-2 text-sm" /></label>
            <label className="flex flex-col text-xs font-bold">العملة<input name="currency" defaultValue={detail.invoice?.currency || "SAR"} maxLength={3} className="mt-1 h-9 w-20 rounded-lg border bg-background px-2 text-sm" /></label>
            <label className="flex flex-col text-xs font-bold">السبب (يظهر للعميل)<input name="reason" maxLength={500} className="mt-1 h-9 w-64 rounded-lg border bg-background px-2 text-sm" /></label>
            <Button type="submit" size="sm" variant="outline" disabled={busy}>تسجيل استرداد (للمدير)</Button>
            <p className="w-full text-[11px] text-muted-foreground">يسجّل مبلغًا أعادته الوكالة يدويًا؛ لا يحوّل أموالًا. للمدير فقط وبحد أقصى المبلغ المدفوع.</p>
          </form>
        ) : null}
        {can("CONFIRM_PAYMENT") ? (
          <div className="mt-3 flex flex-wrap items-end gap-2">
            {hasReceipt ? null : (
              <label className="flex flex-col text-xs font-bold text-amber-800">لا يوجد إيصال. سبب التأكيد بدون إيصال (يُسجَّل)<input value={confirmReason} onChange={(event) => setConfirmReason(event.target.value)} maxLength={500} data-testid="workflow-confirm-reason" className="mt-1 h-9 w-64 rounded-lg border bg-background px-2 text-sm font-normal text-foreground" /></label>
            )}
            <ReceivedAmountFields idPrefix="workflow" value={received} onChange={setReceived} />
            <Button type="button" size="sm" disabled={busy} data-testid="workflow-confirm-payment" onClick={() => {
              const problem = receivedProblem(received);
              if (problem) return setError(problem);
              const reason = confirmReason.trim();
              if (!hasReceipt && reason.length < 5) return setError("اكتب سبب تأكيد الدفع بدون إيصال (5 أحرف على الأقل).");
              void run(() => postJson(`${base}/confirm-payment`, { received, ...(hasReceipt ? {} : { reason }) }), "تم قبول الدفع.");
            }}>قبول الدفع</Button>
            {referenceReview ? (
              <div className="flex w-full flex-wrap items-end gap-2 rounded-lg border border-amber-500/60 bg-amber-50 p-2 dark:bg-amber-950/30" data-testid="reference-review">
                <label className="flex flex-col text-xs font-bold text-amber-900 dark:text-amber-200">
                  ظهر الرقم المرجعي في عملية أخرى (حساب آخر أو خدمة أخرى). ماذا يُظهر كشف الحساب البنكي؟ (يُسجَّل)
                  <input value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} maxLength={500} className="mt-1 h-9 w-72 rounded-lg border bg-background px-2 text-sm font-normal text-foreground" data-testid="reference-review-note" />
                </label>
                <Button type="button" size="sm" variant="outline" disabled={busy || reviewNote.trim().length < 5} onClick={() => {
                  void run(() => postJson(`${base}/confirm-payment`, { received, referenceReviewNote: reviewNote.trim() }), "تم قبول الدفع بعد المراجعة، وسُجّلت الملاحظة.");
                }}>تأكيد بعد مراجعة الكشف</Button>
              </div>
            ) : null}
            {duplicateReference ? (
              <div className="flex w-full flex-wrap items-end gap-2 rounded-lg border border-amber-500/60 bg-amber-50 p-2 dark:bg-amber-950/30" data-testid="duplicate-reference-override">
                <label className="flex flex-col text-xs font-bold text-amber-900 dark:text-amber-200">
                  سبب التأكيد رغم تكرار الرقم المرجعي (للمدير فقط، يُسجَّل)
                  <input value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} maxLength={500} className="mt-1 h-9 w-72 rounded-lg border bg-background px-2 text-sm font-normal text-foreground" />
                </label>
                <Button type="button" size="sm" variant="outline" disabled={busy || overrideReason.trim().length < 5} onClick={() => {
                  void run(() => postJson(`${base}/confirm-payment`, { received, duplicateOverrideReason: overrideReason.trim() }), "تم قبول الدفع رغم تكرار المرجع، وسُجّل السبب.");
                }}>تأكيد رغم التكرار</Button>
              </div>
            ) : null}
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const reason = String(new FormData(event.currentTarget).get("reason") || "").trim();
                if (reason.length < 3) return setError("اكتب سبب رفض الإيصال.");
                void run(() => postJson(`${base}/reject-payment`, { reason }), "تم رفض الإيصال وإبلاغ العميل بالسبب.");
              }}
            >
              <label className="flex flex-col text-xs font-bold">سبب الرفض (يظهر للعميل)<input name="reason" data-testid="workflow-reject-reason" className="mt-1 h-9 w-64 rounded-lg border bg-background px-2 text-sm" /></label>
              <Button type="submit" size="sm" variant="outline" disabled={busy}>رفض الإيصال</Button>
            </form>
          </div>
        ) : null}
      </section>

      {only === "money" ? null : <>
      <section className="rounded-2xl border border-border p-4">
        <h4 className="font-black">التنفيذ</h4>
        {detail.executionStartedAt ? <p className="mt-1 text-sm">بدأ التنفيذ {new Date(detail.executionStartedAt).toLocaleString("ar")}{detail.executionNote ? ` — ${detail.executionNote}` : ""}</p> : null}
        {can("START_EXECUTION") ? (
          <form
            className="mt-2 flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const note = String(new FormData(event.currentTarget).get("note") || "").trim();
              void run(() => postJson(`${base}/start-execution`, { note: note || undefined }), "تم تسجيل بدء التنفيذ وإبلاغ العميل.");
            }}
          >
            <label className="flex flex-col text-xs font-bold">ملاحظة داخلية (اختيارية)<input name="note" maxLength={500} className="mt-1 h-9 w-64 rounded-lg border bg-background px-2 text-sm" /></label>
            <Button type="submit" size="sm" disabled={busy} data-testid="workflow-start-execution">تسجيل بدء التنفيذ</Button>
          </form>
        ) : !detail.executionStartedAt && detail.status !== "CLOSED" && detail.progress.blockers.length ? (
          <div className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3" data-testid="workflow-blockers">
            <p className="text-sm font-black text-amber-800">لا يمكن بدء التنفيذ بعد:</p>
            <ul className="mt-1 list-disc ps-5 text-xs text-amber-900">{detail.progress.blockers.map((b) => <li key={b.code + b.message}>{b.message}</li>)}</ul>
          </div>
        ) : null}
        {can("REVERT_EXECUTION") ? (
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const reason = String(new FormData(event.currentTarget).get("reason") || "").trim();
              if (reason.length < 5) return setError("اكتب سبب التصحيح (5 أحرف على الأقل).");
              void run(() => postJson(`${base}/execution/revert`, { reason }), "تم تصحيح بدء التنفيذ وتسجيل السبب.");
            }}
          >
            <label className="flex flex-col text-xs font-bold">تصحيح: سُجّل بدء التنفيذ بالخطأ — السبب<input name="reason" className="mt-1 h-9 w-64 rounded-lg border bg-background px-2 text-sm" /></label>
            <Button type="submit" size="sm" variant="outline" disabled={busy}>تصحيح</Button>
          </form>
        ) : null}
      </section>

      <section className="rounded-2xl border border-border p-4">
        <h4 className="font-black">الملفات النهائية</h4>
        {detail.deliverables.length ? (
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {detail.deliverables.map((d) => (
              <li key={d.id} data-deliverable={d.id} className="flex flex-wrap items-center gap-2">
                <a className="text-primary underline" href={`${API_URL}${base}/deliverables/${encodeURIComponent(d.id)}/file`} target="_blank" rel="noreferrer">{d.label}</a>
                {detail.progress.umrah && d.kind ? <span className="rounded-full bg-[#fab60d]/15 px-2 py-0.5 text-[11px] font-black text-[#8a6417]" data-kind={d.kind}>{UMRAH_KIND_LABEL[d.kind] || d.kind}</span> : null}
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${d.publishedAt ? "bg-emerald-500/10 text-emerald-700" : "bg-muted text-muted-foreground"}`}>{d.publishedAt ? "منشور للعميل" : "مسودة"}</span>
                {d.publishedAt ? <span className="text-[11px] font-bold text-muted-foreground" data-receipt-stage={d.customerConfirmedAt ? "CUSTOMER_CONFIRMED" : d.firstDownloadedAt ? "DOWNLOADED" : "SENT"}>{d.customerConfirmedAt ? "أكد العميل الاستلام" : d.firstDownloadedAt ? "نزّله العميل (لم يؤكد بعد)" : "لم ينزّله العميل بعد"}</span> : null}
                <span className="text-xs text-muted-foreground">يخص: {d.travelerIds.length ? d.travelerIds.map(nameOf).join("، ") : detail.travelers.length > 1 ? "غير مُسند" : "الطلب كاملًا"}</span>
                {!d.publishedAt && can("PUBLISH_DELIVERABLE") ? <Button type="button" size="sm" variant="outline" disabled={busy || Boolean(pendingPublish)} data-testid="deliverable-publish" onClick={() => {
                  const id = `draft:${d.id}`;
                  openPublishId.current = id;
                  setPendingPublish({ id, label: d.label, kind: d.kind || "GENERAL", travelerIds: d.travelerIds, previewUrl: null, mimeType: "", submit: () => postJson(`${base}/deliverables/${encodeURIComponent(d.id)}/publish`, {}) });
                  fetch(`${API_URL}${base}/deliverables/${encodeURIComponent(d.id)}/file`, { credentials: "include" })
                    .then(async (r) => { if (!r.ok) throw new Error(); const blob = await r.blob(); return { url: URL.createObjectURL(blob), type: blob.type }; })
                    .then(({ url, type }) => {
                      // This confirmation was closed or replaced meanwhile: drop the preview.
                      if (openPublishId.current !== id) { URL.revokeObjectURL(url); return; }
                      setPendingPublish((p) => (p?.id === id ? { ...p, previewUrl: url, mimeType: type } : p));
                    })
                    .catch(() => {
                      if (openPublishId.current !== id) return;
                      setPendingPublish(null);
                      setError("تعذر تحميل معاينة الملف؛ لا يُنشر ملف دون معاينته.");
                    });
                }}>نشر</Button> : null}
              </li>
            ))}
          </ul>
        ) : <p className="mt-1 text-sm text-muted-foreground">لا توجد ملفات بعد.</p>}
        {detail.travelers.length > 1 && detail.executionStartedAt && detail.progress.delivery.missingTravelerIds.length ? (
          <p className="mt-2 text-xs text-muted-foreground">بانتظار ملف منشور لـ: {detail.progress.delivery.missingTravelerIds.map(nameOf).join("، ")}</p>
        ) : null}
        {pendingPublish ? (
          <PublishConfirm
            pending={pendingPublish}
            detail={detail}
            busy={busy}
            onCancel={() => setPendingPublish(null)}
            onConfirm={() => {
              const pending = pendingPublish;
              void run(pending.submit, "تم نشر الملف للعميل.").then(() => { setPendingPublish(null); deliverableForm.current?.reset(); });
            }}
          />
        ) : null}
        {can("PREPARE_DELIVERABLE") ? (
          <form
            ref={deliverableForm}
            // Remount when the release conditions change, so "publish now"
            // reflects them (defaultChecked only applies on first render).
            key={`${detail.paymentStatus}-${detail.executionStartedAt ?? "none"}`}
            className="mt-3 flex flex-col gap-2"
            data-testid="workflow-deliverable"
            onSubmit={(event) => {
              event.preventDefault();
              const formEl = event.currentTarget;
              const form = new FormData(formEl);
              const file = form.get("file");
              const label = String(form.get("label") || "").trim();
              if (!(file instanceof File) || !file.size || label.length < 2) return setError("اكتب اسم الملف واختر الملف.");
              const travelerIds = form.getAll("travelerIds").map(String);
              const publish = form.get("publish") === "true";
              if (publish && detail.travelers.length > 1 && travelerIds.length === 0) return setError("حدّد المسافرين الذين يخصهم هذا الملف.");
              const data = new FormData();
              data.append("label", label);
              data.append("file", file);
              if (travelerIds.length) data.append("travelerIds", JSON.stringify(travelerIds));
              data.append("publish", publish ? "true" : "false");
              const kind = String(form.get("kind") || "");
              if (detail.progress.umrah && kind) data.append("kind", kind);
              const submit = () => call(`${base}/deliverables`, { method: "POST", body: data });
              if (publish) {
                // Published only after staff see the file and whom it is for.
                setPendingPublish({ id: `upload:${Date.now()}`, label, kind: detail.progress.umrah ? kind || "VISA" : "GENERAL", travelerIds, previewUrl: URL.createObjectURL(file), mimeType: file.type, submit });
                return;
              }
              void run(submit, "تم حفظ الملف مسودة.").then(() => formEl.reset());
            }}
          >
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col text-xs font-bold">اسم الملف<input name="label" maxLength={120} className="mt-1 h-9 w-56 rounded-lg border bg-background px-2 text-sm" /></label>
              {detail.progress.umrah ? (
                <label className="flex flex-col text-xs font-bold">نوع الملف
                  <select name="kind" defaultValue="VISA" className="mt-1 h-9 rounded-lg border bg-background px-2 text-sm" data-testid="deliverable-kind">
                    <option value="VISA">تأشيرة معتمر</option>
                    {detail.progress.umrah.servicesIncluded ? <option value="SERVICE">مستند خدمة (تذاكر، سكن، تنقل)</option> : null}
                  </select>
                </label>
              ) : null}
              <label className="flex flex-col text-xs font-bold">الملف<input name="file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="mt-1 text-xs" /></label>
            </div>
            {detail.travelers.length > 1 ? (
              <fieldset className="flex flex-wrap gap-3 text-xs">
                <legend className="font-bold">يخص المسافرين (ملف مشترك: اختر كل من يغطيهم)</legend>
                {detail.travelers.map((t) => <label key={t.id} className="flex items-center gap-1"><input type="checkbox" name="travelerIds" value={t.id} /> {t.fullName}</label>)}
              </fieldset>
            ) : null}
            <label className="flex items-center gap-2 text-xs font-bold">
              <input type="checkbox" name="publish" value="true" defaultChecked={can("PUBLISH_DELIVERABLE") || (detail.paymentStatus === "CONFIRMED" && Boolean(detail.executionStartedAt))} disabled={!(detail.paymentStatus === "CONFIRMED" && detail.executionStartedAt)} />
              نشره للعميل الآن (بعد قبول الدفع وبدء التنفيذ؛ وإلا يُحفظ مسودة)
            </label>
            <div><Button type="submit" size="sm" disabled={busy || Boolean(pendingPublish)}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}رفع</Button></div>
          </form>
        ) : null}
      </section>

      <section className="rounded-2xl border border-border p-4">
        <h4 className="font-black">إغلاق الطلب</h4>
        {!can("COMPLETE") && detail.status !== "CLOSED" && (detail.progress.completionBlockers ?? []).length ? (
          <div className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3" data-testid="workflow-completion-blockers">
            <p className="text-sm font-black text-amber-800">لا يمكن الإغلاق كمكتمل بعد:</p>
            <ul className="mt-1 list-disc ps-5 text-xs text-amber-900">{(detail.progress.completionBlockers ?? []).map((b) => <li key={b.code + b.message}>{b.message}</li>)}</ul>
            <p className="mt-1 text-[11px] text-amber-800/80">المهام تُنجز من تبويب «المهام».</p>
          </div>
        ) : null}
        {can("COMPLETE") ? <Button type="button" size="sm" disabled={busy} className="mt-2" data-testid="workflow-complete" onClick={() => void run(() => call(`${base}/status`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "CLOSED", outcome: "COMPLETED" }) }), "تم إغلاق الطلب كمكتمل.")}>إغلاق كمكتمل</Button> : null}
        {can("CLOSE") ? (
          <form
            className="mt-2 flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const outcomeNote = String(form.get("outcomeNote") || "").trim();
              void run(() => call(`${base}/status`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "CLOSED", outcome: form.get("outcome"), outcomeNote: outcomeNote || undefined }) }), "تم إغلاق الطلب.");
            }}
          >
            <label className="flex flex-col text-xs font-bold">النتيجة<select name="outcome" className="mt-1 h-9 rounded-lg border bg-background px-2 text-sm"><option value="CANCELLED">ملغي</option><option value="REJECTED">مرفوض</option></select></label>
            <label className="flex flex-col text-xs font-bold">ملاحظة{detail.paymentStatus === "CONFIRMED" ? " (إلزامية بعد الدفع: كيف يُعالج المبلغ)" : ""}<input name="outcomeNote" maxLength={2000} className="mt-1 h-9 w-64 rounded-lg border bg-background px-2 text-sm" /></label>
            <Button type="submit" size="sm" variant="outline" disabled={busy}>إغلاق</Button>
          </form>
        ) : null}
        {can("REOPEN") ? (
          <form
            className="mt-2 flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const reason = String(new FormData(event.currentTarget).get("reason") || "").trim();
              if (reason.length < 5) return setError("اكتب سبب إعادة الفتح (5 أحرف على الأقل).");
              void run(() => call(`${base}/status`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "CONTACTED", reason }) }), "تم إعادة فتح الطلب.");
            }}
          >
            <label className="flex flex-col text-xs font-bold">إعادة الفتح — السبب (إلزامي، يُسجَّل)<input name="reason" className="mt-1 h-9 w-64 rounded-lg border bg-background px-2 text-sm" /></label>
            <Button type="submit" size="sm" variant="outline" disabled={busy}>إعادة فتح</Button>
          </form>
        ) : null}
        {detail.status === "CLOSED" && !can("REOPEN") ? <p className="mt-1 text-xs text-muted-foreground">إعادة الفتح من صلاحيات الإدارة.</p> : null}
      </section>
      </>}
    </div>
  );
}
