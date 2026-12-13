import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";

// Website registration against the real backend, in a browser that drops the
// API's cross-site session cookie (production: nasaem-alharamain.com calls the
// API on another domain, and many browsers block that cookie). Before the fix
// registration succeeded but /account found no session and sent the customer
// back to the login page.

const BACKEND = "http://localhost:5000";

async function blockApiCookies(context: BrowserContext) {
  // route.fetch() writes Set-Cookie into the context's jar itself, so the
  // session cookie is removed after every API response: the browser never
  // holds it, exactly like a browser that blocks third-party cookies.
  await context.route(`${BACKEND}/api/**`, async (route) => {
    try {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      delete headers["set-cookie"];
      const body = await response.body();
      await context.clearCookies({ name: "customerAccessToken" });
      await route.fulfill({ status: response.status(), headers, body });
    } catch {
      // The test already finished while the account page was still loading
      // its panels in the background; nothing left to answer.
    }
  });
}

function uniquePhone() {
  return `+2499${`${Date.now()}`.slice(-8)}`;
}

async function register(page: import("@playwright/test").Page, name: string, phone: string) {
  await page.goto("/account/register");
  await page.locator("#fullName").fill(name);
  await page.locator("#phone").fill(phone);
  await page.locator("#password").fill("Test@12345");
}

test.describe("website registration signs the customer in", () => {
  // Background requests of the account page can outlive a test: stop routing
  // them before the context closes.
  test.afterEach(async ({ context }) => {
    await context.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("register → straight into the account, without the API cookie; one request for a double click; network failure keeps the session; logout ends it", async ({ page, context }) => {
    // This scenario includes registration, two reloads, an offline/retry cycle
    // and logout. Cold Next.js route compilation counts toward the same budget.
    test.setTimeout(60_000);
    await blockApiCookies(context);
    const phone = uniquePhone();
    const name = `عميل تسجيل ${phone.slice(-6)}`;
    await register(page, name, phone);

    let registrations = 0;
    page.on("request", (req) => {
      if (req.url().endsWith("/api/customer-auth/register") && req.method() === "POST") registrations += 1;
    });
    await page.getByRole("button", { name: "إنشاء الحساب" }).dblclick();

    await expect(page).toHaveURL(/\/account$/, { timeout: 15_000 });
    await expect(page.getByRole("heading", { name })).toBeVisible({ timeout: 15_000 });
    expect(registrations, "a double click sends one registration").toBe(1);
    expect((await context.cookies(BACKEND)).some((c) => c.name === "customerAccessToken"), "the cookie really was blocked").toBe(false);

    // A reload keeps the customer signed in.
    await page.reload();
    await expect(page.getByRole("heading", { name })).toBeVisible({ timeout: 15_000 });

    // Network failure on the account page: the customer stays, with a retry
    // (only a 401 means «sign in again»).
    await context.route(`${BACKEND}/api/customer-auth/me`, (route) => route.abort("internetdisconnected"));
    await page.reload();
    await expect(page.getByTestId("account-load-error")).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/account$/);
    await context.unroute(`${BACKEND}/api/customer-auth/me`);
    await page.getByRole("button", { name: "إعادة المحاولة" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "تسجيل الخروج" }).click();
    await expect(page).toHaveURL(/\/account\/login/);
    await page.goto("/account");
    await expect(page).toHaveURL(/\/account\/login/, { timeout: 15_000 });
  });

  test("an existing phone: no second account, a direct link to sign in with that number", async ({ page, context }) => {
    await blockApiCookies(context);
    const phone = uniquePhone();
    const created = await page.request.post(`${BACKEND}/api/customer-auth/register`, {
      data: { fullName: "عميل موجود", phone, password: "Test@12345" },
    });
    expect(created.status()).toBe(201);

    await register(page, "عميل مكرر", phone);
    await page.getByRole("button", { name: "إنشاء الحساب" }).click();
    await expect(page.getByTestId("auth-error")).toContainText("مستخدم بالفعل");
    await page.getByTestId("existing-account-login").click();
    await expect(page).toHaveURL(/\/account\/login\?identifier=/);
    await expect(page.locator("#identifier")).toHaveValue(phone);
    await page.locator("#password").fill("Test@12345");
    await page.getByRole("button", { name: "تسجيل الدخول" }).click();
    await expect(page.getByRole("heading", { name: "عميل موجود" })).toBeVisible({ timeout: 15_000 });
  });

  test("a session the server no longer accepts goes to sign-in with a notice", async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("nasaem.customer.token.v1", "not-a-valid-token"));
    await page.goto("/account");
    await expect(page).toHaveURL(/\/account\/login\?expired=1/, { timeout: 15_000 });
    await expect(page.getByText("انتهت جلستك")).toBeVisible();
  });
});

// BE-01: mocked account/catalog only; no customer or financial data is sent
// to a real service. Backend tests separately verify persistence and locking.
const CHECKOUT_SERVICE = {
  id: "be01-service", code: "SVC-TASHEEL", category: "tasheel", name: "خدمة اختبار",
  pricingMode: "FIXED", basePrice: "200", currency: "SAR",
};

async function mockCheckout(page: Page, catalog: () => typeof CHECKOUT_SERVICE, submit: (route: Route) => Promise<void>) {
  await page.route("**/api/customer-auth/me", (route) => route.fulfill({ json: { success: true, data: {
    id: "be01-customer", customerNo: "BE01", fullName: "عميل تجريبي", phone: null,
  } } }));
  await page.route("**/api/customer/overview", (route) => route.fulfill({ json: { success: true, data: {
    activeRequestsCount: 0, activeOrdersCount: 0, recentOrders: [], documentsCount: 0,
    ordersNeedingAttention: 0, availableCouponsCount: 0, latestUpdateAt: null,
  } } }));
  await page.route("**/api/services/public", (route) => route.fulfill({ json: { success: true, data: { services: [catalog()], visaTypes: [] } } }));
  await page.route("**/api/customer/orders", submit);
  await page.goto("/account");
  const panel = page.getByTestId("new-order-panel");
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await panel.getByLabel("الخدمة", { exact: true }).selectOption(CHECKOUT_SERVICE.id);
  return panel;
}

test.describe("BE-01 account checkout", () => {
  test("QUOTE offers intake without an order or coupon request", async ({ page }) => {
    let orders = 0;
    let coupons = 0;
    await page.route("**/api/coupons/validate", async (route) => { coupons += 1; await route.fulfill({ json: {} }); });
    const panel = await mockCheckout(page, () => ({ ...CHECKOUT_SERVICE, pricingMode: "QUOTE" }), async (route) => {
      orders += 1; await route.fulfill({ json: {} });
    });
    await expect(panel.getByRole("link", { name: "متابعة إلى نموذج الخدمة" })).toHaveAttribute("href", "/services/tasheel");
    await expect(panel.getByPlaceholder("أدخل الكود")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "إرسال الطلب", exact: true })).toHaveCount(0);
    await panel.locator("form").evaluate((form) => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(orders).toBe(0);
    expect(coupons).toBe(0);
  });

  test("lost response and changed catalog reload reuse the exact pending payload; success starts a fresh intent", async ({ page }) => {
    const submitted: Array<Record<string, unknown>> = [];
    let service = { ...CHECKOUT_SERVICE };
    const panel = await mockCheckout(page, () => service, async (route) => {
      submitted.push(route.request().postDataJSON());
      if (submitted.length === 1) return route.abort("connectionreset");
      await route.fulfill({ status: 200, json: { success: true, data: { orderNumber: "BE01-EXISTING" } } });
    });
    await panel.getByPlaceholder("أدخل الكود").fill(" test20 ");
    await panel.getByRole("button", { name: "إرسال الطلب", exact: true }).click();
    await expect(panel.getByRole("alert")).toBeVisible();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({ serviceId: CHECKOUT_SERVICE.id, quantity: 1, couponCode: "TEST20", acceptedTotal: 200, acceptedCurrency: "SAR" });
    expect(submitted[0].submissionKey).toMatch(/^[a-f0-9-]{36}$/);
    service = { ...service, basePrice: "250", currency: "USD" };
    await page.reload();
    await expect(panel.getByLabel("الخدمة", { exact: true })).toBeDisabled();
    await expect(panel.getByRole("status")).toContainText(/(?:200|٢٠٠) SAR/);
    await expect(panel.getByPlaceholder("أدخل الكود")).toHaveCount(0);
    await panel.getByRole("button", { name: "التحقق من الطلب السابق", exact: true }).click();
    await expect(panel).toContainText("تم إنشاء طلبك رقم BE01-EXISTING بنجاح");
    expect(submitted).toHaveLength(2);
    expect(submitted[1]).toEqual(submitted[0]);
    await panel.getByLabel("الخدمة", { exact: true }).selectOption(CHECKOUT_SERVICE.id);
    await panel.getByPlaceholder("أدخل الكود").fill("TEST20");
    await panel.getByRole("button", { name: "إرسال الطلب", exact: true }).click();
    await expect.poll(() => submitted.length).toBe(3);
    expect(submitted[2].submissionKey).not.toBe(submitted[0].submissionKey);
    expect(submitted[2]).toMatchObject({ acceptedTotal: 250, acceptedCurrency: "USD" });
  });

  test("an unresolved order can be reconciled after its catalog changes to QUOTE", async ({ page }) => {
    let service = { ...CHECKOUT_SERVICE };
    const submitted: Array<Record<string, unknown>> = [];
    const panel = await mockCheckout(page, () => service, async (route) => {
      submitted.push(route.request().postDataJSON());
      if (submitted.length === 1) return route.abort("connectionreset");
      await route.fulfill({ status: 200, json: { success: true, data: { orderNumber: "BE01-BEFORE-QUOTE" } } });
    });
    await panel.getByRole("button", { name: "إرسال الطلب", exact: true }).click();
    await expect(panel.getByRole("alert")).toBeVisible();
    service = { ...service, pricingMode: "QUOTE" };
    await page.reload();
    await expect(panel.getByLabel("الخدمة", { exact: true })).toBeDisabled();
    await expect(panel.getByRole("link", { name: "متابعة إلى نموذج الخدمة" })).toHaveCount(0);
    await panel.getByRole("button", { name: "التحقق من الطلب السابق", exact: true }).click();
    await expect(panel).toContainText("BE01-BEFORE-QUOTE");
    expect(submitted).toHaveLength(2);
    expect(submitted[1]).toEqual(submitted[0]);
  });

  test("price conflict refreshes the catalog and requires another explicit submit", async ({ page }) => {
    let service = { ...CHECKOUT_SERVICE };
    const submitted: Array<Record<string, unknown>> = [];
    const panel = await mockCheckout(page, () => service, async (route) => {
      submitted.push(route.request().postDataJSON());
      if (submitted.length === 1) {
        service = { ...service, basePrice: "250" };
        await route.fulfill({ status: 409, json: { success: false, errors: { code: "PRICE_CHANGED" }, message: "تغير السعر؛ راجع السعر الجديد" } });
      } else {
        await route.fulfill({ status: 201, json: { success: true, data: { orderNumber: "BE01-NEW-PRICE" } } });
      }
    });
    await panel.getByRole("button", { name: "إرسال الطلب", exact: true }).click();
    await expect(panel.getByRole("alert")).toHaveText("تغير السعر؛ راجع السعر الجديد");
    await expect(panel.locator(`option[value="${CHECKOUT_SERVICE.id}"]`)).toContainText(/250|٢٥٠/);
    expect(submitted).toHaveLength(1);
    await panel.getByRole("button", { name: "إرسال الطلب", exact: true }).click();
    await expect(panel).toContainText("BE01-NEW-PRICE");
    expect(submitted[1].acceptedTotal).toBe(250);
    expect(submitted[1].submissionKey).not.toBe(submitted[0].submissionKey);
  });

  test("mode conflict clears the coupon preview and offers intake without resubmitting", async ({ page }) => {
    let service = { ...CHECKOUT_SERVICE };
    let orders = 0;
    await page.route("**/api/coupons/validate", (route) => route.fulfill({ json: { success: true, data: {
      discountType: "FIXED", discountValue: 20, discountAmount: 20, finalAmount: 180,
    } } }));
    const panel = await mockCheckout(page, () => service, async (route) => {
      orders += 1;
      service = { ...service, pricingMode: "QUOTE" };
      await route.fulfill({ status: 409, json: { success: false, errors: { code: "SERVICE_REQUIRES_INTAKE" }, message: "تتطلب الخدمة مراجعة السعر" } });
    });
    await panel.getByPlaceholder("أدخل الكود").fill("TEST20");
    await panel.getByRole("button", { name: "تطبيق", exact: true }).click();
    await expect(panel).toContainText("تم تطبيق الكوبون بنجاح");
    await panel.getByRole("button", { name: "إرسال الطلب", exact: true }).click();
    await expect(panel.getByRole("alert")).toHaveText("تتطلب الخدمة مراجعة السعر");
    await expect(panel.getByRole("link", { name: "متابعة إلى نموذج الخدمة" })).toHaveAttribute("href", "/services/tasheel");
    await expect(panel).not.toContainText("تم تطبيق الكوبون بنجاح");
    expect(orders).toBe(1);
  });
});
