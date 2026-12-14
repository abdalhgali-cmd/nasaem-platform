"use client";

// Staff record a flight/sea Umrah request's trip (backend
// umrah/umrah-travel-plan.js): carrier, trip number, departure, hotels,
// transport, meeting point, instructions and contact numbers. The customer
// sees it in «رحلتي إلى الحرمين» and is notified on each save. Visa-only
// requests have no travel plan (the server refuses it). Nothing here books
// a seat with a carrier or a room with a hotel.

import * as React from "react";
import { API_URL } from "@/lib/api-url";
import { btn, cx } from "@/components/admin/operations/ops-ui";

type Plan = {
  carrier: string; tripNumber: string; departureCity: string; departurePlace: string;
  departureAt: string; returnAt: string; makkahHotel: string; madinahHotel: string;
  transport: string; meetingPoint: string; instructions: string; contactNumbers: string;
};

const EMPTY: Plan = {
  carrier: "", tripNumber: "", departureCity: "", departurePlace: "", departureAt: "", returnAt: "",
  makkahHotel: "", madinahHotel: "", transport: "", meetingPoint: "", instructions: "", contactNumbers: "",
};

const FIELDS: { key: keyof Plan; label: string; type?: "datetime-local" | "textarea"; ltr?: boolean }[] = [
  { key: "carrier", label: "الناقل (طيران / باخرة)" },
  { key: "tripNumber", label: "رقم الرحلة", ltr: true },
  { key: "departureCity", label: "مدينة المغادرة" },
  { key: "departurePlace", label: "مكان المغادرة (مطار / ميناء)" },
  { key: "departureAt", label: "موعد المغادرة", type: "datetime-local" },
  { key: "returnAt", label: "موعد العودة", type: "datetime-local" },
  { key: "makkahHotel", label: "فندق مكة" },
  { key: "madinahHotel", label: "فندق المدينة" },
  { key: "transport", label: "النقل" },
  { key: "meetingPoint", label: "نقطة التجمع" },
  { key: "contactNumbers", label: "أرقام التواصل", ltr: true },
  { key: "instructions", label: "تعليمات للمعتمرين", type: "textarea" },
];

// The server stores UTC; the input edits local time.
const toLocalInput = (value: unknown) => {
  if (!value) return "";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function fromServer(plan: Record<string, unknown> | null): Plan {
  if (!plan) return EMPTY;
  const out = { ...EMPTY };
  for (const { key, type } of FIELDS) out[key] = type === "datetime-local" ? toLocalInput(plan[key]) : String(plan[key] ?? "");
  return out;
}

export function TravelPlanEditor({ requestId, readOnly = false }: { requestId: string; readOnly?: boolean }) {
  const [plan, setPlan] = React.useState<Plan>(EMPTY);
  const [applies, setApplies] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const base = `${API_URL}/contact-requests/${encodeURIComponent(requestId)}/umrah/travel-plan`;

  React.useEffect(() => {
    let live = true;
    fetch(base, { credentials: "include" })
      .then((res) => res.json())
      .then((payload) => {
        if (!live) return;
        setApplies(Boolean(payload?.data?.applies));
        setPlan(fromServer(payload?.data?.plan ?? null));
      })
      .catch(() => live && setMessage("تعذر تحميل تفاصيل الرحلة."));
    return () => { live = false; };
  }, [base]);

  async function save() {
    setBusy(true);
    setMessage("");
    try {
      const body = Object.fromEntries(FIELDS.map(({ key, type }) => {
        const value = plan[key].trim();
        return [key, type === "datetime-local" ? (value ? new Date(value).toISOString() : null) : value || null];
      }));
      const res = await fetch(base, { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await res.json().catch(() => null);
      if (res.ok) setPlan(fromServer(payload?.data ?? null));
      setMessage(res.ok ? "حُفظت تفاصيل الرحلة وأُبلغ العميل." : payload?.message || "تعذر حفظ تفاصيل الرحلة.");
    } catch {
      setMessage("تعذر الاتصال بالخادم.");
    } finally {
      setBusy(false);
    }
  }

  if (applies === null) return <p className="text-xs text-muted-foreground">{message || "جارٍ التحميل…"}</p>;
  if (!applies) return <p className="text-xs text-muted-foreground" data-testid="travel-plan-not-applicable">باقة تأشيرة فقط: لا تفاصيل رحلة.</p>;

  return (
    <div className="grid gap-2 sm:grid-cols-2" data-testid="travel-plan-form">
      {FIELDS.map(({ key, label, type, ltr }) => (
        <label key={key} className={cx("text-xs", type === "textarea" && "sm:col-span-2")}>
          {label}
          {type === "textarea" ? (
            <textarea data-testid={`travel-plan-${key}`} disabled={readOnly} className="mt-1 block min-h-16 w-full rounded border border-border px-2 py-1" value={plan[key]} onChange={(e) => setPlan({ ...plan, [key]: e.target.value })} />
          ) : (
            <input data-testid={`travel-plan-${key}`} disabled={readOnly} type={type || "text"} dir={ltr || type ? "ltr" : undefined} className="mt-1 block w-full rounded border border-border px-2 py-1" value={plan[key]} onChange={(e) => setPlan({ ...plan, [key]: e.target.value })} />
          )}
        </label>
      ))}
      {!readOnly ? (
        <div className="sm:col-span-2">
          <button type="button" data-testid="travel-plan-save" className={cx(btn.base, btn.secondary, btn.sm)} disabled={busy} onClick={() => void save()}>حفظ تفاصيل الرحلة</button>
        </div>
      ) : null}
      {message ? <p role="status" className="text-xs font-bold sm:col-span-2">{message}</p> : null}
    </div>
  );
}
