import { applicationForm } from "../application-forms/application-forms.js";
import prisma from "../../config/database.js";
import { buildPaginationMeta } from "../../utils/pagination.js";
import { pricingConfigError } from "../contact-request-pricing/fixed-price.js";
import { getCurrencyRates } from "../flights/flights.service.js";
import { ensureUmrahGuarantorRequirement, isUmrahServiceCategory } from "../requirements/umrah-guarantor.js";
import { ensureUmrahPassportRequirement } from "../requirements/umrah-passport.js";

async function withSdgEquivalent(items) {
  const rates = await getCurrencyRates();
  return items.map((item) => {
    const currency = String(item.currency || "SDG").toUpperCase();
    const fxRateToSdg = currency === "SDG" ? 1 : Number(rates[currency] || 0) || null;
    return {
      ...item,
      fxRateToSdg,
      priceSdg: fxRateToSdg ? Number(item.basePrice) * fxRateToSdg : null,
    };
  });
}

export async function listServices({ page, limit, skip }) {
  const [data, total] = await Promise.all([
    prisma.service.findMany({
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
      skip,
      take: limit,
    }),
    prisma.service.count(),
  ]);

  return { data, meta: buildPaginationMeta(page, limit, total) };
}

export async function getServiceById(id) {
  return prisma.service.findUnique({ where: { id } });
}

// Backs the public Service Intake wizard (web/): active services + visa
// types only, with a narrow field set (no internal metadata like
// createdAt) — deliberately not the same shape as the staff listServices()
// above, which is auth-gated and returns full rows. updatedAt IS exposed
// (unlike createdAt) because it doubles as the cache-busting version for
// this service's hero/motion media URLs (see web/src/lib/service-hero-
// media.ts) — deriving it from this same already-fetched record, instead of
// a second call to the independently-cached /site-assets list, is what
// keeps a fresh upload from racing two separate revalidate windows.
const PUBLIC_SERVICE_SELECT = {
  id: true,
  code: true,
  name: true,
  updatedAt: true,
  category: true,
  description: true,
  basePrice: true,
  currency: true,
  iconKey: true,
  imageKey: true,
  heroImageKey: true,
  heroImageMobileKey: true,
  motionEnabled: true,
  motionVideoKey: true,
  features: true,
  processingTime: true,  // What the customer surfaces need to show a fixed total or "price by
  // quote" (contact-request-pricing/fixed-price.js).
  pricingMode: true,
  priceUnit: true,
  paymentAfterDocumentReview: true,
  // Umrah package details (dates, duration, terms). No seat counter: the
  // owner decided (2026-12-14) that requests are never held or refused on an
  // unapproved seat count; the Service seats columns are left unused.
  durationDays: true,
  departureDate: true,
  returnDate: true,
  terms: true,
};

const PUBLIC_VISA_TYPE_SELECT = {
  id: true,
  code: true,
  name: true,
  nameEn: true,
  country: true,
  description: true,
  basePrice: true,
  currency: true,
  serviceId: true,
  type: true,
  processingTime: true,
  stayDuration: true,
  validity: true,
  entryType: true,
  category: true,  // What the customer surfaces need to show a fixed total or "price by
  // quote" (contact-request-pricing/fixed-price.js).
  pricingMode: true,
  priceUnit: true,
  paymentAfterDocumentReview: true,
};

// visaCategory (VISA_TYPE_CATEGORIES — INTERNATIONAL/UMRAH/FAMILY_VISIT/
// OTHER) narrows the visaTypes half of the catalog server-side, e.g. the
// public "International Visas" section requests only
// ?visaCategory=INTERNATIONAL so Umrah/Family Visit visa types are never
// present in the response to begin with — no frontend filtering involved.
// `services` is unaffected; it has its own, unrelated `category` field.
export async function listPublicPackages() {
  const packages = await prisma.service.findMany({
    // Keep legacy production packages visible while the dedicated
    // UMRAH_PACKAGE catalog is populated through the admin manager.
    where: { active: true, category: { in: ["package", "UMRAH_PACKAGE"] } },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: PUBLIC_SERVICE_SELECT,
  });
  return withSdgEquivalent(packages);
}

export async function listPublicCatalog({ visaCategory } = {}) {
  const [services, visaTypes] = await Promise.all([
    prisma.service.findMany({
      where: { active: true, category: { not: "UMRAH_PACKAGE" } },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: PUBLIC_SERVICE_SELECT,
    }),
    prisma.visaType.findMany({
      where: { active: true, ...(visaCategory ? { category: visaCategory } : {}) },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: PUBLIC_VISA_TYPE_SELECT,
    }),
  ]);

  const [pricedServices, pricedVisaTypes] = await Promise.all([
    withSdgEquivalent(services),
    withSdgEquivalent(visaTypes),
  ]);
  // applicationForm: applied for through its own server-described form.
  return { services: pricedServices, visaTypes: pricedVisaTypes.map((visa) => ({ ...visa, applicationForm: Boolean(applicationForm(visa.code)) })) };
}

export async function createService(data) {
  // An Umrah package inherits the guarantor-residence requirement in the
  // same transaction (requirements/umrah-guarantor.js).
  return prisma.$transaction(async (tx) => {
    const created = await tx.service.create({ data: serviceCreateData(data) });
    if (isUmrahServiceCategory(created.category)) {
      await ensureUmrahGuarantorRequirement(tx, created.id);
      await ensureUmrahPassportRequirement(tx, created.id);
    }
    return created;
  });
}

function serviceCreateData(data) {
  return {
    code: data.code,
    name: data.name,
    category: data.category,
    description: data.description || null,
    basePrice: data.basePrice,
    currency: data.currency || "SAR",
    active: typeof data.active === "boolean" ? data.active : true,
    sortOrder: data.sortOrder ?? 0,
    iconKey: data.iconKey || null,
    motionEnabled: typeof data.motionEnabled === "boolean" ? data.motionEnabled : false,
    features: data.features ?? undefined,
    processingTime: data.processingTime || null,
    pricingMode: data.pricingMode || "QUOTE",
    priceUnit: data.priceUnit || "PER_REQUEST",
    paymentAfterDocumentReview: Boolean(data.paymentAfterDocumentReview),
    ...packageDetails(data),
  };
}

// Package details as stored: days → dates, "" → null; only fields sent.
function packageDetails(data) {
  const day = (value) => (value === undefined ? undefined : value ? new Date(`${value}T00:00:00.000Z`) : null);
  const out = {};
  if (data.durationDays !== undefined) out.durationDays = data.durationDays ?? null;
  if (data.departureDate !== undefined) out.departureDate = day(data.departureDate);
  if (data.returnDate !== undefined) out.returnDate = day(data.returnDate);
  if (data.terms !== undefined) out.terms = data.terms || null;
  return out;
}

function packageDetailsError(merged) {
  if (merged.departureDate && merged.returnDate && new Date(merged.returnDate) < new Date(merged.departureDate)) return "تاريخ العودة قبل تاريخ المغادرة.";
  return null;
}

// A service is "in use" once a customer request or an order references it
// (AUDIT-00 G-07). Its code then never changes and it is never hard
// deleted: existing requests keep the procedure they were created with.
async function serviceInUse(tx, id) {
  const [requests, orderItems] = await Promise.all([
    tx.contactRequest.count({ where: { serviceId: id } }),
    tx.orderItem.count({ where: { serviceId: id } }),
  ]);
  return requests + orderItems > 0;
}

// Locks the service row for the rest of the transaction. A request being
// inserted holds a key-share lock on it (foreign key), so a delete or code
// change waits for that insert and then sees it.
async function lockService(tx, id) {
  const rows = await tx.$queryRaw`SELECT id FROM "Service" WHERE id = ${id} FOR UPDATE`;
  return rows.length > 0;
}

export async function updateService(id, data) {
  return prisma.$transaction(async (tx) => {
    if (!(await lockService(tx, id))) return null;
    const existing = await tx.service.findUnique({ where: { id } });
    if (data.code !== undefined && data.code !== existing.code && (await serviceInUse(tx, id))) {
      return { error: "CODE_IN_USE" };
    }
    // Checked on the locked row merged with the change, so two concurrent
    // edits (one to FIXED, one to price 0) cannot together leave FIXED at 0.
    const pricingError = pricingConfigError({ ...existing, ...data });
    if (pricingError) return { error: "INVALID_PRICING", message: pricingError };
    const { durationDays, departureDate, returnDate, terms, ...rest } = data;
    const details = packageDetails({ durationDays, departureDate, returnDate, terms });
    const detailsError = packageDetailsError({ ...existing, ...details });
    if (detailsError) return { error: "INVALID_PACKAGE_DETAILS", message: detailsError };
    const updated = await tx.service.update({ where: { id }, data: { ...rest, ...details } });
    // Moved into an Umrah category: inherit the guarantor residence too.
    if (isUmrahServiceCategory(updated.category) && !isUmrahServiceCategory(existing.category)) {
      await ensureUmrahGuarantorRequirement(tx, id);
      await ensureUmrahPassportRequirement(tx, id);
    }
    return updated;
  });
}

// A service used by any request or order is deactivated instead of
// deleted (requests used to lose their service through onDelete: SetNull).
// Returns { service, previous, deactivated } or null (previous = the row
// before the change, for the audit).
export async function deleteService(id) {
  return prisma.$transaction(async (tx) => {
    if (!(await lockService(tx, id))) return null;
    const existing = await tx.service.findUnique({ where: { id } });
    if (await serviceInUse(tx, id)) {
      return { service: await tx.service.update({ where: { id }, data: { active: false } }), previous: existing, deactivated: true };
    }
    await tx.service.delete({ where: { id } });
    return { service: existing, previous: existing, deactivated: false };
  });
}

export async function setServiceImageKey(id, imageKey) {
  const existing = await prisma.service.findUnique({ where: { id } });
  if (!existing) return null;
  return prisma.service.update({ where: { id }, data: { imageKey } });
}

// Shared by the hero-image/hero-image-mobile/motion-video upload endpoints
// below — each just writes its own SiteAsset key into a different column,
// so one field-parameterized setter replaces three near-identical copies.
export async function setServiceMediaKey(id, field, key) {
  const existing = await prisma.service.findUnique({ where: { id } });
  if (!existing) return null;
  return prisma.service.update({ where: { id }, data: { [field]: key } });
}

// Assigns sortOrder = position in the given id list, so admins can drag
// services into a new order (same reorder-by-explicit-list shape as
// homepage sections, just applied to the whole set in one call instead of
// one PATCH per row).
export async function reorderServices(orderedIds) {
  const existingCount = await prisma.service.count({ where: { id: { in: orderedIds } } });
  if (existingCount !== orderedIds.length) return null;

  await prisma.$transaction(
    orderedIds.map((id, index) => prisma.service.update({ where: { id }, data: { sortOrder: index } })),
  );

  return prisma.service.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }] });
}

