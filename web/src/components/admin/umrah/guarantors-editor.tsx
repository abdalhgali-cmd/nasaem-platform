"use client";

// Staff: an Umrah request's guarantors and which pilgrims each one sponsors
// (at most seven per guarantor, the iqama number unique within the request).
// The server (umrah/umrah-guarantors.js) re-checks everything under the
// request's row lock and refuses edits once payment is confirmed or the work
// has started; this form shows its Arabic answer as is.

import * as React from "react";
import { API_URL } from "@/lib/api-url";
import { btn, cx } from "@/components/admin/operations/ops-ui";
import { MAX_PILGRIMS_PER_GUARANTOR, emptyGuarantor, guarantorProblem, pilgrimCounts, type GuarantorForm } from "@/lib/umrah-guarantors";

export type CaseGuarantor = {
  id: string;
  fullName: string | null;
  phone: string | null;
  iqamaNumber: string | null;
  iqamaExpiry: string | null;
  sortOrder: number;
};
type Pilgrim = { id: string; fullName: string | null; guarantorId?: string | null };
type Row = GuarantorForm & { id?: string };

const day = (value: string | null | undefined) => (value ? String(value).slice(0, 10) : "");
const toRows = (guarantors: CaseGuarantor[]): Row[] =>
  guarantors.map((g) => ({ id: g.id, fullName: g.fullName || "", phone: g.phone || "", iqamaNumber: g.iqamaNumber || "", iqamaExpiry: day(g.iqamaExpiry) }));

export function GuarantorsEditor({ requestId, guarantors: initial, pilgrims: initialPilgrims, locked }: {
  requestId: string;
  guarantors: CaseGuarantor[];
  pilgrims: Pilgrim[];
  locked: boolean;
}) {
  const [saved, setSaved] = React.useState<CaseGuarantor[]>(initial);
  const [pilgrims, setPilgrims] = React.useState<Pilgrim[]>(initialPilgrims);
  const [editing, setEditing] = React.useState(false);
  const [rows, setRows] = React.useState<Row[]>(() => toRows(initial));
  const [choice, setChoice] = React.useState<Record<string, number | undefined>>({});
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState("");

  const indexOfSaved = (guarantorId?: string | null) => saved.findIndex((g) => g.id === guarantorId);
  const savedCounts = saved.map((g) => pilgrims.filter((p) => p.guarantorId === g.id).length);

  function startEditing() {
    setRows(saved.length ? toRows(saved) : [emptyGuarantor()]);
    setChoice(Object.fromEntries(pilgrims.map((p) => [p.id, indexOfSaved(p.guarantorId) >= 0 ? indexOfSaved(p.guarantorId) : undefined])));
    setMessage("");
    setEditing(true);
  }

  const choices = pilgrims.map((p) => choice[p.id]);
  const problem = editing ? guarantorProblem(rows, choices) : "";
  const counts = pilgrimCounts(rows.length, choices);

  async function save() {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch(`${API_URL}/contact-requests/${encodeURIComponent(requestId)}/umrah/guarantors`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guarantors: rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), fullName: r.fullName, phone: r.phone, iqamaNumber: r.iqamaNumber, iqamaExpiry: r.iqamaExpiry })),
          assignments: Object.fromEntries(Object.entries(choice).filter(([, index]) => index !== undefined)),
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        setMessage(payload?.message || "تعذر حفظ بيانات الضامنين.");
        return;
      }
      const next: CaseGuarantor[] = payload.data.guarantors;
      setSaved(next);
      setPilgrims((prev) => prev.map((p) => (choice[p.id] !== undefined ? { ...p, guarantorId: next[choice[p.id] as number]?.id ?? p.guarantorId } : p)));
      setEditing(false);
      setMessage("تم حفظ الضامنين وتوزيع المعتمرين.");
    } catch {
      setMessage("تعذر الاتصال بالخادم. حاول مرة أخرى.");
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <div className="space-y-2" data-testid="umrah-guarantors-list">
        {saved.length === 0 ? <p className="text-xs font-bold text-[var(--nh-warning-ink)]">لا توجد بيانات ضامن مسجلة.</p> : null}
        <ul className="space-y-1">
          {saved.map((g, index) => (
            <li key={g.id} data-guarantor={g.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="font-bold">{g.fullName || `الضامن ${index + 1}`}</span>
              <span>الإقامة: {g.iqamaNumber ? <span dir="ltr" className="font-bold">{g.iqamaNumber}</span> : <span className="font-bold text-[var(--nh-warning-ink)]">ناقص</span>}</span>
              <span>تنتهي: {g.iqamaExpiry ? <span dir="ltr">{day(g.iqamaExpiry)}</span> : <span className="font-bold text-[var(--nh-warning-ink)]">ناقص</span>}</span>
              <span className={cx("text-xs", savedCounts[index] > MAX_PILGRIMS_PER_GUARANTOR ? "font-bold text-destructive" : "text-muted-foreground")}>
                {savedCounts[index]} من {MAX_PILGRIMS_PER_GUARANTOR} معتمرين
              </span>
            </li>
          ))}
        </ul>
        {locked ? (
          <p className="text-xs text-muted-foreground">لا يمكن تعديل الضامنين بعد تأكيد الدفع أو بدء التنفيذ.</p>
        ) : (
          <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} onClick={startEditing} data-testid="umrah-guarantors-edit">تعديل الضامنين وتوزيع المعتمرين</button>
        )}
        {message ? <p role="status" className="text-xs font-bold">{message}</p> : null}
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="umrah-guarantors-form">
      {rows.map((row, index) => (
        <fieldset key={row.id || `new-${index}`} className="grid gap-2 rounded-[10px] border border-border p-3 sm:grid-cols-2">
          <legend className="px-1 text-xs font-bold">الضامن {index + 1} — {counts[index] ?? 0} من {MAX_PILGRIMS_PER_GUARANTOR}</legend>
          <label className="text-xs">الاسم<input className="mt-1 w-full rounded border border-border px-2 py-1" value={row.fullName} onChange={(e) => setRows((prev) => prev.map((r, i) => (i === index ? { ...r, fullName: e.target.value } : r)))} /></label>
          <label className="text-xs">رقم الإقامة<input dir="ltr" className="mt-1 w-full rounded border border-border px-2 py-1" value={row.iqamaNumber} onChange={(e) => setRows((prev) => prev.map((r, i) => (i === index ? { ...r, iqamaNumber: e.target.value } : r)))} /></label>
          <label className="text-xs">تاريخ الانتهاء<input type="date" className="mt-1 w-full rounded border border-border px-2 py-1" value={row.iqamaExpiry} onChange={(e) => setRows((prev) => prev.map((r, i) => (i === index ? { ...r, iqamaExpiry: e.target.value } : r)))} /></label>
          <label className="text-xs">الهاتف<input dir="ltr" className="mt-1 w-full rounded border border-border px-2 py-1" value={row.phone} onChange={(e) => setRows((prev) => prev.map((r, i) => (i === index ? { ...r, phone: e.target.value } : r)))} /></label>
        </fieldset>
      ))}
      <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} onClick={() => setRows((prev) => [...prev, emptyGuarantor()])}>+ إضافة ضامن</button>
      <ul className="space-y-1">
        {pilgrims.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="min-w-32 font-bold">{p.fullName || "معتمر"}</span>
            <select
              aria-label={`ضامن ${p.fullName || "المعتمر"}`}
              className="rounded border border-border px-2 py-1 text-xs"
              value={choice[p.id] ?? ""}
              onChange={(e) => setChoice((prev) => ({ ...prev, [p.id]: e.target.value === "" ? undefined : Number(e.target.value) }))}
            >
              <option value="">اختر الضامن</option>
              {rows.map((r, index) => <option key={index} value={index}>{r.fullName || `الضامن ${index + 1}`}</option>)}
            </select>
          </li>
        ))}
      </ul>
      {problem ? <p role="alert" className="text-xs font-bold text-destructive">{problem}</p> : null}
      {message ? <p role="alert" className="text-xs font-bold text-destructive">{message}</p> : null}
      <div className="flex gap-2">
        <button type="button" className={cx(btn.base, btn.primary, btn.sm)} disabled={busy || Boolean(problem)} onClick={() => void save()} data-testid="umrah-guarantors-save">{busy ? "جارٍ الحفظ…" : "حفظ"}</button>
        <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} disabled={busy} onClick={() => setEditing(false)}>إلغاء</button>
      </div>
    </div>
  );
}
