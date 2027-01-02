"use client";

import * as React from "react";
import Link from "next/link";
import {
  CheckCircle2,
  File,
  FileCheck2,
  Loader2,
  Mail,
  Phone,
  UploadCloud,
  UserRound,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  RequestPaymentStep,
  clearPendingPayment,
  readPendingPayment,
  savePendingPayment,
  type PaymentAccess,
  type PaymentSummary,
} from "@/components/sections/request-payment-step";
import { SavedTravelerPicker } from "@/components/sections/saved-travelers";
import { StepPhoto } from "@/components/site-photo";
import { SignInHint } from "@/components/sections/account-entry";
import { StepActions, StepHead, StepRail } from "@/components/ui/step-rail";
import { arabicNumber } from "@/lib/step-rail";
import { clearTypedDraft, draftStorageKey, readTypedDraft, saveTypedDraft } from "@/lib/typed-draft";
import { API_URL } from "@/lib/api-url";
import { customerAuthHeaders } from "@/lib/customer-api";
import { customerErrorMessage } from "@/lib/network-error";

export type EgyptClearanceRequirement = {
  id: string;
  name: string;
  description: string | null;
  required: boolean;
  attachmentType: string | null;
  maxFiles: number;
  allowedMimeTypes: string[];
  maxSizeBytes: number | null;
  ocrEnabled: boolean;
  type: "TEXT" | "NUMBER" | "DATE" | "SELECT" | "YES_NO" | "DOCUMENT";
  scope: "CUSTOMER" | "TRAVELER" | "CASE";
  options: { value: string; label: string }[] | null;
};

type EntryMode = "AIR" | "BORDER" | "";

// The agency's fixed price of the chosen variant (catalog item): the customer
// confirms the total once before sending; the server recomputes it.
export type EgyptFixedPrice = {
  unitPrice: number;
  currency: string;
  priceUnit: "PER_REQUEST" | "PER_TRAVELER";
  paymentAfterDocumentReview: boolean;
  priceSdg?: number | null;
};

type Props = {
  visaTypeId: string;
  serviceId: string | null;
  requirements: EgyptClearanceRequirement[];
  // The variant (موافقة حربي — air / border crossing) fixes the entry method.
  fixedEntryMode: "AIR" | "BORDER";
  fixedPrice: EgyptFixedPrice;
};
type ExtraTraveler = { fullName: string; passportNo: string; birthDate: string; documentId: string | null; fileName: string; uploading: boolean; error: string };
const MAX_TRAVELERS = 20;
type LocalSnapshot = {
  name: string;
  phone: string;
  email: string;
  passportNo: string;
  birthDate: string;
  entryMode: EntryMode;
};

const DRAFT_KEY = "egypt-clearance";
const STEPS = [
  { key: "choice", title: "ماذا تحتاج؟" },
  { key: "travelers", title: "بيانات المسافرين" },
  { key: "route", title: "كيف تدخل مصر؟" },
  { key: "contact", title: "كيف نتواصل معك؟" },
  { key: "review", title: "المراجعة والإرسال" },
];
const FALLBACK_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";
const inputClass =
  "h-13 w-full rounded-xl border-[1.5px] border-[#b9c7d6] bg-background px-4 text-base outline-none transition focus:border-primary focus:ring-3 focus:ring-primary/20 dark:border-border";

function formatBytes(bytes: number | null) {
  if (!bytes) return null;
  return bytes >= 1024 * 1024
    ? `${Math.round(bytes / (1024 * 1024))} MB`
    : `${Math.round(bytes / 1024)} KB`;
}

export function EgyptClearanceIntake({ visaTypeId, serviceId, requirements, fixedEntryMode, fixedPrice }: Props) {
  // A draft belongs to one variant (its visa type and requirements).
  const tokenKey = `${draftStorageKey(DRAFT_KEY)}:token:${visaTypeId}`;
  const passportRequirement = React.useMemo(
    () =>
      requirements.find((item) => item.attachmentType === "passport_copy") ??
      requirements.find((item) => item.type === "DOCUMENT" && /جواز|passport/i.test(item.name)),
    [requirements]
  );
  const entryRequirement = React.useMemo(
    () =>
      requirements.find((item) => item.attachmentType === "egypt_entry_mode") ??
      requirements.find((item) => item.type === "SELECT" && /الدخول|entry/i.test(item.name)),
    [requirements]
  );

  const [name, setName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [step, setStep] = React.useState("choice");
  const [visited, setVisited] = React.useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = React.useState("");
  const [passportNo, setPassportNo] = React.useState("");
  const [birthDate, setBirthDate] = React.useState("");
  const [entryMode, setEntryMode] = React.useState<EntryMode>(fixedEntryMode);
  // Route of the trip, editable (backend egypt-clearance-variants.js
  // resolveEgyptRoute): by air from Port Sudan to Cairo airport by default,
  // over land the entry point.
  const [departureCity, setDepartureCity] = React.useState("بورتسودان");
  const [arrivalAirport, setArrivalAirport] = React.useState("القاهرة");
  const [entryPort, setEntryPort] = React.useState("");
  // The approval alone (no date needed) or with a ticket: then the trip is
  // asked for now and never again (backend egypt-ticket-option.js).
  const [withTicket, setWithTicket] = React.useState(false);
  const [travelDate, setTravelDate] = React.useState("");
  const [busCity, setBusCity] = React.useState("");
  const [terms, setTerms] = React.useState<{ validityMonths: number; promotion?: string; circularLeadHours: number; paymentNotice: string } | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/egypt-terms/public`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => { if (!cancelled && payload?.data) setTerms(payload.data); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  const ticketName = fixedEntryMode === "AIR" ? "تذكرة طيران" : "تذكرة باص";
  // Travelers after the first, each with their own passport: one request and
  // one group approval for all of them.
  const [extras, setExtras] = React.useState<ExtraTraveler[]>([]);
  // The price per traveler or request; a changed price from the server
  // replaces the whole total until the travelers change.
  const [serverTotal, setServerTotal] = React.useState<{ amount: number; currency: string } | null>(null);
  const units = fixedPrice.priceUnit === "PER_TRAVELER" ? extras.length + 1 : 1;
  const total = serverTotal ?? { amount: Math.round(fixedPrice.unitPrice * units * 100) / 100, currency: fixedPrice.currency };
  const [totalConfirmed, setTotalConfirmed] = React.useState(false);
  const [passportDocumentId, setPassportDocumentId] = React.useState<string | null>(null);
  const [passportFileName, setPassportFileName] = React.useState("");
  const [passportFileSize, setPassportFileSize] = React.useState<number | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState("");
  const [passportError, setPassportError] = React.useState("");
  const [passportOcrResult, setPassportOcrResult] = React.useState<Record<string, unknown> | null>(null);
  const [resultId, setResultId] = React.useState<string | null>(null);
  const [paymentAccess, setPaymentAccess] = React.useState<PaymentAccess | null>(null);
  const [payment, setPayment] = React.useState<{ summary: PaymentSummary | null; outcome: "RECEIPT_SENT" | "LATER" } | null>(null);
  const [resumedPayment, setResumedPayment] = React.useState(false);
  const pendingSurface = `egypt-clearance:${visaTypeId}`;

  // A refresh during the payment step comes back to it (the request exists;
  // nothing is sent again).
  React.useEffect(() => {
    const pending = readPendingPayment(pendingSurface);
    if (!pending) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring browser-tab state once on mount.
    setResultId(pending.requestId);
    setPaymentAccess(pending.access);
    setResumedPayment(true);
  }, [pendingSurface]);
  const draftTokenRef = React.useRef<string | null>(null);
  const draftPromiseRef = React.useRef<Promise<string> | null>(null);
  const hydratedRef = React.useRef(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  function changeTravelers(next: ExtraTraveler[]) {
    setExtras(next);
    setServerTotal(null);
    setTotalConfirmed(false);
  }
  const extrasText = JSON.stringify(extras.map(({ fullName, passportNo: number, birthDate: born }) => [fullName, number, born]));

  const snapshot = React.useMemo<LocalSnapshot>(
    () => ({ name, phone, email, passportNo, birthDate, entryMode }),
    [name, phone, email, passportNo, birthDate, entryMode]
  );
  // The entry method comes with the chosen variant: it alone creates no server draft.
  const hasProgress = Boolean(name || phone || email || passportNo || birthDate || passportDocumentId);

  async function ensureDraft(): Promise<string> {
    if (draftTokenRef.current) return draftTokenRef.current;
    if (draftPromiseRef.current) return draftPromiseRef.current;

    draftPromiseRef.current = (async () => {
      const response = await fetch(`${API_URL}/intake-drafts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serviceKind: "visa", serviceId: serviceId || undefined, visaTypeId }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.data?.token) throw new Error("تعذّر بدء الطلب، حاول مرة أخرى");
      const token = payload.data.token as string;
      draftTokenRef.current = token;
      try {
        window.localStorage.setItem(tokenKey, token);
      } catch {
        // Server draft remains usable in this tab.
      }
      return token;
    })();

    try {
      return await draftPromiseRef.current;
    } finally {
      draftPromiseRef.current = null;
    }
  }

  async function saveDraft(token?: string) {
    const resolvedToken = token || (await ensureDraft());
    setSaving(true);
    try {
      const response = await fetch(`${API_URL}/intake-drafts/${resolvedToken}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceKind: "visa",
          serviceId: serviceId || undefined,
          visaTypeId,
          step: 0,
          name,
          phone,
          email,
          travelerCount: extras.length + 1,
          answers: entryRequirement && entryMode ? { [entryRequirement.id]: entryMode } : {},
          travelers: [{ fullName: name, passportNo, birthDate, isPrimary: true }, ...extras.map((extra) => ({ fullName: extra.fullName, passportNo: extra.passportNo, birthDate: extra.birthDate, isPrimary: false }))],
        }),
      });
      if (!response.ok) throw new Error("تعذّر حفظ تقدم الطلب");
    } finally {
      setSaving(false);
    }
  }

  React.useEffect(() => {
    if (typeof window === "undefined" || hydratedRef.current) return;
    hydratedRef.current = true;

    let cancelled = false;
    let token: string | null = null;
    try {
      const local = readTypedDraft<Partial<LocalSnapshot>>(DRAFT_KEY);
      if (local) {
        queueMicrotask(() => {
          if (cancelled) return;
          setName(local.name ?? "");
          setPhone(local.phone ?? "");
          setEmail(local.email ?? "");
          setPassportNo(local.passportNo ?? "");
          setBirthDate(local.birthDate ?? "");
          setEntryMode(fixedEntryMode);
        });
      }
      token = window.localStorage.getItem(tokenKey);
      if (token) draftTokenRef.current = token;
    } catch {
      // Local persistence is optional.
    }

    if (!token) return () => { cancelled = true; };
    void (async () => {
      try {
        const response = await fetch(`${API_URL}/intake-drafts/${token}`);
        if (!response.ok) return;
        const payload = await response.json();
        const draft = payload?.data;
        if (!draft || cancelled) return;

        const traveler = Array.isArray(draft.travelers) ? draft.travelers[0] : null;
        if (traveler) {
          setName((value) => value || traveler.fullName || "");
          setPassportNo((value) => value || traveler.passportNo || "");
          setBirthDate((value) => value || traveler.birthDate || "");
        }
        setPhone((value) => value || draft.phone || "");
        setEmail((value) => value || draft.email || "");
        const refs = (draft.documentTravelerRefs || {}) as Record<string, string>;
        const passportOf = (index: number) => Array.isArray(draft.documents)
          ? draft.documents.find(
              (doc: { id: string; requirementId?: string | null }) => doc.requirementId === passportRequirement?.id && Number(refs[doc.id] ?? 0) === index
            )
          : null;
        if (Array.isArray(draft.travelers) && draft.travelers.length > 1) {
          setExtras(draft.travelers.slice(1).map((row: Partial<ExtraTraveler>, index: number) => {
            const doc = passportOf(index + 1);
            return { fullName: row.fullName || "", passportNo: row.passportNo || "", birthDate: row.birthDate || "", documentId: doc?.id ?? null, fileName: doc?.fileName ?? "", uploading: false, error: "" };
          }));
        }
        const passportDoc = passportOf(0);
        if (passportDoc) {
          setPassportDocumentId(passportDoc.id);
          setPassportFileName(passportDoc.fileName || "تم رفع الجواز");
          if (passportDoc.fileSize) setPassportFileSize(passportDoc.fileSize);
          if (passportDoc.ocrResult) setPassportOcrResult(passportDoc.ocrResult);
        }
      } catch {
        // A resume failure must not block a fresh request.
      }
    })();
    return () => { cancelled = true; };
    // Runs once per mount (one variant).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passportRequirement]);

  React.useEffect(() => {
    if (!hydratedRef.current || resultId) return;
    if (name || phone || email || passportNo || birthDate) saveTypedDraft(DRAFT_KEY, snapshot, { name: "الموافقة الأمنية لمصر", href: window.location.pathname + window.location.search });
    if (!hasProgress) return;
    const timer = window.setTimeout(() => void saveDraft().catch(() => undefined), 900);
    return () => window.clearTimeout(timer);
    // Persist exactly when the form snapshot changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, extrasText, hasProgress, resultId]);

  async function uploadPassport(file: File) {
    setPassportError("");
    setError("");
    if (!passportRequirement) {
      setPassportError("إعداد مستند الجواز غير مكتمل في الخدمة. يرجى التواصل مع فريق نسائم الحرمين.");
      return;
    }
    if (passportRequirement.allowedMimeTypes.length && !passportRequirement.allowedMimeTypes.includes(file.type)) {
      setPassportError("نوع الملف غير مدعوم. ارفع صورة JPG/PNG أو ملف PDF.");
      return;
    }
    if (passportRequirement.maxSizeBytes && file.size > passportRequirement.maxSizeBytes) {
      setPassportError(`حجم الملف أكبر من الحد المسموح (${formatBytes(passportRequirement.maxSizeBytes)}).`);
      return;
    }

    setUploading(true);
    try {
      const token = await ensureDraft();
      await saveDraft(token);

      if (passportDocumentId) {
        const removeResponse = await fetch(
          `${API_URL}/intake-drafts/${token}/documents/${passportDocumentId}`,
          { method: "DELETE" }
        );
        if (!removeResponse.ok) throw new Error("تعذّر استبدال صورة الجواز الحالية");
      }

      const body = new FormData();
      body.append("label", "صورة جواز السفر");
      body.append("requirementId", passportRequirement.id);
      body.append("travelerIndex", "0");
      body.append("file", file);

      const response = await fetch(`${API_URL}/intake-drafts/${token}/documents`, { method: "POST", body });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        // Provide detailed error message for debugging
        let errorMessage = "تعذّر رفع صورة الجواز";
        if (payload?.message) errorMessage = payload.message;
        if (payload?.details?.receivedMimeType && payload?.details?.allowedMimeTypes) {
          errorMessage = `نوع الملف ${payload.details.receivedMimeType} غير مدعوم. الأنواع المسموحة: ${payload.details.allowedMimeTypes.join(", ")}`;
        }
        throw new Error(errorMessage);
      }

      // storeDraftDocument returns the document itself under data.
      const document = payload?.data;
      if (!document?.id) throw new Error("تم رفع الملف لكن تعذّر حفظ مرجع الجواز");
      setPassportDocumentId(document.id);
      setPassportFileName(document.fileName || file.name);
      if (document.fileSize) setPassportFileSize(document.fileSize);

      const ocr = document.ocrResult;
      if (ocr) {
        setPassportOcrResult(ocr);
        const extractedName = [ocr.givenNames, ocr.surname].filter(Boolean).join(" ").trim();
        if (extractedName && !name) setName(extractedName);
        if (ocr.documentNumber && !passportNo) setPassportNo(ocr.documentNumber);
        if (ocr.dateOfBirth && !birthDate) setBirthDate(ocr.dateOfBirth);
      }
    } catch (uploadError) {
      setPassportError(customerErrorMessage(uploadError, "تعذّر رفع صورة الجواز"));
    } finally {
      setUploading(false);
    }
  }

  async function uploadExtraPassport(index: number, file: File) {
    const patch = (value: Partial<ExtraTraveler>) => setExtras((list) => list.map((row, i) => (i === index ? { ...row, ...value } : row)));
    if (!passportRequirement) return patch({ error: "إعداد مستند الجواز غير مكتمل في الخدمة." });
    patch({ uploading: true, error: "" });
    try {
      const token = await ensureDraft();
      await saveDraft(token);
      const previous = extras[index]?.documentId;
      if (previous) await fetch(`${API_URL}/intake-drafts/${token}/documents/${previous}`, { method: "DELETE" });
      const body = new FormData();
      body.append("label", `صورة جواز السفر — المسافر ${index + 2}`);
      body.append("requirementId", passportRequirement.id);
      body.append("travelerIndex", String(index + 1));
      body.append("file", file);
      const response = await fetch(`${API_URL}/intake-drafts/${token}/documents`, { method: "POST", body });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.data?.id) throw new Error(payload?.message || "تعذّر رفع صورة الجواز");
      patch({ documentId: payload.data.id, fileName: payload.data.fileName || file.name });
    } catch (uploadError) {
      patch({ documentId: null, fileName: "", error: customerErrorMessage(uploadError, "تعذّر رفع صورة الجواز") });
    } finally {
      patch({ uploading: false });
    }
  }

  // Only the last one is removed, so every passport keeps its traveler.
  async function removeLastTraveler() {
    const last = extras[extras.length - 1];
    changeTravelers(extras.slice(0, -1));
    if (last?.documentId && draftTokenRef.current) await fetch(`${API_URL}/intake-drafts/${draftTokenRef.current}/documents/${last.documentId}`, { method: "DELETE" }).catch(() => undefined);
  }

  // The first thing a step still needs, or null.
  function problemIn(key: string): string | null {
    if (key === "travelers") {
      if (name.trim().length < 2) return "الاسم الكامل مطلوب";
      if (!passportNo.trim()) return "رقم الجواز مطلوب";
      if (!birthDate) return "تاريخ الميلاد مطلوب";
      const birth = new Date(`${birthDate}T00:00:00Z`);
      if (!Number.isFinite(birth.getTime()) || birth.toISOString().slice(0, 10) !== birthDate || birthDate > new Date().toISOString().slice(0, 10)) return "أدخل تاريخ ميلاد صحيحًا كما في الجواز";
      if (!passportDocumentId) return "صورة جواز السفر مطلوبة";
      for (const [index, extra] of extras.entries()) {
        if (extra.fullName.trim().length < 2 || !extra.passportNo.trim() || !extra.birthDate) return `أكمل بيانات المسافر ${index + 2}`;
        if (!extra.documentId) return `ارفع صورة جواز المسافر ${index + 2}`;
      }
    }
    if (key === "route") {
      if (!entryMode) return "اختر طريقة الدخول إلى مصر";
      if (fixedEntryMode === "AIR" && (!departureCity.trim() || !arrivalAirport.trim())) return "أدخل جهة القدوم ومطار الوصول";
      if (fixedEntryMode === "BORDER" && !entryPort.trim()) return "أدخل منفذ الدخول";
      if (withTicket && fixedEntryMode === "BORDER" && !busCity.trim()) return "أدخل مدينة المغادرة";
      if (withTicket && !travelDate) return "حدّد تاريخ السفر للموافقة مع التذكرة";
    }
    if (key === "contact" && phone.trim().length < 6) return "رقم الهاتف مطلوب";
    if (key === "review" && !totalConfirmed) return "أكّد الإجمالي النهائي وعملته قبل الإرسال";
    return null;
  }
  const validationError = () => STEPS.reduce<string | null>((found, item) => found ?? problemIn(item.key), null);
  const at = STEPS.findIndex((item) => item.key === step);
  function goTo(key: string) {
    setProblem("");
    setError("");
    setStep(key);
  }
  function next() {
    const found = problemIn(step);
    setProblem(found ?? "");
    if (found) return;
    setVisited((done) => new Set([...done, step]));
    goTo(STEPS[at + 1].key);
  }

  const pendingStep = validationError();

  async function submit() {
    const invalid = validationError();
    if (invalid) return setError(invalid);

    setSubmitting(true);
    setError("");
    try {
      const token = await ensureDraft();
      await saveDraft(token);
      const response = await fetch(`${API_URL}/intake-drafts/${token}/submit`, {
        method: "POST",
        // A signed-in customer's request is filed under their account.
        credentials: "include",
        headers: customerAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          message: "طلب الموافقة الأمنية لمصر — مرحلة الموافقة الأساسية",
          acceptedTotal: total.amount.toFixed(2),
          acceptedCurrency: total.currency,
          ...(fixedEntryMode === "AIR"
            ? { departureCity: departureCity.trim(), arrivalAirport: arrivalAirport.trim() }
            : { entryPort: entryPort.trim(), ...(withTicket ? { departureCity: busCity.trim() } : {}) }),
          egyptTicketOption: withTicket ? "WITH_TICKET" : "APPROVAL_ONLY",
          ...(withTicket ? { egyptTravelDate: travelDate } : {}),
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        // The agency changed the price since it was shown: show the new total
        // and ask for a fresh confirmation (nothing was created).
        if (response.status === 409 && payload?.code === "PRICE_CHANGED" && payload.details) {
          setServerTotal({ amount: Number(payload.details.total), currency: String(payload.details.currency) });
          setTotalConfirmed(false);
        }
        throw new Error(payload?.message || "تعذّر إرسال الطلب");
      }
      const id = payload?.data?.id as string | undefined;
      if (!id) throw new Error("تم الإرسال لكن تعذّر قراءة رقم الطلب");
      const access: PaymentAccess | null = !fixedPrice.paymentAfterDocumentReview && payload?.data?.paymentAccess?.token ? payload.data.paymentAccess : null;
      if (access) savePendingPayment(pendingSurface, { requestId: id, access });
      setPaymentAccess(access);
      setResultId(id);
      try {
        clearTypedDraft(DRAFT_KEY);
        window.localStorage.removeItem(tokenKey);
      } catch {
        // Submission already succeeded.
      }
    } catch (submitError) {
      setError(customerErrorMessage(submitError, "تعذّر إرسال الطلب"));
    } finally {
      setSubmitting(false);
    }
  }

  if (resultId && paymentAccess && !payment) {
    return (
      <RequestPaymentStep
        requestId={resultId}
        access={paymentAccess}
        resumed={resumedPayment}
        onFinished={(summary, outcome) => {
          clearPendingPayment(pendingSurface);
          setPayment({ summary, outcome });
        }}
      />
    );
  }

  if (resultId) {
    return (
      <div className="mx-auto max-w-2xl rounded-3xl border border-success/30 bg-success/5 p-8 text-center shadow-sm sm:p-10">
        <CheckCircle2 className="mx-auto size-14 text-success" />
        <h2 className="mt-4 text-2xl font-extrabold text-foreground">تم استلام طلب الموافقة الأمنية</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          رقم طلبك <span className="font-mono font-bold text-foreground" dir="ltr">{resultId}</span>. يمكنك تحديد موعد السفر لاحقًا حتى لو كان بعد عدة أشهر، والتعميم سيكون مرحلة لاحقة في نفس الطلب.
        </p>
        {payment?.summary ? (
          <div className="mt-6 grid gap-2 rounded-2xl border border-border bg-card p-5 text-start text-sm">
            <div className="flex items-center justify-between gap-3"><span className="text-muted-foreground">حالة الطلب</span><span className="font-semibold text-foreground">{payment.summary.statusLabel}</span></div>
            <div className="flex items-center justify-between gap-3"><span className="text-muted-foreground">حالة الدفع</span><span className="font-semibold text-foreground" data-testid="payment-status">{payment.summary.paymentStatusLabel}</span></div>
          </div>
        ) : null}
        <div className="mt-6 rounded-2xl border border-border bg-card p-5 text-start text-sm">
          <p className="font-bold text-foreground">ماذا بعد؟</p>
          <p className="mt-2 text-muted-foreground" data-testid="egypt-next-step">
            اعتمدت السعر الثابت <span dir="ltr" className="font-bold text-foreground">{total.amount.toLocaleString("en-US")} {total.currency}</span>؛ لن يصلك عرض سعر آخر.{" "}
            {fixedPrice.paymentAfterDocumentReview
              ? "بعد اعتماد مستنداتك تُفتح خطوة الدفع في صفحة التتبع بهذا الإجمالي."
              : payment?.outcome === "RECEIPT_SENT"
                ? "وصل إشعار التحويل وهو بانتظار مراجعة موظف مختص؛ لا يُعتبر الطلب مدفوعًا قبل تأكيده."
                : "خطوة الدفع مفتوحة في صفحة التتبع: بيانات الحساب ورفع إيصال التحويل."}{" "}
            عندما تحدد رحلتك ستكمل بيانات الحجز والتعميم من نفس الطلب.
          </p>
        </div>
        <Button asChild variant="gold" size="lg" className="mt-6 w-full sm:w-auto">
          <Link href="/track">متابعة الطلب</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl rounded-3xl border border-border bg-card p-5 sm:p-8" data-flow-step={step} data-testid="egypt-form">
      {step === "choice" ? <StepPhoto name="place-egypt" /> : null}
      <div className="nx-flow">
        <StepRail steps={STEPS} current={step} done={visited} onGo={goTo} disabled={submitting} />
        <div className="grid min-w-0 gap-5">
          <StepHead steps={STEPS} current={step} focusKey={step}
            sub={step === "travelers" && extras.length ? `${arabicNumber(extras.length + 1)} مسافرين` : undefined}
            hint={{ choice: "يمكنك طلب الموافقة الآن وتحديد رحلتك لاحقًا.", travelers: "اكتب البيانات كما تظهر في الجواز تمامًا.", review: "راجع كل شيء، ثم أرسل." }[step]} />
            {step === "choice" ? <SignInHint /> : null}
            <div hidden={step !== "choice"} data-step="choice" className={step === "choice" ? "nx-step-in grid gap-5" : undefined}>
      <fieldset  data-testid="egypt-ticket-option">
        <legend className="text-base font-bold text-foreground">ماذا تحتاج؟</legend>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {([[false, "موافقة أمنية فقط", "بدون تاريخ سفر الآن"], [true, `موافقة أمنية + ${ticketName}`, "تسعّر الوكالة التذكرة وترسل لك السعر"]] as const).map(([value, title, hint]) => (
            <label key={title} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${withTicket === value ? "border-primary bg-primary/5" : "border-border"}`}>
              <input type="radio" name="egyptTicketOption" className="mt-1 size-4 accent-primary" checked={withTicket === value} onChange={() => setWithTicket(value)} />
              <span><span className="block font-bold text-foreground">{title}</span><span className="text-xs text-muted-foreground">{hint}</span></span>
            </label>
          ))}
        </div>
      </fieldset>

        {terms ? <p className="mt-2 text-sm font-semibold text-foreground" data-testid="egypt-terms-validity">صلاحية الموافقة {terms.validityMonths === 1 ? "شهر واحد" : `${terms.validityMonths} أشهر`} من تاريخ إصدارها{terms.promotion ? ` — ${terms.promotion}` : ""}.</p> : null}
      <div className="rounded-2xl border border-accent/30 bg-accent/5 p-4 text-sm">
        <p className="font-bold text-foreground">مهم بخصوص التعميم</p>
        <p className="mt-1 leading-relaxed text-muted-foreground">التعميم ليس شرطًا لتقديم الموافقة الآن. عندما تحدد موعد السفر سنطلب الحجز وتاريخ الدخول، ويجب تجهيز التعميم قبل الرحلة بمدة لا تقل عن {terms?.circularLeadHours ?? 72} ساعة.</p>
      </div>

            </div>
            <div hidden={step !== "travelers"} data-step="travelers" className={step === "travelers" ? "nx-step-in grid gap-5" : undefined}>
      <div className="grid gap-5 sm:grid-cols-2">
        <SavedTravelerPicker onPick={(saved) => { setName(saved.fullName); if (saved.passportNo) setPassportNo(saved.passportNo); if (saved.birthDate) setBirthDate(saved.birthDate); }} />
        <label className="flex flex-col gap-2">
          <span className="flex items-center gap-2 text-base font-bold text-foreground"><UserRound className="size-4" /> الاسم الكامل *</span>
          <input value={name} onChange={(event) => setName(event.target.value)} className={inputClass} placeholder="الاسم كما في الجواز" autoComplete="name" />
        </label>
        <label className="flex flex-col gap-2">
          <span className="text-base font-bold text-foreground">رقم الجواز *</span>
          <input value={passportNo} onChange={(event) => setPassportNo(event.target.value.toUpperCase())} className={inputClass} placeholder="رقم الجواز" dir="ltr" autoCapitalize="characters" />
        </label>
        <label className="flex flex-col gap-2">
          <span className="text-base font-bold text-foreground">تاريخ الميلاد *</span>
          <input value={birthDate} onChange={(event) => setBirthDate(event.target.value)} className={inputClass} type="date" max={new Date().toISOString().slice(0, 10)} />
        </label>
      </div>
      <div className="rounded-3xl border border-border bg-card p-4 sm:p-5">
        <div className="mb-5">
          <div className="inline-flex items-center gap-2 rounded-full bg-secondary/10 px-3 py-1 text-xs font-bold text-secondary dark:text-secondary">
            <FileCheck2 className="size-4" /> صورة جواز السفر
          </div>
          <h3 className="mt-3 text-lg font-extrabold text-foreground">ارفع صورة جواز السفر *</h3>
          <p className="mt-2 text-sm text-muted-foreground">اختر صورة واضحة لصفحة البيانات في جواز السفر{passportRequirement?.maxSizeBytes ? ` (حتى ${formatBytes(passportRequirement.maxSizeBytes)})` : ""}. نقبل JPG و PNG و WEBP و PDF.</p>
        </div>

        {passportDocumentId && !uploading ? (
          <div className="rounded-2xl border border-success/30 bg-success/5 p-5">
            <div className="flex items-start gap-4">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-success/10">
                <CheckCircle2 className="size-5 text-success" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-bold text-success">تم رفع الجواز بنجاح</p>
                <p className="mt-1 text-sm text-muted-foreground truncate">{passportFileName}</p>
                {passportFileSize ? (
                  <p className="text-xs text-muted-foreground">{formatBytes(passportFileSize)}</p>
                ) : null}
                {passportOcrResult ? (
                  <p className="mt-2 text-xs font-semibold text-success">تمت قراءة بيانات الجواز — يرجى مراجعتها</p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => {
                  setPassportDocumentId(null);
                  setPassportFileName("");
                  setPassportFileSize(null);
                  setPassportOcrResult(null);
                  setPassportError("");
                  if (fileInputRef.current) fileInputRef.current.value = "";
                }}
                className="shrink-0 text-xs font-semibold text-muted-foreground hover:text-foreground transition"
              >
                استبدال
              </button>
            </div>
          </div>
        ) : (
          <label className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition ${uploading ? "border-primary/50 bg-primary/5" : "border-border hover:border-primary/40 hover:bg-primary/[0.02]"}`}>
            <div className="flex size-12 items-center justify-center rounded-xl bg-primary/10">
              {uploading ? (
                <Loader2 className="size-6 animate-spin text-primary" />
              ) : (
                <UploadCloud className="size-6 text-primary" />
              )}
            </div>
            <span className="mt-4 text-base font-bold text-foreground">
              {uploading ? "جاري رفع الجواز…" : "اختر صورة الجواز"}
            </span>
            <span className="mt-2 text-xs text-muted-foreground">
              {uploading ? "الرجاء الانتظار" : "اضغط لاختيار الملف"}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              className="sr-only"
              accept={passportRequirement?.allowedMimeTypes?.join(",") || FALLBACK_ACCEPT}
              disabled={uploading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void uploadPassport(file);
              }}
            />
          </label>
        )}

        {passportError ? (
          <div className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm font-semibold text-destructive">
            {passportError}
          </div>
        ) : null}
      </div>

      <section className="rounded-3xl border border-border p-5" data-testid="egypt-extra-travelers">
        <h3 className="font-extrabold text-foreground">مسافرون آخرون في الطلب نفسه</h3>
        <p className="mt-1 text-xs text-muted-foreground">تصدر موافقة واحدة تشمل كل مسافري الطلب.</p>
        {extras.map((extra, index) => {
          const edit = (value: Partial<ExtraTraveler>) => setExtras(extras.map((row, i) => (i === index ? { ...row, ...value } : row)));
          return (
            <fieldset key={index} className="mt-4 grid gap-3 rounded-2xl border border-border p-4 sm:grid-cols-2" data-testid="egypt-extra-traveler">
              <legend className="px-2 text-base font-bold">المسافر {index + 2}</legend>
              <SavedTravelerPicker onPick={(saved) => edit({ fullName: saved.fullName, passportNo: saved.passportNo || extra.passportNo, birthDate: saved.birthDate || extra.birthDate })} />
              <label className="text-base font-bold">الاسم كما في الجواز *<input value={extra.fullName} onChange={(e) => edit({ fullName: e.target.value })} className={`${inputClass} mt-1`} /></label>
              <label className="text-base font-bold">رقم الجواز *<input value={extra.passportNo} dir="ltr" onChange={(e) => edit({ passportNo: e.target.value.toUpperCase() })} className={`${inputClass} mt-1`} /></label>
              <label className="text-base font-bold">تاريخ الميلاد *<input type="date" max={new Date().toISOString().slice(0, 10)} value={extra.birthDate} onChange={(e) => edit({ birthDate: e.target.value })} className={`${inputClass} mt-1`} /></label>
              <label className="text-base font-bold">صورة الجواز *<input type="file" accept={passportRequirement?.allowedMimeTypes?.join(",") || FALLBACK_ACCEPT} disabled={extra.uploading} onChange={(e) => { const file = e.target.files?.[0]; if (file) void uploadExtraPassport(index, file); }} className={`${inputClass} mt-1 py-2`} />
                <span className={`mt-1 block text-xs font-normal ${extra.error ? "text-destructive" : "text-muted-foreground"}`} role="status">{extra.uploading ? "جاري الرفع…" : extra.error || (extra.documentId ? `تم رفع ${extra.fileName}` : "")}</span>
              </label>
            </fieldset>
          );
        })}
        <div className="mt-4 flex flex-wrap gap-2">
          {extras.length + 1 < MAX_TRAVELERS ? <Button type="button" variant="outline" size="sm" onClick={() => changeTravelers([...extras, { fullName: "", passportNo: "", birthDate: "", documentId: null, fileName: "", uploading: false, error: "" }])}>إضافة مسافر</Button> : null}
          {extras.length ? <Button type="button" variant="ghost" size="sm" disabled={extras.some((row) => row.uploading)} onClick={() => void removeLastTraveler()}>حذف المسافر الأخير</Button> : null}
        </div>
      </section>

            </div>
            <div hidden={step !== "route"} data-step="route" className={step === "route" ? "nx-step-in grid gap-5" : undefined}>
      <div className="grid gap-5 sm:grid-cols-2">
        {fixedEntryMode === "AIR" ? (
          <>
            <label className="flex flex-col gap-2">
              <span className="text-base font-bold text-foreground">جهة القدوم *</span>
              <input value={departureCity} onChange={(event) => setDepartureCity(event.target.value)} className={inputClass} maxLength={80} data-testid="egypt-departure-city" />
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-base font-bold text-foreground">مطار الوصول *</span>
              <input value={arrivalAirport} onChange={(event) => setArrivalAirport(event.target.value)} className={inputClass} maxLength={80} data-testid="egypt-arrival-airport" />
            </label>
          </>
        ) : (
          <label className="flex flex-col gap-2 sm:col-span-2">
            <span className="text-base font-bold text-foreground">منفذ الدخول *</span>
            <input value={entryPort} onChange={(event) => setEntryPort(event.target.value)} className={inputClass} maxLength={80} placeholder="اسم المنفذ البري" data-testid="egypt-entry-port" />
          </label>
        )}
        {withTicket && fixedEntryMode === "BORDER" ? (
          <label className="flex flex-col gap-2">
            <span className="text-base font-bold text-foreground">مدينة المغادرة *</span>
            <input value={busCity} onChange={(event) => setBusCity(event.target.value)} className={inputClass} maxLength={80} data-testid="egypt-bus-city" />
          </label>
        ) : null}
        {withTicket ? (
          <label className="flex flex-col gap-2">
            <span className="text-base font-bold text-foreground">تاريخ السفر *</span>
            <input value={travelDate} onChange={(event) => setTravelDate(event.target.value)} className={inputClass} type="date" min={new Date().toISOString().slice(0, 10)} data-testid="egypt-travel-date" />
          </label>
        ) : null}
      </div>
            </div>
            <div hidden={step !== "contact"} data-step="contact" className={step === "contact" ? "nx-step-in grid gap-5" : undefined}>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="flex flex-col gap-2">
          <span className="flex items-center gap-2 text-base font-bold text-foreground"><Phone className="size-4" /> رقم الهاتف *</span>
          <input value={phone} onChange={(event) => setPhone(event.target.value)} className={`${inputClass} text-start`} placeholder="+249..." dir="ltr" type="tel" autoComplete="tel" />
        </label>
        <label className="flex flex-col gap-2 sm:col-span-2">
          <span className="flex items-center gap-2 text-base font-bold text-foreground"><Mail className="size-4" /> البريد الإلكتروني <span className="font-normal text-muted-foreground">(اختياري)</span></span>
          <input value={email} onChange={(event) => setEmail(event.target.value)} className={inputClass} placeholder="name@example.com" type="email" autoComplete="email" />
        </label>
      </div>
            </div>
            <div hidden={step !== "review"} data-step="review" className={step === "review" ? "nx-step-in grid gap-5" : undefined}>
      <div className="rounded-2xl border border-border p-4 text-sm" data-testid="egypt-review">
        <p className="font-bold text-foreground">راجع بياناتك قبل الإرسال</p>
        <dl className="mt-3 grid gap-2 ">
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">نوع الموافقة</dt><dd className="font-semibold text-foreground">{entryMode === "AIR" ? "جوي — مطار القاهرة" : entryMode === "BORDER" ? "بري — المعبر" : "—"}</dd></div>
          {fixedEntryMode === "AIR" ? (
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">خط السير</dt><dd className="font-semibold text-foreground" data-testid="egypt-review-route">{departureCity || "—"} ← {arrivalAirport || "—"}</dd></div>
          ) : (
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">منفذ الدخول</dt><dd className="font-semibold text-foreground" data-testid="egypt-review-route">{entryPort || "—"}</dd></div>
          )}
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">الاسم</dt><dd className="font-semibold text-foreground">{name || "—"}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">الهاتف</dt><dd className="font-semibold text-foreground" dir="ltr">{phone || "—"}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">رقم الجواز</dt><dd className="font-semibold text-foreground" dir="ltr">{passportNo || "—"}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">تاريخ الميلاد</dt><dd className="font-semibold text-foreground" dir="ltr">{birthDate || "—"}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">صورة الجواز</dt><dd className="font-semibold text-foreground">{passportDocumentId ? "مرفقة" : "لم تُرفق بعد"}</dd></div>
          {extras.map((extra, index) => <div key={index} className="flex justify-between gap-3"><dt className="text-muted-foreground">المسافر {index + 2}</dt><dd className="font-semibold text-foreground">{extra.fullName || "—"}</dd></div>)}
        </dl>
        <div className="mt-3 flex flex-wrap gap-2">{[["choice", "الاختيار"], ["travelers", "المسافرون"], ["route", "الرحلة"], ["contact", "التواصل"]].map(([key, title]) => <button key={key} type="button" className="min-h-12 rounded-xl border border-border px-4 font-bold text-primary dark:text-secondary" onClick={() => goTo(key)}>تعديل {title}</button>)}</div>
      </div>

      <div className="rounded-2xl border border-accent/40 bg-accent/5 p-4" data-testid="egypt-total">
        <div className="flex items-center justify-between gap-3">
          <span className="text-base font-bold text-foreground">الإجمالي النهائي</span>
          <span className="text-lg font-black text-foreground" dir="ltr" data-testid="egypt-total-amount">{total.amount.toLocaleString("en-US")} {total.currency}</span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          سعر ثابت من الوكالة، بلا عرض سعر لاحق.
          {fixedPrice.paymentAfterDocumentReview ? " يُفتح الدفع بعد اعتماد مستنداتك." : " بعد الإرسال تنتقل مباشرة إلى الدفع."}
        </p>
        {terms ? <p className="mt-1 text-xs text-muted-foreground" data-testid="egypt-payment-notice">{terms.paymentNotice}</p> : null}
        <label className="mt-3 flex items-start gap-2 text-sm font-semibold text-foreground">
          <input type="checkbox" className="mt-1 size-4 accent-primary" checked={totalConfirmed} onChange={(event) => setTotalConfirmed(event.target.checked)} data-testid="egypt-confirm-total" />
          <span>أؤكد الإجمالي النهائي وعملته</span>
        </label>
      </div>

            </div>
          {error ? <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm font-semibold text-destructive">{error}</div> : null}
          <StepActions onBack={at > 0 ? () => goTo(STEPS[at - 1].key) : undefined} problems={problem ? [problem] : []} busy={submitting}
            onNext={step === "review" ? () => void submit() : next}
            disabled={uploading || extras.some((row) => row.uploading) || (step === "review" && !totalConfirmed)}
            nextLabel={step === "review" ? "إرسال طلب الموافقة" : <>التالي<span className="hidden font-semibold sm:inline">: {STEPS[at + 1]?.title}</span></>}
            note={saving ? "جارٍ حفظ تقدمك تلقائيًا…" : hasProgress ? "يتم حفظ تقدمك تلقائيًا." : ""}>
            {/* What still stands between the customer and «إرسال» (same check the submit runs). */}
            {step === "review" && pendingStep && !submitting ? <p className="text-sm font-semibold" data-testid="egypt-submit-hint" aria-live="polite">قبل الإرسال: {pendingStep}</p> : null}
          </StepActions>
        </div>
      </div>
    </div>
  );
}
