// Umrah guarantors (owner brief 2026-12-13): several guarantors per request,
// at most seven pilgrims each, the iqama number unique within the request,
// a residence permit per guarantor, edits only before the request is locked,
// concurrent edits serialized. All data synthetic.
import "./env.js";
import "./helpers/journeyLimits.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/config/database.js";
import { app, registerCustomer, request, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { PDF } from "./helpers/workflow.js";
import { MAX_PILGRIMS_PER_GUARANTOR, maskIqama, normalizeIqama, validateGuarantors } from "../src/modules/umrah/umrah-guarantors.js";

const PRICE = 100;
let admin;
let service;
let passport;
let residence;

// Unique per run: the seven-pilgrim limit counts a guarantor across all open
// requests, so a fixed number would accumulate over repeated local runs.
const RUN = String(Date.now()).slice(-6);
const IQAMA = (n) => `2${RUN}${String(n).padStart(3, "0")}`;
const arabicDigits = (value) => value.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
const inAYear = () => new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);

before(async () => {
  admin = staffClient(await createStaffUser({ role: "ADMIN" }));
  const created = await admin.post("/api/services").send({
    code: `TEST-GUAR-${uniqueSuffix()}`, name: `TEST ضامنون ${uniqueSuffix()}`, category: "UMRAH_PACKAGE", basePrice: PRICE, currency: "SAR",
    active: true, pricingMode: "FIXED", priceUnit: "PER_TRAVELER", features: ["KIND: VISA_ONLY"],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  service = created.body.data;
  const rows = await prisma.visaRequirement.findMany({ where: { serviceId: service.id, active: true } });
  passport = rows.find((r) => r.scope === "TRAVELER" && r.attachmentType === "umrah_passport") || rows.find((r) => r.scope === "TRAVELER");
  residence = rows.find((r) => r.attachmentType === "guarantor_residence");
  assert.ok(passport, "the package has its passport requirement");
  assert.ok(residence, "the package has its guarantor residence requirement");
  assert.equal(residence.scope, "GUARANTOR", "a new Umrah package asks for the residence permit per guarantor");
});

function names(count) {
  return Array.from({ length: count }, (_, i) => `TEST معتمر ${i + 1}`);
}

// One request: travelers (with optional guarantor index), a passport per
// traveler and a residence permit per guarantor.
function submission({ travelers, guarantors = null, guarantorPhone = "+966 50 000 1111", residenceFor = null, agent = request(app) }) {
  let req = agent.post("/api/contact-requests").set("X-Requested-With", "XMLHttpRequest")
    .field("name", "TEST ضامن").field("phone", `+2499${uniqueSuffix().slice(-8)}`).field("serviceId", service.id).field("service", service.name)
    .field("message", "TEST طلب عمرة بضامنين").field("travelerCount", String(travelers.length))
    .field("travelers", JSON.stringify(travelers))
    .field("acceptedTotal", String(PRICE * travelers.length)).field("acceptedCurrency", "SAR")
    .field("submissionKey", randomUUID());
  if (guarantorPhone) req = req.field("guarantorPhone", guarantorPhone);
  if (guarantors) req = req.field("guarantors", JSON.stringify(guarantors));
  const residences = residenceFor ?? (guarantors ? guarantors.map((_, i) => i) : [0]);
  const labels = [...travelers.map(() => passport.name), ...residences.map(() => residence.name)];
  const requirementIds = [...travelers.map(() => passport.id), ...residences.map(() => residence.id)];
  const travelerIndexes = [...travelers.map((_, i) => String(i)), ...residences.map(() => "")];
  const guarantorIndexes = [...travelers.map(() => ""), ...residences.map((g) => String(g))];
  req = req.field("documentLabels", JSON.stringify(labels)).field("documentRequirementIds", JSON.stringify(requirementIds))
    .field("documentTravelerIndexes", JSON.stringify(travelerIndexes)).field("documentGuarantorIndexes", JSON.stringify(guarantorIndexes));
  for (let i = 0; i < labels.length; i += 1) req = req.attach("documents", PDF(), { filename: `doc-${i}.pdf`, contentType: "application/pdf" });
  return req;
}

const loadRequest = (id) => prisma.contactRequest.findUnique({
  where: { id },
  include: { guarantors: { orderBy: { sortOrder: "asc" } }, travelers: { orderBy: { sortOrder: "asc" } }, documents: true },
});

describe("guarantor rules (unit)", () => {
  test("iqama numbers: normalized (Arabic digits, spaces), 10 digits starting with 2, masked to the last four", () => {
    assert.equal(normalizeIqama("٢١٢٣٤٥٦٧٨٩"), "2123456789");
    assert.equal(normalizeIqama("2 123-456 789"), "2123456789");
    assert.equal(normalizeIqama("1123456789"), null, "a citizen id (starts with 1) is not an iqama");
    assert.equal(normalizeIqama("212345678"), null);
    assert.equal(maskIqama("2123456789"), "••••••6789");
  });

  test("assignment: ≤ 7 per guarantor, every pilgrim must name a guarantor when there are several", () => {
    const one = [{ iqamaNumber: IQAMA(1) }];
    assert.ok(!validateGuarantors(one, Array(7).fill({})).error);
    assert.equal(validateGuarantors(one, Array(8).fill({})).error, "GUARANTOR_PILGRIM_LIMIT");
    const two = [{ iqamaNumber: IQAMA(1) }, { iqamaNumber: IQAMA(2) }];
    assert.equal(validateGuarantors(two, [{}]).error, "GUARANTOR_NOT_SELECTED");
    assert.equal(validateGuarantors(two, [{ guarantorIndex: 2 }]).error, "GUARANTOR_NOT_FOUND");
    assert.equal(validateGuarantors([{ iqamaNumber: IQAMA(1) }, { iqamaNumber: IQAMA(1) }], []).error, "IQAMA_NUMBER_DUPLICATE");
    assert.equal(validateGuarantors([{ iqamaNumber: IQAMA(1), iqamaExpiry: "2000-01-01" }], []).error, "IQAMA_EXPIRED");
    assert.equal(MAX_PILGRIMS_PER_GUARANTOR, 7);
  });
});

describe("submission", () => {
  test("one guarantor (older clients send only the phone): 7 pilgrims accepted, 8 refused with nothing created", async () => {
    const seven = await submission({ travelers: names(7).map((fullName) => ({ fullName })) });
    assert.equal(seven.status, 201, JSON.stringify(seven.body));
    const created = await loadRequest(seven.body.data.id);
    assert.equal(created.guarantors.length, 1);
    assert.equal(created.guarantors[0].phone, "+966 50 000 1111");
    assert.equal(created.guarantors[0].iqamaNumber, null, "an older client sends no iqama number; staff complete it");
    assert.ok(created.travelers.every((t) => t.guarantorId === created.guarantors[0].id));
    const residenceFile = created.documents.find((d) => d.requirementId === residence.id);
    assert.equal(residenceFile.guarantorId, created.guarantors[0].id);

    const before = await prisma.contactRequest.count();
    const eight = await submission({ travelers: names(8).map((fullName) => ({ fullName })) });
    assert.equal(eight.status, 400, JSON.stringify(eight.body));
    assert.equal(eight.body.code, "GUARANTOR_PILGRIM_LIMIT");
    assert.match(eight.body.message, /7/);
    assert.equal(await prisma.contactRequest.count(), before, "nothing created");
  });

  test("two guarantors with 7 pilgrims each: stored with their iqama, pilgrims and residence permits linked to the right one", async () => {
    const guarantors = [
      { fullName: "TEST ضامن أول", phone: "+966 50 000 2222", iqamaNumber: IQAMA(11), iqamaExpiry: inAYear() },
      { fullName: "TEST ضامن ثان", phone: "+966 50 000 3333", iqamaNumber: arabicDigits(IQAMA(12)), iqamaExpiry: inAYear() },
    ];
    const travelers = names(14).map((fullName, i) => ({ fullName, guarantorIndex: i < 7 ? 0 : 1 }));
    const res = await submission({ travelers, guarantors, guarantorPhone: null });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const created = await loadRequest(res.body.data.id);
    assert.deepEqual(created.guarantors.map((g) => g.iqamaNumber), [IQAMA(11), IQAMA(12)]);
    assert.equal(created.intakeData.umrahContacts.guarantorPhone, "+966 50 000 2222", "the first guarantor's phone stays the request's guarantor phone");
    const [first, second] = created.guarantors;
    assert.equal(created.travelers.filter((t) => t.guarantorId === first.id).length, 7);
    assert.equal(created.travelers.filter((t) => t.guarantorId === second.id).length, 7);
    const permits = created.documents.filter((d) => d.requirementId === residence.id);
    assert.deepEqual(permits.map((d) => d.guarantorId).sort(), [first.id, second.id].sort(), "one residence permit per guarantor");
  });

  test("refusals: duplicate iqama, invalid or expired iqama, a pilgrim without a guarantor, 8 on one of two", async () => {
    const two = (a, b) => [{ fullName: "أ", phone: "+966 50 000 4444", iqamaNumber: a, iqamaExpiry: inAYear() }, { fullName: "ب", phone: "+966500000044", iqamaNumber: b, iqamaExpiry: inAYear() }];
    const before = await prisma.contactRequest.count();
    const cases = [
      [{ travelers: [{ fullName: "م", guarantorIndex: 0 }], guarantors: two(IQAMA(21), IQAMA(21)) }, "IQAMA_NUMBER_DUPLICATE"],
      [{ travelers: [{ fullName: "م", guarantorIndex: 0 }], guarantors: two("12345", IQAMA(22)) }, "IQAMA_NUMBER_INVALID"],
      [{ travelers: [{ fullName: "م", guarantorIndex: 0 }], guarantors: [{ fullName: "أ", phone: "+966 50 000 4444", iqamaNumber: IQAMA(23), iqamaExpiry: "2020-01-01" }] }, "IQAMA_EXPIRED"],
      [{ travelers: [{ fullName: "م" }], guarantors: two(IQAMA(24), IQAMA(25)) }, "GUARANTOR_NOT_SELECTED"],
      [{ travelers: names(9).map((fullName, i) => ({ fullName, guarantorIndex: i < 8 ? 0 : 1 })), guarantors: two(IQAMA(26), IQAMA(27)) }, "GUARANTOR_PILGRIM_LIMIT"],
      [{ travelers: [{ fullName: "م", guarantorIndex: 0 }], guarantors: two(IQAMA(28), IQAMA(29)), residenceFor: [0, 0, 1] }, "MAX_FILES_REACHED"],
    ];
    for (const [input, code] of cases) {
      const res = await submission({ ...input, guarantorPhone: null });
      assert.equal(res.status, 400, `${code}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.code, code);
      assert.ok(res.body.message && !/Validation failed/.test(res.body.message), `${code} answers in Arabic`);
    }
    assert.equal(await prisma.contactRequest.count(), before, "no request created by any refusal");
  });
});

describe("editing guarantors and the assignment", () => {
  let customer;
  let requestId;
  before(async () => {
    customer = await registerCustomer();
    const guarantors = [
      { fullName: "TEST ضامن 1", phone: "+966 50 000 5555", iqamaNumber: IQAMA(31), iqamaExpiry: inAYear() },
      { fullName: "TEST ضامن 2", phone: "+966500000032", iqamaNumber: IQAMA(32), iqamaExpiry: inAYear() },
    ];
    const travelers = names(9).map((fullName, i) => ({ fullName, guarantorIndex: i < 5 ? 0 : 1 }));
    const res = await submission({ travelers, guarantors, guarantorPhone: null, agent: customer.agent });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    requestId = res.body.data.id;
  });

  const body = async (moves = {}) => {
    const current = await loadRequest(requestId);
    return {
      guarantors: current.guarantors.map((g) => ({ id: g.id, fullName: g.fullName, phone: g.phone || "", iqamaNumber: g.iqamaNumber, iqamaExpiry: g.iqamaExpiry?.toISOString().slice(0, 10) })),
      assignments: moves,
    };
  };

  test("staff move pilgrims between guarantors; an 8th is refused; the change is audited without the full iqama", async () => {
    const current = await loadRequest(requestId);
    const toFirst = current.travelers.filter((t) => t.guarantorId === current.guarantors[1].id).slice(0, 2);
    const ok = await admin.put(`/api/contact-requests/${requestId}/umrah/guarantors`).send(await body(Object.fromEntries(toFirst.map((t) => [t.id, 0]))));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.data.guarantors.map((g) => g.pilgrimCount), [7, 2]);

    const third = current.travelers.find((t) => t.guarantorId === current.guarantors[1].id && !toFirst.includes(t));
    const over = await admin.put(`/api/contact-requests/${requestId}/umrah/guarantors`).send(await body({ [third.id]: 0 }));
    assert.equal(over.status, 400, JSON.stringify(over.body));
    assert.equal(over.body.code, "GUARANTOR_PILGRIM_LIMIT");

    const audit = await prisma.activityLog.findFirst({ where: { entityId: requestId, action: "UMRAH_GUARANTORS_UPDATED" }, orderBy: { createdAt: "desc" } });
    assert.ok(audit, "audited");
    assert.ok(!JSON.stringify(audit).includes(IQAMA(31)), "the audit keeps only the masked iqama");
  });

  test("two concurrent moves onto a guarantor with 6 pilgrims: exactly one succeeds, the limit holds", async () => {
    let current = await loadRequest(requestId);
    // Back to 6 + 3.
    const firstGuarantor = current.guarantors[0].id;
    const back = current.travelers.find((t) => t.guarantorId === firstGuarantor);
    assert.equal((await admin.put(`/api/contact-requests/${requestId}/umrah/guarantors`).send(await body({ [back.id]: 1 }))).status, 200);
    current = await loadRequest(requestId);
    const candidates = current.travelers.filter((t) => t.guarantorId === current.guarantors[1].id).slice(0, 2);
    const payload = await body();
    const [a, b] = await Promise.all(candidates.map((t) => admin.put(`/api/contact-requests/${requestId}/umrah/guarantors`).send({ ...payload, assignments: { [t.id]: 0 } })));
    // Each alone would bring the first guarantor to 7; together to 8.
    assert.deepEqual([a.status, b.status].sort(), [200, 400], JSON.stringify([a.body, b.body]));
    const after = await loadRequest(requestId);
    assert.equal(after.travelers.filter((t) => t.guarantorId === firstGuarantor).length, 7);
  });

  test("the customer edits only their own request; another customer reads not found", async () => {
    const stranger = await registerCustomer();
    const denied = await stranger.agent.put(`/api/customer/requests/${requestId}/umrah/guarantors`).send(await body());
    assert.equal(denied.status, 404);
    const own = await customer.agent.put(`/api/customer/requests/${requestId}/umrah/guarantors`).send(await body());
    assert.equal(own.status, 200, JSON.stringify(own.body));
    const detail = await customer.agent.get(`/api/customer/requests/${requestId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.guarantors.length, 2);
    const permitRows = detail.body.data.checklist.filter((row) => row.requirementId === residence.id);
    assert.equal(permitRows.length, 2, "the checklist asks for one residence permit per guarantor");
    assert.ok(permitRows.every((row) => row.guarantorId));
  });

  test("staff of another organization cannot read or change the guarantors", async () => {
    const otherOrg = await createOrganization("guarantor-tenant");
    const outsider = staffClient(await createStaffUser({ role: "ADMIN", organizationId: otherOrg.id }));
    const res = await outsider.put(`/api/contact-requests/${requestId}/umrah/guarantors`).send(await body());
    assert.ok([403, 404].includes(res.status), `cross-organization write refused (${res.status})`);
  });

  test("removing a guarantor that has a residence permit is refused", async () => {
    const current = await loadRequest(requestId);
    const keep = current.guarantors[0];
    const res = await admin.put(`/api/contact-requests/${requestId}/umrah/guarantors`).send({
      guarantors: [{ id: keep.id, fullName: keep.fullName, phone: keep.phone || "", iqamaNumber: keep.iqamaNumber }],
      assignments: Object.fromEntries(current.travelers.slice(0, 7).map((t) => [t.id, 0])),
    });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, "GUARANTOR_HAS_DOCUMENTS");
  });

  test("locked after payment is confirmed or execution started", async () => {
    await prisma.contactRequest.update({ where: { id: requestId }, data: { paymentStatus: "CONFIRMED" } });
    try {
      const staff = await admin.put(`/api/contact-requests/${requestId}/umrah/guarantors`).send(await body());
      assert.equal(staff.status, 409);
      assert.equal(staff.body.code, "UMRAH_GUARANTORS_LOCKED");
      const own = await customer.agent.put(`/api/customer/requests/${requestId}/umrah/guarantors`).send(await body());
      assert.equal(own.status, 409);
    } finally {
      await prisma.contactRequest.update({ where: { id: requestId }, data: { paymentStatus: "AWAITING_TRANSFER" } });
    }
  });

  test("reading a residence permit automatically is not enabled: a clear answer, manual entry stays the way", async () => {
    const current = await loadRequest(requestId);
    const res = await admin.post(`/api/contact-requests/${requestId}/umrah/guarantors/${current.guarantors[0].id}/extract`).send({});
    assert.equal(res.status, 501);
    assert.equal(res.body.code, "IQAMA_OCR_NOT_ENABLED");
  });

  test("a per-guarantor upload names a guarantor of this request", async () => {
    const other = await submission({ travelers: [{ fullName: "TEST آخر" }] });
    assert.equal(other.status, 201);
    const foreign = (await loadRequest(other.body.data.id)).guarantors[0];
    const res = await customer.agent.post(`/api/customer/requests/${requestId}/documents`).set("X-Requested-With", "XMLHttpRequest")
      .field("label", residence.name).field("requirementId", residence.id).field("guarantorId", foreign.id)
      .attach("file", PDF(), { filename: "permit.pdf", contentType: "application/pdf" });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.code, "GUARANTOR_NOT_FOUND");
  });
});

describe("draft submission", () => {
  test("guarantors and per-guarantor residence permits survive the draft path; 8 on one guarantor is refused", async () => {
    const created = await request(app).post("/api/intake-drafts").send({ serviceKind: "package", serviceId: service.id });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const token = created.body.data.token;
    const travelers = names(3).map((fullName, i) => ({ fullName, guarantorIndex: i === 2 ? 1 : 0 }));
    const saved = await request(app).patch(`/api/intake-drafts/${token}`).send({ name: "TEST مسودة", phone: `0915${uniqueSuffix().slice(-6)}`, travelerCount: 3, travelers });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const upload = (fields) => {
      let req = request(app).post(`/api/intake-drafts/${token}/documents`).set("X-Requested-With", "XMLHttpRequest");
      for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
      return req.attach("file", PDF(), { filename: "f.pdf", contentType: "application/pdf" });
    };
    for (let i = 0; i < 3; i += 1) assert.equal((await upload({ label: passport.name, requirementId: passport.id, travelerIndex: String(i) })).status, 201);
    assert.equal((await upload({ label: residence.name, requirementId: residence.id, guarantorIndex: "0" })).status, 201);
    assert.equal((await upload({ label: residence.name, requirementId: residence.id, guarantorIndex: "1" })).status, 201);
    const extra = await upload({ label: residence.name, requirementId: residence.id, guarantorIndex: "1" });
    assert.equal(extra.status, 400, "one permit per guarantor");

    const guarantors = [
      { fullName: "TEST ضامن مسودة 1", phone: "+966 50 000 6666", iqamaNumber: IQAMA(41), iqamaExpiry: inAYear() },
      { fullName: "TEST ضامن مسودة 2", phone: "+966500000042", iqamaNumber: IQAMA(42), iqamaExpiry: inAYear() },
    ];
    const sent = await request(app).post(`/api/intake-drafts/${token}/submit`).send({ acceptedTotal: String(PRICE * 3), acceptedCurrency: "SAR", submissionKey: randomUUID(), guarantors });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const stored = await loadRequest(sent.body.data.id);
    assert.deepEqual(stored.guarantors.map((g) => g.iqamaNumber), [IQAMA(41), IQAMA(42)]);
    assert.deepEqual(stored.travelers.map((t) => stored.guarantors.findIndex((g) => g.id === t.guarantorId)), [0, 0, 1]);
    const permits = stored.documents.filter((d) => d.requirementId === residence.id);
    assert.deepEqual(permits.map((d) => stored.guarantors.findIndex((g) => g.id === d.guarantorId)).sort(), [0, 1]);

    const second = await request(app).post("/api/intake-drafts").send({ serviceKind: "package", serviceId: service.id });
    const token2 = second.body.data.token;
    assert.equal((await request(app).patch(`/api/intake-drafts/${token2}`).send({ name: "TEST مسودة", phone: `0915${uniqueSuffix().slice(-6)}`, travelerCount: 8, travelers: names(8).map((fullName) => ({ fullName })) })).status, 200);
    const refused = await request(app).post(`/api/intake-drafts/${token2}/submit`).send({ acceptedTotal: String(PRICE * 8), acceptedCurrency: "SAR", submissionKey: randomUUID(), guarantorPhone: "+966 50 000 7777" });
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    assert.equal(refused.body.code, "GUARANTOR_PILGRIM_LIMIT");
  });
});

describe("the seven-pilgrim limit across open requests (owner review 2026-12-14)", () => {
  const one = (iqamaNumber) => [{ fullName: "TEST ضامن مشترك", phone: "+966 50 000 7777", iqamaNumber, iqamaExpiry: inAYear() }];
  const pilgrims = (count) => names(count).map((fullName) => ({ fullName, guarantorIndex: 0 }));

  test("a guarantor already covering 4 pilgrims in another open request can take 3 more, not 4; a closed request frees its pilgrims", async () => {
    const iqama = IQAMA(201);
    const first = await submission({ travelers: pilgrims(4), guarantors: one(iqama), guarantorPhone: null });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const over = await submission({ travelers: pilgrims(4), guarantors: one(iqama), guarantorPhone: null });
    assert.equal(over.status, 409, JSON.stringify(over.body));
    assert.equal(over.body.code, "GUARANTOR_PILGRIM_LIMIT_ACROSS");
    assert.equal(over.body.details.otherRequests, 4);
    assert.equal(over.body.details.iqama, "••••••" + iqama.slice(-4), "only the last four digits");
    const three = await submission({ travelers: pilgrims(3), guarantors: one(iqama), guarantorPhone: null });
    assert.equal(three.status, 201, JSON.stringify(three.body));

    // Closing the first request frees its four pilgrims.
    const closed = await admin.patch(`/api/contact-requests/${first.body.data.id}/status`).send({ status: "CLOSED", outcome: "CANCELLED", outcomeNote: "TEST إلغاء" });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.equal((await submission({ travelers: pilgrims(4), guarantors: one(iqama), guarantorPhone: null })).status, 201);
  });

  test("two simultaneous requests for the same guarantor: exactly one passes, never more than seven", async () => {
    const iqama = IQAMA(202);
    const [a, b] = await Promise.all([
      submission({ travelers: pilgrims(4), guarantors: one(iqama), guarantorPhone: null }),
      submission({ travelers: pilgrims(4), guarantors: one(iqama), guarantorPhone: null }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [201, 409], `${a.status} ${b.status}`);
    const covered = await prisma.traveler.count({ where: { guarantor: { iqamaNumber: iqama }, contactRequest: { status: { not: "CLOSED" } } } });
    assert.equal(covered, 4);
  });

  test("a staff edit that moves a request onto a guarantor already full elsewhere is refused", async () => {
    const full = IQAMA(203);
    assert.equal((await submission({ travelers: pilgrims(6), guarantors: one(full), guarantorPhone: null })).status, 201);
    const other = await submission({ travelers: pilgrims(2), guarantors: one(IQAMA(204)), guarantorPhone: null });
    assert.equal(other.status, 201, JSON.stringify(other.body));
    const current = await loadRequest(other.body.data.id);
    const edit = await admin.put(`/api/contact-requests/${other.body.data.id}/umrah/guarantors`).send({
      guarantors: [{ id: current.guarantors[0].id, fullName: "TEST ضامن مشترك", phone: "+966 50 000 7777", iqamaNumber: full, iqamaExpiry: inAYear() }],
    });
    assert.equal(edit.status, 409, JSON.stringify(edit.body));
    assert.equal(edit.body.code, "GUARANTOR_PILGRIM_LIMIT_ACROSS");
    assert.equal((await loadRequest(other.body.data.id)).guarantors[0].iqamaNumber, IQAMA(204), "nothing changed");
  });

  test("another organization's requests are not counted", async () => {
    const iqama = IQAMA(205);
    const org = await createOrganization("guarantor-limit");
    const foreign = await prisma.contactRequest.create({
      data: { name: "TEST", phone: "+249900000000", message: "TEST", organizationId: org.id,
        travelers: { create: names(7).map((fullName, i) => ({ fullName, sortOrder: i })) } },
      include: { travelers: true },
    });
    const g = await prisma.umrahGuarantor.create({ data: { contactRequestId: foreign.id, organizationId: org.id, iqamaNumber: iqama, fullName: "TEST" } });
    await prisma.traveler.updateMany({ where: { contactRequestId: foreign.id }, data: { guarantorId: g.id } });
    assert.equal((await submission({ travelers: pilgrims(7), guarantors: one(iqama), guarantorPhone: null })).status, 201);
  });
});
