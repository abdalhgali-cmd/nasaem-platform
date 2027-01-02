// OPS-04: final-file receipt stages come from separate evidence. Publishing
// = SENT, the customer's download = DOWNLOADED, only the customer's own
// confirmation = CUSTOMER_CONFIRMED. Other customers and drafts get 404.
import "./env.js";
import "./helpers/journeyLimits.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { app, request, loginAsSuperAdmin, uniqueSuffix } from "./helpers/api.js";
import { deliverableStage } from "../src/modules/contact-request-deliverables/receipt.js";

async function trackingAgent(phone) {
  const agent = request.agent(app);
  const code = await request(app).post("/api/tracking/request-code").send({ phone });
  const verified = await agent.post("/api/tracking/verify-code").send({ phone, code: code.body.debugCode });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  return agent;
}

describe("customer receipt of final files", () => {
  let admin, id, owner, stranger, fileId;
  before(async () => {
    admin = await loginAsSuperAdmin();
    const phone = `0932${uniqueSuffix()}`.slice(0, 10);
    const res = await request(app).post("/api/contact-requests").send({ name: "Receipt Test", phone, message: "طلب لاختبار تأكيد الاستلام" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    id = res.body.data.id;
    owner = await trackingAgent(phone);
    stranger = await trackingAgent(`0933${uniqueSuffix()}`.slice(0, 10));
    const up = await admin.post(`/api/contact-requests/${id}/deliverables`).field("label", "الملف النهائي")
      .attach("file", Buffer.from("%PDF-1.4 fake"), { filename: "final.pdf", contentType: "application/pdf" });
    assert.equal(up.status, 201, JSON.stringify(up.body));
    fileId = up.body.data.id;
  });

  test("a draft cannot be confirmed and stays GENERATED", async () => {
    const res = await owner.post(`/api/tracking/requests/${id}/deliverables/${fileId}/confirm-receipt`);
    assert.equal(res.status, 404);
    assert.equal(deliverableStage(await prisma.contactRequestDeliverable.findUnique({ where: { id: fileId } })), "GENERATED");
  });

  test("published = SENT; download = DOWNLOADED; customer confirmation = CUSTOMER_CONFIRMED, once", async () => {
    await prisma.contactRequestDeliverable.update({ where: { id: fileId }, data: { publishedAt: new Date() } });
    assert.equal(deliverableStage(await prisma.contactRequestDeliverable.findUnique({ where: { id: fileId } })), "SENT");

    assert.equal((await stranger.get(`/api/tracking/requests/${id}/deliverables/${fileId}/file`)).status, 404);
    assert.equal((await stranger.post(`/api/tracking/requests/${id}/deliverables/${fileId}/confirm-receipt`)).status, 404, "another customer cannot confirm");
    let row = await prisma.contactRequestDeliverable.findUnique({ where: { id: fileId } });
    assert.equal(row.firstDownloadedAt, null, "a refused download records nothing");

    assert.equal((await owner.get(`/api/tracking/requests/${id}/deliverables/${fileId}/file`)).status, 200);
    row = await prisma.contactRequestDeliverable.findUnique({ where: { id: fileId } });
    assert.ok(row.firstDownloadedAt);
    assert.equal(deliverableStage(row), "DOWNLOADED");
    assert.equal(row.customerConfirmedAt, null, "a download is not a confirmation");

    const first = await owner.post(`/api/tracking/requests/${id}/deliverables/${fileId}/confirm-receipt`);
    assert.equal(first.status, 200);
    assert.equal(first.body.data.stage, "CUSTOMER_CONFIRMED");
    const second = await owner.post(`/api/tracking/requests/${id}/deliverables/${fileId}/confirm-receipt`);
    assert.equal(second.status, 200);
    assert.equal(second.body.data.customerConfirmedAt, first.body.data.customerConfirmedAt, "idempotent");
    row = await prisma.contactRequestDeliverable.findUnique({ where: { id: fileId } });
    assert.equal(row.customerConfirmedVia, "TRACKING");
    assert.equal(await prisma.activityLog.count({ where: { entityId: id, action: "DELIVERABLE_RECEIPT_CONFIRMED" } }), 1);
  });

  test("a superseded file cannot be confirmed", async () => {
    const up = await admin.post(`/api/contact-requests/${id}/deliverables`).field("label", "ملف قديم")
      .attach("file", Buffer.from("%PDF-1.4 old"), { filename: "old.pdf", contentType: "application/pdf" });
    await prisma.contactRequestDeliverable.update({ where: { id: up.body.data.id }, data: { publishedAt: new Date(), supersededAt: new Date() } });
    assert.equal((await owner.post(`/api/tracking/requests/${id}/deliverables/${up.body.data.id}/confirm-receipt`)).status, 404);
  });
});
