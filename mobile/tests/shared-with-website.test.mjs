import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// The website uses the app's own service list, drawings, step names, sailing
// days and «whose turn» logic: one source, copied byte for byte.
for (const file of ["service-art.js", "service-finder.js", "step-rail.js", "request-list-view.js", "ferry-choice.js", "photos.js", "flight-list.js", "trips-view.js"]) {
  test(`the website's copy of ${file} is the app's`, async () => {
    const [app, web] = await Promise.all(["../www/js/", "../../web/src/lib/"].map((dir) => readFile(new URL(dir + file, import.meta.url), "utf8")));
    assert.equal(web, app);
  });
}
test("the banner drawing is the same on both", async () => {
  const [app, web] = await Promise.all(["../www/assets/art/makkah.svg", "../../web/public/art/makkah.svg"].map((path) => readFile(new URL(path, import.meta.url), "utf8")));
  assert.equal(web, app);
});
