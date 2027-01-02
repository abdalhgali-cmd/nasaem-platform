import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { AVAILABLE, PHOTO_CREDITS } from "../www/js/photos.js";

const www = new URL("../www/", import.meta.url);
const files = (dir) => readdirSync(new URL(dir, www), { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? files(`${dir}${entry.name}/`) : [`${dir}${entry.name}`]);

test("every picture the app names is packed inside it", () => {
  const missing = [];
  for (const file of ["index.html", ...files("js/"), ...files("css/")].filter((name) => /\.(html|js|css)$/.test(name))) {
    for (const [, asset] of readFileSync(new URL(file, www), "utf8").matchAll(/["'(](?:\.\.\/)*(assets\/[\w./-]+\.(?:webp|png|svg|jpg))/g)) if (!existsSync(new URL(asset, www))) missing.push(`${file}: ${asset}`);
  }
  assert.deepEqual(missing, []);
});

test("each photograph has its three sizes in the app and on the website, and its source on record", () => {
  const record = readFileSync(new URL("../../docs/implementation/IMAGE_CREDITS.md", import.meta.url), "utf8");
  for (const key of AVAILABLE) {
    for (const width of [480, 720, 1200]) for (const folder of ["../www/assets/photos/", "../../web/public/photos/"]) assert.ok(existsSync(new URL(`${folder}${key}-${width}.webp`, import.meta.url)), `${folder}${key}-${width}`);
    assert.ok(record.includes(`\`${key}\``), key);
  }
  for (const credit of PHOTO_CREDITS) assert.ok(credit.author && credit.license && credit.source.startsWith("https://"));
});
