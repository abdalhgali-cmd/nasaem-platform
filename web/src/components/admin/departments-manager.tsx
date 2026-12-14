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

type Member = { userId: string; fullName: string; available: boolean; openCases: number; eligible: boolean; lastAssignedAt: string | null };
type Department = { key: string; name: string; autoAssign: boolean; active: boolean; members: Member[] };
type Payload = { departments: Department[]; employees: { id: string; fullName: string }[] };
type Mine = { key: string; name: string; autoAssign: boolean; available: boolean };

export function DepartmentsManager() {
  const [role, setRole] = React.useState<string | null>(null);
  React.useEffect(() => {
    fetch(`${API_URL}/auth/me`, { credentials: "include" }).then((r) => r.json()).then((p) => setRole(p?.data?.role || "")).catch(() => setRole(""));
  }, []);
  if (role === null) return null;
  if (role === "ADMIN" || role === "SUPER_ADMIN") return <ManagerDepartments />;
  if (role === "EMPLOYEE") return <MyAvailability />;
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

  async function save(department: Department, change: Partial<Pick<Department, "autoAssign">> & { members?: { userId: string; available: boolean }[] }) {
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
  const memberList = (d: Department) => d.members.map((m) => ({ userId: m.userId, available: m.available }));

  return (
    <section className="mb-6 rounded-2xl border border-border bg-card p-4" data-testid="departments-manager">
      <h2 className="flex items-center gap-2 text-base font-black"><Users className="size-4" />الأقسام والإسناد التلقائي</h2>
      <p className="mt-1 text-xs text-muted-foreground">عند تفعيل الإسناد التلقائي يُسند كل طلب جديد للقسم إلى الموظف المتاح الأقل طلبات مفتوحة. العضوية لا تمنح أي صلاحية مالية.</p>
      {error ? <p role="alert" className="mt-2 text-sm font-bold text-destructive">{error}</p> : null}
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        {data.departments.map((d) => {
          const candidates = data.employees.filter((e) => !d.members.some((m) => m.userId === e.id));
          return (
            <article key={d.key} className="rounded-xl border border-border p-3" data-testid={`department-${d.key}`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold">{d.name}</h3>
                <label className="flex items-center gap-2 text-xs font-bold">
                  <input type="checkbox" data-testid={`department-${d.key}-auto`} checked={d.autoAssign} disabled={busy === d.key} onChange={(e) => void save(d, { autoAssign: e.target.checked })} />
                  إسناد تلقائي
                </label>
              </div>
              <ul className="mt-2 space-y-1 text-sm">
                {d.members.length ? d.members.map((m) => (
                  <li key={m.userId} className="flex flex-wrap items-center gap-2">
                    <span className={cx("font-bold", !m.eligible && "line-through opacity-60")}>{m.fullName}</span>
                    <span className="text-xs text-muted-foreground">مفتوحة: {m.openCases}</span>
                    <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={m.available} disabled={busy === d.key} onChange={(e) => void save(d, { members: memberList(d).map((x) => (x.userId === m.userId ? { ...x, available: e.target.checked } : x)) })} />متاح</label>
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
    </section>
  );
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
