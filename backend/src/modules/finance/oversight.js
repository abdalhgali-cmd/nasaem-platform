import {readBankWorkbook} from "./bank-workbook.js";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import prisma from "../../config/database.js";
import {staffOnly} from "./payroll.js";
import {postEntry,snapshot} from "./journal.js";
import {book,postTreasury} from "./treasury.js";
import {control,report} from "./finance-center.js";
import {buildLedger} from "./general-ledger.js";
import {checkPeriod,requireFinance as check,digest} from "./period.js";
import {businessDay,money} from "./journal-model.js";
import {manager,record,review,write} from "./review.js";
import {reconcile} from "./statement-import.js";
import {analysis,yearEnd} from "./planning.js";

const currency=z.enum(["SDG","USD","SAR","AED","EGP","OMR"]);
const text=z.string().trim().min(2).max(140);
const amount=z.string().regex(/^\d{1,14}(\.\d{1,2})?$/);
const year=z.string().regex(/^(19|20)\d\d$/);
const month=z.string().regex(/^(19|20)\d\d-(0[1-9]|1[0-2])$/);
const rate=z.string().regex(/^\d{1,12}(\.\d{1,8})?$/);
const schema=z.discriminatedUnion("kind",[
  z.object({kind:z.literal("LIMIT"),currency,threshold:amount,ceiling:amount}),
  z.object({kind:z.literal("DECISION"),id:text,decision:z.enum(["APPROVE","DECLINE","CANCEL"]),memo:text}),
  z.object({kind:z.literal("IMPORT"),bank:text,csv:z.string().min(8).max(65000).optional(),xlsx:z.string().max(700000).optional(),start:z.string().optional(),end:z.string().optional(),opening:z.string().min(1).optional(),closing:z.string().min(1).optional(),proposed:text.optional(),rate:rate.optional(),revision:z.string().length(64).optional()}),
  z.object({kind:z.literal("FX"),currency,rate}),
  z.object({kind:z.literal("BUDGET"),currency,month,account:text,amount}),
  z.object({kind:z.literal("CLASS"),account:text,category:z.enum(["operating","investing","financing"])}),
  z.object({kind:z.literal("SUPPLIER"),currency,account:z.string().trim().min(1).max(80),amount,days:z.coerce.number().int().min(0).max(3650)}),
  z.object({kind:z.literal("ASSET"),currency,reference:text,memo:text,account:text,start:month,amount,residual:amount,months:z.coerce.number().int().min(1).max(1200)}),
  z.object({kind:z.literal("DEPRECIATE"),asset:text,expected:amount}),
  z.object({kind:z.literal("PARTNER"),currency,account:text,memo:text,share:rate}),
  z.object({kind:z.literal("ALLOCATE"),year,currency,account:text}),
  z.object({kind:z.literal("LEVY"),type:z.enum(["tax","zakat"]),period:month,currency,base:amount,rate,memo:text}),
  z.object({kind:z.literal("YEAR"),year,memo:text})
]);

async function context(tx,user) {
  const organizationId=user.organizationId;
  const controls=await tx.financeControl.findMany({where:{organizationId},orderBy:[{createdAt:"desc"},{id:"desc"}],
    include:{actor:{select:{fullName:true}}}});
  const sources=await snapshot(tx,organizationId);
  const bank=await book(tx,organizationId,sources,user);
  bank.adjustments=controls;
  const ledger=buildLedger(sources,bank);
  const plan=analysis(ledger,bank,controls,sources);
  return {controls,bank,ledger,plan};
}

export function oversight(user){
  check(user.organizationId&&staffOnly(user),"لا توجد صلاحية",403);
  return prisma.$transaction(async tx=>{
    const {controls,bank,plan}=await context(tx,user);
    const select=k=>controls.filter(c=>c.kind===k);
    const decisions=new Map(select("DECISION").map(c=>[c.scope,c]));
    const queue=select("REVIEW").filter(c=>manager(user)||c.actorId===user.id).map(c=>{
      const d=decisions.get(c.id);
      return {id:c.id,creator:c.actor.fullName,day:c.day,...c.payload,
        reviewer:d?.actor.fullName,decision:d?.payload.decision,comment:d?.payload.memo,
        canCancel:!d&&user.id===c.actorId,canReview:!d&&manager(user)&&user.id!==c.actorId&&(!c.payload.superOnly||user.role==="SUPER_ADMIN")};
    });
    const log=controls.filter(c=>["ASSET","PARTNER","DEPRECIATE","ALLOCATE","LEVY","CLASS","FX","YEAR","IMPORT","LIMIT","SUPPLIER","BUDGET"].includes(c.kind))
      .map(c=>({kind:c.kind,day:c.day,actor:c.actor.fullName,scope:c.scope,details:c.kind==="YEAR"?c.payload.opening:
        c.payload}));
    return {...plan,queue,log,today:businessDay(),accounts:bank.chart.filter(a=>!a.automatic).map(a=>({code:a.code,name:a.name,currency:a.currency})),
      limits:plan.limits,policies:select("LIMIT").map(c=>c.payload)};
  },{isolationLevel:"RepeatableRead",timeout:25000});
}

async function decide(tx,user,b){
  const organizationId=user.organizationId;
  const task=await tx.financeControl.findFirst({where:{id:b.id,organizationId,kind:"REVIEW"}});
  check(task&&(b.decision==="CANCEL"?task.actorId===user.id:task.actorId!==user.id),"لا يمكن اعتماد طلبك أو طلب وكالة أخرى",403);
  check(!await tx.financeControl.findFirst({where:{organizationId,kind:"DECISION",scope:b.id}}),"تم حسم الطلب");
  const {source,body,superOnly}=task.payload;
  check(b.decision==="CANCEL"||!superOnly||user.role==="SUPER_ADMIN","يتطلب المدير الأعلى",403);
  let result=null;
  if(b.decision==="APPROVE"){
    check(task.day===businessDay(),"انتهى يوم القيد، ارفضه وأعد تقديمه");
    const actor=await tx.user.findFirst({where:{id:task.actorId,organizationId,status:"ACTIVE"},select:{id:true,role:true,financeAccess:true,organizationId:true}});
    check(actor&&(staffOnly(actor)||(actor.role==="EMPLOYEE"&&actor.financeAccess)),"لم تعد صلاحيات المنشئ كافية",403);
    result=await ({journal:postEntry,treasury:postTreasury,center:control,plan:operate})[source](actor,body,tx);
  }
  return record(tx,user,"DECISION",b.id,{decision:b.decision,memo:b.memo,posted:result?.id||null});
}

export async function operate(user,input,approval){
  const organizationId=user.organizationId;
  const parsed=schema.safeParse(input);
  check(parsed.success,"راجع الحقول والمبالغ والفترات",400);
  const b=parsed.data;
  const {kind,...p}=b;
  check(organizationId&&(manager(user)||((kind==="IMPORT"||b.decision==="CANCEL")&&staffOnly(user))),"للمدير فقط",403);
  if(kind==="IMPORT"){
    check(!!p.xlsx!==!!p.csv,"اختر كشفاً واحداً",400);
    if(p.xlsx)p.csv=await readBankWorkbook(p.xlsx);
  }
  return write(prisma,approval,async tx=>{
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
    if(kind==="DECISION")return decide(tx,user,b);
    const {controls,bank,plan,ledger}=await context(tx,user);
    const day=businessDay();
    let scope;
    const account=bank.chart.find(a=>a.code===p.account&&!a.currency&&!a.automatic);
    switch(kind){
      case "LIMIT":
        check(user.role==="SUPER_ADMIN","تحديد السقف للمدير الأعلى فقط",403);
        check(money(p.threshold).lte(p.ceiling),"السقف أقل من حد المراجعة");
        scope=p.currency;
        break;
      case "IMPORT":{
        const preview=reconcile(bank,p.bank,p.csv,controls.filter(c=>c.kind==="IMPORT"),p);
        if(!p.revision)return preview;
        check(preview.revision===p.revision,"تغيرت المطابقات، أعد المعاينة");
        if(p.proposed){
          const r=preview.rows.find(row=>row.status==="PROPOSED"&&row.reference===p.proposed);
          check(r,"لم تعد المطابقة متاحة");
          return postTreasury(user,{kind:r.direction,amount:r.amount,bank:p.bank,contra:r.contra,
            reference:r.reference,journalId:r.pending,memo:"كشف مصرفي "+r.day+" · "+r.reference,
            clientKey:randomUUID(),...(p.rate?{rate:p.rate}:{})},undefined,tx);
        }
        check(!preview.archived&&(preview.summary.balanced||preview.rows.some(r=>r.status==="MATCH")),"لا توجد مطابقات دفترية جديدة للحفظ");
        return record(tx,user,kind,digest([p.bank,preview.revision]),preview);
      }
      case "FX":
        check(p.currency!=="SDG"&&money(p.rate).gt(0),"راجع سعر العملة");
        scope=day+":"+p.currency;break;
      case "CLASS":
        check(account&&!["1200","2100"].includes(p.account),"راجع حساب التصنيف");
        scope=p.account;break;
      case "BUDGET":
        check(account?.code.startsWith("5")||["5.wages","5.depr","5.cost","5.tax","5.zakat"].includes(p.account),"اختر حساب مصروف");
        scope=JSON.stringify([p.month,p.currency,p.account]);break;
      case "SUPPLIER":
        scope=JSON.stringify([p.account,p.currency]);break;
      case "ASSET":{
        check(account?.code.startsWith("1")&&account.code!=="1200","اختر حساب أصل مستقل");
        check(p.start>=day.slice(0,7)&&money(p.amount).gt(p.residual),"راجع تاريخ البدء والقيمة المتبقية");
        const used=plan.assets.filter(a=>a.account===p.account&&a.currency===p.currency).reduce((n,a)=>n.plus(a.amount),money(0));
        const row=ledger.statements.find(s=>s.currency===p.currency)?.rows.find(r=>r.code===p.account);
        check(row&&money(row.debit).minus(row.credit).gte(used.plus(p.amount)),"أثبت شراء الأصل أولاً في حسابه دون تكرار");
        scope=p.reference.toUpperCase();break;
      }
      case "DEPRECIATE":{
        const a=plan.assets.find(a=>a.key===p.asset);
        check(a&&money(a.due).gt(0)&&money(a.due).eq(p.expected),"راجع الإهلاك المستحق");
        Object.assign(p,{currency:a.currency,amount:a.due,memo:"إهلاك "+a.memo});
        scope=JSON.stringify([a.key,day.slice(0,7)]);break;
      }
      case "PARTNER":{
        check(account?.code.startsWith("3")&&account.code!=="3200","أنشئ حساب ملكية مستقلاً للشريك");
        const total=plan.partners.filter(a=>a.currency===p.currency).reduce((n,a)=>n.plus(a.share),money(p.share));
        check(money(p.share).gt(0)&&total.lte(100),"راجع نسب الشركاء");
        scope=p.account;break;
      }
      case "ALLOCATE":{
        const partner=plan.partners.find(a=>a.account===p.account&&a.currency===p.currency);
        const result=controls.find(c=>c.kind==="YEAR"&&c.scope===p.year)?.payload.totals.find(t=>t.currency===p.currency);
        check(partner&&result&&money(result.net).gt(0),"تحتاج شريكاً وسنة مقفلة رابحة");
        p.amount=money(result.net).mul(partner.share).div(100).toDecimalPlaces(2,1).toFixed(2);
        p.memo="توزيع "+partner.memo+" "+p.year;
        scope=p.year+":"+p.account;break;
      }
      case "LEVY":
        check(p.period<=day.slice(0,7)&&money(p.rate).lte(100),"راجع الفترة والنسبة");
        p.amount=money(p.base).mul(p.rate).div(100).toFixed(2);
        scope=JSON.stringify([p.type,p.period,p.currency]);break;
      case "YEAR":{
        const decisions=new Set(controls.filter(c=>c.kind==="DECISION").map(c=>c.scope));
        check(!controls.some(c=>c.kind==="REVIEW"&&c.day.startsWith(p.year)&&!decisions.has(c.id)),"احسم الطلبات المعلقة أولاً");
        yearEnd(ledger,p.year,controls);
        const end=p.year+"-12-31";
        const result=report(ledger,p.year,end,[]);
        check(result.statements.every(s=>s.balanced),"راجع ميزان السنة");
        for(const archive of controls.filter(c=>c.kind==="CLOSE"&&c.scope.startsWith(p.year)&&c.scope.length===7)){
          const actual=report(ledger,archive.scope,archive.payload.report.end,[]);
          const keys=r=>r.lines.map(l=>JSON.stringify([l.day,l.source,l.amount,l.currency,l.debit,l.credit])).sort();
          check(digest(keys(actual))===digest(keys(archive.payload.report)),"اختلفت قيود شهر مقفل، راجع الفرق قبل الترحيل");
        }
        p.closing=result.statements;p.totals=result.totals;
        p.opening=result.statements.map(s=>({currency:s.currency,assets:s.assets,liabilities:s.liabilities,equity:s.equity,retained:s.result}));
        scope=p.year;break;
      }
    }
    check(!controls.some(c=>c.kind===kind&&c.scope===scope),"سبق تسجيل المرجع أو الفترة");
    if(["DEPRECIATE","ALLOCATE","LEVY"].includes(kind)){
      await checkPeriod(tx,organizationId,day);
      check(money(p.amount).gt(0),"المبلغ يساوي صفراً");
      const waiting=await review(tx,user,"plan",b,p.amount,p.currency,approval);
      if(waiting)return waiting;
    }
    return record(tx,user,kind,scope,p);
  });
}
