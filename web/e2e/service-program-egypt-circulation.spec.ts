import { execFileSync } from "node:child_process";
import path from "node:path";
import { test, expect, type Browser } from "@playwright/test";
import { webNext, webNextUntil } from "./app-steps";
import { loginAsSeededAdmin, readTrackingLoginCode } from "./helpers";

// The Egypt circular after the approval (owner brief 2026-12-22, 11.8–11.9):
// the emergency service chosen by the customer, and moving an issued
// circular through the agency's approval. Synthetic data only.
const BACKEND = "http://localhost:5000";
const headers = { Origin: "http://localhost:3000" };
const shots = process.env.SHOT_DIR || "test-results";
const inDays = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Khartoum" }).format(new Date(Date.now() + days * 86_400_000));

// A paid overland request with its approval issued, written directly.
function approvedRequest(phone: string, entryDate: string, circular: boolean): string {
  const script = `
    import("./src/config/database.js").then(async ({ default: prisma }) => {
      const visa = await prisma.visaType.findUnique({ where: { code: "VISA-EGYPT-CLEARANCE-BORDER" } });
      const staff = await prisma.user.findFirst({ where: { role: "SUPER_ADMIN" } });
      const file = (kind, label) => ({ kind, label, fileName: label + ".pdf", storagePath: "contact-request-deliverables/test.pdf", mimeType: "application/pdf", sizeBytes: 10, uploadedByUserId: staff.id, publishedAt: new Date(), issuedOn: new Date() });
      const row = await prisma.contactRequest.create({ data: { name: "TEST عميل التعميم", phone: "+${phone}", phoneNormalized: "${phone}", message: "TEST", visaTypeId: visa.id, service: visa.name, requestKind: "SERVICE_APPLICATION", pricingMode: "FIXED",
        paymentStatus: "CONFIRMED", executionStartedAt: new Date(), travelEntryDate: new Date("${entryDate}T00:00:00Z"), circularProcessingAt: ${circular} ? new Date() : null,
        intakeData: { egyptRoute: { entryMode: "BORDER", entryPort: "أرقين" }, egyptTravel: { entryMode: "BORDER", bookingStatus: "EXISTING", entryDate: "${entryDate}" } },
        invoice: { create: { amount: 80, currency: "USD", status: "APPROVED" } }, travelers: { create: [{ fullName: "TEST مسافر" }] },
        deliverables: { create: [file("APPROVAL", "الموافقة"), ...(${circular} ? [file("CIRCULAR", "التعميم")] : [])] } } });
      process.stdout.write(row.id);
      await prisma.$disconnect();
    });`;
  return execFileSync("node", ["-e", script], { cwd: path.resolve(__dirname, "../../backend"), encoding: "utf8" }).trim();
}

async function track(browser: Browser, phone: string) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  expect((await context.request.post(`${BACKEND}/api/tracking/request-code`, { headers, data: { phone: `+${phone}` } })).ok()).toBeTruthy();
  expect((await context.request.post(`${BACKEND}/api/tracking/verify-code`, { headers, data: { phone: `+${phone}`, code: readTrackingLoginCode(phone) } })).ok()).toBeTruthy();
  const page = await context.newPage();
  await page.goto("http://localhost:3000/track");
  await expect(page.getByTestId("egypt-journey")).toBeVisible({ timeout: 20_000 });
  return { context, page };
}

test("under 72 hours: the emergency fee is shown, agreed to, and becomes its own payment", async ({ browser }) => {
  test.setTimeout(90_000);
  const phone = `2499${String(Date.now()).slice(-8)}`;
  approvedRequest(phone, inDays(3), false);
  const { context, page } = await track(browser, phone);
  try {
    const panel = page.getByTestId("egypt-emergency");
    await expect(panel.getByTestId("egypt-emergency-total")).toHaveText("100 USD");
    const choose = panel.getByRole("button", { name: "اختيار التعميم الطارئ" });
    await expect(choose).toBeDisabled();
    await panel.screenshot({ path: `${shots}/egypt-emergency.png` });
    await panel.getByRole("checkbox").check();
    await choose.click();
    await expect(panel).toHaveAttribute("data-state", "AWAITING_PAYMENT", { timeout: 15_000 });
    await expect(page.getByText("التعميم الطارئ لمصر", { exact: true }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
  } finally {
    await context.close();
  }
});

test("an issued circular moves only after the agency approves", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const phone = `2499${String(Date.now() + 1).slice(-8)}`;
  const id = approvedRequest(phone, inDays(20), true);
  const customer = await track(browser, phone);
  try {
    await customer.page.getByRole("button", { name: "طلب إعادة التعميم" }).click();
    const form = customer.page.getByTestId("egypt-change-form");
    await form.getByLabel("الموعد الجديد *").fill(inDays(30));
    await form.getByRole("button", { name: "إرسال الطلب" }).click();
    const row = customer.page.getByTestId("egypt-change-row");
    await expect(row).toContainText("في انتظار موافقة الوكالة على تغيير موعد التعميم", { timeout: 15_000 });
    await customer.page.getByTestId("egypt-prep").screenshot({ path: `${shots}/egypt-change.png` });

    await loginAsSeededAdmin(page);
    await page.goto("/admin/egypt");
    await page.locator('[data-egypt-count="CHANGE_REQUESTED"]').click();
    await expect(page.locator(`[data-egypt-id="${id}"]`)).toContainText("طلب إعادة التعميم");
    await page.goto(`/admin/cases?requestId=${id}&tab=egypt`);
    const changes = page.getByTestId("case-changes");
    await expect(changes).toContainText(inDays(30));
    await changes.screenshot({ path: `${shots}/egypt-change-staff.png` });
    await changes.getByRole("button", { name: "الموافقة على التغيير" }).click();
    await expect(changes.locator('[data-change-status="AGENCY_APPROVED"]')).toBeVisible({ timeout: 15_000 });

    await customer.page.reload();
    await expect(customer.page.getByTestId("egypt-change-row")).toContainText("التعميم الجديد قيد الإصدار", { timeout: 20_000 });
    await expect(customer.page.getByTestId("egypt-prep")).toContainText(inDays(30));
  } finally {
    await customer.context.close();
  }
});

test("terms: a timed one-month offer shows on the form", async ({ page }) => {
  await loginAsSeededAdmin(page);
  await page.goto("/admin/settings");
  const terms = page.getByTestId("egypt-terms");
  await terms.getByRole("checkbox", { name: "عرض بصلاحية مختلفة" }).check();
  await terms.getByLabel("اسم العرض").fill("TEST عرض الشهر");
  await terms.getByLabel("آخر يوم للعرض").fill(inDays(5));
  await terms.getByRole("button", { name: "حفظ الشروط" }).click();
  await expect(terms.getByRole("status")).toContainText("حُفظت الشروط");
  const offered = await (await page.request.get(`${BACKEND}/api/egypt-terms/public`)).json();
  expect(offered.data.validityMonths).toBe(1);
  await terms.getByRole("checkbox", { name: "عرض بصلاحية مختلفة" }).uncheck();
  await terms.getByRole("button", { name: "حفظ الشروط" }).click();
  await expect(terms.getByRole("status")).toContainText("حُفظت الشروط");
});

test("website form: two travelers and a bus ticket become one request with a linked inquiry", async ({ page }) => {
  test.setTimeout(120_000);
  await loginAsSeededAdmin(page);
  const admin = page.request;
  const visas = (await (await admin.get(`${BACKEND}/api/visa-types?limit=200`)).json()).data as { id: string; code: string }[];
  const border = visas.find((v) => v.code === "VISA-EGYPT-CLEARANCE-BORDER")!.id;
  expect((await admin.patch(`${BACKEND}/api/visa-types/${border}`, { headers, data: { pricingMode: "FIXED", basePrice: 80, currency: "USD", priceUnit: "PER_TRAVELER", active: true } })).ok()).toBeTruthy();
  try {
    const passport = path.join(__dirname, "fixtures", "sample-document.png");
    await page.goto("/visas/egypt-security-approval", { waitUntil: "networkidle" });
    await page.locator('[data-code="VISA-EGYPT-CLEARANCE-BORDER"]').click();
    await expect(page.getByTestId("egypt-terms-validity")).toContainText("3 أشهر من تاريخ إصدارها");
    await page.getByRole("radio", { name: /تذكرة باص/ }).check();
    await webNextUntil(page, "travelers");
    await page.getByPlaceholder("الاسم كما في الجواز").fill("TEST المسافر الأول");
    await page.getByPlaceholder("رقم الجواز").fill("TESTA1");
    await page.getByLabel("تاريخ الميلاد *").first().fill("1990-05-01");
    await page.locator('input[type="file"]').first().setInputFiles(passport);
    await expect(page.getByText("تم رفع الجواز بنجاح", { exact: true })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "إضافة مسافر" }).click();
    const second = page.getByTestId("egypt-extra-traveler");
    await second.getByLabel("الاسم كما في الجواز *").fill("TEST المسافر الثاني");
    await second.getByLabel("رقم الجواز *").fill("TESTB2");
    await second.getByLabel("تاريخ الميلاد *").fill("1992-05-01");
    await second.locator('input[type="file"]').setInputFiles(passport);
    await expect(second.getByRole("status")).toContainText("تم رفع", { timeout: 60_000 });
    await webNextUntil(page, "route");
    await page.getByTestId("egypt-entry-port").fill("أرقين");
    // The bus ticket needs its city and date before going on.
    await page.getByRole("button", { name: /^التالي/ }).click();
    await expect(page.getByTestId("step-problems")).toContainText("أدخل مدينة المغادرة");
    await page.getByTestId("egypt-bus-city").fill("عطبرة");
    await page.getByTestId("egypt-travel-date").fill(inDays(30));
    await webNext(page);
    await page.getByPlaceholder("+249...").fill(`+2499${String(Date.now()).slice(-8)}`);
    await webNextUntil(page, "review");
    await expect(page.getByTestId("egypt-payment-notice")).toBeVisible();
    await expect(page.getByTestId("egypt-payment-notice")).toContainText("غير قابلة للاسترداد");
    await expect(page.getByTestId("egypt-total-amount")).toHaveText("160 USD");
    await page.getByTestId("egypt-confirm-total").check();
    const submitted = page.waitForResponse((r) => /\/intake-drafts\/[^/]+\/submit$/.test(r.url()));
    await page.getByRole("button", { name: "إرسال طلب الموافقة" }).click();
    const answer = await submitted;
    expect(answer.status(), await answer.text()).toBe(201);
    const id = (await answer.json()).data.id;
    const detail = (await (await admin.get(`${BACKEND}/api/contact-requests/${id}`)).json()).data;
    expect(detail.travelers).toHaveLength(2);
    expect(new Set(detail.documents.map((d: { travelerId: string }) => d.travelerId)).size).toBe(2);
    expect(Number(detail.invoice.amount)).toBe(160);
    expect(detail.linkedRequests).toHaveLength(1);
    expect(detail.pricingSnapshot.terms.validityMonths).toBe(3);
    expect(detail.travelEntryDate.slice(0, 10)).toBe(inDays(30));
  } finally {
    await admin.patch(`${BACKEND}/api/visa-types/${border}`, { headers, data: { pricingMode: "QUOTE", active: false } });
  }
});
