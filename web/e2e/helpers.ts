import { expect, type BrowserContext, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";

const BACKEND_URL = process.env.E2E_BACKEND_URL || "http://localhost:5000";
const BACKEND_DIR = path.resolve(__dirname, "../../backend");

// Reads the real, currently-valid /track OTP for a phone number directly
// from the database — the same thing a tester would do by checking the
// backend's logs/DB in place of a real WhatsApp message (WHATSAPP isn't
// configured with real credentials in this environment; see
// utils/whatsapp.js). Never invents or guesses a code. Requires the
// backend's own DATABASE_URL (its .env) to be reachable from here, which
// it is — same Postgres instance the running dev backend uses.
export function readTrackingLoginCode(phoneNormalized: string): string {
  const script = `
    import("./src/config/database.js").then(async ({ default: prisma }) => {
      // The page may still be sending the request that creates the code.
      let row = null;
      for (let i = 0; !row && i < 40; i += 1) {
        if (i) await new Promise((done) => setTimeout(done, 250));
        row = await prisma.contactRequestLoginCode.findFirst({
          where: { phone: ${JSON.stringify(phoneNormalized)}, consumedAt: null },
          orderBy: { createdAt: "desc" },
        });
      }
      if (!row) { console.error("no unconsumed login code found"); process.exit(1); }
      process.stdout.write(row.code);
      await prisma.$disconnect();
    });
  `;
  const output = execFileSync("node", ["-e", script], { cwd: BACKEND_DIR, encoding: "utf8" });
  return output.trim();
}

// A request recorded before the Egypt approval intake rules (2026-11-10): the
// service alone, no variant and no initial passport. New applications of that
// shape are refused (EGYPT_VARIANT_REQUIRED), so this historical record is
// written directly, the way the backend tests keep their legacy fixtures, to
// prove that customers who already have such a request can still follow it.
export function createHistoricalServiceRequest({ name, phone, service, serviceId, message }: { name: string; phone: string; service: string; serviceId: string; message: string }): { id: string } {
  const script = `
    Promise.all([import("./src/config/database.js"), import("./src/utils/phone.js"), import("./src/utils/publicOrganization.js")]).then(async ([{ default: prisma }, { normalizePhone }, { publicOrganizationId }]) => {
      const input = ${JSON.stringify({ name, phone, service, serviceId, message })};
      const row = await prisma.contactRequest.create({ data: { ...input, organizationId: publicOrganizationId(), phoneNormalized: normalizePhone(input.phone), requestKind: "SERVICE_APPLICATION" } });
      process.stdout.write(row.id);
      await prisma.$disconnect();
    });
  `;
  const output = execFileSync("node", ["-e", script], { cwd: BACKEND_DIR, encoding: "utf8" });
  return { id: output.trim() };
}

// Logs in against the backend directly and reuses the resulting cookie in
// the browser context — the backend-served back-office and web/ run on different ports but the same
// "site" (only the port differs), so a SameSite=Lax auth cookie set via one
// still gets sent on requests from the other. Never guesses a password:
// requires SEED_ADMIN_PASSWORD, the same env var backend/tests already
// require (see backend/README.md's Testing section) — fails loudly if
// unset rather than falling back to a guessed value.
//
// IMPORTANT: uses `page.request`, not the top-level `request` fixture.
// The top-level fixture is an unrelated APIRequestContext with its own
// cookie jar that is never shared with the browser context `page` lives
// in — logging in through it would silently leave `page` unauthenticated
// while every assertion still finds *something* to render (an error
// banner and an empty list look identical to "no results match the
// search"), so a broken login here would pass tests it shouldn't.
// page.request shares cookies with page's browser context by construction.
//
// Only the FIRST call in a given `playwright test` process actually hits
// POST /api/auth/login; every later call (any test, any spec file — the
// config runs workers: 1, so one process serves the whole run) reuses that
// real login's cookie instead of logging in again. auth.routes.js's own
// loginLimiter (10/15min, see Phase 17's review) exists specifically to
// slow down credential-stuffing — a growing e2e suite that logs in once
// per test would eventually trip it on nothing but its own legitimate
// runs, which isn't a limiter bug to route around so much as a sign the
// suite was making more real logins than it needed to.
let cachedAuthCookie: Parameters<BrowserContext["addCookies"]>[0][number] | null = null;

export async function loginAsSeededAdmin(page: Page) {
  if (cachedAuthCookie) {
    await page.context().addCookies([cachedAuthCookie]);
    return;
  }

  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password) {
    throw new Error("SEED_ADMIN_PASSWORD is not set — see backend/README.md's Testing section for how to seed a local database.");
  }

  const response = await page.request.post(`${BACKEND_URL}/api/auth/login`, {
    data: { email: "admin@nasaem-platform.local", password },
  });
  if (!response.ok()) {
    throw new Error(`Login failed (${response.status()}): ${await response.text()}`);
  }

  const authCookie = (await page.context().cookies()).find((c) => c.name === "accessToken");
  if (authCookie) cachedAuthCookie = authCookie;
}

// Fails a mobile-viewport test the moment the page has to be scrolled
// sideways to see content — the single most common mobile regression
// (a wide table or fixed-width element breaking out of the viewport).
export async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  return overflow;
}

// Some journey tests open a published service through the app's dispatcher
// (mobile/www/js/screens/services.js openServiceItem — what a service card
// calls). Navigation from the home tiles and directory is covered separately.
// `match` is a service/visa code or its exact name; the catalog is read fresh.
export async function openKeptAppService(app: Page, match: { code?: string; name?: string }) {
  // Module URLs of the app itself (same URLs app.js imports, so the same
  // module instances and router state are used); resolved in the page only.
  const modules = { catalog: "/js/catalog.js", services: "/js/screens/services.js" };
  await app.evaluate(async ({ code, name, modules }) => {
    const { loadCatalog } = await import(modules.catalog);
    const { openServiceItem } = await import(modules.services);
    const catalog = await loadCatalog({ fresh: true });
    const items = [...(catalog.services || []), ...(catalog.visaTypes || [])];
    const item = items.find((candidate: { code?: string; name?: string }) => (code && candidate.code === code) || (name && candidate.name === name));
    if (!item) throw new Error(`service not in the published catalog: ${code || name}`);
    openServiceItem(item);
  }, { ...match, modules });
}

/** Fills the app's family-visit application (served by the backend), without its files. */
export async function fillFamilyVisit(app: Page, { name, phone, travelers }: { name: string; phone: string; travelers: string[] }) {
  await expect(app.locator("#applicationForm")).toBeVisible({ timeout: 15_000 });
  for (let index = 1; index < travelers.length; index += 1) await app.locator("#addApplicationTraveler").click();
  await app.fill('[name="c.inviterName"]', "TEST صاحب الدعوة");
  // Up to four centers are radios, more become a list.
  const centers = app.locator('[name="c.center"]');
  if ((await centers.first().getAttribute("type")) === "radio") await centers.first().check();
  else await centers.selectOption({ index: 1 });
  for (const [index, traveler] of travelers.entries()) {
    await app.fill(`[name="t${index}.fullName"]`, traveler);
    await app.fill(`[name="t${index}.passportNo"]`, `SYNF${index}${String(Date.now()).slice(-5)}`);
    await app.fill(`[name="t${index}.birthDate"]`, "1990-01-01");
    await app.locator(`[name="t${index}.v.relation"]`).selectOption("WIFE");
    await app.locator(`[data-traveler="${index}"]`).getByRole("radio", { name: "لا" }).check();
  }
  await app.fill('[name="name"]', name);
  await app.fill('[name="phone"]', phone);
  // The server lists each visitor's files after its check of the answers.
  for (const index of travelers.keys()) await expect(app.locator(`[data-traveler="${index}"] [data-slot]`).first()).toBeAttached({ timeout: 15_000 });
}

/** One file per listed document; returns how many were attached. */
export async function uploadApplicationSlots(app: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  const keys = await app.locator("[data-slot]").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.slot || ""));
  for (const [index, key] of keys.entries()) {
    await app.locator(`[data-slot="${key}"]`).setInputFiles(file);
    await expect(app.locator(".slot.slot-ok")).toHaveCount(index + 1, { timeout: 15_000 });
  }
  return keys.length;
}

/** Fills the passengers and contact of a ticket application (flight), without its files. */
export async function fillPassengers(app: Page, { name, phone, travelers }: { name: string; phone: string; travelers: string[] }) {
  await expect(app.locator("[data-traveler]").first()).toBeVisible({ timeout: 15_000 });
  // The document slots follow the server's check for all the passengers.
  const checked = app.waitForResponse((r) => r.url().endsWith("/check") && r.ok() && r.request().postDataJSON()?.travelers?.length === travelers.length && r.request().postDataJSON().travelers.every((t: { nationality?: string }) => t.nationality), { timeout: 30_000 });
  for (let index = await app.locator("[data-traveler]").count(); index < travelers.length; index += 1) await app.locator("#addApplicationTraveler").click();
  for (const [index, traveler] of travelers.entries()) {
    await app.fill(`[name="t${index}.fullName"]`, traveler);
    await app.fill(`[name="t${index}.passportNo"]`, `SYNP${index}${String(Date.now()).slice(-5)}`);
    await app.fill(`[name="t${index}.birthDate"]`, "1990-01-01");
    await app.fill(`[name="t${index}.nationality"]`, "سوداني");
  }
  await app.fill('[name="name"]', name);
  await app.fill('[name="phone"]', phone);
  await (await checked).finished();
  await app.evaluate(() => new Promise((done) => setTimeout(done, 100))); // drawn
  await expect(app.locator("#applicationSummary")).toContainText("الرحلة", { timeout: 15_000 });
}
