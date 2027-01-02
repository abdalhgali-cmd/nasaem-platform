import {review,write} from "./review.js";
import {z} from "zod";
import prisma from "../../config/database.js";
import {money,businessDay,register} from "./journal-model.js";
import {snapshot} from "./journal.js";
import {book} from "./treasury.js";
import {buildLedger,summarize} from "./general-ledger.js";
import {staffOnly} from "./payroll.js";
import {aging,digest,checkPeriod,commissions,requireFinance as check} from "./period.js";

const text=z.string().trim().min(2).max(180);
const amount=z.string().regex(/^\d{1,14}(\.\d{1,2})?$/);
const command=z.discriminatedUnion("kind",[
  z.object({kind:z.literal("RULE"),staff:z.string().min(1),service:z.string().min(1).max(300),percent:z.string().regex(/^\d{1,3}(\.\d{1,4})?$/)}).strict(),
  z.object({kind:z.literal("CLOSE"),period:z.string(),revision:z.string().length(64),memo:text}).strict(),
  z.object({kind:z.literal("CHECK"),bank:z.string(),amount,expected:amount,reference:text}).strict(),
  z.object({kind:z.literal("ADJUST"),reference:text,currency:z.enum(["SDG","SAR","EGP","USD","OMR","AED"]),amount,debit:z.string(),credit:z.string(),memo:text}).strict()
]);
function endDay(period,today) {
  check(typeof period==="string"&&/^\d{4}-(0[1-9]|1[0-2])(-\d\d)?$/.test(period),"راجع الفترة",400);
  if(period.length===7){
    check(period<=today.slice(0,7),"شهر مستقبلي",400);
    return period===today.slice(0,7)?today:new Date(Date.UTC(+period.slice(0,4),+period.slice(5),0)).toISOString().slice(0,10);
  }
  check(period<=today&&Number.isFinite(Date.parse(period))&&new Date(period).toISOString().startsWith(period),"راجع اليوم",400);
  return period;
}

export function report(ledger,period,end,accounts) {
  const labels=new Map(ledger.statements.flatMap(s=>s.rows.map(a=>[a.code,a.name])));
  const through=ledger.lines.filter(l=>l.day && l.day<=end);
  const lines=through.filter(l=>l.day.startsWith(period));
  const {statements}=summarize(through,labels);
  const isLiquid=code=>code==="1.cash"||code.startsWith("11");
  const totals=statements.map(s=>{
    const currency=s.currency;
    const inCurrency=lines.filter(l=>!l.carry&&l.currency===currency);
    const totals={income:money(0),expenses:money(0),incoming:money(0),outgoing:money(0)};
    for(const l of inCurrency){
      if(l.credit.startsWith("4"))totals.income=totals.income.plus(l.amount);
      if(l.debit.startsWith("4"))totals.income=totals.income.minus(l.amount);
      if(l.debit.startsWith("5"))totals.expenses=totals.expenses.plus(l.amount);
      if(l.credit.startsWith("5"))totals.expenses=totals.expenses.minus(l.amount);
      if(isLiquid(l.debit)&&!isLiquid(l.credit))totals.incoming=totals.incoming.plus(l.amount);
      if(isLiquid(l.credit)&&!isLiquid(l.debit))totals.outgoing=totals.outgoing.plus(l.amount);
    }
    return {currency,income:totals.income.toFixed(2),expenses:totals.expenses.toFixed(2),
      net:totals.income.minus(totals.expenses).toFixed(2),incoming:totals.incoming.toFixed(2),
      outgoing:totals.outgoing.toFixed(2),change:totals.incoming.minus(totals.outgoing).toFixed(2)};
  });
  const debts=aging(accounts,end);
  const revision=digest([debts,through.map(l=>JSON.stringify([l.source,l.day,l.memo,l.amount,l.currency,l.debit,l.credit])).sort()]);
  return {period,end,debts,statements,lines,totals,revision};
}
async function state(tx,user,period) {
  const org=user.organizationId;
  const today=businessDay();
  const end=endDay(period,today);
  const src=await snapshot(tx,org);
  const bank=await book(tx,org,src,user);
  const controls=await tx.financeControl.findMany({where:{organizationId:org},orderBy:[{createdAt:"desc"},{id:"desc"}],
    include:{actor:{select:{fullName:true}}}});
  bank.adjustments=controls;
  const ledger=buildLedger(src,bank);
  const live=report(ledger,period,end,src.accounts);
  const closes=controls.filter(c=>c.kind==="CLOSE");
  const closed=closes.find(c=>c.scope===period);
  const frozen=closed?.payload.report;
  const blockers=[];
  const alerts=[...ledger.notices];
  if(controls.some(c=>c.kind==="YEAR"&&c.scope===period.slice(0,4))) blockers.push("السنة مقفلة.");
  const decisions=new Set(controls.filter(c=>c.kind==="DECISION").map(c=>c.scope));
  if(controls.some(c=>c.kind==="REVIEW"&&!decisions.has(c.id)&&c.day.startsWith(period))) blockers.push("احسم الموافقات المالية المعلقة قبل الإقفال.");
  const closedMonths=closes.filter(c=>c.scope.length===7);
  if(period.length===7 && period===today.slice(0,7))blockers.push("يمكن إقفال الشهر بعد انتهائه.");
  if(period.length===10&&closedMonths.some(c=>period.startsWith(c.scope)))blockers.push("الشهر مقفل بالفعل.");
  if(!live.lines.length)blockers.push("لا توجد حركات في الفترة.");
  if(live.statements.some(s=>!s.balanced))blockers.push("ميزان المراجعة غير متوازن.");
  if(ledger.lines.some(l=>!l.day))blockers.push("توجد حركات بلا تاريخ.");
  for(const e of src.active) {
    if(e.kind==="OPEN" && e.day<=end){
      const box=register(src.active,e.day,e.currency);
      if(box.counted===null)blockers.push("صندوق مفتوح "+e.day+" · "+e.currency);
      else if(box.day.startsWith(period)&&!money(box.difference).isZero())alerts.push("فرق جرد "+e.day+" · "+box.difference+" "+e.currency);
    }
    if(e.kind==="EXPENSE" && e.day.startsWith(period)){
      const prior=src.active.filter(x=>x.kind==="EXPENSE"&&x.day<e.day&&x.category===e.category&&x.currency===e.currency).slice(0,10);
      if(prior.length>=3 && money(e.amount).gt(prior.reduce((sum,x)=>sum.plus(x.amount),money(0)).div(prior.length).mul(2)))
        alerts.push("مصروف تجاوز ضعف المتوسط · "+e.category+" · "+e.amount+" "+e.currency);
    }
  }
  for(const a of src.accounts)if(money(a.balance).gt(0))alerts.push((a.type==="supplier"?"علينا · ":"لنا · ")+a.party+" · "+a.balance+" "+a.currency);
  const pending=bank.pending.filter(e=>!e.day || e.day<=end);
  if(pending.length)alerts.push("لم تُطابق مع البنك أو الصندوق حتى الآن · "+pending.length);
  const checks=bank.chart.filter(a=>a.currency).map(a=>{
    const last=controls.find(c=>c.kind==="CHECK"&&c.payload.bank===a.code);
    const difference=last?money(last.payload.amount).minus(last.payload.expected).toFixed(2):null;
    const stale=!last||last.day!==today||!money(last.payload.expected).eq(a.balance);
    if(!stale&&!money(difference).isZero())alerts.push("فرق كشف · "+a.name+" · "+difference+" "+a.currency);
    return {code:a.code,name:a.name,currency:a.currency,balance:a.balance,day:last?.day,reference:last?.payload.reference,difference,stale};
  });
  const rules=controls.filter(c=>c.kind==="RULE");
  const offers=commissions(src.transactions,src.active,rules);
  for(const o of offers)if(o.changed)alerts.push("تغيرت معاملة بعد اعتماد العمولة · "+o.label);
  const staff=await tx.user.findMany({where:{organizationId:org,status:"ACTIVE"},select:{id:true,fullName:true,employeeNo:true}});
  return {today,report:frozen||live,blocked:blockers,alerts,checks,offers,staff,
    services:[...new Set(src.transactions.map(s=>s.service).filter(Boolean))],
    rules:rules.map(c=>({...c.payload,day:c.day})),accounts:bank.chart.filter(a=>!a.currency&&!a.automatic&&!["1200","2100"].includes(a.code)),
    archived:closes.map(c=>({period:c.scope,actor:c.actor.fullName,day:c.day,memo:c.payload.memo})),
    changed:!!frozen&&live.revision!==frozen.revision};
}
export function centerView(user,period=businessDay().slice(0,7)) {
  check(staffOnly(user)&&user.organizationId,"غير مصرح",403);
  return prisma.$transaction(tx=>state(tx,user,period),{isolationLevel:"RepeatableRead",timeout:25000});
}
export async function control(user,body,approval) {
  const {id:actorId,organizationId}=user;
  check(organizationId&&actorId&&staffOnly(user),"غير مصرح",403);
  const parsed=command.safeParse(body);
  check(parsed.success,"راجع حقول الطلب",400);
  const b=parsed.data;
  check(b.kind==="CHECK"||["ADMIN","SUPER_ADMIN"].includes(user.role),"الاعتماد للمدير فقط",403);
  return write(prisma,approval,async tx=>{
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
    const day=businessDay();
    const view=await state(tx,user,b.period||day);
    const {kind,...payload}=b;
    let scope;
    if(kind==="CLOSE"){
      check(!view.archived.some(c=>c.period===b.period),"الفترة مقفلة");
      check(!view.blocked.length,view.blocked[0]);
      check(view.report.revision===b.revision,"تغيرت الحركات، حدّث التقرير قبل الإقفال");
      scope=b.period;
      payload.report=view.report;
    }else if(kind==="RULE"){
      check(view.staff.some(s=>s.id===b.staff)&&view.services.includes(b.service),"راجع الموظف والخدمة");
      check(money(b.percent).lte(100),"النسبة أكبر من 100");
      scope=digest([day,b.staff,b.service]);
    }else if(kind==="CHECK"){
      const bank=view.checks.find(a=>a.code===b.bank);
      check(bank&&money(bank.balance).eq(b.expected),"تغيّر رصيد البنك، حدّث البيانات");
      scope=digest([b.bank,b.reference.toUpperCase()]);
    }else{
      await checkPeriod(tx,organizationId,day);
      check(b.debit!==b.credit&&money(b.amount).gt(0)&&[b.debit,b.credit].every(code=>view.accounts.some(a=>a.code===code)),
        "اختر حسابين مختلفين ومبلغاً موجباً");
      scope=b.reference.toUpperCase();
    }
    check(!await tx.financeControl.findFirst({where:{organizationId,kind,scope}}),"سبق تسجيل نفس المرجع أو القاعدة لهذه الفترة");
    if(kind==="ADJUST"){
      const waiting=await review(tx,user,"center",b,b.amount,b.currency,approval);
      if(waiting)return waiting;
    }
    return tx.financeControl.create({data:{actorId,organizationId,day,kind,scope,payload},select:{id:true}});
  },{timeout:25000});
}
