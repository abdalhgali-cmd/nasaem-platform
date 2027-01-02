// Tabby/Tamara are prepared but never offered nor started (owner brief
// 2026-12-13): no agreement and no official integration exist yet.
import "./env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { installmentOptions, startInstallmentCheckout } from "../src/modules/payment-settlement/installments.js";

test("instalment providers are listed as unavailable and cannot be started, whatever the environment says", async () => {
  process.env.TABBY_ENABLED = "true";
  process.env.TAMARA_ENABLED = "true";
  try {
    const options = installmentOptions();
    assert.deepEqual(options.map((o) => o.key), ["TABBY", "TAMARA"]);
    assert.ok(options.every((o) => o.available === false && /غير مفعّل/.test(o.reason)));
    assert.equal((await startInstallmentCheckout({ amount: 100 })).error, "INSTALLMENT_NOT_ENABLED");
  } finally {
    delete process.env.TABBY_ENABLED;
    delete process.env.TAMARA_ENABLED;
  }
});
