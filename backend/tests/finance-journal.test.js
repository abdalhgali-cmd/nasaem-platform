import "./env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/config/database.js";
import { journalView, postEntry } from "../src/modules/finance/journal.js";
import { businessDay, saleRows, statement } from "../src/modules/finance/journal-model.js";

const day=businessDay();
const row=(kind,amount,channel="BOOK",more={})=>({kind,amount,channel,day,currency:"SAR",memo:"TEST journal",clientKey:randomUUID(),...more});
const party={account:"TEST-S",party:"TEST supplier"};

async function fixture(t) {
  const slug=randomUUID();
  const org=await prisma.organization.create({data:{slug,name:"TEST-"+slug}});
  const organizationId=org.id;
  const actor=await prisma.user.create({data:{fullName:"TEST manager",employeeNo:slug,passwordHash:"disabled",status:"INACTIVE",
    role:"ADMIN",email:slug+"@example.invalid",organizationId},select:{organizationId:true,id:true,role:true}});
  t.after(async()=>{
    await prisma.financeControl.deleteMany({where:{organizationId}});
    await prisma.treasuryEvent.deleteMany({where:{organizationId}});
    await prisma.financeEntry.deleteMany({where:{organizationId}});
    await prisma.contactRequest.deleteMany({where:{organizationId}});
    await prisma.user.delete({where:{id:actor.id}});
    await prisma.branch.deleteMany({where:{organizationId}});
    await prisma.organization.delete({where:{id:organizationId}});
  });
  return actor;
}

test("Khartoum cut-off and order settlement, no duplicate payables or inferred missing costs",()=>{
  assert.equal(businessDay(new Date("2026-12-31T22:00:00Z")),"2027-01-01");
  const order={id:"a",orderNumber:"O",customer:{fullName:"TEST"},totalAmount:100,currency:"SAR",
    payments:[{id:"p",amount:100,currency:"SAR",status:"PAID",kind:"PAYMENT"},{id:"r",amount:5,currency:"SAR",kind:"REFUND",status:"PAID"}],
    items:[{id:"a1",supplierCost:60,supplier:{name:"TEST supplier",code:"TEST-S"},service:{name:"visa"}}]};
  const run=()=>statement(saleRows([order],[]),[row("PAY","40","BANK",party)]);
  assert.equal(run().transactions[0].net,"35.00");
  assert.equal(run().accounts[0].balance,"20.00");
  order.payments[0].amount=120;
  assert.equal(run().transactions[0].net,null);
  order.payments[0].amount=100;
  order.items[0].supplierCost=null;
  assert.equal(run().transactions[0].net,null);
  order.items[0].supplierCost=0;
  order.payments[0].currency="USD";
  assert.equal(run().transactions[0].net,null);
});

test("cash ledger serializes competing payments, retries, closing and immutable corrections",async t=>{
  const user=await fixture(t);
  const post=b=>postEntry(user,b);
  const open=row("OPEN","100");
  const results=await Promise.all([post(open),post(open)]);
  assert.equal(results[0].id,results[1].id);
  await assert.rejects(post({...open,amount:"101"}),{statusCode:409});
  await assert.rejects(post(row("OPEN","40")),{statusCode:409});
  await assert.rejects(post(row("OUT","5.001","CASH")),{statusCode:400});
  const payouts=await Promise.allSettled([post(row("OUT","80","CASH")),post(row("OUT","80","CASH"))]);
  assert.equal(payouts.filter(p=>p.status==="fulfilled").length,1);
  const charge=await post(row("EXPENSE","2","CASH",{category:"TEST"}));
  const reverse=row("REVERSE","2","BOOK",{reverses:charge.id});
  await assert.rejects(postEntry({...user,role:"ACCOUNTANT"},reverse),{statusCode:403});
  await post(reverse);
  await assert.rejects(post({...reverse,clientKey:randomUUID()}),{statusCode:409});
  await post(row("EXPENSE","8","BANK",{category:"TEST"}));
  await assert.rejects(post(row("CLOSE","19","BOOK",{component:"18.00"})),{statusCode:409});
  await post(row("CLOSE","19","BOOK",{component:"20.00"}));
  await assert.rejects(post(row("IN","10","CASH")),{statusCode:409});
  const data=await journalView(user);
  assert.equal(data.registers[0].difference,"-1.00");
  assert.equal(data.expenses[0].amount,"8.00");
  assert.equal(data.history.length,6);
});

test("customer debt is independent of supplier and currency, with no excess collection",async t=>{
  const user=await fixture(t);
  await postEntry(user,row("DEBT","15","BOOK",party));
  await postEntry(user,row("BILL","22","BOOK",party));
  await postEntry(user,row("PAY","25","BANK",party));
  await postEntry(user,row("COLLECT","7","BANK",party));
  await assert.rejects(postEntry(user,row("COLLECT","9","BANK",party)),{statusCode:409});
  await assert.rejects(postEntry(user,row("COLLECT","1","BANK",{...party,currency:"USD"})),{statusCode:409});
  const view=await journalView(user);
  assert.equal(view.accounts.find(a=>a.type==="customer").balance,"8.00");
  assert.equal(view.accounts.find(a=>a.type==="supplier").balance,"-3.00");
});

test("paid request: isolate agencies, freeze FX, subtract refund, no second cost at payout",async t=>{
  const user=await fixture(t),other=await fixture(t);
  const {organizationId}=user;
  const request=await prisma.contactRequest.create({data:{
    organizationId,name:"TEST Umrah",phone:"0900000001",message:"TEST",paymentStatus:"CONFIRMED",
    paymentReceipt:{create:{organizationId,amount:700,currency:"SAR",customerName:"TEST",serviceName:"Umrah",receiptNo:randomUUID(),paidAt:new Date()}},
    refunds:{create:{organizationId,amount:10,currency:"SAR",reason:"TEST"}},
  }});
  const transactionKey="request:"+request.id;
  const cost=row("COST","100","BOOK",{...party,transactionKey,category:"FINAL",currency:"USD",rate:"3.75"});
  await assert.rejects(postEntry(other,cost),{statusCode:404});
  await assert.rejects(postEntry(user,{...cost,rate:undefined}),{statusCode:400});
  assert.equal((await journalView(user)).transactions[0].net,null);
  await postEntry(user,cost);
  await assert.rejects(postEntry(user,{...cost,clientKey:randomUUID()}),{statusCode:409});
  await postEntry(user,row("EXPENSE","15","BANK",{transactionKey,category:"TEST"}));
  await postEntry(user,row("EXPENSE","20","BANK",{category:"office"}));
  await postEntry(user,row("PAY","30","BANK",{...party,currency:"USD"}));
  let view=await journalView(user);
  assert.equal(view.transactions[0].net,"300.00");
  assert.equal(view.accounts[0].balance,"70.00");
  assert.equal(view.accounts[0].currency,"USD");
  assert.equal((await journalView(other)).history.length,0);
  const receipt=row("RECEIPT","700","CASH",{transactionKey,component:view.transactions[0].receipts[0].id});
  await postEntry(user,row("OPEN","0"));
  await postEntry(user,receipt);
  await assert.rejects(postEntry(user,{...receipt,clientKey:randomUUID()}),{statusCode:409});
  view=await journalView(user);
  assert.equal(view.transactions[0].net,"300.00");
  assert.equal(view.registers[0].expected,"700.00");
});

test("monthly results separate currency, branch and staff, and only recognize linked FX once",async t=>{
  const user=await fixture(t);
  const {organizationId}=user;
  const branch=await prisma.branch.create({data:{organizationId,code:randomUUID(),name:randomUUID()}});
  await prisma.user.update({where:{id:user.id},data:{branchId:branch.id}});
  const request=await prisma.contactRequest.create({data:{
    organizationId,name:"TEST FX",phone:"0900000001",message:"TEST",assignedUserId:user.id,paymentStatus:"CONFIRMED",
    paymentReceipt:{create:{organizationId,amount:700,currency:"SAR",customerName:"TEST",serviceName:"Umrah",receiptNo:randomUUID(),paidAt:new Date()}},
  }});
  const transactionKey="request:"+request.id;
  const before=await journalView(user);
  assert.equal(before.report.groups.find(g=>g.dimension==="all").excluded,1);
  const cost=await postEntry(user,row("COST","100","BOOK",{...party,transactionKey,category:"FINAL",currency:"USD",rate:"3.75"}));
  const link={...party,transactionKey,component:cost.id,currency:"USD",rate:"3.85"};
  await postEntry(user,row("PAY","40","BANK",link));
  await assert.rejects(postEntry(user,row("PAY","61","BANK",link)),{statusCode:409});
  await assert.rejects(postEntry(user,row("REVERSE","100","BOOK",{currency:"USD",reverses:cost.id})),{statusCode:409});
  const payment=await postEntry(user,row("PAY","60","BANK",{...link,rate:"3.70"}));
  await postEntry(user,row("EXPENSE","20","BANK",{category:"TEST"}));
  await postEntry(user,row("EXPENSE","5","BANK",{currency:"USD",category:"TEST"}));
  const {report,transactions}=await journalView(user);
  assert.equal(transactions[0].fx,"-1.00");
  assert.equal(transactions[0].foreignCosts[0].remaining,"0.00");
  assert.equal(report.groups.find(g=>g.dimension==="all"&&g.currency==="SAR").result,"304.00");
  assert.equal(report.groups.find(g=>g.currency==="USD").result,"-5.00");
  assert.equal(report.groups.find(g=>g.id===branch.id).result,"324.00");
  assert.equal(report.groups.find(g=>g.id===user.id).result,"324.00");
  assert.equal((await journalView(user,"2001-01-01")).report.groups.length,0);
  await postEntry(user,row("REVERSE","60","BOOK",{currency:"USD",reverses:payment.id}));
  const updated=await journalView(user);
  assert.equal(updated.report.balances.find(b=>b.currency==="USD").payables,"60.00");
  assert.equal(updated.transactions[0].fx,"-4.00");
});

import { treasuryView, postTreasury } from "../src/modules/finance/treasury.js";
const voucher=(kind,extra)=>({kind,clientKey:randomUUID(),memo:"TEST bank",...extra});
const bank=(code,currency,amount,rate)=>voucher("ACCOUNT",{name:"TEST "+code,code,currency,amount,rate});

test("bank books: different currencies, fee, gain, retries, normalized reference, reversal and scope",async t=>{
  const user=await fixture(t),other=await fixture(t);
  const post=b=>postTreasury(user,b);
  await assert.rejects(postTreasury({...user,role:"ACCOUNTANT"},bank("1100","USD","100","13000")),{statusCode:403});
  await post(bank("1100","USD","100","13000"));
  await post(bank("1101","SDG","0"));
  await post(voucher("ACCOUNT",{code:"5500",name:"TEST rent",amount:"0"}));
  const transfer=voucher("TRANSFER",{bank:"1100",to:"1101",amount:"40",received:"530000",fee:"1",reference:"AB-١٢"});
  await assert.rejects(postTreasury(other,transfer));
  const [a,b]=await Promise.all([post(transfer),post(transfer)]);
  assert.equal(a.id,b.id);
  await assert.rejects(post({...transfer,clientKey:randomUUID(),reference:"ab 12"}),{statusCode:409});
  let view=await treasuryView(user);
  const get=code=>view.chart.find(ac=>ac.code===code);
  assert.equal(view.debit,view.credit);
  assert.equal(get("1100").balance,"59.00");
  assert.equal(get("1101").balance,"530000.00");
  assert.equal(get("4200").value,"-10000.00");
  assert.equal(get("5200").value,"13000.00");
  assert.equal((await treasuryView(other)).history.length,0);
  await post(voucher("REVERSE",{id:a.id}));
  view=await treasuryView(user);
  assert.equal(get("1100").balance,"100.00");
  assert.equal(get("1101").balance,"0.00");
  await assert.rejects(post(voucher("REVERSE",{id:a.id})),{statusCode:409});
});

test("bank matching uses exact pending entry once, protects reversals and concurrent withdrawals",async t=>{
  const user=await fixture(t);
  const post=b=>postTreasury(user,b);
  await post(bank("1102","SAR","100","3400"));
  const expense=await postEntry(user,row("EXPENSE","70","BANK",{category:"TEST"}));
  const withdraw=voucher("OUT",{bank:"1102",amount:"70",journalId:expense.id,reference:"TX01",contra:"5100"});
  await assert.rejects(post({...withdraw,amount:"71"}),{statusCode:409});
  const payment=await post(withdraw);
  assert.equal((await treasuryView(user)).pending.length,0);
  const undo=row("REVERSE","70","BOOK",{reverses:expense.id});
  await assert.rejects(postEntry(user,undo),{statusCode:409});
  await post(voucher("REVERSE",{id:payment.id}));
  assert.equal((await treasuryView(user)).pending.length,1);
  await postEntry(user,undo);
  assert.equal((await treasuryView(user)).pending.length,0);
  const results=await Promise.allSettled(["A1","A2"].map(reference=>post(voucher("OUT",{reference,bank:"1102",amount:"80",contra:"5100"}))));
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
});

test("bank deposit updates average cost and same currency transfer carries book value",async t=>{
  const user=await fixture(t);
  const post=b=>postTreasury(user,b);
  await post(bank("1102","SAR","10","3200"));
  await post(bank("1103","SAR","0"));
  await post(voucher("IN",{bank:"1102",amount:"10",rate:"3400",contra:"3200",reference:"A1"}));
  const transfer=voucher("TRANSFER",{bank:"1102",to:"1103",amount:"10",received:"10",fee:"0",reference:"A2"});
  await assert.rejects(post({...transfer,received:"11"}));
  await post(transfer);
  const view=await treasuryView(user);
  assert.equal(view.chart.find(a=>a.code==="1103").value,"33000.00");
  assert.equal(view.debit,view.credit);
});

import { generalLedger } from "../src/modules/finance/general-ledger.js";
test("service receipts: match once, never also cash; do not duplicate revenue on repeat or on refund",async t=>{
  const user=await fixture(t);
  const {organizationId}=user;
  await postTreasury(user,bank("1100","SDG","0"));
  const services=["umrah","egypt","ethiopia","uganda","south-sudan","family","ferry","flight"];
  for(const service of services){
    await prisma.contactRequest.create({data:{organizationId,name:"TEST",service,phone:"0900000001",message:"TEST",paymentStatus:"CONFIRMED",
      paymentReceipt:{create:{organizationId,amount:100,currency:"USD",settlementCurrency:"SDG",settlementAmount:1300000,
        customerName:"TEST",serviceName:service,receiptNo:randomUUID(),paidAt:new Date()}},
      refunds:{create:{organizationId,amount:100,currency:"SDG",reason:"TEST"}}}});
  }
  const sale=(await journalView(user)).transactions[0];
  const id=sale.receipts[0].id;
  const link=voucher("IN",{bank:"1100",amount:"1300000",journalId:id,reference:"TEST01",contra:"1400"});
  await postTreasury(user,link);
  await assert.rejects(postTreasury(user,{...link,reference:"TEST02",clientKey:randomUUID()}),{statusCode:409});
  await postEntry(user,row("OPEN","0","BOOK",{currency:"SDG"}));
  const cash=row("RECEIPT","1300000","CASH",{currency:"SDG",transactionKey:sale.key,component:id});
  await assert.rejects(postEntry(user,cash),{statusCode:409});
  const next=(await journalView(user)).transactions.find(s=>s.key!==sale.key);
  await postEntry(user,{...cash,transactionKey:next.key,component:next.receipts[0].id});
  assert.equal((await treasuryView(user)).pending.length,14);
  const refund=sale.openRefunds[0];
  const out=row("REFUND_OUT","100","CASH",{currency:"SDG",transactionKey:sale.key,component:refund.id});
  await postEntry(user,out);
  await assert.rejects(postEntry(user,{...out,clientKey:randomUUID()}),{statusCode:409});
  assert.equal((await treasuryView(user)).pending.length,13);
  assert.equal((await journalView(user)).registers[0].expected,"1299900.00");
  for(let i=0;i<2;i++){
    const view=await generalLedger(user);
    assert.equal(view.lines.filter(l=>l.credit==="4100").length,8);
    assert.equal(view.statements[0].result,"10399200.00");
    assert.ok(view.statements[0].balanced);
  }
});

test("payroll: access, tenant, unique salary month, cash, advance offset and payment caps",async t=>{
  const user=await fixture(t),other=await fixture(t);
  await prisma.user.update({where:{id:user.id},data:{status:"ACTIVE"}});
  const employee={component:user.id};
  const salary=row("SALARY","100","BOOK",{...employee,category:day.slice(0,7)});
  await assert.rejects(postEntry(other,salary),{statusCode:404});
  await assert.rejects(postEntry({...user,role:"ACCOUNTANT"},salary),{statusCode:403});
  assert.throws(()=>generalLedger({...user,role:"EMPLOYEE",financeAccess:true}),{statusCode:403});
  await postEntry(user,salary);
  await assert.rejects(postEntry(user,{...salary,clientKey:randomUUID(),currency:"SDG"}),{statusCode:409});
  await postEntry(user,row("BONUS","20","BOOK",employee));
  await postEntry(user,row("OPEN","200"));
  await postEntry(user,row("ADVANCE","40","CASH",employee));
  await assert.rejects(postEntry(user,row("OFFSET","41","BOOK",employee)),{statusCode:409});
  await postEntry(user,row("OFFSET","30","BOOK",employee));
  await postEntry(user,row("WAGES","90","CASH",employee));
  await assert.rejects(postEntry(user,row("WAGES","1","CASH",employee)),{statusCode:409});
  const view=await generalLedger(user);
  assert.equal(view.payroll[0].due,"0.00");
  assert.equal(view.payroll[0].advance,"10.00");
  assert.equal(view.statements[0].result,"-120.00");
  assert.equal(view.statements[0].assets,"80.00");
  assert.equal((await journalView(user)).registers[0].expected,"70.00");
});

import { centerView, control } from "../src/modules/finance/finance-center.js";
import { workbook } from "../src/modules/finance/finance-export.js";
test("stale daily close refused; actual close freezes balances and locks financial writes",async t=>{
  const u=await fixture(t);
  await postEntry(u,row("OPEN","100"));
  const view=()=>centerView(u,day);
  assert.ok((await view()).blocked.length);
  await postEntry(u,row("CLOSE","98","BOOK",{component:"100.00"}));
  const close={kind:"CLOSE",period:day,revision:(await view()).report.revision,memo:"TEST"};
  await control(u,{kind:"ADJUST",debit:"5100",credit:"3200",amount:"30",reference:"TEST",memo:"=A1",currency:"SAR"});
  await assert.rejects(control(u,close),{statusCode:409});
  close.revision=(await view()).report.revision;
  await assert.rejects(control({...u,role:"ACCOUNTANT"},close),{statusCode:403});
  await control(u,close);
  await assert.rejects(postEntry(u,row("EXPENSE","10","BANK",{category:"test"})),{statusCode:409});
  await assert.rejects(postTreasury(u,bank("1100","SAR","0")),{statusCode:409});
  const report=(await view()).report;
  assert.equal(report.totals[0].net,"-32.00");
  const XLSX=await import("xlsx");
  const wb=XLSX.read(await workbook(report),{type:"buffer"});
  assert.equal(wb.SheetNames.length,5);
  assert.equal(wb.Sheets["النتيجة"].E2.v,-32);
  assert.ok(Object.values(wb.Sheets["القيود"]).some(c=>c.v==="=A1"&&c.t==="s"&&!c.f));
});

test("commission on positive transaction margin needs manager approval once; bank check does not edit bank",async t=>{
  const u=await fixture(t);
  await prisma.user.update({where:{id:u.id},data:{status:"ACTIVE"}});
  const {organizationId}=u;
  const r=await prisma.contactRequest.create({data:{organizationId,name:"TEST",phone:"0900000000",assignedUserId:u.id,message:"TEST",paymentStatus:"CONFIRMED",
    paymentReceipt:{create:{organizationId,amount:700,currency:"SAR",customerName:"TEST",serviceName:"Umrah",receiptNo:randomUUID(),paidAt:new Date()}}}});
  const transactionKey="request:"+r.id;
  await postEntry(u,row("COST","500","BOOK",{transactionKey,...party,category:"FINAL"}));
  await control(u,{kind:"RULE",staff:u.id,service:"Umrah",percent:"5"});
  const view=()=>centerView(u);
  assert.equal((await view()).offers[0].amount,"10.00");
  const pay=row("BONUS","10","BOOK",{component:u.id,transactionKey,rate:"5"});
  await assert.rejects(postEntry(u,{...pay,amount:"11"}),{statusCode:409});
  await postEntry(u,pay);
  await assert.rejects(postEntry(u,{...pay,clientKey:randomUUID()}),{statusCode:409});
  assert.equal((await journalView(u)).report.groups.find(g=>g.dimension==="all").result,"190.00");
  await postTreasury(u,bank("1100","SDG","100"));
  await control(u,{kind:"CHECK",bank:"1100",expected:"100",amount:"99",reference:"TEST"});
  const a=(await view()).checks[0];
  assert.equal(a.difference,"-1.00");
  assert.equal(a.balance,"100.00");
});

import {aging} from "../src/modules/finance/period.js";
test("FIFO aging excludes later movements and allocates the oldest balance first",()=>{
  const [r]=aging([{type:"customer",account:"A",currency:"SDG",party:"TEST",movements:[
    {day:"2026-01-01",amount:"100"},{day:"2026-02-01",amount:"70"},{day:"2026-03-31",amount:"30"},
    {day:"2026-03-31",amount:"110",paid:true},{day:"2026-04-01",amount:"90",paid:true}
  ]}],"2026-03-31");
  assert.equal(r.balance,"90.00");
  assert.equal(r.old,"0.00");
  assert.equal(r.middle,"60.00");
  assert.equal(r.recent,"30.00");
});

test("closed month preserves approved report and flags a later upstream receipt",async t=>{
  const u=await fixture(t);
  const {organizationId}=u;
  const first=async amount=>prisma.contactRequest.create({data:{organizationId,name:"TEST",phone:"0900000001",message:"TEST",
    paymentStatus:"CONFIRMED",paymentReceipt:{create:{organizationId,amount,currency:"SDG",customerName:"TEST",
      serviceName:"Umrah",receiptNo:randomUUID(),paidAt:new Date("2020-02-29T12:00:00Z")}}}});
  const period="2020-02";
  await first(300);
  const view=()=>centerView(u,period);
  const {report}=await view();
  assert.equal(report.end,"2020-02-29");
  await control(u,{kind:"CLOSE",period,revision:report.revision,memo:"TEST archived"});
  assert.equal((await view()).changed,false);
  await first(200);
  const result=await view();
  assert.equal(result.changed,true);
  assert.equal(result.report.totals[0].income,"300.00");
  assert.equal(result.archived.length,1);
});

import {operate,oversight} from "../src/modules/finance/oversight.js";
import {reconcile} from "../src/modules/finance/statement-import.js";

test("maker/checker is atomic, includes admin cap, rejects replay and isolates agencies",async t=>{
  const u=await fixture(t),foreign=await fixture(t);
  const admin={...u,role:"SUPER_ADMIN"};
  const key=randomUUID();
  await prisma.user.update({where:{id:u.id},data:{role:"SUPER_ADMIN",status:"ACTIVE"}});
  const staff=await prisma.user.create({data:{fullName:"TEST second",employeeNo:key,passwordHash:"disabled",
    organizationId:u.organizationId,email:key+"@example.invalid",role:"ADMIN",status:"ACTIVE"}});
  try{
    await operate(admin,{kind:"LIMIT",currency:"SAR",threshold:"50",ceiling:"90"});
    const payload=row("EXPENSE","80","BANK",{category:"TEST"});
    const task=await postEntry(admin,payload);
    assert.ok(task.pending);
    assert.equal((await postEntry(admin,payload)).id,task.id);
    await assert.rejects(postEntry(admin,{...payload,amount:"5"}),{statusCode:409});
    assert.equal((await journalView(admin)).expenses.length,0);
    const decision={kind:"DECISION",id:task.id,decision:"APPROVE",memo:"TEST"};
    await assert.rejects(operate(admin,decision),{statusCode:403});
    await assert.rejects(operate(foreign,decision),{statusCode:403});
    const results=await Promise.allSettled([operate(staff,decision),operate(staff,decision)]);
    assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
    assert.equal((await journalView(admin)).expenses[0].amount,"80.00");
    const open=await postTreasury(staff,bank("1100","SAR","150","3400"));
    assert.ok(open.pending);
    await assert.rejects(operate({...admin,role:"ADMIN"},{...decision,id:open.id}),{statusCode:403});
    await operate(admin,{...decision,id:open.id});
    assert.equal((await treasuryView(admin)).chart.find(a=>a.code==="1100").balance,"150.00");
  }finally{
    await prisma.financeControl.deleteMany({where:{organizationId:u.organizationId}});
    await prisma.treasuryEvent.deleteMany({where:{organizationId:u.organizationId}});
    await prisma.user.delete({where:{id:staff.id}});
  }
});

test("bank statement: match signed money, suppress duplicate, mismatched and ambiguous rows",async t=>{
  const u=await fixture(t);
  await postTreasury(u,bank("1100","SDG","0"));
  await postTreasury(u,voucher("IN",{bank:"1100",reference:"TX123",amount:"1000",contra:"3200"}));
  const file={kind:"IMPORT",bank:"1100",csv:"التاريخ,المرجع,مدين,دائن\n"+day+",TX-١٢٣,,\"1,000.00\"\n"+day+",MISSING,20,"};
  const preview=await operate(u,file);
  assert.deepEqual(preview.rows.map(r=>r.status),["MATCH","UNKNOWN"]);
  await operate(u,{...file,revision:preview.revision});
  assert.equal((await operate(u,file)).rows[0].status,"DUPLICATE");
  await assert.rejects(operate(u,{...file,revision:preview.revision}),{statusCode:409});
  const book=await treasuryView(u);
  book.pending=[{id:"one",bankRef:"TRY",amount:"20.00",currency:"SDG",direction:"IN",day}];
  const result=reconcile(book,"1100","date,reference,amount\n"+day+",TX123,-1000\n"+day+",TRY,20\n"+day+",XX,1\n"+day+",XX,1",[]);
  assert.deepEqual(result.rows.map(r=>r.status),["CONFLICT","PROPOSED","DUPLICATE","DUPLICATE"]);
});

test("asset schedule, provision, planning, foreign balances, cash flows and supplier ceiling",async t=>{
  const u=await fixture(t);
  const run=body=>operate(u,body);
  await postTreasury(u,bank("1100","SAR","1000","3000"));
  await postTreasury(u,voucher("ACCOUNT",{code:"1600",name:"TEST car",amount:"0"}));
  await postTreasury(u,voucher("OUT",{bank:"1100",amount:"600",reference:"BUY",contra:"1600"}));
  await run({kind:"CLASS",account:"1600",category:"investing"});
  await run({kind:"ASSET",start:day.slice(0,7),reference:"TT",account:"1600",currency:"SAR",amount:"600",residual:"60",months:"12",memo:"TEST"});
  await run({kind:"DEPRECIATE",asset:"TT",expected:"45"});
  await assert.rejects(run({kind:"DEPRECIATE",asset:"TT",expected:"45"}));
  await run({kind:"LEVY",type:"tax",period:day.slice(0,7),currency:"SAR",base:"100",rate:"3",memo:"TEST"});
  await run({kind:"BUDGET",month:day.slice(0,7),currency:"SAR",amount:"40",account:"5.depr"});
  await run({kind:"SUPPLIER",currency:"SAR",account:"TEST-S",amount:"50",days:"30"});
  await assert.rejects(postEntry(u,row("BILL","51","BOOK",party)),{statusCode:409});
  await postEntry(u,row("BILL","50","BOOK",party));
  assert.equal((await oversight(u)).combined,null);
  await run({kind:"FX",currency:"SAR",rate:"3100"});
  const info=await oversight(u);
  assert.equal(info.assets[0].remaining,"555.00");
  assert.equal(info.budgets[0].remaining,"-5.00");
  assert.equal(info.flows[0].investing,"-600.00");
  assert.equal(info.combined.bankDifference,"40000.00");
  assert.equal(info.combined.result,"-148800.00");
  assert.equal(info.forecast[0].current,"400.00");
});

test("year close carries profit, checks ownership shares, records distributions only once",async t=>{
  const u=await fixture(t);
  const organizationId=u.organizationId;
  await prisma.contactRequest.create({data:{organizationId,name:"TEST",phone:"0900000001",message:"TEST",paymentStatus:"CONFIRMED",
    paymentReceipt:{create:{organizationId,amount:300,currency:"SDG",customerName:"TEST",serviceName:"Umrah",receiptNo:randomUUID(),paidAt:new Date("2020-01-01T12:00:00Z")}}}});
  const end={kind:"YEAR",year:"2020",memo:"TEST"};
  await assert.rejects(operate(u,end));
  const {report}=await centerView(u,"2020-01");
  await control(u,{kind:"CLOSE",period:"2020-01",revision:report.revision,memo:"TEST"});
  await operate(u,end);
  await assert.rejects(operate(u,end));
  assert.equal((await generalLedger(u)).statements[0].result,"0.00");
  await postTreasury(u,voucher("ACCOUNT",{code:"3300",name:"TEST capital",amount:"0"}));
  await operate(u,{kind:"PARTNER",account:"3300",currency:"SDG",share:"25",memo:"TEST owner"});
  const share={kind:"ALLOCATE",year:"2020",currency:"SDG",account:"3300"};
  await operate(u,share);
  await assert.rejects(operate(u,share));
  assert.equal((await oversight(u)).partners[0].distributed,"75.00");
  const balance=(await generalLedger(u)).statements[0];
  assert.deepEqual([balance.assets,balance.liabilities,balance.equity],["300.00","75.00","225.00"]);
  const payout=(await treasuryView(u)).pending.find(p=>p.id.startsWith("obligation:"));
  await postTreasury(u,bank("1100","SDG","100"));
  await postTreasury(u,voucher("OUT",{bank:"1100",amount:"75",reference:"DIV1",journalId:payout.id,contra:payout.contra}));
  assert.equal((await generalLedger(u)).statements[0].liabilities,"0.00");
});

test("a unique verified service receipt can be matched from a statement but never bypasses review",async t=>{
  const u=await fixture(t);
  const organizationId=u.organizationId;
  await postTreasury(u,bank("1100","SDG","0"));
  await prisma.contactRequest.create({data:{organizationId,name:"TEST",phone:"0900000001",message:"TEST",paymentStatus:"CONFIRMED",
    paymentReceipt:{create:{organizationId,amount:15,currency:"SDG",customerName:"TEST",serviceName:"TEST",receiptNo:randomUUID(),paidAt:new Date()}},
    documents:{create:{status:"ACCEPTED",label:"TEST",fileName:"test",storagePath:"test",sizeBytes:1,mimeType:"image/png",transferReference:"TF111"}}}});
  const file={kind:"IMPORT",bank:"1100",csv:"date,reference,amount,currency\n"+day+",TF111,15,SDG"};
  const preview=await operate(u,file);
  assert.equal(preview.rows[0].status,"PROPOSED");
  await operate({...u,role:"SUPER_ADMIN"},{kind:"LIMIT",currency:"SDG",threshold:"10",ceiling:"100"});
  const task=await operate(u,{...file,revision:preview.revision,proposed:"TF111"});
  await assert.rejects(operate(u,{...file,revision:preview.revision,proposed:"TF111"}),{statusCode:409});
  assert.equal(task.pending,true);
  assert.equal((await treasuryView(u)).chart.find(a=>a.code==="1100").balance,"0.00");
});

test("a stricter destination limit escalates a foreign transfer and closing waits for reviewers",async t=>{
  const u=await fixture(t),boss={...u,role:"SUPER_ADMIN"};
  await postTreasury(u,bank("1100","SDG","5000"));
  await postTreasury(u,bank("1101","SAR","0"));
  for(const [currency,ceiling] of [["SDG","5000"],["SAR","1"]]){
    await operate(boss,{kind:"LIMIT",currency,threshold:"1",ceiling});
  }
  const task=await postTreasury(u,voucher("TRANSFER",{bank:"1100",to:"1101",amount:"4000",received:"2",fee:"0",reference:"T2",rate:"2000"}));
  assert.equal(task.pending,true);
  assert.ok((await oversight(boss)).queue[0].superOnly);
  assert.ok((await centerView(boss,day)).blocked.some(s=>s.includes("الموافقات")));
  await operate(u,{kind:"DECISION",id:task.id,decision:"CANCEL",memo:"TEST cancel"});
  assert.equal((await oversight(u)).queue[0].decision,"CANCEL");
  assert.equal((await treasuryView(u)).chart.find(a=>a.code==="1100").balance,"5000.00");
});

test("Excel: both directions, balance checks, duplicate columns, invalid dates, formulas and stale preview",async t=>{
  const XLSX=await import("xlsx");
  const u=await fixture(t);
  const file=(rows,formula=false)=>{
    const wb=XLSX.utils.book_new();
    const sheet=XLSX.utils.aoa_to_sheet([["date","reference","amount","currency"],...rows]);
    if(formula)sheet.C2.f="100+50";
    XLSX.utils.book_append_sheet(wb,sheet,"bank");
    return {kind:"IMPORT",bank:"1100",opening:"100",closing:"250",start:day,end:day,
      xlsx:XLSX.write(wb,{type:"buffer",bookType:"xlsx"}).toString("base64")};
  };
  await postTreasury(u,bank("1100","SDG","100"));
  await postTreasury(u,voucher("IN",{bank:"1100",amount:"150",reference:"TX01",contra:"3200"}));
  const rows=[[day,"TX01",150,"SDG"]];
  const first=await operate(u,file(rows));
  assert.equal(first.summary.balanced,true);
  await postTreasury(u,voucher("OUT",{bank:"1100",amount:"30",reference:"TX02",contra:"5100"}));
  await assert.rejects(operate(u,{...file(rows),revision:first.revision}),{statusCode:409});
  const partial=await operate(u,file(rows));
  assert.equal(partial.summary.balanced,false);
  assert.equal(partial.summary.difference,"30.00");
  assert.equal(partial.missing[0].reference,"TX02");
  rows.push([day,"TX02",-30,"SDG"]);
  assert.equal((await operate(u,file(rows))).summary.arithmetic,"-30.00");
  const full={...file(rows),closing:"220"};
  const unverified={...full,opening:undefined,closing:undefined};
  const initial=await operate(u,unverified);
  assert.equal(initial.summary.balanced,false);
  await operate(u,{...unverified,revision:initial.revision});
  const verified=await operate(u,full);
  assert.equal(verified.summary.balanced,true);
  await operate(u,{...full,revision:verified.revision});
  const after=await operate(u,full);
  assert.equal(after.rows[0].status,"DUPLICATE");
  assert.equal(after.archived,true);
  await assert.rejects(operate(u,{...full,revision:after.revision}),{statusCode:409});
  for(const bad of [file(rows,true),{...full,closing:undefined},{...full,start:"2021-02-29"},
    {...full,xlsx:"invalid"},{kind:"IMPORT",bank:"1100",csv:"date,ref,reference,amount\n"+day+",A1,A1,1"}])
    await assert.rejects(operate(u,bad),{statusCode:400});
});

test("synthetic full month: service, supplier credit, payroll, refund, drawer, statement and archived net",async t=>{
  let today="2025-04-01";
  t.mock.method(Date,"now",()=>Date.parse(today+"T10:00:00Z"));
  const u=await fixture(t);
  const organizationId=u.organizationId;
  await prisma.user.update({where:{id:u.id},data:{status:"ACTIVE"}});
  const entry=(kind,amount,channel,extra={})=>postEntry(u,row(kind,amount,channel,{currency:"SDG",day:today,...extra}));
  const link=(kind,amount,reference,contra,journalId)=>postTreasury(u,voucher(kind,{bank:"1100",amount,reference,contra,journalId}));
  await postTreasury(u,bank("1100","SDG","1000"));
  await entry("OPEN","100","BOOK");
  const when=new Date(Date.now());
  await prisma.contactRequest.create({data:{organizationId,name:"TEST",phone:"0900000001",message:"TEST",paymentStatus:"CONFIRMED",createdAt:when,
    paymentReceipt:{create:{organizationId,amount:700,currency:"SDG",customerName:"TEST",serviceName:"Umrah",receiptNo:randomUUID(),paidAt:when}},
    refunds:{create:{organizationId,amount:20,currency:"SDG",reason:"TEST",createdAt:when}}}});
  const sale=(await journalView(u)).transactions[0];
  await link("IN","700","TX01","1400",sale.receipts[0].id);
  await entry("COST","400","BOOK",{transactionKey:sale.key,...party,category:"FINAL"});
  await entry("REFUND_OUT","20","CASH",{transactionKey:sale.key,component:sale.openRefunds[0].id});
  await entry("EXPENSE","30","CASH",{category:"TEST"});
  await entry("CLOSE","50","BOOK",{component:"50.00"});
  today="2025-04-15";
  const pay=await entry("PAY","300","BANK",party);
  await link("OUT","300","TX02","2100",pay.id);
  today="2025-04-30";
  await entry("SALARY","120","BOOK",{component:u.id,category:"2025-04"});
  const wages=await entry("WAGES","120","BANK",{component:u.id});
  await link("OUT","120","TX03","2200",wages.id);
  const file={kind:"IMPORT",bank:"1100",start:"2025-04-01",end:today,opening:"1000",closing:"1280",
    csv:"date,reference,amount\n2025-04-01,TX01,700\n2025-04-15,TX02,-300\n2025-04-30,TX03,-120"};
  const preview=await operate(u,file);
  assert.equal(preview.summary.balanced,true);
  await operate(u,{...file,revision:preview.revision});
  today="2025-05-01";
  const period="2025-04";
  const {report}=await centerView(u,period);
  assert.equal(report.totals[0].net,"130.00");
  await control(u,{kind:"CLOSE",period,revision:report.revision,memo:"TEST month"});
  assert.equal((await centerView(u,period)).changed,false);
  const ledger=(await generalLedger(u)).statements[0];
  assert.ok(ledger.balanced);
  assert.equal(ledger.assets,"1330.00");
  assert.equal(ledger.liabilities,"100.00");
});
