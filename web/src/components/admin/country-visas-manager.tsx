"use client";

// Processing targets of the country visas and Uganda's express option
// (backend country-visas.js). Prices are set with the service prices.

import * as React from "react";
import { Globe2, Loader2 } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { btn, Card, cx, Notice } from "@/components/admin/operations/ops-ui";

type Settings = { ethiopia: { targetHours: number }; southSudan: { targetHours: number }; uganda: { targetHours: number; expressEnabled: boolean; expressHours: number } };
const field = "mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal";

export function CountryVisasManager() {
  const [value, setValue] = React.useState<Settings | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: "error" | "success"; text: string } | null>(null);
  React.useEffect(() => {
    adminRequest<{ data: { settings: Settings } }>("/country-visas")
      .then((payload) => setValue(payload.data.settings))
      .catch((err) => setNotice({ tone: "error", text: err instanceof Error ? err.message : "تعذر تحميل إعدادات التأشيرات" }));
  }, []);
  if (!value) return notice ? <Notice tone="error">{notice.text}</Notice> : null;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const payload = await adminRequest<{ data: { settings: Settings } }>("/country-visas", { method: "PUT", body: JSON.stringify(value) });
      setValue(payload.data.settings);
      setNotice({ tone: "success", text: "حُفظت مدد الإنجاز. الطلبات السابقة تبقى على مدتها." });
    } catch (err) {
      setNotice({ tone: "error", text: err instanceof Error ? err.message : "تعذر حفظ الإعدادات" });
    } finally {
      setBusy(false);
    }
  }
  const hours = (label: string, current: number, onChange: (n: number) => void, min = 24, max = 720) => (
    <label className="text-xs font-bold">{label}<input type="number" required min={min} max={max} value={current} onChange={(e) => onChange(Number(e.target.value))} className={field} /></label>
  );
  return (
    <div className="mx-auto max-w-5xl px-4 pb-7 sm:px-6 lg:px-10" data-testid="country-visas">
      <Card title="تأشيرات إثيوبيا وأوغندا وجنوب السودان" icon={<Globe2 className="size-4" aria-hidden="true" />}>
        <form onSubmit={save} className="space-y-4 p-5">
          <p className="text-sm text-muted-foreground">المدد بساعات العمل حسب تقويم العمل، وهي مستهدفة لا مضمونة.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            {hours("إثيوبيا", value.ethiopia.targetHours, (n) => setValue({ ...value, ethiopia: { targetHours: n } }))}
            {hours("أوغندا — معتاد", value.uganda.targetHours, (n) => setValue({ ...value, uganda: { ...value.uganda, targetHours: n } }))}
            {hours("جنوب السودان", value.southSudan.targetHours, (n) => setValue({ ...value, southSudan: { targetHours: n } }))}
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" checked={value.uganda.expressEnabled} onChange={(e) => setValue({ ...value, uganda: { ...value.uganda, expressEnabled: e.target.checked } })} />الإصدار السريع لأوغندا متاح</label>
            {value.uganda.expressEnabled ? hours("مدة السريع", value.uganda.expressHours, (n) => setValue({ ...value, uganda: { ...value.uganda, expressHours: n } }), 12, 72) : null}
          </div>
          {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
          <button type="submit" disabled={busy} className={cx(btn.base, btn.primary, btn.md)}>{busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}حفظ المدد</button>
        </form>
      </Card>
    </div>
  );
}
