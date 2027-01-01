// Umrah guarantors: the Saudi residents whose residence permit (iqama)
// sponsors the request's pilgrims.
//
// Rules (owner brief, 2026-12-13), enforced here on the server for every path
// that creates or changes them (public intake, draft submit, staff and
// customer edits):
//   - an Umrah package request has at least one guarantor;
//   - each pilgrim belongs to exactly one guarantor of the SAME request;
//   - at most MAX_PILGRIMS_PER_GUARANTOR pilgrims per guarantor;
//   - the iqama number (10 digits, starting with 2) is unique within the
//     request; its expiry, when given, is not in the past;
//   - changes are allowed only before the request is locked (payment
//     confirmed, execution started, or closed).
// Concurrent edits are serialized by locking the ContactRequest row
// (lockRequest) before reading the current assignment, so two requests can
// never together push a guarantor past the limit.

export const MAX_PILGRIMS_PER_GUARANTOR = 7;
export const MAX_GUARANTORS = 20;

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const toLatinDigits = (value) =>
  String(value ?? "").replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) & 0xf) % 10));

/** "2 123-456 789" / Arabic-Indic digits → "2123456789", or null when invalid. */
export function normalizeIqama(value) {
  const digits = toLatinDigits(value).replace(/[\s-]/g, "");
  return /^2\d{9}$/.test(digits) ? digits : null;
}

/** Shown in lists and logs: the last four digits only. */
export function maskIqama(value) {
  if (!value) return null;
  return `••••••${String(value).slice(-4)}`;
}

const PHONE_PATTERN = /^\+?[0-9][0-9\s-]{5,19}$/;

function parseDate(value) {
  if (value === undefined || value === null || value === "") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function startOfToday(now) {
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  return day;
}

/**
 * Validates and normalizes a guarantor list plus the pilgrim → guarantor
 * assignment. `travelers[i].guarantorIndex` (or `guarantorKey`) points into
 * `guarantors`; with a single guarantor it may be omitted.
 *
 * Returns { guarantors, assignment } (assignment[i] = guarantor index of
 * traveler i) or { error, details }.
 */
export function validateGuarantors(guarantors, travelers, { now = new Date(), requireIqama = true } = {}) {
  const list = Array.isArray(guarantors) ? guarantors : [];
  if (list.length === 0) return { error: "GUARANTOR_REQUIRED" };
  if (list.length > MAX_GUARANTORS) return { error: "GUARANTOR_LIMIT_EXCEEDED", details: { maxGuarantors: MAX_GUARANTORS } };

  const normalized = [];
  const seen = new Map();
  for (let index = 0; index < list.length; index += 1) {
    const g = list[index] || {};
    const rawIqama = g.iqamaNumber == null ? "" : String(g.iqamaNumber).trim();
    const iqamaNumber = rawIqama ? normalizeIqama(rawIqama) : null;
    if (rawIqama && !iqamaNumber) return { error: "IQAMA_NUMBER_INVALID", details: { guarantorIndex: index } };
    if (!iqamaNumber && requireIqama) return { error: "IQAMA_NUMBER_REQUIRED", details: { guarantorIndex: index } };
    if (iqamaNumber) {
      if (seen.has(iqamaNumber)) return { error: "IQAMA_NUMBER_DUPLICATE", details: { guarantorIndex: index, duplicateOf: seen.get(iqamaNumber) } };
      seen.set(iqamaNumber, index);
    }
    const iqamaExpiry = parseDate(g.iqamaExpiry);
    if (iqamaExpiry === undefined) return { error: "IQAMA_EXPIRY_INVALID", details: { guarantorIndex: index } };
    if (iqamaExpiry && iqamaExpiry < startOfToday(now)) return { error: "IQAMA_EXPIRED", details: { guarantorIndex: index } };
    const phone = typeof g.phone === "string" ? g.phone.trim() : "";
    if (phone && !PHONE_PATTERN.test(phone)) return { error: "GUARANTOR_PHONE_INVALID", details: { guarantorIndex: index } };
    const fullName = typeof g.fullName === "string" ? g.fullName.trim().slice(0, 200) : "";
    normalized.push({
      ...(g.id ? { id: String(g.id) } : {}),
      fullName: fullName || null,
      phone: phone || null,
      iqamaNumber,
      iqamaExpiry,
      sortOrder: index,
    });
  }

  const people = Array.isArray(travelers) ? travelers : [];
  const assignment = [];
  const counts = new Array(normalized.length).fill(0);
  for (let i = 0; i < people.length; i += 1) {
    const raw = people[i]?.guarantorIndex;
    let index;
    if (raw === undefined || raw === null || raw === "") {
      if (normalized.length !== 1) return { error: "GUARANTOR_NOT_SELECTED", details: { travelerIndex: i } };
      index = 0;
    } else {
      index = Number(raw);
    }
    if (!Number.isInteger(index) || index < 0 || index >= normalized.length) {
      return { error: "GUARANTOR_NOT_FOUND", details: { travelerIndex: i } };
    }
    counts[index] += 1;
    if (counts[index] > MAX_PILGRIMS_PER_GUARANTOR) {
      return { error: "GUARANTOR_PILGRIM_LIMIT", details: { guarantorIndex: index, max: MAX_PILGRIMS_PER_GUARANTOR } };
    }
    assignment.push(index);
  }
  return { guarantors: normalized, assignment };
}

/**
 * The guarantor list of an Umrah submission: the structured `guarantors`
 * field, or — for clients that only send the single guarantorPhone (the
 * installed Android app and older website builds) — one guarantor holding
 * that phone, with the iqama number left for staff to complete.
 */
export function submissionGuarantors(data, travelers) {
  const structured = Array.isArray(data.guarantors) && data.guarantors.length > 0;
  if (structured) {
    // Customers attach the permit. Staff can complete verified identity fields later.
    const checked = validateGuarantors(data.guarantors, travelers, { requireIqama: false });
    if (checked.error) return checked;
    const index = checked.guarantors.findIndex(g => !g.phone || g.phone.replace(/\D/g, "").length < 6);
    if (index >= 0) return { error: "GUARANTOR_PHONE_INVALID", details: { guarantorIndex: index } };
    return checked;
  }
  return validateGuarantors([{ phone: data.guarantorPhone }], travelers, { requireIqama: false });
}

/** Locked once the money or the work has started, or the request is closed. */
export function guarantorsLocked(request) {
  return Boolean(
    request.paymentStatus === "CONFIRMED" || request.executionStartedAt || request.status === "CLOSED"
  );
}

export async function lockRequest(tx, contactRequestId) {
  await tx.$queryRaw`SELECT id FROM "ContactRequest" WHERE id = ${contactRequestId} FOR UPDATE`;
}

/** What staff and the customer see of a guarantor (full number: they own it). */
export function guarantorView(guarantor, travelers = []) {
  return {
    id: guarantor.id,
    fullName: guarantor.fullName,
    phone: guarantor.phone,
    iqamaNumber: guarantor.iqamaNumber,
    iqamaExpiry: guarantor.iqamaExpiry,
    sortOrder: guarantor.sortOrder,
    pilgrimCount: travelers.filter((t) => t.guarantorId === guarantor.id).length,
    maxPilgrims: MAX_PILGRIMS_PER_GUARANTOR,
    missing: [
      ...(guarantor.iqamaNumber ? [] : ["iqamaNumber"]),
      ...(guarantor.iqamaExpiry ? [] : ["iqamaExpiry"]),
    ],
  };
}

/**
 * Replaces a request's guarantors and the pilgrim assignment in one locked
 * transaction. `input.guarantors[]` (existing ones carry their id),
 * `input.assignments` = { [travelerId]: guarantorIndex }. Guarantors left out
 * are removed only if no current file belongs to them.
 */
export async function replaceGuarantors(db, contactRequestId, input, { actor = null, now = new Date() } = {}) {
  return db.$transaction(async (tx) => {
    await lockRequest(tx, contactRequestId);
    const request = await tx.contactRequest.findUnique({
      where: { id: contactRequestId },
      select: {
        id: true, organizationId: true, status: true, paymentStatus: true, executionStartedAt: true,
        travelers: { select: { id: true, guarantorId: true }, orderBy: { sortOrder: "asc" } },
        guarantors: { select: { id: true, fullName: true, phone: true, iqamaNumber: true, iqamaExpiry: true, sortOrder: true } },
      },
    });
    if (!request) return { error: "NOT_FOUND" };
    if (guarantorsLocked(request)) return { error: "UMRAH_GUARANTORS_LOCKED" };

    const existingIds = new Set(request.guarantors.map((g) => g.id));
    for (const g of input.guarantors || []) {
      if (g?.id && !existingIds.has(String(g.id))) return { error: "GUARANTOR_NOT_FOUND" };
    }
    const assignments = input.assignments || {};
    const travelerIds = new Set(request.travelers.map((t) => t.id));
    for (const travelerId of Object.keys(assignments)) {
      if (!travelerIds.has(travelerId)) return { error: "TRAVELER_NOT_FOUND" };
    }
    // Each traveler: the requested guarantor index, else its current one.
    const indexById = new Map((input.guarantors || []).map((g, i) => [g?.id ? String(g.id) : `new:${i}`, i]));
    const travelers = request.travelers.map((t) => {
      if (Object.prototype.hasOwnProperty.call(assignments, t.id)) return { guarantorIndex: assignments[t.id] };
      return { guarantorIndex: t.guarantorId && indexById.has(t.guarantorId) ? indexById.get(t.guarantorId) : null };
    });
    // A guarantor whose residence permit is on file is never dropped silently.
    const keep = new Set((input.guarantors || []).filter((g) => g?.id).map((g) => String(g.id)));
    const removed = request.guarantors.filter((g) => !keep.has(g.id)).map((g) => g.id);
    if (removed.length) {
      const files = await tx.contactRequestDocument.count({ where: { guarantorId: { in: removed }, supersededAt: null } });
      if (files > 0) return { error: "GUARANTOR_HAS_DOCUMENTS" };
    }
    const checked = validateGuarantors(input.guarantors, travelers, { now });
    if (checked.error) return checked;
    const over = await checkGuarantorLoad(tx, { organizationId: request.organizationId, contactRequestId, loads: loadsOf(checked.guarantors, checked.assignment) });
    if (over) return { error: "GUARANTOR_PILGRIM_LIMIT_ACROSS", details: over };

    // Free the iqama numbers first so a swap between two guarantors does not
    // trip the unique index mid-update.
    await tx.umrahGuarantor.updateMany({ where: { contactRequestId }, data: { iqamaNumber: null } });
    const ids = [];
    for (const g of checked.guarantors) {
      const data = { fullName: g.fullName, phone: g.phone, iqamaNumber: g.iqamaNumber, iqamaExpiry: g.iqamaExpiry, sortOrder: g.sortOrder };
      const row = g.id
        ? await tx.umrahGuarantor.update({ where: { id: g.id }, data })
        : await tx.umrahGuarantor.create({ data: { ...data, contactRequestId, organizationId: request.organizationId } });
      ids.push(row.id);
    }
    for (let i = 0; i < request.travelers.length; i += 1) {
      const guarantorId = ids[checked.assignment[i]];
      if (request.travelers[i].guarantorId !== guarantorId) {
        await tx.traveler.update({ where: { id: request.travelers[i].id }, data: { guarantorId } });
      }
    }
    if (removed.length) await tx.umrahGuarantor.deleteMany({ where: { id: { in: removed } } });

    const after = await tx.umrahGuarantor.findMany({ where: { contactRequestId }, orderBy: { sortOrder: "asc" } });
    const travelersAfter = await tx.traveler.findMany({ where: { contactRequestId }, select: { id: true, guarantorId: true } });
    const summary = (rows) => rows.map((g) => ({ id: g.id, iqama: maskIqama(g.iqamaNumber), expiry: g.iqamaExpiry, phone: g.phone ? "set" : null }));
    await tx.activityLog.create({
      data: {
        userId: actor?.type === "USER" ? actor.id : null,
        organizationId: request.organizationId,
        action: "UMRAH_GUARANTORS_UPDATED",
        entity: "ContactRequest",
        entityId: contactRequestId,
        oldValue: { guarantors: summary(request.guarantors), assignment: request.travelers.map((t) => [t.id, t.guarantorId]) },
        newValue: { by: actor?.type || "USER", guarantors: summary(after), assignment: travelersAfter.map((t) => [t.id, t.guarantorId]) },
      },
    });
    return { guarantors: after.map((g) => guarantorView(g, travelersAfter)) };
  });
}

// ---- The seven-pilgrim limit across requests (owner review 2026-12-14)
//
// A guarantor (one iqama number) covers at most seven pilgrims across all of
// the organization's open (not closed) requests, not only within one request.
// Each check takes a transaction-scoped advisory lock per iqama number (in a
// fixed order, so two requests sharing guarantors cannot deadlock): two
// simultaneous submissions for the same guarantor are counted one after the
// other, and the second sees the first's pilgrims. Guarantors without an
// iqama number (older requests) cannot be matched and are not counted.

export class GuarantorLimitError extends Error {
  constructor(details) { super("GUARANTOR_PILGRIM_LIMIT_ACROSS"); this.details = details; }
}

/**
 * `loads`: [{ iqamaNumber, pilgrims }] this request would put on each guarantor.
 * Returns null when every guarantor stays within the limit, otherwise the
 * first problem { iqama (masked), otherRequests, adding, max }.
 */
export async function checkGuarantorLoad(tx, { organizationId, contactRequestId = null, loads }) {
  const byIqama = new Map();
  for (const load of loads || []) {
    if (!load?.iqamaNumber || !load.pilgrims) continue;
    byIqama.set(load.iqamaNumber, (byIqama.get(load.iqamaNumber) || 0) + load.pilgrims);
  }
  const iqamas = [...byIqama.keys()].sort();
  for (const iqama of iqamas) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`umrah-guarantor:${organizationId}:${iqama}`}, 0))`;
  }
  for (const iqama of iqamas) {
    const otherRequests = await tx.traveler.count({
      where: {
        guarantor: { organizationId, iqamaNumber: iqama },
        ...(contactRequestId ? { contactRequestId: { not: contactRequestId } } : {}),
        contactRequest: { status: { not: "CLOSED" } },
      },
    });
    const adding = byIqama.get(iqama);
    if (otherRequests + adding > MAX_PILGRIMS_PER_GUARANTOR) {
      return { iqama: maskIqama(iqama), otherRequests, adding, max: MAX_PILGRIMS_PER_GUARANTOR };
    }
  }
  return null;
}

function loadsOf(guarantors, assignment) {
  const counts = new Array(guarantors.length).fill(0);
  for (const index of assignment || []) if (index !== undefined && index !== null && counts[index] !== undefined) counts[index] += 1;
  return guarantors.map((g, i) => ({ iqamaNumber: g.iqamaNumber || null, pilgrims: counts[i] }));
}

/**
 * At submission (direct or from a draft), inside the request's creation
 * transaction: creates the validated guarantors, links each created pilgrim
 * (createdTravelers[i] ↔ assignment[i]) and each per-guarantor file.
 * `fileGuarantorIndex(documentId)` gives a file's guarantor index or null.
 */
export async function attachGuarantorsAtSubmission(tx, request, { guarantors, assignment }, createdTravelers, documents = [], fileGuarantorIndex = () => null) {
  // Across the organization's open requests (throws: the whole submission rolls back).
  const over = await checkGuarantorLoad(tx, { organizationId: request.organizationId, contactRequestId: request.id, loads: loadsOf(guarantors, assignment) });
  if (over) throw new GuarantorLimitError(over);
  const ids = [];
  for (const g of guarantors) {
    const row = await tx.umrahGuarantor.create({
      data: {
        contactRequestId: request.id, organizationId: request.organizationId,
        fullName: g.fullName, phone: g.phone, iqamaNumber: g.iqamaNumber, iqamaExpiry: g.iqamaExpiry, sortOrder: g.sortOrder,
      },
    });
    ids.push(row.id);
  }
  for (let i = 0; i < createdTravelers.length; i += 1) {
    const index = assignment[i];
    if (index === undefined) continue;
    await tx.traveler.update({ where: { id: createdTravelers[i].id }, data: { guarantorId: ids[index] } });
  }
  for (const document of documents) {
    const index = fileGuarantorIndex(document);
    if (index === null || index === undefined) continue;
    if (!ids[index]) continue;
    await tx.contactRequestDocument.update({ where: { id: document.id }, data: { guarantorId: ids[index] } });
  }
  return ids;
}

/** "" / null → null; otherwise an integer index or NaN (refused by the caller). */
export function guarantorRef(value) {
  if (value === undefined || value === null || value === "") return null;
  return Number(value);
}

// Arabic answers for every refusal above (shared by the intake, draft,
// customer and staff endpoints).
export const GUARANTOR_ERROR_MESSAGES = Object.freeze({
  GUARANTOR_PERMIT_REQUIRED: "أرفق صورة إقامة لكل ضامن.",
  GUARANTOR_REQUIRED: "أضف ضامنًا واحدًا على الأقل لطلب العمرة.",
  GUARANTOR_LIMIT_EXCEEDED: `عدد الضامنين أكبر من المسموح (${MAX_GUARANTORS}).`,
  GUARANTOR_PILGRIM_LIMIT: `لا يمكن ربط أكثر من ${MAX_PILGRIMS_PER_GUARANTOR} معتمرين بضامن واحد. أضف ضامنًا آخر أو انقل بعض المعتمرين إليه.`,
  GUARANTOR_PILGRIM_LIMIT_ACROSS: `هذا الضامن مرتبط بمعتمرين في طلبات أخرى مفتوحة، ولا يمكن أن يتجاوز مجموعهم ${MAX_PILGRIMS_PER_GUARANTOR}. أضف ضامنًا آخر.`,
  GUARANTOR_NOT_SELECTED: "اختر الضامن لكل معتمر.",
  GUARANTOR_NOT_FOUND: "الضامن المختار لا يتبع هذا الطلب.",
  GUARANTOR_PHONE_INVALID: "رقم هاتف الضامن غير صحيح.",
  GUARANTOR_HAS_DOCUMENTS: "لا يمكن حذف ضامن مرفوعة له إقامة. انقل المعتمرين فقط أو تواصل مع الوكالة.",
  IQAMA_NUMBER_REQUIRED: "أدخل رقم إقامة كل ضامن.",
  IQAMA_NUMBER_INVALID: "رقم الإقامة يجب أن يكون 10 أرقام ويبدأ بالرقم 2.",
  IQAMA_NUMBER_DUPLICATE: "رقم الإقامة مكرر لضامنين في نفس الطلب.",
  IQAMA_EXPIRY_INVALID: "تاريخ انتهاء الإقامة غير صحيح.",
  IQAMA_EXPIRED: "إقامة الضامن منتهية. أدخل إقامة سارية أو ضامنًا آخر.",
  UMRAH_GUARANTORS_LOCKED: "لا يمكن تعديل الضامنين بعد تأكيد الدفع أو بدء تنفيذ الطلب. تواصل مع الوكالة.",
  TRAVELER_NOT_FOUND: "هذا المعتمر لا يتبع هذا الطلب.",
});

// Phone-only customer intake must retain a permit for each guarantor.
// Existing clients without structured guarantors keep their legacy flow.
export function checkPermitLinks(rows, requirements, files) {
  if (!rows?.length) return null;
  const ids = new Set((requirements || []).filter(r => r.scope === "GUARANTOR").map(r => r.id));
  const linked = new Set(files.filter(f => ids.has(f.requirementId)).map(f => guarantorRef(f.index)));
  const index = rows.findIndex((row, i) => !row.iqamaNumber?.trim() && !linked.has(i));
  return index < 0 ? null : { error: "GUARANTOR_PERMIT_REQUIRED", details: { guarantorIndex: index } };
}
