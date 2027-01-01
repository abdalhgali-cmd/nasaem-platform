import path from "node:path";
import { expect, test } from "@playwright/test";
import { webCount, webNext } from "./app-steps";
import { loginAsSeededAdmin } from "./helpers";

// Umrah on the website with two guarantors (owner brief 2026-12-13): each
// pilgrim names a guarantor, at most seven per guarantor (the form says so
// and will not continue), one residence permit per guarantor, the phone
// numbers reach the server and the staff panel shows who sponsors whom.
// Synthetic package, people, numbers and files.

const BACKEND = process.env.E2E_BACKEND_URL || "http://localhost:5000";
const FIXTURE = path.join(__dirname, "fixtures", "sample-document.png");

test("two guarantors: the 7-per-guarantor limit in the form, one permit each, stored on the request and shown to staff", async ({ page }) => {
  test.setTimeout(120_000);
  await loginAsSeededAdmin(page);
  const admin = page.request;
  const stamp = `${Date.now()}`.slice(-8);
  const code = `E2E-UMRAH-GUAR-${stamp}`;
  const packageName = `باقة ضامنين E2E ${stamp}`;
  const customer = `عميل ضامنين ${stamp}`;
  const pkg = await admin.post(`${BACKEND}/api/services`, {
    data: { code, name: packageName, category: "UMRAH_PACKAGE", basePrice: 100, currency: "SAR", active: true, pricingMode: "FIXED", priceUnit: "PER_TRAVELER", features: ["KIND: VISA_ONLY"] },
  });
  expect(pkg.ok(), await pkg.text()).toBeTruthy();
  const packageId = (await pkg.json()).data.id as string;
  try {
    await page.goto(`/umrah?package=${code}`);
    await expect(page.getByRole("heading", { name: "اختر الباقة", exact: true })).toBeVisible({ timeout: 15_000 });
    await page.locator("button").filter({ hasText: packageName }).click();
    await page.getByRole("button", { name: "التالي" }).click();

    await webCount(page, 8);
    await webNext(page);
    for (let i = 0; i < 8; i += 1) await page.getByPlaceholder(`اسم المسافر ${i + 1}`).fill(`معتمر ${i + 1} ${stamp}`);
    await webNext(page);
    await page.getByPlaceholder("اسمك الكامل").fill(customer);
    await page.getByPlaceholder("+249 9XX XXX XXX").fill(`+2499${stamp}`);
    await page.getByTestId("umrah-guarantor-phone").fill("+966 50 111 2222");
    // Eight pilgrims need a second guarantor: the form says so and waits.
    await expect(page.getByTestId("umrah-guarantor-assignment-error")).toBeVisible();
    await expect(page.getByRole("button", { name: "التالي" })).toBeDisabled();
    await page.getByTestId("umrah-guarantor-add").click();
    await expect(page.getByRole("button", { name: "التالي" })).toBeDisabled();
    await expect(page.getByTestId("umrah-guarantor-name-0")).toHaveCount(0);
    await page.getByTestId("umrah-guarantor-phone-1").fill("+966501112223");
    // The seven already entered stay with the first one; the eighth is offered to the new one.
    await expect(page.getByTestId("traveler-guarantor-6")).toHaveValue("0");
    await expect(page.getByTestId("traveler-guarantor-7")).toHaveValue("1");

    for (let i = 0; i < 8; i += 1) await page.getByTestId(`traveler-guarantor-${i}`).selectOption("0");
    // Eight on one guarantor: the form says what to do and does not continue.
    await expect(page.getByTestId("umrah-guarantor-assignment-error")).toContainText("لا يمكن ربط أكثر من 7 معتمرين بضامن واحد");
    await expect(page.getByTestId("umrah-guarantor-counts")).toContainText("الضامن 1: 8 من 7 معتمرين");
    await page.getByTestId("traveler-guarantor-7").selectOption("1");
    await expect(page.getByTestId("umrah-guarantor-assignment-error")).toHaveCount(0);
    await expect(page.getByTestId("umrah-guarantor-counts")).toContainText("الضامن 2: 1 من 7 معتمرين");

    await webNext(page);
    // Eight passports + one residence permit per guarantor.
    await expect(page.getByText("إقامة الضامن — الضامن 1").first()).toBeVisible();
    await expect(page.getByText("إقامة الضامن — الضامن 2").first()).toBeVisible();
    for (let i = 0; i < 10; i += 1) {
      await page.locator('label:has-text("اختر ملفًا") input[type="file"]').first().setInputFiles(FIXTURE);
      await expect(page.locator('[data-testid="draft-doc"][data-status="uploaded"]')).toHaveCount(i + 1, { timeout: 15_000 });
    }
    await page.getByRole("button", { name: "التالي" }).click();

    await expect(page.getByTestId("review-guarantor-0")).toContainText("+966 50 111 2222");
    await expect(page.getByTestId("review-guarantor-0")).toContainText("7 معتمرين");
    await expect(page.getByTestId("review-guarantor-1")).toContainText("1 معتمرين");
    await page.getByTestId("confirm-fixed-total").check();
    const submitted = page.waitForResponse((r) => (r.url().endsWith("/api/contact-requests") || r.url().endsWith("/api/intake-drafts/current/submit")) && r.request().method() === "POST");
    await page.getByRole("button", { name: "تأكيد ومتابعة إلى الدفع" }).click();
    const response = await submitted;
    expect(response.status(), await response.text()).toBe(201);
    const requestId = (await response.json()).data.id as string;

    const detail = (await (await admin.get(`${BACKEND}/api/contact-requests/${requestId}`)).json()).data;
    expect(detail.guarantors.map((g: { phone: string }) => g.phone.replace(/\s/g, ""))).toEqual(["+966501112222", "+966501112223"]);
    const [first, second] = detail.guarantors as Array<{ id: string }>;
    expect(detail.travelers.filter((t: { guarantorId: string }) => t.guarantorId === first.id)).toHaveLength(7);
    expect(detail.travelers.filter((t: { guarantorId: string }) => t.guarantorId === second.id)).toHaveLength(1);
    const permits = (detail.documents as Array<{ guarantorId: string | null; supersededAt: string | null; label: string }>).filter((d) => d.label.startsWith("إقامة الضامن"));
    expect(permits.map((d) => d.guarantorId).sort()).toEqual([first.id, second.id].sort());

    // Staff see both guarantors with their pilgrim counts and can move a pilgrim.
    await page.goto(`/admin/cases?requestId=${requestId}&tab=umrah`);
    await expect(page.locator("#umrah-workspace")).toBeVisible({ timeout: 20_000 });
    const list = page.getByTestId("umrah-guarantors-list");
    await expect(list.locator(`[data-guarantor="${first.id}"]`)).toContainText("7 من 7 معتمرين");
    await expect(list.locator(`[data-guarantor="${second.id}"]`)).toContainText("1 من 7 معتمرين");
    await page.getByTestId("umrah-guarantors-edit").click();
    const form = page.getByTestId("umrah-guarantors-form");
    for (const i of [0, 1]) {
      await form.getByLabel("الاسم").nth(i).fill(`ضامن اختبار ${i}`);
      await form.getByLabel("رقم الإقامة").nth(i).fill(`2${i + 1}${stamp}`);
      await form.getByLabel("تاريخ الانتهاء").nth(i).fill(new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10));
    }
    const lastPilgrim = form.getByRole("combobox").last();
    await lastPilgrim.selectOption("0");
    await expect(form.getByRole("alert")).toContainText("لا يمكن ربط أكثر من 7 معتمرين");
    await expect(page.getByTestId("umrah-guarantors-save")).toBeDisabled();
    await lastPilgrim.selectOption("1");
    const firstPilgrim = form.getByRole("combobox").first();
    await firstPilgrim.selectOption("1");
    const saved = page.waitForResponse((r) => r.url().includes(`/contact-requests/${requestId}/umrah/guarantors`) && r.request().method() === "PUT");
    await page.getByTestId("umrah-guarantors-save").click();
    expect((await saved).status()).toBe(200);
    await expect(list.locator(`[data-guarantor="${first.id}"]`)).toContainText("6 من 7 معتمرين");
    await expect(list.locator(`[data-guarantor="${second.id}"]`)).toContainText("2 من 7 معتمرين");
  } finally {
    await admin.patch(`${BACKEND}/api/services/${packageId}`, { data: { active: false } }).catch(() => undefined);
  }
});
