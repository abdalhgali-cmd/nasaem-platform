import { expect, test } from "@playwright/test";
import { assertNoHorizontalOverflow, loginAsSeededAdmin } from "./helpers";
import { a11yProblems } from "./support/a11y";

// The staff desk (owner's UX brief 2026-12-23): the list keeps its filters and
// its place, common filters are one press, and a case shows its money and its
// conversation in their own tabs. Synthetic data, real backend.
const BACKEND = "http://localhost:5000";

test("cases: «/» searches, a filter is saved and applied, and «رجوع» returns to the same list", async ({ page }) => {
  await loginAsSeededAdmin(page);
  const stamp = `${Date.now()}`.slice(-8);
  const name = `TEST-UX ملف ${stamp}`;
  const made = await page.request.post(`${BACKEND}/api/contact-requests`, { data: { name, phone: `2499${stamp}`, service: "اختبار الواجهة", message: "TEST-UX" } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const id = (await made.json()).data.id as string;
  await page.goto("/admin/cases");
  await expect(page.getByRole("button", { name: new RegExp(name) })).toBeVisible({ timeout: 15_000 });

  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox").or(page.locator('input[type="search"], input[placeholder*="بحث"], input[aria-label*="بحث"]')).first()).toBeFocused();
  await page.keyboard.type(name);
  await expect(page.getByRole("button", { name: /TEST-UX ملف/ })).toHaveCount(1, { timeout: 15_000 });
  // What was searched for (a name, a phone) is never in the address.
  expect(decodeURIComponent(page.url())).not.toContain(stamp);

  await page.getByTestId("case-payment-filter").selectOption("CONFIRMED");
  await expect(page).toHaveURL(/payment=CONFIRMED/);
  const saved = page.getByTestId("saved-filters");
  await saved.getByRole("button", { name: "احفظ هذه التصفية" }).click();
  await saved.getByLabel("اسم التصفية").fill("مؤكدة الدفع");
  await saved.getByRole("button", { name: "حفظ", exact: true }).click();
  await saved.getByRole("button", { name: "مسح التصفية" }).click();
  await expect(page.getByTestId("case-payment-filter")).toHaveValue("ALL");
  await saved.getByRole("button", { name: "مؤكدة الدفع", exact: true }).click();
  await expect(page.getByTestId("case-payment-filter")).toHaveValue("CONFIRMED");
  // Kept after a reload, for this employee in this browser; no customer data in it.
  await page.reload();
  await expect(page.getByTestId("case-payment-filter")).toHaveValue("CONFIRMED", { timeout: 15_000 });
  await expect(saved.getByRole("button", { name: "مؤكدة الدفع", exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(stamp);

  await saved.getByRole("button", { name: "مسح التصفية" }).click();
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(new RegExp(`requestId=${id}`));
  const tabs = page.getByRole("group", { name: "أقسام الملف" });
  for (const tab of ["السعر والدفع", "محادثة العميل", "نظرة عامة"]) {
    await tabs.getByRole("button", { name: tab }).click();
    await expect(tabs.getByRole("button", { name: tab })).toHaveAttribute("aria-pressed", "true");
  }
  expect(await a11yProblems(page)).toEqual([]);
  // A refresh, or a link to a section, opens that section.
  await tabs.getByRole("button", { name: "السعر والدفع" }).click();
  await expect(page).toHaveURL(/tab=money/);
  await page.reload();
  await expect(tabs.getByRole("button", { name: "السعر والدفع" })).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  await page.getByTestId("case-back").click();
  await expect(page.getByRole("button", { name: new RegExp(name) })).toBeVisible();
  await expect(page).not.toHaveURL(/requestId=/);
});

for (const path of ["/admin/operations", "/admin/workboard", "/admin/cases", "/admin/egypt", "/admin/payment-review"]) {
  test(`${path}: every control has a name and readable text`, async ({ page }) => {
    await loginAsSeededAdmin(page);
    await page.goto(path, { waitUntil: "networkidle" });
    expect(await a11yProblems(page)).toEqual([]);
  });
}

test("staff pages fit a phone", async ({ browser, page }) => {
  test.setTimeout(120_000);
  await loginAsSeededAdmin(page);
  const phone = await browser.newContext({ viewport: { width: 393, height: 727 }, isMobile: true, hasTouch: true, locale: "ar", baseURL: "http://localhost:3000", storageState: await page.context().storageState() });
  const small = await phone.newPage();
  for (const path of ["", "/workboard", "/cases", "/payment-review", "/invoices", "/support", "/umrah", "/umrah/groups", "/egypt", "/ferries", "/services", "/visas", "/service-prices", "/users"]) {
    await small.goto(`/admin${path}`, { waitUntil: "networkidle" });
    await expect(small.locator("h1, h2").first()).toBeVisible({ timeout: 15_000 });
    expect.soft(await assertNoHorizontalOverflow(small), path || "/admin").toBeLessThanOrEqual(1);
  }
  await phone.close();
});
