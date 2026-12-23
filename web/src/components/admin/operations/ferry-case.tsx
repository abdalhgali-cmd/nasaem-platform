"use client";

import * as React from "react";
import { FerryTripCard, type FerryTrip } from "@/components/sections/ferry-trip-card";
import { adminRequest } from "@/lib/admin-api";
import { Notice, btn, cx } from "@/components/admin/operations/ops-ui";

const AGE = { adult: "بالغ", child: "طفل", infant: "رضيع" };

/** A ferry booking on the case: the sailing, and the carrier's confirmation. */
export function FerryCase({ caseId, trip, onChanged }: { caseId: string; trip: FerryTrip; onChanged: () => void }) {
  const [message, setMessage] = React.useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reference = String(new FormData(event.currentTarget).get("reference"));
    setBusy(true);
    try {
      await adminRequest(`/contact-requests/${encodeURIComponent(caseId)}/ferry/booking`, { method: "POST", body: JSON.stringify({ reference }) });
      setMessage({ tone: "success", text: "سُجّل حجز الشركة وأُبلغ العميل." });
      onChanged();
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "تعذر الحفظ" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3 rounded-[14px] border border-border bg-card p-4" data-testid="ferry-case">
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      <FerryTripCard trip={trip} />
      <p className="text-xs text-muted-foreground">{trip.passengers.map((p) => `${p.name}${p.category ? ` (${AGE[p.category]})` : ""}`).join("، ")} · {trip.groupTicket ? "تذكرة واحدة للمجموعة" : "تذكرة مستقلة لكل راكب"}</p>
      <form onSubmit={save} className="flex flex-wrap items-end gap-2">
        <label className="min-w-48 flex-1 text-xs font-bold">مرجع حجز الشركة<input name="reference" dir="ltr" required minLength={2} maxLength={80} defaultValue={trip.supplierReference ?? ""} className="mt-1 h-10 w-full rounded-[10px] border border-[var(--nh-line-strong)] bg-background px-3 text-sm font-normal" /></label>
        <button type="submit" disabled={busy} className={cx(btn.base, btn.secondary, btn.sm)}>{trip.supplierBooked ? "تحديث" : "تسجيل تأكيد الشركة"}</button>
      </form>
    </section>
  );
}
