import { expect, test } from "@playwright/test";
import { assertNoHorizontalOverflow, loginAsSeededAdmin } from "./helpers";
import { a11yProblems } from "./support/a11y";

// The staff desk (owner's UX brief 2026-12-23): the list keeps its filters and
// its place, common filters are one press, and a case shows its money and its
// conversation in their own tabs. Synthetic data, real backend.
const BACKEND = "http://localhost:5000";

test("cases: «/» searches, a filter is saved and applied, and «رجوع» returns to the same list", async ({ page }) => {
  await loginAsSeededAdmin(page);
  const stamp = `${Date.now()}`.slice(-8);
  const name = `TEST-UX ملف ${stamp}`;
  const made = await page.request.post(`${BACKEND}/api/contact-requests`, { data: { name, phone: `2499${stamp}`, service: "اختبار الواجهة", message: "TEST-UX" } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const id = (await made.json()).data.id as string;
  await page.goto("/admin/cases");
  await expect(page.getByRole("button", { name: new RegExp(name) })).toBeVisible({ timeout: 15_000 });

  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "اسم أو هاتف أو رقم الطلب" })).toBeFocused();
  await page.keyboard.type(name);
  await expect(page.getByRole("button", { name: /TEST-UX ملف/ })).toHaveCount(1, { timeout: 15_000 });
  // What was searched for (a name, a phone) is never in the address.
  expect(decodeURIComponent(page.url())).not.toContain(stamp);

  await page.getByTestId("case-payment-filter").selectOption("CONFIRMED");
  await expect(page).toHaveURL(/payment=CONFIRMED/);
  const saved = page.getByTestId("saved-filters");
  await saved.getByRole("button", { name: "احفظ هذه التصفية" }).click();
  await saved.getByLabel("اسم التصفية").fill("مؤكدة الدفع");
  await saved.getByRole("button", { name: "حفظ", exact: true }).click();
  await saved.getByRole("button", { name: "مسح التصفية" }).click();
  await expect(page.getByTestId("case-payment-filter")).toHaveValue("ALL");
  await saved.getByRole("button", { name: "مؤكدة الدفع", exact: true }).click();
  await expect(page.getByTestId("case-payment-filter")).toHaveValue("CONFIRMED");
  // Kept after a reload, for this employee in this browser; no customer data in it.
  await page.reload();
  await expect(page.getByTestId("case-payment-filter")).toHaveValue("CONFIRMED", { timeout: 15_000 });
  await expect(saved.getByRole("button", { name: "مؤكدة الدفع", exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(stamp);

  await saved.getByRole("button", { name: "مسح التصفية" }).click();
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(new RegExp(`requestId=${id}`));
  const tabs = page.getByRole("group", { name: "أقسام الملف" });
  for (const tab of ["السعر والدفع", "محادثة العميل", "نظرة عامة"]) {
    await tabs.getByRole("button", { name: tab }).click();
    await expect(tabs.getByRole("button", { name: tab })).toHaveAttribute("aria-pressed", "true");
  }
  expect(await a11yProblems(page)).toEqual([]);
  // A refresh, or a link to a section, opens that section.
  await page.setViewportSize({width: 390, height: 840});
  await page.getByLabel("انتقل إلى قسم").selectOption("travelers");
  await expect(page).toHaveURL(/tab=travelers/);
  await page.setViewportSize({width: 1440, height: 900});
  await tabs.getByRole("button", { name: "السعر والدفع" }).click();
  await expect(page).toHaveURL(/tab=money/);
  await page.reload();
  await expect(tabs.getByRole("button", { name: "السعر والدفع" })).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  await page.getByTestId("case-back").click();
  await expect(page.getByRole("button", { name: new RegExp(name) })).toBeVisible();
  await expect(page).not.toHaveURL(/requestId=/);
});

for (const path of ["/admin/operations", "/admin/workboard", "/admin/cases", "/admin/egypt", "/admin/payment-review"]) {
  test(`${path}: every control has a name and readable text`, async ({ page }) => {
    await loginAsSeededAdmin(page);
    await page.goto(path, { waitUntil: "networkidle" });
    expect(await a11yProblems(page)).toEqual([]);
  });
}

test("staff pages fit a phone", async ({ browser, page }) => {
  test.setTimeout(120_000);
  await loginAsSeededAdmin(page);
  const phone = await browser.newContext({ viewport: { width: 393, height: 727 }, isMobile: true, hasTouch: true, locale: "ar", baseURL: "http://localhost:3000", storageState: await page.context().storageState() });
  const small = await phone.newPage();
  for (const path of ["", "/manager", "/workboard", "/cases", "/payment-review", "/invoices", "/support", "/umrah", "/umrah/groups", "/egypt", "/ferries", "/services", "/visas", "/service-prices", "/users"]) {
    await small.goto(`/admin${path}`, { waitUntil: "networkidle" });
    await expect(small.locator("h1, h2").first()).toBeVisible({ timeout: 15_000 });
    expect.soft(await assertNoHorizontalOverflow(small), path || "/admin").toBeLessThanOrEqual(1);
  }
  await phone.close();
});

test("desk: filter payment evidence without submitting a decision", async ({ page }) => {
  await loginAsSeededAdmin(page);
  const items = ["أحمد", "مريم"].map((customerName, i) => ({
    id: "desk-pay-" + i, reference: "TEST-" + i, customerName, source: "contact_request",
    paymentStatus: "UNDER_REVIEW", service: "زيارة", amount: 20, currency: "SDG",
    needsConfirmReason: !i, receiptDocumentId: i ? "test-doc" : null,
  }));
  await page.route("**/dashboard/operations", route => route.fulfill({json:{success:true,data:{items}}}));
  await page.goto("/admin/payment-review");
  const filters = page.getByRole("group", {name:"قوائم الدفعات"});
  await filters.getByRole("button", {name:/تحتاج سبب التأكيد/}).click();
  await expect(page.locator("article")).toHaveCount(1);
  await expect(page.locator("article")).toContainText("أحمد");
  await filters.getByRole("button", {name:/بإيصال مرفق/}).click();
  await expect(page.getByTestId("payment-receipt-link")).toBeVisible();
  await page.getByPlaceholder(/بحث بالعميل/).fill("TEST-٠");
  await expect(page.locator("article")).toHaveCount(0);
  await page.getByRole("button", {name:"مسح البحث"}).click();
  await expect(page.locator("article")).toContainText("مريم");
  await page.goto("/admin/invoices");
  await page.locator('a[href="#finance-invoices"]').click();
  await expect(page).toHaveURL(/#finance-invoices$/);
});

test("desk: filter staff by role and status, then inspect the manager's team by branch", async ({page}) => {
  await loginAsSeededAdmin(page);
  const users = ["أحمد","مريم"].map((fullName,i) => ({
    id:"test-"+i, fullName, employeeNo:"TEST-"+i, role:i?"EMPLOYEE":"ACCOUNTANT",
    status:i?"ACTIVE":"SUSPENDED", email:"staff"+i+"@example.org",
  }));
  await page.route("**/api/users", route => route.fulfill({json:{success:true,data:users}}));
  await page.goto("/admin/users");
  await page.getByRole("group",{name:"حالة الموظف"}).getByRole("button",{name:/موقوف/}).click();
  await expect(page.getByLabel("حالة أحمد")).toBeVisible();
  await page.getByLabel("تصفية حسب الدور").selectOption("EMPLOYEE");
  await expect(page.getByText("لا توجد نتائج.",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:/جميع الحسابات/}).click();
  await expect(page.getByLabel("حالة مريم")).toBeVisible();

  const employees = users.map((u,i)=>({id:u.id,name:u.fullName,branch:i?"كسلا":"بورتسودان",open:i,completed:1}));
  await page.route("**/manager-overview",route => route.fulfill({json:{success:true,data:{
    at:"2026-12-31", employees, branches:[], departments:[],
    cards:[{key:"work",label:"طلبات",group:"العمل",count:1},{key:"money",label:"دفعات",group:"المال",count:1}],
  }}}));
  await page.goto("/admin/manager");
  await page.getByRole("group",{name:"عرض مؤشرات المدير"}).getByRole("button",{name:"المال"}).click();
  await expect(page.getByTestId("card-money")).toBeVisible();
  await expect(page.getByTestId("card-work")).toHaveCount(0);
  await page.getByPlaceholder("بحث بالموظف أو الفرع").fill("كسلا");
  await expect(page.locator("table tbody tr")).toHaveCount(1);
  await expect(page.locator("table tbody tr")).toContainText("مريم");
});

test("finance ledger: open a draft without posting and browse the finance workspaces", async ({ page }) => {
  await loginAsSeededAdmin(page);
  await page.goto("/admin/ledger");
  await page.getByRole("button", { name: "افتتاح صندوق عملة" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("المبلغ")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  for (const section of ["الموردون", "المديونيات", "المصروفات", "ربح المعاملات", "سجل اليوم", "الأرباح الشهرية", "حسب الفرع", "حسب الموظف", "المركز المالي", "الصندوق اليومي"]) {
    await page.getByText(section, { exact: true }).first().click();
  }
  await expect(page.getByRole("button", { name: "افتتاح صندوق عملة" })).toBeVisible();
});

test("treasury: bank ledger and chart are reachable without posting a voucher", async ({page}) => {
  await loginAsSeededAdmin(page);
  await page.goto("/admin/treasury");
  await page.getByRole("button", {name:"شجرة الحسابات",exact:true}).click();
  await expect(page.getByRole("heading",{name:"ميزان حركات دفتر البنوك بالجنيه السوداني"})).toBeVisible();
  await expect(page.getByText("1 · الأصول",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"كشف القيود",exact:true}).click();
  await expect(page.getByLabel("بحث بالمرجع أو رمز الحساب أو البيان")).toBeVisible();
});

test("general ledger: manager can inspect statements, postings and payroll without posting",async ({page})=>{
  await loginAsSeededAdmin(page);
  await page.goto("/admin/accounts");
  await expect(page.getByText(/ميزانية تشغيلية تراكمية/)).toBeVisible();
  await page.getByRole("button",{name:"القيود التلقائية",exact:true}).click();
  await expect(page.getByText(/القيود النشطة/)).toBeVisible();
  await page.getByRole("button",{name:"الرواتب والسلف",exact:true}).click();
  await expect(page.getByRole("button",{name:"إضافة حركة موظف"})).toBeDisabled();
});

test("finance center: report, export and close controls are reachable without approving anything",async ({page})=>{
  await loginAsSeededAdmin(page);
  await page.goto("/admin/finance-center");
  await expect(page.getByRole("link",{name:"تنزيل Excel"})).toHaveAttribute("href",/format=xlsx/);
  await page.getByRole("button",{name:"الإقفال والأرشيف",exact:true}).click();
  await expect(page.getByRole("heading",{name:"أرشيف التقارير المقفلة"})).toBeVisible();
  await page.getByRole("button",{name:"العمولات",exact:true}).click();
  await expect(page.getByText(/نسبة من صافي المعاملة/)).toBeVisible();
});

test("oversight: the manager can inspect the bank import and controls without posting",async ({page})=>{
  await loginAsSeededAdmin(page);
  await page.goto("/admin/oversight");
  await page.getByRole("button",{name:"كشوف البنوك",exact:true}).click();
  await expect(page.getByLabel("ملف الكشف")).toHaveAttribute("accept",/xlsx/);
  await expect(page.getByLabel("رصيد أول الفترة")).toBeVisible();
  await expect(page.getByLabel("رصيد آخر الفترة")).toBeVisible();
  await expect(page.getByRole("button",{name:"معاينة المطابقات"})).toBeDisabled();
  await page.getByRole("button",{name:"السيولة والتقييم",exact:true}).click();
  await expect(page.getByRole("heading",{name:"التقييم الإداري بالجنيه السوداني"})).toBeVisible();
});
