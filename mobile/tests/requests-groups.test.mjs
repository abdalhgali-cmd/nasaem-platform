import test from "node:test";
import assert from "node:assert/strict";
import { NO_ACTION_NOW, groupRequests, requestTurn } from "../www/js/request-list-view.js";

test("whose turn it is comes from the server's list only", () => {
  const waiting = { status: "CONTACTED", progress: { label: "قيد مراجعة المستندات" }, nextActions: [{ code: "AWAIT_DOCUMENT_REVIEW", label: "x" }] };
  assert.equal(requestTurn(waiting).title, NO_ACTION_NOW);
  assert.equal(requestTurn(waiting).detail, "قيد مراجعة المستندات");
  const mine = { status: "CONTACTED", nextActions: [{ code: "UPLOAD_DOCUMENT", label: "ارفع الجواز", reason: "الصورة غير واضحة" }, { code: "APPROVE", label: "وافق على السعر" }] };
  assert.deepEqual([requestTurn(mine).kind, requestTurn(mine).title, requestTurn(mine).reason, requestTurn(mine).more], ["action", "ارفع الجواز", "الصورة غير واضحة", 1]);
});
test("a partly delivered group is not called complete", () => {
  assert.equal(requestTurn({ status: "CONTACTED", deliverables: [{}], progress: { stage: "IN_EXECUTION" } }).title, "وصل جزء من ملفاتك");
  assert.equal(requestTurn({ status: "CONTACTED", progress: { stage: "DELIVERED" } }).title, "ملفاتك جاهزة للتحميل");
});
test("requests are grouped: yours, in progress, done", () => {
  const groups = groupRequests([{ id: 1, status: "CLOSED" }, { id: 2, status: "NEW", nextActions: [{ code: "PAY", label: "ادفع" }] }, { id: 3, status: "NEW" }]);
  assert.deepEqual([groups.action, groups.progress, groups.done].map((rows) => rows.map((row) => row.id)), [[2], [3], [1]]);
});
