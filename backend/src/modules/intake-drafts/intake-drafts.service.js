import crypto from "crypto";
import { DuplicateActiveRequest, guardDuplicateActive } from "../contact-requests/duplicate-guard.js";
import { validateEgyptClearanceDraft } from "./egypt-clearance-draft.js";
import fs from "fs";
import path from "path";
import prisma from "../../config/database.js";
import { logActivity } from "../../utils/activityLog.js";
import { normalizePhone } from "../../utils/phone.js";
import { pendingConfirmationCreate } from "../customer-messages/customer-messages.service.js";
import { checkDocumentType } from "../document-recognition/document-type.js";
import { maybeRunPassportOcr } from "../passport-ocr/passport-ocr.service.js";
import { getPublicChecklist } from "../requirements/requirements.service.js";
import { validateUmrahPassports } from "../requirements/umrah-passport.js";
import { validateServiceIntakeProfile } from "../requirements/service-intake-profiles.js";
import { isUmrahServiceCategory } from "../requirements/umrah-guarantor.js";
import { openLinkedFlightInquiry } from "../egypt-clearance/linked-flight.service.js";
import { resolveEgyptTicket } from "../egypt-clearance/egypt-ticket-option.js";
import { applicationForm } from "../application-forms/application-forms.js";
import { applyEgyptEntryMode, egyptVariantBookingError, resolveEgyptRoute } from "../egypt-clearance/egypt-clearance-variants.js";
import { buildUmrahPackageSnapshot, resolveUmrahContacts, resolveUmrahTravel } from "../umrah/umrah-packages.js";
import { checkPermitLinks, attachGuarantorsAtSubmission, GuarantorLimitError, submissionGuarantors } from "../umrah/umrah-guarantors.js";
import { announceNewContactRequest } from "../contact-requests/contact-requests.service.js";
import { CONTACT_REQUEST_DOCUMENT_DIR, generateUniqueFilename, saveBufferToDirectory } from "../../middleware/upload.middleware.js";
import { resolveStoredUploadPath } from "../../config/uploadRoot.js";
import { hasDuplicatePassport } from "../case-intelligence/case-intelligence.service.js";
import { resolveSubmissionPricing } from "../contact-request-pricing/fixed-price.js";
import { isFeatureEnabled } from "../feature-flags/feature-flags.service.js";
import { SERVICE_CATEGORY_FEATURE_FLAGS } from "../feature-flags/feature-flags.constants.js";

// Smart Case Operations — Release B (server-side intake drafts). The
// authoritative pre-submission state for an in-progress intake, so a weak
// connection can't lose a half-finished application. See schema.prisma's
// IntakeDraft comment for why this is deliberately not a ContactRequest
// row in a DRAFT status.

// How long an abandoned draft stays resumable. Long enough that a customer
// can come back the next day for a document they had to go fetch, short
// enough that unfinished personal data isn't kept indefinitely.
const DRAFT_TTL_DAYS = 30;

// The token is the anonymous customer's ONLY credential for their draft, so
// it comes from crypto random bytes — never a cuid or anything derived from
// row identity/time, which an attacker could enumerate or predict.
function generateDraftToken() {
  return crypto.randomBytes(32).toString("base64url");
}

// Only a hash of the token is stored for new drafts, so a database read
// (backup, SQL console) cannot be replayed as a draft credential. The token
// is high-entropy random, so an unsalted SHA-256 is sufficient.
export function hashDraftToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

// Matches a hashed draft, or a legacy one still holding its plaintext token.
function tokenWhere(token) {
  if (typeof token !== "string" || !token || token.length > 200) return { id: "__invalid__" };
  return { OR: [{ tokenHash: hashDraftToken(token) }, { token }] };
}

// A legacy draft found by plaintext gets its hash recorded (best effort);
// the plaintext stays until an approved cleanup clears it.
function backfillHash(draft, token) {
  if (draft && draft.tokenHash === null) {
    prisma.intakeDraft.updateMany({ where: { id: draft.id, tokenHash: null }, data: { tokenHash: hashDraftToken(token) } }).catch(() => {});
  }
}

function draftExpiry() {
  return new Date(Date.now() + DRAFT_TTL_DAYS * 24 * 60 * 60 * 1000);
}

// Everything the wizard needs to rehydrate itself, and nothing else — the
// token is never echoed back in a fetch response (the caller already has
// it; not repeating it keeps it out of any response logging).
const DRAFT_PUBLIC_SELECT = {
  id: true,
  serviceKind: true,
  serviceId: true,
  visaTypeId: true,
  step: true,
  name: true,
  phone: true,
  email: true,
  travelerCount: true,
  notes: true,
  answers: true,
  travelers: true,
  // document id -> index of the traveler it belongs to (the wizard restores slots from it)
  documentTravelerRefs: true,
  submittedContactRequestId: true,
  expiresAt: true,
  updatedAt: true,
  documents: {
    where: { supersededAt: null },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      label: true,
      fileName: true,
      mimeType: true,
      sizeBytes: true,
      requirementId: true,
      travelerId: true,
      ocrResult: true,
      createdAt: true,
    },
  },
};

export async function createDraft(data, organizationId = "org_nasaem_default") {
  const token = generateDraftToken();

  const draft = await prisma.intakeDraft.create({
    data: {
      tokenHash: hashDraftToken(token),
      organizationId,
      serviceKind: data.serviceKind || null,
      serviceId: data.serviceId || null,
      visaTypeId: data.visaTypeId || null,
      expiresAt: draftExpiry(),
    },
    select: DRAFT_PUBLIC_SELECT,
  });

  logActivity({ action: "INTAKE_DRAFT_CREATED", entity: "IntakeDraft", entityId: draft.id, organizationId });

  return { draft, token };
}

// A draft is only ever reachable by its own token — never by id, and never
// listed. Submitted drafts remain readable only during their validity;
// expiry revokes read access as well as mutation access.
export async function getDraftByToken(token) {
  const draft = await prisma.intakeDraft.findFirst({ where: tokenWhere(token), select: { ...DRAFT_PUBLIC_SELECT, tokenHash: true } });
  if (draft) backfillHash(draft, token);
  if (draft) delete draft.tokenHash;
  if (draft && draft.expiresAt <= new Date()) return { error: "EXPIRED" };
  return draft;
}

async function findMutableDraft(token) {
  const draft = await prisma.intakeDraft.findFirst({
    where: tokenWhere(token),
    select: { tokenHash: true, id: true, organizationId: true, submittedContactRequestId: true, expiresAt: true, serviceId: true, visaTypeId: true },
  });

  if (!draft) return { error: "NOT_FOUND" };
  backfillHash(draft, token);
  if (draft.submittedContactRequestId) return { error: "ALREADY_SUBMITTED" };
  if (draft.expiresAt <= new Date()) return { error: "EXPIRED" };
  return { draft };
}

// Autosave. Only the fields actually sent are written (the wizard sends
// partial state as the customer moves), and every save pushes the expiry
// out so an actively-used draft never times out mid-application.
export async function updateDraft(token, data) {
  const found = await findMutableDraft(token);
  if (found.error) return found;

  const updated = await prisma.intakeDraft.update({
    where: { id: found.draft.id },
    data: {
      ...(data.serviceKind !== undefined ? { serviceKind: data.serviceKind || null } : {}),
      ...(data.serviceId !== undefined ? { serviceId: data.serviceId || null } : {}),
      ...(data.visaTypeId !== undefined ? { visaTypeId: data.visaTypeId || null } : {}),
      ...(data.step !== undefined ? { step: data.step } : {}),
      ...(data.name !== undefined ? { name: data.name || null } : {}),
      ...(data.email !== undefined ? { email: data.email || null } : {}),
      ...(data.travelerCount !== undefined ? { travelerCount: data.travelerCount } : {}),
      ...(data.notes !== undefined ? { notes: data.notes || null } : {}),
      ...(data.answers !== undefined ? { answers: data.answers } : {}),
      ...(data.travelers !== undefined ? { travelers: data.travelers } : {}),
      // phoneNormalized is derived, never accepted from the client — it's
      // what lets an OTP-verified customer recover this draft later, so it
      // must always match the phone actually stored on it.
      ...(data.phone !== undefined
        ? { phone: data.phone || null, phoneNormalized: data.phone ? normalizePhone(data.phone) : null }
        : {}),
      expiresAt: draftExpiry(),
    },
    select: DRAFT_PUBLIC_SELECT,
  });

  return { draft: updated };
}

// Resilient uploads (Release B): a document is uploaded and stored the
// moment the customer picks it, against the draft rather than a
// ContactRequest that doesn't exist yet — so a failed upload retries on its
// own without touching the rest of the application, and a lost connection
// never costs the files already sent. Reuses the exact same storage path
// convention, requirement validation and passport OCR as every other
// upload path in this codebase (see contact-request-documents.service.js).
export async function addDraftDocument(token, { label, file, requirementId, travelerIndex, guarantorIndex }) {
  const found = await findMutableDraft(token);
  if (found.error) return found;
  const draft = found.draft;

  let requirement = null;
  if (requirementId) {
    requirement = await prisma.visaRequirement.findUnique({ where: { id: requirementId } });

    // Same cross-scope rule the submitted-request upload path enforces: a
    // requirement must belong to whichever service/visa type this draft is
    // actually for.
    const belongsToDraft =
      requirement &&
      ((requirement.visaTypeId && requirement.visaTypeId === draft.visaTypeId) ||
        (requirement.serviceId && requirement.serviceId === draft.serviceId));
    if (!belongsToDraft) return { error: "REQUIREMENT_NOT_FOUND" };

    if (requirement.allowedMimeTypes.length > 0 && !requirement.allowedMimeTypes.includes(file.mimetype)) {
      return {
        error: "INVALID_MIME",
        details: {
          receivedMimeType: file.mimetype,
          allowedMimeTypes: requirement.allowedMimeTypes,
          fileName: file.originalname
        }
      };
    }
    if (requirement.maxSizeBytes && file.size > requirement.maxSizeBytes) {
      return { error: "FILE_TOO_LARGE", details: { maxSizeBytes: requirement.maxSizeBytes } };
    }

  }

  const travelerRef = travelerIndex === undefined || travelerIndex === null || travelerIndex === "" ? null : String(travelerIndex);
  // Per-guarantor file: kept in the same refs map under a "g:" key (resolved at submit).
  const guarantorRefValue = requirement?.scope === "GUARANTOR"
    ? String(guarantorIndex === undefined || guarantorIndex === null || guarantorIndex === "" ? 0 : guarantorIndex)
    : null;

  const typeCheck = await checkDocumentType(requirement, file);
  if (typeCheck.refusal) return { refusal: { status: 422, ...typeCheck.refusal } };
  const ocrResult = await maybeRunPassportOcr(requirement, file);

  let storagePath;
  if (file.buffer) {
    const filename = generateUniqueFilename(file.originalname);
    saveBufferToDirectory(file.buffer, CONTACT_REQUEST_DOCUMENT_DIR, filename);
    storagePath = path.join("contact-request-documents", filename);
  } else {
    storagePath = path.join("contact-request-documents", file.filename);
  }

  // One transaction under a row lock on the draft (U-04/U-05): uploads of the
  // same draft run one after another, so the file count (per pilgrim for a
  // per-traveler requirement) and the document→traveler map are read and
  // written against the same state. A draft submitted or expired while the
  // file was being received refuses the file instead of losing it.
  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "IntakeDraft" WHERE id = ${draft.id} FOR UPDATE`;
    const fresh = await tx.intakeDraft.findUnique({ where: { id: draft.id }, select: { submittedContactRequestId: true, expiresAt: true, documentTravelerRefs: true } });
    if (fresh.submittedContactRequestId) return { error: "ALREADY_SUBMITTED" };
    if (fresh.expiresAt <= new Date()) return { error: "EXPIRED" };
    const refs = fresh.documentTravelerRefs || {};

    if (requirement) {
      const siblings = await tx.contactRequestDocument.findMany({ where: { draftId: draft.id, requirementId, supersededAt: null }, select: { id: true } });
      const perTraveler = requirement.scope === "TRAVELER";
      const perGuarantor = requirement.scope === "GUARANTOR";
      const existingCount = perTraveler ? siblings.filter((doc) => (refs[doc.id] ?? null) === travelerRef).length
        : perGuarantor ? siblings.filter((doc) => (refs[`g:${doc.id}`] ?? "0") === guarantorRefValue).length
          : siblings.length;
      if (existingCount >= requirement.maxFiles) {
        return { error: "MAX_FILES_REACHED", details: { maxFiles: requirement.maxFiles } };
      }
    }

    const created = await tx.contactRequestDocument.create({
    data: {
      draftId: draft.id,
      label,
      requirementId: requirementId || null,
      // Left null on purpose: ContactRequestDocument.travelerId is a real FK
      // and this draft's Traveler rows don't exist yet. Which traveler owns
      // this document is recorded as an index in the draft's
      // documentTravelerRefs below, and resolved by submitDraft().
      travelerId: null,
      ocrResult: ocrResult ?? undefined,
      documentCheck: typeCheck.check ?? undefined,
      fileName: file.originalname,
      storagePath,
      mimeType: file.mimetype,
      sizeBytes: file.size,
    },
    select: { id: true, label: true, fileName: true, mimeType: true, sizeBytes: true, requirementId: true, ocrResult: true, createdAt: true },
    });

    await tx.intakeDraft.update({
      where: { id: draft.id },
      data: {
        ...(travelerRef !== null || guarantorRefValue !== null ? { documentTravelerRefs: {
          ...refs,
          ...(travelerRef !== null ? { [created.id]: travelerRef } : {}),
          ...(guarantorRefValue !== null ? { [`g:${created.id}`]: guarantorRefValue } : {}),
        } } : {}),
        expiresAt: draftExpiry(),
      },
    });
    return { document: created };
  });

  if (outcome.error) {
    // The file was written before the lock; nothing references it now.
    discardUnreferencedUpload(storagePath);
    return outcome;
  }
  const document = outcome.document;

  logActivity({
    action: "INTAKE_DRAFT_DOCUMENT_UPLOADED",
    entity: "IntakeDraft",
    entityId: draft.id,
    organizationId: draft.organizationId,
  });

  return { document, travelerRef };
}

function discardUnreferencedUpload(storagePath) {
  try {
    fs.unlinkSync(resolveStoredUploadPath(storagePath));
  } catch {
    // Best effort: an orphan file is harmless and found by reconciliation.
  }
}

export async function removeDraftDocument(token, documentId) {
  const found = await findMutableDraft(token);
  if (found.error) return found;

  // Scoped by draftId, never documentId alone — a document id from another
  // draft (or a submitted request) must never be deletable through this token.
  const deleted = await prisma.contactRequestDocument.deleteMany({
    where: { id: documentId, draftId: found.draft.id },
  });

  if (deleted.count === 0) return { error: "DOCUMENT_NOT_FOUND" };
  return { deleted: true };
}

class DraftAlreadySubmitted extends Error {}
class DraftChanged extends Error {}

// DRAFT → SUBMITTED. Creates exactly one ContactRequest from the draft's
// accumulated state, re-points the already-uploaded documents at it (they
// keep their id, file, OCR result and requirement link — nothing is
// re-uploaded), resolves each document's draft traveler index to the real
// Traveler row just created, and marks the draft submitted so it can never
// produce a second request.
//
// Everything runs in one transaction: either the request exists with all
// its travelers and documents attached, or nothing changed and the
// customer's draft is still intact to retry.
export async function submitDraft(token, { submissionKey, message, acceptedTotal, acceptedCurrency, guarantorPhone, guarantors, extraContactName, extraContactPhone, preferredTravelDate, departureCity, arrivalAirport, entryPort, egyptTicketOption, egyptTravelDate } = {}, { customer = null } = {}) {
  const found = await findMutableDraft(token);
  if (found.error) return found;

  const draft = await prisma.intakeDraft.findUnique({
    where: { id: found.draft.id },
    include: { documents: { where: { supersededAt: null } } },
  });

  if (!draft.name || !draft.phone) return { error: "INCOMPLETE_DRAFT" };
  // A draft can outlive a service toggle. Apply the same published-category
  // gate as direct intake before converting it, keeping its data resumable.
  if (draft.serviceId) {
    const service = await prisma.service.findUnique({ where: { id: draft.serviceId }, select: { category: true } });
    const flagKey = service ? SERVICE_CATEGORY_FEATURE_FLAGS[service.category] : null;
    if (flagKey && !(await isFeatureEnabled(flagKey))) return { error: "FEATURE_DISABLED" };
  }
  const egyptValidation = await validateEgyptClearanceDraft(draft);
  if (egyptValidation) return egyptValidation;

  // A key already used by a request that is not this draft's must not be
  // reused (it is unique); nothing is created.
  if (submissionKey) {
    const owner = await prisma.contactRequest.findUnique({ where: { submissionKey }, select: { id: true } });
    if (owner) {
      // Its own draft's request (a concurrent submit won): a repeat, not a clash.
      const current = await prisma.intakeDraft.findUnique({ where: { id: draft.id }, select: { submittedContactRequestId: true } });
      return { error: current?.submittedContactRequestId === owner.id ? "ALREADY_SUBMITTED" : "SUBMISSION_KEY_CONFLICT" };
    }
  }

  const requirementsSnapshot = draft.visaTypeId
    ? await getPublicChecklist({ visaTypeId: draft.visaTypeId })
    : draft.serviceId
      ? await getPublicChecklist({ serviceId: draft.serviceId })
      : null;

  if (draft.serviceId && draft.visaTypeId) {
    const selectedService = await prisma.service.findUnique({ where: { id: draft.serviceId }, select: { category: true } });
    if (isUmrahServiceCategory(selectedService?.category)) return { error: "UMRAH_PACKAGE_SELECTION_INVALID" };
  }

  const travelers = Array.isArray(draft.travelers) ? draft.travelers : [];
  const travelerRefs = draft.documentTravelerRefs || {};
  // Only named travelers are created; keep each one's index in the
  // submitted list so document refs (by that index) find the right person.
  const namedTravelers = travelers.map((traveler, index) => ({ traveler, index })).filter(({ traveler }) => traveler?.fullName);
  if (hasDuplicatePassport(travelers)) return { error: "DUPLICATE_TRAVELER" };
  const positionBySubmittedIndex = new Map(namedTravelers.map(({ index }, position) => [index, position]));

  // Egypt clearance: the variant fixes the entry method (recorded as the
  // answer); a draft claiming the other one is refused.
  let answers = draft.answers;
  let egyptEntryMode = null;
  let egyptRoute = null;
  let egyptTicket = null;
  let intakeCode = null;
  if (draft.visaTypeId) {
    const visaType = await prisma.visaType.findUnique({ where: { id: draft.visaTypeId }, select: { code: true, active: true, pricingMode: true, basePrice: true, currency: true } });
    intakeCode = visaType?.code;
    // Its own form is the only way to apply (application-forms/).
    if (applicationForm(visaType?.code) && !applicationForm(visaType.code).optional) return { error: "APPLICATION_DETAILS_REQUIRED" };
    const unavailable = egyptVariantBookingError(visaType, { acceptedTotal });
    if (unavailable) return unavailable;
    const egypt = applyEgyptEntryMode(visaType?.code, requirementsSnapshot, answers);
    if (egypt.error) return egypt;
    answers = egypt.answers;
    egyptEntryMode = egypt.entryMode || null;
    const route = resolveEgyptRoute(visaType?.code, { departureCity, arrivalAirport, entryPort });
    if (route.error) return route;
    egyptRoute = route.route;
    egyptTicket = resolveEgyptTicket(egyptRoute, { egyptTicketOption, egyptTravelDate, departureCity, arrivalAirport, entryPort });
    if (egyptTicket.error) return egyptTicket;
    if (egyptTicket.withTicket) egyptRoute = egyptTicket.route;
  }

  // Umrah: the guarantor's phone and extra contact (same rule as POST /contact-requests).
  let umrahContacts = null;
  let umrahTravel = null;
  let umrahPackage = null;
  let umrahGuarantors = null;
  if (Array.isArray(guarantors) && guarantors.length && !guarantorPhone) guarantorPhone = guarantors[0]?.phone || "";
  if (draft.serviceId && !draft.visaTypeId) {
    const service = await prisma.service.findUnique({ where: { id: draft.serviceId }, select: { code: true, category: true, features: true } });
    intakeCode = service?.code;
    const umrah = resolveUmrahContacts(service?.category, { guarantorPhone, extraContactName, extraContactPhone });
    if (umrah.error) return umrah;
    umrahContacts = umrah.contacts;
    if (umrahContacts) {
      // Only named travelers are created; their guarantor choice travels with them.
      umrahGuarantors = submissionGuarantors({ guarantors, guarantorPhone }, namedTravelers.map(({ traveler }) => traveler));
      if (umrahGuarantors.error) return umrahGuarantors;
    }
    const travel = resolveUmrahTravel(service?.category, service?.features, preferredTravelDate);
    if (travel.error) return travel;
    umrahTravel = travel.travel;
    // Wizard bookkeeping keys ("__travelDate") are not answers to the checklist.
    if (answers && typeof answers === "object") {
      const cleaned = Object.fromEntries(Object.entries(answers).filter(([key]) => !key.startsWith("__")));
      answers = Object.keys(cleaned).length ? cleaned : null;
    }
    umrahPackage = buildUmrahPackageSnapshot(service?.category, draft.serviceId, service?.features);
  }

  const profileError = validateServiceIntakeProfile(intakeCode, { ...draft, travelers, answers, requirements: requirementsSnapshot });
  if (profileError) return profileError;

  // Same server-side pricing as the app (contact-request-pricing/fixed-price.js):
  // a fixed-price item is recorded as FIXED only when the customer confirmed
  // the total and currency the server recomputes; without a confirmation it
  // is a quote request (reason kept); a mismatch creates nothing (409).
  const pricing = await resolveSubmissionPricing(
    { serviceId: draft.serviceId, visaTypeId: draft.visaTypeId, travelerCount: draft.travelerCount, answers, acceptedTotal, acceptedCurrency },
    { travelers: namedTravelers.length, travelerRows: namedTravelers.map(({ traveler }) => traveler), organizationId: draft.organizationId }
  );
  if (pricing.error) return pricing;

  const passportError = validateUmrahPassports(umrahContacts ? "UMRAH_PACKAGE" : null, {
    travelers, travelerCount: draft.travelerCount, requirements: requirementsSnapshot,
    documents: draft.documents.map(d => ({ requirementId: d.requirementId,
      travelerIndex: travelerRefs[d.id] == null || travelerRefs[d.id] === "" ? null : Number(travelerRefs[d.id]) })),
  });
  if (passportError) return passportError;
  if (umrahGuarantors) {
    const missingPermit = checkPermitLinks(guarantors, requirementsSnapshot,
      draft.documents.map(d => ({ requirementId: d.requirementId, index: travelerRefs[`g:${d.id}`] })));
    if (missingPermit) return missingPermit;
  }

  const contactRequest = await prisma.$transaction(async (tx) => {
    // Same row lock as an upload: a file or autosave that landed after the
    // read above makes this attempt stale. The customer's draft stays intact
    // and the retry sees the new state (U-04), instead of the file being
    // left behind on a draft that is already submitted.
    await tx.$queryRaw`SELECT id FROM "IntakeDraft" WHERE id = ${draft.id} FOR UPDATE`;
    const current = await tx.intakeDraft.findUnique({ where: { id: draft.id }, select: { updatedAt: true, submittedContactRequestId: true } });
    if (current.submittedContactRequestId) throw new DraftAlreadySubmitted();
    if (current.updatedAt.getTime() !== draft.updatedAt.getTime()) throw new DraftChanged();
    const duplicateScope = { organizationId: draft.organizationId, serviceId: draft.serviceId || null, visaTypeId: draft.visaTypeId || null,
      travelEntryDate: egyptTicket?.plan?.entryDate ? new Date(`${egyptTicket.plan.entryDate}T00:00:00.000Z`) : null };
    await guardDuplicateActive(tx, duplicateScope, travelers.map((traveler) => traveler.passportNo));
    const created = await tx.contactRequest.create({
      data: {
        name: draft.name,
        organizationId: draft.organizationId,
        // The authenticated customer who submits it (same as a direct
        // submission); never inferred from the phone number.
        customerId: customer && customer.organizationId === draft.organizationId ? customer.id : null,
        phone: draft.phone,
        phoneNormalized: normalizePhone(draft.phone),
        email: draft.email || null,
        // Written with the request (AUDIT-00 G-13): a crash right after the
        // insert still leaves the confirmations for the reconciler.
        customerMessages: pendingConfirmationCreate(normalizePhone(draft.phone), draft.email),
        serviceId: draft.serviceId || null,
        visaTypeId: draft.visaTypeId || null,
        travelerCount: draft.travelerCount ?? null,
        // The guided intake is always an application for a service.
        requestKind: "SERVICE_APPLICATION",
        submissionKey: submissionKey || null,
        pricingMode: pricing.mode,
        pricingSnapshot: pricing.snapshot ?? undefined,
        ...(pricing.mode === "FIXED" ? { invoice: { create: pricing.invoice }, paymentStatus: "AWAITING_TRANSFER" } : {}),
        intakeData: {
          ...(travelers.length ? { travelers } : {}),
          ...(draft.notes ? { notes: draft.notes } : {}),
          ...(answers ? { answers } : {}),
          ...(egyptEntryMode ? { egyptEntryMode } : {}),
          ...(umrahContacts ? { umrahContacts } : {}),
          ...(umrahTravel ? { umrahTravel } : {}),
          ...(umrahPackage ? { umrahPackage } : {}),
          ...(egyptRoute ? { egyptRoute } : {}),
          ...(egyptTicket?.withTicket ? { egyptFlight: { choice: "REQUEST", updatedAt: new Date().toISOString() }, egyptTravel: egyptTicket.plan } : {}),
        },
        ...(egyptTicket?.plan ? { travelEntryDate: new Date(`${egyptTicket.plan.entryDate}T00:00:00.000Z`) } : {}),
        requirementsSnapshot: requirementsSnapshot && requirementsSnapshot.length ? requirementsSnapshot : undefined,
        message: message || draft.notes || "طلب خدمة عبر نموذج الحجز الإلكتروني",
        travelers: namedTravelers.length
          ? {
              create: namedTravelers
                .map(({ traveler }, index) => ({
                  fullName: traveler.fullName,
                  passportNo: traveler.passportNo || null,
                  nationality: traveler.nationality || null,
                  birthDate: traveler.birthDate ? new Date(traveler.birthDate) : null,
                  gender: traveler.gender || null,
                  isPrimary: Boolean(traveler.isPrimary),
                  passportExpiry: traveler.passportExpiry && !Number.isNaN(new Date(traveler.passportExpiry).getTime()) ? new Date(traveler.passportExpiry) : null,
                  sortOrder: index,
                })),
            }
          : undefined,
      },
      include: { travelers: { orderBy: { sortOrder: "asc" } } },
    });

    // Umrah guarantors and the pilgrims' links (before the files are moved).
    const guarantorIds = umrahGuarantors ? await attachGuarantorsAtSubmission(tx, created, umrahGuarantors, created.travelers) : [];

    for (const document of draft.documents) {
      // A ref is the traveler's index in the submitted list (unnamed ones
      // included); a ref to an unnamed, not created traveler stays unassigned.
      const ref = travelerRefs[document.id];
      const position = ref !== undefined ? positionBySubmittedIndex.get(Number(ref)) : undefined;
      const travelerId = position !== undefined ? created.travelers[position]?.id ?? null : null;

      await tx.contactRequestDocument.update({
        where: { id: document.id },
        data: {
          contactRequestId: created.id, draftId: null, travelerId,
          ...(travelerRefs[`g:${document.id}`] !== undefined && guarantorIds.length
            ? { guarantorId: guarantorIds[Number(travelerRefs[`g:${document.id}`])] ?? null }
            : {}),
        },
      });
    }

    // Claimed only if no other submission got there first (AUDIT-00 G-09):
    // a concurrent submit waits on this row, then finds it taken and rolls
    // back its own request, so one draft makes exactly one request.
    const claimed = await tx.intakeDraft.updateMany({
      where: { id: draft.id, submittedContactRequestId: null },
      data: { submittedContactRequestId: created.id },
    });
    if (claimed.count !== 1) throw new DraftAlreadySubmitted();
    if (duplicateScope.consumedExceptions?.length) {
      await tx.duplicateRequestException.updateMany({ where: { id: { in: duplicateScope.consumedExceptions } }, data: { usedByRequestId: created.id } });
    }

    return created;
  }).catch((error) => {
    if (error instanceof DuplicateActiveRequest) return "DUPLICATE";
    if (error instanceof DraftAlreadySubmitted) return null;
    if (error instanceof DraftChanged) return "CHANGED";
    if (error instanceof GuarantorLimitError) return { guarantorLimit: error.details };
    throw error;
  });
  if (contactRequest === "CHANGED") return { error: "DRAFT_CHANGED" };
  if (contactRequest === "DUPLICATE") return { error: "DUPLICATE_ACTIVE_REQUEST" };
  if (contactRequest?.guarantorLimit) return { error: "GUARANTOR_PILGRIM_LIMIT_ACROSS", details: contactRequest.guarantorLimit };
  if (!contactRequest) return { error: "ALREADY_SUBMITTED" };

  await announceNewContactRequest(contactRequest, { documentCount: draft.documents.length, customerId: contactRequest.customerId || null });

  if (egyptTicket?.withTicket) {
    await openLinkedFlightInquiry(contactRequest.id).catch((error) => console.error("[egypt-flight] inquiry not opened", error?.message));
  }

  return { contactRequest };
}

// The request a draft was submitted as, only when `submissionKey` is the key
// that submission used: the retry of that very submission. A different or
// missing key gets nothing, so the token alone never replays a submission.
export async function findSubmissionByKey(token, submissionKey) {
  if (!submissionKey) return null;
  const draft = await prisma.intakeDraft.findFirst({ where: tokenWhere(token), select: { submittedContactRequestId: true } });
  if (!draft?.submittedContactRequestId) return null;
  const request = await prisma.contactRequest.findUnique({ where: { id: draft.submittedContactRequestId }, select: { id: true, submissionKey: true } });
  return request && request.submissionKey === submissionKey ? { id: request.id } : null;
}

export { findMutableDraft, draftExpiry };
