"use client";

// Staff departments (backend staff-departments): managers choose each
// department's employees, turn auto-assignment of its new requests on or off
// and see each member's open cases; an employee marks themselves available or
// not. Membership grants no permission — roles still decide who may confirm
// payments, refund or change prices.

import * as React from "react";
import { Loader2, Users } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { API_URL } from "@/lib/api-url";
import { btn, cx } from "@/components/admin/operations/ops-ui";

type Member = { userId: string; fullName: string; available: boolean; maxOpenCases: number | null; onDuty: boolean; openCases: number; eligible: boolean; lastAssignedAt: string | null };
type Schedule = Record<string, { from: string; to: string }[]> | null;
type Department = { key: string; name: string; autoAssign: boolean; active: boolean; restrictToMembers: boolean; conversationsOnly: boolean; members: Member[] };
type Person = { id: string; fullName: string; workSchedule?: Schedule };
type Payload = { departments: Department[]; waiting: number; employees: Person[]; candidates: Record<string, Person[]> };
type Mine = { key: string; name: string; autoAssign: boolean; available: boolean };

export function DepartmentsManager() {
  const [role, setRole] = React.useState<string | null>(null);
  React.useEffect(() => {
    fetch(`${API_URL}/auth/me`, { credentials: "include" }).then((r) => r.json()).then((p) => setRole(p?.data?.role || "")).catch(() => setRole(""));
  }, []);
  if (role === null) return null;
  if (role === "ADMIN" || role === "SUPER_ADMIN") return <ManagerDepartments />;
  if (role === "EMPLOYEE" || role === "ACCOUNTANT") return <MyAvailability />;
  return null;
}

function ManagerDepartments() {
  const [data, setData] = React.useState<Payload | null>(null);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);

  React.useEffect(() => {
    adminRequest<{ data: Payload }>("/staff-departments")
      .then((payload) => setData(payload.data))
      .catch((err) => setError(err instanceof Error ? err.message : "تعذر تحميل الأقسام"));
  }, []);

  async function save(department: Department, change: Partial<Pick<Department, "autoAssign" | "restrictToMembers">> & { members?: { userId: string; available: boolean; maxOpenCases?: number | null }[] }) {
    setBusy(department.key);
    setError("");
    try {
      const payload = await adminRequest<{ data: Payload }>(`/staff-departments/${department.key}`, { method: "PUT", body: JSON.stringify(change) });
      setData(payload.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر حفظ القسم");
    } finally {
      setBusy(null);
    }
  }

  if (!data) return error ? <p role="alert" className="text-sm font-bold text-destructive">{error}</p> : <p className="text-sm text-muted-foreground"><Loader2 className="inline size-4 animate-spin" /> جارٍ تحميل الأقسام…</p>;
  const memberList = (d: Department) => d.members.map((m) => ({ userId: m.userId, available: m.available, maxOpenCases: m.maxOpenCases }));

  return (
    <section className="mb-6 rounded-2xl border border-border bg-card p-4" data-testid="departments-manager">
      <h2 className="flex items-center gap-2 text-base font-black"><Users className="size-4" />الأقسام والإسناد التلقائي</h2>
      <p className="mt-1 text-xs text-muted-foreground">عند تفعيل الإسناد التلقائي يذهب كل طلب جديد إلى الموظف المتاح داخل دوامه والأقل ضغطًا (الطلب العاجل أو المتأخر يُحسب أثقل). إن لم يوجد أحد ينتظر الطلب في القسم. العضوية لا تمنح أي صلاحية مالية.</p>
      {data.waiting ? <p className="mt-2 text-sm font-bold" data-testid="waiting-requests">طلبات تنتظر موظفًا متاحًا: {data.waiting}</p> : null}
      {error ? <p role="alert" className="mt-2 text-sm font-bold text-destructive">{error}</p> : null}
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        {data.departments.map((d) => {
          const candidates = (d.conversationsOnly ? data.candidates[d.key] || [] : data.employees).filter((e) => !d.members.some((m) => m.userId === e.id));
          return (
            <article key={d.key} className="rounded-xl border border-border p-3" data-testid={`department-${d.key}`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold">{d.name}</h3>
                <label className="flex items-center gap-2 text-xs font-bold">
                  <input type="checkbox" data-testid={`department-${d.key}-auto`} checked={d.autoAssign} disabled={busy === d.key} onChange={(e) => void save(d, { autoAssign: e.target.checked })} />
                  إسناد تلقائي
                </label>
              </div>
              {d.conversationsOnly ? <p className="mt-1 text-xs text-muted-foreground">يستقبل محادثات العملاء فقط.</p> : <label className="mt-1 flex items-center gap-2 text-xs"><input type="checkbox" data-testid={`department-${d.key}-restrict`} checked={d.restrictToMembers} disabled={busy === d.key} onChange={(e) => void save(d, { restrictToMembers: e.target.checked })} />لا يعدّل طلبات القسم إلا أعضاؤه أو من أُسند إليه الطلب</label>}
              <ul className="mt-2 space-y-1 text-sm">
                {d.members.length ? d.members.map((m) => (
                  <li key={m.userId} className="flex flex-wrap items-center gap-2">
                    <span className={cx("font-bold", !m.eligible && "line-through opacity-60")}>{m.fullName}</span>
                    <span className="text-xs text-muted-foreground">مفتوحة: {m.openCases}{m.onDuty ? "" : " · خارج الدوام"}</span>
                    <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={m.available} disabled={busy === d.key} onChange={(e) => void save(d, { members: memberList(d).map((x) => (x.userId === m.userId ? { ...x, available: e.target.checked } : x)) })} />متاح</label>
                    {d.conversationsOnly ? null : <label className="flex items-center gap-1 text-xs">الحد<input type="number" min={1} max={1000} key={`${m.userId}-${m.maxOpenCases}`} defaultValue={m.maxOpenCases ?? ""} placeholder="بلا" disabled={busy === d.key} className="h-8 w-16 rounded-md border border-border bg-background px-2" onBlur={(e) => { const max = e.target.value ? Number(e.target.value) : null; if (max !== m.maxOpenCases) void save(d, { members: memberList(d).map((x) => (x.userId === m.userId ? { ...x, maxOpenCases: max } : x)) }); }} /></label>}
                    <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} disabled={busy === d.key} onClick={() => void save(d, { members: memberList(d).filter((x) => x.userId !== m.userId) })}>إزالة</button>
                  </li>
                )) : <li className="text-xs text-muted-foreground">لا أعضاء بعد.</li>}
              </ul>
              {candidates.length ? (
                <select aria-label={`إضافة موظف إلى ${d.name}`} data-testid={`department-${d.key}-add`} className="mt-2 h-9 w-full rounded-lg border border-border bg-background px-2 text-sm" value="" disabled={busy === d.key}
                  onChange={(e) => { if (e.target.value) void save(d, { members: [...memberList(d), { userId: e.target.value, available: true }] }); }}>
                  <option value="">إضافة موظف…</option>
                  {candidates.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
                </select>
              ) : null}
            </article>
          );
        })}
      </div>
      <WorkSchedules people={data.employees} onSaved={setData} />
      <ExpediteSetting />
    </section>
  );
}

const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

// Weekly hours of one employee (Khartoum). No hours: always counted as on duty.
function WorkSchedules({ people, onSaved }: { people: Person[]; onSaved: (data: Payload) => void }) {
  const [userId, setUserId] = React.useState("");
  const [days, setDays] = React.useState<Record<string, { from: string; to: string }>>({});
  const [message, setMessage] = React.useState("");
  function pick(id: string) {
    setUserId(id);
    setMessage("");
    const schedule = people.find((p) => p.id === id)?.workSchedule || {};
    setDays(Object.fromEntries(Object.entries(schedule).filter(([, periods]) => periods.length).map(([day, periods]) => [day, periods[0]])));
  }
  async function save() {
    try {
      const workSchedule = Object.keys(days).length ? Object.fromEntries(Object.entries(days).map(([day, period]) => [day, [period]])) : null;
      onSaved((await adminRequest<{ data: Payload }>(`/staff-departments/staff/${userId}/schedule`, { method: "PUT", body: JSON.stringify({ workSchedule }) })).data);
      setMessage(workSchedule ? "حُفظ الدوام." : "أُزيل الدوام؛ يُحسب الموظف متاحًا دائمًا.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "تعذر حفظ الدوام");
    }
  }
  return (
    <div className="mt-4 rounded-xl border border-border p-3 text-sm" data-testid="work-schedules">
      <label className="flex flex-wrap items-center gap-2 font-bold">دوام الموظف<select value={userId} onChange={(e) => pick(e.target.value)} className="h-9 rounded-lg border border-border bg-background px-2 font-normal"><option value="">اختر موظفًا…</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select></label>
      {userId ? (
        <div className="mt-3 grid gap-2">
          {DAYS.map((name, day) => {
            const period = days[day];
            return (
              <div key={name} className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex w-24 items-center gap-2"><input type="checkbox" checked={Boolean(period)} onChange={(e) => setDays((d) => { const next = { ...d }; if (e.target.checked) next[day] = { from: "09:00", to: "17:00" }; else delete next[day]; return next; })} />{name}</label>
                {period ? <><input type="time" aria-label={`بداية ${name}`} value={period.from} onChange={(e) => setDays({ ...days, [day]: { ...period, from: e.target.value } })} className="h-8 rounded-md border border-border bg-background px-2" /><span>إلى</span><input type="time" aria-label={`نهاية ${name}`} value={period.to} onChange={(e) => setDays({ ...days, [day]: { ...period, to: e.target.value } })} className="h-8 rounded-md border border-border bg-background px-2" /></> : <span className="text-muted-foreground">لا دوام</span>}
              </div>
            );
          })}
          <button type="button" className={cx(btn.base, btn.primary, btn.sm, "w-fit")} onClick={() => void save()}>حفظ الدوام</button>
        </div>
      ) : null}
      {message ? <p role="status" className="mt-2 text-xs font-bold">{message}</p> : null}
    </div>
  );
}

function ExpediteSetting() {
  const [enabled, setEnabled] = React.useState<boolean | null>(null);
  React.useEffect(() => { adminRequest<{ data: { settings: { enabled: boolean } } }>("/request-expedite/settings").then((p) => setEnabled(p.data.settings.enabled)).catch(() => setEnabled(null)); }, []);
  if (enabled === null) return null;
  return <label className="mt-4 flex items-center gap-2 text-sm font-bold"><input type="checkbox" data-testid="expedite-enabled" checked={enabled} onChange={(e) => { const next = e.target.checked; adminRequest("/request-expedite/settings", { method: "PUT", body: JSON.stringify({ enabled: next }) }).then(() => setEnabled(next)).catch(() => { /* the box keeps the saved value */ }); }} />خدمة «تسريع الطلب» المجانية متاحة للعملاء</label>;
}

function MyAvailability() {
  const [mine, setMine] = React.useState<Mine[] | null>(null);
  const [message, setMessage] = React.useState("");
  React.useEffect(() => {
    adminRequest<{ data: Mine[] }>("/staff-departments/me").then((p) => setMine(p.data)).catch(() => setMine([]));
  }, []);
  if (!mine?.length) return null;
  async function toggle(department: Mine, available: boolean) {
    setMessage("");
    try {
      await adminRequest("/staff-departments/me/availability", { method: "PATCH", body: JSON.stringify({ key: department.key, available }) });
      setMine((current) => (current || []).map((d) => (d.key === department.key ? { ...d, available } : d)));
      setMessage(available ? "أصبحت متاحًا لاستلام الطلبات الجديدة." : "لن تُسند إليك طلبات جديدة تلقائيًا.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "تعذر حفظ التوفر");
    }
  }
  return (
    <section className="mb-6 rounded-2xl border border-border bg-card p-4" data-testid="my-availability">
      <h2 className="text-base font-black">توفري لاستلام الطلبات</h2>
      <ul className="mt-2 space-y-1 text-sm">
        {mine.map((d) => (
          <li key={d.key}><label className="flex items-center gap-2"><input type="checkbox" checked={d.available} onChange={(e) => void toggle(d, e.target.checked)} />{d.name}{d.autoAssign ? "" : " (الإسناد التلقائي غير مفعّل)"}</label></li>
        ))}
      </ul>
      {message ? <p role="status" className="mt-2 text-xs font-bold">{message}</p> : null}
    </section>
  );
}
