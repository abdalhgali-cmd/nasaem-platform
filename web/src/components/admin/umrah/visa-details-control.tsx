"use client";

// Staff record one pilgrim's visa number and issue date (backend
// umrah/umrah-visa-details.js): after execution has started; the customer
// sees them beside that pilgrim once the visa file is published.

import * as React from "react";
import { API_URL } from "@/lib/api-url";
import { btn, cx } from "@/components/admin/operations/ops-ui";

export function VisaDetailsControl({ requestId, travelerId, initial }: { requestId: string; travelerId: string; initial: { visaNumber?: string | null; visaIssuedAt?: string | null } }) {
  const [visaNumber, setVisaNumber] = React.useState(initial.visaNumber || "");
  const [visaIssuedAt, setVisaIssuedAt] = React.useState(initial.visaIssuedAt ? String(initial.visaIssuedAt).slice(0, 10) : "");
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState("");

  async function save() {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch(`${API_URL}/contact-requests/${encodeURIComponent(requestId)}/travelers/${encodeURIComponent(travelerId)}/visa-details`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visaNumber, visaIssuedAt }),
      });
      const payload = await res.json().catch(() => null);
      setMessage(res.ok ? "حُفظ رقم التأشيرة." : payload?.message || "تعذر حفظ رقم التأشيرة.");
      if (res.ok && payload?.data?.visaNumber) setVisaNumber(payload.data.visaNumber);
    } catch {
      setMessage("تعذر الاتصال بالخادم.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 flex flex-wrap items-end gap-2" data-testid="visa-details-form">
      <label className="text-xs">رقم التأشيرة<input dir="ltr" className="mt-1 block w-36 rounded border border-border px-2 py-1" value={visaNumber} onChange={(e) => setVisaNumber(e.target.value)} /></label>
      <label className="text-xs">تاريخ الإصدار<input type="date" className="mt-1 block rounded border border-border px-2 py-1" value={visaIssuedAt} onChange={(e) => setVisaIssuedAt(e.target.value)} /></label>
      <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} disabled={busy || !visaNumber.trim() || !visaIssuedAt} onClick={() => void save()}>حفظ رقم التأشيرة</button>
      {message ? <p role="status" className="w-full text-xs font-bold">{message}</p> : null}
    </div>
  );
}
