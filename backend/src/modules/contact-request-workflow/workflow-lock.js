// Runs one workflow transition on one request, serialized with every other
// transition on the same request: the request row is locked (SELECT ... FOR
// UPDATE) inside a transaction, the request is re-read under that lock, the
// policy decides on that state, and the writes happen in the same
// transaction. Two concurrent callers therefore never both see the "before"
// state: the second waits, then sees the first one's result and is refused
// (or treated as an idempotent repeat) by the policy.
//
// The audit row of a transition is written inside the same transaction, so
// it exists exactly when the transition happened (the loser writes none).
// Notifications are sent by the caller after commit, only for the winner.
import prismaPackage from "@prisma/client";
import prisma from "../../config/database.js";
import { redactSensitive } from "../../utils/activityLog.js";
import { staffScopeForRequest } from "./staff-request-scope.js";
import { isUmrahRequest } from "../umrah/umrah-delivery.js";

const { Prisma } = prismaPackage;

export const WORKFLOW_INCLUDE = {
  invoice: true,
  offers: { orderBy: { createdAt: "desc" } },
  documents: { orderBy: { createdAt: "desc" } },
  travelers: { orderBy: { sortOrder: "asc" } },
  guarantors: { orderBy: { sortOrder: "asc" } },
  refunds: { orderBy: { createdAt: "asc" } },
  supportingDocuments: { orderBy: { createdAt: "asc" } },
  biometricAppointments: { orderBy: { createdAt: "desc" } },
  umrahTravelPlan: true,
  paymentReceipt: { select: { amount: true, currency: true, paidAt: true } },
  deliverables: { orderBy: { createdAt: "desc" } },
  serviceRef: { select: { id: true, code: true, name: true, category: true, features: true } },
  flightReservation: true,
  ferrySchedule: { include: { vessel: true, operator: { select: { id: true, name: true } }, messages: { select: { id: true, event: true, body: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 10 } } },
  visaType: { select: { id: true, code: true, name: true, country: true, category: true } },
  // Open system tasks: the Egypt travel-plan tasks gate completion.
  tasks: { where: { status: "OPEN", source: "SYSTEM" }, select: { id: true, title: true, status: true, source: true, systemKey: true } },
  // Requests opened from this one (the Egypt approval's flight booking
  // inquiry): their published files count as the approval's tickets.
  linkedRequests: {
    select: {
      id: true, linkKind: true, status: true, paymentStatus: true, createdAt: true,
      deliverables: { where: { publishedAt: { not: null }, supersededAt: null }, select: { id: true, label: true, fileName: true, mimeType: true, kind: true, publishedAt: true, supersededAt: true } },
    },
  },
};

export class WorkflowRefusal extends Error {
  constructor(refusal) {
    super(refusal.message);
    this.refusal = refusal;
  }
}

// scope: extra where-conditions that must hold for the caller to see the
// request at all (organization for staff, phone for tracking, customer for
// an account). A request outside the scope reads as not found.
// Registered once by the contact-requests service: runs after a workflow
// transaction commits (never for a refusal or a rollback) so derived,
// rebuildable views of the request (the Umrah queue order) follow it. A failure
// there must never fail the staff action.
let afterMutation = null;
export function setAfterMutationHook(fn) {
  afterMutation = fn;
}

export async function withLockedRequest(id, scope, work) {
  const staff = staffScopeForRequest(id);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw`SELECT id FROM "ContactRequest" WHERE id = ${id} FOR UPDATE`;
      if (locked.length === 0) return { error: "NOT_FOUND" };
      const request = await tx.contactRequest.findFirst({ where: { id, ...(scope || {}) }, include: WORKFLOW_INCLUDE });
      if (!request) return { error: "NOT_FOUND" };
      // Middleware's earlier read is not authorization for a later write:
      // a manager may have reassigned the case while this transaction waited.
      if (staff && request.organizationId !== staff.organizationId) return { error: "NOT_FOUND" };
      if (staff?.role === "EMPLOYEE" && request.assignedUserId !== staff.userId && (request.assignedUserId || isUmrahRequest(request))) {
        refuseWith(request.assignedUserId
          ? { status: 403, code: "ASSIGNED_TO_OTHER", message: "هذا الطلب مُسند إلى موظف آخر. يعيد المدير إسناده إذا لزم." }
          : { status: 409, code: "CLAIM_REQUIRED", message: "هذا الطلب غير مُسند لأحد. استلمه أولًا ثم تابع العمل عليه." });
      }
      return work(tx, request);
    });
    if (afterMutation && !result?.error && !result?.refusal) Promise.resolve(afterMutation(id)).catch(() => {});
    return result;
  } catch (error) {
    if (error instanceof WorkflowRefusal) return { refusal: error.refusal };
    throw error;
  }
}

// Throw inside `work` to roll back everything written so far and answer
// with this refusal.
export function refuseWith(refusal) {
  throw new WorkflowRefusal(refusal);
}

export async function auditInTransaction(tx, { userId = null, action, entityId, organizationId, oldValue, newValue }) {
  await tx.activityLog.create({
    data: {
      userId,
      action,
      entity: "ContactRequest",
      entityId,
      ...(organizationId ? { organizationId } : {}),
      ...(oldValue !== undefined ? { oldValue: redactSensitive(oldValue) ?? Prisma.JsonNull } : {}),
      ...(newValue !== undefined ? { newValue: redactSensitive(newValue) ?? Prisma.JsonNull } : {}),
    },
  });
}

// Standard HTTP answer for a refused transition.
export function sendRefusal(res, refusal) {
  return res.status(refusal.status || 409).json({
    success: false,
    code: refusal.code,
    message: refusal.message,
    ...(refusal.reasons ? { reasons: refusal.reasons } : {}),
    ...(refusal.details ? { details: refusal.details } : {}),
  });
}
