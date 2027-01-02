// A photo sent where a passport or a residence permit is asked for must be one
// (owner order 2027-01-02, section 3): a selfie, a scene or an unreadable page
// is sent back before anything is stored, a doubtful page goes to a person.
// Synthetic specimens only; the real reader runs on them.
import "./env.js";
import "./helpers/journeyLimits.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import prisma from "../src/config/database.js";
import { checkDocumentType, documentSigns, expectedDocument, judgeDocument } from "../src/modules/document-recognition/document-type.js";
import { app, request, uniqueSuffix } from "./helpers/api.js";

const sample = (name) => fs.readFileSync(path.join(import.meta.dirname, "fixtures", "documents", name));
const photo = (name) => ({ buffer: sample(name), mimetype: "image/jpeg" });
const passport = { type: "DOCUMENT", attachmentType: "umrah_passport", name: "جواز سفر المعتمر" };
const permit = { type: "DOCUMENT", attachmentType: "guarantor_residence", name: "إقامة الضامن" };

test("which requirements ask for a passport or a residence permit", () => {
  assert.equal(expectedDocument(passport), "PASSPORT");
  assert.equal(expectedDocument({ attachmentType: "fv_inviter_passport" }), "PASSPORT");
  assert.equal(expectedDocument(permit), "RESIDENCE_PERMIT");
  assert.equal(expectedDocument({ attachmentType: "fv_inviter_iqama" }), "RESIDENCE_PERMIT");
  for (const other of [{ attachmentType: "personal_photo", name: "صورة شخصية" }, { name: "تذكرة الطيران" }, { name: "جواز أو إقامة" }, { type: "TEXT", name: "رقم الجواز" }, null]) assert.equal(expectedDocument(other), null);
});

test("the verdict from the words of a page", () => {
  assert.equal(judgeDocument("PASSPORT", { text: "P<SDNTESTER<<SAMPLE<<<<<<", solidWords: 0 }), "RECOGNIZED");
  assert.equal(judgeDocument("PASSPORT", { text: "هوية مقيم", solidWords: 9 }), "WRONG_DOCUMENT");
  assert.equal(judgeDocument("PASSPORT", { text: "invoice for services rendered", solidWords: 4 }), "UNCERTAIN");
  assert.equal(judgeDocument("PASSPORT", { text: "~ a _", solidWords: 0 }), "NOT_A_DOCUMENT");
  assert.equal(documentSigns("وزارة الداخلية الرقم 2123456789").RESIDENCE_PERMIT, true);
  assert.equal(documentSigns("وزارة الداخلية الرقم 1123456789").RESIDENCE_PERMIT, false, "a citizen's number is not a resident's");
});

describe("the real reader on synthetic specimens", () => {
  const cases = [
    [passport, "passport-specimen.jpg", "RECOGNIZED"], [passport, "passport-sideways.jpg", "RECOGNIZED"], [permit, "residence-permit-specimen.jpg", "RECOGNIZED"],
    [passport, "residence-permit-specimen.jpg", "WRONG_DOCUMENT"], [permit, "passport-specimen.jpg", "WRONG_DOCUMENT"],
    [passport, "drawn-selfie.jpg", "NOT_A_DOCUMENT"], [permit, "drawn-selfie.jpg", "NOT_A_DOCUMENT"], [passport, "passport-blurred.jpg", "NOT_A_DOCUMENT"],
    [passport, "receipt-ar-specimen.jpg", "UNCERTAIN"],
  ];
  for (const [requirement, file, verdict] of cases) {
    test(`${requirement.name}: ${file} is ${verdict}`, async () => {
      const result = await checkDocumentType(requirement, photo(file));
      assert.equal(result.check?.result ?? result.refusal?.reason, verdict, JSON.stringify(result));
      if (result.refusal) assert.match(result.refusal.message, /جواز|الإقامة/);
    });
  }
});

test("a PDF, a busy reader or a requirement of another kind never blocks the customer; a damaged picture does", async () => {
  const busy = async () => { throw new Error("busy"); };
  assert.deepEqual(await checkDocumentType(passport, { buffer: Buffer.from("%PDF"), mimetype: "application/pdf" }), { check: { expected: "PASSPORT", result: "NOT_CHECKED" } });
  assert.deepEqual(await checkDocumentType(passport, { ...photo("drawn-selfie.jpg"), buffer: Buffer.concat([sample("drawn-selfie.jpg"), Buffer.from("other")]) }, { read: busy }), { check: { expected: "PASSPORT", result: "NOT_CHECKED" } });
  assert.deepEqual(await checkDocumentType({ name: "تذكرة" }, photo("drawn-selfie.jpg")), {});
  assert.equal((await checkDocumentType(passport, { buffer: Buffer.from("not an image"), mimetype: "image/jpeg" })).refusal.reason, "IMAGE_UNREADABLE");
});

describe("uploading in a draft", () => {
  let service;
  let requirement;
  before(async () => {
    service = await prisma.service.create({ data: { code: `TEST-DOC-${uniqueSuffix()}`, name: "TEST وثائق", category: "qa-documents", basePrice: 0, active: true } });
    requirement = await prisma.visaRequirement.create({ data: { serviceId: service.id, name: "جواز السفر", attachmentType: "passport_copy", maxFiles: 2 } });
  });
  after(() => prisma.featureFlag.updateMany({ where: { key: "DOCUMENT_TYPE_CHECK" }, data: { enabled: true } }));
  const draft = async () => {
    const res = await request(app).post("/api/intake-drafts").set("X-Requested-With", "XMLHttpRequest").send({ serviceId: service.id });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const upload = (token, file) => request(app).post(`/api/intake-drafts/${token}/documents`).set("X-Requested-With", "XMLHttpRequest")
    .field("label", "جواز").field("requirementId", requirement.id).attach("file", sample(file), { filename: file, contentType: "image/jpeg" });

  test("a selfie is refused and nothing is stored; the passport is accepted and marked", async () => {
    const { token } = await draft();
    const selfie = await upload(token, "drawn-selfie.jpg");
    assert.equal(selfie.status, 422, JSON.stringify(selfie.body));
    assert.equal(selfie.body.code, "DOCUMENT_NOT_ACCEPTED");
    assert.equal(await prisma.contactRequestDocument.count({ where: { requirementId: requirement.id } }), 0);
    const good = await upload(token, "passport-specimen.jpg");
    assert.equal(good.status, 201, JSON.stringify(good.body));
    const stored = await prisma.contactRequestDocument.findFirst({ where: { requirementId: requirement.id } });
    assert.deepEqual(stored.documentCheck, { expected: "PASSPORT", result: "RECOGNIZED" }, "the kind only, never what the page says");
  });

  test("asked as soon as the photo is chosen: refused or accepted, and nothing is stored either way", async () => {
    const ask = (id, file) => request(app).post(`/api/application-forms/document-check/${id}`).set("X-Requested-With", "XMLHttpRequest").attach("image", sample(file), { filename: file, contentType: "image/jpeg" });
    const before = await prisma.contactRequestDocument.count();
    const selfie = await ask(requirement.id, "drawn-selfie.jpg");
    assert.deepEqual([selfie.status, selfie.body.code], [422, "DOCUMENT_NOT_ACCEPTED"]);
    const good = await ask(requirement.id, "passport-specimen.jpg");
    assert.deepEqual([good.status, good.body.data], [200, { result: "RECOGNIZED" }]);
    assert.equal((await ask("unknown", "passport-specimen.jpg")).status, 404);
    assert.equal(await prisma.contactRequestDocument.count(), before);
  });

  test("switched off by the owner: every file goes to staff", async () => {
    await prisma.featureFlag.upsert({ where: { key: "DOCUMENT_TYPE_CHECK" }, create: { key: "DOCUMENT_TYPE_CHECK", enabled: false }, update: { enabled: false } });
    const { token } = await draft();
    assert.equal((await upload(token, "drawn-selfie.jpg")).status, 201);
  });
});
