"use client";

// Staff record the travel confirmed for one or several pilgrims of a flight or
// sea package (backend umrah/umrah-pilgrim-travel.js): after execution has
// started. The customer sees it beside each pilgrim once that pilgrim's
// tickets are published. This is the agency's own record, not a live booking.

import * as React from "react";
import { API_URL } from "@/lib/api-url";
import { btn, cx } from "@/components/admin/operations/ops-ui";

export type PilgrimTrip = {
  id: string;
  fullName: string | null;
  tripCarrier?: string | null;
  tripNumber?: string | null;
  tripBookingRef?: string | null;
  tripFrom?: string | null;
  tripTo?: string | null;
  tripDepartureAt?: string | null;
  tripReturnAt?: string | null;
};

// Saudi local time for the datetime-local input (trips are booked in KSA time).
function toLocalInput(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() + 3 * 3_600_000).toISOString().slice(0, 16);
}

export function tripSummary(t: PilgrimTrip) {
  if (!t.tripNumber || !t.tripDepartureAt) return null;
  return `${t.tripCarrier || ""} ${t.tripNumber} — ${toLocalInput(t.tripDepartureAt).replace("T", " ")}`.trim();
}

export function PilgrimTravelControl({ requestId, pilgrims, mode }: { requestId: string; pilgrims: PilgrimTrip[]; mode: "AIR" | "SEA" | null }) {
  const first = pilgrims.find((p) => p.tripNumber) || pilgrims[0];
  const [selected, setSelected] = React.useState<string[]>(pilgrims.map((p) => p.id));
  const [form, setForm] = React.useState({
    carrier: first?.tripCarrier || "",
    tripNumber: first?.tripNumber || "",
    bookingRef: first?.tripBookingRef || "",
    from: first?.tripFrom || "",
    to: first?.tripTo || "",
    departureAt: toLocalInput(first?.tripDepartureAt),
    returnAt: toLocalInput(first?.tripReturnAt),
  });
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const sea = mode === "SEA";

  async function save() {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch(`${API_URL}/contact-requests/${encodeURIComponent(requestId)}/umrah/pilgrim-travel`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, returnAt: form.returnAt || null, bookingRef: form.bookingRef || null, travelerIds: selected }),
      });
      const payload = await res.json().catch(() => null);
      setMessage(res.ok ? `حُفظت بيانات السفر لـ ${selected.length} معتمر. تظهر للعميل بعد نشر تذكرة كل معتمر.` : payload?.message || "تعذر حفظ بيانات السفر.");
    } catch {
      setMessage("تعذر الاتصال بالخادم.");
    } finally {
      setBusy(false);
    }
  }

  const input = "mt-1 block w-full rounded border border-border px-2 py-1";
  return (
    <div className="space-y-3" data-testid="pilgrim-travel-form">
      <fieldset>
        <legend className="text-xs font-bold text-muted-foreground">المعتمرون على هذه الرحلة</legend>
        <div className="mt-1 flex flex-wrap gap-3">
          {pilgrims.map((p) => (
            <label key={p.id} className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={selected.includes(p.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, p.id] : s.filter((id) => id !== p.id)))} />
              {p.fullName || "المعتمر"}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs">{sea ? "شركة العبّارة" : "شركة الطيران"}<input className={input} value={form.carrier} onChange={set("carrier")} /></label>
        <label className="text-xs">{sea ? "رقم الرحلة البحرية" : "رقم الرحلة"}<input dir="ltr" className={input} value={form.tripNumber} onChange={set("tripNumber")} /></label>
        <label className="text-xs">رقم الحجز أو التذكرة (اختياري)<input dir="ltr" className={input} value={form.bookingRef} onChange={set("bookingRef")} /></label>
        <label className="text-xs">من<input className={input} value={form.from} onChange={set("from")} /></label>
        <label className="text-xs">إلى<input className={input} value={form.to} onChange={set("to")} /></label>
        <label className="text-xs">موعد المغادرة (بتوقيت السعودية)<input type="datetime-local" className={input} value={form.departureAt} onChange={set("departureAt")} /></label>
        <label className="text-xs">موعد العودة (اختياري)<input type="datetime-local" className={input} value={form.returnAt} onChange={set("returnAt")} /></label>
      </div>
      <button type="button" className={cx(btn.base, btn.secondary, btn.sm)} disabled={busy || !selected.length || !form.carrier.trim() || !form.tripNumber.trim() || !form.departureAt} onClick={() => void save()}>
        حفظ بيانات السفر
      </button>
      {message ? <p role="status" className="text-xs font-bold">{message}</p> : null}
    </div>
  );
}
