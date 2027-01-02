"use client";

// Egypt approval terms (backend egypt-terms.js): the validity sold, a timed
// offer, and the circular lead times. Requests already sent keep the validity
// they were sold with. The emergency fee is set with the service prices.

import * as React from "react";
import { Loader2, Plane } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { btn, Card, cx, Notice } from "@/components/admin/operations/ops-ui";

type Terms = { validityMonths: number; promotion: { label: string; validityMonths: number; until: string } | null; circularLeadHours: number; emergencyTargetHours: number };
const field = "mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal";

export function EgyptTermsManager() {
  const [value, setValue] = React.useState<Terms | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: "error" | "success"; text: string } | null>(null);
  React.useEffect(() => {
    adminRequest<{ data: { settings: Terms } }>("/egypt-terms")
      .then((payload) => setValue(payload.data.settings))
      .catch((err) => setNotice({ tone: "error", text: err instanceof Error ? err.message : "تعذر تحميل شروط الموافقة" }));
  }, []);
  if (!value) return notice ? <Notice tone="error">{notice.text}</Notice> : null;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const payload = await adminRequest<{ data: { settings: Terms } }>("/egypt-terms", { method: "PUT", body: JSON.stringify(value) });
      setValue(payload.data.settings);
      setNotice({ tone: "success", text: "حُفظت الشروط. الطلبات السابقة تبقى على صلاحيتها." });
    } catch (err) {
      setNotice({ tone: "error", text: err instanceof Error ? err.message : "تعذر حفظ الشروط" });
    } finally {
      setBusy(false);
    }
  }
  const number = (key: "validityMonths" | "circularLeadHours" | "emergencyTargetHours", label: string, min: number, max: number) => (
    <label className="text-xs font-bold">{label}<input type="number" min={min} max={max} required value={value[key]} onChange={(e) => setValue({ ...value, [key]: Number(e.target.value) })} className={field} /></label>
  );
  return (
    <div className="mx-auto max-w-5xl px-4 pb-7 sm:px-6 lg:px-10" data-testid="egypt-terms">
      <Card title="شروط الموافقة الأمنية لمصر" icon={<Plane className="size-4" aria-hidden="true" />}>
        <form onSubmit={save} className="space-y-4 p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            {number("validityMonths", "صلاحية الموافقة (أشهر)", 1, 24)}
            {number("circularLeadHours", "أقل مدة للتعميم المعتاد (ساعة)", 24, 336)}
            {number("emergencyTargetHours", "المدة المستهدفة للطارئ (ساعة)", 6, 72)}
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(value.promotion)} onChange={(e) => setValue({ ...value, promotion: e.target.checked ? { label: "", validityMonths: 1, until: "" } : null })} />عرض بصلاحية مختلفة</label>
          {value.promotion ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-bold">اسم العرض<input required minLength={2} maxLength={80} value={value.promotion.label} onChange={(e) => setValue({ ...value, promotion: { ...value.promotion!, label: e.target.value } })} className={field} /></label>
              <label className="text-xs font-bold">صلاحية العرض (أشهر)<input type="number" min={1} max={24} required value={value.promotion.validityMonths} onChange={(e) => setValue({ ...value, promotion: { ...value.promotion!, validityMonths: Number(e.target.value) } })} className={field} /></label>
              <label className="text-xs font-bold">آخر يوم للعرض<input type="date" required value={value.promotion.until} onChange={(e) => setValue({ ...value, promotion: { ...value.promotion!, until: e.target.value } })} className={field} /></label>
            </div>
          ) : null}
          {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
          <button type="submit" disabled={busy} className={cx(btn.base, btn.primary, btn.md)}>{busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}حفظ الشروط</button>
        </form>
      </Card>
    </div>
  );
}
