"use client";
/* eslint-disable @next/next/no-img-element -- airline logos are served by the environment-specific backend asset endpoint. */

import * as React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api-url";
import { customerAuthHeaders } from "@/lib/customer-api";
import { clearTypedDraft, readTypedDraft, saveTypedDraft } from "@/lib/typed-draft";

type Flight = {
  id: string;
  source?: string;
  airline: string;
  flightNumber: string;
  origin: { code?: string | null; name: string };
  destination: { code?: string | null; name: string };
  departureAt: string;
  priceSdg?: number | null;
  currency: string;
  price: number;
  airlineLogoKey?: string | null;
};
type PassengerCounts = { adults: number; children: number; infants: number };
type Passenger = {
  firstName: string;
  lastName: string;
  birthDate: string;
  gender: string;
  nationality: string;
  passportNo: string;
  passportIssueDate: string;
  passportExpiryDate: string;
  passportIssueCountry: string;
  passengerType: string;
};
const emptyPassenger = (): Passenger => ({
  firstName: "",
  lastName: "",
  birthDate: "",
  gender: "",
  nationality: "",
  passportNo: "",
  passportIssueDate: "",
  passportExpiryDate: "",
  passportIssueCountry: "",
  passengerType: "ADULT",
});
const DRAFT = "flight-passengers";
type Draft = { contact: { fullName: string; phone: string; email: string }; passengers: Passenger[] };
/** The searched travelers, each taking back what was typed for the same age group. */
function passengersFromDraft(counts: PassengerCounts, kept: Passenger[] = []) {
  const left = [...kept];
  return passengersFromCounts(counts).map((p) => {
    const at = left.findIndex((k) => k.passengerType === p.passengerType);
    return at < 0 ? p : { ...p, ...left.splice(at, 1)[0] };
  });
}
function passengersFromCounts(counts: PassengerCounts) {
  return [
    ...Array.from({ length: counts.adults }, () => ({
      ...emptyPassenger(),
      passengerType: "ADULT",
    })),
    ...Array.from({ length: counts.children }, () => ({
      ...emptyPassenger(),
      passengerType: "CHILD",
    })),
    ...Array.from({ length: counts.infants }, () => ({
      ...emptyPassenger(),
      passengerType: "INFANT",
    })),
  ];
}

function ageOnDate(birthDate: string, travelDate: string) {
  const birth = new Date(`${birthDate}T00:00:00Z`);
  const travel = new Date(`${travelDate}T00:00:00Z`);
  if (Number.isNaN(birth.getTime()) || Number.isNaN(travel.getTime()) || birth > travel) return null;
  let age = travel.getUTCFullYear() - birth.getUTCFullYear();
  if (travel.getUTCMonth() < birth.getUTCMonth() || (travel.getUTCMonth() === birth.getUTCMonth() && travel.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age;
}

export function FlightBookingClient({ flights, passengerCounts, travelDate, onClose }: { flights: Flight[]; passengerCounts: PassengerCounts; travelDate: string; onClose: () => void }) {
  const [passengers, setPassengers] = React.useState<Passenger[]>(() => passengersFromDraft(passengerCounts, readTypedDraft<Draft>(DRAFT)?.passengers));
  const [contact, setContact] = React.useState(() => readTypedDraft<Draft>(DRAFT)?.contact ?? { fullName: "", phone: "", email: "" });
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [sent, setSent] = React.useState("");
  React.useEffect(() => { if (!sent) saveTypedDraft(DRAFT, { contact, passengers }); }, [sent, contact, passengers]);
  // One key for this form: a retry after a lost response never books twice.
  const submissionKey = React.useRef("");
  // Indicative: each seated passenger (adult or child) at the shown price. An
  // infant's fare, and the total, are confirmed with the reservation.
  const perPassengerPrice = React.useMemo(() => flights.reduce((sum, f) => sum + Number(f.priceSdg || 0), 0), [flights]);
  const seated = passengers.filter((p) => p.passengerType !== "INFANT").length;
  const totalPrice = perPassengerPrice * seated;
  function updatePassenger(index: number, patch: Partial<Passenger>) {
    setPassengers((all) => all.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  }
  async function submit() {
    setError("");
    if (passengers.some((p) => !p.firstName || !p.lastName || !p.passportNo || !p.nationality || !p.birthDate)) return setError("أكمل بيانات المسافرين الأساسية وتاريخ الميلاد حسب الجواز.");
    const invalidAge = passengers.find((p) => {
      const age = ageOnDate(p.birthDate, travelDate);
      return age == null || (p.passengerType === "ADULT" && age < 12) || (p.passengerType === "CHILD" && (age < 2 || age >= 12)) || (p.passengerType === "INFANT" && age >= 2);
    });
    if (invalidAge) return setError("فئة المسافر لا تطابق عمره في تاريخ السفر: البالغ 12+، الطفل 2–11، والرضيع أقل من سنتين.");
    if (!contact.fullName || !contact.phone) return setError("أدخل اسم ورقم هاتف للتواصل.");
    if (!flights.length || flights.some((f) => f.priceSdg == null) || totalPrice <= 0) return setError("يوجد قطاع بدون سعر صالح؛ لا يمكن إرسال الطلب.");
    setLoading(true);
    try {
      const catalog = await fetch(`${API_URL}/services/public`).then((r) => r.json());
      const service = (catalog?.data?.services ?? []).find((item: { code?: string }) => item.code === "SVC-FLIGHT");
      if (!service) throw new Error("خدمة الطيران غير متاحة الآن");
      submissionKey.current ||= crypto.randomUUID();
      const legs = flights.map((f) => ({ from: f.origin.code || f.origin.name, to: f.destination.code || f.destination.name, date: f.departureAt.slice(0, 10), offerId: f.source === "MONITOR" ? f.id : `inv:${f.id}` }));
      const response = await fetch(`${API_URL}/contact-requests`, {
        method: "POST",
        credentials: "include",
        headers: customerAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          name: contact.fullName, phone: contact.phone, ...(contact.email ? { email: contact.email } : {}), service: "تذاكر الطيران", serviceId: service.id, message: "طلب حجز طيران من الموقع", submissionKey: submissionKey.current,
          travelerCount: passengers.length,
          travelers: passengers.map((p, index) => ({ fullName: `${p.firstName.trim()} ${p.lastName.trim()}`, birthDate: p.birthDate, nationality: p.nationality.trim(), passportNo: p.passportNo.trim().toUpperCase(), ...(p.passportIssueDate ? { passportIssueDate: p.passportIssueDate } : {}), ...(p.passportExpiryDate ? { passportExpiry: p.passportExpiryDate } : {}), isPrimary: index === 0 })),
          applicationDetails: { case: { legs: JSON.stringify(legs) }, travelers: [] },
        }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.details?.errors?.map((e: { message: string }) => e.message).join(" ") || payload.message || "تعذر إنشاء طلب الحجز");
      clearTypedDraft(DRAFT);
      setSent(payload.data.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ");
    } finally {
      setLoading(false);
    }
  }
  if (sent)
    return (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-4">
        <div className="mx-auto mt-8 max-w-2xl rounded-3xl bg-card p-6 text-center shadow-2xl" data-testid="flight-request-sent">
          <h2 className="text-2xl font-black">جاري تأكيد العملية</h2>
          <p className="mt-2 text-sm text-muted-foreground">رقم الطلب <bdi dir="ltr" className="font-mono font-bold text-foreground" data-testid="flight-request-reference">{sent}</bdi></p>
          <p className="mt-3 text-sm leading-7">نتحقق من السعر والمقاعد ونحجز مبدئيًا. لا تدفع الآن: يصلك إشعار بفتح الدفع ومهلته بعد تأكيد الحجز.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button asChild variant="gold"><Link href="/track">متابعة الطلب</Link></Button>
            <Button variant="outline" onClick={onClose}>إغلاق</Button>
          </div>
        </div>
      </div>
    );

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-4">
      <div className="mx-auto mt-6 max-w-4xl rounded-3xl bg-card p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold text-muted-foreground">مراجعة الرحلة</p>
            <h2 className="text-2xl font-black">بيانات الحجز</h2>
          </div>
          <button onClick={onClose} className="text-sm font-bold text-muted-foreground">
            إغلاق
          </button>
        </div>
        <div className="mt-5 space-y-3">
          {flights.map((flight, index) => (
            <div key={flight.id} className="rounded-2xl border p-4">
              <p className="text-xs font-bold text-muted-foreground">القطاع {index + 1}</p>
              <p className="flex items-center gap-2 font-black">
                {flight.airlineLogoKey ? <img src={`${API_URL}/site-assets/${flight.airlineLogoKey}/file`} alt="" className="size-6 shrink-0 rounded bg-white object-contain" /> : null}
                <span>
                  {flight.airline} · {flight.flightNumber}
                </span>
              </p>
              <p className="text-sm text-muted-foreground">
                {flight.origin.name} ← {flight.destination.name}
              </p>
              <p className="mt-1 text-lg font-black text-primary">{Math.round(flight.priceSdg || 0).toLocaleString()} ج.س</p>
            </div>
          ))}
          <div className="rounded-2xl bg-muted p-4">
            <p className="text-sm font-bold">السعر للمسافر الواحد</p>
            <p className="mt-1 font-black">{perPassengerPrice.toLocaleString(undefined, { maximumFractionDigits: 2 })} ج.س</p>
            <p className="mt-3 text-sm font-bold">الإجمالي لـ {passengers.length} {passengers.length === 1 ? "مسافر" : "مسافرين"}</p>
            <p className="mt-1 text-2xl font-black" data-testid="flight-booking-total">{totalPrice.toLocaleString(undefined, { maximumFractionDigits: 2 })} ج.س</p>
            <p className="mt-2 text-xs text-muted-foreground">سعر مبدئي. يُفتح الدفع بعد تأكيد الحجز المبدئي والسعر والمقاعد.{seated < passengers.length ? " سعر الرضيع يُؤكَّد مع الحجز." : ""}</p>
          </div>
        </div>
        <div className="mt-6">
          <h3 className="mb-3 font-black">بيانات التواصل</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <input placeholder="الاسم الكامل" value={contact.fullName} onChange={(e) => setContact({ ...contact, fullName: e.target.value })} className="h-11 rounded-xl border bg-background px-3" />
            <input placeholder="رقم الهاتف / واتساب" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} className="h-11 rounded-xl border bg-background px-3" />
            <input type="email" placeholder="البريد الإلكتروني" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} className="h-11 rounded-xl border bg-background px-3" />
          </div>
        </div>
        <div className="mt-8 space-y-5">
          <h3 className="font-black">بيانات المسافرين</h3>
          {passengers.map((p, i) => (
            <div key={i} className="rounded-2xl border p-4">
              <p className="mb-3 text-sm font-black">المسافر {i + 1}</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <input placeholder="الاسم الأول حسب الجواز" value={p.firstName} onChange={(e) => updatePassenger(i, { firstName: e.target.value })} className="h-11 rounded-xl border bg-background px-3" />
                <input placeholder="اسم العائلة حسب الجواز" value={p.lastName} onChange={(e) => updatePassenger(i, { lastName: e.target.value })} className="h-11 rounded-xl border bg-background px-3" />
                <input placeholder="الجنسية" value={p.nationality} onChange={(e) => updatePassenger(i, { nationality: e.target.value })} className="h-11 rounded-xl border bg-background px-3" />
                <input placeholder="رقم الجواز" value={p.passportNo} onChange={(e) => updatePassenger(i, { passportNo: e.target.value })} className="h-11 rounded-xl border bg-background px-3" />
                <input type="date" value={p.birthDate} onChange={(e) => updatePassenger(i, { birthDate: e.target.value })} className="h-11 rounded-xl border bg-background px-3" />
                <input placeholder="دولة إصدار الجواز" value={p.passportIssueCountry} onChange={(e) => updatePassenger(i, { passportIssueCountry: e.target.value })} className="h-11 rounded-xl border bg-background px-3" />
                <input type="date" value={p.passportIssueDate} onChange={(e) => updatePassenger(i, { passportIssueDate: e.target.value })} className="h-11 rounded-xl border bg-background px-3" />
                <input type="date" value={p.passportExpiryDate} onChange={(e) => updatePassenger(i, { passportExpiryDate: e.target.value })} className="h-11 rounded-xl border bg-background px-3" />
                <select value={p.passengerType} disabled aria-label={`فئة المسافر ${i + 1}`} className="h-11 rounded-xl border bg-muted px-3 opacity-100">
                  <option value="ADULT">بالغ</option>
                  <option value="CHILD">طفل</option>
                  <option value="INFANT">رضيع</option>
                </select>
              </div>
            </div>
          ))}
        </div>
        {error ? <p className="mt-4 rounded-xl bg-destructive/10 p-3 text-sm font-bold text-destructive">{error}</p> : null}
        <div className="mt-6 flex justify-end">
          <Button variant="gold" size="lg" onClick={submit} disabled={loading}>
            {loading ? "جاري إرسال الطلب..." : "إرسال طلب الحجز"}
          </Button>
        </div>
      </div>
    </div>
  );
}
