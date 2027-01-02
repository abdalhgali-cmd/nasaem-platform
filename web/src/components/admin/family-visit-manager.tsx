"use client";

// The family visit's rules and biometric centers (backend family-visit/): what
// each relationship asks for, which originals and attestations, the age of
// minors, the centers and the reminder times. Submitted requests keep the
// rules they were sent under.

import * as React from "react";
import { Loader2, MapPin, Plus, Users2 } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { btn, Card, cx, Notice } from "@/components/admin/operations/ops-ui";

type Evidence = { label: string; hint: string; originalRequired: boolean; attestations: string[]; assistance: ("OBTAIN" | "ATTEST")[] };
type Relation = { value: string; label: string; evidence: string[]; review: boolean; active: boolean };
type Rules = { evidence: Record<string, Evidence>; relations: Relation[]; minorAge: number; minorEvidence: string[]; nameDifferenceEvidence: string[] };
type Center = { id: string; name: string; city: string; active: boolean; address: string; mapUrl: string; branch: string; workingHours: string; instructions: string; holidays: string[] };
type Biometrics = { centers: Center[]; preferredWeekdays: number[]; arriveBeforeHours: number; remindBeforeHours: number; checkAfterHours: number; platformAfterDays: number };
const field = "mt-1 block h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal";
const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

function useSetting<T>(path: string) {
  const [value, setValue] = React.useState<T | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: "error" | "success"; text: string } | null>(null);
  React.useEffect(() => {
    adminRequest<{ data: { settings: T } }>(path).then((p) => setValue(p.data.settings)).catch((e) => setNotice({ tone: "error", text: e instanceof Error ? e.message : "تعذر التحميل" }));
  }, [path]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const payload = await adminRequest<{ data: { settings: T } }>(path, { method: "PUT", body: JSON.stringify(value) });
      setValue(payload.data.settings);
      setNotice({ tone: "success", text: "حُفظت الإعدادات. الطلبات السابقة تبقى على قواعدها." });
    } catch (err) {
      setNotice({ tone: "error", text: err instanceof Error ? err.message : "تعذر الحفظ" });
    } finally {
      setBusy(false);
    }
  }
  const footer = <>{notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}<button type="submit" disabled={busy} className={cx(btn.base, btn.primary, btn.md)}>{busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}حفظ</button></>;
  return { value, setValue, save, footer, notice };
}

function RulesEditor() {
  const { value, setValue, save, footer, notice } = useSetting<Rules>("/family-visit/rules");
  if (!value) return notice ? <Notice tone="error">{notice.text}</Notice> : null;
  const keys = Object.keys(value.evidence);
  const picks = (selected: string[], onChange: (next: string[]) => void) => <div className="mt-1 flex flex-wrap gap-3">{keys.map((key) => <label key={key} className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={selected.includes(key)} onChange={() => onChange(toggle(selected, key))} />{value.evidence[key].label}</label>)}</div>;
  const setRelation = (index: number, patch: Partial<Relation>) => setValue({ ...value, relations: value.relations.map((r, i) => (i === index ? { ...r, ...patch } : r)) });
  const setEvidence = (key: string, patch: Partial<Evidence>) => setValue({ ...value, evidence: { ...value.evidence, [key]: { ...value.evidence[key], ...patch } } });
  return (
    <Card title="الزيارة العائلية: قواعد المستندات" icon={<Users2 className="size-4" aria-hidden="true" />}>
      <form onSubmit={save} className="space-y-5 p-5" data-testid="family-visit-rules">
        <section className="space-y-3"><h3 className="text-sm font-bold">ما يُطلب لكل صلة قرابة</h3>
          {value.relations.map((r, index) => (
            <div key={r.value} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-4"><b className="text-sm">{r.label}</b>
                <label className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={r.review} onChange={(e) => setRelation(index, { review: e.target.checked })} />يراجعها موظف</label>
                <label className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={r.active} onChange={(e) => setRelation(index, { active: e.target.checked })} />متاحة للعميل</label></div>
              {picks(r.evidence, (evidence) => setRelation(index, { evidence }))}
            </div>
          ))}
        </section>
        <section className="grid gap-4 sm:grid-cols-3">
          <label className="text-xs font-bold">يُعد قاصرًا دون (سنة)<input type="number" min={1} max={25} required value={value.minorAge} onChange={(e) => setValue({ ...value, minorAge: Number(e.target.value) })} className={field} /></label>
          <div className="text-xs font-bold sm:col-span-2">للقاصر إذا لم يكن صاحب الدعوة والده{picks(value.minorEvidence, (minorEvidence) => setValue({ ...value, minorEvidence }))}</div>
          <div className="text-xs font-bold sm:col-span-3">عند اختلاف كتابة الاسم{picks(value.nameDifferenceEvidence, (nameDifferenceEvidence) => setValue({ ...value, nameDifferenceEvidence }))}</div>
        </section>
        <section className="space-y-3"><h3 className="text-sm font-bold">المستندات</h3>
          {keys.map((key) => { const e = value.evidence[key]; return (
            <div key={key} className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2">
              <label className="text-xs font-bold">الاسم<input required maxLength={120} value={e.label} onChange={(x) => setEvidence(key, { label: x.target.value })} className={field} /></label>
              <label className="text-xs font-bold">توضيح للعميل<input maxLength={300} value={e.hint} onChange={(x) => setEvidence(key, { hint: x.target.value })} className={field} /></label>
              <label className="text-xs font-bold">جهات التوثيق (افصل بينها بفاصلة)<input value={e.attestations.join("، ")} onChange={(x) => setEvidence(key, { attestations: x.target.value.split(/[،,]\s*/).map((t) => t.trimStart()).filter((t, i, list) => t || i === list.length - 1).slice(0, 4) })} onBlur={() => setEvidence(key, { attestations: e.attestations.map((t) => t.trim()).filter(Boolean) })} className={field} /></label>
              <div className="flex flex-wrap items-end gap-4 text-xs">
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={e.originalRequired} onChange={(x) => setEvidence(key, { originalRequired: x.target.checked })} />يلزم الأصل</label>
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={e.assistance.includes("OBTAIN")} onChange={() => setEvidence(key, { assistance: toggle(e.assistance, "OBTAIN") })} />نستخرجه للعميل</label>
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={e.assistance.includes("ATTEST")} onChange={() => setEvidence(key, { assistance: toggle(e.assistance, "ATTEST") })} />نوثقه للعميل</label>
              </div>
            </div>); })}
        </section>
        {footer}
      </form>
    </Card>
  );
}

function CentersEditor() {
  const { value, setValue, save, footer, notice } = useSetting<Biometrics>("/family-visit/centers");
  if (!value) return notice ? <Notice tone="error">{notice.text}</Notice> : null;
  const setCenter = (index: number, patch: Partial<Center>) => setValue({ ...value, centers: value.centers.map((c, i) => (i === index ? { ...c, ...patch } : c)) });
  const number = (key: "arriveBeforeHours" | "remindBeforeHours" | "checkAfterHours" | "platformAfterDays", label: string, min: number, max: number) => <label className="text-xs font-bold">{label}<input type="number" min={min} max={max} required value={value[key]} onChange={(e) => setValue({ ...value, [key]: Number(e.target.value) })} className={field} /></label>;
  const add = () => { let n = value.centers.length + 1; while (value.centers.some((c) => c.id === `center-${n}`)) n += 1; setValue({ ...value, centers: [...value.centers, { id: `center-${n}`, name: "", city: "", active: true, address: "", mapUrl: "", branch: "", workingHours: "", instructions: "", holidays: [] }] }); };
  return (
    <Card title="الزيارة العائلية: مراكز البصمة والمواعيد" icon={<MapPin className="size-4" aria-hidden="true" />}>
      <form onSubmit={save} className="space-y-5 p-5" data-testid="family-visit-centers">
        {value.centers.map((c, index) => (
          <fieldset key={c.id} className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2">
            <legend className="px-1 text-sm font-bold">{c.name || "مركز جديد"}</legend>
            {([["name", "الاسم", 120, true], ["city", "المدينة", 80, true], ["address", "العنوان", 300, false], ["mapUrl", "رابط الموقع (https)", 500, false], ["branch", "فرع الوكالة القريب", 300, false], ["workingHours", "ساعات العمل", 200, false], ["instructions", "تعليمات للعميل", 1000, false]] as const).map(([key, label, max, required]) => <label key={key} className="text-xs font-bold">{label}<input required={required} maxLength={max} dir={key === "mapUrl" ? "ltr" : undefined} value={c[key]} onChange={(e) => setCenter(index, { [key]: e.target.value })} className={field} /></label>)}
            <label className="text-xs font-bold">أيام إغلاق المركز<input type="date" value="" onChange={(e) => e.target.value && setCenter(index, { holidays: [...new Set([...c.holidays, e.target.value])].sort() })} className={field} /><span className="mt-1 flex flex-wrap gap-2 font-normal">{c.holidays.map((h) => <button key={h} type="button" className="underline" onClick={() => setCenter(index, { holidays: c.holidays.filter((x) => x !== h) })}><bdi dir="ltr">{h}</bdi> ×</button>)}</span></label>
            <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={c.active} onChange={(e) => setCenter(index, { active: e.target.checked })} />متاح للعملاء</label>
          </fieldset>
        ))}
        <button type="button" onClick={add} className={cx(btn.base, btn.secondary, btn.sm)}><Plus aria-hidden="true" />إضافة مركز</button>
        <fieldset><legend className="text-xs font-bold">الأيام المقترحة أولًا</legend><div className="mt-1 flex flex-wrap gap-3">{DAYS.map((name, day) => <label key={name} className="inline-flex items-center gap-1 text-sm"><input type="checkbox" checked={value.preferredWeekdays.includes(day)} onChange={() => setValue({ ...value, preferredWeekdays: toggle(value.preferredWeekdays, day) })} />{name}</label>)}</div></fieldset>
        <div className="grid gap-3 sm:grid-cols-4">
          {number("arriveBeforeHours", "الحضور للفرع قبل الموعد (ساعة)", 0, 12)}
          {number("remindBeforeHours", "التذكير قبل الموعد (ساعة)", 1, 168)}
          {number("checkAfterHours", "تنبيه الموظف بعد الموعد (ساعة)", 1, 24)}
          {number("platformAfterDays", "متابعة المنصة بعد (يوم)", 1, 14)}
        </div>
        {footer}
      </form>
    </Card>
  );
}

export function FamilyVisitManager() {
  return <div className="mx-auto max-w-5xl space-y-6 px-4 pb-7 sm:px-6 lg:px-10"><RulesEditor /><CentersEditor /></div>;
}
