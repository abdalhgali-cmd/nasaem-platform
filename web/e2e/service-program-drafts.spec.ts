import { test, expect } from "@playwright/test";
import { backTo, expectStep, fillApplication, openAppHome, pressNext, webCount, webNext, webNextUntil } from "./app-steps";
import { loginAsSeededAdmin } from "./helpers";

// What was typed survives a reload in the application forms (owner brief
// 2026-12-22, section 23), and the agency's branches in the control centre
// (section 22). Requests of a signed-in customer are filed under the account.
// Synthetic data.
const BACKEND = "http://localhost:5000";
const shots = process.env.SHOT_DIR || "test-results";

test("website: a reload keeps what was typed for two travelers; «ابدأ من جديد» clears it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/services/ethiopia", { waitUntil: "networkidle" });
  const traveler = page.getByTestId("application-traveler");
  const image = { name: "doc.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") };
  const photos = async () => { for (const name of ["صورة الجواز", "الصورة الشخصية"]) await traveler.locator(`[data-slot="${name}"] input`).setInputFiles(image, { timeout: 15_000 }); };
  await page.getByRole("radio", { name: "تأشيرة فقط" }).check({ timeout: 20_000 });
  await webCount(page, 2);
  await webNext(page);
  await traveler.getByLabel("الاسم كما في الجواز *").fill("TEST الأول");
  await traveler.getByLabel("مدينة المغادرة *").fill("بورتسودان");
  await traveler.getByLabel("مطار الوصول *").fill("أديس أبابا (ADD)");
  await traveler.getByLabel("تاريخ السفر *").fill(new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
  await photos();
  await webNext(page);
  await traveler.getByLabel("الاسم كما في الجواز *").fill("TEST الثاني");
  await photos();
  await webNextUntil(page, "contact");
  await page.getByLabel("اسمك *").fill("TEST صاحب المسودة");
  await page.waitForTimeout(500);
  // Home offers to finish it, and it opens where it was left.
  // A slow answer about the documents must not hide their step on the way back.
  await page.route("**/application-forms/*/check", async (route) => { await new Promise((resolve) => setTimeout(resolve, 1_500)); await route.continue().catch(() => {}); });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByTestId("home-tasks").getByRole("link", { name: /أكمل طلب/ }).click();
  await expect(page.getByTestId("application-draft")).toContainText("الملفات تُختار من جديد", { timeout: 20_000 });
  await expect(page.getByLabel("اسمك *")).toHaveValue("TEST صاحب المسودة");
  await page.screenshot({ path: `${shots}/draft-web.png` });
  await page.getByRole("button", { name: "الخطوة السابقة" }).click();
  await expect(page.locator("[data-flow-step]")).toHaveAttribute("data-flow-step", "documents");
  await page.unroute("**/application-forms/*/check");
  await page.getByRole("button", { name: "الخطوة السابقة" }).click();
  await expect(traveler).toHaveAttribute("data-traveler", "1");
  await expect(traveler.getByLabel("الاسم كما في الجواز *")).toHaveValue("TEST الثاني");
  await page.getByRole("button", { name: "الخطوة السابقة" }).click();
  await page.getByRole("button", { name: "الخطوة السابقة" }).click();
  await expect(page.getByRole("radio", { name: "تأشيرة فقط" })).toBeChecked();
  await page.getByRole("button", { name: "ابدأ من جديد" }).click();
  await expect(page.getByTestId("count-value")).toHaveText("١");
  await page.waitForTimeout(500);
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("radio", { name: "تأشيرة فقط" })).not.toBeChecked({ timeout: 20_000 });
});

test("app: closing and opening the app keeps what was typed; «ابدأ من جديد» clears it", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
  const app = await context.newPage();
  const visas = (await (await app.request.get(`${BACKEND}/api/services/public`)).json()).data.visaTypes as { id: string; code: string }[];
  const id = visas.find((v) => v.code === "VISA-UGANDA")!.id;
  const open = async () => {
    await openAppHome(app, "http://localhost:8081/index.html");
    await app.evaluate(async (visa) => { const { openServiceById } = await import("/js/screens/services.js" as string); await openServiceById(visa); }, id);
    await app.locator("#startRequestBtn").click();
    await expect(app.locator("#applicationForm")).toBeVisible({ timeout: 15_000 });
  };
  await open();
  const radio = app.locator("#applicationForm").getByRole("radio", { name: "تأشيرة فقط" });
  await fillApplication(app, {
    name: "TEST عميل المسودة", phone: "0912345678", travelers: ["TEST مسافر المسودة"], file: { name: "doc.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") },
    choice: async () => {
      await radio.check();
      await app.locator("#applicationForm").getByRole("radio", { name: /معتاد/ }).check();
    },
    traveler: async () => {
      for (const field of await app.locator("[data-traveler] input:visible, [data-traveler] select:visible").evaluateAll((els) => els.map((el) => ({ name: (el as HTMLInputElement).name, type: (el as HTMLInputElement).type })))) {
        if (!field.name.includes(".v.")) continue;
        if (field.type === "date") await app.fill(`[name="${field.name}"]`, new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
        else if (field.type === "text") await app.fill(`[name="${field.name}"]`, "TEST مدينة");
      }
    },
  });
  // Closed midway: the same step opens again with what was typed.
  await open();
  await expectStep(app, "review");
  await expect(app.locator('[data-review="contact"]')).toContainText("0912345678");
  // The files are not kept: sending asks for them again, and nothing is sent.
  await app.locator("#sendApplicationBtn").click();
  await expect(app.locator("#applicationErrors")).toContainText("ارفع الملف", { timeout: 15_000 });
  await expect(app.locator("#requestReference")).toHaveCount(0);
  await app.screenshot({ path: `${shots}/draft-app.png` });
  await backTo(app, "choice");
  await expect(app.locator("#draftNote")).toBeVisible();
  await expect(radio).toBeChecked();
  await pressNext(app);
  await expect(app.locator('[name="t0.fullName"]')).toHaveValue("TEST مسافر المسودة");
  // The passport number and birth date are never in the browser's open storage.
  const passport = await app.locator('[name="t0.passportNo"]').count() ? await app.inputValue('[name="t0.passportNo"]') : "";
  if (passport) expect(await app.evaluate(() => JSON.stringify(localStorage))).not.toContain(passport);
  await app.locator("#prevStepBtn").click();
  app.once("dialog", (dialog) => dialog.accept());
  await app.locator("#discardDraftBtn").click();
  await expect(app.locator("#draftNote")).toHaveCount(0, { timeout: 15_000 });
  await expectStep(app, "choice");
  await expect(radio).not.toBeChecked();
  // The new form works: a second traveler is added once, not twice.
  await app.locator('[data-count="1"]').click();
  await expect(app.locator("#countValue")).toHaveText("٢");
  await context.close();
});

test("control centre: a branch is added, edited and stopped", async ({ page }) => {
  await loginAsSeededAdmin(page);
  await page.goto("/admin/users");
  const panel = page.getByTestId("branches");
  const name = `TEST فرع ${Date.now()}`;
  await panel.getByRole("button", { name: "إضافة فرع" }).click({ timeout: 30_000 });
  await panel.getByLabel("اسم الفرع").fill(name);
  await panel.getByLabel("الرمز").fill(`T${Date.now()}`);
  await panel.getByRole("button", { name: "حفظ", exact: true }).click();
  const row = panel.getByRole("listitem").filter({ hasText: name });
  await expect(row).toContainText("الموظفون: 0");
  await row.getByRole("button", { name: "تعديل" }).click();
  await panel.getByLabel("العنوان").fill("شارع الاختبار");
  await panel.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(row).toContainText("شارع الاختبار");
  await row.getByRole("button", { name: "إيقاف" }).click();
  await expect(row).toContainText("متوقف");
  await panel.screenshot({ path: `${shots}/branches.png` });
});

test("signed in without the API's cookie: a country visa request is filed under the account", async ({ page }) => {
  await page.goto("/account/register");
  await page.locator("#fullName").fill("TEST صاحب حساب");
  await page.locator("#phone").fill(`+2499${String(Date.now()).slice(-8)}`);
  await page.locator("#password").fill("Test@12345");
  await page.getByRole("button", { name: "إنشاء الحساب" }).click();
  await expect(page).toHaveURL(/\/account$/, { timeout: 15_000 });
  await page.context().clearCookies(); // the browser blocks the API's cookie across domains
  const image = { name: "doc.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") };
  await page.goto("/services/south-sudan", { waitUntil: "networkidle" });
  const form = page.getByTestId("application-form");
  await form.getByRole("radio", { name: "تأشيرة فقط" }).check({ timeout: 20_000 });
  await webNext(page);
  const traveler = form.getByTestId("application-traveler").first();
  await traveler.getByLabel("الاسم كما في الجواز *").fill("TEST مسافر الحساب");
  await traveler.getByLabel("مدينة المغادرة *").fill("بورتسودان");
  await traveler.getByLabel("مطار الوصول *").fill("جوبا (JUB)");
  await traveler.getByLabel("تاريخ السفر *").fill(new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
  for (const name of ["صورة الجواز", "الصورة الشخصية"]) await traveler.locator(`[data-slot="${name}"] input`).setInputFiles(image);
  await webNextUntil(page, "contact");
  await form.getByLabel("اسمك *").fill("TEST صاحب حساب");
  await form.getByLabel("رقم الهاتف (واتساب) *").fill(`+2499${String(Date.now() + 1).slice(-8)}`);
  await webNextUntil(page, "review");
  await form.getByRole("button", { name: /إرسال الطلب/ }).click();
  const reference = page.getByTestId("application-reference");
  await expect(reference).toBeVisible({ timeout: 20_000 });
  const id = (await reference.innerText()).trim();
  const listed = page.waitForResponse((r) => r.url().endsWith("/api/customer/requests"));
  await page.goto("/account");
  await page.getByRole("tab", { name: "طلبات الخدمات" }).click();
  expect(((await (await listed).json()).data as { id: string }[]).map((r) => r.id)).toContain(id);
});
