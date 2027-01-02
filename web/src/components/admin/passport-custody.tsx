"use client";
/* eslint-disable react-hooks/set-state-in-effect -- initial data loading synchronizes with the API. */

import * as React from "react";
import { BookLock, QrCode, RefreshCw, ScanLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { adminRequest } from "@/lib/admin-api";
import { API_URL } from "@/lib/api-url";

type Custody = { id: string; status: string; statusLabel: string; location: string | null; lastMovedAt: string; contactRequestId: string; travelerName: string | null; holder: { id: string; fullName: string } | null };
type Staff = { id: string; fullName: string };
type Event = { id: string; action: string; toStatus: string; location: string | null; note: string | null; createdAt: string };

const field = "h-10 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:border-primary";
const STATUS_LABEL: Record<string, string> = { IN_OFFICE: "في المكتب", WITH_EMPLOYEE: "مع موظف", AT_PROVIDER: "لدى الجهة", RETURNED: "سُلِّم للعميل", LOST: "مفقود" };

// Physical passports the office holds. The envelope QR carries only an
// opaque code; scanning it here (camera app or USB scanner into the box)
// opens the record only for staff allowed to see it.
export function PassportCustodyManager() {
  const [rows, setRows] = React.useState<Custody[]>([]);
  const [staff, setStaff] = React.useState<Staff[]>([]);
  const [selected, setSelected] = React.useState<Custody | null>(null);
  const [events, setEvents] = React.useState<Event[]>([]);
  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [qr, setQr] = React.useState("");

  // Fetched with the session (the API may be on another origin), shown as a blob.
  React.useEffect(() => {
    if (!selected) return;
    let url = "";
    let live = true;
    fetch(`${API_URL}/passport-custody/${encodeURIComponent(selected.id)}/qr.svg`, { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error())))
      .then((blob) => { url = URL.createObjectURL(blob); if (live) setQr(url); else URL.revokeObjectURL(url); })
      .catch(() => { if (live) setQr(""); });
    return () => { live = false; setQr(""); if (url) URL.revokeObjectURL(url); };
  }, [selected]);

  async function load() {
    setError("");
    try {
      const [list, people] = await Promise.all([adminRequest<{ data: Custody[] }>("/passport-custody"), adminRequest<{ data: Staff[] }>("/passport-custody/staff")]);
      setRows(list.data || []); setStaff(people.data || []);
    } catch (err) { setError(err instanceof Error ? err.message : "تعذر تحميل العهدة"); }
  }
  React.useEffect(() => { void load(); }, []);

  async function open(row: Custody) {
    setSelected(row);
    try { setEvents((await adminRequest<{ data: Event[] }>(`/passport-custody/${encodeURIComponent(row.id)}/history`)).data || []); } catch { setEvents([]); }
  }

  async function scan(event: React.FormEvent) {
    event.preventDefault();
    if (!code.trim()) return;
    setError("");
    try { await open((await adminRequest<{ data: Custody }>(`/passport-custody/scan/${encodeURIComponent(code.trim())}`)).data); setCode(""); }
    catch (err) { setError(err instanceof Error ? err.message : "الرمز غير معروف"); }
  }

  async function move(body: Record<string, string>) {
    if (!selected) return;
    setBusy(true); setError("");
    try {
      await adminRequest(`/passport-custody/${encodeURIComponent(selected.id)}/move`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      await load(); setSelected(null);
    } catch (err) { setError(err instanceof Error ? err.message : "تعذر تسجيل الحركة"); } finally { setBusy(false); }
  }

  return (
    <section className="mx-auto max-w-6xl space-y-5 px-4 py-7 sm:px-6 lg:px-10">
      {error ? <div role="alert" className="rounded-2xl border border-destructive/20 bg-destructive/5 p-4 text-sm font-bold text-destructive">{error}</div> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-start gap-3"><div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary"><BookLock className="size-5" /></div>
          <div><h2 className="text-xl font-black">عهدة الجوازات</h2><p className="mt-1 text-sm text-muted-foreground">الجوازات الموجودة لدى المكتب: أين هي ومع من، وكل حركة مسجلة.</p></div></div>
        <form onSubmit={scan} className="flex items-center gap-2">
          <ScanLine className="size-4 text-muted-foreground" />
          <input aria-label="رمز الظرف" value={code} onChange={(e) => setCode(e.target.value)} placeholder="امسح رمز الظرف" className={field} dir="ltr" />
          <Button type="submit" variant="outline">فتح</Button>
          <Button type="button" variant="ghost" onClick={() => void load()}><RefreshCw className="size-4" /></Button>
        </form>
      </div>

      <div className="overflow-x-auto rounded-3xl border border-border bg-card p-5 shadow-sm">
        <table className="w-full min-w-[720px] text-sm">
          <thead><tr className="border-b border-border text-xs text-muted-foreground"><th className="px-3 py-3 text-start">المسافر</th><th className="px-3 py-3 text-start">الحالة</th><th className="px-3 py-3 text-start">مع / المكان</th><th className="px-3 py-3 text-start">آخر حركة</th><th /></tr></thead>
          <tbody>
            {rows.length === 0 ? <tr><td colSpan={5} className="px-3 py-8 text-center text-muted-foreground">لا توجد جوازات في عهدتك.</td></tr> : null}
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-border/70 transition-colors hover:bg-muted/40" data-custody={row.id}>
                <td className="px-3 py-3 font-bold">{row.travelerName || "—"}</td>
                <td className="px-3 py-3">{row.statusLabel}</td>
                <td className="px-3 py-3">{row.holder?.fullName || row.location || "—"}</td>
                <td className="px-3 py-3 text-xs text-muted-foreground">{new Date(row.lastMovedAt).toLocaleString("en-GB")}</td>
                <td className="px-3 py-3"><Button type="button" size="sm" variant="outline" onClick={() => void open(row)}>تفاصيل</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected ? (
        <div className="grid gap-4 rounded-3xl border border-primary/30 bg-card p-5 shadow-sm md:grid-cols-[1fr_200px]">
          <div className="space-y-4">
            <h3 className="font-black">{selected.travelerName} — {selected.statusLabel}</h3>
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void move({ status: "WITH_EMPLOYEE", toUserId: String(f.get("toUserId") || "") }); }}>
              <label className="grid gap-1 text-xs font-bold">تسليم إلى موظف<select name="toUserId" required className={field}>{staff.map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}</select></label>
              <Button type="submit" disabled={busy}>تسليم</Button>
            </form>
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void move({ status: String(f.get("status")), location: String(f.get("location") || "") }); }}>
              <label className="grid gap-1 text-xs font-bold">نقل إلى<select name="status" className={field}><option value="IN_OFFICE">خزنة المكتب</option><option value="AT_PROVIDER">الجهة (سفارة/قنصلية)</option></select></label>
              <label className="grid gap-1 text-xs font-bold">المكان<input name="location" required minLength={2} maxLength={120} className={field} /></label>
              <Button type="submit" variant="outline" disabled={busy}>تسجيل</Button>
            </form>
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void move({ status: "RETURNED", note: String(f.get("note") || "") }); }}>
              <label className="grid gap-1 text-xs font-bold">تسليم للعميل — ملاحظة<input name="note" required minLength={3} maxLength={500} className={field} /></label>
              <Button type="submit" variant="outline" disabled={busy}>سُلِّم للعميل</Button>
            </form>
            <ol className="space-y-1 border-s border-border ps-4 text-xs">
              {events.map((e) => <li key={e.id}><span className="font-bold">{STATUS_LABEL[e.toStatus] || e.toStatus}</span>{e.location ? ` — ${e.location}` : ""}{e.note ? ` — ${e.note}` : ""} <span className="text-muted-foreground">{new Date(e.createdAt).toLocaleString("en-GB")}</span></li>)}
            </ol>
          </div>
          <div className="grid content-start justify-items-center gap-2 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element -- an authenticated SVG from the API, not an optimizable asset. */}
            {qr ? <img src={qr} alt="رمز الظرف" className="size-40 rounded-xl border border-border bg-white p-2" /> : <div className="size-40 animate-pulse rounded-xl bg-muted" />}
            <p className="flex items-center gap-1 text-xs text-muted-foreground"><QrCode className="size-3" />رمز بلا بيانات شخصية — اطبعه على الظرف</p>
            <Button type="button" size="sm" variant="ghost" onClick={() => window.print()}>طباعة</Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
