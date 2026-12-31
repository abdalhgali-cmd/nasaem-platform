"use client";

// Finance: transfers that do not match what was owed, issued invoices with
// corrected copies, and the authorised signature (administrators).

import * as React from "react";
import { FileText, Loader2, PenLine, Scale, Search } from "lucide-react";
import { API_URL } from "@/lib/api-url";
import { adminRequest } from "@/lib/admin-api";
import { btn, Card, cx, Notice } from "@/components/admin/operations/ops-ui";

type Reconciliation = { id: string; contactRequestId: string; kind: string; kindLabel: string; expectedAmount: string; expectedCurrency: string; receivedAmount: string | null; receivedCurrency: string | null; note: string | null; createdAt: string; contactRequest: { name: string; service: string | null } };
type Invoice = { id: string; receiptNo: string; orderReference: string | null; customerName: string; serviceName: string; amount: string; currency: string; paidAt: string; corrections: { version: number; customerName: string; serviceName: string; reason: string }[] };
type Say = (tone: "error" | "success", text: string) => void;

const money = (amount: string | null, currency: string | null) => (amount === null ? "—" : `${Number(amount).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${currency ?? ""}`);
const field = "h-10 rounded-lg border border-border bg-background px-3 text-sm";
const failure = (error: unknown) => (error instanceof Error ? error.message : "تعذر إتمام العملية");

export function InvoicesManager() {
  const [notice, setNotice] = React.useState<{ tone: "error" | "success"; text: string } | null>(null);
  const say = React.useCallback<Say>((tone, text) => setNotice({ tone, text }), []);
  return (
    <div className="mx-auto max-w-[1560px] space-y-4 px-4 pb-6 sm:px-6 lg:px-8">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div id="finance-settlements" className="scroll-mt-20"><Reconciliations say={say} /></div>
      <div id="finance-invoices" className="scroll-mt-20"><Invoices say={say} /></div>
      <Signature say={say} />
    </div>
  );
}

function Reconciliations({ say }: { say: Say }) {
  const [rows, setRows] = React.useState<Reconciliation[] | null>(null);
  const load = React.useCallback(() => adminRequest<{ data: Reconciliation[] }>("/finance/reconciliations").then((p) => setRows(p.data)).catch((e) => say("error", failure(e))), [say]);
  React.useEffect(() => { void load(); }, [load]);
  return (
    <Card title="التسويات المالية" icon={<Scale className="size-4" aria-hidden="true" />}>
      <div className="p-5" data-testid="reconciliations">
        <p className="text-sm text-muted-foreground">تحويلات لا تطابق المطلوب. لا يُقبل سداد ناقص، ولا يُؤكَّد الدفع قبل التسوية.</p>
        {rows === null ? <Loader2 className="mt-4 size-5 animate-spin" aria-label="جارٍ التحميل" /> : rows.length === 0 ? <p className="mt-4 text-sm font-bold">لا توجد حالات مفتوحة.</p> : (
          <ul className="mt-4 divide-y divide-border">
            {rows.map((row) => <ReconciliationRow key={row.id} row={row} onDone={(text) => { say("success", text); void load(); }} onError={(text) => say("error", text)} />)}
          </ul>
        )}
      </div>
    </Card>
  );
}

function ReconciliationRow({ row, onDone, onError }: { row: Reconciliation; onDone: (text: string) => void; onError: (text: string) => void }) {
  const [note, setNote] = React.useState("");
  const [notReceived, setNotReceived] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  async function resolve(resolution: string, text: string) {
    if (note.trim().length < 5) return onError("اكتب ما تحققت منه (5 أحرف على الأقل).");
    setBusy(true);
    try {
      await adminRequest(`/contact-requests/${row.contactRequestId}/reconciliations/${row.id}/resolve`, { method: "POST", body: JSON.stringify({ resolution, note: note.trim(), ...(resolution === "RETURN_TO_CUSTOMER" ? { notReceived } : {}) }) });
      onDone(text);
    } catch (error) {
      onError(failure(error));
      setBusy(false);
    }
  }
  return (
    <li className="py-4 text-sm" data-testid="reconciliation-row">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a className="font-bold text-primary hover:underline" href={`/admin/cases?requestId=${encodeURIComponent(row.contactRequestId)}`}>{row.contactRequest.name}</a>
        <span className="rounded-md bg-[var(--nh-warning-soft)] px-2 py-1 text-xs font-bold text-[var(--nh-warning-ink)]">{row.kindLabel}</span>
      </div>
      <p className="mt-1 text-muted-foreground">{row.contactRequest.service} · المطلوب <bdi>{money(row.expectedAmount, row.expectedCurrency)}</bdi> · المستلم <bdi>{money(row.receivedAmount, row.receivedCurrency)}</bdi></p>
      {row.note ? <p className="mt-1">{row.note}</p> : null}
      <label className="mt-3 block text-xs font-bold">نتيجة التحقق (تُسجَّل، وتظهر للعميل عند الإعادة)
        <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className={cx(field, "mt-1 block w-full max-w-xl")} />
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} className={cx(btn.base, btn.primary, btn.sm)} onClick={() => void resolve("VERIFIED_FULL", "سُجّل أن المبلغ وصل كاملًا. أكّد الدفع من «مراجعة الدفعات».")}>وصل المبلغ كاملًا</button>
        {row.kind === "OVERPAID" ? <button type="button" disabled={busy} className={cx(btn.base, btn.secondary, btn.sm)} onClick={() => void resolve("OVERPAID_ACCEPTED", "قُبل المبلغ المطلوب، والزيادة مسجلة لإعادتها.")}>قبول المطلوب وإعادة الزيادة</button> : null}
        <button type="button" disabled={busy} className={cx(btn.base, btn.secondary, btn.sm)} onClick={() => void resolve("RETURN_TO_CUSTOMER", "أُعيد الإيصال للعميل مع السبب.")}>إعادة للعميل</button>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={notReceived} onChange={(e) => setNotReceived(e.target.checked)} />لم يصل أي مبلغ (يُحسب سعر الصرف من جديد)</label>
      </div>
    </li>
  );
}

function Invoices({ say }: { say: Say }) {
  const [search, setSearch] = React.useState("");
  const [rows, setRows] = React.useState<Invoice[]>([]);
  const [correcting, setCorrecting] = React.useState<string | null>(null);
  const load = React.useCallback((term: string) => adminRequest<{ data: Invoice[] }>(`/finance/invoices?limit=30&search=${encodeURIComponent(term)}`).then((p) => setRows(p.data)).catch((e) => say("error", failure(e))), [say]);
  React.useEffect(() => { void load(""); }, [load]);
  async function correct(event: React.FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) || "").trim() || undefined;
    try {
      await adminRequest(`/finance/invoices/${id}/corrections`, { method: "POST", body: JSON.stringify({ customerName: text("customerName"), serviceName: text("serviceName"), reason: text("reason") }) });
      say("success", "صدرت نسخة مصححة. الأصل محفوظ كما هو.");
      setCorrecting(null);
      void load(search);
    } catch (error) {
      say("error", failure(error));
    }
  }
  return (
    <Card title="الفواتير الصادرة" icon={<FileText className="size-4" aria-hidden="true" />}>
      <div className="p-5" data-testid="invoices">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void load(search); }}>
          <input aria-label="بحث في الفواتير" placeholder="رقم الفاتورة أو العميل أو الطلب" value={search} onChange={(e) => setSearch(e.target.value)} className={cx(field, "min-w-0 flex-1")} />
          <button type="submit" className={cx(btn.base, btn.secondary, btn.md)}><Search aria-hidden="true" />بحث</button>
        </form>
        {rows.length === 0 ? <p className="mt-4 text-sm text-muted-foreground">لا توجد فواتير مطابقة.</p> : (
          <ul className="mt-4 divide-y divide-border">
            {rows.map((row) => {
              const latest = row.corrections.at(-1);
              return (
                <li key={row.id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span><bdi dir="ltr" className="font-bold">{row.receiptNo}</bdi> · {latest?.customerName ?? row.customerName} · {latest?.serviceName ?? row.serviceName}</span>
                    <bdi className="font-bold">{money(row.amount, row.currency)}</bdi>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <a className={cx(btn.base, btn.secondary, btn.sm)} href={`${API_URL}/finance/invoices/${row.id}/file`}>تنزيل</a>
                    {latest ? <a className={cx(btn.base, btn.ghost, btn.sm)} href={`${API_URL}/finance/invoices/${row.id}/file?original=true`}>الأصل قبل التصحيح</a> : null}
                    <button type="button" className={cx(btn.base, btn.ghost, btn.sm)} aria-expanded={correcting === row.id} onClick={() => setCorrecting(correcting === row.id ? null : row.id)}>تصحيح الاسم</button>
                  </div>
                  {latest ? <p className="mt-1 text-xs text-muted-foreground">نسخة مصححة رقم {latest.version}: {latest.reason}</p> : null}
                  {correcting === row.id ? (
                    <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => void correct(e, row.id)}>
                      <label className="text-xs font-bold">اسم العميل<input name="customerName" defaultValue={latest?.customerName ?? row.customerName} className={cx(field, "mt-1 block")} /></label>
                      <label className="text-xs font-bold">الخدمة<input name="serviceName" defaultValue={latest?.serviceName ?? row.serviceName} className={cx(field, "mt-1 block")} /></label>
                      <label className="text-xs font-bold">سبب التصحيح<input name="reason" required minLength={5} className={cx(field, "mt-1 block")} /></label>
                      <button type="submit" className={cx(btn.base, btn.primary, btn.md)}>إصدار نسخة مصححة</button>
                    </form>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}

// Administrators only: other roles get 403 and see nothing.
function Signature({ say }: { say: Say }) {
  const [value, setValue] = React.useState<{ uploaded: boolean; signerName: string | null } | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { adminRequest<{ data: { uploaded: boolean; signerName: string | null } }>("/finance/invoice-signature").then((p) => setValue(p.data)).catch(() => setValue(null)); }, []);
  if (!value) return null;
  async function send(init: RequestInit, text: string) {
    setBusy(true);
    try {
      const response = await fetch(`${API_URL}/finance/invoice-signature`, { credentials: "include", ...init });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.success) throw new Error(payload?.message || "تعذر حفظ التوقيع");
      setValue(payload.data);
      say("success", text);
    } catch (error) {
      say("error", failure(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="التوقيع المعتمد على الفواتير" icon={<PenLine className="size-4" aria-hidden="true" />}>
      <form className="flex flex-wrap items-end gap-3 p-5 text-sm" data-testid="invoice-signature" onSubmit={(e) => { e.preventDefault(); void send({ method: "PUT", body: new FormData(e.currentTarget) }, "حُفظ التوقيع. يظهر على الفواتير الجديدة فقط."); }}>
        <p className="w-full text-muted-foreground">{value.uploaded ? `التوقيع الحالي: ${value.signerName}` : "لا يوجد توقيع مرفوع؛ تصدر الفواتير بخط توقيع فارغ."}</p>
        <label className="text-xs font-bold">اسم صاحب التوقيع<input name="signerName" required maxLength={120} className={cx(field, "mt-1 block")} /></label>
        <label className="text-xs font-bold">صورة التوقيع (PNG أو JPG)<input name="file" type="file" required accept="image/png,image/jpeg" className="mt-1 block text-sm" /></label>
        <button type="submit" disabled={busy} className={cx(btn.base, btn.primary, btn.md)}>حفظ التوقيع</button>
        {value.uploaded ? <button type="button" disabled={busy} className={cx(btn.base, btn.secondary, btn.md)} onClick={() => void send({ method: "DELETE" }, "أُزيل التوقيع.")}>إزالة</button> : null}
      </form>
    </Card>
  );
}
