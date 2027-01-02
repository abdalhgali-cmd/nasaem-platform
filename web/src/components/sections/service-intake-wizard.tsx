"use client";

import { draftAuth, draftUrl } from "@/lib/draft-api";
import { clearSubmissionKey, loadSubmissionKey, peekSubmissionKey, submissionFingerprint } from "@/lib/submission-key";
import { RESUMABLE_INTAKE, deleteDraftDocument, dropEntry, entriesFromDraft, guarantorSlotKey, patchEntry, upsertEntry, uploadDraftDocument, type DraftDocEntry, type DraftDocMap } from "@/lib/draft-documents";
import * as React from "react";

import Link from "next/link";
import {
  Check,
  CheckCircle2,
  ChevronRight,
  Loader2,
  Send,
  Copy,
  MessageCircle,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api-url";
import { resolveServiceHref } from "@/lib/service-routes";
import { siteConfig } from "@/lib/site-config";
import { isTravelPackage } from "@/lib/service-routes";
import { UMRAH_KIND_LABELS, isValidContactPhone, umrahOwnName, umrahPackageDetails } from "@/lib/umrah-package";
import { customerErrorMessage } from "@/lib/network-error";
import { customerAuthHeaders } from "@/lib/customer-api";
import { emptyGuarantor, guarantorProblem, guarantorsPayload, MAX_PILGRIMS_PER_GUARANTOR, pilgrimCounts, type GuarantorForm } from "@/lib/umrah-guarantors";
import { Counter } from "@/components/sections/application-form";
import { SavedTravelerPicker } from "@/components/sections/saved-travelers";
import { StepPhoto } from "@/components/site-photo";
import { SignInHint } from "@/components/sections/account-entry";
import { StepButtons, StepRail, StepTip } from "@/components/ui/step-rail";
import { stepCountText } from "@/lib/step-rail";
import { clearTypedDraft, draftStorageKey, readTypedDraft, saveTypedDraft } from "@/lib/typed-draft";
import { WizardSkeleton } from "@/components/sections/wizard-skeleton";
import { duplicatePassportIndexes, mrzSexToGender, passportValidityWarning } from "@/lib/passport-review";
import {
  RequestPaymentStep,
  clearPendingPayment,
  readPendingPayment,
  savePendingPayment,
  type PaymentAccess,
  type PaymentSummary,
} from "@/components/sections/request-payment-step";

// One key per form session, sent on every attempt: a repeated tap or a retry
// after a lost response returns the request already created (backend
// findExistingSubmission) instead of a duplicate.
function newSubmissionKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 12)}`;
}

export type IntakeServiceKind = "umrah" | "visa" | "package";

type PublicService = {
  id: string;
  code: string;
  name: string;
  category: string;
  description: string | null;
  basePrice: string;
  currency: string;
  fxRateToSdg: number | null;
  priceSdg: number | null;
  pricingMode?: "QUOTE" | "FIXED" | null;
  priceUnit?: "PER_REQUEST" | "PER_TRAVELER" | null;
  paymentAfterDocumentReview?: boolean | null;
  features?: string[] | null;
  active?: boolean;
};

type PublicVisaType = {
  id: string;
  code: string;
  name: string;
  country: string;
  description: string | null;
  basePrice: string;
  currency: string;
  fxRateToSdg: number | null;
  priceSdg: number | null;
  pricingMode?: "QUOTE" | "FIXED" | null;
  priceUnit?: "PER_REQUEST" | "PER_TRAVELER" | null;
  paymentAfterDocumentReview?: boolean | null;
  serviceId: string | null;
  category: string;
  active?: boolean;
  /** Applied for on its own page (server-described form), never here. */
  applicationForm?: boolean;
};

type Traveler = {
  fullName: string;
  passportNo: string;
  nationality: string;
  // Issue #103: filled from the passport MRZ when scanned, editable either way.
  birthDate?: string;
  gender?: "MALE" | "FEMALE";
  passportExpiry?: string;
  // Umrah: index into the request's guarantors (optional with one guarantor).
  guarantorIndex?: number;
  // A scan filled fields the customer has not confirmed yet; the step
  // cannot continue until they do (ocrConfirmed).
  ocrPending?: boolean;
  ocrConfirmed?: boolean;
};

// A checklist item from the Requirements Engine (Platform 3.0 Phase 5/8,
// GET /api/visa-types/:id/requirements/public and
// GET /api/services/:id/requirements/public) — admin-configured per visa
// type or service, replacing what used to be a static, hand-maintained
// document list here. type/scope/options/condition* are Smart Case
// Operations Release A (see backend/prisma/schema.prisma's VisaRequirement
// comment) — every requirement predating that release has type "DOCUMENT",
// so filtering on it below changes nothing for existing checklists.
type PublicRequirement = {
  id: string;
  name: string;
  nameEn: string | null;
  description: string | null;
  required: boolean;
  attachmentType: string | null;
  maxFiles: number;
  allowedMimeTypes: string[];
  maxSizeBytes: number | null;
  ocrEnabled: boolean;
  type: "TEXT" | "NUMBER" | "DATE" | "SELECT" | "YES_NO" | "DOCUMENT";
  scope: "CUSTOMER" | "TRAVELER" | "CASE" | "GUARANTOR";
  options: { value: string; label: string }[] | null;
  conditionRequirementId: string | null;
  conditionOperator: "EQUALS" | "NOT_EQUALS" | "GREATER_THAN" | "LESS_THAN" | null;
  conditionValue: string | null;
};

type DocumentSlot = {
  // Composite for a TRAVELER-scoped requirement (`${requirementId}::${travelerIndex}`,
  // where travelerIndex is the index into `filledTravelers`), or just the
  // requirement id for a CUSTOMER/CASE-scoped one — so each traveler gets
  // their own independent upload slot instead of one shared slot silently
  // collecting whichever traveler's file was attached last.
  key: string;
  requirement: PublicRequirement;
  travelerIndex: number | null;
  // Umrah: the guarantor a per-guarantor file (residence permit) belongs to.
  guarantorIndex?: number | null;
  files: File[];
  // Resumable mode only: the slot is identified by the traveler's position in
  // the whole list (stable when another traveler is named or removed) and its
  // documents live on the server draft.
  fullIndex?: number | null;
  entries?: DraftDocEntry[];
};

const TRAVELER_ORDINALS = [
  "الأول",
  "الثاني",
  "الثالث",
  "الرابع",
  "الخامس",
  "السادس",
  "السابع",
  "الثامن",
  "التاسع",
  "العاشر",
];

function travelerOrdinalLabel(index: number) {
  return TRAVELER_ORDINALS[index] ? `المسافر ${TRAVELER_ORDINALS[index]}` : `المسافر رقم ${index + 1}`;
}

// Mirrors backend/src/modules/requirements/requirements.service.js's
// requirementApplies() exactly — kept as a small standalone pure function
// here (not imported; the web app doesn't share a package with the
// backend) purely for live show/hide responsiveness as the customer
// answers. The server re-validates independently and is the actual
// authority — this is UX only.
function requirementApplies(requirement: PublicRequirement, answers: Record<string, string>): boolean {
  if (!requirement.conditionRequirementId || !requirement.conditionOperator) return true;

  const actual = answers[requirement.conditionRequirementId];
  const expected = requirement.conditionValue;

  if (requirement.conditionOperator === "EQUALS") return String(actual ?? "") === String(expected ?? "");
  if (requirement.conditionOperator === "NOT_EQUALS") return String(actual ?? "") !== String(expected ?? "");

  const actualNumber = Number(actual);
  const expectedNumber = Number(expected);
  if (Number.isNaN(actualNumber) || Number.isNaN(expectedNumber)) return false;
  if (requirement.conditionOperator === "GREATER_THAN") return actualNumber > expectedNumber;
  if (requirement.conditionOperator === "LESS_THAN") return actualNumber < expectedNumber;
  return true;
}

// Same MIME allowlist the backend's upload middleware enforces for every
// contact-request document (backend/src/middleware/upload.middleware.js) —
// used only as the fallback `accept` hint when a requirement doesn't
// configure its own allowedMimeTypes.
const DEFAULT_ATTACHMENT_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

// Matches createContactRequestSchema's `documents`/documentLabels/
// documentRequirementIds arrays (backend/src/modules/contact-requests/
// contact-requests.validators.js; upload.middleware.js's MAX_INTAKE_DOCUMENTS) — enforced here too so
// the wizard never lets a customer assemble a submission the API would
// reject outright.
const MAX_TOTAL_DOCUMENTS = 16;

// `attachmentType` is free text set per-requirement by staff (see the
// Requirements Engine) and is usually left empty, so passport-specific
// guidance is detected from the requirement's own admin-authored name/
// description instead of a fixed enum. This only ever nudges the customer
// on photo quality (lighting, all four corners visible, correct page) —
// never a legal claim like validity duration, which nobody here is
// qualified to invent.
const PASSPORT_KEYWORD_PATTERN = /جواز|passport/i;

function isPassportRequirement(requirement: PublicRequirement) {
  return (
    PASSPORT_KEYWORD_PATTERN.test(requirement.attachmentType || "") ||
    PASSPORT_KEYWORD_PATTERN.test(requirement.name) ||
    PASSPORT_KEYWORD_PATTERN.test(requirement.description || "")
  );
}

function formatFileSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} ميغابايت`;
  return `${Math.max(1, Math.round(bytes / 1024))} كيلوبايت`;
}

// Typed or read from the passport: then the optional fields are shown to be checked.
const hasPassportDetails = (t: Traveler) => Boolean(t.passportNo || t.nationality || t.birthDate || t.gender || t.passportExpiry || t.ocrPending);

const SERVICE_TITLES: Record<IntakeServiceKind, string> = {
  umrah: "العمرة",
  visa: "التأشيرة",
  package: "الباقة",
};

const inputClass =
  "h-13 rounded-xl border-[1.5px] border-[#b9c7d6] bg-background px-4 text-base outline-none transition focus:border-primary focus:ring-3 focus:ring-primary/20 dark:border-border";
const labelClass = "text-base font-semibold text-foreground";

function StepShell({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h2 className="text-2xl font-extrabold leading-snug text-primary sm:text-3xl dark:text-navy">{title}</h2>
      {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      <div className="mt-6">{children}</div>
    </div>
  );
}

// A review card's title with its «تعديل» link back to the step that holds it.
function ReviewHeading({ title, onEdit }: { title: string; onEdit: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="font-bold text-foreground">{title}</span>
      <button type="button" onClick={onEdit} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        تعديل<span className="sr-only"> {title}</span>
      </button>
    </div>
  );
}

function StepNav({
  onBack,
  onNext,
  backDisabled,
  nextDisabled,
  nextLabel = "التالي",
  loading = false,
}: {
  onBack?: () => void;
  onNext: () => void;
  backDisabled?: boolean;
  nextDisabled?: boolean;
  nextLabel?: string;
  loading?: boolean;
}) {
  return (
    <div className="nx-sticky-actions mt-8">
      <StepButtons onBack={backDisabled ? undefined : onBack} onNext={onNext} nextLabel={nextLabel} busy={loading} disabled={nextDisabled} />
    </div>
  );
}

export function ServiceIntakeWizard({
  service,
  initialServiceCode,
  serviceCatalog = "packages",
  visaCategory,
  visaServiceId,
  umrahFlow = false,
}: {
  service: IntakeServiceKind;
  /** Deep-link into a specific package/visa type by its Service/VisaType code (e.g. from a package card's CTA). */
  initialServiceCode?: string;
  /** Keep ordinary travel packages separate from the Umrah package journey. */
  serviceCatalog?: "packages" | "travel-packages" | "services";
  /** Narrow a service with several linked visa types to its own options. */
  visaServiceId?: string;
  /**
   * Restricts the "اختر نوع التأشيرة" step to one VisaType.category
   * (INTERNATIONAL/UMRAH/FAMILY_VISIT/OTHER — see backend/src/utils/enums.js).
   * Filtered server-side via GET /services/public?visaCategory=... — this is
   * what actually keeps Umrah/Family Visit visa types out of the
   * International Visas flow, not a client-side exclusion list.
   */
  visaCategory?: string;
  /**
   * The Umrah page: only the approved package types (visa only, flights,
   * sea) and three customer steps — package; pilgrims and guarantor; review.
   */
  umrahFlow?: boolean;
}) {
  const [step, setStep] = React.useState(0);
  const [loadingCatalog, setLoadingCatalog] = React.useState(true);
  const [catalogError, setCatalogError] = React.useState("");
  const [catalogAttempt, setCatalogAttempt] = React.useState(0);
  const [services, setServices] = React.useState<PublicService[]>([]);
  const [visaTypes, setVisaTypes] = React.useState<PublicVisaType[]>([]);

  // Selection (step "select") — only ever set directly by the user clicking
  // a card; the effective selection (below) also folds in the Umrah
  // auto-selection and the deep-link (initialServiceCode) as pure
  // derivations, so no effect is needed to keep this "in sync".
  const [selectedServiceId, setSelectedServiceId] = React.useState("");
  const [selectedVisaTypeId, setSelectedVisaTypeId] = React.useState("");

  // Customer info (step "customer")
  const [name, setName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [email, setEmail] = React.useState("");
  // Umrah only: the guarantor's phone (required) and an optional second
  // contact person (checked again server-side, umrah/umrah-packages.js).
  const [guarantorPhone, setGuarantorPhone] = React.useState("");
  // Umrah guarantors (umrah-guarantors.ts): the first one's phone is guarantorPhone.
  const [guarantors, setGuarantors] = React.useState<GuarantorForm[]>([emptyGuarantor()]);
  const [extraContactName, setExtraContactName] = React.useState("");
  const [extraContactPhone, setExtraContactPhone] = React.useState("");

  // Service details (step "details")
  const [travelDate, setTravelDate] = React.useState("");
  const [travelerCount, setTravelerCount] = React.useState(1);
  const [travelers, setTravelers] = React.useState<Traveler[]>([
    { fullName: "", passportNo: "", nationality: "" },
  ]);
  const [notes, setNotes] = React.useState("");

  // The traveler list actually sent on submission (see handleSubmit) — a
  // blank row a customer hasn't filled in yet is never sent as a real
  // Traveler, so this is also the index space `documentSlots` below must
  // use for a TRAVELER-scoped upload slot's travelerIndex, or a document
  // could end up tagged with an index the backend's `travelers` array
  // doesn't have.
  const filledTravelers = React.useMemo(
    () => travelers.filter((t) => t.fullName.trim().length > 0),
    [travelers]
  );
  // Resumable Umrah submission (T03): documents are stored on the server draft
  // when chosen and the request is made from that draft, nothing re-sent.
  const resumable = RESUMABLE_INTAKE && (service === "umrah" || service === "package");
  const fullIndexOfFilled = React.useMemo(
    () => travelers.map((t, i) => (t.fullName.trim().length > 0 ? i : -1)).filter((i) => i >= 0),
    [travelers]
  );
  const [draftDocs, setDraftDocs] = React.useState<DraftDocMap>({});
  const uploadHandles = React.useRef<Map<string, { abort: () => void }>>(new Map());
  const [documentsNotice, setDocumentsNotice] = React.useState("");

  // Documents (step "documents") — the live checklist fetched from the
  // Requirements Engine for whichever service/visa type is selected, and
  // the files attached against each checklist item's id (keyed by
  // requirement id rather than label, so switching selection cleanly
  // drops files that no longer apply instead of silently keeping them
  // under a stale label).
  const [requirements, setRequirements] = React.useState<PublicRequirement[]>([]);
  const [requirementsError, setRequirementsError] = React.useState("");
  const [loadingRequirements, setLoadingRequirements] = React.useState(false);
  const [documentFilesBySlotKey, setDocumentFilesBySlotKey] = React.useState<
    Record<string, File[]>
  >({});
  const [documentErrorsBySlotKey, setDocumentErrorsBySlotKey] = React.useState<
    Record<string, string>
  >({});
  // Smart Case Operations — Release A. Answers to non-DOCUMENT requirement
  // types (TEXT/NUMBER/DATE/SELECT/YES_NO), keyed by requirement id — sent
  // to the backend as-is (see handleSubmit) and also used locally to
  // evaluate requirementApplies() for conditional requirements.
  const [answers, setAnswers] = React.useState<Record<string, string>>({});

  const [submitting, setSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState("");
  // Fixed-price confirmation (backend contact-request-pricing/fixed-price.js):
  // the customer ticks the exact total + currency; the server recomputes it
  // and answers 409 PRICE_CHANGED (new total in `details`) or
  // PRICING_MODE_CHANGED (the item is now quoted) instead of creating.
  const [priceConfirmed, setPriceConfirmed] = React.useState(false);
  const [serverPrice, setServerPrice] = React.useState<{ itemId: string; total: number; currency: string } | null>(null);
  const [quotedNow, setQuotedNow] = React.useState<string | null>(null);
  // `fixed` is set only when a confirmed total was sent and accepted (the
  // server records such a request as FIXED or refuses it with 409).
  const [result, setResult] = React.useState<{
    id: string;
    fixed?: { total: number; currency: string; afterDocuments: boolean } | null;
    // Fixed price with payment open now: the payment step comes next
    // (request-payment-step.tsx), then the confirmation.
    paymentAccess?: PaymentAccess | null;
  } | null>(null);
  const [payment, setPayment] = React.useState<{ summary: PaymentSummary | null; outcome: "RECEIPT_SENT" | "LATER" } | null>(null);
  const submissionKeyRef = React.useRef<string>("");
  const [resumedPayment, setResumedPayment] = React.useState(false);
  const submittingRef = React.useRef(false);
  const [copiedRequestNumber, setCopiedRequestNumber] = React.useState(false);

  // Draft save/resume (per-browser, via localStorage — no account or
  // backend change required). File objects can't be serialized, so only
  // the typed-in fields are restored; the customer is told to re-attach
  // documents after resuming rather than the wizard silently pretending
  // they're still there.
  // Each account and the guest have their own copy; passport numbers and birth
  // dates stay in this browser session only (lib/typed-draft.ts).
  const typedKey = React.useMemo(
    () => `wizard:${service}:${initialServiceCode || (serviceCatalog === "travel-packages" ? "travel-packages" : "default")}`,
    [service, initialServiceCode, serviceCatalog]
  );
  const draftKey = draftStorageKey(typedKey);
  const [draftAvailable, setDraftAvailable] = React.useState(false);
  const [draftRestored, setDraftRestored] = React.useState(false);
  // Guards against the autosave effect's very first run (triggered by the
  // same mount that also runs the draft-detection effect below, in the same
  // commit) treating the form's still-blank initial state as "the user
  // cleared everything" and deleting the very draft it just detected.
  const skipNextAutosaveRef = React.useRef(true);

  type DraftShape = {
    step: number;
    selectedServiceId: string;
    selectedVisaTypeId: string;
    name: string;
    phone: string;
    email: string;
    travelDate: string;
    travelerCount: number;
    travelers: Traveler[];
    notes: string;
    guarantorPhone?: string;
    guarantors?: GuarantorForm[];
    extraContactName?: string;
    extraContactPhone?: string;
    // Smart Case Operations — Release A/B. Answer-type requirements are
    // part of what the customer has filled in, so a resumed draft that
    // dropped them would silently lose work.
    answers?: Record<string, string>;
  };

  // Smart Case Operations — Release B (server-side drafts). localStorage
  // above keeps the wizard resilient with no network at all; this mirrors
  // the same state to the server so a customer can resume on another
  // device, or after clearing this browser. The two are complementary, and
  // a server failure never blocks the wizard — the local draft still works.
  //
  // The token is the draft's only authorization (see intake-drafts.routes.js),
  // so it is held exactly where the local draft is and never put in a URL.
  const serverDraftKey = `${draftKey}:token`;
  const submissionKeyStorage = `${draftKey}:submissionKey`;
  const serverDraftTokenRef = React.useRef<string | null>(null);
  const draftTokenRequestRef = React.useRef<Promise<string> | null>(null);
  const [autosaveState, setAutosaveState] = React.useState<"idle" | "saving" | "saved" | "offline">("idle");

  // Mirrors DRAFT_PUBLIC_SELECT (intake-drafts.service.js). Every field is
  // optional because a draft is saved partially by design, from whatever
  // step the customer reached.
  type ServerDraft = {
    serviceId?: string | null;
    visaTypeId?: string | null;
    step?: number | null;
    name?: string | null;
    phone?: string | null;
    email?: string | null;
    travelerCount?: number | null;
    notes?: string | null;
    answers?: Record<string, string> | null;
    travelers?: Traveler[] | null;
  };
  const [serverDraft, setServerDraft] = React.useState<ServerDraft | null>(null);

  function readDraft(): DraftShape | null {
    if (typeof window === "undefined") return null;
    return readTypedDraft<DraftShape>(typedKey);
  }

  React.useEffect(() => {
    setDraftAvailable(Boolean(readDraft()));
    // Re-arm the skip for this (possibly new) draft slot — its first
    // autosave run should observe, not overwrite, whatever is on disk.
    skipNextAutosaveRef.current = true;
    // Only re-check when the draft slot itself changes (e.g. deep-linking
    // into a different package/visa type) — not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  React.useEffect(() => {
    if (skipNextAutosaveRef.current) {
      skipNextAutosaveRef.current = false;
      return;
    }
    if (result || typeof window === "undefined") return;
    const draft: DraftShape = {
      step,
      selectedServiceId,
      selectedVisaTypeId,
      name,
      phone,
      email,
      travelDate,
      travelerCount,
      travelers,
      notes,
      guarantorPhone,
      guarantors,
      extraContactName,
      extraContactPhone,
      answers,
    };
    // A completely untouched form has nothing worth saving yet.
    const isEmpty =
      !name && !phone && !email && !travelDate && !notes && !selectedServiceId && !selectedVisaTypeId &&
      travelers.every((t) => !t.fullName && !t.passportNo && !t.nationality);
    if (isEmpty && step === 0) clearTypedDraft(typedKey);
    else saveTypedDraft(typedKey, draft, { name: service === "umrah" || umrahFlow ? "العمرة" : SERVICE_TITLES[service], href: window.location.pathname + window.location.search });
  }, [typedKey, service, umrahFlow, step, selectedServiceId, selectedVisaTypeId, name, phone, email, travelDate, travelerCount, travelers, notes, guarantorPhone, guarantors, extraContactName, extraContactPhone, answers, result]);

  // Mirrors the local draft to the server, debounced so typing doesn't
  // produce a request per keystroke. Every failure path here is silent by
  // design: server-side resume is an enhancement, and a customer must never
  // be shown a network error for something they didn't ask for.
  React.useEffect(() => {
    if (result || typeof window === "undefined") return;

    const isEmpty =
      !name && !phone && !email && !notes && !selectedServiceId && !selectedVisaTypeId &&
      travelers.every((t) => !t.fullName && !t.passportNo && !t.nationality);
    if (isEmpty) return;

    const timer = window.setTimeout(async () => {
      setAutosaveState("saving");
      try {
        // One draft per wizard: a slow create must not let the next autosave
        // (or a document upload) create a second draft and leave the
        // customer's uploads on a draft that a reload does not resume.
        await ensureServerDraftToken();

        const patchRes = await fetch(draftUrl(API_URL), {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...draftAuth(serverDraftTokenRef.current ?? "") },
          body: JSON.stringify({
            step,
            serviceKind: service,
            serviceId: selectedServiceId || undefined,
            visaTypeId: selectedVisaTypeId || undefined,
            name,
            phone,
            email,
            travelerCount,
            notes,
            answers: { ...answers, ...(travelDate ? { __travelDate: travelDate } : {}) },
            travelers,
          }),
        });
        if (!patchRes.ok) {
          // A draft that expired or was already submitted must not be
          // retried forever — drop the token and let the next save start a
          // fresh one.
          if (patchRes.status === 404 || patchRes.status === 410) {
            serverDraftTokenRef.current = null;
            try {
              window.localStorage.removeItem(serverDraftKey);
            } catch {
              // ignore
            }
          }
          throw new Error("draft save failed");
        }
        setAutosaveState("saved");
      } catch {
        setAutosaveState("offline");
      }
    }, 1200);

    return () => window.clearTimeout(timer);
    // Deliberately keyed on the same values as the local autosave above, so
    // the two persist exactly the same snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, selectedServiceId, selectedVisaTypeId, name, phone, email, travelDate, travelerCount, travelers, notes, answers, result]);

  // Resume from the server when this browser has no local draft but does
  // still hold a token (e.g. localStorage was partially cleared, or the
  // customer returned after the local draft expired).
  React.useEffect(() => {
    if (typeof window === "undefined" || draftRestored || readDraft()) return;
    let token: string | null = null;
    try {
      token = window.localStorage.getItem(serverDraftKey);
    } catch {
      return;
    }
    if (!token) return;

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(draftUrl(API_URL), { headers: draftAuth(token) });
        if (!res.ok) return;
        const payload = await res.json();
        const draft = payload?.data;
        if (!draft || cancelled) return;
        serverDraftTokenRef.current = token;
        // Surface it the same way a local draft is surfaced — the customer
        // chooses to resume; nothing is silently repopulated underneath them.
        setServerDraft(draft);
        setDraftAvailable(true);
      } catch {
        // Offline resume simply isn't offered.
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverDraftKey]);

  // A submission whose answer never arrived: after a reload the same
  // submissionKey asks the server for the request it already made (and a fresh
  // payment token). Nothing is sent again and no second request can exist.
  React.useEffect(() => {
    if (!resumable || typeof window === "undefined") return;
    const key = peekSubmissionKey(submissionKeyStorage);
    let token: string | null = null;
    try {
      token = window.localStorage.getItem(serverDraftKey);
    } catch {
      return;
    }
    if (!key || !token) return;
    let cancelled = false;
    (async () => {
      try {
        const draft = (await (await fetch(draftUrl(API_URL), { headers: draftAuth(token) })).json().catch(() => null))?.data;
        if (!draft?.submittedContactRequestId || cancelled) return;
        const response = await fetch(draftUrl(API_URL, "/submit"), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...draftAuth(token) },
          body: JSON.stringify({ submissionKey: key }),
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload?.data?.id || cancelled) return;
        const paymentAccess: PaymentAccess | null = payload.data.paymentAccess?.token ? payload.data.paymentAccess : null;
        if (paymentAccess) savePendingPayment(draftKey, { requestId: payload.data.id, access: paymentAccess });
        setResumedPayment(true);
        setResult({ id: payload.data.id, fixed: null, paymentAccess });
      } catch {
        // Offline: the next load tries again; the key is kept until it works.
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverDraftKey]);

  // Changing the package after documents were stored would attach them to
  // requirements of another service: they are removed and the customer is told.
  const draftServiceRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!resumable) return;
    const current = selectedServiceId || "";
    const previous = draftServiceRef.current;
    draftServiceRef.current = current;
    if (previous === null || previous === current) return;
    const all = Object.entries(draftDocs).flatMap(([key, list]) => list.map((entry) => ({ key, entry })));
    if (!all.length) return;
    (async () => {
      for (const { key, entry } of all) await removeDraftEntry(key, entry);
      setDocumentsNotice("غُيّرت الباقة فأُزيلت المستندات المحفوظة لأنها تخص باقة أخرى؛ ارفعها من جديد.");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedServiceId]);

  function resumeDraft() {
    const local = readDraft();
    // The server draft is only ever used when this browser has no local one
    // (see the effect above), so local wins whenever both exist — it is the
    // more recent of the two by construction.
    const draft: DraftShape | null = local ?? (serverDraft
      ? {
          step: serverDraft.step ?? 0,
          selectedServiceId: serverDraft.serviceId ?? "",
          selectedVisaTypeId: serverDraft.visaTypeId ?? "",
          name: serverDraft.name ?? "",
          phone: serverDraft.phone ?? "",
          email: serverDraft.email ?? "",
          travelerCount: serverDraft.travelerCount ?? 1,
          travelers: serverDraft.travelers ?? [],
          notes: serverDraft.notes ?? "",
          travelDate: serverDraft.answers?.__travelDate ?? "",
          answers: Object.fromEntries(Object.entries(serverDraft.answers ?? {}).filter(([key]) => key !== "__travelDate")),
        }
      : null);
    if (!draft) return;
    setSelectedServiceId(draft.selectedServiceId || "");
    setSelectedVisaTypeId(draft.selectedVisaTypeId || "");
    setName(draft.name || "");
    setPhone(draft.phone || "");
    setEmail(draft.email || "");
    setTravelDate(draft.travelDate || "");
    setTravelerCount(draft.travelerCount || 1);
    setTravelers(draft.travelers?.length ? draft.travelers : [{ fullName: "", passportNo: "", nationality: "" }]);
    setNotes(draft.notes || "");
    setGuarantorPhone(draft.guarantorPhone || "");
    setGuarantors(draft.guarantors?.length ? draft.guarantors : [emptyGuarantor()]);
    setExtraContactName(draft.extraContactName || "");
    setExtraContactPhone(draft.extraContactPhone || "");
    setAnswers(draft.answers || {});
    // Umrah opens again at the documents at most: the review is one press
    // away and nothing is skipped unchecked.
    setStep(umrahFlow ? Math.min(stepGroups.length - 2, Math.max(0, draft.step || 0)) : Math.max(0, draft.step || 0));
    setDraftAvailable(false);
    setDraftRestored(true);
    // The documents are not in the browser: they come back from the server draft.
    if (resumable) void restoreDraftDocuments();
  }

  function discardDraft() {
    try {
      clearTypedDraft(typedKey);
      // Release B — drop the server draft's token too, or the next autosave
      // would resurrect the very draft the customer just discarded. The
      // row itself is left to expire on its own schedule rather than
      // deleted from a public endpoint.
      window.localStorage.removeItem(serverDraftKey);
    } catch {
      // ignore
    }
    clearSubmissionKey(submissionKeyStorage);
    serverDraftTokenRef.current = null;
    setServerDraft(null);
    setDraftAvailable(false);
  }

  React.useEffect(() => {
    if (!result) return;
    try {
      clearTypedDraft(typedKey);
      // The server draft too: otherwise a refresh would offer to resume
      // (and resend) a request that already exists.
      window.localStorage.removeItem(serverDraftKey);
    } catch {
      // ignore
    }
    clearSubmissionKey(submissionKeyStorage);
    serverDraftTokenRef.current = null;
  }, [result, typedKey, serverDraftKey, submissionKeyStorage]);

  // A refresh during the payment step: back to that step, never the form.
  React.useEffect(() => {
    const pending = readPendingPayment(draftKey);
    if (!pending) return;
    setResult({ id: pending.requestId, fixed: null, paymentAccess: pending.access });
    setResumedPayment(true);
  }, [draftKey]);

  React.useEffect(() => {
    let ignore = false;

    const query = visaCategory ? `?visaCategory=${encodeURIComponent(visaCategory)}` : "";
    const catalogUrl = service === "package" && serviceCatalog !== "services"
      ? `${API_URL}/services/public/packages`
      : `${API_URL}/services/public${query}`;

    // fetch has no timeout of its own: a hanging API would leave the customer
    // on an endless spinner. After 20 s the error (with its retry hint) shows.
    fetch(catalogUrl, { signal: AbortSignal.timeout(20_000) })
      .then((res) => {
        if (!res.ok) throw new Error(`catalog ${res.status}`);
        return res.json();
      })
      .then((payload) => {
        if (ignore) return;
        if (service === "package") {
          const allServices: PublicService[] = Array.isArray(payload?.data) ? payload.data : payload?.data?.services ?? [];
          setServices(allServices.filter(item => item.active !== false));
          setVisaTypes([]);
        } else {
          setServices((payload?.data?.services ?? []).filter((item: PublicService) => item.active !== false));
          // Umrah has its own section: never offered as a visa type here
          // (an explicit ?visaCategory=UMRAH request still gets it).
          const allVisaTypes: PublicVisaType[] = payload?.data?.visaTypes ?? [];
          setVisaTypes(allVisaTypes.filter(visa => visa.active !== false && (visaCategory || visa.category !== "UMRAH") && (!visaServiceId || visa.serviceId === visaServiceId)));
        }
      })
      .catch(() => {
        if (!ignore) setCatalogError("تعذّر تحميل قائمة الخدمات، حاول تحديث الصفحة");
      })
      .finally(() => {
        if (!ignore) setLoadingCatalog(false);
      });

    return () => {
      ignore = true;
    };
  }, [service, visaCategory, visaServiceId, serviceCatalog, catalogAttempt]);

  const packageServices = React.useMemo(
    () => serviceCatalog === "services"
      ? services.filter(s => s.code === initialServiceCode)
      : serviceCatalog === "travel-packages"
      ? services.filter(isTravelPackage)
      : services.filter(s => s.category === "UMRAH_PACKAGE" && (!umrahFlow || Boolean(umrahPackageDetails(s.features).kind))),
    [services, serviceCatalog, initialServiceCode, umrahFlow]
  );
  const umrahService = React.useMemo(
    () => services.find((s) => s.category === "umrah"),
    [services]
  );

  // Effective selection = the user's explicit click, falling back to a
  // derived default — the (only) Umrah service for that service kind, or
  // the deep-linked package/visa type from initialServiceCode (e.g. a
  // package card's "اطلب هذه الباقة" link). Pure derivation, computed on
  // every render — no effect/setState needed to keep it "in sync".
  const effectiveServiceId =
    service === "umrah"
      ? (umrahService?.id ?? "")
      : selectedServiceId ||
        (service === "package" && initialServiceCode
          ? (packageServices.find((p) => p.code === initialServiceCode)?.id ?? "")
          : "");

  const effectiveVisaTypeId =
    selectedVisaTypeId ||
    (service === "visa" && initialServiceCode
      ? (visaTypes.find((v) => v.code === initialServiceCode && !v.applicationForm)?.id ?? "")
      : "");

  const selectedPackage = packageServices.find((p) => p.id === effectiveServiceId);
  const generalTravelPackage = Boolean(selectedPackage && isTravelPackage(selectedPackage));
  const isAppointment = selectedPackage?.category === "tasheel";
  const selectedVisaType = visaTypes.find((v) => v.id === effectiveVisaTypeId);
  // Same rule as the server: an Umrah service or package request (an Umrah
  // visa type is not affected).
  const needsGuarantor =
    service === "umrah" ||
    (service === "package" && ["UMRAH_PACKAGE", "umrah", "umrah_package"].includes(selectedPackage?.category ?? ""));
  // Umrah guarantors: at most seven pilgrims each, iqama unique (same rules as the server).
  const travelerGuarantorChoices = filledTravelers.map((t) => t.guarantorIndex);
  function customerGuarantorProblem(choices: Array<number | undefined>) {
    const missing = guarantors.findIndex((g, index) => index > 0 && !isValidContactPhone(g.phone));
    if (missing >= 0) return `أدخل رقم هاتف صحيح للضامن ${missing + 1}.`;
    return guarantorProblem(guarantors, choices, undefined, true);
  }
  const guarantorAssignmentProblem = needsGuarantor ? customerGuarantorProblem(travelerGuarantorChoices) : "";
  const guarantorCounts = pilgrimCounts(guarantors.length, travelerGuarantorChoices);
  const guarantorLabel = (index: number) => guarantors[index]?.fullName.trim() || `الضامن ${index + 1}`;
  function slotLabel(slot: DocumentSlot) {
    if (slot.guarantorIndex !== null && slot.guarantorIndex !== undefined) return `${slot.requirement.name} — ${guarantorLabel(slot.guarantorIndex)}`;
    return slot.travelerIndex !== null ? `${slot.requirement.name} — ${travelerOrdinalLabel(slot.travelerIndex)}` : slot.requirement.name;
  }
  function updateGuarantor(index: number, patch: Partial<GuarantorForm>) {
    setGuarantors((prev) => prev.map((g, i) => (i === index ? { ...g, ...patch } : g)));
  }
  function removeGuarantor(index: number) {
    setGuarantors((prev) => prev.filter((_, i) => i !== index));
    // Pilgrims of the removed guarantor choose again; later indexes shift down.
    setTravelers((prev) => prev.map((t) => {
      if (t.guarantorIndex === undefined) return t;
      if (t.guarantorIndex === index) return { ...t, guarantorIndex: undefined };
      return t.guarantorIndex > index ? { ...t, guarantorIndex: t.guarantorIndex - 1 } : t;
    }));
  }
  // Umrah with flight or sea services needs a preferred travel date (visa
  // only: optional). Provisional, not a booking; same rule as the server
  // (umrah-packages.js resolveUmrahTravel).
  const umrahKind = needsGuarantor ? umrahPackageDetails(selectedPackage?.features).kind : null;
  const travelDateRequired = umrahKind === "AIR" || umrahKind === "SEA";
  const extraContactValid =
    (!extraContactName.trim() && !extraContactPhone.trim()) || isValidContactPhone(extraContactPhone);

  // The single source of truth for the price shown to the customer is
  // whatever Pricing/Admin published against this Service/VisaType — never
  // a value invented here. A published price of 0 reads the same as "not
  // published yet" (the review step must not claim a free service by
  // accident), so both fall back to the same "price pending review" copy.
  const selectedPriceItem: PublicService | PublicVisaType | undefined =
    service === "umrah" ? umrahService : service === "package" ? selectedPackage : selectedVisaType;
  const hasPublishedPrice = Boolean(selectedPriceItem && Number(selectedPriceItem.basePrice) > 0);

  // Same arithmetic as the server (fixed-price.js billableUnits/fixedTotal):
  // per-traveler items count max(named travelers, declared count, 1).
  const priceUnits =
    selectedPriceItem?.priceUnit === "PER_TRAVELER" ? Math.max(filledTravelers.length, travelerCount, 1) : 1;
  const isFixedPrice = Boolean(
    hasPublishedPrice && selectedPriceItem?.pricingMode === "FIXED" && quotedNow !== selectedPriceItem?.id
  );
  const fixedPrice =
    isFixedPrice && selectedPriceItem
      ? serverPrice && serverPrice.itemId === selectedPriceItem.id
        ? { total: serverPrice.total, currency: serverPrice.currency }
        : {
            total: Math.round(Number(selectedPriceItem.basePrice) * priceUnits * 100) / 100,
            currency: selectedPriceItem.currency || "SAR",
          }
      : null;
  const estimateUnits = selectedPriceItem?.priceUnit === "PER_REQUEST" ? 1 : travelerCount;
  // SDG equivalent of the fixed total, only from the agency's active exchange
  // rate (fxRateToSdg is null without one — never a default rate).
  const fixedSdg =
    fixedPrice && selectedPriceItem && fixedPrice.currency !== "SDG" && Number(selectedPriceItem.fxRateToSdg) > 0 && fixedPrice.currency === selectedPriceItem.currency
      ? `${Math.round(fixedPrice.total * Number(selectedPriceItem.fxRateToSdg)).toLocaleString("en-US")} SDG`
      : "";

  // Umrah and Package are Services; Visa uses the selected VisaType — each
  // has its own Requirements Engine endpoint (both backed by the same
  // checklist model, see backend/src/modules/requirements). Only the id
  // changing re-triggers the fetch, so typing in later steps doesn't
  // refetch the same checklist.
  const requirementsEndpoint =
    service === "visa"
      ? effectiveVisaTypeId
        ? `visa-types/${effectiveVisaTypeId}`
        : null
      : effectiveServiceId
        ? `services/${effectiveServiceId}`
        : null;

  React.useEffect(() => {
    let ignore = false;

    if (!requirementsEndpoint) {
      setRequirements([]);
      setDocumentFilesBySlotKey({});
      return;
    }

    setLoadingRequirements(true);
    setRequirementsError("");
    setRequirements([]);
    setDocumentFilesBySlotKey({});

    fetch(`${API_URL}/${requirementsEndpoint}/requirements/public`)
      .then((res) => { if (!res.ok) throw new Error("requirements unavailable"); return res.json(); })
      .then((payload) => {
        if (ignore) return;
        setRequirements(Array.isArray(payload?.data) ? payload.data : []);
      })
      .catch(() => {
        if (!ignore) { setRequirements([]); setRequirementsError("تعذّر تحميل المستندات المطلوبة. أعد تحميل الصفحة للمحاولة مجددًا؛ طلبك محفوظ."); }
      })
      .finally(() => {
        if (!ignore) setLoadingRequirements(false);
      });

    return () => {
      ignore = true;
    };
  }, [requirementsEndpoint]);

  // Smart Case Operations — Release A. Only DOCUMENT-type, currently-
  // applicable requirements become an upload slot; TEXT/NUMBER/DATE/SELECT/
  // YES_NO requirements become an answerSlot instead (rendered further
  // below). Every requirement predating this release is type "DOCUMENT"
  // with no condition, so this is exactly documentSlots' old behavior for
  // every existing checklist.
  const applicableRequirements = requirements.filter((r) => requirementApplies(r, answers));
  // A TRAVELER-scoped DOCUMENT requirement (e.g. "صورة الجواز") expands into
  // one independent slot per traveler who has a name filled in — each with
  // its own key, files and errors — instead of a single slot the whole
  // party shares. A requirement stays TRAVELER-scoped with no travelers
  // filled in yet falls back to one generic slot so the upload control
  // never simply disappears.
  const documentSlots: DocumentSlot[] = applicableRequirements
    .filter((r) => r.type === "DOCUMENT")
    .flatMap((requirement): DocumentSlot[] => {
      // Umrah: one residence-permit slot per guarantor.
      if (requirement.scope === "GUARANTOR" && needsGuarantor) {
        return guarantors.map((_, guarantorIndex) => {
          const key = guarantorSlotKey(requirement.id, guarantorIndex);
          return resumable
            ? { key, requirement, travelerIndex: null, guarantorIndex, files: [], fullIndex: null, entries: draftDocs[key] ?? [] }
            : { key, requirement, travelerIndex: null, guarantorIndex, files: documentFilesBySlotKey[key] ?? [] };
        });
      }
      if (requirement.scope === "TRAVELER" && filledTravelers.length > 0) {
        return filledTravelers.map((_, travelerIndex) => {
          const fullIndex = fullIndexOfFilled[travelerIndex];
          const key = resumable ? `${requirement.id}::${fullIndex}` : `${requirement.id}::${travelerIndex}`;
          return resumable
            ? { key, requirement, travelerIndex, files: [], fullIndex, entries: draftDocs[key] ?? [] }
            : { key, requirement, travelerIndex, files: documentFilesBySlotKey[key] ?? [] };
        });
      }
      const key = requirement.id;
      return resumable
        ? [{ key, requirement, travelerIndex: null, files: [], fullIndex: null, entries: draftDocs[key] ?? [] }]
        : [{ key, requirement, travelerIndex: null, files: documentFilesBySlotKey[key] ?? [] }];
    });
  const answerSlots: PublicRequirement[] = applicableRequirements.filter((r) => r.type !== "DOCUMENT");
  // Issue #103: the passport photo the traveler form can read. Without an
  // OCR-enabled document requirement the server never reads an upload, so
  // the scan button is not offered and the customer types the data.
  const passportScanRequirement =
    applicableRequirements.find((r) => r.type === "DOCUMENT" && r.ocrEnabled && r.scope === "TRAVELER") ??
    applicableRequirements.find((r) => r.type === "DOCUMENT" && r.ocrEnabled) ??
    null;

  // Documents on the slot: files chosen in this page (classic) or the server
  // draft's documents that are stored or still being sent (resumable).
  const slotCount = (slot: DocumentSlot) => (slot.entries ? slot.entries.filter((entry) => entry.status !== "error").length : slot.files.length);
  const totalAttachedDocuments = documentSlots.reduce((sum, slot) => sum + slotCount(slot), 0);
  // Stored documents whose traveler slot is no longer on screen (the traveler
  // was unnamed): shown so they can be removed, never silently re-assigned.
  const slotKeys = new Set(documentSlots.map((slot) => slot.key));
  const orphanEntries = resumable ? Object.entries(draftDocs).filter(([key]) => !slotKeys.has(key)).flatMap(([key, list]) => list.map((entry) => ({ key, entry }))) : [];

  // Mirrors the checks upload.middleware.js applies server-side (MIME
  // allowlist + size cap, both sourced from this same requirement) so a
  // customer finds out immediately instead of after submitting.
  function validateDocumentFile(requirement: PublicRequirement, file: File): string | null {
    if (requirement.allowedMimeTypes.length && !requirement.allowedMimeTypes.includes(file.type)) {
      return "نوع الملف غير مدعوم. يرجى رفع صورة (JPG/PNG) أو ملف PDF.";
    }
    if (requirement.maxSizeBytes && file.size > requirement.maxSizeBytes) {
      return `حجم الملف كبير جدًا. الحد الأقصى ${formatFileSize(requirement.maxSizeBytes)}.`;
    }
    return null;
  }

  function addDocumentFile(slotKey: string, requirement: PublicRequirement, file: File, slot?: DocumentSlot) {
    if (resumable && slot) {
      void startDraftUpload(slot, file);
      return;
    }
    const error = validateDocumentFile(requirement, file);
    setDocumentErrorsBySlotKey((prev) => ({ ...prev, [slotKey]: error || "" }));
    if (error) return;
    setDocumentFilesBySlotKey((prev) => ({
      ...prev,
      [slotKey]: [...(prev[slotKey] ?? []), file],
    }));
  }

  // ---- Resumable mode: the document goes to the server draft as soon as it is chosen.
  async function patchDraftIdentity(token: string) {
    const res = await fetch(draftUrl(API_URL), {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...draftAuth(token) },
      body: JSON.stringify({ serviceKind: service, serviceId: effectiveServiceId || undefined, visaTypeId: effectiveVisaTypeId || undefined }),
    });
    if (!res.ok) throw new Error("تعذّر تجهيز رفع المستند");
  }

  async function startDraftUpload(slot: DocumentSlot, file: File, retryId?: string) {
    const error = validateDocumentFile(slot.requirement, file);
    setDocumentErrorsBySlotKey((prev) => ({ ...prev, [slot.key]: error || "" }));
    if (error) return;
    const localId = retryId ?? `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setDraftDocs((prev) => upsertEntry(prev, slot.key, { localId, name: file.name, status: "uploading", progress: 0, file }));
    try {
      const token = await ensureServerDraftToken();
      await patchDraftIdentity(token);
      const label = slotLabel(slot);
      const handle = uploadDraftDocument({
        apiUrl: API_URL,
        token,
        file,
        label,
        requirementId: slot.requirement.id,
        travelerIndex: slot.fullIndex ?? null,
        guarantorIndex: slot.guarantorIndex ?? null,
        onProgress: (progress) => setDraftDocs((prev) => patchEntry(prev, slot.key, localId, { progress })),
      });
      uploadHandles.current.set(localId, handle);
      const stored = await handle.promise;
      setDraftDocs((prev) => patchEntry(prev, slot.key, localId, { status: "uploaded", progress: 100, serverId: stored.id, error: undefined, file: undefined }));
    } catch (e) {
      setDraftDocs((prev) => patchEntry(prev, slot.key, localId, { status: "error", error: e instanceof Error ? e.message : "تعذّر رفع المستند" }));
    } finally {
      uploadHandles.current.delete(localId);
    }
  }

  async function removeDraftEntry(key: string, entry: DraftDocEntry): Promise<boolean> {
    uploadHandles.current.get(entry.localId)?.abort();
    if (entry.serverId) {
      try {
        const token = await ensureServerDraftToken();
        await deleteDraftDocument(API_URL, token, entry.serverId);
      } catch (e) {
        setDraftDocs((prev) => patchEntry(prev, key, entry.localId, { error: e instanceof Error ? e.message : "تعذّر حذف المستند" }));
        return false;
      }
    }
    setDraftDocs((prev) => dropEntry(prev, key, entry.localId));
    return true;
  }

  async function replaceDraftEntry(slot: DocumentSlot, entry: DraftDocEntry, file: File) {
    // The old file is removed first (the requirement may allow one only); if the
    // new one then fails, the slot shows the failure with a retry, never a silent gap.
    if (await removeDraftEntry(slot.key, entry)) await startDraftUpload(slot, file);
  }

  async function restoreDraftDocuments() {
    let token: string | null = serverDraftTokenRef.current;
    try {
      token = token ?? window.localStorage.getItem(serverDraftKey);
    } catch {
      token = null;
    }
    if (!token) return;
    try {
      const res = await fetch(draftUrl(API_URL), { headers: draftAuth(token) });
      if (!res.ok) return;
      const draft = (await res.json())?.data;
      if (!draft) return;
      serverDraftTokenRef.current = token;
      setDraftDocs(entriesFromDraft(draft.documents, draft.documentTravelerRefs));
    } catch {
      // Offline: the documents reappear on the next successful load.
    }
  }

  function removeDocumentFile(slotKey: string, index: number) {
    setDocumentFilesBySlotKey((prev) => ({
      ...prev,
      [slotKey]: (prev[slotKey] ?? []).filter((_, i) => i !== index),
    }));
  }

  function renderDocumentSlot(slot: DocumentSlot) {
    const remainingSlots = Math.max(
      0,
      Math.min(slot.requirement.maxFiles - slotCount(slot), MAX_TOTAL_DOCUMENTS - totalAttachedDocuments)
    );
    const accept = slot.requirement.allowedMimeTypes.length
      ? slot.requirement.allowedMimeTypes.join(",")
      : DEFAULT_ATTACHMENT_ACCEPT;
    const error = documentErrorsBySlotKey[slot.key];

    return (
      <div key={slot.key} className="flex flex-col gap-2 rounded-xl border border-border/70 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-foreground">
            {slot.guarantorIndex !== null && slot.guarantorIndex !== undefined ? slotLabel(slot) : slot.requirement.name}
            {slot.requirement.required ? (
              <span className="ms-1 text-xs font-bold text-destructive">*</span>
            ) : (
              <span className="ms-1 text-xs font-normal text-muted-foreground">(اختياري)</span>
            )}
          </span>
          {remainingSlots > 0 ? (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <Upload className="size-4" />
              اختر ملفًا
              <input
                type="file"
                accept={accept}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  if (file) addDocumentFile(slot.key, slot.requirement, file, slot);
                  e.target.value = "";
                }}
              />
            </label>
          ) : null}
        </div>
        {slot.requirement.description ? (
          <p className="text-xs text-muted-foreground">{slot.requirement.description}</p>
        ) : null}
        {isPassportRequirement(slot.requirement) ? (
          <p className="rounded-lg bg-muted/40 p-2 text-xs text-muted-foreground">
            نصيحة: صوّر صفحة الجواز كاملة، بوضوح ودون انعكاس.
          </p>
        ) : null}
        {error ? <p className="text-xs font-semibold text-destructive">{error}</p> : null}
        {slot.entries && slot.entries.length > 0 ? (
          <ul className="flex flex-col gap-1" data-testid="draft-doc-list">
            {slot.entries.map((entry) => (
              <li key={entry.localId} className="flex flex-wrap items-center gap-2 text-xs text-foreground" data-testid="draft-doc" data-status={entry.status} data-document-id={entry.serverId}>
                {entry.status === "uploaded" ? <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden="true" /> : null}
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                {entry.status === "uploading" ? (
                  <span role="status" className="font-bold text-muted-foreground">جارٍ الرفع {entry.progress}%</span>
                ) : null}
                {entry.status === "uploaded" ? <span className="font-bold text-success">تم الحفظ</span> : null}
                {entry.status === "error" ? (
                  <span role="alert" className="font-semibold text-destructive">{entry.error || "تعذّر الرفع"}</span>
                ) : null}
                {entry.status === "error" && entry.file ? (
                  <button type="button" onClick={() => void startDraftUpload(slot, entry.file as File, entry.localId)} className="font-bold text-primary hover:underline dark:text-secondary">
                    إعادة المحاولة
                  </button>
                ) : null}
                {entry.status === "uploaded" ? (
                  <label className="cursor-pointer font-bold text-primary hover:underline dark:text-secondary">
                    استبدال
                    <input
                      type="file"
                      accept={accept}
                      className="hidden"
                      onChange={(e) => {
                        const replacement = e.target.files?.[0] ?? null;
                        if (replacement) void replaceDraftEntry(slot, entry, replacement);
                        e.target.value = "";
                      }}
                    />
                  </label>
                ) : null}
                <button type="button" onClick={() => void removeDraftEntry(slot.key, entry)} className="font-bold text-destructive">
                  إزالة
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {slot.files.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {slot.files.map((file, index) => (
              <li key={`${file.name}-${index}`} className="flex items-center justify-between gap-2 text-xs text-foreground">
                <CheckCircle2 className="size-3.5 shrink-0 text-success" />
                <span className="flex-1 truncate">{file.name}</span>
                <label className="cursor-pointer font-bold text-primary hover:underline dark:text-secondary">
                  استبدال
                  <input
                    type="file"
                    accept={accept}
                    className="hidden"
                    onChange={(e) => {
                      const replacement = e.target.files?.[0] ?? null;
                      if (replacement) {
                        removeDocumentFile(slot.key, index);
                        addDocumentFile(slot.key, slot.requirement, replacement);
                      }
                      e.target.value = "";
                    }}
                  />
                </label>
                <button type="button" onClick={() => removeDocumentFile(slot.key, index)} className="font-bold text-destructive">
                  إزالة
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }

  // UmrahBookingSection uses the package flow. The customer chooses the
  // package first, then supplies the expected travel date and party size;
  // this matches the way Umrah packages are presented immediately above the
  // wizard and keeps the selected package as the context for every later step.
  const flatSteps = service === "umrah"
    ? ["customer", "details", "documents", "review"]
    : service === "package"
      ? isAppointment ? ["select", "customer", "details", "documents", "review"] : ["select", "customer", "trip", "details", "documents", "review"]
      : ["select", "customer", "details", "documents", "review"];
  // Each step shows one or more sections. Umrah asks in the order a customer
  // has things to hand: the package, how many and when, the pilgrims, then
  // who guarantees them, the pictures, and the review.
  const stepGroups: string[][] = umrahFlow && service === "package" && !isAppointment
    ? [["select"], ["trip"], ["details"], ["customer"], ["documents"], ["review"]]
    : flatSteps.map((key) => [key]);
  const steps = stepGroups.map((group) => group.join("+"));
  const stepIndex = Math.min(step, stepGroups.length - 1);
  const shows = (key: string) => stepGroups[stepIndex].includes(key);
  // Only the last section of a step carries the «السابق / التالي» buttons.
  const endsStep = (key: string) => stepGroups[stepIndex][stepGroups[stepIndex].length - 1] === key;
  const goToSection = (key: string) => {
    const index = stepGroups.findIndex((group) => group.includes(key));
    if (index >= 0) setStep(index);
  };

  // Documents are tied to a traveler's place in the list; removing that traveler
  // or clearing the name must not leave a file attached to someone else.
  function draftDocsForTravelerAtOrAbove(index: number, only = false) {
    return Object.entries(draftDocs).filter(([key, list]) => {
      const at = key.includes("::") ? Number(key.split("::")[1]) : null;
      return at !== null && list.length > 0 && (only ? at === index : at >= index);
    });
  }

  function updateTravelerCount(count: number) {
    const clamped = Math.max(1, Math.min(20, count));
    if (resumable && clamped < travelers.length && draftDocsForTravelerAtOrAbove(clamped).length > 0) {
      setDocumentsNotice("لا يمكن إنقاص عدد المسافرين قبل إزالة مستندات المسافرين الأخيرين من خطوة المستندات.");
      return;
    }
    setDocumentsNotice("");
    setTravelerCount(clamped);
    setTravelers((prev) => {
      const next = [...prev];
      while (next.length < clamped) next.push({ fullName: "", passportNo: "", nationality: "" });
      return next.slice(0, clamped);
    });
  }

  // Smart Case Operations — Release B (passport-first). The customer
  // photographs the passport once and the MRZ fills the traveler's fields,
  // instead of typing what the document already says. Two rules make this
  // safe to offer:
  //
  //  1. It only ever *prefills*. Every field stays editable and nothing is
  //     submitted until the customer confirms — the confirmed value is the
  //     one they stand behind, and staff see any disagreement with OCR as a
  //     warning rather than the platform silently picking a side.
  //  2. It needs a server draft, because OCR runs on the server against the
  //     stored file. When there is no draft yet (autosave hasn't run, or
  //     the server is unreachable) the control simply isn't offered — the
  //     customer types as before rather than being shown a broken button.
  const [scanningTraveler, setScanningTraveler] = React.useState<number | null>(null);
  const [scanMessageByTraveler, setScanMessageByTraveler] = React.useState<Record<number, string>>({});

  async function ensureServerDraftToken(): Promise<string> {
    const current = serverDraftTokenRef.current;
    if (current) return current;

    if (typeof window !== "undefined") {
      try {
        const existing = window.localStorage.getItem(serverDraftKey);
        if (existing) {
          serverDraftTokenRef.current = existing;
          return existing;
        }
      } catch {
        // Continue by creating a server draft when localStorage is unavailable.
      }
    }

    if (!draftTokenRequestRef.current) {
      draftTokenRequestRef.current = (async () => {
        const createRes = await fetch(`${API_URL}/intake-drafts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            serviceKind: service,
            serviceId: selectedServiceId || undefined,
            visaTypeId: selectedVisaTypeId || undefined,
          }),
        });
        const payload = await createRes.json().catch(() => null);
        if (!createRes.ok) throw new Error(payload?.message || "تعذّر تجهيز رفع الجواز");
        const token = payload?.data?.token;
        if (!token) throw new Error("تعذّر تجهيز رفع الجواز");
        serverDraftTokenRef.current = token;
        try {
          window.localStorage.setItem(serverDraftKey, token);
        } catch {
          // The in-memory ref is enough for this session when storage is unavailable.
        }
        return token;
      })();
    }

    try {
      return await draftTokenRequestRef.current;
    } finally {
      draftTokenRequestRef.current = null;
    }
  }

  async function scanPassport(index: number, file: File) {
    if (!passportScanRequirement) return;
    setScanningTraveler(index);
    setScanMessageByTraveler((current) => ({ ...current, [index]: "" }));

    try {
      const token = await ensureServerDraftToken();
      // The server runs OCR only for an upload tagged with an OCR-enabled
      // requirement of the draft's own service, so the draft must name the
      // service even when it was preselected from the URL.
      await fetch(draftUrl(API_URL), {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...draftAuth(token) },
        body: JSON.stringify({
          serviceKind: service,
          serviceId: effectiveServiceId || undefined,
          visaTypeId: effectiveVisaTypeId || undefined,
        }),
      });
      const body = new FormData();
      body.append("label", "جواز السفر");
      body.append("requirementId", passportScanRequirement.id);
      body.append("travelerIndex", String(index));
      body.append("file", file);

      const res = await fetch(draftUrl(API_URL, "/documents"), { method: "POST", headers: draftAuth(token), body });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "تعذّرت قراءة الجواز");

      const draftDocumentId = payload?.data?.id;
      if (resumable && draftDocumentId) {
        // The uploaded image is already the durable document. Keep its id and
        // original traveler index even if earlier travelers are unnamed.
        const key = passportScanRequirement.scope === "TRAVELER"
          ? `${passportScanRequirement.id}::${index}` : passportScanRequirement.id;
        setDraftDocs((previous) => upsertEntry(previous, key, {
          localId: draftDocumentId, serverId: draftDocumentId,
          name: file.name, status: "uploaded", progress: 100,
        }));
      } else {
        // Classic intake sends its own multipart copy at final submission.
        if (draftDocumentId) {
          await deleteDraftDocument(API_URL, token, draftDocumentId);
        }
        const namedBefore = travelers.slice(0, index).filter((t) => t.fullName.trim()).length;
        const slotKey = passportScanRequirement.scope === "TRAVELER"
          ? `${passportScanRequirement.id}::${namedBefore}` : passportScanRequirement.id;
        if (!documentFilesBySlotKey[slotKey]?.length && !validateDocumentFile(passportScanRequirement, file)) {
          addDocumentFile(slotKey, passportScanRequirement, file);
        }
      }

      const ocr = payload?.data?.ocrResult;
      if (!ocr?.documentNumber) {
        // OCR is strict by design (checksum-valid MRZ only), so "couldn't
        // read it" is a normal outcome, not an error the customer caused.
        setScanMessageByTraveler((current) => ({
          ...current,
          [index]: "تم حفظ الصورة، لكن تعذّرت قراءة بيانات الجواز تلقائيًا. يمكنك إدخالها يدويًا.",
        }));
        return;
      }

      const fullName = [ocr.givenNames, ocr.surname].filter(Boolean).join(" ").trim();
      const gender = mrzSexToGender(ocr.sex);
      updateTraveler(index, {
        ocrPending: true,
        ocrConfirmed: false,
        // Never overwrite something the customer already typed — a scan is
        // an offer to save them work, not a correction of their own input.
        ...(fullName && !travelers[index]?.fullName ? { fullName } : {}),
        ...(ocr.documentNumber && !travelers[index]?.passportNo ? { passportNo: ocr.documentNumber } : {}),
        ...(ocr.nationality && !travelers[index]?.nationality ? { nationality: ocr.nationality } : {}),
        ...(ocr.dateOfBirth && !travelers[index]?.birthDate ? { birthDate: ocr.dateOfBirth } : {}),
        ...(gender && !travelers[index]?.gender ? { gender } : {}),
        ...(ocr.expirationDate && !travelers[index]?.passportExpiry ? { passportExpiry: ocr.expirationDate } : {}),
      });
      setScanMessageByTraveler((current) => ({
        ...current,
        [index]: "تمت قراءة بيانات الجواز — راجعها وصحّح أي خطأ، ثم أكّد المراجعة للمتابعة.",
      }));
    } catch (err) {
      setScanMessageByTraveler((current) => ({
        ...current,
        [index]: err instanceof Error ? err.message : "تعذّرت قراءة الجواز",
      }));
    } finally {
      setScanningTraveler(null);
    }
  }

  const duplicatePassports = React.useMemo(() => duplicatePassportIndexes(travelers), [travelers]);

  function updateTraveler(index: number, patch: Partial<Traveler>) {
    if (resumable && patch.fullName !== undefined && patch.fullName.trim().length === 0 && draftDocsForTravelerAtOrAbove(index, true).length > 0) {
      setDocumentsNotice("لهذا المسافر مستندات محفوظة؛ أزلها من خطوة المستندات قبل مسح اسمه.");
      return;
    }
    setTravelers((prev) => prev.map((t, i) => (i === index ? { ...t, ...patch } : t)));
  }

  React.useEffect(() => {
    setPriceConfirmed(false);
  }, [fixedPrice?.total, fixedPrice?.currency]);

  function umrahDocumentsReady() {
    const passports = documentSlots.filter(slot => slot.requirement.scope === "TRAVELER" && PASSPORT_KEYWORD_PATTERN.test(`${slot.requirement.attachmentType || ""} ${slot.requirement.name}`));
    return !loadingRequirements && !requirementsError && passports.length === filledTravelers.length && passports.length > 0 &&
      documentSlots.filter(slot => slot.requirement.required).every(slot => resumable
        ? slot.entries?.some(entry => entry.status === "uploaded")
        : slot.files.length > 0) &&
      !documentSlots.some(slot => slot.entries?.some(entry => entry.status === "uploading" || entry.status === "error"));
  }

  function requiredAnswersComplete() {
    return !loadingRequirements && !requirementsError && answerSlots.every(requirement => !requirement.required || Boolean(answers[requirement.id]?.trim()));
  }

  function canGoNext() {
    return stepGroups[stepIndex].every(canLeave);
  }

  function canLeave(current: string) {

    if (current === "select") {
      return service === "package" ? Boolean(effectiveServiceId) : Boolean(effectiveVisaTypeId);
    }

    if (current === "trip") {
      return travelerCount >= 1 && (!travelDateRequired || Boolean(travelDate));
    }

    if (current === "customer") {
      const contactOk = name.trim().length >= 2 && phone.trim().length >= 6;
      return needsGuarantor ? contactOk && isValidContactPhone(guarantorPhone) && extraContactValid && !customerGuarantorProblem([]) && !guarantorAssignmentProblem : contactOk;
    }

    if (current === "details") {
      return !travelers.some((t) => t.ocrPending) && duplicatePassports.size === 0 &&
        (!(needsGuarantor || isAppointment) || travelers.every(t => t.fullName.trim().length > 0));
    }

    if (current === "documents" && !requiredAnswersComplete()) return false;

    if (current === "documents" && needsGuarantor) {
      return umrahDocumentsReady();
    }

    if (current === "documents" && resumable) {
      return !documentSlots.some((slot) => slot.entries?.some((entry) => entry.status === "uploading"));
    }

    return true;
  }

  async function handleCopyRequestNumber() {
    if (!result?.id || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(result.id);
      setCopiedRequestNumber(true);
      window.setTimeout(() => setCopiedRequestNumber(false), 2200);
    } catch {
      setCopiedRequestNumber(false);
    }
  }

  // The part every submission path shares: what the server answered.
  function finishSubmission(response: Response, payload: { success?: boolean; message?: string; code?: string; details?: { total?: unknown; currency?: unknown }; data: { id: string; paymentAccess?: PaymentAccess } } | null) {
    if (!response.ok) {
      if (response.status === 409 && payload?.code === "PRICE_CHANGED" && payload.details && selectedPriceItem) {
        setServerPrice({
          itemId: selectedPriceItem.id,
          total: Number(payload.details.total),
          currency: String(payload.details.currency),
        });
        setPriceConfirmed(false);
      } else if (response.status === 409 && payload?.code === "PRICING_MODE_CHANGED" && selectedPriceItem) {
        setQuotedNow(selectedPriceItem.id);
        setPriceConfirmed(false);
      }
      throw new Error(payload?.message || "تعذّر إرسال طلبك، حاول مرة أخرى");
    }
    if (!payload) throw new Error("تعذّر إرسال طلبك، حاول مرة أخرى");

    const paymentAccess: PaymentAccess | null =
      payload.data.paymentAccess?.token && !selectedPriceItem?.paymentAfterDocumentReview ? payload.data.paymentAccess : null;
    if (paymentAccess) savePendingPayment(draftKey, { requestId: payload.data.id, access: paymentAccess });
    setResult({
      id: payload.data.id,
      fixed:
        fixedPrice && priceConfirmed
          ? { ...fixedPrice, afterDocuments: Boolean(selectedPriceItem?.paymentAfterDocumentReview) }
          : null,
      paymentAccess,
    });
  }

  // Resumable mode: save the latest details on the draft, then turn the draft
  // into the request. The documents are already stored; none is sent again.
  async function submitFromDraft() {
    if (needsGuarantor && !isValidContactPhone(guarantorPhone)) throw new Error("أدخل رقم هاتف الضامن قبل إرسال الطلب.");
    if (needsGuarantor && guarantorAssignmentProblem) throw new Error(guarantorAssignmentProblem);
    if (needsGuarantor && !umrahDocumentsReady()) throw new Error("ارفع جواز كل معتمر والمستندات المطلوبة قبل إرسال الطلب.");
    const inSlots = documentSlots.flatMap((slot) => slot.entries ?? []);
    if (inSlots.some((entry) => entry.status === "uploading")) throw new Error("انتظر اكتمال رفع المستندات ثم أرسل الطلب.");
    if (inSlots.some((entry) => entry.status === "error")) throw new Error("لم يكتمل رفع مستند. أعد المحاولة أو أزله ثم أرسل الطلب.");
    if (orphanEntries.length > 0) throw new Error("توجد مستندات محفوظة لمسافر غير موجود؛ أزلها من خطوة المستندات أولًا.");
    const token = await ensureServerDraftToken();
    const firstFilled = travelers.findIndex((t) => t.fullName.trim().length > 0);
    const saved = await fetch(draftUrl(API_URL), {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...draftAuth(token) },
      body: JSON.stringify({
        step,
        serviceKind: service,
        serviceId: selectedServiceId || undefined,
        visaTypeId: selectedVisaTypeId || undefined,
        name,
        phone,
        email,
        travelerCount,
        notes,
        answers: { ...answers, ...(travelDate ? { __travelDate: travelDate } : {}) },
        travelers: travelers.map((t, i) => ({ ...t, isPrimary: i === firstFilled })),
      }),
    });
    // 409 on saving: the draft was already submitted — a retry after the
    // first attempt's answer was lost. Nothing to save; the submit below
    // carries the same submissionKey, so the server answers with the request
    // the first attempt created (never a second one, never a dead end).
    if (!saved.ok) {
      const body = await saved.json().catch(() => null);
      if (!(saved.status === 409 && body?.code === "ALREADY_SUBMITTED")) {
        throw new Error(body?.message || "تعذّر حفظ بيانات الطلب، حاول مرة أخرى");
      }
    }
    // A signed-in customer's request is filed under their account (the
    // server links it only to an authenticated session, never by phone).
    const response = await fetch(draftUrl(API_URL, "/submit"), {
      method: "POST",
      headers: customerAuthHeaders({ "Content-Type": "application/json", ...draftAuth(token) }),
      body: JSON.stringify({
        message: notes.trim() || `طلب ${SERVICE_TITLES[service]} عبر نموذج الحجز الإلكتروني`,
        submissionKey: submissionKeyRef.current,
        ...(fixedPrice && priceConfirmed ? { acceptedTotal: fixedPrice.total.toFixed(2), acceptedCurrency: fixedPrice.currency } : {}),
        ...(needsGuarantor
          ? {
              guarantorPhone: guarantorPhone.trim(),
              guarantors: guarantorsPayload(guarantors, guarantorPhone),
              preferredTravelDate: travelDate,
              ...(extraContactPhone.trim() ? { extraContactName: extraContactName.trim(), extraContactPhone: extraContactPhone.trim() } : {}),
            }
          : {}),
      }),
    });
    const payload = await response.json().catch(() => null);
    return { response, payload };
  }

  async function handleSubmit() {
    // A second tap while the first submission is in flight sends nothing.
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError("");
    // Durable across a reload (lost response), but tied to this application.
    submissionKeyRef.current = loadSubmissionKey(
      submissionKeyStorage,
      submissionFingerprint([phone, effectiveServiceId, travelerCount, ...travelers.map((t) => t.fullName)]),
      newSubmissionKey,
      submissionKeyRef.current
    );

    try {
      if (!requiredAnswersComplete()) throw new Error("أكمل معلومات الخدمة المطلوبة، وتأكد من تحميل المتطلبات قبل إرسال الطلب.");
      if (resumable) {
        const outcome = await submitFromDraft();
        finishSubmission(outcome.response, outcome.payload);
        return;
      }
      const formData = new FormData();
      formData.append("name", name);
      formData.append("phone", phone);
      if (email) formData.append("email", email);
      if (needsGuarantor) {
        formData.append("guarantorPhone", guarantorPhone.trim());
        // Always sent for Umrah (empty when not given): the server requires it
        // for flight/sea packages from this form.
        formData.append("preferredTravelDate", travelDate);
        if (extraContactPhone.trim()) {
          formData.append("extraContactName", extraContactName.trim());
          formData.append("extraContactPhone", extraContactPhone.trim());
        }
      }

      const serviceLabel =
        service === "umrah"
          ? umrahService?.name ?? "العمرة"
          : service === "package"
            ? (selectedPackage?.name ?? "باقة سفر")
            : (selectedVisaType?.name ?? "تأشيرة");

      formData.append("service", serviceLabel);
      formData.append(
        "message",
        notes.trim() || `طلب ${SERVICE_TITLES[service]} عبر نموذج الحجز الإلكتروني`
      );

      if (service === "umrah" && umrahService) formData.append("serviceId", umrahService.id);
      if (service === "package" && effectiveServiceId) formData.append("serviceId", effectiveServiceId);
      if (service === "visa" && effectiveVisaTypeId) {
        formData.append("visaTypeId", effectiveVisaTypeId);
        if (selectedVisaType?.serviceId) formData.append("serviceId", selectedVisaType.serviceId);
      }

      formData.append("travelerCount", String(travelerCount));
      formData.append("submissionKey", submissionKeyRef.current);
      if (fixedPrice && priceConfirmed) {
        formData.append("acceptedTotal", fixedPrice.total.toFixed(2));
        formData.append("acceptedCurrency", fixedPrice.currency);
      }

      formData.append(
        "intakeData",
        JSON.stringify({
          travelers: filledTravelers.map((t) => ({
            fullName: t.fullName,
            passportNo: t.passportNo,
            nationality: t.nationality,
            ...(t.birthDate ? { birthDate: t.birthDate } : {}),
            ...(t.gender ? { gender: t.gender } : {}),
            ...(t.passportExpiry ? { passportExpiry: t.passportExpiry } : {}),
            ...(t.ocrConfirmed ? { ocrConfirmed: true } : {}),
          })),
          travelDate: travelDate || undefined,
          notes: notes.trim() || undefined,
        })
      );
      // Smart Case Operations — Release A. Same traveler data, also sent
      // through the structured field (createContactRequestSchema's
      // `travelers`) so the backend creates real Traveler rows — additive:
      // intakeData.travelers above is unchanged, existing readers of it
      // keep working exactly as before.
      if (filledTravelers.length > 0) {
        formData.append(
          "travelers",
          JSON.stringify(filledTravelers.map((t) => ({
            fullName: t.fullName, passportNo: t.passportNo || undefined, nationality: t.nationality || undefined, birthDate: t.birthDate || undefined, gender: t.gender || undefined,
            passportExpiry: t.passportExpiry || undefined,
            ...(needsGuarantor && t.guarantorIndex !== undefined ? { guarantorIndex: t.guarantorIndex } : {}),
          })))
        );
      }
      if (needsGuarantor) formData.append("guarantors", JSON.stringify(guarantorsPayload(guarantors, guarantorPhone)));
      if (Object.keys(answers).length > 0) {
        formData.append("answers", JSON.stringify(answers));
      }

      // Parallel arrays, same order as the `documents` files — the
      // requirement id lets the backend apply that requirement's own
      // MIME/size/max-files rules and (when configured) run passport OCR
      // against the right file, instead of the upload being unlabeled.
      // documentTravelerIndexes is what actually ties a TRAVELER-scoped
      // slot's file to the right Traveler row server-side (index into the
      // `travelers` array above) — "" means case/customer-scoped, matching
      // createContactRequestSchema's documentTravelerIndexes contract.
      const documentLabels: string[] = [];
      const documentRequirementIds: string[] = [];
      const documentTravelerIndexes: string[] = [];
      const documentGuarantorIndexes: string[] = [];
      const documentFilesToSend: File[] = [];
      for (const slot of documentSlots) {
        for (const file of slot.files) {
          documentLabels.push(slotLabel(slot));
          documentRequirementIds.push(slot.requirement.id);
          documentTravelerIndexes.push(slot.travelerIndex !== null ? String(slot.travelerIndex) : "");
          documentGuarantorIndexes.push(slot.guarantorIndex !== null && slot.guarantorIndex !== undefined ? String(slot.guarantorIndex) : "");
          documentFilesToSend.push(file);
        }
      }
      formData.append("documentLabels", JSON.stringify(documentLabels));
      formData.append("documentRequirementIds", JSON.stringify(documentRequirementIds));
      formData.append("documentTravelerIndexes", JSON.stringify(documentTravelerIndexes));
      if (needsGuarantor) formData.append("documentGuarantorIndexes", JSON.stringify(documentGuarantorIndexes));
      documentFilesToSend.forEach((file) => formData.append("documents", file));

      const response = await fetch(`${API_URL}/contact-requests`, {
        method: "POST",
        headers: customerAuthHeaders(),
        body: formData,
      });

      const payload = await response.json().catch(() => null);
      finishSubmission(response, payload);
    } catch (error) {
      // A dropped connection keeps the same submissionKey: a retry returns
      // the request the server may already have created, never a second one.
      setSubmitError(customerErrorMessage(error, "تعذّر إرسال طلبك، حاول مرة أخرى"));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  if (result && result.paymentAccess && !payment) {
    return (
      <RequestPaymentStep
        requestId={result.id}
        access={result.paymentAccess}
        resumed={resumedPayment}
        onFinished={(summary, outcome) => {
          clearPendingPayment(draftKey);
          setPayment({ summary, outcome });
        }}
      />
    );
  }

  if (result) {
    const paidNow = payment?.outcome === "RECEIPT_SENT";
    return (
      <div className="mx-auto max-w-lg rounded-3xl border border-success/30 bg-success/5 p-10 text-center">
        <CheckCircle2 className="mx-auto size-14 text-success" />
        <h3 className="mt-4 text-xl font-bold text-foreground">تم استلام طلبك</h3>
        <p className="mt-2 text-sm text-muted-foreground">
          شكرًا لك، أرسلت طلب خدمة إلى فريق نسائم الحرمين. سيقوم فريقنا بمراجعته والتواصل معك.
        </p>
        <div className="mt-6 rounded-2xl border border-border bg-card p-5 text-start">
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">الخدمة</span>
            <span className="font-semibold text-foreground">{SERVICE_TITLES[service]}</span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">رقم الطلب</span>
            <div className="flex items-center gap-2" dir="ltr">
              <span className="font-mono font-bold text-foreground">{result.id}</span>
              <button
                type="button"
                onClick={handleCopyRequestNumber}
                className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-primary outline-none transition hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-primary"
                aria-label="نسخ رقم الطلب"
              >
                {copiedRequestNumber ? <Check className="size-4" /> : <Copy className="size-4" />}
                <span aria-live="polite">{copiedRequestNumber ? "تم النسخ" : "نسخ"}</span>
              </button>
            </div>
          </div>
          {payment?.summary ? (
            <>
              <div className="mt-2 flex items-center justify-between gap-3 text-sm">
                <span className="text-muted-foreground">حالة الطلب</span>
                <span className="font-semibold text-foreground" data-testid="request-status">{payment.summary.statusLabel}</span>
              </div>
              <div className="mt-2 flex items-center justify-between gap-3 text-sm">
                <span className="text-muted-foreground">حالة الدفع</span>
                <span className="font-semibold text-foreground" data-testid="payment-status">{payment.summary.paymentStatusLabel}</span>
              </div>
            </>
          ) : null}
        </div>
        <div className="mt-4 rounded-2xl border border-border bg-background p-5 text-start">
          <h3 className="text-sm font-bold text-foreground">ماذا سيحدث الآن؟</h3>
          {paidNow ? (
            <ol className="mt-3 flex flex-col gap-2 text-sm text-muted-foreground">
              <li><span className="font-semibold text-foreground">1.</span> وصل إشعار التحويل، وحالة الدفع الآن «بانتظار مراجعة التحويل».</li>
              <li><span className="font-semibold text-foreground">2.</span> يراجع موظف مختص التحويل ويؤكد السداد، ويصلك إشعار عند تغيّر الحالة.</li>
              <li><span className="font-semibold text-foreground">3.</span> بعد تأكيد السداد يبدأ التنفيذ، وتتابع كل مرحلة برقم الطلب.</li>
            </ol>
          ) : result.fixed ? (
            <>
              <ol className="mt-3 flex flex-col gap-2 text-sm text-muted-foreground">
                <li>
                  <span className="font-semibold text-foreground">1.</span> اعتمدت السعر الثابت{" "}
                  <span dir="ltr" className="font-semibold text-foreground">
                    {result.fixed.total.toLocaleString("en-US", { maximumFractionDigits: 2 })} {result.fixed.currency}
                  </span>
                  ؛ لن يصلك عرض سعر آخر.
                </li>
                <li>
                  <span className="font-semibold text-foreground">2.</span>{" "}
                  {result.fixed.afterDocuments
                    ? "سنراجع مستنداتك أولًا، وبعد اعتمادها تُفتح خطوة الدفع بالسعر نفسه."
                    : "خطوة الدفع مفتوحة: حوّل المبلغ إلى أحد حسابات الوكالة، ثم ارفع إشعار التحويل من صفحة التتبع."}
                </li>
                <li><span className="font-semibold text-foreground">3.</span> يبدأ التنفيذ بعد تأكيد الوكالة لاستلام المبلغ، وتتابع كل مرحلة برقم الطلب.</li>
              </ol>
              <p className="mt-3 text-xs text-muted-foreground">لا تحوّل أي مبلغ إلا إلى حسابات الوكالة الظاهرة في صفحة التتبع.</p>
            </>
          ) : (
            <>
              <ol className="mt-3 flex flex-col gap-2 text-sm text-muted-foreground">
                <li><span className="font-semibold text-foreground">1.</span> سنراجع بيانات طلبك والمستندات المرفقة.</li>
                <li><span className="font-semibold text-foreground">2.</span> سيتواصل معك فريقنا عند الحاجة إلى معلومة أو مستند إضافي.</li>
                <li><span className="font-semibold text-foreground">3.</span> يمكنك متابعة الحالة باستخدام رقم الطلب من صفحة التتبع.</li>
              </ol>
              <p className="mt-3 text-xs text-muted-foreground">هذا طلب خدمة أولي، وليس عملية دفع أو طلبًا مؤكدًا داخل حساب العميل.</p>
            </>
          )}
        </div>
        <Button asChild variant="gold" size="lg" className="mt-6 w-full">
          <Link href="/track">تابع طلبك من هنا</Link>
        </Button>
        <a
          href={`https://wa.me/${siteConfig.whatsapp}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-muted-foreground outline-none transition hover:bg-primary/5 hover:text-primary focus-visible:ring-2 focus-visible:ring-primary"
        >
          <MessageCircle className="size-4" />
          تحتاج مساعدة؟ تواصل معنا عبر واتساب
        </a>
      </div>
    );
  }

  if (loadingCatalog) return <WizardSkeleton photo={umrahFlow ? "step-umrah" : undefined} />;

  // A failed load is said as such, with a retry that keeps everything the
  // customer already entered (the wizard's state and saved draft are untouched).
  if (catalogError) {
    return (
      <div role="alert" data-testid="catalog-error" className="mx-auto grid max-w-md justify-items-center gap-4 rounded-2xl border border-red-500/30 bg-red-500/5 p-6 text-center text-sm text-red-600 dark:text-red-400">
        <p>{catalogError}</p>
        <Button type="button" variant="outline" onClick={() => { setCatalogError(""); setLoadingCatalog(true); setCatalogAttempt((n) => n + 1); }}>
          إعادة المحاولة
        </Button>
        <a href={`https://wa.me/${siteConfig.whatsapp}`} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-foreground underline">
          إن استمرت المشكلة، تواصل معنا عبر واتساب
        </a>
      </div>
    );
  }

  const current = steps[stepIndex];
  const forUmrah = needsGuarantor || umrahFlow;
  const stepNames: Record<string, string> = {
    select: service === "package" ? (serviceCatalog === "services" ? "الخدمة المختارة" : "اختيار الباقة") : "نوع التأشيرة",
    trip: forUmrah ? "العدد والموعد" : "تفاصيل الرحلة",
    customer: forUmrah ? "التواصل والضامن" : "بيانات العميل",
    details: isAppointment ? "بيانات المتقدمين" : forUmrah ? "المعتمرون" : "بيانات الخدمة",
    documents: forUmrah ? "الجوازات والإقامة" : "المستندات المطلوبة",
    review: "المراجعة والإرسال",
  };

  const flowSteps = steps.map((key) => ({ key, title: stepNames[key] ?? "" }));

  return (
    <div className="mx-auto max-w-4xl rounded-3xl border border-border bg-card p-5 sm:p-8" data-flow-step={current}>
      {stepIndex === 0 && forUmrah ? <StepPhoto name="step-umrah" /> : null}
      {draftAvailable ? (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-accent/5 p-4 text-sm">
          <span className="font-semibold text-foreground">لديك طلب غير مكتمل — هل تريد متابعته؟</span>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="gold" onClick={resumeDraft}>
              متابعة الطلب
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={discardDraft}>
              بدء طلب جديد
            </Button>
          </div>
        </div>
      ) : null}
      {draftRestored ? (
        <div className="mb-6 rounded-2xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
          {resumable ? "تمت استعادة بيانات الطلب؛ راجع المستندات المحفوظة قبل الإرسال." : "تمت استعادة بياناتك. أعد اختيار المستندات للمتابعة."}
        </div>
      ) : null}
      <div className="nx-flow">
      <StepRail steps={flowSteps} current={current} onGo={goToSection} disabled={submitting} />
      <div className="min-w-0">
      <p className="mb-2 w-fit max-w-full rounded-2xl bg-[#eceef4] px-4 py-1 text-sm font-bold text-primary dark:bg-section dark:text-navy" data-testid="wizard-step-label">{stepCountText(stepIndex, steps.length)}: {stepNames[current] ?? ""}</p>
      {/* Release B — autosave is worth showing only once it has actually
          happened. "idle" renders nothing rather than promising a save the
          customer hasn't got yet, and a failed save says so plainly
          instead of silently implying their work is safe. */}
      <p className="mb-4 min-h-5 text-xs text-muted-foreground" aria-live="polite">
        {autosaveState === "saving" ? "جارٍ الحفظ…" : null}
        {autosaveState === "saved" ? "تم حفظ تقدمك." : null}
        {autosaveState === "offline" ? "تعذّر الحفظ على الخادم — تقدمك محفوظ في هذا المتصفح فقط." : null}
      </p>

      {stepIndex === 0 ? <div className="mb-4"><SignInHint /></div> : null}
      {documentsNotice && !shows("documents") ? (
        <p role="alert" className="mb-4 rounded-lg border border-destructive/40 p-2 text-xs font-semibold text-destructive" data-testid="documents-notice-global">{documentsNotice}</p>
      ) : null}

      {shows("select") ? (
        <StepShell
          title={service === "package" ? serviceCatalog === "services" ? "الخدمة المختارة" : "اختر الباقة" : "اختر نوع التأشيرة"}
        >
          {(service === "package" ? packageServices : visaTypes).length === 0 ? (
            <p className="rounded-2xl border border-border p-5 text-sm text-muted-foreground" role="status">لا توجد خيارات منشورة لهذه الخدمة حاليًا.</p>
          ) : null}
          <div className="grid gap-3">
            {(service === "package" ? packageServices : visaTypes).map((item) => {
              const isSelected =
                service === "package" ? item.id === effectiveServiceId : item.id === effectiveVisaTypeId;
              if ("applicationForm" in item && item.applicationForm) {
                return (
                  <Link key={item.id} href={resolveServiceHref(item as PublicVisaType)} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border p-4 transition hover:border-primary/40">
                    <span className="font-bold text-foreground" data-testid="intake-option-name">{item.name}</span>
                    <span className="text-xs font-bold text-primary">نموذج خاص</span>
                  </Link>
                );
              }
              const kind = service === "package" && umrahFlow ? umrahPackageDetails((item as PublicService).features).kind : null;
              return (
                <div key={item.id} data-service-code={item.code} className="overflow-hidden rounded-2xl border border-border">
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() =>
                    service === "package" ? setSelectedServiceId(item.id) : setSelectedVisaTypeId(item.id)
                  }
                  className={`w-full rounded-2xl border p-4 text-start transition ${
                    isSelected ? "border-accent bg-accent/5" : "border-border hover:border-primary/40"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="font-bold text-foreground" data-testid="intake-option-name">{(kind ? umrahOwnName(item as PublicService) || UMRAH_KIND_LABELS[kind] : "") || item.name}</span>
                    {kind && umrahOwnName(item as PublicService) ? <span className="text-sm font-semibold text-primary dark:text-secondary" data-testid="package-kind">{UMRAH_KIND_LABELS[kind]}</span> : null}
                    {service !== "package" ? (
                      <span className="text-xs text-muted-foreground">{(item as PublicVisaType).country}</span>
                    ) : null}
                  </div>
                  {service === "package" ? (
                    <PackageOptionDetails item={item as PublicService} hideFeatures={Boolean(kind)} />
                  ) : (
                    <>
                      {item.pricingMode === "FIXED" && Number(item.basePrice) > 0 ? (
                        <span className="mt-1 block text-xs text-muted-foreground" dir="ltr">
                          يبدأ من {Number(item.basePrice).toLocaleString("en-US")} {item.currency}
                        </span>
                      ) : <span className="mt-1 block text-xs text-muted-foreground">{item.pricingMode === "FIXED" ? "السعر غير متاح حاليًا" : "السعر بعد مراجعة الطلب"}</span>}
                      {item.pricingMode === "FIXED" && Number(item.basePrice) > 0 && item.currency !== "SDG" && item.priceSdg != null ? (
                        <span className="mt-1 block text-xs font-bold text-primary">
                          يعادل {Math.round(item.priceSdg).toLocaleString("en-US")} جنيه سوداني
                        </span>
                      ) : null}
                    </>
                  )}
                </button>
                {kind ? <UmrahIncludedDisclosure item={item as PublicService} /> : null}
                </div>
              );
            })}
          </div>
          {endsStep("select") ? (
          <StepNav
            backDisabled
            onBack={() => {}}
            onNext={() => setStep((s) => s + 1)}
            nextDisabled={!canGoNext()}
          />
          ) : null}
        </StepShell>
      ) : null}

      {shows("trip") ? (
        <StepShell
          title={needsGuarantor ? "متى ترغب في أداء العمرة؟" : "تفاصيل الرحلة"}
          description={
            needsGuarantor
              ? "حدد عدد المعتمرين وتاريخ السفر المفضل. التاريخ مبدئي وليس حجزًا مؤكدًا؛ تؤكد الوكالة الموعد لاحقًا."
              : generalTravelPackage ? "حدد عدد المسافرين. الوجهة والتواريخ المطلوبة تظهر ضمن متطلبات الباقة، ويؤكد الفريق تفاصيل الرحلة بعد المراجعة."
              : "حدد عدد المسافرين، ويمكنك إضافة تاريخ السفر المتوقع الآن أو تركه لوقت لاحق."
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {!generalTravelPackage ? <div className="flex flex-col gap-1.5">
              <label className={labelClass} htmlFor="wizard-travel-date">
                {needsGuarantor ? "تاريخ السفر المفضل" : "تاريخ السفر المتوقع"}
                {travelDateRequired ? " *" : " (اختياري)"}
              </label>
              <input
                id="wizard-travel-date"
                type="date"
                required={travelDateRequired}
                min={new Date().toISOString().slice(0, 10)}
                value={travelDate}
                onChange={(e) => setTravelDate(e.target.value)}
                className={inputClass}
                data-testid="wizard-travel-date"
              />
              {needsGuarantor ? (
                <p className="text-xs text-muted-foreground" data-testid="wizard-travel-date-note">
                  تاريخ مبدئي وليس حجزًا مؤكدًا.
                </p>
              ) : null}
            </div> : null}
            {needsGuarantor ? <div className="order-first sm:col-span-2"><Counter label="عدد المعتمرين" value={travelerCount} max={20} onChange={updateTravelerCount} hint={`كل ضامن يكفل حتى ${MAX_PILGRIMS_PER_GUARANTOR} معتمرين.`} /></div> : <div className="flex flex-col gap-1.5">
              <label className={labelClass} htmlFor="wizard-traveler-count">عدد المسافرين</label>
              <input
                id="wizard-traveler-count"
                type="number"
                min={1}
                max={20}
                value={travelerCount}
                onChange={(e) => updateTravelerCount(Number(e.target.value) || 1)}
                className={inputClass}
              />
            </div>}
            <div className="sm:col-span-2"><StepTip>{needsGuarantor ? "جهّز جواز سفر لكل معتمر." : "جهّز جواز سفر لكل مسافر."}</StepTip></div>
          </div>
          {endsStep("trip") ? (
          <StepNav
            onBack={() => setStep((s) => s - 1)}
            backDisabled={step === 0}
            onNext={() => setStep((s) => s + 1)}
            nextDisabled={!canGoNext()}
          />
          ) : null}
        </StepShell>
      ) : null}

      {shows("customer") ? (
        <StepShell
          title={needsGuarantor ? "بيانات مقدم الطلب والضامن" : "بيانات العميل"}
          description={needsGuarantor ? "بيانات التواصل معك ومع الضامن المقيم في السعودية." : "سنستخدمها للتواصل معك بخصوص طلبك."}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label className={labelClass}>{needsGuarantor ? "اسم مقدم الطلب" : "الاسم الكامل"}</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputClass}
                placeholder="اسمك الكامل"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className={labelClass}>رقم الهاتف</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                type="tel"
                dir="ltr"
                className={`${inputClass} text-end`}
                placeholder="+249 9XX XXX XXX"
              />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label className={labelClass}>البريد الإلكتروني (اختياري)</label>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                type="email"
                className={inputClass}
                placeholder="example@email.com"
              />
            </div>
            {needsGuarantor ? (
              <>
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <label className={labelClass} htmlFor="umrah-guarantor-phone">رقم هاتف الضامن (إلزامي)</label>
                  <input
                    id="umrah-guarantor-phone"
                    data-testid="umrah-guarantor-phone"
                    value={guarantorPhone}
                    onChange={(e) => setGuarantorPhone(e.target.value)}
                    type="tel"
                    dir="ltr"
                    required
                    className={`${inputClass} text-end`}
                    placeholder="+966 5X XXX XXXX"
                  />
                  <span className="text-xs text-muted-foreground">رقم صاحب الإقامة المرفقة.</span>
                </div>
                <fieldset data-testid="umrah-guarantors" className="flex flex-col gap-3 rounded-xl border border-border/70 p-3 sm:col-span-2">
                  <legend className="px-1 text-sm font-bold text-foreground">الضامنون</legend>
                  <p className="text-xs text-muted-foreground">
                    لكل ضامن حتى {MAX_PILGRIMS_PER_GUARANTOR} معتمرين. أدخل رقم هاتف كل ضامن، وسترفع صورة إقامة كل ضامن في خطوة المستندات.
                  </p>
                  {guarantors.map((guarantor, index) => (
                    <div key={index} data-testid={`umrah-guarantor-${index}`} className="grid gap-2 rounded-lg border border-border/60 p-3 sm:grid-cols-2">
                      <div className="flex items-center justify-between sm:col-span-2">
                        <span className="text-sm font-semibold text-foreground">الضامن {index + 1}</span>
                        {index > 0 ? (
                          <button type="button" onClick={() => removeGuarantor(index)} className="text-xs font-semibold text-destructive hover:underline" data-testid={`umrah-guarantor-remove-${index}`}>
                            حذف الضامن
                          </button>
                        ) : null}
                      </div>
                      {index > 0 ? (
                        <label className="flex flex-col gap-1.5 text-sm font-semibold text-foreground">
                          رقم هاتف الضامن (إلزامي)
                          <input required value={guarantor.phone} onChange={(e) => updateGuarantor(index, { phone: e.target.value })} type="tel" dir="ltr" className={`${inputClass} text-end`} data-testid={`umrah-guarantor-phone-${index}`} />
                        </label>
                      ) : null}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      // The first seven stay with the first guarantor; the rest are offered to the new one.
                      if (guarantors.length === 1) setTravelers((list) => list.map((t, i) => ({ ...t, guarantorIndex: t.guarantorIndex ?? (i < MAX_PILGRIMS_PER_GUARANTOR ? 0 : 1) })));
                      setGuarantors((prev) => [...prev, emptyGuarantor()]);
                    }}
                    disabled={guarantors.length >= 20}
                    className="self-start rounded-lg border border-primary px-3 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary/5 disabled:opacity-50"
                    data-testid="umrah-guarantor-add"
                  >
                    + إضافة ضامن
                  </button>
                </fieldset>
                {guarantors.length > 1 ? (
                  <fieldset className="grid gap-3 rounded-2xl border border-border p-4 sm:col-span-2 sm:grid-cols-2" data-testid="umrah-guarantor-assign">
                    <legend className="px-1 font-bold text-navy">من يكفل كل معتمر؟</legend>
                    {travelers.map((traveler, index) => (
                      <label key={index} className="flex flex-col gap-1.5 text-sm font-semibold">
                        {traveler.fullName.trim() || `المعتمر ${index + 1}`}
                        <select
                          value={traveler.guarantorIndex ?? ""}
                          onChange={(e) => updateTraveler(index, { guarantorIndex: e.target.value === "" ? undefined : Number(e.target.value) })}
                          className={inputClass}
                          data-testid={`traveler-guarantor-${index}`}
                        >
                          <option value="">اختر الضامن</option>
                          {guarantors.map((_, gi) => (
                            <option key={gi} value={gi}>{guarantorLabel(gi)}</option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </fieldset>
                ) : null}
            {needsGuarantor ? (
              <div className="flex flex-col gap-1 rounded-2xl border border-border p-4 text-sm sm:col-span-2" data-testid="umrah-guarantor-counts">
                {guarantors.map((_, gi) => (
                  <span key={gi} className={guarantorCounts[gi] > MAX_PILGRIMS_PER_GUARANTOR ? "font-bold text-destructive" : "text-muted-foreground"}>
                    {guarantorLabel(gi)}: {guarantorCounts[gi] ?? 0} من {MAX_PILGRIMS_PER_GUARANTOR} معتمرين
                  </span>
                ))}
                {guarantorAssignmentProblem && filledTravelers.length > 0 ? (
                  <p role="alert" className="font-semibold text-destructive" data-testid="umrah-guarantor-assignment-error">{guarantorAssignmentProblem}</p>
                ) : null}
              </div>
            ) : null}
                <div className="flex flex-col gap-1.5">
                  <label className={labelClass} htmlFor="umrah-extra-name">جهة اتصال إضافية (اختياري)</label>
                  <input
                    id="umrah-extra-name"
                    data-testid="umrah-extra-contact-name"
                    value={extraContactName}
                    onChange={(e) => setExtraContactName(e.target.value)}
                    className={inputClass}
                    placeholder="الاسم"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className={labelClass} htmlFor="umrah-extra-phone">هاتف جهة الاتصال الإضافية</label>
                  <input
                    id="umrah-extra-phone"
                    data-testid="umrah-extra-contact-phone"
                    value={extraContactPhone}
                    onChange={(e) => setExtraContactPhone(e.target.value)}
                    type="tel"
                    dir="ltr"
                    className={`${inputClass} text-end`}
                    placeholder="رقم الهاتف"
                  />
                </div>
                {guarantorPhone.trim() && !isValidContactPhone(guarantorPhone) ? (
                  <p className="text-xs font-semibold text-destructive sm:col-span-2">رقم هاتف الضامن غير صحيح.</p>
                ) : null}
                {!extraContactValid ? (
                  <p className="text-xs font-semibold text-destructive sm:col-span-2">أدخل رقم هاتف صحيحًا لجهة الاتصال الإضافية أو اترك الحقلين فارغين.</p>
                ) : null}
              </>
            ) : null}
          </div>
          {endsStep("customer") ? (
          <StepNav
            onBack={() => setStep((s) => s - 1)}
            backDisabled={step === 0}
            onNext={() => setStep((s) => s + 1)}
            nextDisabled={!canGoNext()}
          />
          ) : null}
        </StepShell>
      ) : null}

      {shows("details") ? (
        <StepShell title={isAppointment ? "بيانات المتقدمين" : "بيانات الخدمة"} description={isAppointment ? "أدخل الأسماء كما تظهر في جوازات السفر." : "أخبرنا بتفاصيل رحلتك."}>
          <div className="flex flex-col gap-4">
            {service !== "package" || isAppointment ? <div className="flex flex-col gap-1.5">
              <label className={labelClass}>{isAppointment ? "عدد المتقدمين" : "عدد المسافرين"}</label>
              <input
                type="number"
                min={1}
                max={20}
                value={travelerCount}
                onChange={(e) => updateTravelerCount(Number(e.target.value) || 1)}
                className={`${inputClass} w-32`}
              />
            </div> : null}

            <div className="flex flex-col gap-3">
              {travelers.map((traveler, index) => (
                <fieldset key={index} className="grid gap-4 rounded-2xl border border-border p-4 sm:grid-cols-2">
                  <legend className="px-1 font-bold text-navy">{needsGuarantor ? "المعتمر" : "المسافر"} {index + 1}</legend>
                  <SavedTravelerPicker onPick={({ fullName, passportNo, birthDate, nationality, passportExpiry }) => updateTraveler(index, { fullName, ...(passportNo ? { passportNo } : {}), ...(birthDate ? { birthDate } : {}), ...(nationality ? { nationality } : {}), ...(passportExpiry ? { passportExpiry } : {}) })} />
                  <label className="flex flex-col gap-1.5 font-semibold sm:col-span-2">
                    الاسم كما في الجواز
                    <input
                      value={traveler.fullName}
                      onChange={(e) => updateTraveler(index, { fullName: e.target.value })}
                      placeholder={`اسم المسافر ${index + 1}`}
                      className={inputClass}
                    />
                  </label>
                  <details className="group sm:col-span-2" open={hasPassportDetails(traveler) || undefined}>
                  <summary className="flex min-h-12 cursor-pointer items-center gap-2 font-semibold text-primary dark:text-secondary">بيانات أخرى من الجواز (اختياري)</summary>
                  <div className="mt-2 grid gap-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5 text-sm font-semibold">
                    رقم الجواز
                    <input
                      value={traveler.passportNo}
                      onChange={(e) => updateTraveler(index, { passportNo: e.target.value })}
                      placeholder="رقم الجواز (اختياري)"
                      dir="ltr"
                      className={inputClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1.5 text-sm font-semibold">
                    الجنسية
                    <input
                      value={traveler.nationality}
                      onChange={(e) => updateTraveler(index, { nationality: e.target.value })}
                      placeholder="الجنسية (اختياري)"
                      className={inputClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
                    تاريخ الميلاد (اختياري)
                    <input
                      type="date"
                      value={traveler.birthDate ?? ""}
                      onChange={(e) => updateTraveler(index, { birthDate: e.target.value })}
                      data-testid={`traveler-birth-date-${index}`}
                      className={inputClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
                    الجنس (اختياري)
                    <select
                      value={traveler.gender ?? ""}
                      onChange={(e) => updateTraveler(index, { gender: (e.target.value || undefined) as Traveler["gender"] })}
                      data-testid={`traveler-gender-${index}`}
                      className={inputClass}
                    >
                      <option value="">—</option>
                      <option value="MALE">ذكر</option>
                      <option value="FEMALE">أنثى</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
                    تاريخ انتهاء الجواز (اختياري)
                    <input
                      type="date"
                      value={traveler.passportExpiry ?? ""}
                      onChange={(e) => updateTraveler(index, { passportExpiry: e.target.value })}
                      data-testid={`traveler-passport-expiry-${index}`}
                      className={inputClass}
                    />
                  </label>
                  </div>
                  </details>
                  <div className="order-first sm:col-span-2">
                      {passportScanRequirement ? <label data-testid={`passport-scan-${index}`} className="inline-flex cursor-pointer items-center gap-2 min-h-12 rounded-xl border-[1.5px] border-primary px-4 text-sm font-bold text-primary dark:text-secondary text-muted-foreground transition hover:bg-muted">
                        {scanningTraveler === index ? "جارٍ قراءة الجواز…" : "تعبئة البيانات من صورة الجواز"}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          disabled={scanningTraveler !== null}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (file) void scanPassport(index, file);
                          }}
                        />
                      </label> : null}
                    {scanMessageByTraveler[index] ? (
                      <p className="mt-1 text-xs text-muted-foreground">{scanMessageByTraveler[index]}</p>
                    ) : null}
                    {traveler.ocrPending || traveler.ocrConfirmed ? (
                      <label className="mt-2 flex items-start gap-2 rounded-lg border border-accent/50 bg-accent/5 p-2 text-xs font-semibold text-foreground">
                        <input
                          type="checkbox"
                          data-testid={`passport-review-confirm-${index}`}
                          className="mt-0.5"
                          checked={Boolean(traveler.ocrConfirmed)}
                          onChange={(e) => updateTraveler(index, { ocrPending: !e.target.checked, ocrConfirmed: e.target.checked })}
                        />
                        راجعتُ البيانات المقروءة من الجواز وهي مطابقة للجواز.
                      </label>
                    ) : null}
                    {duplicatePassports.has(index) ? (
                      <p role="alert" data-testid={`passport-duplicate-${index}`} className="mt-1 text-xs font-semibold text-destructive">
                        رقم الجواز هذا مُدخل لمسافر آخر في الطلب نفسه — صحّح أحدهما للمتابعة.
                      </p>
                    ) : null}
                    {passportValidityWarning(traveler.passportExpiry, travelDate) ? (
                      <p data-testid={`passport-validity-warning-${index}`} className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
                        {passportValidityWarning(traveler.passportExpiry, travelDate)}
                      </p>
                    ) : null}
                  </div>
                </fieldset>
              ))}
            </div>

            <div className="flex flex-col gap-1.5">
              <label className={labelClass}>ملاحظات (اختياري)</label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={4}
                className="resize-none rounded-xl border border-border bg-background px-4 py-3 text-sm outline-none transition focus:border-primary"
                placeholder="أي تفاصيل إضافية تساعدنا في تجهيز طلبك..."
              />
            </div>
          </div>
          {endsStep("details") ? (
          <StepNav
            onBack={() => setStep((s) => s - 1)}
            onNext={() => setStep((s) => s + 1)}
            nextDisabled={!canGoNext()}
          />
          ) : null}
        </StepShell>
      ) : null}

      {shows("documents") ? (
        <StepShell
          title="المستندات المطلوبة"
          description={needsGuarantor ? "ارفع جواز سفر لكل معتمر وإقامة الضامن قبل إرسال الطلب." : "يمكنك رفعها الآن لتسريع مراجعة طلبك، أو إرسال الطلب بدونها ورفعها لاحقًا من صفحة تتبع الطلب."}
        >
          <div className="flex flex-col gap-3">
            {resumable ? (
              <p className="rounded-lg bg-muted/40 p-2 text-xs text-muted-foreground" data-testid="resumable-note">
                تُحفظ المستندات على حسابك المؤقت فور اختيارها، فلا تضيع عند إعادة تحميل الصفحة أو انقطاع الاتصال، ولا تُرسل مرة ثانية عند إرسال الطلب.
              </p>
            ) : null}
            {needsGuarantor && !loadingRequirements && !requirementsError ? (
              <p role="status" aria-live="polite" className="text-sm font-semibold text-foreground" data-testid="required-documents-progress">
                المستندات المطلوبة: {documentSlots.filter(slot => slot.requirement.required && (resumable ? slot.entries?.some(entry => entry.status === "uploaded") : slot.files.length > 0)).length} من {documentSlots.filter(slot => slot.requirement.required).length} مكتملة
              </p>
            ) : null}
            {documentsNotice ? (
              <p role="alert" className="rounded-lg border border-destructive/40 p-2 text-xs font-semibold text-destructive" data-testid="documents-notice">{documentsNotice}</p>
            ) : null}
            {orphanEntries.length > 0 ? (
              <div className="rounded-xl border border-destructive/40 p-3" data-testid="orphan-docs">
                <p className="text-xs font-bold text-destructive">مستندات محفوظة لمسافر غير ظاهر الآن (الاسم محذوف). أزلها قبل الإرسال حتى لا تُنسب لأحد خطأً:</p>
                <ul className="mt-1 flex flex-col gap-1">
                  {orphanEntries.map(({ key, entry }) => (
                    <li key={entry.localId} className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate">{entry.name}</span>
                      <button type="button" onClick={() => void removeDraftEntry(key, entry)} className="font-bold text-destructive">إزالة</button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {!loadingRequirements && answerSlots.length > 0 ? (
              <div className="flex flex-col gap-3 rounded-xl border border-border/70 p-3">
                <p className="text-xs text-muted-foreground">أكمل المعلومات المميزة بالنجمة للمتابعة.</p>
                {answerSlots.map((requirement) => (
                  <div key={requirement.id} className="flex flex-col gap-1.5">
                    <label className="text-sm font-semibold text-foreground" htmlFor={`answer-${requirement.id}`}>
                      {requirement.name}
                      {requirement.required ? (
                        <span className="ms-1 text-xs font-bold text-destructive">*</span>
                      ) : (
                        <span className="ms-1 text-xs font-normal text-muted-foreground">(اختياري)</span>
                      )}
                    </label>
                    {requirement.description ? (
                      <p className="text-xs text-muted-foreground">{requirement.description}</p>
                    ) : null}
                    {requirement.type === "SELECT" ? (
                      <select
                        id={`answer-${requirement.id}`}
                        value={answers[requirement.id] ?? ""}
                        onChange={(e) => setAnswers((prev) => ({ ...prev, [requirement.id]: e.target.value }))}
                        className="rounded-xl border border-border bg-background px-4 py-2.5 text-sm outline-none transition focus:border-primary"
                      >
                        <option value="">اختر...</option>
                        {(requirement.options ?? []).map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    ) : requirement.type === "YES_NO" ? (
                      <div className="flex gap-2">
                        {(["YES", "NO"] as const).map((value) => (
                          <button
                            key={value}
                            type="button"
                            onClick={() => setAnswers((prev) => ({ ...prev, [requirement.id]: value }))}
                            className={`min-h-10 flex-1 rounded-xl border px-4 text-sm font-semibold transition ${
                              answers[requirement.id] === value
                                ? "border-primary bg-primary/10 text-primary dark:text-secondary"
                                : "border-border text-muted-foreground"
                            }`}
                          >
                            {value === "YES" ? "نعم" : "لا"}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <input
                        id={`answer-${requirement.id}`}
                        type={requirement.type === "NUMBER" ? "number" : requirement.type === "DATE" ? "date" : "text"}
                        min={requirement.attachmentType === "tasheel_preferred_date" ? new Date().toISOString().slice(0, 10) : undefined}
                        value={answers[requirement.id] ?? ""}
                        onChange={(e) => setAnswers((prev) => ({ ...prev, [requirement.id]: e.target.value }))}
                        className="rounded-xl border border-border bg-background px-4 py-2.5 text-sm outline-none transition focus:border-primary"
                      />
                    )}
                  </div>
                ))}
              </div>
            ) : null}
            {requirementsError ? <p role="alert" className="text-sm text-destructive">{requirementsError}</p> : null}
            {loadingRequirements ? (
              <div className="flex justify-center py-6">
                <Loader2 className="size-6 animate-spin text-primary" />
              </div>
            ) : (
              <>
                {/* Each traveler's own documents (e.g. their passport copy) are
                    grouped under their own name so it's never ambiguous whose
                    file is whose — the fix for documents silently being shared
                    across travelers. */}
                {filledTravelers.map((traveler, travelerIndex) => {
                  const slotsForTraveler = documentSlots.filter((slot) => slot.travelerIndex === travelerIndex);
                  if (slotsForTraveler.length === 0) return null;
                  return (
                    <div
                      key={`traveler-documents-${travelerIndex}`}
                      className="flex flex-col gap-3 rounded-2xl border border-primary/25 bg-primary/[0.03] p-3"
                    >
                      <h3 className="text-sm font-bold text-foreground">
                        {travelerOrdinalLabel(travelerIndex)}
                        <span className="ms-1.5 font-normal text-muted-foreground">— {traveler.fullName}</span>
                      </h3>
                      <div className="flex flex-col gap-3">{slotsForTraveler.map((slot) => renderDocumentSlot(slot))}</div>
                    </div>
                  );
                })}

                {(() => {
                  const generalSlots = documentSlots.filter((slot) => slot.travelerIndex === null);
                  if (generalSlots.length === 0) return null;
                  const hasTravelerGroups = documentSlots.some((slot) => slot.travelerIndex !== null);
                  return (
                    <div className="flex flex-col gap-3">
                      {hasTravelerGroups ? (
                        <h3 className="text-sm font-bold text-foreground">مستندات عامة</h3>
                      ) : null}
                      {generalSlots.map((slot) => renderDocumentSlot(slot))}
                    </div>
                  );
                })()}
              </>
            )}
            {!loadingRequirements && documentSlots.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا توجد مستندات مطلوبة مسبقًا لهذه الخدمة.</p>
            ) : null}
          </div>
          {endsStep("documents") ? (
          <StepNav
            onBack={() => setStep((s) => s - 1)}
            onNext={() => setStep((s) => s + 1)}
            nextDisabled={!canGoNext()}
          />
          ) : null}
        </StepShell>
      ) : null}

      {shows("review") ? (
        <StepShell title="مراجعة الطلب" description="تأكد من صحة بياناتك قبل الإرسال.">
          <div className="flex flex-col gap-4 text-sm">
            {umrahFlow && selectedPackage ? (
              <div className="rounded-xl border border-border/70 p-4" data-testid="review-package">
                <ReviewHeading title="الباقة" onEdit={() => goToSection("select")} />
                <div className="mt-2 flex flex-col gap-1 text-muted-foreground">
                  <span className="font-semibold text-foreground">{(umrahKind ? umrahOwnName(selectedPackage) || UMRAH_KIND_LABELS[umrahKind] : "") || selectedPackage.name}</span>
                  {umrahPackageDetails(selectedPackage.features).included.length ? (
                    <span>يشمل: {umrahPackageDetails(selectedPackage.features).included.join("، ")}</span>
                  ) : null}
                </div>
              </div>
            ) : null}
            <div className="rounded-xl border border-border/70 p-4">
              {umrahFlow ? <ReviewHeading title="بيانات العميل" onEdit={() => goToSection("customer")} /> : <span className="font-bold text-foreground">بيانات العميل</span>}
              <div className="mt-2 flex flex-col gap-1 text-muted-foreground">
                <span>{name}</span>
                <span dir="ltr">{phone}</span>
                {email ? <span>{email}</span> : null}
                {needsGuarantor ? (
                  <span data-testid="review-guarantor-phone">
                    هاتف الضامن: <span dir="ltr">{guarantorPhone}</span>
                  </span>
                ) : null}
                {needsGuarantor
                  ? guarantors.map((guarantor, gi) => (
                      <span key={gi} data-testid={`review-guarantor-${gi}`}>
                        {guarantorLabel(gi)} — هاتف <span dir="ltr">{gi === 0 ? guarantorPhone : guarantor.phone}</span> — {guarantorCounts[gi] ?? 0} معتمرين
                      </span>
                    ))
                  : null}
                {needsGuarantor && extraContactPhone.trim() ? (
                  <span>
                    جهة اتصال إضافية: {extraContactName.trim() ? `${extraContactName.trim()} — ` : ""}
                    <span dir="ltr">{extraContactPhone}</span>
                  </span>
                ) : null}
              </div>
            </div>
            <div className="rounded-xl border border-border/70 p-4">
              {umrahFlow ? <ReviewHeading title="المعتمرون والسفر" onEdit={() => goToSection("details")} /> : <span className="font-bold text-foreground">تفاصيل الرحلة</span>}
              <div className="mt-2 flex flex-col gap-1 text-muted-foreground">
                {travelDate ? (
                  <span data-testid="review-travel-date">
                    {needsGuarantor ? `تاريخ السفر المفضل (مبدئي، ليس حجزًا مؤكدًا): ${travelDate}` : `تاريخ السفر المتوقع: ${travelDate}`}
                  </span>
                ) : null}
                <span>عدد المسافرين: {travelerCount}</span>
                {travelers
                  .filter((t) => t.fullName.trim())
                  .map((t, i) => (
                    <span key={i}>— {t.fullName}</span>
                  ))}
                {notes ? <span>ملاحظات: {notes}</span> : null}
              </div>
            </div>
            <div className="rounded-xl border border-accent/40 bg-accent/5 p-4">
              <span className="font-bold text-foreground">التكلفة</span>
              <div className="mt-2 flex flex-col gap-1.5">
                {fixedPrice && selectedPriceItem ? (
                  <>
                    {priceUnits > 1 ? (
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>سعر الفرد × {priceUnits}</span>
                        <span dir="ltr">
                          {Number(selectedPriceItem.basePrice).toLocaleString("en-US")} {selectedPriceItem.currency}
                        </span>
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-muted-foreground">الإجمالي النهائي</span>
                      <span className="font-bold text-foreground" dir="ltr" data-testid="fixed-total">
                        {fixedPrice.total.toLocaleString("en-US", { maximumFractionDigits: 2 })} {fixedPrice.currency}
                      </span>
                    </div>
                    {fixedSdg ? (
                      <div className="flex items-center justify-between text-xs text-muted-foreground" data-testid="fixed-total-sdg">
                        <span>ما يعادل بالجنيه السوداني</span>
                        <span dir="ltr">{fixedSdg}</span>
                      </div>
                    ) : fixedPrice.currency !== "SDG" ? (
                      <p className="text-sm font-semibold text-foreground">المقابل بالجنيه السوداني غير متاح حاليًا؛ الدفع بالعملة الظاهرة.</p>
                    ) : null}
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      سعر ثابت معتمد من الإدارة، بلا عرض سعر لاحق.
                      {selectedPriceItem.paymentAfterDocumentReview
                        ? " تُفتح خطوة الدفع بعد اعتماد مستنداتك، بالسعر نفسه."
                        : " بعد التأكيد تنتقل مباشرة إلى الدفع: بيانات الحساب ورفع إشعار التحويل."}
                    </p>
                    <label className="mt-2 flex items-start gap-2 text-sm font-semibold text-foreground">
                      <input
                        type="checkbox"
                        className="mt-1 size-4 accent-primary"
                        checked={priceConfirmed}
                        onChange={(e) => setPriceConfirmed(e.target.checked)}
                        data-testid="confirm-fixed-total"
                      />
                      <span>
                        أؤكد الإجمالي النهائي{" "}
                        <span dir="ltr">
                          {fixedPrice.total.toLocaleString("en-US", { maximumFractionDigits: 2 })} {fixedPrice.currency}
                        </span>{" "}
                        وعملته
                      </span>
                    </label>
                  </>
                ) : hasPublishedPrice && selectedPriceItem ? (
                  <>
                    {estimateUnits > 1 ? (
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>سعر الفرد</span>
                        <span dir="ltr">
                          {Number(selectedPriceItem.basePrice).toLocaleString("en-US")} {selectedPriceItem.currency}
                        </span>
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-muted-foreground">{estimateUnits > 1 ? "الإجمالي التقديري" : "السعر"}</span>
                      <span className="font-bold text-foreground" dir="ltr">
                        {(Number(selectedPriceItem.basePrice) * estimateUnits).toLocaleString("en-US")}{" "}
                        {selectedPriceItem.currency}
                      </span>
                    </div>
                    {selectedPriceItem.currency !== "SDG" && selectedPriceItem.priceSdg != null ? (
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>السعر التقريبي بالجنيه</span>
                        <span dir="ltr">
                          يعادل تقريبًا {Math.round(selectedPriceItem.priceSdg * estimateUnits).toLocaleString("en-US")} ج.س
                        </span>
                      </div>
                    ) : null}
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      السعر المعروض تقديري من تسعير الإدارة الحالي، والمبلغ النهائي يصلك في عرض سعر بعد مراجعة طلبك.
                    </p>
                  </>
                ) : (
                  <span className="text-sm text-muted-foreground">يتم تحديد التكلفة بعد مراجعة الطلب</span>
                )}
              </div>
            </div>
            <div className="rounded-xl border border-border/70 p-4">
              <span className="font-bold text-foreground">المستندات</span>
              <div className="mt-2 flex flex-col gap-1 text-muted-foreground">
                {documentSlots.length === 0 ? (
                  <span>لا توجد مستندات</span>
                ) : (
                  documentSlots.map((slot) => (
                    <span key={slot.key}>
                      {slotLabel(slot)}
                      : {slotCount(slot) > 0 ? `تم إرفاق ${slotCount(slot)}` : "لم يُرفق بعد"}
                    </span>
                  ))
                )}
              </div>
            </div>
          </div>

          {submitError ? (
            <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-600 dark:text-red-400">
              {submitError}
            </p>
          ) : null}

          <div className="mt-8 flex items-center justify-between gap-3">
            <Button type="button" variant="outline" onClick={() => setStep((s) => s - 1)} disabled={submitting}>
              <ChevronRight className="size-4" />
              السابق
            </Button>
            <Button type="button" variant="gold" onClick={handleSubmit} disabled={submitting || Boolean(fixedPrice && !priceConfirmed)}>
              {submitting ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              {submitting ? "جارٍ الإرسال..." : fixedPrice && !selectedPriceItem?.paymentAfterDocumentReview ? "تأكيد ومتابعة إلى الدفع" : "إرسال الطلب"}
            </Button>
          </div>
        </StepShell>
      ) : null}
      </div>
      </div>

      <div className="mt-6 border-t border-border pt-4 text-center">
        <a
          href={`https://wa.me/${siteConfig.whatsapp}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs font-semibold text-muted-foreground hover:text-primary hover:underline"
        >
          تفضّل التواصل المباشر؟ راسلنا عبر واتساب
        </a>
      </div>
    </div>
  );
}


// A package option on the selection step: its type (visa only / flights /
// sea), the price (exact for a fixed price, per pilgrim or per request; a
// "from" figure for a quoted one), the SDG equivalent only from the agency's
// active exchange rate, and short lists of what is and is not included.
function PackageOptionDetails({ item, hideFeatures = false }: { item: PublicService; hideFeatures?: boolean }) {
  const details = umrahPackageDetails(item.features);
  const umrah = ["UMRAH_PACKAGE", "umrah", "umrah_package"].includes(item.category);
  const { included, excluded } = details;
  const kind = umrah ? details.kind : null;
  const price = Number(item.basePrice);
  const fixed = item.pricingMode === "FIXED" && price > 0;
  const perTraveler = item.priceUnit === "PER_TRAVELER";
  return (
    <div className="mt-2 flex flex-col gap-1.5 text-xs" data-testid="package-option-details">
      {kind && !hideFeatures ? (
        <span className="w-fit rounded-full bg-primary/10 px-2.5 py-0.5 font-bold text-primary" data-testid="package-kind">
          {UMRAH_KIND_LABELS[kind]}
        </span>
      ) : null}
      {fixed ? (
        <span className="font-bold text-foreground" data-testid="package-price">
          السعر: <span dir="ltr">{price.toLocaleString("en-US")} {item.currency}</span>
          {perTraveler ? umrah ? " للمعتمر" : " للمسافر" : " للطلب"}
        </span>
      ) : umrah && price > 0 && item.pricingMode !== "FIXED" ? (
        <span className="text-muted-foreground">
          {/* The phrase stays right-to-left; only the amount is isolated as LTR. */}
          يبدأ من <span dir="ltr">{price.toLocaleString("en-US")} {item.currency}</span>
        </span>
      ) : <span className="text-muted-foreground">{item.pricingMode === "FIXED" ? "السعر غير متاح حاليًا" : "السعر بعد مراجعة الطلب"}</span>}
      {price > 0 && (fixed || umrah) && item.currency !== "SDG" ? (
        item.priceSdg != null ? (
          <span className="font-bold text-primary dark:text-secondary" data-testid="package-price-sdg">
            يعادل {Math.round(item.priceSdg).toLocaleString("en-US")} جنيه سوداني
          </span>
        ) : fixed ? (
          <span className="text-muted-foreground" data-testid="package-price-sdg">المقابل بالجنيه السوداني غير متاح حاليًا</span>
        ) : null
      ) : null}
      {!hideFeatures && included.length ? (
        <span className="text-foreground/80" data-testid="package-included">
          يشمل: {included.join("، ")}
        </span>
      ) : null}
      {!hideFeatures && excluded.length ? (
        <span className="text-muted-foreground" data-testid="package-excluded">
          لا يشمل: {excluded.join("، ")}
        </span>
      ) : null}
    </div>
  );
}

function UmrahIncludedDisclosure({ item }: { item: PublicService }) {
  const { kind, included, excluded } = umrahPackageDetails(item.features);
  return <details className="nx-package-disclosure border-t border-border">
    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 font-bold text-primary dark:text-secondary">الخدمات المشمولة <span className="nx-expand-arrow" aria-hidden="true">⌄</span></summary>
    <div className="grid gap-2 px-4 pb-4 text-sm">
      {included.length ? <ul className="list-disc space-y-1 ps-6" data-testid="package-included">{included.map((text, index) => <li key={index}>{text}</li>)}</ul> : <p>تُعرض الخدمات عند اعتماد تفاصيل الباقة.</p>}
      {excluded.length ? <p className="text-muted-foreground" data-testid="package-excluded">لا يشمل: {excluded.join("، ")}</p> : null}
      {kind === "VISA_ONLY" ? <p>يمكنك حجز تذكرة من الوكالة اختياريًا بعد صدور التأشيرة.</p> : null}
    </div>
  </details>;
}
