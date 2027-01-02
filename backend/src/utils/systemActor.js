import { randomUUID } from "node:crypto";
import prisma from "../config/database.js";
import { hashPassword } from "./password.js";

const SYSTEM_ACTOR_EMAIL = "system.customer-portal@nasaem-platform.local";

// Order/OrderStatusHistory require a real staff User as the actor
// (changedByUserId/assignedUserId reference User, not Customer) — a
// constraint that predates this feature and every existing Order-creating
// code path is staff-initiated, so it's never been an issue before. The
// new customer self-checkout endpoint (customer-portal.service.js)
// creates an Order directly from a Customer session with no staff
// present, so it needs *some* User row to satisfy that FK.
//
// Rather than loosening the schema (making changedByUserId nullable would
// ripple into every report/query that assumes "who changed this" is
// always a real staff member), this find-or-creates one fixed, clearly-
// named system account and reuses it as the actor for every such order.
// It is deliberately status "INACTIVE" (so it can never log in — staff
// login requires ACTIVE — and is excluded from admin-notification and
// user-picker queries that filter on status/role) with an unusable random
// password hash. It is a marker in ActivityLog/OrderStatusHistory, not a
// working account.
// Use the caller's transaction when present: opening a second connection
// while holding checkout locks can exhaust a small pool. Never cache an ID
// created inside a transaction that may still roll back.
export async function getSystemActorId(tx = null) {
  if (!tx) return prisma.$transaction((client) => getSystemActorId(client));
  const find = () => tx.user.findUnique({ where: { email: SYSTEM_ACTOR_EMAIL }, select: { id: true } });
  const existing = await find();
  if (existing) return existing.id;

  // Only cold creation needs serialization; a unique-conflict catch cannot
  // safely recover inside an already-aborted PostgreSQL transaction.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${SYSTEM_ACTOR_EMAIL}))::text`;
  const concurrent = await find();
  if (concurrent) return concurrent.id;
  const created = await tx.user.create({
    data: {
      employeeNo: "SYS-CUSTOMER-PORTAL",
      fullName: "نظام حساب العميل (تلقائي)",
      email: SYSTEM_ACTOR_EMAIL,
      passwordHash: await hashPassword(randomUUID()),
      role: "EMPLOYEE",
      status: "INACTIVE",
    },
    select: { id: true },
  });
  return created.id;
}
