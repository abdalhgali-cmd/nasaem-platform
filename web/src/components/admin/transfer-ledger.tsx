"use client";

// Every bank transfer presented to the agency (backend transfer-ledger.js):
// its reference, what the receipt's picture says and where else the same
// transfer appeared. Read only; payments are decided in «مراجعة الدفعات».
import * as React from "react";
import Link from "next/link";
import { Loader2, Search } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { DeskChoices } from "@/components/admin/desk-controls";
import { Notice, btn, cx } from "@/components/admin/operations/ops-ui";
import { ReceiptReadingNote, type ReceiptReading } from "@/components/admin/received-amount";

type Use = { source: string; parentId: string; number: string; status: string; sameFile: boolean };
type Row = { source: "CONTACT_REQUEST" | "ORDER"; id: string; parentId: string; number: string; customer: string | null; service: string | null; reference: string | null; amount: string | null; currency: string | null; bank: string; status: string; statusLabel: string; createdAt: string; reading: ReceiptReading; usedElsewhere: Use[] };
type Page = { data: Row[]; meta: { page: number; totalPages: number; total: number } };

const open = (source: string, id: string) => (source === "ORDER" ? `/admin/tools/orders?id=${encodeURIComponent(id)}` : `/admin/cases?requestId=${encodeURIComponent(id)}&tab=money`);
const when = (value: string) => new Date(value).toLocaleString("ar-EG-u-nu-latn", { timeZone: "Africa/Khartoum", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const TONE: Record<string, string> = { CONFIRMED: "bg-[var(--nh-success-soft)] text-[var(--nh-success-ink)]", REJECTED: "bg-[var(--nh-danger-soft)] text-[var(--nh-danger-ink)]", UNDER_REVIEW: "bg-[var(--nh-warning-soft)] text-[var(--nh-warning-ink)]" };

export function TransferLedger() {
  const [view, setView] = React.useState("ALL");
  const [term, setTerm] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [data, setData] = React.useState<Page | null>(null);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let current = true;
    const query = new URLSearchParams({ page: String(page), limit: "30", ...(search ? { search } : {}), ...(view === "DUPLICATES" ? { duplicates: "1" } : view === "ALL" ? {} : { status: view }) });
    adminRequest<Page>(`/finance/transfers?${query}`)
      .then((payload) => { if (current) { setData(payload); setError(""); } })
      .catch((err) => { if (current) setError(err instanceof Error ? err.message : "تعذر تحميل السجل"); });
    return () => { current = false; };
  }, [page, search, view]);

  return (
    <div className="mx-auto grid max-w-[1560px] gap-4 px-4 py-6 sm:px-6 lg:px-8" data-testid="transfer-ledger">
      {error ? <Notice tone="error">{error}</Notice> : null}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(term.trim()); }}>
        <input aria-label="بحث في التحويلات" placeholder="الرقم المرجعي أو العميل أو رقم الطلب" value={term} onChange={(e) => setTerm(e.target.value)} className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-sm" />
        <button type="submit" className={cx(btn.base, btn.primary, btn.md)}><Search aria-hidden="true" />بحث</button>
      </form>
      <DeskChoices label="تصفية التحويلات" value={view} change={(next) => { setPage(1); setView(next); }} options={[{ key: "ALL", label: "الكل" }, { key: "UNDER_REVIEW", label: "قيد المراجعة" }, { key: "DUPLICATES", label: "مستخدم أكثر من مرة" }, { key: "CONFIRMED", label: "مؤكد" }, { key: "REJECTED", label: "مرفوض" }]} />
      {!data ? (error ? null : <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" />) : (
        <ul className="divide-y divide-border rounded-[14px] border border-border bg-card">
          {!data.data.length ? <li className="p-6 text-center text-sm text-muted-foreground">لا تحويلات مطابقة.</li> : null}
          {data.data.map((row) => (
            <li key={row.id} className="grid gap-2 px-4 py-3 text-sm md:grid-cols-[1.4fr_1.2fr_1.6fr] md:items-start" data-testid="transfer-row">
              <span className="min-w-0"><Link href={open(row.source, row.parentId)} className="font-bold text-primary hover:underline">{row.customer || "بدون اسم"}</Link>
                <span className="block text-xs text-muted-foreground">{row.service ? `${row.service} · ` : ""}<bdi dir="ltr">{row.number}</bdi> · {when(row.createdAt)}</span></span>
              <span><bdi dir="ltr" className="font-bold">{row.amount ? `${Number(row.amount).toLocaleString("en-US")} ${row.currency ?? ""}` : "—"}</bdi>
                <span className="block text-xs text-muted-foreground">المرجع: {row.reference ? <bdi dir="ltr">{row.reference}</bdi> : "غير مسجل"}{row.bank ? ` · ${row.bank}` : ""}</span></span>
              <span><span className={cx("inline-block rounded-md px-2 py-0.5 text-xs font-bold", TONE[row.status])}>{row.statusLabel}</span>
                {row.usedElsewhere.length ? <span className="mt-1 block text-xs font-bold text-[var(--nh-danger-ink)]" data-testid="transfer-duplicate">{row.usedElsewhere.some((u) => u.sameFile) ? "الإشعار نفسه" : "المرجع نفسه"} في: {row.usedElsewhere.map((use, i) => <React.Fragment key={`${use.parentId}${i}`}>{i ? "، " : ""}<Link className="underline" href={open(use.source, use.parentId)}><bdi dir="ltr">{use.number}</bdi></Link></React.Fragment>)}</span> : null}
                <ReceiptReadingNote reading={row.reading} reference={row.reference} /></span>
            </li>
          ))}
        </ul>
      )}
      {data && data.meta.totalPages > 1 ? <div className="flex items-center gap-3 text-sm"><button type="button" className={cx(btn.base, btn.secondary, btn.sm)} disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</button>صفحة {page} من {data.meta.totalPages}<button type="button" className={cx(btn.base, btn.secondary, btn.sm)} disabled={page >= data.meta.totalPages} onClick={() => setPage(page + 1)}>التالي</button></div> : null}
    </div>
  );
}
