// The agency's departments and who may belong to each. The first eight are
// request departments (the key is the request's service kind); FINANCE,
// SUPPORT and MANAGEMENT receive support conversations, never requests.
// Membership grants no permission: roles and the financial authorization do.
export const DEPARTMENT_KEYS = Object.freeze({
  UMRAH: "العمرة",
  EGYPT_CLEARANCE: "الموافقات الأمنية لمصر",
  VISA: "التأشيرات",
  FAMILY_VISIT: "الزيارة العائلية",
  FLIGHT: "الطيران",
  FERRY: "العبّارات",
  HOTEL: "الفنادق",
  GENERAL: "الطلبات العامة",
  FINANCE: "المالية",
  SUPPORT: "خدمة العملاء",
  MANAGEMENT: "الإدارة",
});

export const CONVERSATION_ONLY = Object.freeze(["FINANCE", "SUPPORT", "MANAGEMENT"]);
export const departmentName = (key) => DEPARTMENT_KEYS[key] || DEPARTMENT_KEYS.GENERAL;

/** Prisma condition on the user for a member of this department. */
export function eligibleUserWhere(key, organizationId) {
  const role = key === "FINANCE"
    ? { OR: [{ role: "ACCOUNTANT" }, { role: "EMPLOYEE", financeAccess: true }] }
    : key === "MANAGEMENT" ? { role: { in: ["SUPER_ADMIN", "ADMIN"] } } : { role: "EMPLOYEE" };
  return { organizationId, status: "ACTIVE", ...role };
}

export function isEligible(key, user) {
  if (user.status !== "ACTIVE") return false;
  if (key === "FINANCE") return user.role === "ACCOUNTANT" || (user.role === "EMPLOYEE" && user.financeAccess);
  if (key === "MANAGEMENT") return ["SUPER_ADMIN", "ADMIN"].includes(user.role);
  return user.role === "EMPLOYEE";
}
