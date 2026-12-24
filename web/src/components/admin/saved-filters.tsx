"use client";

import * as React from "react";
import { Bookmark, X } from "lucide-react";
import { useAdminUser } from "@/components/admin/admin-shell";

type Filters = Record<string, string>;
type Saved = { name: string; filters: Filters };

// The address holds the filters: a refresh, «رجوع» or a shared link shows the same list.
// The search text may be a phone or a name: it stays in this tab, never in an address.
const searchKey = () => `nasaem-admin-search:${window.location.pathname}`;
export function readFiltersFromUrl(defaults: Filters): Filters {
  if (typeof window === "undefined") return defaults;
  const query = new URLSearchParams(window.location.search);
  return Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, (key === "search" ? window.sessionStorage.getItem(searchKey()) : query.get(key)) ?? value]));
}
export function writeUrl(values: Filters, defaults: Filters) {
  const query = new URLSearchParams(window.location.search);
  for (const [key, value] of Object.entries(values)) {
    if (key === "search") { window.sessionStorage.setItem(searchKey(), value); continue; }
    if (value && value !== defaults[key]) query.set(key, value);
    else query.delete(key);
  }
  if (!query.get("requestId")) query.delete("tab");
  const text = query.toString();
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${text ? `?${text}` : ""}`);
}

/** «/» goes to the search box from anywhere on the page, Escape leaves it. */
export function useSearchKey(ref: React.RefObject<HTMLInputElement | null>) {
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey) { event.preventDefault(); ref.current?.focus(); ref.current?.select(); }
      if (event.key === "Escape" && target === ref.current) ref.current?.blur();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ref]);
}

// An employee's own named filters, in this browser only (names and choices of
// the lists; nothing about a customer: the search text is never saved).
export function SavedFilters({ page, filters, defaults, onApply }: { page: string; filters: Filters; defaults: Filters; onApply: (filters: Filters) => void }) {
  const user = useAdminUser();
  const key = `nasaem-admin-filters:${page}:${user?.id ?? ""}`;
  const [saved, setSaved] = React.useState<Saved[]>([]);
  const [naming, setNaming] = React.useState(false);
  const [name, setName] = React.useState("");
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- this browser's own list, read once the employee is known.
    try { setSaved(JSON.parse(window.localStorage.getItem(key) || "[]")); } catch { setSaved([]); }
  }, [key]);
  const keep = (list: Saved[]) => { setSaved(list); try { window.localStorage.setItem(key, JSON.stringify(list)); } catch { /* the list works without being kept */ } };
  const kept = Object.fromEntries(Object.entries(filters).filter(([k, v]) => k !== "search" && k !== "page" && v !== defaults[k]));
  const same = (row: Saved) => JSON.stringify(row.filters) === JSON.stringify(kept);
  const changed = Object.keys(kept).length > 0;
  if (!saved.length && !changed) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="saved-filters">
      {saved.map((row) => (
        <span key={row.name} className={`inline-flex items-center rounded-lg border ${same(row) ? "border-primary bg-primary/5" : "border-border bg-card"}`}>
          <button type="button" aria-pressed={same(row)} className="min-h-10 px-3 font-bold" onClick={() => onApply({ ...defaults, ...row.filters })}>{row.name}</button>
          <button type="button" className="grid min-h-10 w-9 place-items-center text-muted-foreground hover:text-destructive" aria-label={`حذف «${row.name}» من المحفوظات`} onClick={() => keep(saved.filter((other) => other !== row))}><X className="size-4" /></button>
        </span>
      ))}
      {changed && !saved.some(same) ? naming ? (
        <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); const label = name.trim(); if (!label) return; keep([...saved.filter((row) => row.name !== label), { name: label, filters: kept }]); setNaming(false); setName(""); }}>
          <input autoFocus value={name} maxLength={30} onChange={(event) => setName(event.target.value)} aria-label="اسم التصفية" placeholder="مثلًا: عمرة بلا موظف" className="h-10 w-48 rounded-lg border border-border bg-background px-3" />
          <button type="submit" className="min-h-10 rounded-lg bg-primary px-3 font-bold text-primary-foreground">حفظ</button>
          <button type="button" className="min-h-10 px-2" onClick={() => setNaming(false)}>إلغاء</button>
        </form>
      ) : <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-lg px-2 font-bold text-primary" onClick={() => setNaming(true)}><Bookmark className="size-4" />احفظ هذه التصفية</button> : null}
      {changed ? <button type="button" className="min-h-10 px-2 font-bold text-muted-foreground underline underline-offset-4" onClick={() => onApply({ ...defaults })}>مسح التصفية</button> : null}
    </div>
  );
}
