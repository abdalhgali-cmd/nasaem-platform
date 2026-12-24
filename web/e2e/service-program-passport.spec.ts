import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { expectStep, nextUntil, pressNext, webNext } from "./app-steps";

// «املأ البيانات من صورة الجواز» in the application forms (owner brief
// 2026-12-22): a synthetic passport picture fills what is empty and becomes the
// traveler's file; an unreadable one leaves the form to be typed.
const BACKEND = "http://localhost:5000";
const sample = path.resolve(__dirname, "../../backend/tests/fixtures/passport-mrz-sample.png");
const unreadable = path.resolve(__dirname, "../../backend/tests/fixtures/no-mrz-sample.png");
const shots = process.env.SHOT_DIR || "test-results";

test("website: Ethiopia's form is filled from the passport picture", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/services/ethiopia", { waitUntil: "networkidle" });
  await page.getByRole("radio", { name: "تأشيرة فقط" }).check({ timeout: 20_000 });
  await webNext(page);
  const traveler = page.getByTestId("application-traveler").first();
  await expect(traveler.locator("[data-slot]").first()).toBeVisible({ timeout: 20_000 });
  const reader = page.getByTestId("passport-reader-0");
  await reader.locator("input").setInputFiles(unreadable);
  await expect(reader.getByRole("status")).toContainText("اكتب البيانات يدويًا", { timeout: 30_000 });
  await reader.locator("input").setInputFiles(sample);
  await expect(reader.getByRole("status")).toContainText("قرأنا الجواز", { timeout: 30_000 });
  await expect(traveler.getByLabel("الاسم كما في الجواز *")).not.toHaveValue("");
  await expect(traveler.locator('[data-slot="صورة الجواز"]')).toContainText("passport-mrz-sample.png");
  await traveler.screenshot({ path: `${shots}/passport-web.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
});

async function flightForm(app: Page) {
  await app.goto("http://localhost:8081/index.html");
  const guest = app.locator("#continueAsGuest");
  await guest.or(app.locator(".hc-top")).first().waitFor({ timeout: 15_000 });
  if (await guest.isVisible()) await guest.click();
  const catalog = (await (await app.request.get(`${BACKEND}/api/services/public`)).json()).data.visaTypes as { id: string; code: string }[];
  await app.evaluate(async (id) => {
    const { loadCatalog } = await import("/js/catalog.js" as string);
    const { openServiceItem } = await import("/js/screens/services.js" as string);
    const all = await loadCatalog({ fresh: true });
    openServiceItem([...all.services, ...all.visaTypes].find((v: { id: string }) => v.id === id));
  }, catalog.find((v) => v.code === "VISA-ETHIOPIA")!.id);
}

test("app: the same picture fills the form", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
  const app = await context.newPage();
  await flightForm(app);
  const start = app.locator("#startRequestBtn");
  await start.or(app.locator("#applicationForm")).first().waitFor({ timeout: 15_000 });
  if (await start.isVisible()) await start.click();
  await expect(app.locator("#applicationForm")).toBeVisible({ timeout: 15_000 });
  await app.locator("#applicationForm").getByRole("radio", { name: "تأشيرة فقط" }).check();
  await pressNext(app);
  await expectStep(app, "travelers");
  await app.locator('[data-passport="0"]').setInputFiles(sample);
  await expect(app.locator('[data-passport-note="0"]')).toContainText("قرأنا الجواز", { timeout: 30_000 });
  await expect(app.locator('[name="t0.fullName"]')).not.toHaveValue("");
  await app.locator('[data-traveler="0"]').screenshot({ path: `${shots}/passport-app.png` });
  // The same picture is already their passport file on the documents page.
  for (const name of ["departureCity", "arrivalAirport"]) await app.fill(`[name="t0.v.${name}"]`, "TEST مدينة");
  await app.fill('[name="t0.v.travelDate"]', new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
  await nextUntil(app, "documents");
  await expect(app.locator(".slot-ok")).toHaveCount(1);
  await context.close();
});
