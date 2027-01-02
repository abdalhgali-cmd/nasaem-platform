import { expect, test } from "@playwright/test";
import { openAppHome } from "./app-steps";
import { loginAsSeededAdmin } from "./helpers";
import { a11yProblems } from "./support/a11y";

// The manager's page opens the records behind its numbers; a banner reaches
// the customer only while it is visible. Fixture data only.
const BACKEND = "http://localhost:5000";
const shots = process.env.UI_SHOTS || "test-results/ui-shots";

test("manager: every number opens its own records", async ({ page }) => {
  await loginAsSeededAdmin(page);
  const catalog = (await (await page.request.get(`${BACKEND}/api/services/public`)).json()).data.services as { id: string; code: string }[];
  const name = `TEST مدير ${Date.now()}`;
  const sent = await page.request.post(`${BACKEND}/api/contact-requests`, { headers: { Origin: "http://localhost:3000" }, data: { name, phone: `2499${String(Date.now()).slice(-8)}`, message: "TEST طلب فندق تجريبي", serviceId: catalog.find((s) => s.code === "SVC-HOTEL")!.id, travelerCount: 1, travelers: [{ fullName: "TEST مسافر" }] } });
  expect(sent.ok(), await sent.text()).toBeTruthy();
  await page.goto("/admin/manager");
  const today = page.getByTestId("card-today");
  await expect(today).toBeVisible({ timeout: 20_000 });
  const count = Number((await today.locator("span").first().innerText()).replace(/\D/g, ""));
  expect(count).toBeGreaterThan(0);
  await today.getByRole("button").click();
  const list = page.getByTestId("manager-list");
  await expect(list.getByRole("listitem")).toHaveCount(count);
  await expect(list).toContainText(name);
  expect(await a11yProblems(page)).toEqual([]);
  await page.screenshot({ path: `${shots}/manager.png`, fullPage: true });
  // A number of the work board opens the same count there.
  const unassigned = page.getByTestId("card-unassigned");
  const waiting = (await unassigned.locator("span").first().innerText()).trim();
  await unassigned.getByRole("link").click();
  await expect(page.getByTestId("bucket-unassigned")).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
  await expect(page.getByTestId("bucket-unassigned").locator("span").first()).toHaveText(waiting);
});

test("banner: written by staff, seen in the app and on the website, and opens its service", async ({ page, browser }) => {
  test.setTimeout(180_000);
  await loginAsSeededAdmin(page);
  const title = `TEST لافتة ${Date.now()}`;
  await page.goto("/admin/content");
  const manager = page.getByTestId("banners-manager");
  await manager.getByRole("button", { name: "لافتة جديدة" }).click();
  await manager.getByLabel("العنوان *").fill(title);
  await manager.getByLabel("تفتح خدمة *").selectOption("SVC-FERRY");
  await manager.getByRole("button", { name: "حفظ", exact: true }).click();
  const row = manager.getByRole("listitem").filter({ hasText: title });
  await expect(row).toContainText("مخفية", { timeout: 15_000 });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
  const app = await context.newPage();
  const settled = app.waitForResponse("**/api/homepage/public");
  await openAppHome(app, "http://localhost:8081/index.html");
  await settled;
  await expect(app.locator("#homeBanners")).toBeHidden();
  await row.getByRole("button", { name: "تعديل" }).click();
  await manager.getByLabel("ظاهرة للعملاء").check();
  await manager.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(row).toContainText("ظاهرة الآن", { timeout: 15_000 });
  await openAppHome(app, "http://localhost:8081/index.html");
  await app.locator("#homeBanners").getByRole("button", { name: title }).click({ timeout: 15_000 });
  await expect(app.locator("#startRequestBtn")).toHaveText("اختر رحلتك البحرية", { timeout: 15_000 });
  // The website keeps its home page for a minute.
  await expect(async () => {
    await page.goto("/");
    await expect(page.getByTestId("home-banners").getByRole("link", { name: title })).toHaveAttribute("href", "/ferries", { timeout: 2_000 });
  }).toPass({ timeout: 90_000, intervals: [5_000] });
  await page.goto("/admin/content");
  page.on("dialog", (dialog) => void dialog.accept());
  await row.getByRole("button", { name: "حذف" }).click();
  await expect(row).toHaveCount(0, { timeout: 15_000 });
  await context.close();
});
