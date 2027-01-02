"use client";

// The agency's branches (backend branches/): administrators see them, the
// general manager adds, renames and stops them. An employee's branch is chosen
// when the account is created.

import * as React from "react";
import { Building2, Loader2, Plus } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { btn, Card, cx, Notice } from "@/components/admin/operations/ops-ui";

type Branch = { id: string; code: string; name: string; phone: string | null; address: string | null; active: boolean; employees: number; orders: number };
type Form = { id: string | null; code: string; name: string; phone: string; address: string };
const EMPTY: Form = { id: null, code: "", name: "", phone: "", address: "" };
const FIELDS = [["name", "اسم الفرع"], ["code", "الرمز"], ["phone", "الهاتف"], ["address", "العنوان"]] as const;

export function BranchesManager() {
  const [rows, setRows] = React.useState<Branch[] | null>(null);
  const [canEdit, setCanEdit] = React.useState(false);
  const [form, setForm] = React.useState<Form | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: "error" | "success"; text: string } | null>(null);
  const fail = (err: unknown, text: string) => setNotice({ tone: "error", text: err instanceof Error ? err.message : text });

  React.useEffect(() => {
    Promise.all([adminRequest<{ data: Branch[] }>("/branches"), adminRequest<{ data: { role: string } }>("/auth/me")])
      .then(([list, me]) => { setRows(list.data); setCanEdit(me.data.role === "SUPER_ADMIN"); })
      .catch((err) => fail(err, "تعذر تحميل الفروع"));
  }, []);

  async function send(id: string | null, body: Record<string, unknown>, done: string) {
    setBusy(true);
    setNotice(null);
    try {
      const { data } = await adminRequest<{ data: Branch }>(id ? `/branches/${id}` : "/branches", { method: id ? "PATCH" : "POST", body: JSON.stringify(body) });
      setRows((list) => (id ? (list || []).map((b) => (b.id === id ? data : b)) : [...(list || []), data]));
      setForm(null);
      setNotice({ tone: "success", text: done });
    } catch (err) {
      fail(err, "تعذر حفظ الفرع");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div id="staff-branches" className="mx-auto max-w-[1560px] scroll-mt-20 px-4 pb-7 sm:px-6 lg:px-8" data-testid="branches">
      <Card title="الفروع" icon={<Building2 className="size-4" aria-hidden="true" />} aside={canEdit ? <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} onClick={() => setForm(EMPTY)}><Plus aria-hidden="true" />إضافة فرع</button> : null}>
        <div className="space-y-4 p-5">
          {rows === null ? (notice ? null : <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" />) : rows.length ? (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {rows.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0"><b>{b.name}</b> <bdi dir="ltr" className="text-muted-foreground">{b.code}</bdi>{b.active ? null : <span className="ms-2 rounded bg-muted px-2 py-0.5 text-xs">متوقف</span>}
                    <span className="block text-xs text-muted-foreground">الموظفون: {b.employees} · الطلبات: {b.orders}{b.phone ? <> · <bdi dir="ltr">{b.phone}</bdi></> : null}{b.address ? ` · ${b.address}` : ""}</span></span>
                  {canEdit ? <span className="flex gap-2"><button type="button" className={cx(btn.base, btn.ghost, btn.sm)} onClick={() => setForm({ id: b.id, code: b.code, name: b.name, phone: b.phone || "", address: b.address || "" })}>تعديل</button>
                    <button type="button" className={cx(btn.base, btn.ghost, btn.sm)} disabled={busy} onClick={() => void send(b.id, { active: !b.active }, b.active ? "أُوقف الفرع." : "فُعّل الفرع.")}>{b.active ? "إيقاف" : "تفعيل"}</button></span> : null}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">لا فروع مسجلة.</p>}
          {form ? (
            <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const { id, ...body } = form; void send(id, { ...body, phone: body.phone || null, address: body.address || null }, "حُفظ الفرع."); }}>
              {FIELDS.map(([key, label]) => <label key={key} className="text-sm font-bold">{label}<input required={key === "name" || key === "code"} maxLength={key === "address" ? 300 : 80} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal" /></label>)}
              <div className="flex gap-2 sm:col-span-2"><button type="submit" className={cx(btn.base, btn.primary, btn.md)} disabled={busy}>حفظ</button><button type="button" className={cx(btn.base, btn.ghost, btn.md)} onClick={() => setForm(null)}>إلغاء</button></div>
            </form>
          ) : null}
          {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
        </div>
      </Card>
    </div>
  );
}
