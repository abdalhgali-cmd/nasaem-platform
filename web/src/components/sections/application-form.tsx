"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRightLeft, CheckCircle2, FileUp, Loader2, Plus, ScanLine, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SavedTravelerPicker } from "@/components/sections/saved-travelers";
import { StepPhoto } from "@/components/site-photo";
import { SignInHint } from "@/components/sections/account-entry";
import { StepActions, StepHead, StepRail, StepTip } from "@/components/ui/step-rail";
import { arabicNumber } from "@/lib/step-rail";
import { WEEK, countText, dayText, monthDay, sailingCalendar } from "@/lib/ferry-choice";
import { RequestPaymentStep, clearPendingPayment, readPendingPayment, savePendingPayment, type PaymentAccess } from "@/components/sections/request-payment-step";
import { documentProblem } from "@/lib/document-check";
import { API_URL } from "@/lib/api-url";
import { customerAuthHeaders } from "@/lib/customer-api";
import { customerErrorMessage } from "@/lib/network-error";
import { clearSubmissionKey, loadSubmissionKey, submissionFingerprint } from "@/lib/submission-key";
import { clearTypedDraft, readTypedDraft, saveTypedDraft } from "@/lib/typed-draft";

// A service's application, drawn from what the server describes
// (backend application-forms/): fields, documents, price, target and
// warnings. No rule lives here; every change is checked by the server and
// the submission is checked again.

export type FormField = {
  key: string; label: string; scope: "CASE" | "TRAVELER"; type: "TEXT" | "NUMBER" | "DATE" | "SELECT" | "YES_NO" | "HIDDEN"; required?: boolean; shared?: boolean; hint?: string;
  options?: { value: string; label: string; note?: string }[]; suggestions?: string[]; showWhen?: Record<string, string | string[]>; minToday?: boolean; maxLength?: number;
};
type Requirement = { id: string; name: string; description: string | null; required: boolean; allowedMimeTypes: string[]; maxSizeBytes: number | null };
type FormDescription = { kind: string; code: string; title: string; basics: { passportNo: boolean; birthDate: boolean; nationality?: boolean; arabicFourNames?: boolean }; maxTravelers: number; fields: FormField[]; notices: string[]; requirements: Requirement[]; documentsRequired: boolean };
type Slot = { requirementId: string; travelerIndex: number | null; required: boolean; hint?: string };
type Problem = { key: string; travelerIndex: number | null; message: string };
type Check = {
  errors: Problem[]; warnings: string[]; summary?: { label: string; value: string }[]; documents: Slot[]; target: { hours: number; completesAt: string | null } | null; priceUnavailable?: boolean;
  price: { currency: string; total: string; amountSdg: string | null; lines: { key: string | null; label: string; quantity: number; unitPrice: string; total: string }[] } | null;
  extras: { key: string; label: string; amount: string; currency: string }[];
};
type Values = Record<string, string>;
type Contact = { name: string; phone: string; email: string };
type Draft = { caseValues: Values; travelers: Traveler[]; contact: Contact; step?: string };
type StepKey = "choice" | "travelers" | "documents" | "contact" | "review";
type Traveler = { fullName: string; passportNo: string; birthDate: string; nationality: string; own: boolean; values: Values };

const input = "mt-2 h-13 w-full rounded-xl border-[1.5px] border-[#b9c7d6] dark:border-border bg-background px-4 text-base outline-none transition focus:border-primary focus:ring-3 focus:ring-primary/20";
const emptyTraveler = (): Traveler => ({ fullName: "", passportNo: "", birthDate: "", nationality: "", own: false, values: {} });
const todayText = () => new Date().toISOString().slice(0, 10);
const amount = (value: string, currency: string) => `${Number(value).toLocaleString("en-US")} ${currency}`;
const slotKey = (slot: Slot) => `${slot.requirementId}::${slot.travelerIndex ?? ""}`;
const shown = (field: FormField, values: Values) => !field.showWhen || Object.entries(field.showWhen).every(([key, allowed]) => ([] as string[]).concat(allowed).includes(values[key] ?? ""));

/** The values after one changes: answers that depended on the old one are dropped. */
function withValue(fields: FormField[], values: Values, key: string, value: string): Values {
  const next = { ...values, [key]: value };
  const drop = (changed: string) => { for (const f of fields) if (f.showWhen?.[changed] !== undefined && next[f.key]) { delete next[f.key]; drop(f.key); } };
  if (values[key] !== value) drop(key);
  return next;
}

type SailingRow = { value: string; label: string; text: string; note?: string };
// The sailing: a month at a glance, the chosen day, then each ship on it.
function SailingField({ options, label, value, onChange, id }: { options: { value: string; label: string; note?: string }[]; label: React.ReactNode; value: string; onChange: (value: string) => void; id: string }) {
  const [wanted, setWanted] = React.useState("");
  const calendar = sailingCalendar(options, value, wanted);
  const month = calendar.months[calendar.index];
  const move = (step: number, name: string, sign: string) => <button type="button" aria-label={name} disabled={!monthDay(calendar, step)} onClick={() => setWanted(monthDay(calendar, step))}>{sign}</button>;
  return (
    <fieldset className="grid gap-3 sm:col-span-2" data-field="sailing">
      <legend className="mb-2 text-base font-bold">{label}</legend>
      {month ? (
        <div className="nx-cal" role="group" aria-label="أيام الرحلات">
          <div className="nx-cal-head">{move(-1, "الشهر السابق", "‹")}<b aria-live="polite">{month.title}</b>{move(1, "الشهر التالي", "›")}</div>
          <div className="nx-cal-grid">
            {WEEK.map(([short]) => <span key={short} className="nx-cal-week" aria-hidden="true">{short}</span>)}
            {month.cells.map((cell, index) => {
              const style = index ? undefined : { gridColumnStart: month.lead + 1 };
              return cell.count
                ? <button key={cell.day} type="button" className="nx-cal-day" data-cal={cell.day} style={style} aria-pressed={cell.day === calendar.day} aria-label={`${dayText(cell.day)}، ${countText(cell.count)}`} onClick={() => setWanted(cell.day)}>{cell.text}<i aria-hidden="true">{"•".repeat(Math.min(cell.count, 3))}</i></button>
                : <span key={cell.day} className="nx-cal-day" style={style} aria-hidden="true">{cell.text}</span>;
            })}
          </div>
          <p className="nx-cal-key"><i aria-hidden="true">•</i> يوم فيه رحلة</p>
        </div>
      ) : null}
      {calendar.days.filter(({ day }) => !day || day === calendar.day).map(({ day, rows }) => (
        <div key={day} className="grid gap-2">
          <p className="font-bold text-navy">{dayText(day)}</p>
          {(rows as SailingRow[]).map((row) => (
            <label key={row.value} className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border-[1.5px] [overflow-wrap:anywhere] px-4 py-3 text-base font-semibold ${value === row.value ? "border-primary bg-primary/5" : "border-[#9aa0b4] dark:border-border"}`}>
              <input type="radio" name={id} aria-label={row.label} className="size-5 shrink-0 accent-primary" checked={value === row.value} onChange={() => onChange(row.value)} />
              <span className="grid gap-0.5"><b>{row.text}</b>{row.note ? <small className="text-sm font-normal text-muted-foreground">{row.note}</small> : null}</span>
            </label>
          ))}
        </div>
      ))}
    </fieldset>
  );
}

function FieldInput({ field, value, onChange, id }: { field: FormField; value: string; onChange: (value: string) => void; id: string }) {
  const label = <>{field.label}{field.required ? " *" : <span className="font-normal text-muted-foreground"> (اختياري)</span>}</>;
  if (field.key === "sailing" && field.options?.length) return <SailingField key={field.options[0].value} options={field.options} label={label} value={value} onChange={onChange} id={id} />;
  const options = field.type === "YES_NO" ? [{ value: "true", label: "نعم" }, { value: "false", label: "لا" }] : field.options ?? [];
  if ((field.type === "SELECT" || field.type === "YES_NO") && options.length <= 4) {
    return (
      <fieldset className="sm:col-span-2" data-field={field.key}>
        <legend className="text-sm font-bold">{label}</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {options.map((option) => (
            <label key={option.value} className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border-[1.5px] [overflow-wrap:anywhere] px-4 py-3 text-base font-semibold ${value === option.value ? "border-primary bg-primary/5" : "border-[#b9c7d6] dark:border-border"}`}>
              <input type="radio" name={id} className="size-5 shrink-0 accent-primary" checked={value === option.value} onChange={() => onChange(option.value)} />{option.label}
            </label>
          ))}
        </div>
        {field.hint ? <p className="mt-1 text-xs text-muted-foreground">{field.hint}</p> : null}
      </fieldset>
    );
  }
  return (
    <label className="text-sm font-bold" data-field={field.key}>{label}
      {field.type === "SELECT" ? (
        <select value={value} onChange={(e) => onChange(e.target.value)} className={input}><option value="">اختر</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      ) : (
        <input type={field.type === "DATE" ? "date" : field.type === "NUMBER" ? "number" : "text"} min={field.minToday ? todayText() : undefined} maxLength={field.maxLength} list={field.suggestions ? `${id}-list` : undefined} value={value} onChange={(e) => onChange(e.target.value)} className={input} />
      )}
      {field.suggestions ? <datalist id={`${id}-list`}>{field.suggestions.map((s) => <option key={s} value={s} />)}</datalist> : null}
      {field.hint ? <span className="mt-1 block text-xs font-normal text-muted-foreground">{field.hint}</span> : null}
    </label>
  );
}

type PassportReading = { latinName: string | null; passportNo: string | null; birthDate: string | null; nationality: string | null; expiry: string | null; expired: boolean };

// Reads the passport's data page (backend application-forms/passport-reader).
// The picture is not stored by the reading; typing by hand always works.
function PassportReader({ itemId, index, onRead }: { itemId: string; index: number; onRead: (file: File, read: PassportReading) => void }) {
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | null>(null);
  async function read(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setNote(null);
    try {
      const body = new FormData();
      body.set("image", file);
      const res = await fetch(`${API_URL}/application-forms/${encodeURIComponent(itemId)}/passport`, { method: "POST", body });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.data) throw new Error(payload?.message || "لم نتمكن من قراءة الجواز. اكتب البيانات يدويًا.");
      onRead(file, payload.data);
      setNote({ ok: !payload.data.expired, text: payload.data.expired ? "قرأنا الجواز، لكنه منتهي الصلاحية. راجع البيانات، وقد تحتاج إلى تجديده." : "قرأنا الجواز. راجع البيانات قبل الإرسال." });
    } catch (err) {
      setNote({ ok: false, text: customerErrorMessage(err, "لم نتمكن من قراءة الجواز. اكتب البيانات يدويًا.") });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="sm:col-span-2" data-testid={`passport-reader-${index}`}>
      <label className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-primary/30 px-3 text-sm font-bold text-primary focus-within:ring-2 focus-within:ring-primary hover:bg-primary/5 ${busy ? "pointer-events-none opacity-60" : ""}`}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <ScanLine className="size-4" />}{busy ? "نقرأ الجواز…" : "املأ البيانات من صورة الجواز"}
        <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void read(file); }} />
      </label>
      {note ? <p role="status" className={`mt-2 text-xs font-semibold ${note.ok ? "text-success" : "text-amber-700 dark:text-amber-400"}`}>{note.text}</p> : null}
    </div>
  );
}

const STEP_TITLES: Record<StepKey, string> = { choice: "تفاصيل الطلب", travelers: "بيانات المسافرين", documents: "مستندات الطلب", contact: "كيف نتواصل معك؟", review: "المراجعة والإرسال" };
const CHOICE_TITLES: Record<string, string> = { COUNTRY_VISA: "نوع الطلب وعدد المسافرين", FAMILY_VISIT: "الدعوة وعدد الزوار", FERRY: "الرحلة وعدد المسافرين" };
const blank = (value?: string) => !String(value ?? "").trim();

/** Holds the form's place, photograph included, so nothing jumps when it arrives. */
export function FormLoading({ photo }: { photo?: string }) {
  return (
    <div className="mx-auto min-h-[80vh] max-w-4xl rounded-3xl border border-border bg-card p-5 sm:p-8">
      {photo ? <StepPhoto name={photo} /> : null}
      <p role="status" className="flex items-center justify-center gap-2 p-10 text-sm text-muted-foreground"><Loader2 className="size-5 animate-spin" />جارٍ تحميل النموذج…</p>
    </div>
  );
}

export function ApplicationForm({ visaTypeId, serviceId, serviceName, photo }: { visaTypeId: string | null; serviceId: string | null; serviceName: string; photo?: string }) {
  const itemId = visaTypeId || serviceId || "";
  const surface = `application:${itemId}`;
  const [form, setForm] = React.useState<FormDescription | null>(null);
  const [loadError, setLoadError] = React.useState("");
  const [reload, setReload] = React.useState(0);
  const [caseValues, setCaseValues] = React.useState<Values>({});
  const [travelers, setTravelers] = React.useState<Traveler[]>([emptyTraveler()]);
  const [contact, setContact] = React.useState<Contact>({ name: "", phone: "", email: "" });
  const [restored, setRestored] = React.useState(false);
  const draftLoaded = React.useRef(false);
  const [files, setFiles] = React.useState<Record<string, File>>({});
  const [check, setCheck] = React.useState<Check | null>(null);
  const [checking, setChecking] = React.useState(false);
  const [answered, setAnswered] = React.useState(false); // the first check came back, or failed
  const firstCheck = React.useRef(true);
  const [confirmed, setConfirmed] = React.useState("");
  const [problems, setProblems] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ id: string; access: PaymentAccess | null; resumed?: boolean } | null>(null);
  const [finished, setFinished] = React.useState<"RECEIPT_SENT" | "LATER" | null>(null);
  // One key for this form: a retry after a lost response never duplicates.
  const submissionKey = React.useRef("");
  const [step, setStep] = React.useState<StepKey>("choice");
  const [person, setPerson] = React.useState(0);
  const [visited, setVisited] = React.useState<ReadonlySet<string>>(new Set());
  const [moving, setMoving] = React.useState(false);
  const checkedBody = React.useRef("");

  React.useEffect(() => {
    const pending = readPendingPayment(surface);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring browser-tab state once on mount.
    if (pending) setResult({ id: pending.requestId, access: pending.access, resumed: true });
  }, [surface]);

  // What was typed before a reload or a dropped connection (never the files).
  React.useEffect(() => {
    const draft = readTypedDraft<Draft>(surface);
    if (draft?.travelers?.length) {
      /* eslint-disable react-hooks/set-state-in-effect -- restoring what this browser kept, once on mount. */
      setCaseValues(draft.caseValues ?? {});
      setTravelers(draft.travelers);
      setContact(draft.contact ?? { name: "", phone: "", email: "" });
      if (draft.step) setStep(draft.step as StepKey);
      setRestored(true);
      /* eslint-enable react-hooks/set-state-in-effect */
    }
    draftLoaded.current = false;
  }, [surface]);
  const saveNow = () => saveTypedDraft(surface, { caseValues, travelers, contact, step }, { name: serviceName, href: window.location.pathname + window.location.search, stepTitle: STEP_TITLES[step] });
  React.useEffect(() => {
    // The first run sees the form as it was before the draft came back.
    if (!draftLoaded.current) { draftLoaded.current = true; return; }
    if (result) return;
    const timer = window.setTimeout(() => saveTypedDraft(surface, { caseValues, travelers, contact, step }, { name: serviceName, href: window.location.pathname + window.location.search, stepTitle: STEP_TITLES[step] }), 300);
    return () => window.clearTimeout(timer);
  }, [surface, serviceName, result, caseValues, travelers, contact, step]);

  React.useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/application-forms/${encodeURIComponent(itemId)}`, { cache: "no-store" })
      .then(async (res) => {
        const payload = await res.json().catch(() => null);
        if (!res.ok || !payload?.data) throw new Error(payload?.message || "تعذّر تحميل نموذج الطلب");
        if (!cancelled) { setForm(payload.data); setLoadError(""); }
      })
      .catch((error) => { if (!cancelled) setLoadError(customerErrorMessage(error, "تعذّر تحميل نموذج الطلب")); });
    return () => { cancelled = true; };
  }, [itemId, reload]);

  const travelerFields = form?.fields.filter((f) => f.scope === "TRAVELER") ?? [];
  const hasShared = travelerFields.some((f) => f.shared);
  // What is sent: a later traveler's shared fields only when they differ.
  const details = {
    case: caseValues,
    travelers: travelers.map((t, index) => Object.fromEntries(travelerFields.filter((f) => index === 0 || !f.shared || t.own).map((f) => [f.key, t.values[f.key] ?? ""]))),
  };
  const people = travelers.map(({ fullName, passportNo, birthDate, nationality }) => ({ fullName, passportNo, birthDate, ...(form?.basics.nationality ? { nationality } : {}) }));
  const checkBody = JSON.stringify({ details, travelers: people });

  React.useEffect(() => {
    if (!form) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setChecking(true);
      try {
        const res = await fetch(`${API_URL}/application-forms/${encodeURIComponent(itemId)}/check`, { method: "POST", headers: { "Content-Type": "application/json" }, body: checkBody, signal: controller.signal });
        const payload = await res.json().catch(() => null);
        if (res.ok && payload?.data) { checkedBody.current = checkBody; setCheck(payload.data); }
      } catch {
        // The submission is checked again; a failed live check never blocks typing.
      } finally {
        if (!controller.signal.aborted) { firstCheck.current = false; setChecking(false); setAnswered(true); }
      }
    }, firstCheck.current ? 0 : 400);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [form, itemId, checkBody]);

  if (result?.access && !finished) {
    return <RequestPaymentStep requestId={result.id} access={result.access} resumed={result.resumed} onFinished={(_, outcome) => { clearPendingPayment(surface); setFinished(outcome); }} />;
  }
  if (result) {
    return (
      <div className="mx-auto max-w-2xl rounded-3xl border border-success/30 bg-success/5 p-8 text-center" data-testid="application-sent">
        <CheckCircle2 className="mx-auto size-14 text-success" />
        <h2 className="mt-4 text-2xl font-extrabold">تم استلام طلبك</h2>
        <p className="mt-2 text-sm text-muted-foreground">رقم الطلب <bdi dir="ltr" className="font-mono font-bold text-foreground" data-testid="application-reference">{result.id}</bdi></p>
        <p className="mt-3 text-sm">{finished === "RECEIPT_SENT" ? "وصل إشعار التحويل، وسيراجعه موظف مختص." : finished === "LATER" ? "خطوة الدفع مفتوحة في صفحة المتابعة." : "يراجع فريقنا الطلب ويرسل لك السعر، ثم تُفتح خطوة الدفع بعد موافقتك."}</p>
        <Button asChild variant="gold" size="lg" className="mt-6"><Link href="/track">متابعة الطلب</Link></Button>
      </div>
    );
  }
  if (loadError) return <div role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/5 p-6 text-center text-sm">{loadError}<Button type="button" variant="outline" size="sm" className="mx-auto mt-3" onClick={() => setReload((n) => n + 1)}>إعادة المحاولة</Button></div>;
  // Coming back to a later step: which documents are asked decides the steps,
  // so the page waits for that answer instead of skipping one of them.
  if (!form || (restored && !answered && step !== "choice" && step !== "travelers")) return <FormLoading photo={photo} />;

  const requirementOf = new Map(form.requirements.map((r) => [r.id, r]));
  const slots = check?.documents ?? [];
  const price = check?.price ?? null;
  const priceKey = price ? `${price.total} ${price.currency}` : "";
  // "المسافر 2 (الاسم)": which person a file or a problem is about.
  const who = (index: number) => `المسافر ${index + 1}${travelers[index]?.fullName.trim() ? ` (${travelers[index].fullName.trim()})` : ""}`;
  const setTraveler = (index: number, patch: Partial<Traveler>) => setTravelers((list) => list.map((t, i) => (i === index ? { ...t, ...patch } : t)));

  const caseFields = form.fields.filter((f) => f.scope !== "TRAVELER" && f.type !== "HIDDEN" && shown(f, caseValues));
  const caseSlots = slots.filter((s) => s.travelerIndex === null);
  const steps = [
    ...(caseFields.length || form.maxTravelers > 1 ? [{ key: "choice", title: (caseFields.length && CHOICE_TITLES[form.kind]) || (caseFields.length ? STEP_TITLES.choice : "كم عدد المسافرين؟") }] : []),
    { key: "travelers", title: travelers.length > 1 ? STEP_TITLES.travelers : "بيانات المسافر" },
    ...(caseSlots.length ? [{ key: "documents", title: STEP_TITLES.documents }] : []),
    { key: "contact", title: STEP_TITLES.contact },
    { key: "review", title: STEP_TITLES.review },
  ] as { key: StepKey; title: string }[];
  const current = steps.some((s) => s.key === step) ? step : steps[0].key;
  const at = steps.findIndex((s) => s.key === current);
  const who1 = Math.min(person, travelers.length - 1);
  const shownFields = (index: number) => travelerFields.filter((f) => shown(f, { ...caseValues, ...travelers[index].values }) && (index === 0 || !f.shared || travelers[index].own));

  function goTo(key: string, index = 0) {
    setProblems([]);
    setStep(key as StepKey);
    setPerson(index);
  }
  function back() {
    if (current === "travelers" && who1 > 0) return goTo("travelers", who1 - 1);
    if (at > 0) goTo(steps[at - 1].key, steps[at - 1].key === "travelers" ? travelers.length - 1 : 0);
  }

  /** The server's answer to exactly what is on screen now. */
  async function freshCheck(): Promise<Check | null> {
    if (check && checkedBody.current === checkBody) return check;
    try {
      const res = await fetch(`${API_URL}/application-forms/${encodeURIComponent(itemId)}/check`, { method: "POST", headers: { "Content-Type": "application/json" }, body: checkBody });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.data) return null;
      checkedBody.current = checkBody;
      setCheck(payload.data);
      return payload.data;
    } catch {
      return null; // offline: what is plainly filled in may go on; it is all checked again before sending
    }
  }
  const missingFile = (slot: Slot) => `${slot.travelerIndex === null ? "" : `${who(slot.travelerIndex)} — `}${requirementOf.get(slot.requirementId)?.name}: ارفع الملف.`;
  const contactProblems = () => [...(contact.name.trim().length < 2 ? ["اكتب اسمك."] : []), ...(contact.phone.replace(/\D/g, "").length < 8 ? ["اكتب رقم هاتف صحيحًا."] : [])];

  async function next() {
    if (moving) return;
    setMoving(true);
    try {
      let found: string[] = [];
      if (current === "choice") found = caseFields.filter((f) => f.required && blank(caseValues[f.key])).map((f) => `${f.label}: مطلوب.`);
      if (current === "contact") found = contactProblems();
      if (current === "travelers") {
        const traveler = travelers[who1];
        const basics: [boolean, string, string][] = [[true, traveler.fullName, "الاسم"], [form!.basics.passportNo, traveler.passportNo, "رقم الجواز"], [form!.basics.birthDate, traveler.birthDate, "تاريخ الميلاد"], [Boolean(form!.basics.nationality), traveler.nationality, "الجنسية"]];
        found = [...basics.filter(([asked, value]) => asked && blank(value)).map(([, , label]) => `${label}: مطلوب.`), ...shownFields(who1).filter((f) => f.required && blank(traveler.values[f.key])).map((f) => `${f.label}: مطلوب.`)];
      }
      if (!found.length && (current === "choice" || current === "travelers")) {
        const answer = await freshCheck();
        const caseKeys = new Set(form!.fields.filter((f) => f.scope !== "TRAVELER" && f.type !== "HIDDEN").map((f) => f.key));
        const last = who1 === travelers.length - 1;
        found = (answer?.errors ?? []).filter((e) => (current === "choice" ? e.travelerIndex === null && caseKeys.has(e.key)
          : e.travelerIndex === who1 || (e.travelerIndex === null && last && ["fullName", "nationality", "passportNo", "birthDate", "travelers"].includes(e.key)))).map((e) => e.message);
        if (!found.length && current === "travelers" && form!.documentsRequired) found = (answer?.documents ?? []).filter((s) => s.required && s.travelerIndex === who1 && !files[slotKey(s)]).map(missingFile);
      }
      if (current === "documents" && form!.documentsRequired) found = caseSlots.filter((s) => s.required && !files[slotKey(s)]).map(missingFile);
      if (found.length) return setProblems(found);
      if (current === "travelers" && who1 < travelers.length - 1) return goTo("travelers", who1 + 1);
      setVisited((done) => new Set([...done, current]));
      goTo(steps[at + 1].key);
    } finally {
      setMoving(false);
    }
  }
  function setCount(count: number) {
    if (count < 1 || count > form!.maxTravelers) return;
    if (count > travelers.length) return setTravelers((list) => [...list, emptyTraveler()]);
    const last = travelers[travelers.length - 1];
    const has = last.fullName.trim() || last.passportNo || Object.keys(files).some((key) => key.endsWith(`::${travelers.length - 1}`));
    if (!has || window.confirm(`إزالة ${who(travelers.length - 1)} وبياناته من الطلب؟`)) removeTraveler(travelers.length - 1);
  }

  function startOver() {
    clearTypedDraft(surface);
    setStep("choice");
    setPerson(0);
    setVisited(new Set());
    setCaseValues({});
    setTravelers([emptyTraveler()]);
    setContact({ name: "", phone: "", email: "" });
    setFiles({});
    setConfirmed("");
    setProblems([]);
    setRestored(false);
  }

  function removeTraveler(index: number) {
    setTravelers((list) => list.filter((_, i) => i !== index));
    // Each file stays with its traveler.
    setFiles((current) => Object.fromEntries(Object.entries(current).flatMap(([key, file]) => {
      const [requirementId, position] = key.split("::");
      if (position === "") return [[key, file]];
      const at = Number(position);
      return at === index ? [] : [[`${requirementId}::${at > index ? at - 1 : at}`, file]];
    })));
  }

  function pickFile(slot: Slot, file: File | undefined) {
    if (!file) return;
    const requirement = requirementOf.get(slot.requirementId);
    if (requirement?.allowedMimeTypes.length && !requirement.allowedMimeTypes.includes(file.type)) return setProblems([`${requirement.name}: نوع الملف غير مدعوم. ارفع صورة أو PDF.`]);
    if (requirement?.maxSizeBytes && file.size > requirement.maxSizeBytes) return setProblems([`${requirement.name}: حجم الملف كبير.`]);
    setProblems([]);
    setFiles((current) => ({ ...current, [slotKey(slot)]: file }));
    // A selfie in place of the passport is said at once (backend document-type.js).
    void documentProblem(slot.requirementId, file).then((reason) => {
      if (!reason) return;
      setFiles((current) => {
        if (current[slotKey(slot)] !== file) return current;
        const rest = { ...current };
        delete rest[slotKey(slot)];
        return rest;
      });
      setProblems([reason]);
    });
  }

  // What the passport says fills only what is still empty, for the customer to
  // review; the same picture becomes the traveler's passport file.
  function applyPassport(index: number, file: File, read: PassportReading) {
    const traveler = travelers[index];
    setTraveler(index, {
      ...(!traveler.fullName.trim() && !form!.basics.arabicFourNames && read.latinName ? { fullName: read.latinName } : {}),
      ...(!traveler.passportNo.trim() && read.passportNo ? { passportNo: read.passportNo } : {}),
      ...(!traveler.birthDate && read.birthDate ? { birthDate: read.birthDate } : {}),
      ...(form!.basics.nationality && !traveler.nationality.trim() && read.nationality ? { nationality: read.nationality } : {}),
    });
    const slot = slots.find((s) => s.travelerIndex === index && /جواز/.test(requirementOf.get(s.requirementId)?.name || ""));
    if (slot && !files[slotKey(slot)]) pickFile(slot, file);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (current !== "review") return void next();
    const missing = [
      ...(check?.errors ?? []).map((e) => e.message),
      ...(form!.documentsRequired ? slots.filter((s) => s.required && !files[slotKey(s)]).map(missingFile) : []),
      ...contactProblems(),
      ...(price && confirmed !== priceKey ? ["أكّد الإجمالي قبل الإرسال."] : []),
      ...(check?.priceUnavailable ? ["تعذّر تحديث السعر الآن. أعد المحاولة بعد قليل."] : []),
      ...(!check || checking ? ["انتظر لحظة حتى يكتمل التحقق من البيانات."] : []),
    ];
    setProblems(missing);
    if (missing.length) return;
    setBusy(true);
    try {
      // The same application after a reload keeps its key too.
      submissionKey.current = loadSubmissionKey(`${surface}:key`, submissionFingerprint([contact.phone, itemId, JSON.stringify(people), JSON.stringify(details)]), () => crypto.randomUUID(), submissionKey.current);
      const chosen = slots.filter((s) => files[slotKey(s)]);
      const body = new FormData();
      const set = (key: string, value: string) => body.set(key, value);
      set("name", contact.name.trim());
      set("phone", contact.phone.trim());
      if (contact.email.trim()) set("email", contact.email.trim());
      set("service", serviceName);
      set("message", `طلب ${serviceName}`);
      if (visaTypeId) set("visaTypeId", visaTypeId);
      if (serviceId) set("serviceId", serviceId);
      set("submissionKey", submissionKey.current);
      set("travelerCount", String(travelers.length));
      set("travelers", JSON.stringify(people.map((p, index) => ({ ...p, isPrimary: index === 0 }))));
      set("applicationDetails", JSON.stringify(details));
      if (price) { set("acceptedTotal", price.total); set("acceptedCurrency", price.currency); }
      set("documentLabels", JSON.stringify(chosen.map((s) => `${requirementOf.get(s.requirementId)?.name ?? "مستند"}${s.travelerIndex === null ? "" : ` — ${travelers[s.travelerIndex].fullName.trim()}`}`.slice(0, 120))));
      set("documentRequirementIds", JSON.stringify(chosen.map((s) => s.requirementId)));
      set("documentTravelerIndexes", JSON.stringify(chosen.map((s) => (s.travelerIndex === null ? "" : String(s.travelerIndex)))));
      for (const s of chosen) body.append("documents", files[slotKey(s)]);
      const res = await fetch(`${API_URL}/contact-requests`, { method: "POST", credentials: "include", headers: customerAuthHeaders(), body });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.data?.id) {
        if (payload?.code === "PRICE_CHANGED" || payload?.code === "PRICING_MODE_CHANGED") { setConfirmed(""); setReload((n) => n + 1); }
        const list = (payload?.details?.errors as Problem[] | undefined)?.map((e) => e.message);
        setProblems(list?.length ? list : [payload?.message || "تعذّر إرسال الطلب"]);
        return;
      }
      const access = (payload.data.paymentAccess as PaymentAccess | undefined) ?? null;
      if (access) savePendingPayment(surface, { requestId: payload.data.id, access });
      clearTypedDraft(surface);
      clearSubmissionKey(`${surface}:key`);
      setResult({ id: payload.data.id, access });
    } catch (error) {
      setProblems([customerErrorMessage(error, "تعذّر إرسال الطلب. بياناتك باقية؛ أعد المحاولة ولن يتكرر الطلب.")]);
    } finally {
      setBusy(false);
    }
  }

  const slotRow = (slot: Slot) => {
    const requirement = requirementOf.get(slot.requirementId);
    if (!requirement) return null;
    const file = files[slotKey(slot)];
    return (
      <label key={slotKey(slot)} className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 text-sm sm:col-span-2 ${file ? "border-success/40 bg-success/5" : "border-dashed border-border"}`} data-slot={requirement.name}>
        <span className="min-w-0"><b>{requirement.name}{slot.required ? " *" : <span className="font-normal text-muted-foreground"> (اختياري)</span>}</b>
          <span className="block break-words text-xs text-muted-foreground">{file ? file.name : slot.hint || requirement.description || "صورة واضحة أو PDF"}</span></span>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-primary"><FileUp className="size-4" />{file ? "تغيير" : "رفع"}</span>
        <input type="file" className="sr-only" accept={requirement.allowedMimeTypes.join(",") || "image/*,.pdf"} onChange={(e) => { pickFile(slot, e.target.files?.[0]); e.target.value = ""; }} />
      </label>
    );
  };

  const direction = form.kind === "FERRY" ? caseFields.find((f) => f.key === "direction" && f.options?.length === 2) : undefined;
  const swapTo = direction && caseValues.direction ? direction.options!.find((o) => o.value !== caseValues.direction) : undefined;
  const index = who1;
  const traveler = travelers[index];
  const visible = shownFields(index);
  const many = travelers.length > 1;
  const shownValue = (field: FormField, value: string) => (field.type === "YES_NO" ? ({ true: "نعم", false: "لا" } as Values)[value] : field.options?.find((o) => o.value === value)?.label) || value || "—";
  const block = (key: StepKey, title: string, rows: [string, string][]) => (
    <section className="rounded-2xl border border-border p-4" data-review={key}>
      <div className="flex items-center justify-between gap-2"><h3 className="font-extrabold text-navy">{title}</h3><button type="button" className="min-h-12 rounded-lg px-3 font-bold text-primary underline-offset-4 hover:underline dark:text-secondary" onClick={() => goTo(key)}>تعديل<span className="sr-only"> {title}</span></button></div>
      <dl className="grid gap-1.5">{rows.map(([term, value], n) => <div key={`${term}${n}`} className="flex justify-between gap-3"><dt className="text-muted-foreground">{term}</dt><dd className="text-end font-bold [overflow-wrap:anywhere]"><bdi>{value}</bdi></dd></div>)}</dl>
    </section>
  );
  const nextTitle = current === "travelers" && index < travelers.length - 1 ? `المسافر ${arabicNumber(index + 2)}` : steps[at + 1]?.title;
  return (
    <form onSubmit={submit} noValidate className="mx-auto max-w-4xl rounded-3xl border border-border bg-card p-5 sm:p-8" data-testid="application-form" data-kind={form.kind} data-flow-step={current}>
      {at === 0 && index === 0 && photo ? <StepPhoto name={photo} /> : null}
      <div className="nx-flow">
        <StepRail steps={steps} current={current} done={visited} onGo={goTo} disabled={busy} />
        <div className="grid min-w-0 gap-5">
          <StepHead steps={steps} current={current} focusKey={`${current}:${index}`}
            title={current === "travelers" && many ? `بيانات المسافر ${arabicNumber(index + 1)}` : undefined} sub={current === "travelers" && many ? `المسافر ${arabicNumber(index + 1)} من ${arabicNumber(travelers.length)}` : undefined}
            hint={current === "travelers" ? "اكتب البيانات كما تظهر في الجواز تمامًا." : current === "review" ? "راجع كل شيء، ثم أرسل. يمكنك تعديل أي جزء." : undefined} />
          {restored ? <p className="flex flex-wrap items-center gap-2 rounded-2xl border border-border p-3 text-sm" role="status" data-testid="application-draft">استعدنا ما كتبته سابقًا. الملفات تُختار من جديد، ورقم الجواز وتاريخ الميلاد يُحفظان حتى إغلاق المتصفح فقط.<button type="button" className="min-h-12 font-bold text-primary underline dark:text-secondary" onClick={startOver}>ابدأ من جديد</button></p> : null}
          {at === 0 && index === 0 ? <SignInHint /> : null}
          <div key={`${current}:${index}`} className="nx-step-in grid min-w-0 gap-5">
            {current === "choice" ? (
              <>
                {form.notices.length ? <ul className="grid gap-1 rounded-2xl bg-primary/5 p-4 text-sm text-muted-foreground">{form.notices.map((n) => <li key={n}>{n}</li>)}</ul> : null}
                <div className="grid gap-5 sm:grid-cols-2">
                  {caseFields.map((f) => <FieldInput key={f.key} id={`case-${f.key}`} field={f} value={caseValues[f.key] ?? ""} onChange={(value) => setCaseValues((v) => withValue(form.fields, v, f.key, value))} />)}
                  {swapTo ? <Button type="button" variant="outline" className="w-fit rounded-xl" onClick={() => setCaseValues((v) => withValue(form.fields, v, "direction", swapTo.value))}><ArrowRightLeft className="size-5" />عكس الاتجاه</Button> : null}
                </div>
                {form.maxTravelers > 1 ? <Counter label="عدد المسافرين" value={travelers.length} max={form.maxTravelers} onChange={setCount} /> : null}
                <StepTip>{form.maxTravelers > 1 ? "جهّز جواز سفر لكل مسافر." : "جهّز جواز السفر."}</StepTip>
              </>
            ) : null}
            {current === "travelers" ? (
              <div role="group" aria-label={`المسافر ${index + 1}`} className="grid gap-5 sm:grid-cols-2" data-testid="application-traveler" data-traveler={index}>
            <SavedTravelerPicker key={index} onPick={({ fullName, passportNo, birthDate, nationality }) => setTraveler(index, { fullName, passportNo: passportNo || traveler.passportNo, birthDate: birthDate || traveler.birthDate, nationality: nationality || traveler.nationality })} />
            {form.basics.passportNo || !form.basics.arabicFourNames ? <PassportReader itemId={itemId} index={index} onRead={(file, read) => applyPassport(index, file, read)} /> : null}
            <label className="text-base font-bold sm:col-span-2">{form.basics.arabicFourNames ? "الاسم الرباعي بالعربية *" : "الاسم كما في الجواز *"}<input value={traveler.fullName} onChange={(e) => setTraveler(index, { fullName: e.target.value })} className={input} /></label>
            {form.basics.passportNo ? <label className="text-base font-bold">رقم الجواز *<input dir="ltr" value={traveler.passportNo} onChange={(e) => setTraveler(index, { passportNo: e.target.value.toUpperCase() })} className={input} /></label> : null}
            {form.basics.birthDate ? <label className="text-base font-bold">تاريخ الميلاد *<input type="date" max={todayText()} value={traveler.birthDate} onChange={(e) => setTraveler(index, { birthDate: e.target.value })} className={input} /></label> : null}
            {form.basics.nationality ? <label className="text-base font-bold">الجنسية *<input value={traveler.nationality} onChange={(e) => setTraveler(index, { nationality: e.target.value })} className={input} /></label> : null}
            {index > 0 && hasShared ? <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-4 accent-primary" checked={traveler.own} onChange={(e) => setTraveler(index, { own: e.target.checked })} />رحلته تختلف عن المسافر الأول</label> : null}
            {visible.map((f) => <FieldInput key={f.key} id={`t${index}-${f.key}`} field={f} value={traveler.values[f.key] ?? ""} onChange={(value) => setTraveler(index, { values: withValue(travelerFields, traveler.values, f.key, value) })} />)}
            {slots.filter((s) => s.travelerIndex === index).map(slotRow)}
                {many ? <Button type="button" variant="ghost" size="sm" className="w-fit text-destructive" onClick={() => { removeTraveler(index); setPerson(Math.max(0, index - 1)); }}><Trash2 className="size-4" />حذف المسافر {index + 1}</Button> : null}
                {index === travelers.length - 1 && travelers.length < form.maxTravelers ? <Button type="button" variant="outline" className="w-fit rounded-xl" onClick={() => setTravelers((list) => [...list, emptyTraveler()])}><Plus className="size-4" />إضافة مسافر</Button> : null}
              </div>
            ) : null}
            {current === "documents" ? <div className="grid gap-3">{caseSlots.map(slotRow)}</div> : null}
            {current === "contact" ? <div className="grid gap-5 sm:grid-cols-2">
        <label className="text-base font-bold">اسمك *<input autoComplete="name" value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} className={input} /></label>
        <label className="text-base font-bold">رقم الهاتف (واتساب) *<input type="tel" dir="ltr" autoComplete="tel" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} className={input} /></label>
        <label className="text-base font-bold sm:col-span-2">البريد الإلكتروني <span className="font-normal text-muted-foreground">(اختياري)</span><input type="email" dir="ltr" autoComplete="email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} className={input} /></label>
            </div> : null}
            {current === "review" ? (
              <>
                {steps.some((s) => s.key === "choice") && caseFields.length ? block("choice", "الاختيار", caseFields.map((f) => [f.label, shownValue(f, caseValues[f.key] ?? "")])) : null}
                {block("travelers", `المسافرون (${arabicNumber(travelers.length)})`, travelers.flatMap((t, n) => [[`المسافر ${arabicNumber(n + 1)}`, [t.fullName, t.passportNo].filter(Boolean).join(" · ") || "—"] as [string, string], ...slots.filter((s) => s.travelerIndex === n && (s.required || files[slotKey(s)])).map((s) => [requirementOf.get(s.requirementId)?.name ?? "مستند", files[slotKey(s)]?.name ?? "لم يُرفق"] as [string, string])]))}
                {caseSlots.length ? block("documents", STEP_TITLES.documents, caseSlots.map((s) => [requirementOf.get(s.requirementId)?.name ?? "مستند", files[slotKey(s)]?.name ?? "لم يُرفق"])) : null}
                {block("contact", "التواصل", [["الاسم", contact.name || "—"], ["الهاتف", contact.phone || "—"]])}
                <div className="grid gap-3 rounded-2xl border-2 border-accent p-5" data-testid="application-summary">
        {check?.warnings.map((warning) => <p key={warning} className="flex items-start gap-2 rounded-xl bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200" role="status"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{warning}</p>)}
        {check?.summary?.length ? <dl className="grid gap-1 text-sm">{check.summary.map((row) => <div key={row.label + row.value} className="flex flex-wrap justify-between gap-2"><dt className="text-muted-foreground">{row.label}</dt><dd className="font-bold">{row.value}</dd></div>)}</dl> : null}
        {check?.target?.completesAt ? <p className="text-sm text-muted-foreground">الموعد المستهدف للإنجاز إذا أُكد السداد اليوم: <bdi dir="ltr">{check.target.completesAt.slice(0, 10)}</bdi> (غير مضمون).</p> : null}
        {price ? (
          <>
            <ul className="grid gap-1 text-sm">{price.lines.map((line) => <li key={line.label} className="flex justify-between gap-3"><span>{line.label} × {line.quantity}</span><bdi dir="ltr">{amount(line.total, price.currency)}</bdi></li>)}</ul>
            <p className="flex justify-between gap-3 border-t border-border pt-3 text-lg font-extrabold text-navy"><span>الإجمالي</span><bdi dir="ltr" data-testid="application-total">{amount(price.total, price.currency)}</bdi></p>
            {price.amountSdg ? <p className="text-xs text-muted-foreground">يعادل <bdi dir="ltr">{amount(price.amountSdg, "SDG")}</bdi> بسعر الصرف الحالي.</p> : null}
            <label className="flex min-h-12 items-center gap-3 font-semibold"><input type="checkbox" className="size-6 shrink-0 accent-primary" checked={confirmed === priceKey} onChange={(e) => setConfirmed(e.target.checked ? priceKey : "")} />أؤكد الإجمالي وعملته</label>
          </>
        ) : (
          <p className="text-sm font-semibold" data-testid="application-quote">{check?.priceUnavailable ? "تعذّر تحديث السعر الآن؛ الإرسال متوقف مؤقتًا." : "السعر بعد المراجعة: ترسل لك الوكالة السعر، ولا دفع قبل موافقتك."}{check?.extras.map((extra) => <span key={extra.key} className="mt-1 block font-normal">{extra.label}: <bdi dir="ltr">{amount(extra.amount, extra.currency)}</bdi></span>)}</p>
        )}
                </div>
              </>
            ) : null}
          </div>
          <StepActions type="submit" onLater={saveNow} busy={busy || moving} problems={problems} onBack={at > 0 || (current === "travelers" && index > 0) ? back : undefined}
            nextLabel={current === "review" ? (price ? "تأكيد الطلب والانتقال للدفع" : "إرسال الطلب") : <>التالي<span className="hidden font-semibold sm:inline">: {nextTitle}</span></>} note="يُحفظ ما تكتبه في هذا المتصفح. الملفات لا تُحفظ." />
        </div>
      </div>
    </form>
  );
}

/** Two large buttons around the number. */
export function Counter({ label, value, min = 1, max, onChange, hint }: { label: string; value: number; min?: number; max: number; onChange: (value: number) => void; hint?: string }) {
  const button = "grid min-h-19 flex-1 place-items-center bg-section text-3xl font-bold text-primary transition hover:bg-primary/10 disabled:text-muted-foreground dark:text-secondary";
  return (
    <div role="group" aria-label={label} className="grid gap-2">
      <span className="text-base font-bold">{label}</span>
      <div className="flex max-w-sm items-stretch overflow-hidden rounded-2xl border-[1.5px] border-[#9aa0b4] dark:border-border">
        <button type="button" className={button} aria-label="أكثر" disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
        <output aria-live="polite" className="grid flex-[1.9] place-items-center border-x-[1.5px] border-[#d3d7e2] text-4xl font-extrabold text-navy dark:border-border" data-testid="count-value">{arabicNumber(value)}</output>
        <button type="button" className={button} aria-label="أقل" disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
      </div>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
