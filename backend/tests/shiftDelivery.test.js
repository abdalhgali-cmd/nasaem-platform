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
    staffDepartment: { findFirst: async () => null },
    activityLog: { create: async () => { logged++; } } };
  // A refusal is a message; success carries the in-app notice to send.
  const succeeded = outcome => typeof outcome !== "string" && outcome?.notify?.userId;
  const act = (id, action) => changeShift(tx, {id, role:"EMPLOYEE", organizationId:"org"}, "case", {action, id:"invite", toId:"b", dueAt:new Date(Date.now()+60000)});
  assert.equal(typeof await act("b","offer"), "string");
  assert.equal(succeeded(await act("a","offer")), "b");
  assert.equal(typeof await act("a","offer"), "string");
  assert.equal(typeof await act("c","accept"), "string");
  assert.equal(row.assignedUserId,"a");
  assert.equal(succeeded(await act("b","accept")), "a");
  assert.equal(row.assignedUserId,"b");
  assert.equal(typeof await act("b","accept"), "string");
  assert.equal(logged,1);
});
test("a replacement approval needs fresh delivery confirmation", () => {
  const file = {kind:"APPROVAL",publishedAt:new Date(),supersededAt:null,id:"one"};
  const event = {id:"e", action:"CONFIRMED",newValue:{revision:"one"}};
  assert.equal(deliveryState({deliverables:[file]},event).result,"CONFIRMED");
  assert.equal(deliveryState({deliverables:[{...file,id:"two"}]},event).result,"READY");
});