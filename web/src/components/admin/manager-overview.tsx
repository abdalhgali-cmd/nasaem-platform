"use client";

import * as React from "react";
import { DeskChoices, DeskSearch, deskMatches } from "./desk-controls";
import Link from "next/link";
import { ChevronLeft, Loader2, RefreshCw } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { Card, Notice, btn, cx } from "@/components/admin/operations/ops-ui";

type CardRow = { key: string; label: string; group: string; count: number; href?: string };
type Person = { id: string; name: string; branch: string; open: number; completed: number };
type Overview = { cards: CardRow[]; departments: { key: string; name: string; open: number; delayed: number }[]; employees: Person[]; branches: { name: string; open: number; completed: number; employees: number }[]; at: string };
type Row = { id: string; name: string; service: string; assignedTo: string | null; at: string; detail: string };
const GROUPS = ["تحتاج قراراً", "العمل", "المواعيد", "المال", "الإنجاز"];
const number = (value: number) => value.toLocaleString("ar-EG-u-nu-latn");
// A day alone is shown as a day; a recorded clock as written; an instant in Sudan's time.
function when(at: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) return at.replace("T", " ");
  return new Date(at).toLocaleString("ar-EG-u-nu-latn", { timeZone: "Africa/Khartoum", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

/** The manager's page: each number opens the list it was counted from. */
export function ManagerOverview() {
  const [data, setData] = React.useState<Overview | null>(null);
  const [error, setError] = React.useState("");
  const [open, setOpen] = React.useState<{ key: string; label: string; rows: Row[] | null } | null>(null);
  const [area, setArea] = React.useState("all");
  const [staffSearch, setStaffSearch] = React.useState("");
  const [sort, setSort] = React.useState("open");
  const [busy, setBusy] = React.useState(false);
  const requestVersion = React.useRef(0);
  const loadVersion = React.useRef(0);
  const closeList = React.useCallback(() => {
    requestVersion.current += 1;
    setOpen(null);
  }, []);
  const listHeading = React.useRef<HTMLHeadingElement>(null);
  const load = React.useCallback(() => {
    const version = ++loadVersion.current;
    closeList(); setBusy(true); setError("");
    adminRequest<{ data: Overview }>("/manager-overview").then((p) => {
      if (version === loadVersion.current) setData(p.data);
    }).catch((e) => {
      if (version === loadVersion.current) setError(e instanceof Error ? e.message : "تعذر التحميل");
    }).finally(() => { if (version === loadVersion.current) setBusy(false); });
  }, [closeList]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the first read of the page.
  React.useEffect(() => { load(); }, [load]);
  React.useEffect(() => { if (open?.rows) listHeading.current?.focus(); }, [open?.rows]);
  function show(card: CardRow) {
    const version = ++requestVersion.current;
    setError("");
    setOpen({ key: card.key, label: card.label, rows: null });
    adminRequest<{ data: { rows: Row[] } }>(`/manager-overview/${encodeURIComponent(card.key)}`)
      .then(p => {
        if (version === requestVersion.current) setOpen({ key: card.key, label: card.label, rows: p.data.rows });
      })
      .catch(e => {
        if (version !== requestVersion.current) return;
        closeList();
        setError(e instanceof Error ? e.message : "تعذر فتح القائمة");
      });
  }
  if (!data) return <div className="mx-auto max-w-7xl px-4 py-6">{error ? <><Notice tone="error">{error}</Notice><button type="button" onClick={load} disabled={busy}>إعادة المحاولة</button></> : <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" />}</div>;
  const team = data.employees.filter(person => deskMatches(staffSearch, [person.name, person.branch]))
    .sort((a, b) => sort === "completed" ? b.completed - a.completed : b.open - a.open);
  const peak = Math.max(1, ...team.map(person => person.open));
  const tile = "nh-desk-card block h-full w-full rounded-[14px] border border-border bg-card p-4 text-start transition hover:border-primary focus-visible:ring-2 focus-visible:ring-ring";
  const inside = (card: CardRow) => <><span className="block text-3xl font-extrabold tabular-nums text-[var(--nh-primary-ink)]">{number(card.count)}</span><span className="mt-1 flex items-center justify-between gap-2 text-sm">{card.label}<ChevronLeft className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /></span></>;
  const table = "w-full min-w-[420px] text-sm [&_td]:border-t [&_td]:border-border [&_td]:py-2.5 [&_th]:pb-2 [&_th]:text-start [&_th]:text-xs [&_th]:text-muted-foreground";
  return (
    <div className="mx-auto grid grid-cols-1 max-w-[1560px] gap-5 px-4 py-6 sm:px-6 lg:px-10" data-testid="manager-overview">
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">آخر تحديث {when(data.at)}. اضغط أي رقم لتفتح سجلاته.</p><button type="button" onClick={load} disabled={busy} className={cx(btn.base, btn.secondary, btn.sm)}><RefreshCw className={busy ? "animate-spin" : undefined} aria-hidden="true" />تحديث</button></div>
      <div className="nh-desk-panel flex flex-wrap items-center justify-between gap-3 bg-card">
        <DeskChoices label="عرض مؤشرات المدير" value={area} change={key => { setArea(key); closeList(); }}
          options={[{key: "all", label: "كل المؤشرات"}, ...GROUPS.map(label => ({key: label, label}))]} />
        <a className={cx(btn.base, btn.secondary, btn.md)} href="#team-overview">الفريق والفروع</a>
      </div>
      {GROUPS.filter(group => area === "all" || group === area).map((group) => (
        <section key={group} aria-label={group} className="grid gap-3">
          <h2 className="text-base font-extrabold">{group}</h2>
          {group === "تحتاج قراراً" && <p className="text-sm text-muted-foreground">قد يظهر الطلب في أكثر من قائمة. افتح الملف للتحقق قبل أي قرار مالي.</p>}
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(175px,1fr))]">{data.cards.filter((card) => card.group === group).map((card) => (
            <li key={card.key} data-testid={`card-${card.key}`}>{card.href ? <Link href={card.href} className={tile}>{inside(card)}</Link> : <button type="button" aria-expanded={open?.key === card.key} onClick={() => open?.key === card.key ? closeList() : show(card)} className={cx(tile, group === "تحتاج قراراً" && card.count > 0 && "border-amber-500 bg-amber-50/40", open?.key === card.key && "border-primary")}>{inside(card)}</button>}</li>
          ))}</ul>
          {open && data.cards.some((card) => card.group === group && card.key === open.key) ? (
            <div className="rounded-[14px] border border-primary/40 bg-card p-4" data-testid="manager-list">
              <div className="flex items-center justify-between gap-3"><h3 ref={listHeading} tabIndex={-1} className="font-extrabold outline-none">{open.label}</h3><button type="button" className={cx(btn.base, btn.secondary, btn.sm)} onClick={closeList}>إغلاق</button></div>
              {open.rows === null ? <Loader2 className="mt-3 size-5 animate-spin" aria-label="جارٍ التحميل" /> : open.rows.length ? (
                <ul className="mt-2 divide-y divide-border">{open.rows.map((row, index) => <li key={`${row.id}${index}`}><Link href={`/admin/cases?requestId=${encodeURIComponent(row.id)}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg px-1 py-3 hover:bg-muted"><span className="min-w-0"><b>{row.name}</b><span className="block text-sm text-muted-foreground">{[row.service, row.detail].filter(Boolean).join(" · ")}</span></span><span className="text-sm"><bdi>{when(row.at)}</bdi><span className="block text-muted-foreground">{row.assignedTo || "بلا موظف"}</span></span></Link></li>)}</ul>
              ) : <p className="mt-3 text-sm text-muted-foreground">لا سجلات الآن.</p>}
            </div>
          ) : null}
        </section>
      ))}
      <div id="team-overview" className="grid min-w-0 scroll-mt-20 grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <Card title="حمل الموظفين">
          <div className="grid gap-2 p-4">
            <DeskSearch label="بحث بالموظف أو الفرع" value={staffSearch} change={setStaffSearch} />
            <DeskChoices label="ترتيب الموظفين" value={sort} change={setSort}
              options={[{key:"open",label:"الأكثر طلبات مفتوحة"},{key:"completed",label:"الأكثر إنجازًا خلال ٧ أيام"}]} />
          </div><div className="overflow-x-auto px-5 pb-2 pt-4"><table className={table}><thead><tr><th>الموظف</th><th>الفرع</th><th>مفتوحة</th><th>أكملها خلال ٧ أيام</th></tr></thead><tbody>{team.map((person) => <tr key={person.id}><td><Link href={`/admin/workboard?assignedUserId=${encodeURIComponent(person.id)}`} className="font-bold text-[var(--nh-primary-ink)] underline-offset-4 hover:underline">{person.name}</Link></td><td>{person.branch}</td><td>{number(person.open)}<span aria-hidden="true" className="mt-1 block h-1.5 rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: (100 * person.open / peak) + "%" }} /></span></td><td>{number(person.completed)}</td></tr>)}</tbody></table></div>{team.length ? null : <p className="px-5 pb-4 text-sm text-muted-foreground">{staffSearch ? "لا توجد نتائج مطابقة." : "لا طلبات مسندة الآن."}</p>}</Card>
        <div className="grid min-w-0 grid-cols-1 gap-5">
          <Card title="الأقسام"><div className="overflow-x-auto px-5 pb-2 pt-4"><table className={table}><thead><tr><th>القسم</th><th>مفتوحة</th><th>متأخرة</th></tr></thead><tbody>{[...data.departments].sort((a,b) => b.delayed - a.delayed).map((row) => <tr key={row.key}><td><Link href={`/admin/workboard?department=${encodeURIComponent(row.key)}`} className="font-bold text-[var(--nh-primary-ink)] underline-offset-4 hover:underline">{row.name}</Link></td><td>{number(row.open)}</td><td className={row.delayed ? "font-bold text-[var(--nh-danger-ink)]" : undefined}>{number(row.delayed)}</td></tr>)}</tbody></table></div></Card>
          <Card title="الفروع (بحسب فرع الموظف المسؤول)"><div className="overflow-x-auto px-5 pb-2 pt-4"><table className={table}><thead><tr><th>الفرع</th><th>موظفون</th><th>مفتوحة</th><th>اكتملت خلال ٧ أيام</th></tr></thead><tbody>{data.branches.map((row) => <tr key={row.name}><td className="font-bold">{row.name}</td><td>{number(row.employees)}</td><td>{number(row.open)}</td><td>{number(row.completed)}</td></tr>)}</tbody></table></div></Card>
        </div>
      </div>
    </div>
  );
}
