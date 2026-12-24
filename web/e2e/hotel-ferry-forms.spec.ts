import { expect, test, type Locator, type Page } from "@playwright/test";

import { assertNoHorizontalOverflow, loginAsSeededAdmin } from "./helpers";

// Track A3 (AUDIT-00 G-06): the website hotel and ferry forms collect what
// each booking needs per traveler, so the request can become ready.
// Real backend, synthetic data only.
const BACKEND_URL = "http://localhost:5000";
const phone = () => `0912${String(Date.now()).slice(-6)}`;

// A field filled before React hydrates the form is reset by hydration.
async function openForm(page: Page, path: string, submitLabel: string) {
  await page.goto(path);
  const submit = page.getByRole("button", { name: submitLabel });
  await expect(submit).toBeEnabled({ timeout: 15_000 });
  await page.waitForFunction((label) => {
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(label));
    return Boolean(button) && Object.keys(button as object).some((key) => key.startsWith("__reactProps"));
  }, submitLabel);
}

async function staffRequest(page: Page, id: string) {
  await loginAsSeededAdmin(page);
  const res = await page.request.get(`${BACKEND_URL}/api/contact-requests/${id}`);
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()).data;
}

test.describe("hotel and ferry requests collect each traveler's data (AUDIT-00 G-06)", () => {
  test("hotel: one lead-guest name per room, no passport; stored as the request's travelers", async ({ page }) => {
    await openForm(page, "/hotels", "إرسال طلب الفندق");
    await page.getByLabel("عدد الغرف").fill("2");
    await page.getByLabel("عدد النزلاء").fill("3");
    await page.getByLabel("تاريخ الدخول").fill("2027-04-01");
    await page.getByLabel("تاريخ الخروج").fill("2027-04-05");
    await page.getByLabel("الاسم الكامل").fill("عميل تجريبي");
    await page.getByLabel("رقم الهاتف / واتساب").fill(phone());
    await expect(page.getByTestId("hotel-lead-guests").getByRole("textbox")).toHaveCount(2);
    await expect(page.getByTestId("hotel-lead-guests")).not.toContainText("رقم الجواز:");

    await page.getByLabel("اسم الضيف الرئيسي للغرفة 1").fill("ضيف أول");
    await page.getByRole("button", { name: "إرسال طلب الفندق" }).click();
    await expect(page.getByText("اكتب اسم الضيف الرئيسي لكل غرفة.")).toBeVisible();

    await page.getByLabel("اسم الضيف الرئيسي للغرفة 2").fill("ضيف ثانٍ");
    await page.getByRole("button", { name: "إرسال طلب الفندق" }).click();
    await expect(page.getByText(/رقم الطلب:/)).toBeVisible({ timeout: 15_000 });
    const id = (await page.getByText(/رقم الطلب:/).textContent())!.split("رقم الطلب:")[1].trim();

    const request = await staffRequest(page, id);
    expect(request.travelerCount).toBe(2);
    expect(request.travelers.map((t: { fullName: string }) => t.fullName).sort()).toEqual(["ضيف أول", "ضيف ثانٍ"].sort());
    expect(request.intakeData).toMatchObject({ guests: 3, rooms: 2, leadGuestPerRoom: true });
    expect(Array.isArray(request.progress.completionBlockers)).toBe(true);
    expect(request.progress.completionBlockers.map((r: { code: string }) => r.code)).not.toContain("TRAVELERS_MISSING");
  });

  test("ferry: name, nationality and passport per passenger (birth date optional)", async ({ page }) => {
    await openForm(page, "/ferries", "إرسال طلب حجز العبارة");
    await page.getByLabel("الاسم الكامل").first().fill("عميل تجريبي");
    await page.getByLabel("رقم الهاتف / واتساب").fill(phone());
    await page.getByLabel("تاريخ السفر").fill("2027-05-01");
    await page.getByLabel("عدد المسافرين").fill("2");
    await expect(page.getByTestId("ferry-passengers").getByText(/الراكب \d/)).toHaveCount(2);

    for (const n of [1, 2]) {
      await page.getByLabel(`اسم الراكب ${n}`, { exact: true }).fill(`راكب ${n}`);
      await page.getByLabel(`جنسية الراكب ${n}`, { exact: true }).fill("سوداني");
    }
    await page.getByLabel("رقم جواز الراكب 1").fill("SYN1000001");
    await page.getByRole("button", { name: "إرسال طلب حجز العبارة" }).click();
    await expect(page.getByText("أكمل اسم كل راكب وجنسيته ورقم جوازه كما في جواز السفر.")).toBeVisible();

    await page.getByLabel("رقم جواز الراكب 2").fill("SYN1000002");
    // Lowering then raising the count keeps what was typed.
    await page.getByLabel("عدد المسافرين").fill("1");
    await page.getByLabel("اسم الراكب 1").fill("راكب 1");
    await page.getByLabel("عدد المسافرين").fill("2");
    await expect(page.getByLabel("رقم جواز الراكب 2")).toHaveValue("SYN1000002");
    await page.getByRole("button", { name: "إرسال طلب حجز العبارة" }).click();
    await expect(page.getByText(/رقم الطلب:/)).toBeVisible({ timeout: 15_000 });
    const id = (await page.getByText(/رقم الطلب:/).textContent())!.split("رقم الطلب:")[1].trim();

    const request = await staffRequest(page, id);
    expect(request.travelerCount).toBe(2);
    expect(request.travelers.map((t: { passportNo: string }) => t.passportNo).sort()).toEqual(["SYN1000001", "SYN1000002"]);
    expect(request.travelers.every((t: { nationality: string }) => t.nationality === "سوداني")).toBe(true);
    expect(Array.isArray(request.progress.completionBlockers)).toBe(true);
    expect(request.progress.completionBlockers.map((r: { code: string }) => r.code)).not.toContain("TRAVELERS_MISSING");
  });
});

// A field is usable on the phone when it sits inside the 360px width, a tap
// lands on it (nothing covers it) and what is typed stays in it.
async function expectTappable(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  await expect(locator).toBeInViewport();
  const box = await locator.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 360).toBeTruthy();
  const hit = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return Boolean(top && (top === el || el.contains(top) || (el as HTMLInputElement).labels?.[0]?.contains(top)));
  });
  expect(hit, "nothing covers it").toBe(true);
}

async function fillOnPhone(locator: Locator, value: string) {
  await expectTappable(locator);
  await locator.tap();
  await locator.fill(value);
  await expect(locator).toHaveValue(value);
}

// Owner acceptance: the forms work on a 360px-wide phone with small and large
// traveler counts — every field reachable, nothing wider than the screen.
test.describe("hotel and ferry forms on a 360px phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

  for (const rooms of [1, 3, 10]) {
    test(`hotel with ${rooms} room(s): one lead-guest field per room, no horizontal scroll`, async ({ page }) => {
      await openForm(page, "/hotels", "إرسال طلب الفندق");
      await page.getByLabel("عدد الغرف").fill(String(rooms));
      await expect(page.getByTestId("hotel-lead-guests").getByRole("textbox")).toHaveCount(rooms);
      await fillOnPhone(page.getByLabel("الاسم الكامل").first(), "عميل تجريبي");
      await fillOnPhone(page.getByLabel("رقم الهاتف / واتساب"), "0912000000");
      for (let n = 1; n <= rooms; n += 1) await fillOnPhone(page.getByLabel(`اسم الضيف الرئيسي للغرفة ${n}`, { exact: true }), `ضيف ${n}`);
      await expectTappable(page.getByRole("button", { name: "إرسال طلب الفندق" }));
      expect(await assertNoHorizontalOverflow(page)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: test.info().outputPath(`hotel-360-${rooms}.png`), fullPage: true });
    });
  }

  for (const passengers of [1, 5, 20]) {
    test(`ferry with ${passengers} passenger(s): all fields reachable, no horizontal scroll`, async ({ page }) => {
      await openForm(page, "/ferries", "إرسال طلب حجز العبارة");
      await page.getByLabel("عدد المسافرين").fill(String(passengers));
      await expect(page.getByTestId("ferry-passengers").getByText(/الراكب \d+/)).toHaveCount(passengers);
      await fillOnPhone(page.getByLabel("الاسم الكامل").first(), "عميل تجريبي");
      await fillOnPhone(page.getByLabel("رقم الهاتف / واتساب"), "0912000000");
      for (let n = 1; n <= passengers; n += 1) {
        await fillOnPhone(page.getByLabel(`اسم الراكب ${n}`, { exact: true }), `راكب ${n}`);
        await fillOnPhone(page.getByLabel(`جنسية الراكب ${n}`, { exact: true }), "سوداني");
        await fillOnPhone(page.getByLabel(`رقم جواز الراكب ${n}`, { exact: true }), `SYN${String(n).padStart(6, "0")}`);
        await fillOnPhone(page.getByLabel(`تاريخ ميلاد الراكب ${n}`, { exact: true }), "1990-01-01");
      }
      await expectTappable(page.getByRole("button", { name: "إرسال طلب حجز العبارة" }));
      expect(await assertNoHorizontalOverflow(page)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: test.info().outputPath(`ferry-360-${passengers}.png`), fullPage: true });
    });
  }

  test("ferry count above 20 is capped with a hint", async ({ page }) => {
    await openForm(page, "/ferries", "إرسال طلب حجز العبارة");
    await page.getByLabel("عدد المسافرين").fill("35");
    await expect(page.getByLabel("عدد المسافرين")).toHaveValue("20");
    await expect(page.getByText("لأكثر من 20 راكبًا تواصل معنا مباشرة.")).toBeVisible();
  });
});

// Every public page fits a small phone (the emulated phone really zooms out,
// unlike a narrow desktop window, so a page that is too wide is caught).
for (const width of [320, 360]) {
  test.describe(`public pages on a ${width}px phone`, () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true, hasTouch: true });
    for (const path of ["/", "/umrah", "/visas", "/visas/egypt-security-approval", "/visas/saudi-family-visit", "/ferries", "/flights", "/hotels", "/packages", "/services", "/track", "/contact", "/about", "/account/login", "/account/register", "/account/forgot-password"]) {
      test(`${path} is no wider than the screen`, async ({ page }) => {
        await page.goto(path);
        await expect(page.locator("main")).toBeVisible();
        await page.waitForLoadState("load");
        await expect.poll(() => assertNoHorizontalOverflow(page)).toBeLessThanOrEqual(0);
      });
    }
  });
}
