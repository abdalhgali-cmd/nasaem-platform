import { defineConfig } from "@playwright/test";

// Acceptance of a deployed QA (or local) stack with synthetic data; see
// acceptance.spec.ts. Never part of CI, never for production:
//   QA_WEB=… QA_API=… QA_TEST_ACCOUNTS_PASSWORD=… npx playwright test -c qa-acceptance
const api = process.env.QA_API || "http://localhost:5000/api";
if (!/localhost|qa-/.test(new URL(api).hostname)) throw new Error("QA or localhost only");
export default defineConfig({
  testDir: ".", workers: 1, retries: 0, timeout: 20 * 60_000, reporter: "list", outputDir: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/results` : "../test-results/qa",
  use: { locale: "ar", launchOptions: process.env.QA_CHROMIUM ? { executablePath: process.env.QA_CHROMIUM } : {}, ...(process.env.HTTPS_PROXY && !/localhost/.test(api) ? { proxy: { server: process.env.HTTPS_PROXY, bypass: "localhost" } } : {}) },
  webServer: [
    { command: "node api-forwarder.mjs", cwd: __dirname, port: 8092, env: { QA_API: api, NODE_USE_ENV_PROXY: "1" } },
    { command: "node ../e2e/support/mobile-www-server.mjs", cwd: __dirname, port: 8093, env: { MOBILE_API_BASE: "http://localhost:8092/api", MOBILE_WWW_PORT: "8093", ...(process.env.MOBILE_WWW_ROOT ? { MOBILE_WWW_ROOT: process.env.MOBILE_WWW_ROOT } : {}) } },
  ],
});
