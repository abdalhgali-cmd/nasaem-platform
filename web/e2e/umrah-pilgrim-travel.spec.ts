import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { assertNoHorizontalOverflow, loginAsSeededAdmin, readTrackingLoginCode } from "./helpers";

// Phases 8 and 10 in the browser: staff record the confirmed trip for the
// pilgrims of a flight package from the Umrah case workspace; the customer
// sees it beside a pilgrim only once that pilgrim's ticket is published; the
// workspace lists the WhatsApp messages honestly (no provider in E2E, so they
// are «لم تُرسل», never «وصلت»). Synthetic package, account and request.

const BACKEND = "http://localhost:5000";
const PNG = fs.readFileSync(path.join(__dirname, "fixtures", "sample-document.png"));
const PDF = Buffer.from("%PDF-1.4\n%%EOF");
const headers = { Origin: "http://localhost:3000" };

test.describe.serial("Umrah pilgrim travel and customer messages", () => {
  test.use({ viewport: { width: 1440, height: 1000 } });
  const stamp = `${Date.now()}`.slice(-8);
  const phone = `+2499${stamp}`;
  let admin: Page;
  let packageId = "";
  let accountId = "";
  let requestId = "";
  let travelers: Array<{ id: string; fullName: string }> = [];

  test.beforeAll(async ({ browser }) => {
    admin = await (await browser.newContext()).newPage();
    await loginAsSeededAdmin(admin);
    const pkg = await admin.request.post(`${BACKEND}/api/services`, { headers, data: {
      code: `E2E-TRIP-${stamp}`, name: `باقة طيران الرحلة ${stamp}`, category: "UMRAH_PACKAGE", basePrice: 400, currency: "SAR",
      active: true, pricingMode: "FIXED", priceUnit: "PER_TRAVELER", features: ["KIND: AIR"],
    } });
    expect(pkg.ok(), await pkg.text()).toBeTruthy();
    packageId = (await pkg.json()).data.id;
    const requirements = (await (await admin.request.get(`${BACKEND}/api/services/${packageId}/requirements/public`)).json()).data as Array<{ id: string; name: string }>;
    const residence = requirements.find((r) => r.name.includes("إقامة الضامن"))!;
    const passport = requirements.find((r) => /جواز|passport/i.test(r.name))!;
    const account = await admin.request.post(`${BACKEND}/api/payment-accounts`, { headers, data: { name: `E2E TRIP ${stamp}`, bankName: "بنك اختبار", accountName: "حساب اختبار", accountNumber: `TRIP${stamp}`, currency: "SAR" } });
    expect(account.ok(), await account.text()).toBeTruthy();
    accountId = (await account.json()).data.id;

    const form = new FormData();
    for (const [key, value] of Object.entries({
      name: `عميل الرحلة ${stamp}`, phone, message: "اختبار رحلة المعتمر", serviceId: packageId, acceptedTotal: "800", acceptedCurrency: "SAR",
      guarantorPhone: "+966 50 111 2222", preferredTravelDate: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
      travelers: JSON.stringify([{ fullName: `معتمر أول ${stamp}`, isPrimary: true }, { fullName: `معتمر ثان ${stamp}` }]),
      documentLabels: JSON.stringify(["إقامة الضامن", "جواز المعتمر الأول", "جواز المعتمر الثاني"]), documentRequirementIds: JSON.stringify([residence.id, passport.id, passport.id]), documentTravelerIndexes: JSON.stringify(["", "0", "1"]),
    })) form.append(key, value);
    form.append("documents", new Blob([PNG], { type: "image/png" }), "residence.png");
    form.append("documents", new Blob([PNG], { type: "image/png" }), "passport-0.png");
    form.append("documents", new Blob([PNG], { type: "image/png" }), "passport-1.png");
    const created = await admin.request.post(`${BACKEND}/api/contact-requests`, { headers, multipart: form });
    expect(created.status(), await created.text()).toBe(201);
    const body = (await created.json()).data;
    requestId = body.id;
    // payment, document review and execution through the existing endpoints
    const access = { ...headers, "x-payment-access": body.paymentAccess.token };
    const summary = (await (await admin.request.get(`${BACKEND}/api/contact-requests/${requestId}/payment-access`, { headers: access })).json()).data;
    const receipt = await admin.request.post(`${BACKEND}/api/contact-requests/${requestId}/payment-access/receipt`, { headers: access, multipart: { settlementAccountId: accountId, invoiceVersion: String(summary.invoiceVersion), file: { name: "receipt.pdf", mimeType: "application/pdf", buffer: PDF } } });
    expect(receipt.status(), await receipt.text()).toBe(201);
    expect((await admin.request.post(`${BACKEND}/api/contact-requests/${requestId}/confirm-payment`, { headers, data: {} })).ok()).toBeTruthy();
    const detail = (await (await admin.request.get(`${BACKEND}/api/contact-requests/${requestId}`)).json()).data;
    for (const document of detail.documents.filter((d: { status: string; classification: string }) => d.status === "PENDING" && d.classification !== "FINANCIAL_DOCUMENT")) {
      expect((await admin.request.patch(`${BACKEND}/api/contact-requests/${requestId}/documents/${document.id}/status`, { headers, data: { status: "ACCEPTED" } })).ok()).toBeTruthy();
    }
    const started = await admin.request.post(`${BACKEND}/api/contact-requests/${requestId}/start-execution`, { headers, data: {} });
    expect(started.ok(), await started.text()).toBeTruthy();
    travelers = (await (await admin.request.get(`${BACKEND}/api/contact-requests/${requestId}`)).json()).data.travelers;
  });

  test.afterAll(async () => {
    if (accountId) await admin.request.patch(`${BACKEND}/api/payment-accounts/${accountId}`, { headers, data: { active: false } }).catch(() => undefined);
    if (packageId) await admin.request.patch(`${BACKEND}/api/services/${packageId}`, { headers, data: { active: false } }).catch(() => undefined);
    await admin?.context().close();
  });

  test.afterAll(async () => {
    if (accountId) await admin.request.patch(`${BACKEND}/api/payment-accounts/${accountId}`, { headers, data: { active: false } }).catch(() => undefined);
    if (packageId) await admin.request.patch(`${BACKEND}/api/services/${packageId}`, { headers, data: { active: false } }).catch(() => undefined);
    await admin?.context().close();
  });

  test("staff record one trip for both pilgrims, then change the second; each pilgrim shows its own", async ({ page }) => {
    await loginAsSeededAdmin(page);
    await page.goto(`/admin/cases?requestId=${requestId}&tab=umrah`);
    await expect(page.locator("#umrah-workspace")).toBeVisible({ timeout: 20_000 });
    const form = page.getByTestId("pilgrim-travel-form");
    await expect(form).toBeVisible();
    await form.getByLabel("شركة الطيران").fill("طيران تجريبي");
    await form.getByLabel("رقم الرحلة").fill("xy 123");
    await form.getByLabel("رقم الحجز أو التذكرة (اختياري)").fill("abc123");
    await form.getByLabel("من").fill("الخرطوم");
    await form.getByLabel("إلى").fill("جدة");
    await form.getByLabel("موعد المغادرة (بتوقيت السعودية)").fill("2027-01-10T09:30");
    await form.getByRole("button", { name: "حفظ بيانات السفر" }).click();
    await expect(form.getByRole("status")).toContainText("لـ 2 معتمر");

    // the second pilgrim alone on another flight
    await form.getByLabel(travelers[0].fullName).uncheck();
    await form.getByLabel("رقم الرحلة").fill("XY999");
    await form.getByRole("button", { name: "حفظ بيانات السفر" }).click();
    await expect(form.getByRole("status")).toContainText("لـ 1 معتمر");

    await page.reload();
    await expect(page.locator("#umrah-workspace")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(`[data-pilgrim="${travelers[0].id}"]`).getByTestId("pilgrim-trip")).toContainText("XY123");
    await expect(page.locator(`[data-pilgrim="${travelers[0].id}"]`).getByTestId("pilgrim-trip")).toContainText("2027-01-10 09:30");
    await expect(page.locator(`[data-pilgrim="${travelers[1].id}"]`).getByTestId("pilgrim-trip")).toContainText("XY999");
    await assertNoHorizontalOverflow(page);

    // WhatsApp messages: listed with an honest state, never "delivered"
    const messages = page.getByTestId("customer-messages");
    await expect(messages).toBeVisible();
    await expect(messages).toContainText("تأكيد استلام الطلب");
    await expect(messages).not.toContainText("وصلت");
  });

  test("the customer sees a pilgrim's trip only once that pilgrim's ticket is published", async ({ page }) => {
    await page.goto("/track");
    await page.locator("#phone").fill(phone);
    await page.getByRole("button", { name: "إرسال رمز التحقق" }).click();
    await page.locator("#code").fill(readTrackingLoginCode(phone.replace(/\D/g, "")));
    await page.getByRole("button", { name: "تأكيد" }).click();
    const journey = page.getByTestId("umrah-journey");
    await expect(journey).toBeVisible({ timeout: 15_000 });
    await expect(journey.getByTestId("umrah-pilgrim-travel")).toHaveCount(0);

    const ticket = await admin.request.post(`${BACKEND}/api/contact-requests/${requestId}/deliverables`, {
      headers, multipart: { label: "تذكرة المعتمر الأول", kind: "SERVICE", travelerIds: JSON.stringify([travelers[0].id]), publish: "true", file: { name: "ticket.pdf", mimeType: "application/pdf", buffer: PDF } },
    });
    expect(ticket.status(), await ticket.text()).toBe(201);
    await page.reload();
    await expect(journey).toBeVisible({ timeout: 15_000 });
    const shown = journey.getByTestId("umrah-pilgrim-travel");
    await expect(shown).toHaveCount(1);
    await expect(shown).toContainText("XY123");
    await expect(shown).toContainText("ABC123");
    await expect(shown).toContainText("2027-01-10 09:30");
    await expect(journey).not.toContainText("XY999");
    await assertNoHorizontalOverflow(page);
  });
});
