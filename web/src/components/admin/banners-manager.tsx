"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { API_URL } from "@/lib/api-url";
import { adminRequest } from "@/lib/admin-api";
import { Notice, btn, cx } from "@/components/admin/operations/ops-ui";

type Banner = { id: string; title: string; description: string | null; serviceCode: string; imageKey: string | null; visible: boolean; startsAt: string | null; endsAt: string | null; sortOrder: number; updatedAt: string; shown: boolean };
type Data = { banners: Banner[]; services: { code: string; name: string }[] };
const field = "mt-1 h-10 w-full rounded-[10px] border border-[var(--nh-line-strong)] bg-background px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";
// The dates are written and read in Sudan's time (UTC+2, without summer time).
const toInput = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 2 * 3_600_000).toISOString().slice(0, 16) : "");
const toIso = (text: string) => (text ? `${text}:00+02:00` : null);

/** The notices of the customer home page (app and website). */
export function BannersManager() {
  const [data, setData] = React.useState<Data | null>(null);
  const [editing, setEditing] = React.useState<Banner | "new" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ tone: "success" | "error"; text: string } | null>(null);
  const load = React.useCallback(() => adminRequest<{ data: Data }>("/homepage/banners").then((p) => setData(p.data)).catch((e) => setMessage({ tone: "error", text: e instanceof Error ? e.message : "تعذر التحميل" })), []);
  React.useEffect(() => { void load(); }, [load]);
  async function run(work: () => Promise<unknown>, text: string) {
    setBusy(true); setMessage(null);
    try { await work(); await load(); setEditing(null); setMessage({ tone: "success", text }); } catch (err) { setMessage({ tone: "error", text: err instanceof Error ? err.message : "تعذر الحفظ" }); } finally { setBusy(false); }
  }
  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) || "").trim();
    const body = { title: text("title"), description: text("description") || null, serviceCode: text("serviceCode"), visible: form.get("visible") === "on", startsAt: toIso(text("startsAt")), endsAt: toIso(text("endsAt")), sortOrder: Number(text("sortOrder") || 0) };
    const image = form.get("image") as File | null;
    const current = editing === "new" ? null : editing;
    void run(async () => {
      const saved = await adminRequest<{ data: Banner }>(`/homepage/banners${current ? `/${current.id}` : ""}`, { method: current ? "PUT" : "POST", body: JSON.stringify(body) });
      if (image?.size) { const file = new FormData(); file.set("image", image); await adminRequest(`/homepage/banners/${saved.data.id}/image`, { method: "POST", body: file }); }
    }, "حُفظت اللافتة.");
  }
  const banner = editing && editing !== "new" ? editing : null;
  return (
    <section className="mx-auto max-w-7xl px-4 pb-10 sm:px-6 lg:px-10" data-testid="banners-manager">
      <div className="space-y-4 rounded-[14px] border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-extrabold">لافتات الرئيسية</h2><p className="text-sm text-muted-foreground">تظهر في التطبيق والموقع داخل مواعيدها، وتفتح خدمة منشورة فقط. اكتب عرضًا حقيقيًا تنفذه الوكالة.</p></div><button type="button" className={cx(btn.base, btn.primary, btn.sm)} onClick={() => setEditing("new")}>لافتة جديدة</button></div>
        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
        {editing && data ? (
          <form key={banner?.id || "new"} onSubmit={save} className="grid gap-3 rounded-[12px] border border-primary/40 p-4 sm:grid-cols-2">
            <label className="text-xs font-bold">العنوان *<input name="title" required minLength={2} maxLength={80} defaultValue={banner?.title} className={field} /></label>
            <label className="text-xs font-bold">تفتح خدمة *<select name="serviceCode" required defaultValue={banner?.serviceCode || ""} className={field}><option value="">اختر</option>{data.services.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</select></label>
            <label className="text-xs font-bold sm:col-span-2">الوصف<input name="description" maxLength={160} defaultValue={banner?.description || ""} className={field} /></label>
            <label className="text-xs font-bold">تبدأ (بتوقيت السودان)<input name="startsAt" type="datetime-local" defaultValue={toInput(banner?.startsAt ?? null)} className={field} /></label>
            <label className="text-xs font-bold">تنتهي (بتوقيت السودان)<input name="endsAt" type="datetime-local" defaultValue={toInput(banner?.endsAt ?? null)} className={field} /></label>
            <label className="text-xs font-bold">الترتيب<input name="sortOrder" type="number" min={0} max={999} defaultValue={banner?.sortOrder ?? 0} className={field} /></label>
            <label className="text-xs font-bold">الصورة (صورة تملك الوكالة حق استعمالها)<input name="image" type="file" accept="image/png,image/jpeg,image/webp" className={cx(field, "py-1.5")} /></label>
            <label className="inline-flex items-center gap-2 text-sm font-bold sm:col-span-2"><input name="visible" type="checkbox" defaultChecked={banner?.visible} className="size-5" />ظاهرة للعملاء</label>
            <div className="flex gap-2 sm:col-span-2"><button type="submit" disabled={busy} className={cx(btn.base, btn.primary, btn.sm)}>{busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}حفظ</button><button type="button" className={cx(btn.base, btn.secondary, btn.sm)} onClick={() => setEditing(null)}>إلغاء</button></div>
          </form>
        ) : null}
        {data ? data.banners.length ? <ul className="grid gap-3">{data.banners.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-4 rounded-[12px] border border-border p-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- the agency's upload, served by the backend. */}
            {b.imageKey ? <img src={`${API_URL}/site-assets/${b.imageKey}/file?v=${Date.parse(b.updatedAt)}`} alt="" className="h-14 w-24 rounded-lg object-cover" /> : null}
            <span className="min-w-48 flex-1"><b>{b.title}</b><span className="block text-xs text-muted-foreground">{data.services.find((s) => s.code === b.serviceCode)?.name || "خدمة غير منشورة الآن"} · {b.shown ? "ظاهرة الآن" : b.visible ? "لا تظهر الآن (خارج موعدها أو خدمتها غير منشورة)" : "مخفية"}</span></span>
            <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} onClick={() => setEditing(b)}>تعديل</button>
            <button type="button" disabled={busy} className={cx(btn.base, btn.secondary, btn.sm)} onClick={() => { if (window.confirm("حذف هذه اللافتة؟")) void run(() => adminRequest(`/homepage/banners/${b.id}`, { method: "DELETE" }), "حُذفت اللافتة."); }}>حذف</button>
          </li>
        ))}</ul> : <p className="text-sm text-muted-foreground">لا لافتات. تظهر الرئيسية بلا قسم عروض.</p> : message ? null : <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" />}
      </div>
    </section>
  );
}
