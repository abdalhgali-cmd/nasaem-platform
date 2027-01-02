import {review,write} from "./review.js";
import { checkPeriod } from "./period.js";
import { snapshot } from "./journal.js";
import { staffOnly, payrollKinds } from "./payroll.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import prisma from "../../config/database.js";
import { activeEntries, businessDay, money } from "./journal-model.js";

const roots = {"1":"الأصول","2":"الالتزامات","3":"حقوق الملكية","4":"الإيرادات","5":"المصروفات"};
const defaults = {"1300":"سلف العاملين","1400":"تحصيلات قيد المطابقة","2200":"أجور مستحقة","4300":"مردودات خدمات","1200":"ذمم العملاء","2100":"ذمم الموردين","3100":"أرصدة افتتاحية","3200":"رأس المال",
  "4100":"إيرادات خدمات","4200":"مكاسب صرف","5100":"مصروفات تشغيل","5200":"رسوم مصرفية","5300":"خسائر صرف"};
const system = new Set(["1400","4300","1300","2200","3100","4200","5200","5300"]);
const counter = {ADVANCE:"1300",WAGES:"2200",PAY:"2100",COLLECT:"1200",EXPENSE:"5100"};
const amount = z.string().regex(/^\d{1,14}(\.\d{1,2})?$/);
const rate = z.string().regex(/^\d{1,12}(\.\d{1,8})?$/);
const base = {clientKey:z.string().uuid(),memo:z.string().trim().min(2).max(180)};
const code = z.string().regex(/^[1-5]\d{3,7}$/);
const movement = {...base,bank:code,amount,reference:z.string().trim().min(2).max(80)};
const input = z.discriminatedUnion("kind",[
  z.object({...base,kind:z.literal("ACCOUNT"),code,name:z.string().trim().min(2).max(70),
    currency:z.enum(["SAR","SDG","USD","OMR","EGP","AED"]).optional(),amount,rate:rate.optional()}).strict(),
  ...["IN","OUT"].map(kind=>z.object({...movement,kind:z.literal(kind),contra:code,rate:rate.optional(),journalId:z.string().min(1).optional()}).strict()),
  z.object({...movement,kind:z.literal("TRANSFER"),to:code,received:amount,fee:amount,rate:rate.optional()}).strict(),
  z.object({...base,kind:z.literal("REVERSE"),id:z.string().min(1)}).strict()
]);

function ensure(ok,message,statusCode=400) {
  if (!ok) throw Object.assign(new Error(message),{statusCode});
}
const fixed=n=>money(n).toFixed(2);
export const normalize=s=>s.normalize("NFKC").replace(/[٠-٩]/g,x=>String(x.charCodeAt(0)-1632)).toUpperCase().replace(/[\s-]/g,"");
const managed=user=>["ADMIN","SUPER_ADMIN"].includes(user.role);
const line=(code,amount,value=amount)=>({code,amount:fixed(amount),value:fixed(value)});
function sum(lines) {
  return lines.reduce((n,l)=>n.plus(l.value),money(0));
}
export async function book(tx,organizationId,sources,user) {
  ensure(organizationId,"تعذر تحديد الوكالة",403);
  const events=await tx.treasuryEvent.findMany({where:{organizationId},
    orderBy:[{createdAt:"desc"},{id:"desc"}],include:{actor:{select:{fullName:true}}}});
  const accounts=new Map();
  function add(code,name,currency=null) {
    accounts.set(code,{code,name,currency,parent:code[0],automatic:system.has(code),
      debit:"0.00",credit:"0.00",balance:"0.00",value:"0.00"});
  }
  for (const [code,name] of Object.entries(defaults)) add(code,name);
  for (const e of events) if(e.accountCode) add(e.accountCode,e.accountName,e.currency);
  const reversed=new Set(events.map(e=>e.reverses).filter(Boolean));
  const linked=new Set();
  const latest=new Map();
  const today=businessDay();
  const history=events.map(e=>{
    const live=!reversed.has(e.id)&&!e.reverses;
    if(live && e.journalId) linked.add(e.journalId);
    let reversible=live && e.kind!=="ACCOUNT" && e.day===today;
    for(const l of e.lines) {
      const a=accounts.get(l.code);
      a.balance=fixed(money(a.balance).plus(l.amount));
      a.value=fixed(money(a.value).plus(l.value));
      const side=money(l.value).lt(0)?"credit":"debit";
      a[side]=fixed(money(a[side]).plus(money(l.value).abs()));
      if (live && a.currency) {
        if(latest.has(l.code)) reversible=false;
        else latest.set(l.code,e.id);
      }
    }
    return {id:e.id,day:e.day,kind:e.kind,actor:e.actor.fullName,memo:e.memo,reference:e.reference,rate:e.rate,
      fee:e.lines.find(l=>l.code==="5200")?.nativeFee,lines:e.lines,journalId:e.journalId,reverses:e.reverses,reversed:reversed.has(e.id),reversible};
  });
  const {active,transactions}=sources || await snapshot(tx,organizationId);
  const pending=active.filter(e=>e.channel==="BANK" && counter[e.kind]&&!linked.has(e.id) &&
    (staffOnly(user)||!payrollKinds.includes(e.kind)))
    .map(e=>({id:e.id,day:e.day,memo:e.memo,currency:e.currency,amount:fixed(e.amount),contra:counter[e.kind],direction:e.kind==="COLLECT"?"IN":"OUT"}));
  for (const sale of transactions) {
    for(const r of sale.receipts) if(!linked.has(r.id)) pending.push({id:r.id,bankRef:r.bankRef,day:r.day||sale.paidDay,
      memo:sale.label+" · "+r.label,currency:r.currency,amount:r.amount,contra:"1400",direction:"IN"});
    for(const r of sale.openRefunds) pending.push({id:r.id,day:sale.returns.find(x=>"refund:"+x.id===r.id)?.day,
      memo:"استرداد · "+sale.label,currency:r.currency,amount:r.amount,contra:"4300",direction:"OUT"});
  }
  for (const c of await tx.financeControl.findMany({where:{organizationId,kind:{in:["ALLOCATE","LEVY"]}}})){
    const id="obligation:"+c.id;
    if(linked.has(id)||!staffOnly(user))continue;
    const p=c.payload;
    pending.push({id,day:c.day,memo:p.memo,currency:p.currency,amount:p.amount,contra:"2100",direction:"OUT"});
  }
  const chart=[...accounts.values()].sort((a,b)=>a.code.localeCompare(b.code));
  const total=key=>fixed(chart.reduce((s,a)=>s.plus(a[key]),money(0)));
  return {roots,chart,history,pending,debit:total("debit"),credit:total("credit")};
}
export function treasuryView(user) {
  return prisma.$transaction(tx=>book(tx,user.organizationId,null,user),{isolationLevel:"RepeatableRead"});
}

export async function postTreasury(user,body,approval,nested) {
  const {organizationId,id:actorId}=user;
  ensure(organizationId && actorId,"تعذر تحديد الوكالة",403);
  const parsed=input.safeParse(body);
  ensure(parsed.success,"راجع بيانات الحساب والمبالغ والمرجع");
  const b=parsed.data;
  const fingerprint=createHash("sha256").update(JSON.stringify([actorId,b])).digest("hex");
  return write(prisma,approval||nested,async tx=>{
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
    const prior=await tx.treasuryEvent.findFirst({where:{organizationId,clientKey:b.clientKey}});
    if(prior) {
      ensure(prior.fingerprint===fingerprint,"تغيّر محتوى الحركة",409);
      return {id:prior.id,replayed:true};
    }
    const {chart,history,pending}=await book(tx,organizationId,null,user);
    const find=code=>chart.find(a=>a.code===code);
    const lines=[];
    let statementDate;
    const row={organizationId,actorId,clientKey:b.clientKey,fingerprint,kind:b.kind,day:businessDay(),memo:b.memo,lines};
    await checkPeriod(tx,organizationId,row.day);
    const n=money(b.amount);
    function valuation(value,currency) {
      if(currency==="SDG") {
        ensure(!b.rate || money(b.rate).eq(1),"سعر الجنيه يساوي واحداً");
        return value;
      }
      ensure(money(b.rate).gt(0),"أدخل قيمة الوحدة بالجنيه السوداني");
      row.rate=b.rate;
      return value.mul(b.rate).toDecimalPlaces(2);
    }
    if(b.kind==="ACCOUNT") {
      ensure(managed(user),"إنشاء الحساب للمدير فقط",403);
      ensure(!find(b.code),"الرمز مستخدم",409);
      ensure(b.currency ? b.code.startsWith("11") : !b.code.startsWith("11") && n.isZero(),"رموز 11 مخصصة للبنوك، والافتتاح للبنك فقط");
      Object.assign(row,{accountCode:b.code,parentCode:b.code[0],accountName:b.name,currency:b.currency});
      if(n.gt(0)) {
        const v=valuation(n,b.currency);
        ensure(v.gt(0),"القيمة الدفترية صغيرة جداً");
        lines.push(line(b.code,n,v),line("3100",v.negated()));
      }
    } else if (b.kind==="REVERSE") {
      ensure(managed(user),"العكس للمدير فقط",403);
      const old=history.find(e=>e.id===b.id);
      ensure(old?.reversible && old.day===row.day,"يمكن عكس آخر حركة نشطة لليوم على الحسابات المتأثرة فقط",409);
      const imports=await tx.financeControl.findMany({where:{organizationId,kind:"IMPORT"}});
      ensure(!imports.some(c=>c.payload.rows.some(r=>r.entry===old.id&&r.status==="MATCH")),"لا يمكن عكس قيد طابق كشفاً معتمداً. سجّل قيداً مقابلاً",409);
      row.reverses=old.id;
      lines.push(...old.lines.map(l=>line(l.code,money(l.amount).negated(),money(l.value).negated())));
    } else {
      const bank=find(b.bank);
      ensure(bank?.currency && n.gt(0),"اختر بنكاً ومبلغاً موجباً");
      row.reference=normalize(b.reference);
      ensure(row.reference.length>=2,"أدخل مرجعاً مصرفياً صالحاً");
      ensure(!history.some(e=>e.reference===row.reference),"المرجع المصرفي مسجّل من قبل",409);
      const out=n.plus(b.fee??0);
      if(b.kind!=="IN") ensure(out.lte(bank.balance),"الرصيد لا يغطي الحركة والرسوم",409);
      const carrying=q=>money(bank.value).mul(q).div(bank.balance).toDecimalPlaces(2);
      if(b.kind==="TRANSFER") {
        const dest=find(b.to);
        const received=money(b.received);
        ensure(dest?.currency && dest!==bank && received.gt(0),"راجع حساب الوصول والمبلغ المستلم");
        const same=dest.currency===bank.currency;
        ensure(!same || (received.eq(n)&&!b.rate),"المبلغ يجب أن يتطابق عند التحويل بنفس العملة");
        const principal=carrying(n);
        const fee=carrying(out).minus(principal);
        ensure(principal.gt(0) && (money(b.fee).isZero() || fee.gt(0)),"المبلغ أو الرسم أصغر من دقة التقييم");
        const target=same?principal:valuation(received,dest.currency);
        const difference=principal.minus(target);
        lines.push(line(bank.code,out.negated(),carrying(out).negated()),line(dest.code,received,target));
        if(fee.gt(0)) lines.push({...line("5200",fee),nativeFee:fixed(b.fee)});
        if(!difference.isZero()) lines.push(line(difference.gt(0)?"5300":"4200",difference));
      } else {
        const contra=find(b.contra);
        ensure(contra && !contra.currency && (!contra.automatic || b.journalId),"الحساب المقابل غير صالح");
        if(b.journalId) {
          const j=pending.find(e=>e.id===b.journalId);
          ensure(j && j.direction===b.kind && j.contra===b.contra && j.currency===bank.currency && n.eq(j.amount),
            "الحركة غير مطابقة أو سبق ربطها",409);
          row.journalId=j.id;
          if(j.bankRef && j.day && normalize(j.bankRef)===row.reference) {
            statementDate=j.day;
          }
        }
        ensure(b.kind==="IN"||!b.rate,"يقيّم الصرف بالمتوسط الدفتري");
        const v=b.kind==="IN"?valuation(n,bank.currency):carrying(n).negated();
        lines.push({...line(bank.code,b.kind==="IN"?n:n.negated(),v),...(statementDate?{statementDate:statementDate}:{})},line(b.contra,v.negated()));
      }
    }
    ensure(sum(lines).isZero() && lines.every(l=>!money(l.value).isZero()),"قيد غير متوازن أو أقل من دقة العملة");
    if(b.kind==="ACCOUNT" && b.currency && !lines.length){
      const waiting=await review(tx,user,"treasury",b,0,b.currency,approval);
      if(waiting)return waiting;
    }
    const exposure=lines.filter(l=>find(l.code)?.currency || l.code===b.code);
    // Either side of a transfer may require the higher approval level.
    if(exposure.length>1){
      const limits=await tx.financeControl.findMany({where:{organizationId,kind:"LIMIT"}});
      const rank=l=>{
        const p=limits.find(c=>c.scope===find(l.code)?.currency)?.payload;
        const total=money(l.amount).abs();
        return !p||total.lt(p.threshold)?0:total.gt(p.ceiling)?2:1;
      };
      exposure.sort((a,b)=>rank(b)-rank(a));
    }
    for(const l of exposure){
      const waiting=await review(tx,user,"treasury",b,money(l.amount).abs(),find(l.code)?.currency||b.currency,approval);
      if(waiting)return waiting;
    }
    const created=await tx.treasuryEvent.create({data:row});
    return {id:created.id,replayed:false};
  },{timeout:15000});
}
