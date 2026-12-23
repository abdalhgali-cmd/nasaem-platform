import { test, expect } from "@playwright/test";
import { loginAsSeededAdmin, readTrackingLoginCode } from "./helpers";

// The service desk (owner brief 2026-12-22, sections 17, 19, 21 and 22): the
// free «تسريع الطلب», the conversation in the website and the app (text and a
// recorded voice message), the employee's reply, transfer and rating, and the
// board of open requests. Synthetic data; no message leaves the test.
const BACKEND = "http://localhost:5000";
const headers = { Origin: "http://localhost:3000" };
const shots = process.env.SHOT_DIR || "test-results";
const serial = String(Date.now()).slice(-6);
const NAME = `TEST عميل التشغيل ${serial}`;

// The browser's test microphone, on top of the project's own launch options.
test.use({ launchOptions: async ({ launchOptions }, provide) => { await provide({ ...launchOptions, args: [...(launchOptions.args || []), "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] }); } });

test.describe.serial("service operations", () => {
  const phone = `2499${String(Date.now()).slice(-8)}`;
  let requestId = "";
  let visaId = "";

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await loginAsSeededAdmin(page);
    const visa = await page.request.post(`${BACKEND}/api/visa-types`, { headers, data: { code: `TEST-OPS-${serial}`, name: "TEST تأشيرة التشغيل", country: "TEST", basePrice: 0, currency: "USD", active: true } });
    expect(visa.ok(), await visa.text()).toBeTruthy();
    visaId = (await visa.json()).data.id;
    const sent = await page.request.post(`${BACKEND}/api/contact-requests`, { headers, data: { name: NAME, phone: `+${phone}`, message: "TEST طلب تأشيرة للتشغيل", visaTypeId: visaId, travelerCount: 1, travelers: [{ fullName: "TEST PASSENGER" }] } });
    expect(sent.ok(), await sent.text()).toBeTruthy();
    requestId = (await sent.json()).data.id;
    await page.close();
  });
  test.afterAll(async ({ browser }) => {
    const page = await browser.newPage();
    await loginAsSeededAdmin(page);
    await page.request.patch(`${BACKEND}/api/visa-types/${visaId}`, { headers, data: { active: false } });
    await page.close();
  });

  test("website: expedite once, ask the assistant, a person replies, a voice message, the rating", async ({ page, browser }) => {
    test.setTimeout(150_000);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar", permissions: ["microphone"] });
    // Compiled first: the dev server reloads other open pages when it builds one.
    await loginAsSeededAdmin(page);
    await page.goto("/admin/support");
    await expect(page.getByTestId("support-inbox")).toBeVisible({ timeout: 30_000 });
    const customer = await context.newPage();
    expect((await context.request.post(`${BACKEND}/api/tracking/request-code`, { headers, data: { phone: `+${phone}` } })).ok()).toBeTruthy();
    expect((await context.request.post(`${BACKEND}/api/tracking/verify-code`, { headers, data: { phone: `+${phone}`, code: readTrackingLoginCode(phone) } })).ok()).toBeTruthy();
    await customer.goto("http://localhost:3000/track");
    const expedite = customer.getByTestId(`expedite-${requestId}`);
    await expedite.getByRole("button", { name: "تسريع الطلب (مجانًا)" }).click({ timeout: 20_000 });
    await expect(expedite.getByRole("status")).toContainText("وصل طلب التسريع", { timeout: 15_000 });
    await expect(expedite.getByRole("button")).toHaveCount(0);

    const box = customer.getByTestId(`support-${requestId}`);
    await box.getByRole("button", { name: "محادثة بخصوص هذا الطلب" }).click();
    const thread = box.getByTestId("support-thread");
    const say = async (text: string) => { await thread.getByLabel("رسالتك").fill(text); await thread.getByRole("button", { name: "إرسال", exact: true }).click(); };
    await say("وين وصل طلبي؟");
    await expect(thread.locator('[data-author="BOT"]').last()).toContainText("حالة طلبك الآن", { timeout: 15_000 });
    await say("داير موظف");
    await expect(thread.getByTestId("support-with")).toContainText("مع فريق", { timeout: 15_000 });

    const inbox = page.getByTestId("support-inbox");
    await inbox.getByLabel("بحث في المحادثات").fill(NAME);
    await inbox.locator('[data-testid^="conversation-"]').first().click({ timeout: 15_000 });
    const conversation = page.getByTestId("support-conversation");
    await expect(conversation).toContainText("وين وصل طلبي؟", { timeout: 15_000 });
    await conversation.getByLabel("ملاحظة داخلية").check();
    await conversation.getByLabel("الرد", { exact: true }).fill("ملاحظة سرية للفريق");
    await conversation.getByRole("button", { name: "حفظ" }).click();
    await expect(conversation).toContainText("ملاحظة سرية للفريق", { timeout: 15_000 });
    await conversation.getByLabel("الرد", { exact: true }).fill("أهلًا بك، نراجع طلبك الآن.");
    await conversation.getByRole("button", { name: "إرسال", exact: true }).click();
    await expect(conversation.locator('[data-author="STAFF"]').last()).toContainText("نراجع طلبك الآن", { timeout: 15_000 });

    await expect(thread).toContainText("أهلًا بك، نراجع طلبك الآن.", { timeout: 20_000 });
    await expect(thread).not.toContainText("ملاحظة سرية");
    // A voice message, recorded from the browser's test microphone.
    await thread.getByRole("button", { name: "تسجيل رسالة صوتية" }).click();
    await customer.waitForTimeout(1200);
    await thread.getByRole("button", { name: "إيقاف التسجيل وإرساله" }).click();
    await expect(thread.getByRole("button", { name: "رسالة صوتية: استماع" })).toBeVisible({ timeout: 15_000 });
    await thread.getByRole("button", { name: "رسالة صوتية: استماع" }).click();
    await expect(thread.locator("audio")).toBeVisible({ timeout: 15_000 });
    await thread.screenshot({ path: `${shots}/ops-chat-web.png` });
    await expect(conversation).toContainText("رسالة صوتية: استماع", { timeout: 20_000 });
    await page.screenshot({ path: `${shots}/ops-inbox.png`, fullPage: true });
    await conversation.getByRole("button", { name: "إغلاق" }).click();
    await expect(conversation).toContainText("مغلقة", { timeout: 15_000 });

    const rating = thread.getByTestId("support-rating");
    await rating.getByRole("button", { name: "2 من 5" }).click({ timeout: 20_000 });
    await rating.getByRole("button", { name: "إرسال التقييم" }).click();
    await expect(thread).toContainText("تقييمك: 2 من 5", { timeout: 15_000 });
    expect(await customer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
    const alerts = await (await page.request.get(`${BACKEND}/api/notifications?limit=20`)).json();
    expect(alerts.data.some((n: { type: string; message: string }) => n.type === "SUPPORT_RATING" && n.message.includes(NAME))).toBeTruthy();
    await context.close();
  });

  test("staff: the board shows the expedited request, and what was done about it is recorded", async ({ page }) => {
    await loginAsSeededAdmin(page);
    await page.goto("/admin/workboard");
    const board = page.getByTestId("workboard");
    await board.getByTestId("bucket-expedited").click({ timeout: 20_000 });
    await expect(board.getByTestId(`row-${requestId}`)).toContainText("طلب تسريع", { timeout: 15_000 });
    await page.screenshot({ path: `${shots}/ops-board.png`, fullPage: true });
    await board.getByTestId(`row-${requestId}`).click();
    const notice = page.getByTestId("expedite-notice");
    await notice.getByLabel("ما تم بشأن طلب التسريع").fill("تمت مراجعة الطلب", { timeout: 20_000 });
    await notice.getByRole("button", { name: "تمت المتابعة" }).click();
    await expect(notice).toHaveCount(0, { timeout: 15_000 });
    await page.goto("/admin/workboard");
    await board.getByLabel("بحث").fill(requestId);
    await board.getByRole("button", { name: "بحث" }).click();
    await expect(board.getByTestId("workboard-rows").getByRole("link")).toHaveCount(1, { timeout: 15_000 });
    await expect(board.getByTestId("bucket-expedited")).toContainText("0");
  });

  test("app: the phone's request offers the conversation, and the assistant answers in it", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar" });
    const app = await context.newPage();
    await app.goto("http://localhost:8081/index.html");
    const guest = app.locator("#continueAsGuest");
    await guest.or(app.locator(".hc-top")).first().waitFor({ timeout: 15_000 });
    if (await guest.isVisible()) await guest.click();
    await app.evaluate(async () => { const { go } = await import("/js/router.js" as string); go("support", {}, { title: "محادثاتي مع الوكالة", tab: "account" }); });
    await expect(app.locator("#supportPhoneBtn")).toBeVisible({ timeout: 15_000 });
    await context.request.post(`${BACKEND}/api/tracking/request-code`, { headers, data: { phone: `+${phone}` } });
    await app.evaluate(async ({ phone, code, requestId }) => {
      const tracking = await import("/js/tracking.js" as string);
      await tracking.verifyTrackingCode(phone, code);
      const { go } = await import("/js/router.js" as string);
      go("trackedRequestDetail", { requestId }, { title: "تفاصيل الطلب", tab: "requests" });
    }, { phone: `+${phone}`, code: readTrackingLoginCode(phone), requestId });
    await expect(app.locator("#expediteBlock")).toContainText("تابع الفريق طلب التسريع", { timeout: 15_000 });
    await app.locator("#requestSupportBtn").click();
    const chat = app.locator("#supportThread");
    // The same conversation as on the website, and a new message opens it again.
    await expect(chat).toContainText("نراجع طلبك الآن", { timeout: 15_000 });
    await chat.locator("#chatText").fill("السلام عليكم");
    await chat.locator("#chatSendBtn").click();
    await expect(chat.locator('[data-author="BOT"]').last()).toContainText("وعليكم السلام", { timeout: 15_000 });
    await expect(chat.locator("#chatWith")).toContainText("نسيم");
    await chat.locator("#chatFile").setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
    await expect(chat).toContainText("وصلنا الملف", { timeout: 15_000 });
    await app.screenshot({ path: `${shots}/ops-chat-app.png` });
    expect(await app.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
    await context.close();
  });
});
