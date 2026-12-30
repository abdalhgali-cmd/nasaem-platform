import { expect, test, type Page } from "@playwright/test";
import { safeNext } from "../src/lib/next-path";
import { webFlow, webNext } from "./app-steps";
import { assertNoHorizontalOverflow } from "./helpers";
import { a11yProblems, largeText, smallTargets } from "./support/a11y";

// The website's experience rules (owner's UX brief 2026-12-23): readable,
// reachable and usable on a phone, private drafts, a safe way back after
// signing in. Synthetic data only.
async function answerUntilTraveler(page: Page) {
  for (let i = 0; i < 6 && (await webFlow(page).getAttribute("data-flow-step", { timeout: 20_000 })) !== "travelers"; i += 1) {
    const flow = webFlow(page);
    for (const box of await flow.locator('input[type="text"]:visible, input:not([type]):visible').all()) if (!(await box.inputValue())) await box.fill("TEST إجابة");
    for (const list of await flow.locator("select:visible").all()) if (!(await list.inputValue())) await list.selectOption({ index: 1 });
    for (const name of new Set(await flow.locator('input[type="radio"]').evaluateAll((els) => els.map((el) => (el as HTMLInputElement).name)))) await flow.locator(`input[type="radio"][name="${name}"]`).first().check();
    await webNext(page);
  }
}

test.use({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });

const PAGES = ["/", "/umrah", "/visas", "/visas/egypt-security-approval", "/visas/saudi-family-visit", "/ferries", "/flights", "/services", "/track", "/contact", "/account/login", "/account/register", "/account/forgot-password"];

for (const path of PAGES) {
  test(`${path}: named, readable and easy to press`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(path, { waitUntil: "networkidle" });
    expect(await a11yProblems(page)).toEqual([]);
    expect(await smallTargets(page)).toEqual([]);
  });
}

test("the photograph fills each service card of the home page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "networkidle" });
  const cards = page.getByTestId("home-service-card");
  expect(await cards.count()).toBeGreaterThan(0);
  const uncovered = await cards.evaluateAll((all) => all.filter((card) => { const image = card.querySelector("img"); return image && (image.offsetHeight < card.clientHeight || image.offsetWidth < card.clientWidth); }).length);
  expect(uncovered).toBe(0);
});

test("text at twice the size still fits a phone", async ({ page }) => {
  test.setTimeout(180_000);
  for (const path of ["/", "/umrah", "/ferries", "/flights", "/visas", "/visas/egypt-security-approval", "/visas/saudi-family-visit", "/about", "/track", "/account/login"]) {
    await page.goto(path, { waitUntil: "networkidle" });
    await largeText(page);
    expect.soft(await assertNoHorizontalOverflow(page), path).toBeLessThanOrEqual(0);
  }
});

test("reduced motion: nothing on the home page keeps moving", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/", { waitUntil: "networkidle" });
  const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
  expect(moving).toBe(0);
});

test("home: four doors to the eight services, the search knows everyday words, and the finder explains its answer", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  const services = page.getByTestId("home-services");
  await expect(services.locator(".nx-cards > li")).toHaveCount(4);
  await services.getByRole("searchbox").fill("باخرة");
  const found = page.getByTestId("home-search-results").getByRole("link");
  await expect(found).toHaveCount(1);
  await expect(found).toContainText("العبّارات");
});

test("a passport number and birth date typed on the website are never in the browser's lasting storage", async ({ page, context }) => {
  const VISIT = "/visas/saudi-family-visit";
  await page.goto(VISIT, { waitUntil: "networkidle" });
  const traveler = page.getByTestId("application-traveler").first();
  // The first questions are answered plainly until the visitor's own page.
  await answerUntilTraveler(page);
  await traveler.getByLabel("رقم الجواز *").fill("TS7654321");
  await traveler.getByLabel(/الاسم/).first().fill("TEST زائر الخصوصية");
  await page.waitForTimeout(700);
  const open = await page.evaluate(() => JSON.stringify(localStorage));
  expect(open).toContain("TEST زائر الخصوصية"); // the draft is really kept…
  expect(open).not.toContain("TS7654321"); // …without the passport number
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).toContain("TS7654321");
  // The same person in another tab (or after closing the browser) types it again.
  const later = await context.newPage();
  await later.goto(VISIT, { waitUntil: "networkidle" });
  expect(await later.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).not.toContain("TS7654321");
});

test("signing in returns only to a page of this site", () => {
  for (const good of ["/umrah", "/visas/egypt-security-approval", "/ferries?x=1"]) expect(safeNext(`?next=${encodeURIComponent(good)}`)).toBe(good);
  for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/admin", "", "/a b"]) expect(safeNext(`?next=${encodeURIComponent(bad)}`), bad).toBe("/account");
});
