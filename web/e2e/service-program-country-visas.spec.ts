import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { fillApplication, webCount, webNext, webNextUntil } from "./app-steps";
import { loginAsSeededAdmin, readTrackingLoginCode } from "./helpers";

// Uganda from the website with express processing, then Ethiopia from the app
// without a price (owner brief 2026-12-22, section 12). Prices are fixtures.
const BACKEND = "http://localhost:5000";
const headers = { Origin: "http://localhost:3000" };
const shots = process.env.SHOT_DIR || "test-results";
const image = path.join(__dirname, "fixtures", "sample-document.png");
// In place of a passport (owner order 2027-01-02): refused as soon as it is chosen.
const selfie = path.join(__dirname, "..", "..", "backend", "tests", "fixtures", "documents", "drawn-selfie.jpg");
const refused = /لم نجد في الصورة صفحة بيانات جواز السفر بشكل مقروء/;
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function visa(page: Page, code: string) {
  const catalog = await (await page.request.get(`${BACKEND}/api/services/public`)).json();
  return catalog.data.visaTypes.find((v: { code: string }) => v.code === code) as { id: string; applicationForm: boolean };
}

test("Uganda on the website: two travelers, express, exact total, payment; staff see the trip and the target", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAsSeededAdmin(page);
  const price = await page.request.post(`${BACKEND}/api/service-prices`, { headers, data: { code: "VISA_UGANDA", amount: "90", currency: "USD" } });
  const priceId = (await price.json()).data?.id;
  expect(price.ok(), await price.text()).toBeTruthy();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
  try {
    expect((await visa(page, "VISA-UGANDA")).applicationForm).toBe(true);
    const customer = await context.newPage();
    const phone = `2499${String(Date.now()).slice(-8)}`;
    await customer.goto("http://localhost:3000/services/uganda", { waitUntil: "networkidle" });
    const form = customer.getByTestId("application-form");
    await expect(form).toBeVisible({ timeout: 20_000 });
    await form.getByRole("radio", { name: "تأشيرة فقط" }).check();
    await form.getByRole("radio", { name: /سريع/ }).check();
    await webCount(customer, 2);
    await webNext(customer);
    const traveler = form.getByTestId("application-traveler");
    const photos = async () => { for (const name of ["صورة الجواز", "الصورة الشخصية"]) await traveler.locator(`[data-slot="${name}"] input`).setInputFiles(image, { timeout: 15_000 }); };
    await traveler.getByLabel("الاسم كما في الجواز *").fill("TEST المسافر الأول");
    await traveler.getByLabel("مدينة المغادرة *").fill("بورتسودان");
    await traveler.getByLabel("مطار الوصول *").fill("عنتيبي (EBB)");
    await traveler.getByLabel("تاريخ السفر *").fill(inDays(30));
    await traveler.locator('[data-slot="صورة الجواز"] input').setInputFiles(selfie);
    await expect(form.getByRole("alert")).toContainText(refused, { timeout: 30_000 });
    await expect(form.getByRole("alert")).toBeInViewport();
    await expect(traveler.locator('[data-slot="صورة الجواز"]')).not.toContainText("drawn-selfie");
    await customer.screenshot({ path: `${shots}/selfie-web.png` });
    await photos();
    await webNext(customer);
    await expect(traveler).toHaveAttribute("data-traveler", "1");
    await traveler.getByLabel("الاسم كما في الجواز *").fill("TEST المسافر الثاني");
    await expect(traveler.getByLabel("مدينة المغادرة *")).toHaveCount(0);
    await photos();
    await webNextUntil(customer, "contact");
    await form.getByLabel("اسمك *").fill("TEST عميل أوغندا");
    await form.getByLabel("رقم الهاتف (واتساب) *").fill(`+${phone}`);
    await webNextUntil(customer, "review");
    await expect(form.getByTestId("application-total")).toHaveText("280 USD", { timeout: 15_000 });
    await form.getByRole("button", { name: /تأكيد الطلب/ }).click();
    await expect(form.getByRole("alert")).toContainText("أكّد الإجمالي قبل الإرسال");
    await form.getByRole("checkbox", { name: "أؤكد الإجمالي وعملته" }).check();
    await form.getByTestId("application-summary").screenshot({ path: `${shots}/uganda-summary.png` });
    expect(await customer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
    const sent = customer.waitForResponse((r) => r.url().endsWith("/api/contact-requests") && r.request().method() === "POST");
    await form.getByRole("button", { name: /تأكيد الطلب/ }).click();
    const answer = await sent;
    expect(answer.status(), await answer.text()).toBe(201);
    const id = (await answer.json()).data.id as string;
    await expect(customer.getByTestId("payment-amount")).toHaveText("280 USD", { timeout: 20_000 });

    await page.goto(`/admin/cases?requestId=${id}&tab=application`);
    const panel = page.getByTestId("application-case");
    await expect(panel).toContainText("سريع", { timeout: 20_000 });
    await expect(panel.getByTestId("application-case-traveler")).toHaveCount(2);
    await expect(panel.getByTestId("application-case-traveler").nth(1)).toContainText("عنتيبي (EBB)");
    await panel.screenshot({ path: `${shots}/uganda-staff.png` });

    expect((await context.request.post(`${BACKEND}/api/tracking/request-code`, { headers, data: { phone: `+${phone}` } })).ok()).toBeTruthy();
    expect((await context.request.post(`${BACKEND}/api/tracking/verify-code`, { headers, data: { phone: `+${phone}`, code: readTrackingLoginCode(phone) } })).ok()).toBeTruthy();
    await customer.goto("http://localhost:3000/track");
    const view = customer.getByTestId("application-view");
    await expect(view).toContainText("في انتظار صدور التأشيرة", { timeout: 20_000 });
    await view.getByRole("button", { name: "تغيير تاريخ السفر" }).click();
    await view.getByLabel("تاريخ السفر الجديد *").fill(inDays(45));
    await view.getByRole("button", { name: "إرسال الطلب" }).click();
    await expect(view.getByTestId("application-change")).toContainText("بانتظار مراجعة الوكالة", { timeout: 15_000 });
    await view.screenshot({ path: `${shots}/uganda-track.png` });
  } finally {
    await page.request.post(`${BACKEND}/api/service-prices/${priceId}/end`, { headers, data: {} });
    await context.close();
  }
});

test("Ethiopia in the app: no price yet, so it is sent for a quote and says so", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { id } = await visa(page, "VISA-ETHIOPIA");
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
  try {
    const app = await context.newPage();
    await app.goto("http://localhost:8081/index.html");
    const guest = app.locator("#continueAsGuest");
    await guest.or(app.locator(".hc-top")).first().waitFor({ timeout: 15_000 });
    if (await guest.isVisible()) await guest.click();
    await app.evaluate(async (visaId) => { const { openServiceById } = await import("/js/screens/services.js" as string); await openServiceById(visaId); }, id);
    await app.locator("#startRequestBtn").click();
    const form = app.locator("#applicationForm");
    await expect(form).toBeVisible({ timeout: 15_000 });
    await fillApplication(app, {
      name: "TEST عميل إثيوبيا", phone: `09${String(Date.now()).slice(-8)}`, travelers: ["TEST مسافر التطبيق"],
      choice: () => form.getByRole("radio", { name: "تأشيرة فقط" }).check(),
      traveler: async () => {
        await app.fill('[name="t0.v.departureCity"]', "بورتسودان");
        await app.fill('[name="t0.v.arrivalAirport"]', "أديس أبابا (ADD)");
        await app.fill('[name="t0.v.travelDate"]', inDays(30));
      },
      documents: async () => {
        await expect(form.locator(".slot")).toHaveCount(4, { timeout: 15_000 });
        await form.getByLabel("صورة الجواز", { exact: true }).setInputFiles(selfie);
        await expect(app.locator("#applicationErrors")).toContainText(refused, { timeout: 30_000 });
        await expect(form.locator(".slot-ok")).toHaveCount(0);
        await app.screenshot({ path: `${shots}/selfie-app.png` });
        await form.getByLabel("صورة الجواز", { exact: true }).setInputFiles(image);
        await form.getByLabel("الصورة الشخصية", { exact: true }).setInputFiles(image);
        await expect(form.locator(".slot-ok")).toHaveCount(2);
      },
    });
    await expect(app.locator("#applicationQuote")).toContainText("السعر بعد المراجعة");
    await app.locator("#applicationSummary").screenshot({ path: `${shots}/ethiopia-app.png` });
    await app.locator("#sendApplicationBtn").click();
    await expect(app.locator("#requestReference")).toBeVisible({ timeout: 20_000 });
    expect(await app.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
  } finally {
    await context.close();
  }
});
