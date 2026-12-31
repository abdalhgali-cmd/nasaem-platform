import { reports } from "./journal-reports.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import prisma from "../../config/database.js";
import { activeEntries, businessDay, money, register, saleRows, statement } from "./journal-model.js";

const branch = {select:{id:true,name:true,organizationId:true}};
const assignedUser = {select:{id:true,fullName:true,organizationId:true,branch}};
const price = { amount:true, currency:true };
const input = z.object({
  clientKey:z.string().uuid(), day:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  kind:z.enum(["OPEN","CLOSE","BILL","PAY","DEBT","COLLECT","COST","EXPENSE","IN","OUT","RECEIPT","REVERSE"]),
  amount:z.string().regex(/^\d{1,14}(\.\d{1,2})?$/), currency:z.string().regex(/^[A-Z]{3}$/),
  memo:z.string().trim().min(2).max(220),
  channel:z.enum(["CASH","BANK","BOOK"]),
  party:z.string().trim().min(1).max(100).optional(),
  account:z.string().trim().min(1).max(80).optional(),
  transactionKey:z.string().min(1).max(120).optional(),
  component:z.string().min(1).max(120).optional(),
  category:z.string().trim().min(1).max(70).optional(),
  rate:z.string().regex(/^\d{1,12}(\.\d{1,8})?$/).optional(),
  reverses:z.string().min(1).max(80).optional(),
}).strict();

function check(ok, message, statusCode = 400) {
  if (!ok) throw Object.assign(new Error(message), { statusCode });
}

async function snapshot(tx, organizationId) {
  check(organizationId, "تعذر تحديد الوكالة", 403);
  const entries = await tx.financeEntry.findMany({ where:{organizationId},
    orderBy:[{createdAt:"desc"},{id:"desc"}], include:{actor:{select:{fullName:true}}} });
  const orders = await tx.order.findMany({ where:{organizationId,customer:{organizationId}},
    select:{id:true,branch,assignedUser,orderNumber:true,status:true,currency:true,totalAmount:true,customer:{select:{fullName:true}},
      items:{select:{id:true,supplierCost:true,service:{select:{name:true}},supplier:{select:{name:true,code:true}}}},
      payments:{select:{...price,id:true,paidAt:true,reviewedAt:true,status:true,kind:true,reviewStatus:true,receipt:{select:{receiptNo:true}}}}} });
  const requests = await tx.contactRequest.findMany({where:{organizationId,OR:[
    {invoice:{status:"APPROVED"}},{paymentReceipt:{organizationId}},{selectedOfferId:{not:null}}]},
    select:{id:true,name:true,assignedUser,paymentConfirmedAt:true,outcome:true,paymentStatus:true,invoice:{select:{...price,status:true}},
      selectedOffer:{select:{...price,contactRequestId:true}},refunds:{where:{organizationId},select:price},
      paymentReceipt:{select:{...price,id:true,paidAt:true,organizationId:true,orderReference:true,receiptNo:true,settlementAmount:true,settlementCurrency:true}}}});
  for (const item of [...orders,...requests]) {
    const user=item.assignedUser;
    const staff=user?.organizationId===organizationId ? user : null;
    const location="branch" in item ? item.branch : staff?.branch;
    item.staff=staff ? {id:staff.id,name:staff.fullName} : null;
    item.branch=location?.organizationId===organizationId ? {id:location.id,name:location.name} : null;
  }
  for (const r of requests) {
    if (r.paymentReceipt?.organizationId !== organizationId) r.paymentReceipt = null;
    if (r.selectedOffer?.contactRequestId !== r.id) r.selectedOffer = null;
  }
  const active = activeEntries(entries);
  return {entries,active,...statement(saleRows(orders,requests),active)};
}

export async function journalView(user, day = businessDay()) {
  check(typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0,10) === day, "تاريخ غير صالح");
  const {entries,active,accounts,transactions} = await prisma.$transaction(tx => snapshot(tx,user.organizationId),
    {isolationLevel:"RepeatableRead",timeout:15000});
  const current = new Set(active.map(e=>e.id));
  const currencies = [...new Set(active.filter(e => e.day === day && e.kind === "OPEN").map(e=>e.currency))];
  const unsettled = active.filter(e=>e.kind==="OPEN" && !active.some(c=>c.kind==="CLOSE" && c.day===e.day && c.currency===e.currency));
  const expenses = new Map();
  for (const e of active.filter(e=>e.day===day && e.kind==="EXPENSE")) {
    const key = JSON.stringify([e.currency,e.category,!!e.transactionKey]);
    const group = expenses.get(key) || {category:e.category,currency:e.currency,direct:!!e.transactionKey,amount:"0.00"};
    group.amount = money(group.amount).plus(e.amount).toFixed(2);
    expenses.set(key,group);
  }
  return {day,today:businessDay(),report:reports(transactions,accounts,active,day.slice(0,7)),transactions,accounts,expenses:[...expenses.values()],
    pending:unsettled.map(e=>({day:e.day,currency:e.currency})),
    registers:currencies.map(c=>register(active,day,c)),
    history:entries.filter(e=>e.day===day).map(e=>({
      id:e.id,kind:e.kind,amount:money(e.amount).toFixed(2),currency:e.currency,channel:e.channel,memo:e.memo,
      account:e.account,party:e.party,reference:e.transactionKey,rate:e.rate,targetCurrency:e.targetCurrency,
      category:e.category,actor:e.actor.fullName,at:e.createdAt,reverses:e.reverses,active:current.has(e.id)
    }))};
}

export async function postEntry(user, body) {
  check(user?.id && user.organizationId,"تعذر تحديد الموظف والوكالة",403);
  const result = input.safeParse(body);
  check(result.success,"راجع المبلغ والعملة والبيان. المبلغ بخانتين عشريتين كحد أقصى.");
  const b = result.data;
  const {organizationId,id:actorId} = user;
  const fingerprint = createHash("sha256").update(JSON.stringify([actorId,b])).digest("hex");
  return prisma.$transaction(async tx => {
    // Serialize writes per agency, including empty registers and retries.
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
    const prior = await tx.financeEntry.findUnique({where:{organizationId_clientKey:{organizationId,clientKey:b.clientKey}}});
    if (prior) {
      check(prior.fingerprint===fingerprint,"تغيّرت تفاصيل الحركة المرسلة سابقاً",409);
      return {id:prior.id,replayed:true};
    }
    const {active,transactions,accounts} = await snapshot(tx,organizationId);
    const {kind,day,currency,channel} = b;
    const amount = money(b.amount);
    const today = businessDay();
    const box = register(active,day,currency);
    const manager = ["SUPER_ADMIN","ADMIN"].includes(user.role);
    const sale = transactions.find(s=>s.key===b.transactionKey);
    const isCash = channel==="CASH";
    const allowed = ["EXPENSE","COLLECT","PAY"].includes(kind) ? ["BANK","CASH"]
      : ["RECEIPT","OUT","IN"].includes(kind) ? ["CASH"] : ["BOOK"];
    check(allowed.includes(channel),"وسيلة حركة غير صحيحة");
    check(day===today || (kind==="CLOSE" && day<today && box.opening!==null),"سجّل الحركة بتاريخ اليوم بتوقيت السودان",409);
    check(amount.gt(0) || ["COST","OPEN","CLOSE","REVERSE"].includes(kind),"المبلغ يجب أن يكون موجباً");
    const row = {organizationId,actorId,day,kind,channel,currency,amount:b.amount,memo:b.memo,clientKey:b.clientKey,fingerprint};
    if (isCash || kind==="CLOSE") {
      check(box.opening!==null && box.counted===null,"افتح صندوق العملة أولاً أو راجع إقفال اليوم",409);
    }
    if (isCash && ["PAY","EXPENSE","OUT"].includes(kind)) check(amount.lte(box.expected),"رصيد الصندوق لا يكفي",409);
    if (kind==="OPEN") {
      const last = active.filter(e=>e.currency===currency && ["OPEN","CLOSE"].includes(e.kind))
        .sort((a,b)=>b.day.localeCompare(a.day) || a.kind.localeCompare(b.kind))[0];
      check(!last || (last.kind==="CLOSE" && last.day<day),"الصندوق مفتوح أو أُقفل لهذا اليوم",409);
      if (last) check(amount.eq(last.amount),"الافتتاح يجب أن يطابق آخر جرد: "+fixedValue(last.amount),409);
    }
    if (kind==="CLOSE") {
      check(b.component===box.expected,"تغيّر رصيد الصندوق، حدّث الصفحة وراجع الجرد",409);
      row.component=box.expected;
    }
    if (kind==="REVERSE") {
      check(manager,"عكس القيد للمدير فقط",403);
      const old=active.find(e=>e.id===b.reverses);
      if (old?.channel==="BANK") {
        const linked=await tx.treasuryEvent.findMany({where:{organizationId,OR:[{journalId:old.id},{kind:"REVERSE"}]}});
        check(!activeEntries(linked).length,"اعكس الحركة المصرفية المرتبطة أولاً",409);
      }
      check(old && !["OPEN","CLOSE"].includes(old.kind) && old.currency===currency && old.day===day && amount.eq(old.amount),"لا يمكن عكس هذه الحركة",409);
      if (old.channel==="CASH") {
        check(box.counted===null,"لا يمكن تعديل صندوق مقفل",409);
        check(money(register(active.filter(e=>e.id!==old.id),day,currency).expected).gte(0),"العكس يجعل الرصيد سالباً",409);
      }
      if (old.kind==="COST") check(!active.some(e=>e.kind==="PAY" && e.component===old.id),"اعكس دفعات التكلفة المرتبطة أولاً",409);
      if (old.kind==="DEBT") check(amount.lte(accounts.find(a=>a.type==="customer" && a.account===old.account && a.currency===currency)?.balance ?? 0),"اعكس التحصيل أولاً",409);
      row.reverses=old.id;
    }
    if (["COST","BILL","PAY","DEBT","COLLECT"].includes(kind) && !(kind==="COST" && amount.isZero())) {
      const type=["DEBT","COLLECT"].includes(kind)?"customer":"supplier";
      check(b.account && b.party,"حدد رمز الحساب واسم صاحبه");
      const party=accounts.find(a=>a.type===type && a.account===b.account);
      check(!party || party.party===b.party,"رمز الحساب مستخدم باسم مختلف",409);
      if (kind==="COLLECT") {
        const due=accounts.find(a=>a.type===type && a.account===b.account && a.currency===currency);
        check(due && amount.lte(due.balance),"التحصيل أكبر من الدين المسجل بهذه العملة",409);
      }
      row.account=b.account; row.party=b.party;
    }
    if (kind==="EXPENSE") {
      check(b.category,"حدد تصنيف المصروف");
      row.category=b.category;
    }
    if (kind==="COST" || (kind==="EXPENSE" && b.transactionKey)) {
      check(sale,"المعاملة غير متاحة",404);
      row.transactionKey=sale.key;
      row.targetCurrency=sale.currency;
      if (sale.currency!==currency) {
        check(b.rate && money(b.rate).gt(0),"أدخل سعر التحويل إلى عملة المعاملة");
        row.rate=b.rate;
      } else check(!b.rate,"لا يلزم تحويل لنفس العملة");
      if (kind==="COST") {
        check(!sale.complete,"تكلفة المعاملة مسجلة بالفعل",409);
        if (sale.key.startsWith("order:")) {
          const line=sale.lines.find(l=>l.id===b.component);
          check(line && !line.recorded,"اختر بنداً لم تُسجل تكلفته",409);
          check(!line.account || amount.isZero() || (line.account===b.account && line.party===b.party),"استخدم مورد البند المسجل");
          row.component=line.id;
        } else {
          check(["PART","FINAL"].includes(b.category),"حدد ما إذا اكتملت تكلفة الطلب");
          row.category=b.category;
        }
      }
    }
    if (kind==="PAY" && (b.component || b.rate || b.transactionKey)) {
      const link=sale?.foreignCosts.find(c=>c.id===b.component);
      check(link && link.currency===currency && link.account===b.account && link.party===b.party,
        "راجع التكلفة وحساب المورد وعملة السداد",409);
      check(amount.lte(link.remaining),"تجاوز السداد الرصيد غير المخصص لهذه التكلفة",409);
      check(b.rate && money(b.rate).gt(0),"أدخل سعر الصرف الفعلي عند السداد");
      row.component=link.id;
      row.transactionKey=sale.key;
      row.targetCurrency=sale.currency;
      row.rate=b.rate;
    }
    if (kind==="RECEIPT") {
      const receipt=sale?.receipts.find(r=>r.id===b.component);
      check(receipt && receipt.currency===currency && amount.eq(receipt.amount),"التحصيل غير مطابق أو سبق إدخاله للصندوق",409);
      row.transactionKey=sale.key; row.component=receipt.id;
    }
    const entry=await tx.financeEntry.create({data:row});
    return {id:entry.id,replayed:false};
  },{timeout:15000,isolationLevel:"ReadCommitted"});
}
function fixedValue(value) { return money(value).toFixed(2); }
