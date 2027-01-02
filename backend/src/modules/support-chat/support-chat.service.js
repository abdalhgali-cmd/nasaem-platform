// Support conversations inside the app and the website (owner brief
// 2026-12-22, section 21): text, voice and files, about one request or in
// general, answered by the assistant (support-assistant.js) until a person is
// needed, then by an employee of the right department. The owner is an account
// or a verified phone; WhatsApp conversations are a separate history and are
// never read or merged here.
import prisma from "../../config/database.js";
import { createNotification } from "../../utils/notifications.js";
import { removeSupportFile } from "../../middleware/upload.middleware.js";
import { publicOrganizationId } from "../../utils/publicOrganization.js";
import { queueRequestWhatsApp } from "../customer-messages/request-events.js";
import { notifyAdmins } from "../contact-requests/contact-requests.service.js";
import { deriveServiceKind } from "../contact-request-progress/request-progress.js";
import { WorkflowRefusal, refuseWith } from "../contact-request-workflow/workflow-lock.js";
import { pickAssignee } from "../staff-departments/auto-assign.js";
import { DEPARTMENT_KEYS, departmentName, eligibleUserWhere } from "../staff-departments/departments.js";
import { onDuty } from "../staff-departments/work-schedule.js";
import { workingCalendar } from "../working-calendar/working-calendar.settings.js";
import { learnedIndex, search } from "../whatsapp-bot/learning/retrieval.js";
import { looksPersonal, redactText } from "../whatsapp-bot/learning/redact.js";
import { assistantTurn, handoffReasonText, transcriptOf } from "./support-assistant.js";
import { supportSetting } from "./support-settings.js";

const MANAGERS = ["SUPER_ADMIN", "ADMIN"];
export const MAX_BODY = 4000;
// A person types slower than this; beyond it the messages are refused.
const BURST = { count: 30, minutes: 5 };
const NOT_FOUND = { error: "NOT_FOUND" };
const refusal = (status, code, message) => ({ status, code, message });

const REQUEST_SELECT = { id: true, name: true, service: true, customerId: true, assignedUserId: true, organizationId: true, visaType: { select: { code: true, category: true, name: true } }, serviceRef: { select: { category: true, name: true } } };
const requestName = (r) => r.visaType?.name || r.serviceRef?.name || r.service || "طلب";

// ------------------------------------------------------------------ views

function messageView(m, { staff = false, names } = {}) {
  return {
    id: m.id, author: m.author, kind: m.kind, body: m.body, createdAt: m.createdAt,
    ...(m.filePath ? { file: { name: m.fileName, mimeType: m.mimeType, sizeBytes: m.sizeBytes } } : {}),
    ...(m.staffUserId && names ? { staffName: names.get(m.staffUserId) || null } : {}),
    ...(staff ? { transcript: m.transcript, intent: m.meta?.intent || null, ...(m.meta?.knowledgeItemId ? { proposed: true } : {}) } : {}),
  };
}

const unreadFor = (messages, readAt, authors) => messages.filter((m) => authors.includes(m.author) && (!readAt || m.createdAt > readAt)).length;

function customerView(c, messages) {
  return {
    id: c.id, status: c.status, withPerson: c.mode === "HUMAN",
    requestId: c.contactRequestId, title: c.contactRequest ? `بخصوص: ${requestName(c.contactRequest)}` : "محادثة عامة",
    department: departmentName(c.departmentKey), lastMessageAt: c.lastMessageAt,
    // Whether staff opened the customer's last message.
    seenAt: c.staffReadAt, rating: c.rating, canRate: c.rating === null && messages.some((m) => ["STAFF", "BOT"].includes(m.author)),
    unread: unreadFor(messages, c.customerReadAt, ["STAFF", "BOT", "SYSTEM"]),
  };
}

function staffView(c, messages, names) {
  return {
    id: c.id, status: c.status, mode: c.mode, customerName: c.customerName, phone: c.phoneNormalized, account: Boolean(c.customerId),
    requestId: c.contactRequestId, requestName: c.contactRequest ? requestName(c.contactRequest) : null,
    departmentKey: c.departmentKey, department: departmentName(c.departmentKey),
    assignedUserId: c.assignedUserId, assignedTo: c.assignedUserId ? names.get(c.assignedUserId) || null : null,
    reason: handoffReasonText(c.handoffReason), needsAttention: c.needsAttention,
    customerReadAt: c.customerReadAt, lastMessageAt: c.lastMessageAt, createdAt: c.createdAt, closedAt: c.closedAt,
    rating: c.rating, ratingComment: c.ratingComment,
    unread: unreadFor(messages, c.staffReadAt, ["CUSTOMER"]),
  };
}

const staffNames = async (ids) => new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(ids.filter(Boolean))] } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));

// ------------------------------------------------------------------ owner

export const ownerWhere = (owner) => (owner.customerId ? { customerId: owner.customerId } : { phoneNormalized: owner.phone, customerId: null, organizationId: publicOrganizationId() });
const requestScope = (owner) => (owner.customerId ? { customerId: owner.customerId } : { phoneNormalized: owner.phone, organizationId: publicOrganizationId() });

export async function openConversation(owner, { requestId = null } = {}) {
  const request = requestId ? await prisma.contactRequest.findFirst({ where: { id: requestId, ...requestScope(owner) }, select: REQUEST_SELECT }) : null;
  if (requestId && !request) return NOT_FOUND;
  const customer = owner.customerId ? await prisma.customer.findUnique({ where: { id: owner.customerId }, select: { fullName: true, phone: true, organizationId: true } }) : null;
  const organizationId = request?.organizationId || customer?.organizationId || publicOrganizationId();
  if (!(await supportSetting.read(organizationId)).enabled) return { refusal: refusal(409, "SUPPORT_DISABLED", "المحادثة متوقفة حاليًا. تواصل معنا بالهاتف أو واتساب.") };
  const key = `support:${owner.customerId || owner.phone}:${requestId || "general"}`;
  return prisma.$transaction(async (tx) => {
    // One conversation per owner and subject, even from two devices at once.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    const existing = await tx.supportConversation.findFirst({ where: { ...ownerWhere(owner), organizationId, contactRequestId: requestId }, orderBy: { createdAt: "desc" } });
    if (existing) return { conversation: existing };
    const phoneRequest = !request && owner.phone ? await tx.contactRequest.findFirst({ where: requestScope(owner), orderBy: { createdAt: "desc" }, select: { name: true } }) : null;
    return { created: true, conversation: await tx.supportConversation.create({ data: {
      organizationId, customerId: owner.customerId || null, phoneNormalized: owner.phone || customer?.phone || null,
      customerName: request?.name || customer?.fullName || phoneRequest?.name || null,
      contactRequestId: requestId, departmentKey: request ? deriveServiceKind(request) : "SUPPORT",
    } }) };
  });
}

const WITH_MESSAGES = { contactRequest: { select: REQUEST_SELECT }, messages: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } };

export async function customerConversations(owner) {
  const rows = await prisma.supportConversation.findMany({ where: ownerWhere(owner), orderBy: { lastMessageAt: "desc" }, take: 50, include: { ...WITH_MESSAGES, messages: { ...WITH_MESSAGES.messages, where: { kind: { not: "NOTE" } }, select: { author: true, createdAt: true } } } });
  return rows.map((c) => customerView(c, c.messages));
}

export async function customerConversation(owner, id, { markRead = true, now = new Date() } = {}) {
  const c = await prisma.supportConversation.findFirst({ where: { id, ...ownerWhere(owner) }, include: WITH_MESSAGES });
  if (!c) return null;
  // An internal note is for the staff only.
  const messages = c.messages.filter((m) => m.kind !== "NOTE").slice(-300);
  const view = customerView(c, messages);
  if (markRead && view.unread) {
    await prisma.supportConversation.update({ where: { id }, data: { customerReadAt: now } });
    if (c.customerId) await prisma.notification.updateMany({ where: { customerId: c.customerId, type: "SUPPORT_MESSAGE", contactRequestId: c.contactRequestId, readAt: null }, data: { readAt: now } });
  }
  const names = await staffNames(messages.map((m) => m.staffUserId));
  return { ...view, messages: messages.map((m) => messageView(m, { names })) };
}

async function locked(id, where, work) {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "SupportConversation" WHERE id = ${id} FOR UPDATE`;
      const conversation = await tx.supportConversation.findFirst({ where: { id, ...where }, include: { contactRequest: { select: REQUEST_SELECT } } });
      return conversation ? work(tx, conversation) : NOT_FOUND;
    });
  } catch (error) {
    if (error instanceof WorkflowRefusal) return { refusal: error.refusal };
    throw error;
  }
}

const fileData = (file) => (file ? { kind: file.voice ? "VOICE" : "FILE", filePath: file.filename, fileName: file.originalname || null, mimeType: file.mimetype, sizeBytes: file.size } : { kind: "TEXT" });

/** The customer writes. `clientKey` makes a retry after a lost connection the same message. */
export async function customerMessage(owner, id, { body = "", file = null, clientKey }, { now = new Date(), config } = {}) {
  const text = String(body || "").trim();
  if (!text && !file) return { refusal: refusal(400, "MESSAGE_EMPTY", "اكتب رسالتك أو أرفق ملفًا.") };
  const result = await locked(id, ownerWhere(owner), async (tx, conversation) => {
    const previous = await tx.supportMessage.findUnique({ where: { conversationId_clientKey: { conversationId: id, clientKey } } });
    if (previous) return { conversation, message: previous, replayed: true };
    if (!(await supportSetting.read(conversation.organizationId, tx)).enabled) refuseWith(refusal(409, "SUPPORT_DISABLED", "المحادثة متوقفة حاليًا. تواصل معنا بالهاتف أو واتساب."));
    const recent = await tx.supportMessage.count({ where: { conversationId: id, author: "CUSTOMER", createdAt: { gt: new Date(now.getTime() - BURST.minutes * 60_000) } } });
    if (recent >= BURST.count) refuseWith(refusal(429, "TOO_MANY_MESSAGES", "أرسلت رسائل كثيرة خلال دقائق. انتظر قليلًا ثم تابع."));
    // Whether staff already have an unseen message (one alert is enough).
    const waiting = await tx.supportMessage.count({ where: { conversationId: id, author: "CUSTOMER", ...(conversation.staffReadAt ? { createdAt: { gt: conversation.staffReadAt } } : {}) } });
    const message = await tx.supportMessage.create({ data: { conversationId: id, author: "CUSTOMER", body: text.slice(0, MAX_BODY) || null, clientKey, ...fileData(file) } });
    const reopened = conversation.status === "CLOSED" ? { status: "OPEN", mode: "BOT", assignedUserId: null, handoffReason: null, closedAt: null, rating: null, ratingComment: null, ratedUserId: null, ratedAt: null } : {};
    const updated = await tx.supportConversation.update({ where: { id }, data: { ...reopened, lastMessageAt: message.createdAt, customerReadAt: message.createdAt, ...((reopened.mode || conversation.mode) === "HUMAN" ? { needsAttention: true } : {}) }, include: { contactRequest: { select: REQUEST_SELECT } } });
    return { conversation: updated, message, firstUnseen: waiting === 0 };
  });
  if (file && (!result.message || result.replayed)) removeSupportFile(file.filename);
  if (!result.message) return result;
  if (result.conversation.mode === "BOT" && result.conversation.status === "OPEN") await answer(result.conversation, result.message, { now, config });
  else if (!result.replayed && result.firstUnseen) await alertStaff(result.conversation, "رسالة جديدة من العميل");
  return result;
}

// The assistant's one answer to one message (unique clientKey), then the
// handoff when a person is needed. Its failure also goes to a person.
async function answer(conversation, message, { now, config }) {
  const { assistant } = await supportSetting.read(conversation.organizationId);
  let turn;
  if (!assistant) turn = { reply: "وصلتنا رسالتك، وسيرد عليك موظف هنا.", slots: conversation.slots, handoff: "ASSISTANT_OFF" };
  else {
    try {
      const transcript = message.kind === "VOICE" && !message.transcript ? await transcriptOf(message, config) : message.transcript;
      if (transcript && transcript !== message.transcript) await prisma.supportMessage.update({ where: { id: message.id }, data: { transcript } });
      turn = await assistantTurn(conversation, { ...message, transcript }, { now, config });
    } catch (error) {
      console.error("[support-chat] assistant failed:", error?.message);
      turn = { reply: "تعذر الرد الآلي الآن، وحوّلنا رسالتك إلى موظف يرد عليك هنا.", slots: conversation.slots, handoff: "ASSISTANT_FAILED" };
    }
  }
  const result = await locked(conversation.id, {}, async (tx, current) => {
    const clientKey = `bot:${message.id}`;
    // Answered already (a retry), or a person took over meanwhile.
    if (current.mode !== "BOT" || await tx.supportMessage.findUnique({ where: { conversationId_clientKey: { conversationId: current.id, clientKey } } })) return {};
    const reply = await tx.supportMessage.create({ data: { conversationId: current.id, author: "BOT", body: turn.reply, clientKey, meta: { ...(turn.meta || { intent: turn.intent || null }) } } });
    const updated = await tx.supportConversation.update({ where: { id: current.id }, data: {
      slots: turn.slots ?? undefined, lastMessageAt: reply.createdAt,
      ...(turn.handoff ? { mode: "HUMAN", handoffReason: turn.handoff, needsAttention: true, ...(current.contactRequestId ? {} : { departmentKey: turn.department || current.departmentKey }) } : {}),
    }, include: { contactRequest: { select: REQUEST_SELECT } } });
    if (turn.handoff) await distribute(tx, updated, now);
    return { handedOff: Boolean(turn.handoff) };
  });
  if (result.handedOff) {
    const current = await prisma.supportConversation.findUnique({ where: { id: conversation.id }, include: { contactRequest: { select: REQUEST_SELECT } } });
    await alertStaff(current, handoffReasonText(turn.handoff));
    if (turn.handoff === "COMPLAINT") await notifyAdmins({ organizationId: current.organizationId, title: "شكوى في محادثة العملاء", message: `${current.customerName || "عميل"}: شكوى تحتاج متابعة.`, type: "SUPPORT_CONVERSATION" });
  }
}

// ------------------------------------------------------------------ distribution

// The employee who answers: whoever works on the request already, else the
// available member of the department with the fewest open conversations. None:
// the conversation waits in the department.
async function distribute(tx, conversation, now = new Date()) {
  const owner = conversation.contactRequest?.assignedUserId;
  let userId = owner && await tx.user.count({ where: { id: owner, status: "ACTIVE" } }) ? owner : null;
  if (!userId) {
    const department = await tx.staffDepartment.findUnique({ where: { organizationId_key: { organizationId: conversation.organizationId, key: conversation.departmentKey } }, select: { id: true, key: true, active: true, autoAssign: true } });
    if (department?.active && department.autoAssign) {
      await tx.$queryRaw`SELECT id FROM "StaffDepartment" WHERE id = ${department.id} FOR UPDATE`;
      const members = await tx.staffDepartmentMember.findMany({ where: { departmentId: department.id, available: true, user: eligibleUserWhere(department.key, conversation.organizationId) }, select: { userId: true, user: { select: { workSchedule: true } } } });
      const calendar = await workingCalendar(conversation.organizationId, tx);
      const working = members.filter((m) => onDuty(m.user.workSchedule, now, calendar));
      const open = new Map((await tx.supportConversation.groupBy({ by: ["assignedUserId"], where: { assignedUserId: { in: working.map((m) => m.userId) }, status: "OPEN" }, _count: { _all: true } })).map((r) => [r.assignedUserId, r._count._all]));
      const last = new Map((await tx.supportConversation.groupBy({ by: ["assignedUserId"], where: { assignedUserId: { in: working.map((m) => m.userId) } }, _max: { updatedAt: true } })).map((r) => [r.assignedUserId, r._max.updatedAt]));
      userId = pickAssignee(working.map((m) => ({ userId: m.userId, open: open.get(m.userId) || 0, lastAssignedAt: last.get(m.userId) || null })))?.userId || null;
    }
  }
  if (userId) await tx.supportConversation.update({ where: { id: conversation.id }, data: { assignedUserId: userId } });
  return userId;
}

/** Worker: conversations still waiting for a person are offered again. */
export async function distributeWaiting({ now = new Date(), limit = 100 } = {}) {
  const waiting = await prisma.supportConversation.findMany({ where: { status: "OPEN", mode: "HUMAN", assignedUserId: null }, orderBy: { lastMessageAt: "asc" }, take: limit, select: { id: true } });
  let assigned = 0;
  for (const { id } of waiting) {
    const result = await locked(id, { assignedUserId: null, status: "OPEN", mode: "HUMAN" }, async (tx, c) => ({ userId: await distribute(tx, c, now), conversation: c }));
    if (!result.userId) continue;
    assigned += 1;
    await createNotification({ userId: result.userId, ...alertText(result.conversation, "محادثة تنتظر الرد") });
  }
  return assigned;
}

const alertText = (c, reason) => ({ title: "محادثة عميل تحتاج ردك", message: `${c.customerName || "عميل"}${c.contactRequest ? ` — ${requestName(c.contactRequest)}` : ""}: ${reason}`, type: "SUPPORT_CONVERSATION", contactRequestId: c.contactRequestId });

async function alertStaff(conversation, reason) {
  try {
    const message = alertText(conversation, reason);
    if (conversation.assignedUserId) return await createNotification({ ...message, userId: conversation.assignedUserId });
    // Nobody yet: the department's members and the managers.
    const members = await prisma.staffDepartmentMember.findMany({ where: { department: { organizationId: conversation.organizationId, key: conversation.departmentKey }, user: { status: "ACTIVE" } }, select: { userId: true } });
    for (const { userId } of members) await createNotification({ ...message, userId });
    if (conversation.departmentKey !== "MANAGEMENT") await notifyAdmins({ ...message, organizationId: conversation.organizationId });
  } catch (error) {
    console.error("[support-chat] staff alert failed:", error?.message);
  }
}

// ------------------------------------------------------------------ staff

// Managers see every conversation of the organization; anyone else only what
// is assigned to them, belongs to a department of theirs or is about a request
// assigned to them.
export async function staffScope(user) {
  if (MANAGERS.includes(user.role)) return { organizationId: user.organizationId };
  const memberships = await prisma.staffDepartmentMember.findMany({ where: { userId: user.id, department: { organizationId: user.organizationId } }, select: { department: { select: { key: true } } } });
  return { organizationId: user.organizationId, OR: [{ assignedUserId: user.id }, { departmentKey: { in: memberships.map((m) => m.department.key) } }, { contactRequest: { assignedUserId: user.id } }] };
}

export async function staffConversations(user, { view = "open", departmentKey, search: term, limit = 50, skip = 0 } = {}) {
  const views = {
    open: { status: "OPEN" }, mine: { status: "OPEN", assignedUserId: user.id }, waiting: { status: "OPEN", mode: "HUMAN", assignedUserId: null },
    attention: { status: "OPEN", needsAttention: true }, assistant: { status: "OPEN", mode: "BOT" }, closed: { status: "CLOSED" },
  };
  const scope = await staffScope(user);
  const where = { AND: [scope, views[view] || views.open, ...(departmentKey ? [{ departmentKey }] : []), ...(term ? [{ OR: [{ customerName: { contains: term, mode: "insensitive" } }, { phoneNormalized: { contains: term.replace(/\D/g, "") || term } }, { contactRequestId: term }] }] : [])] };
  const [rows, total, ...counts] = await Promise.all([
    prisma.supportConversation.findMany({ where, orderBy: [{ needsAttention: "desc" }, { lastMessageAt: "desc" }], take: limit, skip, include: { ...WITH_MESSAGES, messages: { ...WITH_MESSAGES.messages, select: { author: true, createdAt: true } } } }),
    prisma.supportConversation.count({ where }),
    ...Object.values(views).map((v) => prisma.supportConversation.count({ where: { AND: [scope, v] } })),
  ]);
  const names = await staffNames(rows.map((c) => c.assignedUserId));
  return { conversations: rows.map((c) => staffView(c, c.messages, names)), total, counts: Object.fromEntries(Object.keys(views).map((key, i) => [key, counts[i]])) };
}

const canAnswer = (user, c) => MANAGERS.includes(user.role) || !c.assignedUserId || c.assignedUserId === user.id;

export async function staffConversation(user, id, { now = new Date() } = {}) {
  const c = await prisma.supportConversation.findFirst({ where: { AND: [{ id }, await staffScope(user)] }, include: WITH_MESSAGES });
  if (!c) return null;
  const view = staffView(c, c.messages, await staffNames([c.assignedUserId]));
  // Read once the person who answers has opened it.
  if (view.unread && canAnswer(user, c)) await prisma.supportConversation.update({ where: { id }, data: { staffReadAt: now } });
  const names = await staffNames(c.messages.map((m) => m.staffUserId));
  return { ...view, canAnswer: canAnswer(user, c), messages: c.messages.map((m) => messageView(m, { staff: true, names })) };
}

const audit = (tx, c, userId, action, values = {}) => tx.activityLog.create({ data: { userId, organizationId: c.organizationId, action, entity: "SupportConversation", entityId: c.id, ...values } });

/** An employee writes to the customer (or an internal note). Writing takes an unassigned conversation. */
export async function staffMessage(user, id, { body = "", file = null, clientKey, internal = false }, { now = new Date() } = {}) {
  const text = String(body || "").trim();
  if (!text && !file) return { refusal: refusal(400, "MESSAGE_EMPTY", "اكتب الرد أو أرفق ملفًا.") };
  const result = await locked(id, await staffScope(user), async (tx, conversation) => {
    const previous = await tx.supportMessage.findUnique({ where: { conversationId_clientKey: { conversationId: id, clientKey } } });
    if (previous) return { conversation, message: previous, replayed: true };
    if (!internal && !canAnswer(user, conversation)) refuseWith(refusal(403, "ASSIGNED_TO_OTHER", "هذه المحادثة مع موظف آخر. حوّلها إليك أو اكتب ملاحظة داخلية."));
    if (!internal && conversation.status === "CLOSED") refuseWith(refusal(409, "CONVERSATION_CLOSED", "المحادثة مغلقة. تُفتح من جديد عندما يكتب العميل."));
    const lastSeen = conversation.customerReadAt;
    const unseen = await tx.supportMessage.count({ where: { conversationId: id, author: "STAFF", kind: { not: "NOTE" }, ...(lastSeen ? { createdAt: { gt: lastSeen } } : {}) } });
    const message = await tx.supportMessage.create({ data: { conversationId: id, author: "STAFF", staffUserId: user.id, body: text.slice(0, MAX_BODY) || null, clientKey, ...(internal ? { kind: "NOTE" } : fileData(file)) } });
    if (!internal) {
      await tx.supportConversation.update({ where: { id }, data: { mode: "HUMAN", assignedUserId: conversation.assignedUserId || user.id, handoffReason: conversation.handoffReason || "STAFF_TAKEOVER", needsAttention: false, staffReadAt: now, lastMessageAt: message.createdAt } });
      if (!conversation.assignedUserId) await audit(tx, conversation, user.id, "SUPPORT_CONVERSATION_TAKEN");
    }
    return { conversation, message, tell: !internal && unseen === 0 };
  });
  if (file && (!result.message || result.replayed || internal)) removeSupportFile(file.filename);
  if (result.tell) await tellCustomer(result.conversation, result.message);
  return result;
}

// The first unseen reply only, without its text: the content is read in the
// conversation itself. A guest is reached by WhatsApp about their request.
async function tellCustomer(conversation, message) {
  const about = conversation.contactRequest ? ` بخصوص ${requestName(conversation.contactRequest)}` : "";
  if (conversation.customerId) await createNotification({ customerId: conversation.customerId, title: "رد جديد من فريق الوكالة", message: `ردّ عليك موظف${about}. افتح المحادثة لقراءته.`, type: "SUPPORT_MESSAGE", contactRequestId: conversation.contactRequestId });
  if (conversation.contactRequestId) await queueRequestWhatsApp(conversation.contactRequestId, "SUPPORT_REPLY", `نسائم الحرمين: ردّ عليك موظف${about}. افتح المحادثة من التطبيق أو الموقع لقراءته.`, { ref: message.id });
}

/** To another department and/or employee, with the reason; the messages stay. */
export async function transferConversation(user, id, { departmentKey, userId = null, reason }, { now = new Date() } = {}) {
  if (departmentKey && !DEPARTMENT_KEYS[departmentKey]) return { refusal: refusal(400, "DEPARTMENT_NOT_FOUND", "القسم غير معروف.") };
  const result = await locked(id, await staffScope(user), async (tx, conversation) => {
    if (conversation.status === "CLOSED") refuseWith(refusal(409, "CONVERSATION_CLOSED", "المحادثة مغلقة."));
    if (!canAnswer(user, conversation) && userId !== user.id) refuseWith(refusal(403, "ASSIGNED_TO_OTHER", "هذه المحادثة مع موظف آخر."));
    const key = departmentKey || conversation.departmentKey;
    if (userId && !(await tx.user.count({ where: { id: userId, organizationId: conversation.organizationId, status: "ACTIVE", role: { not: "CONTENT_MANAGER" } } }))) refuseWith(refusal(404, "ASSIGNEE_NOT_FOUND", "الموظف غير موجود أو غير نشط."));
    const updated = await tx.supportConversation.update({ where: { id }, data: { departmentKey: key, assignedUserId: userId, mode: "HUMAN", needsAttention: true, handoffReason: conversation.handoffReason || "STAFF_TAKEOVER" }, include: { contactRequest: { select: REQUEST_SELECT } } });
    // A new department is not handed back to the request's own employee.
    const next = userId || await distribute(tx, { ...updated, contactRequest: null }, now);
    await tx.supportMessage.create({ data: { conversationId: id, author: "SYSTEM", kind: "TEXT", body: departmentKey && departmentKey !== conversation.departmentKey ? `حُوّلت محادثتك إلى قسم ${departmentName(key)}.` : "حُوّلت محادثتك إلى موظف آخر." } });
    await audit(tx, conversation, user.id, "SUPPORT_CONVERSATION_TRANSFERRED", { oldValue: { departmentKey: conversation.departmentKey, assignedUserId: conversation.assignedUserId }, newValue: { departmentKey: key, assignedUserId: next, reason } });
    return { conversation: { ...updated, assignedUserId: next } };
  });
  if (result.conversation) await alertStaff(result.conversation, `محوّلة إليك: ${reason}`);
  return result;
}

export async function closeConversation(user, id, { now = new Date() } = {}) {
  return locked(id, await staffScope(user), async (tx, conversation) => {
    if (!canAnswer(user, conversation)) refuseWith(refusal(403, "ASSIGNED_TO_OTHER", "هذه المحادثة مع موظف آخر."));
    if (conversation.status === "CLOSED") return { conversation };
    await tx.supportMessage.create({ data: { conversationId: id, author: "SYSTEM", body: "أُغلقت المحادثة. قيّم الخدمة إن أحببت، أو اكتب رسالة جديدة لفتحها." } });
    const updated = await tx.supportConversation.update({ where: { id }, data: { status: "CLOSED", closedAt: now, needsAttention: false, staffReadAt: now, lastMessageAt: now } });
    await audit(tx, conversation, user.id, "SUPPORT_CONVERSATION_CLOSED");
    return { conversation: updated };
  });
}

/** Back to the assistant: the next message is answered automatically. */
export async function returnToAssistant(user, id) {
  return locked(id, await staffScope(user), async (tx, conversation) => {
    if (!canAnswer(user, conversation)) refuseWith(refusal(403, "ASSIGNED_TO_OTHER", "هذه المحادثة مع موظف آخر."));
    if (conversation.status === "CLOSED") refuseWith(refusal(409, "CONVERSATION_CLOSED", "المحادثة مغلقة."));
    const updated = await tx.supportConversation.update({ where: { id }, data: { mode: "BOT", assignedUserId: null, handoffReason: null, needsAttention: false } });
    await audit(tx, conversation, user.id, "SUPPORT_CONVERSATION_TO_ASSISTANT");
    return { conversation: updated };
  });
}

// ------------------------------------------------------------------ knowledge

// How close a stored question must be for its different answer to be a conflict.
const SAME_QUESTION = 0.5;
const plain = (text) => String(text || "").replace(/[\s\p{P}]+/gu, " ").trim();

/**
 * An employee's answer proposed as knowledge: personal details removed, kept
 * PENDING for a manager (whatsapp-bot/learning), and marked as a conflict when
 * an approved answer to the same question says something else. Nothing is used
 * by the assistant until a manager approves it.
 */
export async function proposeKnowledge(user, id, messageId, { question, answer: edited = null }) {
  const conversation = await prisma.supportConversation.findFirst({ where: { AND: [{ id }, await staffScope(user)] }, select: { id: true, customerName: true, organizationId: true, slots: true } });
  const message = conversation && await prisma.supportMessage.findFirst({ where: { id: messageId, conversationId: id, author: "STAFF", kind: "TEXT" } });
  if (!message) return NOT_FOUND;
  if (message.meta?.knowledgeItemId) return { refusal: refusal(409, "ALREADY_PROPOSED", "سبق اقتراح هذا الرد.") };
  const names = [conversation.customerName].filter(Boolean);
  const clean = { question: redactText(question, { names }).text.slice(0, 200), answer: redactText(edited || message.body, { names }).text.slice(0, 1500) };
  if (looksPersonal(clean.question) || looksPersonal(clean.answer)) return { refusal: refusal(400, "PERSONAL_DATA", "في النص بيانات شخصية. احذفها ثم أعد الاقتراح.") };
  const pending = await prisma.botLearningItem.findMany({ where: { kind: "EXAMPLE", status: "PENDING", source: "SUPPORT_CHAT" }, select: { id: true, question: true, answer: true }, take: 500 });
  const [near] = search(await learnedIndex(), clean.question, { limit: 1, min: SAME_QUESTION });
  const rival = near && plain(near.doc.answer) !== plain(clean.answer) ? { id: near.doc.id, type: near.doc.type, question: near.doc.question, answer: near.doc.answer } : null;
  const twin = pending.find((p) => plain(p.question) === plain(clean.question) && plain(p.answer) !== plain(clean.answer));
  const conflict = rival || (twin ? { id: twin.id, type: "PENDING", question: twin.question, answer: twin.answer } : null);
  const item = await prisma.$transaction(async (tx) => {
    const created = await tx.botLearningItem.create({ data: { kind: "EXAMPLE", status: "PENDING", source: "SUPPORT_CHAT", ...clean, service: conversation.slots?.service || null, createdById: user.id, details: { ...(conflict ? { conflict } : {}) }, flags: conflict ? ["CONFLICTING_ANSWERS"] : [] } });
    await tx.supportMessage.update({ where: { id: messageId }, data: { meta: { ...(message.meta || {}), knowledgeItemId: created.id } } });
    return created;
  });
  if (conflict) await notifyAdmins({ organizationId: conversation.organizationId, title: "إجابتان متعارضتان", message: `«${clean.question}»: إجابة مقترحة تخالف إجابة موجودة. اختر الصحيحة من مركز التعليم.`, type: "KNOWLEDGE_CONFLICT" });
  return { item: { id: item.id, question: item.question, answer: item.answer, conflict } };
}

// ------------------------------------------------------------------ rating

export async function rateConversation(owner, id, { rating, comment = null }, { now = new Date() } = {}) {
  const result = await locked(id, ownerWhere(owner), async (tx, conversation) => {
    if (conversation.rating !== null) refuseWith(refusal(409, "ALREADY_RATED", "شكرًا، سجّلنا تقييمك من قبل."));
    const last = await tx.supportMessage.findFirst({ where: { conversationId: id, author: { in: ["STAFF", "BOT"] }, kind: { not: "NOTE" } }, orderBy: { createdAt: "desc" } });
    if (!last) refuseWith(refusal(409, "NOTHING_TO_RATE", "يمكنك التقييم بعد وصول رد."));
    // The employee who last answered; an assistant-only conversation rates nobody.
    const staff = await tx.supportMessage.findFirst({ where: { conversationId: id, author: "STAFF", kind: { not: "NOTE" } }, orderBy: { createdAt: "desc" }, select: { staffUserId: true } });
    const updated = await tx.supportConversation.update({ where: { id }, data: { rating, ratingComment: comment, ratedUserId: staff?.staffUserId || null, ratedAt: now } });
    await audit(tx, conversation, null, "SUPPORT_CONVERSATION_RATED", { newValue: { rating, ratedUserId: updated.ratedUserId } });
    return { conversation: updated };
  });
  if (result.conversation) {
    const { ratingAlertAt } = await supportSetting.read(result.conversation.organizationId);
    // For a manager to look into. Nothing is decided about the employee here.
    if (rating <= ratingAlertAt) await notifyAdmins({ organizationId: result.conversation.organizationId, title: "تقييم منخفض يحتاج مراجعة", message: `${result.conversation.customerName || "عميل"}: ${rating} من 5${comment ? ` — ${comment.slice(0, 120)}` : ""}.`, type: "SUPPORT_RATING", contactRequestId: result.conversation.contactRequestId });
  }
  return result;
}

/** Managers: everyone's ratings. An employee: only their own. */
export async function ratings(user, { days = 90, now = new Date() } = {}) {
  const manager = MANAGERS.includes(user.role);
  const rows = await prisma.supportConversation.findMany({ where: { organizationId: user.organizationId, rating: { not: null }, ratedAt: { gte: new Date(now.getTime() - days * 86_400_000) }, ...(manager ? {} : { ratedUserId: user.id }) }, orderBy: { ratedAt: "desc" }, take: 1000, select: { id: true, rating: true, ratingComment: true, ratedAt: true, ratedUserId: true, contactRequestId: true } });
  const names = await staffNames(rows.map((r) => r.ratedUserId));
  const groups = Map.groupBy(rows, (r) => r.ratedUserId || "ASSISTANT");
  return {
    summary: [...groups].map(([id, list]) => ({ userId: id === "ASSISTANT" ? null : id, name: id === "ASSISTANT" ? "المساعد الآلي" : names.get(id) || "موظف سابق", count: list.length, average: Math.round((list.reduce((sum, r) => sum + r.rating, 0) / list.length) * 10) / 10 })),
    latest: rows.slice(0, 50).map((r) => ({ conversationId: r.id, rating: r.rating, comment: r.ratingComment, at: r.ratedAt, name: r.ratedUserId ? names.get(r.ratedUserId) || "موظف سابق" : "المساعد الآلي" })),
  };
}

// ------------------------------------------------------------------ files and retention

export async function conversationFile(where, id, messageId) {
  const message = await prisma.supportMessage.findFirst({ where: { id: messageId, conversationId: id, filePath: { not: null }, conversation: where }, select: { filePath: true, fileName: true, mimeType: true } });
  return message || null;
}

/** Deletes conversations closed for longer than the organization keeps them. */
export async function applyRetention({ now = new Date() } = {}) {
  const organizations = await prisma.supportConversation.groupBy({ by: ["organizationId"], where: { status: "CLOSED" } });
  let deleted = 0;
  for (const { organizationId } of organizations) {
    const { retentionDays } = await supportSetting.read(organizationId);
    if (!retentionDays) continue;
    const old = await prisma.supportConversation.findMany({ where: { organizationId, status: "CLOSED", closedAt: { lt: new Date(now.getTime() - retentionDays * 86_400_000) } }, take: 200, select: { id: true, messages: { where: { filePath: { not: null } }, select: { filePath: true } } } });
    for (const conversation of old) {
      const { count } = await prisma.supportConversation.deleteMany({ where: { id: conversation.id, status: "CLOSED" } });
      if (!count) continue;
      conversation.messages.forEach((m) => removeSupportFile(m.filePath));
      deleted += 1;
    }
  }
  return deleted;
}
