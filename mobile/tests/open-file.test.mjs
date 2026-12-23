import { test } from "node:test";
import assert from "node:assert/strict";
import { fileNameFor, openFile } from "../www/js/open-file.js";

const pdf = () => new Blob([new Uint8Array(70_000).fill(37)], { type: "application/pdf; charset=binary" });

test("in the Android app a PDF goes to the phone's viewer, whole, with a name that has its extension", async () => {
  const calls = [];
  const capacitor = { isNativePlatform: () => true, Plugins: { FileViewer: { open: async (options) => calls.push(options) } } };
  await openFile(pdf(), "تأشيرة أحمد", { capacitor, openTab: () => assert.fail("the WebView cannot show a PDF") });
  assert.deepEqual([calls[0].mimeType, calls[0].name], ["application/pdf", "تأشيرة أحمد.pdf"]);
  assert.equal(Buffer.from(calls[0].data, "base64").length, 70_000);
});

test("a phone without a PDF reader: the plugin's message reaches the customer", async () => {
  const capacitor = { isNativePlatform: () => true, Plugins: { FileViewer: { open: async () => { throw new Error("لا يوجد في هاتفك تطبيق"); } } } };
  await assert.rejects(openFile(pdf(), "x", { capacitor }), /لا يوجد في هاتفك تطبيق/);
});

test("in a browser it opens in a tab; names keep one extension", async () => {
  const opened = [];
  await openFile(pdf(), "x", { capacitor: undefined, openTab: (url) => opened.push(url) });
  assert.match(opened[0], /^blob:/);
  assert.deepEqual([fileNameFor("a.pdf", "application/pdf"), fileNameFor("", "image/png")], ["a.pdf", "ملف.png"]);
});
