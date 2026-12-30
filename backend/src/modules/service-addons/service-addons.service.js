// A paid extra on a request that is already paid (emergency circular, a missed
// appointment, a change fee …). It is its own small request linked to the
// first one, at a fixed price the customer accepted, so it goes through the
// same payment, review, reconciliation and invoice as everything else. When
// its payment is confirmed it closes and its effect on the parent is written
// in the same transaction.
import { addonKind, registerAddon } from "./addon-kinds.js";
import { sdgSnapshot } from "../finance/fx-snapshot.js";
import { sameMoney } from "../../utils/money.js";
import { priceLines } from "../contact-request-pricing/fixed-price.js";
import { pendingConfirmationCreate } from "../customer-messages/customer-messages.service.js";
import { auditInTransaction } from "../contact-request-workflow/workflow-lock.js";

const kindOf = (linkKind) => String(linkKind || "").split(":")[0];
export const isAddon = (request) => Boolean(addonKind(kindOf(request?.linkKind)));

/** The addon of this kind on a request (latest reference), from its linked requests. */
export function addonOf(request, kind, ref = null) {
  return (request?.linkedRequests || []).filter((linked) => (ref ? linked.linkKind === `${kind}:${ref}` : kindOf(linked.linkKind) === kind)).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0] || null;
}

/**
 * Inside the parent's lock. Without `lines` it is opened for a quote. `accepted` is the total the customer was shown: a
 * different one opens nothing. The same reference twice returns the first.
 */
export async function openAddon(tx, parent, { kind, ref = null, label, currency, lines, accepted = null, details = {} }) {
  const linkKind = ref ? `${kind}:${ref}` : kind;
  const existing = await tx.contactRequest.findFirst({ where: { parentRequestId: parent.id, linkKind }, select: { id: true, paymentStatus: true } });
  if (existing) return { addon: existing, created: false };
  const price = lines ? priceLines({ currency, lines }) : null;
  if (accepted && price && (!sameMoney(accepted.total, price.total) || accepted.currency !== currency)) {
    return { refusal: { status: 409, code: "PRICE_CHANGED", message: "تغيّرت الرسوم منذ عرضها. راجع المبلغ الجديد ثم أكّد.", details: { total: price.total, currency } } };
  }
  const now = new Date();
  // No price yet: the agency quotes it, and nothing can be paid before.
  const pricing = lines ? {
      pricingMode: "FIXED", pricingSnapshot: { mode: "FIXED", source: "ADDON", addon: kind, lines: price.lines, total: Number(price.total), currency, acceptedAt: now.toISOString() },
      invoice: { create: { amount: price.total, currency, ...(await sdgSnapshot(currency, price.total)), lines: price.lines, description: label, status: "APPROVED", decidedAt: now } },
      paymentStatus: "AWAITING_TRANSFER",
  } : { pricingMode: "QUOTE" };
  const addon = await tx.contactRequest.create({
    data: {
      organizationId: parent.organizationId, customerId: parent.customerId, assignedUserId: parent.assignedUserId,
      name: parent.name, phone: parent.phone, phoneNormalized: parent.phoneNormalized, email: parent.email,
      service: label, message: `${label} — مرتبط بالطلب ${parent.id}.`, requestKind: "SERVICE_APPLICATION", travelerCount: Math.max(1, parent.travelers?.length || 1),
      parentRequestId: parent.id, linkKind, intakeData: { linkedFrom: parent.id, addon: kind, ...details },
      ...pricing,
      customerMessages: pendingConfirmationCreate(parent.phoneNormalized, parent.email),
    },
    select: { id: true, paymentStatus: true },
  });
  await auditInTransaction(tx, { action: "SERVICE_ADDON_OPENED", entityId: parent.id, organizationId: parent.organizationId, newValue: { addonId: addon.id, kind, ref, total: price?.total ?? null, currency: price ? currency : null } });
  return { addon, created: true };
}

/** The reason for an unpaid extra is gone (e.g. the trip moved): close it. */
export async function cancelUnpaidAddons(tx, parentId, kind, { keepRef, onlyRef, now = new Date() }) {
  return tx.contactRequest.updateMany({
    where: { parentRequestId: parentId, linkKind: onlyRef ? `${kind}:${onlyRef}` : { startsWith: `${kind}:`, not: `${kind}:${keepRef}` }, paymentStatus: "AWAITING_TRANSFER", status: { not: "CLOSED" } },
    data: { status: "CLOSED", outcome: "CANCELLED", closedAt: now },
  });
}

/** Called by the payment confirmation, in its transaction, for every request. */
export async function settleAddon(tx, addon, { now, userId }) {
  const definition = addonKind(kindOf(addon.linkKind));
  if (!definition || !addon.parentRequestId) return null;
  await tx.$queryRaw`SELECT id FROM "ContactRequest" WHERE id = ${addon.parentRequestId} FOR UPDATE`;
  const parent = await tx.contactRequest.findUnique({ where: { id: addon.parentRequestId }, include: { travelers: true, visaType: { select: { code: true } } } });
  await definition.onPaid?.({ tx, addon, parent, now, userId });
  if (!definition.keepOpen) await tx.contactRequest.update({ where: { id: addon.id }, data: { status: "CLOSED", outcome: "COMPLETED", closedAt: now } });
  await auditInTransaction(tx, { userId, action: "SERVICE_ADDON_PAID", entityId: parent.id, organizationId: parent.organizationId, newValue: { addonId: addon.id, kind: kindOf(addon.linkKind) } });
  return { label: addon.service || definition.label, message: definition.paidMessage || "سُجّلت الرسوم على طلبك.", parent };
}

export { registerAddon };
