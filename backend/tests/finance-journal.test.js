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
