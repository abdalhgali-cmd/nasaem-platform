import { test, expect } from "@playwright/test";
import { loginAsSeededAdmin } from "./helpers";

// The agency's holidays: saved from the settings page, read back from the
// server after a reload. The calendar is restored afterwards.
const BACKEND = "http://localhost:5000";
const headers = { Origin: "http://localhost:3000" };

test("an administrator adds an official holiday and it survives a reload", async ({ page }) => {
  await loginAsSeededAdmin(page);
  const before = (await (await page.request.get(`${BACKEND}/api/working-calendar`)).json()).data.settings;
  try {
    await page.goto("/admin/settings");
    const card = page.getByTestId("working-calendar");
    await expect(card.getByLabel("الجمعة")).toBeChecked();
    await card.getByLabel("تاريخ العطلة").fill("2027-03-20");
    await card.getByLabel("اسم العطلة").fill("عطلة اختبار");
    await card.getByRole("button", { name: "إضافة" }).click();
    await card.getByRole("button", { name: "حفظ التقويم" }).click();
    await expect(card.getByRole("status")).toContainText("حُفظ تقويم العمل");
    await page.reload();
    await expect(page.getByTestId("working-calendar")).toContainText("عطلة اختبار");
  } finally {
    await page.request.put(`${BACKEND}/api/working-calendar`, { headers, data: before });
  }
});
