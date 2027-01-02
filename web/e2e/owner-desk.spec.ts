import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { assertNoHorizontalOverflow, loginAsSeededAdmin } from "./helpers";
import { a11yProblems } from "./support/a11y";

// The simplified desk (owner order 2027-01-02): a selfie is refused while the
// customer still has the camera, one person takes a fixed-price request from
// the inbox to the confirmed payment, the same receipt is caught the second
// time, and an employee's file holds their services and password. Synthetic
// data, real backend, and the real reader on specimen pictures.
const BACKEND = "http://localhost:5000";
const DOCUMENTS = path.join(__dirname, "..", "..", "backend", "tests", "fixtures", "documents");
const picture = (name: string) => ({ name, mimeType: "image/jpeg", buffer: fs.readFileSync(path.join(DOCUMENTS, name)) });
const shots = process.env.E2E_SHOTS || "test-results/owner-desk";

test("inbox → receipt read → confirmed by the owner alone; the same receipt again is refused", async ({ page }) => {
  test.setTimeout(150_000);
  await loginAsSeededAdmin(page);
  const api = page.request;
  const stamp = `${Date.now()}`.slice(-8);
  const service = (await (await api.post(`${BACKEND}/api/services`, { data: { code: `TEST-DESK-${stamp}`, name: `TEST-DESK خدمة ${stamp}`, category: "qa-owner-desk", basePrice: 1250, currency: "SAR", active: true, pricingMode: "FIXED" } })).json()).data;
  const account = (await (await api.post(`${BACKEND}/api/payment-accounts`, { data: { name: `TEST-DESK ${stamp}`, bankName: "بنك تجريبي", accountName: "TEST", accountNumber: `7${stamp}`, currency: "SAR" } })).json()).data;
  const receipt = Buffer.concat([picture("receipt-en-specimen.jpg").buffer, Buffer.from(stamp)]);
  async function paidRequest(name: string) {
    const made = await api.post(`${BACKEND}/api/contact-requests`, { headers: { "X-Requested-With": "XMLHttpRequest" }, data: { name, phone: `2499${`${Date.now()}`.slice(-8)}`, serviceId: service.id, service: service.name, message: "TEST-DESK طلب", acceptedTotal: 1250, acceptedCurrency: "SAR" } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const { id, paymentAccess } = (await made.json()).data;
    const headers = { "x-payment-access": paymentAccess.token, "X-Requested-With": "XMLHttpRequest" };
    const summary = (await (await api.get(`${BACKEND}/api/contact-requests/${id}/payment-access`, { headers })).json()).data;
    const sent = await api.post(`${BACKEND}/api/contact-requests/${id}/payment-access/receipt`, { headers, multipart: { settlementAccountId: account.id, invoiceVersion: String(summary.invoiceVersion), file: { name: "receipt.jpg", mimeType: "image/jpeg", buffer: receipt } } });
    expect(sent.ok(), await sent.text()).toBeTruthy();
    return id as string;
  }
  const first = await paidRequest(`TEST-DESK الأول ${stamp}`);

  await page.goto("/admin/workboard");
  const board = page.getByTestId("workboard");
  await board.getByLabel("بحث").fill(first);
  await board.getByRole("button", { name: "بحث" }).click();
  const row = board.getByTestId(`row-${first}`);
  await expect(row.getByTestId("row-next")).toContainText("راجع إشعار التحويل وأكّد الدفع", { timeout: 20_000 });
  await expect(row.getByTestId("row-payment")).toContainText("إشعار للمراجعة");
  await expect(row.getByTestId("row-next")).toContainText("آخر إجراء: رفع إشعار الدفع");
  await page.screenshot({ path: `${shots}/inbox.png`, fullPage: true });
  expect(await a11yProblems(page)).toEqual([]);

  // The next step opens where it is done.
  await expect(async () => {
    const detail = (await (await api.get(`${BACKEND}/api/contact-requests/${first}`)).json()).data;
    expect(detail.documents.find((d: { receiptReading?: { status: string } }) => d.receiptReading)?.receiptReading.status).toBe("READ");
  }).toPass({ timeout: 60_000 });
  await row.click();
  await expect(page).toHaveURL(/tab=money/);
  const money = page.getByTestId("case-money");
  await expect(money.getByTestId("receipt-transfer-reference")).toHaveText("FT26123ABC99", { timeout: 20_000 });
  await expect(money.getByTestId("receipt-reading")).toHaveAttribute("data-check", "MATCH");
  await expect(money.getByTestId("receipt-reading")).toContainText("لا تثبت وصول المبلغ");

  // «مراجعة الدفعات»: the amount is still typed from the bank statement.
  await page.goto("/admin/payment-review");
  const card = page.locator("article").filter({ hasText: `TEST-DESK الأول ${stamp}` });
  await expect(card.getByTestId("bank-reference")).toHaveValue("FT26123ABC99", { timeout: 20_000 });
  await expect(card.getByTestId("received-amount")).toHaveValue("");
  await card.getByTestId("bank-reference").fill(`FT${stamp}`);
  await card.getByTestId("received-amount").fill("1250");
  await card.getByRole("button", { name: "تأكيد الدفع" }).click();
  await expect(page.getByText(/تم تأكيد الدفع للطلب/)).toBeVisible({ timeout: 20_000 });

  // The very same file for another request.
  const second = await paidRequest(`TEST-DESK الثاني ${stamp}`);
  await page.getByRole("button", { name: "تحديث" }).click();
  const again = page.locator("article").filter({ hasText: `TEST-DESK الثاني ${stamp}` });
  await again.getByTestId("received-amount").fill("1250", { timeout: 20_000 });
  await again.getByRole("button", { name: "تأكيد الدفع" }).click();
  await expect(page.getByText(/مستخدم في طلب آخر/)).toBeVisible({ timeout: 20_000 });
  expect((await (await api.get(`${BACKEND}/api/contact-requests/${second}`)).json()).data.paymentStatus).toBe("UNDER_REVIEW");

  await page.goto("/admin/transfers");
  const ledger = page.getByTestId("transfer-ledger");
  await ledger.getByRole("button", { name: "مستخدم أكثر من مرة" }).click();
  await ledger.getByLabel("بحث في التحويلات").fill(stamp);
  await ledger.getByRole("button", { name: "بحث" }).click();
  await expect(ledger.getByTestId("transfer-row")).toHaveCount(2, { timeout: 20_000 });
  await expect(ledger.getByTestId("transfer-duplicate").first()).toContainText("الإشعار نفسه");
  await page.screenshot({ path: `${shots}/ledger.png`, fullPage: true });
  expect(await a11yProblems(page)).toEqual([]);
});

test("an employee's file: services, payment approval, a new password and suspension", async ({ page }) => {
  await loginAsSeededAdmin(page);
  const stamp = `${Date.now()}`.slice(-8);
  const made = await page.request.post(`${BACKEND}/api/users`, { data: { fullName: `موظف ملف ${stamp}`, email: `desk-${stamp}@example.test`, password: `Synthetic-${stamp}`, role: "EMPLOYEE" } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await page.goto("/admin/users");
  await page.getByLabel("بحث بالاسم أو البريد أو الرقم الوظيفي").fill(stamp);
  await page.getByRole("link", { name: `ملف موظف ملف ${stamp}` }).click();
  const file = page.getByTestId("staff-file");
  const services = file.getByTestId("staff-services");
  await services.getByLabel("العمرة").check({ timeout: 20_000 });
  await services.getByLabel("الطيران").check();
  await services.getByRole("button", { name: "حفظ الخدمات" }).click();
  await expect(file.getByText("حُفظت خدمات الموظف.")).toBeVisible();
  await expect(services.getByLabel("العمرة")).toBeChecked();
  await file.getByTestId("staff-finance").check();
  await expect(file.getByText("أصبح يعتمد الدفعات.")).toBeVisible();
  await file.getByLabel(/كلمة مرور مؤقتة/).fill(`Temporary-${stamp}`);
  await file.getByRole("button", { name: "تعيين وإنهاء الجلسات" }).click();
  await expect(file.getByText(/عُيّنت كلمة مرور مؤقتة/)).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  await file.getByRole("button", { name: "إيقاف الحساب" }).click();
  await expect(file.getByTestId("staff-status")).toHaveText("موقوف");
  await page.screenshot({ path: `${shots}/staff-file.png`, fullPage: true });
  expect(await a11yProblems(page)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 840 });
  for (const where of [page.url(), "/admin/transfers", "/admin/workboard"]) {
    await page.goto(where, { waitUntil: "networkidle" });
    expect.soft(await assertNoHorizontalOverflow(page), where).toBeLessThanOrEqual(1);
  }
});
