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
  const rows=await prisma.financeControl.findMany({where:{organizationId,kind:"EXTERNAL_INTAKE"}});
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
  await staff.get(path).expect(403);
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
