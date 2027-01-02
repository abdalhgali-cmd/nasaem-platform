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
const DROP = "CUSTODY_DEPOSIT";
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

const deposit = intake.omit({payer:true}).extend({destination:z.enum(["AGENCY","CASH"])}).strict();
const depositDecision = z.union([
  z.object({action:z.literal("APPROVE"), verified:z.literal(true), reason:z.string().trim().min(4).max(500)}).strict(),
  z.object({action:z.literal("REJECT"), reason:z.string().trim().min(4).max(500)}).strict()
]);
function balance(parent, drops, actions) {
  let remaining=minor(parent.payload.amount);
  let pending=false;
  for(const d of drops){
    const decision=actions.get(d.id);
    if(!decision) pending=true;
    if(decision?.payload.action==="APPROVE") remaining-=minor(d.payload.amount);
  }
  check(remaining>=0,"راجع رصيد العهدة");
  return {remaining:(remaining/100).toFixed(2),pending};
}
async function custody(tx,organizationId,id) {
  const parent=await tx.financeControl.findFirst({where:{organizationId,id,kind:IN}});
  check(parent && parent.payload.destination==="PERSONAL" && parent.payload.holder?.id,"العهدة غير موجودة",404);
  const drops=await tx.financeControl.findMany({where:{organizationId,kind:DROP,payload:{path:["parentId"],equals:id}}});
  const decisions=await tx.financeControl.findMany({where:{organizationId,kind:DECISION,scope:{in:[id,...drops.map(d=>d.id)]}}});
  const actions=new Map(decisions.map(d=>[d.scope,d]));
  check(actions.get(id)?.payload.action==="MATCH","طابق سندات التحصيل أولاً");
  return {parent,...balance(parent,drops,actions)};
}
export const submitExternal=(req,res)=>submit(req,res,null);
export const submitDeposit=(req,res)=>submit(req,res,req.params.id);
async function submit(req, res, parentId) {
  const user = req.user;
  const organizationId = org(user);
  const parsed = (parentId ? deposit : intake).safeParse(req.body);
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
      if(parentId){
        const {parent,pending,remaining}=await custody(tx,organizationId,parentId);
        // An employee records remittances of their own custody only; finance
        // staff may record them for anyone. Approval stays independent.
        check(user.role!=="EMPLOYEE" || parent.payload.holder.id===user.id,"يسجل الموظف توريد عهدته فقط",403);
        check(!pending,"هناك توريد قيد المراجعة");
        check(input.day>=parent.payload.day,"تاريخ التوريد يسبق التحصيل",400);
        check(input.currency===parent.payload.currency && remaining!=="0.00" && minor(amount)<=minor(remaining),"راجع عملة العهدة والمبلغ المتبقي");
      }
      const matches = await tx.financeControl.findMany({
        where:{ organizationId, kind:{in:[IN,DROP]}, OR:[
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
      const row = await record(tx,user,parentId ? DROP : IN,name,{
        ...(parentId ? {parentId} : {}),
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
  await audit(req,parentId ? "CUSTODY_SUBMITTED" : "EXTERNAL_SUBMITTED",result.id);
  res.status(201).json({success:true,data:result});
}

export async function externalQueue(req,res) {
  const organizationId = org(req.user);
  const rows = await prisma.financeControl.findMany({
    where:{organizationId,kind:{in:[IN,DROP,DECISION]}}, include:{actor}, orderBy:{createdAt:"desc"}
  });
  const actions = new Map(rows.filter(r=>r.kind===DECISION).map(r=>[r.scope,r]));
  const grouped=new Map();
  for(const row of rows.filter(r=>r.kind===DROP)){
    const id=row.payload.parentId;
    if(!grouped.has(id)) grouped.set(id,[]);
    grouped.get(id).push(row);
  }
  // An employee sees only the matched personal custodies they hold.
  const own = req.user.role==="EMPLOYEE";
  const data = rows.filter(r=>r.kind===IN && (!own || (r.payload.holder?.id===req.user.id && actions.get(r.id)?.payload.action==="MATCH"))).map(r=>{
    const {amount,currency,payer,day,reference,channel,receiver,destination,holder,note} = r.payload;
    const d = actions.get(r.id);
    const deposits=grouped.get(r.id)??[];
    const custody=holder && d?.payload.action==="MATCH" ? {
      ...balance(r,deposits,actions),
      deposits:deposits.map(x=>{
        const decision=actions.get(x.id);
        const {amount,day,reference,receiver,destination,note}=x.payload;
        return {id:x.id,amount,day,reference,receiver,destination,note,by:x.actor.fullName,
          canReview:!decision && ![x.actorId,r.actorId,holder.id].includes(req.user.id),
          decision:decision ? {...decision.payload,by:decision.actor.fullName,at:decision.createdAt}:null};
      })
    }:null;
    return {custody,id:r.id,amount,currency,payer,day,reference,channel,receiver,destination,note,
      holder:holder?.fullName, enteredBy:r.actor.fullName, createdAt:r.createdAt,
      canReview:!d && req.user.id!==r.actorId && req.user.id!==holder?.id,
      decision:d ? {...d.payload,by:d.actor.fullName,at:d.createdAt} : null};
  });
  // SEC-08: the finance queue is paged on the server. The counts on the tabs
  // come from every row the caller may see, never from the current page.
  const isOpen=r=>Boolean(r.custody && r.custody.remaining!=="0.00");
  const totals={pending:data.filter(r=>!r.decision).length,history:data.filter(r=>r.decision).length,open:data.filter(isOpen).length};
  const view=String(req.query.view||"");
  if(!["pending","history","open"].includes(view)) {
    return res.set("Cache-Control","private, no-store").json({success:true,data,meta:{totals}});
  }
  const q=String(req.query.q||"").trim().toLowerCase().slice(0,100);
  const pageSize=Math.min(Math.max(Number.parseInt(req.query.pageSize,10)||20,1),100);
  const inView=data.filter(r=>view==="open"?isOpen(r):Boolean(r.decision)===(view==="history"))
    .filter(r=>!q || [r.id,r.reference,r.payer,r.receiver,r.holder,r.enteredBy,r.note].join(" ").toLowerCase().includes(q));
  const pages=Math.max(Math.ceil(inView.length/pageSize),1);
  const page=Math.min(Math.max(Number.parseInt(req.query.page,10)||1,1),pages);
  res.set("Cache-Control","private, no-store").json({success:true,data:inView.slice((page-1)*pageSize,page*pageSize),
    meta:{totals,view,q,page,pageSize,pages,total:inView.length}});
}

async function loadProof(row) {
  check(/^[a-f0-9-]{36}$/.test(row.scope), "تعذر قراءة الإثبات");
  const bytes = await readFile(evidence(row.scope)).catch(()=>null);
  check(bytes && hash(bytes) === row.payload.fingerprint, "الإثبات مفقود أو تغيّر. أوقف المطابقة وراجع المسؤول.");
  return bytes;
}
export async function externalProof(req,res) {
  const row = await prisma.financeControl.findFirst({where:{organizationId:org(req.user),id:req.params.id,kind:{in:[IN,DROP]}}});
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

export async function decideDeposit(req,res){
  const user=req.user;
  const organizationId=org(user);
  const parsed=depositDecision.safeParse(req.body);
  check(parsed.success,"أدخل سبب القرار وأكّد التحقق عند الاعتماد",400);
  const b=parsed.data;
  const result=await prisma.$transaction(async tx=>{
    await lock(tx,organizationId);
    const row=await tx.financeControl.findFirst({where:{organizationId,id:req.params.id,kind:DROP}});
    check(row,"التوريد غير موجود",404);
    const {parent,remaining}=await custody(tx,organizationId,row.payload.parentId);
    check(![row.actorId,parent.actorId,parent.payload.holder.id].includes(user.id),"يلزم مراجع مستقل للتوريد",403);
    check(!await tx.financeControl.findFirst({where:{organizationId,kind:DECISION,scope:row.id}}),"سبق حسم التوريد");
    if(b.action==="APPROVE"){
      check(row.payload.currency===parent.payload.currency && remaining!=="0.00" && minor(row.payload.amount)<=minor(remaining),"راجع رصيد العهدة");
      await loadProof(row);
    }
    return record(tx,user,DECISION,row.id,{...b,parentId:parent.id});
  },{isolationLevel:"ReadCommitted",timeout:15000});
  await audit(req,"CUSTODY_"+b.action,req.params.id);
  res.json({success:true,data:result});
}
