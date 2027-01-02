"use client";

import * as React from "react";
import { AlertTriangle, Clock3, Loader2, Plane } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { Notice, cx } from "@/components/admin/operations/ops-ui";
import { FamilyVisitCase, type FamilyVisitCaseData } from "@/components/admin/operations/family-visit-case";
import { FerryCase } from "@/components/admin/operations/ferry-case";
import type { FerryTrip } from "@/components/sections/ferry-trip-card";
import { CaseChanges } from "@/components/admin/egypt/case-changes";
import { VisaStateControl, type VisaStateValue } from "@/components/admin/umrah/visa-state-control";
import { formatDateTime } from "@/components/admin/operations/ops-model";

// The service's own part of a case (GET /contact-requests/:id/application):
// the answers, each traveler's visa state, the target and its warnings, and
// the change requests. The server decides everything shown here.
type Row = { key: string; label: string; value: string; ltr?: boolean };
type Application = {
  rows: Row[];
  travelers: { id: string; name: string; rows: Row[]; visa: { issued: boolean; label: string; state: VisaStateValue | null; reason: string | null; followUpAt: string | null } }[];
  target: { startedAt: string | null; dueAt: string | null; hours: number; speed: string | null; state: "ON_TIME" | "DUE_SOON" | "OVERDUE" | null; hoursLeft: number | null } | null;
  tickets: { mode: string; label: string; inquiryId: string | null }[];
  familyVisit?: FamilyVisitCaseData;
  ferry?: FerryTrip | null;
  kind: string;
  extras: { key: string; label: string; amount: string; currency: string }[];
  warnings: string[];
};
const TARGET_AR = { ON_TIME: "ضمن المدة", DUE_SOON: "يقترب الموعد", OVERDUE: "تجاوز الموعد" };
const Rows = ({ rows }: { rows: Row[] }) => <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">{rows.map((r) => <div key={r.key} className="flex gap-2"><dt className="text-muted-foreground">{r.label}:</dt><dd className="font-bold"><bdi dir={r.ltr ? "ltr" : undefined}>{r.value}</bdi></dd></div>)}</dl>;

export function ApplicationCasePanel({ caseId, canSetState, onChanged }: { caseId: string; canSetState: boolean; onChanged: () => void }) {
  const [data, setData] = React.useState<Application | null>(null);
  const [error, setError] = React.useState("");
  const [reload, setReload] = React.useState(0);
  React.useEffect(() => {
    let cancelled = false;
    adminRequest<{ data: Application | null }>(`/contact-requests/${encodeURIComponent(caseId)}/application`)
      .then((payload) => { if (!cancelled) { setData(payload.data); setError(payload.data ? "" : "لا توجد بيانات نموذج لهذا الطلب."); } })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : "تعذر تحميل بيانات الطلب"); });
    return () => { cancelled = true; };
  }, [caseId, reload]);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" />;
  const { target } = data;
  return (
    <div className="space-y-4" data-testid="application-case">
      {data.warnings.map((warning) => <p key={warning} className="flex items-start gap-2 rounded-[14px] bg-[var(--nh-warning-soft)] p-3 text-sm font-bold text-[var(--nh-warning-ink)]"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{warning}</p>)}
      <section className="space-y-2 rounded-[14px] border border-border bg-card p-4">
        <Rows rows={data.rows} />
        {target ? <p className="flex items-center gap-2 text-sm"><Clock3 className="size-4" aria-hidden="true" />{target.dueAt ? <>المستهدف {formatDateTime(target.dueAt)}{target.state ? <span className={cx("rounded-md px-2 text-xs font-bold", target.state === "ON_TIME" ? "bg-[var(--nh-success-soft)] text-[var(--nh-success-ink)]" : "bg-[var(--nh-warning-soft)] text-[var(--nh-warning-ink)]")}>{TARGET_AR[target.state]}{target.hoursLeft ? ` · ${target.hoursLeft} ساعة عمل` : ""}</span> : null}</> : `${target.hours} ساعة عمل بعد تأكيد السداد`}{target.speed === "EXPRESS" ? <b>· سريع</b> : null}</p> : null}
        {data.extras.map((extra) => <p key={extra.key} className="text-sm">اختار العميل: {extra.label} <bdi dir="ltr">{extra.amount} {extra.currency}</bdi>. أضفها إلى عرض السعر.</p>)}
        {data.tickets.filter((t) => t.inquiryId).map((t) => <p key={t.mode} className="flex items-center gap-2 text-sm"><Plane className="size-4" aria-hidden="true" /><a className="font-bold text-[var(--nh-primary-ink)] underline" href={`/admin/cases?requestId=${encodeURIComponent(t.inquiryId!)}`}>{t.label}: الطلب المرتبط</a></p>)}
      </section>
      <CaseChanges key={`changes-${reload}`} caseId={caseId} onChanged={() => { setReload((n) => n + 1); onChanged(); }} describe={(change) => <>{change.original?.entryDate ? <>من <bdi dir="ltr">{String(change.original.entryDate)}</bdi> </> : null}{change.requested?.entryDate ? <>إلى <bdi dir="ltr" className="font-bold">{String(change.requested.entryDate)}</bdi></> : null}</>} />
      {data.ferry ? <FerryCase caseId={caseId} trip={data.ferry} onChanged={() => { setReload((n) => n + 1); onChanged(); }} /> : null}
      {data.familyVisit ? <FamilyVisitCase caseId={caseId} visit={data.familyVisit} travelers={data.travelers} onChanged={() => { setReload((n) => n + 1); onChanged(); }} /> : null}
      {data.travelers.map((traveler) => (
        <section key={traveler.id} className="space-y-2 rounded-[14px] border border-border bg-card p-4" data-testid="application-case-traveler">
          <h3 className="flex flex-wrap items-center justify-between gap-2 text-sm font-extrabold">{traveler.name}<span className={cx("rounded-md px-2 text-xs", traveler.visa.issued ? "bg-[var(--nh-success-soft)] text-[var(--nh-success-ink)]" : "bg-muted text-muted-foreground")}>{traveler.visa.label}</span></h3>
          <Rows rows={traveler.rows} />
          {canSetState && data.kind !== "FERRY" && !traveler.visa.issued ? <VisaStateControl requestId={caseId} travelerId={traveler.id} travelerName={traveler.name} initial={{ state: traveler.visa.state, reason: traveler.visa.reason, followUpAt: traveler.visa.followUpAt }} /> : null}
        </section>
      ))}
    </div>
  );
}
