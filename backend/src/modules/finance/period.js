import { createHash } from "node:crypto";
import { money } from "./journal-model.js";

export function requireFinance(ok,message,statusCode=409) {
  if(!ok)throw Object.assign(new Error(message),{statusCode});
}
export const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
export async function checkPeriod(tx,organizationId,day) {
  const closed=await tx.financeControl.findFirst({where:{organizationId,OR:[{kind:"CLOSE",scope:{in:[day,day.slice(0,7)]}},{kind:"YEAR",scope:day.slice(0,4)}]},select:{id:true}});
  requireFinance(!closed,"الفترة مقفلة. لا يمكن تغيير دفتر هذه الفترة.");
}

export function commissions(transactions,active,rules) {
  const offers=[];
  const paid=new Map(active.filter(e=>e.kind==="BONUS" && e.transactionKey).map(e=>[e.transactionKey,e]));
  for(const sale of transactions) {
    const old=paid.get(sale.key);
    const rule=rules.find(r=>r.day<=sale.paidDay && r.payload.service===sale.service && r.payload.staff===sale.staff?.id);
    if(!rule&&!old)continue;
    const percent=old?String(old.rate):rule.payload.percent;
    const base=money(sale.net);
    const amount=base.gt(0)?base.mul(percent).div(100).toFixed(2):"0.00";
    if(!old && money(amount).isZero())continue;
    offers.push({key:sale.key,label:sale.label,day:sale.paidDay,service:sale.service,
      staff:old?.component||sale.staff.id,percent,net:sale.net,currency:old?.currency||sale.currency,
      amount:old?money(old.amount).toFixed(2):amount,approved:!!old,
      changed:!!old && (!money(amount).eq(old.amount)||old.component!==sale.staff?.id||old.currency!==sale.currency)});
  }
  return offers;
}

// Estimate age from posting date. There are no contractual due dates in
// these records. Allocate payments to the oldest charges for reporting only.
export function aging(accounts,end) {
  const rows=[];
  for(const a of accounts){
    const movements=a.movements.filter(m=>!m.day||m.day<=end);
    let paid=movements.filter(m=>m.paid).reduce((n,m)=>n.plus(m.amount),money(0));
    const buckets={recent:money(0),middle:money(0),old:money(0),unknown:money(0)};
    const charges=movements.filter(m=>!m.paid).sort((a,b)=>(a.day||"").localeCompare(b.day||""));
    for(const m of charges){
      const applied=paid.lte(m.amount)?paid:money(m.amount);
      paid=paid.minus(applied);
      const days=(Date.parse(end)-Date.parse(m.day))/86400000;
      const band=!m.day?"unknown":days>60?"old":days>30?"middle":"recent";
      buckets[band]=buckets[band].plus(money(m.amount).minus(applied));
    }
    const balance=Object.values(buckets).reduce((n,m)=>n.plus(m),money(0));
    if(balance.gt(0)||paid.gt(0))rows.push({type:a.type,account:a.account,party:a.party,currency:a.currency,
      balance:balance.toFixed(2),advance:paid.toFixed(2),...Object.fromEntries(Object.entries(buckets).map(([k,v])=>[k,v.toFixed(2)]))});
  }
  return rows.sort((a,b)=>Number(money(b.old).gt(0))-Number(money(a.old).gt(0))||JSON.stringify([a.type,a.account,a.currency]).localeCompare(JSON.stringify([b.type,b.account,b.currency])));
}
