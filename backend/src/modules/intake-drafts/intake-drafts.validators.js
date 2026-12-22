import { SUPPORTED_CURRENCIES } from "../../utils/enums.js";
import { z } from "zod";

// Smart Case Operations — Release B. Mirrors createContactRequestSchema's
// shapes/limits (contact-requests.validators.js) so a draft can never
// accumulate state the real submission endpoint would reject.

const travelerSchema = z.object({
  fullName: z.string().trim().max(200).optional().or(z.literal("")),
  passportNo: z.string().trim().max(50).optional().or(z.literal("")),
  nationality: z.string().trim().max(100).optional().or(z.literal("")),
  birthDate: z.string().trim().max(30).optional().or(z.literal("")),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]).optional(),
  isPrimary: z.coerce.boolean().optional(),
  passportExpiry: z.string().trim().max(30).optional().or(z.literal("")),
  // Umrah: index into the guarantors sent at submit (optional with one).
  guarantorIndex: z.coerce.number().int().min(0).max(19).optional(),
  // Set once the customer confirms an OCR-extracted identity for this
  // traveler — see the passport-first flow in the wizard. Purely
  // informational; the confirmed values live in the fields above.
  ocrConfirmed: z.coerce.boolean().optional(),
});

export const createDraftSchema = z.object({
  serviceKind: z.enum(["umrah", "visa", "package"]).optional(),
  serviceId: z.string().trim().min(1).max(60).optional().or(z.literal("")),
  visaTypeId: z.string().trim().min(1).max(60).optional().or(z.literal("")),
});

export const updateDraftSchema = z.object({
  serviceKind: z.enum(["umrah", "visa", "package"]).optional(),
  serviceId: z.string().trim().max(60).optional().or(z.literal("")),
  visaTypeId: z.string().trim().max(60).optional().or(z.literal("")),
  step: z.coerce.number().int().min(0).max(20).optional(),
  name: z.string().trim().max(120).optional().or(z.literal("")),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  email: z.string().trim().max(200).optional().or(z.literal("")),
  travelerCount: z.coerce.number().int().positive().max(50).optional(),
  notes: z.string().trim().max(2000).optional().or(z.literal("")),
  answers: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  travelers: z.array(travelerSchema).max(20).optional(),
});

export const addDraftDocumentSchema = z.object({
  label: z.string().trim().min(2, "يرجى تحديد نوع المستند").max(120),
  requirementId: z.string().trim().min(1).max(60).optional(),
  // Index into the draft's own `travelers` array — not a Traveler row id,
  // which doesn't exist until submission (see intake-drafts.service.js).
  travelerIndex: z.coerce.number().int().min(0).max(19).optional(),
  // Umrah: index into the guarantors sent at submit, for a per-guarantor
  // file (residence permit).
  guarantorIndex: z.coerce.number().int().min(0).max(19).optional(),
});

const emptyToUndefined = (value) => (value === "" || value === null ? undefined : value);

export const submitDraftSchema = z.object({
  message: z.string().trim().max(2000).optional().or(z.literal("")),
  // Fixed-price items: the total and currency the customer confirmed on the
  // review step; recomputed and compared server-side
  // (contact-request-pricing/fixed-price.js).
  acceptedTotal: z.preprocess(emptyToUndefined, z.coerce.number().nonnegative().max(1_000_000_000).optional()),
  acceptedCurrency: z.preprocess(emptyToUndefined, z.enum(SUPPORTED_CURRENCIES).optional()),
  // Optional client key that makes a retry of this submission (lost response,
  // reload) return the request the first attempt created. Without it a repeat
  // is refused with 409 ALREADY_SUBMITTED, as before.
  submissionKey: z.string().trim().regex(/^[A-Za-z0-9-]{16,64}$/, "submissionKey غير صالح").optional(),
  // Umrah only (umrah/umrah-packages.js).
  guarantorPhone: z.string().trim().max(30).optional().or(z.literal("")),
  // Umrah guarantors (umrah/umrah-guarantors.js); without them guarantorPhone
  // makes one guarantor.
  guarantors: z.array(z.object({
    fullName: z.string().trim().max(200).optional().or(z.literal("")),
    phone: z.string().trim().max(30).optional().or(z.literal("")),
    iqamaNumber: z.string().trim().max(30).optional().or(z.literal("")),
    iqamaExpiry: z.string().trim().max(30).optional().or(z.literal("")),
  })).max(20).optional(),
  extraContactName: z.string().trim().max(120).optional().or(z.literal("")),
  extraContactPhone: z.string().trim().max(30).optional().or(z.literal("")),
  // Umrah only: the preferred travel date (YYYY-MM-DD, provisional; required
  // for flight/sea packages, see umrah-packages.js resolveUmrahTravel).
  preferredTravelDate: z.string().trim().max(20).optional().or(z.literal("")),
  // Egypt clearance variants (egypt-clearance-variants.js resolveEgyptRoute):
  // by air the departure city and arrival airport, over land the entry point.
  departureCity: z.string().trim().max(120).optional().or(z.literal("")),
  arrivalAirport: z.string().trim().max(120).optional().or(z.literal("")),
  entryPort: z.string().trim().max(120).optional().or(z.literal("")),
  // The approval alone or with a ticket (egypt-ticket-option.js).
  egyptTicketOption: z.enum(["APPROVAL_ONLY", "WITH_TICKET"]).optional().or(z.literal("")),
  egyptTravelDate: z.string().trim().max(20).optional().or(z.literal("")),
});
