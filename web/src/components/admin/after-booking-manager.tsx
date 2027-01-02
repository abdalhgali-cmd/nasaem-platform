"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { Notice, btn, cx } from "@/components/admin/operations/ops-ui";

type Service = { kind: string; label: string; hint: string; enabled: boolean; fee: string | null; currency: string; terms: string };
const CURRENCIES = ["SDG", "SAR", "USD", "EGP", "AED", "EUR", "GBP", "QAR", "OMR"];
const field = "mt-1 h-10 w-full rounded-[10px] border border-[var(--nh-line-strong)] bg-background px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The services after booking: each is off until a manager turns it on. */
export function AfterBookingManager() {
  const [rows, setRows] = React.useState<Service[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ tone: "success" | "error"; text: string } | null>(null);
  React.useEffect(() => { adminRequest<{ data: Service[] }>("/ticket-cases/services").then((p) => setRows(p.data)).catch((e) => setMessage({ tone: "error", text: e instanceof Error ? e.message : "تعذر التحميل" })); }, []);
  const edit = (kind: string, patch: Partial<Service>) => setRows((list) => list!.map((row) => (row.kind === kind ? { ...row, ...patch } : row)));
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage(null);
    try {
      const body = Object.fromEntries(rows!.map(({ kind, enabled, fee, currency, terms }) => [kind, { enabled, fee: fee || null, currency, terms: terms || "" }]));
      setRows((await adminRequest<{ data: Service[] }>("/ticket-cases/services", { method: "PUT", body: JSON.stringify(body) })).data);
      setMessage({ tone: "success", text: "حُفظت الخدمات. ما أوقفته لا يظهر للعميل." });
    } catch (err) { setMessage({ tone: "error", text: err instanceof Error ? err.message : "تعذر الحفظ" }); } finally { setBusy(false); }
  }
  return (
    <section className="mx-auto max-w-5xl px-4 pb-10 sm:px-6 lg:px-10" data-testid="after-booking-services">
      <form onSubmit={save} className="space-y-4 rounded-[14px] border border-border bg-card p-5">
        <h2 className="text-lg font-extrabold">الخدمات بعد الحجز</h2>
        <p className="text-sm text-muted-foreground">يطلبها العميل من طلبه بعد السداد. يتحقق الموظف من الشركة ويحدد السعر والشروط، ولا يُنفَّذ شيء قبل موافقة العميل وسداده. فعّل فقط ما تستطيعون تنفيذه فعلًا.</p>
        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
        {rows ? rows.map((row) => (
          <fieldset key={row.kind} data-service={row.kind} className="grid gap-3 rounded-[12px] border border-border p-4 sm:grid-cols-[1fr_140px_110px]">
            <legend className="px-1 text-sm font-extrabold">{row.label}</legend>
            <label className="inline-flex items-center gap-2 text-sm font-bold sm:col-span-3"><input type="checkbox" checked={row.enabled} onChange={(e) => edit(row.kind, { enabled: e.target.checked })} className="size-5" />متاحة للعملاء</label>
            <label className="text-xs font-bold">شروط تظهر للعميل قبل الطلب<input value={row.terms} maxLength={500} onChange={(e) => edit(row.kind, { terms: e.target.value })} className={field} /></label>
            <label className="text-xs font-bold">الرسوم المعتادة<input value={row.fee ?? ""} inputMode="decimal" dir="ltr" placeholder="اختياري" onChange={(e) => edit(row.kind, { fee: e.target.value })} className={field} /></label>
            <label className="text-xs font-bold">العملة<select value={row.currency} onChange={(e) => edit(row.kind, { currency: e.target.value })} className={field}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
          </fieldset>
        )) : message ? null : <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" />}
        <button type="submit" disabled={busy || !rows} className={cx(btn.base, btn.primary)}>{busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}حفظ الخدمات</button>
      </form>
    </section>
  );
}
