import path from "node:path";
import { test, expect } from "@playwright/test";
import { webCount, webNext, webNextUntil } from "./app-steps";
import { loginAsSeededAdmin, readTrackingLoginCode } from "./helpers";

// Saudi family visit from the website to the biometric appointment (owner
// brief 2026-12-22, section 13). Prices and people are fixtures.
const BACKEND = "http://localhost:5000";
const headers = { Origin: "http://localhost:3000" };
const shots = process.env.SHOT_DIR || "test-results";
const image = path.join(__dirname, "fixtures", "sample-document.png");
// The biometric centre is closed on the weekly holidays (Friday, Saturday by
// default): a date picked "N days from now" must not depend on the run's weekday.
const workingDayIn = (days: number) => {
  let date = new Date(Date.now() + days * 86_400_000);
  while ([5, 6].includes(date.getUTCDay())) date = new Date(date.getTime() + 86_400_000);
  return date.toISOString().slice(0, 10);
};

test("family visit: price by age, supporting documents, appointment proposed by staff and accepted by the customer", async ({ page, browser }) => {
  test.setTimeout(200_000);
  await loginAsSeededAdmin(page);
  const priceIds: string[] = [];
  for (const band of [{ amount: "300", minAge: 0, maxAge: 17 }, { amount: "500", minAge: 18, maxAge: null }]) {
    const saved = await page.request.post(`${BACKEND}/api/service-prices`, { headers, data: { code: "FAMILY_VISIT", currency: "SAR", ...band } });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    priceIds.push((await saved.json()).data.id);
  }
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
  try {
    const customer = await context.newPage();
    const phone = `2499${String(Date.now()).slice(-8)}`;
    await customer.goto("http://localhost:3000/visas/saudi-family-visit", { waitUntil: "networkidle" });
    const form = customer.getByTestId("application-form");
    await expect(form).toBeVisible({ timeout: 20_000 });
    await form.getByLabel("اسم صاحب الدعوة كما في الإقامة *").fill("TEST صاحب الدعوة");
    const center = form.getByLabel("مركز البصمة المفضل *");
    if (await center.count()) await center.selectOption({ index: 1 });
    else await form.getByRole("group", { name: /مركز البصمة/ }).getByRole("radio").first().check();
    await webCount(customer, 2);
    await webNext(customer);
    const card = form.getByTestId("application-traveler");
    for (const [index, person] of [{ name: "TEST الزوجة", birth: "1990-05-01", relation: "WIFE" }, { name: "TEST الابن", birth: "2015-05-01", relation: "SON_DAUGHTER" }].entries()) {
      await expect(card).toHaveAttribute("data-traveler", String(index));
      await card.getByLabel("الاسم كما في الجواز *").fill(person.name);
      await card.getByLabel("رقم الجواز *").fill(`SYNV${index}${phone.slice(-4)}`);
      await card.getByLabel("تاريخ الميلاد *").fill(person.birth);
      await card.getByLabel("صلة الزائر بصاحب الدعوة *").selectOption(person.relation);
      await card.getByRole("radio", { name: "لا" }).check();
      if (index === 1) await card.getByRole("radio", { name: "الأم" }).check();
      // The list of documents follows the relation and the age.
      const checked = customer.waitForResponse((r) => r.url().endsWith("/check") && r.ok(), { timeout: 5_000 }).catch(() => null);
      await checked;
      const slots = card.locator("[data-slot] input");
      await expect(slots.first()).toBeAttached({ timeout: 15_000 });
      for (let i = 0; i < (await slots.count()); i += 1) await slots.nth(i).setInputFiles(image);
      await webNext(customer);
    }
    if ((await form.getAttribute("data-flow-step")) === "documents") {
      const slots = form.locator("[data-slot] input");
      for (let i = 0; i < (await slots.count()); i += 1) await slots.nth(i).setInputFiles(image);
      await webNext(customer);
    }
    await form.getByLabel("اسمك *").fill("TEST عميل الزيارة");
    await form.getByLabel("رقم الهاتف (واتساب) *").fill(`+${phone}`);
    await webNextUntil(customer, "review");
    await expect(form.getByTestId("application-total")).toHaveText("800 SAR", { timeout: 15_000 });
    await form.getByRole("checkbox", { name: "أؤكد الإجمالي وعملته" }).check();
    await form.getByTestId("application-summary").screenshot({ path: `${shots}/family-summary.png` });
    expect(await customer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
    const sent = customer.waitForResponse((r) => r.url().endsWith("/api/contact-requests") && r.request().method() === "POST");
    await form.getByRole("button", { name: /تأكيد الطلب/ }).click();
    const answer = await sent;
    expect(answer.status(), await answer.text()).toBe(201);
    const id = (await answer.json()).data.id as string;
    await expect(customer.getByTestId("payment-amount")).toHaveText("800 SAR", { timeout: 20_000 });

    // Tracking before payment: documents are open, the appointment is not.
    expect((await context.request.post(`${BACKEND}/api/tracking/request-code`, { headers, data: { phone: `+${phone}` } })).ok()).toBeTruthy();
    expect((await context.request.post(`${BACKEND}/api/tracking/verify-code`, { headers, data: { phone: `+${phone}`, code: readTrackingLoginCode(phone) } })).ok()).toBeTruthy();
    await customer.goto("http://localhost:3000/track");
    const visit = customer.getByTestId("family-visit");
    await expect(visit).toBeVisible({ timeout: 20_000 });
    await expect(visit.getByTestId("biometric")).toContainText("يُطلب الموعد بعد تأكيد السداد");
    await expect(visit.getByTestId("biometric-form")).toHaveCount(0);
    const certificate = visit.getByTestId("supporting-document").filter({ hasText: "TEST الزوجة" });
    await expect(certificate).toHaveAttribute("data-state", "MISSING");
    await certificate.locator('input[type="file"]').setInputFiles(image);
    await expect(certificate).toHaveAttribute("data-state", "COPY_UPLOADED", { timeout: 15_000 });

    // The customer declares the transfer; finance confirms it with a reason.
    await customer.getByRole("button", { name: "تم تحويل المبلغ" }).click();
    await expect(customer.getByRole("button", { name: "تم تحويل المبلغ" })).toHaveCount(0, { timeout: 15_000 });
    const paid = await page.request.post(`${BACKEND}/api/contact-requests/${id}/confirm-payment`, { headers, data: { reason: "تمت المطابقة مع كشف البنك التجريبي" } });
    expect(paid.ok(), await paid.text()).toBeTruthy();

    // The customer prefers a date; staff can only get another one.
    await customer.reload();
    await visit.getByTestId("biometric-form").getByLabel("التاريخ المفضل *").fill(workingDayIn(20));
    await visit.getByRole("button", { name: "طلب الموعد" }).click();
    await expect(visit.getByTestId("biometric")).toHaveAttribute("data-status", "REQUESTED", { timeout: 15_000 });

    await page.goto(`/admin/cases?requestId=${id}&tab=application`);
    const panel = page.getByTestId("family-visit-case");
    const booking = panel.getByTestId("biometric-case");
    await expect(booking).toHaveAttribute("data-status", "REQUESTED", { timeout: 20_000 });
    await booking.getByLabel("التاريخ المحجوز").fill(workingDayIn(24));
    await booking.getByRole("button", { name: "تسجيل الحجز" }).click();
    await expect(booking).toHaveAttribute("data-status", "PROPOSED", { timeout: 15_000 });
    await expect(booking).toContainText("بانتظار موافقة العميل");
    const staffDoc = panel.getByTestId("supporting-document-case").filter({ hasText: "TEST الزوجة" });
    await staffDoc.locator('select[name="status"]').selectOption("ORIGINAL_REQUIRED");
    await staffDoc.getByRole("button", { name: "حفظ" }).click();
    await expect(staffDoc).toHaveAttribute("data-state", "ORIGINAL_REQUIRED", { timeout: 15_000 });
    await panel.screenshot({ path: `${shots}/family-staff.png` });

    await customer.reload();
    await visit.getByRole("button", { name: "أوافق على هذا الموعد" }).click();
    await expect(visit.getByTestId("biometric")).not.toHaveAttribute("data-status", "PROPOSED", { timeout: 15_000 });
    await visit.screenshot({ path: `${shots}/family-track.png` });
    expect(await customer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
  } finally {
    for (const priceId of priceIds) await page.request.post(`${BACKEND}/api/service-prices/${priceId}/end`, { headers, data: {} });
    await context.close();
  }
});
