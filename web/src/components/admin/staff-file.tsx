"use client";

// One employee (backend users getStaffFile): account state, the services they
// work on, payment approval, current work and recent activity. Giving payment
// approval or a new password is for the highest manager; the API decides.
import * as React from "react";
import Link from "next/link";
import { Activity, BriefcaseBusiness, KeyRound, Loader2, ShieldCheck, Wallet } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { actionLabel } from "@/lib/case-actions";
import { roleLabel, useAdminUser, type AdminUser } from "@/components/admin/admin-shell";
import { Card, Notice, btn, cx } from "@/components/admin/operations/ops-ui";

type Service = { key: string; name: string; restrictToMembers: boolean; autoAssign: boolean; available: boolean; maxOpenCases: number | null };
type StaffFileData = {
  user: { id: string; fullName: string; email: string; phone: string | null; employeeNo: string; role: AdminUser["role"]; status: string; financeAccess: boolean; lastLogin: string | null; createdAt: string; branch: { name: string } | null };
  services: Service[];
  requests: { id: string; name: string; service: string | null; dueAt: string | null; createdAt: string }[];
  tasks: { id: string; title: string; dueAt: string | null; contactRequestId: string }[];
  counts: { open: number; completed30Days: number; paymentDecisions30Days: number };
  activity: { id: string; action: string; entity: string | null; entityId: string | null; createdAt: string }[];
};
const STATUS: Record<string, string> = { ACTIVE: "نشط", INACTIVE: "غير نشط", SUSPENDED: "موقوف" };
const when = (value: string | null) => (value ? new Date(value).toLocaleString("ar-EG-u-nu-latn", { timeZone: "Africa/Khartoum", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—");

export function StaffFile({ id }: { id: string }) {
  const viewer = useAdminUser();
  const [file, setFile] = React.useState<StaffFileData | null>(null);
  const [departments, setDepartments] = React.useState<{ key: string; name: string; conversationsOnly: boolean }[]>([]);
  const [picked, setPicked] = React.useState<string[] | null>(null);
  const [notice, setNotice] = React.useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const load = React.useCallback(async () => {
    const [own, all] = await Promise.all([
      adminRequest<{ data: StaffFileData }>(`/users/${encodeURIComponent(id)}/file`),
      adminRequest<{ data: { departments: { key: string; name: string; conversationsOnly: boolean }[] } }>("/staff-departments"),
    ]);
    setFile(own.data);
    setDepartments(all.data.departments);
    setPicked(null);
  }, [id]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the first read of the page; state is set after the response.
  React.useEffect(() => { load().catch((e) => setNotice({ tone: "error", text: e instanceof Error ? e.message : "تعذر تحميل ملف الموظف" })); }, [load]);

  async function save(path: string, method: string, body: unknown, text: string) {
    setBusy(true);
    setNotice(null);
    try {
      await adminRequest(path, { method, body: JSON.stringify(body) });
      await load();
      setNotice({ tone: "success", text });
      return true;
    } catch (e) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : "تعذر الحفظ" });
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!file) return <div className="px-4 py-6 sm:px-6 lg:px-8">{notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" />}</div>;
  const { user } = file;
  const top = viewer?.role === "SUPER_ADMIN";
  const self = viewer?.id === user.id;
  const keys = picked ?? file.services.map((s) => s.key);
  // The server applies the same rule (departments.js): request services are an employee's.
  const allowed = departments.filter((d) => (user.role === "EMPLOYEE" ? !["MANAGEMENT"].includes(d.key) && (d.key !== "FINANCE" || user.financeAccess) : user.role === "ACCOUNTANT" ? d.key === "FINANCE" : d.key === "MANAGEMENT"));
  const base = `/users/${encodeURIComponent(user.id)}`;
  return (
    <div className="mx-auto grid max-w-[1560px] gap-4 px-4 py-6 sm:px-6 lg:px-8" data-testid="staff-file">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <section className="flex flex-wrap items-start justify-between gap-4 rounded-[14px] border border-border bg-card p-5">
        <div className="min-w-0"><h2 className="text-xl font-extrabold">{user.fullName}</h2>
          <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{roleLabel(user.role)} · <bdi dir="ltr">{user.employeeNo}</bdi> · <bdi dir="ltr">{user.email}</bdi>{user.branch ? ` · ${user.branch.name}` : ""}</p>
          <p className="mt-1 text-xs text-muted-foreground">آخر دخول: {when(user.lastLogin)}</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={cx("rounded-md px-3 py-1 text-sm font-bold", user.status === "ACTIVE" ? "bg-[var(--nh-success-soft)] text-[var(--nh-success-ink)]" : "bg-[var(--nh-danger-soft)] text-[var(--nh-danger-ink)]")} data-testid="staff-status">{STATUS[user.status] ?? user.status}</span>
          {self ? null : user.status === "ACTIVE"
            ? <button type="button" disabled={busy} className={cx(btn.base, btn.secondary, btn.md)} onClick={() => { if (window.confirm(`إيقاف حساب ${user.fullName}؟ تنتهي جلساته فورًا وتبقى طلباته مسندة إليه حتى تعيد إسنادها.`)) void save(`${base}/status`, "PATCH", { status: "SUSPENDED" }, "أُوقف الحساب وانتهت جلساته."); }}>إيقاف الحساب</button>
            : <button type="button" disabled={busy} className={cx(btn.base, btn.primary, btn.md)} onClick={() => void save(`${base}/status`, "PATCH", { status: "ACTIVE" }, "فُعّل الحساب.")}>تفعيل الحساب</button>}
        </div>
      </section>

      <ul className="grid grid-cols-3 gap-3 text-sm">
        {([["طلبات مفتوحة", file.counts.open], ["أكملها خلال 30 يومًا", file.counts.completed30Days], ["قرارات دفع خلال 30 يومًا", file.counts.paymentDecisions30Days]] as const).map(([label, value]) => (
          <li key={label} className="rounded-[14px] border border-border bg-card p-4"><b className="block text-2xl tabular-nums">{value}</b><span className="text-xs text-muted-foreground">{label}</span></li>
        ))}
      </ul>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Card title="الخدمات التي يعمل عليها" icon={<BriefcaseBusiness className="size-4" aria-hidden="true" />}>
          <form className="grid gap-3 p-5 text-sm" data-testid="staff-services" onSubmit={(e) => { e.preventDefault(); void save(`/staff-departments/staff/${encodeURIComponent(user.id)}/services`, "PUT", { keys }, "حُفظت خدمات الموظف."); }}>
            <p className="text-xs text-muted-foreground">القسم المقصور على أعضائه لا يعدّل طلباته غيرهم. الباقي مفتوح لكل موظف يستلم الطلب. الحد والتوفر والدوام من <Link href="/admin/assignments" className="text-primary underline">الأقسام والإسناد</Link>.</p>
            <div className="grid gap-2 sm:grid-cols-2">{allowed.map((d) => (
              <label key={d.key} className="flex min-h-11 items-center gap-2 rounded-xl border border-border px-3"><input type="checkbox" checked={keys.includes(d.key)} disabled={busy || user.status !== "ACTIVE"} onChange={(e) => setPicked(e.target.checked ? [...keys, d.key] : keys.filter((key) => key !== d.key))} />{d.name}{d.conversationsOnly ? <span className="text-xs text-muted-foreground">(محادثات)</span> : null}</label>
            ))}</div>
            <button type="submit" disabled={busy || !picked} className={cx(btn.base, btn.primary, btn.md, "w-fit")}>حفظ الخدمات</button>
          </form>
        </Card>

        <Card title="الصلاحيات الحساسة" icon={<ShieldCheck className="size-4" aria-hidden="true" />}>
          <div className="grid gap-4 p-5 text-sm">
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" data-testid="staff-finance" checked={user.financeAccess || ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT"].includes(user.role)} disabled={!top || busy || user.role !== "EMPLOYEE"} onChange={(e) => void save(`${base}/finance-access`, "PATCH", { financeAccess: e.target.checked }, e.target.checked ? "أصبح يعتمد الدفعات." : "سُحب اعتماد الدفعات.")} />
              <span><b className="flex items-center gap-1"><Wallet className="size-4" aria-hidden="true" />اعتماد الدفعات</b><span className="text-xs text-muted-foreground">{user.role === "EMPLOYEE" ? "يمنحه المدير الأعلى فقط، ويُسجَّل." : "جزء من دوره."}</span></span></label>
            {top && !self ? (
              <form className="grid gap-2 border-t border-border pt-4" data-testid="staff-password" onSubmit={async (e) => { e.preventDefault(); const form = e.currentTarget; if (await save(`${base}/reset-password`, "POST", { password: String(new FormData(form).get("password") || "") }, "عُيّنت كلمة مرور مؤقتة وانتهت جلسات الموظف. سلّمها له بنفسك ليغيّرها.")) form.reset(); }}>
                <label className="grid gap-1 font-bold"><span className="flex items-center gap-1"><KeyRound className="size-4" aria-hidden="true" />كلمة مرور مؤقتة (12 حرفًا على الأقل)</span><input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={200} className="h-11 max-w-sm rounded-xl border border-border bg-background px-3 font-normal" /></label>
                <button type="submit" disabled={busy} className={cx(btn.base, btn.secondary, btn.md, "w-fit")}>تعيين وإنهاء الجلسات</button>
              </form>
            ) : null}
          </div>
        </Card>

        <Card title="عمله الحالي" icon={<BriefcaseBusiness className="size-4" aria-hidden="true" />}>
          <ul className="divide-y divide-border px-5 pb-3 text-sm" data-testid="staff-work">
            {!file.requests.length && !file.tasks.length ? <li className="py-4 text-muted-foreground">لا طلبات مسندة إليه الآن.</li> : null}
            {file.requests.map((r) => <li key={r.id} className="py-3"><Link className="font-bold text-primary hover:underline" href={`/admin/cases?requestId=${encodeURIComponent(r.id)}`}>{r.name}</Link><span className="block text-xs text-muted-foreground">{r.service || "طلب"} · {r.dueAt ? `الموعد ${when(r.dueAt)}` : `منذ ${when(r.createdAt)}`}</span></li>)}
            {file.tasks.map((t) => <li key={t.id} className="py-3"><Link className="hover:underline" href={`/admin/cases?requestId=${encodeURIComponent(t.contactRequestId)}&tab=tasks`}>مهمة: {t.title}</Link></li>)}
          </ul>
        </Card>

        <Card title="آخر نشاطه" icon={<Activity className="size-4" aria-hidden="true" />}>
          <ul className="max-h-96 divide-y divide-border overflow-y-auto px-5 pb-3 text-sm" tabIndex={0} aria-label="آخر نشاط الموظف" data-testid="staff-activity">
            {!file.activity.length ? <li className="py-4 text-muted-foreground">لا نشاط مسجل.</li> : null}
            {file.activity.map((a) => <li key={a.id} className="flex flex-wrap justify-between gap-2 py-2"><span>{a.entity === "ContactRequest" && a.entityId ? <Link className="hover:underline" href={`/admin/cases?requestId=${encodeURIComponent(a.entityId)}&tab=activity`}>{actionLabel(a.action)}</Link> : actionLabel(a.action)}</span><span className="text-xs text-muted-foreground">{when(a.createdAt)}</span></li>)}
          </ul>
        </Card>
      </div>
    </div>
  );
}
