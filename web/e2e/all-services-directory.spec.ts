import { test, expect } from "@playwright/test";

const API = process.env.E2E_API_URL || "http://localhost:5000/api";
const APP = process.env.E2E_APP_URL || "http://localhost:8081";
test("the website directory opens each published service through its own route", async ({ page }) => {
  await page.goto("/services");
  for (const href of ["/umrah", "/visas/egypt-security-approval", "/flights", "/ferries", "/hotels", "/visas/saudi-family-visit", "/services/work-visa", "/services/intl-visa", "/services/tasheel"]) {
    await expect(page.locator(`#services a[href="${href}"]`)).toHaveCount(1);
  }
  for (const code of ["SVC-PKG-FAMILY", "SVC-PKG-HONEYMOON", "SVC-PKG-BUSINESS"]) {
    await expect(page.locator(`#services a[href="/packages?package=${code}#book"]`)).toHaveCount(1);
  }
  const hrefs = await page.locator("#services a").evaluateAll(nodes => nodes.map(node => node.getAttribute("href")));
  expect(new Set(hrefs).size).toBe(hrefs.length);
});

test("a travel package keeps its service and case questions outside the Umrah flow", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const packages = (await (await page.request.get(`${API}/services/public/packages`)).json()).data;
  const selected = packages.find((item: { code: string }) => item.code === "SVC-PKG-FAMILY");
  expect(selected).toBeTruthy();
  const checklistResponse = await page.request.get(`${API}/services/${selected.id}/requirements/public`);
  expect(checklistResponse.ok()).toBeTruthy();
  const requirements = (await checklistResponse.json()).data as Array<{ id: string; attachmentType?: string }>;

  await page.goto("/services");
  const checklist = page.waitForResponse(response => response.url().includes(`/services/${selected.id}/requirements/public`));
  await page.locator('#services a[href="/packages?package=SVC-PKG-FAMILY#book"]').click();
  await expect(page).toHaveURL(/\/packages\?package=SVC-PKG-FAMILY#book$/);
  expect((await checklist).ok()).toBeTruthy();
  const wizard = page.locator("#book");
  const generalPackages = packages.filter((item: { category: string; code: string }) => item.category.toLowerCase() === "package" && !item.code.startsWith("SVC-UMRAH-"));
  await expect(wizard.getByTestId("intake-option-name")).toHaveCount(generalPackages.length);
  await expect(wizard.getByRole("button", { name: "التالي", exact: true })).toBeEnabled();
  await wizard.getByRole("button", { name: "التالي", exact: true }).click();
  await wizard.getByPlaceholder("اسمك الكامل").fill("TEST عميل باقة سفر");
  await wizard.locator('input[type="tel"]').first().fill("0900000001");
  await wizard.getByRole("button", { name: "التالي", exact: true }).click();
  // Dates belong to the package's published questions, without a second,
  // optional travel-date field or any Umrah guarantor requirements.
  await expect(wizard.getByTestId("wizard-travel-date")).toHaveCount(0);
  await wizard.locator('input[type="number"]').fill("2");
  await wizard.getByRole("button", { name: "التالي", exact: true }).click();
  await wizard.getByPlaceholder("اسم المسافر 1", { exact: true }).fill("TEST مسافر أول");
  await wizard.getByPlaceholder("اسم المسافر 2", { exact: true }).fill("TEST مسافر ثان");
  await wizard.getByRole("button", { name: "التالي", exact: true }).click();
  for (const [key, value] of [["package_destination", "TEST القاهرة"], ["package_start_date", "2027-06-01"], ["package_return_date", "2027-06-08"]]) {
    const requirement = requirements.find(item => item.attachmentType === key);
    expect(requirement, key).toBeTruthy();
    await wizard.locator(`#answer-${requirement!.id}`).fill(value);
  }
  await expect(wizard.getByTestId("umrah-guarantor-phone")).toHaveCount(0);
  await expect(wizard.getByTestId("wizard-travel-date")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test("travel package cards and choices honor quote mode and exclude unpublished options", async ({ page }) => {
  const base = { description: null, basePrice: "1234567", currency: "USD", priceSdg: 999999999, fxRateToSdg: 810, pricingMode: "QUOTE", priceUnit: "PER_REQUEST", features: [], iconKey: null, imageKey: null, processingTime: null };
  await page.route("**/api/services/public/packages", route => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ success: true, data: [
      { ...base, id: "travel-published", code: "SVC-PKG-TEST", name: "TEST باقة سفر منشورة", category: "package", active: true },
      { ...base, id: "travel-hidden", code: "SVC-PKG-HIDDEN", name: "TEST باقة موقوفة", category: "package", active: false },
      { ...base, id: "umrah-only", code: "SVC-UMRAH-TEST", name: "TEST باقة عمرة", category: "UMRAH_PACKAGE", active: true },
    ] }),
  }));
  await page.route("**/api/services/travel-published/requirements/public", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ success: true, data: [] }) }));
  await page.goto("/packages?package=SVC-PKG-TEST#book");
  await expect(page.getByTestId("travel-package-card")).toHaveCount(1);
  await expect(page.getByTestId("travel-package-card")).toHaveAttribute("data-service-code", "SVC-PKG-TEST");
  await expect(page.getByTestId("travel-package-card")).toContainText("السعر بعد مراجعة الطلب");
  await expect(page.getByTestId("travel-package-card")).not.toContainText("1,234,567");
  await expect(page.locator("#book").getByTestId("intake-option-name")).toHaveCount(1);
  await expect(page.locator("#book").getByTestId("package-option-details")).toContainText("السعر بعد مراجعة الطلب");
  await expect(page.locator("#book").getByTestId("package-option-details")).not.toContainText("1,234,567");
  await expect(page.locator("#book").getByRole("button", { name: "التالي", exact: true })).toBeEnabled();
});

test("an unpublished hotel service cannot accept a request through its direct page", async ({ page }) => {
  await page.route("**/api/services/public", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ success: true, data: { services: [], visaTypes: [] } }) }));
  await page.goto("/hotels");
  await expect(page.getByText("خدمة الفنادق غير متاحة للطلب حاليًا.")).toBeVisible();
  await expect(page.getByRole("button", { name: "إرسال طلب الفندق", exact: true })).toBeDisabled();
});

test("Tasheel is found in the service catalog rather than the Umrah packages", async ({ page }) => {
  await page.goto("/services/tasheel");
  await expect(page.getByRole("heading", { name: "الخدمة المختارة", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("intake-option-name")).toHaveCount(1);
  await expect(page.getByTestId("intake-option-name")).toContainText("تساهيل");
  await page.getByRole("button", { name: "التالي", exact: true }).click();
  await expect(page.getByPlaceholder("اسمك الكامل")).toBeVisible();
  await page.getByPlaceholder("اسمك الكامل").fill("TEST موعد تجريبي");
  await page.locator('input[type="tel"]').first().fill("0900000001");
  await page.getByRole("button", { name: "التالي", exact: true }).click();
  await expect(page.getByRole("heading", { name: "بيانات المتقدمين", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "التالي", exact: true })).toBeDisabled();
  await page.locator('input[type="number"]').fill("2");
  await page.getByPlaceholder("اسم المسافر 1", { exact: true }).fill("TEST متقدم أول");
  await page.getByPlaceholder("اسم المسافر 2", { exact: true }).fill("TEST متقدم ثان");
  await page.getByRole("button", { name: "التالي", exact: true }).click();
  const catalog = (await (await page.request.get(`${API}/services/public`)).json()).data;
  const service = catalog.services.find((item: { code: string }) => item.code === "SVC-TASHEEL");
  const requirements = (await (await page.request.get(`${API}/services/${service.id}/requirements/public`)).json()).data;
  await expect(page.getByRole("button", { name: "التالي", exact: true })).toBeDisabled();
  for (const requirement of requirements.filter((r: { attachmentType: string; required: boolean }) => r.required && r.attachmentType?.startsWith("tasheel_"))) {
    const input = page.locator(`#answer-${requirement.id}`);
    if (requirement.type === "SELECT") await input.selectOption("FAMILY_VISIT");
    else await input.fill(requirement.attachmentType === "tasheel_center_city" ? "TEST القاهرة" : "TEST مصر");
  }
  await expect(page.getByRole("button", { name: "التالي", exact: true })).toBeEnabled();
  // A preferred date is optional and does not confirm an appointment.
  await page.getByRole("button", { name: "التالي", exact: true }).click();
  await expect(page.getByText("TEST متقدم ثان", { exact: false }).first()).toBeVisible();
});

test("a work-visa service page loads the linked VisaType checklist", async ({ page }) => {
  const catalog = (await (await page.request.get(`${API}/services/public`)).json()).data;
  const work = catalog.visaTypes.find((item: { code: string }) => item.code === "VISA-WORK");
  const checklist = page.waitForResponse(response => response.url().includes(`/visa-types/${work.id}/requirements/public`));
  await page.goto("/services/work-visa");
  expect((await checklist).ok()).toBeTruthy();
  await expect(page.locator("main").getByText("عقد العمل").first()).toBeVisible();
});

test("the app directory uses the VisaType once and opens its passport checklist at phone width", async ({ page }) => {
  const catalog = (await (await page.request.get(`${API}/services/public`)).json()).data;
  const work = catalog.visaTypes.find((item: { code: string }) => item.code === "VISA-WORK");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${APP}/index.html`);
  const guest = page.locator("#continueAsGuest");
  await guest.or(page.locator(".hc-top")).first().waitFor();
  if (await guest.isVisible()) await guest.click();
  await page.locator('[data-tab="services"]').click();
  await expect(page.locator(`.svc-card[data-id="${work.id}"]`)).toHaveCount(1);
  await expect(page.locator(`.svc-card[data-id="${work.serviceId}"]`)).toHaveCount(0);
  const checklist = page.waitForResponse(response => response.url().includes(`/visa-types/${work.id}/requirements/public`));
  await page.locator(`.svc-card[data-id="${work.id}"]`).click();
  expect((await checklist).ok()).toBeTruthy();
  await page.getByRole("button", { name: "راجع المتطلبات وابدأ الطلب", exact: true }).click();
  await expect(page.locator('[name="t_name_0"]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
});
