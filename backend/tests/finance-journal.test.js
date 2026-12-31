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
