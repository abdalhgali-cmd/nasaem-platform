"use client";

// Airline sources (backend flight-reservations/flight-sync.js): what is really
// connected, when it last answered, and how often schedules are read. A
// source without a verified link says so and lists what it needs.
import * as React from "react";
import { Loader2, Plus } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { Card, Notice, btn, cx } from "@/components/admin/operations/ops-ui";
import { formatDateTime } from "@/components/admin/operations/ops-model";

type Provider = { code: string; label: string; airlineCodes: string[]; connected: boolean; testDouble: boolean; requirements: string[]; autoTicketing: boolean; lastSuccessAt: string | null; lastErrorAt: string | null; lastError: string | null; suspendedUntil: string | null; monitorFares: number; monitorLastReadingAt: string | null; scheduledReads: number };
type Settings = { enabled: boolean; routes: { origin: string; destination: string; highDemand: boolean }[] } & Record<"horizonDays" | "nearDays" | "nearEveryMinutes" | "midDays" | "midEveryMinutes" | "farEveryMinutes" | "highDemandEveryMinutes" | "requestsPerMinute" | "maxFailures" | "suspendMinutes", number>;
const NUMBERS: [Exclude<keyof Settings, "enabled" | "routes">, string][] = [
  ["horizonDays", "كم يومًا نقرأ للأمام"], ["nearDays", "الرحلات القريبة: خلال (يوم)"], ["nearEveryMinutes", "تحديث القريبة كل (دقيقة)"], ["midDays", "المتوسطة: خلال (يوم)"], ["midEveryMinutes", "تحديث المتوسطة كل (دقيقة)"],
  ["farEveryMinutes", "تحديث البعيدة كل (دقيقة)"], ["highDemandEveryMinutes", "الخطوط المطلوبة كل (دقيقة)"], ["requestsPerMinute", "أقصى طلبات للشركة في الدورة"], ["maxFailures", "إيقاف مؤقت بعد (محاولات فاشلة)"], ["suspendMinutes", "مدة الإيقاف المؤقت (دقيقة)"],
];
const field = "mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal";

export function FlightSources() {
  const [data, setData] = React.useState<{ providers: Provider[]; settings: Settings } | null>(null);
  const [notice, setNotice] = React.useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { adminRequest<{ data: { providers: Provider[]; settings: Settings } }>("/flights/booking/providers").then((p) => setData(p.data)).catch((e) => setNotice({ tone: "error", text: e instanceof Error ? e.message : "تعذر التحميل" })); }, []);
  if (!data) return notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" />;
  const { settings } = data;
  const set = (patch: Partial<Settings>) => setData({ ...data, settings: { ...settings, ...patch } });
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await adminRequest("/flights/booking/providers/settings", { method: "PUT", body: JSON.stringify(settings) });
      setNotice({ tone: "success", text: "حُفظت مواعيد القراءة." });
    } catch (err) {
      setNotice({ tone: "error", text: err instanceof Error ? err.message : "تعذر الحفظ" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-6" data-testid="flight-sources">
      <Card title="الربط مع شركات الطيران">
        <ul className="divide-y divide-border">{data.providers.map((p) => (
          <li key={p.code} className="space-y-1 p-5 text-sm" data-testid="flight-provider" data-connected={p.connected}>
            <p className="flex flex-wrap items-center justify-between gap-2 font-bold"><span>{p.label}{p.airlineCodes.length ? <bdi dir="ltr" className="ms-2 text-xs text-muted-foreground">{p.airlineCodes.join(", ")}</bdi> : null}</span><span className={cx("rounded-md px-2 text-xs", p.connected ? "bg-[var(--nh-success-soft)] text-[var(--nh-success-ink)]" : "bg-muted text-muted-foreground")}>{p.testDouble ? "بديل اختبار" : p.code === "MANUAL" ? "يعمل يدويًا" : p.connected ? "متصل" : "لا يوجد ربط آلي"}</span></p>
            {p.monitorFares ? <p className="text-xs">أسعار من برنامج المتابعة: {p.monitorFares}، آخر قراءة {p.monitorLastReadingAt ? formatDateTime(p.monitorLastReadingAt) : "—"}</p> : null}
            {p.lastSuccessAt ? <p className="text-xs">آخر اتصال ناجح {formatDateTime(p.lastSuccessAt)}</p> : null}
            {p.lastErrorAt ? <p className="text-xs text-[var(--nh-warning-ink)]">آخر خطأ {formatDateTime(p.lastErrorAt)}: <bdi>{p.lastError}</bdi></p> : null}
            {p.suspendedUntil ? <p className="text-xs font-bold text-destructive">موقوف مؤقتًا حتى {formatDateTime(p.suspendedUntil)}</p> : null}
            {p.requirements.length ? <p className="text-xs text-muted-foreground">للربط الآلي يلزم: {p.requirements.join("، ")}.</p> : null}
            {p.code === "MANUAL" ? <p className="text-xs text-muted-foreground">الحجز والإصدار يدويان من «حجز الطيران» داخل كل طلب. الإصدار الآلي متوقف لكل الشركات.</p> : null}
          </li>
        ))}</ul>
      </Card>
      <Card title="مواعيد قراءة الجداول والأسعار">
        <form onSubmit={save} className="space-y-4 p-5">
          <p className="text-sm text-muted-foreground">تُطبَّق على المصادر المتصلة آليًا. بحث العملاء يقرأ من المخزّن فقط، ولا يتصل بالشركات.</p>
          <label className="inline-flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={settings.enabled} onChange={(e) => set({ enabled: e.target.checked })} />القراءة المجدولة مفعّلة</label>
          <div className="grid gap-3 sm:grid-cols-3">{NUMBERS.map(([key, label]) => <label key={key} className="text-xs font-bold">{label}<input type="number" min={1} required value={settings[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} className={field} /></label>)}</div>
          <fieldset className="space-y-2"><legend className="text-sm font-bold">الخطوط</legend>
            {settings.routes.map((r, i) => { const edit = (patch: Partial<typeof r>) => set({ routes: settings.routes.map((x, k) => (k === i ? { ...x, ...patch } : x)) }); return (
              <div key={i} className="flex flex-wrap items-end gap-3"><label className="text-xs">من<input dir="ltr" required maxLength={3} value={r.origin} onChange={(e) => edit({ origin: e.target.value.toUpperCase() })} className={field} /></label><label className="text-xs">إلى<input dir="ltr" required maxLength={3} value={r.destination} onChange={(e) => edit({ destination: e.target.value.toUpperCase() })} className={field} /></label>
                <label className="inline-flex items-center gap-1 pb-2 text-xs"><input type="checkbox" checked={r.highDemand} onChange={(e) => edit({ highDemand: e.target.checked })} />خط مطلوب</label><button type="button" className="pb-2 text-xs underline" onClick={() => set({ routes: settings.routes.filter((_, k) => k !== i) })}>حذف</button></div>); })}
            <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} onClick={() => set({ routes: [...settings.routes, { origin: "", destination: "", highDemand: false }] })}><Plus aria-hidden="true" />إضافة خط</button>
          </fieldset>
          {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
          <button type="submit" disabled={busy} className={cx(btn.base, btn.primary, btn.md)}>{busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}حفظ</button>
        </form>
      </Card>
    </div>
  );
}
