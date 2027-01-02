"use client";

import * as React from "react";
import { CalendarClock, Loader2 } from "lucide-react";
import { API_URL } from "@/lib/api-url";
import { formatDateTime } from "@/components/admin/operations/ops-model";
import { Notice, btn, cx } from "@/components/admin/operations/ops-ui";

// Change requests of one case (backend service-changes/): the old and new
// values, and the decisions the server says are possible now. Used by every
// service that registers a change kind.
type Change = {
  id: string; kind: string; label: string; status: string; statusText: string; open: boolean; reason: string | null; reviewNote: string | null; source: string;
  requested: Record<string, unknown> | null; original: Record<string, unknown> | null;
  feeAmount: number | null; feeCurrency: string | null; decisions: string[]; createdAt: string;
};
const DECISION_AR: Record<string, string> = { REVIEW: "بدء المراجعة", MANUAL: "تحويل لمراجعة خاصة", APPROVE: "الموافقة على التغيير", RESUBMIT: "أُعيد التقديم للجهة", COMPLETE: "إكمال التغيير", REJECT: "رفض" };

export function CaseChanges({ caseId, describe, onChanged }: { caseId: string; describe: (change: Change) => React.ReactNode; onChanged: () => void }) {
  const [changes, setChanges] = React.useState<Change[] | null>(null);
  const [busy, setBusy] = React.useState("");
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState("");
  const [reload, setReload] = React.useState(0);
  const base = `${API_URL}/contact-requests/${encodeURIComponent(caseId)}/changes`;

  React.useEffect(() => {
    let cancelled = false;
    fetch(base, { credentials: "include" })
      .then((res) => res.json())
      .then((payload) => { if (!cancelled) setChanges(payload?.data?.changes ?? []); })
      .catch(() => { if (!cancelled) setError("تعذر تحميل طلبات التغيير"); });
    return () => { cancelled = true; };
  }, [base, reload]);

  async function decide(change: Change, decision: string) {
    setBusy(change.id + decision);
    setError("");
    try {
      const note = (notes[change.id] || "").trim();
      const res = await fetch(`${base}/${encodeURIComponent(change.id)}`, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, ...(note ? { note } : {}) }) });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success) throw new Error(payload?.message || "تعذر حفظ القرار");
      setReload((n) => n + 1);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر حفظ القرار");
    } finally {
      setBusy("");
    }
  }

  if (!changes?.length && !error) return null;
  return (
    <section className="rounded-[14px] border border-border bg-card p-4" data-testid="case-changes">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-extrabold"><CalendarClock className="size-4 text-[var(--nh-nile)]" aria-hidden="true" />طلبات التغيير</h3>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <ul className="space-y-3">
        {(changes ?? []).map((change) => (
          <li key={change.id} data-change-status={change.status} className={cx("rounded-[10px] p-3 text-sm", change.open ? "bg-[var(--nh-warning-soft)]" : "bg-muted")}>
            <p className="font-bold">{change.label} · <span className="font-normal">{change.statusText}</span></p>
            <div className="mt-1">{describe(change)}</div>
            <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(change.createdAt)} · {change.source === "STAFF" ? "سجّله موظف" : "من العميل"}{change.reason ? ` · ${change.reason}` : ""}{change.reviewNote ? ` · ملاحظة: ${change.reviewNote}` : ""}{change.feeAmount !== null ? <> · رسوم <bdi dir="ltr">{change.feeAmount} {change.feeCurrency}</bdi></> : null}</p>
            {change.decisions.length ? (
              <div className="mt-2 space-y-2">
                <label className="block text-xs font-bold text-muted-foreground">ملاحظة القرار (سبب الرفض يظهر للعميل)
                  <input value={notes[change.id] || ""} onChange={(e) => setNotes({ ...notes, [change.id]: e.target.value })} maxLength={500} className="mt-1 h-10 w-full rounded-[10px] border border-[var(--nh-line-strong)] bg-background px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                </label>
                <div className="flex flex-wrap gap-2">
                  {change.decisions.map((decision) => (
                    <button key={decision} type="button" data-decision={decision} disabled={Boolean(busy)} onClick={() => void decide(change, decision)} className={cx(btn.base, decision === "APPROVE" ? btn.primary : btn.secondary, btn.sm)}>
                      {busy === change.id + decision ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}{DECISION_AR[decision] || decision}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
