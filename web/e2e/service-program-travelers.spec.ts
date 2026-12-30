import { expect, test } from "@playwright/test";
import { fillApplication, webFlow, webNext } from "./app-steps";
import { a11yProblems, smallTargets } from "./support/a11y";

// Saved travelers: kept with consent in the account, offered inside a request
// on the website and in the app, and gone when deleted. Fixture people only.
const BACKEND = "http://localhost:5000";
const shots = process.env.UI_SHOTS || "test-results/ui-shots";
const phone = `2499${String(Date.now()).slice(-8)}`;
const password = "Synthetic-pass-01";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("a saved traveler fills a request on the website and in the app, and leaves when deleted", async ({ page, browser }) => {
  test.setTimeout(150_000);
  expect((await page.request.post(`${BACKEND}/api/customer-auth/register`, { data: { fullName: "TEST صاحب الحساب", phone, password } })).ok()).toBeTruthy();
  await page.context().clearCookies();
  await page.goto("/account/login", { waitUntil: "networkidle" });
  await page.getByLabel("رقم الهاتف أو البريد الإلكتروني").fill(phone);
  await page.locator("#password").fill(password);
  await page.locator("form").getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await page.getByRole("tab", { name: "المسافرون المحفوظون" }).click({ timeout: 20_000 });
  const saved = page.getByTestId("saved-travelers");
  await saved.getByLabel("الاسم كما في الجواز *").fill("TEST مسافرة محفوظة");
  await saved.getByLabel("رقم الجواز").fill("SYN7788990");
  await saved.getByLabel("تاريخ الميلاد").fill("1991-05-06");
  await saved.getByLabel("الجنسية").fill("سوداني");
  await saved.getByRole("button", { name: "حفظ المسافر" }).click();
  await expect(saved.getByRole("alert")).toContainText("وافق"); // never without consent
  await saved.getByLabel(/أوافق على حفظ/).check();
  await saved.getByRole("button", { name: "حفظ المسافر" }).click();
  await expect(saved.getByRole("listitem")).toContainText("TEST مسافرة محفوظة");
  expect(await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).not.toContain("SYN7788990");

  // The website's own form offers and takes the saved person.
  await page.goto("/visas/saudi-family-visit", { waitUntil: "networkidle" });
  for (let i = 0; i < 6 && (await webFlow(page).getAttribute("data-flow-step")) !== "travelers"; i += 1) {
    const flow = webFlow(page);
    for (const box of await flow.locator('input[type="text"]:visible, input:not([type]):visible').all()) if (!(await box.inputValue())) await box.fill("TEST إجابة");
    for (const list of await flow.locator("select:visible").all()) if (!(await list.inputValue())) await list.selectOption({ index: 1 });
    for (const name of new Set(await flow.locator('input[type="radio"]').evaluateAll((els) => els.map((el) => (el as HTMLInputElement).name)))) await flow.locator(`input[type="radio"][name="${name}"]`).first().check();
    await webNext(page);
  }
  const traveler = page.getByTestId("application-traveler").first();
  await traveler.getByLabel("من المسافرين المحفوظين").selectOption({ label: "TEST مسافرة محفوظة" });
  await expect(traveler.getByLabel("رقم الجواز *")).toHaveValue("SYN7788990");
  await expect(traveler.getByLabel(/الاسم/).first()).toHaveValue("TEST مسافرة محفوظة");

  // «رحلاتي» of an account with no journey says so, without an invented one.
  await page.goto("/trips", { waitUntil: "networkidle" });
  await expect(page.getByTestId("trips-panel")).toContainText("لا رحلة قادمة الآن");
  expect(await a11yProblems(page)).toEqual([]);
  expect(await smallTargets(page)).toEqual([]);

  // The app: the same account, the same person, then deleted for good.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
  const app = await context.newPage();
  await app.goto("http://localhost:8081/index.html");
  await app.locator("#loginIdentifier, [name=identifier]").first().fill(phone);
  await app.locator("#loginPassword").fill(password);
  await app.locator("#loginForm button[type=submit]").click();
  await app.locator("#tripsBtn").click({ timeout: 20_000 });
  await expect(app.locator(".empty-state")).toContainText("لا رحلات هنا", { timeout: 15_000 });
  expect(await a11yProblems(app)).toEqual([]);
  await app.locator(".back-btn:visible").click();
  await app.locator("#savedTravelersBtn").click();
  await expect(app.locator("#savedPeople")).toContainText("TEST مسافرة محفوظة");
  expect(await a11yProblems(app)).toEqual([]);
  await app.screenshot({ path: `${shots}/saved-travelers-app.png`, fullPage: true });
  await app.locator('#bottomNav [data-tab="home"]').click();
  await app.locator('#homeServices [data-service="visas"]').click();
  await app.locator('#visaServices [data-service="uganda"]').click();
  await app.locator("#startRequestBtn").click();
  await fillApplication(app, { name: "TEST", phone, travelers: ["TEST"], until: "travelers", choice: async () => {
    for (const name of new Set(await app.locator('#applicationForm input[type="radio"]').evaluateAll((els) => els.map((el) => (el as HTMLInputElement).name)))) await app.locator(`#applicationForm input[name="${name}"]`).first().check();
  } });
  await app.getByLabel("من المسافرين المحفوظين").selectOption({ label: "TEST مسافرة محفوظة" });
  await expect(app.locator('[name="t0.fullName"]')).toHaveValue("TEST مسافرة محفوظة");
  app.on("dialog", (dialog) => void dialog.accept());
  await app.evaluate(async () => { const { go } = await import("/js/router.js" as string); go("savedTravelers", {}, { title: "المسافرون المحفوظون", tab: "account" }); });
  await app.locator("[data-remove-saved]").click();
  await expect(app.locator("[data-remove-saved]")).toHaveCount(0);
  await context.close();
});
