import { expect, test } from "@playwright/test";
import { openAppHome, openHomeService } from "./app-steps";
import { assertNoHorizontalOverflow } from "./helpers";
import { a11yProblems, largeText, smallTargets } from "./support/a11y";

// The app's bundle in a phone-sized browser — NOT an Android device.
const EIGHT = ["umrah", "egypt", "ethiopia", "uganda", "southsudan", "family", "ferry", "flight"];

test("home and every service's own page: named, readable and easy to press", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/index.html");
  await expect(page.locator("#continueAsGuest")).toBeVisible({ timeout: 15_000 });
  expect.soft(await a11yProblems(page), "sign-in").toEqual([]);
  await openAppHome(page);
  const keys = await page.locator("#homeServices [data-service]").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.service || ""));
  expect(keys).toHaveLength(EIGHT.length);
  expect.soft(await a11yProblems(page), "home").toEqual([]);
  expect.soft(await smallTargets(page), "home").toEqual([]);
  for (const key of keys) {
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
