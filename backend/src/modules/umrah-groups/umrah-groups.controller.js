import { z } from "zod";
import { sendRefusal } from "../contact-request-workflow/workflow-lock.js";
import { eventsBody, publishGroup, saveProgram, saveSupplier, scheduleBody, setRequestGroup, supplierBody, updateGroupSchedule } from "./umrah-group-schedule.js";
import { addMemberSchema, createGroupSchema, updateGroupSchema, updateMemberSchema } from "./umrah-groups.validators.js";
import { addMember, createGroup, getGroupById, listGroups, removeMember, updateGroup, updateMember } from "./umrah-groups.service.js";
import { logActivity } from "../../utils/activityLog.js";

const MEMBER_ERROR_STATUS = {
  GROUP_NOT_FOUND: 404,
  CUSTOMER_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  NOT_FOUND: 404,
  ORDER_CUSTOMER_MISMATCH: 409,
  ALREADY_MEMBER: 409,
};

const MEMBER_ERROR_MESSAGE = {
  GROUP_NOT_FOUND: "Group not found",
  CUSTOMER_NOT_FOUND: "Customer not found",
  ORDER_NOT_FOUND: "Order not found",
  NOT_FOUND: "Member not found",
  ORDER_CUSTOMER_MISMATCH: "Order does not belong to this customer",
  ALREADY_MEMBER: "Customer is already a member of this group",
};

export async function getGroups(req, res, next) {
  try {
    const data = await listGroups(req.user.organizationId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function getGroup(req, res, next) {
  try {
    const group = await getGroupById(req.params.id, req.user.organizationId);
    if (!group) return res.status(404).json({ success: false, message: "Group not found" });
    return res.status(200).json({ success: true, data: group });
  } catch (error) {
    next(error);
  }
}

export async function storeGroup(req, res, next) {
  try {
    const parsed = createGroupSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });

    const group = await createGroup(parsed.data, req.user.organizationId);
    logActivity({ userId: req.user?.id, action: "UMRAH_GROUP_CREATED", entity: "UmrahGroup", entityId: group.id, req });

    return res.status(201).json({ success: true, message: "Group created successfully", data: group });
  } catch (error) {
    next(error);
  }
}

export async function patchGroup(req, res, next) {
  try {
    const parsed = updateGroupSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });

    const group = await updateGroup(req.params.id, parsed.data, req.user.organizationId);
    if (!group) return res.status(404).json({ success: false, message: "Group not found" });
    if (group.error) return res.status(409).json({ success: false, code: group.error, message: "برنامج الفوج منشور. غيّر المواعيد من «تحديث مواعيد الفوج» ليُحفظ السابق ويُبلَّغ العملاء." });

    logActivity({ userId: req.user?.id, action: "UMRAH_GROUP_UPDATED", entity: "UmrahGroup", entityId: group.id, req });
    return res.status(200).json({ success: true, message: "Group updated successfully", data: group });
  } catch (error) {
    next(error);
  }
}

export async function storeMember(req, res, next) {
  try {
    const parsed = addMemberSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });

    const result = await addMember(req.params.id, parsed.data, req.user.organizationId);
    if (result.error) return res.status(MEMBER_ERROR_STATUS[result.error]).json({ success: false, message: MEMBER_ERROR_MESSAGE[result.error] });

    logActivity({ userId: req.user?.id, action: "UMRAH_GROUP_MEMBER_ADDED", entity: "UmrahGroupMember", entityId: result.member.id, req });
    return res.status(201).json({ success: true, message: "Member added successfully", data: result.member });
  } catch (error) {
    next(error);
  }
}

export async function patchMember(req, res, next) {
  try {
    const parsed = updateMemberSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });

    const result = await updateMember(req.params.id, req.params.memberId, parsed.data, req.user.organizationId);
    if (result.error) return res.status(MEMBER_ERROR_STATUS[result.error]).json({ success: false, message: MEMBER_ERROR_MESSAGE[result.error] });

    logActivity({ userId: req.user?.id, action: "UMRAH_GROUP_MEMBER_UPDATED", entity: "UmrahGroupMember", entityId: result.member.id, req });
    return res.status(200).json({ success: true, message: "Member updated successfully", data: result.member });
  } catch (error) {
    next(error);
  }
}

export async function destroyMember(req, res, next) {
  try {
    const member = await removeMember(req.params.id, req.params.memberId, req.user.organizationId);
    if (!member) return res.status(404).json({ success: false, message: "Member not found" });

    logActivity({ userId: req.user?.id, action: "UMRAH_GROUP_MEMBER_REMOVED", entity: "UmrahGroupMember", entityId: member.id, req });
    return res.status(200).json({ success: true, message: "Member removed successfully" });
  } catch (error) {
    next(error);
  }
}

// Program, publishing, «تحديث مواعيد الفوج», suppliers and the group's requests.
function scheduleHandler(schema, run) {
  return async (req, res, next) => {
    try {
      const parsed = schema ? schema.safeParse(req.body || {}) : { success: true, data: null };
      if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message || "راجع بيانات الفوج.", errors: parsed.error.flatten() });
      const result = await run(req, parsed.data);
      if (result.refusal) return sendRefusal(res, result.refusal);
      if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
      const { notified, suppliersToReconfirm } = result;
      return res.json({ success: true, data: await getGroupById(req.params.id, req.user.organizationId), ...(notified !== undefined ? { notified } : {}), ...(suppliersToReconfirm !== undefined ? { suppliersToReconfirm } : {}) });
    } catch (error) {
      next(error);
    }
  };
}
const requestBody = z.object({ requestId: z.string().trim().min(1).max(60) }).strict();
export const putProgram = scheduleHandler(eventsBody, (req, data) => saveProgram(req.params.id, req.user.organizationId, data, req.user.id));
export const postPublish = scheduleHandler(null, (req) => publishGroup(req.params.id, req.user.organizationId, req.user.id));
export const postSchedule = scheduleHandler(scheduleBody, (req, data) => updateGroupSchedule(req.params.id, req.user.organizationId, data, req.user.id));
export const postSupplier = scheduleHandler(supplierBody, (req, data) => saveSupplier(req.params.id, req.user.organizationId, null, data, req.user.id));
export const putSupplier = scheduleHandler(supplierBody, (req, data) => saveSupplier(req.params.id, req.user.organizationId, req.params.supplierId, data, req.user.id));
export const postGroupRequest = scheduleHandler(requestBody, (req, data) => setRequestGroup(data.requestId, req.user.organizationId, req.params.id, req.user.id));
export const deleteGroupRequest = scheduleHandler(null, (req) => setRequestGroup(req.params.requestId, req.user.organizationId, null, req.user.id));
