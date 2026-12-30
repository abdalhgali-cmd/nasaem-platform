import path from "node:path";
import { expect, request as newRequest, test, type APIRequestContext, type Page } from "@playwright/test";
import { EIGHT_KEYS, fillIntake, openAppHome, pressHomeService } from "../e2e/app-steps";

// One Umrah request from the first screen to the issued file, the eight ways
// in, and the staff side of the same request — photographed from the real
// implementation on this computer, with synthetic people and TEST prices.
const API = "http://localhost:5000/api";
const WEB = "http://localhost:3000";
const APP = "http://localhost:8081/index.html";
const shots = process.env.SHOT_DIR || "../test-results/ux-preview";
const image = path.join(__dirname, "../e2e/fixtures/sample-document.png");
const PDF = { name: "test.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") };
const PHONE = `090000${String(Date.now()).slice(-4)}`; // reserved test numbers: the only ones the code inbox shows
let admin: APIRequestContext;
let requestId = "";
const data = async (res: { ok(): boolean; text(): Promise<string>; json(): Promise<{ data: unknown }> }) => { expect(res.ok(), await res.text()).toBeTruthy(); return (await res.json()).data as never; };
const shot = async (page: Page, name: string, fullPage = false) => { await page.waitForTimeout(500); await page.screenshot({ path: `${shots}/${name}.png`, fullPage }); };

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  admin = await newRequest.newContext({ extraHTTPHeaders: { Origin: WEB, "X-Requested-With": "XMLHttpRequest" } });
  await data(await admin.post(`${API}/auth/login`, { data: { email: "admin@nasaem-platform.local", password: process.env.PREVIEW_ADMIN_PASSWORD || "" } }));
});

test("the app: from the first screen to the issued Umrah file", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, locale: "ar", timezoneId: "Africa/Khartoum" });
  const app = await context.newPage();
  await app.goto(APP);
  await expect(app.locator("#continueAsGuest")).toBeVisible({ timeout: 30_000 });
  await shot(app, "01-auth");
  await openAppHome(app, APP);
  await expect(app.locator("#homeServices [data-service]:not([disabled])").first()).toBeVisible({ timeout: 30_000 });
  await shot(app, "02-home");
  await app.locator('#homeServices [data-service="umrah"]').click();
  await expect(app.locator("#needsMount")).not.toContainText("جارٍ التحميل", { timeout: 15_000 });
  await shot(app, "03-umrah-brief");
  await app.locator("#startRequestBtn").click();
  const card = app.locator(".package-card:not([disabled])", { hasText: "تأشيرة عمرة فقط" }).first();
  await card.waitFor({ timeout: 30_000 });
  await shot(app, "04-umrah-type");
  if ((await card.getAttribute("aria-checked")) !== "true") await card.click();
  await fillIntake(app, { name: "محمد أحمد (تجريبي)", phone: PHONE, travelers: ["فاطمة علي (تجريبي)", "أحمد محمد (تجريبي)"], file: image, onPage: async (step, person) => { await shot(app, `05-umrah-${step}${step === "travelers" ? `-${person + 1}` : ""}`); } });
  await shot(app, "06-umrah-review");
  if (await app.locator("#confirmTotal").count()) await app.locator("#confirmTotal").check();
  await app.locator("#nextStepBtn").click();
  await expect(app.getByTestId("direct-payment-step")).toBeVisible({ timeout: 45_000 });
  await shot(app, "07-payment");
  await app.locator(".settlement-option", { hasText: "TEST" }).first().locator('[name="settlementAccountId"]').check();
  await app.locator('#directReceiptForm [data-receipt-input="PDF"]').setInputFiles(PDF);
  const sent = app.waitForResponse((r) => r.url().includes("/payment-access/receipt"));
  await app.locator("#sendReceiptBtn").click();
  requestId = /contact-requests\/([^/]+)\//.exec((await sent).url())![1];
  await expect(app.locator("#paymentUnderReview")).toBeVisible({ timeout: 15_000 });
  await shot(app, "08-payment-under-review");

  const openRequest = async () => {
    await openAppHome(app, APP);
    await app.locator('#bottomNav [data-tab="requests"]').click();
    const form = app.locator("#trackPhoneForm");
    await form.or(app.locator(".request-row").first()).first().waitFor({ timeout: 30_000 });
    if (await form.isVisible()) {
      await app.fill('#trackPhoneForm [name="phone"]', PHONE);
      await app.locator("#sendCodeBtn").click();
      await app.waitForSelector('#trackCodeForm [name="code"]', { timeout: 30_000 });
      let code = "";
      await expect.poll(async () => { code = ((await data(await admin.get(`${API}/qa/otp-inbox`))) as { phone: string; code: string }[]).find((row) => row.phone === `+249${PHONE.slice(1)}`)?.code || ""; return code; }, { timeout: 20_000 }).toMatch(/^\d{6}$/);
      await app.fill('#trackCodeForm [name="code"]', code);
      await app.locator("#verifyCodeBtn").click();
    }
    await app.locator(`.request-row[data-id="${requestId}"]`).waitFor({ timeout: 30_000 });
  };
  await openRequest();
  await shot(app, "09-requests");
  await app.locator(`.request-row[data-id="${requestId}"]`).click();
  await app.waitForTimeout(1500);
  await shot(app, "10-waiting");

  // The staff side of the same request, photographed before the payment is decided.
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "ar", timezoneId: "Africa/Khartoum", storageState: await admin.storageState() });
  const staff = await desk.newPage();
  for (const [name, url] of [["20-operations", "/admin/operations"], ["21-workboard", "/admin/workboard"], ["22-payment-review", "/admin/payment-review"], ["23-case", `/admin/cases?requestId=${requestId}`], ["24-case-money", `/admin/cases?requestId=${requestId}&tab=money`], ["25-case-travelers", `/admin/cases?requestId=${requestId}&tab=travelers`]]) {
    await staff.goto(`${WEB}${url}`, { waitUntil: "networkidle" });
    await staff.waitForTimeout(800);
    await shot(staff, name);
  }
  const base = `${API}/contact-requests/${requestId}`;
  const detail = await data(await admin.get(base)) as { documents: { id: string; status: string; classification: string }[]; travelers: { id: string; fullName: string }[] };
  for (const doc of detail.documents.filter((d) => d.status === "PENDING" && d.classification !== "FINANCIAL_DOCUMENT")) await data(await admin.patch(`${base}/documents/${doc.id}/status`, { data: { status: "ACCEPTED" } }));
  await data(await admin.post(`${base}/confirm-payment`, { data: { reason: "TEST مطابقة تجريبية" } }));
  await data(await admin.post(`${base}/start-execution`, { data: {} }));
  await data(await admin.post(`${base}/deliverables`, { multipart: { label: "تأشيرة عمرة", kind: "VISA", travelerIds: JSON.stringify([detail.travelers[0].id]), publish: "true", file: PDF } }));
  await openRequest();
  await app.locator(`.request-row[data-id="${requestId}"]`).click();
  await app.waitForTimeout(1500);
  await shot(app, "11-first-file-issued", true);
  await data(await admin.post(`${base}/deliverables`, { multipart: { label: "تأشيرة عمرة", kind: "VISA", travelerIds: JSON.stringify([detail.travelers[1].id]), publish: "true", file: PDF } }));
  await openRequest();
  await app.locator(`.request-row[data-id="${requestId}"]`).click();
  await app.waitForTimeout(1500);
  await shot(app, "12-all-issued", true);
  await staff.setViewportSize({ width: 390, height: 844 });
  await staff.goto(`${WEB}/admin/cases?requestId=${requestId}`, { waitUntil: "networkidle" });
  await shot(staff, "26-case-phone");
  await desk.close();
  await context.close();
});

test("the eight ways in", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, locale: "ar", timezoneId: "Africa/Khartoum" });
  const app = await context.newPage();
  await openAppHome(app, APP);
  await expect(app.locator("#homeServices [data-service]:not([disabled])").first()).toBeVisible({ timeout: 30_000 });
  for (const [index, key] of EIGHT_KEYS.entries()) {
    await openAppHome(app, APP);
    await pressHomeService(app, key);
    await expect(app.locator("#needsMount")).not.toContainText("جارٍ التحميل", { timeout: 15_000 });
    await shot(app, `30-service-${index + 1}-${key}`);
  }
  await context.close();
});

test("the website on a computer and a phone", async ({ browser }) => {
  for (const [name, width, height] of [["desktop", 1440, 900], ["phone", 390, 844]] as const) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: width < 500, hasTouch: width < 500, locale: "ar" });
    const page = await context.newPage();
    for (const [key, url] of [["home", "/"], ["umrah", "/umrah"], ["login", "/account/login"]]) {
      await page.goto(`${WEB}${url}`, { waitUntil: "networkidle" });
      await shot(page, `40-web-${name}-${key}`);
    }
    await context.close();
  }
});

test("a flight, its place in «رحلاتي», and a service asked for after booking", async ({ browser }) => {
  const phone = `090000${String(Date.now() + 1).slice(-4)}`;
  const serial = String(Date.now()).slice(-6);
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "ar", timezoneId: "Africa/Khartoum", storageState: await admin.storageState() });
  const staff = await desk.newPage();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "ar", timezoneId: "Africa/Khartoum" });
  const customer = await context.newPage();
  const day = new Date(Date.now() + 15 * 86_400_000).toISOString().slice(0, 10);
  await customer.goto(`${WEB}/flights`, { waitUntil: "networkidle" });
  await customer.getByLabel("من", { exact: true }).fill("PZU");
  await customer.getByLabel("إلى", { exact: true }).fill("JED");
  await customer.getByLabel("تاريخ السفر").fill(day);
  await customer.getByRole("button", { name: "بحث عن الرحلات" }).click();
  const flight = customer.locator("article", { hasText: "TEST101" });
  await flight.waitFor({ timeout: 30_000 });
  await flight.scrollIntoViewIfNeeded();
  await shot(customer, "50-flight-results");
  await flight.getByRole("button", { name: "اختيار الرحلة" }).click();
  await customer.getByRole("button", { name: "متابعة إلى بيانات المسافرين" }).click();
  await customer.getByPlaceholder("الاسم الكامل").fill("خالد عثمان (تجريبي)");
  await customer.getByPlaceholder("رقم الهاتف / واتساب").fill(phone);
  await customer.getByPlaceholder("الاسم الأول حسب الجواز").fill("KHALID TEST");
  await customer.getByPlaceholder("اسم العائلة حسب الجواز").fill("OSMAN");
  await customer.getByPlaceholder("الجنسية").fill("سوداني");
  await customer.getByPlaceholder("رقم الجواز").fill(`SYNT${serial}`);
  await customer.locator('input[type="date"]').nth(-3).fill("1990-01-01");
  await customer.getByRole("button", { name: "إرسال طلب الحجز" }).click();
  await expect(customer.getByTestId("flight-request-sent")).toBeVisible({ timeout: 30_000 });
  const id = (await customer.getByTestId("flight-request-reference").innerText()).trim();

  const origin = { headers: { Origin: WEB } };
  expect((await context.request.post(`${API}/tracking/request-code`, { ...origin, data: { phone } })).ok()).toBeTruthy();
  let code = "";
  await expect.poll(async () => { code = ((await data(await admin.get(`${API}/qa/otp-inbox`))) as { phone: string; code: string }[]).find((row) => row.phone === `+249${phone.slice(1)}`)?.code || ""; return code; }, { timeout: 20_000 }).toMatch(/^\d{6}$/);
  expect((await context.request.post(`${API}/tracking/verify-code`, { ...origin, data: { phone, code } })).ok()).toBeTruthy();

  await staff.goto(`${WEB}/admin/cases?requestId=${id}&tab=flight`, { waitUntil: "networkidle" });
  const panel = staff.getByTestId("flight-case");
  await panel.getByLabel("PNR *").fill(`P${serial}`);
  await panel.getByLabel("آخر يوم للدفع *").fill(new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10));
  await panel.getByLabel("الساعة (الخرطوم) *").fill("12:00");
  await panel.getByLabel("الإجمالي المؤكد لكل المسافرين *").fill("120000");
  await panel.getByRole("checkbox", { name: "تحققت من المقاعد والسعر لدى الشركة" }).check();
  await shot(staff, "27-case-flight");
  await panel.getByRole("button", { name: "تسجيل الحجز" }).click();
  await expect(panel).toHaveAttribute("data-state", "RESERVED", { timeout: 15_000 });
  await customer.goto(`${WEB}/track`, { waitUntil: "networkidle" });
  const card = customer.getByTestId("flight-reservation");
  const agree = customer.getByRole("button", { name: "موافقة على السعر", exact: true });
  await agree.or(customer.getByRole("button", { name: "تم تحويل المبلغ" })).first().waitFor({ timeout: 30_000 });
  await card.scrollIntoViewIfNeeded();
  await shot(customer, "51-flight-price-to-accept");
  if (await agree.isVisible()) await agree.click();
  await expect(card).toHaveAttribute("data-state", "AWAITING_PAYMENT", { timeout: 15_000 });
  await customer.getByRole("button", { name: "تم تحويل المبلغ" }).click();
  await expect(card).toHaveAttribute("data-state", "PAYMENT_REVIEW", { timeout: 15_000 });
  const base = `${API}/contact-requests/${id}`;
  await data(await admin.post(`${base}/confirm-payment`, { data: { reason: "TEST مطابقة تجريبية" } }));
  await data(await admin.post(`${base}/start-execution`, { data: {} }));
  await staff.reload({ waitUntil: "networkidle" });
  await panel.getByLabel("رقم التذكرة (13 رقمًا) *").fill(`906-${String(Date.now()).slice(-10)}`);
  await panel.getByLabel("ملف التذكرة *").setInputFiles(PDF);
  await panel.getByRole("button", { name: "نشر التذكرة" }).click();
  await expect(panel).toHaveAttribute("data-state", "TICKETED", { timeout: 15_000 });

  await data(await admin.put(`${API}/ticket-cases/services`, { data: Object.fromEntries(["CHECK_IN", "BAGGAGE", "SEAT", "ASSISTANCE", "RECEPTION"].map((kind) => [kind, { enabled: true, fee: null, currency: "SDG", terms: "" }])) }));
  await staff.goto(`${WEB}/admin/features`, { waitUntil: "networkidle" });
  await staff.getByTestId("after-booking-services").scrollIntoViewIfNeeded();
  await shot(staff, "28-after-booking-services");
  await customer.goto(`${WEB}/trips`, { waitUntil: "networkidle" });
  await customer.getByTestId("trip-card").first().waitFor({ timeout: 30_000 });
  await shot(customer, "52-trips");
  await customer.getByTestId("trip-card").first().click();
  await customer.getByTestId("trip-detail").waitFor();
  await shot(customer, "53-trip", true);
  await customer.goto(`${WEB}/track`, { waitUntil: "networkidle" });
  await customer.getByTestId("after-booking").scrollIntoViewIfNeeded();
  await customer.getByTestId("after-booking").getByRole("button").first().click();
  await shot(customer, "54-after-booking");

  // The app shows the same journey to the same phone.
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, locale: "ar", timezoneId: "Africa/Khartoum" });
  const app = await phoneContext.newPage();
  await openAppHome(app, APP);
  await app.locator('#homeServices [data-service="visas"]').click();
  await app.locator("#visaServices [data-service]").first().waitFor();
  await shot(app, "31-visas");
  await phoneContext.close();

  for (const [name, url] of [["29-manager", "/admin/manager"], ["29-banners", "/admin/content"], ["29-ferries", "/admin/ferries"], ["29-prices", "/admin/service-prices"]]) {
    await staff.goto(`${WEB}${url}`, { waitUntil: "networkidle" });
    await shot(staff, name);
  }
  await customer.goto(`${WEB}/ferries`, { waitUntil: "networkidle" });
  await customer.locator("[data-flow-step]").waitFor({ timeout: 30_000 });
  await customer.locator("[data-flow-step]").scrollIntoViewIfNeeded();
  await shot(customer, "55-ferry-calendar", true);
  await context.close();
  await desk.close();
});
