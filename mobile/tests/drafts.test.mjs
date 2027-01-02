import { test } from "node:test";
import assert from "node:assert/strict";

const store = (start = {}) => { const data = new Map(Object.entries(start)); return new Proxy({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) }, { ownKeys: () => [...data.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }); };
globalThis.localStorage = store({ "nasaem.intake.draft.v1:v:old": '{"values":{"travelers":[{"passportNo":"OLD1"}]}}' });
globalThis.window = { sessionStorage: store(), localStorage: globalThis.localStorage };
const drafts = await import("../www/js/drafts.js");

const item = { id: "visa1", code: "VISA-UGANDA", name: "تأشيرة أوغندا", isVisaType: true };
const values = { name: "سارة", travelers: [{ fullName: "أحمد", passportNo: "P123", birthDate: "1990-01-01", values: { city: "جوبا" } }, { fullName: "منى", passportNo: "" }], guarantors: [{ fullName: "ض", iqamaNumber: "2123456789" }] };
const plainStorage = () => Object.keys(localStorage).map((key) => localStorage.getItem(key)).join("");

test("identity numbers never reach plain storage and come back with the draft", async () => {
  drafts.setDraftOwner(null);
  assert.ok(drafts.saveDraft(item, values, { step: "documents", stepTitle: "المستندات" }) > 0);
  assert.doesNotMatch(plainStorage(), /P123|1990-01-01|2123456789/);
  const back = await drafts.loadDraft(item);
  assert.deepEqual(back.values, { ...values, travelers: [values.travelers[0], { fullName: "منى" }] });
  assert.equal(back.step, "documents");
  assert.deepEqual(drafts.listDrafts().map((draft) => [draft.item.name, draft.stepTitle]), [["تأشيرة أوغندا", "المستندات"]]);
});

test("a draft belongs to one account; signing in takes only the one being written", async () => {
  drafts.setDraftOwner("c1");
  assert.equal(await drafts.loadDraft(item), null);
  assert.deepEqual(drafts.listDrafts(), []);
  assert.equal(await drafts.adoptGuestDraft(item, "c1"), true);
  assert.equal((await drafts.loadDraft(item)).values.travelers[0].passportNo, "P123");
  drafts.setDraftOwner(null);
  assert.deepEqual(drafts.listDrafts(), []);
});

test("signing out removes that account's drafts, plain and protected", async () => {
  drafts.clearOwnerDrafts("c1");
  drafts.setDraftOwner("c1");
  assert.equal(await drafts.loadDraft(item), null);
  assert.equal(Object.keys(window.sessionStorage).length, 0);
});

test("a removed draft is not brought back by a write that was still waiting", async () => {
  drafts.saveDraft(item, values);
  drafts.clearDraft(item);
  assert.equal(await drafts.loadDraft(item), null);
  assert.equal(Object.keys(window.sessionStorage).length, 0);
});

test("drafts of earlier versions, with passport numbers in plain storage, are removed", () => {
  drafts.removeOldDrafts();
  assert.doesNotMatch(plainStorage(), /OLD1/);
});
