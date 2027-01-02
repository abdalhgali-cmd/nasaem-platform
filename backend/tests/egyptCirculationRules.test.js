import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { PDF, testPhone, trackingClient } from "./helpers/workflow.js";
import { normalizePhone } from "../src/utils/phone.js";
import { todayInKhartoum } from "../src/modules/egypt-clearance/egypt-approval-rules.js";
import { addMonths, approvalValidity, offeredTerms } from "../src/modules/egypt-clearance/egypt-terms.js";
import { circularTiming, hoursUntil } from "../src/modules/egypt-clearance/egypt-circular-timing.js";
import { resolveEgyptTicket } from "../src/modules/egypt-clearance/egypt-ticket-option.js";
import { requestEmergency } from "../src/modules/egypt-clearance/egypt-emergency.js";

// Validity, the 72-hour rule, the paid emergency circular and moving a
// circular's date (owner brief 2026-12-22, section 11). Synthetic data only.

const addDays = (days) => {
  const [y, m, d] = todayInKhartoum().split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};
const TERMS = { validityMonths: 3, promotion: null, circularLeadHours: 72, emergencyTargetHours: 24 };
let admin; let employee; let employeeUser; let accountant; let border;
const created = [];

// Paid, approved, overland (crossing and date are all the circular needs).
async function approved({ entryDate, travelers = 2 }) {
  const phone = testPhone();
  const row = await prisma.contactRequest.create({
    data: {
      name: "TEST-EGC عميل", phone, phoneNormalized: normalizePhone(phone), message: "TEST-EGC", organizationId: "org_nasaem_default", assignedUserId: employeeUser.id,
      visaTypeId: border.id, requestKind: "SERVICE_APPLICATION", pricingMode: "FIXED", paymentStatus: "CONFIRMED", paymentConfirmedAt: new Date(),
      intakeData: { egyptRoute: { entryMode: "BORDER", entryPort: "أرقين" }, egyptTravel: { entryMode: "BORDER", bookingStatus: "EXISTING", entryDate } },
      travelEntryDate: new Date(`${entryDate}T00:00:00.000Z`),
      travelers: { create: Array.from({ length: travelers }, (_, i) => ({ fullName: `TEST-EGC مسافر ${i + 1}`, sortOrder: i, isPrimary: i === 0 })) },
      invoice: { create: { amount: 120, currency: "USD", status: "APPROVED" } },
    },
    include: { travelers: true },
  });
  created.push(row.id);
  const res = await employee.post(`/api/contact-requests/${row.id}/egypt/approval`).field("issuedOn", addDays(0)).field("travelerIds", JSON.stringify(row.travelers.map((t) => t.id))).attach("file", PDF(), { filename: "group.pdf", contentType: "application/pdf" });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { ...row, phone, tracking: trackingClient(phone), approval: res.body.data };
}
const circular = (id) => employee.post(`/api/contact-requests/${id}/egypt/circular`).attach("file", PDF(), { filename: "circular.pdf", contentType: "application/pdf" });
const askChange = (req, entryDate) => req.tracking.post(`/api/tracking/requests/${req.id}/changes`).send({ kind: "EGYPT_CIRCULAR_DATE", data: { entryDate } });
const decide = (req, changeId, decision, note) => employee.patch(`/api/contact-requests/${req.id}/changes/${changeId}`).send({ decision, ...(note ? { note } : {}) });
const dateOf = async (id) => (await prisma.contactRequest.findUnique({ where: { id } })).travelEntryDate.toISOString().slice(0, 10);

before(async () => {
  admin = staffClient(await createStaffUser({ role: "ADMIN" }));
  employeeUser = await createStaffUser({ role: "EMPLOYEE" });
  employee = staffClient(employeeUser);
  accountant = staffClient(await createStaffUser({ role: "ACCOUNTANT" }));
  border = await prisma.visaType.findUnique({ where: { code: "VISA-EGYPT-CLEARANCE-BORDER" } });
});
after(async () => {
  await prisma.contactRequest.deleteMany({ where: { parentRequestId: { in: created } } });
  await prisma.contactRequest.deleteMany({ where: { id: { in: created } } });
  await prisma.setting.deleteMany({ where: { key: { startsWith: "egypt.terms" } } });
});

describe("validity", () => {
  test("an offer applies until its last day; what was bought is what counts", () => {
    const promo = { ...TERMS, promotion: { label: "عرض شهر", validityMonths: 1, until: "2026-12-31" } };
    assert.equal(offeredTerms(promo, "2026-12-31").validityMonths, 1);
    assert.equal(offeredTerms(promo, "2027-01-01").validityMonths, 3);
    const file = { id: "a", kind: "APPROVAL", publishedAt: new Date(), issuedOn: new Date("2026-11-30T00:00:00Z") };
    const request = { visaType: { code: "VISA-EGYPT-CLEARANCE-AIR" }, deliverables: [file], travelers: [], pricingSnapshot: { terms: { validityMonths: 1 } } };
    assert.equal(approvalValidity(request, "2026-12-01").endsOn, "2026-12-29", "one month bought, from the issue date");
    assert.equal(approvalValidity({ ...request, pricingSnapshot: null }, "2026-12-01").endsOn, "2027-02-27", "older requests: the standard three months");
    assert.equal(approvalValidity({ ...request, deliverables: [{ ...file, validUntil: new Date("2027-01-15T00:00:00Z") }] }).endsOn, "2027-01-15", "the end on the document wins");
    assert.equal(approvalValidity({ ...request, travelEntryDate: new Date("2027-02-01T00:00:00Z") }, "2026-12-01").travelAfterExpiry, true);
    assert.equal(approvalValidity({ ...request, deliverables: [] }).startsOn, null, "never counted from the payment");
    assert.equal(addMonths("2026-11-30", 3), "2027-02-28");
  });

  test("managers set the terms; the public form reads what is sold today", async () => {
    assert.equal((await employee.put("/api/egypt-terms").send(TERMS)).status, 403);
    assert.equal((await admin.put("/api/egypt-terms").send({ ...TERMS, emergencyTargetHours: 72 })).status, 400);
    const saved = await admin.put("/api/egypt-terms").send({ ...TERMS, promotion: { label: "عرض شهر", validityMonths: 1, until: addDays(5) } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const open = await employee.get("/api/egypt-terms/public");
    assert.equal(open.body.data.validityMonths, 1);
    assert.match(open.body.data.paymentNotice, /غير قابلة للاسترداد/);
    assert.equal((await admin.put("/api/egypt-terms").send(TERMS)).status, 200);
  });
});

describe("the 72-hour rule", () => {
  test("hours count to the departure, or the start of the day without one", () => {
    const now = new Date("2026-12-01T10:00:00Z");
    assert.equal(hoursUntil("2026-12-04", null, now), 60);
    assert.equal(hoursUntil("2026-12-04", "12:00", now), 72);
  });
  test("STANDARD, EMERGENCY, REVIEW; agency time never makes a submitted circular late", () => {
    const base = { status: "NEW", visaType: { code: "VISA-EGYPT-CLEARANCE-BORDER" }, travelers: [], documents: [], deliverables: [{ id: "a", kind: "APPROVAL", publishedAt: new Date() }], intakeData: { egyptRoute: { entryPort: "أرقين" } }, travelEntryDate: new Date("2026-12-10T00:00:00Z") };
    const at = (iso, extra = {}) => circularTiming({ ...base, ...extra }, TERMS, new Date(iso)).state;
    assert.equal(at("2026-12-06T22:00:00Z"), "STANDARD", "exactly 72 hours");
    assert.equal(at("2026-12-06T22:01:00Z"), "EMERGENCY");
    assert.equal(at("2026-12-09T00:00:00Z"), "REVIEW");
    assert.equal(at("2026-12-09T00:00:00Z", { circularProcessingAt: new Date("2026-12-01T00:00:00Z") }), "STANDARD");
    assert.equal(at("2026-12-11T00:00:00Z"), "NONE");
  });
});

describe("emergency circular", () => {
  test("only by an explicit choice at the shown price; paid through the normal payment; then the case is urgent", async () => {
    const req = await approved({ entryDate: addDays(3) });
    let mine = await req.tracking.request(req.id);
    assert.equal(mine.egypt.emergency.state, "AVAILABLE");
    assert.deepEqual([mine.egypt.emergency.price.total, mine.egypt.emergency.price.currency], ["200", "USD"], "USD 100 for each of two travelers");
    assert.equal(await prisma.contactRequest.count({ where: { parentRequestId: req.id } }), 0, "nothing is added by itself");
    const url = `/api/tracking/requests/${req.id}/egypt/emergency`;
    assert.equal((await req.tracking.post(url).send({ acceptedTotal: 200, acceptedCurrency: "USD" })).status, 400, "without the agreement");
    assert.equal((await req.tracking.post(url).send({ acceptedTotal: 100, acceptedCurrency: "USD", acceptFee: true })).body.code, "PRICE_CHANGED");
    assert.equal((await trackingClient(testPhone()).post(url).send({ acceptedTotal: 200, acceptedCurrency: "USD", acceptFee: true })).status, 404);
    const [a, b] = await Promise.all([1, 2].map(() => req.tracking.post(url).send({ acceptedTotal: 200, acceptedCurrency: "USD", acceptFee: true })));
    assert.deepEqual([a.status, b.status].sort(), [200, 201], "a double tap opens one");
    const id = a.body.data.addonRequestId;
    assert.equal(id, b.body.data.addonRequestId);
    const child = await req.tracking.request(id);
    assert.equal(child.paymentStatus, "AWAITING_TRANSFER");
    assert.equal(Number(child.invoice.amount), 200);
    assert.notEqual((await prisma.contactRequest.findUnique({ where: { id: req.id } })).priority, "URGENT", "not before the payment");

    await prisma.contactRequest.update({ where: { id }, data: { paymentStatus: "UNDER_REVIEW" } });
    await prisma.contactRequestDocument.create({ data: { contactRequestId: id, label: "إيصال", fileName: "r.pdf", storagePath: "x/r.pdf", mimeType: "application/pdf", sizeBytes: 10, classification: "FINANCIAL_DOCUMENT" } });
    assert.equal((await employee.post(`/api/contact-requests/${id}/confirm-payment`).send({})).status, 403);
    const paid = await accountant.post(`/api/contact-requests/${id}/confirm-payment`).send({ receivedAmount: 200, receivedCurrency: "USD" });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    const parent = await prisma.contactRequest.findUnique({ where: { id: req.id } });
    assert.equal(parent.priority, "URGENT");
    assert.equal(parent.intakeData.egyptEmergency.addonId, id);
    const closed = await prisma.contactRequest.findUnique({ where: { id }, include: { paymentReceipt: true } });
    assert.deepEqual([closed.status, closed.outcome], ["CLOSED", "COMPLETED"]);
    assert.ok(closed.paymentReceipt.receiptNo, "it has its own invoice");
    mine = await req.tracking.request(req.id);
    assert.equal(mine.egypt.emergency.state, "PAID");
    const queue = await employee.get(`/api/contact-requests/egypt/queue?filter=EMERGENCY&route=${encodeURIComponent("أرقين")}`);
    assert.ok(queue.body.data.rows.some((row) => row.id === req.id));
  });

  test("enough time: not offered. Too little: only the agency's review, and no fee", async () => {
    const early = await approved({ entryDate: addDays(10) });
    assert.equal((await early.tracking.request(early.id)).egypt.emergency.state, "NONE");
    const url = (r) => `/api/tracking/requests/${r.id}/egypt/emergency`;
    assert.equal((await early.tracking.post(url(early)).send({ acceptedTotal: 200, acceptedCurrency: "USD", acceptFee: true })).body.code, "EMERGENCY_NOT_AVAILABLE");
    const late = await approved({ entryDate: addDays(3) });
    const nearly = new Date(Date.parse(`${addDays(3)}T00:00:00+02:00`) - 10 * 3_600_000);
    const refused = await requestEmergency(late.id, {}, { acceptedTotal: 200, acceptedCurrency: "USD", acceptFee: true }, nearly);
    assert.equal(refused.refusal.code, "EMERGENCY_NEEDS_REVIEW");
    assert.equal((await requestEmergency(late.id, {}, { review: true }, nearly)).review, true);
    assert.equal(await prisma.contactRequest.count({ where: { parentRequestId: late.id } }), 0);
  });
});

describe("moving a circular", () => {
  test("submitted: the date moves only after the agency approves, then the new circular completes the change", async () => {
    const req = await approved({ entryDate: addDays(20) });
    assert.equal((await askChange(req, addDays(25))).body.code, "CHANGE_NOT_APPLICABLE", "before submission the customer edits the date directly");
    assert.equal((await employee.post(`/api/contact-requests/${req.id}/egypt/circular/processing`)).status, 200);
    const edit = await req.tracking.post(`/api/tracking/requests/${req.id}/egypt-travel-plan`).field("bookingStatus", "EXISTING").field("entryDate", addDays(25));
    assert.equal(edit.body.code, "CIRCULAR_SUBMITTED");
    let mine = await req.tracking.request(req.id);
    assert.equal(mine.egypt.circularChange.label, "تغيير موعد التعميم");
    const asked = await askChange(req, addDays(25));
    assert.equal(asked.status, 201, JSON.stringify(asked.body));
    const change = asked.body.data;
    assert.equal(change.statusText, "في انتظار موافقة الوكالة على تغيير موعد التعميم");
    assert.deepEqual([change.original.entryDate, change.requested.entryDate, change.feeAmount, change.status], [addDays(20), addDays(25), null, "CHANGE_REQUESTED"]);
    assert.equal(await dateOf(req.id), addDays(20), "nothing moved");
    const queue = await employee.get("/api/contact-requests/egypt/queue?filter=CHANGE_REQUESTED");
    assert.ok(queue.body.data.rows.find((row) => row.id === req.id).nextAction.includes(addDays(25)));

    assert.equal((await decide(req, change.id, "APPROVE")).status, 200);
    assert.equal(await dateOf(req.id), addDays(25));
    assert.equal((await decide(req, change.id, "COMPLETE")).body.code, "CIRCULAR_NOT_ISSUED");
    assert.equal((await circular(req.id)).status, 201);
    mine = await req.tracking.request(req.id);
    assert.equal(mine.egypt.changes[0].status, "REISSUED");
    assert.equal(mine.egypt.circular.status, "ISSUED");
  });

  test("issued: «طلب إعادة التعميم»; the old file stays in the history; under 72 hours goes to review without a fee", async () => {
    const req = await approved({ entryDate: addDays(20) });
    const first = await circular(req.id);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal((await req.tracking.request(req.id)).egypt.circularChange.label, "طلب إعادة التعميم");
    const asked = await askChange(req, addDays(2));
    assert.deepEqual([asked.body.data.status, asked.body.data.feeAmount, asked.body.data.label], ["NEEDS_MANUAL_REVIEW", null, "طلب إعادة التعميم"]);
    assert.equal((await askChange(req, addDays(30))).body.code, "CHANGE_ALREADY_OPEN");
    assert.equal((await req.tracking.request(req.id)).egypt.circular.status, "ISSUED", "still valid until the agency approves");
    assert.equal((await decide(req, asked.body.data.id, "REJECT", "الوقت لا يكفي للموعد المطلوب")).status, 200);
    assert.equal(await dateOf(req.id), addDays(20));

    const again = await askChange(req, addDays(30));
    assert.equal(again.body.data.status, "CHANGE_REQUESTED");
    assert.equal((await decide(req, again.body.data.id, "APPROVE")).status, 200);
    const old = await prisma.contactRequestDeliverable.findUnique({ where: { id: first.body.data.id } });
    assert.ok(old.supersededAt, "kept, no longer current");
    assert.equal((await circular(req.id)).body.data.version, 2);
  });

  test("an unpaid emergency for the old date is closed when the date moves", async () => {
    const req = await approved({ entryDate: addDays(3) });
    const opened = await req.tracking.post(`/api/tracking/requests/${req.id}/egypt/emergency`).send({ acceptedTotal: 200, acceptedCurrency: "USD", acceptFee: true });
    const moved = await req.tracking.post(`/api/tracking/requests/${req.id}/egypt-travel-plan`).field("bookingStatus", "EXISTING").field("entryDate", addDays(12));
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const addon = await prisma.contactRequest.findUnique({ where: { id: opened.body.data.addonRequestId } });
    assert.deepEqual([addon.status, addon.outcome], ["CLOSED", "CANCELLED"]);
    assert.equal((await req.tracking.request(req.id)).egypt.emergency.state, "NONE");
  });
});

describe("approval with a ticket", () => {
  const input = { egyptTicketOption: "WITH_TICKET", departureCity: "عطبرة", entryPort: "أرقين", egyptTravelDate: addDays(20) };
  test("the trip is required only with a ticket", () => {
    const route = { entryMode: "BORDER", entryPort: "أرقين" };
    assert.equal(resolveEgyptTicket(route, { egyptTicketOption: "APPROVAL_ONLY" }).plan, null);
    assert.deepEqual(resolveEgyptTicket(route, { egyptTicketOption: "WITH_TICKET" }).details.fields, ["departureCity", "entryPort", "egyptTravelDate"]);
    const ok = resolveEgyptTicket(route, input);
    assert.deepEqual([ok.plan.entryDate, ok.plan.bookingStatus, ok.route.departureCity], [addDays(20), "NEEDS_NASAEM", "عطبرة"]);
  });
  test("overland: a linked bus inquiry, once, with no price", async () => {
    const req = await approved({ entryDate: addDays(20) });
    const url = `/api/tracking/requests/${req.id}/egypt/flight`;
    assert.equal((await req.tracking.post(url).send({ choice: "REQUEST" })).status, 200);
    const [bus, ...more] = await prisma.contactRequest.findMany({ where: { parentRequestId: req.id }, include: { invoice: true } });
    assert.equal(more.length, 0);
    assert.deepEqual([bus.linkKind, bus.pricingMode, bus.invoice], ["EGYPT_BUS", "QUOTE", null]);
  });
});
