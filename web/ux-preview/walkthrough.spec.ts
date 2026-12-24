import path from "node:path";
import { expect, request as newRequest, test, type APIRequestContext, type Page } from "@playwright/test";
import { fillIntake, openAppHome } from "../e2e/app-steps";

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
  await app.locator("#homeUmrahBtn").click();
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
  const keys = await app.locator("#homeServices [data-service]").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.service || ""));
  expect(keys).toHaveLength(8);
  for (const [index, key] of keys.entries()) {
    await openAppHome(app, APP);
    await app.locator(`#homeServices [data-service="${key}"]`).click();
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
