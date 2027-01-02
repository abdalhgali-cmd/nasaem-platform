// OPS-05: physical passport custody. Opaque QR (no personal data), moves by
// the holder/assignee/manager only, append-only history, managers-only
// "lost", least-privilege reads, one alert for a stale custody.
import "./env.js";
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { uniqueSuffix } from "./helpers/api.js";
import { createOrganization, createStaffUser, staffClient } from "./helpers/staff.js";
import { alertStaleCustody, ALERT_AFTER_MS } from "../src/modules/passport-custody/passport-custody.js";

async function requestWithTraveler(organizationId, assignedUserId) {
  const s = uniqueSuffix();
  const passportNo = `P${s.replace(/[^0-9A-Za-z]/g, "").slice(-8).toUpperCase()}`;
  const req = await prisma.contactRequest.create({ data: { organizationId, name: "Custody Test", phone: `09${s.slice(-8)}`, message: "اختبار عهدة الجواز", assignedUserId,
    travelers: { create: [{ fullName: "مسافر العهدة", passportNo }] } }, include: { travelers: true } });
  return { id: req.id, travelerId: req.travelers[0].id, passportNo };
}

describe("passport custody", () => {
  let org, admin, owner, colleague, accountant, outsider, request, custodyId;
  before(async () => {
    org = await createOrganization("custody");
    const mk = async (role, o = org.id) => { const u = await createStaffUser({ role, organizationId: o }); return { user: u, client: staffClient(u) }; };
    admin = await mk("ADMIN"); owner = await mk("EMPLOYEE"); colleague = await mk("EMPLOYEE"); accountant = await mk("ACCOUNTANT");
    outsider = await mk("ADMIN", "org_nasaem_default");
    request = await requestWithTraveler(org.id, owner.user.id);
  });

  it("only the assignee or a manager records receipt; once per traveler", async () => {
    assert.equal((await colleague.client.post("/api/passport-custody").send({ travelerId: request.travelerId, location: "الخزنة 1" })).status, 403);
    assert.equal((await outsider.client.post("/api/passport-custody").send({ travelerId: request.travelerId, location: "الخزنة 1" })).status, 404);
    const res = await owner.client.post("/api/passport-custody").send({ travelerId: request.travelerId, location: "الخزنة 1" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    custodyId = res.body.data.id;
    assert.equal((await admin.client.post("/api/passport-custody").send({ travelerId: request.travelerId, location: "الخزنة 2" })).status, 409);
  });

  it("the QR encodes only an opaque token; scanning needs the same agency and scope", async () => {
    const svg = await owner.client.get(`/api/passport-custody/${custodyId}/qr.svg`);
    assert.equal(svg.status, 200);
    const row = await prisma.passportCustody.findUnique({ where: { id: custodyId } });
    const body = String(svg.body || svg.text);
    assert.ok(!body.includes(request.passportNo) && !body.includes(request.id) && !body.includes("مسافر"), "no personal data in the QR");
    assert.ok(row.token.length >= 20 && !row.token.includes(request.passportNo));
    const scan = await admin.client.get(`/api/passport-custody/scan/${encodeURIComponent(`NSM-PC:${row.token}`)}`);
    assert.equal(scan.status, 200);
    assert.equal(scan.body.data.id, custodyId);
    assert.equal((await outsider.client.get(`/api/passport-custody/scan/${row.token}`)).status, 404, "another agency cannot resolve it");
    assert.equal((await colleague.client.get(`/api/passport-custody/scan/${row.token}`)).status, 404, "an unrelated employee cannot resolve it");
    assert.equal((await accountant.client.get("/api/passport-custody")).status, 403, "finance sees no passports");
  });

  it("moves by holder/assignee/manager only, with full history", async () => {
    assert.equal((await colleague.client.post(`/api/passport-custody/${custodyId}/move`).send({ status: "AT_PROVIDER", location: "السفارة" })).status, 403);
    const hand = await owner.client.post(`/api/passport-custody/${custodyId}/move`).send({ status: "WITH_EMPLOYEE", toUserId: colleague.user.id });
    assert.equal(hand.status, 200, JSON.stringify(hand.body));
    const seen = await colleague.client.get("/api/passport-custody");
    assert.ok(seen.body.data.some((c) => c.id === custodyId), "the new holder sees it");
    assert.equal((await owner.client.post(`/api/passport-custody/${custodyId}/move`).send({ status: "WITH_EMPLOYEE", toUserId: outsider.user.id })).status, 400, "cannot hand to another agency");
    assert.equal((await colleague.client.post(`/api/passport-custody/${custodyId}/move`).send({ status: "LOST", note: "لم يعد موجودًا في الدرج" })).status, 403, "only managers mark lost");
    assert.equal((await colleague.client.post(`/api/passport-custody/${custodyId}/move`).send({ status: "AT_PROVIDER", location: "السفارة" })).status, 200);
    const history = await admin.client.get(`/api/passport-custody/${custodyId}/history`);
    assert.deepEqual(history.body.data.map((e) => e.toStatus), ["IN_OFFICE", "WITH_EMPLOYEE", "AT_PROVIDER"]);
    const note = await prisma.notification.findFirst({ where: { userId: colleague.user.id, type: "PASSPORT_HANDED" } });
    assert.ok(note);
  });

  it("alerts once for a custody left too long", async () => {
    await prisma.passportCustody.update({ where: { id: custodyId }, data: { lastMovedAt: new Date(Date.now() - ALERT_AFTER_MS.AT_PROVIDER - 60_000) } });
    const first = await alertStaleCustody();
    assert.ok(first.alerted >= 1);
    assert.ok(await prisma.notification.findFirst({ where: { userId: admin.user.id, type: "PASSPORT_CUSTODY_OVERDUE" } }));
    const count = await prisma.notification.count({ where: { userId: admin.user.id, type: "PASSPORT_CUSTODY_OVERDUE" } });
    await alertStaleCustody();
    assert.equal(await prisma.notification.count({ where: { userId: admin.user.id, type: "PASSPORT_CUSTODY_OVERDUE" } }), count, "no repeat alert");
  });

  it("return to the customer closes the record; a closed record cannot move", async () => {
    const ret = await owner.client.post(`/api/passport-custody/${custodyId}/move`).send({ status: "RETURNED", note: "سُلِّم للعميل في المكتب" });
    assert.equal(ret.status, 200);
    assert.equal((await admin.client.post(`/api/passport-custody/${custodyId}/move`).send({ status: "IN_OFFICE", location: "الخزنة" })).status, 409);
    const again = await owner.client.post("/api/passport-custody").send({ travelerId: request.travelerId, location: "الخزنة 1" });
    assert.equal(again.status, 201, "a new stay can be opened after return");
  });
});
