import { expect, test } from "@playwright/test";
import { EIGHT_KEYS, expectStep, openAppHome, openHomeService } from "./app-steps";
import { assertNoHorizontalOverflow } from "./helpers";
import { a11yProblems, largeText, smallTargets } from "./support/a11y";

// The app's bundle in a phone-sized browser — NOT an Android device.

test("home and every service's own page: named, readable and easy to press", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/index.html");
  await expect(page.locator("#continueAsGuest")).toBeVisible({ timeout: 15_000 });
  expect.soft(await a11yProblems(page), "sign-in").toEqual([]);
  await openAppHome(page);
  await expect(page.locator("#homeServices [data-service]")).toHaveCount(4);
  expect.soft(await a11yProblems(page), "home").toEqual([]);
  expect.soft(await smallTargets(page), "home").toEqual([]);
  await page.locator('#homeServices [data-service="visas"]').click();
  await expect(page.locator("#visaServices [data-service]")).toHaveCount(5);
  expect.soft(await a11yProblems(page), "visas").toEqual([]);
  expect.soft(await smallTargets(page), "visas").toEqual([]);
  await openAppHome(page);
  for (const key of EIGHT_KEYS) {
    await openHomeService(page, key);
    await expect(page.locator("#needsMount")).not.toContainText("جارٍ التحميل", { timeout: 15_000 });
    expect.soft(await a11yProblems(page), key).toEqual([]);
    expect.soft(await smallTargets(page), key).toEqual([]);
    await page.locator("#startRequestBtn").click();
    await page.waitForTimeout(400);
    expect.soft(await a11yProblems(page), `${key}: first question`).toEqual([]);
    expect.soft(await smallTargets(page), `${key}: first question`).toEqual([]);
    await openAppHome(page);
  }
});

test("text at twice the size still fits a small phone, step by step", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openAppHome(page);
  await largeText(page);
  expect.soft(await assertNoHorizontalOverflow(page), "home").toBeLessThanOrEqual(0);
  await openHomeService(page, "ethiopia");
  expect.soft(await assertNoHorizontalOverflow(page), "service page").toBeLessThanOrEqual(0);
  await page.locator("#startRequestBtn").click();
  await expect(page.locator("#applicationForm")).toBeVisible({ timeout: 15_000 });
  expect.soft(await assertNoHorizontalOverflow(page), "first question").toBeLessThanOrEqual(0);
  await expect(page.locator("#nextStepBtn")).toBeVisible();
});

// The three screens the owner approved. A change here must be deliberate:
// run this file with --update-snapshots and look at the new pictures.
test("the approved screens keep their look", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const same = async (name: string) => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((image) => { image.loading = "eager"; return image.decode().catch(() => {}); }));
    });
    await expect(page).toHaveScreenshot(`${name}.png`, { animations: "disabled", maxDiffPixelRatio: 0.03 });
  };
  // A picture test only: a test price opens the count page, nothing is sent,
  // the package is chosen by hand (the chooser stays open even for one), and the hour written under the form does not move.
  await page.route("**/services/public/packages", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const visaOnly = (row: { code?: string }) => row.code === "SVC-UMRAH-VISA";
    const priced = (row: Record<string, unknown>) => ({ ...row, pricingMode: "FIXED", basePrice: 450, currency: "SAR", priceUnit: "PER_TRAVELER" });
    const data = Array.isArray(body.data) ? body.data.filter(visaOnly).map(priced) : { ...body.data, packages: body.data.packages.filter(visaOnly).map(priced) };
    await route.fulfill({ response, json: { ...body, data } });
  });
  await page.clock.setFixedTime(new Date("2027-01-15T09:00:00Z"));
  await page.goto("/index.html");
  await expect(page.locator("#continueAsGuest")).toBeVisible({ timeout: 15_000 });
  await same("sign-in");
  await openAppHome(page);
  await expect(page.locator("#homeServices [data-service]:not([disabled])")).toHaveCount(4);
  await same("home");
  await openHomeService(page, "umrah");
  await page.locator("#startRequestBtn").click();
  await page.locator(".package-card").click();
  await expectStep(page, "count");
  await page.locator('[data-count="1"]').click();
  await expect(page.locator("#stepPhoto img")).toBeVisible();
  await same("umrah-count");
});

test("Google's button arrives without moving what is under it", async ({ page }) => {
  await page.addInitScript(() => { (window as unknown as { Capacitor: unknown }).Capacitor = { Plugins: { GoogleIdentity: {} } }; });
  let answer = () => {};
  const asked = new Promise<void>((resolve) => { answer = resolve; });
  await page.route("**/customer-auth/google/challenge", async (route) => { await asked; await route.fulfill({ json: { success: true, data: { enabled: true, clientId: "test", nonce: "test" } } }); });
  await page.goto("/index.html");
  const guest = page.locator("#continueAsGuest");
  await expect(guest).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#googleLogin")).toBeHidden();
  const place = () => guest.evaluate((el) => (el as HTMLElement).offsetTop); // its place in the page, whatever the entrance animation is doing
  const before = await place();
  answer();
  await expect(page.locator("#googleLogin")).toBeVisible();
  expect(await place()).toBe(before);
  // With every way in offered, the last one still clears the phone's own buttons.
  for (const [width, height] of [[360, 740], [390, 776], [412, 843]]) {
    await page.setViewportSize({ width, height });
    await expect(guest).toBeInViewport({ ratio: 1 });
  }
});
