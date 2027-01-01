import test from "node:test";
import assert from "node:assert/strict";
import { flagPendingFollowups } from "../src/modules/egypt-clearance/pending-followups.js";

const assignment = { entityId: "case", action: "CONTACT_REQUEST_ASSIGNED", createdAt: new Date(100), newValue: { assignedUserId: "staff" } };
const work = { entityId: "case", action: "CONTACT_REQUEST_STATUS_CHANGED", userId: "staff", createdAt: new Date(150) };
async function check(events, expected, overrides = {}, role = "ADMIN", query = true) {
  const row = { id: "case", daysUntil: 1, travelDate: "2027-01-02", assignedUser: { id: "staff" },
    pastDue: true, dueAt: new Date(200), approvalIssued: false, ...overrides };
  let called = false;
  const db = { activityLog: { findMany: async ({ where }) => {
    called = true;
    assert.equal(where.organizationId, "office");
    assert.deepEqual(where.entityId.in, ["case"]);
    return events;
  } } };
  await flagPendingFollowups(db, "office", [row], role);
  assert.equal(called, query);
  assert.equal(row.followupReview, expected ? true : undefined);
}

test("only a verified current assignment before the deadline can escalate", async () => {
  await check([assignment], true);
  await check([{ ...assignment, action: "CONTACT_REQUEST_AUTO_ASSIGNED" }], true, { daysUntil: 0 }, "SUPER_ADMIN");
  await check([], false);
  await check([{ ...assignment, createdAt: new Date(250) }], false);
  await check([{ ...assignment, newValue: { assignedUserId: "other" } }, assignment], false);
});
test("progress follows the current assignee and current assignment period", async () => {
  await check([work, assignment], false);
  await check([{ ...work, userId: "other" }, assignment], true);
  await check([assignment, { ...work, createdAt: new Date(50) }], true);
  await check([{ ...assignment, oldValue: assignment.newValue }, work, assignment], false);
});
test("staff and ineligible cases never query activity", async () => {
  await check([], false, {}, "EMPLOYEE", false);
  for (const patch of [{ assignedUser: null }, { approvalIssued: true }, { status: "CLOSED" }, { daysUntil: 2 }, { dueAt: null }, { pastDue: false }])
    await check([], false, patch, "ADMIN", false);
});
