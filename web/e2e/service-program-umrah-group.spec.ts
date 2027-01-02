import { execFileSync } from "node:child_process";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { loginAsSeededAdmin, readTrackingLoginCode } from "./helpers";

// An Umrah group from draft to postponement (owner brief 2026-12-22, 10.7 and
// 10.8), as the manager and as the customer. Synthetic data only.
const BACKEND = "http://localhost:5000";
const headers = { Origin: "http://localhost:3000" };

// A paid air-package request, written directly: this spec is about the group.
function paidAirRequest(name: string, phone: string): string {
  const script = `
    import("./src/config/database.js").then(async ({ default: prisma }) => {
      const tag = Date.now();
      const service = await prisma.service.create({ data: { code: "TEST-GRP-" + tag, name: "TEST عمرة بالطيران", category: "UMRAH_PACKAGE", pricingMode: "FIXED", basePrice: 100, currency: "SAR", features: ["KIND: AIR"] } });
      const row = await prisma.contactRequest.create({ data: { name: ${JSON.stringify(name)}, phone: "+" + ${JSON.stringify(phone)}, phoneNormalized: ${JSON.stringify(phone)}, message: "TEST", serviceId: service.id, service: service.name, requestKind: "SERVICE_APPLICATION",
        intakeData: { umrahPackage: { kind: "AIR" } }, invoice: { create: { amount: 200, currency: "SAR", status: "APPROVED" } }, paymentStatus: "CONFIRMED", travelers: { create: [{ fullName: ${JSON.stringify(name)} }] } } });
      process.stdout.write(row.id);
      await prisma.$disconnect();
    });`;
  return execFileSync("node", ["-e", script], { cwd: path.resolve(__dirname, "../../backend"), encoding: "utf8" }).trim();
}

test("publish a program, add a request, postpone the group: the customer sees the new and the old date", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const phone = `2499${String(Date.now()).slice(-8)}`;
  const name = `TEST معتمر ${phone}`;
  const requestId = paidAirRequest(name, phone);
  await loginAsSeededAdmin(page);
  const groupName = `TEST فوج ${phone}`;
  const created = await page.request.post(`${BACKEND}/api/umrah-groups`, { headers, data: { name: groupName } });
  const groupId = (await created.json()).data.id;

  await page.goto(`/admin/umrah/groups?group=${groupId}`);
  const program = page.getByTestId("group-program");
  await program.getByLabel("المغادرة").fill("2027-03-10T09:00");
  await program.getByLabel("العودة").first().fill("2027-03-24T09:00");
  await program.getByRole("button", { name: "إضافة موعد" }).click();
  await program.getByTestId("program-event").getByLabel("المكان").fill("TEST صالة المطار");
  await program.getByRole("button", { name: "حفظ البرنامج" }).click();
  await expect(program.getByRole("status")).toContainText("لا يراه العملاء قبل النشر");
  // Publishing is previewed first: who is affected and what they will see.
  await program.getByRole("button", { name: /نشر للعملاء/ }).click();
  const preview = program.getByTestId("group-publish-preview");
  await expect(preview).toContainText("TEST صالة المطار");
  await expect(program.getByRole("status")).not.toContainText("نُشر البرنامج");
  await preview.getByRole("button", { name: "تأكيد النشر" }).click();
  await expect(program.getByRole("status")).toContainText("نُشر البرنامج");

  await page.goto(`/admin/cases?requestId=${requestId}&tab=umrah`);
  await page.getByLabel("فوج الطلب").selectOption(groupId);
  await expect(page.getByText("أُضيف الطلب إلى الفوج.")).toBeVisible();

  await page.goto(`/admin/umrah/groups?group=${groupId}`);
  await program.getByRole("button", { name: "تحديث مواعيد الفوج" }).click();
  const form = page.getByTestId("group-schedule-form");
  await form.getByLabel("المغادرة الجديدة").fill("2027-03-17T09:00");
  // The return and the program move with the departure.
  await expect(form.getByLabel("العودة الجديدة")).toHaveValue("2027-03-31T09:00");
  await expect(form.getByLabel("بداية التجمع")).toHaveValue("2027-03-17T09:00");
  await form.getByLabel("المتسبب").selectOption("SUPPLIER");
  await form.getByLabel(/السبب/).fill("TEST تأخر الناقل");
  await form.getByRole("button", { name: /حفظ وإبلاغ 1 طلب/ }).click();
  await expect(program.getByRole("status")).toContainText("سُجّل الإشعار لـ 1 طلب");
  await expect(page.getByTestId("group-history")).toContainText("TEST تأخر الناقل");

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    expect((await context.request.post(`${BACKEND}/api/tracking/request-code`, { headers, data: { phone: `+${phone}` } })).ok()).toBeTruthy();
    expect((await context.request.post(`${BACKEND}/api/tracking/verify-code`, { headers, data: { phone: `+${phone}`, code: readTrackingLoginCode(phone) } })).ok()).toBeTruthy();
    const customer = await context.newPage();
    await customer.goto("http://localhost:3000/track");
    const seen = customer.getByTestId("umrah-group");
    await expect(seen).toBeVisible({ timeout: 20_000 });
    await expect(seen.getByTestId("umrah-group-departure")).toContainText("17 مارس");
    await expect(seen.getByTestId("umrah-group-change")).toContainText("10 مارس");
    await expect(seen).toContainText("TEST صالة المطار");
    expect(await customer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
    await seen.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/umrah-group.png` : "test-results/umrah-group.png" });
  } finally {
    await context.close();
  }
});
