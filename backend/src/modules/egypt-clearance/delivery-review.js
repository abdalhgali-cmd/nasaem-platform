import prisma from "../../config/database.js";
import { approvalCoverage } from "./egypt-approval-rules.js";
import { EGYPT_CLEARANCE_CODE, EGYPT_CLEARANCE_VARIANTS } from "./egypt-clearance-variants.js";
const entity = "EgyptApprovalDelivery";
const key = r => approvalCoverage(r).approvals.map(d => d.id).sort().join(",");
const whereLog = (organizationId, entityId) => ({ organizationId, entity, entityId });
const orderBy = [{ createdAt: "desc" }, { id: "desc" }];

export function deliveryState(r, event) {
  const revision = key(r);
  const current = event?.newValue?.revision === revision ? event : null;
  return { revision, lastId: current?.id || "", result: current?.action || "READY", at: current?.createdAt || null };
}

export async function attachReviews(rows, requests, organizationId) {
  const open = rows.filter(r => r.status !== "CLOSED");
  const processing = open.filter(r => r.circularStatus === "PROCESSING").map(r => r.id);
  const issued = open.filter(r => r.approvalIssued).map(r => r.id);
  const [previous, events] = await Promise.all([
    processing.length ? prisma.contactRequestDeliverable.findMany({ where: {
      contactRequestId: { in: processing }, kind: "CIRCULAR", supersededAt: { not: null }, publishedAt: { not: null },
      contactRequest: { organizationId },
    }, select: { contactRequestId: true } }) : [],
    issued.length ? prisma.activityLog.findMany({ where: whereLog(organizationId, { in: issued }), orderBy,
      distinct: ["entityId"], select: { id: true, entityId: true, action: true, createdAt: true, newValue: true } }) : [],
  ]);
  const old = new Set(previous.map(x => x.contactRequestId));
  const latest = new Map(events.map(e => [e.entityId, e]));
  const byId = new Map(requests.map(r => [r.id, r]));
  for (const row of open) {
    if (row.circularStatus === "PROCESSING" && old.has(row.id)) row.reissue = true;
    if (row.approvalIssued) row.delivery = deliveryState(byId.get(row.id), latest.get(row.id));
  }
}

export async function recordDelivery(req, res, next) {
  try {
    const { id } = req.params, { organizationId, role, id: userId } = req.user;
    const { result, revision, lastId } = req.body || {};
    if (!["WHATSAPP", "NO_ANSWER", "NOT_RECEIVED", "CONFIRMED"].includes(result)) return res.sendStatus(400);
    const ok = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "ContactRequest" WHERE id = ${id} AND "organizationId" = ${organizationId} FOR UPDATE`;
      const row = await tx.contactRequest.findFirst({ where: { id, organizationId, status: { not: "CLOSED" },
        visaType: { code: { in: [EGYPT_CLEARANCE_CODE, ...EGYPT_CLEARANCE_VARIANTS.map(v => v.code)] } },
        ...(role === "EMPLOYEE" ? { assignedUserId: userId } : {}) },
        select: { travelers: { select: { id: true } }, deliverables: { where: { kind: "APPROVAL", publishedAt: { not: null }, supersededAt: null } } } });
      if (!row || !approvalCoverage(row).issued) return false;
      const previous = await tx.activityLog.findFirst({ where: whereLog(organizationId, id), orderBy });
      const state = deliveryState(row, previous);
      if (state.revision !== revision || state.lastId !== lastId || state.result === "CONFIRMED") return false;
      await tx.activityLog.create({ data: { ...whereLog(organizationId, id), userId, action: result, newValue: { revision } } });
      return true;
    });
    res.status(ok ? 200 : 409).json({ success: ok });
  } catch (e) { next(e); }
}
