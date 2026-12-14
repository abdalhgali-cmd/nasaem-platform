"use client";

import * as React from "react";
import { Loader2, Sparkles } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";

// Phase 9 — the manager decides which employees receive new Umrah / Egypt
// clearance requests automatically. A new request goes to the qualified
// active employee with the fewest open requests (tie: the one who waited
// longest). Managers and accountants are never auto-assigned; with nobody
// qualified a request stays unassigned for the manual claim.
type Kind = "UMRAH" | "EGYPT_CLEARANCE";
type StaffRow = { id: string; fullName: string; employeeNo: string; status: string; serviceKinds: Kind[]; openRequests: number; lastAssignedAt: string | null };

const KIND_LABELS: Record<Kind, string> = { UMRAH: "العمرة", EGYPT_CLEARANCE: "موافقة مصر الأمنية" };
const STATUS_LABELS: Record<string, string> = { ACTIVE: "نشط", INACTIVE: "غير نشط", SUSPENDED: "موقوف" };

export function AutoAssignmentEligibility() {
  const [isManager, setIsManager] = React.useState<boolean | null>(null);
  const [kinds, setKinds] = React.useState<Kind[]>([]);
  const [staff, setStaff] = React.useState<StaffRow[]>([]);
  const [working, setWorking] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    void (async () => {
      try {
        const me = await adminRequest<{ data: { role: string } }>("/auth/me");
        const manager = ["SUPER_ADMIN", "ADMIN"].includes(me.data.role);
        setIsManager(manager);
        if (!manager) return;
        const payload = await adminRequest<{ data: { serviceKinds: Kind[]; staff: StaffRow[] } }>("/staff-qualifications");
        setKinds(payload.data.serviceKinds);
        setStaff(payload.data.staff);
      } catch (err) {
        setError(err instanceof Error ? err.message : "تعذر تحميل أهلية الموظفين");
      }
    })();
  }, []);

  async function toggle(row: StaffRow, kind: Kind) {
    const next = row.serviceKinds.includes(kind) ? row.serviceKinds.filter((k) => k !== kind) : [...row.serviceKinds, kind];
    setWorking(`${row.id}:${kind}`);
    setError("");
    try {
      const payload = await adminRequest<{ data: { serviceKinds: Kind[] } }>(`/staff-qualifications/${row.id}`, { method: "PUT", body: JSON.stringify({ serviceKinds: next }) });
      setStaff((current) => current.map((item) => (item.id === row.id ? { ...item, serviceKinds: payload.data.serviceKinds } : item)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر حفظ الأهلية");
    } finally {
      setWorking(null);
    }
  }

  if (!isManager) return null;

  return (
    <section className="mx-auto max-w-7xl px-4 pt-7 sm:px-6 lg:px-10" data-testid="auto-assignment-eligibility">
      <div className="rounded-3xl border border-border bg-card p-5 shadow-sm sm:p-7">
        <div className="flex items-start gap-3">
          <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Sparkles className="size-5" /></div>
          <div>
            <h2 className="text-xl font-black">التوزيع التلقائي للطلبات</h2>
            <p className="mt-1 text-sm leading-7 text-muted-foreground">
              يُسند كل طلب جديد تلقائيًا إلى الموظف المؤهل النشط صاحب أقل عدد من الطلبات المفتوحة، وعند التساوي إلى من مضى على آخر إسناد له وقت أطول. المديرون والمحاسبون لا يُسند إليهم تلقائيًا. إذا لم يوجد موظف مؤهل يبقى الطلب غير مسند ويمكن استلامه يدويًا، ويمكنك إعادة الإسناد في أي وقت من صفحة الطلب.
            </p>
          </div>
        </div>
        {error ? <p role="alert" className="mt-4 rounded-2xl border border-destructive/20 bg-destructive/5 p-3 text-sm font-bold text-destructive">{error}</p> : null}
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th className="px-3 py-3 text-start">الموظف</th>
                <th className="px-3 py-3 text-start">الحالة</th>
                <th className="px-3 py-3 text-start">طلبات مفتوحة</th>
                {kinds.map((kind) => <th key={kind} className="px-3 py-3 text-start">{KIND_LABELS[kind] || kind}</th>)}
              </tr>
            </thead>
            <tbody>
              {staff.length === 0 ? <tr><td colSpan={3 + kinds.length} className="px-3 py-8 text-center text-muted-foreground">لا يوجد موظفون بدور «موظف» في مؤسستك.</td></tr> : null}
              {staff.map((row) => (
                <tr key={row.id} className="border-b border-border/70">
                  <td className="px-3 py-3 font-bold">{row.fullName} <span className="font-mono text-xs text-muted-foreground" dir="ltr">{row.employeeNo}</span></td>
                  <td className="px-3 py-3">{STATUS_LABELS[row.status] || row.status}{row.status !== "ACTIVE" && row.serviceKinds.length ? <span className="ms-2 text-xs text-muted-foreground">(لن يُسند إليه حتى يُفعَّل)</span> : null}</td>
                  <td className="px-3 py-3">{row.openRequests}</td>
                  {kinds.map((kind) => {
                    const key = `${row.id}:${kind}`;
                    return (
                      <td key={kind} className="px-3 py-3">
                        <label className="inline-flex items-center gap-2 font-bold">
                          <input type="checkbox" className="size-4" checked={row.serviceKinds.includes(kind)} disabled={working !== null} onChange={() => void toggle(row, kind)} aria-label={`${row.fullName} مؤهل لـ${KIND_LABELS[kind] || kind}`} />
                          {working === key ? <Loader2 className="size-4 animate-spin" /> : null}
                        </label>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
