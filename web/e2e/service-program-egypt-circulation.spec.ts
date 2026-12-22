import { execFileSync } from "node:child_process";
import path from "node:path";
import { test, expect, type Browser } from "@playwright/test";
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
