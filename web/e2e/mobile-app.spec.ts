import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { fillFamilyVisit, loginAsSeededAdmin, openKeptAppService, readTrackingLoginCode, uploadApplicationSlots } from "./helpers";

// The customer app (mobile/www) against the real backend and back-office:
// requests with several travelers, documents on the right traveler, staff
// review, price, payment accounts, receipt, rejection, acceptance.

const BACKEND = "http://localhost:5000";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const file = (name: string) => ({ name, mimeType: "image/png", buffer: PNG });

const unique = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9);
const localPhone = () => `09${unique().slice(-8)}`;
const normalized = (phone: string) => `249${phone.slice(1)}`;

// First launch shows the welcome (sign in or continue as a guest); a guest
// choice is remembered, so later launches open the home screen directly.
async function skipOnboarding(page: Page) {
  await page.goto("/index.html");
  const guest = page.locator("#continueAsGuest");
  await guest.or(page.locator(".hc-top")).first().waitFor({ timeout: 15_000 });
  if (await guest.isVisible().catch(() => false)) await guest.click();
  await expect(page.locator(".hc-top")).toBeVisible();
}

// Fills the "agency questions" of step 1 (whatever the back-office configured).
async function answerAgencyQuestions(page: Page) {
  const fields = page.locator("#answersSection [data-req]");
  const count = await fields.count();
  for (let i = 0; i < count; i += 1) {
    const field = fields.nth(i);
    const select = field.locator("select");
    if (await select.count()) {
      const options = await select.locator("option").evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value).filter(Boolean));
      if (options.length) await select.selectOption(options[0]);
      continue;
    }
    const input = field.locator("input");
    const type = (await input.getAttribute("type")) || "text";
    await input.fill(type === "date" ? "2030-01-15" : type === "number" ? "5" : "E2E-12345");
  }
}

// The one requirements screen: travellers (added as cards), route, guarantor,
// contact and the agency's questions. Documents are uploaded separately.
async function fillData(page: Page, { name, phone, travelers }: { name: string; phone: string; travelers: string[] }) {
  await page.locator('[name="t_name_0"]').waitFor({ timeout: 15_000 });
  for (let index = 1; index < travelers.length; index += 1) await page.locator("#addTravelerBtn").click();
  for (const [index, traveler] of travelers.entries()) {
    await page.fill(`[name="t_name_${index}"]`, traveler);
    if (await page.locator(`[name="t_passport_${index}"]`).count()) {
      await page.fill(`[name="t_passport_${index}"]`, `SYNTH${index + 1}`);
      await page.fill(`[name="t_birth_${index}"]`, "1990-01-01");
    }
  }
  await page.fill('[name="name"]', name);
  await page.fill('[name="phone"]', phone);
  // Umrah asks for the guarantor's phone (required).
  if (await page.locator('[name="guarantorPhone"]').count()) await page.fill('[name="guarantorPhone"]', "+966501234567");
  // …and, per guarantor, the name, iqama number and expiry (synthetic).
  if (await page.locator('[name="g_name_0"]').count()) {
    await page.fill('[name="g_name_0"]', "ضامن تجريبي");
    await page.fill('[name="g_iqama_0"]', `2${String(Date.now()).slice(-9)}`);
    await page.fill('[name="g_expiry_0"]', `${new Date().getFullYear() + 1}-12-31`);
  }
  // Egypt land variant: the entry point (the air route has editable defaults).
  if (await page.locator('[name="entryPort"]').count()) await page.fill('[name="entryPort"]', "أرقين");
  await answerAgencyQuestions(page);
}

async function uploadAllSlots(page: Page) {
  // An Egypt passport slot has two inputs (camera, gallery): one file each.
  const keys = [...new Set(await page.locator("[data-slot-input]").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.slotInput || "")))];
  // One file at a time, as a customer picks them: an accepted file re-draws
  // the form, so the next input is only chosen once the previous one is in.
  for (const [index, key] of keys.entries()) {
    await page.locator(`[data-slot-input="${key}"]`).last().setInputFiles(file(`doc-${key.slice(-6)}.png`));
    await expect(page.locator(".slot.slot-ok")).toHaveCount(index + 1, { timeout: 15_000 });
  }
  await expect(page.locator(".slot.slot-ok")).toHaveCount(await page.locator(".slot").count(), { timeout: 15_000 });
  return keys;
}

// Umrah step 2 → step 3: «التالي: المراجعة», then the review with the total.
async function toUmrahReview(page: Page) {
  await expect(page.locator("#umrahStepLabel")).toHaveAttribute("data-umrah-step", "2");
  await page.locator("#nextStepBtn").click();
  await expect(page.locator("#umrahStepLabel")).toHaveAttribute("data-umrah-step", "3");
  await expect(page.locator("#umrahReview")).toBeVisible();
}

async function submitFromReview(page: Page): Promise<string> {
  await page.locator("#nextStepBtn").click();
  const reference = page.locator("#requestReference");
  const payment = page.getByTestId("direct-payment-step");
  await reference.or(payment).first().waitFor({ timeout: 30_000 });
  if (await payment.isVisible()) await page.locator("#paymentLaterBtn").click();
  await expect(reference).toBeVisible({ timeout: 30_000 });
  return (await reference.innerText()).trim();
}

// A journey can also be opened through the app dispatcher (helpers.ts
// openKeptAppService), followed by the request button on its details page.
async function startKeptService(page: Page, code: string) {
  await openKeptAppService(page, { code });
  await page.locator("#startRequestBtn").click();
}

async function staff(page: Page): Promise<APIRequestContext> {
  await loginAsSeededAdmin(page);
  return page.request;
}

async function staffRequest(api: APIRequestContext, id: string) {
  const res = await api.get(`${BACKEND}/api/contact-requests/${id}`);
  expect(res.ok()).toBeTruthy();
  return (await res.json()).data;
}

// Opens "طلباتي" for a guest. A device that already verified this phone goes
// straight to the list; otherwise it asks for the phone and the WhatsApp code
// (read from the database, as a tester would read it from the delivery log).
async function openTracking(page: Page, phone: string) {
  await page.locator('#bottomNav [data-tab="requests"]').click();
  const form = page.locator("#trackPhoneForm");
  const list = page.locator(".request-row").first();
  await form.or(list).first().waitFor({ timeout: 15_000 });
  if (await form.isVisible()) {
    await page.fill('#trackPhoneForm [name="phone"]', phone);
    await page.locator("#sendCodeBtn").click();
    await page.waitForSelector('#trackCodeForm [name="code"]');
    await page.fill('#trackCodeForm [name="code"]', readTrackingLoginCode(normalized(phone)));
    await page.locator("#verifyCodeBtn").click();
  }
  await expect(list).toBeVisible({ timeout: 15_000 });
}

test("smart guide offers travel packages and returns to the hotel request without opening Umrah", async ({ page }) => {
  await skipOnboarding(page);
  await page.locator("#homeSmartGuideBtn").click();
  await page.locator('[data-guide="packages"]').click();
  await expect(page.locator("[data-guide-option]", { hasText: "باقة شهر العسل" })).toBeVisible();
  await page.locator("#smartGuideBack").click();
  await page.locator('[data-guide="hotels"]').click();
  await expect(page.locator("#screen")).toHaveAttribute("data-screen", "serviceInfo");
  await page.locator("#startRequestBtn").click();
  await expect(page.locator("#hotelForm")).toBeVisible();
  await expect(page.locator("#screen")).toHaveAttribute("data-screen", "hotels");
});

test("hotel stay edits keep guests and files, and cannot restart intake while loading or sending", async ({ page }) => {
  const hotel = { id: "hotel-stay-regression", code: "SVC-HOTEL", category: "hotel", name: "TEST حجز الفنادق", pricingMode: "QUOTE", basePrice: "0", currency: "SAR", active: true };
  await page.route("**/api/services/public", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ success: true, data: { services: [hotel], visaTypes: [] } }) }));
  let holdRequirements = false;
  let requirementsCalls = 0;
  let submissions = 0;
  let submissionBody = "";
  let releaseRequirements!: () => void;
  let releaseSubmission!: () => void;
  const requirementsGate = new Promise<void>(resolve => { releaseRequirements = resolve; });
  const submissionGate = new Promise<void>(resolve => { releaseSubmission = resolve; });
  await page.route(`**/api/services/${hotel.id}/requirements/public`, async route => {
    requirementsCalls += 1;
    if (holdRequirements) await requirementsGate;
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ success: true, data: [{ id: "hotel-document", name: "TEST مستند إقامة", type: "DOCUMENT", scope: "TRAVELER", required: true, active: true }] }) });
  });
  await page.route("**/api/contact-requests", async route => {
    if (route.request().method() !== "POST") return route.continue();
    submissions += 1;
    submissionBody = route.request().postData() || "";
    await submissionGate;
    // A refused attempt keeps the same form available for retry; no request
    // or document is written to the shared E2E database by this regression.
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ success: false, message: "TEST أعد المحاولة" }) });
  });

  try {
    await skipOnboarding(page);
    await page.locator('#homeBento [data-key="hotels"]').click();
    await expect(page.locator("#needsMount")).toContainText("TEST مستند إقامة");
    await page.locator("#startRequestBtn").click();
    const form = page.locator("#hotelForm");
    const edit = page.locator("#hotelEditStayBtn");
    const city = form.locator('[name="city"]');
    const checkout = form.locator('[name="checkout"]');
    await city.fill("مكة المكرمة");
    await form.locator('[name="checkin"]').fill("2030-01-15");
    await checkout.fill("2030-01-20");
    await form.locator('[name="rooms"]').fill("2");
    await form.locator('[name="preferences"]').fill("TEST غرفة هادئة");
    holdRequirements = true;
    const requirementsStarted = page.waitForRequest(request => request.url().endsWith(`/services/${hotel.id}/requirements/public`));
    await page.locator("#hotelSubmitBtn").click();
    await requirementsStarted;
    await expect(city).toBeDisabled();
    await expect(edit).toBeDisabled();
    // Dispatch also exercises the handler guard behind the disabled button.
    await form.dispatchEvent("submit");
    expect(requirementsCalls).toBe(2); // service information + one intake
    releaseRequirements();
    await expect(edit).toBeEnabled();
    await fillData(page, { name: "TEST عميل الفندق", phone: "0912345678", travelers: ["TEST ضيف محفوظ"] });
    await uploadAllSlots(page);
    await form.dispatchEvent("submit");
    await expect(page.locator(".slot.slot-ok")).toHaveCount(1);
    expect(requirementsCalls).toBe(2);

    await edit.click();
    await expect(page.locator('#hotelIntakeMount [name="t_name_0"]')).toBeHidden();
    await city.fill("جدة");
    await checkout.fill("2030-01-22");
    await page.locator("#hotelCancelEditBtn").click();
    await expect(city).toHaveValue("مكة المكرمة");
    await expect(checkout).toHaveValue("2030-01-20");
    await expect(page.locator('[name="t_name_0"]')).toHaveValue("TEST ضيف محفوظ");
    await expect(page.locator(".slot.slot-ok")).toHaveCount(1);

    await edit.click();
    await city.fill("جدة");
    await checkout.fill("2030-01-22");
    await page.locator("#hotelSubmitBtn").click();
    await expect(page.locator("#hotelIntakeMount .selection-card")).toContainText("فندق في جدة");
    await expect(page.locator("#hotelIntakeMount .selection-card")).toContainText("2030-01-22");
    await expect(page.locator('[name="t_name_0"]')).toHaveValue("TEST ضيف محفوظ");
    await expect(page.locator(".slot.slot-ok")).toHaveCount(1);
    await expect(form.locator('[name="rooms"]')).toHaveValue("2");
    await expect(form.locator('[name="preferences"]')).toHaveValue("TEST غرفة هادئة");
    expect(requirementsCalls).toBe(2);

    const submissionStarted = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/api/contact-requests"));
    await page.locator("#nextStepBtn").click();
    await submissionStarted;
    await expect(edit).toBeDisabled();
    await edit.dispatchEvent("click");
    await form.dispatchEvent("submit");
    await expect(city).toBeDisabled();
    await expect(page.locator('[name="t_name_0"]')).toBeVisible();
    expect(requirementsCalls).toBe(2);
    expect(submissions).toBe(1);
    expect(submissionBody).toContain('"city":"جدة"');
    expect(submissionBody).toContain('"checkout":"2030-01-22"');
    releaseSubmission();
    await expect(edit).toBeEnabled();
    await expect(page.locator(".slot.slot-ok")).toHaveCount(1);
    await expect(city).toHaveValue("جدة");
  } finally {
    releaseRequirements();
    releaseSubmission();
  }
});

test("travel package: public hub submits the selected package, itinerary and traveler documents", async ({ page }) => {
  const publicCatalog = await page.request.get(`${BACKEND}/api/services/public`);
  expect(publicCatalog.ok()).toBeTruthy();
  const services = (await publicCatalog.json()).data.services as Array<{ id: string; code: string }>;
  const pkg = services.find(item => item.code === "SVC-PKG-HONEYMOON");
  expect(pkg).toBeTruthy();
  const requirementsResponse = await page.request.get(`${BACKEND}/api/services/${pkg!.id}/requirements/public`);
  expect(requirementsResponse.ok()).toBeTruthy();
  const requirements = (await requirementsResponse.json()).data as Array<{ id: string; attachmentType?: string }>;
  const itinerary = {
    package_destination: "بالي",
    package_start_date: "2030-01-15",
    package_return_date: "2030-01-20",
  };
  const answers: Record<string, string> = {};
  for (const [key, value] of Object.entries(itinerary)) {
    const requirement = requirements.find(item => item.attachmentType === key);
    expect(requirement, `${key} exists on the real selected package`).toBeTruthy();
    answers[requirement!.id] = value;
  }

  await skipOnboarding(page);
  await page.locator('#homeBento [data-key="packages"]').click();
  await expect(page.locator("#travelPackagesList")).toBeVisible();
  await page.locator(`#travelPackagesList [data-id="${pkg!.id}"]`).click();
  await page.locator("#startRequestBtn").click();
  await fillData(page, { name: "TEST باقة سفر", phone: localPhone(), travelers: ["TEST مسافر باقة"] });
  for (const [id, value] of Object.entries(answers)) await page.locator(`#answersSection [data-req="${id}"] input`).fill(value);
  await uploadAllSlots(page);
  const reference = await submitFromReview(page);
  const api = await staff(page);
  const saved = await staffRequest(api, reference);
  expect(saved.serviceId).toBe(pkg!.id);
  expect(saved.intakeData.answers).toMatchObject(answers);
  expect(saved.travelers).toHaveLength(1);
  expect(saved.documents.length).toBeGreaterThan(0);
});

test.describe.serial("customer app: requests, documents, price and payment", () => {
  const family = { phone: localPhone(), id: "", travelers: ["عبدالله محمد", "فاطمة علي"] };

  test("first launch offers sign-in and an obvious guest choice; home shows published services and no placeholder text", async ({ page }) => {
    await page.goto("/index.html");
    await expect(page.locator("#goLogin")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#continueAsGuest")).toHaveText("المتابعة كزائر");
    await skipOnboarding(page);
    await expect(page.locator("#homeBento .hc-tile").first()).toBeVisible();
    await expect(page.locator('#homeBento [data-key="hotels"]')).toBeVisible();
    await expect(page.locator('#homeBento [data-key="packages"]')).toBeVisible();
    await expect(page.locator('#homeBento [data-key="tasheel"]')).toBeVisible();
    const text = await page.locator("body").innerText();
    expect(text).not.toMatch(/lorem|placeholder|undefined|NaN|\[object/i);
    // The hotel tile opens its real stay form, then the directory includes
    // the same published service and the agency's travel packages.
    await page.locator('#homeBento [data-key="hotels"]').click();
    await page.locator("#startRequestBtn").click();
    await expect(page.locator("#hotelForm")).toBeVisible();
    await expect(page.locator('#hotelForm [name="checkout"]')).toBeVisible();
    await page.locator('#bottomNav [data-tab="services"]').click();
    await expect(page.locator(".svc-card").first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".svc-card", { hasText: "الفنادق" })).toHaveCount(1);
    await expect(page.locator('.svc-group[aria-label="باقات السفر"] .svc-card')).toHaveCount(3);
    // The guest choice is remembered: a restart opens home directly.
    await page.reload();
    await expect(page.locator(".hc-top")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#continueAsGuest")).toHaveCount(0);
  });

  test("exchange rate: with no active SAR rate only the original price and an Arabic notice show; with one, the equivalent", async ({ page }) => {
    // Check SAR → SDG where customers see fixed SAR prices: the Umrah package
    // chooser. Its own fixed-price package is a test fixture, deactivated after.
    const api = await staff(page);
    const headers = { Origin: "http://localhost:3000" };
    const original = (await (await api.get(`${BACKEND}/api/flights/admin/rates`)).json()).data;
    const stamp = `${Date.now()}`.slice(-8);
    const name = `باقة اختبار سعر الصرف ${stamp}`;
    const created = await api.post(`${BACKEND}/api/services`, { headers, data: { code: `E2E-UMRAH-FX-${stamp}`, name, category: "UMRAH_PACKAGE", basePrice: 777, currency: "SAR", active: true, pricingMode: "FIXED", priceUnit: "PER_TRAVELER", features: ["KIND: SEA"] } });
    expect(created.ok(), await created.text()).toBeTruthy();
    const packageId = (await created.json()).data.id as string;
    const packagePrice = () => page.locator(".package-card", { hasText: name }).locator(".package-price");
    try {
      expect((await api.patch(`${BACKEND}/api/flights/admin/rates`, { data: { SAR: 0 } })).status()).toBe(400);
      expect((await api.patch(`${BACKEND}/api/flights/admin/rates`, { data: { SAR: null } })).ok()).toBeTruthy();
      await skipOnboarding(page);
      await page.locator("#homeUmrahBtn").click();
      await expect(packagePrice()).toContainText("SAR", { timeout: 15_000 });
      await expect(packagePrice()).toContainText("غير متاح حاليًا");
      await expect(packagePrice()).not.toContainText("SDG");

      expect((await api.patch(`${BACKEND}/api/flights/admin/rates`, { data: { SAR: 160 } })).ok()).toBeTruthy();
      await page.reload();
      await skipOnboarding(page);
      await page.locator("#homeUmrahBtn").click();
      await expect(packagePrice()).toContainText("SDG", { timeout: 15_000 });
      await expect(packagePrice()).not.toContainText("غير متاح");
    } finally {
      await api.patch(`${BACKEND}/api/flights/admin/rates`, { data: { SAR: original?.SAR ?? null } });
      await api.patch(`${BACKEND}/api/services/${packageId}`, { headers, data: { active: false } });
    }
  });


  test("back-office: an admin activates, deactivates and audits an exchange rate", async ({ page }) => {
    const api = await staff(page);
    const original = (await (await api.get(`${BACKEND}/api/flights/admin/rates`)).json()).data;
    page.on("dialog", (dialog) => void dialog.accept());
    try {
      await page.goto(`${BACKEND}/flight-management.html`);
      const row = page.locator("#fx-body tr", { hasText: "AED" });
      await expect(row).toBeVisible({ timeout: 15_000 });
      await row.locator("input").fill("0");
      await row.getByRole("button").first().click();
      await expect(page.locator("#alert")).toContainText("أكبر من صفر");
      await row.locator("input").fill("117.5");
      await row.getByRole("button").first().click();
      await expect(page.locator("#fx-body tr", { hasText: "AED" })).toContainText("فعّال", { timeout: 15_000 });
      await page.locator("#fx-body tr", { hasText: "AED" }).locator("[data-fx-off]").click();
      await expect(page.locator("#fx-body tr", { hasText: "AED" })).toContainText("غير فعّال", { timeout: 15_000 });
      // The history is the activity log, written after the response
      // (fire-and-forget logActivity), so the page's own reload can come
      // before the row: reload until it is there.
      await expect(async () => {
        await page.reload();
        await expect(page.locator("#fx-history-body tr").first()).toContainText("AED: غير فعّال", { timeout: 2_000 });
      }).toPass({ timeout: 15_000 });
      await expect(page.locator("#fx-history-body")).toContainText("AED: 117.5");
    } finally {
      await api.patch(`${BACKEND}/api/flights/admin/rates`, { data: { AED: original?.AED ?? null } });
    }
  });

  test("family visit for two visitors: each visitor's passport goes to that visitor, and a missing document blocks sending", async ({ page }) => {
    await skipOnboarding(page);
    await startKeptService(page, "VISA-FAMILY-VISIT");
    await fillFamilyVisit(page, { name: "عبدالله محمد", phone: family.phone, travelers: family.travelers });

    // Nothing uploaded yet -> cannot send, and it says exactly what is missing
    await page.locator("#sendApplicationBtn").click();
    await expect(page.locator("#applicationErrors")).toContainText("المسافر 2");
    await expect(page.locator("#applicationErrors")).toContainText("فاطمة علي");
    await expect(page.locator("#requestReference")).toHaveCount(0);

    await uploadApplicationSlots(page, file("doc.png"));
    await page.locator("#sendApplicationBtn").click();
    await expect(page.locator("#requestReference")).toBeVisible({ timeout: 30_000 });
    family.id = (await page.locator("#requestReference").innerText()).trim();
    expect(family.id.length).toBeGreaterThan(10);

    const api = await staff(page);
    const request = await staffRequest(api, family.id);
    expect(request.travelers).toHaveLength(2);
    for (const traveler of request.travelers) {
      const own = request.documents.filter((d: { travelerId: string | null }) => d.travelerId === traveler.id);
      expect(own.length, `documents of ${traveler.fullName}`).toBeGreaterThan(0);
      expect(own.every((d: { label: string }) => d.label.includes(traveler.fullName))).toBeTruthy();
    }
  });

  test("staff: opening the notification about a request goes to that exact request", async ({ page }) => {
    await staff(page);
    await page.goto(`${BACKEND}/admin-dashboard.html`);
    await page.locator("#notif-btn").click();
    const item = page.locator(`.notif-item[data-notif-href*="${family.id}"]`).first();
    await expect(item).toBeVisible({ timeout: 15_000 });
    await item.click();
    await expect(page).toHaveURL(new RegExp(`#/requests/${family.id}`), { timeout: 15_000 });
    await expect(page.locator("#cr-detail")).toContainText(family.travelers[0], { timeout: 15_000 });
  });

  test("registration signs the customer in straight away; the same number again goes to sign-in, prefilled", async ({ page }) => {
    const phone = localPhone();
    const name = `عميل تسجيل ${phone.slice(-5)}`;
    await skipOnboarding(page);
    await page.locator('#bottomNav [data-tab="account"]').click();
    await page.locator("#guestRegisterBtn").click();
    const form = page.locator("#registerForm");
    await form.locator('[name="fullName"]').fill(name);
    await form.locator('[name="phone"]').fill(phone);
    await form.locator('[name="password"]').fill("E2e@Pass12345");
    const consent = form.locator('input[type="checkbox"]');
    for (let i = 0; i < (await consent.count()); i += 1) await consent.nth(i).check();
    let registrations = 0;
    page.on("request", (req) => {
      if (req.url().endsWith("/api/customer-auth/register") && req.method() === "POST") registrations += 1;
    });
    await page.locator("#registerSubmit").dblclick();
    // Straight into the signed-in account screen, with the new customer's name.
    await expect(page.locator("h2", { hasText: name })).toBeVisible({ timeout: 15_000 });
    expect(registrations, "a double tap sends one registration").toBe(1);

    // App restarted: still signed in (the token was kept).
    await page.reload();
    await page.locator('#bottomNav [data-tab="account"]').click();
    await expect(page.locator("h2", { hasText: name })).toBeVisible({ timeout: 15_000 });

    // Signed out, then the same number registered again: no second account,
    // the sign-in screen opens with the number filled in.
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#logoutBtn").click();
    await expect(page.locator(".hc-top")).toBeVisible({ timeout: 15_000 });
    await page.locator('#bottomNav [data-tab="account"]').click();
    await page.locator("#guestRegisterBtn").click();
    await form.locator('[name="fullName"]').fill(name);
    await form.locator('[name="phone"]').fill(phone);
    await form.locator('[name="password"]').fill("E2e@Pass12345");
    for (let i = 0; i < (await consent.count()); i += 1) await consent.nth(i).check();
    await page.locator("#registerSubmit").click();
    await expect(page.locator("#loginNotice")).toContainText("لديه حساب بالفعل", { timeout: 15_000 });
    await expect(page.locator('#loginForm [name="identifier"]')).toHaveValue(phone);
  });

  test("customer with an account: the notification opens its request even if marking it read fails", async ({ page }) => {
    const phone = localPhone();
    const password = "E2e@Pass12345";
    const register = await page.request.post(`${BACKEND}/api/customer-auth/register`, { data: { fullName: "عميل الإشعارات", phone, password } });
    expect(register.ok(), await register.text()).toBeTruthy();
    const { token } = (await register.json()).data;
    const created = await page.request.post(`${BACKEND}/api/contact-requests`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { name: "عميل الإشعارات", phone, message: "طلب لاختبار الإشعار" },
    });
    expect(created.status()).toBe(201);
    const id = (await created.json()).data.id;

    const api = await staff(page);
    const amount = 101 + Math.floor(Math.random() * 897);
    expect((await api.post(`${BACKEND}/api/contact-requests/${id}/invoice`, { data: { amount, currency: "SAR" } })).ok()).toBeTruthy();

    await skipOnboarding(page);
    await page.locator('#bottomNav [data-tab="account"]').click();
    await page.locator("#guestLoginBtn").click();
    await page.fill('#loginForm [name="identifier"]', phone);
    await page.fill('#loginForm [name="password"]', password);
    await page.locator("#loginSubmit").click();
    await page.locator(".account-menu-item", { hasText: "الإشعارات" }).click({ timeout: 15_000 });
    const row = page.locator(`.notification-row[data-request-id="${id}"]`).filter({ hasText: "عرض السعر" }).first();
    await expect(row).toBeVisible({ timeout: 15_000 });
    await page.route("**/api/customer/notifications/*/read", (route) => route.fulfill({
      status: 503, contentType: "application/json", body: JSON.stringify({ success: false, message: "تعذر تحديث الإشعار" }),
    }));
    await row.click();
    await expect(page.locator(".quote-amount")).toContainText(String(amount), { timeout: 15_000 });
  });

  test("Egypt, unconfigured catalog: both variants shown as unavailable, no form, no fallback to the original item", async ({ page }) => {
    await skipOnboarding(page);
    // No bookable variant: no price card on home, the plain tile opens the screen directly.
    await expect(page.locator(".hc-tile-egypt")).toHaveCount(0);
    await page.locator('.hc-tile[data-key="egypt"]').click();
    const cards = page.locator(".variant-card");
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0)).toContainText("جوي — مطار القاهرة");
    await expect(cards.nth(1)).toContainText("بري — المعبر");
    for (const index of [0, 1]) {
      await expect(cards.nth(index)).toContainText("غير متاحة للحجز حاليًا");
      await expect(cards.nth(index)).toBeDisabled();
    }
    await expect(page.locator("#egyptUnavailable")).toBeVisible();
    await expect(page.locator('[name="name"]')).toHaveCount(0);
  });

  test("Egypt variants: entry method with its own configured price first, then traveler, documents, confirmed total; entry method stored", async ({ page }) => {
    test.setTimeout(180_000);
    const api = await staff(page);
    const list = (await (await api.get(`${BACKEND}/api/visa-types?limit=200`)).json()).data as Array<{ id: string; code: string }>;
    const idOf = (code: string) => list.find((v) => v.code === code)?.id as string;
    const airId = idOf("VISA-EGYPT-CLEARANCE-AIR");
    const borderId = idOf("VISA-EGYPT-CLEARANCE-BORDER");
    expect(airId && borderId, "variants are created by the seed (inactive, unpriced)").toBeTruthy();
    // Test fixture prices (the agency sets the real ones in the back-office).
    expect((await api.patch(`${BACKEND}/api/visa-types/${airId}`, { data: { pricingMode: "FIXED", basePrice: 120, currency: "USD", priceUnit: "PER_TRAVELER", active: true } })).ok()).toBeTruthy();
    expect((await api.patch(`${BACKEND}/api/visa-types/${borderId}`, { data: { pricingMode: "FIXED", basePrice: 45000, currency: "SDG", priceUnit: "PER_REQUEST", active: true } })).ok()).toBeTruthy();
    try {
      await skipOnboarding(page);
      // Both entry methods with their own fixed price on the home card.
      const homeCard = page.locator(".hc-tile-egypt");
      await expect(homeCard).toContainText("120");
      await expect(homeCard).toContainText("45");

      for (const [code, travelers, totalDigits, currency, mode] of [
        ["VISA-EGYPT-CLEARANCE-AIR", ["مسافر جوي"], "120", "USD", "AIR"],
        ["VISA-EGYPT-CLEARANCE-BORDER", ["مسافر بري", "مرافق بري"], "45", "SDG", "BORDER"],
      ] as const) {
        // The entry method chosen on home opens preselected.
        await page.locator(`[data-egypt-variant="${code}"]`).click();
        const cards = page.locator(".variant-card");
        await expect(cards).toHaveCount(2);
        await expect(cards.nth(0)).toContainText("جوي — مطار القاهرة");
        await expect(cards.nth(1)).toContainText("بري — المعبر");
        await expect(page.locator(`.variant-card[data-code="${code}"]`)).toHaveAttribute("aria-checked", "true");
        await expect(page.locator("#egyptFaqHelp")).not.toHaveAttribute("open", "");
        await fillData(page, { name: "عميل مصر", phone: localPhone(), travelers: [...travelers] });
        await uploadAllSlots(page);
        await expect(page.locator("#fixedTotalAmount")).toContainText(totalDigits);
        await expect(page.locator("#fixedTotalAmount")).toContainText(currency);
        await page.locator("#confirmTotal").check();
        const reference = await submitFromReview(page);
        const stored = await staffRequest(api, reference);
        expect(stored.visaType.code).toBe(code);
        expect(stored.pricingMode).toBe("FIXED");
        expect(stored.invoice.status).toBe("APPROVED");
        expect(stored.invoice.currency).toBe(currency);
        expect(stored.intakeData.egyptEntryMode).toBe(mode);
        expect(stored.intakeData.egyptRoute).toEqual(mode === "AIR" ? { entryMode: "AIR", departureCity: "بورتسودان", arrivalAirport: "القاهرة" } : { entryMode: "BORDER", entryPort: "أرقين" });
        expect(stored.allowedActions).not.toContain("ISSUE_QUOTE");
        if (mode === "AIR") await skipOnboarding(page);
      }
    } finally {
      await api.patch(`${BACKEND}/api/visa-types/${airId}`, { data: { pricingMode: "QUOTE", active: false } });
      await api.patch(`${BACKEND}/api/visa-types/${borderId}`, { data: { pricingMode: "QUOTE", active: false } });
    }
  });

  test("Umrah: the package chosen on home, each pilgrim's own documents, the fixed total confirmed — no quote", async ({ page }) => {
    const api = await staff(page);
    const services = (await (await api.get(`${BACKEND}/api/services?limit=200`)).json()).data as Array<{ id: string; code: string; pricingMode?: string; basePrice?: string | number | null; currency?: string; priceUnit?: string; active?: boolean }>;
    const pkg = services.find((s) => s.code === "SVC-UMRAH-VISA");
    expect(pkg, "the seed creates the visa-only Umrah package").toBeTruthy();
    const original = { pricingMode: pkg!.pricingMode ?? "QUOTE", basePrice: pkg!.basePrice ?? null, currency: pkg!.currency ?? "SAR", priceUnit: pkg!.priceUnit ?? "PER_REQUEST", active: pkg!.active ?? true };
    // Test fixture price (the agency sets the real one in the back-office).
    const fixed = await api.patch(`${BACKEND}/api/services/${pkg!.id}`, { data: { pricingMode: "FIXED", basePrice: 450, currency: "SAR", priceUnit: "PER_TRAVELER", active: true } });
    expect(fixed.ok(), await fixed.text()).toBeTruthy();
    try {
      await skipOnboarding(page);
      await page.locator(`[data-package-id="${pkg!.id}"]`).click();
      await expect(page.locator(`.package-card[data-id="${pkg!.id}"]`)).toHaveAttribute("aria-checked", "true");
      await fillData(page, { name: "محمد أحمد", phone: localPhone(), travelers: ["محمد أحمد", "آمنة سعيد"] });
      await uploadAllSlots(page);
      await toUmrahReview(page);
      await expect(page.locator("#fixedTotalAmount")).toContainText("SAR");
      await page.locator("#confirmTotal").check();
      const reference = await submitFromReview(page);
      const request = await staffRequest(api, reference);
      expect(request.travelers).toHaveLength(2);
      expect(request.pricingMode).toBe("FIXED");
      expect(request.allowedActions).not.toContain("ISSUE_QUOTE");
      const byTraveler = new Set(request.documents.map((d: { travelerId: string | null }) => d.travelerId).filter(Boolean));
      expect(byTraveler.size).toBe(2);
    } finally {
      await api.patch(`${BACKEND}/api/services/${pkg!.id}`, { data: original });
    }
  });

  test("Umrah: the checklist fails to load once; «إعادة المحاولة» brings back the three steps", async ({ page }) => {
    const api = await staff(page);
    const services = (await (await api.get(`${BACKEND}/api/services?limit=200`)).json()).data as Array<{ id: string; code: string; pricingMode?: string; basePrice?: string | number | null; currency?: string; priceUnit?: string; active?: boolean }>;
    const pkg = services.find((s) => s.code === "SVC-UMRAH-VISA")!;
    const original = { pricingMode: pkg.pricingMode ?? "QUOTE", basePrice: pkg.basePrice ?? null, currency: pkg.currency ?? "SAR", priceUnit: pkg.priceUnit ?? "PER_REQUEST", active: pkg.active ?? true };
    expect((await api.patch(`${BACKEND}/api/services/${pkg.id}`, { data: { pricingMode: "FIXED", basePrice: 450, currency: "SAR", priceUnit: "PER_TRAVELER", active: true } })).ok()).toBeTruthy();
    try {
      let failures = 0;
      await page.route("**/requirements/public", async (route) => {
        if (failures++ === 0) await route.abort("internetdisconnected");
        else await route.continue();
      });
      await skipOnboarding(page);
      await page.locator(`[data-package-id="${pkg.id}"]`).click();
      await expect(page.locator("#requirementsError")).toBeVisible({ timeout: 15_000 });
      await page.locator("#retryRequirementsBtn").click();
      await expect(page.locator("#umrahStepLabel")).toHaveAttribute("data-umrah-step", "2", { timeout: 15_000 });
      await expect(page.locator("#prevStepBtn")).toBeVisible();
      await expect(page.locator("#nextStepBtn")).toHaveText("التالي: المراجعة");
      // Step 1 and back again from the retried form.
      await page.locator("#prevStepBtn").click();
      await expect(page.locator("#umrahChooseSection")).toBeVisible();
      await page.locator(`.package-card[data-id="${pkg.id}"]`).click();
      await expect(page.locator("#umrahStepLabel")).toHaveAttribute("data-umrah-step", "2");
    } finally {
      await page.unroute("**/requirements/public");
      await api.patch(`${BACKEND}/api/services/${pkg.id}`, { data: original });
    }
  });

  test("staff review -> replaced document; price (frozen SDG) -> approval -> payment accounts -> receipt -> rejected with a reason -> accepted", async ({ page }) => {
    const api = await staff(page);
    const before = await staffRequest(api, family.id);
    const second = before.travelers.find((t: { fullName: string }) => t.fullName === family.travelers[1]);
    const doc = before.documents.find((d: { travelerId: string }) => d.travelerId === second.id);
    const rejected = await api.patch(`${BACKEND}/api/contact-requests/${family.id}/documents/${doc.id}/status`, { data: { status: "REJECTED", reviewNote: "الصورة غير واضحة" } });
    expect(rejected.ok()).toBeTruthy();

    await skipOnboarding(page);
    await openTracking(page, family.phone);
    await page.locator(".request-row").first().click();
    const row = page.locator(".check-row.check-rejected");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("الصورة غير واضحة");
    await expect(page.locator(".check-group", { hasText: family.travelers[1] })).toContainText("رفع بديل");
    await row.locator("input[type=file]").setInputFiles(file("replacement.png"));
    await expect(page.locator(".check-row.check-rejected")).toHaveCount(0, { timeout: 15_000 });

    const after = await staffRequest(api, family.id);
    const current = after.documents.filter((d: { travelerId: string; requirementId: string; supersededAt: string | null }) => d.travelerId === second.id && d.requirementId === doc.requirementId && !d.supersededAt);
    expect(current).toHaveLength(1);
    expect(current[0].fileName).toBe("replacement.png");

    // ---- the same verified session carries on: price -> approval -> payment
    // (a code is requested once per run: the tracking limiter allows 5 per 15 min)
    const originalRates = (await (await api.get(`${BACKEND}/api/flights/admin/rates`)).json()).data;
    await api.patch(`${BACKEND}/api/flights/admin/rates`, { data: { SAR: 160 } });
    const accountNumber = `E2E${unique()}`;
    const account = await api.post(`${BACKEND}/api/payment-accounts`, { data: { name: `E2E ${accountNumber}`, bankName: "E2E Bank", accountName: "Nasaem", accountNumber, currency: "SAR" } });
    expect(account.ok()).toBeTruthy();

    const price = await api.post(`${BACKEND}/api/contact-requests/${family.id}/invoice`, { data: { amount: 1000, currency: "SAR" } });
    expect(price.ok(), await price.text()).toBeTruthy();
    await api.patch(`${BACKEND}/api/flights/admin/rates`, { data: { SAR: 200 } });

    await page.reload();
    await openTracking(page, family.phone);
    await page.locator(".request-row").first().click();
    await expect(page.locator(".quote-amount")).toContainText("SAR");
    await expect(page.locator(".quote-sdg")).toContainText("160");
    await expect(page.locator(".quote-sdg")).toContainText("وقت إصدار السعر");
    await expect(page.locator("#paymentInfoBtn")).toHaveCount(0);

    await page.locator("#approveBtn").click();
    await expect(page.locator("#paymentInfoBtn")).toBeVisible({ timeout: 15_000 });
    await page.locator("#paymentInfoBtn").click();
    // One payment step: amount + currency, bank, holder, number with copy, and the receipt field together.
    const step = page.locator(".payment-step");
    await expect(step.locator(".payment-amount")).toContainText("1,000");
    await expect(step.locator(".payment-amount")).toContainText("SAR");
    const card = step.locator(".payment-card", { hasText: accountNumber });
    await expect(card).toContainText("E2E Bank");
    await expect(card).toContainText("صاحب الحساب: Nasaem");
    await expect(card.locator(`[data-copy="${accountNumber}"]`)).toBeVisible();
    // Camera (rear), gallery images, or a PDF.
    await expect(step.locator('[data-receipt-input="CAMERA"]')).toHaveAttribute("capture", "environment");
    await expect(step.locator('[data-receipt-input="CAMERA"]')).toHaveAttribute("accept", "image/*");
    await expect(step.locator('[data-receipt-input="GALLERY"]')).toHaveAttribute("accept", "image/jpeg,image/png,image/webp");
    await expect(step.locator('[data-receipt-input="PDF"]')).toHaveAttribute("accept", "application/pdf,.pdf");

    await card.locator('[name="settlementAccountId"]').check();
    await page.locator('#receiptForm [data-receipt-input="GALLERY"]').setInputFiles(file("receipt.png"));
    await expect(step.locator(".receipt-preview-img")).toBeVisible();
    await page.locator("#receiptSubmitBtn").click();
    await expect(page.locator(".pay-state")).toContainText("بانتظار مراجعة الدفع", { timeout: 15_000 });
    await expect(page.locator(".pay-state")).toContainText("لم يُعتمد");

    const paymentRejected = await api.post(`${BACKEND}/api/contact-requests/${family.id}/reject-payment`, { data: { reason: "المبلغ غير مطابق" } });
    expect(paymentRejected.ok()).toBeTruthy();
    await page.reload();
    await openTracking(page, family.phone);
    await page.locator(".request-row").first().click();
    await expect(page.locator(".pay-state-bad")).toContainText("المبلغ غير مطابق");

    await page.locator("#uploadReceiptBtn").click();
    await page.locator(".payment-card", { hasText: accountNumber }).locator('[name="settlementAccountId"]').check();
    await page.locator('#receiptForm [data-receipt-input="CAMERA"]').setInputFiles(file("receipt2.png"));
    await page.locator("#receiptSubmitBtn").click();
    await expect(page.locator(".pay-state")).toContainText("بانتظار مراجعة الدفع", { timeout: 15_000 });

    const paymentConfirmed = await api.post(`${BACKEND}/api/contact-requests/${family.id}/confirm-payment`);
    expect(paymentConfirmed.ok()).toBeTruthy();
    await page.reload();
    await openTracking(page, family.phone);
    await page.locator(".request-row").first().click();
    await expect(page.locator(".pay-state-ok")).toContainText("تم قبول الدفع");
    await api.patch(`${BACKEND}/api/flights/admin/rates`, { data: { SAR: originalRates?.SAR ?? 0 } });
  });
});

// Umrah packages in the app: a network or server failure is said as such
// with a retry (never «غير متاحة للحجز»); published packages without a
// fixed price are listed with the reason; with the agency's fixed prices the
// three types show their SAR price (and the server's SDG), and a flight
// package needs the preferred travel date before it is sent.
test.describe.serial("customer app: Umrah packages", () => {
  test("network failure and server error show their own message and a retry, never «not bookable»", async ({ page }) => {
    await skipOnboarding(page);
    await page.route("**/api/services/public/packages", (route) => route.abort("internetdisconnected"));
    await page.locator("#homeUmrahBtn").click();
    const failure = page.locator("#umrahLoadError");
    await expect(failure).toHaveAttribute("data-state", "NETWORK");
    await expect(page.locator("#packagesList")).not.toContainText("غير متاحة للحجز");
    await page.unroute("**/api/services/public/packages");
    await page.route("**/api/services/public/packages", (route) => route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ success: false, message: "bad gateway" }) }));
    await page.locator("#umrahRetryBtn").click();
    await expect(page.locator("#umrahLoadError")).toHaveAttribute("data-state", "API_ERROR");
    await expect(page.locator("#umrahLoadError")).toContainText("502");
    await page.unroute("**/api/services/public/packages");
    await page.locator("#umrahRetryBtn").click();
    // Back to the server's real answer: packages listed, a stated reason, or
    // (one bookable package) that package already chosen as step 1.
    await expect(page.locator("#umrahLoadError")).toHaveCount(0);
    await expect(page.locator(".package-card:visible, #umrahUnavailable, #umrahChosen:visible").first()).toBeVisible();
  });

  test("the three types at the agency's fixed price; a flight package needs the preferred date; request reaches the staff queue", async ({ page }) => {
    test.setTimeout(120_000);
    const api = await staff(page);
    const services = (await (await api.get(`${BACKEND}/api/services?limit=200`)).json()).data as Array<{ id: string; code: string; pricingMode?: string; basePrice?: string | number | null; currency?: string; priceUnit?: string; active?: boolean }>;
    // Test fixture prices (the agency sets the real ones in the back-office).
    const prices: Record<string, number> = { "SVC-UMRAH-VISA": 450, "SVC-UMRAH-AIR": 2100, "SVC-UMRAH-SEA": 1700 };
    const rows = Object.keys(prices).map((code) => services.find((s) => s.code === code));
    expect(rows.every(Boolean), "the seed creates the three Umrah types").toBeTruthy();
    const originals = rows.map((s) => ({ id: s!.id, data: { pricingMode: s!.pricingMode ?? "QUOTE", basePrice: s!.basePrice ?? 0, currency: s!.currency ?? "SAR", priceUnit: s!.priceUnit ?? "PER_REQUEST", active: s!.active ?? false } }));

    // Published but unpriced: listed with the reason, not selectable.
    for (const s of rows) await api.patch(`${BACKEND}/api/services/${s!.id}`, { data: { pricingMode: "QUOTE", active: true } });
    try {
      await skipOnboarding(page);
      await page.locator("#homeUmrahBtn").click();
      // Other published packages may exist. Verify the three fixtures, not
      // that the entire agency catalog happens to be unavailable.
      for (const row of rows) {
        const card = page.locator(`.package-card[data-id="${row!.id}"]`);
        await expect(card).toContainText("لم تُحدِّد الوكالة سعر هذه الباقة بعد");
        await expect(card).toBeDisabled();
      }

      for (const s of rows) {
        const res = await api.patch(`${BACKEND}/api/services/${s!.id}`, { data: { pricingMode: "FIXED", basePrice: prices[s!.code], currency: "SAR", priceUnit: "PER_TRAVELER", active: true } });
        expect(res.ok(), await res.text()).toBeTruthy();
      }
      const published = (await (await api.get(`${BACKEND}/api/services/public/packages`)).json()).data as Array<{ id: string; code: string; priceSdg: number | null }>;
      await skipOnboarding(page);
      await page.locator("#homeUmrahBtn").click();
      for (const s of rows) {
        const card = page.locator(`.package-card[data-id="${s!.id}"]`);
        await expect(card).toBeEnabled();
        await expect(card.locator(".package-price")).toContainText(`${prices[s!.code].toLocaleString("en-US")} SAR`);
        const sdg = published.find((p) => p.id === s!.id)?.priceSdg;
        if (sdg) await expect(card.locator(".package-price small")).toContainText(Math.round(sdg).toLocaleString("en-US"));
      }

      // Flight services: the preferred date is required and provisional.
      await page.locator(`.package-card[data-id="${rows[1]!.id}"]`).click();
      const phone = localPhone();
      await fillData(page, { name: "عميل عمرة جوية", phone, travelers: ["عميل عمرة جوية"] });
      await expect(page.locator("#umrahTravelDateNote")).toContainText("ليس حجزًا مؤكدًا");
      await uploadAllSlots(page);
      // Step 2 refuses to move on while the required date is missing.
      await page.locator("#nextStepBtn").click();
      await expect(page.getByRole("alert").filter({ hasText: "حدّد تاريخ السفر المفضل لهذه الباقة." })).toBeVisible();
      await expect(page.locator("#umrahStepLabel")).toHaveAttribute("data-umrah-step", "2");
      const date = new Date(Date.now() + 50 * 86_400_000).toISOString().slice(0, 10);
      await page.fill('[name="preferredTravelDate"]', date);
      await toUmrahReview(page);
      const filesBefore = await page.locator(".slot.slot-ok").count();
      expect(filesBefore).toBeGreaterThan(0);
      await expect(page.locator("#umrahReview")).toContainText("عميل عمرة جوية");
      await expect(page.locator("#umrahReview")).toContainText(date);

      // «تعديل» opens step 2 with everything as typed and every file kept.
      await page.locator('[data-review-edit="travelersSection"]').click();
      await expect(page.locator("#umrahStepLabel")).toHaveAttribute("data-umrah-step", "2");
      await expect(page.locator('[name="t_name_0"]')).toHaveValue("عميل عمرة جوية");
      await expect(page.locator('[name="guarantorPhone"]')).toHaveValue("+966501234567");
      await expect(page.locator('[name="preferredTravelDate"]')).toHaveValue(date);
      await expect(page.locator(".slot.slot-ok")).toHaveCount(filesBefore);
      // «السابق» to the package (step 1), the same package again: still all there.
      await page.locator("#prevStepBtn").click();
      await expect(page.locator("#umrahChooseSection")).toBeVisible();
      await expect(page.locator("#umrahIntakeMount")).toBeHidden();
      await page.locator(`.package-card[data-id="${rows[1]!.id}"]`).click();
      await expect(page.locator("#umrahChosen")).toBeVisible();
      await expect(page.locator('[name="t_name_0"]')).toHaveValue("عميل عمرة جوية");
      await expect(page.locator(".slot.slot-ok")).toHaveCount(filesBefore);
      // From the review, «تعديل» on the package and back the same way.
      await toUmrahReview(page);
      await page.locator('[data-review-edit="package"]').click();
      await expect(page.locator("#umrahChooseSection")).toBeVisible();
      await page.locator(`.package-card[data-id="${rows[1]!.id}"]`).click();
      await toUmrahReview(page);
      // The screen header follows the same steps as «السابق» and device back.
      await page.locator(".screen-head .back-btn").click();
      await expect(page.locator("#umrahStepLabel")).toHaveAttribute("data-umrah-step", "2");
      await expect(page.locator(".slot.slot-ok")).toHaveCount(filesBefore);
      await toUmrahReview(page);
      await page.locator("#confirmTotal").check();
      // Merged flow: both the final live price check and the actual upload
      // freeze the package/step controls outside the otherwise inert form.
      let releasePriceCheck!: () => void;
      let releaseSubmission!: () => void;
      const priceGate = new Promise<void>((resolve) => { releasePriceCheck = resolve; });
      const submissionGate = new Promise<void>((resolve) => { releaseSubmission = resolve; });
      await page.route("**/api/services/public/packages", async (route) => {
        await priceGate;
        await route.continue();
      });
      await page.route("**/api/contact-requests", async (route) => {
        if (route.request().method() === "POST") await submissionGate;
        await route.continue();
      });
      const priceStarted = page.waitForRequest((request) => request.url().endsWith("/api/services/public/packages"));
      const submissionStarted = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/contact-requests"));
      const referencePending = submitFromReview(page);
      try {
        await priceStarted;
        for (const selector of ["#nextStepBtn", "#prevStepBtn", "#umrahChangePackage", ".screen-head .back-btn"]) await expect(page.locator(selector)).toBeDisabled();
        await expect(page.locator("#stepBody")).toHaveAttribute("inert", "");
        const handled = await page.evaluate(async () => {
          const modulePath = "/js/router.js";
          const { interceptBack } = await import(modulePath);
          return interceptBack();
        });
        expect(handled, "device back is consumed while the price check is pending").toBe(true);
        await expect(page.locator("#umrahStepLabel")).toHaveAttribute("data-umrah-step", "3");
        releasePriceCheck();
        await submissionStarted;
        for (const selector of ["#nextStepBtn", "#prevStepBtn", "#umrahChangePackage", ".screen-head .back-btn"]) await expect(page.locator(selector)).toBeDisabled();
        await expect(page.locator("#stepBody")).toHaveAttribute("inert", "");
      } finally {
        releasePriceCheck();
        releaseSubmission();
      }
      const reference = await referencePending;
      const request = await staffRequest(api, reference);
      expect(request.pricingMode).toBe("FIXED");
      expect(request.intakeData.umrahTravel).toEqual({ preferredDate: date, provisional: true });
      expect(request.intakeData.umrahContacts.guarantorPhone).toBe("+966501234567");
      const queue = (await (await api.get(`${BACKEND}/api/contact-requests?limit=100&serviceKind=UMRAH&search=${normalized(phone)}`)).json()).data as Array<{ id: string; umrahQueue?: { preferredTravelDate?: string } }>;
      expect(queue.find((row) => row.id === reference)?.umrahQueue?.preferredTravelDate).toBe(date);
    } finally {
      // Every package is restored even if one restore fails; then any
      // failure is reported, so later specs never run on changed prices.
      const failed: string[] = [];
      for (const original of originals) {
        try {
          const res = await api.patch(`${BACKEND}/api/services/${original.id}`, { data: original.data });
          if (!res.ok()) failed.push(`${original.id}: ${res.status()} ${await res.text()}`);
        } catch (error) {
          failed.push(`${original.id}: ${String(error)}`);
        }
      }
      expect(failed, "catalog restored").toEqual([]);
    }
  });
});

// Owner-approved Umrah prices (2026-10-28), rehearsed end to end on a fresh
// database exactly as backend/src/scripts/activate-umrah-pricing.js sets them
// on staging: visa only 795, flight 3500, sea 2650 SAR per pilgrim. 1, 2 and
// 3 pilgrims; total = price × pilgrims, accepted by the server; a double tap
// sends once; each request in the staff Umrah queue with its next step.
test.describe.serial("customer app: Umrah at the approved prices", () => {
  const APPROVED: Record<string, number> = { "SVC-UMRAH-VISA": 795, "SVC-UMRAH-AIR": 3500, "SVC-UMRAH-SEA": 2650 };

  test("three types, exact prices, totals for 1/2/3 pilgrims, one request per send, staff queue", async ({ page, browser }) => {
    test.setTimeout(180_000);
    const api = await staff(page);
    const services = (await (await api.get(`${BACKEND}/api/services?limit=200`)).json()).data as Array<{ id: string; code: string; pricingMode?: string; basePrice?: string | number | null; currency?: string; priceUnit?: string; active?: boolean }>;
    const rows = Object.keys(APPROVED).map((code) => services.find((s) => s.code === code)!);
    expect(rows.every(Boolean)).toBeTruthy();
    const originals = rows.map((s) => ({ id: s.id, data: { pricingMode: s.pricingMode ?? "QUOTE", basePrice: s.basePrice ?? 0, currency: s.currency ?? "SAR", priceUnit: s.priceUnit ?? "PER_REQUEST", active: s.active ?? false } }));
    try {
      // Inside the try: if the second or third price fails to apply, the
      // finally block still restores the ones already changed.
      for (const s of rows) {
        const res = await api.patch(`${BACKEND}/api/services/${s.id}`, { data: { pricingMode: "FIXED", basePrice: APPROVED[s.code], currency: "SAR", priceUnit: "PER_TRAVELER", active: true } });
        expect(res.ok(), await res.text()).toBeTruthy();
      }
      const published = (await (await api.get(`${BACKEND}/api/services/public/packages`)).json()).data as Array<{ id: string; priceSdg: number | null }>;
      const cases: Array<{ code: string; pilgrims: number; date: boolean }> = [
        { code: "SVC-UMRAH-VISA", pilgrims: 1, date: false },
        { code: "SVC-UMRAH-AIR", pilgrims: 2, date: true },
        { code: "SVC-UMRAH-SEA", pilgrims: 3, date: true },
      ];
      const sent: Array<{ id: string; phone: string; code: string; pilgrims: number; date: string | null }> = [];
      for (const c of cases) {
        const pkg = rows.find((s) => s.code === c.code)!;
        await skipOnboarding(page);
        await page.locator("#homeUmrahBtn").click();
        // Every card shows its exact price, never «يبدأ من» or a quote.
        for (const s of rows) {
          const card = page.locator(`.package-card[data-id="${s.id}"]`);
          await expect(card.locator(".package-price")).toContainText(`${APPROVED[s.code].toLocaleString("en-US")} SAR`);
          const sdg = published.find((p) => p.id === s.id)?.priceSdg;
          if (sdg) await expect(card.locator(".package-price small")).toContainText(Math.round(sdg).toLocaleString("en-US"));
        }
        await expect(page.locator("#packagesList")).not.toContainText(/يبدأ من|عرض سعر|عند الطلب/);
        await page.locator(`.package-card[data-id="${pkg.id}"]`).click();
        const phone = localPhone();
        await fillData(page, { name: `معتمر ${c.code}`, phone, travelers: Array.from({ length: c.pilgrims }, (_, i) => `معتمر ${i + 1} ${c.code}`) });
        if (!c.date) await expect(page.locator('[name="preferredTravelDate"]')).not.toHaveAttribute("required", "");
        const date = c.date ? new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10) : null;
        if (date) await page.fill('[name="preferredTravelDate"]', date);
        await uploadAllSlots(page);
        await toUmrahReview(page);
        await expect(page.locator("#fixedTotalAmount")).toContainText(`${(APPROVED[c.code] * c.pilgrims).toLocaleString("en-US")} SAR`);
        await page.locator("#confirmTotal").check();
        // A double tap on send creates one request.
        await page.locator("#nextStepBtn").dblclick();
        const reference = page.locator("#requestReference");
        const payment = page.getByTestId("direct-payment-step");
        await reference.or(payment).first().waitFor({ timeout: 30_000 });
        if (await payment.isVisible()) await page.locator("#paymentLaterBtn").click();
        const id = (await reference.innerText()).trim();
        sent.push({ id, phone, code: c.code, pilgrims: c.pilgrims, date });
      }

      for (const s of sent) {
        const list = (await (await api.get(`${BACKEND}/api/contact-requests?limit=100&serviceKind=UMRAH&search=${normalized(s.phone)}`)).json()).data as Array<{ id: string; umrahQueue?: { nextAction: string; preferredTravelDate: string | null } }>;
        expect(list, "one request per send").toHaveLength(1);
        expect(list[0].umrahQueue?.nextAction).toBeTruthy();
        expect(list[0].umrahQueue?.preferredTravelDate ?? null).toBe(s.date);
        const request = await staffRequest(api, s.id);
        expect(request.pricingMode).toBe("FIXED");
        expect(Number(request.invoice.amount)).toBe(APPROVED[s.code] * s.pilgrims);
        expect(request.invoice.currency).toBe("SAR");
        expect(request.travelers).toHaveLength(s.pilgrims);
        expect(request.intakeData.umrahContacts.guarantorPhone).toBe("+966501234567");
        expect(request.documents.length).toBeGreaterThanOrEqual(s.pilgrims);
      }

      // Staff: the Umrah filter in /admin/cases shows the next step and the date; the request opens with guarantor and date.
      const staffPage = await browser.newPage();
      await loginAsSeededAdmin(staffPage);
      await staffPage.goto("http://localhost:3000/admin/cases");
      await staffPage.getByTestId("case-service-filter").selectOption("UMRAH");
      const air = sent[1];
      const row = staffPage.getByRole("button").filter({ hasText: `معتمر ${air.code}` }).first();
      await expect(row.getByTestId("case-next-action")).toBeVisible({ timeout: 15_000 });
      await expect(row.getByTestId("case-preferred-travel-date")).toContainText(air.date!);
      await row.click();
      await expect(staffPage.getByTestId("case-guarantor-phone")).toContainText("+966501234567");
      await expect(staffPage.getByTestId("case-umrah-travel-date")).toContainText(air.date!);
      await staffPage.close();
    } finally {
      // Every package is restored even if one restore fails; then any
      // failure is reported, so later specs never run on changed prices.
      const failed: string[] = [];
      for (const original of originals) {
        try {
          const res = await api.patch(`${BACKEND}/api/services/${original.id}`, { data: original.data });
          if (!res.ok()) failed.push(`${original.id}: ${res.status()} ${await res.text()}`);
        } catch (error) {
          failed.push(`${original.id}: ${String(error)}`);
        }
      }
      expect(failed, "catalog restored").toEqual([]);
    }
  });
});
