import prisma from "../../config/database.js";
import { maskPassport, withMaskedCustomer, withMaskedTravelers } from "../../utils/passportMask.js";

// S-04 (owner decision 2027-01-02): least-privilege reads for an EMPLOYEE.
// Managers (SUPER_ADMIN, ADMIN) keep organization-wide oversight; the finance
// role keeps its own guards. An employee reads a request in full only when it
// is assigned to them, or offered to them in a pending shift handoff. An
// unassigned request shows only the claim view (GET /:id, masked, and its
// warnings) until it is claimed. A colleague's request is not readable.
// See docs/security/RBAC-MATRIX.md.

export const isEmployee = (req) => (req.actingRole || req.user?.role) === "EMPLOYEE";

// Rows an employee may see in lists and queues.
export function employeeVisibleWhere(userId) {
  return { OR: [{ assignedUserId: userId }, { assignedUserId: null }, { shiftHandoffs: { some: { toId: userId, outcome: "PENDING" } } }] };
}

export async function offeredTo(requestId, userId) {
  return Boolean(await prisma.shiftHandoff.findFirst({ where: { requestId, toId: userId, outcome: "PENDING" }, select: { id: true } }));
}

// The reads an employee may make on an unassigned request before claiming it.
export const CLAIM_VIEW_ROUTES = new Set(["/:id", "/:id/warnings"]);

const maskContact = (value) => {
  const text = String(value ?? "").trim();
  return text ? `•••${text.slice(-3)}` : text;
};

// What the claim view returns: enough to decide and claim, no identity numbers
// or direct contact details.
export function claimView(request) {
  const masked = withMaskedCustomer(withMaskedTravelers(request));
  return {
    ...masked,
    phone: maskContact(masked.phone),
    phoneNormalized: undefined,
    email: masked.email ? maskContact(masked.email) : masked.email,
    passportNo: masked.passportNo ? maskPassport(masked.passportNo) : masked.passportNo,
    customer: masked.customer ? { ...masked.customer, phone: maskContact(masked.customer.phone), email: masked.customer.email ? maskContact(masked.customer.email) : masked.customer.email } : masked.customer,
    accessView: "CLAIM",
  };
}
