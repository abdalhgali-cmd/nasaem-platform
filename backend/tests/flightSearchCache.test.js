import test from "node:test";
import assert from "node:assert/strict";
import { clearTripSearchCache, tripSearchCacheSize, withTripSearchCache } from "../src/modules/flights/flights.cache.js";

test("customers searching the same thing at the same moment send one request", async () => {
  clearTripSearchCache();
  let calls = 0;
  const slow = async () => { calls += 1; await new Promise((done) => setTimeout(done, 20)); return { legs: [calls] }; };
  const answers = await Promise.all(Array.from({ length: 8 }, () => withTripSearchCache("a", slow)));
  assert.equal(calls, 1);
  assert.ok(answers.every((answer) => answer === answers[0]));
  await withTripSearchCache("b", slow);
  assert.equal(calls, 2);
});
test("a failure is told to everyone who waited and is asked again next time", async () => {
  clearTripSearchCache();
  let calls = 0;
  const failing = async () => { calls += 1; throw new Error("supplier down"); };
  assert.deepEqual((await Promise.allSettled([withTripSearchCache("x", failing), withTripSearchCache("x", failing)])).map((r) => r.status), ["rejected", "rejected"]);
  assert.equal(calls, 1);
  assert.equal(await withTripSearchCache("x", async () => "ok"), "ok");
});
test("an old answer is not reused, and the store stays bounded", async () => {
  clearTripSearchCache();
  const now = Date.now();
  await withTripSearchCache("k", async () => 1, now);
  assert.equal(await withTripSearchCache("k", async () => 2, now + 4 * 60_000), 2);
  for (let i = 0; i < 700; i += 1) await withTripSearchCache(`n${i}`, async () => i, now + 4 * 60_000);
  assert.ok(tripSearchCacheSize() <= 500);
});
