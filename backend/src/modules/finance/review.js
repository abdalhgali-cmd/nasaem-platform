import {money,businessDay} from "./journal-model.js";
import {requireFinance as check,digest} from "./period.js";

export const manager=u=>["SUPER_ADMIN","ADMIN"].includes(u.role);
export const write=(db,tx,fn)=>tx?fn(tx):db.$transaction(fn,{timeout:25000,isolationLevel:"ReadCommitted"});
export function record(tx,user,kind,scope,payload){
  return tx.financeControl.create({data:{organizationId:user.organizationId,actorId:user.id,kind,day:businessDay(),scope,payload},
    select:{id:true}});
}

export async function review(tx,user,source,body,amount,currency,approval,force=false) {
  if(approval) return null; // internal replay within decision transaction only
  const organizationId=user.organizationId;
  const policy=await tx.financeControl.findFirst({where:{organizationId,kind:"LIMIT",scope:currency}});
  const n=money(amount);
  if(!force&&(!policy||n.lt(policy.payload.threshold)))return null;
  const scope=digest([source,user.id,body.clientKey||[businessDay(),JSON.stringify(body,Object.keys(body).sort())]]);
  const previous=await tx.financeControl.findFirst({where:{organizationId,kind:"REVIEW",scope}});
  const fingerprint=digest(JSON.stringify(body,Object.keys(body).sort()));
  if(previous){
    check(previous.payload.fingerprint===fingerprint,"تغيرت بيانات الطلب السابق");
    const decision=await tx.financeControl.findFirst({where:{organizationId,kind:"DECISION",scope:previous.id}});
    check(!decision,"سبق حسم هذا الطلب، راجع سجل الاعتمادات");
    return {id:previous.id,pending:true};
  }
  const superOnly=!!policy&&n.gt(policy.payload.ceiling);
  const out=await record(tx,user,"REVIEW",scope,{body,source,fingerprint,amount:n.toFixed(2),currency,superOnly});
  return {...out,pending:true};
}
