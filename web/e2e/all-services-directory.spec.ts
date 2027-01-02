import { test, expect, type Page } from "@playwright/test";
import { nextUntil } from "./app-steps";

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
  await page.locator("#homeAllServicesBtn").click();
  await expect(page.locator(`.svc-card[data-id="${work.id}"]`)).toHaveCount(1);
  await expect(page.locator(`.svc-card[data-id="${work.serviceId}"]`)).toHaveCount(0);
  const checklist = page.waitForResponse(response => response.url().includes(`/visa-types/${work.id}/requirements/public`));
  await page.locator(`.svc-card[data-id="${work.id}"]`).click();
  expect((await checklist).ok()).toBeTruthy();
  await expect(page.locator("#needsMount")).toContainText("جواز");
  await page.getByRole("button", { name: "ابدأ الطلب", exact: true }).click();
  await nextUntil(page, "travelers");
  await expect(page.locator('[name="t_name_0"]')).toBeVisible();
  await expect(page.locator(".slot:visible").first()).toContainText("جواز");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
});

type AccountService = {
  id: string; code: string; name: string; category: string; basePrice: string;
  currency: string; pricingMode: "QUOTE" | "FIXED";
};

const ACCOUNT_HONEYMOON: AccountService = {
  id: "account-honeymoon", code: "SVC-PKG-HONEYMOON", name: "باقة شهر العسل للاختبار",
  category: "package", basePrice: "0", currency: "SAR", pricingMode: "QUOTE",
};
const INTAKE_REQUIRED_MESSAGE = "هذه الخدمة تتطلب التقديم عبر نموذجها ومراجعة السعر من الوكالة قبل تأكيد الطلب.";

// These account cases isolate the catalog/order contract. They never create a
// customer, consume a real coupon or write an order in the shared E2E database.
async function mockAccountNewOrder(page: Page, services: AccountService[], rejectQuote = false) {
  const submitted: { serviceId: string; couponCode?: string }[] = [];
  const coupons: { serviceId: string; code: string; orderAmount: number }[] = [];
  await page.route("**/api/customer-auth/me", route => route.fulfill({
    contentType: "application/json", body: JSON.stringify({ success: true, data: {
      id: "account-test", customerNo: "CUS-TEST", fullName: "عميل اختبار النماذج", phone: "+249900000001",
      email: null, passportNo: null, nationality: null, country: null, city: null, address: null,
    } }),
  }));
  await page.route("**/api/customer/overview", route => route.fulfill({
    contentType: "application/json", body: JSON.stringify({ success: true, data: {
      activeRequestsCount: 0, activeOrdersCount: 0, recentOrders: [], documentsCount: 0,
      ordersNeedingAttention: 0, availableCouponsCount: 0, latestUpdateAt: null,
    } }),
  }));
  await page.route("**/api/services/public", route => route.fulfill({
    contentType: "application/json", body: JSON.stringify({ success: true, data: { services, visaTypes: [] } }),
  }));
  await page.route("**/api/coupons/validate", route => {
    coupons.push(route.request().postDataJSON());
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ success: true, data: {
      discountType: "FIXED", discountValue: 20, discountAmount: 20, finalAmount: 180,
    } }) });
  });
  await page.route("**/api/customer/orders", route => {
    submitted.push(route.request().postDataJSON());
    return route.fulfill({
      status: rejectQuote ? 409 : 201, contentType: "application/json",
      body: JSON.stringify(rejectQuote
        ? { success: false, code: "SERVICE_REQUIRES_INTAKE", errors: { code: "SERVICE_REQUIRES_INTAKE" }, message: INTAKE_REQUIRED_MESSAGE }
        : { success: true, data: { orderNumber: "ORD-ACCOUNT-FIXED" } }),
    });
  });
  await page.goto("/account");
  const panel = page.getByTestId("new-order-panel");
  await expect(panel).toBeVisible({ timeout: 15_000 });
  return { panel, submitted, coupons };
}

test("the account sends quote services to their own form, keeping the selected travel package", async ({ page }) => {
  const routes = [
    { service: ACCOUNT_HONEYMOON, href: "/packages?package=SVC-PKG-HONEYMOON#book" },
    { service: { ...ACCOUNT_HONEYMOON, id: "account-family", code: "SVC-PKG-FAMILY", name: "باقة العائلة للاختبار", basePrice: "99999" }, href: "/packages?package=SVC-PKG-FAMILY#book" },
    { service: { ...ACCOUNT_HONEYMOON, id: "account-business", code: "SVC-PKG-BUSINESS", name: "باقة العمل للاختبار" }, href: "/packages?package=SVC-PKG-BUSINESS#book" },
    { service: { ...ACCOUNT_HONEYMOON, id: "account-hotel", code: "SVC-HOTEL", category: "hotel", name: "فنادق الاختبار" }, href: "/hotels" },
    { service: { ...ACCOUNT_HONEYMOON, id: "account-flight", code: "SVC-FLIGHT", category: "flight", name: "طيران الاختبار" }, href: "/flights" },
    { service: { ...ACCOUNT_HONEYMOON, id: "account-tasheel", code: "SVC-TASHEEL", category: "tasheel", name: "تساهيل الاختبار" }, href: "/services/tasheel" },
    { service: { ...ACCOUNT_HONEYMOON, id: "account-umrah", code: "SVC-UMRAH", category: "umrah", name: "عمرة الاختبار" }, href: "/umrah" },
    { service: { ...ACCOUNT_HONEYMOON, id: "account-visit", code: "SVC-FAMILY-VISIT", category: "family_visit", name: "زيارة الاختبار" }, href: "/visas/saudi-family-visit" },
  ];
  const { panel, submitted, coupons } = await mockAccountNewOrder(page, routes.map(item => item.service));
  for (const { service, href } of routes) {
    await panel.getByLabel("الخدمة", { exact: true }).selectOption(service.id);
    await expect(panel.locator(`option[value="${service.id}"]`)).toHaveText(`${service.name} — السعر بعد مراجعة الطلب`);
    await expect(panel.getByRole("link", { name: "متابعة إلى نموذج الخدمة", exact: true })).toHaveAttribute("href", href);
    await expect(panel.getByRole("button", { name: "إرسال الطلب", exact: true })).toHaveCount(0);
    await expect(panel.getByPlaceholder("أدخل الكود")).toHaveCount(0);
  }
  await page.route("**/api/services/public/packages", route => route.fulfill({
    contentType: "application/json", body: JSON.stringify({ success: true, data: [ACCOUNT_HONEYMOON] }),
  }));
  await page.route(`**/api/services/${ACCOUNT_HONEYMOON.id}/requirements/public`, route => route.fulfill({
    contentType: "application/json", body: JSON.stringify({ success: true, data: [] }),
  }));
  await panel.getByLabel("الخدمة", { exact: true }).selectOption(ACCOUNT_HONEYMOON.id);
  // A stale/scripted form submit must not create a financial order either.
  await panel.locator("form").evaluate(form => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const checklist = page.waitForResponse(response => response.url().includes(`/services/${ACCOUNT_HONEYMOON.id}/requirements/public`));
  await panel.getByRole("link", { name: "متابعة إلى نموذج الخدمة", exact: true }).click();
  await expect(page).toHaveURL(/\/packages\?package=SVC-PKG-HONEYMOON#book$/);
  expect((await checklist).ok()).toBeTruthy();
  await expect(page.locator("#book").getByTestId("intake-option-name")).toHaveText(ACCOUNT_HONEYMOON.name);
  expect(submitted).toEqual([]);
  expect(coupons).toEqual([]);
});

test("a service changed to quote after loading clears the account price preview and offers its form", async ({ page }) => {
  const { panel, submitted, coupons } = await mockAccountNewOrder(page, [{ ...ACCOUNT_HONEYMOON, pricingMode: "FIXED", basePrice: "200" }], true);
  await panel.getByLabel("الخدمة", { exact: true }).selectOption(ACCOUNT_HONEYMOON.id);
  await panel.getByPlaceholder("أدخل الكود").fill("TEST20");
  await panel.getByRole("button", { name: "تطبيق", exact: true }).click();
  await expect(panel).toContainText("تم تطبيق الكوبون بنجاح");
  await panel.getByRole("button", { name: "إرسال الطلب", exact: true }).click();
  await expect(panel.getByRole("alert")).toHaveText(INTAKE_REQUIRED_MESSAGE);
  await expect(panel.getByRole("link", { name: "متابعة إلى نموذج الخدمة", exact: true })).toHaveAttribute("href", "/packages?package=SVC-PKG-HONEYMOON#book");
  await expect(panel.getByRole("button", { name: "إرسال الطلب", exact: true })).toHaveCount(0);
  await expect(panel.getByPlaceholder("أدخل الكود")).toHaveCount(0);
  await expect(panel).not.toContainText("تم تطبيق الكوبون بنجاح");
  await expect(panel.locator(`option[value="${ACCOUNT_HONEYMOON.id}"]`)).toHaveText(`${ACCOUNT_HONEYMOON.name} — السعر بعد مراجعة الطلب`);
  await panel.locator("form").evaluate(form => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  // The confirmed price and the retry key go with the order (#217).
  expect(submitted).toEqual([{ serviceId: ACCOUNT_HONEYMOON.id, couponCode: "TEST20", quantity: 1, acceptedTotal: 200, acceptedCurrency: "SAR", submissionKey: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
  expect(coupons).toEqual([{ code: "TEST20", serviceId: ACCOUNT_HONEYMOON.id, orderAmount: 200 }]);
});

test("a fixed-price account service keeps its coupon and order flow", async ({ page }) => {
  const { panel, submitted, coupons } = await mockAccountNewOrder(page, [{ ...ACCOUNT_HONEYMOON, pricingMode: "FIXED", basePrice: "200" }]);
  await panel.getByLabel("الخدمة", { exact: true }).selectOption(ACCOUNT_HONEYMOON.id);
  await expect(panel.getByRole("link", { name: "متابعة إلى نموذج الخدمة", exact: true })).toHaveCount(0);
  await panel.getByPlaceholder("أدخل الكود").fill("TEST20");
  await panel.getByRole("button", { name: "تطبيق", exact: true }).click();
  await expect(panel).toContainText("تم تطبيق الكوبون بنجاح");
  await panel.getByRole("button", { name: "إرسال الطلب", exact: true }).click();
  await expect(panel).toContainText("تم إنشاء طلبك رقم ORD-ACCOUNT-FIXED بنجاح");
  await expect(panel.getByLabel("الخدمة", { exact: true })).toHaveValue("");
  // The confirmed price and the retry key go with the order (#217).
  expect(submitted).toEqual([{ serviceId: ACCOUNT_HONEYMOON.id, couponCode: "TEST20", quantity: 1, acceptedTotal: 200, acceptedCurrency: "SAR", submissionKey: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
  expect(coupons).toEqual([{ code: "TEST20", serviceId: ACCOUNT_HONEYMOON.id, orderAmount: 200 }]);
});
