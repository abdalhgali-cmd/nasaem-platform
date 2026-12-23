// The mandatory scenarios of the owner's brief (section 26) that no other file
// covers by name: guarantors for fourteen and fifteen pilgrims, the ages at
// the edges of the family-visit prices, the approved ferry vessels, the
// passport reader of the application forms, and what one request looks like to
// each role. The map of all scenarios is docs/implementation/SCENARIOS.md.
import "./env.js";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import prisma from "../src/config/database.js";
import { app, request } from "./helpers/api.js";
import { createStaffUser, staffClient } from "./helpers/staff.js";
import { createTestVisa, submitRequest, testPhone, trackingClient } from "./helpers/workflow.js";
import { validateGuarantors } from "../src/modules/umrah/umrah-guarantors.js";
import { pickPrice } from "../src/modules/service-prices/service-prices.service.js";
import { terminateOcrWorker } from "../src/modules/passport-ocr/passport-ocr.service.js";

const fixture = (name) => path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", name);
let admin; let employee; let accountant;
before(async () => {
  [admin, employee, accountant] = await Promise.all(["ADMIN", "EMPLOYEE", "ACCOUNTANT"].map(async (role) => staffClient(await createStaffUser({ role }))));
});
after(() => terminateOcrWorker());

describe("Umrah guarantors", () => {
  const guarantors = (n) => Array.from({ length: n }, (_, i) => ({ iqamaNumber: `2${String(100000000 + i)}`, iqamaExpiry: "2099-12-31" }));
  // Pilgrims spread over the guarantors in turn.
  const pilgrims = (count, over) => Array.from({ length: count }, (_, i) => ({ guarantorIndex: i % over }));
  test("8 and 14 pilgrims fit two guarantors; 15 need a third", () => {
    assert.ok(!validateGuarantors(guarantors(2), pilgrims(8, 2)).error);
    assert.ok(!validateGuarantors(guarantors(2), pilgrims(14, 2)).error);
    assert.equal(validateGuarantors(guarantors(2), pilgrims(15, 2)).error, "GUARANTOR_PILGRIM_LIMIT");
    assert.ok(!validateGuarantors(guarantors(3), pilgrims(15, 3)).error);
  });
});

describe("family visit ages", () => {
  test("49 takes the first price, 50 and over the second, on the birthday itself", () => {
    const rows = [{ variant: "", kind: "PRICE", amount: "400", minAge: 0, maxAge: 49, validFrom: new Date("2026-01-01") }, { variant: "", kind: "PRICE", amount: "500", minAge: 50, maxAge: null, validFrom: new Date("2026-01-01") }];
    const amount = (age) => String(pickPrice(rows, { age })?.amount);
    assert.deepEqual([0, 17, 18, 49, 50, 51].map(amount), ["400", "400", "400", "400", "500", "500"]);
  });
});

describe("ferries", () => {
  test("the four approved vessels exist, each with only its own classes; only Al-Joudi has one group file", async () => {
    const vessels = Object.fromEntries((await prisma.ferryVessel.findMany()).map((v) => [v.key, v]));
    for (const key of ["AL_JOUDI", "OMAN", "DALILA", "MONT_EXPRESS"]) assert.ok(vessels[key], key);
    assert.deepEqual(vessels.AL_JOUDI.classes, ["BED"]);
    assert.deepEqual(vessels.OMAN.classes, ["SEAT"]);
    assert.deepEqual(Object.values(vessels).filter((v) => v.groupTicket && ["AL_JOUDI", "OMAN", "DALILA", "MONT_EXPRESS"].includes(v.key)).map((v) => v.key), ["AL_JOUDI"]);
  });
});

describe("reading a passport in the application forms", () => {
  let itemId;
  const read = (id, file) => request(app).post(`/api/application-forms/${id}/passport`).attach("image", file);
  before(async () => { itemId = (await prisma.service.findUnique({ where: { code: "SVC-FLIGHT" }, select: { id: true } })).id; });
  test("a valid zone returns values to review; an unreadable or wrong one returns none; nothing is stored", async () => {
    const stored = () => Promise.all([prisma.contactRequestDocument.count(), prisma.intakeDraft.count()]);
    const before = await stored();
    const ok = await read(itemId, fixture("passport-mrz-sample.png"));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(ok.body.data.passportNo && ok.body.data.birthDate && ok.body.data.latinName);
    for (const name of ["no-mrz-sample.png", "passport-mrz-bad-checksum.png"]) {
      const res = await read(itemId, fixture(name));
      assert.deepEqual([res.status, res.body.code, res.body.data], [422, "OCR_NOT_READ", undefined], name);
    }
    assert.equal((await read(itemId, Buffer.from("not a picture"))).status, 400);
    assert.equal((await read("no-such-item", fixture("passport-mrz-sample.png"))).status, 404);
    assert.deepEqual(await stored(), before);
  });
  test("switched off by the management: typing by hand stays the way", async () => {
    const flag = await prisma.featureFlag.findUnique({ where: { key: "PASSPORT_OCR" } });
    await prisma.featureFlag.upsert({ where: { key: "PASSPORT_OCR" }, create: { key: "PASSPORT_OCR", enabled: false, description: "test" }, update: { enabled: false } });
    try {
      assert.equal((await read(itemId, fixture("passport-mrz-sample.png"))).body.code, "OCR_OFF");
    } finally {
      await prisma.featureFlag.update({ where: { key: "PASSPORT_OCR" }, data: { enabled: flag?.enabled ?? true } });
    }
  });
});

describe("one request, seen by each role", () => {
  test("the owner, a stranger, the employee, finance and the content manager", async () => {
    const { visaType, requirement } = await createTestVisa(admin);
    const phone = testPhone();
    const id = await submitRequest({ phone, visaType, requirement, travelers: 1 });
    const contentManager = staffClient(await createStaffUser({ role: "CONTENT_MANAGER" }));
    const path = `/api/contact-requests/${id}`;
    assert.ok(await trackingClient(phone).request(id));
    assert.equal(await trackingClient(testPhone()).request(id), undefined);
    assert.equal((await request(app).get(path)).status, 401);
    assert.equal((await employee.get(path)).status, 200);
    assert.equal((await contentManager.get(path)).status, 403);
    // Money is not the employee's; work, prices and staff are not finance's.
    assert.equal((await employee.post(`${path}/confirm-payment`).send({})).status, 403);
    assert.equal((await employee.get("/api/finance/invoices")).status, 403);
    assert.equal((await accountant.post(`${path}/start-execution`).send({})).status, 403);
    assert.equal((await accountant.patch(`/api/visa-types/${visaType.id}`).send({ basePrice: 1 })).status, 403);
    assert.equal((await employee.patch(`${path}/assign`).send({ assignedUserId: null })).status, 403);
    const doc = (await employee.get(path)).body.data.documents[0];
    assert.equal((await trackingClient(testPhone()).get(`/api/tracking/requests/${id}/documents/${doc.id}/file`)).status, 404);
    assert.equal((await request(app).get(`${path}/documents/${doc.id}/file`)).status, 401);
  });
});
