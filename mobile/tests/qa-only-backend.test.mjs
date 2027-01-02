// The app talks to the QA backend only (owner review 2026-12-14): a build of
// this tree can never reach another server. Mirrors the APK check in
// .github/workflows/android-apk.yml.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CONFIG } from "../www/js/config.js";

const QA = "https://qa-backend-qa-ae86.up.railway.app";

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sources(full) : entry.name.endsWith(".js") ? [full] : [];
  });
}

test("the API base is the QA backend", () => {
  assert.equal(CONFIG.apiBaseUrl, `${QA}/api`);
});

test("no other backend host is referenced anywhere in the bundle", () => {
  const hosts = new Set();
  for (const file of sources(path.resolve("www/js"))) {
    for (const match of fs.readFileSync(file, "utf8").matchAll(/https:\/\/[a-z0-9.-]+\.(?:up\.railway\.app|vercel\.app)/g)) hosts.add(match[0]);
  }
  assert.deepEqual([...hosts], [QA]);
});
