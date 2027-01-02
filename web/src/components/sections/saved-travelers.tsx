"use client";

import * as React from "react";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { customerApi, CustomerApiError } from "@/lib/customer-api";
import { readCustomerToken } from "@/lib/customer-session";

export type SavedTraveler = { id: string; fullName: string; nationality: string; passportNo: string; birthDate: string; passportExpiry: string; expired: boolean };
type Saved = { available: boolean; travelers: SavedTraveler[] };
const field = "mt-1 h-13 w-full rounded-xl border-[1.5px] border-[#9aa0b4] bg-background px-4 text-base outline-none focus:border-primary dark:border-border";

/** Fills a traveler's fields from the signed-in customer's saved people; nothing for a guest. */
export function SavedTravelerPicker({ onPick }: { onPick: (traveler: SavedTraveler) => void }) {
  const [rows, setRows] = React.useState<SavedTraveler[]>([]);
  React.useEffect(() => {
    if (!readCustomerToken()) return;
    let active = true;
    customerApi<Saved>("/customer/saved-travelers").then((data) => { if (active) setRows(data.travelers); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  if (!rows.length) return null;
  return (
    <label className="text-base font-bold sm:col-span-2" data-testid="saved-traveler-picker">من المسافرين المحفوظين
      <select defaultValue="" className={field} onChange={(e) => { const row = rows.find((r) => r.id === e.target.value); if (row) onPick(row); }}>
        <option value="">اختر لتعبئة البيانات</option>{rows.map((row) => <option key={row.id} value={row.id}>{row.fullName}{row.expired ? " (الجواز منتهٍ)" : ""}</option>)}
      </select>
    </label>
  );
}

/** «المسافرون المحفوظون» in the account: added with consent, deleted at any time. */
export function SavedTravelersTab() {
  const [data, setData] = React.useState<Saved | null>(null);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const load = React.useCallback(() => customerApi<Saved>("/customer/saved-travelers").then(setData).catch((err) => setError(err instanceof CustomerApiError ? err.message : "تعذّر تحميل المسافرين")), []);
  React.useEffect(() => { void load(); }, [load]);
  async function run(work: () => Promise<unknown>) {
    setBusy(true); setError("");
    try { await work(); await load(); return true; } catch (err) { setError(err instanceof CustomerApiError ? err.message : "تعذّر الحفظ. أعد المحاولة."); return false; } finally { setBusy(false); }
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
    if (await run(() => customerApi("/customer/saved-travelers", { method: "POST", body: { ...values, consent: values.consent === "on" } }))) form.reset();
  }
  if (!data) return error ? <p role="alert" className="text-destructive">{error}</p> : <p role="status">جارٍ التحميل…</p>;
  if (!data.available) return <p className="rounded-2xl border border-border bg-card p-5">حفظ المسافرين غير متاح الآن. تكتب بيانات كل مسافر داخل الطلب كالمعتاد.</p>;
  return (
    <div className="grid gap-5 rounded-2xl border border-border bg-card p-5" data-testid="saved-travelers">
      <p className="text-muted-foreground">تحفظ هنا بيانات من تسافر معهم لتعبئة الطلب القادم أسرع. تُحفظ مشفّرة في حسابك، ولا يراها غيرك، وتحذفها متى شئت.</p>
      {data.travelers.length ? <ul className="grid gap-3">{data.travelers.map((row) => <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4"><span className="grid"><b>{row.fullName}</b><span className="text-sm text-muted-foreground">{row.nationality} <bdi>{row.passportNo}</bdi>{row.expired ? " · الجواز منتهٍ" : ""}</span></span><Button type="button" variant="ghost" disabled={busy} className="text-destructive" onClick={() => { if (window.confirm("حذف هذا المسافر من حسابك؟")) void run(() => customerApi(`/customer/saved-travelers/${row.id}`, { method: "DELETE" })); }}><Trash2 className="size-4" aria-hidden="true" />حذف<span className="sr-only"> {row.fullName}</span></Button></li>)}</ul> : null}
      <form onSubmit={save} className="grid gap-4 border-t border-border pt-5 sm:grid-cols-2">
        <h3 className="text-lg font-extrabold text-navy sm:col-span-2">إضافة مسافر</h3>
        <label className="font-bold sm:col-span-2">الاسم كما في الجواز *<input name="fullName" required autoComplete="off" className={field} /></label>
        <label className="font-bold">رقم الجواز<input name="passportNo" dir="ltr" autoCapitalize="characters" autoComplete="off" className={field} /></label>
        <label className="font-bold">الجنسية<input name="nationality" autoComplete="off" className={field} /></label>
        <label className="font-bold">تاريخ الميلاد<input name="birthDate" type="date" className={field} /></label>
        <label className="font-bold">انتهاء الجواز<input name="passportExpiry" type="date" className={field} /></label>
        <label className="flex items-start gap-3 sm:col-span-2"><input type="checkbox" name="consent" className="mt-1 size-5 shrink-0 accent-primary" />أوافق على حفظ هذه البيانات في حسابي. إذا كانت لغيري فقد أخذت موافقته.</label>
        {error ? <p role="alert" className="text-sm font-semibold text-destructive sm:col-span-2">{error}</p> : null}
        <Button type="submit" size="lg" disabled={busy} className="rounded-xl sm:col-span-2">{busy ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : null}حفظ المسافر</Button>
      </form>
    </div>
  );
}
