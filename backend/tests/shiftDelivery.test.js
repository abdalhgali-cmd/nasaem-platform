import test from "node:test";
import assert from "node:assert/strict";
import { changeShift } from "../src/modules/contact-requests/shift-handoff.js";
import { deliveryState } from "../src/modules/egypt-clearance/delivery-review.js";

test("handoff retains owner until the named active recipient accepts once", async () => {
  const row = { assignedUserId: "a", assignedUser: { fullName: "A" }, status: "NEW" };
  let pending, logged = 0;
  const tx = { $queryRaw: async () => [], user: { findFirst: async () => ({ fullName: "B" }) },
    contactRequest: { findFirst: async () => row, update: async ({data}) => Object.assign(row, data) },
    shiftHandoff: { findFirst: async () => pending?.outcome === "PENDING" ? pending : null,
      create: async ({data}) => { pending = { ...data, id: "invite", outcome: "PENDING" }; },
      update: async ({data}) => Object.assign(pending, data) },
    activityLog: { create: async () => { logged++; } } };
  const act = (id, action) => changeShift(tx, {id, role:"EMPLOYEE", organizationId:"org"}, "case", {action, id:"invite", toId:"b", dueAt:new Date(Date.now()+60000)});
  assert.ok(await act("b","offer"));
  assert.equal(await act("a","offer"), undefined);
  assert.ok(await act("a","offer"));
  assert.ok(await act("c","accept"));
  assert.equal(row.assignedUserId,"a");
  assert.equal(await act("b","accept"), undefined);
  assert.equal(row.assignedUserId,"b");
  assert.ok(await act("b","accept"));
  assert.equal(logged,1);
});
test("a replacement approval needs fresh delivery confirmation", () => {
  const file = {kind:"APPROVAL",publishedAt:new Date(),supersededAt:null,id:"one"};
  const event = {id:"e", action:"CONFIRMED",newValue:{revision:"one"}};
  assert.equal(deliveryState({deliverables:[file]},event).result,"CONFIRMED");
  assert.equal(deliveryState({deliverables:[{...file,id:"two"}]},event).result,"READY");
});