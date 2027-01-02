import path from "node:path";
import { test, expect, request as newRequest, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { fillApplication, fillIntake, pickSailing, webNext, webNextUntil } from "../e2e/app-steps";

// The eight services on a deployed QA, website and app, with synthetic people
// and fixture prices named TEST (owner approval 2026-12-23). Each website
// request goes from the form to the file the signed-in customer downloads.
// The app's requests, reviewed quotations and flights are followed with the
// phone's code, read by the test administrator from the QA-only inbox.
const WEB = process.env.QA_WEB || "http://localhost:3000";
const API = process.env.QA_API || "http://localhost:5000/api";
const APP = "http://localhost:8093";
const shots = process.env.SHOT_DIR || "../test-results/qa";
const secret = process.env.QA_TEST_ACCOUNTS_PASSWORD || "";
const image = path.join(__dirname, "../e2e/fixtures/sample-document.png");
const PDF = { name: "test.pdf", mimeType: "application/pdf", get buffer() { return Buffer.from(`%PDF-1.4\n%${Math.random()}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`); } }; // a new file each time: one receipt file for two requests is a duplicate
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
let serial = Number(String(Date.now()).slice(-8));
const next = () => String((serial += 7)).slice(-8).padStart(8, "1");
// Reserved QA test numbers (0900 00 xxxx): one for the website, one for the app.
const WEB_PHONE = `090000${next().slice(-4)}`;
const APP_PHONE = `090000${next().slice(-4)}`;
const COUNTRIES = [
  { code: "VISA-ETHIOPIA", price: "VISA_ETHIOPIA", slug: "ethiopia", airport: "أديس أبابا (ADD)", amount: "71" },
  { code: "VISA-UGANDA", price: "VISA_UGANDA", slug: "uganda", airport: "عنتيبي (EBB)", amount: "91" },
  { code: "VISA-SOUTH-SUDAN", price: "VISA_SOUTH_SUDAN", slug: "south-sudan", airport: "جوبا (JUB)", amount: "111" },
];
// Moved on when an earlier run already registered this vessel on that day.
let sailDay = 40 + (serial % 100);
const flightNumber = `T${next().slice(-5)}`;

type Staff = Record<"admin" | "employee" | "accountant", APIRequestContext>;
let staff: Staff;
let customer: Page;
const errors: string[] = [];
const undo: Array<() => Promise<unknown>> = [];
type Row = Record<string, unknown> & { id: string };

const url = (p: string) => `${API}${p}`;
async function ok(res: { ok(): boolean; text(): Promise<string>; json(): Promise<{ data: Row }>; url(): string; status(): number }) {
  expect(res.ok(), `${res.url()} ${res.status()} ${res.ok() ? "" : await res.text()}`).toBeTruthy();
  return (await res.json()).data as Row & Record<string, never>;
}
const post = async (who: keyof Staff, p: string, data: object = {}) => ok(await staff[who].post(url(p), { data }));
const get = async (who: keyof Staff, p: string) => ok(await staff[who].get(url(p)));

async function newCustomer(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
  const page = await context.newPage();
  // Google's sign-in script loads its parts from gstatic, which a test machine
  // may not reach: that is the only message left out.
  page.on("pageerror", (error) => { if (error.message !== "gis is not defined") errors.push(`${page.url()}: ${error.message}`); });
  page.on("response", (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
  await page.goto(`${WEB}/account/register`, { waitUntil: "networkidle" });
  await page.locator("#fullName").fill("TEST عميل القبول");
  await page.locator("#phone").fill(`+2499${next()}`);
  await page.locator("#password").fill(`Synthetic@${next()}`);
  await page.getByRole("button", { name: "إنشاء الحساب" }).click();
  await expect(page).toHaveURL(/\/account$/, { timeout: 30_000 });
  return page;
}

test.describe.configure({ mode: "default" });

let familyPrice = "501 SAR";
test.beforeAll(async ({ browser }, info) => {
  info.setTimeout(180_000);
  expect(secret, "QA_TEST_ACCOUNTS_PASSWORD").not.toBe("");
  const proxy = /localhost/.test(API) || !process.env.HTTPS_PROXY ? {} : { proxy: { server: process.env.HTTPS_PROXY } };
  const login = async (role: string) => {
    const api = await newRequest.newContext({ ...proxy, extraHTTPHeaders: { Origin: WEB, "X-Requested-With": "XMLHttpRequest" } });
    const res = await api.post(url("/auth/login"), { data: { email: `qa-test-${role}@nasaem.invalid`, password: secret } });
    expect(res.ok(), `${role} ${res.status()}`).toBeTruthy();
    return api;
  };
  staff = { admin: await login("admin"), employee: await login("employee"), accountant: await login("accountant") };

  // Fixture prices, accounts, sailing and flight; all closed again afterwards.
  // A price a manager already set on QA stays as it is: the run uses it.
  const groups = (await get("admin", "/service-prices")) as unknown as { code: string; prices: { amount: string; currency: string; inForce: boolean; minAge: number | null; maxAge: number | null }[] }[];
  const adult = groups.find((g) => g.code === "FAMILY_VISIT")?.prices.find((x) => x.inForce && (x.minAge ?? 0) <= 30 && (x.maxAge ?? 200) >= 40);
  if (adult) familyPrice = `${Number(adult.amount)} ${adult.currency}`;
  for (const [code, amount, currency] of [...COUNTRIES.map((c) => [c.price, c.amount, "USD"]), ...(adult ? [] : [["FAMILY_VISIT", "501", "SAR"]])]) {
    const { id } = await post("admin", "/service-prices", { code, amount, currency, ...(code === "FAMILY_VISIT" ? { minAge: 0, maxAge: null } : {}) });
    undo.push(() => staff.admin.post(url(`/service-prices/${id}/end`), { data: {} }));
  }
  const visas = (await get("admin", "/visa-types?limit=200")) as unknown as Row[];
  const border = visas.find((v) => v.code === "VISA-EGYPT-CLEARANCE-BORDER")!;
  const patchVisa = (data: object) => staff.admin.patch(url(`/visa-types/${border.id}`), { data });
  undo.push(() => patchVisa({ pricingMode: border.pricingMode, active: border.active }));
  await ok(await patchVisa({ pricingMode: "FIXED", basePrice: 81, currency: "USD", priceUnit: "PER_TRAVELER", active: true }));
  const services = (await get("admin", "/services?limit=200")) as unknown as Row[];
  const umrah = services.find((s) => s.code === "SVC-UMRAH-VISA")!;
  if (umrah.pricingMode !== "FIXED" || !umrah.active) {
    const patchUmrah = (data: object) => staff.admin.patch(url(`/services/${umrah.id}`), { data });
    undo.push(() => patchUmrah({ pricingMode: umrah.pricingMode, basePrice: Number(umrah.basePrice), active: umrah.active }));
    await ok(await patchUmrah({ pricingMode: "FIXED", basePrice: 100, currency: "SAR", priceUnit: "PER_TRAVELER", active: true }));
  }
  for (const currency of ["USD", "SAR", "SDG"]) {
    const { id } = await post("admin", "/payment-accounts", { name: `TEST QA ${currency}`, bankName: "TEST بنك تجريبي — لا تحوّل", accountName: "TEST", accountNumber: `TEST${currency}${next()}`, currency });
    undo.push(() => staff.admin.patch(url(`/payment-accounts/${id}`), { data: { active: false } }));
  }
  const desk = (await get("admin", "/ferries/desk")) as unknown as { vessels: Row[]; operators: Row[] };
  const vessel = desk.vessels.find((v) => v.key === "DALILA")!;
  const sail = () => staff.admin.post(url("/ferries/desk/sailings"), { data: { vesselId: vessel.id, operatorId: desk.operators[0].id, direction: "SUAKIN_JEDDAH", date: inDays(sailDay), arriveBy: "14:00", departureTime: "18:00" } });
  let sailed = await sail();
  for (let i = 0; i < 20 && sailed.status() === 409; i += 1) { sailDay += 1; sailed = await sail(); }
  const { sailing } = (await ok(sailed)) as unknown as { sailing: Row };
  undo.push(() => staff.admin.patch(url(`/ferries/desk/sailings/${sailing.id}`), { data: { active: false } }));
  const fare = await post("admin", "/ferries/desk/fares", { vesselId: vessel.id, direction: "SUAKIN_JEDDAH", classKey: "FIRST_BED", adult: "301", child: "201", infant: "51", currency: "SAR", validFrom: inDays(0) });
  undo.push(() => staff.admin.post(url(`/ferries/desk/fares/${(fare as { fare?: Row }).fare?.id || fare.id}/end`), { data: {} }));
  const flight = await post("admin", "/flights", { airline: "TARCO", flightNumber, originCode: "PZU", originName: "بورتسودان", destinationCode: "JED", destinationName: "جدة", departureAt: `${inDays(sailDay)}T08:00:00.000Z`, arrivalAt: `${inDays(sailDay)}T10:00:00.000Z`, price: 100000, currency: "SDG", seatsAvailable: 9 });
  undo.push(() => staff.admin.patch(url(`/flights/${flight.id}`), { data: { active: false } }));
  customer = await newCustomer(browser);
});
test.afterAll(async () => {
  const left: string[] = [];
  for (const restore of undo.reverse()) {
    const done = await restore().catch((error: Error) => error) as { ok?(): boolean; url?(): string; status?(): number; message?: string };
    if (!done.ok?.()) left.push(done.url ? `${done.status?.()} ${done.url()}` : String(done.message));
  }
  await customer?.context().close();
  expect(left, "every fixture is closed again").toEqual([]);
});

// QA keeps production's limit on new requests from one address. The run
// respects it: when it is used up, it waits for the window to pass.
const SUBMIT_LIMIT = Number(process.env.QA_SUBMIT_LIMIT || 5);
let window: { start: number; used: number } | null = null;
async function submissionSlot() {
  if (window && Date.now() - window.start > 15 * 60_000 + 10_000) window = null;
  if (window && window.used >= SUBMIT_LIMIT) {
    const wait = window.start + 15 * 60_000 + 10_000 - Date.now();
    console.log(`[wait] ${Math.ceil(wait / 1000)} s: ${SUBMIT_LIMIT} new requests per 15 minutes`);
    await new Promise((resolve) => setTimeout(resolve, wait));
    window = null;
  }
  window ??= { start: Date.now(), used: 0 };
  window.used += 1;
}

/** The code as a tester gets it: the administrator's page, never the customer's answer. */
async function phoneCode(phone: string) {
  let code = "";
  await expect.poll(async () => {
    const rows = (await get("admin", "/qa/otp-inbox")) as unknown as { phone: string; code: string }[];
    code = rows.find((row) => row.phone === `+249${phone.slice(1)}`)?.code || "";
    return code;
  }, { timeout: 20_000 }).toMatch(/^\d{6}$/);
  return code;
}
let tracking = false;
async function openTracking(id: string) {
  await customer.goto(`${WEB}/track`, { waitUntil: "networkidle" });
  if (!tracking) {
    const asked = customer.waitForResponse((r) => r.url().includes("/tracking/request-code"));
    await customer.getByPlaceholder("+249 9XX XXX XXX").fill(WEB_PHONE);
    await customer.locator("form", { has: customer.getByPlaceholder("+249 9XX XXX XXX") }).locator('button[type="submit"]').click();
    const answer = await asked;
    expect(answer.status(), await answer.text()).toBe(200);
    const code = await phoneCode(WEB_PHONE);
    expect(await answer.text(), "the code is never in the customer's answer").not.toContain(code);
    await customer.getByPlaceholder("000000").fill(code);
    await customer.locator("form", { has: customer.getByPlaceholder("000000") }).locator('button[type="submit"]').click();
    tracking = true;
  }
  const card = customer.locator("li, article, div").filter({ hasText: id }).last();
  await expect(customer.getByText(id).first()).toBeVisible({ timeout: 30_000 });
  return card;
}
async function trackedPay(total: string) {
  const step = customer.getByTestId("payment-step").first();
  await expect(step.getByTestId("payment-amount")).toHaveText(total, { timeout: 30_000 });
  await step.getByTestId("payment-account").filter({ hasText: "TEST" }).first().getByRole("radio").check();
  await step.getByTestId("payment-receipt-input").setInputFiles(PDF);
  const sent = customer.waitForResponse((r) => /\/tracking\/requests\/[^/]+\/payment-receipt$/.test(r.url()));
  await step.getByRole("button", { name: "رفع الإيصال للمراجعة" }).click();
  expect((await sent).status()).toBe(201);
}
async function trackedDownload(id: string, label: string) {
  await customer.reload({ waitUntil: "networkidle" });
  const link = customer.getByRole("link", { name: label }).first();
  await expect(link).toBeVisible({ timeout: 30_000 });
  const res = await customer.request.get(new URL((await link.getAttribute("href"))!, WEB).toString());
  expect([res.status(), res.headers()["content-type"]], id).toEqual([200, "application/pdf"]);
}

/** The payment step after the form: the exact total, an account, the receipt. */
async function pay(page: Page, total: string) {
  const step = page.getByTestId("payment-step");
  await expect(step.getByTestId("payment-amount")).toHaveText(total, { timeout: 30_000 });
  await step.getByTestId("payment-account").filter({ hasText: "TEST" }).first().getByRole("radio").check();
  await step.getByTestId("payment-receipt-input").setInputFiles(PDF);
  const sent = page.waitForResponse((r) => r.url().includes("/payment-access/receipt"));
  await step.getByRole("button", { name: "إرسال الطلب للمراجعة" }).click();
  expect((await sent).status()).toBe(201);
}
const submitted = (page: Page) => page.waitForResponse((r) => /\/(contact-requests|submit)$/.test(new URL(r.url()).pathname) && r.request().method() === "POST", { timeout: 60_000 });
async function sentId(answer: Promise<Awaited<ReturnType<typeof submitted>>>) {
  const res = await answer;
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).data.id as string;
}

/** Every service: an employee takes the request before changing it (again is harmless). */
const claim = (id: string) => post("employee", `/contact-requests/${id}/claim`);
/** Employee reviews, the accountant (not the employee) confirms, the employee
 * issues; the customer opens the file and the invoice from the account. */
async function staffDeliver(name: string, id: string, label: string, issue?: (travelers: string[]) => Promise<unknown>) {
  const base = `/contact-requests/${id}`;
  await claim(id);
  const detail = await get("employee", base) as unknown as { documents: Row[]; travelers: Row[]; paymentStatus: string };
  for (const doc of detail.documents.filter((d) => d.status === "PENDING" && d.classification !== "FINANCIAL_DOCUMENT")) await ok(await staff.employee.patch(url(`${base}/documents/${doc.id}/status`), { data: { status: "ACCEPTED" } }));
  expect(detail.paymentStatus).toBe("UNDER_REVIEW");
  expect((await staff.employee.post(url(`${base}/confirm-payment`), { data: { reason: "TEST" } })).status(), "an employee cannot approve a payment").toBe(403);
  await post("accountant", `${base}/confirm-payment`, { reason: "TEST مطابقة تجريبية مع كشف اصطناعي" });
  await post("employee", `${base}/start-execution`);
  const travelers = detail.travelers.map((t) => t.id);
  if (issue) await issue(travelers);
  else for (const [index, traveler] of travelers.entries()) await ok(await staff.employee.post(url(`${base}/deliverables`), { multipart: { label: `${label} ${index + 1}`, travelerIds: JSON.stringify([traveler]), publish: "true", file: PDF } }));
}
const egyptApproval = (id: string) => (travelers: string[]) => staff.employee.post(url(`/contact-requests/${id}/egypt/approval`), { multipart: { issuedOn: inDays(0), travelerIds: JSON.stringify(travelers), file: PDF } }).then(ok);
const flightTicket = (id: string) => async (travelers: string[]) => { for (const travelerId of travelers) await ok(await staff.employee.post(url(`/contact-requests/${id}/flight/ticket`), { multipart: { travelerId, ticketNumber: `90${next()}${next().slice(-3)}`, file: PDF } })); };
const reserveFlight = async (id: string, total: string) => { await claim(id); return post("employee", `/contact-requests/${id}/flight/reserve`, { pnr: `P${next().slice(-5)}`, deadline: new Date(Date.now() + 86_400_000).toISOString(), total, currency: "SDG", seatsConfirmed: true }); };
async function fulfil(name: string, id: string, label: string, issue?: (travelers: string[]) => Promise<unknown>) {
  await staffDeliver(name, id, label, issue);
  await customer.goto(`${WEB}/account`, { waitUntil: "networkidle" });
  const mine = async (p: string) => customer.evaluate(async (u) => { const token = localStorage.getItem("nasaem.customer.token.v1"); const r = await fetch(u, { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} }); return { status: r.status, type: r.headers.get("content-type"), body: (r.headers.get("content-type") || "").includes("json") ? await r.json() : null }; }, /localhost/.test(API) ? url(p) : `${WEB}/api${p}`);
  const own = await mine(`/customer/requests/${id}`);
  expect(own.status, `${name}: in the customer's account`).toBe(200);
  const files = own.body.data.deliverables as Row[];
  expect(files.length).toBeGreaterThan(0);
  const file = await mine(`/customer/requests/${id}/deliverables/${files[0].id}/file`);
  expect([file.status, file.type]).toEqual([200, "application/pdf"]);
  await expect.poll(async () => (await mine(`/customer/requests/${id}`)).body.data.officialInvoice?.ready, { timeout: 90_000, intervals: [3000] }).toBe(true);
  const invoice = await mine(`/customer/requests/${id}/payment-receipt/file`);
  expect([invoice.status, invoice.type]).toEqual([200, "application/pdf"]);
  console.log(`[result] ${name}: ${id} ${own.body.data.statusLabel}`);
  return own.body.data as Row;
}

test("website · Umrah: package, guarantor, payment, visa", async () => {
  const p = customer;
  await p.goto(`${WEB}/umrah?package=SVC-UMRAH-VISA`, { waitUntil: "networkidle" });
  // One question a page: the type, how many, the pilgrim, the guarantor, the pictures.
  await expect(p.getByRole("button", { name: "التالي" })).toBeEnabled({ timeout: 30_000 });
  await webNextUntil(p, "details");
  await p.getByPlaceholder("اسم المسافر 1").fill("TEST معتمر");
  await webNext(p);
  await p.getByPlaceholder("اسمك الكامل").fill("TEST معتمر");
  await p.getByPlaceholder("+249 9XX XXX XXX").fill(`+2499${next()}`);
  await p.getByTestId("umrah-guarantor-phone").fill("+966501234567");
  await webNext(p);
  const pick = p.locator('label:has-text("اختر ملفًا") input[type="file"]');
  await expect(pick.first()).toBeAttached();
  const count = await pick.count();
  for (let i = 0; i < count; i += 1) { await pick.first().setInputFiles(image); await expect(p.locator('[data-testid="draft-doc"][data-status="uploaded"]')).toHaveCount(i + 1, { timeout: 60_000 }); }
  await webNext(p);
  const total = (await p.getByTestId("fixed-total").innerText()).trim();
  await p.getByTestId("confirm-fixed-total").check();
  await submissionSlot();
  const answer = submitted(p);
  await p.getByRole("button", { name: "تأكيد ومتابعة إلى الدفع" }).click();
  const id = await sentId(answer);
  await pay(p, total);
  expect((await fulfil("umrah", id, "TEST تأشيرة عمرة")).outcome).toBe("COMPLETED");
  await p.screenshot({ path: `${shots}/web-umrah.png` });
});

test("website · Egypt approval: border, payment, approval file", async () => {
  const p = customer;
  await p.goto(`${WEB}/visas/egypt-security-approval`, { waitUntil: "networkidle" });
  await p.locator('[data-code="VISA-EGYPT-CLEARANCE-BORDER"]').click({ timeout: 30_000 });
  await webNextUntil(p, "travelers");
  await p.getByPlaceholder("الاسم كما في الجواز").fill("TEST مسافر مصر");
  await p.getByPlaceholder("رقم الجواز").fill(`TESTE${next().slice(-4)}`);
  await p.locator('input[type="date"]:visible').fill("1990-05-01");
  await p.locator('input[type="file"]').first().setInputFiles(image);
  await expect(p.getByText("تم رفع الجواز بنجاح", { exact: true })).toBeVisible({ timeout: 90_000 });
  await webNextUntil(p, "route");
  await p.getByTestId("egypt-entry-port").fill("أرقين");
  await webNextUntil(p, "contact");
  await p.getByPlaceholder("+249...").fill(`+2499${next()}`);
  await webNextUntil(p, "review");
  await expect(p.getByTestId("egypt-total-amount")).toHaveText("81 USD");
  await p.getByTestId("egypt-confirm-total").check();
  await submissionSlot();
  const answer = submitted(p);
  await p.getByRole("button", { name: "إرسال طلب الموافقة" }).click();
  const id = await sentId(answer);
  await pay(p, "81 USD");
  const own = await fulfil("egypt", id, "", egyptApproval(id));
  expect((own.egypt as { approval: { issued: boolean } }).approval.issued).toBe(true);
  await p.screenshot({ path: `${shots}/web-egypt.png` });
});

for (const country of COUNTRIES) test(`website · ${country.slug}: form, exact total, payment, visa`, async () => {
  const p = customer;
  await p.goto(`${WEB}/services/${country.slug}`, { waitUntil: "networkidle" });
  const form = p.getByTestId("application-form");
  await form.getByRole("radio", { name: "تأشيرة فقط" }).check({ timeout: 30_000 });
  const usual = form.getByRole("radio", { name: /معتاد/ });
  if (await usual.count()) await usual.check();
  await webNext(p);
  const traveler = form.getByTestId("application-traveler").first();
  await traveler.getByLabel("الاسم كما في الجواز *").fill("TEST PASSENGER");
  await traveler.getByLabel("مدينة المغادرة *").fill("بورتسودان");
  await traveler.getByLabel("مطار الوصول *").fill(country.airport);
  await traveler.getByLabel("تاريخ السفر *").fill(inDays(30));
  for (const name of ["صورة الجواز", "الصورة الشخصية"]) await traveler.locator(`[data-slot="${name}"] input`).setInputFiles(image);
  await webNextUntil(p, "contact");
  await form.getByLabel("اسمك *").fill("TEST عميل القبول");
  await form.getByLabel("رقم الهاتف (واتساب) *").fill(`+2499${next()}`);
  await webNextUntil(p, "review");
  await expect(form.getByTestId("application-total")).toHaveText(`${country.amount} USD`, { timeout: 30_000 });
  await form.getByRole("checkbox", { name: "أؤكد الإجمالي وعملته" }).check();
  await submissionSlot();
  const answer = submitted(p);
  await form.getByRole("button", { name: /تأكيد الطلب/ }).click();
  const id = await sentId(answer);
  await pay(p, `${country.amount} USD`);
  expect((await fulfil(country.slug, id, "TEST تأشيرة")).outcome).toBe("COMPLETED");
  await p.screenshot({ path: `${shots}/web-${country.slug}.png` });
});

test("website · family visit: relation, price, payment, visa", async () => {
  const p = customer;
  await p.goto(`${WEB}/visas/saudi-family-visit`, { waitUntil: "networkidle" });
  const form = p.getByTestId("application-form");
  await form.getByLabel("اسم صاحب الدعوة كما في الإقامة *").fill("TEST صاحب الدعوة", { timeout: 30_000 });
  const center = form.getByLabel("مركز البصمة المفضل *");
  if (await center.count()) await center.selectOption({ index: 1 });
  else await form.getByRole("group", { name: /مركز البصمة/ }).getByRole("radio").first().check();
  await webNext(p);
  const card = form.getByTestId("application-traveler").first();
  await card.getByLabel("الاسم كما في الجواز *").fill("TEST الزوجة");
  await card.getByLabel("رقم الجواز *").fill(`SYNV${next().slice(-4)}`);
  await card.getByLabel("تاريخ الميلاد *").fill("1990-05-01");
  await card.getByLabel("صلة الزائر بصاحب الدعوة *").selectOption("WIFE");
  await card.getByRole("radio", { name: "لا" }).check();
  const attach = async () => { const slots = form.locator("[data-slot] input"); for (let i = 0; i < (await slots.count()); i += 1) await slots.nth(i).setInputFiles(image); };
  await attach();
  await webNextUntil(p, "documents");
  await attach();
  await webNextUntil(p, "contact");
  await form.getByLabel("اسمك *").fill("TEST عميل القبول");
  await form.getByLabel("رقم الهاتف (واتساب) *").fill(`+2499${next()}`);
  await webNextUntil(p, "review");
  await expect(form.getByTestId("application-total")).toHaveText(familyPrice, { timeout: 30_000 });
  await form.getByRole("checkbox", { name: "أؤكد الإجمالي وعملته" }).check();
  await submissionSlot();
  const answer = submitted(p);
  await form.getByRole("button", { name: /تأكيد الطلب/ }).click();
  const id = await sentId(answer);
  await pay(p, familyPrice);
  await fulfil("family visit", id, "TEST تأشيرة زيارة");
  await p.screenshot({ path: `${shots}/web-family.png` });
});

test("website · ferry: sailing, fare, payment, ticket", async () => {
  const p = customer;
  await p.goto(`${WEB}/ferries`, { waitUntil: "networkidle" });
  const form = p.getByTestId("application-form");
  await form.getByRole("radio", { name: "من سواكن إلى جدة" }).check({ timeout: 30_000 });
  await pickSailing(form, inDays(sailDay));
  await form.getByRole("radio", { name: /درجة أولى بسرير — بالغ 301/ }).check();
  await webNext(p);
  const card = form.getByTestId("application-traveler").first();
  await card.getByLabel("الاسم الرباعي بالعربية *").fill("أحمد محمد علي حسن");
  await card.getByLabel("رقم الجواز *").fill(`SYNF${next().slice(-4)}`);
  await card.getByLabel("تاريخ الميلاد *").fill("1988-02-02");
  await card.getByLabel("الجنسية *").fill("سوداني");
  await webNextUntil(p, "contact");
  await form.getByLabel("اسمك *").fill("TEST عميل القبول");
  await form.getByLabel("رقم الهاتف (واتساب) *").fill(`+2499${next()}`);
  await webNextUntil(p, "review");
  await expect(form.getByTestId("application-total")).toHaveText("301 SAR", { timeout: 30_000 });
  await form.getByRole("checkbox", { name: "أؤكد الإجمالي وعملته" }).check();
  await submissionSlot();
  const answer = submitted(p);
  await form.getByRole("button", { name: /تأكيد الطلب/ }).click();
  const id = await sentId(answer);
  await pay(p, "301 SAR");
  expect((await fulfil("ferry", id, "TEST تذكرة")).outcome).toBe("COMPLETED");
  await p.screenshot({ path: `${shots}/web-ferry.png` });
});

test("website · flight: search, request, reservation, phone code, receipt, finance, ticket, download", async () => {
  const p = customer;
  await p.goto(`${WEB}/flights`, { waitUntil: "networkidle" });
  await p.getByLabel("من", { exact: true }).fill("PZU");
  await p.getByLabel("إلى", { exact: true }).fill("JED");
  await p.getByLabel("تاريخ السفر").fill(inDays(sailDay));
  await p.getByRole("button", { name: "بحث عن الرحلات" }).click();
  await p.locator("article", { hasText: flightNumber }).getByRole("button", { name: "اختيار الرحلة" }).click({ timeout: 30_000 });
  await p.getByRole("button", { name: "متابعة إلى بيانات المسافرين" }).click();
  await p.getByPlaceholder("الاسم الكامل").fill("TEST عميل القبول");
  await p.getByPlaceholder("رقم الهاتف / واتساب").fill(WEB_PHONE);
  await p.getByPlaceholder("الاسم الأول حسب الجواز").fill("TEST");
  await p.getByPlaceholder("اسم العائلة حسب الجواز").fill("PASSENGER");
  await p.getByPlaceholder("الجنسية").fill("سوداني");
  await p.getByPlaceholder("رقم الجواز").fill(`SYNT${next().slice(-5)}`);
  await p.locator('input[type="date"]').nth(-3).fill("1990-01-01");
  await submissionSlot();
  await p.getByRole("button", { name: "إرسال طلب الحجز" }).click();
  await expect(p.getByTestId("flight-request-sent")).toBeVisible({ timeout: 30_000 });
  const id = (await p.getByTestId("flight-request-reference").innerText()).trim();
  await openTracking(id);
  await expect(p.getByTestId("payment-step"), "nothing to pay before the reservation").toHaveCount(0);
  await reserveFlight(id, "100000");
  await p.reload({ waitUntil: "networkidle" });
  await trackedPay("100,000 SDG");
  await staffDeliver("flight", id, "", flightTicket(id));
  await p.reload({ waitUntil: "networkidle" });
  const own = ((await (await p.request.get(/localhost/.test(API) ? url("/tracking/requests") : `${WEB}/api/tracking/requests`)).json()).data as Row[]).find((r) => r.id === id)!;
  expect([own.outcome, (own.flight as { state: string }).state]).toEqual(["COMPLETED", "TICKETED"]);
  const [file] = own.deliverables as Row[];
  await trackedDownload(id, String(file.label));
  console.log(`[result] flight: ${id} ${own.statusLabel}`);
  await p.screenshot({ path: `${shots}/web-flight.png`, fullPage: true });
});

test("website · reviewed quotation: price by staff, accepted with the phone code, receipt, finance, visa, download", async () => {
  const p = customer;
  const country = COUNTRIES[0];
  await undo[0](); // no price today: the agency quotes
  try {
  await p.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith("nasaem-form-draft:")) localStorage.removeItem(key); sessionStorage.clear(); });
  await p.goto(`${WEB}/services/${country.slug}`, { waitUntil: "networkidle" });
  const form = p.getByTestId("application-form");
  await form.getByRole("radio", { name: "تأشيرة فقط" }).check({ timeout: 30_000 });
  await webNext(p);
  const traveler = form.getByTestId("application-traveler").first();
  await traveler.getByLabel("الاسم كما في الجواز *").fill("TEST QUOTED");
  await traveler.getByLabel("مدينة المغادرة *").fill("بورتسودان");
  await traveler.getByLabel("مطار الوصول *").fill(country.airport);
  await traveler.getByLabel("تاريخ السفر *").fill(inDays(30));
  for (const name of ["صورة الجواز", "الصورة الشخصية"]) await traveler.locator(`[data-slot="${name}"] input`).setInputFiles(image);
  await webNextUntil(p, "contact");
  await form.getByLabel("اسمك *").fill("TEST عميل القبول");
  await form.getByLabel("رقم الهاتف (واتساب) *").fill(WEB_PHONE);
  await webNextUntil(p, "review");
  await expect(form.getByTestId("application-quote")).toContainText("السعر بعد المراجعة", { timeout: 30_000 });
  await submissionSlot();
  const answer = submitted(p);
  await form.getByRole("button", { name: /إرسال الطلب/ }).click();
  const id = await sentId(answer);
  await claim(id);
  await post("employee", `/contact-requests/${id}/invoice`, { amount: 77, currency: "USD" });
  await openTracking(id);
  await p.getByRole("button", { name: "موافقة على السعر", exact: true }).first().click();
  await trackedPay("77 USD");
  await staffDeliver("quotation", id, "TEST تأشيرة عرض");
  await trackedDownload(id, "TEST تأشيرة عرض 1");
  console.log(`[result] quotation: ${id} approved, paid, downloaded`);
  await p.screenshot({ path: `${shots}/web-quotation.png`, fullPage: true });
  } finally {
    const { id } = await post("admin", "/service-prices", { code: country.price, amount: country.amount, currency: "USD" });
    undo.push(() => staff.admin.post(url(`/service-prices/${id}/end`), { data: {} }));
  }
});

test("app · all eight services, each from the form to the file the customer opens", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar", hasTouch: true });
  test.setTimeout(60 * 60_000);
  const app = await context.newPage();
  app.on("pageerror", (error) => errors.push(`app: ${error.message}`));
  const visas = ((await (await staff.admin.get(url("/services/public"))).json()).data.visaTypes) as Row[];
  const visaOnly = ((await get("admin", "/services?limit=200")) as unknown as Row[]).find((x) => x.code === "SVC-UMRAH-VISA")!;
  const home = async () => {
    await app.goto(`${APP}/index.html`);
    const guest = app.locator("#continueAsGuest");
    await guest.or(app.locator(".hc-top")).first().waitFor({ timeout: 30_000 });
    if (await guest.isVisible()) await guest.click();
  };
  const open = async (code: string) => {
    await home();
    await app.evaluate(async (id) => { const { openServiceById } = await import("/js/screens/services.js" as string); await openServiceById(id); }, visas.find((v) => v.code === code)!.id);
    const start = app.locator("#startRequestBtn");
    await start.or(app.locator("#applicationForm")).first().waitFor({ timeout: 30_000 });
    if (await start.isVisible()) await start.click();
    await app.locator("#applicationForm").waitFor({ timeout: 30_000 });
  };
  const person = { name: "TEST عميل التطبيق", phone: APP_PHONE, file: image };
  const later = async (name: string) => {
    const reference = app.locator("#requestReference");
    const payment = app.getByTestId("direct-payment-step");
    await reference.or(payment).first().waitFor({ timeout: 45_000 }).catch(async () => {
      await app.screenshot({ path: `${shots}/app-${name}-stuck.png`, fullPage: true });
      throw new Error(`app ${name} was not sent: ${(await app.locator('[role="alert"], .field-error, .step-errors').allInnerTexts()).filter(Boolean).join(" | ")}`);
    });
    const receipt = async (form: string, submit: string) => {
      await app.locator(".settlement-option", { hasText: "TEST" }).first().locator('[name="settlementAccountId"]').check();
      await app.locator(`${form} [data-receipt-input="PDF"]`).setInputFiles(PDF);
      await app.locator(submit).click();
    };
    let id = "";
    if (await payment.isVisible()) {
      await expect(app.locator("#directPaymentAmount")).not.toBeEmpty({ timeout: 30_000 });
      await app.waitForTimeout(800); // the screen's entrance has ended
      await app.screenshot({ path: `${shots}/app-${name}-pay.png` });
      const sent = app.waitForResponse((r) => r.url().includes("/payment-access/receipt"));
      await receipt("#directReceiptForm", "#sendReceiptBtn");
      const answer = await sent;
      expect(answer.status(), await answer.text()).toBe(201);
      id = /contact-requests\/([^/]+)\//.exec(answer.url())![1];
    } else {
      id = (await reference.innerText()).trim();
    }
    if (name === "flight") {
      await reserveFlight(id, "100000");
      await openRequest(id);
      // No price was chosen in the search, so the customer accepts it first.
      const accept = app.locator("#approveBtn").first();
      const upload = app.locator("#uploadReceiptBtn");
      await accept.or(upload).first().waitFor({ timeout: 30_000 }).catch(async (error) => { await app.screenshot({ path: `${shots}/app-flight-stuck.png`, fullPage: true }); throw error; });
      if (await accept.isVisible()) await accept.click();
      await upload.click({ timeout: 30_000 });
      const sent = app.waitForResponse((r) => /\/tracking\/requests\/[^/]+\/payment-receipt$/.test(r.url()));
      await receipt("#receiptForm", "#receiptSubmitBtn");
      expect((await sent).status()).toBe(201);
    }
    await staffDeliver(`app ${name}`, id, `TEST ملف ${name}`, name === "egypt" ? egyptApproval(id) : name === "flight" ? flightTicket(id) : undefined);
    await openRequest(id);
    const file = app.locator('.deliverable-btn, [data-egypt-file="APPROVAL"] button, button[data-deliverable]').first();
    await expect(file).toBeVisible({ timeout: 30_000 });
    const opened = app.waitForResponse((r) => /\/deliverables\/[^/]+\/file$/.test(r.url()));
    await file.click();
    const answer = await opened;
    expect([answer.status(), answer.headers()["content-type"]]).toEqual([200, "application/pdf"]);
    await app.screenshot({ path: `${shots}/app-${name}.png` });
    console.log(`[result] app ${name}: ${id} paid, issued, opened`);
  };
  // «طلباتي» with the phone's code, once for the whole run.
  const openRequest = async (id: string) => {
    await home();
    await app.locator('#bottomNav [data-tab="requests"]').click();
    const form = app.locator("#trackPhoneForm");
    await form.or(app.locator(".request-row").first()).first().waitFor({ timeout: 30_000 });
    if (await form.isVisible()) {
      await app.fill('#trackPhoneForm [name="phone"]', APP_PHONE);
      await app.locator("#sendCodeBtn").click();
      await app.waitForSelector('#trackCodeForm [name="code"]', { timeout: 30_000 });
      await app.fill('#trackCodeForm [name="code"]', await phoneCode(APP_PHONE));
      await app.locator("#verifyCodeBtn").click();
    }
    await app.locator(`.request-row[data-id="${id}"]`).click({ timeout: 30_000 });
  };
  const sendApplication = async (name: string) => {
    const total = app.locator("#confirmApplicationTotal");
    if (await total.waitFor({ timeout: 8_000 }).then(() => true).catch(() => false)) await total.check();
    await submissionSlot();
    await app.locator("#sendApplicationBtn").click();
    await later(name);
  };

  const only = process.env.QA_ONLY;
  if (!only) for (const country of COUNTRIES) await test.step(country.slug, async () => {
    await open(country.code);
    const form = app.locator("#applicationForm");
    await fillApplication(app, {
      ...person, travelers: ["TEST PASSENGER"],
      choice: async () => {
        await form.getByRole("radio", { name: "تأشيرة فقط" }).check();
        const usual = form.getByRole("radio", { name: /معتاد/ });
        if (await usual.count()) await usual.check();
      },
      traveler: async () => { for (const [name, value] of [["departureCity", "بورتسودان"], ["arrivalAirport", country.airport], ["travelDate", inDays(30)]]) await app.fill(`[name="t0.v.${name}"]`, value); },
    });
    await sendApplication(country.slug);
  });

  if (!only || only.split(",").includes("family visit")) await test.step("family visit", async () => {
    await open("VISA-FAMILY-VISIT");
    const form = app.locator("#applicationForm");
    await fillApplication(app, {
      ...person, travelers: ["TEST الزوجة"],
      choice: async () => {
        await app.fill('[name="c.inviterName"]', "TEST صاحب الدعوة");
        const center = form.locator('[name="c.center"]');
        if ((await center.first().evaluate((el) => el.tagName)) === "SELECT") await center.selectOption({ index: 1 }); else await center.first().check();
      },
      traveler: async () => {
        await form.locator('[name="t0.v.relation"]').selectOption("WIFE");
        await form.locator('[data-traveler="0"]').getByRole("radio", { name: "لا" }).check();
      },
    });
    await sendApplication("family");
  });

  const shortcut = async (moduleName: string, fn: string, code: string) => {
    await home();
    await app.evaluate(async (c) => {
      const { loadCatalog } = await import("/js/catalog.js" as string);
      const { openServiceItem } = await import("/js/screens/services.js" as string);
      const all = await loadCatalog({ fresh: true });
      openServiceItem([...all.services, ...all.visaTypes].find((v: { code: string }) => v.code === c));
    }, code);
    void moduleName; void fn;
  };
  if (!only || only.split(",").includes("ferry")) await test.step("ferry", async () => {
    await shortcut("ferries", "", "SVC-FERRY");
    const start = app.locator("#startRequestBtn");
    await start.or(app.locator("#applicationForm")).first().waitFor({ timeout: 30_000 });
    if (await start.isVisible()) await start.click();
    const form = app.locator("#applicationForm");
    await fillApplication(app, { ...person, file: undefined, travelers: ["أحمد محمد علي حسن"], choice: async () => {
      await form.getByRole("radio", { name: "من سواكن إلى جدة" }).check({ timeout: 30_000 });
      await pickSailing(form, inDays(sailDay));
      await form.getByRole("radio", { name: /درجة أولى بسرير/ }).check();
    } });
    await sendApplication("ferry");
  });
  if (!only || only.split(",").includes("flight")) await test.step("flight", async () => {
    await shortcut("flights", "", "SVC-FLIGHT");
    const start = app.locator("#startRequestBtn");
    await start.or(app.locator("#flightSearchForm")).first().waitFor({ timeout: 30_000 });
    if (await start.isVisible()) await start.click();
    await app.fill('#flightSearchForm [name="from"]', "PZU");
    await app.fill('#flightSearchForm [name="to"]', "JED");
    await app.fill('#flightSearchForm [name="date"]', inDays(sailDay));
    await app.locator("#flightSearchBtn").click();
    await app.locator("#requestWithoutSelection").click({ timeout: 30_000 });
    await app.locator("#applicationForm").waitFor({ timeout: 30_000 });
    await fillApplication(app, { ...person, travelers: ["TEST PASSENGER"] });
    await sendApplication("flight");
  });

  const intake = async (name: string) => {
    await fillIntake(app, { ...person, travelers: ["TEST مسافر"], values: { g_name_0: "TEST ضامن", g_iqama_0: `2${next()}1`, g_expiry_0: inDays(365) } });
    const go = async () => { const b = app.locator("#nextStepBtn:not([disabled])"); await b.waitFor(); await b.dispatchEvent("click"); };
    if (await app.locator("#confirmTotal").count()) await app.locator("#confirmTotal").check();
    await submissionSlot();
    await go();
    await later(name);
  };
  if (!only || only.split(",").includes("umrah")) await test.step("umrah", async () => {
    await home();
    await app.locator('#homeServices [data-service="umrah"]').click();
    await app.locator("#startRequestBtn").click();
    const card = app.locator(`.package-card[data-id="${visaOnly.id}"]`);
    // With one bookable package the app picks it and moves on by itself.
    await card.waitFor({ state: "attached", timeout: 30_000 });
    if ((await card.getAttribute("aria-checked")) !== "true") await card.click();
    await intake("umrah");
  });
  if (!only || only.split(",").includes("egypt")) await test.step("egypt", async () => {
    await home();
    await app.locator('#homeServices [data-service="visas"]').click();
    await app.locator('#visaServices [data-service="egypt"]').click({ timeout: 30_000 });
    await app.locator("#startRequestBtn").click();
    // The only open way in is chosen by itself; with two, the customer presses one.
    const border = app.locator('.variant-card[data-code="VISA-EGYPT-CLEARANCE-BORDER"]');
    const next = app.locator('#stepBody[data-step="count"]');
    await border.or(next).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    if (await border.isVisible()) await border.click();
    await intake("egypt");
  });
  await context.close();
});

test("control centre: every page opens for the manager without an error", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ar" });
  const page = await context.newPage();
  await page.goto(`${WEB}/admin/login`, { waitUntil: "networkidle" });
  await page.locator('input[type="email"]').fill("qa-test-admin@nasaem.invalid");
  await page.locator('input[type="password"]').fill(secret);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/login/, { timeout: 30_000 });
  const bad: string[] = [];
  page.on("pageerror", (error) => bad.push(`${page.url()}: ${error.message}`));
  page.on("response", (r) => { if (r.status() >= 500 || r.status() === 404) bad.push(`${page.url()} ${r.status()} ${r.url()}`); });
  for (const name of ["", "workboard", "cases", "payment-review", "invoices", "service-prices", "pricing", "services", "visas", "umrah", "egypt", "ferries", "flight-sources", "support", "assignments", "users", "roles", "reports", "settings", "features", "notifications", "activity", "documents", "operations", "whatsapp"]) {
    await page.goto(`${WEB}/admin${name ? `/${name}` : ""}`, { waitUntil: "networkidle" });
    await expect(page.locator("h1, h2").first(), name).toBeVisible({ timeout: 30_000 });
    if (["workboard", "cases", "service-prices", "ferries", "users"].includes(name)) await page.screenshot({ path: `${shots}/admin-${name}.png` });
  }
  expect(bad).toEqual([]);
  await context.close();
});

test("nothing private without a session; no page or server error in the run", async ({ playwright }) => {
  const api = await playwright.request.newContext(/localhost/.test(API) || !process.env.HTTPS_PROXY ? {} : { proxy: { server: process.env.HTTPS_PROXY } });
  for (const p of ["/contact-requests", "/users", "/branches", "/operations-overview", "/service-prices", "/support-chat/conversations", "/customer/requests", "/tracking/requests", "/finance/invoices", "/qa/otp-inbox"]) expect((await api.get(url(p))).status(), p).toBe(401);
  await api.dispose();
  expect(errors).toEqual([]);
});
