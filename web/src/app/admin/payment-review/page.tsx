"use client";
/* eslint-disable react-hooks/set-state-in-effect -- initial queue data loading synchronizes with the API. */

import { DeskChoices, DeskSearch, deskMatches } from "@/components/admin/desk-controls";
import * as React from "react";
import Link from "next/link";
import { CheckCircle2, CreditCard, ExternalLink, FileText, RefreshCw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdminShell } from "@/components/admin/admin-shell";
import { API_URL } from "@/lib/api-url";
import { ReceiptReadingNote, ReceivedAmountFields, receivedProblem, type ReceiptReading, type Received } from "@/components/admin/received-amount";

type Item = {
  source: string;
  id: string;
  reference: string;
  customerName: string;
  phone: string;
  service: string;
  status: string;
  paymentStatus: string;
  amount: string | number | null;
  currency: string | null;
  updatedAt: string;
  pendingPayment?: { ownSubmission?: boolean; count?: number; id: string; amount: string | number; currency: string | null } | null;
  receiptDocumentId?: string | null;
  // No current receipt (transfer only declared): confirming needs a reason.
  needsConfirmReason?: boolean;
  // What the customer says they transferred and where (validated at upload).
  transferClaim?: { kind: string; payAmount: string | number; payCurrency: string; rate?: string | number | null; accountChosen: boolean; bankName?: string | null; accountNumber?: string | null; reference?: string | null; reading?: ReceiptReading } | null;
};

type Payload = { items: Item[] };

function formatAmount(amount: string | number | null | undefined, currency: string | null | undefined) {
  if (amount == null) return "—";
  return `${Number(amount).toLocaleString("en-US")} ${currency || ""}`.trim();
}

export default function PaymentReviewPage() {
  const [query, setQuery] = React.useState("");
  const [queue, setQueue] = React.useState("all");
  const [loaded, setLoaded] = React.useState(false);
  const [items, setItems] = React.useState<Item[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [workingId, setWorkingId] = React.useState<string | null>(null);
  const [rejectingId, setRejectingId] = React.useState<string | null>(null);
  const [confirmReasons, setConfirmReasons] = React.useState<Record<string, string>>({});
  const [received, setReceived] = React.useState<Record<string, Received>>({});
  const [references, setReferences] = React.useState<Record<string, string>>({});
  const [rejectReason, setRejectReason] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${API_URL}/dashboard/operations`, { credentials: "include" });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.success) throw new Error(payload?.message || "تعذر تحميل الدفعات");
      const data = payload.data as Payload;
      setLoaded(true);
      setItems(
        (data.items || []).filter(
          (item) => (item.source === "contact_request" && item.paymentStatus === "UNDER_REVIEW") || (item.source === "order" && item.pendingPayment),
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تحميل الدفعات");
    } finally {
      setLoading(false);
    }
  }

  const receivedOf = (item: Item): Received => received[item.id] || { amount: "", currency: item.transferClaim?.payCurrency || item.currency || "SDG" };

  async function confirmPayment(item: Item) {
    const reason = (confirmReasons[item.id] || "").trim();
    if (item.source === "contact_request" && item.needsConfirmReason && reason.length < 5) {
      setError("لا يوجد إيصال تحويل لهذا الطلب. اكتب سبب تأكيد الدفع بدون إيصال (5 أحرف على الأقل).");
      return;
    }
    // The server compares this with what was owed; a difference opens a case
    // in «التسويات المالية» and confirms nothing.
    const arrived = item.source === "contact_request" ? receivedOf(item) : null;
    const problem = arrived ? receivedProblem(arrived) : null;
    if (problem) {
      setError(problem);
      return;
    }
    setWorkingId(item.id);
    setMessage("");
    setError("");
    try {
      const endpoint =
        item.source === "order" && item.pendingPayment
          ? `${API_URL}/payments/${encodeURIComponent(item.pendingPayment.id)}/confirm`
          : `${API_URL}/contact-requests/${encodeURIComponent(item.id)}/confirm-payment`;
      const response = await fetch(endpoint, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(arrived ? { received: arrived, ...(reason ? { reason } : {}), ...(references[item.id]?.trim() ? { transferReference: references[item.id].trim() } : {}) } : {}) });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.success) {
        // The receipt changed since this list loaded (e.g. rejected): reload
        // so the reason field shows, keeping the server's message.
        if (payload?.code === "RECEIPT_OR_REASON_REQUIRED" || payload?.code === "PAYMENT_AMOUNT_MISMATCH") await load();
        throw new Error(`${payload?.message || "تعذر تأكيد الدفع"}${["DUPLICATE_TRANSFER_REFERENCE", "TRANSFER_REFERENCE_NEEDS_REVIEW"].includes(payload?.code) ? " يُحسم من «فتح الطلب» ← السعر والدفع." : ""}`);
      }
      setMessage(`تم تأكيد الدفع للطلب ${item.reference}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تأكيد الدفع");
    } finally {
      setWorkingId(null);
    }
  }

  async function rejectPayment(item: Item) {
    const isContactRequest = item.source === "contact_request";
    if (!isContactRequest && !item.pendingPayment) return;
    if (!rejectReason.trim()) {
      setError("يرجى كتابة سبب الرفض");
      return;
    }
    setWorkingId(item.id);
    setMessage("");
    setError("");
    try {
      // A customer request's receipt is rejected on the request itself (it
      // returns to "awaiting transfer" and the customer sees the reason).
      const endpoint = isContactRequest
        ? `${API_URL}/contact-requests/${encodeURIComponent(item.id)}/reject-payment`
        : `${API_URL}/payments/${encodeURIComponent(item.pendingPayment!.id)}/reject`;
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.success) throw new Error(payload?.message || "تعذر رفض الدفعة");
      setMessage(`تم رفض الدفعة على الطلب ${item.reference}`);
      setRejectingId(null);
      setRejectReason("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر رفض الدفعة");
    } finally {
      setWorkingId(null);
    }
  }

  React.useEffect(() => { void load(); }, []);

  const scoped = items.filter(item => deskMatches(query, [item.reference, item.customerName, item.service, item.phone]));
  const queues = [
    {key: "all", label: "كل الدفعات", match: () => true},
    {key: "receipt", label: "بإيصال مرفق", match: (item: Item) => Boolean(item.receiptDocumentId)},
    {key: "reason", label: "تحتاج سبب التأكيد", match: (item: Item) => Boolean(item.needsConfirmReason)},
    {key: "order", label: "طلبات مباشرة", match: (item: Item) => item.source === "order"},
  ];
  const visible = scoped.filter(queues.find(option => option.key === queue)?.match ?? (() => true));
  return <AdminShell>
    <main className="min-h-screen bg-section py-5">
      <div className="mx-auto max-w-[1560px] px-4 sm:px-6 lg:px-8">
        <div className="nh-desk-panel flex flex-wrap items-center justify-between gap-4 bg-card">
          <div>
            <p className="text-xs font-bold text-muted-foreground">المركز المالي</p>
            <h1 className="mt-1 text-2xl font-black sm:text-3xl">مراجعة الدفعات</h1>
            <p className="mt-2 text-sm leading-7 text-muted-foreground">طلبات التواصل والطلبات التي أعلن أصحابها عن التحويل وتحتاج تأكيد الموظف أو المحاسب.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => void load()} disabled={loading || workingId !== null}><RefreshCw className={loading ? "size-4 animate-spin" : "size-4"} />تحديث</Button>
            <Button asChild variant="outline"><Link href="/admin/transfers">سجل التحويلات</Link></Button>
            <Button asChild variant="outline"><Link href="/admin/ledger">الدفتر المالي</Link></Button>
            <Button asChild variant="outline"><Link href="/admin/invoices">الفواتير والتسويات</Link></Button>
            <Button asChild variant="gold"><Link href="/admin">مركز العمليات</Link></Button>
          </div>
        </div>

        {message ? <div className="mt-5 flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold text-emerald-700"><CheckCircle2 className="size-5" />{message}</div> : null}
        {error ? <div className="mt-5 rounded-2xl border border-destructive/20 bg-destructive/5 p-4 text-sm font-bold text-destructive">{error}</div> : null}

        <section className="mt-4 grid min-w-0 grid-cols-1 gap-4 rounded-2xl border border-border bg-card p-3 shadow-sm sm:p-5">
          <DeskSearch label="بحث بالعميل أو الهاتف أو الخدمة أو المرجع" value={query} change={setQuery} />
          <DeskChoices label="قوائم الدفعات" value={queue} change={setQueue} options={queues.map(({key,label,match}) =>
            ({key,label,count:loaded && !loading ? scoped.filter(match).length : undefined}))} />
          {loaded && !loading && <p role="status" className="text-sm text-muted-foreground">عرض {visible.length} من {items.length} دفعة</p>}
          {loaded && !loading && !visible.length && items.length > 0 &&
            <button type="button" className="min-h-11 text-sm font-bold text-primary" onClick={() => { setQuery(""); setQueue("all"); }}>لا توجد نتائج مطابقة. عرض كل الدفعات</button>}
          {loading ? <div className="py-10 text-center text-sm text-muted-foreground">جاري تحميل الدفعات...</div> : null}
          {loaded && !loading && items.length === 0 ? <div className="py-10 text-center font-semibold text-emerald-700">لا توجد دفعات بانتظار المراجعة.</div> : null}
          <div className="grid gap-4">
            {visible.map((item) => (
              <article key={`${item.source}-${item.id}`} className="nh-desk-card min-w-0 rounded-2xl border border-border bg-background p-4 [overflow-wrap:anywhere] sm:p-5">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex items-start gap-3">
                    <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-700"><CreditCard className="size-5" /></div>
                    <div>
                      <div className="font-black">{item.customerName}</div>
                      <div className="mt-1 text-xs text-muted-foreground">{item.service} · {item.reference}</div>
                      <div className="mt-2 text-sm font-bold">{item.pendingPayment ? formatAmount(item.pendingPayment.amount, item.pendingPayment.currency) : formatAmount(item.amount, item.currency)}</div>
                      {(item.pendingPayment?.count ?? 0) > 1 && <div className="text-xs">دفعات بانتظار المراجعة لهذا الطلب · {item.pendingPayment?.count}</div>}
                      {item.pendingPayment?.ownSubmission && <div className="text-xs font-bold text-amber-800">أدخلتَ هذه الدفعة. يلزم مراجع آخر للتأكيد أو الرفض.</div>}
                      {item.transferClaim ? (
                        <div className="mt-1 text-xs font-bold text-amber-800" data-testid="payment-transfer-claim">
                          {item.transferClaim.kind === "SDG_EQUIVALENT"
                            ? `المحوَّل حسب العميل: ${formatAmount(item.transferClaim.payAmount, item.transferClaim.payCurrency)} (المقابل المثبّت على الفاتورة بسعر ${item.transferClaim.rate ?? "—"})`
                            : `المتوقع: ${formatAmount(item.transferClaim.payAmount, item.transferClaim.payCurrency)}`}
                          {item.transferClaim.accountChosen && item.transferClaim.bankName ? ` · إلى ${item.transferClaim.bankName}` : " · لم يحدد العميل الحساب"}
                          {item.transferClaim.accountNumber ? <span dir="ltr"> {item.transferClaim.accountNumber}</span> : null}
                        </div>
                      ) : null}
                      <ReceiptReadingNote reading={item.transferClaim?.reading} reference={item.transferClaim?.reference} />
                      <div className="mt-1 text-xs text-muted-foreground" dir="ltr">{item.phone}</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="gold" onClick={() => void confirmPayment(item)} disabled={workingId !== null || loading || item.pendingPayment?.ownSubmission}>
                      <CheckCircle2 className="size-4" />{workingId === item.id ? "جارٍ التأكيد..." : "تأكيد الدفع"}
                    </Button>
                    {item.pendingPayment || item.source === "contact_request" ? (
                      <Button type="button" variant="outline" className="text-destructive" disabled={loading || workingId !== null || item.pendingPayment?.ownSubmission} onClick={() => { setRejectingId(rejectingId === item.id ? null : item.id); setRejectReason(""); }}>
                        <XCircle className="size-4" />رفض
                      </Button>
                    ) : null}
                    {item.source === "contact_request" && item.receiptDocumentId ? (
                      <Button asChild type="button" variant="outline">
                        <a
                          href={`${API_URL}/contact-requests/${encodeURIComponent(item.id)}/documents/${encodeURIComponent(item.receiptDocumentId)}/file`}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="payment-receipt-link"
                        >
                          <FileText className="size-4" />إشعار التحويل
                        </a>
                      </Button>
                    ) : null}
                    <Button asChild type="button" variant="outline">
                      <Link href={item.source === "order" ? `/admin/tools/orders?id=${encodeURIComponent(item.id)}` : `/admin/cases?requestId=${encodeURIComponent(item.id)}`}><ExternalLink className="size-4" />فتح الطلب</Link>
                    </Button>
                  </div>
                </div>
                {item.source === "contact_request" ? (
                  <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-4">
                    {item.receiptDocumentId ? (
                      <label className="flex flex-col gap-1 text-xs font-bold">
                        الرقم المرجعي في كشف البنك
                        <input data-testid="bank-reference" dir="ltr" maxLength={80} value={references[item.id] ?? item.transferClaim?.reference ?? ""} onChange={(e) => setReferences((current) => ({ ...current, [item.id]: e.target.value }))}
                          className="h-10 w-52 rounded-lg border border-border bg-background px-3 text-sm font-normal" />
                      </label>
                    ) : null}
                    <ReceivedAmountFields idPrefix={item.id} value={receivedOf(item)} onChange={(value) => setReceived((current) => ({ ...current, [item.id]: value }))} />
                  </div>
                ) : null}
                {item.source === "contact_request" && item.needsConfirmReason ? (
                  <div className="mt-4 border-t border-border pt-4">
                    <label className="flex flex-col gap-1 text-xs font-bold text-amber-800">
                      لا يوجد إيصال تحويل. سبب التأكيد بدون إيصال (يُسجَّل في السجل)
                      <input
                        value={confirmReasons[item.id] || ""}
                        onChange={(e) => setConfirmReasons((current) => ({ ...current, [item.id]: e.target.value }))}
                        placeholder="مثال: تمت المطابقة مع كشف البنك"
                        maxLength={500}
                        data-testid="payment-confirm-reason"
                        className="h-11 rounded-xl border border-border bg-background px-3 text-sm font-normal text-foreground outline-none focus:border-primary"
                      />
                    </label>
                  </div>
                ) : null}
                {rejectingId === item.id ? (
                  <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4 sm:flex-row">
                    <input
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="سبب رفض الدفعة (سيصل للعميل)"
                      className="h-11 flex-1 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:border-primary"
                    />
                    <Button type="button" variant="outline" className="text-destructive" onClick={() => void rejectPayment(item)} disabled={workingId !== null || loading || item.pendingPayment?.ownSubmission}>
                      {workingId === item.id ? "جارٍ الرفض..." : "تأكيد الرفض"}
                    </Button>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        </section>
      </div>
    </main>
  </AdminShell>;
}
