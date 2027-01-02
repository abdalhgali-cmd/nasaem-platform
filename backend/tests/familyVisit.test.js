import "./helpers/journeyLimits.js";
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { app, request } from "./helpers/api.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { PDF, testPhone, trackingClient, claimFor } from "./helpers/workflow.js";
import { ageOn, evidenceFor, familyVisitSetting } from "../src/modules/family-visit/family-visit-rules.js";
import { processAppointmentReminders } from "../src/modules/family-visit/biometric-appointments.js";
import { nextWorkingDay } from "../src/modules/working-calendar/working-calendar.js";

// Saudi family visit (owner brief 2026-12-22, section 13). Prices are fixtures.
const rules = familyVisitSetting.defaults;
const keys = (facts, day) => evidenceFor(rules, facts, day).evidence.map((e) => e.key);
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const workday = (n) => nextWorkingDay(day(n));
const PNG = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
let admin; let employee; let accountant; let visa; let docs;

async function apply({ travelers, accepted = null, details, skip = [] }) {
  const phone = testPhone();
  const files = docs.flatMap((r) => (r.scope === "TRAVELER" ? travelers.map((_, i) => ({ r, i })) : [{ r, i: "" }])).filter(({ r }) => !skip.includes(r.attachmentType));
  let req = request(app).post("/api/contact-requests").field("name", "TEST-FV عميل").field("phone", phone).field("message", "TEST-FV طلب").field("visaTypeId", visa.id)
    .field("travelers", JSON.stringify(travelers.map(({ fullName, birthDate, passportNo }) => ({ fullName, birthDate, passportNo })))).field("travelerCount", String(travelers.length))
    .field("documentLabels", JSON.stringify(files.map(({ r }) => r.name))).field("documentRequirementIds", JSON.stringify(files.map(({ r }) => r.id))).field("documentTravelerIndexes", JSON.stringify(files.map(({ i }) => String(i))));
  if (details !== null) req = req.field("applicationDetails", JSON.stringify(details || { case: { inviterName: "TEST صاحب الدعوة", center: "port-sudan" }, travelers: travelers.map((t) => t.values) }));
  if (accepted) req = req.field("acceptedTotal", String(accepted)).field("acceptedCurrency", "SAR");
  for (const { r, i } of files) req = req.attach("documents", PNG(), { filename: `${r.attachmentType}${i}.png`, contentType: "image/png" });
  const res = await req;
  if (res.status === 201) await claimFor(employee, res.body.data.id);
  return { res, id: res.body?.data?.id, tracking: trackingClient(phone) };
}
const mother = (over = {}) => ({ fullName: "TEST والدة", birthDate: "1980-01-01", passportNo: `M${Math.random()}`.slice(0, 9), values: { relation: "MOTHER", namesDiffer: "false" }, ...over });
async function pay(id) {
  await prisma.contactRequest.update({ where: { id }, data: { paymentStatus: "UNDER_REVIEW" } });
  await prisma.contactRequestDocument.create({ data: { contactRequestId: id, label: "إيصال", fileName: "r.pdf", storagePath: "x/r.pdf", mimeType: "application/pdf", sizeBytes: 10, classification: "FINANCIAL_DOCUMENT" } });
  const res = await accountant.post(`/api/contact-requests/${id}/confirm-payment`).send({});
  assert.equal(res.status, 200, JSON.stringify(res.body));
}
async function paidCase(travelers = [mother()]) {
  const made = await apply({ travelers, accepted: 400 * travelers.length });
  assert.equal(made.res.status, 201, JSON.stringify(made.res.body));
  await pay(made.id);
  const base = `/api/tracking/requests/${made.id}/family-visit`;
  return { ...made, act: (path, body = {}) => made.tracking.post(`${base}/${path}`).send(body), staff: (path, body) => employee.post(`/api/contact-requests/${made.id}/family-visit/${path}`).send(body), view: async () => (await made.tracking.request(made.id)).application.familyVisit };
}
const at = (date, hour = "09:00") => `${date}T${hour}:00+02:00`;

before(async () => {
  admin = staffClient(await createStaffUser({ role: "ADMIN" }));
  employee = staffClient(await createStaffUser({ role: "EMPLOYEE" }));
  accountant = staffClient(await createStaffUser({ role: "ACCOUNTANT" }));
  visa = await prisma.visaType.findUnique({ where: { code: "VISA-FAMILY-VISIT" } });
  docs = await prisma.visaRequirement.findMany({ where: { visaTypeId: visa.id, attachmentType: { startsWith: "fv_" } } });
  assert.equal(docs.length, 5);
  assert.equal((await admin.post("/api/service-prices").send({ code: "FAMILY_VISIT", amount: "400", currency: "SAR", minAge: 0, maxAge: 49 })).status, 201);
});
after(async () => {
  await prisma.servicePrice.deleteMany({ where: { code: { startsWith: "FAMILY_VISIT" } } });
  const own = await prisma.contactRequest.findMany({ where: { name: "TEST-FV عميل" }, select: { id: true } });
  await prisma.contactRequest.deleteMany({ where: { parentRequestId: { in: own.map((r) => r.id) } } });
  await prisma.contactRequest.deleteMany({ where: { id: { in: own.map((r) => r.id) } } });
  await prisma.setting.deleteMany({ where: { key: { startsWith: "family-visit" } } });
});

describe("relationship rules", () => {
  test("each relation asks for its own evidence", () => {
    const adult = { birthDate: "1990-01-01", namesDiffer: false };
    assert.deepEqual(keys({ ...adult, relation: "SON_DAUGHTER", inviterIsFather: true }), []);
    assert.deepEqual(keys({ ...adult, relation: "MOTHER" }), ["NATIONAL_NUMBER"]);
    assert.deepEqual(keys({ ...adult, relation: "WIFE" }), ["MARRIAGE_CERTIFICATE"]);
    assert.deepEqual(keys({ ...adult, relation: "MATERNAL" }), ["MATERNAL_CHAIN"]);
    assert.deepEqual(keys({ ...adult, relation: "WIFE_PATERNAL" }), ["MARRIAGE_CERTIFICATE"]);
    assert.deepEqual(keys({ ...adult, relation: "WIFE_MATERNAL" }), ["MARRIAGE_CERTIFICATE", "WIFE_NATIONAL_NUMBER"]);
    assert.deepEqual(rules.evidence.NATIONAL_NUMBER.attestations, ["السجل المدني", "وزارة الخارجية السودانية"]);
  });
  test("a name difference asks for a declaration and a person's review, never a refusal", () => {
    const result = evidenceFor(rules, { relation: "SON_DAUGHTER", inviterIsFather: true, namesDiffer: true, birthDate: "1990-01-01" });
    assert.deepEqual([result.evidence.map((e) => e.key), result.review], [["NAME_DECLARATION"], true]);
  });
  test("under 18: the father's consent unless the father invites; the birthday itself counts", () => {
    const child = { relation: "SON_DAUGHTER", namesDiffer: false, birthDate: "2010-06-15" };
    assert.deepEqual(keys({ ...child, inviterIsFather: false }, "2028-06-14"), ["FATHER_CONSENT"]);
    assert.deepEqual(keys({ ...child, inviterIsFather: false }, "2028-06-15"), []);
    assert.deepEqual(keys({ ...child, inviterIsFather: true }, "2028-06-14"), []);
    assert.equal(ageOn("2008-02-29", "2026-02-28"), 17);
  });
  test("an administrator changes a rule; a rule naming an unknown document is refused", async () => {
    const { settings } = (await admin.get("/api/family-visit/rules")).body.data;
    assert.equal((await employee.put("/api/family-visit/rules").send(settings)).status, 403);
    assert.equal((await admin.put("/api/family-visit/rules").send({ ...settings, minorEvidence: ["NOT_THERE"] })).body.code, "EVIDENCE_UNKNOWN");
    assert.equal((await admin.put("/api/family-visit/rules").send({ ...settings, minorAge: 18 })).status, 200);
  });
});

describe("applying", () => {
  test("one family: price by age; a visitor of 50 or more has no price yet, so the whole request is quoted", async () => {
    const check = (birthDate) => request(app).post(`/api/application-forms/${visa.id}/check`).send({ travelers: [mother(), mother({ birthDate })].map(({ fullName, birthDate: b, passportNo }) => ({ fullName, birthDate: b, passportNo })), details: { case: { inviterName: "TEST أ", center: "port-sudan" }, travelers: [mother().values, mother().values] } });
    assert.equal((await check("1990-01-01")).body.data.price.total, "800");
    const older = await check("1960-01-01");
    assert.equal(older.body.data.price, null, "no price is invented");
    assert.ok(older.body.data.warnings.some((w) => w.includes("الرقم الوطني")));
  });
  test("overlapping age bands are refused and gaps are shown", async () => {
    assert.equal((await admin.post("/api/service-prices").send({ code: "FAMILY_VISIT", amount: "500", currency: "SAR", minAge: 40, maxAge: 60 })).body.code, "AGE_BANDS_OVERLAP");
    const row = (await admin.get("/api/service-prices")).body.data.find((c) => c.code === "FAMILY_VISIT");
    assert.deepEqual(row.ageGaps, [[50, null]]);
  });
  test("missing evidence does not stop the submission or the payment; missing basics do", async () => {
    assert.equal((await apply({ travelers: [mother()], accepted: 400, skip: ["fv_inviter_iqama"] })).res.body.code, "APPLICATION_INCOMPLETE");
    const { id, view } = await paidCase();
    const v = await view();
    assert.deepEqual(v.documents.map((d) => [d.key, d.state]), [["NATIONAL_NUMBER", "MISSING"]]);
    assert.equal(v.canRequest, true);
    assert.equal(await prisma.supportingDocument.count({ where: { contactRequestId: id } }), 1);
  });
  test("an app installed before the form still sends the plain request", async () => {
    const legacy = await prisma.visaRequirement.findMany({ where: { visaTypeId: visa.id, active: true } });
    assert.ok(legacy.every((r) => !String(r.attachmentType || "").startsWith("fv_")));
    const res = await request(app).post("/api/contact-requests").send({ name: "TEST-FV عميل", phone: testPhone(), message: "TEST-FV قديم", visaTypeId: visa.id });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });
});

describe("supporting documents", () => {
  test("copy → original → attestations → ready, in that order; help is asked for at its price or a quote", async () => {
    const c = await paidCase();
    const [doc] = (await c.view()).documents;
    const upload = await c.tracking.post(`/api/tracking/requests/${c.id}/family-visit/documents/${doc.id}`).attach("file", PDF(), { filename: "nid.pdf", contentType: "application/pdf" });
    assert.equal(upload.status, 201, JSON.stringify(upload.body));
    assert.equal((await c.view()).documents[0].state, "COPY_UPLOADED");
    assert.equal((await trackingClient(testPhone()).post(`/api/tracking/requests/${c.id}/family-visit/documents/${doc.id}`).attach("file", PDF(), { filename: "x.pdf", contentType: "application/pdf" })).status, 404);
    const set = (body) => employee.patch(`/api/contact-requests/${c.id}/family-visit/documents/${doc.id}`).send(body);
    assert.equal((await set({ status: "READY" })).body.code, "ATTESTATION_MISSING");
    const attestations = doc.attestations.map((a) => ({ authority: a.authority, done: true }));
    assert.equal((await set({ status: "READY", attestations })).body.code, "ORIGINAL_MISSING");
    assert.equal((await set({ status: "ORIGINAL_RECEIVED" })).status, 200);
    assert.equal((await c.act(`documents/${doc.id}/assistance`, { type: "ATTEST" })).status, 201, "no price: a quote");
    const quote = await prisma.contactRequest.findFirst({ where: { parentRequestId: c.id } });
    assert.deepEqual([quote.pricingMode, quote.paymentStatus], ["QUOTE", "NOT_REQUIRED"]);
    assert.equal((await set({ status: "READY", attestations })).status, 200);
    assert.equal((await c.view()).documents[0].ready, true);

    await admin.post("/api/service-prices").send({ code: "FAMILY_VISIT_ASSISTANCE", variant: "NATIONAL_NUMBER:OBTAIN", amount: "50000", currency: "SDG" });
    const second = await paidCase();
    const [other] = (await second.view()).documents;
    assert.equal((await second.act(`documents/${other.id}/assistance`, { type: "OBTAIN" })).body.code, "PRICE_CONFIRMATION_REQUIRED");
    const opened = await second.act(`documents/${other.id}/assistance`, { type: "OBTAIN", acceptedTotal: "50000", acceptedCurrency: "SDG" });
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    await pay(opened.body.data.addonRequestId);
    assert.equal((await prisma.contactRequest.findUnique({ where: { id: opened.body.data.addonRequestId } })).status, "NEW", "paying starts the work, it does not finish it");
  });
  test("an exception needs its reason; a person can ask for another document", async () => {
    const c = await paidCase();
    const [doc] = (await c.view()).documents;
    assert.equal((await employee.patch(`/api/contact-requests/${c.id}/family-visit/documents/${doc.id}`).send({ waive: true })).body.code, "NOTE_REQUIRED");
    assert.equal((await employee.patch(`/api/contact-requests/${c.id}/family-visit/documents/${doc.id}`).send({ waive: true, note: "الاسم مطابق في الجواز" })).status, 200);
    assert.equal((await c.staff("documents", { key: "NAME_DECLARATION", travelerId: doc.travelerId, reason: "اختلاف ترتيب الاسم" })).status, 201);
    assert.deepEqual((await c.view()).documents.map((d) => d.state), ["WAIVED", "MISSING"]);
  });
});

describe("biometric appointment", () => {
  test("preferred date → booked; a holiday is refused; two open appointments are impossible", async () => {
    const c = await paidCase();
    const friday = Array.from({ length: 7 }, (_, i) => day(i + 5)).find((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 5);
    assert.equal((await c.act("appointment", { centerId: "port-sudan", preferredDate: friday })).body.code, "DATE_IS_HOLIDAY");
    const date = workday(10);
    const both = await Promise.all([1, 2].map(() => c.act("appointment", { centerId: "port-sudan", preferredDate: date })));
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    const booked = await c.staff("appointment", { action: "BOOK", scheduledAt: at(date), reference: "TEST-REF" });
    assert.equal(booked.body.data.status, "CONFIRMED");
    assert.deepEqual(booked.body.data.documentsNotReady, ["وثيقة الرقم الوطني لصاحب الدعوة"], "the employee is warned");
    const { appointment } = await c.view();
    assert.equal(appointment.time, `${date} 09:00`);
    assert.equal(appointment.reference, undefined, "the external reference is internal");
  });

  test("another center: only administrators add it; the form offers it and an appointment can be asked for there", async () => {
    const { settings } = (await admin.get("/api/family-visit/centers")).body.data;
    const second = { ...settings.centers[0], id: "test-second", name: "TEST مركز ثانٍ", city: "TEST مدينة" };
    assert.equal((await employee.put("/api/family-visit/centers").send({ ...settings, centers: [...settings.centers, second] })).status, 403);
    assert.equal((await admin.put("/api/family-visit/centers").send({ ...settings, centers: [...settings.centers, second] })).status, 200);
    try {
      const c = await paidCase();
      assert.equal((await c.act("appointment", { centerId: "test-second", preferredDate: workday(10) })).status, 201);
      assert.ok(JSON.stringify((await c.view()).appointment).includes("TEST مركز ثانٍ"));
    } finally {
      assert.equal((await admin.put("/api/family-visit/centers").send(settings)).status, 200);
    }
  });
  test("an alternative date waits for the customer; accepting it does not book by itself", async () => {
    const c = await paidCase();
    await c.act("appointment", { centerId: "port-sudan", preferredDate: workday(10) });
    const other = workday(14);
    assert.equal((await c.staff("appointment", { action: "BOOK", scheduledAt: at(other) })).body.data.status, "PROPOSED");
    assert.equal((await c.staff("appointment", { action: "BOOK", scheduledAt: at(other) })).body.code, "APPOINTMENT_STATE");
    assert.equal((await c.act("appointment/answer", { accept: true })).status, 200);
    assert.equal((await c.view()).appointment.status, "REQUESTED");
    assert.equal((await c.staff("appointment", { action: "BOOK", scheduledAt: at(other, "11:00") })).body.data.status, "PROPOSED", "another hour is another offer");
    await c.act("appointment/answer", { accept: true });
    assert.equal((await c.staff("appointment", { action: "BOOK", scheduledAt: at(other, "11:00") })).body.data.status, "CONFIRMED");
  });

  test("missed: SAR 285 per person is shown, imposed on nobody, and due only before a new date", async () => {
    const c = await paidCase([mother(), mother()]);
    await c.act("appointment", { centerId: "port-sudan", preferredDate: workday(10) });
    await c.staff("appointment", { action: "BOOK", scheduledAt: at(workday(10)) });
    assert.equal((await c.staff("appointment", { action: "NO_SHOW" })).body.code, "APPOINTMENT_NOT_DUE");
    await prisma.biometricAppointment.updateMany({ where: { contactRequestId: c.id }, data: { scheduledAt: new Date(Date.now() - 3_600_000) } });
    assert.equal((await c.staff("appointment", { action: "NO_SHOW" })).body.data.status, "NO_SHOW");
    const v = await c.view();
    assert.deepEqual([v.noShowFee.perPerson, v.noShowFee.total, v.noShowFee.currency, v.noShowFee.request], ["285", "570", "SAR", null]);
    assert.equal(await prisma.contactRequest.count({ where: { parentRequestId: c.id } }), 0);
    assert.equal((await c.act("appointment", { centerId: "port-sudan", preferredDate: workday(20) })).body.code, "NO_SHOW_FEE_DUE");
    assert.equal((await c.act("no-show-fee", { acceptedTotal: "285", acceptedCurrency: "SAR", acceptFee: true })).body.code, "PRICE_CHANGED");
    const fee = await c.act("no-show-fee", { acceptedTotal: "570", acceptedCurrency: "SAR", acceptFee: true });
    assert.equal(fee.status, 201, JSON.stringify(fee.body));
    await pay(fee.body.data.addonRequestId);
    assert.equal((await c.act("appointment", { centerId: "port-sudan", preferredDate: workday(20) })).status, 201);
  });

  test("a confirmed appointment moves only by an approved change; without a set fee a person decides", async () => {
    const c = await paidCase();
    await c.act("appointment", { centerId: "port-sudan", preferredDate: workday(10) });
    await c.staff("appointment", { action: "BOOK", scheduledAt: at(workday(10)) });
    const ask = (data) => c.tracking.post(`/api/tracking/requests/${c.id}/changes`).send({ kind: "BIOMETRIC_APPOINTMENT", data });
    const free = await ask({ preferredDate: workday(20) });
    assert.deepEqual([free.body.data.status, free.body.data.feeAmount], ["NEEDS_MANUAL_REVIEW", null]);
    const decide = (id, decision, note) => employee.patch(`/api/contact-requests/${c.id}/changes/${id}`).send({ decision, ...(note ? { note } : {}) });
    await decide(free.body.data.id, "REJECT", "لا يتوفر موعد بديل");
    await admin.post("/api/service-prices").send({ code: "FAMILY_VISIT_APPOINTMENT_CHANGE", amount: "100", currency: "SAR" });
    assert.equal((await ask({ preferredDate: workday(20) })).body.code, "PRICE_CONFIRMATION_REQUIRED");
    const priced = await ask({ preferredDate: workday(20), acceptedTotal: "100", acceptedCurrency: "SAR" });
    assert.equal(priced.status, 201, JSON.stringify(priced.body));
    assert.equal((await decide(priced.body.data.id, "APPROVE")).body.code, "CHANGE_FEE_UNPAID");
    await pay(priced.body.data.requested.addonId);
    assert.equal((await decide(priced.body.data.id, "APPROVE")).status, 200);
    const rows = await prisma.biometricAppointment.findMany({ where: { contactRequestId: c.id }, orderBy: { createdAt: "asc" } });
    assert.deepEqual(rows.map((r) => r.status), ["CANCELLED", "REQUESTED"]);
  });

  test("reminders: the day before, after the appointment, then the platform; each once; time never records attendance", async () => {
    const c = await paidCase();
    await c.act("appointment", { centerId: "port-sudan", preferredDate: workday(10) });
    await c.staff("appointment", { action: "BOOK", scheduledAt: at(workday(10)) });
    const { scheduledAt, id } = await prisma.biometricAppointment.findFirst({ where: { contactRequestId: c.id } });
    const count = async () => prisma.notification.count({ where: { contactRequestId: c.id, type: "BIOMETRIC_REMINDER", userId: { not: null } } });
    const run = async (hours) => { const before = await count(); await processAppointmentReminders({ now: new Date(+scheduledAt + hours * 3_600_000) }); return (await count()) - before; };
    assert.equal(await run(-30), 0);
    assert.ok((await run(-23)) > 0);
    assert.equal(await run(-22), 0, "once");
    assert.equal(await run(1), 0);
    assert.ok((await run(2)) > 0);
    assert.equal((await prisma.biometricAppointment.findUnique({ where: { id } })).status, "CONFIRMED");
    await prisma.biometricAppointment.update({ where: { id }, data: { status: "ATTENDED", outcomeAt: scheduledAt } });
    assert.equal(await run(24), 0);
    assert.ok((await run(48)) > 0);
  });
});

test("embassy receipts are the customer's to open and never count as the visa; each visa is delivered at once; then flight or ferry", async () => {
  const c = await paidCase([mother(), mother()]);
  const receipt = await employee.post(`/api/contact-requests/${c.id}/family-visit/embassy-receipts`).attach("file", PDF(), { filename: "embassy.pdf", contentType: "application/pdf" });
  assert.equal(receipt.status, 201, JSON.stringify(receipt.body));
  let mine = await c.tracking.request(c.id);
  assert.equal(mine.application.familyVisit.embassyReceipts.length, 1);
  assert.equal((await c.tracking.get(`/api/tracking/requests/${c.id}/deliverables/${receipt.body.data.id}/file`)).status, 200);
  assert.ok(mine.application.travelers.every((t) => !t.visa.issued));
  await prisma.contactRequestDocument.updateMany({ where: { contactRequestId: c.id }, data: { status: "ACCEPTED" } });
  await prisma.contactRequest.update({ where: { id: c.id }, data: { executionStartedAt: new Date() } });
  const issued = await employee.post(`/api/contact-requests/${c.id}/deliverables`).field("label", "التأشيرة").field("travelerIds", JSON.stringify([mine.application.travelers[0].id])).field("publish", "true").attach("file", PDF(), { filename: "visa.pdf", contentType: "application/pdf" });
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  mine = await c.tracking.request(c.id);
  assert.deepEqual(mine.application.travelers.map((t) => t.visa.issued), [true, false]);
  assert.notEqual(mine.status, "CLOSED");
  assert.deepEqual(mine.application.tickets.map((t) => [t.mode, t.state]), [["AIR", "OFFERED"], ["SEA", "OFFERED"]]);
  assert.equal((await c.tracking.post(`/api/tracking/requests/${c.id}/application/ticket`).send({ mode: "SEA" })).status, 201);
  const ferry = await prisma.contactRequest.findFirst({ where: { parentRequestId: c.id, linkKind: "APPLICATION_FERRY" }, include: { travelers: true } });
  assert.ok(ferry.travelers[0].passportNo && ferry.travelers[0].birthDate, "reviewed details are reused");
  assert.equal((await c.act("yellow-card", { available: false })).status, 200);
  assert.ok(await prisma.notification.count({ where: { contactRequestId: c.id, type: "YELLOW_CARD" } }));
});
