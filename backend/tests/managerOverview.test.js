import "./env.js";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { app, request, uniqueSuffix } from "./helpers/api.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { LISTS, managerOverview, periods } from "../src/modules/manager-overview/manager-overview.routes.js";
import { publicOrganizationId } from "../src/utils/publicOrganization.js";

// Every number on the manager's page is the length of the list it opens. Fixture requests only.
const NAME = `TEST-MANAGER-${uniqueSuffix()}`;
const org = publicOrganizationId();
const made = async (data = {}) => prisma.contactRequest.create({ data: { organizationId: org, name: NAME, phone: "249900000000", phoneNormalized: "249900000000", service: "TEST", message: "TEST", ...data } });
let employee;
before(async () => { employee = await createStaffUser({ role: "EMPLOYEE" }); });
after(async () => { await prisma.contactRequest.deleteMany({ where: { name: NAME } }); await prisma.$disconnect(); });
const mine = async (key) => (await LISTS[key].rows(org, periods())).filter((r) => r.name === NAME);

test("a day in Sudan starts at midnight there", () => {
  const { today, day, last7, next7 } = periods(new Date("2027-01-05T22:30:00Z")); // 00:30 on the 6th in Khartoum
  assert.equal(today, "2027-01-06");
  assert.equal(day.start.toISOString(), "2027-01-05T22:00:00.000Z");
  assert.equal(last7.start.toISOString(), "2026-12-30T22:00:00.000Z");
  assert.equal(next7.lastDay, "2027-01-12");
});

test("today's requests, the week's departures and the refunds due list the requests they count", async () => {
  const soon = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const far = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
  const id = employee.id;
  const flight = await made({ paymentStatus: "CONFIRMED", assignedUserId: id, flightReservation: { create: { organizationId: org, legs: [{ from: "PZU", to: "JED", date: soon, offer: null }, { from: "JED", to: "PZU", date: far, offer: null }] } } });
  await made({ paymentStatus: "AWAITING_TRANSFER", flightReservation: { create: { organizationId: org, legs: [{ from: "PZU", to: "JED", date: soon, offer: null }] } } });
  await prisma.ticketCase.create({ data: { organizationId: org, contactRequestId: flight.id, kind: "CANCEL", status: "REFUND_DUE", requested: {}, quote: { refundable: "10", currency: "SAR" } } });
  assert.equal((await mine("today")).length, 2);
  assert.deepEqual((await mine("departures")).map((r) => [r.id, r.detail]), [[flight.id, "PZU ← JED"]]); // unpaid seats are not a departure
  assert.deepEqual((await mine("refunds")).map((r) => r.detail), ["10 SAR"]);
  const data = await managerOverview(org);
  for (const key of Object.keys(LISTS)) assert.equal(data.cards.find((c) => c.key === key).count, (await LISTS[key].rows(org, periods())).length, key);
  assert.ok(data.employees.some((e) => e.id === id && e.open >= 1));
  assert.ok(data.cards.filter((c) => !LISTS[c.key]).every((c) => c.href.startsWith("/admin/workboard?bucket=") && Number.isInteger(c.count)));
});

test("managers only; another organization's requests are not counted", async () => {
  assert.equal((await request(app).get("/api/manager-overview")).status, 401);
  const staff = staffClient(employee);
  assert.equal((await staff.get("/api/manager-overview")).status, 403);
  assert.deepEqual(await LISTS.today.rows("org_other", periods()), []);
});

test("exception lists distinguish unassigned, overdue, unpaid execution and cancelled cases", async () => {
  const overdue = await made({ paymentStatus:"CONFIRMED", dueAt: new Date(Date.now()-60000) });
  const execution = await made({ paymentStatus:"UNDER_REVIEW", executionStartedAt:new Date() });
  const closed = await made({ status:"CLOSED", outcome:"CANCELLED", closedAt:new Date(), paymentStatus:"CONFIRMED" });
  const free = await made({ paymentStatus:"NOT_REQUIRED", executionStartedAt:new Date() });
  const seen = async (key, request) => (await mine(key)).some(r => r.id === request.id);
  assert.ok(await seen("paidUnassigned", overdue));
  assert.ok(await seen("urgentUnassigned", overdue));
  assert.ok(await seen("unpaidExecution", execution));
  assert.ok(await seen("cancelledPaid", closed));
  assert.ok(!await seen("paidUnassigned", closed));
  assert.ok(!await seen("unpaidExecution", free));
  for (const list of Object.values(LISTS).filter(l=>l.group==="تحتاج قراراً")) {
    assert.deepEqual(await list.rows(null,periods()),[]);
    assert.ok(!(await list.rows("org_other",periods())).some(r=>r.id===overdue.id));
  }
});
