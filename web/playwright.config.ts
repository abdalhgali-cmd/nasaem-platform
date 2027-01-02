import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Mobile-viewport regression coverage for the staff-facing surfaces most
// likely to be used from a phone in the field: the Operations Center and
// Payment Review pages (web/, Next.js) and the customer-facing document
// upload flow (backend/public/request.html, served by the Express backend).
// Also the Platform 3.0 "platform3" project (see below) covering the
// plan's required E2E scenarios.
//
// Requires a migrated + seeded database (see backend/README.md's Testing
// section) reachable at the DATABASE_URL the backend picks up, and
// SEED_ADMIN_PASSWORD set to the password that account was seeded with —
// same prerequisites as `npm test` in backend/, just pointed at a
// non-disposable dev-style database since these tests read real UI state
// rather than hitting the API directly. Wired into CI as of Phase 20 —
// see .github/workflows/ci.yml's `e2e` job; run `npm run test:e2e`
// locally after `npm run dev` prerequisites are met.
const SANDBOX_CHROMIUM_PATH = "/opt/pw-browsers/chromium";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  // These specs share one real dev database rather than an isolated
  // fixture per test — serialize workers so two specs can't race each
  // other's writes (and to avoid this sandboxed environment's resource
  // contention when launching multiple Chromium instances at once).
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  timeout: 30_000,
  use: {
    trace: "retain-on-failure",
    // The backend refuses cookie-authenticated writes that carry no proof of
    // coming from a trusted page (CSRF protection, backend/src/middleware/
    // csrf.middleware.js). Real browsers send Origin on those writes; the
    // Playwright API request context these specs use for setup
    // (page.request.post/patch/...) sends no Origin, so it sends the same
    // X-Requested-With header the back-office's own api.js sends.
    extraHTTPHeaders: { "X-Requested-With": "XMLHttpRequest" },
    // Matches this development sandbox's pre-installed Chromium regardless
    // of which @playwright/test version resolves — see AGENTS.md/session
    // notes on PLAYWRIGHT_BROWSERS_PATH. Only applied when that sandbox
    // path actually exists (or PLAYWRIGHT_CHROMIUM_PATH names a real one)
    // — a real CI runner (GitHub Actions) has no /opt/pw-browsers at all,
    // so there `executablePath` is left undefined and Playwright resolves
    // whatever `npx playwright install` put in its own default location
    // instead of pointing at a path that doesn't exist there.
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || (existsSync(SANDBOX_CHROMIUM_PATH) ? SANDBOX_CHROMIUM_PATH : undefined),
      // Required to launch Chromium as root (this environment's containers
      // commonly run as root); harmless in a real, isolated CI/dev sandbox.
      args: process.env.PLAYWRIGHT_NO_SANDBOX === "0" ? [] : ["--no-sandbox"],
    },
  },
  projects: [
    {
      name: "mobile-web",
      testMatch: [/web\.spec\.ts/, /flight-search-issue-104\.spec\.ts/],
      use: { ...devices["Pixel 5"], baseURL: "http://localhost:3000" },
    },
    {
      // Platform 3.0 Phase 18's required E2E scenarios (admin change on
      // one surface → public site reflects it) — desktop viewport, since
      // these aren't mobile-regression tests like the others in this
      // file, they're data-flow tests. baseURL is the public site;
      // backend/admin calls go through page.request with an absolute
      // localhost:5000 URL, same pattern as web.spec.ts already uses.
      name: "platform3",
      // p0-request-ux.spec.ts fully mocks every API call via page.route()
      // (no real backend state needed), so it's safe alongside this
      // project's real-backend specs — it never touches the shared dev
      // database or its rate limiters.
      testMatch: [/owner-desk\.spec\.ts/, /all-services-directory\.spec\.ts/, /platform3\.spec\.ts/, /account-registration\.spec\.ts/, /egypt-passport-upload\.spec\.ts/, /home-service-entry\.spec\.ts/, /header-entry\.spec\.ts/, /p0-request-ux\.spec\.ts/, /website-fixed-price\.spec\.ts/, /website-fixed-price-real\.spec\.ts/, /website-payment-step\.spec\.ts/, /website-payment-settlement\.spec\.ts/, /admin-workflow\.spec\.ts/, /umrah-payment-journey\.spec\.ts/, /payment-recovery\.spec\.ts/, /admin-cases-filters\.spec\.ts/, /admin-shell\.spec\.ts/, /admin-unified\.spec\.ts/, /admin-operations-center\.spec\.ts/, /admin-egypt-workspace\.spec\.ts/, /admin-umrah-workspace\.spec\.ts/, /admin-umrah-visa-state\.spec\.ts/, /admin-departments\.spec\.ts/, /service-program-[a-z-]+\.spec\.ts/, /admin-umrah-travel-plan\.spec\.ts/, /umrah-acceptance\.spec\.ts/, /account-correction\.spec\.ts/, /umrah-recovery-journey\.spec\.ts/, /umrah-guarantors\.spec\.ts/, /customer-ux-umrah-egypt\.spec\.ts/, /security-umrah-egypt\.spec\.ts/, /ops-model\.spec\.ts/, /passport-scan-review\.spec\.ts/, /hotel-ferry-forms\.spec\.ts/, /ux-site\.spec\.ts/, /ux-desk\.spec\.ts/],
      use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:3000" },
    },
    {
      // The Android app's web bundle (mobile/www) against the real backend and
      // back-office: requests with several travelers, per-traveler documents,
      // staff review, price, payment accounts and receipt review.
      name: "mobile-app",
      testMatch: [/mobile-app\.spec\.ts/, /service-journeys\.spec\.ts/, /pricing-progress\.spec\.ts/, /egypt-approval\.spec\.ts/, /egypt-pricing\.spec\.ts/, /ux-app\.spec\.ts/, /e2e\/payment-settlement\.spec\.ts/],
      timeout: 90_000,
      use: { ...devices["Pixel 5"], baseURL: "http://localhost:8081" },
    },
    {
      name: "mobile-frontend",
      testMatch: /frontend\.spec\.ts/,
      // Deliberately not devices["iPhone 12"]/any Apple preset — those
      // default to WebKit, which isn't installed in this environment (only
      // Chromium is, see AGENTS.md/session notes), and would silently try
      // to launch it as "chromium" via launchOptions.executablePath above,
      // failing at browser-launch time with no useful error. Same physical
      // viewport (390x844 CSS px, matching a real iPhone 12) via Chromium's
      // own mobile emulation instead.
      use: {
        browserName: "chromium",
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
        baseURL: "http://localhost:5000",
      },
    },
  ],
  webServer: [
    {
      // `npm run dev` (plain `next dev`, Turbopack by default in Next 16)
      // fails outright on a GitHub Actions ubuntu-latest runner: a fresh
      // `npm install` there doesn't resolve a working native SWC binary
      // (@next/swc-linux-x64-gnu isn't installed; the musl fallback fails
      // to load — "invalid ELF header"), and Turbopack refuses to run on
      // the resulting WASM-only fallback ("Turbopack is not supported on
      // this platform... Only WebAssembly (WASM) bindings were loaded").
      // `next build` tolerates this same environment fine (the `web` CI
      // job passes) — only the dev server enforces native bindings this
      // strictly. `--webpack` is the fix Next's own error message names;
      // scoped to just this Playwright-driven dev server, not the
      // `npm run dev` real developers use locally (which works fine with
      // Turbopack in every environment this was actually tested in).
      command: "npx next dev --webpack",
      cwd: __dirname,
      env: { PORT: "3000" },
      url: "http://localhost:3000",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      stdout: "pipe",
      stderr: "pipe",
    },
    {
      command: "node e2e/support/mobile-www-server.mjs",
      cwd: __dirname,
      url: "http://localhost:8081/index.html",
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      stdout: "pipe",
      stderr: "pipe",
    },
    {
      command: "npm run start",
      cwd: "../backend",
      // A key for these tests only: the saved travelers of a disposable database.
      env: { PORT: "5000", SAVED_TRAVELERS_KEY: "0".repeat(64) },
      url: "http://localhost:5000/api/health",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      stdout: "pipe",
      stderr: "pipe",
    },
  ],
});
