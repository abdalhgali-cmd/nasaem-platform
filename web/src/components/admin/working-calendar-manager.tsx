"use client";

// The agency's weekly and official holidays (backend working-calendar): they
// stop the "working hours" of every processing target and are never offered
// for appointments. Administrators edit; other staff see them read-only.

import * as React from "react";
import { CalendarDays, Loader2, Plus, Trash2 } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { btn, Card, cx, Notice } from "@/components/admin/operations/ops-ui";

type Holiday = { date: string; name: string };
type Calendar = { weeklyHolidays: number[]; holidays: Holiday[] };
const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

export function WorkingCalendarManager() {
  const [value, setValue] = React.useState<Calendar | null>(null);
  const [draft, setDraft] = React.useState<Holiday>({ date: "", name: "" });
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: "error" | "success"; text: string } | null>(null);

  React.useEffect(() => {
    adminRequest<{ data: { settings: Calendar } }>("/working-calendar")
      .then((payload) => setValue(payload.data.settings))
      .catch((err) => setNotice({ tone: "error", text: err instanceof Error ? err.message : "تعذر تحميل تقويم العمل" }));
  }, []);

  if (!value) return notice ? <Notice tone="error">{notice.text}</Notice> : null;

  async function save() {
    setBusy(true);
    setNotice(null);
    try {
      const payload = await adminRequest<{ data: { settings: Calendar } }>("/working-calendar", { method: "PUT", body: JSON.stringify(value) });
      setValue(payload.data.settings);
      setNotice({ tone: "success", text: "حُفظ تقويم العمل." });
    } catch (err) {
      setNotice({ tone: "error", text: err instanceof Error ? err.message : "تعذر حفظ تقويم العمل" });
    } finally {
      setBusy(false);
    }
  }
  const toggleDay = (day: number) => setValue({ ...value, weeklyHolidays: value.weeklyHolidays.includes(day) ? value.weeklyHolidays.filter((d) => d !== day) : [...value.weeklyHolidays, day] });
  const addHoliday = () => {
    if (!draft.date) return;
    setValue({ ...value, holidays: [...value.holidays.filter((h) => h.date !== draft.date), draft].sort((a, b) => a.date.localeCompare(b.date)) });
    setDraft({ date: "", name: "" });
  };

  return (
    <div className="mx-auto max-w-5xl px-4 pb-7 sm:px-6 lg:px-10" data-testid="working-calendar">
      <Card title="تقويم العمل والعطل" icon={<CalendarDays className="size-4" aria-hidden="true" />}>
        <div className="space-y-5 p-5">
          <p className="text-sm text-muted-foreground">أيام العطل لا تُحسب في مدة الإنجاز المستهدفة، ولا تُقترح للمواعيد. 72 ساعة عمل تعني ثلاثة أيام عمل.</p>
          <fieldset>
            <legend className="text-sm font-bold">العطلة الأسبوعية</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {DAYS.map((name, day) => (
                <label key={name} className="flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm">
                  <input type="checkbox" checked={value.weeklyHolidays.includes(day)} onChange={() => toggleDay(day)} />{name}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <h3 className="text-sm font-bold">العطل الرسمية</h3>
            {value.holidays.length ? (
              <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
                {value.holidays.map((h) => (
                  <li key={h.date} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span><bdi dir="ltr">{h.date}</bdi>{h.name ? ` — ${h.name}` : ""}</span>
                    <button type="button" className={cx(btn.base, btn.ghost, btn.sm)} aria-label={`حذف عطلة ${h.date}`} onClick={() => setValue({ ...value, holidays: value.holidays.filter((x) => x.date !== h.date) })}><Trash2 aria-hidden="true" /></button>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-sm text-muted-foreground">لا عطل رسمية مسجلة.</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <input type="date" aria-label="تاريخ العطلة" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} className="h-10 rounded-lg border border-border bg-background px-3 text-sm" />
              <input aria-label="اسم العطلة" placeholder="اسم العطلة" maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-sm" />
              <button type="button" className={cx(btn.base, btn.secondary, btn.md)} disabled={!draft.date} onClick={addHoliday}><Plus aria-hidden="true" />إضافة</button>
            </div>
          </div>
          {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
          <button type="button" className={cx(btn.base, btn.primary, btn.md)} disabled={busy} onClick={() => void save()}>{busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}حفظ التقويم</button>
        </div>
      </Card>
    </div>
  );
}
