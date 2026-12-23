import { test, expect } from "@playwright/test";
import { loginAsSeededAdmin, readTrackingLoginCode } from "./helpers";

// Ferries, from the staff timetable to a refunded ticket, on the website and
// in the app (owner brief 2026-12-22, section 14). Fares, dates and people
// are fixtures.
const BACKEND = "http://localhost:5000";
const headers = { Origin: "http://localhost:3000" };
const shots = process.env.SHOT_DIR || "test-results";
const PDF = { name: "ticket.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") };
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const day = 30 + (Math.floor(Date.now() / 1000) % 120);

test.describe.serial("ferry", () => {
  const phone = `2499${String(Date.now()).slice(-8)}`;
  let requestId = "";

  test.afterAll(async ({ browser }) => {
    const page = await browser.newPage();
    await loginAsSeededAdmin(page);
    const desk = (await (await page.request.get(`${BACKEND}/api/ferries/desk`)).json()).data;
    for (const fare of desk.fares) await page.request.post(`${BACKEND}/api/ferries/desk/fares/${fare.id}/end`, { headers, data: {} });
    const { sailings } = (await (await page.request.get(`${BACKEND}/api/ferries/desk/sailings`)).json()).data;
    for (const sailing of sailings) await page.request.patch(`${BACKEND}/api/ferries/desk/sailings/${sailing.id}`, { headers, data: { active: false } });
    await page.close();
  });

  test("staff review an uploaded timetable, publish it and set a fare", async ({ page }) => {
    await loginAsSeededAdmin(page);
    await page.goto("/admin/ferries");
    const desk = page.getByTestId("ferry-desk");
    await desk.getByRole("tab", { name: "جدول الشهر" }).click();
    const csv = `\uFEFFالسفينة,الشركة,من,إلى,التاريخ,الحضور,المغادرة\nدليلة,كنزي,سواكن,جدة,${inDays(day)},14:00,18:00\nسفينة أخرى,كنزي,سواكن,جدة,${inDays(day + 1)},,\n`;
    await desk.getByTestId("schedule-upload").locator('input[type="file"]').setInputFiles({ name: "month.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await desk.getByTestId("schedule-upload").getByRole("button", { name: "رفع" }).click();
    const review = desk.getByTestId("schedule-review");
    await expect(review.getByTestId("schedule-row")).toHaveCount(2, { timeout: 20_000 });
    await expect(review.getByTestId("schedule-row").nth(0)).toHaveAttribute("data-state", "NEW");
    await expect(review.getByTestId("schedule-row").nth(1)).toContainText("سفينة أخرى");
    await expect(review.getByRole("button", { name: "نشر الجدول" })).toBeDisabled();
    await review.screenshot({ path: `${shots}/ferry-review.png` });
    await review.getByTestId("schedule-row").nth(1).getByRole("button", { name: "حذف الصف" }).click();
    await review.getByRole("button", { name: "حفظ وفحص" }).click();
    await expect(review.getByRole("button", { name: "نشر الجدول" })).toBeEnabled({ timeout: 15_000 });
    await review.getByRole("button", { name: "نشر الجدول" }).click();
    await expect(desk).toContainText("نُشر الجدول", { timeout: 15_000 });

    await desk.getByRole("tab", { name: "الأسعار" }).click();
    const fare = desk.getByTestId("new-fare");
    await fare.getByLabel("السفينة").selectOption({ label: "دليلة" });
    await fare.getByLabel("الدرجة").selectOption({ label: "درجة أولى بسرير" });
    await fare.getByLabel(/^بالغ/).fill("300");
    await fare.getByLabel("طفل").fill("200");
    await fare.getByRole("button", { name: "حفظ السعر" }).click();
    await expect(desk.getByTestId("fare-row").first()).toContainText("300 / 200", { timeout: 15_000 });
  });

  test("website: two passengers, exact total, payment, tickets one by one, then a cancellation refunded once", async ({ page, browser }) => {
    test.setTimeout(200_000);
    await loginAsSeededAdmin(page);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
    const customer = await context.newPage();
    await customer.goto("http://localhost:3000/ferries", { waitUntil: "networkidle" });
    const form = customer.getByTestId("application-form");
    await expect(form).toBeVisible({ timeout: 20_000 });
    await form.getByRole("radio", { name: "من سواكن إلى جدة" }).check();
    const sailing = form.getByRole("radio", { name: new RegExp(inDays(day)) });
    if (await sailing.count()) await sailing.check();
    else await form.getByLabel("الرحلة *").selectOption({ label: await form.getByLabel("الرحلة *").locator("option", { hasText: inDays(day) }).innerText() });
    await form.getByRole("radio", { name: /درجة أولى بسرير — بالغ 300/ }).check();
    await form.getByRole("button", { name: "إضافة مسافر" }).click();
    for (const [index, person] of [{ name: "أحمد محمد علي حسن", birth: "1988-02-02" }, { name: "سارة أحمد محمد علي", birth: "2020-02-02" }].entries()) {
      const card = form.getByTestId("application-traveler").nth(index);
      await card.getByLabel("الاسم الرباعي بالعربية *").fill(person.name);
      await card.getByLabel("رقم الجواز *").fill(`SYNF${index}${phone.slice(-4)}`);
      await card.getByLabel("تاريخ الميلاد *").fill(person.birth);
      await card.getByLabel("الجنسية *").fill("سوداني");
    }
    await form.getByLabel("اسمك *").fill("TEST عميل العبّارة");
    await form.getByLabel("رقم الهاتف (واتساب) *").fill(`+${phone}`);
    await expect(form.getByTestId("application-total")).toHaveText("500 SAR", { timeout: 15_000 });
    await form.getByRole("checkbox", { name: "أؤكد الإجمالي وعملته" }).check();
    await form.screenshot({ path: `${shots}/ferry-form.png` });
    expect(await customer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
    const sent = customer.waitForResponse((r) => r.url().endsWith("/api/contact-requests") && r.request().method() === "POST");
    await form.getByRole("button", { name: /تأكيد الطلب/ }).click();
    const answer = await sent;
    expect(answer.status(), await answer.text()).toBe(201);
    requestId = (await answer.json()).data.id;
    await expect(customer.getByTestId("payment-amount")).toHaveText("500 SAR", { timeout: 20_000 });

    expect((await context.request.post(`${BACKEND}/api/tracking/request-code`, { headers, data: { phone: `+${phone}` } })).ok()).toBeTruthy();
    expect((await context.request.post(`${BACKEND}/api/tracking/verify-code`, { headers, data: { phone: `+${phone}`, code: readTrackingLoginCode(phone) } })).ok()).toBeTruthy();
    await customer.goto("http://localhost:3000/track");
    await customer.getByRole("button", { name: "تم تحويل المبلغ" }).click();
    await expect(customer.getByRole("button", { name: "تم تحويل المبلغ" })).toHaveCount(0, { timeout: 15_000 });
    const staff = `${BACKEND}/api/contact-requests/${requestId}`;
    expect((await page.request.post(`${staff}/confirm-payment`, { headers, data: { reason: "تمت المطابقة مع كشف البنك التجريبي" } })).ok()).toBeTruthy();
    expect((await page.request.post(`${staff}/start-execution`, { headers, data: {} })).ok()).toBeTruthy();

    // Staff record the carrier's confirmation, then the first ticket.
    await page.goto(`/admin/cases?requestId=${requestId}&tab=application`);
    const booking = page.getByTestId("ferry-case");
    await booking.getByLabel("مرجع حجز الشركة").fill("CARRIER-9");
    await booking.getByRole("button", { name: "تسجيل تأكيد الشركة" }).click();
    await expect(booking).toContainText("أكدت شركة النقل الحجز", { timeout: 15_000 });
    const people = (await (await page.request.get(staff)).json()).data.travelers as { id: string; fullName: string }[];
    const ticket = await page.request.post(`${staff}/deliverables`, { headers, multipart: { label: "تذكرة أحمد", travelerIds: JSON.stringify([people[0].id]), publish: "true", file: PDF } });
    expect(ticket.status(), await ticket.text()).toBe(201);
    await customer.reload();
    await expect(customer.getByTestId("ferry-trip")).toContainText("أكدت شركة النقل الحجز", { timeout: 20_000 });
    await expect(customer.getByText("تذكرة أحمد").first()).toBeVisible();

    // The second passenger cancels: amounts first, then agreement.
    const cases = customer.getByTestId("ticket-cases");
    await cases.getByRole("button", { name: "طلب إلغاء" }).click();
    await cases.getByRole("checkbox", { name: people[0].fullName }).uncheck();
    await cases.getByRole("button", { name: "إرسال الطلب" }).click();
    await expect(cases.getByTestId("ticket-case")).toHaveAttribute("data-status", "REQUESTED", { timeout: 15_000 });
    await page.goto(`/admin/cases?requestId=${requestId}&tab=tickets`);
    const panel = page.getByTestId("ticket-cases-panel");
    await panel.getByLabel(/المدفوع عن هذه التذاكر/).fill("200");
    await panel.getByLabel("رسم يُخصم").fill("رسوم الإلغاء");
    await panel.getByLabel("المبلغ", { exact: true }).fill("50");
    await panel.getByLabel(/شروط الشركة/).fill("خصم ربع القيمة حسب شروط الشركة");
    await panel.getByRole("button", { name: "إرسال المبالغ للعميل" }).click();
    await expect(panel.getByTestId("ticket-case-staff")).toHaveAttribute("data-status", "QUOTED", { timeout: 15_000 });
    await customer.reload();
    await expect(cases).toContainText("150", { timeout: 20_000 });
    await cases.getByLabel("اسم صاحب الحساب *").fill("TEST مستفيد");
    await cases.getByLabel("البنك *").fill("TEST بنك");
    await cases.getByLabel("رقم الحساب أو الآيبان *").fill("1234567890");
    await cases.getByRole("checkbox", { name: /أوافق على المبالغ/ }).check();
    await cases.screenshot({ path: `${shots}/ferry-cancel.png` });
    await cases.getByRole("button", { name: "تأكيد الإلغاء" }).click();
    await expect(cases.getByTestId("ticket-case")).toHaveAttribute("data-status", "READY", { timeout: 15_000 });
    await page.reload();
    await panel.getByLabel("مرجع شركة النقل *").fill("CANCEL-9");
    await panel.getByRole("button", { name: "تم التنفيذ لدى الشركة" }).click();
    await expect(panel.getByTestId("ticket-case-staff")).toHaveAttribute("data-status", "REFUND_DUE", { timeout: 15_000 });

    // Finance sends the money once, with its evidence.
    await page.goto("/admin/invoices");
    const due = page.getByTestId("refunds-due");
    await due.getByText("TEST عميل العبّارة").first().click();
    await expect(due).toContainText("1234567890", { timeout: 15_000 });
    await due.locator('input[type="file"]').first().setInputFiles(PDF);
    await due.screenshot({ path: `${shots}/ferry-refund.png` });
    await due.getByRole("button", { name: "سجّل التحويل" }).first().click();
    await expect.poll(async () => (await (await page.request.get(`${staff}/ticket-cases`)).json()).data.cases[0].status, { timeout: 15_000 }).toBe("DONE");
    await customer.reload();
    await expect(cases.getByTestId("ticket-case")).toHaveAttribute("data-status", "DONE", { timeout: 20_000 });
    await context.close();
  });

  test("app: the same sailing, its total, and the way to a special request", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
    const app = await context.newPage();
    await app.goto("http://localhost:8081/index.html");
    const guest = app.locator("#continueAsGuest");
    await guest.or(app.locator(".hc-top")).first().waitFor({ timeout: 15_000 });
    if (await guest.isVisible()) await guest.click();
    const catalog = (await (await context.request.get(`${BACKEND}/api/services/public`)).json()).data.services as { id: string; code: string }[];
    await app.evaluate(async (id) => { const { openServiceById } = await import("/js/screens/services.js" as string); await openServiceById(id); }, catalog.find((s) => s.code === "SVC-FERRY")!.id);
    await app.locator("#startRequestBtn").click();
    const form = app.locator("#applicationForm");
    await expect(form).toBeVisible({ timeout: 15_000 });
    await form.getByRole("radio", { name: "من سواكن إلى جدة" }).check();
    const sailing = form.getByRole("radio", { name: new RegExp(inDays(day)) });
    if (await sailing.count()) await sailing.check();
    else await form.locator('[name="c.sailing"]').selectOption({ label: await form.locator('[name="c.sailing"] option', { hasText: inDays(day) }).innerText() });
    await form.getByRole("radio", { name: /درجة أولى بسرير/ }).check();
    await app.fill('[name="t0.fullName"]', "خالد عمر حسن علي");
    await app.fill('[name="t0.passportNo"]', `SYNA${String(Date.now()).slice(-5)}`);
    await app.fill('[name="t0.birthDate"]', "1990-01-01");
    await app.fill('[name="t0.nationality"]', "سوداني");
    await app.fill('[name="name"]', "TEST عميل العبّارة");
    await app.fill('[name="phone"]', `09${String(Date.now()).slice(-8)}`);
    await expect(app.locator("#applicationTotal")).toContainText("300 SAR", { timeout: 15_000 });
    await app.locator("#confirmApplicationTotal").check();
    await app.screenshot({ path: `${shots}/ferry-app.png`, fullPage: true });
    await app.locator("#sendApplicationBtn").click();
    await expect(app.getByTestId("direct-payment-step")).toBeVisible({ timeout: 20_000 });
    expect(await app.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
    await context.close();
  });
});
