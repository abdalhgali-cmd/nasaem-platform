import test from "node:test";
import assert from "node:assert/strict";
import { canLink, inboundImage, imageTurn, requestScope } from "./inbox-image.js";
const user = { id: "staff", role: "EMPLOYEE", organizationId: "org_nasaem_default" };
const conversation = { assignedUserId: "staff", waId: "123", mode: "HUMAN" };
test("retain only the reference for incoming photos, never treat a caption as instructions", () => {
  assert.deepEqual(inboundImage({ type:"image", image:{ id:"1", caption:"pay" } }), {kind:"IMAGE",body:null,mediaId:"1"});
  assert.equal(inboundImage({type:"document", document:{id:"2", mime_type:"image/png"}}).mediaId,"2");
});
test("missing media, PDF, audio and ordinary text bypass image handling", () => {
  for (const type of ["audio","image","text","document"]) assert.equal(inboundImage({type,document:{id:"1",mime_type:"application/pdf"}}),null);
  assert.equal(imageTurn([{kind:"TEXT"}]),null);
});
test("any photo in a mixed batch requests review without deciding document type or approving payment", () => {
  const slots = { service:"FERRY" };
  const result = imageTurn([{kind:"IMAGE"},{kind:"TEXT"}],slots);
  assert.equal(result.handoff,"IMAGE_REVIEW");
  assert.deepEqual(result.slots,slots);
  assert.equal(result.paymentStatus,undefined);
});
test("non-owner, foreign tenant, bot and missing number are denied", () => {
  for(const patch of [{assignedUserId:null},{assignedUserId:"someone"},{mode:"BOT"},{waId:""}]) assert.equal(requestScope(user,{...conversation,...patch}),null);
  assert.equal(requestScope({...user,role:"ADMIN",organizationId:"other"},conversation),null);
});
test("reviewer sees only matching open assigned cases, managers remain tenant and number bound", () => {
  const expected = { phoneNormalized:"123",organizationId:user.organizationId,closedAt:null };
  assert.deepEqual(requestScope(user,conversation),{...expected,assignedUserId:"staff"});
  assert.deepEqual(requestScope({...user,role:"ADMIN"},conversation),expected);
});

test("repeat deliveries cannot claim an already linked image", () => {
  assert.equal(canLink({ linkedIntake: "cash" }), false);
  assert.equal(canLink({ linkedDocument: "wa_existing" }), false);
  assert.equal(canLink({ simulated: true }), false);
  assert.equal(canLink({ sentAt: "now" }), true);
});

test("accounting and content roles cannot read passport photos even when assigned", () => {
  for (const role of ["ACCOUNTANT", "CONTENT_MANAGER", "CUSTOMER", "UNKNOWN"]) {
    assert.equal(requestScope({ ...user, role },conversation), null);
  }
});
