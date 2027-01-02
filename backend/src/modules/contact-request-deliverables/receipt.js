// Customer receipt of final files (audit OPS-04). Stages, each from its own
// evidence and never inferred from another:
//   GENERATED           uploaded by staff, not yet published (draft)
//   SENT                published: visible and downloadable for the customer
//   DOWNLOADED          the customer's session downloaded it (technical)
//   CUSTOMER_CONFIRMED  the customer pressed «استلمت» themselves
// What an employee reports (e.g. the Egypt approval delivery log) stays a
// separate record and never sets CUSTOMER_CONFIRMED.
import prisma from "../../config/database.js";
import { createNotification } from "../../utils/notifications.js";

export function deliverableStage(d) {
  if (!d?.publishedAt) return "GENERATED";
  if (d.customerConfirmedAt) return "CUSTOMER_CONFIRMED";
  if (d.firstDownloadedAt) return "DOWNLOADED";
  return "SENT";
}

export async function markCustomerDownload(deliverableId) {
  await prisma.contactRequestDeliverable.updateMany({ where: { id: deliverableId, firstDownloadedAt: null, publishedAt: { not: null } }, data: { firstDownloadedAt: new Date() } })
    .catch((error) => console.error("[receipt] download not recorded", error?.message));
}

/** scope: a where fragment that proves the customer owns the request. */
export async function confirmReceipt(scope, contactRequestId, deliverableId, via) {
  const request = await prisma.contactRequest.findFirst({ where: { id: contactRequestId, ...scope }, select: { id: true, organizationId: true, assignedUserId: true, name: true } });
  if (!request) return { status: 404 };
  const file = await prisma.contactRequestDeliverable.findFirst({ where: { id: deliverableId, contactRequestId, publishedAt: { not: null }, supersededAt: null } });
  if (!file) return { status: 404 };
  if (file.customerConfirmedAt) return { status: 200, data: { stage: deliverableStage(file), customerConfirmedAt: file.customerConfirmedAt } };
  const now = new Date();
  const claimed = await prisma.contactRequestDeliverable.updateMany({ where: { id: file.id, customerConfirmedAt: null },
    data: { customerConfirmedAt: now, customerConfirmedVia: via, firstDownloadedAt: file.firstDownloadedAt || undefined } });
  if (claimed.count) {
    await prisma.activityLog.create({ data: { organizationId: request.organizationId, entity: "ContactRequest", entityId: request.id,
      action: "DELIVERABLE_RECEIPT_CONFIRMED", newValue: { deliverableId: file.id, via } } });
    if (request.assignedUserId) await createNotification({ userId: request.assignedUserId, contactRequestId: request.id, type: "DELIVERABLE_RECEIPT_CONFIRMED",
      title: "أكد العميل استلام الملف", message: `أكد ${request.name} استلام «${file.label}»` }).catch(() => {});
  }
  const after = await prisma.contactRequestDeliverable.findUnique({ where: { id: file.id } });
  return { status: 200, data: { stage: deliverableStage(after), customerConfirmedAt: after.customerConfirmedAt } };
}
