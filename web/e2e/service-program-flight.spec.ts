import { test, expect } from "@playwright/test";
import { fillPassengers, loginAsSeededAdmin, readTrackingLoginCode } from "./helpers";

// A flight from the website search to the ticket, then an expired reservation
// in the app (owner brief 2026-12-22, section 15). Flights, references and
// ticket numbers are fixtures typed by «staff»: no airline is contacted.
const BACKEND = "http://localhost:5000";
const headers = { Origin: "http://localhost:3000" };
const shots = process.env.SHOT_DIR || "test-results";
const PDF = { name: "ticket.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") };
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const serial = `${Date.now()}`.slice(-6);
const day = 60 + (Number(serial) % 90);

test.describe.serial("flight", () => {
  const phone = `2499${String(Date.now()).slice(-8)}`;
  let flightId = "";

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await loginAsSeededAdmin(page);
    const res = await page.request.post(`${BACKEND}/api/flights`, { headers, data: { airline: "TARCO", flightNumber: `T${serial}`, originCode: "PZU", originName: "بورتسودان", destinationCode: "JED", destinationName: "جدة", departureAt: `${inDays(day)}T08:00:00.000Z`, arrivalAt: `${inDays(day)}T10:00:00.000Z`, price: 100000, currency: "SDG", baggage: "30 كجم" } });
    expect(res.ok(), await res.text()).toBeTruthy();
    flightId = (await res.json()).data.id;
    await page.close();
  });
  test.afterAll(async ({ browser }) => {
    const page = await browser.newPage();
    await loginAsSeededAdmin(page);
    await page.request.delete(`${BACKEND}/api/flights/${flightId}`, { headers });
    await page.close();
  });

  test("website: nearest day, request, reservation at another price, payment, ticket", async ({ page, browser }) => {
    test.setTimeout(200_000);
    await loginAsSeededAdmin(page);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
    const customer = await context.newPage();
    await customer.goto("http://localhost:3000/flights", { waitUntil: "networkidle" });
    await customer.getByLabel("من", { exact: true }).fill("PZU");
    await customer.getByLabel("إلى", { exact: true }).fill("JED");
    await customer.getByLabel("تاريخ السفر").fill(inDays(day + 1));
    await customer.getByRole("button", { name: "بحث عن الرحلات" }).click();
    const near = customer.getByTestId("near-days");
    await expect(near).toBeVisible({ timeout: 15_000 });
    await near.screenshot({ path: `${shots}/flight-near.png` });
    await near.getByRole("button", { name: new RegExp(inDays(day)) }).click();
    await customer.getByRole("button", { name: "بحث عن الرحلات" }).click();
    await customer.locator("article", { hasText: `T${serial}` }).getByRole("button", { name: "اختيار الرحلة" }).click();
    await customer.getByRole("button", { name: "متابعة إلى بيانات المسافرين" }).click();
    await customer.getByPlaceholder("الاسم الكامل").fill("TEST عميل الطيران");
    await customer.getByPlaceholder("رقم الهاتف / واتساب").fill(`+${phone}`);
    await customer.getByPlaceholder("الاسم الأول حسب الجواز").fill("TEST");
    await customer.getByPlaceholder("اسم العائلة حسب الجواز").fill("PASSENGER");
    await customer.getByPlaceholder("الجنسية").fill("سوداني");
    await customer.getByPlaceholder("رقم الجواز").fill(`SYNT${serial}`);
    await customer.locator('input[type="date"]').nth(-3).fill("1990-01-01");
    // Closing the form by mistake loses nothing that was typed.
    await customer.getByRole("button", { name: "إغلاق" }).click();
    await customer.getByRole("button", { name: "متابعة إلى بيانات المسافرين" }).click();
    await expect(customer.getByPlaceholder("رقم الجواز")).toHaveValue(`SYNT${serial}`);
    await expect(customer.getByPlaceholder("الاسم الكامل")).toHaveValue("TEST عميل الطيران");
    await customer.getByRole("button", { name: "إرسال طلب الحجز" }).click();
    await expect(customer.getByTestId("flight-request-sent")).toContainText("جاري تأكيد العملية", { timeout: 20_000 });
    const id = (await customer.getByTestId("flight-request-reference").innerText()).trim();

    expect((await context.request.post(`${BACKEND}/api/tracking/request-code`, { headers, data: { phone: `+${phone}` } })).ok()).toBeTruthy();
    expect((await context.request.post(`${BACKEND}/api/tracking/verify-code`, { headers, data: { phone: `+${phone}`, code: readTrackingLoginCode(phone) } })).ok()).toBeTruthy();
    await customer.goto("http://localhost:3000/track");
    const card = customer.getByTestId("flight-reservation");
    await expect(card).toHaveAttribute("data-state", "RESERVATION_PENDING", { timeout: 20_000 });
    await expect(customer.getByRole("button", { name: "تم تحويل المبلغ" })).toHaveCount(0);

    // The employee reserves at the airline and records it: the price moved.
    await page.goto(`/admin/cases?requestId=${id}&tab=flight`);
    const panel = page.getByTestId("flight-case");
    await panel.getByLabel("PNR *").fill(`P${serial}`);
    await panel.getByLabel("آخر يوم للدفع *").fill(inDays(2));
    await panel.getByLabel("الساعة (الخرطوم) *").fill("12:00");
    await panel.getByLabel("الإجمالي المؤكد لكل المسافرين *").fill("120000");
    await panel.getByRole("checkbox", { name: "تحققت من المقاعد والسعر لدى الشركة" }).check();
    await panel.screenshot({ path: `${shots}/flight-staff.png` });
    await panel.getByRole("button", { name: "تسجيل الحجز" }).click();
    await expect(panel).toHaveAttribute("data-state", "RESERVED", { timeout: 15_000 });

    await customer.reload();
    await expect(card.getByTestId("flight-price-change")).toContainText("100,000 SDG", { timeout: 20_000 });
    await expect(card.getByTestId("flight-price-change")).toContainText("120,000 SDG");
    await expect(customer.getByRole("button", { name: "تم تحويل المبلغ" })).toHaveCount(0);
    await card.screenshot({ path: `${shots}/flight-price.png` });
    await customer.getByRole("button", { name: "موافقة على السعر", exact: true }).click();
    await expect(card).toHaveAttribute("data-state", "AWAITING_PAYMENT", { timeout: 15_000 });
    await expect(card.getByTestId("flight-countdown")).toContainText(/\d\d:\d\d:\d\d/);
    await customer.getByRole("button", { name: "تم تحويل المبلغ" }).click();
    await expect(card).toHaveAttribute("data-state", "PAYMENT_REVIEW", { timeout: 15_000 });
    const staff = `${BACKEND}/api/contact-requests/${id}`;
    expect((await page.request.post(`${staff}/confirm-payment`, { headers, data: { reason: "تمت المطابقة مع كشف البنك التجريبي" } })).ok()).toBeTruthy();
    expect((await page.request.post(`${staff}/start-execution`, { headers, data: {} })).ok()).toBeTruthy();

    await page.reload();
    await panel.getByLabel("رقم التذكرة (13 رقمًا) *").fill(`906-${`${Date.now()}`.slice(-10)}`);
    await panel.getByLabel("ملف التذكرة *").setInputFiles(PDF);
    await panel.getByRole("button", { name: "نشر التذكرة" }).click();
    await expect(panel).toHaveAttribute("data-state", "TICKETED", { timeout: 15_000 });
    await customer.reload();
    await expect(card).toHaveAttribute("data-state", "TICKETED", { timeout: 20_000 });
    await expect(card).toContainText("906-");
    await card.screenshot({ path: `${shots}/flight-ticketed.png` });
    // The same phone finds the journey, its reference and its ticket in «رحلاتي».
    await customer.goto("/trips", { waitUntil: "networkidle" });
    const trip = customer.getByTestId("trip-card").first();
    await expect(trip).toContainText("صدرت التذاكر", { timeout: 20_000 });
    await expect(trip).toContainText("بعد");
    await trip.click();
    const detail = customer.getByTestId("trip-detail");
    await expect(detail).toContainText(`P${serial}`);
    await expect(detail).toContainText("تسبق ساعة");
    await expect(detail.getByRole("heading", { name: "الملفات والفاتورة" })).toBeVisible();
    await expect(detail).toContainText("906-");
    await customer.screenshot({ path: `${shots}/trip-web.png`, fullPage: true });
    const [file] = await Promise.all([customer.waitForEvent("download"), detail.getByRole("button", { name: /تذكرة/ }).first().click()]);
    expect(file.suggestedFilename()).toMatch(/\.pdf$/);

    // After booking: nothing is offered until a manager turns a service on.
    await customer.goto("/track", { waitUntil: "networkidle" });
    await expect(customer.getByTestId("ticket-cases")).toBeVisible({ timeout: 20_000 });
    await expect(customer.getByTestId("after-booking")).toHaveCount(0);
    await page.goto("/admin/features");
    const services = page.getByTestId("after-booking-services");
    await services.locator('[data-service="SEAT"]').getByLabel("متاحة للعملاء").check();
    await services.getByRole("button", { name: "حفظ الخدمات" }).click();
    await expect(services).toContainText("حُفظت الخدمات");
    await services.screenshot({ path: `${shots}/after-booking-admin.png` });
    await customer.reload();
    await customer.getByTestId("after-booking").getByRole("button").click();
    const seat = customer.getByTestId("after-booking-form");
    await seat.getByLabel("المقعد المفضل *").selectOption("WINDOW");
    await seat.screenshot({ path: `${shots}/after-booking-web.png` });
    await seat.getByRole("button", { name: "إرسال الطلب" }).click();
    const mine = customer.getByTestId("ticket-case").first();
    await expect(mine).toHaveAttribute("data-status", "REQUESTED", { timeout: 15_000 });
    await page.goto(`/admin/cases?requestId=${id}&tab=tickets`);
    const staffCase = page.getByTestId("ticket-case-staff").first();
    await expect(staffCase).toContainText("المقعد المفضل: بجانب النافذة", { timeout: 20_000 });
    await staffCase.getByLabel("شروط الشركة كما تظهر للعميل *").fill("بلا رسوم على هذه الدرجة");
    await staffCase.getByRole("button", { name: "إرسال المبالغ للعميل" }).click();
    await expect(staffCase).toHaveAttribute("data-status", "QUOTED", { timeout: 15_000 });
    await customer.reload();
    await mine.getByRole("checkbox").check({ timeout: 20_000 });
    await mine.getByRole("button", { name: "موافق على السعر والشروط" }).click();
    await expect(mine).toHaveAttribute("data-status", "READY", { timeout: 15_000 });
    await page.reload();
    await staffCase.getByLabel("مرجع شركة النقل *").fill("SEAT-1");
    await staffCase.getByRole("button", { name: "تم التنفيذ لدى الشركة" }).click();
    await expect(page.getByTestId("ticket-cases-panel")).toContainText("اكتب ما أكدته الشركة"); // no invented result
    await staffCase.getByLabel("ما أكدته الشركة (يظهر للعميل)").fill("المقعد 14A حسب رد الشركة");
    await staffCase.getByRole("button", { name: "تم التنفيذ لدى الشركة" }).click();
    await expect(staffCase).toHaveAttribute("data-status", "DONE", { timeout: 15_000 });
    await customer.reload();
    await expect(mine).toContainText("المقعد 14A حسب رد الشركة", { timeout: 20_000 });
    await page.goto("/admin/features");
    await services.locator('[data-service="SEAT"]').getByLabel("متاحة للعملاء").uncheck();
    await services.getByRole("button", { name: "حفظ الخدمات" }).click();
    await expect(services).toContainText("حُفظت الخدمات");
    expect(await customer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
    await context.close();
  });

  test("app: the chosen flight goes to the form with its indicative price, and nothing is payable yet", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
    const app = await context.newPage();
    await app.goto("http://localhost:8081/index.html");
    const guest = app.locator("#continueAsGuest");
    await guest.or(app.locator(".hc-top")).first().waitFor({ timeout: 15_000 });
    if (await guest.isVisible()) await guest.click();
    const catalog = (await (await context.request.get(`${BACKEND}/api/services/public`)).json()).data.services as { id: string; code: string }[];
    await app.evaluate(async (id) => { const { openServiceById } = await import("/js/screens/services.js" as string); await openServiceById(id); }, catalog.find((s) => s.code === "SVC-FLIGHT")!.id);
    await app.locator("#startRequestBtn").click();
    await app.fill('#flightSearchForm [name="from"]', "PZU");
    await app.fill('#flightSearchForm [name="to"]', "JED");
    await app.fill('#flightSearchForm [name="date"]', inDays(day));
    await app.locator("#flightSearchBtn").click();
    await app.locator(".pick-flight-btn").first().click();
    await app.locator("#continueWithSelection").click();
    await fillPassengers(app, { name: "TEST عميل التطبيق", phone: `09${String(Date.now()).slice(-8)}`, travelers: ["TEST PASSENGER"] });
    await expect(app.locator("#applicationSummary")).toContainText("السعر المبدئي", { timeout: 15_000 });
    await app.locator("#applicationSummary").screenshot({ path: `${shots}/flight-app.png` });
    await app.locator("#sendApplicationBtn").click();
    await expect(app.locator("#requestReference")).toBeVisible({ timeout: 20_000 });
    await expect(app.getByTestId("direct-payment-step")).toHaveCount(0);
    await context.close();
  });

  test("staff: no airline is shown as connected", async ({ page }) => {
    await loginAsSeededAdmin(page);
    await page.goto("/admin/flight-sources");
    const providers = page.getByTestId("flight-provider");
    await expect(providers.first()).toBeVisible({ timeout: 20_000 });
    for (const name of ["تاركو للطيران", "بدر للطيران", "نظام GNS"]) await expect(providers.filter({ hasText: name })).toContainText("لا يوجد ربط آلي");
    await page.getByTestId("flight-sources").screenshot({ path: `${shots}/flight-sources.png` });
  });
});
