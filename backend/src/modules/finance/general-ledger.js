import {classes,carryForward,planLines,planningKinds} from "./planning.js";
import prisma from "../../config/database.js";
import { money, businessDay, register } from "./journal-model.js";
import { snapshot } from "./journal.js";
import { book } from "./treasury.js";
import { payroll, payrollKinds, staffOnly } from "./payroll.js";

// Read model over the original documents. Rebuilding it never writes into the
// operational ledger or back into the customer payment / refund workflows.
export function buildLedger({transactions,active},treasury) {
  const labels=new Map([...Object.entries(classes),...treasury.chart.map(a=>[a.code,a.name])]);
  const lines=[];
  const notices=[];
  const bankCodes=new Set(treasury.chart.filter(a=>a.currency).map(a=>a.code));
  const cash="1.cash", clearing="1400", outgoing="2.pending", opening="3100", exchange="3.fx";
  for(const [code,label] of Object.entries({
    [cash]:"الصندوق",[outgoing]:"مدفوعات قيد المطابقة",[exchange]:"مقابل تحويل العملات",
    "5.cost":"تكلفة الخدمات","5.wages":"رواتب وعمولات","5.short":"عجز جرد","4.over":"زيادة جرد",
    "3.other":"حركات نقدية غير مصنفة"
  })) labels.set(code,label);
  function pair(source,day,memo,currency,amount,debit,credit) {
    if(money(amount).isZero())return;
    lines.push({source,day,memo,currency,amount:money(amount).toFixed(2),debit,credit});
  }
  for(const s of transactions) {
    const title=[s.label,s.service].filter(Boolean).join(" · ");
    if(s.uncertain || (money(s.received).gt(0)&&!s.allReceipts.length)) notices.push(title+" · راجع التحصيل والتسوية");
    if(!s.complete && money(s.received).gt(0)) notices.push(title+" · تكلفة ناقصة");
    for(const r of s.allReceipts) pair(r.id,r.day||s.paidDay,title,r.currency,r.amount,clearing,"4100");
    for(const r of s.returns) pair("refund:"+r.id,r.day,"استرداد · "+title,r.currency,r.amount,"4300",outgoing);
    for(const item of s.lines) {
      if(item.amount!==null && !active.some(e=>e.kind==="COST" && e.transactionKey===s.key && e.component===item.id))
        pair(item.id,s.createdDay,title,s.currency,item.amount,"5.cost","2100");
    }
  }
  const first=new Map();
  for(const e of active) if(e.kind==="OPEN" && (!first.has(e.currency)||first.get(e.currency)>e.day)) first.set(e.currency,e.day);
  for(const e of active) {
    const out=e.channel==="CASH"?cash:outgoing;
    const incoming=e.channel==="CASH"?cash:clearing;
    const sides={
      COST:["5.cost","2100"],BILL:[opening,"2100"],PAY:["2100",out],DEBT:["1200",opening],
      COLLECT:[incoming,"1200"],EXPENSE:["5100",out],RECEIPT:[cash,clearing],REFUND_OUT:[outgoing,cash],
      IN:[cash,"3.other"],OUT:["3.other",cash],SALARY:["5.wages","2200"],BONUS:["5.wages","2200"],
      ADVANCE:["1300",out],OFFSET:["2200","1300"],WAGES:["2200",out]
    }[e.kind];
    const post=(v,a,b)=>pair(e.id,e.day,e.memo,e.currency,v,a,b);
    if(sides)post(e.amount,...sides);
    if(e.kind==="OPEN" && first.get(e.currency)===e.day)post(e.amount,cash,opening);
    if(e.kind==="CLOSE"){
      const diff=money(register(active,e.day,e.currency).difference);
      if(diff.gt(0))post(diff,cash,"4.over");
      if(diff.lt(0))post(diff.abs(),"5.short",cash);
    }
  }
  for(const h of treasury.history) {
    if(h.reversed || h.reverses || !h.lines.length) continue;
    const banks=h.lines.filter(l=>bankCodes.has(l.code));
    const currency=l=>treasury.chart.find(a=>a.code===l.code).currency;
    const post=(c,v,a,b)=>pair(h.id,h.day,h.memo,c,v,a,b);
    if(h.kind==="TRANSFER") {
      const [from,to]=banks;
      const fee=h.lines.find(l=>l.code==="5200");
      // Native statements need the actual fee, not its rounded SDG value.
      if(fee && h.fee==null) notices.push(h.id+" · رسم سابق مضمن في التحويل");
      const principal=money(from.amount).abs().minus(h.fee??0);
      if(currency(from)===currency(to)) {
        post(currency(to),to.amount,to.code,from.code);
        post(currency(from),money(from.amount).abs().minus(to.amount),"5200",from.code);
      } else {
        post(currency(from),principal,exchange,from.code);
        post(currency(to),to.amount,to.code,exchange);
        post(currency(from),h.fee??0,"5200",from.code);
      }
    } else {
      const bank=banks[0];
      const positive=money(bank.amount).gt(0);
      const obligation=h.journalId?.startsWith("obligation:")?treasury.adjustments?.find(c=>c.id===h.journalId.slice(11)):null;
      const other=obligation?(obligation.kind==="ALLOCATE"?"2.dividend":"2."+obligation.payload.type):
        h.journalId?(positive?clearing:outgoing):h.lines.find(l=>l.code!==bank.code).code;
      post(currency(bank),money(bank.amount).abs(),positive?bank.code:other,positive?other:bank.code);
    }
  }
  carryForward(lines,treasury.adjustments||[],labels);
  for(const adjustment of planLines(treasury.adjustments||[])) {
    const v=adjustment.payload;
    pair(adjustment.id,adjustment.day,v.memo,v.currency,v.amount,v.debit,v.credit);
  }
  return summarize(lines,labels,notices);
}

export function summarize(lines,labels,notices=[]) {
  const balances=new Map();
  for(const l of lines) {
    if(!balances.has(l.currency))balances.set(l.currency,new Map());
    const accounts=balances.get(l.currency);
    for(const side of ["debit","credit"]) {
      const code=l[side];
      const a=accounts.get(code)||{code,name:labels.get(code),debit:"0.00",credit:"0.00"};
      a[side]=money(a[side]).plus(l.amount).toFixed(2);
      accounts.set(code,a);
    }
  }
  const statements=[...balances].map(([currency,accounts])=>{
    const rows=[...accounts.values()].sort((a,b)=>a.code.localeCompare(b.code));
    const total=key=>rows.reduce((sum,a)=>sum.plus(a[key]),money(0)).toFixed(2);
    const net=prefix=>rows.filter(a=>a.code.startsWith(prefix)).reduce((n,a)=>n.plus(a.debit).minus(a.credit),money(0));
    const result=net("4").plus(net("5")).negated();
    const assets=net("1"),liabilities=net("2").negated(),equity=net("3").negated().plus(result);
    return {currency,rows,debit:total("debit"),credit:total("credit"),assets:assets.toFixed(2),
      liabilities:liabilities.toFixed(2),equity:equity.toFixed(2),result:result.toFixed(2),
      balanced:assets.eq(liabilities.plus(equity))};
  });
  return {statements,notices,lines:lines.sort((a,b)=>(b.day||"").localeCompare(a.day||""))};
}

export function generalLedger(user) {
  if(!user.organizationId||!staffOnly(user)) throw Object.assign(new Error("صلاحية غير كافية"),{statusCode:403});
  return prisma.$transaction(async tx=>{
    const sources=await snapshot(tx,user.organizationId);
    const treasury=await book(tx,user.organizationId,sources,user);
    treasury.adjustments=await tx.financeControl.findMany({where:{organizationId:user.organizationId,kind:{in:["ADJUST",...planningKinds]}}});
    const employees=await tx.user.findMany({where:{organizationId:user.organizationId},
      select:{id:true,employeeNo:true,fullName:true,status:true},orderBy:{fullName:"asc"}});
    return {...buildLedger(sources,treasury),employees,today:businessDay(),payroll:payroll(sources.active),
      payrollHistory:sources.active.filter(e=>payrollKinds.includes(e.kind)).map(e=>({
        id:e.id,day:e.day,staffId:e.component,kind:e.kind,amount:e.amount,currency:e.currency,month:e.category,memo:e.memo
      }))};
  },{isolationLevel:"RepeatableRead",timeout:20000});
}
