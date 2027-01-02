import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { unlink } from "node:fs/promises";
import prisma from "../src/config/database.js";
import { resolveUploadPath } from "../src/config/uploadRoot.js";
import { uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { submitExternal } from "../src/modules/finance/external-intake.js";

const path = "/api/finance/external";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=","base64");
const proof = key => Buffer.concat([png,Buffer.from(key)]);
const input = {payer:"Test Payer",day:"2025-05-01",currency:"SDG",amount:"١٠٠٫٣٠",reference:"AB-٠١٢٣",destination:"AGENCY",receiver:"Bank A"};
function send(client,body,key) {
  return client.post(path).field(body).attach("image",proof(key),"proof.png");
}
async function cleanup(organizationId) {
  const rows=await prisma.financeControl.findMany({where:{organizationId,kind:{in:["EXTERNAL_INTAKE","CUSTODY_DEPOSIT"]}}});
  for(const row of rows) await unlink(resolveUploadPath("finance-evidence",row.scope)).catch(()=>{});
}
async function receipt(organizationId,amount) {
  const item=await prisma.contactRequest.create({data:{name:"TEST",service:"TEST",message:"TEST",phone:"249000000000",organizationId,paymentStatus:"CONFIRMED"}});
  return prisma.paymentReceipt.create({data:{
    organizationId,contactRequestId:item.id,customerName:"TEST",serviceName:"TEST",paidAt:new Date(),
    amount:1,currency:"SAR",settlementAmount:amount,settlementCurrency:"SDG",receiptNo:"EXT-"+uniqueSuffix()
  }});
}

test("external finance: tenant, actor, proof, concurrent claims and multi-order reconciliation",async t=>{
  const organizationId=(await createOrganization()).id;
  const other=(await createOrganization()).id;
  t.after(async()=>{await cleanup(organizationId);await cleanup(other);});
  const make=async(role,id=organizationId)=>createStaffUser({organizationId:id,role});
  const maker=staffClient(await make("ADMIN"));
  const holder=await make("ACCOUNTANT");
  const reviewer=staffClient(await make("ACCOUNTANT"));
  const outsider=staffClient(await make("ADMIN",other));
  const staff=staffClient(await make("EMPLOYEE"));
  const content=staffClient(await make("CONTENT_MANAGER"));
  await content.post(path).send(input).expect(403);
  // An employee reads only personal custodies they hold: none here.
  assert.deepEqual((await staff.get(path).expect(200)).body.data,[]);
  await maker.post(path).field(input).attach("image",Buffer.from("fake"),"proof.png").expect(400);
  await send(maker,{...input,destination:"PERSONAL",receiver:"not-present"},"unknown").expect(400);
  const body={...input,destination:"PERSONAL",receiver:holder.employeeNo};
  const responses=await Promise.all([send(maker,body,"a"),send(maker,{...body,reference:"ab0123"},"b")]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);
  const index=responses.findIndex(r=>r.status===201);
  const id=responses[index].body.data.id;
  const key=index===0?"a":"b";
  await send(staff,{...input,reference:"CD0123"},key).expect(409);
  await send(outsider,input,key).expect(201);
  const url=path+"/"+id;
  await outsider.get(url+"/proof").expect(404);
  await staff.get(url+"/proof").expect(403);
  const image=await reviewer.get(url+"/proof").expect(200);
  assert.match(image.headers["cache-control"],/no-store/);
  assert.equal(image.body.data.image,proof(key).toString("base64"));
  const reject={action:"REJECT",reason:"incorrect reference"};
  await maker.post(url+"/review").send(reject).expect(403);
  await staffClient(holder).post(url+"/review").send(reject).expect(403);
  await outsider.post(url+"/review").send(reject).expect(404);
  const queue=(await reviewer.get(path).expect(200)).body.data;
  assert.equal(queue.length,1);
  assert.equal(queue[0].reference,"AB0123");
  assert.equal(queue[0].holder,holder.fullName);
  assert.ok(!("fingerprint" in queue[0]) && !("scope" in queue[0]));
  const a=await receipt(organizationId,40.2);
  const b=await receipt(organizationId,60.1);
  const foreign=await receipt(other,60.1);
  const review=url+"/review";
  const preview={action:"PREVIEW",numbers:[a.receiptNo,b.receiptNo]};
  await reviewer.post(review).send({...preview,numbers:[a.receiptNo,foreign.receiptNo]}).expect(409);
  await reviewer.post(review).send({...preview,numbers:[a.receiptNo]}).expect(409);
  const snapshot=(await reviewer.post(review).send(preview).expect(200)).body.data;
  const match={...preview,action:"MATCH",reason:"test bank match",revision:snapshot.revision,verified:true};
  await reviewer.post(review).send({...match,revision:"stale"}).expect(409);
  const next=await send(staff,{...input,destination:"CASH",reference:"CASH002"},"next").expect(201);
  const second=path+"/"+next.body.data.id+"/review";
  const revision=(await reviewer.post(second).send(preview).expect(200)).body.data.revision;
  const races=await Promise.all([reviewer.post(review).send(match),reviewer.post(second).send({...match,revision})]);
  assert.deepEqual(races.map(r=>r.status).sort(),[200,409]);
  const loser=races[0].status===200?second:review;
  await reviewer.post(loser).send(reject).expect(200);
  await reviewer.post(loser).send(reject).expect(409);
  assert.equal(await prisma.financeControl.count({where:{organizationId,kind:"EXTERNAL_ALLOCATION"}}),2);
  assert.equal(await prisma.paymentReceipt.count({where:{organizationId}}),2);
  assert.equal(await prisma.payment.count({where:{order:{organizationId}}}),0);
  assert.equal(await prisma.activityLog.count({where:{organizationId,action:"EXTERNAL_MATCH"}}),1);
});

test("a WhatsApp evidence claim excludes manual copies and a second use of the message",async t=>{
  const user=await createStaffUser({role:"ADMIN"});
  const suffix=uniqueSuffix();
  const conversation=await prisma.waConversation.create({data:{waId:"TEST-"+suffix}});
  const row=await prisma.waMessage.create({data:{conversationId:conversation.id,direction:"INBOUND",author:"CUSTOMER",kind:"IMAGE",status:"DONE",mediaId:"TEST",meta:{sentAt:"TEST"}}});
  t.after(async()=>{
    const record=await prisma.financeControl.findFirst({where:{organizationId:user.organizationId,kind:"EXTERNAL_INTAKE",payload:{path:["messageId"],equals:row.id}}});
    if(record){
      await unlink(resolveUploadPath("finance-evidence",record.scope)).catch(()=>{});
      await prisma.financeControl.delete({where:{id:record.id}});
    }
    await prisma.waMessage.delete({where:{id:row.id}});
    await prisma.waConversation.delete({where:{id:conversation.id}});
  });
  const body={...input,reference:"EXT"+suffix};
  const res={locals:{inbox:{row,mime:"image/png",bytes:proof(suffix)}},status(code){assert.equal(code,201);return this;},json(o){return o;}};
  await submitExternal({user,body},res);
  await send(staffClient(user),{...body,reference:"COPY"+suffix},suffix).expect(409);
  await send(staffClient(user),body,suffix+"2").expect(409);
  res.locals.inbox.bytes=proof(suffix+"3");
  await assert.rejects(submitExternal({user,body:{...body,reference:"OTHER"+suffix}},res),{statusCode:409});
  const current=await prisma.waMessage.findUnique({where:{id:row.id}});
  assert.ok(current.meta.linkedIntake);
});

test("personal custody: independent proof, rejected and partial remittances, competing approvals and exact closure",async t=>{
  const organizationId=(await createOrganization()).id;
  t.after(()=>cleanup(organizationId));
  const make=role=>createStaffUser({organizationId,role});
  const holder=await make("ACCOUNTANT");
  const owner=staffClient(holder);
  const maker=staffClient(await make("ADMIN"));
  const finance=staffClient(await make("ACCOUNTANT"));
  const staff=staffClient(await make("EMPLOYEE"));
  const outsider=staffClient(await createStaffUser({organizationId:(await createOrganization()).id,role:"ADMIN"}));
  const intake=await send(maker,{...input,destination:"PERSONAL",receiver:holder.employeeNo},"original").expect(201);
  const url=path+"/"+intake.body.data.id;
  const state=async()=> (await finance.get(path).expect(200)).body.data[0].custody;
  const submit=(ref,amount,changes={},client=owner,key=ref)=>client.post(url+"/deposit")
    .field({day:input.day,amount,currency:"SDG",reference:ref,destination:"AGENCY",receiver:"Bank A",...changes})
    .attach("image",proof(key),"bank.png");
  const decision=id=>path+"/"+id+"/deposit-review";
  const approve={action:"APPROVE",verified:true,reason:"TEST matched bank"};
  await submit("TEST100","10").expect(409);
  const numbers=[(await receipt(organizationId,100.3)).receiptNo];
  const {revision}=(await finance.post(url+"/review").send({action:"PREVIEW",numbers}).expect(200)).body.data;
  await finance.post(url+"/review").send({...approve,action:"MATCH",numbers,revision}).expect(200);
  await submit("TEST101","10",{},staff).expect(403);
  await submit("TEST102","10",{},outsider).expect(404);
  await submit("TEST103","10",{currency:"SAR"}).expect(409);
  await submit("TEST104","100.31").expect(409);
  await submit("TEST105","10",{day:"2025-04-30"}).expect(400);
  await submit("TEST106","10",{},owner,"original").expect(409);
  const one=(await submit("TEST107","10").expect(201)).body.data.id;
  await outsider.get(path+"/"+one+"/proof").expect(404);
  await finance.get(path+"/"+one+"/proof").expect(200);
  await owner.post(decision(one)).send(approve).expect(403);
  await maker.post(decision(one)).send(approve).expect(403);
  await finance.post(decision(one)).send({...approve,verified:false}).expect(400);
  await submit("TEST108","10").expect(409);
  await finance.post(decision(one)).send({action:"REJECT",reason:"TEST wrong bank"}).expect(200);
  assert.equal((await state()).remaining,"100.30");
  const results=await Promise.all([submit("TEST109","٤٠٫٢٠"),submit("TEST110","40.20")]);
  assert.deepEqual(results.map(x=>x.status).sort(),[201,409]);
  const id=results.find(x=>x.status===201).body.data.id;
  const race=await Promise.all([1,2].map(()=>finance.post(decision(id)).send(approve)));
  assert.deepEqual(race.map(x=>x.status).sort(),[200,409]);
  assert.equal((await state()).remaining,"60.10");
  await submit("TEST111","60.11").expect(409);
  const last=(await submit("TEST112","60.10",{destination:"CASH",receiver:"TEST box"}).expect(201)).body.data.id;
  await finance.post(decision(last)).send(approve).expect(200);
  const closed=await state();
  assert.equal(closed.remaining,"0.00");
  assert.equal(closed.pending,false);
  assert.equal(closed.deposits.length,3);
  await submit("TEST113","1").expect(409);
  await send(maker,{...input,reference:"TEST112"},"again").expect(409);
  assert.equal(await prisma.paymentReceipt.count({where:{organizationId}}),1);
  assert.equal(await prisma.financeControl.count({where:{organizationId,kind:"EXTERNAL_ALLOCATION"}}),1);
});

test("personal custody held by an employee: they record their own remittance, see only their custody, and never approve it",async t=>{
  const organizationId=(await createOrganization()).id;
  t.after(()=>cleanup(organizationId));
  const make=role=>createStaffUser({organizationId,role});
  const holder=await make("EMPLOYEE");
  const mine=staffClient(holder);
  const colleague=staffClient(await make("EMPLOYEE"));
  const maker=staffClient(await make("ADMIN"));
  const finance=staffClient(await make("ACCOUNTANT"));
  const intake=await send(maker,{...input,reference:"EMP0123",destination:"PERSONAL",receiver:holder.employeeNo},"emp-original").expect(201);
  const url=path+"/"+intake.body.data.id;
  const deposit=(client,ref,amount)=>client.post(url+"/deposit")
    .field({day:input.day,amount,currency:"SDG",reference:ref,destination:"AGENCY",receiver:"Bank A"}).attach("image",proof(ref),"bank.png");
  // Not visible and not depositable before finance matches the intake.
  assert.deepEqual((await mine.get(path).expect(200)).body.data,[]);
  await deposit(mine,"EMP200","10").expect(409);
  const numbers=[(await receipt(organizationId,100.3)).receiptNo];
  const {revision}=(await finance.post(url+"/review").send({action:"PREVIEW",numbers}).expect(200)).body.data;
  await finance.post(url+"/review").send({action:"MATCH",numbers,revision,verified:true,reason:"TEST matched bank"}).expect(200);
  const listed=(await mine.get(path).expect(200)).body.data;
  assert.equal(listed.length,1);
  assert.equal(listed[0].custody.remaining,"100.30");
  assert.equal(listed[0].canReview,false);
  assert.deepEqual((await colleague.get(path).expect(200)).body.data,[]);
  await deposit(colleague,"EMP201","10").expect(403);
  const id=(await deposit(mine,"EMP202","40.30").expect(201)).body.data.id;
  const decide=path+"/"+id+"/deposit-review";
  const approve={action:"APPROVE",verified:true,reason:"TEST matched bank"};
  await mine.post(decide).send(approve).expect(403);
  await mine.get(path+"/"+id+"/proof").expect(403);
  assert.equal((await mine.get(path).expect(200)).body.data[0].custody.deposits[0].canReview,false);
  await finance.post(decide).send(approve).expect(200);
  assert.equal((await mine.get(path).expect(200)).body.data[0].custody.remaining,"60.00");
});

test("external finance queue (SEC-08): server pages each view, tab totals cover every row", async t => {
  const organizationId=(await createOrganization()).id;
  t.after(async()=>{await cleanup(organizationId);});
  const maker=staffClient(await createStaffUser({organizationId,role:"ADMIN"}));
  const reviewer=staffClient(await createStaffUser({organizationId,role:"ACCOUNTANT"}));
  const tag=uniqueSuffix();
  const ids=[];
  for(let i=0;i<5;i++) ids.push((await send(maker,{...input,reference:`PG${tag}${i}`,payer:`Payer ${tag} ${i}`},`page-${tag}-${i}`).expect(201)).body.data.id);
  await reviewer.post(path+"/"+ids[0]+"/review").send({action:"REJECT",reason:"wrong reference"}).expect(200);

  const first=(await reviewer.get(path).query({view:"pending",pageSize:2,page:1}).expect(200)).body;
  assert.equal(first.data.length,2);
  assert.deepEqual(first.meta.totals,{pending:4,history:1,open:0});
  assert.equal(first.meta.total,4);
  assert.equal(first.meta.pages,2);
  const last=(await reviewer.get(path).query({view:"pending",pageSize:2,page:9}).expect(200)).body;
  assert.equal(last.meta.page,2);
  assert.equal(last.data.length,2);
  assert.equal(new Set([...first.data,...last.data].map(r=>r.id)).size,4);
  // Totals are the same on every page and every view, and a search narrows only the view.
  const history=(await reviewer.get(path).query({view:"history"}).expect(200)).body;
  assert.deepEqual(history.meta.totals,first.meta.totals);
  assert.deepEqual(history.data.map(r=>r.id),[ids[0]]);
  const found=(await reviewer.get(path).query({view:"pending",q:`PG${tag}3`}).expect(200)).body;
  assert.deepEqual(found.data.map(r=>r.id),[ids[3]]);
  assert.equal(found.meta.totals.pending,4);
  // Without a view the old full list stays for callers that need it (the employee's own custody page).
  assert.equal((await reviewer.get(path).expect(200)).body.data.length,5);
});
