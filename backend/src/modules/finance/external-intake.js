import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { z } from "zod";
import prisma from "../../config/database.js";
import { resolveUploadPath } from "../../config/uploadRoot.js";
import { detectMimeTypeFromSignature } from "../../middleware/upload.middleware.js";
import { SUPPORTED_CURRENCIES } from "../../utils/enums.js";
import { logActivity } from "../../utils/activityLog.js";
import { normalizeTransferReference } from "../payment-settlement/transfer-reference.js";
import { canLink, requestScope } from "../whatsapp-bot/inbox-image.js";
import { businessDay } from "./journal-model.js";
import { digest } from "./period.js";
import { record } from "./review.js";
import { minor, financialDay, checkAllocation, requireIntake as check } from "./external-rules.js";

// Evidence and allocations only. The payment that generated each official
// receipt is already booked. No second Payment, sale, or cash entry here.
const IN = "EXTERNAL_INTAKE";
const DECISION = "EXTERNAL_DECISION";
const USED = "EXTERNAL_ALLOCATION";
const field = z.string().trim().min(1).max(120);
const intake = z.object({
  payer: field, destination: z.enum(["AGENCY","CASH","PERSONAL"]),
  receiver: field, day: field, amount: field, currency: z.enum(SUPPORTED_CURRENCIES),
  reference: field, note: z.string().trim().max(500).default(""),
}).strict();
const decision = z.discriminatedUnion("action", [
  z.object({ action: z.literal("REJECT"), reason: z.string().trim().min(4).max(500) }).strict(),
  z.object({ action: z.literal("PREVIEW"), numbers: z.array(field).min(1).max(50) }).strict(),
  z.object({ action: z.literal("MATCH"), numbers: z.array(field).min(1).max(50),
    verified: z.literal(true), revision: field, reason: z.string().trim().min(4).max(500) }).strict(),
]);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const evidence = name => resolveUploadPath("finance-evidence", name);
const actor = { select: { fullName: true } };
function org(user) {
  check(user?.organizationId && user.id, "تعذر تحديد الوكالة", 403);
  return user.organizationId;
}
async function lock(tx, organizationId) {
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
}
async function audit(req, action, entityId) {
  await logActivity({ userId:req.user.id, organizationId:req.user.organizationId, entity:"ExternalIntake", action, entityId, req });
}
async function claimMessage(tx, user, message, id) {
  const current = await tx.waConversation.findUnique({ where:{ id:message.conversationId } });
  const scope = requestScope(user, current);
  check(scope && canLink(message.meta), "تعذر استخدام الرسالة", 403);
  if (user.role === "EMPLOYEE") {
    check(await tx.contactRequest.findFirst({where:scope, select:{id:true}}), "تغيّر تكليف الطلب", 403);
  }
  const claim = await tx.waMessage.updateMany({
    where: { id:message.id, conversationId:current.id, mediaId:message.mediaId, author:"CUSTOMER",
      direction:"INBOUND", kind:"IMAGE", meta:{equals:message.meta} },
    data: { meta:{ ...message.meta, linkedIntake:id, linkedBy:user.id } }
  });
  check(claim.count === 1, "سبق استخدام الرسالة أو تغيّرت");
}

export async function submitExternal(req, res) {
  const user = req.user;
  const organizationId = org(user);
  const parsed = intake.safeParse(req.body);
  check(parsed.success, "أكمل بيانات التحصيل وتحقق من العملة", 400);
  const input = parsed.data;
  const reference = normalizeTransferReference(input.reference);
  check(reference, "أدخل مرجعاً من ٤ إلى ٤٠ حرفاً لاتينياً أو رقماً", 400);
  const amount = (minor(input.amount) / 100).toFixed(2);
  financialDay(input.day, businessDay());
  const inbox = res.locals.inbox;
  const bytes = inbox?.bytes ?? req.file?.buffer;
  const mime = detectMimeTypeFromSignature(bytes);
  check(bytes && bytes.length <= 5*1024*1024 && ["image/jpeg","image/png"].includes(mime)
    && mime === (inbox?.mime ?? req.file?.mimetype), "أرفق صورة إثبات JPG أو PNG حتى ٥ ميغابايت", 400);
  const fingerprint = hash(bytes);
  const name = randomUUID();
  const file = evidence(name);
  await mkdir(resolveUploadPath("finance-evidence"), { recursive:true, mode:0o700 });
  await writeFile(file, bytes, { flag:"wx", mode:0o600 });
  let result;
  try {
    result = await prisma.$transaction(async tx => {
      await lock(tx, organizationId);
      const matches = await tx.financeControl.findMany({
        where:{ organizationId, kind:IN, OR:[
          {payload:{path:["reference"],equals:reference}},
          {payload:{path:["fingerprint"],equals:fingerprint}}
        ]}, select:{id:true}
      });
      if (matches.length) {
        const rejected = await tx.financeControl.count({where:{organizationId,kind:DECISION,
          scope:{in:matches.map(m=>m.id)},payload:{path:["action"],equals:"REJECT"}}});
        check(rejected === matches.length, "سبق تقديم المرجع أو صورة الإثبات. راجع سجل التحصيل.");
      }
      const holder = input.destination === "PERSONAL" ? await tx.user.findFirst({
        where:{organizationId,employeeNo:input.receiver,status:"ACTIVE",role:{in:["ADMIN","SUPER_ADMIN","EMPLOYEE","ACCOUNTANT"]}},
        select:{id:true,fullName:true}
      }) : null;
      check(input.destination !== "PERSONAL" || holder, "راجع الرقم الوظيفي لصاحب العهدة", 400);
      const row = await record(tx,user,IN,name,{
        ...input, reference, amount, holder, fingerprint, mime,
        channel:inbox ? "WHATSAPP" : "MANUAL", messageId:inbox?.row.id ?? null
      });
      if (inbox) await claimMessage(tx,user,inbox.row,row.id);
      return row;
    }, { isolationLevel:"ReadCommitted", timeout:15000 });
  } catch (error) {
    await unlink(file).catch(()=>{});
    throw error;
  }
  await audit(req,"EXTERNAL_SUBMITTED",result.id);
  res.status(201).json({success:true,data:result});
}

export async function externalQueue(req,res) {
  const organizationId = org(req.user);
  const rows = await prisma.financeControl.findMany({
    where:{organizationId,kind:{in:[IN,DECISION]}}, include:{actor}, orderBy:{createdAt:"desc"}
  });
  const actions = new Map(rows.filter(r=>r.kind===DECISION).map(r=>[r.scope,r]));
  const data = rows.filter(r=>r.kind===IN).map(r=>{
    const {amount,currency,payer,day,reference,channel,receiver,destination,holder,note} = r.payload;
    const d = actions.get(r.id);
    return {id:r.id,amount,currency,payer,day,reference,channel,receiver,destination,note,
      holder:holder?.fullName, enteredBy:r.actor.fullName, createdAt:r.createdAt,
      canReview:!d && req.user.id!==r.actorId && req.user.id!==holder?.id,
      decision:d ? {...d.payload,by:d.actor.fullName,at:d.createdAt} : null};
  });
  res.set("Cache-Control","private, no-store").json({success:true,data});
}

async function loadProof(row) {
  check(/^[a-f0-9-]{36}$/.test(row.scope), "تعذر قراءة الإثبات");
  const bytes = await readFile(evidence(row.scope)).catch(()=>null);
  check(bytes && hash(bytes) === row.payload.fingerprint, "الإثبات مفقود أو تغيّر. أوقف المطابقة وراجع المسؤول.");
  return bytes;
}
export async function externalProof(req,res) {
  const row = await prisma.financeControl.findFirst({where:{organizationId:org(req.user),id:req.params.id,kind:IN}});
  check(row,"التحصيل غير موجود",404);
  const bytes = await loadProof(row);
  await audit(req,"EXTERNAL_PROOF_VIEW",row.id);
  res.set("Cache-Control","private, no-store").json({success:true,data:{mime:row.payload.mime,image:bytes.toString("base64")}});
}

async function preview(tx,organizationId,row,numbers) {
  const receipts = await tx.paymentReceipt.findMany({
    where:{organizationId,receiptNo:{in:numbers},OR:[
      {paymentId:null,contactRequest:{organizationId}},
      {contactRequestId:null,payment:{order:{organizationId}}}
    ]},
    select:{id:true,receiptNo:true,orderReference:true,customerName:true,currency:true,amount:true,
      settlementCurrency:true,settlementAmount:true,contactRequest:{select:{paymentStatus:true}},
      payment:{select:{kind:true,status:true,reviewStatus:true,referenceNumber:true}}},
    orderBy:{receiptNo:"asc"}
  });
  checkAllocation(row.payload,numbers,receipts);
  const ids = receipts.map(r=>r.id);
  check(!await tx.financeControl.count({where:{organizationId,kind:USED,scope:{in:ids}}}),"أحد السندات مرتبط بتحصيل آخر");
  const lines = receipts.map(r=>({
    id:r.id, receiptNo:r.receiptNo, order:r.orderReference, customer:r.customerName,
    amount:String(r.settlementAmount ?? r.amount), currency:r.settlementCurrency ?? r.currency,
    reference:r.payment?.referenceNumber ?? null
  }));
  const revision = digest([row.id,row.payload.fingerprint,lines]);
  return {lines,revision};
}

export async function reviewExternal(req,res) {
  const user = req.user;
  const organizationId = org(user);
  const parsed = decision.safeParse(req.body);
  check(parsed.success,"راجع السندات وأدخل سبب القرار",400);
  const b = parsed.data;
  const result = await prisma.$transaction(async tx=>{
    if (b.action!=="PREVIEW") await lock(tx,organizationId);
    const row = await tx.financeControl.findFirst({where:{id:req.params.id,organizationId,kind:IN}});
    check(row,"التحصيل غير موجود",404);
    check(row.actorId!==user.id && row.payload.holder?.id!==user.id,"مطلوب مراجع مستقل عن المدخل وصاحب العهدة",403);
    check(!await tx.financeControl.findFirst({where:{organizationId,kind:DECISION,scope:row.id}}),"سبق حسم التحصيل");
    if (b.action==="REJECT") return record(tx,user,DECISION,row.id,b);
    const snapshot = await preview(tx,organizationId,row,b.numbers);
    if (b.action==="PREVIEW") return snapshot;
    check(snapshot.revision===b.revision,"تغيّرت السندات. أعد المعاينة");
    await loadProof(row);
    for (const line of snapshot.lines) await record(tx,user,USED,line.id,{intakeId:row.id,amount:line.amount,currency:line.currency});
    return record(tx,user,DECISION,row.id,{action:b.action,reason:b.reason,...snapshot});
  },{isolationLevel:"ReadCommitted",timeout:15000});
  await audit(req,"EXTERNAL_"+b.action,req.params.id);
  res.set("Cache-Control","private, no-store").json({success:true,data:result});
}
