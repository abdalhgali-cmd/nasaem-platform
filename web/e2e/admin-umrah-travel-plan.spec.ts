import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { loginAsSeededAdmin, readTrackingLoginCode } from "./helpers";

// Umrah PR-5/PR-8: staff record the trip of a flight package (carrier, trip
// number, hotels, meeting point …) in the case panel; the customer sees it in
// «رحلتي إلى الحرمين». Synthetic package, request and trip; nothing is booked.
const BACKEND = "http://localhost:5000";
const WEB = "http://localhost:3000";
const PNG = fs.readFileSync(path.join(__dirname, "fixtures", "sample-document.png"));
const headers = { Origin: WEB };

async function signInToTrack(page: Page, phone: string) {
  await page.context().clearCookies();
  await page.goto("/track");
  await page.locator("#phone").fill(phone);
  const requested = page.waitForResponse((r) => r.url().includes("/api/tracking/request-code") && r.request().method() === "POST");
  await page.getByRole("button", { name: "إرسال رمز التحقق" }).click();
  expect((await requested).ok(), "the login code was issued").toBeTruthy();
  await page.locator("#code").fill(readTrackingLoginCode(phone.replace(/\D/g, "")));
  await page.getByRole("button", { name: "تأكيد" }).click();
}

test.describe.serial("Umrah travel plan", () => {
  test.use({ viewport: { width: 1440, height: 1000 } });
  const stamp = `${Date.now()}`.slice(-8);
  const phone = `+2499${stamp}`;
  let admin: Page;
  let packageId = "";
  let requestId = "";

  test.beforeAll(async ({ browser }) => {
    admin = await (await browser.newContext()).newPage();
    await loginAsSeededAdmin(admin);
    const pkg = await admin.request.post(`${BACKEND}/api/services`, { headers, data: {
      code: `E2E-TRIP-${stamp}`, name: `باقة رحلة اختبار ${stamp}`, category: "UMRAH_PACKAGE", basePrice: 900, currency: "SAR",
      active: true, pricingMode: "FIXED", priceUnit: "PER_TRAVELER", features: ["KIND: AIR"], durationDays: 10, seatsTotal: 40,
    } });
    expect(pkg.ok(), await pkg.text()).toBeTruthy();
    packageId = (await pkg.json()).data.id;
    const requirements = (await (await admin.request.get(`${BACKEND}/api/services/${packageId}/requirements/public`)).json()).data as Array<{ id: string; name: string }>;
    const residence = requirements.find((r) => r.name.includes("إقامة الضامن"))!;
    const passport = requirements.find((r) => /جواز|passport/i.test(r.name))!;
    const form = new FormData();
    for (const [key, value] of Object.entries({
      name: `عميل رحلة ${stamp}`, phone, message: "اختبار تفاصيل الرحلة", serviceId: packageId, acceptedTotal: "900", acceptedCurrency: "SAR",
      guarantorPhone: "+966 50 111 3333", preferredTravelDate: new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10),
      travelers: JSON.stringify([{ fullName: `معتمر رحلة ${stamp}`, isPrimary: true }]),
      documentLabels: JSON.stringify(["إقامة الضامن", "جواز المعتمر"]), documentRequirementIds: JSON.stringify([residence.id, passport.id]), documentTravelerIndexes: JSON.stringify(["", "0"]),
    })) form.append(key, value);
    form.append("documents", new Blob([PNG], { type: "image/png" }), "residence.png");
    form.append("documents", new Blob([PNG], { type: "image/png" }), "passport.png");
    const created = await admin.request.post(`${BACKEND}/api/contact-requests`, { headers, multipart: form });
    expect(created.status(), await created.text()).toBe(201);
    requestId = (await created.json()).data.id;
  });

  test.afterAll(async () => {
    if (packageId) await admin.request.patch(`${BACKEND}/api/services/${packageId}`, { headers, data: { active: false } }).catch(() => undefined);
    await admin?.context().close();
  });

  test("staff fill the trip; the customer sees it in «رحلتي إلى الحرمين»", async ({ page }) => {
    await admin.goto(`/admin/cases?requestId=${requestId}&tab=umrah`);
    const section = admin.getByTestId("umrah-travel-plan");
    await expect(section.getByTestId("travel-plan-form")).toBeVisible({ timeout: 20_000 });
    await section.getByTestId("travel-plan-carrier").fill("طيران اختبار");
    await section.getByTestId("travel-plan-tripNumber").fill(`TS${stamp.slice(-4)}`);
    await section.getByTestId("travel-plan-makkahHotel").fill("فندق مكة التجريبي");
    await section.getByTestId("travel-plan-meetingPoint").fill("مكتب الوكالة — بورتسودان");
    await section.getByTestId("travel-plan-departureAt").fill("2027-03-01T08:30");
    await section.getByTestId("travel-plan-returnAt").fill("2027-02-01T08:30");
    await section.getByTestId("travel-plan-save").click();
    await expect(section.getByRole("status")).toContainText("موعد العودة قبل موعد المغادرة");
    await section.getByTestId("travel-plan-returnAt").fill("2027-03-11T08:30");
    await section.getByTestId("travel-plan-save").click();
    await expect(section.getByRole("status")).toContainText("حُفظت تفاصيل الرحلة");

    await signInToTrack(page, phone);
    const journey = page.getByTestId("umrah-journey");
    await expect(journey).toBeVisible({ timeout: 15_000 });
    const trip = journey.getByTestId("umrah-travel-plan");
    await expect(trip.getByTestId("umrah-trip-tripNumber")).toHaveText(`TS${stamp.slice(-4)}`);
    await expect(trip.getByTestId("umrah-trip-makkahHotel")).toHaveText("فندق مكة التجريبي");
    await expect(trip.getByTestId("umrah-trip-meetingPoint")).toContainText("مكتب الوكالة");
  });
});
