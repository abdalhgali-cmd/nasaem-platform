// Shared rules behind the services: the working calendar, per-organization
// settings, change requests on a request in progress, one passport per
// traveler. Synthetic data only.
import "./env.js";
import "./helpers/journeyLimits.js";
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import prisma from "../src/config/database.js";
import { normalizePhone } from "../src/utils/phone.js";
import { addWorkingHours, holidayOn, nextWorkingDay, suggestWorkingDates, targetState, workingHoursBetween } from "../src/modules/working-calendar/working-calendar.js";
import { calendarSetting, workingCalendar } from "../src/modules/working-calendar/working-calendar.settings.js";
import { registerChangeKind } from "../src/modules/service-changes/service-changes.service.js";
import { app, registerCustomer, request, uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { testPhone, trackingClient } from "./helpers/workflow.js";

const KRT = (value) => new Date(`${value}+02:00`);

describe("working calendar", () => {
  test("72 working hours skip Friday, Saturday and official holidays", () => {
    // Wednesday 2026-12-23 10:00 → Thu, (Fri, Sat off), Sun, Mon 10:00.
    assert.equal(addWorkingHours(KRT("2026-12-23T10:00:00"), 72).toISOString(), KRT("2026-12-28T10:00:00").toISOString());
    const calendar = { weeklyHolidays: [5, 6], holidays: [{ date: "2026-12-27", name: "TEST عطلة" }] };
    assert.equal(addWorkingHours(KRT("2026-12-23T10:00:00"), 72, calendar).toISOString(), KRT("2026-12-29T10:00:00").toISOString());
    assert.equal(holidayOn("2026-12-27", calendar).name, "TEST عطلة");
  });
  test("a request received on a holiday starts counting on the next working day", () => {
    assert.equal(addWorkingHours(KRT("2026-12-25T15:00:00"), 24).toISOString(), KRT("2026-12-28T00:00:00").toISOString());
    assert.equal(nextWorkingDay("2026-12-25"), "2026-12-27");
    assert.equal(workingHoursBetween(KRT("2026-12-25T00:00:00"), KRT("2026-12-27T06:00:00")), 6);
  });
  test("a calendar without working days gives no date instead of looping", () => {
    const none = { weeklyHolidays: [0, 1, 2, 3, 4, 5, 6], holidays: [] };
    assert.equal(addWorkingHours(new Date(), 1, none), null);
    assert.equal(nextWorkingDay("2026-12-25", none), null);
  });
  test("preferred weekdays come first; targets warn before they are late", () => {
    assert.deepEqual(suggestWorkingDates({ from: "2026-12-22", preferredWeekdays: [0, 1], count: 3, days: 10 }), ["2026-12-27", "2026-12-28", "2026-12-22"]);
    const startedAt = KRT("2026-12-20T00:00:00");
    const dueAt = addWorkingHours(startedAt, 72);
    assert.equal(targetState({ startedAt, dueAt, now: KRT("2026-12-20T12:00:00") }).state, "ON_TIME");
    assert.equal(targetState({ startedAt, dueAt, now: KRT("2026-12-22T12:00:00") }).state, "DUE_SOON");
    assert.equal(targetState({ startedAt, dueAt, now: KRT("2026-12-23T00:00:00") }).state, "OVERDUE");
  });
  test("administrators set holidays for their own agency only; employees read; a broken value falls back", async () => {
    const orgA = await createOrganization("cal-a");
    const orgB = await createOrganization("cal-b");
    const admin = staffClient(await createStaffUser({ role: "ADMIN", organizationId: orgA.id }));
    const employee = staffClient(await createStaffUser({ role: "EMPLOYEE", organizationId: orgA.id }));
    const body = { weeklyHolidays: [5], holidays: [{ date: "2027-01-01", name: "TEST رأس السنة" }] };
    assert.equal((await employee.put("/api/working-calendar").send(body)).status, 403);
    assert.equal((await admin.put("/api/working-calendar").send({ ...body, holidays: [{ date: "2027-02-31" }] })).status, 400);
    assert.equal((await admin.put("/api/working-calendar").send(body)).status, 200);
    assert.deepEqual((await employee.get("/api/working-calendar")).body.data.settings, body);
    assert.deepEqual((await workingCalendar(orgB.id)).weeklyHolidays, [5, 6]);
    assert.equal(await prisma.activityLog.count({ where: { organizationId: orgA.id, action: "WORKING_CALENDAR_UPDATED" } }), 1);
    await prisma.setting.update({ where: { key: calendarSetting.keyFor(orgA.id) }, data: { value: "{broken" } });
    assert.deepEqual((await workingCalendar(orgA.id)).weeklyHolidays, [5, 6]);
  });
});

describe("change requests", () => {
  const KIND = "TEST_MOVE";
  let staff;
  let staffUser;
  before(async () => {
    registerChangeKind(KIND, {
      label: "TEST تغيير", applies: () => true, schema: z.object({ date: z.string() }).strict(),
      prepare: ({ request: r, input }) => (input.date === "bad" ? { refusal: { status: 409, code: "TEST_REFUSED", message: "TEST" } } : { requested: input, original: { name: r.name } }),
      onApprove: ({ tx, request: r, change }) => tx.contactRequest.update({ where: { id: r.id }, data: { executionNote: change.requested.date } }),
    });
    staffUser = await createStaffUser();
    staff = staffClient(staffUser);
  });
  async function openRequest(extra = {}) {
    const phone = testPhone();
    const row = await prisma.contactRequest.create({ data: { name: "TEST تغيير", phone, phoneNormalized: normalizePhone(phone), message: "TEST", assignedUserId: staffUser.id, ...extra } });
    return { id: row.id, tracking: trackingClient(phone) };
  }

  test("the customer asks, only staff approval moves the value, and both values stay on record", async () => {
    const { id, tracking } = await openRequest();
    const asked = await tracking.post(`/api/tracking/requests/${id}/changes`).send({ kind: KIND, data: { date: "2027-01-05" } });
    assert.equal(asked.status, 201, JSON.stringify(asked.body));
    assert.equal(asked.body.data.status, "CHANGE_REQUESTED");
    assert.equal((await prisma.contactRequest.findUnique({ where: { id } })).executionNote, null, "nothing moves before approval");
    const url = `/api/contact-requests/${id}/changes/${asked.body.data.id}`;
    assert.equal((await staff.patch(url).send({ decision: "COMPLETE" })).status, 409, "cannot complete before approval");
    for (const [decision, status] of [["REVIEW", "UNDER_REVIEW"], ["APPROVE", "AGENCY_APPROVED"], ["RESUBMIT", "RESUBMITTED"], ["COMPLETE", "REISSUED"]]) {
      const res = await staff.patch(url).send({ decision });
      assert.equal(res.body.data?.status, status, JSON.stringify(res.body));
    }
    assert.equal((await prisma.contactRequest.findUnique({ where: { id } })).executionNote, "2027-01-05");
    const row = (await tracking.get(`/api/tracking/requests/${id}/changes`)).body.data.changes[0];
    assert.deepEqual([row.requested, row.original, row.open], [{ date: "2027-01-05" }, { name: "TEST تغيير" }, false]);
    assert.equal("reviewedByUserId" in row, false, "staff identity is not shown to the customer");
  });

  test("two submissions at once leave one open change; a retry with the same key is the same change", async () => {
    const { id, tracking } = await openRequest();
    const send = (idempotencyKey) => tracking.post(`/api/tracking/requests/${id}/changes`).send({ kind: KIND, data: { date: "x" }, idempotencyKey });
    const key = randomUUID();
    const same = await Promise.all([send(key), send(key)]);
    assert.deepEqual(same.map((r) => r.status).sort(), [200, 201]);
    assert.equal((await send(randomUUID())).body.code, "CHANGE_ALREADY_OPEN");
    assert.equal(await prisma.serviceChangeRequest.count({ where: { contactRequestId: id } }), 1);
    const two = await Promise.all(["REVIEW", "REVIEW"].map((decision) => staff.patch(`/api/contact-requests/${id}/changes/${same[0].body.data.id}`).send({ decision })));
    assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]);
  });

  test("a refusal needs a reason the customer sees; the customer may cancel only before review", async () => {
    const { id, tracking } = await openRequest();
    const ask = async () => (await tracking.post(`/api/tracking/requests/${id}/changes`).send({ kind: KIND, data: { date: "y" } })).body.data.id;
    const first = await ask();
    assert.equal((await staff.patch(`/api/contact-requests/${id}/changes/${first}`).send({ decision: "REJECT" })).body.code, "NOTE_REQUIRED");
    assert.equal((await staff.patch(`/api/contact-requests/${id}/changes/${first}`).send({ decision: "REJECT", note: "TEST الموعد غير متاح" })).status, 200);
    assert.equal((await tracking.get(`/api/tracking/requests/${id}/changes`)).body.data.changes[0].reviewNote, "TEST الموعد غير متاح");
    const second = await ask();
    assert.equal((await tracking.post(`/api/tracking/requests/${id}/changes/${second}/cancel`)).body.data.status, "CANCELLED");
    const third = await ask();
    await staff.patch(`/api/contact-requests/${id}/changes/${third}`).send({ decision: "REVIEW" });
    assert.equal((await tracking.post(`/api/tracking/requests/${id}/changes/${third}/cancel`)).status, 409);
  });

  test("unknown kinds, service refusals, closed requests and other people's requests", async () => {
    const { id, tracking } = await openRequest();
    const post = (client, body) => client.post(`/api/tracking/requests/${id}/changes`).send(body);
    assert.equal((await post(tracking, { kind: "NOPE", data: {} })).body.code, "CHANGE_KIND_UNKNOWN");
    assert.equal((await post(tracking, { kind: KIND, data: { date: "bad" } })).body.code, "TEST_REFUSED");
    assert.equal((await post(trackingClient(testPhone()), { kind: KIND, data: { date: "z" } })).status, 404);
    const { agent } = await registerCustomer();
    assert.equal((await agent.post(`/api/customer/requests/${id}/changes`).send({ kind: KIND, data: { date: "z" } })).status, 404);
    const outsider = staffClient(await createStaffUser({ organizationId: (await createOrganization("chg")).id }));
    assert.equal((await outsider.get(`/api/contact-requests/${id}/changes`)).status, 404);
    await prisma.contactRequest.update({ where: { id }, data: { status: "CLOSED" } });
    assert.equal((await post(tracking, { kind: KIND, data: { date: "z" } })).body.code, "REQUEST_CLOSED");
    assert.equal(await prisma.serviceChangeRequest.count({ where: { contactRequestId: id } }), 0);
  });
});

test("the same passport twice in one request is refused; two different ones are accepted", async () => {
  const send = (numbers) => request(app).post("/api/contact-requests").set("X-Requested-With", "XMLHttpRequest").send({
    name: "TEST تكرار", phone: testPhone(), message: "TEST رسالة", travelers: numbers.map((passportNo, i) => ({ fullName: `TEST ${i}`, passportNo })),
  });
  const number = `T${uniqueSuffix().slice(-7)}`;
  const twice = await send([number, ` ${number.toLowerCase()} `]);
  assert.equal(twice.status, 400);
  assert.equal(twice.body.code, "DUPLICATE_TRAVELER");
  assert.equal((await send([number, "T0000001"])).status, 201);
  assert.equal((await send(["", ""])).status, 201, "unknown passport numbers are not duplicates");
});
