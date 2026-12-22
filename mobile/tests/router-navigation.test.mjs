import { test } from "node:test";
import assert from "node:assert/strict";

const gate = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

async function harness(t, key) {
  const previousWindow = globalThis.window;
  globalThis.window = { scrollTo() {} };
  t.after(() => { globalThis.window = previousWindow; });
  const router = await import(`../www/js/router.js?navigation-test=${key}`);
  let body;
  let heading;
  let focusCount = 0;
  const screen = {
    dataset: {}, scrollTop: 0,
    set innerHTML(html) {
      if (body) body.isConnected = false;
      body = { isConnected: true };
      heading = {
        textContent: html.match(/<h1>(.*?)<\/h1>/)?.[1] || "",
        hasAttribute() { return false; }, setAttribute() {},
        focus() { focusCount += 1; },
      };
    },
    querySelector(selector) {
      if (selector === "#screenBody") return body;
      if (selector === ".back-btn") return { addEventListener() {} };
      if (selector.includes("h1")) return heading;
      return null;
    },
  };
  const buttons = ["home", "services", "requests", "account"].map(tab => {
    const button = { dataset: { tab }, active: false, setAttribute() {}, removeAttribute() {} };
    button.classList = { toggle(_name, value) { button.active = value; } };
    return button;
  });
  router.initRouter({ screenElement: screen, navElement: { querySelectorAll: () => buttons, style: { setProperty() {} } } });
  return { router, title: () => heading.textContent, active: () => buttons.filter(button => button.active).map(button => button.dataset.tab), focuses: () => focusCount };
}

test("a late screen cannot retitle or select a tab after the customer navigates elsewhere", async t => {
  const h = await harness(t, "away");
  const response = gate();
  let staleCleanup = 0;
  h.router.registerScreen("packages", async ({ setTitle }) => {
    await response.promise;
    setTitle("Old package response");
    return { cleanup: () => { staleCleanup += 1; } };
  });
  h.router.registerScreen("requests", () => undefined);
  const pending = h.router.go("packages", {}, { title: "Packages", tab: "services", root: true });
  await h.router.goToTab("requests", "requests", { title: "Requests" });
  const focusCount = h.focuses();
  response.resolve();
  await pending;
  assert.equal(h.router.currentEntry().name, "requests");
  assert.equal(h.title(), "Requests");
  assert.deepEqual(h.active(), ["requests"]);
  assert.equal(h.focuses(), focusCount, "a stale load does not move the customer's focus");
  assert.equal(staleCleanup, 1, "dispose the view that completed after it was left");
});

test("returning to the same history entry still ignores its earlier pending render", async t => {
  const h = await harness(t, "back");
  const responses = [gate(), gate()];
  let renderCount = 0;
  let staleCleanup = 0;
  h.router.registerScreen("packages", async ({ setTitle }) => {
    const index = renderCount++;
    await responses[index].promise;
    setTitle(index === 0 ? "Old packages" : "Current packages");
    return { cleanup: () => { if (index === 0) staleCleanup += 1; } };
  });
  h.router.registerScreen("requests", () => undefined);
  const original = h.router.go("packages", {}, { title: "Packages", tab: "services", root: true });
  await h.router.go("requests", {}, { title: "Requests", tab: "requests" });
  const returning = h.router.back();
  const focusCount = h.focuses();
  responses[0].resolve();
  await original;
  assert.equal(h.title(), "Packages", "the earlier load cannot modify the new render of that history entry");
  assert.equal(h.focuses(), focusCount);
  assert.equal(staleCleanup, 1);
  responses[1].resolve();
  await returning;
  assert.equal(h.title(), "Current packages");
  assert.deepEqual(h.active(), ["services"]);
});
