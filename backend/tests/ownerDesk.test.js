// The simplified desk (owner order 2027-01-02, sections 4 and 5): one inbox of
// every open request with its payment, what is missing, the last thing done
// and the next step; the owner takes a request from start to finish alone,
// nobody assigned; and an employee's file, services and password. Synthetic.
import "./env.js";
import "./helpers/journeyLimits.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { request, app, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { acceptAllDocuments, activityActions, createTestVisa, deliverable, submitRequest, testPhone, trackingClient, uploadReceipt } from "./helpers/workflow.js";

let owner;
before(async () => { owner = staffClient(await createStaffUser({ role: "SUPER_ADMIN" })); });
const row = async (client, id) => {
  const res = await client.get(`/api/operations-overview?search=${id}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.rows.find((r) => r.id === id);
};

describe("one person runs a request from start to finish", () => {
  test("the inbox names each next step, and nobody is ever assigned", async () => {
    const phone = testPhone();
    const { visaType, requirement } = await createTestVisa(owner);
    const submitted = await submitRequest({ phone, visaType, requirement, travelers: 1, withDocsFor: [0] });
    const id = submitted.id ?? submitted;
    const tracking = trackingClient(phone);

    let at = await row(owner, id);
    assert.deepEqual([at.next.owner, at.next.label], ["STAFF", "راجع المستندات المرفوعة"]);
    assert.match(at.next.href, new RegExp(`requestId=${id}&tab=documents$`));
    assert.ok(at.lastAction?.action && at.lastAction.at, JSON.stringify(at));
    assert.ok(at.buckets.includes("needsAction"));

    await acceptAllDocuments(owner, id);
    at = await row(owner, id);
    assert.deepEqual([at.next.label, at.missing], ["حدّد السعر", []]);

    assert.equal((await owner.post(`/api/contact-requests/${id}/invoice`).send({ amount: 100, currency: "USD", description: "TEST" })).status, 200);
    at = await row(owner, id);
    assert.equal(at.next.owner, "CUSTOMER", "the customer accepts the price, not staff");
    assert.ok(!at.buckets.includes("needsAction"));
    const version = (await tracking.request(id)).invoice.version;
    assert.equal((await tracking.post(`/api/tracking/requests/${id}/invoice/approve`).send({ invoiceVersion: version })).status, 200);
    assert.equal((await row(owner, id)).payment.label, "بانتظار التحويل");

    await uploadReceipt(tracking, id);
    at = await row(owner, id);
    assert.deepEqual([at.next.label, at.payment.status], ["راجع إشعار التحويل وأكّد الدفع", "UNDER_REVIEW"], "no second price step after acceptance and payment");
    assert.ok(at.buckets.includes("paymentReview"));
    assert.equal(at.lastAction.action, "CONTACT_REQUEST_PAYMENT_RECEIPT_UPLOADED", "what the customer did, not the task the server opened for it");
    // The safeguards hold for the owner too: another amount is not confirmed.
    assert.equal((await owner.post(`/api/contact-requests/${id}/confirm-payment`).send({ received: { amount: "90", currency: "USD" } })).body.code, "PAYMENT_AMOUNT_MISMATCH");
    const open = (await owner.get("/api/finance/reconciliations")).body.data.find((r) => r.contactRequestId === id);
    assert.equal((await owner.post(`/api/contact-requests/${id}/reconciliations/${open.id}/resolve`).send({ resolution: "VERIFIED_FULL", note: "TEST وصل باقي المبلغ" })).status, 200);
    assert.equal((await owner.post(`/api/contact-requests/${id}/confirm-payment`).send({ received: { amount: "100", currency: "USD" } })).status, 200);
    assert.equal((await row(owner, id)).next.label, "ابدأ التنفيذ");
    assert.equal((await owner.post(`/api/contact-requests/${id}/start-execution`).send({})).status, 200);
    assert.equal((await row(owner, id)).next.label, "أكمل التنفيذ وارفع الملف النهائي");
    const file = await deliverable(owner, id, { publish: true });
    assert.equal(file.status, 201, JSON.stringify(file.body));
    const done = await prisma.contactRequest.findUnique({ where: { id } });
    assert.deepEqual([done.status, done.outcome, done.assignedUserId], ["CLOSED", "COMPLETED", null]);
    assert.equal(await row(owner, id), undefined, "finished work leaves the inbox");
    const actions = await activityActions(id);
    for (const action of ["PAYMENT_RECONCILIATION_OPENED", "CONTACT_REQUEST_PAYMENT_CONFIRMED", "CONTACT_REQUEST_EXECUTION_STARTED"]) assert.ok(actions.includes(action), `${action} is audited`);
  });
});

test("catalog orders stand in the same inbox, of their own organization only", async () => {
  const organization = await createOrganization("inbox");
  const admin = staffClient(await createStaffUser({ role: "ADMIN", organizationId: organization.id }));
  const customer = await prisma.customer.create({ data: { customerNo: `TEST-${uniqueSuffix()}`, fullName: "TEST عميل الطلب", phone: testPhone(), organizationId: organization.id } });
  const order = await prisma.order.create({ data: { orderNumber: `TEST-${uniqueSuffix()}`, customerId: customer.id, organizationId: organization.id, totalAmount: 50, currency: "USD", payments: { create: { amount: 50, currency: "USD", paymentMethod: "BANK_TRANSFER", reviewStatus: "PENDING" } } } });
  const data = (await admin.get("/api/operations-overview?bucket=paymentReview")).body.data;
  assert.deepEqual(data.rows.map((r) => [r.id, r.source, r.next.label, r.next.href]), [[order.id, "order", "راجع الدفعة", "/admin/payment-review"]]);
  assert.equal(data.totals.open, 1);
  assert.equal((await admin.get(`/api/operations-overview?search=${order.orderNumber}`)).body.data.total, 1);
  assert.equal((await owner.get(`/api/operations-overview?search=${order.orderNumber}`)).body.data.total, 0);
});

describe("an employee's file", () => {
  let organization;
  let superAdmin;
  let admin;
  let employee;
  before(async () => {
    organization = await createOrganization("team");
    superAdmin = staffClient(await createStaffUser({ role: "SUPER_ADMIN", organizationId: organization.id }));
    admin = staffClient(await createStaffUser({ role: "ADMIN", organizationId: organization.id }));
    employee = await createStaffUser({ role: "EMPLOYEE", organizationId: organization.id });
  });
  const services = (client, keys) => client.put(`/api/staff-departments/staff/${employee.id}/services`).send({ keys });

  test("services are set in one save; a service their role cannot work is refused", async () => {
    assert.equal((await services(admin, ["UMRAH", "FLIGHT"])).status, 200);
    assert.equal((await services(admin, ["FLIGHT"])).status, 200);
    const file = (await admin.get(`/api/users/${employee.id}/file`)).body.data;
    assert.deepEqual(file.services.map((s) => s.key), ["FLIGHT"]);
    const refused = await services(admin, ["FLIGHT", "FINANCE"]);
    assert.equal(refused.body.code, "INVALID_MEMBER");
    assert.equal((await admin.patch(`/api/users/${employee.id}/finance-access`).send({ financeAccess: true })).status, 403, "payment approval is given by the highest manager only");
    assert.equal((await superAdmin.patch(`/api/users/${employee.id}/finance-access`).send({ financeAccess: true })).status, 200);
    assert.equal((await services(admin, ["FLIGHT", "FINANCE"])).status, 200);
  });

  test("current work and activity, without secrets; another organization sees nothing", async () => {
    const mine = await prisma.contactRequest.create({ data: { name: "TEST عمل الموظف", phone: testPhone(), message: "TEST", organizationId: organization.id, assignedUserId: employee.id } });
    await staffClient(employee).post(`/api/contact-requests/${mine.id}/notes`).send({ body: "TEST ملاحظة" });
    const res = await admin.get(`/api/users/${employee.id}/file`);
    const file = res.body.data;
    assert.deepEqual([file.counts.open, file.requests[0].id], [1, mine.id]);
    assert.ok(Array.isArray(file.activity));
    assert.doesNotMatch(JSON.stringify(res.body), /passwordHash|oldValue|newValue/);
    assert.equal((await owner.get(`/api/users/${employee.id}/file`)).status, 404);
    assert.equal((await staffClient(employee).get(`/api/users/${employee.id}/file`)).status, 403);
  });

  test("a new temporary password: the highest manager only, never their own, old sessions end, and it is audited without the password", async () => {
    const person = await createStaffUser({ role: "EMPLOYEE", organizationId: organization.id });
    const session = staffClient(person);
    assert.equal((await session.get("/api/auth/me")).status, 200);
    const password = `TEST-${uniqueSuffix()}-pass`;
    const reset = (client, id, body) => client.post(`/api/users/${id}/reset-password`).send(body);
    assert.equal((await reset(admin, person.id, { password })).status, 403);
    assert.equal((await reset(superAdmin, person.id, { password: "short" })).status, 400);
    assert.equal((await reset(owner, person.id, { password })).status, 404, "another organization");
    const self = await superAdmin.get("/api/auth/me");
    assert.equal((await reset(superAdmin, self.body.data.id, { password })).body.code, "SELF_PASSWORD_RESET");
    assert.equal((await reset(superAdmin, person.id, { password })).status, 200);
    assert.equal((await session.get("/api/auth/me")).status, 401, "the old session ended");
    const login = await request(app).post("/api/auth/login").set("X-Requested-With", "XMLHttpRequest").send({ email: person.email, password });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    const logs = await prisma.activityLog.findMany({ where: { entityId: person.id, action: "USER_PASSWORD_RESET" } });
    assert.equal(logs.length, 1);
    assert.doesNotMatch(JSON.stringify(logs), new RegExp(password));
  });
});
