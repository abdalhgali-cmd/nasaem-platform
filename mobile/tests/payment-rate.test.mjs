import test from "node:test";
import assert from "node:assert/strict";
import { needsRefresh, rateBlocksPayment, rateNoticeHtml } from "../www/js/payment-receipt.js";

const esc = (value) => String(value).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const changed = { state: "CHANGED", message: "تغيّر <b>", amount: "85", currency: "USD", stored: { rate: "9000", amountSdg: "765000" }, current: { rate: "9500", amountSdg: "807500" } };

test("a changed rate shows the old and new amounts and asks for agreement", () => {
  const html = rateNoticeHtml(changed, esc);
  for (const text of ["765,000", "807,500", "أوافق على المبلغ الجديد", "&lt;b&gt;"]) assert.ok(html.includes(text), text);
});
test("without a rate the customer can only retry", () => {
  const html = rateNoticeHtml({ state: "UNAVAILABLE", message: "أعد المحاولة" }, esc);
  assert.ok(html.includes("إعادة المحاولة") && !html.includes("أوافق"));
});
test("a current or locked amount shows nothing", () => {
  for (const state of ["CURRENT", "LOCKED"]) {
    assert.equal(rateBlocksPayment({ state }), false);
    assert.equal(rateNoticeHtml({ state }, esc), "");
  }
  assert.equal(rateNoticeHtml(null, esc), "");
});
test("a rate refusal at upload reloads the payment", () => {
  assert.ok(needsRefresh({ status: 409, code: "EXCHANGE_RATE_CHANGED" }));
});
