"use client";

import * as React from "react";
import { CalendarDays, CheckCircle2, Ship, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/container";
import { ApplicationForm } from "@/components/sections/application-form";
import { API_URL } from "@/lib/api-url";

const inputClass = "h-11 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:border-primary";

// Same fallback posture as every other public-content fetch in this
// codebase (getSiteAssetUrls, getPublicHomepage, ...): if no admin has
// configured ferry operators/routes yet, or the request fails, these are
// exactly what this form's <select> options hardcoded before Platform
// 3.0 Phase 9 — so the form keeps working unchanged either way.
const FALLBACK_ROUTES = ["سواكن → جدة", "جدة → سواكن", "مسار آخر"];
const FALLBACK_CARRIERS = ["تاركو البحرية", "الجودي", "كنزي", "لا يهم"];
const MAX_PASSENGERS = 20;

export function FerryServiceClient() {
  // Published sailings are booked and paid directly; any other route (or a
  // time without a timetable) is a request the agency answers.
  const [bookable, setBookable] = React.useState<boolean | null>(null);
  const [special, setSpecial] = React.useState(false);
  const [serviceId, setServiceId] = React.useState("");
  const [routeOptions, setRouteOptions] = React.useState<string[]>(FALLBACK_ROUTES);
  const [carrierOptions, setCarrierOptions] = React.useState<string[]>(FALLBACK_CARRIERS);
  const [form, setForm] = React.useState({ name: "", phone: "", email: "", route: FALLBACK_ROUTES[0], travelDate: "", travelers: 1, carrier: FALLBACK_CARRIERS[0], notes: "" });
  const [loading, setLoading] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState("");
  const [success, setSuccess] = React.useState("");
  // Ferry tickets are issued per passenger against a passport (owner
  // decision D6): name, nationality and passport number are required, the
  // birth date is optional. At most 20 per request (the request's limit).
  type Passenger = { fullName: string; nationality: string; passportNo: string; birthDate: string };
  const emptyPassenger = (): Passenger => ({ fullName: "", nationality: "", passportNo: "", birthDate: "" });
  const [passengers, setPassengers] = React.useState<Passenger[]>([emptyPassenger()]);
  const passengerCount = Math.min(MAX_PASSENGERS, Math.max(1, form.travelers));
  const passengerRows = Array.from({ length: passengerCount }, (_, i) => passengers[i] ?? emptyPassenger());
  function updatePassenger(index: number, patch: Partial<Passenger>) {
    setPassengers((current) => {
      // Keep entries beyond the current count: lowering then raising the
      // count must not lose what was typed.
      const next = Array.from({ length: Math.max(current.length, index + 1) }, (_, i) => current[i] ?? emptyPassenger());
      next[index] = { ...next[index], ...patch };
      return next;
    });
  }

  React.useEffect(() => {
    fetch(`${API_URL}/services/public`).then((r) => r.json()).then((payload) => {
      const ferry = (payload?.data?.services ?? []).find((item: { code?: string }) => item.code === "SVC-FERRY");
      setServiceId(ferry?.id ?? "");
    }).catch(() => setError("تعذر تحميل خدمة العبارات، حاول تحديث الصفحة.")).finally(() => setLoading(false));

    fetch(`${API_URL}/ferries/public`).then((r) => r.json()).then((payload) => {
      setBookable(Boolean(payload?.data?.sailings?.length));
      const operators: { name: string }[] = payload?.data?.operators ?? [];
      const schedules: { origin: string; destination: string }[] = payload?.data?.schedules ?? [];

      const routes = Array.from(new Set(schedules.map((s) => `${s.origin} → ${s.destination}`)));
      if (routes.length > 0) {
        setRouteOptions(routes);
        setForm((prev) => ({ ...prev, route: routes[0] }));
      }

      const carriers = operators.map((o) => o.name);
      if (carriers.length > 0) {
        setCarrierOptions(carriers);
        setForm((prev) => ({ ...prev, carrier: carriers[0] }));
      }
      // No operators/schedules configured yet: silently keep the fallback
      // options set at mount — never blank the form.
    }).catch(() => {
      setBookable(false);
      // Never blank the form's dropdowns just because this optional
      // enrichment fetch failed — the fallback options already in state
      // keep the form fully usable.
    });
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError(""); setSuccess("");
    if (!serviceId) return setError("خدمة العبارات غير مهيأة حاليًا في النظام.");
    if (!form.name || !form.phone || !form.travelDate) return setError("أكمل الاسم ورقم الهاتف وتاريخ السفر.");
    if (passengerRows.some((p) => !p.fullName.trim() || !p.nationality.trim() || !p.passportNo.trim())) return setError("أكمل اسم كل راكب وجنسيته ورقم جوازه كما في جواز السفر.");
    setSubmitting(true);
    try {
      const response = await fetch(`${API_URL}/contact-requests`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        name: form.name, phone: form.phone, email: form.email, service: "حجز العبارات", serviceId,
        travelerCount: passengerCount,
        travelers: passengerRows.map((p, index) => ({ fullName: p.fullName.trim(), nationality: p.nationality.trim(), passportNo: p.passportNo.trim(), ...(p.birthDate ? { birthDate: p.birthDate } : {}), isPrimary: index === 0 })),
        intakeData: { route: form.route, travelDate: form.travelDate, travelers: passengerCount, carrier: form.carrier, notes: form.notes },
        message: `طلب حجز عبارة: ${form.route} بتاريخ ${form.travelDate}، الناقل المفضل: ${form.carrier}، عدد المسافرين: ${passengerCount}. ${form.notes}`,
      }) });
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.message || "تعذر إرسال طلب حجز العبارة");
      setSuccess(`تم استلام طلبك بنجاح. رقم الطلب: ${payload.data?.id ?? "سيظهر في المتابعة"}`);
    } catch (err) { setError(err instanceof Error ? err.message : "حدث خطأ أثناء إرسال الطلب"); }
    finally { setSubmitting(false); }
  }

  const direct = bookable && !special && Boolean(serviceId);
  return <>
    <section className="bg-primary py-16 text-primary-foreground"><Container><div className="mx-auto max-w-4xl text-center"><div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-white/10"><Ship className="size-7" /></div><p className="mt-5 text-sm font-bold text-secondary">الرحلات البحرية</p><h1 className="mt-2 text-3xl font-black sm:text-5xl">احجز رحلتك بالعبارة</h1><p className="mx-auto mt-4 max-w-2xl text-sm leading-7 text-primary-foreground/75 sm:text-base">أرسل بيانات الرحلة والعدد والتاريخ، وسيقوم فريق نسائم الحرمين بمتابعة التوفر والإجراءات معك.</p></div></Container></section>
    {direct ? <section className="-mt-8 pb-20"><Container><div className="mx-auto max-w-3xl rounded-3xl bg-background p-3 shadow-2xl sm:p-6">
      <ApplicationForm visaTypeId={null} serviceId={serviceId} serviceName="حجز العبارات" />
      <p className="mt-6 text-center text-sm text-muted-foreground">لا تجد رحلتك أو تريد ذهابًا وعودة؟ <button type="button" className="font-bold text-primary underline dark:text-secondary" onClick={() => setSpecial(true)}>أرسل طلبًا خاصًا</button></p>
    </div></Container></section> : null}
    <section hidden={Boolean(direct) || bookable === null} className="-mt-8 pb-20"><Container><div className="mx-auto max-w-3xl rounded-3xl border border-border bg-card p-6 shadow-2xl sm:p-8">
      {success ? <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-5 text-emerald-800"><CheckCircle2 className="size-7"/><h2 className="mt-3 text-xl font-black">تم إرسال طلبك</h2><p className="mt-2 text-sm leading-7">{success}</p></div> : <form onSubmit={submit} className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-2"><span className="text-sm font-bold">الاسم الكامل</span><input className={inputClass} value={form.name} onChange={(e)=>setForm({...form,name:e.target.value})}/></label>
          <label className="grid gap-2"><span className="text-sm font-bold">رقم الهاتف / واتساب</span><input className={inputClass} value={form.phone} onChange={(e)=>setForm({...form,phone:e.target.value})}/></label>
          <label className="grid gap-2"><span className="text-sm font-bold">البريد الإلكتروني</span><input type="email" className={inputClass} value={form.email} onChange={(e)=>setForm({...form,email:e.target.value})}/></label>
          <label className="grid gap-2"><span className="text-sm font-bold">المسار</span><select className={inputClass} value={form.route} onChange={(e)=>setForm({...form,route:e.target.value})}>{routeOptions.map((route)=> <option key={route}>{route}</option>)}</select></label>
          <label className="grid gap-2"><span className="text-sm font-bold">الناقل المفضل</span><select className={inputClass} value={form.carrier} onChange={(e)=>setForm({...form,carrier:e.target.value})}>{carrierOptions.map((carrier)=> <option key={carrier}>{carrier}</option>)}</select></label>
          <label className="grid gap-2"><span className="text-sm font-bold">تاريخ السفر</span><div className="relative"><CalendarDays className="pointer-events-none absolute right-3 top-3.5 size-4 text-muted-foreground"/><input type="date" min={new Date().toISOString().slice(0,10)} className={`${inputClass} w-full pr-9`} value={form.travelDate} onChange={(e)=>setForm({...form,travelDate:e.target.value})}/></div></label>
          <label className="grid gap-2"><span className="text-sm font-bold">عدد المسافرين</span><div className="relative"><Users className="pointer-events-none absolute right-3 top-3.5 size-4 text-muted-foreground"/><input type="number" min={1} max={MAX_PASSENGERS} className={`${inputClass} w-full pr-9`} value={form.travelers} onChange={(e)=>setForm({...form,travelers:Math.min(MAX_PASSENGERS,Math.max(1,Number(e.target.value)||1))})}/></div><span className="text-xs text-muted-foreground">لأكثر من {MAX_PASSENGERS} راكبًا تواصل معنا مباشرة.</span></label>
        </div>
        <fieldset className="grid gap-3 rounded-2xl border border-border p-4" data-testid="ferry-passengers">
          <legend className="px-1 text-sm font-bold">بيانات الركاب كما في جواز السفر</legend>
          {passengerRows.map((p, index) => (
            <div key={index} className="grid gap-2 rounded-xl bg-muted/40 p-3 sm:grid-cols-2">
              <p className="text-xs font-black sm:col-span-2">الراكب {index + 1}</p>
              <input className={inputClass} placeholder="الاسم الكامل" aria-label={`اسم الراكب ${index + 1}`} value={p.fullName} onChange={(e)=>updatePassenger(index,{fullName:e.target.value})}/>
              <input className={inputClass} placeholder="الجنسية" aria-label={`جنسية الراكب ${index + 1}`} value={p.nationality} onChange={(e)=>updatePassenger(index,{nationality:e.target.value})}/>
              <input className={inputClass} dir="ltr" placeholder="رقم الجواز" aria-label={`رقم جواز الراكب ${index + 1}`} maxLength={50} value={p.passportNo} onChange={(e)=>updatePassenger(index,{passportNo:e.target.value})}/>
              <label className="grid gap-1"><span className="text-xs text-muted-foreground">تاريخ الميلاد (اختياري)</span><input type="date" className={inputClass} aria-label={`تاريخ ميلاد الراكب ${index + 1}`} value={p.birthDate} onChange={(e)=>updatePassenger(index,{birthDate:e.target.value})}/></label>
            </div>
          ))}
        </fieldset>
        <label className="grid gap-2"><span className="text-sm font-bold">ملاحظات</span><textarea rows={5} className="rounded-xl border border-border bg-background p-3 text-sm outline-none focus:border-primary" placeholder="تفضيل شركة أو وقت مناسب أو أي ملاحظات..." value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})}/></label>
        {loading ? <p className="text-sm text-muted-foreground">جاري تجهيز الخدمة...</p> : null}
        {error ? <p className="rounded-xl bg-destructive/10 p-3 text-sm font-bold text-destructive">{error}</p> : null}
        <Button type="submit" variant="gold" size="lg" disabled={submitting||loading||!serviceId}>{submitting ? "جاري الإرسال..." : "إرسال طلب حجز العبارة"}</Button>
      </form>}
    </div></Container></section>
  </>;
}
