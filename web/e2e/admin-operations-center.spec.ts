import { test, expect, type Browser, type Page } from "@playwright/test";
import { assertNoHorizontalOverflow, loginAsSeededAdmin } from "./helpers";

// Operations Center (design system Phase 2), desktop. The mobile checks
// (filters, refresh, search, no overflow) stay in web.spec.ts.

const BACKEND = "http://localhost:5000";
const WEB = "http://localhost:3000";

async function staffPage(browser: Browser, admin: Page, role: "EMPLOYEE" | "ACCOUNTANT") {
  const email = `ops-${role.toLowerCase()}-${Date.now()}@nasaem-platform.local`;
  const password = "Staff@12345";
  const created = await admin.request.post(`${BACKEND}/api/users`, { headers: { Origin: WEB }, data: { fullName: `اختبار مركز العمليات ${role}`, email, password, role } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  expect((await page.request.post(`${BACKEND}/api/auth/login`, { data: { email, password } })).ok()).toBeTruthy();
  return { context, page };
}

// Records every failed API response the page itself makes.
function failedApiCalls(page: Page) {
  const failures: string[] = [];
  page.on("response", (response) => {
    if (response.url().startsWith(`${BACKEND}/api/`) && response.status() >= 400) failures.push(`${response.status()} ${response.url().replace(BACKEND, "")}`);
  });
  return failures;
}

test.describe("Operations Center — desktop", () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test("SUPER_ADMIN: service queues, the 6-column table, read-only payments and team workload", async ({ page }) => {
    await loginAsSeededAdmin(page);
    const failures = failedApiCalls(page);
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "مركز العمليات", level: 1 })).toBeVisible();
    await expect(page.getByText("تعذر تحميل مركز العمليات")).toHaveCount(0);

    const queues = page.getByRole("region", { name: "قوائم العمل" });
    for (const label of ["الموافقة الأمنية", "العمرة", "مستندات للمراجعة", "دفعات للمراجعة", "سفر قريب", "متأخرة عن الموعد"]) {
      await expect(queues.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(page.getByRole("heading", { name: "الموافقة الأمنية — حسب تاريخ السفر" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "العمرة — حسب الإجراء المطلوب" })).toBeVisible();

    const table = page.getByRole("table", { name: "ما يحتاج إجراءً الآن" });
    await expect(table.getByRole("columnheader")).toHaveText(["العميل والطلب", "الأولوية", "الحالة", "الدفع", "الموظف المسؤول", "الإجراء التالي"]);

    // Payments: a summary and a link only; decisions stay on /admin/payment-review.
    const payments = page.getByRole("region", { name: "ملخص الدفعات" });
    await expect(payments.getByRole("link", { name: /فتح صفحة مراجعة الدفعات/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /تأكيد الدفع|رفض/ })).toHaveCount(0);

    await expect(page.getByRole("region", { name: "توزيع العمل" })).toBeVisible();
    expect(await assertNoHorizontalOverflow(page)).toBeLessThanOrEqual(1);
    expect(failures).toEqual([]);
  });

  test("EMPLOYEE: the same queues without the manager's team workload", async ({ browser, page }) => {
    await loginAsSeededAdmin(page);
    const { context, page: employee } = await staffPage(browser, page, "EMPLOYEE");
    const failures = failedApiCalls(employee);
    await employee.goto("/admin");
    await expect(employee.getByRole("heading", { name: "الموافقة الأمنية — حسب تاريخ السفر" })).toBeVisible();
    await expect(employee.getByRole("region", { name: "توزيع العمل" })).toHaveCount(0);
    expect(failures).toEqual([]);
    await context.close();
  });

  test("ACCOUNTANT: general queues and payments; no service queues it may not read, no failed calls", async ({ browser, page }) => {
    await loginAsSeededAdmin(page);
    const { context, page: accountant } = await staffPage(browser, page, "ACCOUNTANT");
    const failures = failedApiCalls(accountant);
    await accountant.goto("/admin");
    await expect(accountant.getByRole("region", { name: "قوائم العمل" }).getByText("دفعات للمراجعة", { exact: true })).toBeVisible();
    await expect(accountant.getByRole("heading", { name: "الموافقة الأمنية — حسب تاريخ السفر" })).toHaveCount(0);
    await expect(accountant.getByRole("region", { name: "ملخص الدفعات" })).toBeVisible();
    await expect(accountant.getByText("تعذر تحميل مركز العمليات")).toHaveCount(0);
    expect(failures).toEqual([]);
    await context.close();
  });

  test("a request row opens its workspace", async ({ page }) => {
    await loginAsSeededAdmin(page);
    // A real customer request through the public API, so there is a row to open.
    const created = await page.request.post(`${BACKEND}/api/contact-requests`, {
      headers: { Origin: WEB },
      multipart: { name: `OPS-E2E ${Date.now()}`, phone: `0912${String(Date.now()).slice(-6)}`, message: "Operations Center open-row check", service: "استفسار عام" },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const id = (await created.json()).data.id as string;

    await page.goto("/admin");
    await page.getByRole("textbox", { name: "بحث في الطلبات" }).fill(id);
    await page.getByRole("link", { name: `فتح ${id}` }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/cases\\?requestId=${id}`));
  });
});

test("desk shortcuts combine ownership, Arabic search and queue status without guessing missing owners", async ({ page }) => {
  await loginAsSeededAdmin(page);
  const items = ["أحمد", "مريم", "عمر"].map((customerName, i) => ({
    source: i === 2 ? "contact_request" : "order", customerName, id: "desk-" + i,
    reference: "TEST-" + i, phone: "090000123" + i, service: "استفسار",
    status: i === 1 ? "UNDER_REVIEW" : "NEW", paymentStatus: i === 1 ? "UNDER_REVIEW" : "PENDING",
    assignedUserId: i === 0 ? "desk-other" : null, assignedUser: i === 0 ? "موظف آخر" : null,
    nextAction: { key: "REVIEW", label: "مراجعة" }, updatedAt: new Date().toISOString(),
  }));
  await page.route("**/dashboard/operations", route => route.fulfill({ json: { success: true, data: { items, queues: {} } } }));
  await page.goto("/admin");
  const rows = page.locator('#desk-requests [role="rowgroup"] [role="row"]');
  await expect(rows).toHaveCount(3);
  await page.getByRole("button", { name: /طلبات جديدة/ }).click();
  await expect(rows).toHaveCount(2);
  const search = page.getByRole("textbox", { name: "بحث في الطلبات" });
  await search.fill("احمد");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("أحمد");
  await search.fill("٠٩٠٠ ٠٠١٢٣٢");
  await expect(rows).toContainText("عمر");
  await page.getByRole("button", { name: "مسح التصفية" }).click();
  await page.getByRole("button", { name: "بلا موظف", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("مريم");
  await page.getByRole("button", { name: /إيصالات للمراجعة/ }).click();
  await expect(rows).toHaveCount(1);
});

test("Egypt travel before circular stays separate from approvals and shift handoff", async ({ page }) => {
  await loginAsSeededAdmin(page);
  const base = { name: "حالة تجريبية", travelDate: "2027-01-01", daysUntil: 0, assignedUser: null,
    documentIssues: [], approvalIssued: true, circularStatus: "NOT_STARTED", nextAction: "بدء تجهيز التعميم" };
  const staff = [{ id: "fake", fullName: "موظف الاختبار" }];
  const rows = [
    { ...base, id: "tomorrow", daysUntil: 1, travelDate: "2027-01-02", circularStatus: "PROCESSING", nextAction: "رفع ملف التعميم" },
    { ...base, id: "today", assignedUser: staff[0] },
    { ...base, id: "issued", circularStatus: "ISSUED" },
    { ...base, id: "closed", status: "CLOSED" },
    { ...base, id: "later", daysUntil: 2 },
    { ...base, id: "approval", approvalIssued: false, nextAction: "متابعة الموافقة" },
  ];
  await page.route("**/contact-requests/egypt/queue**", route => route.fulfill({ json: { success: true, data: { rows, filterCounts: {} } } }));
  await page.route("**/contact-requests/shift-handoffs", route => route.fulfill({ json: { success: true, data: { rows: [], staff } } }));
  await page.goto("/admin");
  const links = page.getByRole("region", { name: /وبانتظار التعميم/ }).getByRole("link");
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveAttribute("href", "/admin/cases?requestId=today");
  await expect(links.first()).toContainText(/اليوم.*موظف الاختبار.*بدء تجهيز التعميم/);
  await expect(links.last()).toContainText(/غداً.*عيّن مسؤولاً.*رفع ملف التعميم/);
  await expect(page.getByRole("region", { name: /بانتظار موافقة مصر/ }).getByRole("link")).toHaveAttribute("href", "/admin/cases?requestId=approval");
  await expect(page.getByRole("heading", { name: /تسليم الوردية/ })).toBeVisible();
});

test("Naseem shows sale-only follow-up and opens the chat without sending", async ({ page }) => {
  await loginAsSeededAdmin(page);
  const chat = { id: "fake-chat", displayName: "محادثة اختبار", waId: "00000000", mode: "BOT" };
  const offer = { ...chat, origin: "AAA", destination: "BBB", departure: "2027-01-04", assignedTo: "موظف الاختبار",
    sentAt: "2027-01-01T08:00:00Z", totalSdg: 30000, drop: { totalSdg: 22000, observedAt: "2027-01-01T09:00:00Z" } };
  const writes: string[] = [];
  await page.route("**/whatsapp-bot/admin/**", route => {
    const req = route.request();
    if (!["GET", "OPTIONS"].includes(req.method())) {
      writes.push(req.method());
      return route.abort();
    }
    const path = new URL(req.url()).pathname;
    const data = path.endsWith("/flight-followups") ? { day: "2027-01-01", sentToday: 3, pendingToday: 1, pending: 1, rows: [offer] }
      : path.endsWith("/fake-chat") ? { ...chat, windowOpen: true, messages: [] } : [];
    return route.fulfill({ json: { success: true, data } });
  });
  await page.goto("/admin/whatsapp");
  const queue = page.getByRole("region", { name: "متابعة عروض الطيران" });
  await expect(queue).toContainText("أرسل نسيم 3");
  await queue.locator("summary").click();
  await expect(queue).toContainText("انخفض سعر البيع إلى 22,000");
  await expect(queue).not.toContainText(/التكلفة|الهامش/);
  await queue.getByRole("button", { name: /فتح المحادثة للمتابعة/ }).click();
  await expect(page.getByRole("heading", { name: chat.displayName })).toBeVisible();
  expect(writes).toEqual([]);
});
