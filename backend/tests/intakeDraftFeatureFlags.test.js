import "./env.js";
import "./helpers/journeyLimits.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { app, request, uniqueSuffix } from "./helpers/api.js";

test("disabling HOTEL_SEARCH refuses draft submission without losing its data or documents, then allows the same draft after re-enabling", async () => {
  const hotel = await prisma.service.findUnique({ where: { code: "SVC-HOTEL" } });
  const ferry = await prisma.service.findUnique({ where: { code: "SVC-FERRY" } });
  const original = await prisma.featureFlag.findUnique({ where: { key: "HOTEL_SEARCH" } });
  assert.ok(hotel?.active && ferry?.active && original, "the published test catalog and flag are seeded");
  const phone = `091${uniqueSuffix().slice(-7)}`;
  const input = {
    name: "TEST ضيف فندق", phone, travelerCount: 2,
    travelers: [{ fullName: "TEST المسافر الأول", isPrimary: true }, { fullName: "TEST المسافر الثاني" }],
    answers: { stay: "TEST تفاصيل إقامة محفوظة" }, notes: "TEST موعد الإقامة", step: 2,
  };

  try {
    await prisma.featureFlag.update({ where: { key: "HOTEL_SEARCH" }, data: { enabled: true } });
    const created = await request(app).post("/api/intake-drafts").send({ serviceId: hotel.id, serviceKind: "package" });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const token = created.body.data.token;
    const saved = await request(app).patch(`/api/intake-drafts/${token}`).send(input);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const uploaded = await request(app).post(`/api/intake-drafts/${token}/documents`)
      .field("label", "TEST مستند الإقامة").field("travelerIndex", "0")
      .attach("file", Buffer.from("%PDF-1.4\nTEST\n%%EOF"), { filename: "stay.pdf", contentType: "application/pdf" });
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
    const documentId = uploaded.body.data.id;
    const snapshot = await request(app).get(`/api/intake-drafts/${token}`);
    assert.equal(snapshot.status, 200);
    const before = await prisma.contactRequest.count({ where: { serviceId: hotel.id } });

    await prisma.featureFlag.update({ where: { key: "HOTEL_SEARCH" }, data: { enabled: false } });
    const blocked = await request(app).post(`/api/intake-drafts/${token}/submit`).send({});
    assert.equal(blocked.status, 403, JSON.stringify(blocked.body));
    assert.equal(blocked.body.code, "FEATURE_DISABLED");
    assert.equal(await prisma.contactRequest.count({ where: { serviceId: hotel.id } }), before);
    const resumed = await request(app).get(`/api/intake-drafts/${token}`);
    assert.equal(resumed.status, 200);
    assert.deepEqual(resumed.body.data, snapshot.body.data, "refusal keeps the same resumable data, traveler references and uploaded file");
    const retained = await prisma.contactRequestDocument.findUnique({ where: { id: documentId } });
    assert.equal(retained.draftId, created.body.data.id);
    assert.equal(retained.contactRequestId, null);
    const revisedNotes = "TEST يمكن تعديل المسودة أثناء التعطيل";
    const revised = await request(app).patch(`/api/intake-drafts/${token}`).send({ notes: revisedNotes });
    assert.equal(revised.status, 200);

    // The existing category-to-flag map is scoped to hotels, not every draft.
    const other = await request(app).post("/api/intake-drafts").send({ serviceId: ferry.id, serviceKind: "package" });
    assert.equal(other.status, 201, JSON.stringify(other.body));
    const otherToken = other.body.data.token;
    assert.equal((await request(app).patch(`/api/intake-drafts/${otherToken}`).send({ name: "TEST مسافر عبّارة", phone })).status, 200);
    const unrelated = await request(app).post(`/api/intake-drafts/${otherToken}/submit`).send({});
    assert.equal(unrelated.status, 201, JSON.stringify(unrelated.body));

    await prisma.featureFlag.update({ where: { key: "HOTEL_SEARCH" }, data: { enabled: true } });
    const accepted = await request(app).post(`/api/intake-drafts/${token}/submit`).send({});
    assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
    assert.equal(await prisma.contactRequest.count({ where: { serviceId: hotel.id } }), before + 1);
    const requestRow = await prisma.contactRequest.findUnique({ where: { id: accepted.body.data.id }, include: { travelers: true, documents: true } });
    assert.equal(requestRow.serviceId, hotel.id);
    assert.equal(requestRow.name, input.name);
    assert.deepEqual(requestRow.intakeData.answers, input.answers);
    assert.equal(requestRow.travelers.length, 2);
    assert.equal(requestRow.documents.length, 1);
    assert.equal(requestRow.documents[0].id, documentId);
    assert.equal(requestRow.documents[0].draftId, null);
    assert.ok(requestRow.travelers.some(traveler => traveler.id === requestRow.documents[0].travelerId && traveler.fullName === input.travelers[0].fullName));
    const submitted = await request(app).get(`/api/intake-drafts/${token}`);
    assert.equal(submitted.body.data.submittedContactRequestId, requestRow.id);
    assert.equal(submitted.body.data.notes, revisedNotes);
  } finally {
    await prisma.featureFlag.update({ where: { key: "HOTEL_SEARCH" }, data: { enabled: original.enabled } });
  }
});
