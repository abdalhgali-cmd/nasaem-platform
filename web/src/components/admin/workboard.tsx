"use client";

// The one inbox (backend operations-overview): every open request with its
// state, its payment, what is missing, the last thing done and the next step,
// counted from the requests themselves, per department and employee, with search by
// order number, name, phone or passport (the number is never shown back).
import * as React from "react";
import Link from "next/link";
import { Loader2, Rocket, Search } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { actionLabel } from "@/lib/case-actions";
import { useAdminUser } from "@/components/admin/admin-shell";
import { SavedFilters, readFiltersFromUrl, useSearchKey, writeUrl } from "@/components/admin/saved-filters";
import { Notice, btn, cx } from "@/components/admin/operations/ops-ui";

type Row = { source: "contact_request" | "order"; reference: string; next: { owner: "STAFF" | "CUSTOMER"; label: string; href: string }; missing: string[]; payment: { status: string; label: string }; lastAction: { action: string; at: string; by: string | null } | null; id: string; name: string; service: string; department: string; label: string; priority: string; dueAt: string | null; createdAt: string; assignedTo: string | null; travelers: number; buckets: string[]; expeditedAt: string | null; reservationDeadline: string | null };
type Overview = { totals: Record<string, number>; labels: Record<string, string>; departments: ({ key: string; name: string } & Record<string, number | string>)[]; rows: Row[]; total: number; page: number; limit: number };
type Staff = { id: string; fullName: string };

const PRIORITY: Record<string, string> = { URGENT: "عاجلة", HIGH: "مرتفعة", NORMAL: "عادية", LOW: "منخفضة" };
const day = (value: string | null) => (value ? new Date(value).toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "short", timeZone: "Africa/Khartoum" }) : "—");
const time = (value: string) => new Date(value).toLocaleString("ar-EG-u-nu-latn", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const field = "h-10 rounded-[10px] border border-[var(--nh-line-strong)] bg-background px-3 text-sm outline-none focus:border-primary";

const DEFAULTS = { bucket: "open", department: "", assignedUserId: "", search: "", createdFrom: "", createdTo: "", page: "1" };

export function Workboard() {
  const user = useAdminUser();
  const [filters, setFilters] = React.useState(DEFAULTS);
  const [ready, setReady] = React.useState(false);
  const searchBox = React.useRef<HTMLInputElement>(null);
  useSearchKey(searchBox);
  const [term, setTerm] = React.useState("");
  const [data, setData] = React.useState<Overview | null>(null);
  const [staff, setStaff] = React.useState<Staff[]>([]);
  const [error, setError] = React.useState("");
  const manager = user?.role === "ADMIN" || user?.role === "SUPER_ADMIN";
  const set = (change: Partial<typeof filters>) => setFilters((f) => ({ ...f, page: "1", ...change }));

  // An employee starts from their own requests; a manager from everything open.
  React.useEffect(() => {
    if (!user || ready) return;
    const start = readFiltersFromUrl(DEFAULTS) as typeof DEFAULTS;
    if (user.role === "EMPLOYEE" && !window.location.search) start.assignedUserId = "mine";
    /* eslint-disable react-hooks/set-state-in-effect -- the address is read once the employee is known. */
    setFilters(start);
    setTerm(start.search);
    setReady(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [user, ready]);
  React.useEffect(() => { if (ready) writeUrl(filters, DEFAULTS); }, [ready, filters]);
  // Back from a request: the same place in the list.
  React.useEffect(() => {
    if (!data) return;
    const row = sessionStorage.getItem("nasaem-admin-board-row");
    if (!row) return;
    sessionStorage.removeItem("nasaem-admin-board-row");
    document.querySelector<HTMLElement>(`[data-testid="row-${CSS.escape(row)}"]`)?.focus();
  }, [data]);

  React.useEffect(() => {
    if (!ready) return;
    let current = true;
    const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
    adminRequest<{ data: Overview }>(`/operations-overview?${query}`)
      .then((p) => { if (current) { setData(p.data); setError(""); } })
      .catch((err) => { if (current) setError(err instanceof Error ? err.message : "تعذر تحميل الطلبات"); });
    return () => { current = false; };
  }, [ready, filters]);
  React.useEffect(() => { if (manager) adminRequest<{ data: (Staff & { status: string })[] }>("/users").then((p) => setStaff(p.data.filter((u) => u.status === "ACTIVE"))).catch(() => { /* the filter stays «الكل» */ }); }, [manager]);

  if (!data) return error ? <Notice tone="error">{error}</Notice> : <p className="text-sm text-muted-foreground"><Loader2 className="inline size-4 animate-spin" /> جارٍ التحميل…</p>;
  const pages = Math.max(1, Math.ceil(data.total / data.limit));
  return (
    <div className="mx-auto grid max-w-7xl gap-5 px-4 py-6 sm:px-6 lg:px-10" data-testid="workboard">
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
        {Object.entries(data.labels).map(([key, label]) => (
          <button key={key} type="button" data-testid={`bucket-${key}`} aria-pressed={filters.bucket === key} onClick={() => set({ bucket: key })}
            className={cx("rounded-[14px] border p-3 text-start transition", filters.bucket === key ? "border-primary bg-[var(--nh-primary-soft)]" : "border-border bg-card hover:border-primary")}>
            <span className="block text-2xl font-extrabold tabular-nums">{data.totals[key]}</span><span className="text-xs text-muted-foreground">{label}</span>
          </button>
        ))}
      </div>

      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); set({ search: term.trim() }); }}>
        <label className="grid flex-1 gap-1 text-xs font-bold sm:min-w-64">بحث<span className="relative"><Search className="pointer-events-none absolute start-3 top-3 size-4 text-muted-foreground" /><input ref={searchBox} aria-keyshortcuts="/" className={cx(field, "w-full ps-9 font-normal")} value={term} onChange={(e) => setTerm(e.target.value)} placeholder="رقم الطلب أو الاسم أو الهاتف أو الجواز" /></span></label>
        <label className="grid gap-1 text-xs font-bold">القسم<select className={field} value={filters.department} onChange={(e) => set({ department: e.target.value })}><option value="">كل الأقسام</option>{data.departments.map((d) => <option key={d.key} value={d.key}>{d.name} ({d.open})</option>)}</select></label>
        <label className="grid gap-1 text-xs font-bold">الموظف<select className={field} value={filters.assignedUserId} onChange={(e) => set({ assignedUserId: e.target.value })}><option value="">الكل</option><option value="mine">طلباتي</option><option value="unassigned">بلا موظف</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-bold">من<input type="date" className={field} value={filters.createdFrom} onChange={(e) => set({ createdFrom: e.target.value })} /></label>
        <label className="grid gap-1 text-xs font-bold">إلى<input type="date" className={field} value={filters.createdTo} onChange={(e) => set({ createdTo: e.target.value })} /></label>
        <button type="submit" className={cx(btn.base, btn.primary, btn.md)}>بحث</button>
      </form>

      <SavedFilters page="workboard" filters={filters} defaults={DEFAULTS} onApply={(next) => { setFilters(next as typeof DEFAULTS); setTerm(next.search ?? ""); }} />

      <ul className="divide-y divide-border rounded-[14px] border border-border bg-card" data-testid="workboard-rows">
        {!data.rows.length ? <li className="p-6 text-center text-sm text-muted-foreground">لا طلبات مطابقة.</li> : null}
        {data.rows.map((row) => (
          <li key={row.id}>
            <Link href={row.next.href} data-testid={`row-${row.id}`} onClick={() => sessionStorage.setItem("nasaem-admin-board-row", row.id)}
              className="grid gap-x-4 gap-y-2 px-4 py-3 text-sm transition hover:bg-[var(--nh-primary-soft)] sm:grid-cols-2 xl:grid-cols-[1.6fr_1.5fr_1.7fr_1.1fr] xl:items-start">
              <span className="min-w-0"><b className="block">{row.name}</b><span className="text-xs text-muted-foreground">{row.service}{row.travelers > 1 ? ` · ${row.travelers} مسافرين` : ""} · <bdi dir="ltr" className="font-mono">{row.reference}</bdi></span>
                {row.expeditedAt ? <span className="mt-1 flex w-fit items-center gap-1 rounded-md bg-[var(--nh-warning-soft)] px-2 py-0.5 text-xs font-bold text-[var(--nh-warning-ink)]"><Rocket className="size-3" />طلب تسريع {time(row.expeditedAt)}</span> : null}
                {row.reservationDeadline ? <span className="mt-1 block text-xs font-bold text-destructive">مهلة الحجز {time(row.reservationDeadline)}</span> : null}</span>
              <span className="min-w-0">{row.label}
                <span className="mt-1 block text-xs text-muted-foreground" data-testid="row-payment">الدفع: <b className={cx(row.payment.status === "UNDER_REVIEW" && "text-[var(--nh-warning-ink)]", ["CONFIRMED", "PAID"].includes(row.payment.status) && "text-[var(--nh-success-ink)]")}>{row.payment.label}</b></span>
                {row.missing.length ? <span className="mt-1 block text-xs text-[var(--nh-warning-ink)]" data-testid="row-missing">{row.missing.join(" ")}</span> : null}</span>
              <span className="min-w-0" data-testid="row-next"><span className={cx("block font-bold", row.next.owner === "STAFF" ? "text-[var(--nh-primary-ink)]" : "text-muted-foreground")}>{row.next.owner === "STAFF" ? "التالي: " : "بانتظار العميل: "}{row.next.label}</span>
                {row.lastAction ? <span className="mt-1 block text-xs text-muted-foreground">آخر إجراء: {actionLabel(row.lastAction.action)} · {time(row.lastAction.at)}{row.lastAction.by ? ` · ${row.lastAction.by}` : ""}</span> : null}</span>
              <span className="text-xs"><span className={cx("block", row.buckets.includes("delayed") && "font-bold text-destructive")}>{row.dueAt ? `الموعد: ${day(row.dueAt)}` : `منذ ${day(row.createdAt)}`}{row.priority === "NORMAL" ? "" : ` · أولوية ${PRIORITY[row.priority]}`}</span>
                {row.assignedTo ? <span className="block text-muted-foreground">{row.assignedTo}</span> : row.buckets.includes("queued") ? <span className="block text-muted-foreground">ينتظر موظفًا متاحًا</span> : null}</span>
            </Link>
          </li>
        ))}
      </ul>
      {pages > 1 ? <div className="flex items-center gap-3 text-sm"><button type="button" className={cx(btn.base, btn.secondary, btn.sm)} disabled={data.page <= 1} onClick={() => setFilters((f) => ({ ...f, page: String(data.page - 1) }))}>السابق</button>صفحة {data.page} من {pages}<button type="button" className={cx(btn.base, btn.secondary, btn.sm)} disabled={data.page >= pages} onClick={() => setFilters((f) => ({ ...f, page: String(data.page + 1) }))}>التالي</button></div> : null}

      <div className="overflow-x-auto rounded-[14px] border border-border bg-card">
        <table className="w-full min-w-[760px] text-sm"><caption className="px-4 py-3 text-start font-extrabold">الأقسام الآن</caption>
          <thead><tr className="border-y border-border text-xs text-muted-foreground"><th className="px-4 py-2 text-start">القسم</th>{["open", "new", "delayed", "expedited", "unassigned", "awaitingCustomer", "awaitingPayment", "awaitingIssuance"].map((key) => <th key={key} className="px-2 py-2 text-start">{data.labels[key]}</th>)}</tr></thead>
          <tbody>{data.departments.map((d) => <tr key={d.key} className="border-b border-border last:border-0"><td className="px-4 py-2 font-bold">{d.name}</td>{["open", "new", "delayed", "expedited", "unassigned", "awaitingCustomer", "awaitingPayment", "awaitingIssuance"].map((key) => <td key={key} className={cx("px-2 py-2 tabular-nums", key === "delayed" && Number(d[key]) > 0 && "font-bold text-destructive")}>{d[key]}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}
