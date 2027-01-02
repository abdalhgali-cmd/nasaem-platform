import prisma from "../../config/database.js";

// Every read and write is inside the caller's organization: a branch of
// another agency is «not found».
const SELECT = { id: true, code: true, name: true, phone: true, address: true, active: true, createdAt: true, _count: { select: { users: true, orders: true } } };
const view = ({ _count, ...branch }) => ({ ...branch, employees: _count.users, orders: _count.orders });
const taken = (error) => {
  if (error?.code === "P2002") throw Object.assign(new Error("اسم الفرع أو رمزه مستعمل."), { status: 409, code: "BRANCH_EXISTS" });
  throw error;
};

export async function listBranches(organizationId) {
  return (await prisma.branch.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, select: SELECT })).map(view);
}

export async function getBranchById(id, organizationId) {
  const branch = await prisma.branch.findFirst({ where: { id, organizationId }, select: SELECT });
  return branch && view(branch);
}

export async function createBranch(data, { userId, organizationId }) {
  return prisma.$transaction(async (tx) => {
    const branch = await tx.branch.create({ data: { ...data, organizationId }, select: SELECT });
    await tx.activityLog.create({ data: { userId, organizationId, action: "BRANCH_CREATED", entity: "Branch", entityId: branch.id, newValue: data } });
    return view(branch);
  }).catch(taken);
}

export async function updateBranch(id, data, { userId, organizationId }) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.branch.findFirst({ where: { id, organizationId } });
    if (!before) return null;
    const branch = await tx.branch.update({ where: { id }, data, select: SELECT });
    await tx.activityLog.create({ data: { userId, organizationId, action: "BRANCH_UPDATED", entity: "Branch", entityId: id, oldValue: Object.fromEntries(Object.keys(data).map((key) => [key, before[key]])), newValue: data } });
    return view(branch);
  }).catch(taken);
}
