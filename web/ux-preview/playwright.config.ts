import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const chromium = process.env.PLAYWRIGHT_CHROMIUM_PATH || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);

// The illustrated walkthrough of the running local preview (start.mjs):
//   PREVIEW_ADMIN_PASSWORD=… SHOT_DIR=… npx playwright test -c ux-preview
export default defineConfig({ testDir: ".", workers: 1, retries: 0, timeout: 10 * 60_000, reporter: "list", outputDir: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/results` : "../test-results/ux-preview", use: { locale: "ar", timezoneId: "Africa/Khartoum", launchOptions: { executablePath: chromium } } });
