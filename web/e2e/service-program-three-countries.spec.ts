import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { fillApplication, webNext, webNextUntil } from "./app-steps";
import { loginAsSeededAdmin, readTrackingLoginCode } from "./helpers";

// Ethiopia, Uganda and South Sudan (owner brief 2026-12-22, section 12), each
// from the website and from the app to the employee's screen, then one whole
// South Sudan request to the visa the customer opens. Synthetic data; the
// price is a fixture typed by «staff».
const BACKEND = "http://localhost:5000";
const headers = { Origin: "http://localhost:3000" };
const PNG = fs.readFileSync(path.join(__dirname, "fixtures", "sample-document.png"));
const image = { name: "doc.png", mimeType: "image/png", buffer: PNG };
const PDF = { name: "visa.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") };
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const COUNTRIES = [
  { code: "VISA-ETHIOPIA", slug: "ethiopia", airport: "أديس أبابا (ADD)" },
  { code: "VISA-UGANDA", slug: "uganda", airport: "عنتيبي (EBB)" },
  { code: "VISA-SOUTH-SUDAN", slug: "south-sudan", airport: "جوبا (JUB)" },
] as const;
let serial = 0;
const newPhone = () => `2499${String(Date.now() + (serial += 1)).slice(-8)}`;

async function fromWebsite(page: Page, country: (typeof COUNTRIES)[number], phone: string) {
  await page.goto(`http://localhost:3000/services/${country.slug}`, { waitUntil: "networkidle" });
  const form = page.getByTestId("application-form");
  await form.getByRole("radio", { name: "تأشيرة فقط" }).check({ timeout: 20_000 });
  const normal = form.getByRole("radio", { name: /معتاد/ });
  if (await normal.count()) await normal.check();
  await webNext(page);
  const traveler = form.getByTestId("application-traveler").first();
  await traveler.getByLabel("الاسم كما في الجواز *").fill("TEST مسافر الموقع");
  await traveler.getByLabel("مدينة المغادرة *").fill("بورتسودان");
  await traveler.getByLabel("مطار الوصول *").fill(country.airport);
  await traveler.getByLabel("تاريخ السفر *").fill(inDays(30));
  for (const name of ["صورة الجواز", "الصورة الشخصية"]) await traveler.locator(`[data-slot="${name}"] input`).setInputFiles(image);
  await webNextUntil(page, "contact");
  await form.getByLabel("اسمك *").fill("TEST عميل الدول الثلاث");
  await form.getByLabel("رقم الهاتف (واتساب) *").fill(`+${phone}`);
  await webNextUntil(page, "review");
  await form.getByRole("button", { name: /إرسال الطلب/ }).click();
  await expect(page.getByTestId("application-reference")).toBeVisible({ timeout: 20_000 });
  return (await page.getByTestId("application-reference").innerText()).trim();
}

async function fromApp(app: Page, country: (typeof COUNTRIES)[number], visaId: string) {
  await app.goto("http://localhost:8081/index.html");
  const guest = app.locator("#continueAsGuest");
  await guest.or(app.locator(".hc-top")).first().waitFor({ timeout: 15_000 });
  if (await guest.isVisible()) await guest.click();
  await app.evaluate(async (id) => { const { openServiceById } = await import("/js/screens/services.js" as string); await openServiceById(id); }, visaId);
  await app.locator("#startRequestBtn").click();
  const form = app.locator("#applicationForm");
  await fillApplication(app, {
    name: "TEST عميل التطبيق", phone: `09${newPhone().slice(-8)}`, travelers: ["TEST مسافر التطبيق"],
    choice: async () => {
      await form.getByRole("radio", { name: "تأشيرة فقط" }).check();
      const normal = form.getByRole("radio", { name: /معتاد/ });
      if (await normal.count()) await normal.check();
    },
    traveler: async () => {
      await app.fill('[name="t0.v.departureCity"]', "بورتسودان");
      await app.fill('[name="t0.v.arrivalAirport"]', country.airport);
      await app.fill('[name="t0.v.travelDate"]', inDays(30));
    },
    documents: async () => {
      await form.getByLabel("صورة الجواز", { exact: true }).setInputFiles(image, { timeout: 15_000 });
      await form.getByLabel("الصورة الشخصية", { exact: true }).setInputFiles(image);
      await expect(form.locator(".slot-ok")).toHaveCount(2);
    },
  });
  await app.locator("#sendApplicationBtn").click();
  await expect(app.locator("#requestReference")).toBeVisible({ timeout: 20_000 });
  return (await app.locator("#requestReference").innerText()).trim();
}

for (const country of COUNTRIES) {
  test(`${country.slug}: sent from the website and from the app, and both reach the employee`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    await loginAsSeededAdmin(page);
    const visas = (await (await page.request.get(`${BACKEND}/api/services/public`)).json()).data.visaTypes as { id: string; code: string }[];
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
    const customer = await context.newPage();
    const ids = [await fromWebsite(customer, country, newPhone()), await fromApp(customer, country, visas.find((v) => v.code === country.code)!.id)];
    for (const id of ids) {
      await page.goto(`/admin/cases?requestId=${id}&tab=application`);
      await expect(page.getByTestId("application-case-traveler").first()).toContainText(country.airport, { timeout: 20_000 });
    }
    await context.close();
  });
}

test("South Sudan: price, transfer, finance, issuance, and the customer opens the visa", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await loginAsSeededAdmin(page);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
  const customer = await context.newPage();
  const phone = newPhone();
  const id = await fromWebsite(customer, COUNTRIES[2], phone);
  const staff = `${BACKEND}/api/contact-requests/${id}`;
  const act = async (path: string, data: object = {}, method: "post" | "patch" = "post") => { const res = await page.request[method](`${staff}${path}`, { headers, data }); expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy(); return res.json(); };
  const detail = (await (await page.request.get(staff)).json()).data;
  for (const doc of detail.documents) await act(`/documents/${doc.id}/status`, { status: "ACCEPTED" }, "patch");
  await act("/invoice", { amount: 110, currency: "USD" });

  expect((await context.request.post(`${BACKEND}/api/tracking/request-code`, { headers, data: { phone: `+${phone}` } })).ok()).toBeTruthy();
  expect((await context.request.post(`${BACKEND}/api/tracking/verify-code`, { headers, data: { phone: `+${phone}`, code: readTrackingLoginCode(phone) } })).ok()).toBeTruthy();
  await customer.goto("http://localhost:3000/track");
  await customer.getByRole("button", { name: "موافقة على السعر", exact: true }).click({ timeout: 20_000 });
  await customer.getByRole("button", { name: "تم تحويل المبلغ" }).click({ timeout: 20_000 });
  await expect.poll(async () => (await (await page.request.get(staff)).json()).data.paymentStatus, { timeout: 15_000 }).toBe("UNDER_REVIEW");
  await act("/confirm-payment", { reason: "تمت المطابقة مع كشف البنك التجريبي" });
  await act("/start-execution");
  const visa = await page.request.post(`${staff}/deliverables`, { headers, multipart: { label: "تأشيرة جنوب السودان", travelerIds: JSON.stringify([detail.travelers[0].id]), publish: "true", file: PDF } });
  expect(visa.ok(), await visa.text()).toBeTruthy();

  await customer.reload();
  await expect(customer.getByText("تأشيرة جنوب السودان").first()).toBeVisible({ timeout: 20_000 });
  const mine = (await (await context.request.get(`${BACKEND}/api/tracking/requests`)).json()).data.find((r: { id: string }) => r.id === id);
  expect(mine.outcome).toBe("COMPLETED");
  const file = await context.request.get(`${BACKEND}/api/tracking/requests/${id}/deliverables/${mine.deliverables[0].id}/file`);
  expect([file.status(), file.headers()["content-type"]]).toEqual([200, "application/pdf"]);
  expect(mine.officialInvoice?.number).toBeTruthy();
  await context.close();
});
