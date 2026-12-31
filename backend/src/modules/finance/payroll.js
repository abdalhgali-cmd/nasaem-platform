import { money } from "./journal-model.js";
export const payrollKinds = ["SALARY","BONUS","ADVANCE","OFFSET","WAGES"];
export const staffOnly = user => ["SUPER_ADMIN","ADMIN","ACCOUNTANT"].includes(user.role);
export function payroll(entries) {
  const rows=new Map();
  for(const e of entries) {
    if(!payrollKinds.includes(e.kind)) continue;
    const key=JSON.stringify([e.component,e.currency]);
    if(!rows.has(key)) rows.set(key,{staffId:e.component,currency:e.currency,
      SALARY:"0.00",BONUS:"0.00",ADVANCE:"0.00",OFFSET:"0.00",WAGES:"0.00"});
    const row=rows.get(key);
    row[e.kind]=money(row[e.kind]).plus(e.amount).toFixed(2);
  }
  return [...rows.values()].map(r=>({...r,
    due:money(r.SALARY).plus(r.BONUS).minus(r.WAGES).minus(r.OFFSET).toFixed(2),
    advance:money(r.ADVANCE).minus(r.OFFSET).toFixed(2)}));
}

export async function validatePayroll(tx,org,active,b,row,check) {
  const staff=await tx.user.findFirst({where:{organizationId:org,id:b.component||""},select:{id:true,status:true}});
  check(staff,"الموظف غير متاح",404);
  if(["SALARY","BONUS","ADVANCE"].includes(b.kind)) check(staff.status==="ACTIVE","الموظف غير نشط");
  if(b.kind==="SALARY") {
    check(/^\d{4}-(0[1-9]|1[0-2])$/.test(b.category||"") && b.category<=b.day.slice(0,7),"راجع شهر الراتب");
    check(!active.some(e=>e.kind==="SALARY" && e.component===staff.id && e.category===b.category),
      "سُجّل راتب الموظف عن هذا الشهر",409);
    row.category=b.category;
  }
  row.component=staff.id;
  check(payroll([...active,row]).every(r=>money(r.due).gte(0)&&money(r.advance).gte(0)),
    "المبلغ يتجاوز المستحق أو رصيد السلفة بنفس العملة",409);
}
