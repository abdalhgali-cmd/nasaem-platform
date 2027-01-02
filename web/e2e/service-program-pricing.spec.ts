import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { loginAsSeededAdmin, readTrackingLoginCode } from "./helpers";

// Finance and customer screens of prices and payments (owner brief
// 2026-12-22): the exchange rate changes before payment, a transfer that does
// not match, and the official invoice. Synthetic data only.
const BACKEND = "http://localhost:5000";
const headers = { Origin: "http://localhost:3000" };
const PDF = () => Buffer.from(`%PDF-1.4\n%${Math.random()}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`); // a new file each time: the same receipt file for two requests is a duplicate
const unique = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;

let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => { await restore?.(); restore = null; });

async function setUp(page: Page) {
  await loginAsSeededAdmin(page);
  const api = page.request;
  const json = async (r: Awaited<ReturnType<APIRequestContext["get"]>>) => { expect(r.ok(), await r.text()).toBeTruthy(); return (await r.json()).data; };
  const before = await json(await api.get(`${BACKEND}/api/flights/admin/rates`));
  const setRate = async (USD: number | null) => json(await api.patch(`${BACKEND}/api/flights/admin/rates`, { headers, data: { USD } }));
  await setRate(9000);
  const account = async (currency: string, extra = {}) => json(await api.post(`${BACKEND}/api/payment-accounts`, { headers, data: { name: `TEST ${currency} ${unique()}`, bankName: `TEST بنك ${currency} ${unique()}`, accountName: "TEST", accountNumber: unique(), currency, ...extra } }));
  const sdg = await account("SDG", { acceptsForeignInvoices: true });
  const usd = await account("USD");
  restore = async () => {
    await api.patch(`${BACKEND}/api/flights/admin/rates`, { headers, data: { USD: before.USD } });
    for (const { id } of [sdg, usd]) await api.patch(`${BACKEND}/api/payment-accounts/${id}`, { headers, data: { active: false } });
  };
  const visa = await json(await api.post(`${BACKEND}/api/visa-types`, { headers, data: { code: `TEST-SP-${unique()}`, name: "TEST تأشيرة", country: "TEST", basePrice: 85, currency: "USD", active: true, pricingMode: "FIXED" } }));
  const name = `TEST دفع ${unique()}`;
  const phone = `+2499${unique().slice(-8)}`;
  const created = await json(await api.post(`${BACKEND}/api/contact-requests`, { headers, data: { name, phone, message: "TEST طلب", visaTypeId: visa.id, travelers: [{ fullName: name }], acceptedTotal: 85, acceptedCurrency: "USD" } }));
  return { api, json, setRate, sdg, usd, id: created.id as string, token: created.paymentAccess.token as string, name, phone };
}

test("the customer confirms the new amount before paying; finance settles a short transfer; the invoice is issued", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const s = await setUp(page);
  await s.setRate(9500);

  // The customer follows the request on /track with their phone.
  const context = await browser.newContext();
  const customer = await context.newPage();
  const phone = s.phone.replace(/\D/g, "");
  expect((await context.request.post(`${BACKEND}/api/tracking/request-code`, { headers, data: { phone: s.phone } })).ok()).toBeTruthy();
  expect((await context.request.post(`${BACKEND}/api/tracking/verify-code`, { headers, data: { phone: s.phone, code: readTrackingLoginCode(phone) } })).ok()).toBeTruthy();
  await customer.goto("http://localhost:3000/track");
  const notice = customer.getByTestId("payment-rate-notice");
  await expect(notice).toBeVisible({ timeout: 20_000 });
  await expect(notice.getByTestId("payment-rate-new-amount")).toHaveText("807,500 SDG");
  await expect(customer.locator('[data-settlement-kind="SDG_EQUIVALENT"]')).toHaveCount(0);
  await notice.getByRole("button", { name: "أوافق على المبلغ الجديد" }).click();
  await expect(customer.locator('[data-settlement-kind="SDG_EQUIVALENT"]').first()).toContainText("807,500 SDG");
  await expect(notice).toHaveCount(0);
  await context.close();

  const access = { ...headers, "X-Payment-Access": s.token };
  const summary = await s.json(await s.api.get(`${BACKEND}/api/contact-requests/${s.id}/payment-access`, { headers: access }));
  await s.json(await s.api.post(`${BACKEND}/api/contact-requests/${s.id}/payment-access/receipt`, { headers: access, multipart: { settlementAccountId: s.sdg.id, invoiceVersion: String(summary.invoiceVersion), file: { name: "t.pdf", mimeType: "application/pdf", buffer: PDF() } } }));

  await page.goto("/admin/payment-review");
  const row = page.locator("article", { hasText: s.name });
  await row.getByTestId("received-amount").fill("800000");
  await row.getByRole("button", { name: /تأكيد الدفع/ }).click();
  await expect(page.getByText(/أقل من المطلوب/)).toBeVisible();

  await page.goto("/admin/invoices");
  const open = page.getByTestId("reconciliation-row").filter({ hasText: s.name });
  await expect(open).toContainText("800,000 SDG");
  await open.getByLabel(/نتيجة التحقق/).fill("TEST وصل الفرق");
  await open.getByRole("button", { name: "وصل المبلغ كاملًا" }).click();
  await expect(open).toHaveCount(0);

  await page.goto("/admin/payment-review");
  await row.getByTestId("received-amount").fill("807500");
  await row.getByRole("button", { name: /تأكيد الدفع/ }).click();
  await expect(page.getByText(/تم تأكيد الدفع/)).toBeVisible();

  await page.goto("/admin/invoices");
  await page.getByLabel("بحث في الفواتير").fill(s.name);
  await page.getByTestId("invoices").getByRole("button", { name: "بحث" }).click();
  const invoice = page.getByTestId("invoices").getByRole("listitem").filter({ hasText: s.name });
  await expect(invoice).toContainText("85 USD");
  const [file] = await Promise.all([page.waitForEvent("download"), invoice.getByRole("link", { name: "تنزيل" }).click()]);
  expect(file.suggestedFilename()).toMatch(/^NR-\d{4}-\d{6}\.pdf$/);
});

test("finance sees every currency and can stop one", async ({ page }) => {
  await setUp(page);
  await page.goto("/admin/service-prices");
  const rates = page.getByTestId("exchange-rates");
  for (const name of ["الدولار الأمريكي", "الريال السعودي", "الجنيه المصري", "الدرهم الإماراتي", "الريال العماني"]) await expect(rates.getByText(name)).toBeVisible();
  const usd = rates.locator("form", { hasText: "الدولار الأمريكي" });
  await usd.getByRole("textbox").fill("");
  await usd.getByRole("button", { name: "حفظ" }).click();
  await expect(usd).toContainText("متوقف");
});
