// The photo is checked when it is chosen; only a clear refusal by the server
// reaches the customer, and nothing else ever stands in the way.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

globalThis.window ??= { location: { hostname: "localhost", origin: "http://localhost" }, addEventListener() {} };
globalThis.document ??= { addEventListener() {} };
const { documentProblem } = await import("../www/js/document-check.js");

const photo = new File(["x"], "me.jpg", { type: "image/jpeg" });
const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });
const answer = (status, body) => { globalThis.fetch = async (url) => { answer.url = String(url); return new Response(JSON.stringify(body), { status }); }; };

test("a refused photo gives its reason", async () => {
  answer(422, { success: false, code: "DOCUMENT_NOT_ACCEPTED", message: "لم نجد في الصورة صفحة بيانات جواز السفر" });
  assert.match(await documentProblem("req-1", photo), /جواز السفر/);
  assert.match(answer.url, /application-forms\/document-check\/req-1$/);
});

test("accepted, limited, unreachable or a PDF: the customer goes on", async () => {
  answer(200, { success: true, data: { result: "RECOGNIZED" } });
  assert.equal(await documentProblem("req-1", photo), null);
  answer(429, { success: false, code: "CHECK_LIMIT", message: "محاولات كثيرة" });
  assert.equal(await documentProblem("req-1", photo), null);
  globalThis.fetch = async () => { throw new Error("offline"); };
  assert.equal(await documentProblem("req-1", photo), null);
  let called = false;
  globalThis.fetch = async () => { called = true; };
  assert.equal(await documentProblem("req-1", new File(["x"], "a.pdf", { type: "application/pdf" })), null);
  assert.equal(called, false);
});
